// One match on the client: scene, interpolation of everyone else, prediction
// of your own car, cameras, HUD and event reactions.
import * as THREE from 'three';
import { buildTrack, buildYardTrack, TRACK_BY_ID, locate, RAMP_HEIGHT } from '/shared/track.js';
import { stepCar, newCarState, KEY } from '/shared/physics.js';
import { carParams, CAR_BY_ID, TRAFFIC_TYPES } from '/shared/cars.js';
import { MODES, F, YARD_BY_ID } from '/shared/modes.js';
import { buildRaceWorld, buildYardWorld } from './world.js';
import { XP, airXp, resolveLook } from '/shared/progress.js';
import { buildCar, buildTraffic, dentCar, breakParts, charMaterial, flameTime } from './models.js';
import { FX, Skids } from './fx.js';
import { haze } from './haze.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const STEP_DT = 1 / 60;
const INTERP = 0.1; // seconds of interpolation delay for other cars
const KIND_TEXT = { slam: 'SLAMMED', shunt: 'SHUNTED', wall: 'WALLED', convoy: 'FED TO THE CONVOY', deadstick: 'DEADSTICK', boom: 'BLOWN UP', elim: 'ELIMINATED' };

function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
function fmtTime(ms) {
  if (!ms && ms !== 0) return '--:--.--';
  const s = ms / 1000, m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(2).padStart(5, '0')}`;
}
const money = (n) => '$' + Math.round(n).toLocaleString('en-US');

export class GameSession {
  constructor(app, msg) {
    this.app = app;
    this.msg = msg;
    this.mode = msg.mode;
    this.def = MODES[msg.mode];
    this.you = msg.you;
    this.spectate = msg.spectate;
    this.names = new Map(msg.cars.map(c => [c.id, c.name]));
    this.carIds = new Map(msg.cars.map(c => [c.id, c.car]));
    this.looks = new Map(msg.cars.map(c => [c.id, resolveLook(c.look)]));
    this.laps = msg.laps;
    const scene = this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.3, 4000);
    if (this.mode === 'salvage') {
      this.yard = YARD_BY_ID[msg.yard];
      this.world = buildYardWorld(scene, this.yard);
      this.track = buildYardTrack(this.yard);
    } else {
      this.world = buildRaceWorld(scene, msg.track);
      this.track = buildTrack(msg.track);
    }
    scene.environment = envMap(this.app);
    scene.environmentIntensity = 0.45;
    this.fx = new FX(scene, (x, z, hint) => this.groundAt(x, z, hint));
    this.skids = new Skids(scene, 1600);
    this.cars = new Map();
    this.traffic = new Map();
    this.snaps = [];
    this.renderClock = null;
    this.seq = 0;
    this.history = [];
    this.acc = 0;
    this.local = null;
    this.predicting = false;
    this.offset = new THREE.Vector3();
    this.hOffset = 0;
    this.P = this.you ? carParams(this.carIds.get(this.you), msg.cars.find(c => c.id === this.you).up) : null;
    this.camMode = 0;
    this.look = { yaw: 0, pitch: 0, idle: 9 };
    this.shake = 0;
    this.camPos = new THREE.Vector3(0, 10, -20);
    this.camLook = new THREE.Vector3();
    this.last = null;
    this.myCar = null;
    this.wreckCamA = 0;
    this.slow = 1;
    this.storm = 0;
    this.stormSaid = false;
    this.lastLapSaid = false;
    this.heatSaid = false;
    this.feedItems = [];
    this.locOut = {};
    this.buildMinimap();
    this.setupHud();
    this.app.radio.say('intro', this.mode, true);
    this.countdownShown = -1;
    this.applyQuality();
    this.prewarm();
  }

  applyQuality() {
    const q = this.app.post.q;
    const sun = this.world.lights.sun;
    sun.castShadow = q.shadows;
    if (sun.shadow.mapSize.x !== q.shadowMap) { sun.shadow.mapSize.set(q.shadowMap, q.shadowMap); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
    this.fx.setQuality(q);
    haze.y = this.mode === 'salvage' ? 0.005 : 0.006; haze.w = q.wisps ? 1 : 0;
    { const sc = sun.shadow.camera; sc.left = sc.bottom = -q.shadowBox; sc.right = sc.top = q.shadowBox; sc.updateProjectionMatrix(); }
    if (this.skids) this.skids.setMax(q.skids);
  }

  // Build every car and traffic type up front and compile all shaders now,
  // so nothing new has to compile mid-race.
  prewarm() {
    for (const c of this.msg.cars) this.ensureCar(c.id).model.position.set(0, -200, 0);
    const temp = TRAFFIC_TYPES.map((_, i) => { const m = buildTraffic(i); m.position.set(0, -200, 0); this.scene.add(m); return m; });
    this.fx.explosion(0, -200, 0, 10);
    this.fx.shrapnel(0, -200, 0, 9, 0, 0, null, 4);
    this.fx.update(0.016, this.camera);
    const flames = [...this.cars.values()].flatMap(c => [...c.model.userData.flames, ...c.model.userData.brakes]);
    for (const f of flames) f.visible = true;
    try { this.app.renderer.compile(this.scene, this.camera); } catch { /* older drivers */ }
    for (const m of temp) m.removeFromParent();
    for (const f of flames) f.visible = false;
    this.fx.clear();
  }

  // Pass the same hint object for one moving thing to keep lookups cheap.
  groundAt(x, z, hint) {
    const o = hint || {};
    locate(this.track, x, z, o.i ?? -1, o);
    return o.y + (o.ramp || 0) * RAMP_HEIGHT;
  }

  // ------------------------------------------------------------------- HUD
  setupHud() {
    const h = this.app.hud;
    h.root.className = 'hud mode-' + this.mode;
    h.root.hidden = false;
    h.feed.innerHTML = '';
    h.banner.className = 'banner';
    h.title.textContent = this.def.name.toUpperCase() + (this.mode === 'salvage' ? ' - ' + this.yard.name : ' - ' + TRACK_BY_ID[this.msg.track].name);
    h.spectate.hidden = !this.spectate;
  }

  banner(text, sub = '', cls = '') {
    const b = this.app.hud.banner;
    b.innerHTML = `<div class="big">${text}</div>${sub ? `<div class="sub">${sub}</div>` : ''}`;
    b.className = 'banner show ' + cls;
    clearTimeout(this.bannerT);
    this.bannerT = setTimeout(() => { b.className = 'banner'; }, 1900);
  }

  popup(text, cls = '', xp = 0) {
    const el = document.createElement('div');
    el.className = 'pop ' + cls;
    el.textContent = text;
    if (xp) el.insertAdjacentHTML('beforeend', ` <small>+${xp} XP</small>`);
    this.app.hud.pops.appendChild(el);
    setTimeout(() => el.remove(), 1300);
  }

  feed(html) {
    const el = document.createElement('div');
    el.innerHTML = html;
    const f = this.app.hud.feed;
    f.prepend(el);
    while (f.children.length > 5) f.lastChild.remove();
    setTimeout(() => el.classList.add('fade'), 5000);
    setTimeout(() => el.remove(), 6000);
  }

  buildMinimap() {
    const cv = this.app.hud.map;
    const ctx = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    let pts;
    if (this.mode === 'salvage') {
      pts = null;
      this.mapXf = (x, z) => [W / 2 - x / 300 * W * 0.45, H * 0.62 - z / 480 * H * 0.6];
    } else {
      pts = this.track.pts;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const p of pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
      const s = Math.min((W - 20) / (maxX - minX), (H - 20) / (maxZ - minZ));
      const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
      this.mapXf = (x, z) => [W / 2 - (x - cx) * s, H / 2 - (z - cz) * s];
    }
    const bg = document.createElement('canvas');
    bg.width = W; bg.height = H;
    const g = bg.getContext('2d');
    g.lineCap = 'round'; g.lineJoin = 'round';
    if (pts) {
      g.strokeStyle = 'rgba(30,20,10,0.75)'; g.lineWidth = 9;
      g.beginPath(); pts.forEach((p, i) => { const [x, y] = this.mapXf(p.x, p.z); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.closePath(); g.stroke();
      g.strokeStyle = 'rgba(240,210,160,0.9)'; g.lineWidth = 3; g.stroke();
      const [sx, sy] = this.mapXf(pts[0].x, pts[0].z);
      g.fillStyle = '#fff'; g.fillRect(sx - 3, sy - 3, 6, 6);
    } else {
      g.strokeStyle = 'rgba(240,210,160,0.9)'; g.lineWidth = 6;
      let [a, b] = this.mapXf(0, -470), [c, d] = this.mapXf(0, 280);
      g.beginPath(); g.moveTo(a, b); g.lineTo(c, d); g.stroke();
      [a, b] = this.mapXf(-260, 0); [c, d] = this.mapXf(260, 0);
      g.beginPath(); g.moveTo(a, b); g.lineTo(c, d); g.stroke();
    }
    this.mapBg = bg;
    this.mapCtx = ctx;
  }

  drawMinimap(carStates) {
    const ctx = this.mapCtx, cv = this.app.hud.map;
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.drawImage(this.mapBg, 0, 0);
    for (const [id, s] of carStates) {
      const [x, y] = this.mapXf(s.x, s.z);
      const me = id === this.you;
      ctx.fillStyle = s.f & F.WRECK ? '#555' : me ? '#b8ff3a' : this.names.get(id)?.endsWith('(bot)') || id.startsWith('ai') ? '#ff7a2a' : '#4ad0ff';
      ctx.beginPath(); ctx.arc(x, y, me ? 5 : 3.5, 0, Math.PI * 2); ctx.fill();
      if (me) { ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5; ctx.stroke(); }
    }
  }

  // -------------------------------------------------------------- network
  onSnapshot(s) {
    const now = performance.now() / 1000;
    s.recv = now;
    s.carMap = new Map(s.cars.map(c => [c[0], c]));
    s.trMap = new Map(s.tr.map(t => [t[0], t]));
    this.snaps.push(s);
    if (this.snaps.length > 30) this.snaps.shift();
    if (this.renderClock === null) this.renderClock = s.tm - INTERP;
    this.last = s;
    this.slow = s.ts || 1;
    this.storm = s.storm || 0;
    for (const e of s.ev || []) this.onEvent(e);
    if (s.me) this.reconcile(s);
    if (s.board) this.salvageBoard = s.board;
  }

  reconcile(s) {
    const me = s.me;
    const mine = s.carMap.get(this.you);
    if (!mine) return;
    const f = mine[6];
    const canPredict = (s.ph === 'race' || s.yph === 'run') && !(f & (F.WRECK | F.OUT | F.DONE));
    if (!this.local) this.local = newCarState(me.x, me.z, me.h);
    const L = this.local;
    const ox = L.x, oy = L.y, oz = L.z, oh = L.h;
    Object.assign(L, { x: me.x, y: me.y, z: me.z, h: me.h, vx: me.vx, vz: me.vz, vy: me.vy, air: me.air, airT: me.airT, ti: me.ti, juice: me.juice, ramp: me.ramp, drift: me.drift });
    this.history = this.history.filter(h => h.q > me.q);
    if (canPredict) {
      const env = this.gust(s.tm);
      for (const h of this.history) stepCar(L, h.k, STEP_DT, this.track, this.P, env);
      if (this.predicting) {
        this.offset.x += ox - L.x; this.offset.y += oy - L.y; this.offset.z += oz - L.z;
        this.hOffset += lerpAngle(0, oh - L.h, 1);
        if (this.offset.lengthSq() > 100) { this.offset.set(0, 0, 0); this.hOffset = 0; }
      }
    }
    this.predicting = canPredict;
    this.ownExtra = me;
  }

  gust(tm) {
    if (!this.track.storm) return null;
    const ang = tm * 0.15;
    const str = this.storm * (4 + 3 * Math.sin(tm * 1.7));
    return { gx: Math.cos(ang) * str, gz: Math.sin(ang) * str };
  }

  isMe(id) { return id === this.you; }

  onEvent(e) {
    const a = this.app.audio, r = this.app.radio;
    const name = (id) => `<b>${escapeHtml(this.names.get(id) || '?')}</b>`;
    const near = (x, z) => {
      const c = this.camPos;
      return Math.max(0, 1 - Math.hypot(c.x - x, c.z - z) / 160);
    };
    switch (e.e) {
      case 'go':
        this.banner('GO!', '', 'go'); a.beep(1320, 0.4);
        break;
      case 'scrap': {
        const kind = KIND_TEXT[e.k] || 'SCRAPPED';
        this.wreckModel(e.id, 1.2);
        this.fx.explosion(e.x, e.y, e.z, 7, this.cars.get(e.id)?.model.userData.color);
        this.feed(`${name(e.by)} <span class="k">${kind.toLowerCase()}</span> ${name(e.id)}${e.pay ? ' <span class="pay">PAYBACK</span>' : ''}`);
        if (this.isMe(e.by)) {
          this.banner('SCRAPPED!', `${escapeHtml(this.names.get(e.id) || '')} - ${kind}${e.pay ? ' - PAYBACK' : ''}`, 'scrap');
          this.popup(kind, 'juice', XP.scrap + (e.pay ? XP.payback : 0) + (e.k === 'deadstick' ? XP.deadstick : 0));
          a.crash(1); a.ding(660); this.shake = 0.6;
          if (e.pay) r.say('payback', null, true);
          else if (e.k === 'wall') r.say('scrapWall', null, true);
          else if (e.k === 'convoy') r.say('scrapConvoy', null, true);
          else if (e.k === 'deadstick') r.say('scrapDeadstick', null, true);
          else r.say('scrap', null, true);
        } else if (this.isMe(e.id)) {
          this.banner('YOU GOT SCRAPPED', `by ${escapeHtml(this.names.get(e.by) || '')} - steer the wreck!`, 'wrecked');
          a.crash(1.2); this.shake = 1;
          r.say('scrapped', null, true);
        } else {
          const k = near(e.x, e.z); if (k > 0) a.crash(0.5 * k);
        }
        break;
      }
      case 'wreck':
        this.wreckModel(e.id, 1);
        this.fx.explosion(e.x, e.y, e.z, 5, this.cars.get(e.id)?.model.userData.color);
        if (this.isMe(e.id)) {
          if (this.mode !== 'salvage') { this.banner('WRECKED', 'Deadstick: steer your wreck into a rival', 'wrecked'); r.say('selfWreck', null, true); }
          else this.banner('IMPACT!', 'Steer the wreck. Blowback when it\'s armed (E)', 'wrecked');
          a.crash(1.2); this.shake = 1;
        } else {
          const k = near(e.x, e.z); if (k > 0) a.crash(0.5 * k);
          if (this.mode !== 'salvage' && e.k !== 'elim') this.feed(`${name(e.id)} wrecked`);
        }
        break;
      case 'hit': {
        const c = this.cars.get(e.id);
        if (c) {
          const side = e.side === 'side' ? (Math.random() < 0.5 ? 'left' : 'right') : e.side;
          dentCar(c.model, side, Math.min(0.5, e.m * 2.2));
          this.kick(e.id, side, e.m);
          this.shed(c, side, e.dmg, 2);
          // throw the sparks from the corner that got hit
          const mp = c.model.position, h = c.model.rotation.y, S = c.model.userData.S;
          const fo = side === 'front' ? S.L / 2 : side === 'back' ? -S.L / 2 : 0, so = side === 'left' ? S.W / 2 : side === 'right' ? -S.W / 2 : 0;
          const px = mp.x + Math.sin(h) * fo + Math.cos(h) * so, pz = mp.z + Math.cos(h) * fo - Math.sin(h) * so;
          const k = Math.min(1, e.m * 8);
          this.fx.sparks(px, mp.y + 0.2, pz, 10 + k * 22, c.vx || 0, c.vz || 0, 0.7 + k * 0.6);
          this.fx.shrapnel(px, mp.y, pz, 2 + k * 9, c.vx || 0, c.vz || 0, c.model.userData.color, k > 0.4 ? 8 : 0, 0.6);
        }
        if (this.isMe(e.id)) { this.shake = Math.max(this.shake, Math.min(0.6, e.m * 4)); a.bump(); }
        break;
      }
      case 'scrape':
        {
          const c = this.cars.get(e.id);
          this.fx.sparks(e.x, this.groundAt(e.x, e.z) + 0.3, e.z, 14, (c?.vx || 0) * 0.8, (c?.vz || 0) * 0.8, 0.6);
          if (c) c.grind = 0.35;
        }
        if (this.myCar && Math.hypot(this.myCar.model.position.x - e.x, this.myCar.model.position.z - e.z) < 6) a.scrape();
        break;
      case 'bump':
        if (this.isMe(e.a) || this.isMe(e.b)) { a.bump(); this.shake = Math.max(this.shake, 0.3); }
        break;
      case 'stunt':
        if (this.isMe(e.id)) {
          if (e.k === 'near') { this.popup('NEAR MISS', 'juice', XP.near); a.whoosh(); if (Math.random() < 0.15) r.say('near'); }
          if (e.k === 'air') { this.popup(`AIR ${e.v}s`, 'juice', airXp(e.v)); a.ding(990); }
        }
        break;
      case 'boom': {
        this.fx.explosion(e.x, e.y, e.z, e.r);
        const k = near(e.x, e.z);
        if (k > 0) { a.boom(); this.shake = Math.max(this.shake, k * 1.2); }
        if (e.bb) { this.banner('BLOWBACK!', '', 'scrap'); r.say('blowback', null, true); }
        break;
      }
      case 'lap':
        if (this.isMe(e.id)) {
          this.popup(`LAP ${fmtTime(e.t)}`, 'lap'); a.ding(880);
          if (this.laps && e.n === this.laps - 1 && this.mode !== 'lastrig' && !this.lastLapSaid) { this.lastLapSaid = true; this.banner('FINAL LAP', '', 'go'); r.say('lastLap', null, true); }
        }
        break;
      case 'finish':
        if (this.isMe(e.id)) {
          const p = e.p;
          this.banner(p === 1 ? 'WINNER' : `${ordinal(p)} PLACE`, fmtTime(e.t), p === 1 ? 'go' : '');
          r.say(p === 1 ? 'win' : 'lose', null, true);
        } else if (e.p === 1) this.feed(`${name(e.id)} takes the win`);
        break;
      case 'elim':
        this.fx.explosion(e.x, e.y, e.z, 13, this.cars.get(e.id)?.model.userData.color);
        this.feed(`${name(e.id)} <span class="k">eliminated</span>`);
        if (this.isMe(e.id)) { this.banner('ELIMINATED', 'Last place gets the fireworks', 'wrecked'); r.say('elimMe', null, true); }
        else r.say('elim');
        break;
      case 'totaled':
        if (this.isMe(e.id)) { this.banner('TOTALED', 'Three wrecks and you\'re done', 'wrecked'); r.say('totaled', null, true); }
        break;
      case 'respawn':
        if (this.mode !== 'warpath') this.rebuildCar(e.id);
        break;
      case 'tr': {
        const t = this.traffic.get(e.id);
        if (t) { t.model.removeFromParent(); this.traffic.delete(e.id); }
        break;
      }
      case 'cash':
        this.popup('+' + money(e.v), 'cash');
        a.ding(500 + Math.min(800, e.n * 25));
        if (e.n === 15) r.say('bigSalvage', null, true);
        break;
      case 'mult':
        this.banner(`x${e.k} MULTIPLIER`, `now x${e.m}`, 'go'); a.ding(1200);
        break;
      case 'bbready':
        this.banner('BLOWBACK ARMED', 'Press E / Space to detonate', 'scrap'); r.say('bbReady', null, true); a.beep(1500, 0.3);
        break;
      case 'yarddone':
        this.banner(money(e.score), `${e.n} vehicles x${e.mult}`, 'go');
        break;
    }
  }

  wreckModel(id, amount) {
    const c = this.cars.get(id);
    if (!c) return;
    for (const side of ['front', 'left', 'right', 'back', 'top']) {
      if (Math.random() < 0.6) dentCar(c.model, side, 0.25 * amount);
      this.shed(c, side, amount, 4);
    }
    const p = c.model.position;
    this.fx.shrapnel(p.x, p.y, p.z, 16, c.vx || 0, c.vz || 0, c.model.userData.color, 26);
    c.smoke = 3;
  }

  // Knock loose parts off one side. Glass bursts, everything else flies.
  shed(c, side, damage, lift) {
    for (const p of breakParts(c.model, side, damage, this.scene)) {
      if (p.userData.part === 'glass') { this.fx.shrapnel(p.position.x, p.position.y - 0.8, p.position.z, 0, c.vx || 0, c.vz || 0, null, 16); p.removeFromParent(); }
      else this.fx.launch(p, c.vx || 0, lift, c.vz || 0);
    }
  }

  rebuildCar(id) {
    const c = this.cars.get(id);
    if (!c) return;
    const m = buildCar(c.carId, this.looks.get(id));
    m.position.copy(c.model.position);
    c.model.removeFromParent();
    this.scene.add(m);
    c.model = m;
    if (id === this.you) this.myCar = c;
  }

  ensureCar(id) {
    let c = this.cars.get(id);
    if (!c) {
      const carId = this.carIds.get(id) || 'bonesaw';
      const model = buildCar(carId, this.looks.get(id));
      this.scene.add(model);
      c = { id, carId, model, vx: 0, vz: 0, spin: 0, smoke: 0 };
      this.cars.set(id, c);
      if (id === this.you) this.myCar = c;
    }
    return c;
  }

  // ------------------------------------------------------------- frame
  update(dtReal) {
    const dt = Math.min(0.1, dtReal);
    // fixed-step input + prediction
    this.acc += dt;
    while (this.acc >= STEP_DT) {
      this.acc -= STEP_DT;
      if (this.you && !this.spectate) {
        const k = this.app.input.keys();
        this.keys = k;
        const q = ++this.seq;
        this.app.net.send({ t: 'i', q, k });
        this.history.push({ q, k });
        if (this.history.length > 180) this.history.shift();
        if (this.predicting && this.local) {
          stepCar(this.local, k, STEP_DT, this.track, this.P, this.gust(this.last ? this.last.tm : 0));
        }
      }
    }
    if (!this.snaps.length) { this.app.post.render(this.scene, this.camera); return; }
    // render clock follows the newest snapshot, at the server's time scale
    const newest = this.snaps[this.snaps.length - 1];
    const target = newest.tm + (performance.now() / 1000 - newest.recv) * this.slow - INTERP;
    this.renderClock += dt * this.slow;
    this.renderClock += (target - this.renderClock) * Math.min(1, dt * 3);
    if (Math.abs(target - this.renderClock) > 1) this.renderClock = target;
    // find bracketing snapshots
    let a = this.snaps[0], b = this.snaps[0];
    for (let i = 0; i < this.snaps.length - 1; i++) {
      if (this.snaps[i].tm <= this.renderClock && this.snaps[i + 1].tm >= this.renderClock) { a = this.snaps[i]; b = this.snaps[i + 1]; break; }
      if (this.snaps[i + 1].tm < this.renderClock) { a = b = this.snaps[i + 1]; }
    }
    const t = b.tm > a.tm ? Math.min(1, Math.max(0, (this.renderClock - a.tm) / (b.tm - a.tm))) : 1;
    const states = new Map();
    for (const [id, cb] of b.carMap) {
      const ca = a.carMap.get(id) || cb;
      states.set(id, {
        x: ca[1] + (cb[1] - ca[1]) * t, y: ca[2] + (cb[2] - ca[2]) * t, z: ca[3] + (cb[3] - ca[3]) * t,
        h: lerpAngle(ca[4], cb[4], t), v: cb[5], f: cb[6], roll: ca[7] + (cb[7] - ca[7]) * t, pitch: ca[8] + (cb[8] - ca[8]) * t,
        heat: cb[9], juice: cb[10], jmax: cb[11], lap: cb[12], place: cb[13], scraps: cb[14], dmg: cb[15], slip: cb[16],
      });
    }
    // our own car: predicted, with the correction smoothed out
    const decay = Math.exp(-dt * 8);
    this.offset.multiplyScalar(decay);
    this.hOffset *= decay;
    if (this.you && this.predicting && this.local && states.has(this.you)) {
      const s = states.get(this.you);
      const latest = newest.carMap.get(this.you);
      s.x = this.local.x + this.offset.x; s.y = this.local.y + this.offset.y; s.z = this.local.z + this.offset.z;
      s.h = this.local.h + this.hOffset;
      s.v = this.local.vx * Math.sin(this.local.h) + this.local.vz * Math.cos(this.local.h);
      s.f = (latest[6] & ~(F.BOOST | F.AIR | F.DRIFT)) | (this.local.boosting ? F.BOOST : 0) | (this.local.air ? F.AIR : 0) | (this.local.drift ? F.DRIFT : 0);
      s.juice = this.local.juice;
      s.slip = this.local.slip || 0;
      s.roll = 0; s.pitch = 0;
    }
    for (const [id, s] of states) this.applyCar(this.ensureCar(id), s, dt);
    // cars that vanished from snapshots
    for (const [id, c] of this.cars) if (!states.has(id)) c.model.visible = false;
    this.applyTraffic(a, b, t, dt);
    if (this.world.pickups && newest.picks) newest.picks.forEach((g, k) => { this.world.pickups[k].visible = !g; this.world.pickups[k].rotation.y += dt * 2; });
    // focus car for the camera
    let focusId = this.you;
    if (!focusId || !states.has(focusId)) focusId = this.msg.watch && states.has(this.msg.watch) ? this.msg.watch : [...states.entries()].sort((x, y) => x[1].place - y[1].place)[0]?.[0];
    const fs = states.get(focusId);
    if (fs) this.updateCamera(fs, dt);
    this.updateEnv(dt);
    this.fx.update(dt, this.camera);
    this.updateHud(states, newest);
    this.drawMinimap(states);
    // engine
    const me = states.get(this.you);
    if (me && this.P) this.app.audio.engine(me.v, this.P.maxSpeed, !!(me.f & F.BOOST), !!(this.keys & KEY.UP), !!(me.f & (F.WRECK | F.OUT)));
    this.app.post.render(this.scene, this.camera, { storm: this.storm, boost: me && (me.f & F.BOOST) ? 1 : 0, slow: this.slow < 0.9 ? 1 : 0, shocks: this.fx.shocks });
  }

  // Ground height including ramps, for any point.
  surfaceY(x, z, hintObj) {
    const o = hintObj || {};
    locate(this.track, x, z, o.i ?? -1, o);
    return o.y + (o.ramp || 0) * RAMP_HEIGHT;
  }

  // Pitch and roll: the chassis follows slopes and ramps, noses along its
  // flight path in the air, squats and dives under throttle and brakes, leans
  // in corners, and gets kicked by impacts. Spring-damped so it settles.
  tiltCar(c, s, dt) {
    if (c.pitch === undefined) { c.pitch = 0; c.roll = 0; c.pv = 0; c.rv = 0; c.heave = 0; c.hv = 0; c.lastV = s.v || 0; c.lastH = s.h; c.locF = {}; c.locB = {}; c.locL = {}; c.locR = {}; }
    if (dt <= 0) return;
    if (s.f & F.WRECK) { c.pitch += (0 - c.pitch) * Math.min(1, dt * 5); c.roll += (0 - c.roll) * Math.min(1, dt * 5); return; }
    const fx = Math.sin(s.h), fz = Math.cos(s.h), rx = -fz, rz = fx;
    const L = 1.8, W = 1.0;
    let tp, tr;
    const v = s.v || 0;
    if (s.f & F.AIR) {
      const hs = Math.max(8, Math.abs(v));
      tp = -Math.atan2(c.vy || 0, hs) * 0.8;
      tr = c.roll * 0.98;
    } else {
      const yf = this.surfaceY(s.x + fx * L, s.z + fz * L, c.locF), yb = this.surfaceY(s.x - fx * L, s.z - fz * L, c.locB);
      const yl = this.surfaceY(s.x - rx * W, s.z - rz * W, c.locL), yr = this.surfaceY(s.x + rx * W, s.z + rz * W, c.locR);
      tp = -Math.atan2(yf - yb, L * 2);
      tr = Math.atan2(yr - yl, W * 2);
      // weight transfer
      const acc = (v - c.lastV) / dt;
      let yaw = s.h - c.lastH; while (yaw > Math.PI) yaw -= Math.PI * 2; while (yaw < -Math.PI) yaw += Math.PI * 2;
      const lat = v * yaw / dt;
      tp += Math.max(-0.07, Math.min(0.07, -acc * 0.0035));
      tr += Math.max(-0.09, Math.min(0.09, lat * 0.0028));
      if (s.f & F.BOOST) tp -= 0.025;
    }
    c.lastV = v; c.lastH = s.h;
    const k = 120, d = 16;
    // sub-stepped so the springs stay stable even at low frame rates
    const n = Math.min(20, Math.ceil(dt / 0.008)), h = dt / n;
    for (let i = 0; i < n; i++) {
      c.pv += ((tp - c.pitch) * k - c.pv * d) * h;
      c.rv += ((tr - c.roll) * k - c.rv * d) * h;
      c.hv += ((0 - c.heave) * 160 - c.hv * 14) * h;
      c.pitch += c.pv * h; c.roll += c.rv * h; c.heave += c.hv * h;
    }
    c.pitch = Math.max(-0.6, Math.min(0.6, c.pitch)); c.roll = Math.max(-0.5, Math.min(0.5, c.roll));
    c.heave = Math.max(-0.4, Math.min(0.4, c.heave));
    // landing thump
    if (c.wasAir && !(s.f & F.AIR)) { c.hv -= 3; c.pv -= 1.5; }
    c.wasAir = !!(s.f & F.AIR);
  }

  kick(id, side, m) {
    const c = this.cars.get(id);
    if (!c || c.pitch === undefined) return;
    const k = Math.min(6, 2 + m * 30);
    if (side === 'front') c.pv += k; else if (side === 'back') c.pv -= k;
    else if (side === 'left') c.rv -= k; else if (side === 'right') c.rv += k;
    else c.rv += (Math.random() - 0.5) * k * 2;
    c.hv += k * 0.2;
  }

  applyCar(c, s, dt) {
    const m = c.model;
    const prev = m.position.clone();
    m.visible = !(s.f & F.OUT) || (s.f & F.WRECK);
    if (s.f & F.GHOST) m.visible = Math.floor(performance.now() / 90) % 2 === 0;
    m.position.set(s.x, s.y, s.z);
    if (dt > 0) { c.vx = (s.x - prev.x) / dt; c.vz = (s.z - prev.z) / dt; c.vy = (s.y - prev.y) / dt; }
    const body = m.userData.body;
    this.tiltCar(c, s, dt);
    m.rotation.order = 'YXZ';
    m.rotation.set(c.pitch, s.h, c.roll);
    if (s.f & F.WRECK) {
      body.rotation.set(s.pitch, 0, s.roll);
      body.position.y = 0.6;
    } else {
      // the body slides out a little relative to the wheels when drifting
      const slipYaw = Math.max(-0.45, Math.min(0.45, -(s.slip || 0) * 0.05));
      body.rotation.set(0, slipYaw, 0);
      body.position.y = c.heave || 0;
    }
    // wheels spin, the front pair steers, and they stay planted while the body bobs
    const yawRate = dt > 0 ? lerpAngle(0, s.h - (c.prevH ?? s.h), 1) / dt : 0; c.prevH = s.h;
    const steer = Math.max(-0.5, Math.min(0.5, yawRate * 0.32 - (s.slip || 0) * 0.04));
    c.steer = (c.steer || 0) + (steer - (c.steer || 0)) * Math.min(1, dt * 10);
    for (const w of m.userData.wheels) {
      const u = w.userData;
      w.children[0].rotation.x += (s.v || 0) * dt / u.r;
      if (u.end === 'front') w.rotation.y = c.steer;
      w.position.y = u.y0 - (s.f & F.WRECK ? 0 : Math.max(-0.12, Math.min(0.12, c.heave || 0))) - (s.f & F.AIR && !(s.f & F.WRECK) ? 0.09 : 0);
    }
    for (const b of m.userData.brakes) b.visible = !!(s.f & F.BRAKE) && !(s.f & F.WRECK);
    const boosting = !!(s.f & F.BOOST);
    for (const f of m.userData.flames) {
      f.visible = boosting;
      if (boosting) { const k = 0.85 + Math.random() * 0.35; f.scale.y = f.scale.x * k; }
    }
    // effects
    const speed = Math.abs(s.v || 0);
    const skidding = !(s.f & (F.WRECK | F.AIR)) && ((s.f & F.DRIFT) || ((s.f & F.BRAKE) && speed > 18) || Math.abs(s.slip || 0) > 4);
    if (skidding) {
      const fx = Math.sin(s.h), fz = Math.cos(s.h), rx = -fz, rz = fx;
      const S = m.userData.S;
      const back = S ? S.L * 0.34 : 1.6, half = S ? (S.wide || S.W) / 2 - 0.05 : 0.9;
      const bx = s.x - fx * back, bz = s.z - fz * back;
      if (c.lastSkid && Math.hypot(bx - c.lastSkid[0], bz - c.lastSkid[1]) < 6) {
        const d = Math.hypot(bx - c.lastSkid[0], bz - c.lastSkid[1]);
        if (d > 0.7) {
          const mh = Math.atan2(bx - c.lastSkid[0], bz - c.lastSkid[1]);
          const mx = (bx + c.lastSkid[0]) / 2, mz = (bz + c.lastSkid[1]) / 2;
          const y = this.surfaceY(mx, mz, c.locB);
          for (const sd of [-1, 1]) this.skids.add(mx + rx * half * sd, y, mz + rz * half * sd, mh, d);
          c.lastSkid = [bx, bz];
        }
      } else c.lastSkid = [bx, bz];
    } else c.lastSkid = null;
    if (!(s.f & F.WRECK) && !(s.f & F.AIR) && (speed > 25 || (s.f & F.DRIFT)) && Math.random() < (s.f & F.DRIFT ? 0.7 : 0.2)) {
      const back = -2;
      const sd = (Math.random() < 0.5 ? -1 : 1) * 0.85;
      this.fx.dust(s.x + Math.sin(s.h) * back - Math.cos(s.h) * sd, s.y, s.z + Math.cos(s.h) * back + Math.sin(s.h) * sd, c.vx, c.vz, s.f & F.DRIFT ? 1.3 : 0.85);
      if (skidding) this.fx.tyreSmoke(s.x + Math.sin(s.h) * back - Math.cos(s.h) * sd, s.y, s.z + Math.cos(s.h) * back + Math.sin(s.h) * sd, c.vx, c.vz);
    }
    if (boosting) for (let i = 0; i < 2; i++) this.fx.boostTrail(s.x - Math.sin(s.h) * 2.6, s.y + 0.5, s.z - Math.cos(s.h) * 2.6, m.userData.flame, c.vx, c.vz);
    // still grinding along the rail
    if (c.grind > 0) { c.grind -= dt; if (Math.random() < 0.6) this.fx.sparks(s.x + (Math.random() - 0.5) * 2, s.y + 0.3, s.z + (Math.random() - 0.5) * 2, 4, c.vx, c.vz, 0.4); }
    // a wreck sliding on its roof throws sparks and burns
    if ((s.f & F.WRECK) && speed > 6 && s.y < this.groundAt(s.x, s.z, c.locF || {}) + 0.4) this.fx.sparks(s.x, s.y, s.z, 3, c.vx, c.vz, 0.4);
    if (s.f & F.WRECK) this.fx.flame(s.x, s.y + 0.3, s.z, c.vx, c.vz, 1.1);
    if (c.smoke > 0 || s.dmg > 0.6 || (s.f & F.WRECK)) {
      c.smoke -= dt;
      if (Math.random() < 0.5) this.fx.smoke(s.x + Math.sin(s.h) * 1.3, s.y + 0.4, s.z + Math.cos(s.h) * 1.3, 0.16, c.vx, c.vz);
    }
    c.state = s;
  }

  applyTraffic(a, b, t, dt) {
    const seen = new Set();
    for (const [id, tb] of b.trMap) {
      seen.add(id);
      const ta = a.trMap.get(id) || tb;
      let tm = this.traffic.get(id);
      if (!tm || tm.type !== tb[1]) {
        if (tm) tm.model.removeFromParent();
        const model = buildTraffic(tb[1]);
        this.scene.add(model);
        tm = { model, type: tb[1], smoke: 0 };
        this.traffic.set(id, tm);
      }
      const m = tm.model;
      // teleports (recycled traffic) snap rather than slide
      const jump = Math.abs(ta[2] - tb[2]) + Math.abs(ta[4] - tb[4]) > 40;
      const k = jump ? 1 : t;
      m.position.set(ta[2] + (tb[2] - ta[2]) * k, ta[3] + (tb[3] - ta[3]) * k, ta[4] + (tb[4] - ta[4]) * k);
      const th = lerpAngle(ta[5], tb[5], k);
      if (!tm.locF) { tm.locF = {}; tm.locB = {}; }
      const hl = TRAFFIC_TYPES[tb[1]].len * 0.4;
      const yf = this.surfaceY(m.position.x + Math.sin(th) * hl, m.position.z + Math.cos(th) * hl, tm.locF);
      const yb = this.surfaceY(m.position.x - Math.sin(th) * hl, m.position.z - Math.cos(th) * hl, tm.locB);
      m.rotation.order = 'YXZ';
      m.rotation.set(-Math.atan2(yf - yb, hl * 2), th, 0);
      const body = m.userData.body;
      body.rotation.z = tb[7] || 0;
      if (tb[6]) {
        if (!tm.loose) { tm.loose = true; tm.smoke = 4; body.traverse(o => { if (o.isMesh) o.material = charMaterial(o.material); });
          this.fx.sparks(m.position.x, m.position.y + 0.6, m.position.z, 20, 0, 0, 1.1); this.fx.shrapnel(m.position.x, m.position.y + 0.5, m.position.z, 10, 0, 0, null, 12); }
        if (tm.smoke > 0) { tm.smoke -= dt; if (Math.random() < 0.3) this.fx.smoke(m.position.x, m.position.y + 1, m.position.z, 0.14); if (tm.type === 2) this.fx.flame(m.position.x, m.position.y + 1, m.position.z, 0, 0, 2); }
      }
      m.visible = true;
    }
    for (const [id, tm] of this.traffic) if (!seen.has(id)) { tm.model.removeFromParent(); this.traffic.delete(id); }
  }

  updateCamera(s, dt) {
    const cam = this.camera;
    const fwd = new THREE.Vector3(Math.sin(s.h), 0, Math.cos(s.h));
    const pos = new THREE.Vector3(s.x, s.y, s.z);
    const wreck = s.f & F.WRECK;
    let want, look;
    if (wreck) {
      // crash cam: swing round the wreck
      this.wreckCamA += dt * 0.6;
      const r = 13;
      want = pos.clone().add(new THREE.Vector3(Math.cos(this.wreckCamA) * r, (this.mode === "salvage" ? 9 : 5) + s.y * 0.2, Math.sin(this.wreckCamA) * r));
      look = pos.clone().add(new THREE.Vector3(0, 1, 0));
    } else if (this.camMode === 1) {
      want = pos.clone().addScaledVector(fwd, 0.6).add(new THREE.Vector3(0, 1.5, 0));
      look = pos.clone().addScaledVector(fwd, 30).add(new THREE.Vector3(0, 1.2, 0));
    } else {
      const sp = Math.min(1, Math.abs(s.v) / 80);
      const back = 7.5 + sp * 2.5;
      // mouse look swings the camera round the car, then drifts back behind it
      const L = this.look;
      L.idle += dt;
      if (L.idle > 1.2) { const f = Math.exp(-dt * 2.5); L.yaw *= f; L.pitch *= f; }
      const cy = Math.cos(L.yaw), sy = Math.sin(L.yaw);
      const dir = new THREE.Vector3(fwd.x * cy + fwd.z * sy, 0, -fwd.x * sy + fwd.z * cy);
      const elev = 3 + sp * 0.4 + L.pitch * 8;
      want = pos.clone().addScaledVector(dir, -back * Math.cos(L.pitch * 0.8)).add(new THREE.Vector3(0, elev, 0));
      look = pos.clone().addScaledVector(dir, 6 * Math.max(0, Math.cos(L.yaw))).add(new THREE.Vector3(0, 1.2, 0));
      this.wreckCamA = Math.atan2(want.z - pos.z, want.x - pos.x);
    }
    const k = this.camMode === 1 && !wreck ? 1 : 1 - Math.exp(-dt * (wreck ? 2 : 9));
    if (!this.camInit) { this.camInit = true; this.camPos.copy(want); this.camLook.copy(look); }
    this.camPos.lerp(want, k);
    this.camLook.lerp(look, this.camMode === 1 && !wreck ? 1 : 1 - Math.exp(-dt * 12));
    // keep the camera above the road
    const gy = this.groundAt(this.camPos.x, this.camPos.z, this.camLoc ||= {}) + 0.8;
    if (this.camPos.y < gy) this.camPos.y = gy;
    cam.position.copy(this.camPos);
    if (this.shake > 0) {
      cam.position.x += (Math.random() - 0.5) * this.shake * 0.6;
      cam.position.y += (Math.random() - 0.5) * this.shake * 0.6;
      this.shake = Math.max(0, this.shake - dt * 2.5);
    }
    cam.lookAt(this.camLook);
    const boost = s.f & F.BOOST ? 1 : 0;
    const fov = 66 + Math.min(1, Math.abs(s.v) / 90) * 12 + boost * 7;
    cam.fov += (fov - cam.fov) * Math.min(1, dt * 4);
    cam.updateProjectionMatrix();
    // sun shadow box follows the action
    const sun = this.world.lights.sun;
    sun.position.set(pos.x - 120, pos.y + 160, pos.z - 150);
    sun.target.position.copy(pos);
    this.focus = s;
  }

  updateEnv(dt) {
    const fog = this.scene.fog;
    const base = this.mode === 'salvage' ? 0.002 : 0.0014;
    flameTime.value = (performance.now() / 1000) % 100;
    haze.z = (performance.now() / 1000) % 3600;
    // haze pools at the level of the road around the camera
    { const g = this.groundAt(this.camera.position.x, this.camera.position.z, this.hazeLoc ||= {}); haze.x = this.hazeInit ? haze.x + (g - haze.x) * Math.min(1, dt * 1.5) : g; this.hazeInit = true; }
    fog.density += ((base + this.storm * 0.016) - fog.density) * Math.min(1, dt);
    this.world.sky.material.uniforms.storm.value = this.storm;
    this.world.sky.position.copy(this.camera.position);
    if (this.storm > 0.05) {
      const t = this.last ? this.last.tm : 0;
      this.fx.storm(this.storm, this.camera, { x: Math.cos(t * 0.15), z: Math.sin(t * 0.15) });
      if (this.storm > 0.3 && !this.stormSaid) { this.stormSaid = true; this.app.radio.say('storm', null, true); }
    } else this.stormSaid = false;
  }

  updateHud(states, snap) {
    const h = this.app.hud;
    const me = states.get(this.you) || this.focus;
    const total = states.size;
    if (!me) return;
    // countdown
    if (snap.ph === 'countdown' || snap.yph === 'countdown') {
      const n = Math.ceil(-snap.tm);
      if (n !== this.countdownShown && n > 0 && n <= 3) { this.countdownShown = n; this.banner(String(n), '', 'count'); this.app.audio.beep(660); }
    }
    const kmh = Math.round(Math.abs(me.v) * 3.6);
    h.speed.textContent = kmh;
    const jmax = me.jmax || 1;
    h.juiceWrap.style.width = `${Math.round(160 + (jmax - 1) * 110)}px`;
    h.juiceFill.style.width = `${Math.max(0, Math.min(100, (me.juice / jmax) * 100))}%`;
    h.juiceWrap.classList.toggle('boost', !!(me.f & F.BOOST));
    h.juiceWrap.classList.toggle('full', me.juice >= jmax - 0.01);
    h.heat.textContent = 'HEAT x' + (me.heat || 1);
    h.heat.className = 'heat h' + (me.heat || 1);
    if (me.heat === 4 && !this.heatSaid) { this.heatSaid = true; this.app.radio.say('heatMax', null, true); }
    if (me.heat < 4) this.heatSaid = false;
    // tags
    const tags = [];
    if (me.f & F.ONCOMING) tags.push('<span class="tag onc">ONCOMING</span>');
    if (me.f & F.DRAFT) tags.push('<span class="tag draft">DRAFT</span>');
    if (me.f & F.DRIFT) tags.push('<span class="tag drift">SLIDE</span>');
    if (me.f & F.AIR) tags.push('<span class="tag air">AIR</span>');
    h.tags.innerHTML = tags.join('');
    const ex = this.ownExtra || {};
    let left = '', right = '';
    if (this.mode === 'salvage') {
      left = `<div class="big">${money((snap.cash || 0) * (snap.mult || 1))}</div><div>${snap.n || 0} vehicles &middot; x${snap.mult || 1}</div>`;
      const bb = snap.bb === 2 ? 'BLOWBACK USED' : snap.bb === 1 ? '<span class="armed">BLOWBACK ARMED - E</span>' : (me.f & F.WRECK ? 'BLOWBACK CHARGING' : 'E: bail out');
      right = `<div>${bb}</div>` + (this.salvageBoard && this.salvageBoard.length > 1 ? '<div class="board">' + this.salvageBoard.slice().sort((x, y) => y[2] - x[2]).map(r => `<div>${escapeHtml(r[1])} ${money(r[2])}${r[3] ? ' &#10003;' : ''}</div>`).join('') + '</div>' : '');
    } else if (this.mode === 'warpath') {
      const hp = ex.hp ?? 3;
      left = `<div class="big">${Math.max(0, Math.ceil(snap.tl))}<small>s</small></div><div>${'&#9679;'.repeat(Math.max(0, hp))}${'&#9675;'.repeat(Math.max(0, 3 - hp))} lives</div>`;
      right = `<div class="big">${me.scraps}</div><div>SCRAPS</div>`;
    } else if (this.mode === 'dustlap') {
      left = `<div class="big">${fmtTime(Math.max(0, ex.lapT || 0) * 1000)}</div><div>LAP ${Math.min(me.lap, this.laps)}/${this.laps}</div>`;
      right = `<div>BEST ${fmtTime((ex.best || 0) * 1000)}</div><div>LAST ${fmtTime((ex.last || 0) * 1000)}</div>`;
    } else {
      const alive = [...states.values()].filter(s => !(s.f & F.OUT)).length;
      const lapTxt = this.mode === 'lastrig' ? `LAP ${me.lap} &middot; ${alive} LEFT` : `LAP ${Math.min(me.lap, this.laps)}/${this.laps}`;
      left = `<div class="big">${me.place}<small>/${this.mode === 'lastrig' ? alive : total}</small></div><div>${lapTxt}</div>`;
      right = `<div class="big">${me.scraps}</div><div>SCRAPS</div><div class="small">${fmtTime(Math.max(0, ex.lapT || 0) * 1000)}</div>`;
    }
    if (left !== this.lastLeft) { h.left.innerHTML = left; this.lastLeft = left; }
    if (right !== this.lastRight) { h.right.innerHTML = right; this.lastRight = right; }
  }

  mouseLook(dx, dy) {
    const L = this.look;
    L.yaw = Math.max(-Math.PI, Math.min(Math.PI, L.yaw - dx * 0.005));
    L.pitch = Math.max(-0.12, Math.min(0.9, L.pitch + dy * 0.004));
    L.idle = 0;
  }

  resize() {
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    this.app.audio.silenceEngine();
    this.scene.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) { const ms = Array.isArray(o.material) ? o.material : [o.material]; for (const m of ms) { if (m.map) m.map.dispose(); m.dispose(); } }
    });
    this.app.hud.root.hidden = true;
    haze.y = 0;
  }
}

// A soft studio-style reflection map so paint and metal pick up highlights.
export function envMap(app) {
  if (!app.env) {
    const pm = new THREE.PMREMGenerator(app.renderer);
    app.env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    pm.dispose();
  }
  return app.env;
}

function ordinal(n) { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
export function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
export { fmtTime, money };
