import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Track, SECTION_NAMES } from './track';
import { World } from './world';
import { buildSpecies, TREE_SPECIES, treeMaterials, exportSpeciesGLB } from './trees';
import { SHIPS, ShipId, ShipModel, loadShip } from './ships';
import { Racer } from './racer';
import { AIDriver } from './ai';
import { Input } from './input';
import { Sfx } from './audio';
import { SpeedLines, Particles, Trail, Shockwaves, SheetBursts } from './effects';
import { spriteSheet, iconUrl, setAnisotropy, initKTX2, texturesIdle, texStats } from './texlib';
import { shipOptions } from './ships';
import { setSeason, Season } from './trees';
import { FlightMode } from './flightmode';
import { VRCockpit } from './vr';
import { store, fmt } from './storage';

type State = 'menu' | 'settings' | 'select' | 'intro' | 'countdown' | 'race' | 'paused' | 'results';
const LAPS = 3; const DT = 1 / 120;
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;

class Game {
  renderer: THREE.WebGLRenderer; composer: EffectComposer; renderPass: RenderPass; bloom: UnrealBloomPass;
  scene = new THREE.Scene(); camera = new THREE.PerspectiveCamera(70, 1, 0.1, 9000);
  preview = new THREE.Scene(); previewCam = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
  track = new Track(); world!: World; input = new Input(); sfx = new Sfx();
  models: Record<ShipId, ShipModel> = {} as Record<ShipId, ShipModel>; previewModels: Record<ShipId, ShipModel> = {} as Record<ShipId, ShipModel>;
  state: State = 'menu'; chosen: ShipId = 'nomade';
  /** true once init() has built every world and the HD textures are in (state alone starts as 'menu') */
  ready = false;
  /** 'flight' = open-space Free Flight (main mode), 'race' = original Halo Run circuit */
  mode: 'flight' | 'race' = 'flight'; flight!: FlightMode; vr!: VRCockpit;
  get quality() { return store.data.settings.quality; }
  player!: Racer; rival!: Racer; ai = new AIDriver(0.85); autopilot: AIDriver | null = null;
  raceTime = 0; countdown = 0; acc = 0; clock = new THREE.Clock(); t = 0;
  camMode = store.data.settings.camera; speedLines: SpeedLines; particles: Particles; smoke: Particles; exhaust: Particles; waves: Shockwaves; bursts: SheetBursts;
  trails: Record<ShipId, Trail[]> = { ark: [], nomade: [] }; shakeT = 0; fovKick = 0; hitFlash = 0; splitText = '';
  camPos = new THREE.Vector3(); camUp = new THREE.Vector3(0, 1, 0); lastSection = -1; flashT = 0; rivalPhaseShown = false;
  private v1 = new THREE.Vector3(); private v2 = new THREE.Vector3(); private v3 = new THREE.Vector3(); private v4 = new THREE.Vector3();

  constructor() {
    const canvas = $<HTMLCanvasElement>('#gl');
    const mobile = matchMedia('(pointer:coarse)').matches;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !mobile, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, mobile ? 1.25 : 1.75));
    this.renderer.info.autoReset = false; this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.05;
    const pm = new THREE.PMREMGenerator(this.renderer); const env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = env; this.scene.environmentIntensity = 0.35; this.preview.environment = env; this.preview.environmentIntensity = 0.8;
    setAnisotropy(this.renderer.capabilities.getMaxAnisotropy());
    // HD KTX2 tier: 2K on desktop High quality; 1K on phones, standalone headsets (Quest) and Performance quality
    const lowTier = store.data.settings.quality !== 'high' || matchMedia('(pointer:coarse)').matches || /OculusBrowser|Quest|Pico/i.test(navigator.userAgent);
    const q = new URLSearchParams(location.search).get('tex'); // debug/compare: ?tex=png | high | low
    if (q !== 'png') initKTX2(this.renderer, q === 'high' || q === 'low' ? q : lowTier ? 'low' : 'high', this.scene, this.preview);
    setSeason(store.data.settings.season as Season);
    this.world = new World(this.track, this.scene, store.data.settings.quality);
    this.scene.add(this.camera);
    this.speedLines = new SpeedLines(this.camera); // library sprite sheets: 26 sparks, 25 exhaust (Ark smoke + Nomade jets), 27 shield bursts
    this.particles = new Particles(this.scene, 1200, 0.6, spriteSheet('26_Spark_Sprites'), 16);
    this.smoke = new Particles(this.scene, 900, 1.6, spriteSheet('25_Exhaust_Sprites'), 8);
    this.exhaust = new Particles(this.scene, 700, 0.5, spriteSheet('25_Exhaust_Sprites'), 14);
    this.bursts = new SheetBursts(this.scene, () => spriteSheet('27_Shield_Effect_Sprites')); this.waves = new Shockwaves(this.scene);
    this.composer = new EffectComposer(this.renderer); this.renderPass = new RenderPass(this.scene, this.camera);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.75, 0.5, 0.82);
    this.composer.addPass(this.renderPass); this.composer.addPass(this.bloom); this.composer.addPass(new OutputPass());
    this.buildPreview();
    addEventListener('resize', () => this.resize()); this.resize();
    this.bindUI();
    this.input.onPress = (c) => this.onKey(c);
    const S0 = store.data.settings; this.sfx.vol = { master: S0.volume, sfx: S0.sfxVolume, ambient: S0.ambientVolume };
  }

  async init() {
    // glass transmission re-renders the whole scene: race ships use opacity-mapped glass, the select-screen previews get real transmission
    shipOptions.transmission = false;
    const [a, n] = await Promise.all([loadShip('ark'), loadShip('nomade')]);
    this.models.ark = a; this.models.nomade = n; this.scene.add(a.root, n.root);
    // exhaust ribbons: one per Ark engine pair side, one per Nomade nacelle
    this.trails.ark = [0, 1].map(() => new Trail(this.scene, 7));
    this.trails.nomade = [0, 1].map(() => new Trail(this.scene, 7));
    shipOptions.transmission = store.data.settings.quality === 'high';
    const [pa, pn] = await Promise.all([loadShip('ark'), loadShip('nomade')]);
    this.previewModels.ark = pa; this.previewModels.nomade = pn;
    pa.root.position.set(-5.5, 0, 0); pn.root.position.set(5.5, 0, 0); pn.root.scale.setScalar(1.5); this.preview.add(pa.root, pn.root);
    this.setupRace(this.chosen); // parks ships on the grid for menu flyby
    this.vr = new VRCockpit(this.renderer, this.scene, this.camera, this.sfx);
    this.vr.onExit = () => { this.vrPerf(false); if (this.flight.active && (this.state === 'race' || this.state === 'intro')) this.act('pause'); };
    this.flight = new FlightMode(this as never);
    optimizeMaterials(this.scene);
    const vrBtn = $<HTMLButtonElement>('#vr-btn');
    const vrLabel = () => { vrBtn.disabled = !this.vr.supported; vrBtn.textContent = this.vr.supported ? 'VR Cockpit (Quest)' : 'VR Cockpit · no headset detected'; };
    vrLabel(); document.addEventListener('vr-support', vrLabel);
    vrBtn.addEventListener('click', () => { if (!this.vr.supported) return; this.sfx.start(); this.mode = 'flight'; this.vr.enter(() => { this.vrPerf(true); this.flight.start(this.chosen); }).catch((e) => { console.warn('VR session failed', e); this.flash('VR session could not start'); }); });
    await texturesIdle(15000); // every world (track, open space, ships) has requested its HD textures by now
    $('#loading').classList.add('hidden');
    this.show('menu'); this.ready = true;
    this.renderer.setAnimationLoop(() => this.frame());
  }

  // ---------- UI ----------
  bindUI() {
    document.querySelectorAll<HTMLButtonElement>('[data-act]').forEach((b) => b.addEventListener('click', () => { this.sfx.start(); this.sfx.ui(); this.act(b.dataset.act!); }));
    document.querySelectorAll<HTMLElement>('.card').forEach((c) => {
      const s = SHIPS[c.dataset.ship as ShipId];
      const bar = (k: string, v: number) => `<div class="stat">${k}<div><i style="width:${v * 100}%"></i></div></div>`;
      c.innerHTML = `<img class="icon" src="${iconUrl(s.id)}" alt="" /><h3>${s.name}</h3><p>${s.tagline}</p>${bar('TOP SPEED', s.bars.speed)}${bar('ACCEL', s.bars.accel)}${bar('HANDLING', s.bars.handling)}${bar('ARMOUR', s.bars.armour)}<div class="abil">SPACE · ${s.special} — ${s.specialDesc}</div>`;
      c.addEventListener('click', () => { if (this.chosen === c.dataset.ship) this.act('go'); else this.pick(c.dataset.ship as ShipId); });
    });
    const S = store.data.settings;
    const cam = $<HTMLSelectElement>('#set-camera'), q = $<HTMLSelectElement>('#set-quality'), vol = $<HTMLInputElement>('#set-volume');
    const sfxV = $<HTMLInputElement>('#set-sfx'), ambV = $<HTMLInputElement>('#set-amb');
    cam.value = S.camera; q.value = S.quality; vol.value = String(S.volume); sfxV.value = String(S.sfxVolume); ambV.value = String(S.ambientVolume);
    const assistSel = $<HTMLSelectElement>('#set-assist'); assistSel.value = S.navAssist ? '1' : '0'; assistSel.onchange = () => { S.navAssist = assistSel.value === '1'; store.save(); };
    const seasonSel = $<HTMLSelectElement>('#set-season'); seasonSel.value = S.season;
    seasonSel.onchange = () => { S.season = seasonSel.value as Season; setSeason(S.season); store.save(); };
    sfxV.oninput = () => { S.sfxVolume = +sfxV.value; this.sfx.setVolume('sfx', S.sfxVolume); store.save(); this.sfx.tone(520, 0.08); };
    ambV.oninput = () => { S.ambientVolume = +ambV.value; this.sfx.setVolume('ambient', S.ambientVolume); store.save(); };
    cam.onchange = () => { S.camera = this.camMode = cam.value as 'chase'; store.save(); };
    q.onchange = () => { S.quality = q.value as 'high'; store.save(); };
    vol.oninput = () => { S.volume = +vol.value; this.sfx.setVolume('master', S.volume); store.save(); };
    $('#gl').addEventListener('click', () => { if (this.mode === 'flight' && (this.state === 'race' || this.state === 'intro') && !document.body.classList.contains('touch') && !document.pointerLockElement) $('#gl').requestPointerLock?.(); });
    $('#t-pause').addEventListener('pointerdown', () => this.act(this.state === 'paused' ? 'resume' : 'pause'));
    if (matchMedia('(pointer:coarse)').matches || 'ontouchstart' in window) document.body.classList.add('touch');
    $('#t-cam').addEventListener('pointerdown', (e) => { e.preventDefault(); this.onKey('KeyC'); });
    // touch-first niceties: unlock audio on first tap, try fullscreen + landscape when a race starts
    addEventListener('pointerdown', () => this.sfx.start(), { once: true });
    const orient = () => $('#rotate').classList.toggle('hidden', !(document.body.classList.contains('touch') && innerHeight > innerWidth && ['race', 'countdown', 'paused', 'intro'].includes(this.state)));
    addEventListener('resize', orient); this.orient = orient;
  }
  /** Quest 2 budget while presenting: shorter forest LOD/cull ranges, fewer exhaust particles (post-processing is already skipped). */
  vrPerf(on: boolean) {
    const f = this.world.forest; f.hiDist = on ? 45 : store.data.settings.quality === 'high' ? 120 : 70; f.farDist = on ? 450 : store.data.settings.quality === 'high' ? 900 : 600;
    this.smoke.points.visible = !on || true; this.renderer.setPixelRatio(on ? 1 : Math.min(devicePixelRatio, matchMedia('(pointer:coarse)').matches ? 1.25 : 1.75));
  }
  /** Dynamic resolution: if frames run slow for ~1.5 s drop the pixel ratio a step (min 0.6); recover when there is headroom. */
  private frameEma = 1 / 60; private resT = 0; private prScale = 1;
  dynamicResolution(dt: number) {
    if (this.renderer.xr.isPresenting) return;
    this.frameEma += (dt - this.frameEma) * 0.05; this.resT += dt; if (this.resT < 1.5) return; this.resT = 0;
    const base = Math.min(devicePixelRatio, matchMedia('(pointer:coarse)').matches ? 1.25 : 1.75); let k = this.prScale;
    if (this.frameEma > 1 / 40) k = Math.max(0.6 / base, k - 0.15); else if (this.frameEma < 1 / 55) k = Math.min(1, k + 0.1);
    if (k !== this.prScale) { this.prScale = k; this.renderer.setPixelRatio(base * k); this.composer.setPixelRatio?.(base * k); }
  }
  orient: () => void = () => {};
  pick(id: ShipId) { this.chosen = id; document.querySelectorAll('.card').forEach((c) => c.classList.toggle('sel', (c as HTMLElement).dataset.ship === id)); this.sfx.blip(id === 'ark' ? 300 : 520, 0.1); }
  show(id: State) {
    for (const s of ['menu', 'settings', 'select', 'pause', 'results']) $('#' + s).classList.toggle('hidden', s !== (id === 'paused' ? 'pause' : id));
    const racing = id === 'race' || id === 'countdown' || id === 'paused' || id === 'intro';
    const fl = this.mode === 'flight';
    $('#hud').classList.toggle('hidden', !racing || fl); $('#fhud').classList.toggle('hidden', !racing || !fl);
    document.body.classList.toggle('flightmode', fl);
    $('#touch').classList.toggle('hidden', !(racing && document.body.classList.contains('touch')));
    $('#countdown').classList.toggle('hidden', id !== 'countdown');
    this.state = id; this.orient();
    if (id === 'menu') this.renderRecords();
    if (id === 'select') this.pick(this.chosen);
  }
  renderRecords() {
    const b = store.data.best; const r = (['ark', 'nomade'] as ShipId[]).filter((k) => b[k]?.race).map((k) => `${SHIPS[k].name} ${fmt(b[k].race)} · lap ${fmt(b[k].lap)}`);
    $('#records').textContent = r.length ? 'BEST — ' + r.join('   |   ') : '';
  }
  act(a: string) {
    switch (a) {
      case 'select': if (this.state === 'paused' || this.state === 'results') { if (this.flight.active) this.flight.stop(); } else this.mode = 'race'; this.show('select'); break;
      case 'flight': this.mode = 'flight'; this.show('select'); break;
      case 'settings': this.show('settings'); break;
      case 'menu': if (this.flight.active) this.flight.stop(); this.setupRace(this.chosen); this.show('menu'); break;
      case 'go': case 'restart': this.goFullscreen(); if (this.mode === 'flight') this.flight.start(this.chosen); else { if (this.flight.active) this.flight.stop(); this.startRace(this.chosen); } break;
      case 'pause': if (this.state === 'race' || this.state === 'countdown' || this.state === 'intro') { this.pausedFrom = this.state; this.show('paused'); } break;
      case 'resume': if (this.state === 'paused') { this.show(this.pausedFrom); this.clock.getDelta(); } break;
    }
  }
  pausedFrom: State = 'race';
  goFullscreen() {
    if (!document.body.classList.contains('touch') || document.fullscreenElement) return;
    document.documentElement.requestFullscreen?.().then(() => (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.('landscape').catch(() => {})).catch(() => {});
  }
  onKey(code: string) {
    this.sfx.start();
    if (code === 'Enter' && this.state === 'intro') this.flight.skip();
    if (code === 'Escape') { if (this.state === 'race' || this.state === 'countdown' || this.state === 'intro') this.act('pause'); else if (this.state === 'paused') this.act('resume'); else if (this.state === 'select' || this.state === 'settings') this.act('menu'); }
    if (code === 'KeyC' && (this.state === 'race' || this.state === 'countdown' || this.state === 'intro')) { this.camMode = this.camMode === 'chase' ? 'cockpit' : 'chase'; store.data.settings.camera = this.camMode; store.save(); }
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
    this.raceTime = 0; this.track.time = 0; this.lastSection = -1; this.particles.clear(); this.smoke.clear(); this.exhaust.clear(); this.ai = new AIDriver(0.97); this.splitText = ''; Object.values(this.trails).flat().forEach((t) => t.reset());
  }
  startRace(id: ShipId) {
    if (this.flight?.active) this.flight.stop(); this.mode = 'race'; // the race owns its mode (flight is the default)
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
    this.show('results'); this.sfx.result(won);
  }
  flash(text: string, dur = 1.4) { const f = $(this.mode === 'flight' ? '#h-flash2' : '#h-flash'); f.textContent = text; f.classList.toggle('show', !!text); this.flashT = dur; }

  step(dt: number) {
    const p = this.player, r = this.rival, T = this.track;
    if (this.autopilot) this.autopilot.drive(p, r, T, dt); else this.input.read(p.ctrl);
    this.ai.drive(r, p, T, dt);
    this.raceTime += dt; T.time = this.raceTime;
    for (const racer of [p, r]) racer.update(dt, T, this.raceTime);
    this.collide(p, r);
    for (const o of T.obstacles) if (!o.alive && (o.respawn -= dt) <= 0) { o.alive = true; this.world.setObstacleVisible(o.index, true); }
    for (const racer of [p, r]) this.handleEvents(racer);
    if (p.finished && this.state === 'race' && !this.autopilotHold) this.finishRace();
  }
  autopilotHold = false;

  collide(a: Racer, b: Racer) {
    const T = this.track; const L = T.length;
    for (const me of [a, b]) {
      const s = T.wrap(me.dist);
      for (const o of T.obstacles) {
        if (!o.alive) continue; let ds = o.s - s; if (ds > L / 2) ds -= L; if (ds < -L / 2) ds += L;
        const rr = o.r + me.stats.radius * 0.8; if (Math.abs(ds) > rr) continue;
        const ou = T.obstacleU(o); const du = me.u - ou; if (ds * ds + du * du > rr * rr) continue;
        const sgn = du >= 0 ? 1 : -1;
        if (me.shielded) { o.alive = false; o.respawn = 8; this.world.setObstacleVisible(o.index, false); me.impact(0, sgn); me.events.push('smash'); this.sparks(me, 40, '#9fe8ff'); continue; }
        const h = Math.max(0, 1 - Math.abs(du) / rr); // 1 = dead centre
        me.u = ou + sgn * Math.sqrt(Math.max(0, rr * rr - ds * ds)) + sgn * 0.1;
        me.impact(h, sgn); this.sparks(me, 20 + Math.round(h * 40), '#ffb060');
        o.alive = false; o.respawn = 3; this.world.setObstacleVisible(o.index, false);
      }
      if (me.scraping && Math.random() < 0.6) this.wallSparks(me);
    }
    // ship vs ship: momentum exchange by mass; the shield repels without losing pace
    const ds = b.dist - a.dist, du = b.u - a.u, rr = a.stats.radius + b.stats.radius;
    if (Math.abs(ds) < rr && Math.abs(du) < rr) {
      const sgn = du >= 0 ? 1 : -1; const ma = a.shielded ? 6 : a.stats.mass, mb = b.shielded ? 6 : b.stats.mass; const push = (rr - Math.abs(du)) * 0.5;
      a.u -= sgn * push * (mb / (ma + mb)) * 2; b.u += sgn * push * (ma / (ma + mb)) * 2;
      a.latVel -= sgn * 14 * mb / ma; b.latVel += sgn * 14 * ma / mb;
      if (Math.abs(ds) < rr * 0.6) { const back = ds > 0 ? a : b; back.speed *= 1 - 0.04 * (back === a ? mb / ma : ma / mb); }
      if (a.shake < 0.3) { a.shake = 0.5; b.shake = 0.5; a.events.push('bump'); b.events.push('bump'); }
    }
  }

  handleEvents(r: Racer) {
    const heavy = r.stats.id === 'ark';
    for (const e of r.events) {
      if (r.isPlayer) {
        if (e === 'checkpoint') { this.split(); this.flash(`CHECKPOINT ${r.cpIndex}/4  ${this.splitText}`, 1.1); this.sfx.checkpoint(); this.world.pulseCheckpoint(r.cpIndex - 1); }
        if (e === 'lap') { this.flash(r.lap === LAPS - 1 ? 'FINAL LAP' : `LAP ${r.lap + 1}`); this.sfx.lap(r.lap === LAPS - 1); this.world.pulseCheckpoint(3); this.split(); }
        if (e === 'finish') this.world.pulseCheckpoint(3);
        if (e === 'gate') this.sfx.gate();
        if (e === 'pad') { this.sfx.pad(); this.fovKick = Math.max(this.fovKick, 6); this.flash('BOOST ZONE', 0.6); }
        if (e === 'boostStart') { this.sfx.boostStart(heavy); this.fovKick = Math.max(this.fovKick, heavy ? 3 : 5); }
        if (e === 'special') { this.flash(r.stats.special, 0.9); heavy ? this.sfx.shield() : this.sfx.overdrive(); this.fovKick = heavy ? 2 : 14; this.shakeT = 0.4; }
        if (e === 'hit') { this.sfx.hit(Math.min(1, r.shake), heavy); this.hitFlash = 0.25; }
        if (e === 'wall' || e === 'bump') this.sfx.wall();
        if (e === 'smash') this.sfx.smash();
      }
      if (e === 'special') this.activationFx(r);
      if (e === 'finish' && !r.isPlayer && !this.player.finished) this.flash(`${r.stats.name} FINISHED`, 2);
    }
    r.events.length = 0;
  }
  /** Lap / checkpoint split vs rival, shown under the timer. */
  split() {
    const p = this.player, r = this.rival; const gap = (r.dist - p.dist) / Math.max(20, p.speed);
    this.splitText = gap > 0 ? `−${gap.toFixed(2)}s lead` : `+${(-gap).toFixed(2)}s`;
  }
  activationFx(r: Racer) {
    const m = this.models[r.stats.id].root.matrix;
    if (r.stats.id === 'ark') {
      const flat = m.clone().multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
      this.waves.spawn(flat, '#5fd0ff', 7, 0.8); this.bursts.spawn(new THREE.Vector3().setFromMatrixPosition(m), 16, 0.7, '#9fe8ff');
      this.sparks(r, 50, '#7fe0ff');
    } else {
      const back = m.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0.2, 2.6));
      this.waves.spawn(back, '#ff7a1f', 3, 0.6); this.waves.spawn(back.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, 3)), '#ffd0a0', 2, 0.45);
    }
  }
  sparks(r: Racer, n: number, color = '#ffb060') {
    const p = this.track.point(r.dist + r.stats.radius, r.u, 0, this.v1).clone(); const c = new THREE.Color(color);
    for (let i = 0; i < n; i++) this.particles.emit(p, this.v2.set(Math.random() - 0.5, Math.random() - 0.3, Math.random() - 0.5).normalize().multiplyScalar(15 + Math.random() * 35).addScaledVector(this.track.tan[this.track.idx(r.dist)], r.speed * 0.6), c, 0.4 + Math.random() * 0.5);
  }
  wallSparks(r: Racer) {
    const side = Math.sign(r.u); const p = this.track.point(r.dist, r.u + side * r.stats.radius * 0.7, -0.5, this.v1).clone(); const c = new THREE.Color('#ffd27a');
    const tan = this.track.tan[this.track.idx(r.dist)];
    for (let i = 0; i < 3; i++) this.particles.emit(p, this.v2.copy(tan).multiplyScalar(r.speed * (0.4 + Math.random() * 0.4)).add(this.v3.set(Math.random() - 0.5, Math.random(), Math.random() - 0.5).multiplyScalar(8)), c, 0.3 + Math.random() * 0.3);
  }

  // ---------- render ----------
  private tmpM = new THREE.Matrix4(); private rotM = new THREE.Matrix4();
  placeShip(r: Racer, m: ShipModel, t: number, dt: number) {
    const T = this.track; const st = r.stats; const bob = Math.sin(t * (st.id === 'ark' ? 1.2 : 2.4) + (r.isPlayer ? 0 : 1)) * (st.id === 'ark' ? 0.15 : 0.25);
    const mat = T.matrix(r.dist, r.u, bob + (r.drift * 0.2), 1, this.tmpM);
    const yaw = -Math.atan2(r.latVel, Math.max(10, r.speed)) * 0.8 - r.steerIn * r.drift * (st.id === 'ark' ? 0.25 : 0.45);
    const pitch = (r.ctrl.throttle - r.ctrl.brake) * -0.03 - r.boostLevel * 0.04;
    m.root.matrixAutoUpdate = false; m.root.matrix.copy(mat).multiply(this.rotM.makeRotationFromEuler(new THREE.Euler(pitch, yaw, r.bank, 'YXZ'))); m.root.matrixWorldNeedsUpdate = true;
    // flames: Ark = steady orange torches; Nomade = blue-white jets that turn orange in Overdrive
    const od = r.overdrive; const thrust = 0.25 + 0.75 * r.ctrl.throttle * (0.4 + 0.6 * Math.min(1, r.speed / st.maxSpeed)) + r.boostLevel * 0.9 + (od ? 1.8 : 0);
    const fc = st.id === 'ark' ? (r.boostLevel > 0.3 ? '#ffc070' : '#ff7a1f') : od ? '#ff8a20' : r.boostLevel > 0.3 ? '#e8f8ff' : '#7fd8ff';
    m.flames.forEach((f, i) => { const k = thrust * (0.88 + 0.24 * Math.sin(t * (st.id === 'ark' ? 25 : 55) + i * 1.3)); f.scale.set(od ? 1.4 : 1, od ? 1.4 : 1, k); (f.material as THREE.MeshBasicMaterial).color.set(fc); });
    // animated flame sprite sheets at the nozzles, sized by thrust
    m.sprites.forEach((sp, i) => { const sh = sp.userData.sheet as { setFrame: (f: number) => void }; sh.setFrame(t * 18 + i * 3); const b = sp.userData.base * (0.5 + thrust * 0.45);
      sp.scale.set(b, b * 1.4, 1); (sp.material as THREE.SpriteMaterial).color.set(fc); (sp.material as THREE.SpriteMaterial).opacity = Math.min(1, 0.3 + thrust * 0.4); });
    // energy shield: snaps open on activation, flickers as it expires
    const sh = m.shield.material as THREE.ShaderMaterial; const elapsed = st.specialDuration - r.specialT;
    let k = 0; if (r.shielded) { k = Math.min(1, elapsed * 4) * (r.specialT < 0.8 ? (Math.sin(t * 40) > 0 ? 1 : 0.3) : 1); }
    sh.uniforms.k.value = k; sh.uniforms.t.value = t; const pop = r.shielded ? 1 + Math.max(0, 0.3 - elapsed) * 1.5 : 1; m.shield.scale.set(pop, 0.55 * pop, pop); m.shield.visible = k > 0;
    // exhaust trails & particles
    const rot = new THREE.Matrix4().extractRotation(m.root.matrix); const back = this.v3.set(0, 0, 1).applyMatrix4(rot); const right = this.v4.set(1, 0, 0).applyMatrix4(rot);
    const trails = this.trails[st.id]; const offs = st.id === 'ark' ? [[-1.4, 4.6], [1.4, 4.6]] : [[-1.55, 2.6], [1.55, 2.6]];
    trails.forEach((tr, i) => {
      const lp = new THREE.Vector3(offs[i][0], 0.1, offs[i][1]).applyMatrix4(m.root.matrix);
      tr.color.set(od ? '#ff7a1f' : r.boostLevel > 0.3 ? st.trail.boost : st.trail.color);
      tr.intensity = Math.min(1, 0.25 + r.speed / st.maxSpeed * 0.5 + r.boostLevel * 0.4 + (od ? 0.6 : 0));
      tr.width = (st.id === 'ark' ? 0.45 : 0.14) * (od ? 2 : 1 + r.boostLevel * 0.5);
      if (tr.last && tr.last.distanceTo(lp) > 15) tr.reset();
      tr.push(lp, right);
    });
    if (r.speed > 3) {
      const n = Math.round(st.trail.rate * (1 + r.boostLevel * 2 + (od ? 4 : 0)) * dt * 60);
      const col = new THREE.Color(od ? '#ff8a30' : r.boostLevel > 0.3 ? st.trail.boost : st.trail.color);
      for (let j = 0; j < n; j++) {
        const o = offs[j % 2]; const pp = new THREE.Vector3(o[0], 0.1, o[1] + 0.5).applyMatrix4(m.root.matrix).add(this.v2.set((Math.random() - .5), (Math.random() - .5), (Math.random() - .5)).multiplyScalar(st.id === 'ark' ? 1.5 : 0.4));
        const vel = back.clone().multiplyScalar(st.id === 'ark' ? 6 : 18).add(this.v2.set(Math.random() - .5, Math.random() - .5, Math.random() - .5).multiplyScalar(st.id === 'ark' ? 4 : 1.5));
        if (st.id === 'ark') this.smoke.emit(pp, vel, col.clone().multiplyScalar(0.35), 0.9 + Math.random() * 0.5);
        else this.exhaust.emit(pp, vel, col.clone().multiplyScalar(0.8), od ? 0.9 : 0.4);
      }
    }
  }

  updateCamera(dt: number, t: number) {
    const T = this.track; const p = this.player;
    if (this.state === 'menu' || this.state === 'settings') {
      const s = t * 40; const pos = T.point(s, Math.sin(t * 0.2) * 30, 18 + Math.sin(t * 0.13) * 10); const look = T.point(s + 80, 0, 0);
      this.camera.position.copy(pos); this.camera.up.copy(this.v1.copy(T.up[T.idx(s)])); this.camera.lookAt(look); this.camera.fov = 65; this.camera.updateProjectionMatrix(); return;
    }
    const st = p.stats; const up = this.v1.copy(T.up[T.idx(p.dist)]);
    // layered-sine shake: impacts + ability kick + high-speed rumble
    this.shakeT = Math.max(0, this.shakeT - dt);
    const amp = p.shake * 0.7 + this.shakeT * 0.8 + Math.max(0, p.speed - 80) * 0.004 + (p.overdrive ? 0.12 : 0);
    const sx = (Math.sin(t * 37) + Math.sin(t * 61) * 0.5) * amp * 0.5, sy = (Math.sin(t * 43 + 1) + Math.sin(t * 71) * 0.5) * amp * 0.5;
    let look: THREE.Vector3;
    if (this.camMode === 'cockpit') {
      const c = st.cockpit; const target = new THREE.Vector3(c.x, c.y, c.z).applyMatrix4(this.models[st.id].root.matrix);
      look = T.point(p.dist + 40, p.u + p.latVel * 0.3, c.y);
      this.camPos.copy(target); this.camUp.copy(up).applyAxisAngle(T.tan[T.idx(p.dist)], p.bank * 0.4);
    } else {
      const target = T.point(p.dist - st.camBack - p.speed * 0.03 - p.boostLevel * 2, p.u * 0.85 - p.latVel * 0.04, st.camUp - p.boostLevel * 0.6);
      look = T.point(p.dist + 18 + p.speed * 0.08, p.u + p.latVel * 0.15, 1);
      if (this.camPos.distanceTo(target) > 60) this.camPos.copy(target);
      this.camPos.lerp(target, 1 - Math.exp(-dt * (st.id === 'ark' ? 6 : 9)));
      this.camUp.lerp(up.clone().applyAxisAngle(T.tan[T.idx(p.dist)], p.bank * 0.25), 1 - Math.exp(-dt * 4)).normalize();
    }
    this.camera.position.copy(this.camPos).add(this.v3.set(sx, sy, 0).applyQuaternion(this.camera.quaternion)); this.camera.up.copy(this.camUp); this.camera.lookAt(look);
    this.fovKick = Math.max(0, this.fovKick - dt * 12);
    const fov = 68 + Math.min(1, p.speed / 110) * 10 + p.boostLevel * 6 + (p.overdrive ? 8 : 0) + this.fovKick;
    this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 5); this.camera.updateProjectionMatrix();
    this.models[st.id].root.visible = this.camMode !== 'cockpit';
  }

  updateHUD(dt: number) {
    const p = this.player, r = this.rival;
    $('#h-speed').textContent = String(Math.round(p.speed * 4));
    const sb = $('#h-spdbar'); sb.style.width = Math.min(100, p.speed / (p.stats.maxSpeed * 1.4) * 100) + '%'; sb.classList.toggle('over', p.speed > p.stats.maxSpeed);
    $('#h-lap').textContent = `${Math.min(LAPS, p.lap + 1)}/${LAPS}`;
    const ahead = p.finished ? (!r.finished || p.finishTime <= r.finishTime) : r.finished ? false : p.dist >= r.dist;
    $('#h-pos').textContent = ahead ? '1st' : '2nd';
    $('#h-time').textContent = fmt(this.raceTime); $('#h-split').textContent = this.splitText;
    const gm = Math.round((p.dist - r.dist) * 10); $('#h-gap').textContent = (gm >= 0 ? '+' : '−') + Math.abs(gm) + ' m';
    $('#h-boost').style.width = p.energy + '%'; $('#h-boostpct').textContent = Math.round(p.energy) + '%';
    const sp = p.specialActive ? (p.specialT / p.stats.specialDuration) : 1 - p.specialCd / p.stats.specialCooldown;
    const spb = $('#h-special'); spb.style.width = sp * 100 + '%'; spb.parentElement!.classList.toggle('ready', p.specialCd <= 0); spb.parentElement!.classList.toggle('active', p.specialActive);
    $('#h-spname').textContent = p.specialActive ? `${p.stats.special} · ACTIVE` : p.specialCd <= 0 ? `${p.stats.special} · READY${document.body.classList.contains('touch') ? '' : ' [SPACE]'}` : `${p.stats.special} · ${p.specialCd.toFixed(1)}s`;
    // checkpoint progress pips (4 per lap)
    const cps = $('#h-cps'); if (cps.childElementCount !== LAPS * 4) cps.innerHTML = Array.from({ length: LAPS * 4 }, (_, i) => `<i class="${i % 4 === 0 && i ? 'lapgap' : ''}"></i>`).join('');
    const done = p.cpTotal; Array.from(cps.children).forEach((c, i) => { c.classList.toggle('done', i < done); c.classList.toggle('next', i === done); });
    const sec = this.track.section(p.dist);
    if (sec !== this.lastSection) { this.lastSection = sec; const e = $('#h-section'); e.textContent = SECTION_NAMES[sec]; e.classList.add('show'); setTimeout(() => e.classList.remove('show'), 2500); }
    this.hitFlash = Math.max(0, this.hitFlash - dt);
    $('#h-vignette').className = 'vignette ' + (this.hitFlash > 0 ? 'hit' : p.shielded ? 'shield' : p.overdrive ? 'overdrive' : p.boosting ? 'boost' : '');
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
    if (this.mode === 'flight' && this.flight.active && this.state !== 'select' && this.state !== 'menu' && this.state !== 'settings') {
      this.flight.frame(dt, t); this.dynamicResolution(dt);
      if (this.flashT > 0 && (this.flashT -= dt) <= 0) $('#h-flash2').classList.remove('show');
      this.renderPass.scene = this.scene; this.renderPass.camera = this.camera; this.renderer.info.reset();
      // WebXR: no post-processing (composer can't render stereo; also too costly on Quest 2)
      if (store.data.settings.quality === 'high' && !this.renderer.xr.isPresenting) this.composer.render(); else this.renderer.render(this.scene, this.camera);
      return;
    }
    this.world.skyGroup.position.copy(this.camera.position); this.world.updateLights(this.camera.position, dt);
    if (this.state === 'countdown') {
      const before = Math.ceil(this.countdown); this.countdown -= dt; const now = Math.ceil(this.countdown);
      const cd = $('#countdown'); cd.textContent = now > 0 ? String(Math.min(3, now)) : 'GO';
      if (now !== before) this.sfx.countdown(now <= 0);
      if (this.countdown <= 0) { this.show('race'); this.flash('GO', 0.8); this.raceTime = 0; this.player.lapStart = this.rival.lapStart = 0; }
    } else if (this.state === 'race') {
      this.acc += dt; while (this.acc >= DT) { this.step(DT); this.acc -= DT; }
    }
    if (this.flashT > 0 && (this.flashT -= dt) <= 0) $('#h-flash').classList.remove('show');
    const racing = this.state === 'race' || this.state === 'countdown' || this.state === 'paused';
    if (this.state === 'select') {
      this.previewModels.ark.root.rotation.y = t * 0.4; this.previewModels.nomade.root.rotation.y = -t * 0.5 + 1;
      const sel = this.chosen; (['ark', 'nomade'] as ShipId[]).forEach((k) => { const m = this.previewModels[k].root; m.position.y = (k === sel ? 0.6 : 0) + Math.sin(t * 1.5 + (k === 'ark' ? 0 : 2)) * 0.15; m.updateMatrix(); this.previewModels[k].flames.forEach((f) => { f.scale.set(1, 1, k === sel ? 1 : 0.4); (f.material as THREE.MeshBasicMaterial).color.set(k === 'ark' ? '#ff7a1f' : '#7fd8ff'); }); });
      this.renderPass.scene = this.preview; this.renderPass.camera = this.previewCam;
      this.sfx.engine(this.chosen, 0, 0, 0, false, false, false, false);
    } else {
      this.world.update(t, this.raceTime, this.camera.position);
      this.world.forest.update(t, this.camera.position, dt);
      if (this.state !== 'paused') {
        this.placeShip(this.player, this.models[this.player.stats.id], t, dt); this.placeShip(this.rival, this.models[this.rival.stats.id], t, dt);
        this.particles.update(dt); this.smoke.update(dt); this.exhaust.update(dt); this.waves.update(dt); this.bursts.update(dt);
      }
      this.updateCamera(dt, t);
      const p = this.player;
      this.speedLines.setColor(p.overdrive ? '#ffb070' : p.boostLevel > 0.3 ? '#ffe2c0' : '#cfefff');
      this.speedLines.update(this.state === 'paused' ? 0 : dt, this.state === 'race' ? p.speed + (p.overdrive ? 40 : 0) : 0, p.boostLevel > 0.3 || p.overdrive);
      const sec = this.track.section(racing ? p.dist : t * 40);
      this.world.sectionLight(sec, dt);
      if (racing) this.updateHUD(dt);
      this.renderPass.scene = this.scene; this.renderPass.camera = this.camera;
      const live = this.state === 'race' || this.state === 'countdown';
      this.sfx.engine(p.stats.id, Math.min(1, p.speed / 120), live ? p.ctrl.throttle : 0, p.boostLevel, live, p.scraping, p.shielded, p.overdrive);
      this.sfx.ambient(sec, racing);
    }
    this.renderer.info.reset();
    if (store.data.settings.quality === 'high') this.composer.render(); else this.renderer.render(this.renderPass.scene, this.renderPass.camera);
  }
}

/**
 * three.js draws transparent + DoubleSide materials in two passes and flips material.needsUpdate for each pass,
 * forcing a shader-program re-check every frame (measured: 19 materials, ~40 program lookups/10 frames, most of the
 * per-frame GC churn) and doubling their draw calls. Single-pass them: glass/foliage/fx sort fine in one pass here.
 */
export function optimizeMaterials(root: THREE.Object3D) {
  let n = 0;
  root.traverse((o) => { const ms = (o as THREE.Mesh).material; if (!ms) return; (Array.isArray(ms) ? ms : [ms]).forEach((m) => { if (m.transparent && m.side === THREE.DoubleSide && !m.forceSinglePass) { m.forceSinglePass = true; n++; } }); });
  return n;
}

const game = new Game();
game.init();
// test/debug hook
(window as unknown as { __rr: Game }).__rr = game;
(window as unknown as { __tex: unknown }).__tex = texStats;
(window as unknown as { __rrTrees: unknown }).__rrTrees = { buildSpecies, TREE_SPECIES, treeMaterials, exportSpeciesGLB };
