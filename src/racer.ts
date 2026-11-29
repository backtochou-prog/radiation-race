import { ShipStats } from './ships';
import { Track } from './track';

export interface Controls { throttle: number; brake: number; steer: number; boost: boolean; special: boolean; }
export const emptyControls = (): Controls => ({ throttle: 0, brake: 0, steer: 0, boost: false, special: false });

export type RacerEvent = 'checkpoint' | 'lap' | 'finish' | 'hit' | 'wall' | 'gate' | 'pad' | 'special' | 'smash' | 'bump' | 'boostStart' | 'blocked';

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const approach = (cur: number, target: number, rate: number, dt: number) => cur + (target - cur) * Math.min(1, dt * rate);

/**
 * Arcade hover-craft model in track space: dist along the circuit, u across it.
 * Handling differences come from ShipStats (inertia, steering response, grip, drift, bank, power curve).
 */
export class Racer {
  dist = 0; u = 0; speed = 0; latVel = 0;
  energy = 100; boosting = false; boostLevel = 0; specialT = 0; specialCd = 0; stunT = 0;
  lap = 0; cpIndex = 0; lapStart = 0; lapTimes: number[] = []; finished = false; finishTime = 0;
  steerIn = 0; steerVis = 0; bank = 0; drift = 0; shake = 0; wallT = 0; scraping = false; padT = 0; hitT = 0;
  ctrl: Controls = emptyControls();
  private prevSpecial = false;
  events: RacerEvent[] = [];
  constructor(public stats: ShipStats, public isPlayer: boolean, public totalLaps: number) {}

  get s() { return this.dist; }
  get specialActive() { return this.specialT > 0; }
  get shielded() { return this.stats.id === 'ark' && this.specialActive; }
  get overdrive() { return this.stats.id === 'nomade' && this.specialActive; }
  /** 0..1 how many checkpoints of the whole race are done */
  get cpTotal() { return this.lap * 4 + this.cpIndex; }

  update(dt: number, track: Track, time: number) {
    const st = this.stats; const c = this.ctrl;
    if (this.finished) { c.throttle = 0.4; c.brake = 0; c.boost = false; c.special = false; c.steer = clamp(-this.u * 0.1, -1, 1); }
    const stun = this.stunT > 0 ? 0.3 : 1;
    this.stunT = Math.max(0, this.stunT - dt); this.hitT = Math.max(0, this.hitT - dt); this.padT = Math.max(0, this.padT - dt);

    // --- input smoothing: the Ark's controls are heavy, the Nomade's twitchy
    this.steerIn = approach(this.steerIn, c.steer, st.steerResponse * (Math.sign(c.steer) !== Math.sign(this.steerIn) ? 1.6 : 1), dt);
    this.steerVis = this.steerIn;

    // --- boost: energy, with a ship-specific spool-up
    const want = c.boost && this.energy > 0 && c.throttle > 0 && !this.finished;
    if (want && !this.boosting) this.events.push('boostStart');
    this.boosting = want;
    this.boostLevel = approach(this.boostLevel, want ? 1 : 0, want ? st.boostRamp : 2.5, dt);
    if (want) this.energy = Math.max(0, this.energy - st.boostDrain * dt); else this.energy = Math.min(100, this.energy + 7 * dt);

    // --- special (edge-triggered)
    this.specialCd = Math.max(0, this.specialCd - dt); this.specialT = Math.max(0, this.specialT - dt);
    if (c.special && !this.prevSpecial && this.specialCd <= 0 && !this.finished) { this.specialT = st.specialDuration; this.specialCd = st.specialCooldown; this.events.push('special'); }
    this.prevSpecial = c.special;
    const od = this.overdrive;

    // --- longitudinal: power-limited thrust curve, coasting inertia, smooth over-speed bleed
    let vmax = st.maxSpeed * (1 + (st.boostMul - 1) * this.boostLevel) * (od ? 1.42 : 1);
    if (this.finished) vmax *= 0.5;
    const ratio = clamp(this.speed / vmax, 0, 1.5);
    const thrust = st.accel * (1 + this.boostLevel * st.boostKick) * (od ? 2.6 : 1) * Math.max(0, 1 - Math.pow(ratio, st.accelCurve));
    if (c.throttle > 0) this.speed += thrust * c.throttle * dt;
    else this.speed -= st.coastDrag * dt;
    if (this.speed > vmax) this.speed -= (this.speed - vmax) * 1.1 * dt;

    // --- drift: brake + steer at speed trades grip for rotation; brakes bite less while sliding
    const driftWant = c.brake > 0 && Math.abs(this.steerIn) > 0.35 && this.speed > 35 ? 1 : 0;
    this.drift = approach(this.drift, driftWant, driftWant ? 6 : 2.5, dt);
    if (c.brake > 0) this.speed -= st.brake * c.brake * (1 - this.drift * 0.65) * dt;
    this.speed -= this.drift * this.speed * 0.06 * dt;
    this.speed = Math.max(0, this.speed);

    // --- lateral: speed-dependent steering authority vs centrifugal push
    const k = track.curvature(this.dist);
    const v01 = Math.min(1, this.speed / st.maxSpeed);
    const authority = st.turn * (0.4 + 0.6 * Math.min(1, this.speed / 32)) * (1 - st.highSpeedLoss * v01 * v01) * (1 + this.drift * st.driftTurn);
    this.latVel += this.steerIn * authority * stun * dt;
    this.latVel -= k * this.speed * this.speed * 0.36 * st.drift * (1 + this.drift * 0.25) * dt;
    this.latVel -= this.latVel * st.grip * (1 - this.drift * (1 - st.driftGrip)) * dt;
    this.u += this.latVel * dt;
    this.bank = approach(this.bank, -this.steerIn * st.bankMax * (0.4 + 0.6 * v01) * (1 + this.drift * 0.5) - this.latVel * 0.008, st.bankRate, dt);

    // --- walls: impact scales with how square we hit; continuous scrape costs speed
    const W = track.halfWidth(this.dist) - st.radius * 0.7;
    this.wallT = Math.max(0, this.wallT - dt); this.scraping = false;
    if (Math.abs(this.u) > W) {
      const sgn = Math.sign(this.u); this.u = sgn * W; this.scraping = true;
      const into = this.latVel * sgn;
      if (into > 0) {
        const severity = clamp(into / 40, 0, 1);
        if (into > 6 && this.wallT <= 0) { this.events.push('wall'); this.wallT = 0.3; this.shake = Math.min(1, this.shake + 0.25 + severity * 0.5); this.speed *= 1 - (0.12 * severity) / Math.sqrt(st.mass); }
        this.latVel = -into * sgn * (0.25 + 0.2 / st.mass);
      }
      this.speed *= 1 - (0.45 / st.mass) * dt;
    }

    // --- advance + track features
    const before = this.dist; this.dist += this.speed * dt;
    const L = track.length; const lapBase = Math.floor(before / L) * L;
    for (const g of track.gates) {
      const gd = lapBase + g;
      if (before < gd && this.dist >= gd && Math.abs(this.u) < track.halfWidth(g) * 0.85) { this.energy = Math.min(100, this.energy + 18); this.events.push('gate'); }
    }
    if (this.padT <= 0) {
      const sw = track.wrap(this.dist);
      for (const p of track.pads) if (sw > p.s && sw < p.s + p.len && Math.abs(this.u - p.u) < 5) {
        this.speed = Math.max(this.speed, Math.min(this.speed + 22, vmax * 1.25)); this.energy = Math.min(100, this.energy + 10); this.padT = 1; this.events.push('pad'); break;
      }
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

  /** Obstacle / ship impact. h = 1 for dead-centre, 0 for a glancing touch. */
  impact(h: number, sgn: number) {
    const st = this.stats;
    if (this.shielded) { this.speed *= 0.985; this.latVel += sgn * 6; this.shake = Math.max(this.shake, 0.3); return; }
    const loss = (0.12 + 0.4 * h) / Math.sqrt(st.mass);
    this.speed *= 1 - loss; this.latVel = sgn * (10 + 14 * (1 - h)) / Math.sqrt(st.mass) + this.latVel * 0.3;
    this.stunT = 0.2 + 0.35 * h; this.hitT = 1.5; this.shake = Math.min(1, 0.5 + h * 0.6);
    this.events.push('hit');
  }
}
