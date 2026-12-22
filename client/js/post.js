// Quality presets and the post-processing chain: bloom for boost flames,
// explosions and the sun, then a warm wasteland grade with a vignette.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SUN_DIR } from './haze.js';

export const QUALITY = {
  low: { name: 'Low', pixelRatio: 1, shadows: false, shadowMap: 1024, bloom: false, grade: false, particles: 0.35, skids: 300, wisps: false, shafts: 0, blur: 0, shadowBox: 45 },
  medium: { name: 'Medium', pixelRatio: 1.25, shadows: true, shadowMap: 1024, bloom: true, grade: true, particles: 0.65, skids: 800, wisps: true, shafts: 0, blur: 5, shadowBox: 50 },
  high: { name: 'High', pixelRatio: 2, shadows: true, shadowMap: 2048, bloom: true, grade: true, particles: 1, skids: 1600, wisps: true, shafts: 20, blur: 9, shadowBox: 60 },
};

export function defaultQuality() {
  const saved = localStorage.getItem('dust.quality');
  if (QUALITY[saved]) return saved;
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || ('ontouchstart' in window && innerWidth < 1100);
  return mobile ? 'low' : 'high';
}

// Final pass: sun shafts, blast shockwaves that bend the picture, radial blur
// when burning Juice, then the warm dusty grade.
const gradeShader = (q) => ({
  defines: { SHAFTS: q.shafts, BLUR: q.blur },
  uniforms: { tDiffuse: { value: null }, storm: { value: 0 }, boost: { value: 0 }, slow: { value: 0 }, time: { value: 0 }, aspect: { value: 1 },
    sun: { value: new THREE.Vector3(0, 0, 0) }, shocks: { value: [0, 1, 2].map(() => new THREE.Vector4(0, 0, 0, 0)) } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float storm, boost, slow, time, aspect; uniform vec3 sun; uniform vec4 shocks[3]; varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 uv = vUv;
      vec2 c = uv - 0.5;
      // shockwaves: xy = centre on screen, z = radius, w = strength
      float split = 0.0;
      for (int i = 0; i < 3; i++) {
        if (shocks[i].w <= 0.0) continue;
        vec2 d = (vUv - shocks[i].xy) * vec2(aspect, 1.0); float r = length(d);
        float ring = exp(-pow((r - shocks[i].z) / 0.05, 2.0)) * shocks[i].w;
        uv -= d / max(r, 0.001) * ring * vec2(1.0 / aspect, 1.0) * 0.05; split += ring;
      }
      uv -= c * boost * 0.012 * dot(c, c) * 4.0;
      vec3 col;
      float jitter = hash(vUv * 517.0 + time);
      #if BLUR > 0
        float amt = boost * smoothstep(0.12, 0.7, length(c)) * 0.075;
        if (amt > 0.001) {
          col = vec3(0.0);
          for (int i = 0; i < BLUR; i++) col += texture2D(tDiffuse, uv - c * amt * (float(i) + jitter) / float(BLUR)).rgb;
          col /= float(BLUR);
        } else col = texture2D(tDiffuse, uv).rgb;
      #else
        col = texture2D(tDiffuse, uv).rgb;
      #endif
      // lens fringing at the edges, and along a shock front
      float fr = (dot(c, c) * (0.003 + boost * 0.006) + split * 0.01);
      col.r = mix(col.r, texture2D(tDiffuse, uv + c * fr).r, 0.7);
      col.b = mix(col.b, texture2D(tDiffuse, uv - c * fr).b, 0.7);
      #if SHAFTS > 0
        if (sun.z > 0.01) {
          vec2 st = (sun.xy - vUv) / float(SHAFTS) * 0.85; vec2 p = vUv + st * jitter; float light = 0.0, w = 1.0;
          for (int i = 0; i < SHAFTS; i++) { vec3 s = texture2D(tDiffuse, clamp(p, 0.001, 0.999)).rgb; light += smoothstep(0.80, 1.0, dot(s, vec3(0.45, 0.45, 0.1))) * w; w *= 0.945; p += st; }
          light /= float(SHAFTS);
          vec2 sd = (vUv - sun.xy) * vec2(aspect, 1.0);
          col += vec3(1.0, 0.66, 0.34) * light * sun.z * 0.34 * exp(-dot(sd, sd) * 1.1);
        }
      #endif
      // warm, dusty grade: lift shadows toward brown, push highlights to amber
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(col, col * vec3(1.06, 0.98, 0.88), 0.6);
      col = mix(col, smoothstep(0.0, 1.0, col), 0.22);
      col += vec3(0.03, 0.016, 0.004) * (1.0 - l);
      col = mix(col, vec3(l) * vec3(1.05, 0.95, 0.8), storm * 0.35 + slow * 0.5);
      // vignette, heavier when boosting or in slow motion
      float v = smoothstep(0.85, 0.25, length(c) * (1.0 + boost * 0.25 + slow * 0.3));
      col *= mix(0.55, 1.0, v);
      // fine film grain so flat colours don't band
      col += (hash(vUv * 731.0 + time) - 0.5) * 0.025;
      gl_FragColor = vec4(col, 1.0);
    }`,
});
const V = new THREE.Vector3();

export class Post {
  constructor(renderer) {
    this.renderer = renderer;
    this.q = null;
    this.composer = null;
  }

  apply(qKey) {
    const q = QUALITY[qKey] || QUALITY.high;
    this.qKey = qKey;
    this.q = q;
    const r = this.renderer;
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    r.shadowMap.enabled = q.shadows;
    r.setSize(innerWidth, innerHeight);
    this.composer = null; // rebuilt for the next scene/camera
    this.scene = null;
  }

  build(scene, camera) {
    const q = this.q;
    if (!q.bloom && !q.grade) { this.composer = null; this.scene = scene; this.camera = camera; return; }
    const c = new EffectComposer(this.renderer);
    c.setPixelRatio(this.renderer.getPixelRatio());
    c.setSize(innerWidth, innerHeight);
    c.addPass(new RenderPass(scene, camera));
    if (q.bloom) {
      // half-resolution bloom keeps it cheap
      this.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.42, 0.5, 0.95);
      c.addPass(this.bloom);
    }
    c.addPass(new OutputPass());
    if (q.grade) { this.grade = new ShaderPass(gradeShader(q)); c.addPass(this.grade); }
    this.composer = c;
    this.scene = scene;
    this.camera = camera;
  }

  render(scene, camera, fx = {}) {
    if (this.scene !== scene || this.camera !== camera) this.build(scene, camera);
    if (!this.composer) { this.renderer.render(scene, camera); return; }
    if (this.grade) {
      const u = this.grade.uniforms;
      u.storm.value = fx.storm || 0;
      u.boost.value += ((fx.boost || 0) - u.boost.value) * 0.1;
      u.slow.value += ((fx.slow || 0) - u.slow.value) * 0.1;
      u.time.value = (u.time.value + 0.017) % 100;
      u.aspect.value = camera.aspect;
      // where the sun sits on screen, faded out as it leaves the frame
      camera.updateMatrixWorld();
      if (fx.sun === false) u.sun.value.z = 0;
      else {
        V.copy(SUN_DIR).multiplyScalar(1000).add(camera.position).project(camera);
        const off = Math.max(Math.abs(V.x), Math.abs(V.y));
        const facing = SUN_DIR.dot(camera.getWorldDirection(new THREE.Vector3())) > 0;
        u.sun.value.set(V.x * 0.5 + 0.5, V.y * 0.5 + 0.5, facing ? Math.max(0, Math.min(1, (1.9 - off) / 0.9)) * (1 - (fx.storm || 0) * 0.7) : 0);
      }
      for (let i = 0; i < 3; i++) {
        const s = (fx.shocks || [])[(fx.shocks || []).length - 1 - i], out = u.shocks.value[i];
        out.w = 0;
        if (!s) continue;
        V.set(s.x, s.y, s.z);
        const dist = V.distanceTo(camera.position);
        V.project(camera);
        if (V.z > 1 || dist > 160) continue;
        const t = s.t / 0.6;
        out.set(V.x * 0.5 + 0.5, V.y * 0.5 + 0.5, t * s.k * 26 / Math.max(8, dist) , (1 - t) * Math.min(1.4, s.k * 26 / Math.max(10, dist)));
      }
    }
    this.composer.render();
  }

  resize() {
    this.renderer.setSize(innerWidth, innerHeight);
    if (this.composer) this.composer.setSize(innerWidth, innerHeight);
  }
}
