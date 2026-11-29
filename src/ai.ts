import { Racer } from './racer';
import { Track } from './track';
import { ShipStats } from './ships';

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

/** Precomputed per-ship racing line (lateral offset) and target-speed profile. */
interface Plan { line: Float32Array; vmax: Float32Array; }
const plans = new Map<string, Plan>();

function buildPlan(track: Track, st: ShipStats): Plan {
  const N = track.N, ds = track.length / N;
  // racing line: sit on the inside of the upcoming bend, smoothed so it flows between corners
  const line = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    let k = 0; for (let j = 0; j < 40; j++) k += track.curv[(i + j) % N] * (1 - j / 40);
    line[i] = clamp(k / 20 * 1300, -1, 1) * (track.width[i] - st.radius - 2) * 0.75;
  }
  for (let pass = 0; pass < 4; pass++) { const c = line.slice(); for (let i = 0; i < N; i++) { let a = 0; for (let j = -12; j <= 12; j++) a += c[(i + j + N) % N]; line[i] = a / 25; } }
  // corner speed from available lateral grip, then braking pass backwards (twice around for the loop)
  const vmax = new Float32Array(N); const top = st.maxSpeed * st.boostMul;
  for (let i = 0; i < N; i++) {
    const k = Math.abs(track.curv[i]) + 1e-5;
    let v = top; for (let it = 0; it < 4; it++) { const avail = st.turn * 0.92 * (1 - st.highSpeedLoss * Math.min(1, (v / st.maxSpeed) ** 2)); v = Math.min(top, Math.sqrt(avail / (k * 0.36 * st.drift))); }
    vmax[i] = v;
  }
  const decel = st.brake * 0.75;
  for (let pass = 0; pass < 2; pass++) for (let i = N - 1; i >= 0; i--) { const nx = vmax[(i + 1) % N]; vmax[i] = Math.min(vmax[i], Math.sqrt(nx * nx + 2 * decel * ds)); }
  return { line, vmax };
}

/**
 * Racing pilot: follows a precomputed line and speed profile, dodges (moving) obstacles,
 * recovers after impacts, manages boost/ability, and adapts aggression to the gap.
 * It drives the same physics as the player — difficulty only changes how bravely it uses them.
 */
export class AIDriver {
  aggression = 1; recoverT = 0; boosting = false; boostHold = 0; private lastHit = 0; private dodge = 0; private dodgeT = 0;
  constructor(public skill = 1) {}

  drive(me: Racer, rival: Racer | null, track: Track, dt: number) {
    const c = me.ctrl; const st = me.stats; const L = track.length; const N = track.N;
    let plan = plans.get(st.id); if (!plan) { plan = buildPlan(track, st); plans.set(st.id, plan); }
    const i = track.idx(me.dist);
    const v = Math.max(me.speed, 12);

    // dynamic difficulty: braver when behind, steadier when leading (same physics either way)
    if (rival && !me.isPlayer) {
      const gap = (me.dist - rival.dist) / Math.max(30, rival.speed); // seconds
      const target = clamp(1 - gap * 0.03, 0.9, 1.06) * this.skill;
      this.aggression += (target - this.aggression) * Math.min(1, dt * 0.5);
    } else this.aggression = this.skill;

    // recovery after a collision: settle back on the line, then boost to regain pace
    if (me.hitT > 1.4 && this.lastHit <= 0) this.recoverT = 1.6;
    this.lastHit = me.hitT; this.recoverT = Math.max(0, this.recoverT - dt);

    const look = 8 + v * 0.35;
    const ia = (i + Math.round((look / L) * N)) % N;
    const W = track.halfWidth(me.dist + look) - st.radius - 1;
    let target = clamp(plan.line[ia], -W, W);

    // obstacle avoidance (predict sweepers' position at arrival)
    let threat = false; let threatDist = 1e9; const sNow = track.wrap(me.dist);
    const scan = 25 + v * 0.9;
    for (const o of track.obstacles) {
      if (!o.alive) continue;
      let ds = o.s - sNow; if (ds < -L / 2) ds += L; if (ds > L / 2) ds -= L;
      if (ds < -2 || ds > scan) continue;
      const ou = track.obstacleU(o, track.time + ds / v);
      const clear = o.r + st.radius + 1.8 + (o.amp ? 2.5 : 0);
      if (Math.abs(target - ou) < clear || Math.abs(me.u - ou) < clear) {
        const Wl = track.halfWidth(o.s) - st.radius - 0.8;
        const left = ou - clear, right = ou + clear;
        let cand = Math.abs(me.u - left) < Math.abs(me.u - right) ? left : right;
        if (o.amp) cand = ou > 0 ? -Wl + 1 : Wl - 1; // go to the side the sweeper is leaving
        if (Math.abs(cand) > Wl) cand = cand === left ? right : left;
        if (ds < threatDist) { threatDist = ds; target = clamp(cand, -Wl, Wl); }
        if (Math.abs(me.u - ou) < clear * 0.85 && ds < 20) threat = true;
      }
    }
    if (threatDist < 1e9) { this.dodge = target; this.dodgeT = 0.35; } else if (this.dodgeT > 0) { this.dodgeT -= dt; target = this.dodge; }

    // overtaking / not ramming
    if (rival) {
      const ds = rival.dist - me.dist; const rr = st.radius + rival.stats.radius + 1.5;
      if (ds > 0 && ds < 30 && Math.abs(rival.u - target) < rr) target = clamp(rival.u + (me.u >= rival.u ? rr : -rr), -W, W);
    }

    // steering: PD on lateral error + centrifugal feed-forward
    const k = track.curvature(me.dist);
    const v01 = Math.min(1, me.speed / st.maxSpeed);
    const auth = st.turn * (0.4 + 0.6 * Math.min(1, me.speed / 32)) * (1 - st.highSpeedLoss * v01 * v01);
    const ff = (k * me.speed * me.speed * 0.36 * st.drift) / auth;
    const err = target - me.u;
    const gain = this.recoverT > 0 ? 0.12 : 0.2;
    c.steer = clamp(err * gain - me.latVel * 0.1 + ff, -1, 1);

    // speed: look along the braking profile
    let vt = 1e9; for (let j = 0; j < 30; j++) vt = Math.min(vt, plan.vmax[(i + j * 4) % N]);
    vt *= this.aggression * (this.recoverT > 0 ? 0.95 : 1);
    c.throttle = 1; c.brake = 0;
    if (me.speed > vt + 4) { c.throttle = 0; c.brake = clamp((me.speed - vt) / 15, 0.2, 1); }
    else if (me.speed > vt) c.throttle = 0.35;
    // can we actually make the dodge in time? if not, scrub speed
    if (threatDist < 1e9) {
      const tReach = threatDist / v; const need = Math.abs(target - me.u);
      const reach = 0.5 * auth * 0.55 * tReach * tReach + Math.max(0, me.latVel * Math.sign(target - me.u)) * tReach;
      if (need > reach + 1) { c.throttle = 0; c.brake = Math.max(c.brake, clamp((need - reach) / 6, 0.3, 1)); }
    }

    // boost: on straights, out of recovery, or when chasing
    const behind = rival ? rival.dist - me.dist : 0;
    const straight = vt > st.maxSpeed * 1.05;
    const canBoost = !threat && c.throttle >= 1 && me.speed > 25 && (straight || this.recoverT > 0);
    // hysteresis: commit to a boost once started, release only when the straight ends or the tank runs dry
    this.boostHold = Math.max(0, this.boostHold - dt);
    if (this.boosting) this.boosting = (canBoost || this.boostHold > 0) && !threat && me.energy > 4;
    else if (canBoost && me.energy > (behind > 40 ? 20 : 40)) { this.boosting = true; this.boostHold = 0.8; }
    c.boost = this.boosting;

    // abilities
    c.special = false;
    if (me.specialCd <= 0 && me.speed > 30) {
      if (st.id === 'nomade') {
        let longStraight = true; for (let j = 0; j < 25; j++) if (plan.vmax[(i + j * 6) % N] < st.maxSpeed * 1.15) { longStraight = false; break; }
        if (longStraight && !threat && (behind > -80 || Math.random() < 0.002)) c.special = true;
      }
      if (st.id === 'ark' && ((threat && threatDist < 22) || (rival && Math.abs(rival.dist - me.dist) < 12 && Math.abs(rival.u - me.u) < 9))) c.special = true;
    }
  }
}
