// Procedural vehicles built from breakaway parts. Every car is a THREE.Group
// facing +z. Parts carry userData.side so collisions can dent the body and
// knock the right panels off. Each design is assembled once as a template and
// then cloned, so respawns and grids of eight cost next to nothing.
import * as THREE from 'three';
import { CAR_BY_ID, TRAFFIC_TYPES } from '/shared/cars.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

// ------------------------------------------------------------------- paint
// One texture per look. The left half is the top view (stripes, bonnet), the
// right half is the side view (doors, race number, grime along the sills).
const TEX_W = 1024, TEX_H = 512;
const paintCache = new Map();
// Paint jobs add up over a long session. Drop the oldest; a texture still on a
// car simply uploads again next time it's drawn.
function trimCache(cache, max, free) { while (cache.size >= max) { const k = cache.keys().next().value; free(cache.get(k)); cache.delete(k); } }
const hex = (c) => '#' + new THREE.Color(c).getHexString();

function drawPattern(g, pattern, x0, w, h, trim, rnd, side) {
  g.save();
  g.beginPath(); g.rect(x0, 0, w, h); g.clip();
  g.fillStyle = trim; g.strokeStyle = trim; g.globalAlpha = 0.92;
  const cx = x0 + w / 2;
  switch (pattern) {
    case 'stripes':
      if (!side) { g.fillRect(cx - 52, 0, 40, h); g.fillRect(cx + 12, 0, 40, h); }
      else { g.fillRect(x0, h * 0.47, w, 22); g.fillRect(x0, h * 0.54, w, 7); }
      break;
    case 'single':
      if (!side) g.fillRect(cx + 40, 0, 74, h);
      else g.fillRect(x0, h * 0.5, w, 40);
      break;
    case 'flames': {
      // licks running back from the nose (v = 1 is the front: canvas top)
      const lick = (bx, by, len, wid, dx, dy) => {
        g.beginPath(); g.moveTo(bx - dy * wid, by - dx * wid);
        g.bezierCurveTo(bx + dx * len * 0.4 - dy * wid * 1.3, by + dy * len * 0.4 - dx * wid * 1.3, bx + dx * len * 0.5 + dy * wid, by + dy * len * 0.5 + dx * wid, bx + dx * len, by + dy * len);
        g.bezierCurveTo(bx + dx * len * 0.6 + dy * wid * 1.6, by + dy * len * 0.6 + dx * wid * 1.6, bx + dx * len * 0.2 + dy * wid * 1.4, by + dy * len * 0.2 + dx * wid * 1.4, bx + dy * wid, by + dx * wid);
        g.fill();
      };
      if (!side) { g.fillRect(x0, 0, w, 40); for (let k = 0; k < 9; k++) lick(x0 + (k + 0.5) * w / 9, 34, 110 + rnd() * 130, 24, 0, 1); }
      else { g.fillRect(x0 + w - 40, 0, 40, h); for (let k = 0; k < 7; k++) lick(x0 + w - 34, h * 0.25 + k * h * 0.09, 110 + rnd() * 170, 17, -1, 0); }
      break;
    }
    case 'tiger':
      for (let k = 0; k < 15; k++) {
        const p = (k + 0.3 + rnd() * 0.4) / 15;
        for (const s of side ? [1] : [-1, 1]) {
          g.beginPath();
          if (side) { const x = x0 + p * w; g.moveTo(x, h * 0.2); g.quadraticCurveTo(x + 26, h * 0.4, x - 8 + rnd() * 16, h * (0.55 + rnd() * 0.2)); g.quadraticCurveTo(x + 6, h * 0.4, x - 18, h * 0.2); }
          else { const y = p * h, e = cx + s * w / 2; g.moveTo(e, y); g.quadraticCurveTo(e - s * 70, y + 14, cx + s * (14 + rnd() * 50), y - 10 + rnd() * 20); g.quadraticCurveTo(e - s * 80, y - 6, e, y - 20); }
          g.fill();
        }
      }
      break;
    case 'camo':
      for (let k = 0; k < 34; k++) {
        g.globalAlpha = k % 3 === 0 ? 0.55 : 0.9; g.fillStyle = k % 3 === 0 ? '#2a241c' : trim;
        const x = x0 + rnd() * w, y = rnd() * h;
        g.beginPath();
        for (let j = 0; j < 9; j++) { const a = j / 9 * 6.28, r = 24 + rnd() * 38; g.lineTo(x + Math.cos(a) * r * 1.4, y + Math.sin(a) * r * 0.8); }
        g.closePath(); g.fill();
      }
      break;
    case 'checker': {
      const s = 32;
      for (let x = 0; x < w; x += s) for (let y = 0; y < h; y += s) if (((x + y) / s) % 2 === 0) { if (side ? Math.abs(y - h * 0.5) < 56 : Math.abs(x + s / 2 - w / 2) < 100) g.fillRect(x0 + x, y, s, s); }
      break;
    }
    case 'hazard':
      if (side) { for (let x = -h; x < w; x += 72) { g.beginPath(); g.moveTo(x0 + x, h * 0.66); g.lineTo(x0 + x + 36, h * 0.66); g.lineTo(x0 + x + 92, h * 0.44); g.lineTo(x0 + x + 56, h * 0.44); g.fill(); } }
      else for (const y0 of [0, h - 90]) for (let x = -90; x < w; x += 72) { g.beginPath(); g.moveTo(x0 + x, y0 + 90); g.lineTo(x0 + x + 36, y0 + 90); g.lineTo(x0 + x + 126, y0); g.lineTo(x0 + x + 90, y0); g.fill(); }
      break;
  }
  g.restore();
}

function paintTexture({ paint, trim, pattern, num, seed }) {
  const key = [paint, trim, pattern, num].join(':');
  if (paintCache.has(key)) return paintCache.get(key);
  const c = document.createElement('canvas');
  c.width = TEX_W; c.height = TEX_H;
  const g = c.getContext('2d');
  let r = seed * 9301 + 49297;
  const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
  const half = TEX_W / 2, blob = (x, y, rad, stops) => {
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    for (const [o, col] of stops) grd.addColorStop(o, col);
    g.fillStyle = grd; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  };
  g.fillStyle = hex(paint); g.fillRect(0, 0, TEX_W, TEX_H);
  drawPattern(g, pattern, 0, half, TEX_H, hex(trim), rnd, false);
  drawPattern(g, pattern, half, half, TEX_H, hex(trim), rnd, true);
  // number roundel on the doors
  if (num) {
    g.fillStyle = 'rgba(236,226,200,0.92)'; g.beginPath(); g.ellipse(half + half * 0.52, TEX_H * 0.52, 40, 62, 0, 0, 7); g.fill();
    g.fillStyle = '#1c130c'; g.font = 'bold 92px Impact, "Arial Black", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.save(); g.translate(half + half * 0.52, TEX_H * 0.53); g.scale(0.62, 1); g.fillText(String(num), 0, 0); g.restore();
  }
  // sun-bleached and dusty patches
  for (let i = 0; i < 60; i++) blob(rnd() * TEX_W, rnd() * TEX_H, 20 + rnd() * 80, [[0, `rgba(230,200,160,${0.08 + rnd() * 0.13})`], [1, 'rgba(230,200,160,0)']]);
  // panel gaps
  g.strokeStyle = 'rgba(12,8,5,0.75)'; g.lineWidth = 3;
  g.strokeRect(half * 0.12, TEX_H * 0.03, half * 0.76, TEX_H * 0.3);
  g.strokeRect(half * 0.1, TEX_H * 0.76, half * 0.8, TEX_H * 0.2);
  // grime rising from the sills, streaks running down
  const sill = g.createLinearGradient(0, TEX_H, 0, TEX_H * 0.45);
  sill.addColorStop(0, 'rgba(120,82,50,0.95)'); sill.addColorStop(0.35, 'rgba(130,90,56,0.55)'); sill.addColorStop(1, 'rgba(130,90,56,0)');
  g.fillStyle = sill; g.fillRect(half, 0, half, TEX_H);
  for (let i = 0; i < 70; i++) { g.fillStyle = `rgba(70,36,16,${0.1 + rnd() * 0.25})`; g.fillRect(half + rnd() * half, TEX_H * (0.2 + rnd() * 0.4), 1 + rnd() * 3, 20 + rnd() * 90); }
  // rust blooms with bare metal at the heart
  for (let i = 0; i < 60; i++) {
    const x = rnd() * TEX_W, y = i % 2 ? TEX_H - rnd() * rnd() * TEX_H : rnd() * TEX_H, rad = 4 + rnd() * rnd() * 34;
    blob(x, y, rad, [[0, 'rgba(84,36,14,0.95)'], [0.55, 'rgba(134,66,28,0.75)'], [1, 'rgba(140,70,30,0)']]);
    if (rad > 14) { g.fillStyle = 'rgba(150,140,125,0.6)'; g.beginPath(); g.ellipse(x, y, rad * 0.18, rad * 0.12, rnd() * 3, 0, 7); g.fill(); }
  }
  // scratches and bullet pocks
  g.lineWidth = 1.2;
  for (let i = 0; i < 130; i++) { g.strokeStyle = `rgba(222,212,190,${0.15 + rnd() * 0.35})`; const x = rnd() * TEX_W, y = rnd() * TEX_H; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 80, y + (rnd() - 0.5) * 22); g.stroke(); }
  for (let i = 0; i < 9; i++) { const x = half + rnd() * half, y = TEX_H * (0.3 + rnd() * 0.4); blob(x, y, 9, [[0, 'rgba(10,8,6,1)'], [0.35, 'rgba(12,9,7,1)'], [0.45, 'rgba(190,180,160,0.8)'], [1, 'rgba(120,60,30,0)']]); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  trimCache(paintCache, 40, (old) => old.dispose());
  paintCache.set(key, t);
  return t;
}

// --------------------------------------------------------------- materials
const matCache = new Map();
function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.25, ...opts }));
  return matCache.get(key);
}
const GLASS = () => mat(0x10191b, { roughness: 0.08, metalness: 0.75, transparent: true, opacity: 0.78 });
const DARKGLASS = () => mat(0x141c1e, { roughness: 0.12, metalness: 0.7 });
const RUBBER = () => mat(0x1b1917, { roughness: 0.92, metalness: 0 });
const DARK = () => mat(0x1c1815, { roughness: 0.9, metalness: 0.2 });
const METAL = () => mat(0x77716a, { roughness: 0.42, metalness: 0.8 });
const CHROME = () => mat(0xb9b2a6, { roughness: 0.22, metalness: 0.95 });
const RUST = () => mat(0x7a3f1d, { roughness: 0.95, metalness: 0.25 });
const PRIMER = () => mat(0x6d6a63, { roughness: 0.95, metalness: 0.1 });
const LAMP = () => mat(0xfff3c4, { emissive: 0xffe2a0, emissiveIntensity: 1.1 });
const TAIL = () => mat(0x7a0c0c, { emissive: 0xff1a08, emissiveIntensity: 0.5 });
const BRAKE = () => mat(0xff2010, { emissive: 0xff2408, emissiveIntensity: 4 });
const CLOTH = () => mat(0x5a4630, { roughness: 1, metalness: 0 });
const LEATHER = () => mat(0x3a2418, { roughness: 0.85, metalness: 0 });

// --------------------------------------------------------------- geometry
const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), P3 = new THREE.Vector3(), S3 = new THREE.Vector3(1, 1, 1), UP = new THREE.Vector3(0, 1, 0);
const plain = (g) => { const o = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(o.attributes)) if (!['position', 'normal', 'uv'].includes(k)) o.deleteAttribute(k); o.clearGroups(); return o; };
const at = (g, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => { g.applyMatrix4(M4.compose(P3.set(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), S3.set(1, 1, 1))); return g; };
const boxG = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const plateG = (w, h, d, r = 0.03) => new RoundedBoxGeometry(w, h, d, 1, Math.min(r, w / 2.1, h / 2.1, d / 2.1));
const cylG = (r0, r1, h, seg = 10) => new THREE.CylinderGeometry(r0, r1, h, seg);
// a bar from a to b
function beamG(a, b, r, seg = 6) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), len = d.length();
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.normalize()));
  const m = A.add(B).multiplyScalar(0.5);
  return g.translate(m.x, m.y, m.z);
}

// Collects geometry by material, then emits one mesh per material.
class Bin {
  constructor() { this.m = new Map(); }
  add(material, ...geos) { if (!this.m.has(material)) this.m.set(material, []); this.m.get(material).push(...geos.map(plain)); return this; }
  build(target = new THREE.Group()) {
    for (const [material, geos] of this.m) {
      const mesh = new THREE.Mesh(geos.length === 1 ? geos[0] : mergeGeometries(geos), material);
      mesh.castShadow = true;
      target.add(mesh);
    }
    return target;
  }
}

// Paint UVs by projection: upward faces read the top half of the art, side
// faces the side half. S gives the car's length, width and height range.
function paintUV(g, S) {
  g = g.index ? g.toNonIndexed() : g;
  const p = g.attributes.position, uv = new Float32Array(p.count * 2);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const y0 = S.ride, yr = S.H * 1.9;
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    [a, b, c].forEach((v, k) => {
      let u, w;
      if (Math.abs(n.x) > 0.62) { u = 0.5 + 0.5 * Math.min(0.995, Math.max(0.005, v.z / S.L + 0.5)); w = Math.min(0.99, Math.max(0.01, (v.y - y0) / yr)); }
      else { u = 0.5 * Math.min(0.99, Math.max(0.01, v.x / S.W + 0.5)); w = Math.min(0.995, Math.max(0.005, v.z / S.L + 0.5)); }
      uv[(i + k) * 2] = u; uv[(i + k) * 2 + 1] = w;
    });
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

// Bodywork: a side silhouette with real wheel arches, extruded across the car,
// then pinched at the nose and tail and leaned in above the waistline.
// top: [z, y] points along the upper edge from nose to tail.
function hullG(S, top, o = {}) {
  const pts = [], push = (z, y) => {
    const l = pts[pts.length - 1];
    if (l) { const d = Math.hypot(z - l[0], y - l[1]), n = Math.floor(d / 0.3); for (let k = 1; k <= n; k++) pts.push([l[0] + (z - l[0]) * k / (n + 1), l[1] + (y - l[1]) * k / (n + 1)]); }
    pts.push([z, y]);
  };
  const zf = top[0][0] - (o.chin ?? 0.12), zr = top[top.length - 1][0] + (o.tuck ?? 0.15), ride = S.ride;
  push(zf, ride);
  for (const [z, y] of top) push(z, y);
  push(zr, ride);
  if (o.arches !== false) {
    const R = S.wr * (o.arch || 1.2), dy = Math.min(R * 0.95, Math.max(-R * 0.95, S.wr - ride)), a0 = Math.asin(dy / R);
    for (const zc of [-S.wz, S.wz]) {
      push(zc - R * Math.cos(a0), ride);
      const from = Math.PI + a0, to = -a0;
      for (let k = 1; k < 12; k++) { const a = from + (to - from) * k / 12; pts.push([zc + Math.cos(a) * R, S.wr + Math.sin(a) * R]); }
      pts.push([zc + R * Math.cos(a0), ride]);
    }
  }
  const sh = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
  const bev = o.bevel ?? 0.09, W = o.W || S.W;
  let g = new THREE.ExtrudeGeometry(sh, { depth: W - bev * 2, steps: 4, bevelEnabled: true, bevelThickness: bev, bevelSize: bev * 0.8, bevelOffset: -bev * 0.8, bevelSegments: 2, curveSegments: 1 });
  const p = g.attributes.position, hw = W / 2, hl = S.L / 2, waist = ride + S.H * 0.62;
  for (let i = 0; i < p.count; i++) {
    const Z = p.getX(i), Y = p.getY(i);
    let x = hw - (p.getZ(i) + bev);
    const nose = Math.max(0, (Z / hl - 0.45) / 0.55), tail = Math.max(0, (-Z / hl - 0.5) / 0.5);
    x *= 1 - (o.nose ?? 0.13) * nose * nose - (o.tail ?? 0.07) * tail * tail;
    if (Y > waist) x *= 1 - (o.lean ?? 0.07) * Math.min(1, (Y - waist) / (S.H * 0.4));
    const crown = Y > waist ? (o.crown ?? 0.045) * (1 - (x / hw) ** 2) : 0;
    p.setXYZ(i, x, Y + crown, Z);
  }
  g = plain(g);
  g = toCreasedNormals(g, 0.6);
  return paintUV(g, S);
}
// height of the top edge at z
function topY(top, z) {
  for (let i = 0; i < top.length - 1; i++) { const [z0, y0] = top[i], [z1, y1] = top[i + 1]; if (z <= z0 && z >= z1) return y0 + (y1 - y0) * (z0 - z) / Math.max(1e-6, z0 - z1); }
  return z > top[0][0] ? top[0][1] : top[top.length - 1][1];
}
// a panel laid over the top edge between two stations (bonnet, boot lid)
function skinG(S, top, z0, z1, w, lift = 0.045) {
  const g = new THREE.BoxGeometry(w, 0.035, z0 - z1, 4, 1, 6), p = g.attributes.position, mid = (z0 + z1) / 2;
  for (let i = 0; i < p.count; i++) { const z = p.getZ(i) + mid, x = p.getX(i); p.setXYZ(i, x * (1 - 0.1 * Math.max(0, z / S.L * 2 - 0.4)), p.getY(i) + topY(top, z) + lift + 0.045 * (1 - (x / (S.W / 2)) ** 2), z); }
  return paintUV(toCreasedNormals(plain(g), 0.6), S);
}
// fender flare: a chunky arc over a wheel
function flareG(r, w, x, y, z, arc = Math.PI * 0.94) {
  const g = new THREE.TorusGeometry(r, 0.045, 5, 14, arc);
  g.rotateZ((Math.PI - arc) / 2);
  g.rotateY(Math.PI / 2);
  g.scale(w / 0.09, 1, 1);
  return g.translate(x, y, z);
}

function wheelTemplate(r, w, style, lite = false) {
  const spin = new THREE.Group();
  const b = new Bin(), rub = RUBBER(), hw = w / 2;
  // rounded tyre carcass, hollow in the middle
  const prof = [[r * 0.6, -hw * 0.82], [r * 0.82, -hw], [r * 0.95, -hw * 0.88], [r, -hw * 0.6], [r, hw * 0.6], [r * 0.95, hw * 0.88], [r * 0.82, hw], [r * 0.6, hw * 0.82]].map(([a, c]) => new THREE.Vector2(a, c));
  b.add(rub, new THREE.LatheGeometry(lite ? prof.slice(1, 7) : prof, lite ? 14 : 22).rotateZ(Math.PI / 2));
  // tread blocks
  const n = lite ? 0 : 18, lug = r * 0.07;
  for (let k = 0; k < n; k++) for (const s of [-1, 1]) {
    const a = (k + (s > 0 ? 0.5 : 0)) / n * Math.PI * 2;
    const g = boxG(w * 0.44, lug, r * 0.2); g.rotateY(s * 0.4); g.translate(s * w * 0.25, r + lug * 0.25, 0); g.rotateX(a);
    b.add(rub, g);
  }
  const rim = style === 'chrome' ? CHROME() : style === 'rust' ? RUST() : METAL();
  if (!lite) for (const s of [-1, 1]) b.add(rim, new THREE.TorusGeometry(r * 0.62, r * 0.05, 5, 20).rotateY(Math.PI / 2).translate(s * hw * 0.84, 0, 0));
  b.add(DARK(), cylG(r * 0.7, r * 0.7, w * 0.5, lite ? 10 : 16).rotateZ(Math.PI / 2));
  for (let k = 0; k < 5; k++) b.add(rim, boxG(w * 0.66, r * 0.17, r * 0.6).translate(0, 0, r * 0.32).rotateX(k / 5 * Math.PI * 2));
  b.add(rim, cylG(r * 0.18, r * 0.2, w * 1.02, 8).rotateZ(Math.PI / 2));
  if (style === 'spike') for (const s of [-1, 1]) b.add(METAL(), new THREE.ConeGeometry(r * 0.13, 0.3, 6).rotateZ(-s * Math.PI / 2).translate(s * (hw + 0.17), 0, 0));
  b.build(spin);
  return spin;
}
const wheelCache = new Map();
function wheel(r, w, x, y, z, style = 'metal') {
  const key = `${r}:${w}:${style}`;
  if (!wheelCache.has(key)) wheelCache.set(key, wheelTemplate(r, w, style));
  const g = new THREE.Group();
  g.add(wheelCache.get(key).clone(true));
  g.position.set(x, y, z);
  g.userData = { part: 'wheel', side: x > 0 ? 'left' : 'right', end: z > 0 ? 'front' : 'back', wheel: true, r, y0: y };
  return g;
}

// Hunched behind the wheel: helmet, goggles, shoulders.
function driver(b, x, y, z, helmet) {
  b.add(LEATHER(), at(plateG(0.46, 0.42, 0.28, 0.1), x, y, z), at(boxG(0.1, 0.1, 0.42), x + 0.19, y + 0.05, z + 0.26, 0.2), at(boxG(0.1, 0.1, 0.42), x - 0.19, y + 0.05, z + 0.26, 0.2));
  b.add(mat(helmet, { roughness: 0.4, metalness: 0.4 }), new THREE.SphereGeometry(0.17, 12, 9).translate(x, y + 0.36, z + 0.02));
  b.add(DARKGLASS(), at(plateG(0.27, 0.1, 0.12, 0.04), x, y + 0.37, z + 0.14));
  b.add(DARK(), at(plateG(0.52, 0.7, 0.14, 0.06), x, y + 0.02, z - 0.24, -0.12), new THREE.TorusGeometry(0.16, 0.02, 5, 14).rotateX(-0.5).translate(x, y + 0.08, z + 0.48));
}

// ------------------------------------------------------------------ roster
// L/W length and width, H body depth, ride ground clearance, wr/ww wheel
// radius and width, wz axle offset. top: nose-to-tail profile of the bodywork.
// cab: greenhouse [rear foot z, front foot z, rear roof z, front roof z, height, foot width, roof width]
const SHAPES = {
  buggy: { L: 3.9, W: 1.9, H: 0.5, ride: 0.5, wr: 0.56, ww: 0.46, wz: 1.32, rim: 'metal', open: true, hullW: 1.12, pattern: 'single', num: 13,
    top: [[1.85, 0.62], [1.7, 0.8], [0.75, 0.98], [0.5, 0.92], [-0.75, 0.92], [-1.0, 1.0], [-1.5, 0.95], [-1.6, 0.7]], hull: { arches: false, nose: 0.5, tail: 0.1 } },
  wedge: { L: 4.6, W: 2.0, H: 0.6, ride: 0.22, wr: 0.38, ww: 0.4, wz: 1.45, rim: 'chrome', pattern: 'single', num: 9,
    top: [[2.28, 0.38], [2.2, 0.46], [1.0, 0.72], [0.55, 0.8], [-1.5, 0.92], [-2.2, 0.94], [-2.28, 0.6]], cab: [-1.5, 0.75, -0.75, -0.1, 0.44, 1.62, 1.18], hull: { nose: 0.2, tail: 0.04, arch: 1.14 } },
  openwheel: { L: 4.9, W: 1.1, H: 0.5, ride: 0.2, wr: 0.44, ww: 0.42, wz: 1.55, rim: 'chrome', wide: 1.95, open: true, pattern: 'stripes', num: 1,
    top: [[2.42, 0.34], [2.3, 0.46], [0.8, 0.66], [0.3, 0.8], [0.1, 0.62], [-0.65, 0.62], [-0.85, 0.98], [-1.9, 0.78], [-2.42, 0.5]], hull: { arches: false, nose: 0.62, tail: 0.45, lean: 0.16 } },
  muscle: { L: 4.9, W: 2.0, H: 0.72, ride: 0.32, wr: 0.44, ww: 0.42, wz: 1.52, rim: 'chrome', pattern: 'stripes', num: 66,
    top: [[2.42, 0.56], [2.44, 0.88], [2.3, 0.97], [0.62, 1.05], [0.4, 1.02], [-1.35, 1.04], [-1.6, 1.08], [-2.3, 1.12], [-2.44, 1.0], [-2.4, 0.6]], cab: [-1.55, 0.62, -0.95, -0.02, 0.52, 1.7, 1.32] },
  pickup: { L: 5.0, W: 2.05, H: 0.78, ride: 0.66, wr: 0.58, ww: 0.48, wz: 1.55, rim: 'rust', pattern: 'none', num: 0,
    top: [[2.42, 0.86], [2.46, 1.26], [2.3, 1.36], [1.15, 1.42], [0.9, 1.42], [-0.62, 1.42], [-0.66, 1.42], [-2.42, 1.42], [-2.46, 0.9]], cab: [-0.62, 1.18, -0.5, 0.48, 0.66, 1.78, 1.5], hull: { nose: 0.08, tail: 0.02, lean: 0.03, arch: 1.24 } },
  sedan: { L: 4.9, W: 2.05, H: 0.76, ride: 0.36, wr: 0.44, ww: 0.42, wz: 1.5, rim: 'spike', pattern: 'hazard', num: 0,
    top: [[2.4, 0.6], [2.42, 1.0], [2.3, 1.06], [0.95, 1.12], [0.7, 1.1], [-1.4, 1.12], [-1.6, 1.16], [-2.38, 1.12], [-2.42, 0.66]], cab: [-1.62, 0.98, -1.05, 0.3, 0.58, 1.76, 1.42] },
  rod: { L: 4.8, W: 1.85, H: 0.66, ride: 0.4, wr: 0.52, ww: 0.46, wz: 1.55, rim: 'chrome', wide: 2.0, pattern: 'flames', num: 0, hullW: 1.42,
    top: [[1.7, 0.7], [1.72, 0.98], [0.55, 1.02], [0.2, 1.08], [-1.5, 1.1], [-2.1, 1.02], [-2.3, 0.8]], cab: [-1.62, 0.08, -1.3, -0.3, 0.56, 1.34, 1.16], hull: { arches: false, nose: 0.2, tail: 0.18 } },
  flatbed: { L: 5.7, W: 2.25, H: 0.72, ride: 0.62, wr: 0.58, ww: 0.5, wz: 1.75, rim: 'rust', pattern: 'none', num: 0,
    top: [[2.72, 0.84], [2.78, 1.42], [2.6, 1.52], [2.15, 1.56], [0.55, 1.56], [0.5, 1.12], [-2.76, 1.12], [-2.8, 0.8]], cab: [0.55, 2.2, 0.66, 1.62, 0.74, 1.96, 1.74], hull: { nose: 0.1, tail: 0, lean: 0.03, arch: 1.18 } },
  van: { L: 5.4, W: 2.25, H: 1.0, ride: 0.46, wr: 0.54, ww: 0.48, wz: 1.68, rim: 'spike', pattern: 'none', num: 0,
    top: [[2.6, 0.72], [2.66, 1.3], [2.5, 1.44], [1.75, 1.52], [1.15, 2.34], [1.0, 2.42], [-2.5, 2.44], [-2.64, 2.3], [-2.66, 0.7]], hull: { nose: 0.08, tail: 0.02, lean: 0.06, arch: 1.18, bevel: 0.12 } },
  cab: { L: 8.6, W: 2.6, H: 1.1, ride: 0.7, wr: 0.62, ww: 0.56, wz: 3.0, rim: 'chrome', pattern: 'flames', num: 0, sixer: true,
    top: [[4.1, 0.95], [4.18, 1.8], [3.95, 1.92], [2.55, 2.0], [0.6, 2.0], [0.55, 1.3], [-4.2, 1.3], [-4.25, 0.95]], cab: [0.6, 2.55, 0.7, 2.05, 1.25, 2.3, 2.1], hull: { nose: 0.16, tail: 0, lean: 0.03, arch: 1.14 } },
  tanker: { L: 8.6, W: 2.6, H: 0.9, ride: 0.7, wr: 0.62, ww: 0.56, wz: 3.0, rim: 'rust', pattern: 'none', num: 0, sixer: true,
    top: [[4.15, 0.95], [4.22, 1.9], [4.0, 2.05], [3.6, 2.1], [1.85, 2.1], [1.8, 1.2], [-4.2, 1.2], [-4.25, 0.9]], cab: [1.85, 3.7, 1.95, 3.3, 1.05, 2.3, 2.1], hull: { nose: 0.08, tail: 0, lean: 0.03, arch: 1.14 } },
};

const NO_SHADOW = new Set(['glass', 'light', 'mirror', 'bars', 'pipe']);
const templates = new Map();

// opts: paint, trim, pattern, finish ('matte' | 'metal' | 'chrome'), flame (boost colour)
export function buildCar(carId, opts = {}) {
  const def = CAR_BY_ID[carId] || CAR_BY_ID.bonesaw;
  const S = SHAPES[def.shape] || SHAPES.muscle;
  const look = { paint: opts.paint ?? def.paint, trim: opts.trim ?? def.trim, pattern: opts.pattern ?? S.pattern, num: S.num, finish: opts.finish || 'worn', flame: opts.flame ?? 0x9dff2a };
  const key = def.id + JSON.stringify(look);
  if (!templates.has(key)) { trimCache(templates, 48, () => {}); templates.set(key, assemble(def, S, look)); }
  const T = templates.get(key);
  const root = T.root.clone(true);
  const body = root.children[0];
  let chassis = null; const wheels = [], flames = [], brakes = [];
  for (const o of body.children) {
    const n = o.name;
    if (n === 'chassis') chassis = o; else if (n === 'wheel') wheels.push(o); else if (n === 'flame') flames.push(o); else if (n === 'brake') brakes.push(o);
  }
  chassis.geometry = chassis.geometry.clone();
  chassis.material = chassis.material.clone();
  for (const f of flames) f.visible = false;
  for (const b of brakes) b.visible = false;
  root.userData = { carId: def.id, body, chassis, wheels, flames, brakes, S, dents: 0, color: new THREE.Color(look.paint), flame: new THREE.Color(look.flame), looks: opts };
  return root;
}

function assemble(def, S, look) {
  const tex = paintTexture({ ...look, seed: def.id.length * 7 + def.speed * 13 + def.weight });
  const FIN = { worn: [0.5, 0.35], matte: [0.95, 0.05], metal: [0.28, 0.8], chrome: [0.08, 1] }[look.finish] || [0.5, 0.35];
  const paint = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: FIN[0], metalness: FIN[1], map: tex });
  const trim = mat(look.trim, { roughness: 0.6, metalness: 0.5 });
  const root = new THREE.Group(), body = new THREE.Group();
  root.add(body);
  const top = S.top, hl = S.L / 2, W = S.W, ride = S.ride;
  const fix = new Bin(); // bolted on for good
  const part = (name, side, hp, fn) => { const b = new Bin(); fn(b); const g = b.build(); g.userData = { part: name, side, hp }; if (NO_SHADOW.has(name)) for (const m of g.children) m.castShadow = false; body.add(g); return g; };
  const LR = (fn) => { for (const s of [1, -1]) fn(s, s > 0 ? 'left' : 'right'); };

  // hull
  const chassis = new THREE.Mesh(hullG(S, top, { ...(S.hull || {}), W: S.hullW || W }), paint);
  chassis.castShadow = true; chassis.receiveShadow = true; chassis.name = 'chassis';
  chassis.userData = { part: 'chassis', side: 'core', hp: 99 };
  body.add(chassis);
  // underbody and axles
  const trackW = (S.wide || W) / 2 + (S.wide ? 0.08 : -0.06);
  if (S.hull?.arches !== false) fix.add(DARK(), at(boxG(W - S.ww * 2 - 0.3, S.H * 0.7, S.L * 0.86), 0, ride + S.H * 0.38, 0));
  for (const z of [S.wz, -S.wz]) fix.add(DARK(), beamG([-trackW, S.wr, z], [trackW, S.wr, z], 0.07));

  // greenhouse
  if (S.cab) {
    const [z0b, z1b, z0t, z1t, h, wb, wt] = S.cab;
    const yb = (z) => topY(top, z) + 0.02, yt = Math.max(yb(z0b), yb(z1b)) + h;
    const c = (s, front, up) => up ? [s * wt / 2, yt, front ? z1t : z0t] : [s * wb / 2, yb(front ? z1b : z0b), front ? z1b : z0b];
    // seat and driver first, so losing the glass reveals somebody
    driver(fix, wb * 0.2, Math.min(yt - 0.52, yb(0) + 0.12), (z0b + z1b) / 2 - 0.05, look.trim);
    fix.add(DARK(), at(plateG(0.5, 0.6, 0.14, 0.05), -wb * 0.2, yb(0) + 0.1, (z0b + z1b) / 2 - 0.3, -0.12));
    const face = (a, b, d, e) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...d, ...a, ...d, ...e], 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(12).fill(0), 2)); g.computeVertexNormals(); return g; };
    const inset = (p) => [p[0] * 0.97, p[1] - 0.01, p[2]];
    const q = (a, b, d, e) => face(inset(a), inset(b), inset(d), inset(e));
    part('glass', 'front', 0.22, b => b.add(GLASS(), q(c(-1, 1, 0), c(1, 1, 0), c(1, 1, 1), c(-1, 1, 1))));
    part('glass', 'back', 0.22, b => b.add(GLASS(), q(c(1, 0, 0), c(-1, 0, 0), c(-1, 0, 1), c(1, 0, 1))));
    LR((s, side) => part('glass', side, 0.22, b => b.add(GLASS(), s > 0 ? q(c(1, 1, 0), c(1, 0, 0), c(1, 0, 1), c(1, 1, 1)) : q(c(-1, 0, 0), c(-1, 1, 0), c(-1, 1, 1), c(-1, 0, 1)))));
    part('roof', 'top', 0.7, b => {
      const r = 0.055;
      const roof = new RoundedBoxGeometry(wt + 0.12, 0.09, z1t - z0t + 0.14, 2, 0.04).translate(0, yt + 0.01, (z0t + z1t) / 2);
      b.add(paint, paintUV(toCreasedNormals(plain(roof), 0.7), S));
      LR(s => {
        b.add(paint, paintUV(plain(beamG(c(s, 1, 0), c(s, 1, 1), r)), S), paintUV(plain(beamG(c(s, 0, 0), c(s, 0, 1), r * 1.5)), S));
        const m0 = [s * wb / 2, yb((z0b + z1b) / 2), (z0b + z1b) / 2 - 0.12], m1 = [s * wt / 2, yt, (z0t + z1t) / 2 - 0.12];
        b.add(paint, paintUV(plain(beamG(m0, m1, r)), S));
      });
    });
  }

  // bonnet, doors (one door never matches: this is a scrapyard build)
  if (def.shape !== 'van' && !S.open && def.shape !== 'rod') {
    const hz = S.cab ? S.cab[1] + 0.12 : hl * 0.4;
    part('hood', 'front', 0.45, b => b.add(paint, skinG(S, top, hl * 0.9, Math.max(hz, hl * 0.2), W * 0.74)));
  }
  if (S.hull?.arches !== false) LR((s, side) => part('door', side, 0.5, b => {
    const dz = S.cab ? Math.min(1.15, (S.cab[1] - S.cab[0]) * 0.52) : 1.1, zc = S.cab ? (S.cab[0] + S.cab[1]) / 2 + 0.12 : 0.5;
    const g = plateG(0.05, S.H * 0.66, dz, 0.02).translate(s * (W / 2 + 0.012), ride + S.H * 0.42, zc);
    b.add(s < 0 && def.weight > 3 ? PRIMER() : paint, s < 0 && def.weight > 3 ? g : paintUV(plain(g), S));
    b.add(CHROME(), at(boxG(0.05, 0.035, 0.16), s * (W / 2 + 0.05), ride + S.H * 0.6, zc - dz * 0.36));
  }));
  // arch flares
  if (S.hull?.arches !== false) LR((s) => { for (const z of [S.wz, -S.wz]) fix.add(trim, flareG(S.wr * (S.hull?.arch || 1.2) + 0.02, 0.14, s * (W / 2 - 0.01), S.wr, z)); });
  // mirrors
  if (S.cab) LR((s, side) => part('mirror', side, 0.1, b => b.add(DARK(), beamG([s * S.cab[5] / 2, topY(top, S.cab[1]) + 0.1, S.cab[1] - 0.25], [s * (W / 2 + 0.16), topY(top, S.cab[1]) + 0.24, S.cab[1] - 0.2], 0.018), at(plateG(0.07, 0.17, 0.22, 0.03), s * (W / 2 + 0.18), topY(top, S.cab[1]) + 0.27, S.cab[1] - 0.2))));

  // lamps, grille, bumpers
  const lampY = Math.min(topY(top, hl * 0.93) - 0.18, ride + S.H * 0.74), frontZ = top[0][0], hw2 = (S.hullW || W) / 2;
  const lampR = def.cls === 'rig' ? 0.2 : 0.14;
  if (def.shape !== 'wedge') LR((s) => {
    const x = s * hw2 * (S.hull?.nose > 0.4 ? 0.52 : 0.7);
    part('light', 'front', 0.12, b => b.add(CHROME(), cylG(lampR + 0.035, lampR, 0.16, 14).rotateX(Math.PI / 2).translate(x, lampY, frontZ + 0.02)).add(LAMP(), cylG(lampR, lampR, 0.03, 14).rotateX(Math.PI / 2).translate(x, lampY, frontZ + 0.1)));
  });
  else LR((s) => part('light', 'front', 0.12, b => b.add(LAMP(), at(plateG(0.42, 0.06, 0.05, 0.02), s * W * 0.27, 0.46, frontZ - 0.02, 0, -s * 0.16))));
  if (!S.open && def.shape !== 'wedge') {
    const gw = hw2 * 0.86, gy = lampY - 0.02, gh = Math.min(0.42, S.H * 0.5);
    fix.add(DARK(), at(boxG(gw, gh, 0.06), 0, gy, frontZ + 0.02));
    for (let k = 0; k < 9; k++) fix.add(METAL(), at(boxG(0.03, gh, 0.05), -gw / 2 + (k + 0.5) * gw / 9, gy, frontZ + 0.06));
  }
  const backZ = top[top.length - 1][0], tailY = ride + S.H * (S.hull?.arches === false ? 0.5 : 0.72);
  LR((s) => part('light', 'back', 0.14, b => b.add(TAIL(), at(plateG(0.3, 0.13, 0.05, 0.03), s * hw2 * 0.7, tailY, backZ - 0.03)).add(CHROME(), at(boxG(0.36, 0.03, 0.05), s * hw2 * 0.7, tailY - 0.1, backZ - 0.02))));
  { const b = new Bin(); LR(s => b.add(BRAKE(), at(plateG(0.32, 0.15, 0.06, 0.03), s * hw2 * 0.7, tailY, backZ - 0.05))); const g = b.build(); g.name = 'brake'; for (const m of g.children) m.castShadow = false; body.add(g); }
  if (!S.open) {
    part('bumper', 'front', 0.28, b => { b.add(trim, at(plateG(W * 0.98, 0.17, 0.13, 0.05), 0, ride + 0.12, frontZ + 0.17)); LR(s => b.add(METAL(), at(boxG(0.09, 0.24, 0.2), s * W * 0.3, ride + 0.14, frontZ + 0.1))); });
    part('bumper', 'back', 0.28, b => { b.add(trim, at(plateG(W * 0.98, 0.17, 0.13, 0.05), 0, ride + 0.12, backZ - 0.15)); b.add(mat(0xd8c79a), at(boxG(0.4, 0.16, 0.02), 0, ride + 0.32, backZ - 0.06)); });
  }

  // wheels
  for (const [s, e] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const big = def.shape === 'rod' || def.shape === 'openwheel' ? (e < 0 ? 1.14 : 0.88) : 1, r = S.wr * big;
    const w = wheel(r, S.ww * (e < 0 ? 1.12 : 1), s * trackW, r, e * S.wz, S.rim); w.name = 'wheel'; body.add(w);
    if (S.sixer && e < 0) { const w2 = wheel(r, S.ww * 1.12, s * trackW, r, -S.wz + 1.35, S.rim); w2.name = 'wheel'; body.add(w2); }
  }

  const exhausts = []; // boost flames come out of these
  const tail = (x, y, z, r = 0.06) => { fix.add(METAL(), cylG(r, r * 1.15, 0.5, 9).rotateX(Math.PI / 2).translate(x, y, z + 0.18)); exhausts.push([x, y, z - 0.06]); };
  const jerry = (b, x, y, z, col = 0x5a1f14) => b.add(mat(col, { roughness: 0.7 }), at(plateG(0.16, 0.42, 0.32, 0.03), x, y, z)).add(DARK(), at(boxG(0.05, 0.05, 0.2), x, y + 0.24, z));
  const spare = (b, x, y, z, rx = 0, ry = 0) => { const T2 = wheelTemplate(0.42, 0.26, 'rust'); T2.traverse(o => { if (o.isMesh) b.add(o.material, at(o.geometry.clone().rotateY(Math.PI / 2), x, y, z, rx, ry)); }); };
  const aerial = (x, y, z, col) => { fix.add(DARK(), beamG([x, y, z], [x, y + 1.25, z - 0.3], 0.012, 4)); fix.add(mat(col, { side: THREE.DoubleSide, roughness: 1 }), at(new THREE.PlaneGeometry(0.42, 0.24, 3, 1), x, y + 1.08, z - 0.5, 0, Math.PI / 2, 0.12)); };
  const blower = (b, z, y) => {
    b.add(METAL(), at(plateG(0.46, 0.2, 0.62, 0.05), 0, y + 0.08, z)); b.add(CHROME(), at(plateG(0.4, 0.17, 0.42, 0.05), 0, y + 0.27, z));
    for (let k = 0; k < 6; k++) b.add(CHROME(), at(boxG(0.42, 0.012, 0.03), 0, y + 0.36, z - 0.16 + k * 0.065));
    b.add(DARK(), at(plateG(0.44, 0.17, 0.22, 0.05), 0, y + 0.44, z + 0.03)); b.add(trim, at(boxG(0.36, 0.09, 0.02), 0, y + 0.45, z + 0.15));
    b.add(DARK(), cylG(0.14, 0.14, 0.05, 14).rotateX(Math.PI / 2).translate(0, y + 0.16, z + 0.36));
  };
  const spikes = (b, n, w, y, z, len = 0.42) => { for (let k = 0; k < n; k++) b.add(METAL(), new THREE.ConeGeometry(0.075, len, 5).rotateX(Math.PI / 2).translate(-w / 2 + (k + 0.5) * w / n, y, z + len / 2)); };
  const bolts = (b, xs, ys, z, r = 0.028) => { for (const x of xs) for (const y of ys) b.add(METAL(), cylG(r, r, 0.03, 6).rotateX(Math.PI / 2).translate(x, y, z)); };

  switch (def.shape) {
    case 'buggy': {
      const y0 = 0.92, yT = 1.78, r = 0.04;
      driver(fix, 0, 1.12, -0.28, look.trim);
      LR((s, side) => part('cage', side, 0.5, b => {
        b.add(trim, beamG([s * 0.52, y0, 0.62], [s * 0.44, yT, 0.14], r), beamG([s * 0.44, yT, 0.14], [s * 0.44, yT, -0.62], r), beamG([s * 0.44, yT, -0.62], [s * 0.54, y0, -0.85], r),
          beamG([s * 0.44, yT, -0.62], [s * 0.42, 1.0, -1.65], r), beamG([s * 0.52, y0 + 0.3, 0.45], [s * 0.54, y0 + 0.28, -0.8], r), beamG([s * 0.56, 0.6, 0.9], [s * 0.86, 0.62, 0.0], r), beamG([s * 0.86, 0.62, 0.0], [s * 0.56, 0.6, -0.9], r));
      }));
      part('cage', 'top', 0.6, b => { b.add(trim, beamG([-0.44, yT, 0.14], [0.44, yT, 0.14], r), beamG([-0.44, yT, -0.62], [0.44, yT, -0.62], r), beamG([-0.44, yT, 0.14], [0.44, yT, -0.62], r * 0.8)); b.add(paint, paintUV(plain(plateG(0.94, 0.03, 0.72, 0.01).translate(0, yT + 0.05, -0.24)), S));
        for (let k = 0; k < 4; k++) b.add(CHROME(), cylG(0.1, 0.07, 0.1, 10).rotateX(Math.PI / 2).translate(-0.36 + k * 0.24, yT + 0.12, 0.16)).add(LAMP(), cylG(0.085, 0.085, 0.02, 10).rotateX(Math.PI / 2).translate(-0.36 + k * 0.24, yT + 0.12, 0.22)); });
      // suspension arms, springs and an air-cooled lump out back
      LR(s => { for (const z of [S.wz, -S.wz]) { fix.add(METAL(), beamG([s * 0.4, 0.66, z + 0.28], [s * 0.85, 0.52, z], 0.03), beamG([s * 0.4, 0.66, z - 0.28], [s * 0.85, 0.52, z], 0.03)); for (let k = 0; k < 6; k++) fix.add(mat(0xc23b22), new THREE.TorusGeometry(0.07, 0.016, 4, 10).rotateX(Math.PI / 2).translate(s * (0.46 + k * 0.04), 1.06 - k * 0.07, z)); } });
      part('engine', 'back', 0.6, b => { b.add(METAL(), at(plateG(0.62, 0.36, 0.5, 0.06), 0, 1.02, -1.62)); LR(s => { for (let k = 0; k < 5; k++) b.add(METAL(), at(boxG(0.28, 0.24, 0.025), s * 0.38, 1.02, -1.45 - k * 0.07)); }); b.add(CHROME(), cylG(0.13, 0.13, 0.1, 12).translate(0, 1.27, -1.6)); });
      LR(s => { fix.add(CHROME(), beamG([s * 0.4, 0.95, -1.75], [s * 0.42, 1.3, -2.05], 0.05, 8)); exhausts.push([s * 0.42, 1.32, -2.1]); });
      part('bumper', 'front', 0.25, b => { b.add(trim, beamG([-0.55, 0.62, 1.98], [0.55, 0.62, 1.98], 0.045), beamG([-0.4, 0.88, 1.9], [0.4, 0.88, 1.9], 0.035)); LR(s => b.add(trim, beamG([s * 0.4, 0.88, 1.9], [s * 0.45, 0.62, 1.98], 0.035), beamG([s * 0.3, 0.62, 1.98], [s * 0.3, 0.64, 1.6], 0.035))); });
      part('spare', 'back', 0.4, b => spare(b, 0, 1.35, -1.25, 0.9));
      aerial(-0.5, 1.0, -1.1, 0xc23b22);
      break;
    }
    case 'wedge':
      LR((s, side) => part('fin', side, 0.3, b => {
        const sh = new THREE.Shape([[-2.3, 0.86], [-1.0, 0.86], [-1.9, 1.36], [-2.5, 1.42]].map(p => new THREE.Vector2(...p)));
        const g = new THREE.ExtrudeGeometry(sh, { depth: 0.05, bevelEnabled: false }); const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setXYZ(i, s * (W / 2 - 0.1) - (p.getZ(i) - 0.025) + s * (p.getY(i) - 0.86) * 0.22, p.getY(i), p.getX(i)); g.computeVertexNormals(); b.add(paint, paintUV(plain(g), S));
      }));
      part('wing', 'back', 0.3, b => b.add(trim, at(plateG(W * 1.02, 0.045, 0.42, 0.02), 0, 1.4, -2.24, 0.12)));
      part('splitter', 'front', 0.2, b => { b.add(METAL(), at(plateG(W * 1.0, 0.04, 0.5, 0.015), 0, 0.2, 2.14)); LR(s => b.add(METAL(), beamG([s * 0.5, 0.22, 2.3], [s * 0.45, 0.42, 2.15], 0.015, 4))); });
      // louvres, side scoops, rear diffuser
      for (let k = 0; k < 6; k++) fix.add(DARK(), at(boxG(1.0, 0.03, 0.09), 0, 0.93 + k * 0.004, -1.55 - k * 0.12, 0.35));
      LR(s => { fix.add(DARK(), at(plateG(0.12, 0.22, 0.5, 0.04), s * (W / 2 - 0.02), 0.62, -0.62)); fix.add(trim, at(plateG(0.09, 0.05, S.wz * 2 - 0.95, 0.02), s * (W / 2 + 0.03), 0.26, 0)); });
      for (let k = -2; k <= 2; k++) fix.add(DARK(), at(boxG(0.03, 0.2, 0.42), k * 0.3, 0.26, -2.2));
      tail(0.3, 0.42, -2.42, 0.075); tail(-0.3, 0.42, -2.42, 0.075);
      break;
    case 'openwheel': {
      driver(fix, 0, 0.74, -0.32, look.trim);
      LR(s => { for (const z of [S.wz, -S.wz]) for (const o of [0.32, -0.32]) for (const y of [0.34, 0.56]) fix.add(CHROME(), beamG([s * 0.28, y, z + o], [s * (trackW - 0.18), y, z], 0.022, 5)); });
      part('wing', 'back', 0.3, b => { b.add(trim, at(plateG(1.9, 0.05, 0.42, 0.02), 0, 1.24, -2.28, 0.16), at(plateG(1.9, 0.04, 0.2, 0.015), 0, 1.36, -2.5, 0.45)); LR(s => b.add(paint, paintUV(plain(plateG(0.04, 0.42, 0.62, 0.01).translate(s * 0.95, 1.2, -2.3)), S)).add(METAL(), beamG([s * 0.18, 0.62, -2.05], [s * 0.3, 1.22, -2.25], 0.03))); });
      part('wing', 'front', 0.3, b => { b.add(trim, at(plateG(1.86, 0.04, 0.42, 0.015), 0, 0.26, 2.46, 0.06)); LR(s => b.add(trim, at(plateG(0.03, 0.2, 0.5, 0.01), s * 0.93, 0.34, 2.46))); });
      LR((s, side) => part('pipe', side, 0.35, b => { for (let k = 0; k < 4; k++) b.add(CHROME(), beamG([s * 0.36, 0.72, -0.95 - k * 0.2], [s * 0.6, 0.86, -1.12 - k * 0.2], 0.035, 7)); b.add(CHROME(), beamG([s * 0.6, 0.86, -1.05], [s * 0.6, 0.8, -2.2], 0.055, 9)); }));
      LR(s => exhausts.push([s * 0.6, 0.8, -2.26]));
      part('blower', 'back', 0.5, b => blower(b, -1.15, 0.86));
      break;
    }
    case 'muscle':
      // sawtooth cow-catcher
      part('blade', 'front', 0.42, b => { b.add(RUST(), at(plateG(W * 0.94, 0.26, 0.08, 0.02), 0, 0.42, 2.66, -0.3)); for (let k = -4; k <= 4; k++) b.add(METAL(), new THREE.ConeGeometry(0.1, 0.44, 4).rotateX(Math.PI / 2).translate(k * 0.21, 0.36, 2.86)); bolts(b, [-0.8, -0.4, 0, 0.4, 0.8], [0.48], 2.74); });
      part('blower', 'front', 0.5, b => blower(b, 1.3, 1.04));
      LR((s, side) => {
        part('pipe', side, 0.4, b => { for (let k = 0; k < 4; k++) b.add(CHROME(), beamG([s * (W / 2 - 0.05), 0.62, 0.85 - k * 0.18], [s * (W / 2 + 0.12), 0.36, 0.7 - k * 0.18], 0.04, 7)); b.add(CHROME(), beamG([s * (W / 2 + 0.12), 0.34, 0.75], [s * (W / 2 + 0.12), 0.34, -0.72], 0.075, 10)); });
        exhausts.push([s * (W / 2 + 0.12), 0.34, -0.78]);
      });
      part('spoiler', 'back', 0.3, b => { b.add(paint, paintUV(plain(plateG(W * 0.86, 0.045, 0.3, 0.02).translate(0, 1.32, -2.32)), S)); LR(s => b.add(trim, at(boxG(0.05, 0.2, 0.18), s * W * 0.34, 1.22, -2.3))); });
      LR(s => fix.add(DARK(), at(plateG(0.05, 0.12, 0.42, 0.02), s * (W / 2 + 0.005), 0.86, -1.02)));
      aerial(-0.8, 1.1, -1.7, 0x222222);
      break;
    case 'pickup':
      // the bed: dark well, rails, and somebody's whole life in the back
      fix.add(DARK(), at(boxG(W * 0.8, 0.05, 1.66), 0, 1.44, -1.52));
      part('cage', 'back', 0.4, b => { b.add(trim, beamG([-0.82, 1.42, -0.78], [-0.82, 2.14, -0.78], 0.045), beamG([0.82, 1.42, -0.78], [0.82, 2.14, -0.78], 0.045), beamG([-0.82, 2.14, -0.78], [0.82, 2.14, -0.78], 0.045), beamG([-0.82, 2.14, -0.78], [-0.86, 1.46, -2.3], 0.04), beamG([0.82, 2.14, -0.78], [0.86, 1.46, -2.3], 0.04), beamG([-0.82, 1.5, -0.78], [0.82, 2.1, -0.78], 0.025)); });
      part('cargo', 'back', 0.5, b => { jerry(b, 0.62, 1.68, -1.15); jerry(b, 0.62, 1.68, -1.5, 0x3a4a26); jerry(b, 0.42, 1.68, -1.15, 0x8a7a2a); b.add(CLOTH(), at(plateG(0.8, 0.36, 0.7, 0.12), -0.34, 1.62, -1.25, 0, 0.2), at(plateG(0.7, 0.3, 0.5, 0.12), -0.3, 1.92, -1.2, 0, -0.3)); });
      part('spare', 'back', 0.45, b => spare(b, -0.2, 1.6, -1.98, Math.PI / 2 - 0.15));
      part('lightbar', 'top', 0.3, b => { b.add(DARK(), beamG([-0.68, 2.16, 0.36], [0.68, 2.16, 0.36], 0.03)); for (let k = 0; k < 5; k++) b.add(CHROME(), cylG(0.11, 0.08, 0.12, 12).rotateX(Math.PI / 2).translate(-0.56 + k * 0.28, 2.25, 0.38)).add(LAMP(), cylG(0.095, 0.095, 0.02, 12).rotateX(Math.PI / 2).translate(-0.56 + k * 0.28, 2.25, 0.45)); });
      part('bullbar', 'front', 0.5, b => { for (const y of [0.86, 1.08, 1.3]) b.add(trim, beamG([-0.74, y, 2.74], [0.74, y, 2.74], 0.04)); LR(s => b.add(trim, beamG([s * 0.55, 0.72, 2.74], [s * 0.55, 1.42, 2.7], 0.05))); b.add(METAL(), cylG(0.09, 0.09, 0.5, 10).rotateZ(Math.PI / 2).translate(0, 0.72, 2.72)); });
      LR(s => fix.add(METAL(), beamG([s * (W / 2 + 0.05), 0.66, 0.9], [s * (W / 2 + 0.05), 0.66, -0.9], 0.05)));
      fix.add(METAL(), beamG([0.96, 1.0, -0.72], [0.96, 2.3, -0.72], 0.06, 9)); exhausts.push([0.96, 2.36, -0.72]);
      fix.add(DARK(), beamG([-0.98, 1.42, 1.1], [-0.98, 2.2, 1.0], 0.05, 8), cylG(0.09, 0.06, 0.16, 8).translate(-0.98, 2.22, 1.02)); // snorkel
      break;
    case 'sedan':
      part('ram', 'front', 0.7, b => { b.add(trim, at(plateG(W * 1.16, 0.44, 0.09, 0.02), 0, 0.6, 2.72, -0.12)); for (const x of [-0.6, 0, 0.6]) b.add(RUST(), at(boxG(0.12, 0.5, 0.05), x, 0.6, 2.78, -0.12)); bolts(b, [-1.05, -0.8, -0.35, 0.35, 0.8, 1.05], [0.46, 0.74], 2.8); LR(s => b.add(METAL(), beamG([s * 0.5, 0.5, 2.7], [s * 0.5, 0.55, 2.3], 0.05))); });
      LR((s, side) => part('plate', side, 0.6, b => {
        b.add(METAL(), at(plateG(0.045, 0.36, 2.0, 0.01), s * (W / 2 + 0.07), 0.62, 0, 0, 0, s * 0.05)); b.add(RUST(), at(plateG(0.04, 0.3, 0.8, 0.01), s * (W / 2 + 0.1), 0.66, 0.4, 0.04));
        for (let k = 0; k < 8; k++) b.add(CHROME(), cylG(0.025, 0.025, 0.03, 6).rotateZ(Math.PI / 2).translate(s * (W / 2 + 0.1), k % 2 ? 0.75 : 0.5, -0.9 + k * 0.25));
      }));
      // bars over the glass
      part('bars', 'top', 0.5, b => { for (let k = 0; k < 6; k++) { const x = -0.6 + k * 0.24; b.add(DARK(), beamG([x * 1.12, 1.14, 1.04], [x, 1.7, 0.34], 0.016, 5)); } });
      part('roofrack', 'top', 0.45, b => { b.add(DARK(), at(boxG(1.3, 0.03, 1.1), 0, 1.8, -0.4)); b.add(CLOTH(), at(plateG(0.9, 0.24, 0.6, 0.1), 0.1, 1.93, -0.5, 0, 0.15)); jerry(b, -0.5, 1.95, -0.15, 0x3a4a26); });
      LR(s => tail(s * 0.55, 0.42, -2.56));
      aerial(0.8, 1.14, -1.9, 0xd47a1c);
      break;
    case 'rod': {
      // riveted boiler where the bonnet should be, exposed frame rails
      part('boiler', 'front', 0.6, b => {
        const brass = mat(0xb08d3a, { metalness: 0.85, roughness: 0.3 });
        b.add(brass, cylG(0.46, 0.46, 1.75, 20).rotateX(Math.PI / 2).translate(0, 1.22, 0.98));
        b.add(RUST(), new THREE.SphereGeometry(0.46, 18, 8, 0, 6.283, 0, 1.571).scale(1, 0.42, 1).rotateX(Math.PI / 2).translate(0, 1.22, 1.85));
        for (const z of [0.2, 0.75, 1.3, 1.8]) { b.add(DARK(), new THREE.TorusGeometry(0.465, 0.03, 5, 22).translate(0, 1.22, z)); for (let k = 0; k < 14; k++) { const a = k / 14 * 6.283; b.add(CHROME(), new THREE.SphereGeometry(0.022, 5, 4).translate(Math.cos(a) * 0.495, 1.22 + Math.sin(a) * 0.495, z)); } }
        b.add(CHROME(), cylG(0.12, 0.12, 0.05, 14).rotateX(Math.PI / 2).translate(0, 1.22, 2.06)); b.add(mat(0xf2ead0), cylG(0.1, 0.1, 0.02, 14).rotateX(Math.PI / 2).translate(0, 1.22, 2.09));
      });
      part('stack', 'top', 0.4, b => b.add(DARK(), cylG(0.11, 0.13, 0.7, 12).translate(0, 1.95, 1.35), cylG(0.2, 0.11, 0.2, 12).translate(0, 2.36, 1.35)).add(CHROME(), cylG(0.07, 0.07, 0.3, 10).translate(0, 1.8, 0.7), new THREE.SphereGeometry(0.09, 10, 6).translate(0, 1.96, 0.7)));
      LR(s => { fix.add(RUST(), at(boxG(0.09, 0.13, 4.5), s * 0.42, 0.52, 0.1)); fix.add(CHROME(), beamG([s * 0.4, 0.55, 1.95], [s * 0.85, 0.5, 1.55], 0.03), beamG([s * 0.4, 0.95, 0.4], [s * 0.62, 0.8, 0.1], 0.05, 8)); for (let k = 0; k < 5; k++) fix.add(CHROME(), beamG([s * 0.44, 1.12, 1.5 - k * 0.26], [s * 0.66, 0.74, 1.36 - k * 0.26], 0.03, 6)); fix.add(CHROME(), beamG([s * 0.68, 0.72, 1.45], [s * 0.72, 0.52, -1.0], 0.06, 9)); exhausts.push([s * 0.72, 0.52, -1.06]); });
      LR((s, side) => part('fender', side, 0.3, b => b.add(paint, paintUV(plain(flareG(0.7, 0.42, s * trackW, 0.59, -S.wz, Math.PI * 0.72)), S))));
      part('bumper', 'back', 0.3, b => b.add(CHROME(), beamG([-0.75, 0.6, -2.48], [0.75, 0.6, -2.48], 0.05, 8)));
      break;
    }
    case 'flatbed':
      part('bed', 'back', 0.5, b => { const wood = mat(0x6b4a2a, { roughness: 1, metalness: 0 }), wood2 = mat(0x7d5a36, { roughness: 1, metalness: 0 }); for (let k = 0; k < 8; k++) b.add(k % 2 ? wood : wood2, at(boxG(0.25, 0.07, 3.3), -0.94 + k * 0.268, 1.2, -1.15)); });
      LR((s, side) => { for (let k = 0; k < 3; k++) part('stake', side, 0.2 + k * 0.08, b => { const wood = mat(0x7d5a36, { roughness: 1, metalness: 0 }); b.add(wood, at(boxG(0.07, 0.85, 0.1), s * 1.04, 1.62, 0.1 - k * 1.1), at(boxG(0.05, 0.13, 1.04), s * 1.07, 1.75, -0.4 - k * 1.1), at(boxG(0.05, 0.13, 1.04), s * 1.07, 1.45, -0.4 - k * 1.1)); }); });
      part('cargo', 'back', 0.5, b => { b.add(RUST(), cylG(0.3, 0.3, 0.85, 14).translate(0.55, 1.68, -0.4), at(plateG(0.8, 0.5, 0.9, 0.03), -0.4, 1.5, -0.5, 0, 0.3)); b.add(mat(0x3a5a5a), cylG(0.3, 0.3, 0.85, 14).translate(0.5, 1.68, -1.1)); b.add(METAL(), at(plateG(0.9, 0.35, 0.7, 0.02), -0.3, 1.42, -1.6, 0.1, -0.4), beamG([-0.9, 1.35, -2.6], [0.6, 1.9, -0.8], 0.05)); });
      part('spare', 'front', 0.5, b => { b.add(METAL(), at(plateG(W * 0.96, 0.3, 0.1, 0.02), 0, 0.85, 2.96)); spare(b, -0.55, 1.08, 3.08); spare(b, 0.55, 1.08, 3.08); });
      fix.add(METAL(), beamG([0.98, 1.1, 0.4], [0.98, 2.75, 0.36], 0.08, 10)); exhausts.push([0.98, 2.82, 0.36]);
      part('lightbar', 'top', 0.4, b => { for (let k = 0; k < 3; k++) b.add(mat(0xffa030, { emissive: 0xff8010, emissiveIntensity: 1.6 }), at(plateG(0.16, 0.08, 0.1, 0.03), -0.5 + k * 0.5, 2.38, 1.5)); });
      LR(s => fix.add(DARK(), at(plateG(0.24, 0.32, 0.8, 0.05), s * 0.98, 0.74, 0.05)));
      break;
    case 'van': {
      // slit windows cut in riveted plate
      driver(fix, 0.4, 1.62, 0.7, look.trim);
      part('glass', 'front', 0.3, b => b.add(DARKGLASS(), at(boxG(1.7, 0.5, 0.05), 0, 1.98, 1.52, -0.63)));
      part('visor', 'front', 0.55, b => { b.add(METAL(), at(plateG(1.86, 0.17, 0.04, 0.01), 0, 2.17, 1.42, -0.63), at(plateG(1.86, 0.17, 0.04, 0.01), 0, 1.76, 1.74, -0.63)); for (const x of [-0.5, 0, 0.5]) b.add(METAL(), at(boxG(0.06, 0.4, 0.04), x, 1.97, 1.58, -0.63)); });
      LR((s, side) => {
        part('plate', side, 0.6, b => { b.add(METAL(), at(plateG(0.05, 0.95, 1.7, 0.01), s * (W / 2 + 0.03), 1.5, -1.3, 0, 0, s * 0.03)); b.add(RUST(), at(plateG(0.05, 0.6, 1.1, 0.01), s * (W / 2 + 0.05), 1.7, 0.18, 0.05)); for (let k = 0; k < 7; k++) for (const y of [1.08, 1.9]) b.add(CHROME(), cylG(0.03, 0.03, 0.03, 6).rotateZ(Math.PI / 2).translate(s * (W / 2 + 0.065), y, -2.06 + k * 0.25)); });
        fix.add(DARK(), at(boxG(0.03, 0.12, 0.62), s * (W / 2 + 0.06), 1.78, -1.3), at(boxG(0.03, 0.22, 0.44), s * (W / 2 - 0.04), 1.98, 0.82));
      });
      part('ram', 'front', 0.8, b => { b.add(METAL(), at(plateG(W * 1.06, 0.62, 0.1, 0.02), 0, 0.82, 2.94, -0.16)); spikes(b, 7, W * 0.96, 0.62, 2.98); bolts(b, [-1, -0.5, 0, 0.5, 1], [1.0], 2.98); });
      part('turret', 'top', 0.5, b => { b.add(METAL(), cylG(0.42, 0.48, 0.2, 14).translate(0, 2.56, -0.4)); b.add(DARK(), cylG(0.36, 0.36, 0.05, 14).translate(0, 2.68, -0.4)); });
      part('roofrack', 'top', 0.45, b => { b.add(CLOTH(), at(plateG(1.3, 0.28, 0.9, 0.12), 0, 2.6, -1.6, 0, 0.1)); jerry(b, 0.75, 2.66, -0.6); jerry(b, 0.75, 2.66, -0.98, 0x3a4a26); });
      part('ladder', 'back', 0.3, b => { LR(s => b.add(METAL(), beamG([s * 0.22 + 0.5, 0.8, -2.74], [s * 0.22 + 0.5, 2.5, -2.74], 0.025))); for (let k = 0; k < 6; k++) b.add(METAL(), beamG([0.28, 0.95 + k * 0.28, -2.74], [0.72, 0.95 + k * 0.28, -2.74], 0.02)); });
      tail(0.7, 0.5, -2.85, 0.08); tail(-0.7, 0.5, -2.85, 0.08);
      aerial(-0.95, 2.4, -2.2, 0x9a8f6a);
      break;
    }
    case 'cab':
    case 'tanker': {
      const cz = S.cab[0];
      part('plough', 'front', 0.9, b => { for (const s of [1, -1]) b.add(METAL(), at(plateG(W * 0.72, 1.05, 0.1, 0.02), s * W * 0.32, 0.92, 4.62, -0.2, s * 0.42)); b.add(RUST(), at(boxG(W * 1.2, 0.12, 0.14), 0, 0.46, 4.78)); spikes(b, 7, W * 1.1, 0.46, 4.8, 0.5); });
      LR((s, side) => {
        part('stack', side, 0.5, b => { b.add(CHROME(), cylG(0.12, 0.12, 2.2, 14).translate(s * 1.16, 2.7, cz - 0.18), cylG(0.12, 0.12, 0.3, 14).rotateZ(s * -0.35).translate(s * 1.2, 3.9, cz - 0.18)); b.add(DARK(), cylG(0.17, 0.17, 1.0, 14).translate(s * 1.16, 2.5, cz - 0.18)); });
        exhausts.push([s * 1.24, 4.05, cz - 0.18]);
        fix.add(CHROME(), cylG(0.34, 0.34, 1.15, 16).rotateX(Math.PI / 2).translate(s * 1.0, 0.86, 0.2));
        fix.add(METAL(), at(boxG(0.3, 0.05, 0.5), s * 1.2, 0.7, 1.4));
      });
      part('lightbar', 'top', 0.4, b => { const y = topY(top, 2.2) + S.cab[4] + 0.12; for (let k = 0; k < 5; k++) b.add(mat(0xffa030, { emissive: 0xff8010, emissiveIntensity: 1.6 }), at(plateG(0.16, 0.09, 0.12, 0.03), -0.8 + k * 0.4, y, S.cab[3] - 0.1)); LR(s => b.add(CHROME(), cylG(0.09, 0.04, 0.6, 10).rotateX(-Math.PI / 2).translate(s * 0.35, y + 0.1, S.cab[3] - 0.5))); });
      if (def.shape === 'cab') {
        part('deck', 'back', 0.6, b => { b.add(METAL(), at(plateG(W * 0.86, 0.12, 4.5, 0.02), 0, 1.4, -1.9)); b.add(DARK(), cylG(0.75, 0.75, 0.14, 20).translate(0, 1.52, -2.4)); b.add(RUST(), at(plateG(1.9, 0.7, 0.7, 0.04), 0, 1.8, 0.05)); for (let k = 0; k < 5; k++) b.add(METAL(), beamG([-0.8 + k * 0.4, 1.46, -0.6], [-0.6 + k * 0.3, 1.5, -1.5], 0.03)); });
        part('spare', 'back', 0.5, b => { spare(b, 0.6, 1.62, -3.6, Math.PI / 2); spare(b, -0.5, 1.62, -3.5, Math.PI / 2); });
        part('blower', 'front', 0.5, b => blower(b, 3.2, 1.98));
      } else {
        part('tank', 'back', 0.9, b => {
          const m = mat(0xc9c2b0, { metalness: 0.65, roughness: 0.35 });
          b.add(m, cylG(1.15, 1.15, 5.3, 28).rotateX(Math.PI / 2).translate(0, 2.4, -1.35));
          for (const [z, f] of [[-4.0, -1], [1.3, 1]]) b.add(m, new THREE.SphereGeometry(1.15, 24, 8, 0, 6.283, 0, 1.571).scale(1, 0.3, 1).rotateX(f * Math.PI / 2).translate(0, 2.4, z));
          for (let k = 0; k < 5; k++) b.add(RUST(), new THREE.TorusGeometry(1.16, 0.04, 5, 30).translate(0, 2.4, -3.8 + k * 1.22));
          b.add(mat(0x8a1c1c), at(boxG(2.34, 0.26, 5.0), 0, 2.4, -1.35)); b.add(METAL(), at(boxG(0.5, 0.05, 4.6), 0, 3.6, -1.35)); for (const z of [-0.2, -2.4]) b.add(DARK(), cylG(0.26, 0.26, 0.16, 14).translate(0, 3.66, z));
          b.add(mat(0xd8b020, { emissive: 0x332000 }), at(boxG(0.62, 0.62, 0.04), 0, 2.5, -4.38, 0, 0, Math.PI / 4));
        });
      }
      break;
    }
  }
  fix.build(body);
  if (!exhausts.length) exhausts.push([0, ride + 0.2, -hl - 0.1]);
  // Juice flames
  for (const [x, y, z] of exhausts) {
    const up = y > topY(top, z) + 0.6;
    const f = flameMesh(look.flame, def.cls === 'rig' ? 1.6 : 1);
    f.name = 'flame'; f.position.set(x, y, z); f.rotation.x = up ? -0.25 : -Math.PI / 2;
    body.add(f);
  }
  return { root };
}

// A blown jet with shock diamonds and a ragged tip. +y is the way it points.
const flameCache = new Map();
const flameGeo = [new THREE.CylinderGeometry(0.05, 0.17, 2.1, 12, 10, true).translate(0, 1.05, 0), new THREE.PlaneGeometry(1.1, 1.1)];
export const flameTime = { value: 0 };
function flameMesh(color, scale) {
  if (!flameCache.has(color)) flameCache.set(color, [new THREE.ShaderMaterial({
    uniforms: { t: flameTime, col: { value: new THREE.Color(color) } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: `uniform float t; varying vec2 vUv; varying float vE; void main(){ vUv = uv; vec3 p = position; float k = uv.y;
      p.xz *= 1.0 + 0.55 * sin(k * 6.0) * (1.0 - k); p.xz += vec2(sin(t * 47.0 + k * 9.0), cos(t * 39.0 + k * 11.0)) * 0.05 * k;
      vec3 n = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(p, 1.0); vE = abs(dot(n, normalize(-mv.xyz))); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float t; uniform vec3 col; varying vec2 vUv; varying float vE;
      void main(){ float k = vUv.y; float dia = 0.5 + 0.5 * cos(k * 34.0 - t * 4.0); float rag = 0.75 + 0.25 * sin(k * 21.0 - t * 90.0 + sin(vUv.x * 18.8) * 2.0);
        float a = smoothstep(1.0, 0.15, k) * pow(vE, 1.4) * rag; vec3 core = mix(col * 2.6, vec3(3.6, 3.6, 3.0), smoothstep(0.55, 0.0, k) * vE * (0.35 + dia * 0.65));
        gl_FragColor = vec4(core * a, a); }` }), new THREE.SpriteMaterial({ color: new THREE.Color(color).multiplyScalar(1.3), map: glowTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.55, fog: false })]);
  const [m, sm] = flameCache.get(color);
  const g = new THREE.Group();
  g.add(new THREE.Mesh(flameGeo[0], m));
  const s = new THREE.Sprite(sm); s.scale.setScalar(1.1); s.position.y = 0.15; g.add(s);
  g.scale.setScalar(scale);
  return g;
}
let glowTex = null;
function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.3, 'rgba(255,255,255,0.35)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  return (glowTex = new THREE.CanvasTexture(c));
}

// ------------------------------------------------------------------ damage
// Crumple bodywork on one side. Noise is keyed to position so that shared
// corners move together and panels don't split open.
export function dentCar(car, side, amount) {
  const { chassis, S } = car.userData;
  const pos = chassis.geometry.attributes.position;
  const a = pos.array;
  const hw = (S.hullW || S.W) / 2, hl = S.L / 2, y0 = S.ride + S.H / 2, hh = S.H / 2, seed = Math.random() * 100;
  for (let i = 0; i < a.length; i += 3) {
    let x = a[i], y = a[i + 1], z = a[i + 2];
    let w = 0;
    if (side === 'front') w = Math.max(0, (z / hl - 0.4) / 0.6);
    else if (side === 'back') w = Math.max(0, (-z / hl - 0.4) / 0.6);
    else if (side === 'left') w = Math.max(0, (x / hw - 0.3) / 0.7);
    else if (side === 'right') w = Math.max(0, (-x / hw - 0.3) / 0.7);
    else if (side === 'down' || side === 'top') w = Math.max(0, ((y - y0) / hh - 0.2) / 0.8) * 0.6;
    else w = 0.3;
    if (w <= 0) continue;
    const n = Math.sin(Math.round(x * 50) * 12.9 + Math.round(y * 50) * 7.2 + Math.round(z * 50) * 4.1 + seed) * 0.5 + 0.5;
    const k = amount * Math.min(1.2, w) * (0.45 + n);
    if (side === 'front') z -= k * 1.3;
    if (side === 'back') z += k * 1.3;
    if (side === 'left') x -= k * 0.8;
    if (side === 'right') x += k * 0.8;
    y -= k * 0.3 * n;
    a[i] = x; a[i + 1] = Math.max(S.ride * 0.7, y); a[i + 2] = z;
  }
  pos.needsUpdate = true;
  chassis.geometry.computeVertexNormals(); // flat facets: reads as creased metal
  car.userData.dents += amount;
  // dirty the paint as it takes hits
  chassis.material.color.lerp(SOOT, Math.min(0.25, amount * 0.6));
}
const SOOT = new THREE.Color(0x3a2a1c);

// Detach parts on a side whose hp has been exceeded. Returns detached meshes
// (already removed from the car, positioned in world space).
export function breakParts(car, side, damage, scene) {
  const out = [];
  const body = car.userData.body;
  const parts = body.children.filter(p => p.userData && p.userData.part && p.userData.side !== 'core' && !p.userData.wheel);
  for (const p of parts) {
    const ps = p.userData.side;
    const match = ps === side || (side === 'side' && (ps === 'left' || ps === 'right')) || (damage > 0.7 && ps === 'top');
    if (!match) continue;
    if (damage < p.userData.hp) continue;
    if (Math.random() < 0.45) continue;
    // spin about the part's own middle, not the car's
    const box = new THREE.Box3().setFromObject(p), c = box.getCenter(new THREE.Vector3());
    const piv = new THREE.Group();
    piv.userData = { part: p.userData.part };
    piv.position.copy(c);
    scene.add(piv);
    piv.attach(p);
    out.push(piv);
  }
  return out;
}

// ----------------------------------------------------------------- traffic
const trafficT = new Map();
export function buildTraffic(typeIdx) {
  const key = TRAFFIC_TYPES[typeIdx] ? typeIdx : 0;
  // a few variants of each so the convoys don't look stamped out
  const v = Math.floor(Math.random() * 3), k = key * 10 + v;
  if (!trafficT.has(k)) trafficT.set(k, assembleTraffic(TRAFFIC_TYPES[key], v));
  const g = trafficT.get(k).clone(true);
  g.userData = { body: g.children[0], typeIdx: key };
  return g;
}

const charred = new Map();
export function charMaterial(m) {
  if (!charred.has(m)) { const c = m.clone(); c.color.multiplyScalar(0.5); if (c.emissive) c.emissiveIntensity *= 0.05; charred.set(m, c); }
  return charred.get(m);
}

function assembleTraffic(T, v) {
  let r = v * 77 + T.len * 31;
  const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
  const g = new THREE.Group(), body = new THREE.Group(), b = new Bin();
  g.add(body);
  const col = new THREE.Color(T.color).offsetHSL((v - 1) * 0.03, 0, (v - 1) * 0.05).getHex();
  const paint = mat(col, { roughness: 0.8 }), L = T.len, W = T.wid, f = L / 2;
  const lamps = (y, z, x = W * 0.36) => { for (const s of [-1, 1]) b.add(LAMP(), cylG(0.13, 0.13, 0.04, 10).rotateX(Math.PI / 2).translate(s * x, y, z)).add(CHROME(), new THREE.TorusGeometry(0.145, 0.025, 5, 12).translate(s * x, y, z)); };
  const tails = (y, x = W * 0.4) => { for (const s of [-1, 1]) b.add(TAIL(), at(boxG(0.22, 0.12, 0.05), s * x, y, -f - 0.01)); };
  const wr = T.id === 'trike' ? 0.35 : L > 8 ? 0.55 : 0.4;
  const truckCab = (paintM, h = 1.55) => {
    const z = f - 1.15, S = { L: 2.4, W, H: h * 0.55, ride: 0.62, wr, wz: 99 };
    b.add(paintM, plain(hullG({ ...S }, [[1.1, 0.8], [1.14, 1.5], [1.0, 1.62], [0.55, 1.7], [0.3, 2.45], [0.1, 2.55], [-1.05, 2.55], [-1.1, 0.8]], { arches: false, nose: 0.05, tail: 0, lean: 0.05, bevel: 0.08 }).translate(0, 0, z)));
    b.add(DARKGLASS(), at(boxG(W * 0.84, 0.66, 0.05), 0, 2.09, z + 0.47, -0.32));
    for (const s of [-1, 1]) { b.add(DARKGLASS(), at(boxG(0.05, 0.5, 0.72), s * (W / 2 - 0.05), 2.08, z - 0.2)); b.add(DARK(), at(boxG(0.1, 0.4, 0.24), s * (W / 2 + 0.2), 2.0, z + 0.5), beamG([s * W * 0.45, 2.2, z + 0.4], [s * (W / 2 + 0.2), 2.2, z + 0.5], 0.02)); }
    b.add(DARK(), at(boxG(W * 0.6, 0.42, 0.06), 0, 1.15, f + 0.0)); for (let k = 0; k < 8; k++) b.add(METAL(), at(boxG(0.04, 0.42, 0.05), -W * 0.27 + k * W * 0.077, 1.15, f + 0.03));
    b.add(METAL(), at(plateG(W * 1.02, 0.26, 0.16, 0.03), 0, 0.68, f + 0.06)); lamps(1.12, f + 0.02, W * 0.4);
    b.add(CHROME(), cylG(0.09, 0.09, 1.7, 10).translate(W / 2 - 0.15, 2.4, f - 2.45));
  };
  switch (T.id) {
    case 'runabout': {
      const S = { L, W, H: 0.72, ride: 0.36, wr, wz: f - 0.9 };
      const top = v === 1 ? [[2.1, 0.6], [2.14, 0.95], [0.9, 1.08], [-0.9, 1.1], [-2.1, 1.08], [-2.14, 0.6]] : [[2.1, 0.6], [2.14, 0.92], [1.0, 1.06], [-1.95, 1.08], [-2.14, 0.6]];
      b.add(paint, hullG(S, top, {}));
      const zr = v === 1 ? -0.7 : -1.85;
      b.add(DARKGLASS(), hullG({ L: 3, W: W * 0.84, H: 0.5, ride: 1.0, wr, wz: 99 }, [[0.95, 1.05], [0.3, 1.56], [zr + 0.25, 1.58], [zr, 1.05]], { arches: false, nose: 0, tail: 0, lean: 0.2, chin: 0, tuck: 0 }));
      b.add(paint, at(plateG(W * 0.7, 0.06, 0.4 - zr, 0.02), 0, 1.6, (0.3 + zr) / 2 + 0.1));
      b.add(METAL(), at(plateG(W, 0.14, 0.12, 0.04), 0, 0.5, f + 0.06), at(plateG(W, 0.14, 0.12, 0.04), 0, 0.5, -f - 0.04));
      b.add(CLOTH(), at(plateG(W * 0.66, 0.32, 1.0, 0.12), 0.05, 1.8, -0.5, 0, 0.12)); b.add(RUST(), at(plateG(0.5, 0.3, 0.5, 0.03), -0.3, 1.78, 0.1 - v * 0.2, 0, 0.4));
      lamps(0.78, f + 0.03); tails(0.8);
      break;
    }
    case 'scrapper':
      truckCab(mat(v === 1 ? 0x5a4a2a : 0x4f4335, { roughness: 0.85 }));
      b.add(METAL(), at(boxG(W, 0.3, L - 2.5), 0, 0.92, -1.2)); b.add(DARK(), at(boxG(W * 0.5, 0.3, L - 1), 0, 0.68, -0.4));
      for (const s of [-1, 1]) { b.add(paint, at(boxG(0.07, 0.75, L - 2.6), s * (W / 2 - 0.02), 1.42, -1.25)); for (let k = 0; k < 5; k++) b.add(RUST(), at(boxG(0.1, 0.85, 0.09), s * (W / 2 + 0.03), 1.42, -f + 0.3 + k * 1.35)); }
      b.add(paint, at(boxG(W, 0.75, 0.08), 0, 1.42, -f + 0.05));
      for (let k = 0; k < 16; k++) b.add([RUST(), METAL(), PRIMER(), mat(0x3a5a5a), mat(0x7a5a2a)][k % 5], at(k % 4 === 3 ? cylG(0.12 + rnd() * 0.2, 0.2, 0.8 + rnd(), 10) : plateG(0.4 + rnd() * 0.9, 0.12 + rnd() * 0.6, 0.5 + rnd() * 1.1, 0.03), (rnd() - 0.5) * 1.5, 1.45 + rnd() * 0.75, -f + 0.7 + rnd() * (L - 3.8), rnd() * 2, rnd() * 3, rnd() * 2));
      tails(1.0);
      break;
    case 'tanker': {
      truckCab(mat(0x8a1c1c, { roughness: 0.7 }));
      const tm = mat(col, { metalness: 0.55, roughness: 0.4 }), len = L - 2.9, zc = -1.35;
      b.add(tm, cylG(1.15, 1.15, len, 24).rotateX(Math.PI / 2).translate(0, 1.95, zc));
      for (const s of [-1, 1]) b.add(tm, new THREE.SphereGeometry(1.15, 20, 6, 0, 6.283, 0, 1.571).scale(1, 0.25, 1).rotateX(s * Math.PI / 2).translate(0, 1.95, zc + s * len / 2));
      for (let k = 0; k < 5; k++) b.add(RUST(), new THREE.TorusGeometry(1.16, 0.035, 5, 26).translate(0, 1.95, zc - len / 2 + 0.3 + k * (len - 0.6) / 4));
      b.add(mat(0x8a1c1c), at(boxG(2.34, 0.22, len * 0.96), 0, 1.95, zc)); b.add(DARK(), at(boxG(1.0, 0.4, L - 1), 0, 0.72, -0.4)); b.add(METAL(), at(boxG(0.5, 0.05, len * 0.9), 0, 3.13, zc));
      b.add(mat(0xd8b020, { emissive: 0x332000 }), at(boxG(0.6, 0.6, 0.04), 0, 2.1, -f - 0.02, 0, 0, Math.PI / 4)); for (const s of [-1, 1]) b.add(mat(0xd8b020, { emissive: 0x332000 }), at(boxG(0.04, 0.6, 0.6), s * 1.19, 1.95, zc + 0.4, Math.PI / 4));
      tails(0.95);
      break;
    }
    case 'crawler': {
      b.add(paint, hullG({ L, W, H: 1.6, ride: 0.55, wr, wz: 99 }, [[f - 0.05, 0.9], [f, 1.7], [f - 0.35, 2.85], [f - 0.6, 2.98], [-f + 0.2, 2.98], [-f + 0.02, 2.8], [-f, 0.8]], { arches: false, nose: 0.05, tail: 0.02, lean: 0.06, bevel: 0.12 }));
      b.add(DARKGLASS(), at(boxG(W * 0.86, 0.9, 0.05), 0, 2.2, f - 0.14, -0.29));
      for (const s of [-1, 1]) {
        for (let k = 0; k < 7; k++) b.add(DARKGLASS(), at(boxG(0.04, 0.6, 0.98), s * (W / 2 - 0.005), 2.2, -f + 1.3 + k * 1.32, 0, 0, s * 0.04));
        for (let k = 0; k < 7; k += 2) b.add(RUST(), at(boxG(0.05, 0.34, 1.05), s * (W / 2 + 0.02), 2.12, -f + 1.3 + ((k + v) % 7) * 1.32));
        b.add(METAL(), at(plateG(0.06, 0.62, L * 0.72, 0.02), s * (W / 2 + 0.07), 0.92, -0.3)); for (let k = 0; k < 12; k++) b.add(CHROME(), cylG(0.03, 0.03, 0.03, 6).rotateZ(Math.PI / 2).translate(s * (W / 2 + 0.11), 1.14, -L * 0.34 + k * L * 0.058));
      }
      b.add(DARK(), at(boxG(W * 0.9, 0.04, L * 0.66), 0, 3.06, -0.5));
      for (let k = 0; k < 9; k++) b.add([CLOTH(), RUST(), mat(0x3a4a26), PRIMER()][k % 4], at(plateG(0.6 + rnd() * 0.9, 0.3 + rnd() * 0.4, 0.6 + rnd() * 0.7, 0.08), (rnd() - 0.5) * 1.2, 3.3, -f + 1.6 + k * 0.85, 0, rnd() * 2));
      b.add(METAL(), at(plateG(W * 1.02, 0.28, 0.16, 0.03), 0, 0.72, f + 0.06)); lamps(1.2, f + 0.02); tails(1.2);
      break;
    }
    case 'trike':
      b.add(DARK(), beamG([0, 0.55, f - 0.2], [0, 0.95, 0.3], 0.05), beamG([0, 0.95, 0.3], [0, 0.6, -f + 0.4], 0.07), beamG([-0.35, 1.2, 0.62], [0.35, 1.2, 0.62], 0.025), beamG([0, 0.4, f - 0.35], [0, 1.18, 0.6], 0.035));
      b.add(paint, at(plateG(0.42, 0.28, 0.6, 0.12), 0, 0.98, 0.2), at(plateG(1.0, 0.3, 0.7, 0.08), 0, 0.82, -f + 0.5)); b.add(METAL(), at(plateG(0.42, 0.34, 0.4, 0.05), 0, 0.62, 0.1));
      b.add(LEATHER(), at(plateG(0.42, 0.55, 0.28, 0.1), 0, 1.36, -0.22, 0.2), beamG([0.2, 1.5, -0.15], [0.32, 1.22, 0.55], 0.05), beamG([-0.2, 1.5, -0.15], [-0.32, 1.22, 0.55], 0.05), beamG([0.14, 1.08, -0.2], [0.24, 0.95, 0.35], 0.075), beamG([-0.14, 1.08, -0.2], [-0.24, 0.95, 0.35], 0.075));
      b.add(mat([0xc23b22, 0xd9a441, 0x3fa7a0][v], { roughness: 0.4 }), new THREE.SphereGeometry(0.16, 10, 8).translate(0, 1.8, -0.12)); b.add(DARKGLASS(), at(plateG(0.24, 0.1, 0.1, 0.03), 0, 1.81, 0.0));
      b.add(LAMP(), cylG(0.09, 0.09, 0.04, 10).rotateX(Math.PI / 2).translate(0, 1.02, 0.78)); b.add(CLOTH(), at(plateG(0.7, 0.3, 0.4, 0.1), 0, 1.1, -f + 0.42));
      break;
  }
  const axles = L > 8 ? [f - 1.2, -f + 1.9, -f + 0.8] : [f - 0.9, -f + 0.9];
  for (const z of axles) for (const s of (T.id === 'trike' && z > 0 ? [0] : [-1, 1])) {
    const w = wheelTemplate(wr, T.id === 'trike' ? 0.22 : 0.36, 'rust', true);
    w.traverse(o => { if (o.isMesh) b.add(o.material, o.geometry.clone().translate(s * (W / 2 - 0.12), wr, z)); });
  }
  b.build(body);
  return g;
}
