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
    id: 'ark', name: 'THE ARK', tagline: 'Concentric industrial hauler. Unstoppable once it gets moving.',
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

export function buildArk(): ShipModel {
  const root = new THREE.Group(); const flames: THREE.Mesh[] = [];
  const armour = new THREE.MeshStandardMaterial({ color: '#5d6b80', map: panelTexture('#5a6577', 3, 8), metalness: 0.85, roughness: 0.42 });
  const dark = new THREE.MeshStandardMaterial({ color: '#2a3140', map: panelTexture('#313a4a', 9, 5), metalness: 0.9, roughness: 0.5 });
  const steel = new THREE.MeshStandardMaterial({ color: '#9aa4b2', metalness: 1, roughness: 0.25 });
  const glow = engineMat();
  // concentric rings lying flat (axis = Y)
  const ringRadii = [3.9, 2.9, 1.9];
  ringRadii.forEach((r, i) => {
    const t = new THREE.Mesh(new THREE.TorusGeometry(r, i === 0 ? 0.45 : 0.28, 12, 64), i === 1 ? dark : armour);
    t.rotation.x = Math.PI / 2; t.position.y = i * 0.12; root.add(t);
  });
  // flat deck between rings
  const deck = new THREE.Mesh(new THREE.RingGeometry(1.2, 3.8, 64, 1), dark); deck.rotation.x = -Math.PI / 2; deck.position.y = -0.05; root.add(deck);
  const under = deck.clone(); under.rotation.x = Math.PI / 2; under.position.y = -0.15; root.add(under);
  // hub
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.35, 1.1, 24), armour); hub.position.y = 0.25; root.add(hub);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.85, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#0d1a26', metalness: 0.2, roughness: 0.05, emissive: '#1a5f7a', emissiveIntensity: 0.6 }));
  dome.position.y = 0.8; root.add(dome);
  // radial spokes + armour blocks on rim
  const spokeG = new THREE.BoxGeometry(0.22, 0.32, 2.6);
  const blockG = new THREE.BoxGeometry(0.9, 0.55, 0.6);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const sp = new THREE.Mesh(spokeG, steel); sp.position.set(Math.sin(a) * 2.5, 0.12, Math.cos(a) * 2.5); sp.rotation.y = a; root.add(sp);
    if (i % 3 !== 0) { const b = new THREE.Mesh(blockG, armour); b.position.set(Math.sin(a + 0.26) * 3.95, 0.35, Math.cos(a + 0.26) * 3.95); b.rotation.y = a + 0.26; root.add(b); }
  }
  // radial heat vents (emissive slits)
  const ventG = new THREE.BoxGeometry(0.08, 0.06, 0.7);
  const ventM = new THREE.MeshStandardMaterial({ color: '#000', emissive: ORANGE, emissiveIntensity: 1.6 });
  for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2; const v = new THREE.Mesh(ventG, ventM); v.position.set(Math.sin(a) * 1.55, 0.2, Math.cos(a) * 1.55); v.rotation.y = a; root.add(v); }
  // engines at rear rim (+Z)
  const nozG = new THREE.CylinderGeometry(0.5, 0.65, 1.0, 16, 1, true); nozG.rotateX(Math.PI / 2);
  [-2.1, -0.7, 0.7, 2.1].forEach((x) => {
    const z = Math.sqrt(3.9 * 3.9 - x * x) + 0.2;
    const noz = new THREE.Mesh(nozG, steel); noz.position.set(x, 0.1, z); root.add(noz);
    const core = new THREE.Mesh(new THREE.CircleGeometry(0.48, 16), glow); core.position.set(x, 0.1, z + 0.35); root.add(core);
    const f = flame(3.2, 0.42); f.position.set(x, 0.1, z + 0.5); root.add(f); flames.push(f);
  });
  // forward sensor prongs
  [-0.9, 0.9].forEach((x) => { const p = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 1.6), steel); p.position.set(x, 0.15, -4.4); root.add(p); });
  const nav = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), new THREE.MeshBasicMaterial({ color: '#7ff' })); nav.position.set(0, 0.2, -5.2); root.add(nav);
  const shield = shieldMesh(5.6, '#5fd0ff'); root.add(shield);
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
