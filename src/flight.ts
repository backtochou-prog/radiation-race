import * as THREE from 'three';
import { ShipId } from './ships';

/**
 * FREE-FLIGHT PHYSICS — genuine 3D, delta-time based.
 *
 * Throttle mastery: holding W adds thrust that weakens as forward speed rises (a = T / (1 + v/knee)),
 * while drag (linear + quadratic) always acts. There is no hard speed cap: speed keeps climbing well past
 * the ship's handling limit ("danger" speed), and handling degrades smoothly with speed:
 *   - turn rate  ∝ 1 / (1 + (v/handleV)²)
 *   - grip (how fast momentum follows the nose) ∝ 1 / (1 + v/gripV)  → high-speed turns slide
 *   - above the danger speed the hull buffets and steering loses another 30 %.
 * Releasing the throttle keeps momentum; drag bleeds it off gradually. Brake is a separate, strong control
 * that turns into reverse thrust once the ship is nearly stopped.
 */
export interface FlightSpec {
  thrust: number; thrustKnee: number; dragLin: number; dragQuad: number; brake: number; reverseMax: number;
  turn: number; handleV: number; angResp: number; grip: number; gripV: number; danger: number; radius: number; mass: number;
}
export const FLIGHT: Record<ShipId, FlightSpec> = {
  // heavy: slow to build speed, carries it longest, stable at speed, slow to rotate
  ark: { thrust: 62, thrustKnee: 520, dragLin: 0.028, dragQuad: 0.000028, brake: 80, reverseMax: 35, turn: 1.25, handleV: 380, angResp: 3, grip: 2.7, gripV: 520, danger: 400, radius: 4.6, mass: 2.2 },
  // light: explosive throttle, sharp low-speed handling, but slides and gets twitchy once fast
  nomade: { thrust: 100, thrustKnee: 300, dragLin: 0.04, dragQuad: 0.00004, brake: 125, reverseMax: 45, turn: 2.35, handleV: 250, angResp: 8, grip: 3.8, gripV: 210, danger: 330, radius: 2.8, mass: 1 },
};

export interface FlightInput { throttle: number; brake: number; yaw: number; pitch: number; special: boolean; }
export const noInput = (): FlightInput => ({ throttle: 0, brake: 0, yaw: 0, pitch: 0, special: false });

/** Static collision volumes. Spheres cover rocks, planets, station modules; one elliptic tube for the corridor. */
export interface Sphere { c: THREE.Vector3; r: number; kind: string; mark?: number; }
/**
 * Uniform spatial hash for collision spheres. Bodies only test spheres in nearby cells; planets/moons (huge radius) sit in
 * an always-tested list; rotating station parts are 'dyn' (re-positioned at runtime) and also always tested.
 * query() fills a caller-owned array (no allocations per call).
 */
export class SphereGrid {
  private map = new Map<number, Sphere[]>(); private always: Sphere[] = []; private stamp = 0;
  constructor(spheres: Sphere[], public cell = 250) {
    for (const s of spheres) {
      if (s.r > 300 || s.kind === 'dyn') { this.always.push(s); continue; }
      const c = this.cell, x0 = Math.floor((s.c.x - s.r) / c), x1 = Math.floor((s.c.x + s.r) / c), y0 = Math.floor((s.c.y - s.r) / c), y1 = Math.floor((s.c.y + s.r) / c), z0 = Math.floor((s.c.z - s.r) / c), z1 = Math.floor((s.c.z + s.r) / c);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) { const k = this.key(x, y, z); let l = this.map.get(k); if (!l) this.map.set(k, (l = [])); l.push(s); }
    }
  }
  private key(x: number, y: number, z: number) { return ((x + 2048) * 4096 + (y + 2048)) * 4096 + (z + 2048); }
  query(p: THREE.Vector3, radius: number, out: Sphere[]) {
    out.length = 0; this.stamp++; for (const s of this.always) out.push(s);
    const c = this.cell, x0 = Math.floor((p.x - radius) / c), x1 = Math.floor((p.x + radius) / c), y0 = Math.floor((p.y - radius) / c), y1 = Math.floor((p.y + radius) / c), z0 = Math.floor((p.z - radius) / c), z1 = Math.floor((p.z + radius) / c);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
      const l = this.map.get(this.key(x, y, z)); if (!l) continue;
      for (const s of l) if (s.mark !== this.stamp) { s.mark = this.stamp; out.push(s); }
    }
    return out;
  }
}

export interface TubeCollider { inside(p: THREE.Vector3, hint: { i: number }): { e: number; n: THREE.Vector3 } | null; inner: number; outer: number; }

export type FlightEvent = { type: 'hit'; severity: number } | { type: 'special' } | { type: 'danger' } | { type: 'beacon'; index: number } | { type: 'finish' };

const _f = new THREE.Vector3(), _r = new THREE.Vector3(), _d = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler();

export class FlightBody {
  pos = new THREE.Vector3(); vel = new THREE.Vector3(); quat = new THREE.Quaternion();
  angVel = new THREE.Vector3(); // local: x = pitch rate, y = yaw rate
  bank = 0; accel = 0; state: 'thrust' | 'coast' | 'brake' | 'reverse' = 'coast';
  input: FlightInput = noInput(); specialT = 0; specialCd = 0; shake = 0; hitT = 0; topSpeed = 0; hits = 0;
  beacon = 0; finished = false; finishTime = 0; dangerT = 0;
  events: FlightEvent[] = [];
  private prevSpecial = false; tubeHint = { i: -1 };
  constructor(public id: ShipId, public spec: FlightSpec, public isPlayer: boolean) {}

  get speed() { return this.vel.length(); }
  get forward() { return _f.set(0, 0, -1).applyQuaternion(this.quat); }
  get shielded() { return this.id === 'ark' && this.specialT > 0; }
  get overdrive() { return this.id === 'nomade' && this.specialT > 0; }
  /** effective danger speed (Overdrive raises the limit while it lasts) */
  get danger() { return this.spec.danger * (this.overdrive ? 1.35 : 1); }

  private near: Sphere[] = []; private fwdV = new THREE.Vector3();
  update(dt: number, grid: SphereGrid, tube: TubeCollider | null, buffetSeed: number) {
    const S = this.spec, inp = this.input;
    const fwd = this.fwdV.set(0, 0, -1).applyQuaternion(this.quat);
    let v = this.vel.length(); const vf = this.vel.dot(fwd);
    // --- ability (edge triggered)
    this.specialCd = Math.max(0, this.specialCd - dt); this.specialT = Math.max(0, this.specialT - dt); this.hitT = Math.max(0, this.hitT - dt);
    if (inp.special && !this.prevSpecial && this.specialCd <= 0) { this.specialT = this.id === 'ark' ? 4 : 2.6; this.specialCd = this.id === 'ark' ? 13 : 11; this.events.push({ type: 'special' }); }
    this.prevSpecial = inp.special;

    // --- throttle / brake / reverse
    const before = v; this.state = 'coast';
    if (inp.throttle > 0) {
      const a = (S.thrust * (this.overdrive ? 2.6 : 1)) / (1 + Math.max(0, vf) / (S.thrustKnee * (this.overdrive ? 1.6 : 1)));
      this.vel.addScaledVector(fwd, a * inp.throttle * dt); this.state = 'thrust';
    }
    if (inp.brake > 0) {
      if (vf > 3) { this.vel.addScaledVector(fwd, -Math.min(vf, S.brake * inp.brake * dt)); this.vel.multiplyScalar(1 - Math.min(0.5, 0.6 * dt)); this.state = 'brake'; }
      else if (vf > -S.reverseMax) { this.vel.addScaledVector(fwd, -S.thrust * 0.45 * dt); this.state = 'reverse'; }
    }
    // --- drag: always on; quadratic term makes very high speed cost a lot of throttle time
    v = this.vel.length();
    if (v > 0) {
      const drag = S.dragLin * v + S.dragQuad * v * v + (inp.throttle ? 0 : v < 25 ? 2.5 : 0);
      this.vel.multiplyScalar(Math.max(0, v - drag * dt) / v);
    }
    v = this.vel.length();
    this.accel = (v - before) / dt;

    // --- rotation: speed-dependent authority + inertia (angular response)
    const vr = v / S.handleV; let auth = 1 / (1 + vr * vr);
    const over = v / this.danger;
    if (over > 1) auth *= 0.7;
    const resp = S.angResp * (this.id === 'nomade' ? 1 : 1 / (1 + v / 900));
    const tYaw = -inp.yaw * S.turn * auth, tPitch = inp.pitch * S.turn * 0.8 * auth;
    this.angVel.x += (tPitch - this.angVel.x) * Math.min(1, dt * resp);
    this.angVel.y += (tYaw - this.angVel.y) * Math.min(1, dt * resp);
    // overspeed buffet: random torque that grows with how far past the limit we are
    if (over > 1) {
      const k = Math.min(1.5, over - 1) * (this.id === 'nomade' ? 1.6 : 0.8);
      this.angVel.x += Math.sin(buffetSeed * 13.1) * k * dt * 2.2; this.angVel.y += Math.sin(buffetSeed * 7.7 + 1) * k * dt * 2.2;
      this.shake = Math.max(this.shake, Math.min(1, (over - 1) * 1.2));
      this.dangerT += dt; if (this.dangerT > 0.6) { this.dangerT = 0; this.events.push({ type: 'danger' }); }
    } else this.dangerT = 0.6;
    // auto-level roll toward the galactic plane (keeps 3D flight readable), weaker when steep
    const right = _r.set(1, 0, 0).applyQuaternion(this.quat);
    const rollErr = right.y; const steep = Math.abs(fwd.y);
    const rollRate = -rollErr * 1.6 * (1 - steep);
    _q.setFromEuler(_e.set(this.angVel.x * dt, this.angVel.y * dt, rollRate * dt, 'YXZ'));
    this.quat.multiply(_q).normalize();
    this.bank += ((-this.angVel.y * (this.id === 'nomade' ? 0.55 : 0.3)) - this.bank) * Math.min(1, dt * 4);

    // --- grip: momentum realigns with the nose; slower at speed → slides; lateral slip costs a little speed
    if (v > 1) {
      const nf = _f.set(0, 0, -1).applyQuaternion(this.quat);
      const dir = this.vel.dot(nf) >= 0 ? 1 : -1;
      const g = S.grip / (1 + v / S.gripV);
      _d.copy(nf).multiplyScalar(v * dir);
      const slip = 1 - Math.abs(this.vel.dot(nf)) / v;
      this.vel.lerp(_d, Math.min(1, g * dt));
      const nv = this.vel.length(); if (nv > 0) this.vel.multiplyScalar((v * (1 - slip * 0.35 * dt)) / nv);
    }

    // --- integrate with swept collision (sub-stepped so nothing tunnels at extreme speed)
    const travel = this.vel.length() * dt; const steps = Math.max(1, Math.ceil(travel / (S.radius * 0.7)));
    const sdt = dt / steps; const spheres = grid.query(this.pos, travel + S.radius + 2, this.near);
    for (let i = 0; i < steps; i++) { if (!this.move(sdt, spheres, tube)) break; }
    this.topSpeed = Math.max(this.topSpeed, this.speed);
    this.shake = Math.max(0, this.shake - dt * 1.8);
  }

  /** Move one sub-step; returns false after a collision (rest of the frame is spent). */
  private move(dt: number, spheres: Sphere[], tube: TubeCollider | null) {
    const R0 = this.spec.radius; const next = _d.copy(this.pos).addScaledVector(this.vel, dt);
    const reach = this.vel.length() * dt + R0;
    for (const s of spheres) {
      const rr = s.r + R0; const dx = next.x - s.c.x, dy = next.y - s.c.y, dz = next.z - s.c.z;
      if (Math.abs(dx) > rr + reach || Math.abs(dy) > rr + reach || Math.abs(dz) > rr + reach) continue;
      if (dx * dx + dy * dy + dz * dz < rr * rr) { this.bounce(_r.subVectors(next, s.c).normalize(), s.c, rr); return false; }
    }
    if (tube) {
      const prev = tube.inside(this.pos, this.tubeHint), now = tube.inside(next, this.tubeHint);
      if (prev && now) {
        if (prev.e < tube.inner && now.e >= tube.inner) { this.bounce(now.n.clone().negate(), null, 0); return false; }
        if (prev.e > tube.outer && now.e <= tube.outer) { this.bounce(now.n.clone(), null, 0); return false; }
      }
    }
    this.pos.copy(next); return true;
  }

  private bounce(n: THREE.Vector3, c: THREE.Vector3 | null, rr: number) {
    const vn = this.vel.dot(n);
    if (vn < 0) {
      const severity = Math.min(1, -vn / 220);
      this.vel.addScaledVector(n, -vn * (this.shielded ? 1.9 : 1.35));
      if (!this.shielded) this.vel.multiplyScalar(1 - (0.12 + 0.45 * severity) / Math.sqrt(this.spec.mass));
      this.angVel.multiplyScalar(0.3);
      if (this.hitT <= 0 || severity > 0.3) { this.events.push({ type: 'hit', severity: this.shielded ? severity * 0.3 : severity }); this.hits++; }
      this.hitT = 0.35; this.shake = Math.min(1, this.shake + 0.3 + severity);
    }
    if (c) this.pos.copy(c).addScaledVector(n, rr + 0.05); else this.pos.addScaledVector(n, 0.3);
  }
}

/**
 * AI pilot for free flight: steers toward the next beacon, looks ahead for obstacles along its momentum,
 * and manages throttle the same way a player must — pulse to a cruise speed, coast, brake before tight turns.
 */
export class FlightPilot {
  skill = 1;
  constructor(skill = 1) { this.skill = skill; }
  private want = new THREE.Vector3(); private dir = new THREE.Vector3(); private rel = new THREE.Vector3(); private push = new THREE.Vector3();
  private mid = new THREE.Vector3(); private local = new THREE.Vector3(); private inv = new THREE.Quaternion(); private near: Sphere[] = [];
  drive(me: FlightBody, target: THREE.Vector3, grid: SphereGrid, rivalGap: number, tight = false) {
    const S = me.spec, inp = me.input; const v = me.speed;
    const want = this.want.subVectors(target, me.pos); const dist = want.length(); want.normalize();
    // obstacle look-ahead along the velocity (or nose when slow) — only spheres in grid cells along the segment
    const dir = v > 20 ? this.dir.copy(me.vel).normalize() : this.dir.set(0, 0, -1).applyQuaternion(me.quat);
    const look = 120 + v * 3.2; let best = Infinity; let hasPush = false;
    const reach = Math.min(look, dist) * 0.5; this.mid.copy(me.pos).addScaledVector(dir, reach);
    for (const s of grid.query(this.mid, reach + 160, this.near)) {
      const rel = this.rel.subVectors(s.c, me.pos); const t = rel.dot(dir); if (t < 0 || t > look + s.r) continue;
      if (t > dist + s.r) continue; // beyond the target
      rel.addScaledVector(dir, -t); const miss = rel.length(); const need = s.r + S.radius + 12 + v * 0.06;
      if (miss < need && t < best) { best = t; hasPush = true; if (miss > 0.03) this.push.copy(rel).multiplyScalar(-1 / miss); else this.push.set(0, 1, 0); this.push.multiplyScalar((need - miss) / need * 2.2); }
    }
    const push = hasPush ? this.push : null;
    if (push) want.add(push).normalize();
    // steer: target direction in the ship's local frame
    const local = this.local.copy(want).applyQuaternion(this.inv.copy(me.quat).invert());
    const ang = Math.acos(Math.max(-1, Math.min(1, -local.z)));
    inp.yaw = Math.max(-1, Math.min(1, local.x * 3.5 + (local.z > 0 && Math.abs(local.x) < 0.2 ? 1 : 0)));
    inp.pitch = Math.max(-1, Math.min(1, local.y * 3.5));
    // throttle management: cruise below the danger speed, slow for big heading changes and arrival
    const aggression = Math.max(0.85, Math.min(1.12, 1 + rivalGap * 0.00004)) * this.skill;
    let vT = S.danger * 0.92 * aggression;
    if (ang > 0.35) vT = Math.min(vT, S.handleV * (1.1 - Math.min(1, ang) * 0.6));
    if (push && best < 250) vT = Math.min(vT, S.handleV * 0.9);
    const decel = S.dragLin * v + 40; vT = Math.min(vT, Math.sqrt(2 * decel * Math.max(0, dist - 40)) + 90);
    // arrival: if the target sits inside our turning circle, slow until we can actually turn onto it
    if (ang > 0.2) { const w = S.turn * 0.75; vT = Math.min(vT, Math.max(35, w * dist * 0.45 / Math.max(0.3, Math.sin(Math.min(ang, 1.5))))); }
    if (tight) vT = Math.min(vT, S.handleV * 0.55);
    inp.throttle = v < vT - 4 ? 1 : 0;
    inp.brake = v > vT + 70 ? 1 : 0;
    // abilities: Overdrive on long, clean, straight runs; shield when an impact is imminent
    inp.special = false;
    if (me.specialCd <= 0) {
      if (me.id === 'nomade' && ang < 0.12 && dist > 3500 && !push) inp.special = true;
      if (me.id === 'ark' && push && best / Math.max(v, 1) < 1.2) inp.special = true;
    }
  }
}
