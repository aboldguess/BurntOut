// Thin WebSocket wrapper with reconnect and a ping estimate.
export class Net {
  constructor() {
    this.handlers = {};
    this.rtt = 0;
    this.queue = [];
    this.greet = null; // builds the first message of every connection
    this.connect();
    setInterval(() => this.send({ t: 'ping', c: performance.now() }), 2000);
  }
  connect() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    this.ws = new WebSocket(`${proto}//${location.host}/ws`);
    this.ws.onopen = () => { if (this.greet) this.ws.send(JSON.stringify(this.greet())); for (const m of this.queue) this.ws.send(m); this.queue = []; this.emit('open'); };
    this.ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.t === 'pong') { const r = performance.now() - m.c; this.rtt = this.rtt ? this.rtt * 0.8 + r * 0.2 : r; return; }
      this.emit(m.t, m);
    };
    this.ws.onclose = () => { this.emit('close'); setTimeout(() => this.connect(), 1500); };
  }
  on(t, fn) { (this.handlers[t] ||= []).push(fn); }
  emit(t, m) { for (const fn of this.handlers[t] || []) fn(m); }
  send(m) {
    const s = JSON.stringify(m);
    if (this.ws.readyState === 1) this.ws.send(s);
    else if (m.t !== 'i' && m.t !== 'ping') this.queue.push(s);
  }
}
