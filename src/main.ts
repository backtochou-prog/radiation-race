import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Track, SECTION_NAMES } from './track';
import { World } from './world';
import { SHIPS, ShipId, ShipModel, loadShip } from './ships';
import { Racer } from './racer';
import { AIDriver } from './ai';
import { Input } from './input';
import { Sfx } from './audio';
import { SpeedLines, Particles } from './effects';
import { store, fmt } from './storage';

type State = 'menu' | 'settings' | 'select' | 'countdown' | 'race' | 'paused' | 'results';
const LAPS = 3; const DT = 1 / 120;
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;

class Game {
  renderer: THREE.WebGLRenderer; composer: EffectComposer; renderPass: RenderPass; bloom: UnrealBloomPass;
  scene = new THREE.Scene(); camera = new THREE.PerspectiveCamera(70, 1, 0.1, 9000);
  preview = new THREE.Scene(); previewCam = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
  track = new Track(); world!: World; input = new Input(); sfx = new Sfx();
  models: Record<ShipId, ShipModel> = {} as Record<ShipId, ShipModel>; previewModels: Record<ShipId, ShipModel> = {} as Record<ShipId, ShipModel>;
  state: State = 'menu'; chosen: ShipId = 'nomade';
  player!: Racer; rival!: Racer; ai = new AIDriver(0.85); autopilot: AIDriver | null = null;
  raceTime = 0; countdown = 0; acc = 0; clock = new THREE.Clock(); t = 0;
  camMode = store.data.settings.camera; speedLines: SpeedLines; particles: Particles;
  camPos = new THREE.Vector3(); camUp = new THREE.Vector3(0, 1, 0); lastSection = -1; flashT = 0; rivalPhaseShown = false;
  private v1 = new THREE.Vector3(); private v2 = new THREE.Vector3(); private v3 = new THREE.Vector3(); private v4 = new THREE.Vector3();

  constructor() {
    const canvas = $<HTMLCanvasElement>('#gl');
    const mobile = matchMedia('(pointer:coarse)').matches;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !mobile, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, mobile ? 1.25 : 1.75));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.05;
    const pm = new THREE.PMREMGenerator(this.renderer); const env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = env; this.scene.environmentIntensity = 0.35; this.preview.environment = env; this.preview.environmentIntensity = 0.8;
    this.world = new World(this.track, this.scene, store.data.settings.quality);
    this.scene.add(this.camera);
    this.speedLines = new SpeedLines(this.camera); this.particles = new Particles(this.scene);
    this.composer = new EffectComposer(this.renderer); this.renderPass = new RenderPass(this.scene, this.camera);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.75, 0.5, 0.82);
    this.composer.addPass(this.renderPass); this.composer.addPass(this.bloom); this.composer.addPass(new OutputPass());
    this.buildPreview();
    addEventListener('resize', () => this.resize()); this.resize();
    this.bindUI();
    this.input.onPress = (c) => this.onKey(c);
    this.sfx.setVolume(store.data.settings.volume);
  }

  async init() {
    const [a, n] = await Promise.all([loadShip('ark'), loadShip('nomade')]);
    this.models.ark = a; this.models.nomade = n; this.scene.add(a.root, n.root);
    const [pa, pn] = await Promise.all([loadShip('ark'), loadShip('nomade')]);
    this.previewModels.ark = pa; this.previewModels.nomade = pn;
    pa.root.position.set(-5.5, 0, 0); pn.root.position.set(5.5, 0, 0); pn.root.scale.setScalar(1.5); this.preview.add(pa.root, pn.root);
    $('#loading').classList.add('hidden');
    this.setupRace(this.chosen); // parks ships on the grid for menu flyby
    this.show('menu');
    this.renderer.setAnimationLoop(() => this.frame());
  }

  // ---------- UI ----------
  bindUI() {
    document.querySelectorAll<HTMLButtonElement>('[data-act]').forEach((b) => b.addEventListener('click', () => { this.sfx.start(); this.sfx.blip(660, 0.08); this.act(b.dataset.act!); }));
    document.querySelectorAll<HTMLElement>('.card').forEach((c) => {
      const s = SHIPS[c.dataset.ship as ShipId];
      const bar = (k: string, v: number) => `<div class="stat">${k}<div><i style="width:${v * 100}%"></i></div></div>`;
      c.innerHTML = `<h3>${s.name}</h3><p>${s.tagline}</p>${bar('TOP SPEED', s.bars.speed)}${bar('ACCEL', s.bars.accel)}${bar('HANDLING', s.bars.handling)}${bar('ARMOUR', s.bars.armour)}<div class="abil">SPACE · ${s.special} — ${s.specialDesc}</div>`;
      c.addEventListener('click', () => { if (this.chosen === c.dataset.ship) this.act('go'); else this.pick(c.dataset.ship as ShipId); });
    });
    const S = store.data.settings;
    const cam = $<HTMLSelectElement>('#set-camera'), q = $<HTMLSelectElement>('#set-quality'), vol = $<HTMLInputElement>('#set-volume');
    cam.value = S.camera; q.value = S.quality; vol.value = String(S.volume);
    cam.onchange = () => { S.camera = this.camMode = cam.value as 'chase'; store.save(); };
    q.onchange = () => { S.quality = q.value as 'high'; store.save(); };
    vol.oninput = () => { S.volume = +vol.value; this.sfx.setVolume(S.volume); store.save(); };
    $('#t-pause').addEventListener('pointerdown', () => this.act(this.state === 'paused' ? 'resume' : 'pause'));
    if (matchMedia('(pointer:coarse)').matches) document.body.classList.add('touch');
  }
  pick(id: ShipId) { this.chosen = id; document.querySelectorAll('.card').forEach((c) => c.classList.toggle('sel', (c as HTMLElement).dataset.ship === id)); this.sfx.blip(id === 'ark' ? 300 : 520, 0.1); }
  show(id: State) {
    for (const s of ['menu', 'settings', 'select', 'pause', 'results']) $('#' + s).classList.toggle('hidden', s !== (id === 'paused' ? 'pause' : id));
    const racing = id === 'race' || id === 'countdown' || id === 'paused';
    $('#hud').classList.toggle('hidden', !racing);
    $('#touch').classList.toggle('hidden', !(racing && document.body.classList.contains('touch')));
    $('#countdown').classList.toggle('hidden', id !== 'countdown');
    this.state = id;
    if (id === 'menu') this.renderRecords();
    if (id === 'select') this.pick(this.chosen);
  }
  renderRecords() {
    const b = store.data.best; const r = (['ark', 'nomade'] as ShipId[]).filter((k) => b[k]?.race).map((k) => `${SHIPS[k].name} ${fmt(b[k].race)} · lap ${fmt(b[k].lap)}`);
    $('#records').textContent = r.length ? 'BEST — ' + r.join('   |   ') : '';
  }
  act(a: string) {
    switch (a) {
      case 'select': this.show('select'); break;
      case 'settings': this.show('settings'); break;
      case 'menu': this.setupRace(this.chosen); this.show('menu'); break;
      case 'go': case 'restart': this.startRace(this.chosen); break;
      case 'pause': if (this.state === 'race' || this.state === 'countdown') { this.pausedFrom = this.state; this.show('paused'); } break;
      case 'resume': if (this.state === 'paused') { this.show(this.pausedFrom); this.clock.getDelta(); } break;
    }
  }
  pausedFrom: State = 'race';
  onKey(code: string) {
    this.sfx.start();
    if (code === 'Escape') { if (this.state === 'race' || this.state === 'countdown') this.act('pause'); else if (this.state === 'paused') this.act('resume'); else if (this.state === 'select' || this.state === 'settings') this.act('menu'); }
    if (code === 'KeyC' && (this.state === 'race' || this.state === 'countdown')) { this.camMode = this.camMode === 'chase' ? 'cockpit' : 'chase'; store.data.settings.camera = this.camMode; store.save(); }
    if (this.state === 'select') {
      if (code === 'ArrowLeft' || code === 'KeyA') this.pick('ark'); if (code === 'ArrowRight' || code === 'KeyD') this.pick('nomade');
      if (code === 'Enter' || code === 'Space') this.act('go');
    } else if (this.state === 'menu' && code === 'Enter') this.act('select');
    else if (this.state === 'results' && code === 'Enter') this.act('restart');
  }

  // ---------- race ----------
  setupRace(id: ShipId) {
    const other: ShipId = id === 'ark' ? 'nomade' : 'ark';
    this.player = new Racer(SHIPS[id], true, LAPS); this.rival = new Racer(SHIPS[other], false, LAPS);
    this.player.u = -6; this.rival.u = 6; this.player.dist = this.rival.dist = 4;
    this.track.obstacles.forEach((o) => { o.alive = true; this.world.setObstacleVisible(o.index, true); });
    this.raceTime = 0; this.lastSection = -1; this.particles.clear(); this.ai = new AIDriver(0.85);
  }
  startRace(id: ShipId) {
    this.setupRace(id); this.countdown = 3.999; this.show('countdown'); this.clock.getDelta();
    this.camPos.copy(this.track.point(-30, 0, 12)); this.flash('');
  }
  finishRace() {
    const p = this.player, r = this.rival; const won = p.finishTime > 0 && (!r.finished || p.finishTime <= r.finishTime);
    const best = Math.min(...p.lapTimes); const rec = store.submit(p.stats.id, p.finishTime, best);
    $('#r-title').textContent = won ? 'Victory' : 'Defeat'; $('#r-title').className = won ? 'win' : 'lose';
    $('#r-sub').textContent = won ? `${p.stats.name} claims the Halo Run` : `${r.stats.name} crossed the line first`;
    const rows = p.lapTimes.map((t, i) => `<tr><td>Lap ${i + 1}</td><td>${fmt(t)}${t === best && rec.lap ? '<span class="rec">BEST LAP</span>' : ''}</td></tr>`).join('');
    const rivalT = r.finished ? fmt(r.finishTime) : `+${((p.finishTime - r.lapStart) > 0 ? 'still racing' : '')}`;
    $('#r-table').innerHTML = `<tr><td>Position</td><td>${won ? '1st' : '2nd'} / 2</td></tr>${rows}<tr><td><b>Total</b></td><td><b>${fmt(p.finishTime)}</b>${rec.race ? '<span class="rec">NEW RECORD</span>' : ''}</td></tr><tr><td>${r.stats.name}</td><td>${r.finished ? rivalT : 'still racing'}</td></tr><tr><td>Personal best</td><td>${fmt(store.data.best[p.stats.id]?.race)}</td></tr>`;
    this.show('results'); this.sfx.blip(won ? 880 : 220, 0.6, 'triangle', 0.3);
  }
  flash(text: string, dur = 1.4) { const f = $('#h-flash'); f.textContent = text; f.classList.toggle('show', !!text); this.flashT = dur; }

  step(dt: number) {
    const p = this.player, r = this.rival, T = this.track;
    if (this.autopilot) this.autopilot.drive(p, r, T, dt); else this.input.read(p.ctrl);
    this.ai.drive(r, p, T, dt);
    this.raceTime += dt;
    for (const racer of [p, r]) racer.update(dt, T, this.raceTime);
    this.collide(p, r);
    // obstacles respawn
    for (const o of T.obstacles) if (!o.alive && (o.respawn -= dt) <= 0) { o.alive = true; this.world.setObstacleVisible(o.index, true); }
    for (const racer of [p, r]) this.handleEvents(racer);
    if (p.finished && this.state === 'race' && !this.autopilotHold) this.finishRace();
  }
  autopilotHold = false;

  collide(a: Racer, b: Racer) {
    const T = this.track; const L = T.length;
    for (const me of [a, b]) {
      const s = T.wrap(me.dist); const phase = me.stats.id === 'nomade' && me.specialActive; const shield = me.stats.id === 'ark' && me.specialActive;
      for (const o of T.obstacles) {
        if (!o.alive) continue; let ds = o.s - s; if (ds > L / 2) ds -= L; if (ds < -L / 2) ds += L;
        const rr = o.r + me.stats.radius * 0.8; if (Math.abs(ds) > rr) continue;
        const du = me.u - o.u; if (ds * ds + du * du > rr * rr) continue;
        if (phase) continue;
        if (shield) { o.alive = false; o.respawn = 8; this.world.setObstacleVisible(o.index, false); me.speed *= 0.97; me.events.push('smash'); continue; }
        const sgn = du >= 0 ? 1 : -1; me.u = o.u + sgn * Math.sqrt(Math.max(0, rr * rr - ds * ds)) + sgn * 0.1;
        me.latVel = sgn * 16; me.speed *= me.stats.mass > 1.5 ? 0.72 : 0.55; me.stunT = 0.45; me.shake = 1; me.events.push('hit');
        o.alive = false; o.respawn = 3; this.world.setObstacleVisible(o.index, false);
      }
    }
    // ship vs ship
    const ds = b.dist - a.dist, du = b.u - a.u, rr = a.stats.radius + b.stats.radius;
    if (Math.abs(ds) < rr && Math.abs(du) < rr && !(a.stats.id === 'nomade' && a.specialActive) && !(b.stats.id === 'nomade' && b.specialActive)) {
      const sgn = du >= 0 ? 1 : -1; const ma = a.stats.mass, mb = b.stats.mass; const push = (rr - Math.abs(du)) * 0.5;
      a.u -= sgn * push * (mb / (ma + mb)) * 2; b.u += sgn * push * (ma / (ma + mb)) * 2;
      a.latVel -= sgn * 12 * mb / ma; b.latVel += sgn * 12 * ma / mb;
      if (a.shake < 0.3) { a.shake = 0.5; b.shake = 0.5; a.events.push('wall'); }
    }
    // Ark pulse shove
    for (const [me, other] of [[a, b], [b, a]] as [Racer, Racer][]) {
      if (me.stats.id === 'ark' && me.specialActive && Math.abs(other.dist - me.dist) < 22 && Math.abs(other.u - me.u) < 16 && other.stunT <= 0) {
        other.latVel += Math.sign(other.u - me.u || 1) * 28; other.speed *= 0.82; other.stunT = 0.8; other.shake = 1; other.events.push('shoved');
      }
    }
  }

  handleEvents(r: Racer) {
    for (const e of r.events) {
      if (r.isPlayer) {
        if (e === 'checkpoint') { this.flash('CHECKPOINT', 0.9); this.sfx.blip(990, 0.12); }
        if (e === 'lap') { this.flash(r.lap === LAPS - 1 ? 'FINAL LAP' : `LAP ${r.lap + 1}`); this.sfx.blip(740, 0.25, 'triangle'); }
        if (e === 'gate') this.sfx.blip(1320, 0.1, 'sine', 0.12);
        if (e === 'special') { this.flash(r.stats.special, 0.9); this.sfx.blip(r.stats.id === 'ark' ? 160 : 1100, 0.4, 'sawtooth', 0.2); }
        if (e === 'hit' || e === 'wall') this.sfx.thud();
        if (e === 'shoved') this.flash('SHOVED!', 0.8);
        if (e === 'smash') this.sfx.blip(90, 0.25, 'square', 0.3);
      }
      if (e === 'hit' || e === 'smash') this.sparks(r, 30);
      if (e === 'finish' && !r.isPlayer && !this.player.finished) this.flash(`${r.stats.name} FINISHED`, 2);
    }
    r.events.length = 0;
  }
  sparks(r: Racer, n: number) {
    const p = this.track.point(r.dist + r.stats.radius, r.u, 0, this.v1); const c = new THREE.Color('#ffb060');
    for (let i = 0; i < n; i++) this.particles.emit(p, this.v2.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(30), c, 0.6 + Math.random() * 0.4);
  }

  // ---------- render ----------
  placeShip(r: Racer, m: ShipModel, t: number) {
    const T = this.track; const bob = Math.sin(t * 2 + (r.isPlayer ? 0 : 1)) * 0.25;
    const mat = T.matrix(r.dist, r.u, bob, 1);
    const yaw = -Math.atan2(r.latVel, Math.max(10, r.speed)) * 0.8; const bank = -r.steerVis * (r.stats.id === 'ark' ? 0.25 : 0.55) - r.latVel * 0.01;
    const local = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0, yaw, bank, 'YXZ'));
    m.root.matrixAutoUpdate = false; m.root.matrix.copy(mat).multiply(local); m.root.matrixWorldNeedsUpdate = true;
    const thrust = 0.3 + 0.7 * r.ctrl.throttle * (0.4 + 0.6 * r.speed / r.stats.maxSpeed) + (r.boosting ? 0.9 : 0);
    m.flames.forEach((f, i) => { const k = thrust * (0.9 + 0.2 * Math.sin(t * 40 + i)); f.scale.set(1, 1, k); (f.material as THREE.MeshBasicMaterial).color.set(r.boosting ? '#ffd0a0' : '#ff7a1f'); });
    const sh = m.shield.material as THREE.MeshBasicMaterial; sh.opacity = r.specialActive ? 0.16 + Math.sin(t * 20) * 0.06 : 0; m.shield.rotation.y = t * 2;
    // phase slip ghosting
    const ph = r.stats.id === 'nomade' && r.specialActive;
    if (m.root.userData.ghost !== ph) {
      m.root.userData.ghost = ph;
      m.root.traverse((o) => { const mm = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (!mm || o === m.shield || m.flames.includes(o as THREE.Mesh) || !(mm as THREE.MeshStandardMaterial).isMeshStandardMaterial) return;
        mm.transparent = ph; mm.opacity = ph ? 0.35 : 1; mm.needsUpdate = true; });
    }
    // engine trail
    if (r.speed > 5 && Math.random() < 0.9) {
      const back = this.v3.set(0, 0, 1).applyMatrix4(new THREE.Matrix4().extractRotation(m.root.matrix));
      const pp = this.v4.setFromMatrixPosition(m.root.matrix).addScaledVector(back, r.stats.id === 'ark' ? 5 : 3);
      this.particles.emit(pp.add(this.v2.set((Math.random() - .5) * 2, (Math.random() - .5), (Math.random() - .5) * 2)), back.clone().multiplyScalar(4), new THREE.Color(r.boosting ? '#ffc890' : '#ff6a20').multiplyScalar(0.7), 0.5);
    }
  }

  updateCamera(dt: number, t: number) {
    const T = this.track; const p = this.player;
    if (this.state === 'menu' || this.state === 'settings') {
      const s = t * 40; const pos = T.point(s, Math.sin(t * 0.2) * 30, 18 + Math.sin(t * 0.13) * 10); const look = T.point(s + 80, 0, 0);
      this.camera.position.copy(pos); this.camera.up.copy(this.v1.copy(T.up[T.idx(s)])); this.camera.lookAt(look); this.camera.fov = 65; this.camera.updateProjectionMatrix(); return;
    }
    const st = p.stats; const up = this.v1.copy(T.up[T.idx(p.dist)]);
    const shake = p.shake * 0.6; const sx = (Math.random() - 0.5) * shake, sy = (Math.random() - 0.5) * shake;
    let target: THREE.Vector3, look: THREE.Vector3;
    if (this.camMode === 'cockpit') {
      const c = st.cockpit; target = new THREE.Vector3(c.x, c.y, c.z).applyMatrix4(this.models[st.id].root.matrix);
      look = T.point(p.dist + 40, p.u + p.latVel * 0.3, c.y);
      this.camPos.copy(target); this.camUp.copy(up).applyAxisAngle(T.tan[T.idx(p.dist)], -p.steerVis * 0.12);
    } else {
      target = T.point(p.dist - st.camBack - p.speed * 0.03, p.u * 0.85, st.camUp); look = T.point(p.dist + 18, p.u, 1);
      if (this.camPos.distanceTo(target) > 60) this.camPos.copy(target);
      this.camPos.lerp(target, 1 - Math.exp(-dt * 8)); this.camUp.lerp(up, 1 - Math.exp(-dt * 4)).normalize();
    }
    this.camera.position.copy(this.camPos).add(this.v3.set(sx, sy, 0)); this.camera.up.copy(this.camUp); this.camera.lookAt(look);
    const fov = 68 + Math.min(1, p.speed / 110) * 10 + (p.boosting ? 8 : 0); this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 4); this.camera.updateProjectionMatrix();
    this.models[st.id].root.visible = this.camMode !== 'cockpit';
  }

  updateHUD() {
    const p = this.player, r = this.rival;
    $('#h-speed').textContent = String(Math.round(p.speed * 4));
    $('#h-lap').textContent = `${Math.min(LAPS, p.lap + 1)}/${LAPS}`;
    const ahead = p.finished ? (!r.finished || p.finishTime <= r.finishTime) : r.finished ? false : p.dist >= r.dist;
    $('#h-pos').textContent = ahead ? '1st' : '2nd';
    $('#h-time').textContent = fmt(this.raceTime);
    const gap = (p.dist - r.dist) / Math.max(20, p.speed); $('#h-gap').textContent = (gap >= 0 ? '+' : '−') + Math.abs(gap).toFixed(1);
    $('#h-boost').style.width = p.energy + '%';
    const sp = p.specialActive ? (p.specialT / p.stats.specialDuration) : 1 - p.specialCd / p.stats.specialCooldown;
    $('#h-special').style.width = sp * 100 + '%'; $('#h-special').parentElement!.classList.toggle('ready', p.specialCd <= 0);
    $('#h-spname').textContent = p.specialCd <= 0 ? `${p.stats.special} · READY` : p.stats.special;
    const sec = this.track.section(p.dist);
    if (sec !== this.lastSection) { this.lastSection = sec; const e = $('#h-section'); e.textContent = SECTION_NAMES[sec]; e.classList.add('show'); setTimeout(() => e.classList.remove('show'), 2500); }
    this.drawMinimap();
  }
  private mm?: { pts: [number, number][] };
  drawMinimap() {
    const cv = $<HTMLCanvasElement>('#minimap'); const g = cv.getContext('2d')!; const T = this.track;
    const map = (v: THREE.Vector3): [number, number] => [80 + v.x / 900 * 72, 80 + v.z / 900 * 72];
    if (!this.mm) { this.mm = { pts: [] }; for (let i = 0; i < T.N; i += 32) this.mm.pts.push(map(T.pos[i])); }
    g.clearRect(0, 0, 160, 160); g.lineWidth = 3;
    const cols = ['#3fe6ff', '#ff8a33', '#7dffb0']; const pts = this.mm.pts;
    for (let i = 0; i < pts.length; i++) { const j = (i + 1) % pts.length; g.strokeStyle = cols[T.section(i * 32 / T.N * T.length)]; g.globalAlpha = 0.5; g.beginPath(); g.moveTo(...pts[i]); g.lineTo(...pts[j]); g.stroke(); }
    g.globalAlpha = 1;
    const dot = (r: Racer, c: string, s: number) => { const [x, y] = map(T.point(r.dist, r.u, 0)); g.fillStyle = c; g.beginPath(); g.arc(x, y, s, 0, 7); g.fill(); };
    dot(this.rival, '#c0c8d4', 4); dot(this.player, '#ff7a1f', 5);
  }

  buildPreview() {
    this.preview.background = new THREE.Color('#05080f');
    const key = new THREE.DirectionalLight('#ffe0c0', 3); key.position.set(5, 8, 6); this.preview.add(key);
    const rim = new THREE.DirectionalLight('#3fe6ff', 2.5); rim.position.set(-6, 3, -8); this.preview.add(rim);
    this.preview.add(new THREE.HemisphereLight('#4a6c9a', '#100804', 0.6));
    const floor = new THREE.Mesh(new THREE.CircleGeometry(30, 64), new THREE.MeshStandardMaterial({ color: '#0a0f18', metalness: 0.8, roughness: 0.4 }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = -2.2; this.preview.add(floor);
    [-5.5, 5.5].forEach((x) => { const ring = new THREE.Mesh(new THREE.RingGeometry(4.6, 4.75, 64), new THREE.MeshBasicMaterial({ color: '#ff7a1f', side: THREE.DoubleSide })); ring.rotation.x = -Math.PI / 2; ring.position.set(x, -2.18, 0); this.preview.add(ring); });
    this.previewCam.position.set(0, 6, 19); this.previewCam.lookAt(0, -0.5, 0);
  }

  resize() {
    const w = innerWidth, h = innerHeight; this.renderer.setSize(w, h, false); this.composer.setSize(w, h);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.previewCam.aspect = w / h; this.previewCam.position.set(0, 6, w < h ? 34 : 19); this.previewCam.lookAt(0, -0.5, 0); this.previewCam.updateProjectionMatrix();
  }

  frame() {
    const dt = Math.min(0.05, this.clock.getDelta()); this.t += dt; const t = this.t;
    if (this.state === 'countdown') {
      const before = Math.ceil(this.countdown); this.countdown -= dt; const now = Math.ceil(this.countdown);
      const cd = $('#countdown'); cd.textContent = now > 0 ? String(Math.min(3, now)) : 'GO';
      if (now !== before) this.sfx.blip(now > 0 ? 440 : 880, 0.25, 'square', 0.2);
      if (this.countdown <= 0) { this.show('race'); this.flash('GO', 0.8); this.raceTime = 0; this.player.lapStart = this.rival.lapStart = 0; }
    } else if (this.state === 'race') {
      this.acc += dt; while (this.acc >= DT) { this.step(DT); this.acc -= DT; }
    }
    if (this.flashT > 0 && (this.flashT -= dt) <= 0) $('#h-flash').classList.remove('show');
    if (this.state === 'select') {
      this.previewModels.ark.root.rotation.y = t * 0.4; this.previewModels.nomade.root.rotation.y = -t * 0.5 + 1;
      const sel = this.chosen; (['ark', 'nomade'] as ShipId[]).forEach((k) => { const m = this.previewModels[k].root; m.position.y = (k === sel ? 0.6 : 0) + Math.sin(t * 1.5 + (k === 'ark' ? 0 : 2)) * 0.15; m.updateMatrix(); this.previewModels[k].flames.forEach((f) => f.scale.set(1, 1, k === sel ? 1 : 0.4)); });
      this.renderPass.scene = this.preview; this.renderPass.camera = this.previewCam;
    } else {
      this.world.update(t);
      this.placeShip(this.player, this.models[this.player.stats.id], t); this.placeShip(this.rival, this.models[this.rival.stats.id], t);
      this.particles.update(dt);
      this.updateCamera(dt, t);
      this.speedLines.update(dt, this.state === 'race' ? this.player.speed : 0, this.player.boosting);
      if (this.state === 'race' || this.state === 'countdown' || this.state === 'paused') this.updateHUD();
      this.renderPass.scene = this.scene; this.renderPass.camera = this.camera;
      this.sfx.engine(Math.min(1, this.player.speed / 110), this.player.boosting, this.player.stats.id === 'ark', this.state === 'race' || this.state === 'countdown');
    }
    if (store.data.settings.quality === 'high') this.composer.render(); else this.renderer.render(this.renderPass.scene, this.renderPass.camera);
  }
}

const game = new Game();
game.init();
// test/debug hook
(window as unknown as { __rr: Game }).__rr = game;
