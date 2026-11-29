import * as THREE from 'three';
import { FlightBody, FlightPilot, FLIGHT, FlightInput, noInput } from './flight';
import { FlightWorld } from './flightworld';
import { SHIPS, ShipId, ShipModel } from './ships';
import { Track } from './track';
import { World } from './world';
import { Input } from './input';
import { Sfx } from './audio';
import { Particles, SpeedLines, Trail } from './effects';
import { store, fmt } from './storage';
import type { VRCockpit } from './vr';

/** What FlightMode needs from the game shell (kept narrow so race mode stays untouched). */
export interface FlightHost {
  scene: THREE.Scene; camera: THREE.PerspectiveCamera; track: Track; world: World; input: Input; sfx: Sfx;
  models: Record<ShipId, ShipModel>; particles: Particles; smoke: Particles; exhaust: Particles; speedLines: SpeedLines;
  trails: Record<ShipId, Trail[]>; camMode: 'chase' | 'cockpit'; state: string; quality: 'high' | 'low';
  show(id: string): void; flash(text: string, dur?: number): void; vr?: VRCockpit;
}

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
const DT = 1 / 120;
const OFFS_ARK = [[-1.4, 4.6], [1.4, 4.6]], OFFS_NOM = [[-1.55, 2.6], [1.55, 2.6]];
const INTRO = { hand0: 13.5, hand1: 18.5, end: 18.5 };
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const smooth = (x: number) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

export class FlightMode {
  active = false; fw: FlightWorld; player!: FlightBody; rival!: FlightBody; pilot = new FlightPilot(0.96); helper = new FlightPilot(1);
  time = 0; introT = 0; physics = false; acc = 0; seed = 0; camPos = new THREE.Vector3(); camOff = new THREE.Vector3(); camUp = new THREE.Vector3(0, 1, 0); look = new THREE.Vector3();
  introS = 0; rivalFinished = false; done = false; private lastStateLabel = ''; private captionIdx = -1; private gauge: CanvasRenderingContext2D;
  autopilot = false; // QA hook: player flown by the AI pilot
  private eyeTmp = new THREE.Vector3();
  // scratch objects: the per-frame paths below allocate nothing
  private tq = new THREE.Quaternion(); private tq2 = new THREE.Quaternion(); private te = new THREE.Euler(); private one = new THREE.Vector3(1, 1, 1);
  private tv1 = new THREE.Vector3(); private tv2 = new THREE.Vector3(); private tv3 = new THREE.Vector3(); private tv4 = new THREE.Vector3(); private tc = new THREE.Color();
  private hudT = 0; private txt = new Map<string, string>();
  private setText(sel: string, v: string) { if (this.txt.get(sel) === v) return; this.txt.set(sel, v); $(sel).textContent = v; }

  constructor(public g: FlightHost) {
    this.fw = new FlightWorld(g.track, g.scene, g.quality, (l) => g.world.addLight(l));
    // draw-call reduction: bake static parts of each structure group (local space, so rotating groups stay valid)
    for (const c of this.fw.group.children) if ((c as THREE.Group).isGroup) g.world.mergeStatic(c, 2);
    g.world.mergeStatic(this.fw.group);
    this.gauge = $<HTMLCanvasElement>('#f-gauge').getContext('2d')!;
    $('#f-skip').addEventListener('pointerdown', (e) => { e.preventDefault(); this.skip(); });
  }

  start(id: ShipId) {
    const other: ShipId = id === 'ark' ? 'nomade' : 'ark';
    this.player = new FlightBody(id, FLIGHT[id], true); this.rival = new FlightBody(other, FLIGHT[other], false);
    this.active = true; this.done = false; this.rivalFinished = false; this.time = 0; this.introT = 0; this.introS = 0; this.physics = false; this.acc = 0; this.captionIdx = -1;
    this.fw.group.visible = true; this.fw.setActiveBeacon(0);
    this.g.scene.fog = new THREE.FogExp2('#050a14', 0.000035);
    this.g.camera.near = 0.3; this.g.camera.far = 60000; this.g.camera.updateProjectionMatrix();
    Object.values(this.g.trails).flat().forEach((t) => t.reset()); this.g.particles.clear(); this.g.smoke.clear(); this.g.exhaust.clear();
    for (const k of ['ark', 'nomade'] as ShipId[]) this.g.models[k].root.visible = true;
    this.placeOnPath(0); this.rival.pos.copy(this.formation()); this.rival.quat.copy(this.player.quat);
    this.camPos.copy(this.player.pos).add(new THREE.Vector3(40, 10, 30));
    $('#f-caption').textContent = ''; $('#fhud').classList.add('intro'); this.g.show('intro');
  }
  stop() {
    this.active = false; this.fw.group.visible = false;
    this.g.scene.fog = new THREE.FogExp2('#050a14', 0.00045); this.g.camera.near = 0.1; this.g.camera.far = 9000; this.g.camera.updateProjectionMatrix();
    if (document.pointerLockElement) document.exitPointerLock();
  }
  /** Jump straight to the handover point of the opening sequence. */
  skip() { if (this.g.state === 'intro' && this.introT < INTRO.hand0) { while (this.introT < INTRO.hand0) { this.introT += 0.05; this.advancePath(0.05); } this.beginPhysics(); } }

  // ---------------------------------------------------------------- opening sequence
  private pathSpeed(t: number) { return 140 + smooth(t / INTRO.hand0) * 160; }
  private advancePath(dt: number) { this.introS += this.pathSpeed(this.introT) * dt; this.placeOnPath(this.introS); }
  private placeOnPath(s: number) {
    const P = this.fw.introPath; const L = P.getLength(); const u = clamp(s / L, 0, 1);
    const p = P.getPointAt(u), tan = P.getTangentAt(u);
    const m = new THREE.Matrix4().lookAt(p, p.clone().add(tan), new THREE.Vector3(0, 1, 0));
    this.player.pos.copy(p); this.player.quat.setFromRotationMatrix(m); this.player.vel.copy(tan).multiplyScalar(this.pathSpeed(this.introT));
    this.player.input.throttle = 1;
  }
  private formation() { const q = this.player.quat; return this.player.pos.clone().add(new THREE.Vector3(30, 6, 16).applyQuaternion(q)); }
  private beginPhysics() {
    if (this.physics) return; this.physics = true;
    this.rival.vel.copy(this.player.vel); this.rival.pos.copy(this.formation()); this.rival.quat.copy(this.player.quat);
  }

  // ---------------------------------------------------------------- per-frame
  frame(dt: number, t: number) {
    const st = this.g.state; const running = st === 'intro' || st === 'race';
    if (running) {
      if (st === 'intro') this.intro(dt);
      if (this.physics) { this.acc += dt; while (this.acc >= DT) { this.step(DT); this.acc -= DT; } this.time += st === 'race' ? dt : 0; }
      else { this.rival.pos.copy(this.formation()); this.rival.quat.copy(this.player.quat); this.rival.vel.copy(this.player.vel); }
    }
    const vr = this.g.vr?.presenting ? this.g.vr : null;
    // in VR the head is (by construction) at the ship: use the ship's current position so dust/sky never lag a frame
    const eye = vr ? this.eyeTmp.copy(this.player.pos) : this.g.camera.position;
    this.fw.update(t, eye, this.player.speed);
    this.g.world.update(t, t, eye); this.g.world.forest.update(t, eye, dt);
    this.g.world.skyGroup.position.copy(eye); this.g.world.updateLights(eye, dt);
    if (st !== 'paused') { this.placeShip(this.player, t, dt); this.placeShip(this.rival, t, dt); this.g.particles.update(dt); this.g.smoke.update(dt); this.g.exhaust.update(dt); }
    if (vr) { vr.update(dt, this, t); this.g.speedLines.obj.visible = false; } else { this.camera(dt, t); this.g.speedLines.obj.visible = true; }
    const p = this.player; const v = p.speed;
    this.g.speedLines.setColor(p.overdrive ? '#ffb070' : v > p.danger ? '#ffd0c0' : '#cfefff');
    this.g.speedLines.update(st === 'paused' ? 0 : dt, running ? Math.min(220, v * 0.32) : 0, v > p.danger || p.overdrive);
    this.g.sfx.engine(p.id, Math.min(1, v / (p.danger * 1.3)), running ? p.input.throttle : 0, clamp((v - p.danger) / p.danger, 0, 1), running, false, p.shielded, p.overdrive);
    this.g.sfx.ambient(0, running);
    this.hud(dt);
  }

  private intro(dt: number) {
    this.introT += dt; const t = this.introT;
    if (t < INTRO.hand0) this.advancePath(dt); else this.beginPhysics();
    const id = this.player.id; const name = SHIPS[id].name;
    const caps = [[0, `${name} · ${id === 'ark' ? 'Planetary Preservation Vessel' : 'Light Explorer'}`], [4.5, id === 'ark' ? 'Multi-ring fusion drives online' : 'Twin pod engines online'], [9, 'Approaching the Halo System'], [INTRO.hand0, 'Taking the controls — hold W to build speed, release to coast']] as [number, string][];
    let ci = 0; caps.forEach(([at], i) => { if (t >= at) ci = i; });
    if (ci !== this.captionIdx) { this.captionIdx = ci; const c = $('#f-caption'); c.classList.remove('show'); void c.offsetWidth; c.textContent = caps[ci][1]; c.classList.add('show'); if (this.g.vr) { this.g.vr.caption = caps[ci][1]; setTimeout(() => { if (this.g.vr) this.g.vr.caption = ''; }, 4200); } }
    if (t >= INTRO.end) { $('#fhud').classList.remove('intro'); this.g.show('race'); this.g.flash('MANUAL FLIGHT ENGAGED', 2.2); this.g.vr?.toast('MANUAL FLIGHT ENGAGED'); this.g.sfx.lap(false); }
  }

  /** Fixed-timestep simulation: inputs (with intro handover blend), AI, physics, beacons, ship contact. */
  step(dt: number) {
    const p = this.player, r = this.rival, F = this.fw; this.seed += dt;
    const target = (b: FlightBody) => this.navTarget(b);
    // player input: manual, blended with the guide during the handover window
    const w = this.g.state === 'intro' ? smooth((this.introT - INTRO.hand0) / (INTRO.hand1 - INTRO.hand0)) : 1;
    const kb = this.g.input.readFlight(dt); const vrIn = this.g.vr?.readFlight() ?? null;
    const manual: FlightInput = this.autopilot || p.finished ? noInput() : this.assist(p, vrIn ? { throttle: Math.max(vrIn.throttle, kb.throttle), brake: Math.max(vrIn.brake, kb.brake), yaw: THREE.MathUtils.clamp(vrIn.yaw + kb.yaw, -1, 1), pitch: THREE.MathUtils.clamp(vrIn.pitch + kb.pitch, -1, 1), special: vrIn.special || kb.special } : kb);
    if (this.autopilot || p.finished || w < 1) {
      this.helper.drive(p, target(p), F.grid, 0, this.inTunnel(p)); const a = p.input; const b = this.autopilot || p.finished ? a : manual;
      const k = this.autopilot || p.finished ? 0 : w;
      p.input = { throttle: k > 0.5 ? b.throttle : a.throttle, brake: k > 0.5 ? b.brake : 0, yaw: a.yaw * (1 - k) + b.yaw * k, pitch: a.pitch * (1 - k) + b.pitch * k, special: k > 0.9 && b.special };
    } else p.input = manual;
    const gap = (r.beacon - p.beacon) * 3000 + (target(p).distanceTo(p.pos) - target(r).distanceTo(r.pos));
    if (!r.finished) this.pilot.drive(r, target(r), F.grid, -gap, this.inTunnel(r)); else { r.input = noInput(); r.input.brake = 1; }
    for (const b of [p, r]) b.update(dt, F.grid, F.tube, this.seed + (b === r ? 3.3 : 0));
    // beacon progress
    for (const b of [p, r]) {
      if (b.finished) continue; const bc = F.beacons[b.beacon];
      if (b.pos.distanceTo(bc.pos) < bc.radius * 1.15 + b.spec.radius) {
        b.beacon++; b.events.push({ type: 'beacon', index: b.beacon });
        if (b.beacon >= F.beacons.length) { b.finished = true; b.finishTime = this.time; b.events.push({ type: 'finish' }); }
        if (b === p) F.setActiveBeacon(p.beacon);
      }
    }
    // ship-to-ship contact
    const d = this.tv1.subVectors(r.pos, p.pos); const rr = p.spec.radius + r.spec.radius; const dl = d.length();
    if (dl < rr && dl > 0.01) {
      const n = d.divideScalar(dl); const rel = this.tv2.subVectors(r.vel, p.vel).dot(n);
      const mp = p.shielded ? 6 : p.spec.mass, mr = r.shielded ? 6 : r.spec.mass;
      if (rel < 0) { const j = -1.6 * rel / (1 / mp + 1 / mr); p.vel.addScaledVector(n, -j / mp); r.vel.addScaledVector(n, j / mr); p.shake = r.shake = 0.6; p.events.push({ type: 'hit', severity: 0.3 }); }
      p.pos.addScaledVector(n, -(rr - dl) * 0.5); r.pos.addScaledVector(n, (rr - dl) * 0.5);
    }
    for (const b of [p, r]) this.events(b);
  }

  /** AI navigation target: line up with tunnel entrances, follow the corridor centreline inside, else the beacon. */
  private navTarget(b: FlightBody) {
    const F = this.fw; const bc = F.beacons[Math.min(b.beacon, F.beacons.length - 1)]; const T = this.g.track;
    if (this.inTunnel(b)) { const i = b.tubeHint.i; const j = Math.min(i + Math.max(25, Math.round(b.speed * 0.35)), Math.floor(T.N * 0.64) - 1); return T.pos[j].clone().addScaledVector(T.up[j], 2); }
    if (bc.tunnel) {
      const rel = b.pos.clone().sub(bc.pos); const along = rel.dot(bc.normal); const lateral = rel.clone().addScaledVector(bc.normal, -along).length();
      if (along < -15 && lateral > bc.radius * 0.6) return bc.pos.clone().addScaledVector(bc.normal, -Math.min(260, Math.max(70, -along * 0.6)));
    }
    return bc.pos;
  }
  /** Nav assist (default on for touch): when the stick is idle, gently steer toward the next beacon so a missed beacon is recoverable. */
  private assistPilot = new FlightPilot(1); private assistIn: FlightInput = noInput();
  private assist(p: FlightBody, inp: FlightInput) {
    if (!store.data.settings.navAssist || Math.abs(inp.yaw) > 0.05 || Math.abs(inp.pitch) > 0.05) return inp;
    const save = p.input; p.input = this.assistIn; this.assistPilot.drive(p, this.navTarget(p), this.fw.grid, 0, this.inTunnel(p)); p.input = save;
    return { ...inp, yaw: this.assistIn.yaw * 0.45, pitch: this.assistIn.pitch * 0.45 };
  }
  private inTunnel(b: FlightBody) { const hit = this.fw.tube.inside(b.pos, b.tubeHint); return !!hit && hit.e < 1.05; }

  private events(b: FlightBody) {
    const g = this.g;
    for (const e of b.events) {
      if (e.type === 'hit') { this.sparks(b, 12 + Math.round(e.severity * 50)); if (b.isPlayer) { g.vr?.impact(e.severity); g.sfx.hit(e.severity, b.id === 'ark'); $('#f-vig').className = 'vignette hit'; setTimeout(() => ($('#f-vig').className = 'vignette'), 220); } }
      if (!b.isPlayer) { if (e.type === 'finish') { this.rivalFinished = true; g.flash(`${SHIPS[b.id].name} REACHED THE HALO GATE`, 2.5); } continue; }
      if (e.type === 'special') { g.vr?.haptic('both', 0.6, 120); g.flash(b.id === 'ark' ? 'ENERGY SHIELD' : 'OVERDRIVE', 1); b.id === 'ark' ? g.sfx.shield() : g.sfx.overdrive(); }
      if (e.type === 'danger') g.sfx.tone(b.speed > b.danger * 1.3 ? 1250 : 940, 0.07, 'square', 0.07);
      if (e.type === 'beacon' && b.beacon < this.fw.beacons.length) { g.flash(`BEACON ${b.beacon}/${this.fw.beacons.length} · NEXT: ${this.fw.beacons[b.beacon].name.toUpperCase()}`, 1.6); g.sfx.checkpoint(); g.vr?.toast(`BEACON ${b.beacon} · NEXT ${this.fw.beacons[b.beacon].name.toUpperCase()}`); g.vr?.haptic('both', 0.35, 60); }
      if (e.type === 'finish') this.finish();
    }
    b.events.length = 0;
  }

  private finish() {
    if (this.done) return; this.done = true; const p = this.player; const won = !this.rivalFinished;
    const key = `${p.id}-flight`; const best = (store.data.best[key] ||= {}); const rec = !best.race || p.finishTime < best.race; if (rec) { best.race = p.finishTime; store.save(); }
    $('#r-title').textContent = won ? 'Victory' : 'Defeat'; $('#r-title').className = won ? 'win' : 'lose';
    $('#r-sub').textContent = won ? `${SHIPS[p.id].name} reached the Halo Gate first` : `${SHIPS[this.rival.id].name} got there first`;
    $('#r-table').innerHTML = `<tr><td>Beacons</td><td>${this.fw.beacons.length}/${this.fw.beacons.length}</td></tr><tr><td>Flight time</td><td>${fmt(p.finishTime)}${rec ? '<span class="rec">NEW RECORD</span>' : ''}</td></tr>`
      + `<tr><td>Top speed</td><td>${Math.round(p.topSpeed)} m/s (limit ${p.spec.danger})</td></tr><tr><td>Impacts</td><td>${p.hits}</td></tr><tr><td>Personal best</td><td>${fmt(best.race)}</td></tr>`;
    setTimeout(() => { if (this.active) { this.g.show('results'); this.g.sfx.result(won); } }, 1200);
  }

  private sparks(b: FlightBody, n: number) {
    const c = new THREE.Color('#ffb060'); for (let i = 0; i < n; i++) this.g.particles.emit(b.pos, new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(60).addScaledVector(b.vel, 0.4), c, 0.4 + Math.random() * 0.5);
  }

  // ---------------------------------------------------------------- rendering helpers
  private placeShip(b: FlightBody, t: number, dt: number) {
    const m = this.g.models[b.id]; const v = b.speed; const over = v / b.danger;
    const q = this.tq.copy(b.quat).multiply(this.tq2.setFromEuler(this.te.set(-b.angVel.x * 0.12, 0, b.bank, 'YXZ')));
    m.root.matrixAutoUpdate = false; m.root.matrix.compose(b.pos, q, this.one); m.root.matrixWorldNeedsUpdate = true;
    // engine glow & flame grow with throttle and speed; white-hot past the limit; orange in Overdrive
    const thrust = Math.min(b.overdrive ? 2.6 : 1.7, 0.2 + b.input.throttle * 0.6 + Math.min(0.9, over * 0.5) + (b.overdrive ? 1.2 : 0));
    const fc = b.overdrive ? '#ff8a20' : over > 1 ? '#ffffff' : b.id === 'ark' ? '#ff7a1f' : '#7fe8ff';
    m.flames.forEach((f, i) => { f.scale.set(b.overdrive ? 1.4 : 1, b.overdrive ? 1.4 : 1, thrust * (0.85 + 0.3 * Math.sin(t * 50 + i))); (f.material as THREE.MeshBasicMaterial).color.set(fc); });
    m.sprites.forEach((sp, i) => { (sp.userData.sheet as { setFrame: (f: number) => void }).setFrame(t * 18 + i * 3); const k = sp.userData.base * (0.5 + thrust * 0.45); sp.scale.set(k, k * 1.4, 1); (sp.material as THREE.SpriteMaterial).color.set(fc); });
    const sh = m.shield.material as THREE.ShaderMaterial; sh.uniforms.k.value = b.shielded ? 1 : 0; sh.uniforms.t.value = t; m.shield.visible = b.shielded;
    // exhaust ribbons + particles
    const back = this.tv1.set(0, 0, 1).applyQuaternion(q); const right = this.tv2.set(1, 0, 0).applyQuaternion(q);
    const offs = b.id === 'ark' ? OFFS_ARK : OFFS_NOM;
    this.g.trails[b.id].forEach((tr, i) => {
      const lp = this.tv3.set(offs[i][0], 0, offs[i][1]).applyMatrix4(m.root.matrix);
      if (tr.last && tr.last.distanceTo(lp) > 60) tr.reset();
      tr.color.set(fc); tr.intensity = Math.min(0.85, 0.2 + b.input.throttle * 0.35 + Math.min(1, over) * 0.3); tr.width = (b.id === 'ark' ? 0.45 : 0.16) * (1 + Math.min(0.5, over * 0.5)); tr.maxLen = (b.id === 'ark' ? 11 : 8) * (1 + Math.min(0.6, v / 800)); tr.push(lp, right);
    });
    const rate = Math.round((b.input.throttle ? 3 : 0.6) * (1 + Math.min(1, over)) * dt * 60 * (this.g.quality === 'low' ? 0.5 : 1));
    const col = this.tc.set(fc).multiplyScalar(b.id === 'ark' ? 0.35 : 0.8);
    for (let j = 0; j < rate; j++) {
      const o = offs[j % 2]; const pp = this.tv3.set(o[0], 0, o[1] + 0.5).applyMatrix4(m.root.matrix);
      const vel = this.tv4.copy(b.vel).multiplyScalar(0.85).addScaledVector(back, b.id === 'ark' ? 10 : 25); vel.x += (Math.random() - .5) * 4; vel.y += (Math.random() - .5) * 4; vel.z += (Math.random() - .5) * 4;
      (b.id === 'ark' ? this.g.smoke : this.g.exhaust).emit(pp, vel, col, b.id === 'ark' ? 0.9 : 0.5);
    }
  }

  private camera(dt: number, t: number) {
    const cam = this.g.camera; const p = this.player; const v = p.speed;
    const fwd = p.forward.clone(); const up = new THREE.Vector3(0, 1, 0).applyQuaternion(p.quat);
    const st = SHIPS[p.id]; const intro = this.g.state === 'intro' && this.introT < INTRO.hand0;
    let wantPos: THREE.Vector3, wantLook: THREE.Vector3;
    if (intro) {
      const it = this.introT; const right = new THREE.Vector3(1, 0, 0).applyQuaternion(p.quat);
      if (it < 4.5) { const a = it * 0.35 + 0.6; wantPos = p.pos.clone().addScaledVector(right, Math.cos(a) * 26).addScaledVector(fwd, Math.sin(a) * 26 - 6).addScaledVector(up, 6); }
      else if (it < 9) wantPos = p.pos.clone().addScaledVector(right, -22).addScaledVector(up, -3).addScaledVector(fwd, 10 - (it - 4.5) * 4);
      else wantPos = p.pos.clone().addScaledVector(fwd, -st.camBack * (2.4 - (it - 9) / 4.5 * 1.2)).addScaledVector(up, st.camUp * 2);
      wantLook = p.pos.clone().addScaledVector(fwd, it < 9 ? 4 : 30);
      const off = wantPos.sub(p.pos); this.camOff.lerp(off, 1 - Math.exp(-dt * (it < 0.1 ? 60 : 2.2))); this.camUp.lerp(up, 1 - Math.exp(-dt * 3)).normalize();
      this.camPos.copy(p.pos).add(this.camOff); this.look.copy(wantLook);
    } else if (this.g.camMode === 'cockpit') {
      const c = st.cockpit; this.camPos.copy(new THREE.Vector3(c.x, c.y, c.z).applyMatrix4(this.g.models[p.id].root.matrix));
      this.look.copy(this.camPos).addScaledVector(fwd, 60); this.camUp.copy(up);
    } else {
      // chase: offset from the ship (never lags behind at extreme speed), stretches with velocity, looks along momentum
      const k = 1 + Math.min(0.6, v / 1500);
      const off = fwd.clone().multiplyScalar(-st.camBack * k).addScaledVector(up, st.camUp * (1 + Math.min(0.4, v / 2000)));
      this.camOff.lerp(off, 1 - Math.exp(-dt * 5)); this.camPos.copy(p.pos).add(this.camOff);
      const velDir = v > 5 ? p.vel.clone().normalize() : fwd;
      this.look.copy(p.pos).addScaledVector(fwd, 22).addScaledVector(velDir, 14);
      this.camUp.lerp(up, 1 - Math.exp(-dt * 4)).normalize();
    }
    const over = Math.max(0, v / p.danger - 1); const amp = p.shake * 0.8 + over * 0.5 + (p.overdrive ? 0.15 : 0);
    const shake = new THREE.Vector3(Math.sin(t * 37) + Math.sin(t * 61) * 0.5, Math.sin(t * 43 + 1) + Math.sin(t * 71) * 0.5, 0).multiplyScalar(amp * 0.35);
    cam.position.copy(this.camPos).add(shake.applyQuaternion(cam.quaternion)); cam.up.copy(this.camUp); cam.lookAt(this.look);
    const fov = 64 + 24 * clamp(v / (p.danger * 1.5), 0, 1) + (p.overdrive ? 8 : 0) + (intro ? -6 : 0);
    cam.fov += (fov - cam.fov) * Math.min(1, dt * 3); cam.updateProjectionMatrix();
    this.g.models[p.id].root.visible = this.g.camMode !== 'cockpit' || intro;
  }

  // ---------------------------------------------------------------- HUD
  private hud(dt: number) {
    const p = this.player, r = this.rival, F = this.fw; const v = p.speed; const D = p.danger; const N = F.beacons.length;
    const bi0 = Math.min(p.beacon, N - 1); this.marker($('#f-mark'), F.beacons[bi0].pos, `${(F.beacons[bi0].pos.distanceTo(p.pos) / 1000).toFixed(1)} km`); this.marker($('#f-rmark'), r.pos, '');
    this.hudT -= dt; if (this.hudT > 0) return; this.hudT = 1 / 15;
    this.setText('#f-speed', String(Math.round(v)));
    const label = p.state === 'thrust' ? 'THRUST' : p.state === 'brake' ? 'BRAKE' : p.state === 'reverse' ? 'REVERSE' : 'COAST';
    if (label !== this.lastStateLabel) { this.lastStateLabel = label; $('#f-state').textContent = label; $('#f-state').className = 'fstate ' + label.toLowerCase(); }
    // throttle indicator: thrust output (up) vs drag/brake (down), centred
    const acc = clamp(p.accel / p.spec.thrust, -1, 1);
    const bar = $('#f-acc'); bar.style.height = Math.abs(acc) * 50 + '%'; bar.style.bottom = acc >= 0 ? '50%' : 50 - Math.abs(acc) * 50 + '%'; bar.className = acc >= 0 ? 'pos' : 'neg';
    $('#f-thr').classList.toggle('on', p.input.throttle > 0);
    // danger banner
    const z = v > D * 1.3 ? 'CRITICAL VELOCITY · STEERING SEVERELY DEGRADED' : v > D ? 'OVERSPEED · RELEASE THROTTLE TO REGAIN CONTROL' : '';
    const dz = $('#f-danger'); dz.textContent = z; dz.classList.toggle('show', !!z); dz.classList.toggle('crit', v > D * 1.3);
    $('#f-vig').classList.toggle('over', v > D);
    // gauge
    const g = this.gauge; const W = 200, cx = 100, cy = 104, R = 82; const max = D * 1.7; const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
    const ang = (x: number) => a0 + (a1 - a0) * clamp(x / max, 0, 1);
    g.clearRect(0, 0, W, W); g.lineWidth = 10; g.lineCap = 'butt';
    const arc = (from: number, to: number, c: string) => { g.strokeStyle = c; g.beginPath(); g.arc(cx, cy, R, ang(from), ang(to)); g.stroke(); };
    arc(0, D * 0.75, 'rgba(63,230,255,0.35)'); arc(D * 0.75, D, 'rgba(255,200,60,0.55)'); arc(D, max, 'rgba(255,60,60,0.6)');
    g.lineWidth = 10; arc(0, Math.min(v, max), v > D ? '#ff4040' : v > D * 0.75 ? '#ffc83c' : '#3fe6ff');
    g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); const na = ang(v); g.moveTo(cx + Math.cos(na) * (R - 22), cy + Math.sin(na) * (R - 22)); g.lineTo(cx + Math.cos(na) * (R + 8), cy + Math.sin(na) * (R + 8)); g.stroke();
    g.fillStyle = 'rgba(255,255,255,0.6)'; g.font = '10px sans-serif'; g.textAlign = 'center';
    g.fillText('LIMIT ' + Math.round(D), cx + Math.cos(ang(D)) * (R + 16), cy + Math.sin(ang(D)) * (R + 16));
    // objective & rival
    const bi = Math.min(p.beacon, N - 1); const b = F.beacons[bi]; const dist = b.pos.distanceTo(p.pos);
    this.setText('#f-beacon', p.finished ? 'HALO GATE REACHED' : `BEACON ${p.beacon + 1}/${N} · ${b.name.toUpperCase()} · ${(dist / 1000).toFixed(2)} km`);
    this.setText('#f-time', fmt(this.time));
    const rd = r.pos.distanceTo(p.pos); const ahead = r.beacon > p.beacon || (r.beacon === p.beacon && F.beacons[Math.min(r.beacon, N - 1)].pos.distanceTo(r.pos) < dist);
    this.setText('#f-rival', `${SHIPS[r.id].name} · ${Math.min(r.beacon + 1, N)}/${N} · ${(rd / 1000).toFixed(2)} km ${ahead ? 'AHEAD' : 'BEHIND'}`);
    // ability
    const sp = p.specialT > 0 ? p.specialT / (p.id === 'ark' ? 4 : 2.6) : 1 - p.specialCd / (p.id === 'ark' ? 13 : 11);
    $('#f-ab').style.width = sp * 100 + '%'; this.setText('#f-abname', `${p.id === 'ark' ? 'ENERGY SHIELD' : 'OVERDRIVE'} · ${p.specialT > 0 ? 'ACTIVE' : p.specialCd <= 0 ? 'READY [SHIFT]' : p.specialCd.toFixed(1) + 's'}`);
    // world-space markers projected to screen (beacon + rival); clamp to the edge when off-screen

    void dt;
  }
  private marker(el: HTMLElement, world: THREE.Vector3, text: string) {
    const v = world.clone().project(this.g.camera); const behind = v.z > 1;
    let x = v.x, y = v.y;
    // behind the camera: pin to the left/right edge on the side to turn toward (not an ambiguous top/bottom corner)
    if (behind) { const l = world.clone().applyMatrix4(this.g.camera.matrixWorldInverse); x = l.x >= 0 ? 1 : -1; y = THREE.MathUtils.clamp(l.y / Math.max(1, Math.abs(l.z)), -0.5, 0.5); }
    el.classList.toggle('behind', behind);
    const off = behind || Math.abs(x) > 0.92 || y > 0.55 || y < -0.85; // keep clear of the top HUD panels
    if (off) { const k = Math.max(Math.abs(x) / 0.92, y > 0 ? y / 0.55 : -y / 0.85, 1e-6); x /= k; y /= k; }
    el.style.left = ((x + 1) / 2) * innerWidth + 'px'; el.style.top = ((1 - y) / 2) * innerHeight + 'px';
    el.classList.toggle('edge', off); el.style.setProperty('--rot', Math.atan2(-y, x) + 'rad');
    const lbl = el.querySelector('span'); if (lbl) lbl.textContent = text;
  }
}
