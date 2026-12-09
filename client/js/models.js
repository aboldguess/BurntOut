// Procedural low-poly vehicles built from breakaway parts. Every car is a
// THREE.Group facing +z. Parts carry userData.side so collisions can dent the
// body and knock the right panels off.
import * as THREE from 'three';
import { CAR_BY_ID, TRAFFIC_TYPES } from '/shared/cars.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// Weathered paint: base colour, sun-bleached top, rust blooms, scratches and
// a hand-painted stripe and number. One texture per car type, cached.
const paintCache = new Map();
function paintTexture(color, trim, seed) {
  const key = color + ':' + trim;
  if (paintCache.has(key)) return paintCache.get(key);
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const col = new THREE.Color(color), tr = new THREE.Color(trim);
  g.fillStyle = '#' + col.getHexString(); g.fillRect(0, 0, 256, 256);
  let r = seed * 9301 + 49297;
  const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
  // bleached and dusty patches
  for (let i = 0; i < 40; i++) {
    const x = rnd() * 256, y = rnd() * 256, rad = 10 + rnd() * 40;
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, `rgba(230,200,160,${0.12 + rnd() * 0.15})`); grd.addColorStop(1, 'rgba(230,200,160,0)');
    g.fillStyle = grd; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // stripe in the trim colour
  g.fillStyle = '#' + tr.getHexString();
  g.globalAlpha = 0.85; g.fillRect(108, 0, 14, 256); g.fillRect(134, 0, 14, 256); g.globalAlpha = 1;
  // rust blooms
  for (let i = 0; i < 26; i++) {
    const x = rnd() * 256, y = rnd() * 256, rad = 3 + rnd() * 14;
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, 'rgba(110,50,20,0.95)'); grd.addColorStop(0.6, 'rgba(140,70,30,0.6)'); grd.addColorStop(1, 'rgba(140,70,30,0)');
    g.fillStyle = grd; g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
  }
  // scratches
  g.strokeStyle = 'rgba(220,210,190,0.35)'; g.lineWidth = 1;
  for (let i = 0; i < 60; i++) { const x = rnd() * 256, y = rnd() * 256; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 50, y + (rnd() - 0.5) * 12); g.stroke(); }
  // rivets along the edges
  g.fillStyle = 'rgba(40,30,20,0.6)';
  for (let x = 6; x < 256; x += 16) { g.fillRect(x, 4, 3, 3); g.fillRect(x, 249, 3, 3); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  paintCache.set(key, t);
  return t;
}

const matCache = new Map();
function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.25, flatShading: true, ...opts }));
  return matCache.get(key);
}
const GLASS = () => mat(0x1b2226, { roughness: 0.2, metalness: 0.6 });
const RUBBER = () => mat(0x161616, { roughness: 0.95, metalness: 0 });
const METAL = () => mat(0x5a5650, { roughness: 0.55, metalness: 0.7 });
const RUST = () => mat(0x7a3f1d, { roughness: 0.95, metalness: 0.2 });

function box(w, h, d, m, x = 0, y = 0, z = 0, seg = 1) {
  const g = new THREE.BoxGeometry(w, h, d, seg, seg, seg);
  const mesh = new THREE.Mesh(g, m);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  return mesh;
}

function cyl(rt, rb, h, m, x, y, z, seg = 10) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  return mesh;
}

function wheel(r, w, x, y, z) {
  const g = new THREE.Group();
  const tyre = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 12), RUBBER());
  tyre.rotation.z = Math.PI / 2;
  tyre.castShadow = true;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.5, r * 0.5, w + 0.02, 6), METAL());
  hub.rotation.z = Math.PI / 2;
  g.add(tyre, hub);
  g.position.set(x, y, z);
  g.userData = { part: 'wheel', side: x > 0 ? 'left' : 'right', end: z > 0 ? 'front' : 'back', wheel: true };
  return g;
}

function tag(mesh, part, side, hp = 0.3) {
  mesh.userData = { ...(mesh.userData || {}), part, side, hp };
  return mesh;
}

// Shape table: length, width, body height, ride height, cabin [len, height, z offset], wheel radius
const SHAPES = {
  buggy: { L: 3.8, W: 1.9, H: 0.45, ride: 0.55, cab: [1.6, 0.9, -0.2], wr: 0.55, open: true },
  wedge: { L: 4.5, W: 2.0, H: 0.55, ride: 0.28, cab: [1.5, 0.5, -0.4], wr: 0.36 },
  openwheel: { L: 4.6, W: 1.2, H: 0.45, ride: 0.25, cab: [0.9, 0.45, -0.6], wr: 0.42, wide: 2.1 },
  muscle: { L: 4.9, W: 2.05, H: 0.7, ride: 0.36, cab: [1.8, 0.62, -0.5], wr: 0.42 },
  pickup: { L: 5.0, W: 2.1, H: 0.85, ride: 0.62, cab: [1.6, 0.8, 0.5], wr: 0.52 },
  sedan: { L: 4.8, W: 2.05, H: 0.8, ride: 0.4, cab: [2.3, 0.72, -0.2], wr: 0.42 },
  rod: { L: 4.6, W: 1.9, H: 0.6, ride: 0.42, cab: [1.4, 0.8, -0.8], wr: 0.5 },
  flatbed: { L: 5.6, W: 2.3, H: 0.8, ride: 0.6, cab: [1.7, 1.0, 1.3], wr: 0.55 },
  van: { L: 5.4, W: 2.3, H: 1.0, ride: 0.5, cab: [3.6, 1.1, -0.5], wr: 0.52 },
  cab: { L: 8.6, W: 2.6, H: 1.1, ride: 0.7, cab: [2.4, 1.6, 1.9], wr: 0.6 },
  tanker: { L: 8.6, W: 2.6, H: 0.9, ride: 0.7, cab: [2.0, 1.4, 2.9], wr: 0.6 },
};

export function buildCar(carId, opts = {}) {
  const def = CAR_BY_ID[carId] || CAR_BY_ID.bonesaw;
  const S = SHAPES[def.shape] || SHAPES.muscle;
  const paintTex = paintTexture(opts.paint ?? def.paint, def.trim, def.id.length * 7 + def.speed * 13 + def.weight);
  const paint = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.4, map: paintTex });
  const trim = mat(def.trim, { roughness: 0.6, metalness: 0.5 });
  const root = new THREE.Group();
  const body = new THREE.Group(); // tilts/rolls on wrecks
  root.add(body);
  const y0 = S.ride + S.H / 2;
  // chassis: subdivided so it can be dented
  const chassisW = S.W;
  const chassis = box(chassisW, S.H, S.L, paint, 0, y0, 0, 4);
  chassis.geometry = new RoundedBoxGeometry(chassisW, S.H, S.L, 3, Math.min(0.14, S.H * 0.3));
  chassis.material = paint.clone();
  tag(chassis, 'chassis', 'core', 99);
  chassis.userData.base = chassis.geometry.attributes.position.array.slice();
  body.add(chassis);
  const top = y0 + S.H / 2;
  // cabin
  if (!S.open) {
    const [cl, ch, cz] = S.cab;
    const cabin = box(S.W * 0.86, ch, cl, paint, 0, top + ch / 2, cz);
    // a raked greenhouse: narrower roof, rounded corners
    cabin.geometry = new RoundedBoxGeometry(S.W * 0.86, ch, cl, 2, Math.min(0.12, ch * 0.25));
    { const a = cabin.geometry.attributes.position; for (let i = 0; i < a.count; i++) if (a.getY(i) > 0) { a.setX(i, a.getX(i) * 0.84); a.setZ(i, a.getZ(i) * 0.86 - 0.05); } cabin.geometry.computeVertexNormals(); }
    tag(cabin, 'roof', 'top', 0.7);
    body.add(cabin);
    const ws = box(S.W * 0.8, ch * 0.7, 0.06, GLASS(), 0, top + ch * 0.45, cz + cl / 2 + 0.02);
    ws.rotation.x = -0.35;
    body.add(tag(ws, 'glass', 'front', 0.15));
    body.add(tag(box(S.W * 0.88, ch * 0.5, cl * 0.8, GLASS(), 0, top + ch * 0.5, cz), 'glass', 'left', 0.25));
  } else {
    // roll cage
    const cageM = trim;
    for (const sx of [-1, 1]) {
      body.add(tag(box(0.08, 0.9, 0.08, cageM, sx * S.W * 0.4, top + 0.45, S.cab[2] + 0.6), 'cage', sx > 0 ? 'left' : 'right', 0.5));
      body.add(tag(box(0.08, 0.9, 0.08, cageM, sx * S.W * 0.4, top + 0.45, S.cab[2] - 0.6), 'cage', sx > 0 ? 'left' : 'right', 0.5));
    }
    body.add(tag(box(S.W * 0.85, 0.08, 1.3, cageM, 0, top + 0.9, S.cab[2]), 'cage', 'top', 0.6));
    body.add(box(0.5, 0.5, 0.5, mat(0x222222), 0, top + 0.35, S.cab[2] - 0.1)); // seat
  }
  // bumpers
  body.add(tag(box(S.W * 1.02, 0.28, 0.3, trim, 0, S.ride + 0.15, S.L / 2 + 0.1), 'bumper', 'front', 0.25));
  body.add(tag(box(S.W * 1.02, 0.28, 0.3, trim, 0, S.ride + 0.15, -S.L / 2 - 0.1), 'bumper', 'back', 0.25));
  // hood + doors as separate breakable panels
  body.add(tag(box(S.W * 0.9, 0.06, S.L * 0.28, paint, 0, top + 0.03, S.L * 0.33), 'hood', 'front', 0.45));
  for (const sx of [-1, 1]) {
    body.add(tag(box(0.07, S.H * 0.8, S.L * 0.3, paint, sx * (S.W / 2 + 0.035), y0, -0.1), 'door', sx > 0 ? 'left' : 'right', 0.5));
  }
  // lights
  body.add(tag(box(0.35, 0.14, 0.05, mat(0xfff3c4, { emissive: 0xffe9a0, emissiveIntensity: 1.6 }), S.W * 0.32, y0 + 0.1, S.L / 2 + 0.01), 'light', 'front', 0.1));
  body.add(tag(box(0.35, 0.14, 0.05, mat(0xfff3c4, { emissive: 0xffe9a0, emissiveIntensity: 1.6 }), -S.W * 0.32, y0 + 0.1, S.L / 2 + 0.01), 'light', 'front', 0.1));
  body.add(tag(box(0.4, 0.12, 0.05, mat(0x8a1010, { emissive: 0x550000 }), S.W * 0.33, y0 + 0.12, -S.L / 2 - 0.01), 'light', 'back', 0.1));
  body.add(tag(box(0.4, 0.12, 0.05, mat(0x8a1010, { emissive: 0x550000 }), -S.W * 0.33, y0 + 0.12, -S.L / 2 - 0.01), 'light', 'back', 0.1));
  // wheels
  const wr = S.wr, ww = 0.38;
  const wx = (S.wide || S.W) / 2 + (S.wide ? 0.1 : -0.05);
  const wz = S.L * 0.34;
  const wheels = [];
  for (const [x, z] of [[wx, wz], [-wx, wz], [wx, -wz], [-wx, -wz]]) {
    const w = wheel(wr, ww, x, wr, z);
    body.add(w);
    wheels.push(w);
  }
  // exhausts (boost flames come out of these)
  const exhausts = [];
  // shape extras
  switch (def.shape) {
    case 'buggy':
      body.add(tag(box(1.6, 0.25, 0.5, RUST(), 0, top + 0.2, -S.L / 2 + 0.3), 'engine', 'back', 0.6));
      exhausts.push([0.5, top + 0.2, -S.L / 2 - 0.1], [-0.5, top + 0.2, -S.L / 2 - 0.1]);
      break;
    case 'wedge':
      for (const sx of [-1, 1]) body.add(tag(box(0.06, 0.55, 0.9, trim, sx * S.W * 0.45, top + 0.25, -S.L / 2 + 0.5), 'fin', sx > 0 ? 'left' : 'right', 0.3));
      exhausts.push([0.35, y0 - 0.05, -S.L / 2 - 0.1], [-0.35, y0 - 0.05, -S.L / 2 - 0.1]);
      break;
    case 'openwheel':
      body.add(tag(box(2.0, 0.08, 0.6, trim, 0, top + 0.55, -S.L / 2 + 0.3), 'wing', 'back', 0.3));
      body.add(tag(box(1.9, 0.06, 0.5, trim, 0, S.ride + 0.1, S.L / 2 + 0.25), 'wing', 'front', 0.3));
      exhausts.push([0, y0 + 0.1, -S.L / 2 - 0.1]);
      break;
    case 'muscle':
      // sawtooth cow-catcher
      for (let k = -3; k <= 3; k++) {
        const tooth = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.5, 4), METAL());
        tooth.rotation.x = Math.PI / 2; tooth.position.set(k * 0.28, S.ride + 0.15, S.L / 2 + 0.45);
        body.add(tag(tooth, 'blade', 'front', 0.4));
      }
      body.add(tag(box(0.7, 0.3, 0.7, METAL(), 0, top + 0.15, S.L * 0.25), 'blower', 'front', 0.5));
      for (const sx of [-1, 1]) {
        const pipe = cyl(0.09, 0.09, 1.2, METAL(), sx * (S.W / 2 + 0.12), S.ride + 0.2, 0.2, 8);
        pipe.rotation.x = Math.PI / 2;
        body.add(tag(pipe, 'pipe', sx > 0 ? 'left' : 'right', 0.4));
        exhausts.push([sx * (S.W / 2 + 0.12), S.ride + 0.2, -0.45]);
      }
      break;
    case 'pickup':
      body.add(tag(box(S.W * 0.9, 0.06, 1.7, METAL(), 0, top + 0.03, -S.L * 0.27), 'bed', 'back', 0.4));
      for (const sx of [-1, 1]) body.add(tag(box(0.06, 0.7, 1.8, trim, sx * S.W * 0.45, top + 0.38, -S.L * 0.27), 'cage', sx > 0 ? 'left' : 'right', 0.4));
      body.add(tag(box(S.W * 0.9, 0.7, 0.06, trim, 0, top + 0.38, -S.L * 0.27 - 0.9), 'cage', 'back', 0.4));
      body.add(tag(box(S.W * 0.8, 0.12, 0.4, mat(0xd9b24a, { emissive: 0x332200 }), 0, top + 1.0, 0.6), 'lightbar', 'top', 0.3));
      exhausts.push([S.W / 2 - 0.2, top + 0.9, 0.0]);
      break;
    case 'sedan':
      body.add(tag(box(S.W * 1.15, 0.5, 0.15, trim, 0, S.ride + 0.3, S.L / 2 + 0.28), 'ram', 'front', 0.7));
      for (const sx of [-1, 1]) body.add(tag(box(0.08, 0.4, S.L * 0.75, METAL(), sx * (S.W / 2 + 0.08), y0 - 0.05, 0), 'plate', sx > 0 ? 'left' : 'right', 0.6));
      exhausts.push([0.5, S.ride + 0.1, -S.L / 2 - 0.1], [-0.5, S.ride + 0.1, -S.L / 2 - 0.1]);
      break;
    case 'rod': {
      const tank = cyl(0.55, 0.55, 2.0, mat(0xb08d3a, { metalness: 0.8, roughness: 0.35 }), 0, top + 0.5, S.L * 0.18, 12);
      tank.rotation.x = Math.PI / 2;
      body.add(tag(tank, 'boiler', 'front', 0.6));
      body.add(tag(cyl(0.12, 0.16, 1.0, METAL(), 0, top + 1.2, S.L * 0.05, 8), 'stack', 'top', 0.4));
      exhausts.push([0.35, S.ride + 0.15, -S.L / 2 - 0.1], [-0.35, S.ride + 0.15, -S.L / 2 - 0.1]);
      break;
    }
    case 'flatbed':
      body.add(tag(box(S.W * 0.95, 0.12, 3.0, mat(0x6b4a2a), 0, top + 0.06, -S.L * 0.18), 'bed', 'back', 0.5));
      for (let k = 0; k < 4; k++) for (const sx of [-1, 1]) body.add(tag(box(0.08, 0.9, 0.08, mat(0x6b4a2a), sx * S.W * 0.45, top + 0.5, -S.L * 0.18 - 1.3 + k * 0.85), 'stake', sx > 0 ? 'left' : 'right', 0.2));
      { const tyre = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.16, 6, 12), RUBBER()); tyre.position.set(0, S.ride + 0.5, S.L / 2 + 0.3); tyre.castShadow = true; body.add(tag(tyre, 'spare', 'front', 0.5)); }
      exhausts.push([S.W / 2 - 0.15, top + 1.5, S.L * 0.15]);
      body.add(tag(cyl(0.1, 0.1, 1.6, METAL(), S.W / 2 - 0.15, top + 0.7, S.L * 0.15, 8), 'stack', 'left', 0.4));
      break;
    case 'van':
      for (let k = 0; k < 6; k++) body.add(box(0.05, 0.05, 0.05, METAL(), S.W / 2 + 0.02, y0 + 0.3, -S.L / 2 + 0.6 + k * 0.8)); // rivets
      body.add(tag(box(S.W * 0.6, 0.15, 0.3, METAL(), 0, top + 1.25, -0.3), 'vent', 'top', 0.4));
      body.add(tag(box(S.W * 1.05, 0.7, 0.12, METAL(), 0, S.ride + 0.5, S.L / 2 + 0.2), 'ram', 'front', 0.8));
      exhausts.push([0.6, S.ride + 0.15, -S.L / 2 - 0.1]);
      break;
    case 'cab':
      body.add(tag(box(S.W * 1.3, 1.0, 0.25, METAL(), 0, S.ride + 0.6, S.L / 2 + 0.4), 'plough', 'front', 0.9));
      for (const sx of [-1, 1]) {
        body.add(tag(cyl(0.14, 0.14, 2.4, METAL(), sx * (S.W / 2 - 0.1), top + 1.5, S.L * 0.08, 8), 'stack', sx > 0 ? 'left' : 'right', 0.5));
        exhausts.push([sx * (S.W / 2 - 0.1), top + 2.8, S.L * 0.08]);
      }
      body.add(tag(box(S.W * 0.9, 0.3, 4.0, METAL(), 0, top + 0.15, -S.L * 0.25), 'deck', 'back', 0.6));
      break;
    case 'tanker': {
      const tank = cyl(1.2, 1.2, 5.4, mat(0xc9c2b0, { metalness: 0.6, roughness: 0.4 }), 0, top + 1.1, -S.L * 0.15, 14);
      tank.rotation.x = Math.PI / 2;
      body.add(tag(tank, 'tank', 'back', 0.9));
      body.add(tag(box(2.2, 0.2, 0.06, mat(0x8a1c1c), 0, top + 1.1, -S.L * 0.15 - 2.72), 'stripe', 'back', 0.2));
      exhausts.push([S.W / 2 - 0.1, top + 2.6, S.L * 0.3]);
      body.add(tag(cyl(0.13, 0.13, 2.2, METAL(), S.W / 2 - 0.1, top + 1.4, S.L * 0.3, 8), 'stack', 'left', 0.5));
      break;
    }
  }
  if (!exhausts.length) exhausts.push([0, S.ride + 0.2, -S.L / 2 - 0.1]);
  // boost flames: acid-green cones out of the exhausts
  const flames = [];
  const flameMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 2.6, 0.35), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const coreMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 3, 2.2), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  for (const [x, y, z] of exhausts) {
    const up = y > top + 0.8; // stacks fire upward
    const f = new THREE.Group();
    const outer = new THREE.Mesh(new THREE.ConeGeometry(0.22, 1.4, 8, 1, true), flameMat);
    const inner = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.8, 8, 1, true), coreMat);
    outer.position.y = 0.7; inner.position.y = 0.4;
    f.add(outer, inner);
    f.position.set(x, y, z);
    f.rotation.x = up ? 0 : -Math.PI / 2;
    f.visible = false;
    body.add(f);
    flames.push(f);
  }
  root.userData = { carId, body, chassis, wheels, flames, S, dents: 0, lost: new Set() };
  return root;
}

// Push chassis vertices on one side inward, a little noisily.
export function dentCar(car, side, amount) {
  const { chassis, S } = car.userData;
  const pos = chassis.geometry.attributes.position;
  const a = pos.array;
  const hw = S.W / 2, hl = S.L / 2, hh = S.H / 2;
  for (let i = 0; i < a.length; i += 3) {
    let x = a[i], y = a[i + 1], z = a[i + 2];
    let w = 0;
    if (side === 'front') w = Math.max(0, (z / hl - 0.4) / 0.6);
    else if (side === 'back') w = Math.max(0, (-z / hl - 0.4) / 0.6);
    else if (side === 'left') w = Math.max(0, (x / hw - 0.3) / 0.7);
    else if (side === 'right') w = Math.max(0, (-x / hw - 0.3) / 0.7);
    else if (side === 'down' || side === 'top') w = Math.max(0, (y / hh - 0.2) / 0.8) * 0.6;
    else w = 0.3;
    if (w <= 0) continue;
    const k = amount * w * (0.6 + Math.random() * 0.8);
    if (side === 'front') z -= k * 1.4;
    if (side === 'back') z += k * 1.4;
    if (side === 'left') x -= k;
    if (side === 'right') x += k;
    y -= k * 0.35 * Math.random();
    a[i] = x; a[i + 1] = y; a[i + 2] = z;
  }
  pos.needsUpdate = true;
  chassis.geometry.computeVertexNormals();
  car.userData.dents += amount;
  // dirty the paint as it takes hits
  const c = chassis.material.color;
  c.lerp(new THREE.Color(0x3a2a1c), Math.min(0.25, amount * 0.6));
}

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
    p.updateWorldMatrix(true, false);
    const wp = new THREE.Vector3(), wq = new THREE.Quaternion(), ws = new THREE.Vector3();
    p.matrixWorld.decompose(wp, wq, ws);
    body.remove(p);
    p.position.copy(wp); p.quaternion.copy(wq);
    scene.add(p);
    out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------- traffic
export function buildTraffic(typeIdx) {
  const T = TRAFFIC_TYPES[typeIdx] || TRAFFIC_TYPES[0];
  const g = new THREE.Group();
  const body = new THREE.Group();
  g.add(body);
  const paint = mat(T.color, { roughness: 0.85 });
  const L = T.len, W = T.wid;
  switch (T.id) {
    case 'runabout':
      body.add(box(W, 0.8, L, paint, 0, 0.75, 0));
      body.add(box(W * 0.85, 0.65, L * 0.5, paint, 0, 1.45, -0.2));
      body.add(box(W * 0.8, 0.5, 0.05, GLASS(), 0, 1.45, L * 0.05 + 0.03));
      body.add(box(W * 0.9, 0.3, 1.2, RUST(), 0, 1.9, -0.3)); // roof bundle
      break;
    case 'scrapper':
      body.add(box(W, 1.6, 2.2, mat(0x4f4335), 0, 1.4, L / 2 - 1.1));
      body.add(box(W * 0.9, 0.6, 0.05, GLASS(), 0, 1.75, L / 2 + 0.01));
      body.add(box(W, 0.4, L - 2.4, METAL(), 0, 0.9, -1.2));
      for (let k = 0; k < 5; k++) {
        const chunk = box(0.6 + Math.random() * 0.9, 0.4 + Math.random() * 0.8, 0.6 + Math.random() * 1.2, k % 2 ? RUST() : METAL(), (Math.random() - 0.5) * 1.2, 1.4 + Math.random() * 0.4, -L / 2 + 1.2 + k * 1.1);
        chunk.rotation.set(Math.random(), Math.random(), Math.random());
        body.add(chunk);
      }
      break;
    case 'tanker': {
      body.add(box(W, 1.8, 2.2, mat(0x8a1c1c), 0, 1.5, L / 2 - 1.1));
      body.add(box(W * 0.9, 0.6, 0.05, GLASS(), 0, 1.9, L / 2 + 0.01));
      const tank = cyl(1.15, 1.15, L - 2.8, paint, 0, 1.8, -1.2, 12);
      tank.rotation.x = Math.PI / 2;
      body.add(tank);
      body.add(box(2.3, 0.18, 0.05, mat(0x8a1c1c), 0, 1.8, -L / 2 + 0.2));
      body.add(box(0.5, 0.5, 0.05, mat(0xd8b020, { emissive: 0x332000 }), 0, 2.4, -L / 2 + 0.2)); // hazard plate
      break;
    }
    case 'crawler':
      body.add(box(W, 2.4, L, paint, 0, 1.75, 0));
      for (let k = 0; k < 6; k++) for (const sx of [-1, 1]) body.add(box(0.05, 0.7, 1.2, GLASS(), sx * (W / 2 + 0.01), 2.2, -L / 2 + 1.5 + k * 1.6));
      body.add(box(W * 0.9, 0.9, 0.05, GLASS(), 0, 2.2, L / 2 + 0.01));
      body.add(box(W * 0.9, 0.4, L * 0.6, RUST(), 0, 3.15, -0.5)); // roof cargo
      for (const sx of [-1, 1]) body.add(box(0.1, 0.6, L * 0.8, METAL(), sx * (W / 2 + 0.06), 0.8, 0)); // armour skirt
      break;
    case 'trike':
      body.add(box(0.5, 0.6, L, mat(0x3a3a3a), 0, 0.7, 0));
      body.add(box(1.3, 0.5, 0.9, paint, 0, 0.9, -L / 2 + 0.5));
      body.add(box(0.4, 0.7, 0.4, mat(0x2a2a2a), 0, 1.4, 0)); // rider
      break;
  }
  const wr = T.id === 'trike' ? 0.35 : T.len > 8 ? 0.55 : 0.4;
  const axles = T.len > 8 ? [L / 2 - 1.2, -L / 2 + 1.8, -L / 2 + 0.8] : [L / 2 - 0.9, -L / 2 + 0.9];
  for (const z of axles) for (const sx of (T.id === 'trike' && z > 0 ? [0] : [-1, 1])) body.add(wheel(wr, 0.35, sx * (W / 2 - 0.1), wr, z));
  body.traverse(o => { if (o.isMesh) o.castShadow = true; });
  g.userData = { body, typeIdx };
  return g;
}
