// Procedural wasteland circuits. A track is a closed centre line sampled every
// STEP metres. Coordinates: x/z ground plane, y up. Facing heading h means the
// forward vector is (sin h, cos h); the right-hand vector is (-fz, fx).
// Traffic drives on the right: positive lateral offset = race direction lanes.

export const STEP = 4;

export const TRACKS = [
  { id: 'boneflats', name: 'Bone Flats', seed: 7, radius: 520, wobble: 0.28, pts: 12, hill: 14, halfWidth: 11, ramps: 3, storm: true,
    blurb: 'Wide bleached sweepers through the old graveyard of rigs. Dust storms roll in.' },
  { id: 'rustgut', name: 'Rustgut Canyon', seed: 31, radius: 430, wobble: 0.42, pts: 16, hill: 26, halfWidth: 10, ramps: 4, storm: false,
    blurb: 'Tight rock walls, blind crests and a lot of places to put a rival.' },
  { id: 'glasswater', name: 'Glasswater Salt', seed: 101, radius: 680, wobble: 0.18, pts: 9, hill: 6, halfWidth: 12, ramps: 2, storm: true,
    blurb: 'Flat-out on the salt pan. Long straights, longer storms.' },
];
export const TRACK_BY_ID = Object.fromEntries(TRACKS.map(t => [t.id, t]));

export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

const cache = new Map();

export function buildTrack(id) {
  if (cache.has(id)) return cache.get(id);
  const def = TRACK_BY_ID[id] || TRACKS[0];
  const r = rng(def.seed);
  // control points: star-shaped around the origin so the loop never crosses itself
  const ctrl = [];
  for (let i = 0; i < def.pts; i++) {
    const a = (i / def.pts) * Math.PI * 2 + (r() - 0.5) * 0.25;
    const rad = def.radius * (1 + (r() - 0.5) * 2 * def.wobble);
    ctrl.push({ x: Math.cos(a) * rad, z: Math.sin(a) * rad, y: (r() - 0.5) * def.hill * 2 });
  }
  // dense sample
  const dense = [];
  const n = ctrl.length;
  for (let i = 0; i < n; i++) {
    const p0 = ctrl[(i - 1 + n) % n], p1 = ctrl[i], p2 = ctrl[(i + 1) % n], p3 = ctrl[(i + 2) % n];
    for (let k = 0; k < 60; k++) {
      const t = k / 60;
      dense.push({ x: catmull(p0.x, p1.x, p2.x, p3.x, t), z: catmull(p0.z, p1.z, p2.z, p3.z, t), y: catmull(p0.y, p1.y, p2.y, p3.y, t) });
    }
  }
  // resample to equal arc length
  const pts = [];
  let carry = 0;
  pts.push({ ...dense[0] });
  for (let i = 0; i < dense.length; i++) {
    const a = dense[i], b = dense[(i + 1) % dense.length];
    const seg = Math.hypot(b.x - a.x, b.z - a.z);
    let d = STEP - carry;
    while (d <= seg) {
      const t = d / seg;
      pts.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, y: a.y + (b.y - a.y) * t });
      d += STEP;
    }
    carry = seg - (d - STEP);
  }
  // drop a last point that sits on top of the first
  const last = pts[pts.length - 1];
  if (Math.hypot(last.x - pts[0].x, last.z - pts[0].z) < STEP * 0.5) pts.pop();
  const N = pts.length;
  for (let i = 0; i < N; i++) {
    const a = pts[(i - 1 + N) % N], b = pts[(i + 1) % N];
    let tx = b.x - a.x, tz = b.z - a.z;
    const l = Math.hypot(tx, tz) || 1;
    tx /= l; tz /= l;
    const p = pts[i];
    p.tx = tx; p.tz = tz; p.rx = -tz; p.rz = tx;
    p.h = Math.atan2(tx, tz);
    p.s = i * STEP;
    p.ramp = 0;
  }
  // curvature, to place ramps on the straightest bits
  for (let i = 0; i < N; i++) {
    const a = pts[(i - 6 + N) % N], b = pts[(i + 6) % N];
    let d = b.h - a.h;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    pts[i].curv = Math.abs(d);
  }
  const ramps = [];
  const rampLen = 6; // points (24 m)
  for (let k = 0; k < def.ramps; k++) {
    // candidate window in each slice of the lap, skipping the start straight
    const lo = Math.floor(N * (0.12 + 0.85 * k / def.ramps)), hi = Math.floor(N * (0.12 + 0.85 * (k + 1) / def.ramps)) - rampLen - 10;
    let best = -1, bestC = 1e9;
    for (let i = lo; i < hi; i++) {
      let c = 0;
      for (let j = -8; j < rampLen + 16; j++) c += pts[(i + j + N) % N].curv;
      if (c < bestC) { bestC = c; best = i; }
    }
    if (best >= 0) {
      ramps.push({ i0: best, i1: best + rampLen });
      for (let j = 0; j < rampLen; j++) pts[(best + j) % N].ramp = (j + 1) / rampLen;
    }
  }
  const track = { id: def.id, name: def.name, def, pts, N, length: N * STEP, halfWidth: def.halfWidth, ramps, storm: def.storm };
  cache.set(id, track);
  return track;
}

// Ramp lip height above the road at fractional ramp progress.
export const RAMP_HEIGHT = 2.6;

export function groundY(track, i, frac) {
  const N = track.N;
  const a = track.pts[i % N], b = track.pts[(i + 1) % N];
  return a.y + (b.y - a.y) * frac;
}

// Nearest centre-line point. hint: previous index (or -1 for a full search).
export function locate(track, x, z, hint = -1, out = {}) {
  const { pts, N } = track;
  let best = 0, bestD = Infinity;
  if (hint < 0) {
    for (let i = 0; i < N; i++) {
      const p = pts[i], d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
  } else {
    for (let k = -30; k <= 30; k++) {
      const i = (hint + k + N) % N;
      const p = pts[i], d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
  }
  // project onto the segment ahead or behind
  let i = best;
  const p = pts[i];
  let along = (x - p.x) * p.tx + (z - p.z) * p.tz;
  if (along < 0) { i = (i - 1 + N) % N; }
  const q = pts[i];
  const nx = pts[(i + 1) % N];
  const along2 = (x - q.x) * q.tx + (z - q.z) * q.tz;
  const frac = Math.max(0, Math.min(1, along2 / STEP));
  // interpolated frame
  const cx = q.x + (nx.x - q.x) * frac, cz = q.z + (nx.z - q.z) * frac;
  const rx = q.rx + (nx.rx - q.rx) * frac, rz = q.rz + (nx.rz - q.rz) * frac;
  const rl = Math.hypot(rx, rz) || 1;
  out.i = i;
  out.frac = frac;
  out.s = (i + frac) * STEP;
  out.lat = ((x - cx) * rx + (z - cz) * rz) / rl;
  out.y = q.y + (nx.y - q.y) * frac;
  out.ramp = q.ramp ? q.ramp + (nx.ramp ? (nx.ramp - q.ramp) * frac : 0) : 0;
  out.h = Math.atan2(q.tx + (nx.tx - q.tx) * frac, q.tz + (nx.tz - q.tz) * frac);
  out.rx = rx / rl; out.rz = rz / rl;
  return out;
}

// World position of (s along lap, lateral offset).
export function pointAt(track, s, lat = 0, out = {}) {
  const { pts, N } = track;
  let u = s / STEP;
  u = ((u % N) + N) % N;
  const i = Math.floor(u), f = u - i;
  const a = pts[i], b = pts[(i + 1) % N];
  const rx = a.rx + (b.rx - a.rx) * f, rz = a.rz + (b.rz - a.rz) * f;
  out.x = a.x + (b.x - a.x) * f + rx * lat;
  out.z = a.z + (b.z - a.z) * f + rz * lat;
  out.y = a.y + (b.y - a.y) * f;
  out.h = Math.atan2(a.tx + (b.tx - a.tx) * f, a.tz + (b.tz - a.tz) * f);
  out.i = i;
  return out;
}

// Salvage yards: a straight "track" along +z so the shared car physics works
// unchanged. It is very wide, so there are no walls; the yard fence is
// handled by the Salvage simulation.
export const YARD_RAMP_LIP = -70;
export function buildYardTrack(yard) {
  const key = 'yard-' + yard.id;
  if (cache.has(key)) return cache.get(key);
  const pts = [];
  const z0 = -520, N = 260;
  for (let i = 0; i < N; i++) {
    pts.push({ x: 0, y: 0, z: z0 + i * STEP, tx: 0, tz: 1, rx: -1, rz: 0, h: 0, s: i * STEP, ramp: 0, curv: 0 });
  }
  if (yard.ramp) {
    const iLip = Math.round((YARD_RAMP_LIP - z0) / STEP);
    for (let j = 0; j < 6; j++) pts[iLip - 6 + j].ramp = (j + 1) / 6;
  }
  const t = { id: key, pts, N, length: N * STEP, halfWidth: 1000, storm: false, ramps: [] };
  cache.set(key, t);
  return t;
}
