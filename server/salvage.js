// Salvage mode: fire yourself into a busy junction and cause the costliest
// pile-up you can. Every human gets a private copy of the yard and the scores
// race each other on a shared board.
import { stepCar, newCarState, capsuleHit, speedOf, KEY } from '../shared/physics.js';
import { carParams, CAR_BY_ID, TRAFFIC_TYPES } from '../shared/cars.js';
import { rng, buildYardTrack } from '../shared/track.js';
import { YARD_BY_ID, SALVAGE_YARDS, F } from '../shared/modes.js';

const COUNTDOWN = 4;

class Yard {
  constructor(yard, human, seed) {
    this.yard = yard;
    this.human = human;
    this.track = buildYardTrack(yard);
    this.rand = rng(seed);
    const carId = CAR_BY_ID[human.car] ? human.car : 'behemoth';
    this.carId = carId;
    this.P = carParams(carId, human.up);
    this.isRig = CAR_BY_ID[carId].cls === 'rig';
    this.st = newCarState(-4, -400, 0);
    this.st.juice = 1;
    this.st.vz = 30;
    this.keys = 0; this.inputQ = []; this.ackSeq = 0;
    this.time = -COUNTDOWN;
    this.phase = 'countdown';
    this.events = [];
    this.vehicles = [];
    this.nextId = 0;
    this.involved = new Set();
    this.cash = 0;
    this.mult = 1;
    this.pickups = [
      { k: 2, x: yard.x2[0], z: yard.x2[1], got: false },
      { k: 4, x: yard.x4[0], z: yard.x4[1], got: false },
    ];
    this.wreck = null;
    this.blowback = { used: false, ready: false, charge: 0 };
    this.stillT = 0;
    this.settleT = 0;
    this.spawnTimers = [0, 0.8, 1.6, 2.4];
    // cross-road lanes: [z, dir(+1 = +x), speed]
    this.cross = [[2.75, 1, 19], [8.25, 1, 15], [-2.75, -1, 21], [-8.25, -1, 16]];
    // pre-fill the cross road and the queues
    for (let li = 0; li < 4; li++) {
      for (let x = -240; x < 240; x += 34 + this.rand() * 40) this.addCross(li, this.cross[li][1] > 0 ? x : -x);
    }
    const q = yard.queue;
    for (const [lx, dir] of [[-2.75, 1], [-8.25, 1], [2.75, -1], [8.25, -1]]) {
      let z = dir > 0 ? -15 : 15;
      for (let k = 0; k < q; k++) {
        const T = this.pickType();
        z -= dir * T.len / 2;
        this.vehicles.push(this.makeVehicle(T, lx, z, dir > 0 ? 0 : Math.PI, 0, 0));
        z -= dir * (T.len / 2 + 2.2);
      }
    }
  }

  pickType() {
    const r = this.rand();
    const y = this.yard;
    if (y.tankers && r < 0.35) return TRAFFIC_TYPES[2];
    if (y.buses && r < 0.35) return TRAFFIC_TYPES[3];
    if (r < 0.4) return TRAFFIC_TYPES[0];
    if (r < 0.6) return TRAFFIC_TYPES[1];
    if (r < 0.72) return TRAFFIC_TYPES[2];
    if (r < 0.88) return TRAFFIC_TYPES[3];
    return TRAFFIC_TYPES[4];
  }

  makeVehicle(T, x, z, h, vx, vz) {
    return { id: this.nextId++, typeIdx: TRAFFIC_TYPES.indexOf(T), T, x, y: 0, z, h, vx, vz, vy: 0, loose: false, spin: 0, roll: 0, rollV: 0, burnt: false, lane: -1 };
  }

  addCross(li, x) {
    const [z, dir, sp] = this.cross[li];
    const T = this.pickType();
    const v = this.makeVehicle(T, x, z, dir > 0 ? Math.PI / 2 : -Math.PI / 2, dir * sp, 0);
    v.lane = li;
    this.vehicles.push(v);
  }

  emit(e) { this.events.push(e); }

  involve(v) {
    if (this.involved.has(v.id)) return;
    this.involved.add(v.id);
    this.cash += v.T.value;
    if (this.wreck) this.blowback.charge++;
    this.emit({ e: 'cash', v: v.T.value, n: this.involved.size, x: Math.round(v.x), z: Math.round(v.z) });
  }

  makeLoose(v) {
    if (v.loose) return;
    v.loose = true;
    v.spin = (this.rand() - 0.5) * 2;
    v.rollV = (this.rand() - 0.5) * 1.2;
    this.involve(v);
  }

  step(dt) {
    this.time += dt;
    const q = this.inputQ.shift();
    if (q) { this.ackSeq = q[0]; this.keys = q[1]; }
    if (this.phase === 'countdown') {
      if (this.time >= 0) { this.phase = 'run'; this.emit({ e: 'go' }); }
      this.stepVehicles(dt);
      return;
    }
    if (this.phase === 'done') { this.stepVehicles(dt); return; }
    const st = this.st;
    if (!this.wreck) {
      stepCar(st, this.keys | 0, dt, this.track, this.P, null);
      this.fence(st);
      const v = speedOf(st);
      if (v < 3 && this.time > 2) this.stillT += dt; else this.stillT = 0;
      if ((this.keys & KEY.ACTION) || this.stillT > 3 || this.time > 35) this.crash(12);
    } else {
      this.stepWreck(dt);
    }
    this.stepVehicles(dt);
    this.collide();
    for (const p of this.pickups) {
      if (!p.got && Math.hypot(st.x - p.x, st.z - p.z) < 4.5 && st.y < 6) {
        p.got = true; this.mult *= p.k;
        this.emit({ e: 'mult', k: p.k, m: this.mult });
      }
    }
    // blowback
    if (this.wreck && !this.blowback.used) {
      const need = this.isRig ? 2 : 4;
      this.blowback.ready = this.blowback.charge >= need || this.wreck.t > 3;
      if (this.blowback.ready && !this.blowback.announced) { this.blowback.announced = true; this.emit({ e: 'bbready' }); }
      if (this.blowback.ready && (this.keys & (KEY.ACTION | KEY.BOOST))) this.detonate();
    }
    if (this.wreck) {
      const moving = this.vehicles.some(v => v.loose && Math.hypot(v.vx, v.vz) > 1.5);
      const carMoving = Math.hypot(st.vx, st.vz) > 1.5;
      if (!moving && !carMoving && this.wreck.t > 3 && (this.blowback.used || this.wreck.t > 8)) this.settleT += dt; else this.settleT = 0;
      if (this.settleT > 1.5 || this.wreck.t > 18) this.finish();
    }
  }

  fence(b) {
    const X = 260, Z0 = -470, Z1 = 280;
    if (b.x < -X) { b.x = -X; b.vx = Math.abs(b.vx) * 0.3; }
    if (b.x > X) { b.x = X; b.vx = -Math.abs(b.vx) * 0.3; }
    if (b.z < Z0) { b.z = Z0; b.vz = Math.abs(b.vz) * 0.3; }
    if (b.z > Z1) { b.z = Z1; b.vz = -Math.abs(b.vz) * 0.3; }
  }

  crash(impact) {
    if (this.wreck) return;
    const st = this.st;
    this.wreck = { t: 0, roll: 0, pitch: 0, rollV: (this.rand() - 0.5) * 10, pitchV: (this.rand() - 0.3) * 6, spinV: (this.rand() - 0.5) * 5 };
    st.vy = Math.max(st.vy, 3 + Math.min(10, impact * 0.25));
    st.air = true;
    this.emit({ e: 'wreck', id: this.human.id, k: 'salvage', x: r1(st.x), y: r1(st.y), z: r1(st.z) });
  }

  stepWreck(dt) {
    const st = this.st, w = this.wreck;
    w.t += dt;
    const sp = Math.hypot(st.vx, st.vz) || 1;
    const dx = st.vx / sp, dz = st.vz / sp;
    const steer = (this.keys & KEY.LEFT ? 1 : 0) - (this.keys & KEY.RIGHT ? 1 : 0);
    const auth = Math.max(0, 1 - w.t / 3.2) * 18;
    st.vx += dz * steer * auth * dt;
    st.vz += -dx * steer * auth * dt;
    st.x += st.vx * dt; st.z += st.vz * dt;
    st.vy -= 32 * dt; st.y += st.vy * dt;
    if (st.y < 0) {
      st.y = 0;
      if (st.vy < -6) { st.vy = -st.vy * 0.3; } else st.vy = 0;
      const f = Math.max(0, 1 - 2.4 * dt); st.vx *= f; st.vz *= f;
      w.rollV *= Math.max(0, 1 - 2.5 * dt); w.pitchV *= Math.max(0, 1 - 2.5 * dt);
    }
    w.roll += w.rollV * dt; w.pitch += w.pitchV * dt; st.h += w.spinV * dt; w.spinV *= Math.max(0, 1 - dt);
    this.fence(st);
  }

  detonate() {
    const st = this.st;
    this.blowback.used = true;
    const R = 15 * this.P.blast;
    this.emit({ e: 'boom', x: r1(st.x), y: r1(st.y), z: r1(st.z), r: R, bb: 1 });
    st.vy = 14; this.wreck.rollV += 8; this.wreck.pitchV += 5;
    this.blast(st.x, st.z, R, 26);
  }

  blast(x, z, R, power) {
    for (const v of this.vehicles) {
      const dx = v.x - x, dz = v.z - z, d = Math.hypot(dx, dz);
      if (d > R) continue;
      this.makeLoose(v);
      const k = power * (1 - d / R) + 5;
      v.vx += dx / (d + 0.5) * k; v.vz += dz / (d + 0.5) * k;
      v.vy = Math.max(v.vy, k * 0.6);
      v.rollV += (this.rand() - 0.5) * k * 0.3;
      if (v.T.explosive && !v.burnt) { v.burnt = true; this.pendingBooms = (this.pendingBooms || []).concat([[v, 0.25 + this.rand() * 0.3]]); }
    }
  }

  stepVehicles(dt) {
    // spawn cross traffic at the yard edges
    if (this.phase !== 'done') {
      for (let li = 0; li < 4; li++) {
        this.spawnTimers[li] -= dt;
        if (this.spawnTimers[li] <= 0) {
          this.spawnTimers[li] = 1.8 + this.rand() * 2.2;
          const dir = this.cross[li][1];
          this.addCross(li, dir > 0 ? -255 : 255);
        }
      }
    }
    if (this.pendingBooms) {
      for (const pb of this.pendingBooms) {
        pb[1] -= dt;
        if (pb[1] <= 0) {
          const v = pb[0];
          this.emit({ e: 'boom', x: r1(v.x), y: 0, z: r1(v.z), r: 14 });
          this.blast(v.x, v.z, 14, 20);
        }
      }
      this.pendingBooms = this.pendingBooms.filter(pb => pb[1] > 0);
    }
    for (const v of this.vehicles) {
      if (!v.loose) {
        if (v.lane >= 0) {
          // keep a gap to whoever is ahead in the lane, stop dead if it is wrecked
          const [lz, dir, sp] = this.cross[v.lane];
          let target = sp;
          for (const o of this.vehicles) {
            if (o === v) continue;
            const ahead = (o.x - v.x) * dir;
            if (ahead > 0 && ahead < (o.T.len + v.T.len) / 2 + 10 && Math.abs(o.z - lz) < 3) { target = o.loose ? 0 : Math.min(target, Math.abs(o.vx)); }
          }
          // the crash site makes drivers stand on the brakes
          const cur = Math.abs(v.vx);
          const nv = cur + Math.max(-14 * dt, Math.min(6 * dt, target - cur));
          v.vx = dir * nv;
          v.x += v.vx * dt;
        }
      } else {
        v.x += v.vx * dt; v.z += v.vz * dt;
        v.vy -= 32 * dt; v.y += v.vy * dt;
        if (v.y < 0) { v.y = 0; v.vy = v.vy < -5 ? -v.vy * 0.25 : 0; }
        const f = v.y > 0.05 ? 1 : Math.max(0, 1 - 1.4 * dt);
        v.vx *= f; v.vz *= f;
        v.h += v.spin * dt; v.spin *= Math.max(0, 1 - 1.2 * dt);
        v.roll += v.rollV * dt; v.rollV *= Math.max(0, 1 - 1.4 * dt);
        this.fence(v);
      }
    }
    this.vehicles = this.vehicles.filter(v => v.loose || Math.abs(v.x) < 275);
  }

  collide() {
    const hit = {};
    const st = this.st;
    // player vs vehicles
    for (const v of this.vehicles) {
      if (Math.abs(v.x - st.x) > 16 || Math.abs(v.z - st.z) > 16 || Math.abs(v.y - st.y) > 3.5) continue;
      if (!capsuleHit(st.x, st.z, st.h, this.P.halfLen - this.P.radius * 0.5, this.P.radius, v.x, v.z, v.h, v.T.len / 2 - v.T.wid / 2, v.T.wid / 2, hit)) continue;
      const ma = this.P.mass, mb = v.T.mass * (v.loose ? 0.8 : 1.2);
      const { nx, nz, depth } = hit;
      st.x -= nx * depth * mb / (ma + mb); st.z -= nz * depth * mb / (ma + mb);
      v.x += nx * depth * ma / (ma + mb); v.z += nz * depth * ma / (ma + mb);
      const va = st.vx * nx + st.vz * nz, vb = v.vx * nx + v.vz * nz;
      const closing = va - vb;
      if (closing <= 0) continue;
      const j = (1.25 * closing) / (1 / ma + 1 / mb);
      st.vx -= nx * j / ma; st.vz -= nz * j / ma;
      this.makeLoose(v);
      v.vx += nx * j / mb; v.vz += nz * j / mb;
      v.spin += (this.rand() - 0.5) * closing * 0.12;
      if (v.T.explosive && closing > 22 && !v.burnt) {
        v.burnt = true;
        this.pendingBooms = (this.pendingBooms || []).concat([[v, 0.4]]);
      }
      if (!this.wreck && closing > 6) this.crash(closing);
    }
    // vehicle vs vehicle: loose ones knock the rest loose
    const vs = this.vehicles;
    for (let i = 0; i < vs.length; i++) {
      const a = vs[i];
      for (let k = i + 1; k < vs.length; k++) {
        const b = vs[k];
        if (!a.loose && !b.loose) continue;
        if (Math.abs(a.x - b.x) > 14 || Math.abs(a.z - b.z) > 14 || Math.abs(a.y - b.y) > 3.5) continue;
        if (!capsuleHit(a.x, a.z, a.h, a.T.len / 2 - a.T.wid / 2, a.T.wid / 2, b.x, b.z, b.h, b.T.len / 2 - b.T.wid / 2, b.T.wid / 2, hit)) continue;
        const ma = a.T.mass, mb = b.T.mass;
        const { nx, nz, depth } = hit;
        a.x -= nx * depth * mb / (ma + mb); a.z -= nz * depth * mb / (ma + mb);
        b.x += nx * depth * ma / (ma + mb); b.z += nz * depth * ma / (ma + mb);
        const va = a.vx * nx + a.vz * nz, vb = b.vx * nx + b.vz * nz;
        const closing = va - vb;
        if (closing <= 0) continue;
        const j = (1.2 * closing) / (1 / ma + 1 / mb);
        a.vx -= nx * j / ma; a.vz -= nz * j / ma;
        b.vx += nx * j / mb; b.vz += nz * j / mb;
        if (closing > 2.5) { this.makeLoose(a); this.makeLoose(b); }
        if (closing > 16) {
          for (const v of [a, b]) if (v.T.explosive && !v.burnt) { v.burnt = true; this.pendingBooms = (this.pendingBooms || []).concat([[v, 0.3]]); }
        }
      }
    }
  }

  finish() {
    if (this.phase === 'done') return;
    this.phase = 'done';
    this.score = this.cash * this.mult;
    this.emit({ e: 'yarddone', score: this.score, n: this.involved.size, mult: this.mult });
  }

  get score() { return this._score ?? this.cash * this.mult; }
  set score(v) { this._score = v; }

  snapshot() {
    const st = this.st;
    let f = 0;
    if (st.boosting) f |= F.BOOST; if (st.air) f |= F.AIR; if (this.wreck) f |= F.WRECK; if (this.phase === 'done') f |= F.DONE;
    const car = [this.human.id, r2(st.x), r2(st.y), r2(st.z), r3(st.h), r1(speedOf(st)), f,
      this.wreck ? r2(this.wreck.roll) : 0, this.wreck ? r2(this.wreck.pitch) : 0, 1, r2(st.juice), 1, 1, 1, 0, 0, r1(st.slip || 0)];
    const tr = this.vehicles.map(v => [v.id, v.typeIdx, r2(v.x), r2(v.y), r2(v.z), r3(v.h), v.loose ? 1 : 0, r2(v.roll)]);
    const ev = this.events; this.events = [];
    return { cars: [car], tr, ev, cash: this.cash, mult: this.mult, n: this.involved.size,
      bb: this.blowback.used ? 2 : this.blowback.ready ? 1 : 0, picks: this.pickups.map(p => (p.got ? 1 : 0)), yph: this.phase };
  }
}

export class SalvageMatch {
  constructor({ entrants, yardId, seed = Date.now() }) {
    this.mode = 'salvage';
    this.yard = YARD_BY_ID[yardId] || SALVAGE_YARDS[0];
    this.yards = new Map();
    entrants.filter(e => e.human).forEach((e, k) => this.yards.set(e.id, new Yard(this.yard, e, seed + k * 7919)));
    this.time = -COUNTDOWN;
    this.phase = 'countdown';
  }

  queueInput(id, seq, keys) {
    const y = this.yards.get(id);
    if (!y) return;
    y.inputQ.push([seq, keys]);
    if (y.inputQ.length > 30) y.inputQ.splice(0, y.inputQ.length - 8);
  }

  step(dt) {
    this.time += dt;
    if (this.phase === 'countdown' && this.time >= 0) this.phase = 'race';
    for (const y of this.yards.values()) y.step(dt);
    if (this.phase !== 'done' && [...this.yards.values()].every(y => y.phase === 'done')) {
      this.phase = 'done';
      this.results = this.buildResults();
    }
  }

  board() {
    return [...this.yards.values()].map(y => [y.human.id, y.human.name, Math.round(y.cash * y.mult), y.phase === 'done' ? 1 : 0]);
  }

  buildResults() {
    const rows = [...this.yards.values()].map(y => ({ id: y.human.id, name: y.human.name, car: y.carId, human: true, score: Math.round(y.cash * y.mult),
      vehicles: y.involved.size, mult: y.mult }));
    rows.sort((a, b) => b.score - a.score);
    rows.forEach((r, k) => { r.rank = k + 1; });
    return { mode: 'salvage', rows };
  }

  snapshotFor(id) {
    const y = this.yards.get(id);
    if (!y) return null;
    const s = y.snapshot();
    return { t: 's', tm: r2(this.time), ph: this.phase, ts: 1, storm: 0, tl: 0, ...s, board: this.board() };
  }

  ownState(id) {
    const y = this.yards.get(id);
    if (!y) return null;
    const st = y.st;
    return { q: y.ackSeq, x: st.x, y: st.y, z: st.z, h: st.h, vx: st.vx, vz: st.vz, vy: st.vy, air: st.air, airT: st.airT,
      ti: st.ti, juice: st.juice, ramp: st.ramp, drift: st.drift };
  }

  trackFor(id) { const y = this.yards.get(id); return y && y.track; }
}

function r1(v) { return Math.round(v * 10) / 10; }
function r2(v) { return Math.round(v * 100) / 100; }
function r3(v) { return Math.round(v * 1000) / 1000; }
