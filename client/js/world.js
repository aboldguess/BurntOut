// Builds the wasteland: sky, ground, the road ribbon, canyon walls, ramps,
// scenery, and the Salvage junction yards.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildTrack, RAMP_HEIGHT, STEP, rng } from '/shared/track.js';
import { GAME_NAME } from '/shared/modes.js';
import { sandSnakes, sandDetail, rockDetail } from './haze.js';

export function makeRenderer(canvas) {
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  r.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFShadowMap;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = 1.05;
  return r;
}

function skyDome() {
  const g = new THREE.SphereGeometry(3000, 24, 12);
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { storm: { value: 0 } },
    vertexShader: 'varying vec3 vp; void main(){ vp = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform float storm; varying vec3 vp;
      float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
        return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
      float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++){ v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
      void main(){
        vec3 d = normalize(vp);
        float h = clamp(d.y, -0.2, 1.0);
        vec3 horizon = vec3(1.0, 0.70, 0.42);
        vec3 mid = vec3(0.86, 0.62, 0.48);
        vec3 zenith = vec3(0.25, 0.40, 0.56);
        vec3 c = mix(horizon, mid, smoothstep(0.0, 0.12, h));
        c = mix(c, zenith, smoothstep(0.08, 0.7, h));
        // the sun, low in the west, bright enough to bloom
        vec3 sd = normalize(vec3(-0.6, 0.22, -0.75));
        float s = max(dot(d, sd), 0.0);
        c += vec3(1.0, 0.72, 0.42) * pow(s, 8.0) * 0.45 + vec3(1.0, 0.62, 0.3) * pow(s, 2.5) * 0.12;
        c += vec3(3.0, 2.3, 1.4) * smoothstep(0.9993, 0.9997, s);
        // high, wind-combed cirrus
        if (d.y > 0.0) {
          vec2 uv = d.xz / (d.y + 0.15) * 1.4;
          float cl = fbm(uv * vec2(1.0, 3.5) + vec2(3.0, 0.0));
          cl = smoothstep(0.55, 0.85, cl) * smoothstep(0.0, 0.25, d.y);
          vec3 cc = mix(vec3(1.0, 0.85, 0.7), vec3(1.0, 0.6, 0.35), pow(s, 4.0));
          c = mix(c, cc, cl * 0.55);
        }
        // dust haze hugging the horizon
        c = mix(c, vec3(0.93, 0.68, 0.48), exp(-max(h, 0.0) * 18.0) * 0.55);
        c = mix(c, vec3(0.78, 0.6, 0.42), storm * 0.85);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.renderOrder = -1;
  return mesh;
}

function roadTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#4a4440'; g.fillRect(0, 0, 256, 512);
  // grit
  for (let i = 0; i < 5000; i++) {
    const v = 50 + Math.random() * 50;
    g.fillStyle = `rgba(${v + 20},${v + 10},${v},${Math.random() * 0.5})`;
    g.fillRect(Math.random() * 256, Math.random() * 512, 2, 2);
  }
  // cracks
  g.strokeStyle = 'rgba(20,18,16,0.55)'; g.lineWidth = 1.2;
  for (let k = 0; k < 14; k++) {
    let x = Math.random() * 256, y = Math.random() * 512;
    g.beginPath(); g.moveTo(x, y);
    for (let j = 0; j < 8; j++) { x += (Math.random() - 0.5) * 30; y += Math.random() * 25; g.lineTo(x, y); }
    g.stroke();
  }
  // sand drifting over the edges
  const grd = g.createLinearGradient(0, 0, 256, 0);
  grd.addColorStop(0, 'rgba(196,160,110,0.9)'); grd.addColorStop(0.08, 'rgba(196,160,110,0.0)');
  grd.addColorStop(0.92, 'rgba(196,160,110,0.0)'); grd.addColorStop(1, 'rgba(196,160,110,0.9)');
  g.fillStyle = grd; g.fillRect(0, 0, 256, 512);
  // centre double line (faded ochre) and dashed lane lines (chalky)
  g.fillStyle = 'rgba(214,170,60,0.8)';
  g.fillRect(124, 0, 3, 512); g.fillRect(130, 0, 3, 512);
  g.fillStyle = 'rgba(230,225,210,0.6)';
  for (let y = 0; y < 512; y += 128) { g.fillRect(62, y, 3, 64); g.fillRect(191, y, 3, 64); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function bannerTexture(text, sub, bg = '#2a1a10', fg = '#f2c14e') {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, 1024, 256);
  g.strokeStyle = '#8a5a2a'; g.lineWidth = 14; g.strokeRect(8, 8, 1008, 240);
  g.fillStyle = fg; g.font = 'bold 130px Impact, "Arial Black", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 512, sub ? 110 : 132);
  if (sub) { g.font = 'bold 44px "Arial Black", sans-serif'; g.fillStyle = '#e8dcc0'; g.fillText(sub, 512, 205); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// A sign that reads correctly from both sides (no mirrored text from behind).
function sign(w, h, material) {
  const g = new THREE.Group();
  const front = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
  const back = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
  back.rotation.y = Math.PI;
  back.position.z = -0.05;
  g.add(front, back);
  return g;
}

function lights(scene) {
  const hemi = new THREE.HemisphereLight(0xffe0c0, 0x8a5a38, 0.9);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffcf98, 3.0);
  sun.position.set(-300, 220, -380);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -60; sc.right = 60; sc.top = 60; sc.bottom = -60; sc.near = 10; sc.far = 900;
  sun.shadow.bias = -0.0008;
  scene.add(sun);
  scene.add(sun.target);
  return { hemi, sun };
}

// Scatter instanced props, keeping clear of the road.
function scatter(scene, geo, material, count, place, rand) {
  const inst = new THREE.InstancedMesh(geo, material, count);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler();
  let n = 0;
  for (let k = 0; k < count * 4 && n < count; k++) {
    const r = place(rand);
    if (!r) continue;
    p.set(r.x, r.y, r.z);
    e.set(r.rx || 0, r.ry || 0, r.rz || 0);
    q.setFromEuler(e);
    s.set(r.sx, r.sy, r.sz);
    m.compose(p, q, s);
    inst.setMatrixAt(n++, m);
  }
  inst.count = n;
  inst.castShadow = false;
  inst.receiveShadow = true;
  scene.add(inst);
  return inst;
}

function distToTrack(track, x, z) {
  let best = Infinity;
  const pts = track.pts;
  for (let i = 0; i < pts.length; i += 3) {
    const d = (pts[i].x - x) ** 2 + (pts[i].z - z) ** 2;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

export function buildRaceWorld(scene, trackId) {
  const track = buildTrack(trackId);
  const rand = rng(track.def.seed * 13 + 1);
  scene.background = new THREE.Color(0xd9a070);
  scene.fog = new THREE.FogExp2(0xd99a68, 0.0014);
  const sky = skyDome();
  scene.add(sky);
  const L = lights(scene);
  const { pts, N, halfWidth: hw } = track;
  // terrain: a height field that hugs the road and rolls away into the desert
  // (or, in the canyon, climbs into cliffs right beside the barrier)
  const canyon = track.id === 'rustgut';
  let sumY = 0;
  for (const p of pts) sumY += p.y;
  const baseY = sumY / N - 3;
  const nearest = (x, z) => {
    let best = Infinity, bi = 0;
    for (let i = 0; i < N; i += 2) {
      const d = (pts[i].x - x) ** 2 + (pts[i].z - z) ** 2;
      if (d < best) { best = d; bi = i; }
    }
    for (let k = -2; k <= 2; k++) {
      const i = (bi + k + N) % N, d = (pts[i].x - x) ** 2 + (pts[i].z - z) ** 2;
      if (d < best) { best = d; bi = (bi + k + N) % N; }
    }
    return [Math.sqrt(best), pts[bi]];
  };
  const dunes = (x, z) => Math.sin(x * 0.011) * Math.cos(z * 0.013) * 5 + Math.sin(x * 0.031 + z * 0.023) * 2 + Math.sin(z * 0.05 - x * 0.02) * 0.8;
  const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  // coarse: for the 10 m terrain grid, which has to stay flat a full cell past
  // the road edge or it would poke up through the tarmac
  const heightAt = (x, z, coarse = false) => {
    const [d, p] = nearest(x, z);
    const road = p.y - 0.4;
    if (canyon) {
      const cliff = p.y + 16 + dunes(x, z) * 2.2 + Math.abs(Math.sin(x * 0.07) * Math.cos(z * 0.05)) * 8;
      return road + (cliff - road) * smooth(hw + (coarse ? 15 : 1.2), hw + (coarse ? 27 : 13), d);
    }
    const far = baseY + dunes(x, z);
    return road + (far - road) * smooth(hw + 14, hw + 75, d);
  };
  const TS = 2400, SEG = 240;
  const tg = new THREE.PlaneGeometry(TS, TS, SEG, SEG);
  tg.rotateX(-Math.PI / 2);
  const tp = tg.attributes.position;
  const tcol = new Float32Array(tp.count * 3);
  const sand = new THREE.Color(0xe0b080), rock = new THREE.Color(0xa86a42), dark = new THREE.Color(0xc89868);
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i), z = tp.getZ(i);
    const h = heightAt(x, z, true);
    tp.setY(i, h);
    const c = canyon ? rock.clone().lerp(sand, Math.max(0, Math.min(1, (h - baseY) / -20 + 0.3))) : sand.clone().lerp(dark, (Math.sin(x * 0.05) * Math.cos(z * 0.04) + 1) * 0.3);
    tcol[i * 3] = c.r; tcol[i * 3 + 1] = c.g; tcol[i * 3 + 2] = c.b;
  }
  tg.setAttribute('color', new THREE.BufferAttribute(tcol, 3));
  tg.computeVertexNormals();
  const ground = new THREE.Mesh(tg, (canyon ? rockDetail : sandDetail)(new THREE.MeshStandardMaterial({ roughness: 1, vertexColors: true, flatShading: canyon })));
  ground.receiveShadow = true;
  scene.add(ground);
  // canyon walls: a finer skirt of rock on each side that climbs from the
  // guardrail up to where the terrain grid takes over
  if (canyon) {
    const offs = [0.7, 1.6, 2.6, 4, 5.6, 7.4, 9.6, 12.5, 17, 24, 30], wp = [], wi = [], wc = [], M = offs.length;
    const jag = (a, b) => { const n = Math.sin(a * 12.99 + b * 78.2) * 43758.5; return n - Math.floor(n); };
    for (let side = -1; side <= 1; side += 2) {
      const base = wp.length / 3;
      for (let i = 0; i <= N; i++) for (let k = 0; k < M; k++) {
        const p = pts[i % N], j = jag(i % N, k * side);
        const o = hw + offs[k] + (k && k < M - 1 ? (j - 0.5) * 1.3 : 0);
        const x = p.x + p.rx * o * side, z = p.z + p.rz * o * side;
        const y = k === 0 ? p.y - 0.5 : k === M - 1 ? heightAt(x, z, true) - 1.5 : heightAt(x, z) + (j - 0.4) * 1.4;
        wp.push(x, y, z);
        const c = rock.clone().lerp(sand, k < 2 ? 0.6 : j * 0.25); wc.push(c.r, c.g, c.b);
        if (i < N && k < M - 1) { const a = base + i * M + k, b = a + M; side > 0 ? wi.push(a, b, a + 1, b, b + 1, a + 1) : wi.push(a, a + 1, b, b, a + 1, b + 1); }
      }
    }
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3));
    wg.setAttribute('color', new THREE.Float32BufferAttribute(wc, 3));
    wg.setIndex(wi); wg.computeVertexNormals();
    const wall = new THREE.Mesh(wg, rockDetail(new THREE.MeshStandardMaterial({ roughness: 1, vertexColors: true, flatShading: true, side: THREE.DoubleSide })));
    wall.receiveShadow = true; wall.castShadow = true;
    scene.add(wall);
  }
  // beyond the height field: a flat apron out to the horizon
  const apron = new THREE.Mesh(new THREE.RingGeometry(TS * 0.69, 6000, 48, 1), new THREE.MeshStandardMaterial({ color: 0xd8a878, roughness: 1 }));
  apron.rotation.x = -Math.PI / 2;
  apron.position.y = baseY - 1;
  scene.add(apron);
  const groundY = baseY;

  // road ribbon (with ramps folded into the surface)
  const pos = [], uv = [], idx = [];
  const sh = hw + 1.5; // drawn half width incl. shoulder
  for (let i = 0; i <= N; i++) {
    const p = pts[i % N];
    const y = p.y + p.ramp * RAMP_HEIGHT + 0.02;
    pos.push(p.x - p.rx * sh, y, p.z - p.rz * sh, p.x + p.rx * sh, y, p.z + p.rz * sh);
    const v = (i * STEP) / 40;
    uv.push(0, v, 1, v);
    if (i < N) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const rg = new THREE.BufferGeometry();
  rg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  rg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  rg.setIndex(idx);
  rg.computeVertexNormals();
  const road = new THREE.Mesh(rg, sandSnakes(new THREE.MeshStandardMaterial({ map: roadTexture(), roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -2 })));
  road.receiveShadow = true;
  scene.add(road);

  // guardrails where the physics walls are: a rusty rail on posts
  const railMat = new THREE.MeshStandardMaterial({ map: railTexture(), roughness: 0.6, metalness: 0.6, side: THREE.DoubleSide });
  const postGeo = new THREE.BoxGeometry(0.18, 1.1, 0.18);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x4a3a2c, roughness: 0.8, metalness: 0.4 });
  const posts = new THREE.InstancedMesh(postGeo, postMat, Math.ceil(N / 1) * 2);
  const m4 = new THREE.Matrix4();
  let pc = 0;
  for (let side = -1; side <= 1; side += 2) {
    const rp = [], ri = [], ru = [];
    const off = hw + 0.35;
    for (let i = 0; i <= N; i++) {
      const p = pts[i % N];
      const bx = p.x + p.rx * off * side, bz = p.z + p.rz * off * side;
      const y = p.y + p.ramp * RAMP_HEIGHT * 0;
      rp.push(bx, y + 0.45, bz, bx, y + 1.0, bz);
      ru.push(i * 0.5, 0, i * 0.5, 1);
      if (i < N) { const a = i * 2; ri.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      if (i < N && i % 1 === 0) {
        m4.makeTranslation(p.x + p.rx * (off + 0.15) * side, y + 0.5, p.z + p.rz * (off + 0.15) * side);
        posts.setMatrixAt(pc++, m4);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(ru, 2));
    g.setIndex(ri);
    g.computeVertexNormals();
    const rail = new THREE.Mesh(g, railMat);
    rail.castShadow = true;
    scene.add(rail);
  }
  posts.count = pc;
  scene.add(posts);

  // ramps: rusty plate wedges with warning chevrons
  const rampMat = new THREE.MeshStandardMaterial({ map: rampTexture(), roughness: 0.7, metalness: 0.4 });
  for (const r of track.ramps) {
    const p = pts[(r.i1 - 1) % N];
    const lip = new THREE.Mesh(new THREE.BoxGeometry(hw * 2, RAMP_HEIGHT, 0.6), rampMat);
    lip.position.set(p.x, p.y + RAMP_HEIGHT / 2, p.z);
    lip.rotation.y = p.h;
    lip.castShadow = true;
    scene.add(lip);
  }

  // start/finish gantry
  {
    const p = pts[0];
    const g = new THREE.Group();
    const poleM = new THREE.MeshStandardMaterial({ color: 0x5a4a3a, metalness: 0.6, roughness: 0.6 });
    for (const s of [-1, 1]) {
      const pole = new THREE.Mesh(new THREE.BoxGeometry(0.8, 11, 0.8), poleM);
      pole.position.set(s * (hw + 1.2), 5.5, 0);
      pole.castShadow = true;
      g.add(pole);
    }
    const banner = sign(hw * 2 + 3, 4, new THREE.MeshBasicMaterial({ map: bannerTexture(GAME_NAME.toUpperCase(), 'KRAK 66.6  -  THE ONLY STATION LEFT') }));
    banner.position.set(0, 9, 0);
    g.add(banner);
    // chequer on the road, made of rust and bone
    const cq = document.createElement('canvas'); cq.width = 256; cq.height = 32;
    const cg = cq.getContext('2d');
    for (let x = 0; x < 16; x++) for (let y = 0; y < 2; y++) { cg.fillStyle = (x + y) % 2 ? '#e8dcc0' : '#3a2416'; cg.fillRect(x * 16, y * 16, 16, 16); }
    const line = new THREE.Mesh(new THREE.PlaneGeometry(hw * 2, 2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cq) }));
    line.rotation.x = -Math.PI / 2;
    line.position.y = 0.04;
    g.add(line);
    g.position.set(p.x, p.y, p.z);
    g.rotation.y = p.h;
    scene.add(g);
  }

  // scenery
  const rockMat = rockDetail(new THREE.MeshStandardMaterial({ color: 0xa0603a, roughness: 1, flatShading: true }));
  const far = (lo, max) => (rnd) => {
    const min = canyon ? Math.max(lo, hw + 36) : lo; // clear of the canyon walls
    for (let k = 0; k < 6; k++) {
      const a = rnd() * Math.PI * 2, r = 200 + rnd() * 1800;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const d = distToTrack(track, x, z);
      if (d > min && d < max) return { x, z, d };
    }
    return null;
  };
  // mesas
  const mesaGeo = mesaGeometry();
  scatter(scene, mesaGeo, rockMat, 70, (rnd) => {
    const p = far(120, 2200)(rnd); if (!p) return null;
    const w = 30 + rnd() * 90, h = 25 + rnd() * 90;
    if (p.d < w * 1.9 + hw + 12) return null; // never swallow the road
    return { x: p.x, y: heightAt(p.x, p.z) + h / 2 - 2, z: p.z, sx: w, sy: h, sz: w * (0.6 + rnd() * 0.8), ry: rnd() * 6 };
  }, rand);
  // stand things on the terrain mesh as drawn, not on the exact height formula
  const gridAt = (x, z) => {
    const u = (x + TS / 2) / TS * SEG, v = (z + TS / 2) / TS * SEG, i = Math.floor(u), j = Math.floor(v);
    if (i < 0 || j < 0 || i >= SEG || j >= SEG) return baseY - 1;
    const f = u - i, g = v - j, H = (a, b) => tp.getY(b * (SEG + 1) + a);
    return (H(i, j) * (1 - f) + H(i + 1, j) * f) * (1 - g) + (H(i, j + 1) * (1 - f) + H(i + 1, j + 1) * f) * g;
  };
  const standAt = (p) => gridAt(p.x, p.z);
  // boulders
  const boulderGeo = boulderGeometry();
  scatter(scene, boulderGeo, rockMat, 300, (rnd) => {
    const p = far(hw + 8, 300)(rnd); if (!p) return null;
    const s = 1 + rnd() * 5;
    return { x: p.x, y: standAt(p) + s * 0.3, z: p.z, sx: s, sy: s * (0.6 + rnd() * 0.6), sz: s, ry: rnd() * 6, rx: rnd() };
  }, rand);
  // cactus
  const spineGeo = cactusGeometry();
  const spineMat = new THREE.MeshStandardMaterial({ color: 0x5f6b3c, roughness: 1 });
  scatter(scene, spineGeo, spineMat, 260, (rnd) => {
    const p = far(hw + 6, 400)(rnd); if (!p) return null;
    const h = 2 + rnd() * 5;
    return { x: p.x, y: standAt(p) + h / 2 - 0.2, z: p.z, sx: h * 0.32, sy: h, sz: h * 0.32, ry: rnd() * 6, rz: (rnd() - 0.5) * 0.12 };
  }, rand);
  // rusted car husks (generic boxes, half-buried)
  const huskGeo = new THREE.BoxGeometry(2, 1.2, 4.5);
  const huskMat = new THREE.MeshStandardMaterial({ color: 0x6a3a1e, roughness: 1, metalness: 0.3 });
  scatter(scene, huskGeo, huskMat, 120, (rnd) => {
    const p = far(hw + 6, 220)(rnd); if (!p) return null;
    return { x: p.x, y: standAt(p) + 0.2, z: p.z, sx: 1, sy: 1, sz: 1, ry: rnd() * 6, rz: (rnd() - 0.5) * 0.8, rx: (rnd() - 0.5) * 0.4 };
  }, rand);
  // pylons of a dead power line
  const pyl = new THREE.MeshStandardMaterial({ color: 0x3a3530, metalness: 0.6, roughness: 0.6 });
  for (let k = 0; k < 18; k++) {
    const a = k / 18 * Math.PI * 2;
    const R = track.def.radius * 1.6;
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 1.2, 28, 4), pyl);
    const py = heightAt(Math.cos(a) * R, Math.sin(a) * R);
    m.position.set(Math.cos(a) * R, py + 14, Math.sin(a) * R);
    m.rotation.z = (rand() - 0.5) * 0.25;
    scene.add(m);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(10, 0.5, 0.5), pyl);
    arm.position.set(m.position.x, py + 26, m.position.z);
    arm.rotation.y = -a;
    scene.add(arm);
  }
  // roadside billboards for fake wasteland brands
  const ads = [['GUZZLE-O', 'FUEL THAT FIGHTS BACK'], ['KRAK 66.6', 'STATIC SALLY - DRIVETIME'], ['BOLT BARN', 'PARTS - NO QUESTIONS'], ['SCRAPYARD', 'WE BUY WRECKS']];
  for (let k = 0; k < 8; k++) {
    const i = Math.floor((k + 0.5) / 8 * N);
    const p = pts[i];
    const side = k % 2 ? 1 : -1;
    const [a, b] = ads[k % ads.length];
    const bb = new THREE.Group();
    const board = sign(16, 4, new THREE.MeshStandardMaterial({ map: bannerTexture(a, b, '#1e1410', k % 2 ? '#ff8a3a' : '#b8ff3a'), roughness: 0.8 }));
    board.position.y = 8;
    bb.add(board);
    for (const s of [-1, 1]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.4, 8, 0.4), pyl); leg.position.set(s * 6, 4, 0); bb.add(leg); }
    const bx = p.x + p.rx * (hw + 14) * side, bz = p.z + p.rz * (hw + 14) * side;
    bb.position.set(bx, heightAt(bx, bz) - 0.5, bz);
    // face the drivers coming towards it, angled in toward the road
    bb.rotation.y = Math.atan2(-p.tx - p.rx * side * 0.6, -p.tz - p.rz * side * 0.6);
    scene.add(bb);
  }

  return { track, sky, lights: L, groundY, heightAt, kind: 'race' };
}

// Weathered butte: a drum of rock, notched, terraced and slumped at the foot.
function mesaGeometry() {
  const g = new THREE.CylinderGeometry(1, 1.02, 1, 30, 9), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = Math.hypot(x, z);
    if (r < 0.01) continue;
    const a = Math.atan2(z, x), t = 0.5 - y;
    let k = 1 + 0.10 * Math.sin(a * 3 + 1) + 0.07 * Math.sin(a * 7 + 2) + 0.05 * Math.sin(a * 13 + y * 5) - 0.09 * Math.max(0, Math.sin(a * 5 + 0.5)) ** 6;
    k *= 0.86 + 0.10 * (Math.floor(t * 4) / 4) + Math.max(0, t - 0.62) ** 1.5 * 1.9;
    p.setXYZ(i, x * k, y + (t < 0.01 ? 0.03 * Math.sin(a * 4) : 0), z * k);
  }
  return g;
}
function cactusGeometry() {
  const parts = [], tube = (r, h, x, y) => { parts.push(new THREE.CylinderGeometry(r, r * 1.08, h, 8).translate(x, y, 0), new THREE.SphereGeometry(r, 8, 5, 0, 7, 0, 1.6).scale(1, 0.35, 1).translate(x, y + h / 2, 0)); };
  tube(0.28, 1, 0, 0);
  for (const [s, y, h] of [[1, 0.06, 0.34], [-1, -0.08, 0.42]]) { parts.push(new THREE.CylinderGeometry(0.17, 0.17, 0.62, 7).rotateZ(Math.PI / 2).scale(1, 0.34, 1).translate(s * 0.45, y, 0)); tube(0.17, h, s * 0.78, y + h / 2 - 0.04); }
  return mergeGeometries(parts);
}
function boulderGeometry() {
  const g = new THREE.IcosahedronGeometry(1, 2), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 0.84 + 0.17 * Math.sin(x * 3.1 + 1) * Math.cos(z * 2.7) + 0.10 * Math.sin(y * 6.3 + x * 4) + 0.05 * Math.sin(z * 11 + y * 7);
    p.setXYZ(i, x * k, y * k * 0.85, z * k);
  }
  return g;
}

function railTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 32;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, 32);
  grd.addColorStop(0, '#8a8478'); grd.addColorStop(0.3, '#b8b0a0'); grd.addColorStop(0.5, '#6a645a'); grd.addColorStop(0.7, '#a8a090'); grd.addColorStop(1, '#5a544a');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 32);
  for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(${120 + Math.random() * 60},${50 + Math.random() * 30},20,${Math.random() * 0.6})`; g.fillRect(Math.random() * 128, Math.random() * 32, 2 + Math.random() * 6, 1 + Math.random() * 3); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function rampTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#5a3a22'; g.fillRect(0, 0, 256, 64);
  for (let x = -64; x < 256; x += 32) {
    g.fillStyle = '#d8a020';
    g.beginPath(); g.moveTo(x, 64); g.lineTo(x + 16, 64); g.lineTo(x + 48, 0); g.lineTo(x + 32, 0); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ------------------------------------------------------------- Salvage yard
export function buildYardWorld(scene, yard) {
  scene.background = new THREE.Color(0xd9a070);
  scene.fog = new THREE.FogExp2(0xd99a68, 0.002);
  const sky = skyDome();
  scene.add(sky);
  const L = lights(scene);
  const rand = rng(yard.seed * 7 + 3);
  // subdivided: two giant triangles lose enough depth precision to hide the road
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000, 60, 60), sandDetail(new THREE.MeshStandardMaterial({ roughness: 1, color: 0xd8a878 })));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.06;
  ground.receiveShadow = true;
  scene.add(ground);
  const rt = roadTexture();
  const mkRoad = (len, x, z, rotY) => {
    const t = rt.clone(); t.needsUpdate = true; t.repeat.set(1, len / 40);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(25, len), sandSnakes(new THREE.MeshStandardMaterial({ map: t, roughness: 0.92 })));
    m.rotation.x = -Math.PI / 2; m.rotation.z = rotY;
    m.position.set(x, 0.01, z);
    m.receiveShadow = true;
    scene.add(m);
  };
  mkRoad(760, 0, -100, 0);        // main road along z
  mkRoad(560, 0, 0.02, Math.PI / 2); // cross road along x
  // ramp
  if (yard.ramp) {
    const rampMat = new THREE.MeshStandardMaterial({ map: rampTexture(), roughness: 0.7, metalness: 0.4 });
    const len = 24;
    const g = new THREE.BufferGeometry();
    const w = 12, H = RAMP_HEIGHT, z0 = -70 - len, z1 = -70;
    const v = [-w, 0, z0, w, 0, z0, -w, H, z1, w, H, z1, -w, 0, z1, w, 0, z1];
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.setIndex([0, 2, 1, 1, 2, 3, 2, 4, 3, 3, 4, 5, 0, 4, 2, 1, 3, 5]);
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1, 0, 1, 1, 1], 2));
    g.computeVertexNormals();
    const ramp = new THREE.Mesh(g, rampMat);
    ramp.castShadow = true;
    scene.add(ramp);
  }
  // shacks, water tower, fuel tanks around the corners
  const shackMat = new THREE.MeshStandardMaterial({ color: 0x7a6248, roughness: 1, flatShading: true });
  const tinMat = new THREE.MeshStandardMaterial({ color: 0x8a8070, roughness: 0.6, metalness: 0.6 });
  for (let k = 0; k < 26; k++) {
    const qx = rand() < 0.5 ? -1 : 1, qz = rand() < 0.5 ? -1 : 1;
    const x = qx * (24 + rand() * 120), z = qz * (24 + rand() * 120);
    const s = 5 + rand() * 9;
    const m = new THREE.Mesh(new THREE.BoxGeometry(s, s * 0.6, s * (0.7 + rand() * 0.6)), shackMat);
    m.position.set(x, s * 0.3, z); m.rotation.y = rand() * 0.4;
    m.castShadow = true; m.receiveShadow = true;
    scene.add(m);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(s * 1.1, 0.3, s * 1.1), tinMat);
    roof.position.set(x, s * 0.6 + 0.1, z); roof.rotation.set(0.08, m.rotation.y, 0.05);
    scene.add(roof);
  }
  {
    const tw = new THREE.Group();
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 18, 5), tinMat); leg.position.set(a * 3, 9, b * 3); tw.add(leg); }
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(5, 5, 6, 12), new THREE.MeshStandardMaterial({ color: 0x9a5a30, roughness: 0.9 }));
    tank.position.y = 21; tw.add(tank);
    const label = sign(9, 2.2, new THREE.MeshBasicMaterial({ map: bannerTexture('SALVAGE', yard.name.toUpperCase()) }));
    label.position.set(0, 21, 5.05); tw.add(label);
    tw.position.set(-40, 0, 45);
    tw.traverse(o => { o.castShadow = true; });
    scene.add(tw);
  }
  // multiplier tokens
  const pickups = [];
  for (const [k, [x, z]] of [[2, yard.x2], [4, yard.x4]]) {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.35, 8, 24), new THREE.MeshBasicMaterial({ color: k === 2 ? 0xb8ff3a : 0xff7a2a }));
    const c = document.createElement('canvas'); c.width = 128; c.height = 128;
    const cg = c.getContext('2d'); cg.fillStyle = k === 2 ? '#b8ff3a' : '#ff7a2a'; cg.font = 'bold 80px Impact, sans-serif'; cg.textAlign = 'center'; cg.textBaseline = 'middle'; cg.fillText('x' + k, 64, 68);
    const label = sign(3, 3, new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true }));
    g.add(ring, label);
    g.position.set(x, 3, z);
    scene.add(g);
    pickups.push(g);
  }
  // a fence line far out
  const fenceMat = new THREE.MeshStandardMaterial({ color: 0x4a3a2a, roughness: 1 });
  for (let x = -260; x <= 260; x += 20) for (const z of [-470, 280]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.3, 3, 0.3), fenceMat); p.position.set(x, 1.5, z); scene.add(p); }
  for (let z = -470; z <= 280; z += 20) for (const x of [-260, 260]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.3, 3, 0.3), fenceMat); p.position.set(x, 1.5, z); scene.add(p); }
  const rockMat = rockDetail(new THREE.MeshStandardMaterial({ color: 0xa0603a, roughness: 1, flatShading: true }));
  scatter(scene, mesaGeometry(), rockMat, 30, (rnd) => {
    const a = rnd() * Math.PI * 2, r = 500 + rnd() * 900;
    const w = 40 + rnd() * 80, h = 30 + rnd() * 80;
    return { x: Math.cos(a) * r, y: h / 2 - 2, z: Math.sin(a) * r, sx: w, sy: h, sz: w, ry: rnd() * 6 };
  }, rand);
  return { sky, lights: L, groundY: 0, kind: 'yard', pickups };
}
