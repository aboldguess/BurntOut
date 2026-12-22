// Sparks, fire, smoke, dust, shrapnel, scorch marks and shockwaves.
// Everything lives in fixed-size pools that are built once per match, so an
// explosion never has to compile a shader or allocate a mesh mid-race.
import * as THREE from 'three';
import { SUN_DIR } from './haze.js';

const rnd = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
const spread = (s) => (Math.random() - 0.5) * 2 * s;

// Four billowing puffs in one texture: normal in RG, inner detail in B, cover in A.
let puffTex = null;
function puffs() {
  if (puffTex) return puffTex;
  const S = 256, T = S / 2, data = new Uint8Array(S * S * 4);
  const h = (x, y, s) => { const n = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return n - Math.floor(n); };
  const noise = (x, y, s) => {
    const ix = Math.floor(x), iy = Math.floor(y); let fx = x - ix, fy = y - iy; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    return (h(ix, iy, s) * (1 - fx) + h(ix + 1, iy, s) * fx) * (1 - fy) + (h(ix, iy + 1, s) * (1 - fx) + h(ix + 1, iy + 1, s) * fx) * fy;
  };
  const height = new Float32Array(T * T);
  for (let k = 0; k < 4; k++) {
    const ox = (k % 2) * T, oy = (k >> 1) * T;
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
      const u = x / T * 2 - 1, v = y / T * 2 - 1;
      let n = 0, a = 0.5, f = 2.6;
      for (let o = 0; o < 4; o++) { n += a * (1 - Math.abs(noise(u * f + 9, v * f + 5, k * 7 + o) * 2 - 1)); a *= 0.5; f *= 2.1; }
      const r = Math.hypot(u, v);
      height[y * T + x] = Math.max(0, (1 - r * r) * 0.95 + (n - 0.55) * 0.75 * (1 - r * 0.4) - r * 0.12);
    }
    const at = (x, y) => height[Math.max(0, Math.min(T - 1, y)) * T + Math.max(0, Math.min(T - 1, x))];
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
      const i = ((oy + y) * S + ox + x) * 4, c = at(x, y);
      const nx = (at(x - 3, y) - at(x + 3, y)) * 2.4, ny = (at(x, y - 3) - at(x, y + 3)) * 2.4;
      const edge = Math.max(0, 1 - Math.max(Math.abs(x / T * 2 - 1), Math.abs(y / T * 2 - 1)));
      data[i] = Math.max(0, Math.min(255, 128 + nx * 127)); data[i + 1] = Math.max(0, Math.min(255, 128 + ny * 127));
      data[i + 2] = Math.min(255, c * 255);
      data[i + 3] = Math.min(255, Math.max(0, c * 1.5 - 0.12) * 255 * Math.min(1, edge * 8));
    }
  }
  puffTex = new THREE.DataTexture(data, S, S);
  puffTex.magFilter = THREE.LinearFilter; puffTex.minFilter = THREE.LinearMipmapLinearFilter; puffTex.generateMipmaps = true;
  puffTex.needsUpdate = true;
  return puffTex;
}

const FIRE = `vec3 fire(float h){
  vec3 c = mix(vec3(0.25, 0.02, 0.0), vec3(1.6, 0.32, 0.03), smoothstep(0.05, 0.4, h));
  c = mix(c, vec3(2.3, 0.85, 0.12), smoothstep(0.35, 0.8, h));
  return mix(c, vec3(3.4, 2.1, 0.85), smoothstep(0.85, 1.5, h)); }`;

function quad(max, attrs) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const out = {};
  for (const [name, n] of Object.entries(attrs)) {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(max * n), n);
    a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute(name, a);
    out[name] = a;
  }
  g.instanceCount = 0;
  return [g, out];
}
function upload(attrs, n) {
  for (const a of Object.values(attrs)) { a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true; }
}

// Lit, depth-sorted billows. One particle can start as white-hot fire and cool
// into dark smoke, because blending is premultiplied (glow adds, soot covers).
class Puffs {
  constructor(scene, max) {
    this.cap = max; this.max = max; this.n = 0;
    this.p = Array.from({ length: max }, () => ({}));
    this.order = [];
    const [g, attrs] = quad(max, { aPos: 3, aData: 4, aTint: 4 });
    this.geo = g; this.attrs = attrs;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: puffs() }, sun: { value: SUN_DIR }, fogCol: { value: new THREE.Color(0xd99a68) }, fogD: { value: 0.0014 } },
      vertexShader: `attribute vec3 aPos; attribute vec4 aData, aTint; uniform vec3 sun;
        varying vec2 vUv; varying vec4 vTint; varying float vHeat, vZ, vNear; varying vec3 vSun; varying vec2 vRot;
        void main(){
          vTint = aTint; vHeat = aData.w;
          float c = cos(aData.y), s = sin(aData.y); vRot = vec2(c, s);
          vec4 mv = viewMatrix * vec4(aPos, 1.0);
          mv.xy += mat2(c, s, -s, c) * position.xy * aData.x;
          vZ = -mv.z; vNear = smoothstep(0.4 + aData.x * 0.15, 2.5 + aData.x * 0.9, vZ);
          vUv = (position.xy + 0.5) * 0.5 + vec2(mod(aData.z, 2.0), floor(aData.z / 2.0)) * 0.5;
          vSun = mat3(viewMatrix) * sun;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `uniform sampler2D map; uniform vec3 fogCol; uniform float fogD;
        varying vec2 vUv; varying vec4 vTint; varying float vHeat, vZ, vNear; varying vec3 vSun; varying vec2 vRot;
        ${FIRE}
        void main(){
          vec4 t = texture2D(map, vUv);
          float soft = step(vHeat, -0.5);
          float a = mix(t.a, smoothstep(0.0, 0.9, t.b), soft) * vTint.a * vNear;
          if (a < 0.004) discard;
          vec2 n2 = (t.rg - 0.502) * 2.0;
          vec3 n = normalize(vec3(mat2(vRot.x, vRot.y, -vRot.y, vRot.x) * n2, mix(0.55, 1.5, soft)));
          float d = dot(n, vSun) * 0.5 + 0.5;
          float back = pow(max(-vSun.z, 0.0), 2.0) * (1.0 - t.a) * 0.8;
          vec3 lit = vTint.rgb * (mix(vec3(0.34, 0.27, 0.27), vec3(1.65, 1.28, 0.95), d * d) + back * vec3(1.6, 1.0, 0.55));
          lit = mix(lit, fogCol, 1.0 - exp(-fogD * fogD * vZ * vZ));
          float h = max(vHeat, 0.0) * (0.45 + t.b * 0.95);
          vec3 glow = fire(h) * smoothstep(0.02, 0.3, h);
          float hot = clamp(h * 1.4, 0.0, 1.0);
          gl_FragColor = vec4(mix(lit, glow, hot), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor = vec4(gl_FragColor.rgb * a, a * (1.0 - hot * 0.35));
        }`,
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 5;
    scene.add(this.mesh);
  }
  // o: x y z vx vy vz life size grow r g b a [heat cool drag lift fadeIn]
  add(o) {
    const i = this.n < this.max ? this.n++ : Math.floor(Math.random() * this.max);
    const p = this.p[i];
    p.x = o.x; p.y = o.y; p.z = o.z; p.vx = o.vx || 0; p.vy = o.vy || 0; p.vz = o.vz || 0;
    p.life = p.max = o.life; p.size = o.size; p.grow = o.grow || 0; p.r = o.r; p.g = o.g; p.b = o.b; p.a = o.a;
    p.heat = o.heat || 0; p.cool = o.cool || 1; p.drag = o.drag ?? 1; p.lift = o.lift || 0; p.fin = o.fadeIn || 0.04;
    p.rot = Math.random() * 6.28; p.spin = spread(0.7); p.frame = Math.floor(Math.random() * 4);
  }
  update(dt, cam, sort) {
    for (let i = 0; i < this.n; i++) {
      const p = this.p[i];
      p.life -= dt;
      if (p.life <= 0) { const j = --this.n; this.p[i] = this.p[j]; this.p[j] = p; i--; continue; }
      const f = Math.exp(-p.drag * dt);
      p.vx *= f; p.vz *= f; p.vy = p.vy * f + p.lift * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.rot += p.spin * dt;
    }
    const n = this.n, order = this.order;
    order.length = n;
    const e = cam.matrixWorld.elements;
    for (let i = 0; i < n; i++) { const p = this.p[i]; order[i] = p; p.d = (p.x - e[12]) * e[8] + (p.y - e[13]) * e[9] + (p.z - e[14]) * e[10]; }
    if (sort) order.sort((a, b) => a.d - b.d); // camera looks down -z: farthest first
    const P = this.attrs.aPos.array, D = this.attrs.aData.array, T = this.attrs.aTint.array;
    for (let i = 0; i < n; i++) {
      const p = order[i], t = 1 - p.life / p.max, i3 = i * 3, i4 = i * 4;
      P[i3] = p.x; P[i3 + 1] = p.y; P[i3 + 2] = p.z;
      D[i4] = p.size + p.grow * (1 - (1 - t) * (1 - t)); D[i4 + 1] = p.rot; D[i4 + 2] = p.frame;
      const h = Math.max(0, 1 - t * p.cool); D[i4 + 3] = p.heat < 0 ? -1 : p.heat * h * h;
      T[i4] = p.r; T[i4 + 1] = p.g; T[i4 + 2] = p.b;
      const out = t > 0.35 ? 1 - (t - 0.35) / 0.65 : 1;
      T[i4 + 3] = p.a * out * Math.min(1, t * p.max / p.fin);
    }
    this.geo.instanceCount = n;
    if (n) upload(this.attrs, n);
  }
}

// Sparks: thin streaks stretched along their own motion, that bounce off the
// road and cool from white to orange to red.
class Sparks {
  constructor(scene, max) {
    this.cap = max; this.max = max; this.n = 0;
    this.p = Array.from({ length: max }, () => ({}));
    const [g, attrs] = quad(max, { aPos: 3, aVel: 3, aData: 3, aCol: 3 });
    this.geo = g; this.attrs = attrs;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: `attribute vec3 aPos, aVel, aData, aCol; varying vec2 vUv; varying float vHeat; varying vec3 vCol;
        void main(){
          vHeat = aData.x; vCol = aCol; vUv = position.xy * 2.0;
          vec4 a = viewMatrix * vec4(aPos, 1.0);
          vec4 b = viewMatrix * vec4(aPos - aVel * aData.z, 1.0);
          vec2 d = a.xy - b.xy; float l = length(d); d = l > 1e-4 ? d / l : vec2(0.0, 1.0);
          vec4 mv = mix(b, a, position.y + 0.5);
          float w = aData.y * max(1.0, -mv.z * 0.055);
          mv.xy += vec2(-d.y, d.x) * position.x * w + d * position.y * w;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `varying vec2 vUv; varying float vHeat; varying vec3 vCol; ${FIRE}
        void main(){
          float a = (1.0 - vUv.x * vUv.x) * smoothstep(-1.0, 0.9, vUv.y) * min(1.0, vHeat * 3.0);
          gl_FragColor = vec4(vCol.r < 0.0 ? fire(vHeat * 1.25) : vCol * vHeat * 3.0, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor = vec4(gl_FragColor.rgb * a, 0.0);
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 6;
    scene.add(this.mesh);
  }
  add(x, y, z, vx, vy, vz, life, w, gy, col = null, grav = 20, drag = 0.6) {
    const i = this.n < this.max ? this.n++ : Math.floor(Math.random() * this.max);
    const p = this.p[i];
    p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz; p.life = p.max = life; p.w = w; p.gy = gy; p.grav = grav; p.drag = drag;
    p.r = col ? col.r : -1; p.g = col ? col.g : 0; p.b = col ? col.b : 0;
  }
  update(dt) {
    const P = this.attrs.aPos.array, V = this.attrs.aVel.array, D = this.attrs.aData.array, C = this.attrs.aCol.array;
    for (let i = 0; i < this.n; i++) {
      const p = this.p[i];
      p.life -= dt;
      if (p.life <= 0) { const j = --this.n; this.p[i] = this.p[j]; this.p[j] = p; i--; continue; }
      const f = Math.exp(-p.drag * dt);
      p.vx *= f; p.vz *= f; p.vy = p.vy * f - p.grav * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < p.gy + 0.03 && p.vy < 0) { p.y = p.gy + 0.03; p.vy *= -0.42; p.vx = p.vx * 0.7 + spread(1.5); p.vz = p.vz * 0.7 + spread(1.5); }
      const i3 = i * 3, t = p.life / p.max;
      P[i3] = p.x; P[i3 + 1] = p.y; P[i3 + 2] = p.z; V[i3] = p.vx; V[i3 + 1] = p.vy; V[i3 + 2] = p.vz;
      D[i3] = t; D[i3 + 1] = p.w; D[i3 + 2] = 0.035;
      C[i3] = p.r; C[i3 + 1] = p.g; C[i3 + 2] = p.b;
    }
    this.geo.instanceCount = this.n;
    if (this.n) upload(this.attrs, this.n);
  }
}

// Shrapnel: torn plate, bolts and safety glass, tumbling with real bounces.
class Shards {
  constructor(scene, max, groundAt) {
    this.groundAt = groundAt;
    const plate = new THREE.PlaneGeometry(1, 1, 3, 2);
    { const a = plate.attributes.position; for (let i = 0; i < a.count; i++) a.setXYZ(i, a.getX(i) + Math.sin(i * 5.1) * 0.12, a.getY(i) + Math.cos(i * 3.7) * 0.12, Math.sin(i * 2.3) * 0.16); }
    const g1 = plate.toNonIndexed(); g1.computeVertexNormals();
    const steel = { roughness: 0.45, metalness: 0.65 };
    this.sets = [
      this.make(scene, g1, new THREE.MeshStandardMaterial({ ...steel, side: THREE.DoubleSide }), max),
      this.make(scene, new THREE.CylinderGeometry(0.5, 0.5, 1.6, 6), new THREE.MeshStandardMaterial(steel), Math.ceil(max / 2)),
      this.make(scene, new THREE.OctahedronGeometry(0.6), new THREE.MeshStandardMaterial({ color: 0xcfe8e4, roughness: 0.05, metalness: 0.9, emissive: 0x24443c }), max),
    ];
    this.m = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.e = new THREE.Euler(); this.v = new THREE.Vector3(); this.s = new THREE.Vector3();
    this.white = new THREE.Color(0x8a847a);
  }
  make(scene, geo, mat, max) {
    const mesh = new THREE.InstancedMesh(geo, mat, max);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    mesh.frustumCulled = false; mesh.count = 0;
    scene.add(mesh);
    return { mesh, cap: max, max, n: 0, p: Array.from({ length: max }, () => ({ loc: {} })) };
  }
  add(kind, x, y, z, vx, vy, vz, size, color, life = 4) {
    const S = this.sets[kind];
    const i = S.n < S.max ? S.n++ : Math.floor(Math.random() * S.max);
    const p = S.p[i];
    p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz; p.size = size; p.life = life; p.c = color || this.white;
    p.rx = rnd(6); p.ry = rnd(6); p.rz = rnd(6); p.wx = spread(16); p.wy = spread(16); p.wz = spread(16); p.rest = false; p.loc.i = undefined;
  }
  update(dt) {
    for (const S of this.sets) {
      for (let i = 0; i < S.n; i++) {
        const p = S.p[i];
        p.life -= dt;
        if (p.life <= 0) { const j = --S.n; S.p[i] = S.p[j]; S.p[j] = p; i--; continue; }
        if (!p.rest) {
          p.vy -= 26 * dt;
          p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
          p.rx += p.wx * dt; p.ry += p.wy * dt; p.rz += p.wz * dt;
          if (p.vy < 0) {
            const gy = this.groundAt(p.x, p.z, p.loc) + p.size * 0.18;
            if (p.y < gy) {
              p.y = gy; p.vy *= -0.38; p.vx *= 0.62; p.vz *= 0.62; p.wx *= 0.5; p.wy *= 0.6; p.wz *= 0.5;
              if (p.vy < 1.2) { p.rest = true; p.rx = Math.PI / 2; p.rz = 0; }
            }
          }
        }
        const k = p.size * Math.min(1, p.life * 2);
        this.m.compose(this.v.set(p.x, p.y, p.z), this.q.setFromEuler(this.e.set(p.rx, p.ry, p.rz)), this.s.set(k, k, k));
        S.mesh.setMatrixAt(i, this.m); S.mesh.setColorAt(i, p.c);
      }
      if (S.mesh.count || S.n) { S.mesh.instanceMatrix.needsUpdate = true; S.mesh.instanceColor.needsUpdate = true; }
      S.mesh.count = S.n;
      S.mesh.visible = S.n > 0;
    }
  }
}

function scorchTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  grd.addColorStop(0, 'rgba(8,5,3,0.95)'); grd.addColorStop(0.45, 'rgba(14,9,6,0.8)'); grd.addColorStop(1, 'rgba(20,12,8,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(10,6,4,0.14)';
  for (let i = 0; i < 50; i++) { const a = rnd(6.28), r0 = rnd(10, 30), r1 = rnd(35, 62); g.lineWidth = rnd(1, 4); g.beginPath(); g.moveTo(64 + Math.cos(a) * r0, 64 + Math.sin(a) * r0); g.lineTo(64 + Math.cos(a) * r1, 64 + Math.sin(a) * r1); g.stroke(); }
  return new THREE.CanvasTexture(c);
}

export class FX {
  constructor(scene, groundAt) {
    this.scene = scene;
    this.groundAt = groundAt;
    this.puffs = new Puffs(scene, 2600);
    this.streaks = new Sparks(scene, 1800);
    this.shards = new Shards(scene, 420, groundAt);
    this.debris = [];      // whole car parts knocked off
    this.comets = [];      // burning lumps that trail fire and smoke
    this.later = [];       // delayed secondary blasts
    this.shocks = [];      // read by the post pass to bend the picture
    this.flashes = [];
    this.density = 1; this.sort = true;
    // Pre-made lights and shockwave rings. Adding a light mid-game makes three.js
    // recompile every material, which would hitch, so they sit dark until needed.
    this.lights = [];
    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight(0xff9040, 0, 60, 1.5);
      l.position.set(0, -500, 0);
      scene.add(l);
      this.lights.push(l);
    }
    const ringMat = () => new THREE.ShaderMaterial({
      uniforms: { t: { value: 1 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform float t; varying vec2 vUv; void main(){ float r = length(vUv); float e = smoothstep(0.62, 0.97, r) * smoothstep(1.0, 0.975, r);
        gl_FragColor = vec4(vec3(0.75, 0.38, 0.16) * e * (1.0 - t) * (1.0 - t), 0.0); }`,
    });
    const disc = new THREE.PlaneGeometry(2, 2);
    this.rings = Array.from({ length: 8 }, () => { const m = new THREE.Mesh(disc, ringMat()); m.visible = false; m.renderOrder = 4; scene.add(m); return m; });
    const scorchMat = new THREE.MeshBasicMaterial({ map: scorchTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
    this.scorches = Array.from({ length: 20 }, () => { const m = new THREE.Mesh(disc, scorchMat); m.visible = false; m.renderOrder = 1; scene.add(m); return m; });
    this.nextLight = 0; this.nextRing = 0; this.nextScorch = 0;
  }

  setQuality(q) {
    this.density = q.particles; this.sort = q.particles > 0.5;
    this.puffs.max = Math.round(this.puffs.cap * q.particles); this.puffs.n = Math.min(this.puffs.n, this.puffs.max);
    this.streaks.max = Math.round(this.streaks.cap * q.particles); this.streaks.n = Math.min(this.streaks.n, this.streaks.max);
    for (const S of this.shards.sets) { S.max = Math.round(S.cap * q.particles); S.n = Math.min(S.n, S.max); }
  }

  // Drop everything in flight (used after the shader warm-up).
  clear() {
    this.puffs.n = this.streaks.n = 0;
    for (const S of this.shards.sets) S.n = 0;
    this.comets.length = this.later.length = this.shocks.length = this.flashes.length = 0;
    for (const l of this.lights) l.intensity = 0;
    for (const m of [...this.rings, ...this.scorches]) m.visible = false;
  }

  count(n) { return Math.max(1, Math.round(n * this.density)); }

  // Lay a flat decal on sloping ground.
  lay(mesh, x, y, z, r) {
    const o = {}, d = Math.min(r, 3);
    const ex = this.groundAt(x + d, z, o) - this.groundAt(x - d, z, o), ez = this.groundAt(x, z + d, o) - this.groundAt(x, z - d, o);
    const n = new THREE.Vector3(-ex / (2 * d), 1, -ez / (2 * d)).normalize();
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
    mesh.position.set(x, y + 0.06, z);
    mesh.scale.set(r, r, 1);
    mesh.visible = true;
  }

  // Rooster tail off the tyres.
  dust(x, y, z, vx, vz, amt = 1) {
    if (Math.random() > this.density) return;
    this.puffs.add({ x: x + spread(0.5), y: y + 0.25, z: z + spread(0.5), vx: vx * 0.3 + spread(1.6), vy: rnd(0.8, 2.6) * amt, vz: vz * 0.3 + spread(1.6),
      life: rnd(0.9, 1.9), size: 0.7 * amt, grow: 3.6 * amt, r: 0.78, g: 0.55, b: 0.35, a: 0.34, heat: -1, drag: 1.5, lift: 0.4, fadeIn: 0.12 });
  }

  tyreSmoke(x, y, z, vx, vz) {
    if (Math.random() > this.density) return;
    this.puffs.add({ x: x + spread(0.25), y: y + 0.2, z: z + spread(0.25), vx: vx * 0.25 + spread(0.8), vy: rnd(0.5, 1.5), vz: vz * 0.25 + spread(0.8),
      life: rnd(0.8, 1.6), size: 0.6, grow: 3.2, r: 0.72, g: 0.66, b: 0.6, a: 0.36, heat: -1, drag: 1.8, lift: 0.7, fadeIn: 0.06 });
  }

  // dir: optional [x, z] the shower is thrown along
  sparks(x, y, z, n = 12, vx = 0, vz = 0, power = 1) {
    const gy = this.groundAt(x, z), N = this.count(n * 1.7);
    for (let i = 0; i < N; i++) {
      const s = rnd(3, 15) * power, a = rnd(6.28), up = rnd(0.5, 8) * power;
      this.streaks.add(x + spread(0.3), y + 0.4 + rnd(0.3), z + spread(0.3), vx * rnd(0.3, 0.9) + Math.cos(a) * s, up, vz * rnd(0.3, 0.9) + Math.sin(a) * s, rnd(0.25, 0.95), rnd(0.025, 0.06), gy);
    }
    if (n >= 10) this.puffs.add({ x, y: y + 0.5, z, life: 0.09, size: 1.6 * power, grow: 1, r: 1, g: 0.8, b: 0.5, a: 0.8, heat: 1.6, fadeIn: 0.001 });
  }

  // Spray of torn metal and glass in the car's own colour.
  shrapnel(x, y, z, n, vx = 0, vz = 0, color = null, glass = 0, power = 1) {
    const N = this.count(n), dark = new THREE.Color(0x4a3a2e);
    for (let i = 0; i < N; i++) {
      const a = rnd(6.28), s = rnd(2, 11) * power;
      const bolt = Math.random() < 0.3;
      this.shards.add(bolt ? 1 : 0, x + spread(0.7), y + rnd(0.3, 1.2), z + spread(0.7), vx * rnd(0.3, 0.95) + Math.cos(a) * s, rnd(2, 11) * power, vz * rnd(0.3, 0.95) + Math.sin(a) * s,
        bolt ? rnd(0.04, 0.1) : rnd(0.1, 0.42), bolt ? null : Math.random() < 0.6 && color ? color : dark, rnd(2.5, 5));
    }
    const G = this.count(glass);
    for (let i = 0; i < glass && i < G; i++) {
      const a = rnd(6.28), s = rnd(1, 7);
      this.shards.add(2, x + spread(0.8), y + rnd(0.8, 1.4), z + spread(0.8), vx * rnd(0.4, 1) + Math.cos(a) * s, rnd(1, 7), vz * rnd(0.4, 1) + Math.sin(a) * s, rnd(0.03, 0.09), null, rnd(1.5, 3.2));
    }
  }

  boostTrail(x, y, z, col, vx = 0, vz = 0) {
    this.streaks.add(x + spread(0.2), y + spread(0.15), z + spread(0.2), vx * 0.55 + spread(1.5), rnd(-0.5, 2), vz * 0.55 + spread(1.5), rnd(0.15, 0.45), rnd(0.03, 0.08), y - 0.6, col, 2, 1.5);
  }

  smoke(x, y, z, dark = 0.25, vx = 0, vz = 0) {
    if (Math.random() > this.density) return;
    this.puffs.add({ x: x + spread(0.4), y: y + 0.8, z: z + spread(0.4), vx: vx * 0.3 + spread(0.7), vy: rnd(1.5, 3.2), vz: vz * 0.3 + spread(0.7),
      life: rnd(1.8, 3.4), size: 1.1, grow: 4.6, r: dark, g: dark * 0.92, b: dark * 0.86, a: 0.36, drag: 0.7, lift: 1.1, fadeIn: 0.15 });
  }

  flame(x, y, z, vx = 0, vz = 0, size = 1) {
    if (Math.random() > this.density) return;
    this.puffs.add({ x: x + spread(0.6 * size), y: y + 0.6, z: z + spread(0.6 * size), vx: vx * 0.5 + spread(0.6), vy: rnd(1.5, 3.5), vz: vz * 0.5 + spread(0.6),
      life: rnd(0.35, 0.8), size: 0.9 * size, grow: 1.1 * size, r: 0.1, g: 0.08, b: 0.07, a: 0.75, heat: rnd(0.7, 1.05), cool: 0.95, drag: 1, lift: 5, fadeIn: 0.05 });
    if (Math.random() < 0.25) this.streaks.add(x, y + 1, z, spread(2), rnd(2, 6), spread(2), rnd(0.6, 1.4), 0.03, y - 1, null, -2, 1);
  }

  explosion(x, y, z, r = 10, color = null) {
    const k = Math.max(0.5, Math.min(2.4, r / 10));
    const gy = this.groundAt(x, z);
    // flash
    this.puffs.add({ x, y: y + 1.2, z, life: 0.11, size: 5.5 * k, grow: 3 * k, r: 1, g: 1, b: 1, a: 0.8, heat: 1.5, cool: 0.4, fadeIn: 0.001 });
    this.fireball(x, y, z, k);
    // dust kicked out along the ground
    for (let i = 0, n = this.count(26 * k); i < n; i++) {
      const a = i / n * 6.28 + spread(0.15), s = rnd(13, 22) * k;
      this.puffs.add({ x: x + Math.cos(a) * k, y: gy + 0.5, z: z + Math.sin(a) * k, vx: Math.cos(a) * s, vy: rnd(0.3, 1.4), vz: Math.sin(a) * s,
        life: rnd(1.1, 2.3), size: 1.4 * k, grow: 5.5 * k, r: 0.74, g: 0.53, b: 0.35, a: 0.4, heat: -1, drag: 2.6, lift: 0.3 });
    }
    // the column of soot that hangs over the road
    for (let i = 0, n = this.count(13 * k); i < n; i++) {
      const t = i / n;
      this.puffs.add({ x: x + spread(1.5 * k), y: y + 1.5 + t * 3 * k, z: z + spread(1.5 * k), vx: spread(1.6), vy: (3 + t * 7) * Math.sqrt(k), vz: spread(1.6),
        life: rnd(2.4, 4.4), size: 2.6 * k, grow: rnd(6, 9) * k, r: 0.13, g: 0.11, b: 0.1, a: 0.5, heat: 0.35, cool: 5, drag: 0.75, lift: 0.5, fadeIn: 0.3 });
    }
    this.sparks(x, y + 0.5, z, 38 * k, 0, 0, 1.5 * Math.sqrt(k));
    this.shrapnel(x, y, z, 26 * k, 0, 0, color, 0, 1.5);
    // burning lumps that arc away trailing fire
    for (let i = 0, n = Math.round(6 * k * this.density); i < n; i++) {
      const a = rnd(6.28), s = rnd(7, 17) * Math.sqrt(k);
      this.comets.push({ x, y: y + 1, z, vx: Math.cos(a) * s, vy: rnd(9, 19), vz: Math.sin(a) * s, t: rnd(1.1, 2.1), e: 0, loc: {} });
    }
    // cook-offs
    for (let i = 0; i < (k > 0.55 ? 3 : 1); i++) this.later.push({ t: rnd(0.08, 0.5), x: x + spread(2.5 * k), y: y + rnd(0.5, 3) * k, z: z + spread(2.5 * k), k: k * rnd(0.3, 0.55) });
    const light = this.lights[this.nextLight++ % this.lights.length];
    light.intensity = 130 * k; light.distance = 60 * k;
    light.position.set(x, y + 3.5, z);
    const ring = this.rings[this.nextRing++ % this.rings.length];
    this.lay(ring, x, gy + 0.1, z, 1);
    this.lay(this.scorches[this.nextScorch++ % this.scorches.length], x, gy, z, rnd(4, 5.5) * k);
    this.flashes = this.flashes.filter(f => f.light !== light && f.ring !== ring);
    this.flashes.push({ light, ring, t: 0, r });
    this.shocks.push({ x, y: y + 1, z, t: 0, k });
    if (this.shocks.length > 4) this.shocks.shift();
  }

  fireball(x, y, z, k) {
    for (let i = 0, n = this.count(24 * k); i < n; i++) {
      const a = rnd(6.28), e = rnd(-0.1, 1.45), s = rnd(4, 17) * Math.sqrt(k) * 1.2;
      this.puffs.add({ x: x + spread(0.6 * k), y: y + 0.8, z: z + spread(0.6 * k), vx: Math.cos(a) * Math.cos(e) * s, vy: Math.sin(e) * s + 2, vz: Math.sin(a) * Math.cos(e) * s,
        life: rnd(0.7, 1.9), size: rnd(1.4, 2.4) * k, grow: rnd(2.5, 4.6) * k, r: 0.12, g: 0.1, b: 0.09, a: 0.9, heat: rnd(1, 1.5), cool: rnd(1.3, 2.1), drag: 3, lift: 4, fadeIn: 0.001 });
    }
  }

  // a detached car part: tumble, bounce, throw sparks, fade
  launch(part, vx, vy, vz) {
    const u = part.userData;
    u.v = new THREE.Vector3(vx * rnd(0.6, 1) + spread(4), vy + 3 + rnd(6), vz * rnd(0.6, 1) + spread(4));
    u.w = new THREE.Vector3(spread(8), spread(8), spread(8));
    u.t = 0; u.loc = {};
    this.debris.push(part);
  }

  update(dt, cam) {
    if (dt <= 0) return;
    for (const l of this.later) { l.t -= dt; if (l.t <= 0) { this.fireball(l.x, l.y, l.z, l.k); this.sparks(l.x, l.y, l.z, 12, 0, 0, 1.2); } }
    this.later = this.later.filter(l => l.t > 0);
    for (const c of this.comets) {
      c.t -= dt; c.vy -= 24 * dt;
      c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt;
      c.e -= dt;
      if (c.e <= 0) {
        c.e = 0.034 / this.density;
        this.puffs.add({ x: c.x, y: c.y, z: c.z, vx: c.vx * 0.12, vy: 0.4, vz: c.vz * 0.12, life: rnd(0.7, 1.5), size: 0.5, grow: 1.7, r: 0.17, g: 0.14, b: 0.12, a: 0.42, heat: 1.1, cool: 3.6, drag: 1.5, lift: 1, fadeIn: 0.001 });
      }
      if (c.vy < 0 && c.y < this.groundAt(c.x, c.z, c.loc) + 0.2) { if (c.vy < -6) this.sparks(c.x, c.y, c.z, 5); c.vy *= -0.35; c.vx *= 0.6; c.vz *= 0.6; c.y += 0.1; }
    }
    this.comets = this.comets.filter(c => c.t > 0);
    this.puffs.update(dt, cam, this.sort);
    this.streaks.update(dt);
    this.shards.update(dt);
    for (const d of this.debris) {
      const u = d.userData;
      u.t += dt;
      u.v.y -= 28 * dt;
      d.position.addScaledVector(u.v, dt);
      d.rotation.x += u.w.x * dt; d.rotation.y += u.w.y * dt; d.rotation.z += u.w.z * dt;
      const gy = this.groundAt(d.position.x, d.position.z, u.loc) + 0.15;
      if (d.position.y < gy) {
        d.position.y = gy;
        const sp = Math.hypot(u.v.x, u.v.z);
        if (sp > 8) this.sparks(d.position.x, gy - 0.3, d.position.z, 4, u.v.x, u.v.z, 0.5);
        u.v.y = Math.abs(u.v.y) * 0.3;
        const f = Math.exp(-3 * dt) * (Math.abs(u.v.y) > 1 ? 0.75 : 1);
        u.v.x *= f; u.v.z *= f; u.w.multiplyScalar(Math.exp(-6 * dt) * 0.92);
      }
      if (u.t > 6.4) d.scale.setScalar(Math.max(0.01, (7 - u.t) / 0.6));
      if (u.t > 7) { d.removeFromParent(); u.dead = true; }
    }
    this.debris = this.debris.filter(d => !d.userData.dead);
    for (const f of this.flashes) {
      f.t += dt;
      f.light.intensity *= Math.exp(-5.5 * dt);
      const t = Math.min(1, f.t / 0.55), s = 1 + (1 - (1 - t) * (1 - t)) * f.r * 1.9;
      f.ring.scale.set(s, s, 1);
      f.ring.material.uniforms.t.value = t;
      if (t >= 1) f.ring.visible = false;
      if (f.t > 1.2) { f.light.intensity = 0; f.dead = true; }
    }
    this.flashes = this.flashes.filter(f => !f.dead);
    for (const s of this.shocks) s.t += dt;
    this.shocks = this.shocks.filter(s => s.t < 0.6);
  }

  // blowing sand around the camera during storms
  storm(level, cam, wind) {
    if (level < 0.05) return;
    const n = Math.ceil(level * 7 * this.density);
    for (let i = 0; i < n; i++) {
      const x = cam.position.x + spread(34) - wind.x * 14, z = cam.position.z + spread(34) - wind.z * 14, y = cam.position.y - 3 + rnd(7);
      if (i % 2) this.streaks.add(x, y, z, wind.x * 34 + spread(3), spread(1.5), wind.z * 34 + spread(3), rnd(0.5, 1), 0.03, y - 9, STORM_GRIT, 1, 0.1);
      else this.puffs.add({ x, y, z, vx: wind.x * 15 + spread(3), vy: spread(0.6), vz: wind.z * 15 + spread(3), life: rnd(1.2, 2.2), size: 4, grow: 6, r: 0.75, g: 0.54, b: 0.34, a: 0.26 * level, heat: -1, drag: 0.1, fadeIn: 0.5 });
    }
  }
}
const STORM_GRIT = new THREE.Color(0.35, 0.25, 0.15);

// Tyre marks laid on the road: a ring buffer of flat dark quads.
export class Skids {
  constructor(scene, max = 1600) {
    this.cap = 1600;
    const g = new THREE.PlaneGeometry(0.42, 1.0);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.MeshBasicMaterial({ color: 0x140c08, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
    this.mesh = new THREE.InstancedMesh(g, m, this.cap);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.mesh);
    this.max = max;
    this.next = 0;
    this.m4 = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.e = new THREE.Euler();
    this.v = new THREE.Vector3();
    this.one = new THREE.Vector3(1, 1, 1);
  }
  setMax(n) { this.max = Math.min(this.cap, n); if (this.next >= this.max) this.next = 0; this.mesh.count = Math.min(this.mesh.count, this.max); }
  add(x, y, z, h, len = 1) {
    this.e.set(0, h, 0);
    this.q.setFromEuler(this.e);
    this.v.set(x, y + 0.03, z);
    this.one.set(1, 1, len);
    this.m4.compose(this.v, this.q, this.one);
    this.mesh.setMatrixAt(this.next, this.m4);
    this.next = (this.next + 1) % this.max;
    this.mesh.count = Math.max(this.mesh.count, Math.min(this.max, this.next || this.max));
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
