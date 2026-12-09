// Arcade car physics shared by the server (authoritative) and the browser
// (prediction of your own car). Pure functions over plain objects.
import { locate, RAMP_HEIGHT } from './track.js';

export const KEY = { UP: 1, DOWN: 2, LEFT: 4, RIGHT: 8, BOOST: 16, ACTION: 32 };
export const GRAVITY = 32;
export const JUICE_BURN = 0.3; // per second while boosting

const loc = {};

export function newCarState(x, z, h) {
  return { x, y: 0, z, h, vx: 0, vz: 0, vy: 0, air: false, airT: 0, ti: -1, lat: 0, s: 0,
    drift: false, boosting: false, juice: 0.35, ramp: 0, wallHit: 0, wallSide: 0, slip: 0 };
}

// Advance one car one fixed step. env: { gx, gz } wind gust acceleration.
export function stepCar(c, keys, dt, track, P, env) {
  const fx = Math.sin(c.h), fz = Math.cos(c.h);
  const rx = -fz, rz = fx;
  let v = c.vx * fx + c.vz * fz;
  let vl = c.vx * rx + c.vz * rz;
  const up = keys & KEY.UP, down = keys & KEY.DOWN;
  const steer = (keys & KEY.LEFT ? 1 : 0) - (keys & KEY.RIGHT ? 1 : 0);
  const wantBoost = (keys & KEY.BOOST) && c.juice > 0.001 && v > 4;
  c.boosting = !!wantBoost;
  if (c.boosting) c.juice = Math.max(0, c.juice - JUICE_BURN * dt);
  c.wallHit = 0;

  if (!c.air) {
    // brake + steer at speed = power slide
    c.drift = !!(down && steer && v > (c.drift ? 16 : 22));
    const sp = Math.min(1, Math.abs(v) / 12);
    const hi = 1 - 0.32 * Math.min(1, Math.abs(v) / P.maxSpeed);
    const yaw = steer * P.turn * sp * hi * (v < 0 ? -1 : 1) * (c.drift ? 1.6 : 1);
    c.h += yaw * dt;
    const top = P.maxSpeed + (c.boosting ? P.boostSpeed : 0);
    if (c.boosting) {
      v += (P.accel * 0.9 + 14) * dt * (v < top ? 1 : 0);
    } else if (up) {
      if (v < top) v += P.accel * Math.max(0.08, 1 - Math.max(0, v) / top) * dt;
    }
    if (v > top) v -= 9 * dt;
    if (down && !c.drift) {
      if (v > 0) v = Math.max(0, v - 40 * dt); else v = Math.max(-14, v - 12 * dt);
    }
    if (c.drift) v -= 4 * dt;
    if (!up && !down && !c.boosting) v -= Math.sign(v) * Math.min(Math.abs(v), (2.5 + 0.0012 * v * v) * dt);
    const grip = c.drift ? P.grip * 0.16 : P.grip;
    vl *= Math.exp(-grip * dt);
    c.slip = vl;
    const nfx = Math.sin(c.h), nfz = Math.cos(c.h);
    c.vx = nfx * v + (-nfz) * vl;
    c.vz = nfz * v + nfx * vl;
  } else {
    c.h += steer * 0.4 * dt;
    c.airT += dt;
    c.drift = false;
  }
  if (env) { c.vx += env.gx * dt; c.vz += env.gz * dt; }
  c.x += c.vx * dt;
  c.z += c.vz * dt;

  locate(track, c.x, c.z, c.ti, loc);
  const ground = loc.y + loc.ramp * RAMP_HEIGHT;
  if (!c.air) {
    const speed = c.vx * Math.sin(c.h) + c.vz * Math.cos(c.h);
    if (c.ramp > 0.6 && loc.ramp === 0 && speed > 16) {
      c.air = true; c.airT = 0;
      c.vy = speed * 0.24;
      c.y += c.vy * dt;
    } else {
      // follow the ground, but fly off crests that drop away faster than gravity
      const vyGround = Math.max(-40, Math.min(40, (ground - c.y) / dt));
      if (speed > 22 && vyGround < c.vy - GRAVITY * dt * 1.6 && c.y - ground > 0.05) {
        c.air = true; c.airT = 0;
        c.y += c.vy * dt;
      } else {
        c.y = ground;
        c.vy = vyGround;
      }
    }
  } else {
    c.vy -= GRAVITY * dt;
    c.y += c.vy * dt;
    if (c.y <= ground) {
      c.y = ground;
      c.landV = c.vy;
      c.vy = 0;
      c.air = false;
    }
  }
  c.ramp = loc.ramp;
  c.ti = loc.i;
  c.s = loc.s;
  c.lat = loc.lat;

  // canyon walls
  const lim = track.halfWidth - P.radius - 0.2;
  if (Math.abs(loc.lat) > lim) {
    const side = Math.sign(loc.lat);
    const push = (Math.abs(loc.lat) - lim) * side;
    c.x -= loc.rx * push; c.z -= loc.rz * push;
    const vIn = (c.vx * loc.rx + c.vz * loc.rz) * side;
    if (vIn > 0) {
      c.vx -= loc.rx * side * vIn * 1.3;
      c.vz -= loc.rz * side * vIn * 1.3;
      const scrub = 1 - Math.min(0.5, vIn / 50);
      c.vx *= scrub; c.vz *= scrub;
      c.wallHit = vIn;
      c.wallSide = side;
      // straighten the car along the wall
      let d = loc.h - c.h;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      if (Math.abs(d) < Math.PI / 2) c.h += d * Math.min(1, 6 * dt);
    }
  }
  return c;
}

export function speedOf(c) { return c.vx * Math.sin(c.h) + c.vz * Math.cos(c.h); }

// Closest points between two 2D segments (capsule test).
export function capsuleHit(ax, az, ah, aL, aR, bx, bz, bh, bL, bR, out) {
  const adx = Math.sin(ah) * aL, adz = Math.cos(ah) * aL;
  const bdx = Math.sin(bh) * bL, bdz = Math.cos(bh) * bL;
  const p1x = ax - adx, p1z = az - adz, q1x = ax + adx, q1z = az + adz;
  const p2x = bx - bdx, p2z = bz - bdz, q2x = bx + bdx, q2z = bz + bdz;
  const d1x = q1x - p1x, d1z = q1z - p1z, d2x = q2x - p2x, d2z = q2z - p2z;
  const rx = p1x - p2x, rz = p1z - p2z;
  const a = d1x * d1x + d1z * d1z, e = d2x * d2x + d2z * d2z, f = d2x * rx + d2z * rz;
  const c = d1x * rx + d1z * rz, b = d1x * d2x + d1z * d2z;
  const denom = a * e - b * b;
  let s = denom > 1e-6 ? Math.max(0, Math.min(1, (b * f - c * e) / denom)) : 0;
  let t = (b * s + f) / e;
  if (t < 0) { t = 0; s = Math.max(0, Math.min(1, -c / a)); }
  else if (t > 1) { t = 1; s = Math.max(0, Math.min(1, (b - c) / a)); }
  const cx1 = p1x + d1x * s, cz1 = p1z + d1z * s;
  const cx2 = p2x + d2x * t, cz2 = p2z + d2z * t;
  let nx = cx2 - cx1, nz = cz2 - cz1;
  const dist = Math.hypot(nx, nz);
  const rr = aR + bR;
  if (dist >= rr) return null;
  if (dist > 1e-5) { nx /= dist; nz /= dist; } else { nx = 1; nz = 0; }
  out.nx = nx; out.nz = nz; out.depth = rr - dist;
  out.px = (cx1 + cx2) / 2; out.pz = (cz1 + cz2) / 2;
  return out;
}
