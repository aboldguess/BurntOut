// Authoritative simulation for the circuit modes: Run, Warpath, Last Rig
// Rolling, Dust Lap and Showdown. One instance per match.
import { buildTrack, pointAt, locate, STEP, rng } from '../shared/track.js';
import { stepCar, newCarState, capsuleHit, speedOf, KEY } from '../shared/physics.js';
import { carParams, CARS, CAR_BY_ID, TRAFFIC_TYPES } from '../shared/cars.js';
import { MODES, F } from '../shared/modes.js';

const AI_NAMES = ['Rattlejaw', 'Mother Sump', 'Kid Gasket', 'Piston Pete', 'Ash Widow', 'Dry Gulch', 'Tin Saint', 'Bolt Annie',
  'Scab', 'Vulture Vic', 'Hexnut', 'Granny Torque', 'Crankcase', 'Dune Baron', 'Sister Rust', 'Two-Stroke'];

const COUNTDOWN = 4;
const WRECK_TIME = 3.0;
const GHOST_TIME = 2.0;
const SHOVE_WINDOW = 2.5;

function wrapAngle(a) { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; }

export class RaceWorld {
  constructor({ mode, trackId, laps, entrants, aiCount, seed = Date.now() }) {
    this.mode = mode;
    this.def = MODES[mode];
    this.track = buildTrack(trackId);
    this.L = this.track.length;
    this.laps = mode === 'lastrig' ? 99 : (laps || this.def.laps || 3);
    this.rand = rng(seed);
    this.time = -COUNTDOWN;
    this.phase = 'countdown';
    this.events = [];
    this.cars = [];
    this.timeLeft = this.def.time || 0;
    this.finishOrder = [];
    this.eliminated = [];
    this.lapsDone = 0;
    this.storm = 0;
    this.gust = { gx: 0, gz: 0 };
    this.timeScale = 1;
    this.slowT = 0;
    this.bestLaps = [];

    const list = entrants.slice(0, this.def.maxCars);
    let want = this.def.ai ? Math.min(this.def.maxCars, Math.max(list.length, (mode === 'showdown' ? 2 : aiCount + list.length))) : list.length;
    const usedNames = new Set();
    const pool = CARS.filter(c => c.cls !== 'rig');
    while (list.length < want) {
      let name;
      do { name = AI_NAMES[Math.floor(this.rand() * AI_NAMES.length)]; } while (usedNames.has(name) && usedNames.size < AI_NAMES.length);
      usedNames.add(name);
      const car = pool[Math.floor(this.rand() * pool.length)].id;
      list.push({ id: 'ai' + list.length, name, car, human: false });
    }
    // grid: humans at the back so the field is in front of them (it's a brawl)
    const order = [...list.filter(e => !e.human), ...list.filter(e => e.human)];
    order.forEach((e, k) => this.addCar(e, k));
    this.spawnTraffic();
  }

  addCar(e, k) {
    const carId = CAR_BY_ID[e.car] && CAR_BY_ID[e.car].cls !== 'rig' ? e.car : 'bonesaw';
    const P = carParams(carId, e.up);
    const row = Math.floor(k / 2), col = k % 2;
    const s = this.L - 12 - row * 10;
    const hw = this.track.halfWidth;
    const p = pointAt(this.track, s, hw * (col ? 0.72 : 0.28));
    const st = newCarState(p.x, p.z, p.h);
    st.y = p.y;
    st.ti = p.i;
    const c = {
      id: e.id, name: e.name, human: !!e.human, carId, look: e.look, up: e.up, P, base: { ...P }, st,
      lap: 1, prog: s - this.L, maxLapIdx: -1, lastS: s,
      heat: 1, juiceMax: 1, scraps: 0, wrecks: 0, dmg: 0, out: false, finished: false, finishT: 0,
      wreck: null, ghost: 0, lastHitBy: null, lastHitT: -99, nemesis: null,
      keys: 0, inputQ: [], ackSeq: 0, lapStart: 0, bestLap: 0, lastLap: 0, place: k + 1,
      flags: 0, oncoming: false, drafting: false, nearMiss: new Map(), airAward: 0,
      ai: e.human ? null : { lane: 0.3 + this.rand() * 0.45, aggro: 0.3 + this.rand() * 0.6, skill: 0.92 + this.rand() * 0.08, think: 0, ramT: 0, target: null },
    };
    st.juice = 0.3;
    this.cars.push(c);
  }

  spawnTraffic() {
    this.traffic = [];
    if (!this.def.traffic) return;
    const hw = this.track.halfWidth;
    const lanes = [
      { lat: hw * 0.27, dir: 1, speed: 19 }, { lat: hw * 0.75, dir: 1, speed: 15 },
      { lat: -hw * 0.27, dir: -1, speed: 21 }, { lat: -hw * 0.75, dir: -1, speed: 17 },
    ];
    this.lanes = lanes;
    const perLane = Math.max(4, Math.round(this.L / 260));
    let id = 0;
    lanes.forEach((ln, li) => {
      for (let k = 0; k < perLane; k++) {
        const s = ((k + 0.3 + this.rand() * 0.4) / perLane) * this.L;
        // keep the start straight clear
        if (s > this.L - 220 || s < 80) continue;
        const type = this.pickType();
        this.traffic.push(this.makeTraffic(id++, type, li, s));
      }
    });
  }

  pickType() {
    const r = this.rand();
    if (r < 0.35) return 0; if (r < 0.58) return 1; if (r < 0.72) return 2; if (r < 0.86) return 3; return 4;
  }

  makeTraffic(id, typeIdx, lane, s) {
    const T = TRAFFIC_TYPES[typeIdx];
    const ln = this.lanes[lane];
    const p = pointAt(this.track, s, ln.lat);
    return { id, typeIdx, T, lane, s, x: p.x, y: p.y, z: p.z, h: ln.dir > 0 ? p.h : p.h + Math.PI,
      vx: 0, vz: 0, loose: false, looseT: 0, spin: 0, roll: 0, pitch: 0, rollV: 0, ti: p.i, hitBy: null, burnt: false };
  }

  queueInput(id, seq, keys) {
    const c = this.cars.find(x => x.id === id);
    if (!c) return;
    c.inputQ.push([seq, keys]);
    if (c.inputQ.length > 30) c.inputQ.splice(0, c.inputQ.length - 8);
  }

  emit(e) { this.events.push(e); if (this.onEvent) this.onEvent(e); }

  step(dtReal) {
    // solo-player slow motion while your own wreck plays out
    const dt = dtReal * this.timeScale;
    this.time += dt;
    if (this.phase === 'countdown') {
      for (const c of this.cars) if (c.human) { const q = c.inputQ.shift(); if (q) c.ackSeq = q[0]; }
      if (this.time >= 0) { this.phase = 'race'; this.emit({ e: 'go' }); for (const c of this.cars) c.lapStart = 0; }
      return;
    }
    if (this.phase === 'done') {
      this.stepTraffic(dt);
      return;
    }
    this.updateStorm(dt);
    for (const c of this.cars) {
      if (c.out) continue;
      if (c.human) {
        const q = c.inputQ.shift();
        if (q) { c.ackSeq = q[0]; c.keys = q[1]; }
      } else if (!c.finished) {
        c.keys = this.aiThink(c, dt);
      } else {
        c.keys = KEY.UP;
      }
      if (c.finished && c.human) c.keys = KEY.UP;
      if (c.wreck) this.stepWreck(c, dt);
      else {
        stepCar(c.st, c.keys, dt, this.track, c.P, this.gust);
        this.afterDrive(c, dt);
      }
      if (c.ghost > 0) c.ghost -= dt;
    }
    this.collideCars(dt);
    this.stepTraffic(dt);
    this.collideTraffic(dt);
    this.updateProgress(dt);
    this.modeRules(dt);
    // time scale
    if (this.slowT > 0) { this.slowT -= dtReal; this.timeScale = this.slowT > 0 ? 0.33 : 1; }
  }

  updateStorm(dt) {
    if (!this.track.storm) { this.storm = 0; return; }
    // a storm front every ~75 s, lasting ~25 s
    const t = this.time % 75;
    const target = t > 40 && t < 65 ? 1 : 0;
    this.storm += (target - this.storm) * Math.min(1, dt * 0.4);
    const ang = this.time * 0.15;
    const str = this.storm * (4 + 3 * Math.sin(this.time * 1.7));
    this.gust.gx = Math.cos(ang) * str;
    this.gust.gz = Math.sin(ang) * str;
  }

  heatMul(c) { return 1 + 0.25 * (c.heat - 1); }

  addJuice(c, amt) { c.st.juice = Math.min(c.juiceMax, c.st.juice + amt * this.heatMul(c)); }

  afterDrive(c, dt) {
    const st = c.st;
    const v = speedOf(st);
    // risky-driving Juice
    c.oncoming = !st.air && st.lat < -1.2 && v > 25;
    if (c.oncoming) this.addJuice(c, 0.075 * dt);
    if (st.drift && v > 20) this.addJuice(c, 0.055 * dt);
    if (st.air) { this.addJuice(c, 0.12 * dt); c.airAward += dt; }
    else if (c.airAward > 0) {
      if (c.airAward > 0.5) this.emit({ e: 'stunt', id: c.id, k: 'air', v: Math.round(c.airAward * 10) / 10 });
      c.airAward = 0;
      if (st.landV < -22) this.addHit(c, 'down', 0.06);
    }
    // drafting: tucked in behind a rival
    c.drafting = false;
    if (v > 30) {
      const fx = Math.sin(st.h), fz = Math.cos(st.h);
      for (const o of this.cars) {
        if (o === c || o.out || o.wreck) continue;
        const dx = o.st.x - st.x, dz = o.st.z - st.z;
        const ahead = dx * fx + dz * fz;
        const side = Math.abs(dx * -fz + dz * fx);
        if (ahead > 4 && ahead < 18 && side < 2.2) { c.drafting = true; break; }
      }
      if (c.drafting) { this.addJuice(c, 0.09 * dt); st.vx += Math.sin(st.h) * 2.5 * dt; st.vz += Math.cos(st.h) * 2.5 * dt; }
    }
    // wall impacts
    if (st.wallHit > 2) {
      const shoved = c.lastHitBy && this.time - c.lastHitT < SHOVE_WINDOW;
      const limit = shoved ? 8.5 : 22;
      if (st.wallHit > limit && c.ghost <= 0) {
        this.wreckCar(c, shoved ? c.lastHitBy : null, shoved ? 'wall' : 'self', st.wallHit);
      } else if (st.wallHit > 5) {
        this.addHit(c, st.wallSide > 0 ? 'right' : 'left', st.wallHit / 120);
        this.emit({ e: 'scrape', id: c.id, x: r1(st.x), z: r1(st.z), m: r1(st.wallHit) });
      }
    }
  }

  addHit(c, side, amt) {
    c.dmg = Math.min(1, c.dmg + amt);
    this.emit({ e: 'hit', id: c.id, side, m: Math.round(amt * 100) / 100, dmg: Math.round(c.dmg * 100) / 100 });
  }

  wreckCar(c, byId, kind, impact) {
    if (c.wreck || c.out) return;
    const st = c.st;
    c.wreck = { t: 0, by: byId, kind, roll: 0, pitch: 0, rollV: (this.rand() - 0.5) * 14, pitchV: (this.rand() - 0.3) * 8, spinV: (this.rand() - 0.5) * 6 };
    st.vy = 5 + Math.min(14, impact * 0.35) + this.rand() * 4;
    st.air = true;
    st.boosting = false;
    c.wrecks++;
    c.heat = Math.max(1, c.heat - 1);
    c.juiceMax = 1 + 0.5 * (c.heat - 1);
    st.juice = Math.min(c.juiceMax, st.juice * 0.6);
    c.dmg = Math.min(1, c.dmg + 0.35);
    const attacker = byId ? this.cars.find(o => o.id === byId) : null;
    if (attacker && attacker !== c) {
      attacker.scraps++;
      const payback = attacker.nemesis === c.id;
      if (payback) attacker.nemesis = null;
      c.nemesis = attacker.id;
      attacker.heat = Math.min(4, attacker.heat + 1);
      attacker.juiceMax = 1 + 0.5 * (attacker.heat - 1);
      attacker.st.juice = attacker.juiceMax;
      if (this.mode === 'warpath' && attacker.human) this.timeLeft += 4;
      this.emit({ e: 'scrap', by: attacker.id, id: c.id, k: kind, pay: payback ? 1 : 0, x: r1(st.x), y: r1(st.y), z: r1(st.z) });
      if (this.humanCount() === 1 && attacker.human) this.slowT = Math.max(this.slowT, 0.5);
    } else {
      this.emit({ e: 'wreck', id: c.id, k: kind, x: r1(st.x), y: r1(st.y), z: r1(st.z) });
    }
    if (this.mode === 'warpath' && c.human) {
      c.hp = (c.hp ?? 3) - 1;
      if (c.hp <= 0) { c.totaled = true; this.emit({ e: 'totaled', id: c.id }); }
    }
    if (c.human && this.humanCount() === 1) this.slowT = 1.6;
  }

  humanCount() { return this.cars.filter(c => c.human && !c.out).length; }

  stepWreck(c, dt) {
    const st = c.st, w = c.wreck;
    w.t += dt;
    // Deadstick: nudge your tumbling wreck with the steering keys
    const sp = Math.hypot(st.vx, st.vz) || 1;
    const dirx = st.vx / sp, dirz = st.vz / sp;
    const steer = (c.keys & KEY.LEFT ? 1 : 0) - (c.keys & KEY.RIGHT ? 1 : 0);
    const auth = Math.max(0, 1 - w.t / 2.6) * 16;
    // left of travel direction = (dirz, -dirx)
    st.vx += dirz * steer * auth * dt;
    st.vz += -dirx * steer * auth * dt;
    if (c.ai && c.ai.target) {
      // AI aims wrecks at whoever is nearby too
      const t = this.cars.find(o => o.id === c.ai.target);
      if (t && !t.wreck) {
        const dx = t.st.x - st.x, dz = t.st.z - st.z;
        const side = dx * dirz - dz * dirx;
        st.vx += dirz * Math.sign(side) * auth * 0.5 * dt;
        st.vz += -dirx * Math.sign(side) * auth * 0.5 * dt;
      }
    }
    st.x += st.vx * dt; st.z += st.vz * dt;
    const loc = locate(this.track, st.x, st.z, st.ti);
    st.ti = loc.i; st.s = loc.s; st.lat = loc.lat;
    const g = loc.y;
    st.vy -= 32 * dt;
    st.y += st.vy * dt;
    if (st.y < g) {
      st.y = g;
      if (st.vy < -6) { st.vy = -st.vy * 0.35; w.rollV *= 0.7; w.pitchV *= 0.6; }
      else st.vy = 0;
      const f = Math.max(0, 1 - 2.2 * dt);
      st.vx *= f; st.vz *= f;
    }
    const hw = this.track.halfWidth - 1.2;
    if (Math.abs(loc.lat) > hw) {
      const side = Math.sign(loc.lat);
      const push = (Math.abs(loc.lat) - hw) * side;
      st.x -= loc.rx * push; st.z -= loc.rz * push;
      const vIn = (st.vx * loc.rx + st.vz * loc.rz) * side;
      if (vIn > 0) { st.vx -= loc.rx * side * vIn * 1.5; st.vz -= loc.rz * side * vIn * 1.5; }
    }
    w.roll += w.rollV * dt; w.pitch += w.pitchV * dt; st.h += w.spinV * dt;
    w.spinV *= Math.max(0, 1 - 0.8 * dt);
    if (st.y <= g + 0.01) { w.rollV *= Math.max(0, 1 - 2 * dt); w.pitchV *= Math.max(0, 1 - 2 * dt); }
    if (w.t >= WRECK_TIME) this.respawn(c);
  }

  respawn(c) {
    if (c.eliminatedPending) { c.out = true; c.wreck = null; return; }
    if (c.totaled) { c.out = true; c.wreck = null; return; }
    const st = c.st;
    // drop back on the road a little behind where you came to rest
    const loc = locate(this.track, st.x, st.z, st.ti);
    const s = loc.s - 6;
    let best = null;
    for (const lat of [0.3, 0.7, 0.5, 0.15, 0.85]) {
      const L = this.track.halfWidth * lat;
      const p = pointAt(this.track, s, L);
      const clear = this.traffic.every(t => Math.hypot(t.x - p.x, t.z - p.z) > 14) && this.cars.every(o => o === c || o.out || Math.hypot(o.st.x - p.x, o.st.z - p.z) > 6);
      if (clear) { best = p; break; }
      if (!best) best = p;
    }
    st.x = best.x; st.z = best.z; st.y = best.y; st.h = best.h; st.ti = best.i;
    const v = c.P.maxSpeed * 0.45;
    st.vx = Math.sin(st.h) * v; st.vz = Math.cos(st.h) * v; st.vy = 0; st.air = false; st.ramp = 0; st.drift = false;
    c.wreck = null;
    c.ghost = GHOST_TIME;
    c.lastHitBy = null;
    this.emit({ e: 'respawn', id: c.id });
  }

  collideCars() {
    const hit = {};
    const n = this.cars.length;
    for (let i = 0; i < n; i++) {
      const a = this.cars[i];
      if (a.out) continue;
      for (let j = i + 1; j < n; j++) {
        const b = this.cars[j];
        if (b.out) continue;
        if (a.ghost > 0 || b.ghost > 0) continue;
        const A = a.st, B = b.st;
        if (Math.abs(A.x - B.x) > 12 || Math.abs(A.z - B.z) > 12 || Math.abs(A.y - B.y) > 2.2) continue;
        if (!capsuleHit(A.x, A.z, A.h, a.P.halfLen - a.P.radius * 0.5, a.P.radius, B.x, B.z, B.h, b.P.halfLen - b.P.radius * 0.5, b.P.radius, hit)) continue;
        const ma = a.P.mass * (a.wreck ? 0.8 : 1), mb = b.P.mass * (b.wreck ? 0.8 : 1);
        const { nx, nz, depth } = hit;
        A.x -= nx * depth * mb / (ma + mb); A.z -= nz * depth * mb / (ma + mb);
        B.x += nx * depth * ma / (ma + mb); B.z += nz * depth * ma / (ma + mb);
        const va = A.vx * nx + A.vz * nz, vb = B.vx * nx + B.vz * nz;
        const closing = va - vb;
        if (closing <= 0) continue;
        const jimp = (1.35 * closing) / (1 / ma + 1 / mb);
        A.vx -= nx * jimp / ma; A.vz -= nz * jimp / ma;
        B.vx += nx * jimp / mb; B.vz += nz * jimp / mb;
        // who did the hitting?
        const pa = va, pb = -vb;
        let att = pa >= pb ? a : b, vic = att === a ? b : a;
        // Deadstick: a wreck crashing into a live car scraps it
        const live = (w) => w.wreck.t < 2.6 && Math.hypot(w.st.vx, w.st.vz) > 14;
        if (a.wreck && !b.wreck && b.ghost <= 0 && closing > 12 && live(a)) { this.wreckCar(b, a.id, 'deadstick', closing * 2); continue; }
        if (b.wreck && !a.wreck && a.ghost <= 0 && closing > 12 && live(b)) { this.wreckCar(a, b.id, 'deadstick', closing * 2); continue; }
        if (a.wreck || b.wreck) continue;
        // the opening seconds are a shoving match, not a demolition derby
        if (this.time < 3) { this.emit({ e: 'bump', a: a.id, b: b.id, m: r1(closing) }); continue; }
        const mr = Math.sqrt(att.P.mass / vic.P.mass);
        const vf = vic.st;
        const vfx = Math.sin(vf.h), vfz = Math.cos(vf.h);
        const along = Math.abs((att === a ? 1 : -1) * (nx * vfx + nz * vfz)); // 1 = hit from behind/front
        const power = closing * mr;
        this.addHit(vic, along > 0.7 ? 'back' : 'side', Math.min(0.2, power / 150));
        this.addHit(att, 'front', Math.min(0.12, power / 300));
        // head-on: opposing headings, enormous closing speed - both go
        const headOn = Math.cos(wrapAngle(A.h - B.h)) < -0.6 && closing > 35;
        if (headOn) { this.wreckCar(a, null, 'headon', closing); this.wreckCar(b, null, 'headon', closing); continue; }
        if (vic.ghost > 0) continue;
        if (power > 21 || (along > 0.7 && power > 16)) {
          this.wreckCar(vic, att.id, along > 0.7 ? 'shunt' : 'slam', power);
        } else {
          vic.lastHitBy = att.id; vic.lastHitT = this.time;
          this.emit({ e: 'bump', a: att.id, b: vic.id, m: r1(power) });
        }
      }
    }
  }

  stepTraffic(dt) {
    for (const t of this.traffic) {
      if (!t.loose) {
        const ln = this.lanes[t.lane];
        t.s = (t.s + ln.dir * ln.speed * dt + this.L) % this.L;
        const p = pointAt(this.track, t.s, ln.lat);
        t.vx = (p.x - t.x) / Math.max(dt, 1e-4); t.vz = (p.z - t.z) / Math.max(dt, 1e-4);
        t.x = p.x; t.z = p.z; t.y = p.y; t.ti = p.i;
        t.h = ln.dir > 0 ? p.h : p.h + Math.PI;
      } else {
        t.looseT += dt;
        t.x += t.vx * dt; t.z += t.vz * dt;
        const f = Math.max(0, 1 - 2.6 * dt);
        t.vx *= f; t.vz *= f;
        t.h += t.spin * dt; t.spin *= Math.max(0, 1 - 1.5 * dt);
        t.roll += t.rollV * dt; t.rollV *= Math.max(0, 1 - 1.5 * dt);
        const loc = locate(this.track, t.x, t.z, t.ti);
        t.ti = loc.i; t.y = loc.y;
        const hw = this.track.halfWidth - 1.5;
        if (Math.abs(loc.lat) > hw) {
          const side = Math.sign(loc.lat);
          const push = (Math.abs(loc.lat) - hw) * side;
          t.x -= loc.rx * push; t.z -= loc.rz * push;
          const vIn = (t.vx * loc.rx + t.vz * loc.rz) * side;
          if (vIn > 0) { t.vx -= loc.rx * side * vIn * 1.4; t.vz -= loc.rz * side * vIn * 1.4; }
        }
        if (t.looseT > 5) this.recycleTraffic(t);
      }
    }
  }

  recycleTraffic(t) {
    const ln = this.lanes[t.lane];
    for (let k = 0; k < 20; k++) {
      const s = this.rand() * this.L;
      const p = pointAt(this.track, s, ln.lat);
      if (this.cars.every(c => Math.hypot(c.st.x - p.x, c.st.z - p.z) > 220) &&
          this.traffic.every(o => o === t || o.lane !== t.lane || Math.abs(((o.s - s + this.L * 1.5) % this.L) - this.L / 2) < this.L / 2 - 30)) {
        Object.assign(t, this.makeTraffic(t.id, this.pickType(), t.lane, s));
        this.emit({ e: 'tr', id: t.id, ty: t.typeIdx });
        return;
      }
    }
  }

  looseTraffic(t, byId) {
    if (!t.loose) { t.loose = true; t.looseT = 0; t.vx *= 0.35; t.vz *= 0.35; t.spin = (this.rand() - 0.5) * 3; t.rollV = (this.rand() - 0.5) * 1.5; }
    if (byId) t.hitBy = byId;
  }

  collideTraffic() {
    const hit = {};
    for (const c of this.cars) {
      if (c.out) continue;
      const A = c.st;
      for (const t of this.traffic) {
        const dx = t.x - A.x, dz = t.z - A.z;
        if (dx * dx + dz * dz > 400) {
          continue;
        }
        if (Math.abs(A.y - t.y) > 3.2) continue;
        const tl = t.T.len / 2 - t.T.wid / 2;
        if (!capsuleHit(A.x, A.z, A.h, c.P.halfLen - c.P.radius * 0.5, c.P.radius, t.x, t.z, t.h, tl, t.T.wid / 2, hit)) {
          // near miss: passing close and fast without touching
          if (!c.wreck && !t.loose) {
            const d = Math.sqrt(dx * dx + dz * dz);
            const rel = Math.hypot(A.vx - t.vx, A.vz - t.vz);
            if (d < t.T.len / 2 + 3.2 && rel > 16) {
              const last = c.nearMiss.get(t.id) || -9;
              if (this.time - last > 2.5) {
                c.nearMiss.set(t.id, this.time);
                this.addJuice(c, 0.1);
                this.emit({ e: 'stunt', id: c.id, k: 'near' });
              }
            }
          }
          continue;
        }
        const ma = c.P.mass, mb = t.loose ? t.T.mass * 0.7 : t.T.mass * 3;
        const { nx, nz, depth } = hit;
        A.x -= nx * depth * mb / (ma + mb); A.z -= nz * depth * mb / (ma + mb);
        t.x += nx * depth * ma / (ma + mb); t.z += nz * depth * ma / (ma + mb);
        const va = A.vx * nx + A.vz * nz, vb = t.vx * nx + t.vz * nz;
        const closing = va - vb;
        if (closing <= 0) continue;
        const jimp = (1.3 * closing) / (1 / ma + 1 / mb);
        A.vx -= nx * jimp / ma; A.vz -= nz * jimp / ma;
        if (closing > 7 || t.loose) {
          this.looseTraffic(t, c.id);
          t.vx += nx * jimp / mb; t.vz += nz * jimp / mb;
          t.spin += (this.rand() - 0.5) * closing * 0.15;
        }
        if (c.wreck) continue;
        if (c.ghost > 0) continue;
        const shoved = c.lastHitBy && this.time - c.lastHitT < SHOVE_WINDOW;
        if (closing > (shoved ? 7 : t.loose ? 30 : 15)) {
          this.wreckCar(c, shoved ? c.lastHitBy : null, shoved ? 'convoy' : 'traffic', closing);
          if (t.T.explosive && closing > 20) this.explode(t, shoved ? c.lastHitBy : c.id);
        } else {
          this.addHit(c, 'front', closing / 150);
        }
      }
    }
    // loose wrecks plough into the moving convoy
    for (const t of this.traffic) {
      if (!t.loose || Math.hypot(t.vx, t.vz) < 5) continue;
      for (const o of this.traffic) {
        if (o === t || o.loose) continue;
        if (Math.abs(o.x - t.x) > 14 || Math.abs(o.z - t.z) > 14) continue;
        if (capsuleHit(t.x, t.z, t.h, t.T.len / 2 - t.T.wid / 2, t.T.wid / 2, o.x, o.z, o.h, o.T.len / 2 - o.T.wid / 2, o.T.wid / 2, hit)) {
          this.looseTraffic(o, t.hitBy);
          o.vx += hit.nx * 6; o.vz += hit.nz * 6;
          if (o.T.explosive && Math.hypot(t.vx, t.vz) > 14) this.explode(o, t.hitBy);
        }
      }
    }
  }

  explode(t, byId) {
    if (t.burnt) return;
    t.burnt = true;
    this.emit({ e: 'boom', x: r1(t.x), y: r1(t.y), z: r1(t.z), r: 16 });
    for (const c of this.cars) {
      if (c.out || c.wreck || c.ghost > 0) continue;
      const d = Math.hypot(c.st.x - t.x, c.st.z - t.z);
      if (d < 12) this.wreckCar(c, byId && byId !== c.id ? byId : null, 'boom', 30);
    }
    for (const o of this.traffic) {
      if (o === t) continue;
      const dx = o.x - t.x, dz = o.z - t.z, d = Math.hypot(dx, dz);
      if (d < 16) { this.looseTraffic(o, byId); o.vx += dx / (d + 1) * 14; o.vz += dz / (d + 1) * 14; }
    }
  }

  updateProgress() {
    const L = this.L;
    for (const c of this.cars) {
      if (c.out) continue;
      const s = c.st.s;
      let ds = s - c.lastS;
      if (ds < -L / 2) ds += L;
      if (ds > L / 2) ds -= L;
      c.lastS = s;
      c.prog += ds;
      const lapIdx = Math.floor(c.prog / L); // 0 after crossing the line once
      if (lapIdx > c.maxLapIdx) {
        if (c.maxLapIdx >= 0) {
          const lt = this.time - c.lapStart;
          c.lastLap = lt;
          if (!c.bestLap || lt < c.bestLap) c.bestLap = lt;
          this.emit({ e: 'lap', id: c.id, n: lapIdx, t: Math.round(lt * 1000) });
          if (c.human) this.bestLaps.push({ id: c.id, name: c.name, car: c.carId, t: lt });
        }
        c.lapStart = this.time;
        c.maxLapIdx = lapIdx;
        if (this.mode !== 'warpath' && this.mode !== 'lastrig' && lapIdx >= this.laps && !c.finished) {
          c.finished = true; c.finishT = this.time;
          this.finishOrder.push(c.id);
          this.emit({ e: 'finish', id: c.id, p: this.finishOrder.length, t: Math.round(this.time * 1000) });
          if (c.human) c.ghost = 9999;
        }
      }
      c.lap = Math.max(1, lapIdx + 1);
    }
    const ranked = this.cars.filter(c => !c.out).sort((a, b) => {
      if (a.finished && b.finished) return a.finishT - b.finishT;
      if (a.finished) return -1; if (b.finished) return 1;
      return b.prog - a.prog;
    });
    ranked.forEach((c, k) => { c.place = k + 1; });
    const outs = this.cars.filter(c => c.out);
    outs.forEach(c => { c.place = ranked.length + this.eliminated.length - this.eliminated.indexOf(c.id); });
  }

  modeRules(dt) {
    const humans = this.cars.filter(c => c.human);
    if (this.mode === 'warpath') {
      this.timeLeft -= dt;
      const alive = humans.filter(c => !c.out && !c.totaled);
      if (this.timeLeft <= 0 || (humans.length && !alive.length)) this.end();
      return;
    }
    if (this.mode === 'lastrig') {
      const active = this.cars.filter(c => !c.out && !c.eliminatedPending);
      const leader = active.reduce((m, c) => (c.prog > m.prog ? c : m), active[0]);
      const leaderLaps = leader ? Math.floor(leader.prog / this.L) : 0;
      if (leaderLaps > this.lapsDone && leaderLaps >= 1) {
        this.lapsDone = leaderLaps;
        const last = active.reduce((m, c) => (c.prog < m.prog ? c : m), active[0]);
        if (last && active.length > 1) {
          last.eliminatedPending = true;
          this.eliminated.push(last.id);
          this.emit({ e: 'elim', id: last.id, x: r1(last.st.x), y: r1(last.st.y), z: r1(last.st.z) });
          if (!last.wreck) this.wreckCar(last, null, 'elim', 30);
          last.wreck.t = WRECK_TIME - 2.2;
        }
      }
      const left = this.cars.filter(c => !c.out && !c.eliminatedPending);
      if (left.length <= 1 || (humans.length && humans.every(h => h.out || h.eliminatedPending) && !this.endT)) {
        if (left.length === 1 && !left[0].finished) { left[0].finished = true; left[0].finishT = this.time; this.finishOrder.push(left[0].id); }
        this.endSoon(left.length <= 1 ? 2 : 4);
      }
      if (this.endT !== undefined) { this.endT -= dt; if (this.endT <= 0) this.end(); }
      return;
    }
    // race-like modes
    if (this.finishOrder.length && this.endT === undefined) this.endSoon(30);
    if (humans.length && humans.every(h => h.finished || h.out)) {
      if (this.endT === undefined || this.endT > 3) this.endT = 3;
    }
    if (this.endT !== undefined) { this.endT -= dt; if (this.endT <= 0) this.end(); }
  }

  endSoon(t) { if (this.endT === undefined || this.endT > t) this.endT = t; }

  end() {
    if (this.phase === 'done') return;
    this.phase = 'done';
    this.results = this.buildResults();
    this.emit({ e: 'end' });
  }

  buildResults() {
    const rows = this.cars.map(c => ({ id: c.id, name: c.name, car: c.carId, human: c.human, scraps: c.scraps, wrecks: c.wrecks,
      best: c.bestLap ? Math.round(c.bestLap * 1000) : 0, finishT: c.finished ? Math.round(c.finishT * 1000) : 0, place: c.place, out: c.out }));
    if (this.mode === 'warpath') rows.sort((a, b) => b.scraps - a.scraps || a.wrecks - b.wrecks);
    else if (this.mode === 'dustlap') rows.sort((a, b) => (a.best || 9e9) - (b.best || 9e9));
    else rows.sort((a, b) => a.place - b.place);
    rows.forEach((r, k) => { r.rank = k + 1; });
    return { mode: this.mode, rows };
  }

  // ---------------------------------------------------------------- AI
  aiThink(c, dt) {
    const st = c.st, ai = c.ai;
    if (c.wreck) {
      const near = this.cars.find(o => o !== c && !o.out && !o.wreck && Math.hypot(o.st.x - st.x, o.st.z - st.z) < 30);
      ai.target = near ? near.id : null;
      return 0;
    }
    const v = speedOf(st);
    const hw = this.track.halfWidth;
    ai.think -= dt;
    if (ai.think <= 0) {
      ai.think = 0.1 + this.rand() * 0.08;
      // rubber band against the humans so the pack stays a pack
      const humans = this.cars.filter(h => h.human && !h.out);
      let k = ai.skill;
      if (humans.length) {
        const ref = humans.reduce((m, h) => (h.prog > m ? h.prog : m), -1e9);
        const gap = c.prog - ref;
        if (gap > 120) k *= 0.93; else if (gap < -150) k *= 1.07;
      }
      c.P.maxSpeed = c.base.maxSpeed * k;
      // pick a lane free of traffic ahead
      let laneLat = hw * ai.lane;
      const fx = Math.sin(st.h), fz = Math.cos(st.h);
      const near = [];
      for (const t of this.traffic) {
        const dx = t.x - st.x, dz = t.z - st.z;
        const ahead = dx * fx + dz * fz;
        if (ahead < -4) continue;
        // time until we reach it, counting its own speed toward us
        const closing = Math.max(5, v - (t.vx * fx + t.vz * fz));
        const ttc = ahead / closing;
        if (ttc < 2.6 || ahead < 25) near.push([locate(this.track, t.x, t.z, t.ti).lat, t.loose ? t.T.len / 2 + 2.2 : t.T.wid / 2 + 1.9, ttc]);
      }
      const blocked = (lat, maxT = 9) => near.some(([tl, ext, ttc]) => ttc < maxT && Math.abs(tl - lat) < ext) || Math.abs(lat - st.lat) > 9;
      ai.brakeT = 0;
      if (blocked(laneLat)) {
        const options = (ai.aggro > 0.75 ? [0.27, 0.75, 0.5, 0.05, 0.92, -0.27, -0.75] : [0.27, 0.75, 0.5, 0.05, 0.92]).map(f => f * hw).sort((a, b) => Math.abs(a - st.lat) - Math.abs(b - st.lat));
        const free = options.find(l => !blocked(l));
        if (free !== undefined) { ai.lane = free / hw; laneLat = free; }
        else if (blocked(st.lat, 1.3)) ai.brakeT = 0.4;
      }
      if (ai.lane < 0 && this.rand() < 0.05) ai.lane = 0.27 + this.rand() * 0.5;
      ai.wantLat = laneLat;
      // looking for a fight?
      ai.ramT = 0;
      const mode = this.mode;
      const aggro = mode === 'warpath' ? ai.aggro + 0.4 : ai.aggro;
      const prey = this.cars.find(o => o !== c && !o.out && !o.wreck && o.ghost <= 0 &&
        Math.abs(o.prog - c.prog) < 8 && Math.abs(o.st.lat - st.lat) < 7 && (o.human || this.rand() < 0.5));
      if (prey && this.rand() < aggro * 0.8) { ai.wantLat = prey.st.lat + Math.sign(prey.st.lat - st.lat) * 2; ai.ramT = 1; }
      if (mode === 'warpath' && !prey) {
        // hunt the nearest human
        const h = this.cars.filter(o => o.human && !o.out && !o.wreck).sort((a, b) => Math.abs(a.prog - c.prog) - Math.abs(b.prog - c.prog))[0];
        if (h && Math.abs(h.prog - c.prog) < 60) ai.wantLat = h.st.lat;
      }
    }
    const look = Math.max(18, v * 0.55);
    const tp = pointAt(this.track, st.s + look, Math.max(-hw + 2, Math.min(hw - 2, ai.wantLat ?? hw * 0.4)));
    const want = Math.atan2(tp.x - st.x, tp.z - st.z);
    const diff = wrapAngle(want - st.h);
    let keys = 0;
    if (diff > 0.03) keys |= KEY.LEFT; else if (diff < -0.03) keys |= KEY.RIGHT;
    // corners ahead
    let curv = 0;
    const N = this.track.N;
    const i0 = st.ti, span = Math.min(40, Math.ceil(v * 1.6 / STEP));
    for (let k = 3; k < span; k++) curv = Math.max(curv, this.track.pts[(i0 + k) % N].curv);
    const safe = curv > 0.55 ? 34 : curv > 0.4 ? 44 : curv > 0.28 ? 56 : 999;
    if (v > safe + 4 || (ai.brakeT > 0 && v > 28)) keys |= KEY.DOWN; else keys |= KEY.UP;
    if (ai.brakeT > 0) ai.brakeT -= dt;
    if (v > safe && Math.abs(diff) > 0.25) keys &= ~KEY.UP;
    if (st.juice > 0.25 && curv < 0.25 && Math.abs(diff) < 0.1 && (this.rand() < 0.9)) keys |= KEY.BOOST;
    if (ai.ramT && st.juice > 0.1) keys |= KEY.BOOST;
    return keys;
  }

  // ---------------------------------------------------------- networking
  snapshot() {
    const cars = this.cars.map(c => {
      const st = c.st;
      let f = 0;
      if (st.boosting) f |= F.BOOST; if (st.drift) f |= F.DRIFT; if (st.air) f |= F.AIR;
      if (c.oncoming) f |= F.ONCOMING; if (c.drafting) f |= F.DRAFT; if (c.wreck) f |= F.WRECK;
      if (c.ghost > 0) f |= F.GHOST; if (c.out) f |= F.OUT; if (c.finished) f |= F.DONE; if (c.keys & KEY.DOWN) f |= F.BRAKE;
      return [c.id, r2(st.x), r2(st.y), r2(st.z), r3(st.h), r1(speedOf(st)), f,
        c.wreck ? r2(c.wreck.roll) : 0, c.wreck ? r2(c.wreck.pitch) : 0,
        c.heat, r2(st.juice), c.juiceMax, c.lap, c.place, c.scraps, r2(c.dmg), r1(st.slip || 0)];
    });
    const tr = this.traffic.map(t => [t.id, t.typeIdx, r2(t.x), r2(t.y), r2(t.z), r3(t.h), t.loose ? 1 : 0, r2(t.roll)]);
    const ev = this.events; this.events = [];
    return { t: 's', tm: r2(this.time), ph: this.phase, ts: this.timeScale, storm: r2(this.storm), tl: r1(this.timeLeft), cars, tr, ev };
  }

  ownState(id) {
    const c = this.cars.find(x => x.id === id);
    if (!c) return null;
    const st = c.st;
    return { q: c.ackSeq, x: st.x, y: st.y, z: st.z, h: st.h, vx: st.vx, vz: st.vz, vy: st.vy, air: st.air, airT: st.airT,
      ti: st.ti, juice: st.juice, ramp: st.ramp, drift: st.drift, hp: c.hp ?? 3, best: c.bestLap, last: c.lastLap, lapT: this.time - c.lapStart, prog: c.prog };
  }
}

function r1(v) { return Math.round(v * 10) / 10; }
function r2(v) { return Math.round(v * 100) / 100; }
function r3(v) { return Math.round(v * 1000) / 1000; }
