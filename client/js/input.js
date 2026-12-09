// Keyboard, gamepad and touch input folded into the shared key bitmask.
import { KEY } from '/shared/physics.js';

const MAP = {
  KeyW: KEY.UP, ArrowUp: KEY.UP,
  KeyS: KEY.DOWN, ArrowDown: KEY.DOWN,
  KeyA: KEY.LEFT, ArrowLeft: KEY.LEFT,
  KeyD: KEY.RIGHT, ArrowRight: KEY.RIGHT,
  Space: KEY.BOOST, ShiftLeft: KEY.BOOST, ShiftRight: KEY.BOOST,
  KeyE: KEY.ACTION, Enter: KEY.ACTION,
};

export class Input {
  constructor() {
    this.held = 0;
    this.touch = 0;
    this.onKey = null;
    addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
      const b = MAP[e.code];
      if (b) { this.held |= b; e.preventDefault(); }
      if (!e.repeat && this.onKey) this.onKey(e.code);
    });
    addEventListener('keyup', (e) => { const b = MAP[e.code]; if (b) this.held &= ~b; });
    addEventListener('blur', () => { this.held = 0; });
  }

  bindTouch(root) {
    for (const el of root.querySelectorAll('[data-key]')) {
      const bit = KEY[el.dataset.key];
      const on = (e) => { e.preventDefault(); this.touch |= bit; el.classList.add('on'); };
      const off = (e) => { e.preventDefault(); this.touch &= ~bit; el.classList.remove('on'); };
      el.addEventListener('touchstart', on, { passive: false });
      el.addEventListener('touchend', off, { passive: false });
      el.addEventListener('touchcancel', off, { passive: false });
    }
  }

  keys() {
    let k = this.held | this.touch;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (!p) continue;
      const ax = p.axes[0] || 0;
      if (ax < -0.25) k |= KEY.LEFT;
      if (ax > 0.25) k |= KEY.RIGHT;
      const bt = (i) => p.buttons[i] && (p.buttons[i].pressed || p.buttons[i].value > 0.3);
      if (bt(7) || bt(12)) k |= KEY.UP;      // right trigger / d-pad up
      if (bt(6) || bt(13)) k |= KEY.DOWN;    // left trigger / d-pad down
      if (bt(14)) k |= KEY.LEFT;
      if (bt(15)) k |= KEY.RIGHT;
      if (bt(0) || bt(5)) k |= KEY.BOOST;    // A / right bumper
      if (bt(1) || bt(2)) k |= KEY.ACTION;   // B / X
    }
    return k;
  }
}
