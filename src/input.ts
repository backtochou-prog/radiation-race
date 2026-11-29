import { Controls } from './racer';

export class Input {
  keys = new Set<string>();
  touch = { left: false, right: false, brake: false, boost: false, special: false, active: false };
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
      const k = el.dataset.touch as keyof typeof this.touch;
      const set = (v: boolean) => (e: Event) => { e.preventDefault(); (this.touch[k] as boolean) = v; this.touch.active = true; el.classList.toggle('on', v); };
      el.addEventListener('pointerdown', set(true)); el.addEventListener('pointerup', set(false)); el.addEventListener('pointerleave', set(false)); el.addEventListener('pointercancel', set(false));
    });
  }
  read(c: Controls) {
    const k = this.keys; const t = this.touch;
    const up = k.has('KeyW') || k.has('ArrowUp'); const down = k.has('KeyS') || k.has('ArrowDown') || t.brake;
    const left = k.has('KeyA') || k.has('ArrowLeft') || t.left; const right = k.has('KeyD') || k.has('ArrowRight') || t.right;
    c.throttle = up || (t.active && !t.brake) ? 1 : 0; c.brake = down ? 1 : 0;
    c.steer = (right ? 1 : 0) - (left ? 1 : 0);
    c.boost = k.has('ShiftLeft') || k.has('ShiftRight') || t.boost; c.special = k.has('Space') || t.special;
  }
}
