import { Racer } from './racer';
import { Track } from './track';

/** Racing-line follower with look-ahead obstacle avoidance, braking and ability use. */
export class AIDriver {
  private laneBias = 0; private thinkT = 0;
  constructor(public skill = 1) {}

  drive(me: Racer, rival: Racer | null, track: Track, dt: number) {
    const c = me.ctrl; const st = me.stats; const L = track.length;
    const v = Math.max(me.speed, 10);
    const look = 25 + v * 0.55;
    const kAhead = track.curvature(me.dist + look * 0.6);
    const W = track.halfWidth(me.dist + 20) - st.radius - 1;
    // racing line: hug inside of upcoming bend
    let target = Math.max(-W * 0.6, Math.min(W * 0.6, kAhead * 900)) + this.laneBias;
    this.thinkT -= dt; if (this.thinkT <= 0) { this.thinkT = 2 + Math.random() * 2; this.laneBias = (Math.random() - 0.5) * W * 0.4; }
    // obstacle avoidance
    let threat = false; let threatDist = 1e9;
    const sNow = track.wrap(me.dist);
    for (const o of track.obstacles) {
      if (!o.alive) continue;
      let ds = o.s - sNow; if (ds < -L / 2) ds += L; if (ds > L / 2) ds -= L;
      if (ds < 0 || ds > look) continue;
      const clear = o.r + st.radius + 2.2;
      if (Math.abs(target - o.u) < clear) {
        const left = o.u - clear, right = o.u + clear;
        const pickLeft = Math.abs(me.u - left) < Math.abs(me.u - right);
        let cand = pickLeft ? left : right;
        if (Math.abs(cand) > W) cand = pickLeft ? right : left;
        if (ds < threatDist) { threatDist = ds; target = Math.max(-W, Math.min(W, cand)); }
        if (Math.abs(me.u - o.u) < clear * 0.8 && ds < 25) threat = true;
      }
    }
    // rival avoidance (don't ram from behind)
    if (rival) {
      const ds = rival.dist - me.dist;
      if (ds > 0 && ds < 25 && Math.abs(rival.u - me.u) < st.radius + rival.stats.radius + 1) target += (me.u > rival.u ? 1 : -1) * 5;
    }
    // steering: PD + centrifugal feed-forward
    const kNow = track.curvature(me.dist);
    const ff = (kNow * me.speed * me.speed * 0.36 * st.drift) / st.turn;
    const err = target - me.u;
    c.steer = Math.max(-1, Math.min(1, err * 0.22 - me.latVel * 0.12 + ff));
    // speed control: required lateral accel ahead vs available
    const need = Math.abs(kAhead) * me.speed * me.speed * 0.36 * st.drift;
    const avail = st.turn * 0.95;
    c.throttle = 1; c.brake = 0;
    if (need > avail * 1.05) { c.throttle = 0.2; c.brake = need > avail * 1.35 ? 0.6 : 0; }
    // boost on straights
    const straight = Math.abs(kAhead) < 0.004 && Math.abs(kNow) < 0.004;
    const behind = rival ? rival.dist - me.dist : 0;
    c.boost = me.energy > (behind > 60 ? 15 : 45) && straight && !threat && me.speed > 30 && Math.random() < this.skill;
    // specials
    c.special = false;
    if (me.specialCd <= 0) {
      if (st.id === 'nomade' && threat && threatDist < 22) c.special = true;
      if (st.id === 'ark' && (threat && threatDist < 18 || (rival && Math.abs(rival.dist - me.dist) < 14 && Math.abs(rival.u - me.u) < 12))) c.special = true;
    }
    // gentle rubber band for a fair race (AI only)
    if (!me.isPlayer && rival) {
      const gap = me.dist - rival.dist;
      if (gap > 180) { c.throttle = Math.min(c.throttle, 0.55); c.boost = false; }
    }
  }
}
