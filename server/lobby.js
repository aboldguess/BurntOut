// Lobbies, players and the fixed-rate game loop.
import fs from 'node:fs';
import path from 'node:path';
import { RaceWorld } from './raceworld.js';
import { SalvageMatch } from './salvage.js';
import { Profiles, buyItem, buyUpgrade, setLook } from './profiles.js';
import { Tally } from './xp.js';
import { freshProfile, randomLook, rankOf, XP } from '../shared/progress.js';
import { MODES, YARD_BY_ID } from '../shared/modes.js';
import { TRACK_BY_ID } from '../shared/track.js';
import { CAR_BY_ID } from '../shared/cars.js';

const TICK = 1 / 60;
const SNAP_EVERY = 3; // 20 Hz snapshots
const MAX_PLAYERS = 8;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

let nextId = 1;

// own keys only, so 'constructor' and friends off the wire find nothing
const has = (o, k) => typeof k === 'string' && Object.hasOwn(o, k);

function clean(s, n = 18) {
  return String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
}

export class LobbyHub {
  constructor({ dataDir, unlockAll = false }) {
    this.profiles = new Profiles(dataDir, { unlockAll });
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

  close() { clearInterval(this.timer); this.profiles.flush(); }

  status() {
    return { lobbies: this.lobbies.size, players: this.players.size,
      open: [...this.lobbies.values()].map(l => ({ code: l.code, players: l.players.size, mode: l.settings.mode, state: l.state })) };
  }

  connect(ws) {
    const p = { id: 'p' + (nextId++), ws, name: 'Drifter', car: 'bonesaw', lobby: null, alive: true, key: null, prof: freshProfile() };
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
        if (has(CAR_BY_ID, m.car)) p.car = m.car;
        break;
      case 'auth': {
        if (p.key) break;
        const { token, key, prof } = this.profiles.login(m.token);
        // the same player in a second tab shares one profile
        const twin = [...this.players.values()].find(o => o.key === key);
        p.key = key; p.prof = twin ? twin.prof : prof;
        this.send(p, { t: 'profile', token, ...this.profileMsg(p) });
        break;
      }
      case 'buy': case 'upgrade': {
        const why = m.t === 'buy' ? buyItem(p.prof, m.key) : buyUpgrade(p.prof, m.car, m.id);
        if (why) this.send(p, { t: 'err', msg: why });
        else this.profiles.save(p.key, p.prof);
        this.sendProfile(p, why ? null : m.key || 'upgrade');
        break;
      }
      case 'look':
        if (setLook(this.profiles.view(p.prof), m.car, m.look)) {
          if (p.prof.total) this.profiles.save(p.key, p.prof);
          this.sendProfile(p);
        }
        break;
      case 'ping': this.send(p, { t: 'pong', c: m.c }); break;
      case 'create': this.createLobby(p, m.settings || {}); break;
      case 'join': this.joinLobby(p, clean(m.code, 6).toUpperCase()); break;
      case 'leave': this.leaveLobby(p); break;
      case 'car':
        if (has(CAR_BY_ID, m.car)) { p.car = m.car; if (p.lobby) this.broadcastLobby(p.lobby); }
        break;
      case 'name':
        p.name = clean(m.name) || p.name; if (p.lobby) this.broadcastLobby(p.lobby);
        break;
      case 'settings': {
        const l = p.lobby;
        if (l && l.host === p.id && l.state === 'lobby') { this.applySettings(l, m.settings || {}, p); this.broadcastLobby(l); }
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

  profileMsg(p) {
    const v = this.profiles.view(p.prof);
    return { profile: v, name: p.name };
  }

  // everyone sharing this profile (other tabs) hears about it
  sendProfile(p, bought = null) {
    for (const o of this.players.values()) if (o.prof === p.prof) this.send(o, { t: 'profile', ...this.profileMsg(o), bought: o === p ? bought : null });
  }

  award(p, tally, record = false) {
    if (record) tally.add(p.id, 'Track record', XP.record);
    const { lines, gain } = tally.take(p.id);
    const before = p.prof.total;
    if (gain) {
      p.prof.xp += gain; p.prof.total += gain; p.prof.matches++;
      p.prof.scraps += lines.find(l => l.label === 'Scraps')?.n || 0;
      if (lines.some(l => l.label === 'Winner')) p.prof.wins++;
      this.profiles.save(p.key, p.prof);
      this.sendProfile(p);
    }
    return { lines, gain, before, total: p.prof.total, xp: p.prof.xp };
  }

  // The car a player really drives: theirs if they own it, else a loaner.
  carFor(p, rigsOk) {
    const id = p.car;
    if (!this.profiles.owns(p.prof, `car:${id}`) || (CAR_BY_ID[id].cls === 'rig' && !rigsOk)) return 'bonesaw';
    return id;
  }

  applySettings(l, s, p) {
    // the host needs the track; everyone they invite just gets to drive it
    const mine = (kind, id) => {
      if (this.profiles.owns(p.prof, `${kind}:${id}`)) return true;
      this.send(p, { t: 'err', msg: 'That one is still locked. Unlock it in the Garage.' });
      return false;
    };
    const st = l.settings;
    if (has(MODES, s.mode)) st.mode = s.mode;
    if (has(TRACK_BY_ID, s.track) && s.track !== st.track && mine('track', s.track)) st.track = s.track;
    if (has(YARD_BY_ID, s.yard) && s.yard !== st.yard && mine('yard', s.yard)) st.yard = s.yard;
    if (Number.isInteger(s.laps)) st.laps = Math.max(1, Math.min(9, s.laps));
    if (typeof s.ups === 'boolean') st.ups = s.ups;
    if (Number.isInteger(s.ai)) st.ai = Math.max(0, Math.min(7, s.ai));
  }

  createLobby(p, settings) {
    this.leaveLobby(p);
    let code;
    do { code = Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join(''); } while (this.lobbies.has(code));
    const l = { code, host: p.id, players: new Map(), settings: { mode: 'run', track: 'boneflats', yard: 'cattlegrid', laps: 3, ai: 7, ups: true }, state: 'lobby', game: null, results: null };
    this.applySettings(l, settings, p);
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
    if (l.tally) this.award(p, l.tally); // keep what you earned before leaving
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
      players: [...l.players.values()].map(p => ({ id: p.id, name: p.name, car: p.car, rank: rankOf(p.prof.total).level })), results: l.results };
  }

  broadcastLobby(l) {
    const m = JSON.stringify(this.lobbyMsg(l));
    for (const p of l.players.values()) this.send(p, m);
  }

  startGame(l) {
    const s = l.settings;
    const humans = [...l.players.values()];
    const entrants = humans.map(p => {
      const car = this.carFor(p, s.mode === 'salvage');
      return { id: p.id, name: p.name, car, human: true, look: p.prof.look[car] || {}, up: s.ups ? p.prof.ups[car] || {} : {} };
    });
    if (s.mode === 'salvage') {
      l.game = new SalvageMatch({ entrants, yardId: s.yard });
    } else {
      l.game = new RaceWorld({ mode: s.mode, trackId: s.track, laps: s.laps, entrants, aiCount: s.ai });
    }
    if (l.game instanceof RaceWorld) for (const c of l.game.cars) if (!c.human) c.look = randomLook();
    l.tally = new Tally(entrants.map(e => e.id));
    l.game.onEvent = (e) => l.tally && l.tally.note(e);
    l.state = 'game';
    l.results = null;
    l.inGame = new Set(humans.map(p => p.id));
    this.broadcastLobby(l);
    for (const p of humans) this.send(p, this.startMsg(l, p, false));
  }

  startMsg(l, p, spectate) {
    const g = l.game, s = l.settings;
    const cars = g instanceof RaceWorld
      ? g.cars.map(c => ({ id: c.id, name: c.name, car: c.carId, human: c.human, look: c.look, up: c.up }))
      : [...g.yards.values()].map(y => ({ id: y.human.id, name: y.human.name, car: y.carId, human: true, look: y.human.look, up: y.human.up }));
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
    let record = null;
    if (g instanceof RaceWorld && g.mode === 'dustlap' && g.bestLaps.length) {
      const old = this.lapBoard[g.track.id]?.[0]?.t ?? Infinity;
      const top = g.bestLaps.reduce((a, b) => (b.t < a.t ? b : a));
      if (Math.round(top.t * 1000) < old) record = top.id;
      this.recordLaps(g.track.id, g.bestLaps);
    }
    const tally = l.tally;
    l.tally = null;
    tally.finish(l.results);
    const m = { t: 'results', results: l.results, board: this.lapBoard[l.settings.track] || [] };
    for (const p of l.players.values()) this.send(p, l.inGame.has(p.id) ? { ...m, xp: this.award(p, tally, p.id === record) } : m);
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
