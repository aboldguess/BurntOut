// Quality presets and the post-processing chain: bloom for boost flames,
// explosions and the sun, then a warm wasteland grade with a vignette.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export const QUALITY = {
  low: { name: 'Low', pixelRatio: 1, shadows: false, shadowMap: 1024, bloom: false, grade: false, particles: 0.5, skids: 300, scenery: 0.5 },
  medium: { name: 'Medium', pixelRatio: 1.25, shadows: true, shadowMap: 1024, bloom: true, grade: true, particles: 0.8, skids: 800, scenery: 0.8 },
  high: { name: 'High', pixelRatio: 2, shadows: true, shadowMap: 2048, bloom: true, grade: true, particles: 1, skids: 1600, scenery: 1 },
};

export function defaultQuality() {
  const saved = localStorage.getItem('dust.quality');
  if (QUALITY[saved]) return saved;
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || ('ontouchstart' in window && innerWidth < 1100);
  return mobile ? 'low' : 'high';
}

const GradeShader = {
  uniforms: { tDiffuse: { value: null }, storm: { value: 0 }, boost: { value: 0 }, slow: { value: 0 }, time: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float storm, boost, slow, time; varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 uv = vUv;
      vec2 c = uv - 0.5;
      // boost: a touch of radial stretch toward the edges
      uv -= c * boost * 0.012 * dot(c, c) * 4.0;
      vec3 col = texture2D(tDiffuse, uv).rgb;
      // warm, dusty grade: lift shadows toward brown, push highlights to amber
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(col, col * vec3(1.06, 0.98, 0.88), 0.6);
      col += vec3(0.035, 0.02, 0.0) * (1.0 - l);
      col = mix(col, vec3(l) * vec3(1.05, 0.95, 0.8), storm * 0.35 + slow * 0.5);
      // vignette, heavier when boosting or in slow motion
      float v = smoothstep(0.85, 0.25, length(c) * (1.0 + boost * 0.25 + slow * 0.3));
      col *= mix(0.55, 1.0, v);
      // fine film grain so flat colours don't band
      col += (hash(vUv * 731.0 + time) - 0.5) * 0.025;
      gl_FragColor = vec4(col, 1.0);
    }`,
};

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
      this.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.55, 0.5, 0.82);
      c.addPass(this.bloom);
    }
    c.addPass(new OutputPass());
    if (q.grade) { this.grade = new ShaderPass(GradeShader); c.addPass(this.grade); }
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
    }
    this.composer.render();
  }

  resize() {
    this.renderer.setSize(innerWidth, innerHeight);
    if (this.composer) this.composer.setSize(innerWidth, innerHeight);
  }
}
