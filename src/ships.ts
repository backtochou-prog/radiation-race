import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { pbr, tex, glass as glassMat, spriteSheet } from './texlib';

export type ShipId = 'ark' | 'nomade';
export interface ShipStats {
  id: ShipId; name: string; tagline: string;
  maxSpeed: number; accel: number; brake: number; turn: number; grip: number; drift: number;
  mass: number; boostMul: number; boostDrain: number; radius: number;
  special: string; specialDesc: string; specialCooldown: number; specialDuration: number;
  camBack: number; camUp: number; cockpit: THREE.Vector3;
  /** handling feel */
  steerResponse: number; boostRamp: number; boostKick: number; accelCurve: number; coastDrag: number;
  highSpeedLoss: number; driftTurn: number; driftGrip: number; bankMax: number; bankRate: number;
  trail: { color: string; boost: string; size: number; rate: number };
  bars: { speed: number; accel: number; handling: number; armour: number };
}

export const SHIPS: Record<ShipId, ShipStats> = {
  ark: {
    id: 'ark', name: 'THE ARK', tagline: 'Planetary Preservation Vessel: a living biosphere inside a plated titanium shell. Unstoppable once moving.',
    maxSpeed: 98, accel: 17, brake: 30, turn: 50, grip: 1.6, drift: 1.0, mass: 2.2, boostMul: 1.3, boostDrain: 24, radius: 3.6,
    special: 'ENERGY SHIELD', specialDesc: 'Energy field: shrugs off impacts, smashes debris', specialCooldown: 13, specialDuration: 4,
    camBack: 17, camUp: 6.5, cockpit: new THREE.Vector3(0, 1.6, -3.2),
    steerResponse: 3.2, boostRamp: 1.4, boostKick: 2.4, accelCurve: 1.5, coastDrag: 2.5,
    highSpeedLoss: 0.42, driftTurn: 0.45, driftGrip: 0.55, bankMax: 0.2, bankRate: 2.2,
    trail: { color: '#ff6a1a', boost: '#ffc070', size: 1.1, rate: 4 },
    bars: { speed: 0.92, accel: 0.45, handling: 0.4, armour: 0.95 },
  },
  nomade: {
    id: 'nomade', name: 'THE NOMADE', tagline: 'Light explorer: agile, fast acceleration, twin pod engines. Merciless in the corners.',
    maxSpeed: 91, accel: 32, brake: 48, turn: 84, grip: 3.4, drift: 0.65, mass: 1.0, boostMul: 1.28, boostDrain: 30, radius: 2.2,
    special: 'OVERDRIVE', specialDesc: 'Engines past redline: violent speed surge', specialCooldown: 11, specialDuration: 2.6,
    camBack: 11.5, camUp: 4, cockpit: new THREE.Vector3(0, 0.7, -1.5),
    steerResponse: 9, boostRamp: 4.5, boostKick: 1.5, accelCurve: 2.6, coastDrag: 7,
    highSpeedLoss: 0.18, driftTurn: 0.95, driftGrip: 0.35, bankMax: 0.7, bankRate: 7,
    trail: { color: '#7fd8ff', boost: '#e8f8ff', size: 0.45, rate: 2 },
    bars: { speed: 0.82, accel: 0.95, handling: 0.95, armour: 0.35 },
  },
};

const ORANGE = new THREE.Color('#ff7a1f');

/** Glass transmission is costly (extra scene pass); main sets this from the graphics quality. */
export const shipOptions = { transmission: true };

/** Engine cores: 18 Emissive Engine Orange (emissive map) — shared by all nozzles of both ships. */
let engineShared: THREE.MeshStandardMaterial | null = null;
function engineMat() {
  return (engineShared ||= pbr('18_Emissive_Engine_Orange', [1, 1], { emissiveMapOn: true, emissive: ORANGE, emissiveIntensity: 3.2, metalness: 0.3 }));
}
/** Animated 24_Engine_Flame_Sprites billboard at a nozzle (frames stepped by the game loop). */
function flameSprite(size: number) {
  const sheet = spriteSheet('24_Engine_Flame_Sprites');
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: sheet.tex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, color: '#ffd0a0' }));
  sp.scale.set(size, size * 1.4, 1); sp.userData.sheet = sheet; sp.userData.base = size; return sp;
}

/** Registers flame/glow meshes so the game can scale them with thrust. */
export interface ShipModel { root: THREE.Group; flames: THREE.Mesh[]; shield: THREE.Mesh; sprites: THREE.Sprite[]; }

function flame(len: number, rad: number) {
  const g = new THREE.ConeGeometry(rad, len, 12, 1, true); g.translate(0, -len / 2, 0); g.rotateX(-Math.PI / 2); // points +Z (backwards)
  const m = new THREE.MeshBasicMaterial({ color: '#ff8a2a', transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(g, m); mesh.userData.base = len; return mesh;
}

function shieldMesh(r: number, color: string) {
  const m = new THREE.ShaderMaterial({
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { c: { value: new THREE.Color(color) }, k: { value: 0 }, t: { value: 0 }, pat: { value: tex('19_Emissive_Shield_Cyan', 'Emissive', [6, 3]) } },
    vertexShader: 'varying vec3 n; varying vec3 v; varying vec3 p; varying vec2 vUv; void main(){ vUv = uv * vec2(6.0, 3.0); vec4 mv = modelViewMatrix*vec4(position,1.); n = normalize(normalMatrix*normal); v = normalize(-mv.xyz); p = position; gl_Position = projectionMatrix*mv; }',
    fragmentShader: `uniform vec3 c; uniform float k; uniform float t; uniform sampler2D pat; varying vec3 n; varying vec3 v; varying vec3 p; varying vec2 vUv;
      void main(){ float f = pow(1.0 - abs(dot(n, v)), 2.2);
        float hex = step(0.92, fract(p.x*1.6 + sin(p.z*1.6)*0.3)) + step(0.92, fract(p.z*1.6 + t*0.5));
        float band = smoothstep(0.15, 0.0, abs(fract(p.y*0.6 - t*1.2) - 0.5));
        vec3 strip = texture2D(pat, vUv + vec2(t*0.05, 0.0)).rgb; hex += dot(strip, vec3(0.33)) * 1.5;
        gl_FragColor = vec4(c * (f*1.6 + hex*0.25 + band*0.3), (f + hex*0.15 + band*0.1) * k); }`,
  });
  const s = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 4), m); s.scale.set(1, 0.55, 1); return s;
}

/** THE ARK — Planetary Preservation Vessel (per blueprint): stacked saucer with upper hull & shielding,
 *  a glass biosphere band showing forests/lake/waterfalls around a glowing central core, lower hull,
 *  rings of orange running lights and multi-ring fusion drives at the stern. */
export function buildArk(): ShipModel {
  const root = new THREE.Group(); const flames: THREE.Mesh[] = [];
  // materials from the PBR library: 01 hull plates, 03 technical panels, 02 worn metal
  const hull = pbr('01_Ark_Hull_Plates', [10, 3], { normalScale: new THREE.Vector2(0.8, 0.8) });
  const dark = pbr('03_Technical_Panels', [14, 1]);
  const steel = pbr('02_Worn_Metal', [2, 2]);
  const sprites: THREE.Sprite[] = [];
  const glow = engineMat();
  const lathe = (pts: [number, number][], mat: THREE.Material, seg = 64) => { const m = new THREE.Mesh(new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), seg), mat); root.add(m); return m; };
  // lower hull (bowl) and infrastructure ring
  lathe([[0.01, -1.05], [1.4, -1.0], [2.8, -0.8], [3.7, -0.45], [4.05, -0.15], [4.1, 0.0]], hull);
  lathe([[4.1, 0.0], [4.15, 0.12], [3.95, 0.18]], dark);
  // biosphere band: glass wall between lower and upper hull
  // 07 Ark Glass Dome: physical glass with transmission
  const glass = glassMat('07_Ark_Glass_Dome', [12, 1], shipOptions.transmission, { color: '#cfefff' });
  lathe([[3.95, 0.18], [4.02, 0.5], [3.9, 0.85], [3.6, 1.0]], glass);
  // interior: forest floor ring, lake, tiny trees, waterfalls, central core column
  const floor = new THREE.Mesh(new THREE.RingGeometry(1.0, 3.9, 64), pbr('09_Biosphere_Floor', [3, 3], { metalness: 0 })); floor.rotation.x = -Math.PI / 2; floor.position.y = 0.2; root.add(floor); // 09 Biosphere Floor
  const lake = new THREE.Mesh(new THREE.RingGeometry(1.6, 2.3, 48, 1, 0.6, 2.2), new THREE.MeshStandardMaterial({ color: '#2b8fc4', emissive: '#0d3a55', roughness: 0.1, metalness: 0.3 })); lake.rotation.x = -Math.PI / 2; lake.position.y = 0.22; root.add(lake);
  const treeG = new THREE.ConeGeometry(0.16, 0.45, 5); treeG.translate(0, 0.42, 0);
  const trees = new THREE.InstancedMesh(treeG, new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, flatShading: true }), 70);
  const tm = new THREE.Matrix4(); const tc = new THREE.Color(); let ti = 0;
  for (let i = 0; i < 400 && ti < 70; i++) { const a = Math.random() * Math.PI * 2, r = 1.1 + Math.random() * 2.7; if (r > 1.5 && r < 2.4 && a > 0.6 && a < 2.8) continue;
    const k = 0.6 + Math.random() * 0.8; tm.makeScale(k, k, k).setPosition(Math.cos(a) * r, 0, Math.sin(a) * r); trees.setMatrixAt(ti, tm);
    trees.setColorAt(ti++, tc.setHSL(Math.random() < 0.12 ? 0.85 : 0.25 + Math.random() * 0.1, 0.55, 0.3 + Math.random() * 0.15)); }
  trees.count = ti; root.add(trees);
  const fallM = new THREE.MeshBasicMaterial({ color: '#e8fbff', transparent: true, opacity: 0.75 });
  [0.9, 1.4, 2.0].forEach((a) => { const f = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.6), fallM); f.position.set(Math.cos(a) * 3.82, 0.5, Math.sin(a) * 3.82); f.lookAt(0, 0.5, 0); root.add(f); });
  const core = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.32, 1.0, 16), new THREE.MeshStandardMaterial({ color: '#2a1406', emissive: '#ffa040', emissiveIntensity: 2.2 })); core.position.y = 0.7; root.add(core);
  const coreBase = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.0, 0.25, 24), steel); coreBase.position.y = 0.3; root.add(coreBase);
  const atrium = new THREE.Mesh(new THREE.CircleGeometry(0.7, 24), new THREE.MeshBasicMaterial({ color: '#ffcf80' })); atrium.rotation.x = Math.PI / 2; atrium.position.y = 1.08; root.add(atrium);
  const ceil = new THREE.Mesh(new THREE.RingGeometry(0.8, 3.9, 48), new THREE.MeshStandardMaterial({ color: '#16222e', roughness: 0.6, metalness: 0.5 })); ceil.rotation.x = Math.PI / 2; ceil.position.y = 1.0; root.add(ceil);
  // upper hull & shielding (with systems ring), central hub
  lathe([[3.6, 1.0], [3.85, 1.08], [3.7, 1.22], [3.0, 1.45], [2.0, 1.62], [1.1, 1.72], [0.01, 1.76]], hull);
  lathe([[3.86, 1.04], [4.05, 1.1], [3.86, 1.16]], dark);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.75, 0.22, 24), dark); hub.position.y = 1.85; root.add(hub);
  const hubGlow = new THREE.Mesh(new THREE.SphereGeometry(0.32, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#2a1406', emissive: '#ffb050', emissiveIntensity: 1.8 })); hubGlow.position.y = 1.95; root.add(hubGlow);
  // radial shielding ribs on the upper hull
  const ribG = new THREE.BoxGeometry(0.06, 0.05, 1.7);
  for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; const r = new THREE.Mesh(ribG, dark); r.position.set(Math.sin(a) * 2.3, 1.6, Math.cos(a) * 2.3); r.rotation.y = a; r.rotation.x = 0.17; root.add(r); }
  // running lights: rings of orange windows on lower hull, systems ring and upper rim
  const lightG = new THREE.BoxGeometry(0.16, 0.05, 0.05); const lightM = new THREE.MeshStandardMaterial({ color: '#000', emissive: '#ff9a3a', emissiveIntensity: 3 });
  const rings: [number, number, number][] = [[4.13, 0.06, 72], [3.6, -0.5, 60], [2.7, -0.85, 44], [3.96, 1.1, 72], [2.9, 1.5, 40]];
  const nL = rings.reduce((a, r) => a + r[2], 0); const lights = new THREE.InstancedMesh(lightG, lightM, nL); let li = 0;
  const lm = new THREE.Matrix4(), lq = new THREE.Quaternion();
  for (const [r, y, n] of rings) for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; lq.setFromAxisAngle(new THREE.Vector3(0, 1, 0), a + Math.PI / 2); lm.compose(new THREE.Vector3(Math.sin(a) * r, y, Math.cos(a) * r), lq, new THREE.Vector3(1, 1, 1)); lights.setMatrixAt(li++, lm); }
  root.add(lights);
  // 05 emissive light strips: window bands wrapping the lower hull and the systems ring
  const stripMat = pbr('18_Emissive_Engine_Orange', [16, 1], { emissiveMapOn: true, emissiveIntensity: 2.2 }); // orange light-strip pattern
  const band = (r0: number, r1: number, y0: number, y1: number) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, y1 - y0, 96, 1, true), stripMat); m.position.y = (y0 + y1) / 2; root.add(m); };
  band(3.86, 3.98, -0.38, -0.22); band(3.62, 3.78, -0.62, -0.48);
  // docking ring on the port side (blueprint detail)
  const dock = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.09, 8, 24), steel); dock.position.set(-4.35, 0.05, -1.2); dock.rotation.x = Math.PI / 2; root.add(dock);
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.1, 0.18), steel); arm.position.set(-4.05, 0.05, -1.1); arm.rotation.y = 0.25; root.add(arm);
  // multi-ring fusion drives at the stern (+Z)
  const nozG = new THREE.CylinderGeometry(0.42, 0.55, 0.8, 16, 1, true); nozG.rotateX(Math.PI / 2);
  [-2.0, -0.7, 0.7, 2.0].forEach((x) => {
    const z = Math.sqrt(4.1 * 4.1 - x * x) + 0.1;
    const noz = new THREE.Mesh(nozG, steel); noz.position.set(x, -0.15, z); root.add(noz);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.06, 6, 20), glow); ring.position.set(x, -0.15, z + 0.2); root.add(ring);
    const c = new THREE.Mesh(new THREE.CircleGeometry(0.4, 16), glow); c.position.set(x, -0.15, z + 0.3); root.add(c);
    const f = flame(3.2, 0.36); f.position.set(x, -0.15, z + 0.4); root.add(f); flames.push(f);
    const sp = flameSprite(1.1); sp.position.set(x, -0.15, z + 0.9); root.add(sp); sprites.push(sp);
  });
  const nav = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 8), new THREE.MeshBasicMaterial({ color: '#7ff' })); nav.position.set(0, 0.06, -4.2); root.add(nav);
  root.scale.setScalar(0.98);
  const shield = shieldMesh(5.6, '#5fd0ff'); shield.position.y = 0.4; root.add(shield);
  return { root, flames, shield, sprites };
}

/** Worn white/red livery with chipped paint, panel seams and the gold eagle emblem (per the Nomade blueprint). */
let liveryTex: THREE.CanvasTexture | null = null;
function livery() {
  if (liveryTex) return liveryTex;
  const c = document.createElement('canvas'); c.width = c.height = 2048; const g = c.getContext('2d')!; g.scale(2, 2); // authored in 1024 units, rendered at 2K
  let seed = 77; const R = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  g.fillStyle = '#d9d2c4'; g.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 3000; i++) { g.fillStyle = `rgba(${R() < 0.5 ? '120,110,95' : '255,250,240'},${R() * 0.08})`; g.fillRect(R() * 1024, R() * 1024, 2 + R() * 14, 2 + R() * 14); }
  // red livery bands (diagonal blocks like the blueprint hull)
  g.fillStyle = '#9e2a22';
  g.beginPath(); g.moveTo(0, 380); g.lineTo(1024, 250); g.lineTo(1024, 470); g.lineTo(0, 600); g.fill();
  g.beginPath(); g.moveTo(560, 1024); g.lineTo(820, 700); g.lineTo(1024, 700); g.lineTo(1024, 1024); g.fill();
  // gold eagle emblem (stylised spread wings)
  const eagle = (x: number, y: number, k: number) => { g.save(); g.translate(x, y); g.scale(k, k); g.fillStyle = 'rgba(232,196,120,0.85)';
    g.beginPath(); g.moveTo(0, -20); g.lineTo(10, 0); g.lineTo(60, -30); g.lineTo(40, 5); g.lineTo(70, 0); g.lineTo(30, 25); g.lineTo(8, 22); g.lineTo(0, 50); g.lineTo(-8, 22); g.lineTo(-30, 25); g.lineTo(-70, 0); g.lineTo(-40, 5); g.lineTo(-60, -30); g.lineTo(-10, 0); g.closePath(); g.fill(); g.restore(); };
  eagle(520, 420, 1.3); eagle(880, 860, 0.9);
  // panel seams
  g.strokeStyle = 'rgba(40,32,28,0.55)'; g.lineWidth = 3;
  for (let i = 0; i <= 8; i++) { g.beginPath(); g.moveTo(i * 128 + (R() - 0.5) * 20, 0); g.lineTo(i * 128 + (R() - 0.5) * 20, 1024); g.stroke(); }
  for (let i = 0; i <= 6; i++) { g.beginPath(); g.moveTo(0, i * 170); g.lineTo(1024, i * 170 + (R() - 0.5) * 40); g.stroke(); }
  // chipped paint & grime (dark metal showing through), streaks
  for (let i = 0; i < 260; i++) { const x = R() * 1024, y = R() * 1024, r = 2 + R() * 16; g.fillStyle = `rgba(${R() < 0.3 ? '110,60,30' : '45,40,38'},${0.5 + R() * 0.5})`;
    g.beginPath(); for (let k = 0; k < 7; k++) { const a = (k / 7) * 6.28; const rr = r * (0.5 + R()); k ? g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr) : g.moveTo(x + rr, y); } g.fill(); }
  for (let i = 0; i < 120; i++) { g.fillStyle = 'rgba(60,45,35,0.12)'; g.fillRect(R() * 1024, R() * 1024, 2, 20 + R() * 80); }
  // stencil-like hull markings
  g.fillStyle = 'rgba(30,30,30,0.7)'; for (let i = 0; i < 6; i++) g.fillRect(140 + i * 26, 700, 16, 34);
  // full-resolution micro grime/speckle so the 2K livery holds up in close chase and cockpit views
  g.setTransform(1, 0, 0, 1, 0, 0);
  for (let i = 0; i < 60000; i++) { const v = R(); g.fillStyle = v < 0.5 ? `rgba(40,34,30,${R() * 0.07})` : `rgba(255,252,245,${R() * 0.05})`; g.fillRect(R() * 2048, R() * 2048, 1 + R() * 2, 1 + R() * 2); }
  liveryTex = new THREE.CanvasTexture(c); liveryTex.colorSpace = THREE.SRGBColorSpace; liveryTex.wrapS = liveryTex.wrapT = THREE.RepeatWrapping; liveryTex.anisotropy = 8;
  return liveryTex;
}

/** Loft a chamfered-octagon hull through sections [z, halfWidth, halfHeight, yOffset]. */
function loft(sections: [number, number, number, number][], chamfer = 0.35) {
  const prof = (w: number, h: number) => { const c = Math.min(w, h) * chamfer; return [[w, h - c], [w - c, h], [-w + c, h], [-w, h - c], [-w, -h + c], [-w + c, -h], [w - c, -h], [w, -h + c]] as [number, number][]; };
  const pos: number[] = [], uv: number[] = [], idx: number[] = []; const N = 8;
  sections.forEach(([z, w, h, y], i) => { prof(w, h).concat([prof(w, h)[0]]).forEach(([x, yy], j) => { pos.push(x, yy + y, z); uv.push(j / N, i / (sections.length - 1)); }); });
  for (let i = 0; i < sections.length - 1; i++) for (let j = 0; j < N; j++) { const a = i * (N + 1) + j, b2 = a + N + 1; idx.push(a, b2, a + 1, b2, b2 + 1, a + 1); }
  // caps
  const capIdx = (i: number, flip: boolean) => { const base = pos.length / 3; const [z, , , y] = sections[i]; pos.push(0, y, z); uv.push(0.5, 0.5); for (let j = 0; j < N; j++) { const a = i * (N + 1) + j; flip ? idx.push(base, a + 1, a) : idx.push(base, a, a + 1); } };
  capIdx(0, true); capIdx(sections.length - 1, false);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}

/** THE NOMADE — light explorer (per blueprint): long angular hull with a beak nose, glazed cockpit, worn white/red livery,
 *  exposed mechanical midsection (gold pistons, pipes, cargo crate), twin pod engines with cyan cores, swept rear wings. */
export function buildNomade(): ShipModel {
  const root = new THREE.Group(); const flames: THREE.Mesh[] = []; const sprites: THREE.Sprite[] = [];
  // livery albedo painted in code; surface relief from the library's 04 Nomade Hull normal/roughness/AO
  const paint = new THREE.MeshStandardMaterial({ map: livery(), normalMap: tex('04_Nomade_Hull', 'Normal', [2, 2]), roughnessMap: tex('04_Nomade_Hull', 'Roughness', [2, 2]), aoMap: tex('04_Nomade_Hull', 'AO', [2, 2]), color: '#a39d94', roughness: 0.9, metalness: 0.2 });
  const mech = pbr('06_Engine_Nacelle_Metal', [1, 2]);            // exposed machinery, struts, engine shrouds inner
  const dark = pbr('05_Nomade_Ceramic_Composite', [2, 2], { color: '#5a5f66' }); // dark composite underside
  const gold = new THREE.MeshStandardMaterial({ color: '#c9962e', metalness: 1, roughness: 0.3 });
  const copper = new THREE.MeshStandardMaterial({ color: '#b5662f', metalness: 1, roughness: 0.35 });
  const crate = new THREE.MeshStandardMaterial({ color: '#8a5a22', metalness: 0.6, roughness: 0.55 });
  const cyan = new THREE.MeshStandardMaterial({ color: '#04161c', emissive: '#38e8ff', emissiveIntensity: 2.6 });
  const orange = new THREE.MeshStandardMaterial({ color: '#1a0800', emissive: '#ff6a1a', emissiveIntensity: 2.6 });
  const add = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => { const me = new THREE.Mesh(g, m); me.position.set(x, y, z); root.add(me); return me; };

  // main hull: beak nose → cockpit section → body → tapered stern
  add(loft([[-3.3, 0.05, 0.04, -0.05], [-2.7, 0.32, 0.18, 0.0], [-1.9, 0.55, 0.36, 0.08], [-0.9, 0.7, 0.46, 0.12], [0.3, 0.72, 0.5, 0.1], [1.4, 0.62, 0.42, 0.06], [2.3, 0.4, 0.3, 0.04]]), paint);
  // lower "mandible" under the beak + dark belly
  add(loft([[-3.0, 0.04, 0.03, -0.28], [-2.3, 0.28, 0.1, -0.3], [-1.2, 0.48, 0.16, -0.34], [0.0, 0.5, 0.16, -0.4], [1.6, 0.4, 0.14, -0.36]]), dark);
  // glazed cockpit canopy with frame bars
  add(loft([[-2.45, 0.08, 0.04, 0.24], [-2.0, 0.34, 0.2, 0.36], [-1.2, 0.42, 0.26, 0.46], [-0.6, 0.36, 0.2, 0.46]], 0.5), glassMat('08_Nomade_Cockpit_Glass', [1, 1], shipOptions.transmission, { emissiveIntensity: 0.4, depthWrite: true, color: '#9fd8ff' }));
  for (const z of [-1.95, -1.5, -1.05]) add(new THREE.BoxGeometry(0.72, 0.04, 0.05), mech, 0, 0.58 + (z + 2) * 0.04, z);
  add(new THREE.BoxGeometry(0.04, 0.05, 1.5), mech, 0, 0.64, -1.45);
  // dorsal spine module and raised sensor block
  add(loft([[-0.6, 0.3, 0.12, 0.6], [0.2, 0.36, 0.18, 0.66], [1.3, 0.3, 0.14, 0.6], [1.8, 0.16, 0.08, 0.55]]), paint);
  add(new THREE.BoxGeometry(0.5, 0.22, 0.6), mech, 0, 0.86, 0.5);
  add(new THREE.CylinderGeometry(0.012, 0.02, 1.1, 5), gold, 0.18, 1.4, -0.1).rotation.x = 0.15; // antenna
  // exposed mechanical midsection: pipes, gold pistons, cargo crate
  for (const side of [-1, 1]) {
    const pipe = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(side * 0.7, -0.05, -0.6), new THREE.Vector3(side * 0.85, -0.1, 0.2), new THREE.Vector3(side * 0.78, 0.0, 1.0)]), 14, 0.05, 6);
    add(pipe, copper);
    for (const z of [-0.2, 0.35]) { const p = add(new THREE.CylinderGeometry(0.05, 0.05, 0.6, 8), gold, side * 0.78, 0.18, z); p.rotation.z = Math.PI / 2; add(new THREE.CylinderGeometry(0.08, 0.08, 0.18, 8), mech, side * 0.55, 0.18, z).rotation.z = Math.PI / 2; }
  }
  add(new THREE.BoxGeometry(0.42, 0.34, 0.6), crate, -0.92, -0.32, 0.4);
  add(new THREE.BoxGeometry(0.44, 0.06, 0.62), mech, -0.92, -0.13, 0.4);
  // emissive accents: cyan side strips, orange chin strip
  for (const side of [-1, 1]) { add(new THREE.BoxGeometry(0.02, 0.05, 1.2), cyan, side * 0.69, -0.05, -1.4); add(new THREE.BoxGeometry(0.02, 0.04, 0.5), cyan, side * 0.73, 0.2, 0.9); }
  add(new THREE.BoxGeometry(0.5, 0.03, 0.03), orange, 0, -0.42, -1.6);
  // swept rear wings angled up, with red tips (livery) and small tail fins
  const wingShape = new THREE.Shape(); wingShape.moveTo(0, 0); wingShape.lineTo(1.9, 0.7); wingShape.lineTo(2.15, 1.15); wingShape.lineTo(1.7, 1.15); wingShape.lineTo(0, 0.9);
  const wingG = new THREE.ExtrudeGeometry(wingShape, { depth: 0.06, bevelEnabled: false }); wingG.rotateX(Math.PI / 2);
  const wl = add(wingG, paint, 0.35, 0.22, 1.0); wl.rotation.z = 0.22; wl.rotation.y = 0.05;
  const wr = add(wingG.clone(), paint, -0.35, 0.22, 1.0); wr.scale.x = -1; wr.rotation.z = -0.22; wr.rotation.y = -0.05;
  for (const side of [-1, 1]) { const f = add(new THREE.BoxGeometry(0.05, 0.55, 0.7), paint, side * 0.32, 0.6, 1.9); f.rotation.x = -0.45; f.rotation.z = side * -0.2; }
  // twin pod engines on struts: octagonal livery shroud, mechanical inner, cyan intake + exhaust cores
  for (const side of [-1, 1]) {
    const x = side * 1.55;
    const shroud = new THREE.CylinderGeometry(0.42, 0.46, 1.7, 8, 1, true); shroud.rotateX(Math.PI / 2); add(shroud, paint, x, -0.05, 1.5).rotation.z = Math.PI / 8;
    const inner = new THREE.CylinderGeometry(0.34, 0.3, 1.8, 12); inner.rotateX(Math.PI / 2); add(inner, mech, x, -0.05, 1.5);
    const cowl = new THREE.CylinderGeometry(0.3, 0.44, 0.5, 8); cowl.rotateX(-Math.PI / 2); add(cowl, paint, x, -0.05, 0.45).rotation.z = Math.PI / 8;
    const intake = new THREE.TorusGeometry(0.24, 0.05, 6, 20); add(intake, cyan, x, -0.05, 0.2);
    add(new THREE.CircleGeometry(0.18, 16), cyan, x, -0.05, 0.19).rotation.y = Math.PI;
    const ring = new THREE.TorusGeometry(0.33, 0.05, 6, 24); add(ring, cyan, x, -0.05, 2.36);
    add(new THREE.CircleGeometry(0.28, 20), cyan, x, -0.05, 2.38);
    for (const y of [-0.2, 0.12]) add(new THREE.BoxGeometry(1.0, 0.07, 0.35), mech, side * 1.05, y, 1.1);
    add(new THREE.BoxGeometry(0.05, 0.05, 1.3), cyan, x + side * 0.45, -0.05, 1.5);
    const f = flame(2.4, 0.26); f.position.set(x, -0.05, 2.4); root.add(f); flames.push(f);
    const sp = flameSprite(0.8); sp.position.set(x, -0.05, 2.8); root.add(sp); sprites.push(sp);
  }
  const shield = shieldMesh(3.2, '#6fe8ff'); root.add(shield);
  return { root, flames, shield, sprites };
}

let shipManifest: Promise<string[]> | null = null;
/** Optional external GLB; procedural model is used if the file is missing or fails. */
export async function loadShip(id: ShipId): Promise<ShipModel> {
  const proc = id === 'ark' ? buildArk() : buildNomade();
  try {
    // optional external models are listed in assets/ships/available.json (no blind probing → no 404s)
    const list = (shipManifest ||= fetch('./assets/ships/available.json').then((r) => (r.ok ? r.json() : [])).catch(() => [])) as Promise<string[]>;
    if (!(await list).includes(id)) return proc;
    const url = `./assets/ships/${id}.glb`;
    const gltf = await new GLTFLoader().loadAsync(url);
    const model = gltf.scene; const box = new THREE.Box3().setFromObject(model); const size = box.getSize(new THREE.Vector3());
    const target = id === 'ark' ? 8.5 : 5; const k = target / Math.max(size.x, size.z);
    model.scale.setScalar(k); model.position.sub(box.getCenter(new THREE.Vector3()).multiplyScalar(k));
    const root = new THREE.Group(); root.add(model);
    proc.flames.forEach((f) => root.add(f)); proc.sprites.forEach((f) => root.add(f)); root.add(proc.shield);
    return { root, flames: proc.flames, shield: proc.shield, sprites: proc.sprites };
  } catch { return proc; }
}
