// All sound is synthesised in the browser: engine, crashes, boost, and the
// KRAK 66.6 radio's own procedurally generated garage-punk loops.
export class Audio {
  constructor() {
    this.ctx = null;
    this.musicOn = localStorage.getItem('dr.music') !== '0';
    this.enabled = false;
  }

  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.gain.value = 0.7; this.master.connect(ctx.destination);
    this.sfx = ctx.createGain(); this.sfx.gain.value = 0.9; this.sfx.connect(this.master);
    this.musicBus = ctx.createGain(); this.musicBus.gain.value = this.musicOn ? 0.32 : 0; this.musicBus.connect(this.master);
    // noise buffer
    const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = nb.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noise = nb;
    this.dist = this.makeDist(30);
    this.buildEngine();
    this.buildBoost();
    this.enabled = true;
    this.music = new RadioMusic(ctx, this.musicBus, nb);
    this.music.start();
  }

  makeDist(k) {
    const n = 1024, curve = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = i * 2 / n - 1; curve[i] = (3 + k) * x * 20 * Math.PI / 180 / (Math.PI + k * Math.abs(x)); }
    const ws = this.ctx.createWaveShaper(); ws.curve = curve; ws.oversample = '2x';
    return ws;
  }

  buildEngine() {
    const c = this.ctx;
    const o1 = c.createOscillator(); o1.type = 'sawtooth';
    const o2 = c.createOscillator(); o2.type = 'square';
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; lp.Q.value = 3;
    const g = c.createGain(); g.gain.value = 0;
    const dist = this.makeDist(12);
    const m1 = c.createGain(); m1.gain.value = 0.5;
    const m2 = c.createGain(); m2.gain.value = 0.35;
    o1.connect(m1).connect(dist); o2.connect(m2).connect(dist);
    dist.connect(lp).connect(g).connect(this.sfx);
    o1.start(); o2.start();
    this.eng = { o1, o2, lp, g };
  }

  buildBoost() {
    const c = this.ctx;
    const src = c.createBufferSource(); src.buffer = this.noise; src.loop = true;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.8;
    const g = c.createGain(); g.gain.value = 0;
    src.connect(bp).connect(g).connect(this.sfx);
    src.start();
    this.boost = { bp, g };
  }

  // speed m/s, maxSpeed, boosting flag, on throttle
  engine(speed, max, boosting, throttle, wrecked) {
    if (!this.enabled) return;
    const t = this.ctx.currentTime;
    const gears = 5, span = max / gears;
    const v = Math.max(0, speed);
    const gear = Math.min(gears - 1, Math.floor(v / span));
    const rpm = (v - gear * span) / span; // 0..1 within the gear
    const f = 38 + gear * 7 + rpm * 55 + (boosting ? 10 : 0);
    this.eng.o1.frequency.setTargetAtTime(wrecked ? 30 : f, t, 0.05);
    this.eng.o2.frequency.setTargetAtTime(wrecked ? 15 : f * 0.5, t, 0.05);
    this.eng.lp.frequency.setTargetAtTime(400 + rpm * 1400 + (throttle ? 600 : 0), t, 0.05);
    this.eng.g.gain.setTargetAtTime(wrecked ? 0.02 : 0.09 + (throttle ? 0.07 : 0), t, 0.08);
    this.boost.g.gain.setTargetAtTime(boosting ? 0.22 : 0, t, 0.06);
    this.boost.bp.frequency.setTargetAtTime(700 + v * 18, t, 0.1);
  }

  silenceEngine() {
    if (!this.enabled) return;
    const t = this.ctx.currentTime;
    this.eng.g.gain.setTargetAtTime(0, t, 0.1);
    this.boost.g.gain.setTargetAtTime(0, t, 0.1);
  }

  burst(freq, dur, gain, q = 0.7, type = 'lowpass', sweep = 0) {
    if (!this.enabled) return;
    const c = this.ctx, t = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(40, freq * sweep), t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.sfx);
    src.start(t, Math.random()); src.stop(t + dur + 0.05);
  }

  thump(freq = 70, dur = 0.4, gain = 0.8) {
    if (!this.enabled) return;
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(freq * 2, t); o.frequency.exponentialRampToValueAtTime(freq * 0.4, t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.sfx); o.start(t); o.stop(t + dur);
  }

  crash(big = 1) { this.thump(60, 0.5, 0.9 * big); this.burst(1800, 0.7 * big, 0.6 * big, 0.5, 'lowpass', 0.15); this.burst(4000, 0.25, 0.25, 1, 'highpass'); }
  scrape() { this.burst(2500, 0.25, 0.18, 2, 'bandpass'); }
  bump() { this.thump(90, 0.15, 0.5); this.burst(1200, 0.12, 0.25); }
  boom() { this.thump(45, 1.2, 1.0); this.burst(900, 1.6, 0.8, 0.4, 'lowpass', 0.1); }
  whoosh() { this.burst(600, 0.35, 0.25, 1.5, 'bandpass', 4); }
  ding(f = 880) {
    if (!this.enabled) return;
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
    const g = c.createGain(); g.gain.setValueAtTime(0.18, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    o.connect(g).connect(this.sfx); o.start(t); o.stop(t + 0.4);
  }
  beep(f, d = 0.18) {
    if (!this.enabled) return;
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = 'square'; o.frequency.value = f;
    const g = c.createGain(); g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + d);
    o.connect(g).connect(this.sfx); o.start(t); o.stop(t + d + 0.02);
  }

  toggleMusic() {
    this.musicOn = !this.musicOn;
    localStorage.setItem('dr.music', this.musicOn ? '1' : '0');
    if (this.musicBus) this.musicBus.gain.setTargetAtTime(this.musicOn ? 0.32 : 0, this.ctx.currentTime, 0.2);
    return this.musicOn;
  }

  duck(on) { if (this.musicBus && this.musicOn) this.musicBus.gain.setTargetAtTime(on ? 0.12 : 0.32, this.ctx.currentTime, 0.15); }
}

// Procedural three-chord garage punk. A new "song" every ~50 s: random key,
// tempo and chord loop from a pool of common progressions.
class RadioMusic {
  constructor(ctx, out, noise) {
    this.ctx = ctx; this.out = out; this.noise = noise;
    this.next = 0; this.step = 0;
  }
  start() {
    this.newSong();
    this.next = this.ctx.currentTime + 0.2;
    this.timer = setInterval(() => this.schedule(), 50);
  }
  newSong() {
    const loops = [[0, 5, 7, 5], [0, 7, 9, 5], [0, 3, 5, 3], [0, 5, 3, 7], [0, 10, 5, 7], [0, 0, 5, 7]];
    this.loop = loops[Math.floor(Math.random() * loops.length)];
    this.root = 38 + Math.floor(Math.random() * 7); // MIDI E1..A#1 area
    this.bpm = 150 + Math.floor(Math.random() * 40);
    this.bars = 0;
    this.feel = Math.random() < 0.5 ? 'straight' : 'gallop';
  }
  mtof(m) { return 440 * Math.pow(2, (m - 69) / 12); }
  schedule() {
    const c = this.ctx;
    const s16 = 60 / this.bpm / 4;
    while (this.next < c.currentTime + 0.15) {
      const t = this.next, st = this.step % 16, bar = Math.floor(this.step / 16);
      const chord = this.loop[Math.floor(bar / 2) % this.loop.length];
      const note = this.root + chord;
      if (st % 8 === 0 || (this.feel === 'gallop' && st % 8 === 6)) this.kick(t);
      if (st % 8 === 4) this.snare(t);
      if (st % 2 === 0) this.hat(t, st % 4 === 2 ? 0.05 : 0.03);
      // bass on eighths, chugging power chords on eighths too
      if (st % 2 === 0) this.bass(t, this.mtof(note), s16 * 1.8);
      if (st % 2 === 0) this.guitar(t, note + 12, s16 * (st % 4 === 0 ? 1.9 : 1.2));
      this.next += s16;
      this.step++;
      if (this.step % 16 === 0) { this.bars++; if (this.bars >= 32) { this.newSong(); this.step = 0; this.next += s16 * 8; } }
    }
  }
  kick(t) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.12);
    g.gain.setValueAtTime(0.9, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    o.connect(g).connect(this.out); o.start(t); o.stop(t + 0.22);
  }
  snare(t) {
    const c = this.ctx, s = c.createBufferSource(); s.buffer = this.noise;
    const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 1200;
    const g = c.createGain(); g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    s.connect(f).connect(g).connect(this.out); s.start(t, Math.random()); s.stop(t + 0.2);
  }
  hat(t, v) {
    const c = this.ctx, s = c.createBufferSource(); s.buffer = this.noise;
    const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7000;
    const g = c.createGain(); g.gain.setValueAtTime(v * 4, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    s.connect(f).connect(g).connect(this.out); s.start(t, Math.random()); s.stop(t + 0.06);
  }
  bass(t, f, d) {
    const c = this.ctx, o = c.createOscillator(), lp = c.createBiquadFilter(), g = c.createGain();
    o.type = 'sawtooth'; o.frequency.value = f;
    lp.type = 'lowpass'; lp.frequency.value = 500;
    g.gain.setValueAtTime(0.28, t); g.gain.exponentialRampToValueAtTime(0.001, t + d);
    o.connect(lp).connect(g).connect(this.out); o.start(t); o.stop(t + d);
  }
  guitar(t, m, d) {
    const c = this.ctx;
    if (!this.gdist) {
      const n = 512, curve = new Float32Array(n);
      for (let i = 0; i < n; i++) { const x = i * 2 / n - 1; curve[i] = Math.tanh(x * 6); }
      this.gdist = c.createWaveShaper(); this.gdist.curve = curve;
      this.gtone = c.createBiquadFilter(); this.gtone.type = 'lowpass'; this.gtone.frequency.value = 2400;
      this.gout = c.createGain(); this.gout.gain.value = 0.11;
      this.gdist.connect(this.gtone).connect(this.gout).connect(this.out);
    }
    const g = c.createGain();
    g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.01, t + d);
    for (const iv of [0, 7, 12]) {
      const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = this.mtof(m + iv) * (1 + (Math.random() - 0.5) * 0.004);
      o.connect(g); o.start(t); o.stop(t + d);
    }
    g.connect(this.gdist);
  }
}
