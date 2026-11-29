import * as THREE from 'three';

export const SECTION_NAMES = ['OUTER ORBITAL RING', 'INDUSTRIAL CORRIDOR', 'BIOSPHERE PASSAGE'];
export const SECTION_BOUNDS = [0.34, 0.66, 1.0];
export const PLANET_RADIUS = 300;

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const industrialWeight = (t: number) => smooth(0.355, 0.39, t) * (1 - smooth(0.61, 0.645, t));

function raw(t: number, out: THREE.Vector3) {
  const th = t * Math.PI * 2;
  const w = industrialWeight(t);
  const r = 640 + 70 * Math.sin(3 * th) + 24 * w * Math.sin(th * 16);
  const y = 110 * Math.sin(2 * th) + 40 * Math.sin(5 * th + 1);
  return out.set(r * Math.cos(th), y, r * Math.sin(th));
}

export interface Obstacle { s: number; u: number; r: number; kind: 'asteroid' | 'pillar' | 'crate' | 'rock' | 'sweeper'; alive: boolean; respawn: number; index: number; amp?: number; freq?: number; phase?: number; }
export interface BoostPad { s: number; u: number; len: number; }
/** Narrow choke points inside the industrial corridor (t fraction, half-length in t). */
export const CHOKES = [0.43, 0.53, 0.6];

/** Seeded RNG so the circuit is identical every race. */
export function rng(seed: number) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; }

export class Track {
  readonly N = 4096;
  length = 0;
  pos: THREE.Vector3[] = []; tan: THREE.Vector3[] = []; right: THREE.Vector3[] = []; up: THREE.Vector3[] = [];
  curv: Float32Array; width: Float32Array;
  obstacles: Obstacle[] = [];
  gates: number[] = [];
  pads: BoostPad[] = [];
  /** race clock used by moving obstacles (set by the game each step) */
  time = 0;
  checkpoints = [0.25, 0.5, 0.75, 1.0];

  constructor() {
    // Dense sample in t, then resample uniformly in arc length.
    const M = 20000; const pts: THREE.Vector3[] = []; const cum = [0];
    for (let i = 0; i <= M; i++) pts.push(raw(i / M, new THREE.Vector3()));
    for (let i = 1; i <= M; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
    this.length = cum[M];
    let j = 0;
    for (let i = 0; i < this.N; i++) {
      const s = (i / this.N) * this.length;
      while (cum[j + 1] < s) j++;
      const f = (s - cum[j]) / (cum[j + 1] - cum[j]);
      this.pos.push(pts[j].clone().lerp(pts[j + 1], f));
    }
    const N = this.N;
    for (let i = 0; i < N; i++) {
      const t = this.pos[(i + 1) % N].clone().sub(this.pos[(i - 1 + N) % N]).normalize();
      const up0 = this.pos[i].clone().normalize();
      const r = new THREE.Vector3().crossVectors(t, up0).normalize();
      const u = new THREE.Vector3().crossVectors(r, t).normalize();
      this.tan.push(t); this.right.push(r); this.up.push(u);
    }
    this.curv = new Float32Array(N); this.width = new Float32Array(N);
    const ds = this.length / N;
    for (let i = 0; i < N; i++) {
      const dT = this.tan[(i + 1) % N].clone().sub(this.tan[(i - 1 + N) % N]).divideScalar(2 * ds);
      this.curv[i] = dT.dot(this.right[i]);
    }
    // smooth curvature
    const c2 = new Float32Array(N);
    for (let i = 0; i < N; i++) { let a = 0; for (let k = -8; k <= 8; k++) a += this.curv[(i + k + N) % N]; c2[i] = a / 17; }
    this.curv = c2;
    for (let i = 0; i < N; i++) {
      const t = i / N; const w = industrialWeight(t);
      const bio = smooth(0.65, 0.69, t) * (1 - smooth(0.985, 1.0, t));
      let choke = 0; for (const c of CHOKES) choke = Math.max(choke, 1 - smooth(0.006, 0.014, Math.abs(t - c)));
      this.width[i] = 22 * (1 - w) * (1 - bio) + (11 - 3.5 * choke) * w + 16 * bio;
    }
    this.buildObstacles();
  }

  section(s: number) { const t = this.wrap(s) / this.length; return t < SECTION_BOUNDS[0] ? 0 : t < SECTION_BOUNDS[1] ? 1 : 2; }
  wrap(s: number) { const L = this.length; return ((s % L) + L) % L; }
  idx(s: number) { return Math.floor((this.wrap(s) / this.length) * this.N) % this.N; }
  curvature(s: number) { return this.curv[this.idx(s)]; }
  halfWidth(s: number) { return this.width[this.idx(s)]; }
  /** Current lateral position of an obstacle (sweepers slide across the corridor). */
  obstacleU(o: Obstacle, t = this.time) { return o.amp ? o.u + o.amp * Math.sin(t * (o.freq || 1) + (o.phase || 0)) : o.u; }

  /** Interpolated frame at arc length s. */
  frame(s: number, p: THREE.Vector3, t: THREE.Vector3, r: THREE.Vector3, u: THREE.Vector3) {
    const x = (this.wrap(s) / this.length) * this.N; const i = Math.floor(x) % this.N; const k = (i + 1) % this.N; const f = x - Math.floor(x);
    p.copy(this.pos[i]).lerp(this.pos[k], f); t.copy(this.tan[i]).lerp(this.tan[k], f).normalize();
    r.copy(this.right[i]).lerp(this.right[k], f).normalize(); u.copy(this.up[i]).lerp(this.up[k], f).normalize();
  }
  private _p = new THREE.Vector3(); private _t = new THREE.Vector3(); private _r = new THREE.Vector3(); private _u = new THREE.Vector3();
  /** World point from track coordinates (s along, u right, v up). */
  point(s: number, u: number, v: number, out = new THREE.Vector3()) {
    this.frame(s, this._p, this._t, this._r, this._u);
    return out.copy(this._p).addScaledVector(this._r, u).addScaledVector(this._u, v);
  }
  /** Matrix with X=right, Y=up, Z=-tangent (three.js forward is -Z). */
  private _b = new THREE.Vector3(); private _s = new THREE.Vector3();
  matrix(s: number, u: number, v: number, scale = 1, out = new THREE.Matrix4()) {
    this.frame(s, this._p, this._t, this._r, this._u);
    out.makeBasis(this._r, this._u, this._b.copy(this._t).negate());
    if (scale !== 1) out.scale(this._s.set(scale, scale, scale));
    this._p.addScaledVector(this._r, u).addScaledVector(this._u, v);
    return out.setPosition(this._p); // allocation-free: called every frame by animated corridor machinery
  }

  private buildObstacles() {
    const R = rng(7331); const L = this.length; let idx = 0;
    const add = (s: number, u: number, r: number, kind: Obstacle['kind']) => this.obstacles.push({ s, u, r, kind, alive: true, respawn: 0, index: idx++ });
    for (let s = 260; s < L - 120; s += 0) {
      const sec = this.section(s); const W = this.halfWidth(s);
      if (sec === 0) {
        if (R() < 0.75) add(s, (R() * 2 - 1) * (W - 4), 2.4 + R() * 2.6, 'asteroid');
        if (R() < 0.3) add(s + 12, (R() * 2 - 1) * (W - 4), 2 + R() * 1.5, 'asteroid');
        s += 55 + R() * 35;
      } else if (sec === 1) {
        const side = R() < 0.5 ? -1 : 1;
        const nearChoke = CHOKES.some((c) => Math.abs(s / L - c) < 0.02);
        if (nearChoke) { s += 40; continue; }
        if (R() < 0.3) { add(s, 0, 2.2, 'sweeper'); const o = this.obstacles[this.obstacles.length - 1]; o.amp = W - 3.5; o.freq = 0.9 + R() * 0.6; o.phase = R() * 6.28; s += 80; continue; }
        add(s, side * (W - 3.2 - R() * 2), 2.6, R() < 0.5 ? 'pillar' : 'crate');
        if (R() < 0.35) add(s + 30, -side * (2 + R() * 3), 2.0, 'crate');
        s += 70 + R() * 30;
      } else {
        if (R() < 0.6) add(s, (R() * 2 - 1) * (W - 4), 2.0 + R(), 'rock');
        s += 70 + R() * 40;
      }
    }
    for (let s = 120; s < L * SECTION_BOUNDS[0]; s += 150) this.gates.push(s);
    for (let s = 200; s < L * SECTION_BOUNDS[0] - 60; s += 330) this.pads.push({ s: s + 40, u: (R() * 2 - 1) * 12, len: 36 });
    for (let s = L * 0.7; s < L * 0.97; s += 420) this.pads.push({ s, u: (R() * 2 - 1) * 8, len: 30 });
    // keep pads clear of obstacles
    this.obstacles = this.obstacles.filter((o) => !this.pads.some((p) => o.s > p.s - 12 && o.s < p.s + p.len + 12 && Math.abs(o.u - p.u) < o.r + 6));
    this.obstacles.forEach((o, i) => (o.index = i));
  }
}
