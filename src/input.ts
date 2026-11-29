import { Controls } from './racer';

export class Input {
  keys = new Set<string>();
  touch = { gas: false, brake: false, boost: false, special: false, active: false, steer: 0, pitch: 0 };
  /** mouse flight (pointer lock): accumulated deflection, decays back to centre */
  mouse = { x: 0, y: 0, locked: false };
  onPress: ((code: string) => void) | null = null;
  constructor() {
    addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      if (!e.repeat) this.onPress?.(e.code);
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    document.querySelectorAll<HTMLElement>('[data-touch]').forEach((el) => {
      const k = el.dataset.touch as 'gas' | 'brake' | 'boost' | 'special';
      const set = (v: boolean) => (e: PointerEvent) => { e.preventDefault(); if (v) el.setPointerCapture?.(e.pointerId); this.touch[k] = v; this.touch.active = true; el.classList.toggle('on', v); if (v) navigator.vibrate?.(8); };
      el.addEventListener('pointerdown', set(true)); el.addEventListener('pointerup', set(false)); el.addEventListener('pointercancel', set(false)); el.addEventListener('lostpointercapture', set(false));
    });
    this.bindStick();
    addEventListener('mousemove', (e) => { if (!this.mouse.locked) return; this.mouse.x = Math.max(-1, Math.min(1, this.mouse.x + e.movementX * 0.004)); this.mouse.y = Math.max(-1, Math.min(1, this.mouse.y - e.movementY * 0.004)); });
    document.addEventListener('pointerlockchange', () => { this.mouse.locked = !!document.pointerLockElement; this.mouse.x = this.mouse.y = 0; });
  }
  /** Free-flight controls: W/↑ throttle, S/↓ brake·reverse, A/D/←/→ yaw, R/F (or mouse, or stick Y) pitch, Shift/Space ability. */
  readFlight(dt: number) {
    const k = this.keys, t = this.touch;
    this.mouse.x *= Math.exp(-dt * 2.5); this.mouse.y *= Math.exp(-dt * 2.5);
    const yaw = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0) + t.steer + this.mouse.x;
    const pitch = (k.has('KeyR') ? 1 : 0) - (k.has('KeyF') ? 1 : 0) + t.pitch + this.mouse.y;
    return {
      throttle: k.has('KeyW') || k.has('ArrowUp') || t.gas ? 1 : 0, brake: k.has('KeyS') || k.has('ArrowDown') || t.brake ? 1 : 0,
      yaw: Math.max(-1, Math.min(1, yaw)), pitch: Math.max(-1, Math.min(1, pitch)),
      special: k.has('ShiftLeft') || k.has('ShiftRight') || k.has('Space') || t.special,
    };
  }
  /** Circle-in-circle thumbstick: horizontal deflection = analog steering. */
  private bindStick() {
    const base = document.getElementById('stick'), knob = document.getElementById('knob'); if (!base || !knob) return;
    let id = -1; let cx = 0, cy = 0;
    const move = (e: PointerEvent) => {
      const R = base.clientWidth / 2; let dx = e.clientX - cx, dy = e.clientY - cy; const d = Math.hypot(dx, dy);
      if (d > R) { dx *= R / d; dy *= R / d; }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      const x = dx / R; this.touch.steer = Math.abs(x) < 0.1 ? 0 : Math.sign(x) * ((Math.abs(x) - 0.1) / 0.9);
      const y = -dy / R; this.touch.pitch = Math.abs(y) < 0.15 ? 0 : Math.sign(y) * ((Math.abs(y) - 0.15) / 0.85);
    };
    base.addEventListener('pointerdown', (e) => { e.preventDefault(); id = e.pointerId; base.setPointerCapture(e.pointerId); const r = base.getBoundingClientRect(); cx = r.left + r.width / 2; cy = r.top + r.height / 2; this.touch.active = true; base.classList.add('on'); move(e); });
    base.addEventListener('pointermove', (e) => { if (e.pointerId === id) move(e); });
    const end = (e: PointerEvent) => { if (e.pointerId !== id) return; id = -1; this.touch.steer = 0; this.touch.pitch = 0; knob.style.transform = ''; base.classList.remove('on'); };
    base.addEventListener('pointerup', end); base.addEventListener('pointercancel', end); base.addEventListener('lostpointercapture', end);
  }
  read(c: Controls) {
    const k = this.keys; const t = this.touch;
    const up = k.has('KeyW') || k.has('ArrowUp') || t.gas; const down = k.has('KeyS') || k.has('ArrowDown') || t.brake;
    const left = k.has('KeyA') || k.has('ArrowLeft'); const right = k.has('KeyD') || k.has('ArrowRight');
    c.throttle = up ? 1 : 0; c.brake = down ? 1 : 0;
    c.steer = Math.max(-1, Math.min(1, (right ? 1 : 0) - (left ? 1 : 0) + t.steer));
    c.boost = k.has('ShiftLeft') || k.has('ShiftRight') || t.boost; c.special = k.has('Space') || t.special;
  }
}
