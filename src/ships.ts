import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { panelTexture } from './textures';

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
    id: 'nomade', name: 'THE NOMADE', tagline: 'Modular explorer. Light, twitchy, merciless in the corners.',
    maxSpeed: 91, accel: 32, brake: 48, turn: 84, grip: 3.4, drift: 0.65, mass: 1.0, boostMul: 1.28, boostDrain: 30, radius: 2.2,
    special: 'OVERDRIVE', specialDesc: 'Engines past redline: violent speed surge', specialCooldown: 11, specialDuration: 2.6,
    camBack: 11, camUp: 4, cockpit: new THREE.Vector3(0, 0.75, -1.9),
    steerResponse: 9, boostRamp: 4.5, boostKick: 1.5, accelCurve: 2.6, coastDrag: 7,
    highSpeedLoss: 0.18, driftTurn: 0.95, driftGrip: 0.35, bankMax: 0.7, bankRate: 7,
    trail: { color: '#7fd8ff', boost: '#e8f8ff', size: 0.45, rate: 2 },
    bars: { speed: 0.82, accel: 0.95, handling: 0.95, armour: 0.35 },
  },
};

const ORANGE = new THREE.Color('#ff7a1f');

/** RADIATION RACE PBR Texture Library v1 (public/assets/textures). Cached so preview + race ships share GPU textures. */
const texLoader = new THREE.TextureLoader(); const texCache = new Map<string, THREE.Texture>();
function libTex(set: string, map: string, repeat: [number, number], srgb = false) {
  const key = `${set}/${map}/${repeat.join('x')}`; let t = texCache.get(key);
  if (!t) {
    t = texLoader.load(`./assets/textures/${set}/${map}.png`); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace; texCache.set(key, t);
  }
  return t;
}
/** Full PBR material from a library set: Albedo, Normal, Roughness, Metallic, AO. */
function pbr(set: string, repeat: [number, number], extra: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({
    map: libTex(set, 'Albedo', repeat, true), normalMap: libTex(set, 'Normal', repeat), roughnessMap: libTex(set, 'Roughness', repeat),
    metalnessMap: libTex(set, 'Metallic', repeat), aoMap: libTex(set, 'AO', repeat), metalness: 1, roughness: 1, aoMapIntensity: 0.8, ...extra,
  });
}

function engineMat() { return new THREE.MeshStandardMaterial({ color: '#2a1408', emissive: ORANGE, emissiveIntensity: 3.2, roughness: 0.4 }); }

/** Registers flame/glow meshes so the game can scale them with thrust. */
export interface ShipModel { root: THREE.Group; flames: THREE.Mesh[]; shield: THREE.Mesh; }

function flame(len: number, rad: number) {
  const g = new THREE.ConeGeometry(rad, len, 12, 1, true); g.translate(0, -len / 2, 0); g.rotateX(-Math.PI / 2); // points +Z (backwards)
  const m = new THREE.MeshBasicMaterial({ color: '#ff8a2a', transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(g, m); mesh.userData.base = len; return mesh;
}

function shieldMesh(r: number, color: string) {
  const m = new THREE.ShaderMaterial({
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { c: { value: new THREE.Color(color) }, k: { value: 0 }, t: { value: 0 } },
    vertexShader: 'varying vec3 n; varying vec3 v; varying vec3 p; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.); n = normalize(normalMatrix*normal); v = normalize(-mv.xyz); p = position; gl_Position = projectionMatrix*mv; }',
    fragmentShader: `uniform vec3 c; uniform float k; uniform float t; varying vec3 n; varying vec3 v; varying vec3 p;
      void main(){ float f = pow(1.0 - abs(dot(n, v)), 2.2);
        float hex = step(0.92, fract(p.x*1.6 + sin(p.z*1.6)*0.3)) + step(0.92, fract(p.z*1.6 + t*0.5));
        float band = smoothstep(0.15, 0.0, abs(fract(p.y*0.6 - t*1.2) - 0.5));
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
  const glow = engineMat();
  const lathe = (pts: [number, number][], mat: THREE.Material, seg = 64) => { const m = new THREE.Mesh(new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), seg), mat); root.add(m); return m; };
  // lower hull (bowl) and infrastructure ring
  lathe([[0.01, -1.05], [1.4, -1.0], [2.8, -0.8], [3.7, -0.45], [4.05, -0.15], [4.1, 0.0]], hull);
  lathe([[4.1, 0.0], [4.15, 0.12], [3.95, 0.18]], dark);
  // biosphere band: glass wall between lower and upper hull
  // 04 glass dome: lattice albedo + opacity + emissive glints
  const glass = new THREE.MeshStandardMaterial({ map: libTex('04_Glass_Dome', 'Albedo', [12, 1], true), alphaMap: libTex('04_Glass_Dome', 'Opacity', [12, 1]), normalMap: libTex('04_Glass_Dome', 'Normal', [12, 1]),
    roughnessMap: libTex('04_Glass_Dome', 'Roughness', [12, 1]), emissiveMap: libTex('04_Glass_Dome', 'Emissive', [12, 1], true), emissive: '#7fd0ff', emissiveIntensity: 0.25,
    transparent: true, opacity: 0.55, roughness: 1, metalness: 0.1, side: THREE.DoubleSide, depthWrite: false });
  lathe([[3.95, 0.18], [4.02, 0.5], [3.9, 0.85], [3.6, 1.0]], glass);
  // interior: forest floor ring, lake, tiny trees, waterfalls, central core column
  const floor = new THREE.Mesh(new THREE.RingGeometry(1.0, 3.9, 64), new THREE.MeshStandardMaterial({ color: '#2f5a26', roughness: 1 })); floor.rotation.x = -Math.PI / 2; floor.position.y = 0.2; root.add(floor);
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
  const stripMat = new THREE.MeshStandardMaterial({ map: libTex('05_Emissive_Light_Strips', 'Albedo', [16, 1], true), emissiveMap: libTex('05_Emissive_Light_Strips', 'Emissive', [16, 1], true), emissive: '#ffffff', emissiveIntensity: 2.2, roughness: 0.6, metalness: 0.3 });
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
  });
  const nav = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 8), new THREE.MeshBasicMaterial({ color: '#7ff' })); nav.position.set(0, 0.06, -4.2); root.add(nav);
  root.scale.setScalar(0.98);
  const shield = shieldMesh(5.6, '#5fd0ff'); shield.position.y = 0.4; root.add(shield);
  return { root, flames, shield };
}

export function buildNomade(): ShipModel {
  const root = new THREE.Group(); const flames: THREE.Mesh[] = [];
  const plate = new THREE.MeshStandardMaterial({ color: '#6d7d94', map: panelTexture('#6a7a90', 21, 6), metalness: 0.8, roughness: 0.38 });
  const dark = new THREE.MeshStandardMaterial({ color: '#262c36', metalness: 0.9, roughness: 0.55 });
  const steel = new THREE.MeshStandardMaterial({ color: '#b0b8c4', metalness: 1, roughness: 0.22 });
  const copper = new THREE.MeshStandardMaterial({ color: '#b5662f', metalness: 1, roughness: 0.35 });
  const glow = engineMat();
  // spine: hexagonal core module
  const spineG = new THREE.CylinderGeometry(0.55, 0.62, 3.0, 6); spineG.rotateX(Math.PI / 2);
  const spine = new THREE.Mesh(spineG, plate); root.add(spine);
  // cockpit module: tapered front with glass band
  const noseG = new THREE.CylinderGeometry(0.18, 0.55, 1.3, 6); noseG.rotateX(-Math.PI / 2);
  const nose = new THREE.Mesh(noseG, plate); nose.position.z = -2.1; root.add(nose);
  const glass = new THREE.Mesh(new THREE.SphereGeometry(0.42, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#081520', metalness: 0.3, roughness: 0.05, emissive: '#2a8cb0', emissiveIntensity: 0.5 }));
  glass.scale.set(1, 0.6, 1.6); glass.position.set(0, 0.42, -1.3); root.add(glass);
  // side cargo/fuel pods (modular, offset asymmetrically)
  const podG = new THREE.CapsuleGeometry(0.34, 1.4, 4, 12); podG.rotateX(Math.PI / 2);
  [[-1.05, -0.1, 0.1], [1.05, -0.1, 0.3]].forEach(([x, y, z]) => { const p = new THREE.Mesh(podG, x < 0 ? plate : dark); p.position.set(x, y, z); root.add(p);
    for (let k = -1; k <= 1; k++) { const band = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.04, 6, 16), steel); band.position.set(x, y, z + k * 0.5); root.add(band); } });
  // struts & exposed pipes
  const strutG = new THREE.BoxGeometry(1.1, 0.1, 0.18);
  [-0.6, 0.6].forEach((z) => { const s = new THREE.Mesh(strutG, steel); s.position.set(-0.55, -0.05, z); root.add(s); const s2 = s.clone(); s2.position.x = 0.55; root.add(s2); });
  const pipeCurve = new THREE.CatmullRomCurve3([new THREE.Vector3(0.3, 0.5, -0.8), new THREE.Vector3(0.45, 0.62, 0), new THREE.Vector3(0.35, 0.5, 1.2)]);
  const pipe = new THREE.Mesh(new THREE.TubeGeometry(pipeCurve, 16, 0.06, 6), copper); root.add(pipe);
  const pipe2 = pipe.clone(); pipe2.scale.x = -1; root.add(pipe2);
  // stabiliser fins (swept, small)
  const finShape = new THREE.Shape(); finShape.moveTo(0, 0); finShape.lineTo(1.5, 0.35); finShape.lineTo(1.6, 0.6); finShape.lineTo(0, 0.5);
  const finG = new THREE.ExtrudeGeometry(finShape, { depth: 0.06, bevelEnabled: false }); finG.rotateX(Math.PI / 2);
  const finL = new THREE.Mesh(finG, dark); finL.position.set(0.4, 0.05, 1.0); finL.rotation.y = 0.35; root.add(finL);
  const finR = finL.clone(); finR.scale.x = -1; finR.position.x = -0.4; finR.rotation.y = -0.35; root.add(finR);
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.8, 0.9), dark); tail.position.set(0, 0.7, 1.2); tail.rotation.x = -0.35; root.add(tail);
  // antenna mast
  const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.2), steel); ant.position.set(-0.3, 0.8, -0.3); ant.rotation.z = 0.2; root.add(ant);
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 6), new THREE.MeshBasicMaterial({ color: '#ff5533' })); tip.position.set(-0.42, 1.38, -0.3); root.add(tip);
  // twin engine nacelles
  const nacG = new THREE.CylinderGeometry(0.32, 0.4, 1.2, 12); nacG.rotateX(Math.PI / 2);
  [-0.55, 0.55].forEach((x) => {
    const n = new THREE.Mesh(nacG, steel); n.position.set(x, 0.15, 1.75); root.add(n);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.05, 6, 20), copper); ring.position.set(x, 0.15, 1.3); root.add(ring);
    const core = new THREE.Mesh(new THREE.CircleGeometry(0.3, 14), glow); core.position.set(x, 0.15, 2.36); root.add(core);
    const f = flame(2.4, 0.28); f.position.set(x, 0.15, 2.4); root.add(f); flames.push(f);
  });
  const shield = shieldMesh(3.2, '#6fe8ff'); root.add(shield);
  return { root, flames, shield };
}

/** Optional external GLB; procedural model is used if the file is missing or fails. */
export async function loadShip(id: ShipId): Promise<ShipModel> {
  const proc = id === 'ark' ? buildArk() : buildNomade();
  try {
    const url = `./assets/ships/${id}.glb`;
    const head = await fetch(url, { method: 'HEAD' });
    if (!head.ok || !(head.headers.get('content-type') || '').match(/model|octet|gltf/)) return proc;
    const gltf = await new GLTFLoader().loadAsync(url);
    const model = gltf.scene; const box = new THREE.Box3().setFromObject(model); const size = box.getSize(new THREE.Vector3());
    const target = id === 'ark' ? 8.5 : 5; const k = target / Math.max(size.x, size.z);
    model.scale.setScalar(k); model.position.sub(box.getCenter(new THREE.Vector3()).multiplyScalar(k));
    const root = new THREE.Group(); root.add(model);
    proc.flames.forEach((f) => root.add(f)); root.add(proc.shield);
    return { root, flames: proc.flames, shield: proc.shield };
  } catch { return proc; }
}
