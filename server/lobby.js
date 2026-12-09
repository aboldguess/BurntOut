// Lobbies, players and the fixed-rate game loop.
import fs from 'node:fs';
import path from 'node:path';
import { RaceWorld } from './raceworld.js';
import { SalvageMatch } from './salvage.js';
import { MODES, YARD_BY_ID } from '../shared/modes.js';
import { TRACK_BY_ID } from '../shared/track.js';
import { CAR_BY_ID } from '../shared/cars.js';

const TICK = 1 / 60;
const SNAP_EVERY = 3; // 20 Hz snapshots
const MAX_PLAYERS = 8;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

let nextId = 1;

function clean(s, n = 18) {
  return String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
}

export class LobbyHub {
  constructor({ dataDir }) {
    this.lobbies = new Map();
    this.players = new Map();
    this.dataDir = dataDir;
    this.lapFile = path.join(dataDir, 'laps.json');
    try { this.lapBoard = JSON.parse(fs.readFileSync(this.lapFile, 'utf8')); } catch { this.lapBoard = {}; }
    this.tickN = 0;
    this.last = process.hrtime.bigint();
    this.acc = 0;
    this.timer = setInterval(() => this.loop(), 5);
  }

  close() { clearInterval(this.timer); }

  status() {
    return { lobbies: this.lobbies.size, players: this.players.size,
      open: [...this.lobbies.values()].map(l => ({ code: l.code, players: l.players.size, mode: l.settings.mode, state: l.state })) };
  }

  connect(ws) {
    const p = { id: 'p' + (nextId++), ws, name: 'Drifter', car: 'bonesaw', lobby: null, alive: true };
    this.players.set(p.id, p);
    ws.on('message', (buf) => {
      let m;
      try { m = JSON.parse(buf); } catch { return; }
      try { this.onMessage(p, m); } catch (e) { console.error('message error', e); }
    });
    ws.on('close', () => this.disconnect(p));
    ws.on('error', () => {});
    this.send(p, { t: 'welcome', id: p.id });
  }

  send(p, m) {
    if (p.ws.readyState === 1) p.ws.send(typeof m === 'string' ? m : JSON.stringify(m));
  }

  onMessage(p, m) {
    switch (m.t) {
      case 'hello':
        p.name = clean(m.name) || p.name;
        if (CAR_BY_ID[m.car]) p.car = m.car;
        break;
      case 'ping': this.send(p, { t: 'pong', c: m.c }); break;
      case 'create': this.createLobby(p, m.settings || {}); break;
      case 'join': this.joinLobby(p, clean(m.code, 6).toUpperCase()); break;
      case 'leave': this.leaveLobby(p); break;
      case 'car':
        if (CAR_BY_ID[m.car]) { p.car = m.car; if (p.lobby) this.broadcastLobby(p.lobby); }
        break;
      case 'name':
        p.name = clean(m.name) || p.name; if (p.lobby) this.broadcastLobby(p.lobby);
        break;
      case 'settings': {
        const l = p.lobby;
        if (l && l.host === p.id && l.state === 'lobby') { this.applySettings(l, m.settings || {}); this.broadcastLobby(l); }
        break;
      }
      case 'start': {
        const l = p.lobby;
        if (l && l.host === p.id && l.state === 'lobby') this.startGame(l);
        break;
      }
      case 'back': {
        const l = p.lobby;
        if (l && l.host === p.id && l.state === 'results') this.toLobby(l);
        break;
      }
      case 'i': {
        const l = p.lobby;
        if (l && l.game && typeof m.q === 'number' && typeof m.k === 'number') l.game.queueInput(p.id, m.q, m.k & 63);
        break;
      }
    }
  }

  applySettings(l, s) {
    const st = l.settings;
    if (MODES[s.mode]) st.mode = s.mode;
    if (TRACK_BY_ID[s.track]) st.track = s.track;
    if (YARD_BY_ID[s.yard]) st.yard = s.yard;
    if (Number.isInteger(s.laps)) st.laps = Math.max(1, Math.min(9, s.laps));
    if (Number.isInteger(s.ai)) st.ai = Math.max(0, Math.min(7, s.ai));
  }

  createLobby(p, settings) {
    this.leaveLobby(p);
    let code;
    do { code = Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join(''); } while (this.lobbies.has(code));
    const l = { code, host: p.id, players: new Map(), settings: { mode: 'run', track: 'boneflats', yard: 'cattlegrid', laps: 3, ai: 7 }, state: 'lobby', game: null, results: null };
    this.applySettings(l, settings);
    this.lobbies.set(code, l);
    this.joinLobby(p, code);
  }

  joinLobby(p, code) {
    const l = this.lobbies.get(code);
    if (!l) { this.send(p, { t: 'err', msg: `No lobby called ${code}. It may have closed.` }); return; }
    if (p.lobby === l) { this.broadcastLobby(l); return; }
    if (l.players.size >= MAX_PLAYERS) { this.send(p, { t: 'err', msg: 'That lobby is full (8 drivers).' }); return; }
    this.leaveLobby(p);
    l.players.set(p.id, p);
    p.lobby = l;
    this.broadcastLobby(l);
    if (l.state === 'game' && l.game) this.send(p, this.startMsg(l, p, true));
  }

  leaveLobby(p) {
    const l = p.lobby;
    if (!l) return;
    l.players.delete(p.id);
    p.lobby = null;
    if (l.game) this.dropFromGame(l, p);
    if (!l.players.size) { this.lobbies.delete(l.code); return; }
    if (l.host === p.id) l.host = l.players.keys().next().value;
    this.broadcastLobby(l);
  }

  dropFromGame(l, p) {
    const g = l.game;
    if (g instanceof RaceWorld) {
      const c = g.cars.find(c => c.id === p.id);
      if (c) {
        // a bot takes the wheel
        c.human = false;
        c.name += ' (bot)';
        c.ai = { lane: 0.4, aggro: 0.5, skill: 0.95, think: 0, ramT: 0, target: null };
      }
    } else if (g instanceof SalvageMatch) {
      const y = g.yards.get(p.id);
      if (y && y.phase !== 'done') y.finish();
    }
  }

  disconnect(p) {
    this.leaveLobby(p);
    this.players.delete(p.id);
  }

  lobbyMsg(l) {
    return { t: 'lobby', code: l.code, host: l.host, state: l.state, settings: l.settings,
      players: [...l.players.values()].map(p => ({ id: p.id, name: p.name, car: p.car })), results: l.results };
  }

  broadcastLobby(l) {
    const m = JSON.stringify(this.lobbyMsg(l));
    for (const p of l.players.values()) this.send(p, m);
  }

  startGame(l) {
    const s = l.settings;
    const humans = [...l.players.values()];
    const entrants = humans.map(p => ({ id: p.id, name: p.name, car: p.car, human: true }));
    if (s.mode === 'salvage') {
      l.game = new SalvageMatch({ entrants, yardId: s.yard });
    } else {
      // rigs are Salvage-only
      for (const e of entrants) if (CAR_BY_ID[e.car].cls === 'rig') e.car = 'bonesaw';
      l.game = new RaceWorld({ mode: s.mode, trackId: s.track, laps: s.laps, entrants, aiCount: s.ai });
    }
    l.state = 'game';
    l.results = null;
    l.inGame = new Set(humans.map(p => p.id));
    this.broadcastLobby(l);
    for (const p of humans) this.send(p, this.startMsg(l, p, false));
  }

  startMsg(l, p, spectate) {
    const g = l.game, s = l.settings;
    const cars = g instanceof RaceWorld
      ? g.cars.map(c => ({ id: c.id, name: c.name, car: c.carId, human: c.human }))
      : [...g.yards.values()].map(y => ({ id: y.human.id, name: y.human.name, car: y.carId, human: true }));
    return { t: 'start', mode: s.mode, track: s.track, yard: s.yard, laps: g.laps || 0, time: g.timeLeft || 0, cars, you: spectate ? null : p.id,
      spectate: !!spectate, watch: spectate ? (g instanceof SalvageMatch ? [...g.yards.keys()][0] : null) : null };
  }

  toLobby(l) {
    l.state = 'lobby';
    l.game = null;
    this.broadcastLobby(l);
  }

  finishGame(l) {
    const g = l.game;
    l.results = g.results;
    l.state = 'results';
    l.resultsT = 20;
    if (g instanceof RaceWorld && g.mode === 'dustlap' && g.bestLaps.length) this.recordLaps(g.track.id, g.bestLaps);
    const m = JSON.stringify({ t: 'results', results: l.results, board: this.lapBoard[l.settings.track] || [] });
    for (const p of l.players.values()) this.send(p, m);
    this.broadcastLobby(l);
  }

  recordLaps(trackId, laps) {
    const list = (this.lapBoard[trackId] || []).concat(laps.map(x => ({ name: x.name, car: x.car, t: Math.round(x.t * 1000), at: Date.now() })));
    list.sort((a, b) => a.t - b.t);
    this.lapBoard[trackId] = list.slice(0, 10);
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFileSync(this.lapFile, JSON.stringify(this.lapBoard, null, 1));
    } catch (e) { console.warn('Could not save lap board:', e.message); }
  }

  loop() {
    const now = process.hrtime.bigint();
    let dt = Number(now - this.last) / 1e9;
    this.last = now;
    if (dt > 0.25) dt = 0.25;
    this.acc += dt;
    while (this.acc >= TICK) {
      this.acc -= TICK;
      this.tick();
    }
  }

  tick() {
    this.tickN++;
    const snap = this.tickN % SNAP_EVERY === 0;
    for (const l of this.lobbies.values()) {
      if (l.state === 'results') {
        l.resultsT -= TICK;
        if (l.resultsT <= 0) this.toLobby(l);
        continue;
      }
      if (l.state !== 'game' || !l.game) continue;
      const g = l.game;
      g.step(TICK);
      if (snap) this.sendSnapshots(l);
      if (g.phase === 'done' && !l.doneT) l.doneT = g instanceof SalvageMatch ? 2.5 : 3;
      if (l.doneT) { l.doneT -= TICK; if (l.doneT <= 0) { l.doneT = 0; this.finishGame(l); } }
    }
  }

  sendSnapshots(l) {
    const g = l.game;
    if (g instanceof RaceWorld) {
      const base = g.snapshot();
      for (const p of l.players.values()) {
        const me = l.inGame.has(p.id) ? g.ownState(p.id) : null;
        this.send(p, JSON.stringify(me ? { ...base, me } : base));
      }
    } else {
      const first = [...g.yards.keys()][0];
      const cache = new Map();
      for (const p of l.players.values()) {
        const id = g.yards.has(p.id) ? p.id : first;
        if (!cache.has(id)) cache.set(id, g.snapshotFor(id));
        const s = cache.get(id);
        const me = g.yards.has(p.id) ? g.ownState(p.id) : null;
        this.send(p, JSON.stringify(me ? { ...s, me } : s));
      }
      // events are consumed per snapshot; yards not watched by anyone still need draining
      for (const [id, y] of g.yards) if (!cache.has(id)) y.events = [];
    }
  }
}
