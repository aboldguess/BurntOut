// Particles, explosions and flying debris.
import * as THREE from 'three';

const VS = `attribute float size; attribute vec4 tint; varying vec4 vTint;
void main(){ vTint = tint; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = min(size * (300.0 / -mv.z), 160.0); gl_Position = projectionMatrix * mv; }`;
const FS = `varying vec4 vTint; void main(){ vec2 d = gl_PointCoord - 0.5; float r = length(d); if (r > 0.5) discard; float a = smoothstep(0.5, 0.1, r); gl_FragColor = vec4(vTint.rgb, vTint.a * a); }`;

class Pool {
  constructor(scene, max, additive) {
    this.max = max;
    this.n = 0;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.size0 = new Float32Array(max);
    this.grow = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.col = new Float32Array(max * 4);
    this.size = new Float32Array(max);
    this.tint = new Float32Array(max * 4);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    g.setAttribute('tint', new THREE.BufferAttribute(this.tint, 4));
    this.geo = g;
    const m = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }
  add(x, y, z, vx, vy, vz, life, size, grow, r, g, b, a, drag = 1, grav = 0) {
    let i = this.n;
    if (i >= this.max) {
      // overwrite the oldest-ish particle
      i = Math.floor(Math.random() * this.max);
    } else this.n++;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.life[i] = life; this.maxLife[i] = life; this.size0[i] = size; this.grow[i] = grow; this.drag[i] = drag; this.grav[i] = grav;
    this.col[i * 4] = r; this.col[i * 4 + 1] = g; this.col[i * 4 + 2] = b; this.col[i * 4 + 3] = a;
  }
  update(dt) {
    for (let i = 0; i < this.n; i++) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        // swap-remove
        const j = --this.n;
        if (i !== j) {
          for (let k = 0; k < 3; k++) { this.pos[i * 3 + k] = this.pos[j * 3 + k]; this.vel[i * 3 + k] = this.vel[j * 3 + k]; }
          for (let k = 0; k < 4; k++) this.col[i * 4 + k] = this.col[j * 4 + k];
          this.life[i] = this.life[j]; this.maxLife[i] = this.maxLife[j]; this.size0[i] = this.size0[j]; this.grow[i] = this.grow[j]; this.drag[i] = this.drag[j]; this.grav[i] = this.grav[j];
          i--;
        }
        continue;
      }
      const f = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[i * 3] *= f; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * f - this.grav[i] * dt; this.vel[i * 3 + 2] *= f;
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
    }
    for (let i = 0; i < this.n; i++) {
      const t = 1 - this.life[i] / this.maxLife[i];
      this.size[i] = this.size0[i] + this.grow[i] * t;
      this.tint[i * 4] = this.col[i * 4]; this.tint[i * 4 + 1] = this.col[i * 4 + 1]; this.tint[i * 4 + 2] = this.col[i * 4 + 2];
      this.tint[i * 4 + 3] = this.col[i * 4 + 3] * (1 - t);
    }
    this.geo.setDrawRange(0, this.n);
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.size.needsUpdate = true;
    this.geo.attributes.tint.needsUpdate = true;
  }
}

export class FX {
  constructor(scene, groundAt) {
    this.scene = scene;
    this.groundAt = groundAt;
    this.soft = new Pool(scene, 3000, false);
    this.glow = new Pool(scene, 2000, true);
    this.debris = [];
    this.density = 1;
    this.flashes = [];
    // Pre-made lights and shockwave rings. Adding a light mid-game makes three.js
    // recompile every material, which is what caused the hitch on the first
    // explosion, so the lights always exist and just sit dark until needed.
    this.lights = [];
    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight(0xffa040, 0, 60, 1.5);
      l.position.set(0, -500, 0);
      scene.add(l);
      this.lights.push(l);
    }
    this.rings = [];
    const ringGeo = new THREE.RingGeometry(0.8, 1.2, 32);
    for (let i = 0; i < 8; i++) {
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffd8a0, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2;
      ring.visible = false;
      scene.add(ring);
      this.rings.push(ring);
    }
    this.nextLight = 0; this.nextRing = 0;
    this.stormDust = null;
  }

  dust(x, y, z, vx, vz, amt = 1) {
    if (Math.random() > this.density) return;
    this.soft.add(x + (Math.random() - 0.5), y + 0.3, z + (Math.random() - 0.5), vx * 0.2 + (Math.random() - 0.5) * 3, 1 + Math.random() * 2, vz * 0.2 + (Math.random() - 0.5) * 3,
      0.9 + Math.random() * 0.6, 0.8 * amt, 2.6 * amt, 0.78, 0.6, 0.42, 0.22, 1.2, -0.3);
  }

  sparks(x, y, z, n = 12, vx = 0, vz = 0) {
    n = Math.ceil(n * this.density);
    for (let i = 0; i < n; i++) {
      this.glow.add(x, y + 0.5, z, vx * 0.5 + (Math.random() - 0.5) * 14, Math.random() * 8, vz * 0.5 + (Math.random() - 0.5) * 14, 0.3 + Math.random() * 0.4, 0.35, -0.2, 1, 0.75, 0.3, 1, 0.5, 18);
    }
  }

  boostTrail(x, y, z) {
    this.glow.add(x, y, z, (Math.random() - 0.5) * 2, Math.random() * 2, (Math.random() - 0.5) * 2, 0.25, 0.9, -0.6, 0.7, 1, 0.25, 0.6, 2);
  }

  smoke(x, y, z, dark = 0.25) {
    if (Math.random() > this.density) return;
    this.soft.add(x, y + 0.6, z, (Math.random() - 0.5) * 1.5, 2 + Math.random() * 2, (Math.random() - 0.5) * 1.5, 2 + Math.random(), 1.2, 7, dark, dark * 0.9, dark * 0.8, 0.55, 0.6, -0.5);
  }

  explosion(x, y, z, r = 10) {
    const k = Math.min(3, r / 10);
    for (let i = 0; i < 90 * k; i++) {
      const a = Math.random() * Math.PI * 2, e = Math.random() * 1.2, s = 6 + Math.random() * 16 * k;
      this.glow.add(x, y + 1, z, Math.cos(a) * Math.cos(e) * s, Math.sin(e) * s + 3, Math.sin(a) * Math.cos(e) * s, 0.4 + Math.random() * 0.5, 2.2 * k, 4 * k, 1, 0.55 + Math.random() * 0.3, 0.15, 0.9, 2.2, -1);
    }
    for (let i = 0; i < 50 * k; i++) {
      const a = Math.random() * Math.PI * 2, s = 2 + Math.random() * 7 * k;
      this.soft.add(x, y + 1, z, Math.cos(a) * s, 3 + Math.random() * 6, Math.sin(a) * s, 2.5 + Math.random() * 2, 4 * k, 14 * k, 0.18, 0.15, 0.13, 0.7, 0.8, -0.6);
    }
    this.sparks(x, y, z, 40);
    const flash = this.lights[this.nextLight++ % this.lights.length];
    flash.intensity = 60 * k; flash.distance = 60 * k;
    flash.position.set(x, y + 3, z);
    const ring = this.rings[this.nextRing++ % this.rings.length];
    ring.position.set(x, y + 0.3, z);
    ring.scale.set(1, 1, 1);
    ring.material.opacity = 0.8;
    ring.visible = true;
    this.flashes = this.flashes.filter(f => f.light !== flash && f.ring !== ring);
    this.flashes.push({ light: flash, ring, t: 0, r });
  }

  // a detached car part: tumble, bounce, fade
  launch(mesh, vx, vy, vz) {
    mesh.userData.v = new THREE.Vector3(vx + (Math.random() - 0.5) * 8, vy + 3 + Math.random() * 6, vz + (Math.random() - 0.5) * 8);
    mesh.userData.w = new THREE.Vector3((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12);
    mesh.userData.t = 0;
    this.debris.push(mesh);
  }

  update(dt, cam) {
    this.soft.update(dt);
    this.glow.update(dt);
    for (const d of this.debris) {
      const u = d.userData;
      u.t += dt;
      u.v.y -= 28 * dt;
      d.position.addScaledVector(u.v, dt);
      d.rotation.x += u.w.x * dt; d.rotation.y += u.w.y * dt; d.rotation.z += u.w.z * dt;
      const gy = this.groundAt(d.position.x, d.position.z) + 0.15;
      if (d.position.y < gy) {
        d.position.y = gy;
        u.v.y = Math.abs(u.v.y) * 0.3;
        u.v.x *= 0.6; u.v.z *= 0.6; u.w.multiplyScalar(0.6);
      }
      if (u.t > 7) { d.removeFromParent(); u.dead = true; }
    }
    this.debris = this.debris.filter(d => !d.userData.dead);
    for (const f of this.flashes) {
      f.t += dt;
      f.light.intensity *= Math.max(0, 1 - 4 * dt);
      const s = 1 + f.t * f.r * 3;
      f.ring.scale.set(s, s, s);
      f.ring.material.opacity = Math.max(0, 0.8 - f.t * 1.6);
      if (f.t > 0.8) { f.light.intensity = 0; f.ring.visible = false; f.dead = true; }
    }
    this.flashes = this.flashes.filter(f => !f.dead);
  }

  // blowing sand around the camera during storms
  storm(level, cam, wind) {
    if (level < 0.05) return;
    const n = Math.floor(level * 8);
    for (let i = 0; i < n; i++) {
      const x = cam.position.x + (Math.random() - 0.5) * 60, z = cam.position.z + (Math.random() - 0.5) * 60;
      this.soft.add(x, cam.position.y - 2 + Math.random() * 6, z, wind.x * 6 + (Math.random() - 0.5) * 4, (Math.random() - 0.5), wind.z * 6 + (Math.random() - 0.5) * 4,
        1.5, 2.5, 4, 0.8, 0.62, 0.42, 0.35 * level, 0.1, 0);
    }
  }
}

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
