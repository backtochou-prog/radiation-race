import { ShipStats } from './ships';
import { Track } from './track';

export interface Controls { throttle: number; brake: number; steer: number; boost: boolean; special: boolean; }
export const emptyControls = (): Controls => ({ throttle: 0, brake: 0, steer: 0, boost: false, special: false });

export type RacerEvent = 'checkpoint' | 'lap' | 'finish' | 'hit' | 'wall' | 'gate' | 'special' | 'smash' | 'shoved';

export class Racer {
  dist = 0; u = 0; speed = 0; latVel = 0;
  energy = 100; boosting = false; specialT = 0; specialCd = 0; stunT = 0;
  lap = 0; cpIndex = 0; lapStart = 0; lapTimes: number[] = []; finished = false; finishTime = 0;
  steerVis = 0; shake = 0; gateIdx = 0; wallT = 0;
  ctrl: Controls = emptyControls();
  private prevSpecial = false;
  events: RacerEvent[] = [];
  constructor(public stats: ShipStats, public isPlayer: boolean, public totalLaps: number) {}

  get s() { return this.dist; }
  get specialActive() { return this.specialT > 0; }

  update(dt: number, track: Track, time: number) {
    const st = this.stats; const c = this.ctrl;
    if (this.finished) { c.throttle = 0.4; c.brake = 0; c.boost = false; c.special = false; }
    const stun = this.stunT > 0 ? 0.35 : 1;
    this.stunT = Math.max(0, this.stunT - dt);
    // boost
    this.boosting = c.boost && this.energy > 0 && c.throttle > 0;
    if (this.boosting) this.energy = Math.max(0, this.energy - st.boostDrain * dt); else this.energy = Math.min(100, this.energy + 8 * dt);
    // special (edge-triggered)
    this.specialCd = Math.max(0, this.specialCd - dt); this.specialT = Math.max(0, this.specialT - dt);
    if (c.special && !this.prevSpecial && this.specialCd <= 0 && !this.finished) { this.specialT = st.specialDuration; this.specialCd = st.specialCooldown; this.events.push('special'); }
    this.prevSpecial = c.special;
    const phase = st.id === 'nomade' && this.specialActive;
    let vmax = st.maxSpeed * (this.boosting ? st.boostMul : 1) * (phase ? 1.22 : 1);
    if (this.finished) vmax *= 0.5;
    const accel = st.accel * (this.boosting ? 1.9 : 1) * (phase ? 2 : 1);
    // longitudinal
    if (c.throttle > 0) this.speed += accel * c.throttle * (1 - Math.max(0, this.speed / vmax) ** 2 * 0.6) * dt;
    if (c.brake > 0) this.speed -= st.brake * c.brake * dt;
    this.speed -= (0.06 * this.speed + (this.speed > vmax ? (this.speed - vmax) * 1.4 : 0)) * dt;
    this.speed = Math.max(0, this.speed);
    // lateral: steering vs centrifugal drift through bends
    const k = track.curvature(this.dist);
    const turnScale = 0.55 + 0.45 * Math.min(1, this.speed / 40);
    this.latVel += c.steer * st.turn * turnScale * stun * dt;
    this.latVel -= k * this.speed * this.speed * 0.36 * st.drift * dt;
    this.latVel -= this.latVel * st.grip * dt;
    this.u += this.latVel * dt;
    this.steerVis += (c.steer - this.steerVis) * Math.min(1, dt * 6);
    // walls
    const W = track.halfWidth(this.dist) - st.radius * 0.7;
    this.wallT = Math.max(0, this.wallT - dt);
    if (Math.abs(this.u) > W) {
      const sgn = Math.sign(this.u); this.u = sgn * W;
      if (this.latVel * sgn > 0) { if (Math.abs(this.latVel) > 6 && this.wallT <= 0) { this.events.push('wall'); this.wallT = 0.3; this.shake = Math.min(1, this.shake + 0.3); } this.latVel = -this.latVel * 0.35; }
      this.speed *= 1 - (0.5 / st.mass) * dt;
    }
    // advance
    const before = this.dist;
    this.dist += this.speed * dt;
    // gates refill boost
    const L = track.length;
    for (const g of track.gates) {
      const gd = Math.floor(before / L) * L + g;
      if (before < gd && this.dist >= gd && Math.abs(this.u) < track.halfWidth(g) * 0.85) { this.energy = Math.min(100, this.energy + 18); this.events.push('gate'); }
    }
    // checkpoints & laps
    if (!this.finished) {
      const cpDist = (this.lap + track.checkpoints[this.cpIndex]) * L;
      if (this.dist >= cpDist) {
        this.cpIndex++;
        if (this.cpIndex >= track.checkpoints.length) {
          this.cpIndex = 0; this.lap++; this.lapTimes.push(time - this.lapStart); this.lapStart = time;
          if (this.lap >= this.totalLaps) { this.finished = true; this.finishTime = time; this.events.push('finish'); }
          else this.events.push('lap');
        } else this.events.push('checkpoint');
      }
    }
    this.shake = Math.max(0, this.shake - dt * 2.2);
  }
}
