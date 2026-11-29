import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { XRControllerModelFactory } from 'three/examples/jsm/webxr/XRControllerModelFactory.js';
import { FlightInput, noInput, FlightBody } from './flight';
import type { FlightMode } from './flightmode';

/**
 * META QUEST 2 VR COCKPIT (WebXR).
 *
 * Built on the supplied Nomade_Quest2_Cockpit.glb (Z-up, +Y forward, metres → converted to three.js Y-up, −Z forward).
 * The cockpit rides on the player's FlightBody; the XR camera and both controllers live in a `seat` group so the
 * headset can be recentred onto the pilot's seated eye point at any time.
 *
 * Physical controls (grip/squeeze = grab, proximity based):
 *   right + left flight sticks → yaw (left/right) and pitch (forward/back) — either hand flies
 *   throttle lever (left console) → analog thrust forward of the detent, brake/reverse behind it; it stays where released
 * Tactile button panel (touch it directly, or point + trigger): CAM, RECENTER, ABILITY, LAYOUT, COMFORT, EXIT
 * Simplified layout: right trigger thrust, left trigger brake, right thumbstick yaw/pitch, A ability, B camera, Y recenter.
 * Haptics: feature-detected `gamepad.hapticActuators[0].pulse` (or `vibrationActuator`), rate-limited, scaled by a setting.
 */

const KIT = './assets/vr/';
type Hand = 'left' | 'right';
interface Ctrl { hand: Hand; ray: THREE.Group; grip: THREE.Group; source: XRInputSource | null; squeeze: boolean; trigger: boolean; grabbed: Grab | null; prevButtons: boolean[]; laser: THREE.Line; hover: Btn | null; }
interface Grab { kind: 'stickL' | 'stickR' | 'throttle'; pivot: THREE.Group; handle: THREE.Mesh; hand: Hand | null; x: number; y: number; twist0: number; twist: number; glow: THREE.MeshStandardMaterial; }
interface Btn { id: string; label: string; mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; press: number; hovered: boolean; action: () => void; }

export interface VRSettings { layout: 'physical' | 'simple'; vignette: number; haptics: number; turnComfort: 'smooth' | 'reduced'; view: 'cockpit' | 'external'; }

const EYE = new THREE.Vector3(0, 0.62, 0.7); // seated eye point in cockpit (three.js) coordinates

export class VRCockpit {
  supported = false; presenting = false; ready = false;
  rig = new THREE.Group(); seat = new THREE.Group(); cockpit = new THREE.Group(); kitRoot = new THREE.Group();
  ctrls: Ctrl[] = []; grabs: Grab[] = []; buttons: Btn[] = [];
  settings: VRSettings = { layout: 'physical', vignette: 0.6, haptics: 1, turnComfort: 'smooth', view: 'cockpit' };
  private screens: { main: THREE.CanvasTexture; left: THREE.CanvasTexture; right: THREE.CanvasTexture; hud: THREE.CanvasTexture } | null = null;
  private screenT = 0; private hapticT = 0; private vignette!: THREE.Mesh; private arrow!: THREE.Group; private ray = new THREE.Raycaster();
  private session: XRSession | null = null; private savedParent: THREE.Object3D | null = null;
  stats = { haptics: 0, grabs: 0, presses: 0, frames: 0, hapticAPI: 'none' as string };
  caption = ''; flash = ''; private flashT = 0;
  onExit: (() => void) | null = null;

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.PerspectiveCamera, private sfx: { tone: (f: number, d?: number, t?: OscillatorType, v?: number) => void }) {
    this.rig.add(this.cockpit, this.seat); this.cockpit.add(this.kitRoot); this.rig.visible = false; scene.add(this.rig);
    this.kitRoot.rotation.x = -Math.PI / 2; // kit is Z-up / +Y forward
    const nav = navigator as Navigator & { xr?: XRSystem };
    if (nav.xr) nav.xr.isSessionSupported('immersive-vr').then((ok) => { this.supported = ok; document.dispatchEvent(new Event('vr-support')); }).catch(() => {});
    try { const s = JSON.parse(localStorage.getItem('radiation-race:vr') || '{}'); Object.assign(this.settings, s); } catch { /* defaults */ }
  }
  saveSettings() { try { localStorage.setItem('radiation-race:vr', JSON.stringify(this.settings)); } catch { /* ignore */ } }

  // ------------------------------------------------------------------ cockpit construction
  async load() {
    if (this.ready) return;
    const gltf = await new GLTFLoader().loadAsync(KIT + 'Nomade_Quest2_Cockpit.glb');
    const kit = gltf.scene; this.kitRoot.add(kit);
    const replace = new Set(['Main_Flight_Screen', 'Left_Screen', 'Right_Screen', 'Controller_Grip_Base', 'Controller_Grip_Stem', 'Controller_Grip_Handle', 'Controller_Grip_Top_Button', 'Throttle_Lever', 'Throttle_Grip', 'Tactile_Button']);
    const loader = new THREE.TextureLoader(); const T = (f: string, srgb = false) => { const t = loader.load(KIT + 'textures/' + f); t.wrapS = t.wrapT = THREE.RepeatWrapping; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
    const metal = new THREE.MeshStandardMaterial({ map: T('cockpit_metal_albedo.png', true), normalMap: T('cockpit_metal_normal.png'), roughnessMap: T('cockpit_metal_roughness.png'), color: '#9fb0c0', metalness: 0.75, roughness: 1 });
    const carbon = new THREE.MeshStandardMaterial({ map: T('carbon_albedo.png', true), roughnessMap: T('carbon_roughness.png'), color: '#8a96a6', metalness: 0.25, roughness: 1 });
    const glass = new THREE.MeshStandardMaterial({ map: T('panoramic_glass.png', true), color: '#9fd8ff', transparent: true, opacity: 0.1, roughness: 0.05, metalness: 0.2, depthWrite: false, side: THREE.DoubleSide });
    const strips = new THREE.MeshStandardMaterial({ color: '#04161c', emissive: '#38e8ff', emissiveIntensity: 2, emissiveMap: T('cyan_emissive_strips.png', true) });
    const seatMat = new THREE.MeshStandardMaterial({ color: '#2b3038', roughness: 0.85, metalness: 0.1 }); const orange = new THREE.MeshStandardMaterial({ color: '#c8571a', roughness: 0.5, metalness: 0.3 });
    const toRemove: THREE.Object3D[] = [];
    kit.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      if (replace.has(m.name)) { toRemove.push(m); return; }
      boxUV(m.geometry, 1.2);
      const n = (m.material as THREE.Material).name;
      m.material = n.includes('Glass') ? glass : n.includes('Carbon') ? carbon : n.includes('Titanium') ? metal : n.includes('Cyan') ? strips : n.includes('Seat') ? seatMat : n.includes('Orange') ? orange : metal;
      if (n.includes('Glass')) m.renderOrder = 5;
    });
    toRemove.forEach((o) => o.parent?.remove(o));
    this.cockpit.add(new THREE.AmbientLight('#8fb0d0', 0.6));
    const key = new THREE.PointLight('#bfe8ff', 6, 6, 1.5); key.position.set(0, 1.6, -0.6); this.cockpit.add(key);
    this.buildScreens(metal); this.buildControls(metal, carbon, orange); this.buildButtons(carbon); this.buildComfort(); this.buildArrow();
    this.cockpit.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m && !Array.isArray(m) && m.transparent && m.side === THREE.DoubleSide) m.forceSinglePass = true; });
    this.ready = true;
  }

  private buildScreens(frame: THREE.Material) {
    const mk = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; };
    const main = mk(512, 256), left = mk(256, 256), right = mk(256, 256), hud = mk(512, 192);
    const scr = (tex: THREE.Texture, w: number, h: number, pos: THREE.Vector3, rotX: number, rotY = 0) => {
      const g = new THREE.Group(); g.position.copy(pos); g.rotation.set(rotX, rotY, 0, 'YXZ');
      g.add(new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false })));
      const bezel = new THREE.Mesh(new THREE.BoxGeometry(w + 0.04, h + 0.04, 0.02), frame); bezel.position.z = -0.012; g.add(bezel);
      this.cockpit.add(g); return g;
    };
    // kit screen placements (converted): main ahead on the dashboard, two side screens angled toward the pilot
    scr(main, 1.2, 0.6, new THREE.Vector3(0, 0.38, -1.38), -0.12);
    scr(left, 0.5, 0.5, new THREE.Vector3(-0.82, 0.24, -0.72), -0.2, 0.55);
    scr(right, 0.5, 0.5, new THREE.Vector3(0.82, 0.24, -0.72), -0.2, -0.55);
    // projected HUD: additive glass plate in the forward view
    const h = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.36), new THREE.MeshBasicMaterial({ map: hud, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    h.position.set(0, 0.74, -1.25); h.renderOrder = 10; this.cockpit.add(h);
    this.screens = { main, left, right, hud };
  }

  private buildControls(metal: THREE.Material, carbon: THREE.Material, orange: THREE.Material) {
    const mk = (kind: Grab['kind'], base: THREE.Vector3, len: number) => {
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, base.y + 0.7, 12), metal); ped.position.set(base.x, (base.y - 0.7) / 2, base.z); this.cockpit.add(ped);
      const boot = new THREE.Mesh(new THREE.SphereGeometry(0.06, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), carbon); boot.position.copy(base); this.cockpit.add(boot);
      const pivot = new THREE.Group(); pivot.position.copy(base); this.cockpit.add(pivot);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.016, len, 10), metal); shaft.position.y = len / 2; pivot.add(shaft);
      const glow = new THREE.MeshStandardMaterial({ color: '#202830', roughness: 0.6, emissive: '#38e8ff', emissiveIntensity: 0 });
      const handle = new THREE.Mesh(kind === 'throttle' ? new THREE.BoxGeometry(0.1, 0.05, 0.06) : new THREE.CapsuleGeometry(0.028, 0.09, 6, 12), glow);
      handle.position.y = len + (kind === 'throttle' ? 0.02 : 0.05); pivot.add(handle);
      if (kind !== 'throttle') { const top = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.01, 10), orange); top.position.y = len + 0.11; pivot.add(top); }
      const g: Grab = { kind, pivot, handle, hand: null, x: 0, y: 0, twist0: 0, twist: 0, glow }; this.grabs.push(g); return g;
    };
    mk('stickR', new THREE.Vector3(0.3, -0.12, 0.3), 0.2);
    mk('stickL', new THREE.Vector3(-0.3, -0.12, 0.3), 0.2);
    const th = mk('throttle', new THREE.Vector3(-0.52, -0.08, 0.5), 0.24);
    const track = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.02, 0.36), carbon); track.position.set(-0.52, -0.07, 0.5); this.cockpit.add(track);
    // detent marks: forward = thrust, back = brake/reverse
    for (const [z, c] of [[0.36, '#3fe6a0'], [0.5, '#ffffff'], [0.62, '#ffb040']] as [number, string][]) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.005, 0.008), new THREE.MeshBasicMaterial({ color: c })); m.position.set(-0.52, -0.058, z); this.cockpit.add(m); }
    void th;
  }

  private buildButtons(carbon: THREE.Material) {
    const panel = new THREE.Group(); panel.position.set(0, -0.02, 0.18); panel.rotation.x = -0.9; this.cockpit.add(panel);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.2, 0.02), carbon); plate.position.z = -0.012; panel.add(plate);
    const defs: [string, string][] = [['cam', 'CAM'], ['recenter', 'RECENTER'], ['ability', 'ABILITY'], ['layout', 'LAYOUT'], ['comfort', 'COMFORT'], ['exit', 'EXIT VR']];
    defs.forEach(([id, label], i) => {
      const x = (i % 3 - 1) * 0.105, y = i < 3 ? 0.045 : -0.045;
      const c = document.createElement('canvas'); c.width = 128; c.height = 64; const g = c.getContext('2d')!;
      g.fillStyle = '#0b1a22'; g.fillRect(0, 0, 128, 64); g.fillStyle = id === 'exit' ? '#ff8a5a' : '#bff4ff'; g.font = 'bold 22px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(label, 64, 33);
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: '#ffffff', emissiveIntensity: 0.5, roughness: 0.4 });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.07, 0.018), [carbon, carbon, carbon, carbon, mat, carbon]); mesh.position.set(x, y, 0.006); panel.add(mesh);
      const b: Btn = { id, label, mesh, mat, press: 0, hovered: false, action: () => {} }; mesh.userData.btn = b; this.buttons.push(b);
    });
  }

  private buildComfort() {
    // comfort vignette: a camera-attached ring whose inner radius shrinks with angular speed/acceleration
    const g = new THREE.RingGeometry(0.06, 0.5, 48, 1);
    const m = new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, uniforms: { a: { value: 0 } },
      vertexShader: 'varying float r; void main(){ r = length(position.xy); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: 'uniform float a; varying float r; void main(){ float k = smoothstep(0.16 - a*0.08, 0.3 - a*0.12, r); gl_FragColor = vec4(0.,0.,0., k * a); }' });
    this.vignette = new THREE.Mesh(g, m); this.vignette.position.z = -0.12; this.vignette.renderOrder = 999; this.vignette.frustumCulled = false;
  }
  private buildArrow() {
    // holographic nav arrow above the dashboard, always pointing at the next beacon
    this.arrow = new THREE.Group(); this.arrow.position.set(0, 0.2, -0.8); this.cockpit.add(this.arrow);
    const m = new THREE.MeshBasicMaterial({ color: '#c9ff5a', transparent: true, opacity: 0.85, toneMapped: false });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.1, 12), m); cone.rotation.x = -Math.PI / 2; cone.position.z = -0.05; this.arrow.add(cone);
    const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.08, 8), m); tail.rotation.x = -Math.PI / 2; tail.position.z = 0.03; this.arrow.add(tail);
  }

  // ------------------------------------------------------------------ session
  async enter(onStart: () => void) {
    const nav = navigator as Navigator & { xr?: XRSystem }; if (!nav.xr) return false;
    await this.load();
    const session = await nav.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor'] });
    this.session = session; this.renderer.xr.enabled = true; this.renderer.xr.setReferenceSpaceType('local');
    this.renderer.xr.setFoveation?.(1);
    await this.renderer.xr.setSession(session);
    this.presenting = true; this.rig.visible = true;
    this.savedParent = this.camera.parent; this.seat.add(this.camera); this.camera.add(this.vignette);
    this.setupControllers();
    session.addEventListener('end', () => this.exitCleanup());
    this.bindActions(); onStart();
    setTimeout(() => this.recenter(), 300);
    return true;
  }
  exit() { this.session?.end(); }
  private exitCleanup() {
    this.presenting = false; this.rig.visible = false; this.camera.remove(this.vignette);
    (this.savedParent || this.scene).add(this.camera); this.camera.position.set(0, 0, 0); this.camera.quaternion.identity();
    this.renderer.xr.enabled = false; this.session = null; this.onExit?.();
  }
  private bindActions() {
    const act: Record<string, () => void> = {
      cam: () => { this.settings.view = this.settings.view === 'cockpit' ? 'external' : 'cockpit'; this.saveSettings(); this.toast(this.settings.view === 'cockpit' ? 'COCKPIT VIEW' : 'EXTERNAL VIEW'); },
      recenter: () => { this.recenter(); this.toast('VIEW RECENTRED'); },
      ability: () => { this.abilityPulse = true; },
      layout: () => { this.settings.layout = this.settings.layout === 'physical' ? 'simple' : 'physical'; this.saveSettings(); this.toast(this.settings.layout === 'simple' ? 'SIMPLE LAYOUT · TRIGGERS + THUMBSTICK' : 'PHYSICAL LAYOUT · GRAB STICKS + THROTTLE'); },
      comfort: () => { const v = [0, 0.35, 0.6, 0.9]; const i = (v.indexOf(this.settings.vignette) + 1) % v.length; this.settings.vignette = v[i < 0 ? 0 : i]; this.settings.turnComfort = this.settings.vignette >= 0.9 ? 'reduced' : 'smooth'; this.saveSettings(); this.toast(`VIGNETTE ${['OFF', 'LOW', 'MEDIUM', 'HIGH + REDUCED TURN'][v.indexOf(this.settings.vignette)]}`); },
      exit: () => this.exit(),
    };
    this.buttons.forEach((b) => (b.action = act[b.id]));
  }
  abilityPulse = false;
  toast(t: string) { this.flash = t; this.flashT = 2; this.screenT = 0; }

  /** Seated calibration: put the current head pose exactly on the pilot eye point, facing forward. */
  recenter() {
    const xrCam = this.renderer.xr.getCamera(); const p = new THREE.Vector3(), q = new THREE.Quaternion();
    xrCam.matrix.decompose(p, q, new THREE.Vector3()); // head pose in reference space
    const yaw = new THREE.Euler().setFromQuaternion(q, 'YXZ').y;
    this.seat.rotation.set(0, -yaw, 0); const rp = p.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), -yaw);
    this.seat.position.copy(EYE).sub(rp);
  }

  private setupControllers() {
    if (this.ctrls.length) return;
    const factory = new XRControllerModelFactory();
    for (let i = 0; i < 2; i++) {
      const ray = this.renderer.xr.getController(i), grip = this.renderer.xr.getControllerGrip(i);
      try { grip.add(factory.createControllerModel(grip)); } catch { /* model CDN unavailable: fall back to a simple shape */ }
      const fallback = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.03, 0.1), new THREE.MeshStandardMaterial({ color: '#506070' })); fallback.name = 'fallback'; grip.add(fallback);
      const laser = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]), new THREE.LineBasicMaterial({ color: '#38e8ff', transparent: true, opacity: 0.6 }));
      laser.scale.z = 0.6; ray.add(laser);
      const c: Ctrl = { hand: i === 0 ? 'left' : 'right', ray, grip, source: null, squeeze: false, trigger: false, grabbed: null, prevButtons: [], laser, hover: null };
      ray.addEventListener('connected', (e) => { const s = (e as unknown as { data: XRInputSource }).data; c.source = s; c.hand = s.handedness === 'left' ? 'left' : 'right'; if (s.gamepad) this.stats.hapticAPI = detectHaptics(s.gamepad); });
      ray.addEventListener('disconnected', () => { c.source = null; });
      ray.addEventListener('squeezestart', () => { c.squeeze = true; this.tryGrab(c); });
      ray.addEventListener('squeezeend', () => { c.squeeze = false; this.release(c); });
      ray.addEventListener('selectstart', () => { c.trigger = true; if (c.hover) this.press(c.hover, c); });
      ray.addEventListener('selectend', () => { c.trigger = false; });
      this.seat.add(ray, grip); this.ctrls.push(c);
    }
  }

  // ------------------------------------------------------------------ interaction
  private tryGrab(c: Ctrl) {
    if (this.settings.layout === 'simple') return;
    const gp = c.grip.getWorldPosition(new THREE.Vector3()); let best: Grab | null = null, bd = 0.16;
    for (const g of this.grabs) { if (g.hand) continue; const d = g.handle.getWorldPosition(new THREE.Vector3()).distanceTo(gp); if (d < bd) { bd = d; best = g; } }
    if (!best) return;
    best.hand = c.hand; c.grabbed = best; best.twist0 = this.handYaw(c) - best.twist; this.stats.grabs++;
    this.haptic(c.hand, 0.45, 40); this.sfx.tone(520, 0.05, 'square', 0.06);
  }
  private release(c: Ctrl) { if (!c.grabbed) return; c.grabbed.hand = null; c.grabbed = null; this.haptic(c.hand, 0.2, 20); }
  private handYaw(c: Ctrl) { const q = new THREE.Quaternion(); c.grip.getWorldQuaternion(q); q.premultiply(this.cockpit.getWorldQuaternion(new THREE.Quaternion()).invert()); return new THREE.Euler().setFromQuaternion(q, 'YXZ').y; }
  private press(b: Btn, c: Ctrl) {
    if (b.press > 0.5) return; b.press = 1; this.stats.presses++;
    this.haptic(c.hand, 0.3, 25); this.sfx.tone(880, 0.06, 'sine', 0.12); this.sfx.tone(1320, 0.08, 'sine', 0.08);
    b.action();
  }

  /** Per-frame: rig follows the ship, controls follow the hands, buttons, comfort, haptic rumble, screens. */
  update(dt: number, fm: FlightMode, t: number) {
    if (!this.presenting) return; this.stats.frames++;
    const p = fm.player; const ext = this.settings.view === 'external';
    // ship pose (no bank/roll → horizon-stable cockpit); external view sits behind and above
    this.rig.quaternion.copy(p.quat);
    if (ext) this.rig.position.copy(p.pos).add(new THREE.Vector3(0, 3.5, 13).applyQuaternion(p.quat)); else this.rig.position.copy(p.pos);
    this.cockpit.visible = !ext; fm.g.models[p.id].root.visible = ext;
    this.rig.updateMatrixWorld(true); // poses below must use this frame's rig transform (ship moves metres per frame at speed)
    // subtle cockpit vibration (geometry, never the head): engine strain + impacts
    const over = Math.max(0, p.speed / p.danger - 1); const vib = Math.min(0.004, (p.input.throttle ? 0.0008 : 0) + over * 0.002 + p.shake * 0.003);
    this.kitRoot.position.set(Math.sin(t * 91) * vib, Math.sin(t * 77 + 1) * vib, 0);
    // grabbed controls follow the controller; released sticks spring back, the throttle stays put
    for (const g of this.grabs) {
      const c = this.ctrls.find((k) => k.grabbed === g);
      if (c) {
        // measure in the fixed cockpit frame (not the rotating pivot) → the handle tracks the hand by angle
        const local = this.cockpit.worldToLocal(c.grip.getWorldPosition(new THREE.Vector3())).sub(g.pivot.position); const up = Math.max(0.05, local.y);
        if (g.kind === 'throttle') g.y = THREE.MathUtils.clamp(Math.atan2(-local.z, up) / 0.55, -0.8, 1);
        else { g.x = THREE.MathUtils.clamp(Math.atan2(local.x, up) / 0.45, -1, 1); g.y = THREE.MathUtils.clamp(Math.atan2(-local.z, up) / 0.45, -1, 1); g.twist = this.handYaw(c) - g.twist0; }
      } else if (g.kind !== 'throttle') { g.x *= Math.exp(-dt * 10); g.y *= Math.exp(-dt * 10); g.twist *= Math.exp(-dt * 10); }
      if (g.kind === 'throttle') g.pivot.rotation.x = -g.y * 0.55; else g.pivot.rotation.set(-g.y * 0.45, g.twist * 0.5, -g.x * 0.45, 'YXZ');
      // interactable indication: glow when a free hand is within reach, bright while held
      const near = this.ctrls.some((k) => !k.grabbed && k.grip.getWorldPosition(new THREE.Vector3()).distanceTo(g.handle.getWorldPosition(new THREE.Vector3())) < 0.16);
      g.glow.emissiveIntensity = g.hand ? 1.6 : near ? 0.8 : 0.08;
    }
    // buttons: direct touch (fingertip ≈ grip + 7 cm forward) or ray hover + trigger
    for (const b of this.buttons) { b.hovered = false; b.press = Math.max(0, b.press - dt * 4); }
    for (const c of this.ctrls) {
      const tip = new THREE.Vector3(0, 0, -0.07).applyMatrix4(c.grip.matrixWorld);
      let touched: Btn | null = null;
      for (const b of this.buttons) if (b.mesh.getWorldPosition(new THREE.Vector3()).distanceTo(tip) < 0.035) touched = b;
      if (touched) { touched.hovered = true; if (touched.press < 0.1 && !c.grabbed) this.press(touched, c); }
      this.ray.setFromXRController(c.ray as unknown as THREE.XRTargetRaySpace); this.ray.far = 2.5;
      const hit = this.ray.intersectObjects(this.buttons.map((b) => b.mesh), false)[0];
      c.hover = hit ? (hit.object.userData.btn as Btn) : null; if (c.hover) c.hover.hovered = true;
      c.laser.scale.z = hit ? hit.distance : 0.6; (c.laser.material as THREE.LineBasicMaterial).color.set(hit ? '#c9ff5a' : '#38e8ff');
      c.laser.visible = !c.grabbed;
      // simplified layout buttons + always-available A/X ability, B camera, Y recenter
      const gpad = c.source?.gamepad; if (gpad) {
        const pressed = gpad.buttons.map((x) => x.pressed); const edge = (i: number) => pressed[i] && !c.prevButtons[i];
        if (edge(4)) c.hand === 'right' ? (this.abilityPulse = true) : (this.abilityPulse = true);
        if (edge(5)) c.hand === 'right' ? this.buttons.find((b) => b.id === 'cam')!.action() : this.recenter();
        c.prevButtons = pressed;
      }
    }
    for (const b of this.buttons) { b.mesh.position.z = 0.006 - b.press * 0.008; b.mat.emissiveIntensity = 0.5 + (b.hovered ? 0.9 : 0) + b.press * 2; }
    // comfort vignette from rotation rate + acceleration
    const ang = p.angVel.length() + Math.abs(p.accel) / 300;
    const va = this.settings.vignette * THREE.MathUtils.clamp((ang - 0.25) * 1.3, 0, 1);
    const vm = this.vignette.material as THREE.ShaderMaterial; vm.uniforms.a.value += (va - vm.uniforms.a.value) * Math.min(1, dt * 6); this.vignette.visible = vm.uniforms.a.value > 0.01;
    // nav arrow
    const tgt = fm.fw.beacons[Math.min(p.beacon, fm.fw.beacons.length - 1)].pos; const local = this.cockpit.worldToLocal(tgt.clone()).normalize();
    this.arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), local); this.arrow.visible = !ext;
    // engine rumble: short, rate-limited pulses only while accelerating or over the limit
    this.hapticT -= dt;
    if (this.hapticT <= 0) {
      this.hapticT = 0.15; const accel01 = Math.max(0, p.accel) / p.spec.thrust; const k = Math.min(0.35, accel01 * 0.15 + over * 0.3 + (p.overdrive ? 0.15 : 0));
      if (k > 0.03) { this.haptic('left', k, 50); this.haptic('right', k, 50); }
    }
    this.flashT -= dt; if (this.flashT <= 0) this.flash = '';
    this.screenT -= dt; if (this.screenT <= 0) { this.screenT = 0.12; this.drawScreens(fm); }
  }

  /** Physical (or simplified) controls → flight input. Returns null when no XR controls are active. */
  readFlight(): FlightInput | null {
    if (!this.presenting) return null;
    const inp = noInput(); const k = this.settings.turnComfort === 'reduced' ? 0.6 : 1;
    if (this.settings.layout === 'physical') {
      const sticks = this.grabs.filter((g) => g.kind !== 'throttle'); const th = this.grabs.find((g) => g.kind === 'throttle')!;
      for (const s of sticks) { inp.yaw += s.x + s.twist * 0.8; inp.pitch += -s.y; }
      inp.throttle = th.y > 0.08 ? Math.min(1, th.y) : 0; inp.brake = th.y < -0.15 ? Math.min(1, -th.y * 1.5) : 0;
    }
    // thumbsticks/triggers: full simplified layout, and always available as a fallback for steering
    for (const c of this.ctrls) {
      const gp = c.source?.gamepad; if (!gp) continue; const ax = gp.axes; const sx = ax[2] ?? 0, sy = ax[3] ?? 0;
      if (c.hand === 'right') { if (Math.abs(sx) > 0.12) inp.yaw += sx; if (Math.abs(sy) > 0.12) inp.pitch += -sy; if (this.settings.layout === 'simple') inp.throttle = Math.max(inp.throttle, gp.buttons[0]?.value ?? 0); }
      else if (this.settings.layout === 'simple') { inp.brake = Math.max(inp.brake, gp.buttons[0]?.value ?? 0); if (sy < -0.3) inp.throttle = Math.max(inp.throttle, -sy); if (sy > 0.3) inp.brake = Math.max(inp.brake, sy); }
    }
    inp.yaw = THREE.MathUtils.clamp(inp.yaw, -1, 1) * k; inp.pitch = THREE.MathUtils.clamp(inp.pitch, -1, 1) * k;
    inp.special = this.abilityPulse; this.abilityPulse = false;
    return inp;
  }

  /** Haptics with feature detection, scaled by the user's strength setting. */
  haptic(hand: Hand | 'both', intensity: number, ms: number) {
    const s = this.settings.haptics; if (s <= 0 || !this.presenting) return;
    for (const c of this.ctrls) {
      if (hand !== 'both' && c.hand !== hand) continue; const gp = c.source?.gamepad as (Gamepad & { hapticActuators?: unknown[] }) | undefined;
      if (!gp) continue; const v = Math.min(1, intensity * s);
      try {
        const act = gp.hapticActuators?.[0] as { pulse?: (i: number, d: number) => Promise<boolean> } | undefined;
        if (act && typeof act.pulse === 'function') { act.pulse(v, ms); this.stats.haptics++; }
        else if (gp.vibrationActuator) { (gp.vibrationActuator as unknown as { playEffect: (t: string, p: object) => void }).playEffect('dual-rumble', { duration: ms, strongMagnitude: v, weakMagnitude: v }); this.stats.haptics++; }
      } catch { /* not supported on this runtime: silently skip */ }
    }
  }
  impact(severity: number) { this.haptic('both', 0.4 + severity * 0.5, 80 + severity * 100); }

  // ------------------------------------------------------------------ instrument screens (CanvasTexture, ~8 Hz)
  private drawScreens(fm: FlightMode) {
    if (!this.screens) return; const p = fm.player; const S = this.screens; const v = p.speed, D = p.danger;
    const ctx = (t: THREE.CanvasTexture) => (t.image as HTMLCanvasElement).getContext('2d')!;
    // main: speed gauge + state + throttle
    let g = ctx(S.main); g.fillStyle = '#04121a'; g.fillRect(0, 0, 512, 256);
    const max = D * 1.7, a0 = Math.PI * 0.8, a1 = Math.PI * 2.2, ang = (x: number) => a0 + (a1 - a0) * Math.min(1, x / max);
    g.lineWidth = 14; const arc = (f: number, to: number, c: string) => { g.strokeStyle = c; g.beginPath(); g.arc(130, 140, 95, ang(f), ang(to)); g.stroke(); };
    arc(0, D * 0.75, '#0f4a5a'); arc(D * 0.75, D, '#5a4a10'); arc(D, max, '#5a1a1a'); arc(0, Math.min(v, max), v > D ? '#ff4a3a' : v > D * 0.75 ? '#ffc83c' : '#38e8ff');
    g.fillStyle = '#eaf6ff'; g.font = 'bold 54px sans-serif'; g.textAlign = 'center'; g.fillText(String(Math.round(v)), 130, 150); g.font = '16px sans-serif'; g.fillStyle = '#7d8ba0'; g.fillText('M/S · LIMIT ' + Math.round(D), 130, 176);
    g.textAlign = 'left'; g.font = 'bold 26px sans-serif'; g.fillStyle = p.state === 'thrust' ? '#3fe6a0' : p.state === 'coast' ? '#7d8ba0' : '#ffb040'; g.fillText(p.state.toUpperCase(), 270, 70);
    g.fillStyle = '#7d8ba0'; g.font = '15px sans-serif'; g.fillText('THROTTLE', 270, 110); g.fillStyle = '#123'; g.fillRect(270, 118, 210, 16); g.fillStyle = '#3fe6a0'; g.fillRect(270, 118, 210 * p.input.throttle, 16);
    g.fillStyle = '#7d8ba0'; g.fillText('BRAKE', 270, 160); g.fillStyle = '#123'; g.fillRect(270, 168, 210, 16); g.fillStyle = '#ffb040'; g.fillRect(270, 168, 210 * p.input.brake, 16);
    if (v > D) { g.fillStyle = v > D * 1.3 ? '#ff4a3a' : '#ffb040'; g.font = 'bold 20px sans-serif'; g.fillText(v > D * 1.3 ? 'CRITICAL VELOCITY' : 'OVERSPEED', 270, 225); }
    S.main.needsUpdate = true;
    // left: radar (top-down, ship-relative, 8 km)
    g = ctx(S.left); g.fillStyle = '#04121a'; g.fillRect(0, 0, 256, 256); g.strokeStyle = '#0f4a5a'; g.lineWidth = 1;
    for (const r of [40, 80, 120]) { g.beginPath(); g.arc(128, 128, r, 0, 7); g.stroke(); }
    const inv = p.quat.clone().invert(); const dot = (w: THREE.Vector3, c: string, s: number) => { const l = w.clone().sub(p.pos).applyQuaternion(inv); const k = 120 / 8000; const x = 128 + l.x * k, y = 128 + l.z * k; if (Math.hypot(x - 128, y - 128) > 124) return; g.fillStyle = c; g.beginPath(); g.arc(x, y, s, 0, 7); g.fill(); };
    fm.fw.landmarks.forEach((lm) => dot(lm.pos, '#2a4a5a', 4)); fm.fw.beacons.forEach((b, i) => dot(b.pos, i === p.beacon ? '#c9ff5a' : i < p.beacon ? '#2a3a20' : '#38a0c0', i === p.beacon ? 5 : 3)); dot(fm.rival.pos, '#ff8a5a', 4);
    g.fillStyle = '#eaf6ff'; g.beginPath(); g.moveTo(128, 118); g.lineTo(122, 134); g.lineTo(134, 134); g.fill();
    g.fillStyle = '#7d8ba0'; g.font = '13px sans-serif'; g.fillText('NAV · 8 km', 8, 18); S.left.needsUpdate = true;
    // right: engine & ship status
    g = ctx(S.right); g.fillStyle = '#04121a'; g.fillRect(0, 0, 256, 256); g.font = '14px sans-serif'; g.textAlign = 'left';
    const row = (y: number, k: string, val: string, c = '#eaf6ff') => { g.fillStyle = '#7d8ba0'; g.fillText(k, 12, y); g.fillStyle = c; g.fillText(val, 130, y); };
    const strain = Math.round(Math.min(160, (v / D) * 100));
    row(28, 'ENGINE', p.overdrive ? 'OVERDRIVE' : p.input.throttle ? 'THRUST' : 'IDLE', p.overdrive ? '#ff8a20' : '#3fe6a0');
    row(54, 'STRAIN', strain + '%', strain > 100 ? '#ff4a3a' : strain > 75 ? '#ffc83c' : '#eaf6ff');
    row(80, 'ACCEL', (p.accel >= 0 ? '+' : '') + p.accel.toFixed(0) + ' m/s²');
    row(106, 'ABILITY', p.specialT > 0 ? 'ACTIVE' : p.specialCd <= 0 ? 'READY' : p.specialCd.toFixed(1) + 's', p.specialCd <= 0 ? '#3fe6a0' : '#ffb040');
    row(132, 'IMPACTS', String(p.hits)); row(158, 'BEACON', `${Math.min(p.beacon + 1, fm.fw.beacons.length)}/${fm.fw.beacons.length}`);
    row(184, 'LAYOUT', this.settings.layout.toUpperCase()); row(210, 'TOP SPEED', Math.round(p.topSpeed) + ' m/s');
    S.right.needsUpdate = true;
    // projected HUD: beacon, rival, captions, warnings
    g = ctx(S.hud); g.clearRect(0, 0, 512, 192); g.textAlign = 'center';
    const b = fm.fw.beacons[Math.min(p.beacon, fm.fw.beacons.length - 1)];
    g.fillStyle = 'rgba(201,255,90,0.9)'; g.font = 'bold 26px sans-serif'; g.fillText(p.finished ? 'HALO GATE REACHED' : `${b.name.toUpperCase()} · ${(b.pos.distanceTo(p.pos) / 1000).toFixed(2)} km`, 256, 40);
    g.fillStyle = 'rgba(191,244,255,0.85)'; g.font = '20px sans-serif'; g.fillText(`${Math.round(v)} m/s  ·  ${p.state.toUpperCase()}`, 256, 76);
    const msg = this.flash || this.caption || (v > D ? (v > D * 1.3 ? 'CRITICAL VELOCITY · EASE OFF' : 'OVERSPEED · RELEASE THROTTLE') : '');
    if (msg) { g.fillStyle = v > D && !this.flash && !this.caption ? 'rgba(255,120,60,0.95)' : 'rgba(234,246,255,0.95)'; g.font = 'bold 22px sans-serif'; g.fillText(msg, 256, 130); }
    S.hud.needsUpdate = true;
  }

  /** world position of the head (for sky/dust/LOD when presenting) */
  headWorld(out = new THREE.Vector3()) { return this.renderer.xr.getCamera().getWorldPosition(out); }
  debug(b: FlightBody) { return { presenting: this.presenting, rig: this.rig.position.toArray(), body: b.pos.toArray() }; }
}

/** Box-projected UVs for the kit's UV-less blockout meshes (dominant normal axis picks the projection plane). */
function boxUV(g: THREE.BufferGeometry, scale: number) {
  if (g.attributes.uv) return; const p = g.attributes.position; if (!g.attributes.normal) g.computeVertexNormals(); const n = g.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    const [a, b] = ax >= ay && ax >= az ? [p.getY(i), p.getZ(i)] : ay >= az ? [p.getX(i), p.getZ(i)] : [p.getX(i), p.getY(i)];
    uv[i * 2] = a / scale; uv[i * 2 + 1] = b / scale;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}
function detectHaptics(gp: Gamepad) { const g = gp as Gamepad & { hapticActuators?: unknown[] }; return g.hapticActuators?.length ? "hapticActuators.pulse" : (gp as unknown as { vibrationActuator?: unknown }).vibrationActuator ? "vibrationActuator" : "none"; }
