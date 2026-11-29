import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Track, rng } from './track';
import { pbr, tex, release } from './texlib';

/**
 * TREE COLLECTION — six procedural species following the Tree Collection blueprint:
 * Biosphere Canopy, Blossom, Tropical Palm, Conifer, Crimson, Lumina.
 * Every species is built from modular parts (trunk/roots, branches, foliage clusters, vines, caps)
 * in two LODs, merged into one geometry per material, and drawn with InstancedMesh.
 * Wind sways branches and flutters leaves in the vertex shader (aWind = [sway, flutter]).
 */

export type SpeciesId = 'canopy' | 'blossom' | 'palm' | 'conifer' | 'crimson' | 'lumina' | 'shrub' | 'fern' | 'flowers' | 'rock' | 'mushroom';
/** wood = 13 bark · stone = 15 rock · leaf = species leaf atlas (17_*) cards · glowCard = Lumina atlas cards
 *  solid / solidS = untextured foliage volumes (S = follows the season tint) · glow = emissive Lumina caps & strands */
type Mat = 'wood' | 'stone' | 'leaf' | 'glowCard' | 'solid' | 'solidS' | 'glow';
export type Season = 'Spring' | 'Summer' | 'Autumn' | 'Winter';
type Atlas = 'Broadleaf' | 'Wisteria' | 'Maple' | 'Monstera' | 'Fern' | 'Lumina';
interface Built { parts: Partial<Record<Mat, THREE.BufferGeometry>>; height: number; radius: number; }

// ---------------- shared materials & textures ----------------
export const wind = { uTime: { value: 0 }, uStrength: { value: 1 } };

function windify<T extends THREE.Material>(m: T): T {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = wind.uTime; sh.uniforms.uStrength = wind.uStrength;
    sh.vertexShader = 'uniform float uTime;\nuniform float uStrength;\nattribute vec2 aWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vec3 ip = vec3(0.0);
      #ifdef USE_INSTANCING
        ip = instanceMatrix[3].xyz;
      #endif
      float ph = ip.x * 0.031 + ip.z * 0.027 + ip.y * 0.019;
      float sw = aWind.x * uStrength;
      transformed.x += (sin(uTime * 1.1 + ph) + 0.35 * sin(uTime * 2.7 + ph * 1.7)) * sw * 0.32;
      transformed.z += cos(uTime * 0.9 + ph * 1.3) * sw * 0.2;
      transformed += normal * sin(uTime * 6.5 + position.x * 2.1 + position.z * 1.7 + ph * 5.0) * aWind.y * 0.07 * uStrength;`);
  };
  m.customProgramCacheKey = () => 'wind';
  return m;
}

/** Leaf atlas per species (blueprint 'Leaf & foliage variants'). Palm fronds, conifer needles, flowers: no atlas in the library. */
const ATLAS: Partial<Record<SpeciesId, Atlas>> = { canopy: 'Broadleaf', blossom: 'Wisteria', crimson: 'Maple', lumina: 'Lumina', shrub: 'Monstera', fern: 'Fern' };
const SEASON_TINT: Record<Season, string> = { Spring: '#e6ffd8', Summer: '#ffffff', Autumn: '#ffb36a', Winter: '#c9d3dc' };
export const forestSeason = { current: 'Summer' as Season };

let base: Record<'wood' | 'stone' | 'solid' | 'solidS' | 'glow', THREE.Material> | null = null;
const leafMats = new Map<Atlas, THREE.MeshStandardMaterial>();
function baseMats() {
  return (base ||= {
    wood: windify(pbr('13_Tree_Bark', [1, 1], { vertexColors: true, metalness: 0 })),
    stone: pbr('15_Rock_Surface', [1, 1], { vertexColors: true, metalness: 0, flatShading: true }),
    solid: windify(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 })),
    solidS: windify(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, color: SEASON_TINT[forestSeason.current] })),
    // restrained bioluminescence
    glow: windify(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, emissive: '#3aa8ff', emissiveIntensity: 0.55 })),
  });
}
function atlasFolder(a: Atlas, season: Season) { return a === 'Lumina' ? '17_Leaves_Lumina_Lumina' : `17_Leaves_${a}_${season}`; }
/** Leaf card material: Albedo + Opacity cut-out (alphaTest), Normal, Roughness, Translucency as a faint back-light emissive. */
function leafMat(a: Atlas) {
  let m = leafMats.get(a);
  if (!m) {
    const f = atlasFolder(a, forestSeason.current); const glow = a === 'Lumina';
    m = windify(new THREE.MeshStandardMaterial({
      map: tex(f, 'Albedo'), alphaMap: tex(f, 'Opacity'), normalMap: tex(f, 'Normal'), roughnessMap: tex(f, 'Roughness'), roughness: 1, metalness: 0,
      emissiveMap: tex(f, 'Translucency'), emissive: glow ? '#4ab8ff' : '#6f8a3a', emissiveIntensity: glow ? 0.9 : 0.18,
      alphaTest: 0.5, side: THREE.DoubleSide, vertexColors: true,
    }));
    leafMats.set(a, m);
  }
  return m;
}
export function materialFor(id: SpeciesId, k: Mat): THREE.Material {
  if (k === 'leaf') return leafMat(ATLAS[id] || 'Broadleaf');
  if (k === 'glowCard') return leafMat('Lumina');
  return baseMats()[k];
}
/** Swap every seasonal leaf atlas (Lumina is season-less) and dispose the textures of the old season. */
export function setSeason(season: Season) {
  if (season === forestSeason.current) return; forestSeason.current = season;
  for (const [a, m] of leafMats) {
    if (a === 'Lumina') continue;
    release(m); const f = atlasFolder(a, season);
    m.map = tex(f, 'Albedo'); m.alphaMap = tex(f, 'Opacity'); m.normalMap = tex(f, 'Normal'); m.roughnessMap = tex(f, 'Roughness'); m.emissiveMap = tex(f, 'Translucency');
    m.emissive.set(season === 'Autumn' ? '#8a5a20' : season === 'Winter' ? '#6a7480' : '#6f8a3a'); m.needsUpdate = true;
  }
  (baseMats().solidS as THREE.MeshStandardMaterial).color.set(SEASON_TINT[season]);
}
/** kept for callers that only need the shared base materials */
export function treeMaterials() { return baseMats(); }

// ---------------- modular part builders ----------------
const UP = new THREE.Vector3(0, 1, 0);
class Kit {
  parts: Record<Mat, THREE.BufferGeometry[]> = { wood: [], stone: [], leaf: [], glowCard: [], solid: [], solidS: [], glow: [] };
  /** seasonal species: their untextured foliage volumes follow the season tint */
  seasonal = false;
  constructor(public R: () => number, public lod: number) {}
  /** route untextured foliage (cores, vines, petals, fronds) away from the alpha-tested atlas */
  private route(mat: Mat): Mat { return mat === 'leaf' ? (this.seasonal ? 'solidS' : 'solid') : mat; }
  private finish(g: THREE.BufferGeometry, color: THREE.ColorRepresentation, sway: number, flutter: number, solidUV: boolean | null, wood = false) {
    const ng = g.index ? g.toNonIndexed() : g; const n = ng.attributes.position.count; const c = new THREE.Color(color);
    const col = new Float32Array(n * 3); const w = new Float32Array(n * 2);
    const jitter = 0.9 + this.R() * 0.2;
    if (solidUV === null) c.lerp(new THREE.Color('#ffffff'), 0.75); // textured cards: atlas supplies the colour
    if (wood) c.lerp(new THREE.Color('#ffffff'), 0.55);             // bark/rock albedo supplies the colour
    for (let i = 0; i < n; i++) { col[i * 3] = c.r * jitter; col[i * 3 + 1] = c.g * jitter; col[i * 3 + 2] = c.b * jitter; w[i * 2] = sway; w[i * 2 + 1] = flutter; }
    ng.setAttribute('color', new THREE.BufferAttribute(col, 3)); ng.setAttribute('aWind', new THREE.BufferAttribute(w, 2));
    if (!ng.attributes.uv) ng.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    for (const k of Object.keys(ng.attributes)) if (!['position', 'normal', 'uv', 'color', 'aWind'].includes(k)) ng.deleteAttribute(k);
    return ng;
  }
  /** Tapered, optionally curved limb through points; used for trunks, roots, branches, vines. */
  limb(pts: THREE.Vector3[], r0: number, r1: number, color: THREE.ColorRepresentation, mat: Mat = 'wood', swayK = 0.05) {
    const radial = this.lod ? 4 : r0 > 0.6 ? 9 : 6; const segs = this.lod ? 1 : 2;
    const curve = new THREE.CatmullRomCurve3(pts);
    const steps = Math.max(1, (pts.length - 1) * segs);
    for (let i = 0; i < steps; i++) {
      const a = curve.getPoint(i / steps), b = curve.getPoint((i + 1) / steps); const len = a.distanceTo(b); if (len < 1e-3) continue;
      const ra = r0 + (r1 - r0) * (i / steps), rb = r0 + (r1 - r0) * ((i + 1) / steps);
      const g = new THREE.CylinderGeometry(rb, ra * 1.02, len * 1.04, radial, 1, true); g.translate(0, len / 2, 0);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, b.clone().sub(a).normalize())); g.translate(a.x, a.y, a.z);
      const uv = g.attributes.uv as THREE.BufferAttribute; for (let k = 0; k < uv.count; k++) uv.setY(k, uv.getY(k) * len * 0.3);
      this.parts[this.route(mat)].push(this.finish(g, color, Math.max(0, a.y) * swayK, 0, mat !== 'wood', mat === 'wood'));
    }
  }
  /** Foliage cluster: solid low-poly core + crossed alpha leaf cards (hi) or a single blob (lo). */
  cluster(c: THREE.Vector3, r: number, color: THREE.ColorRepresentation, opts: { mat?: Mat; cards?: number; flat?: number; sway?: number } = {}) {
    const mat = opts.mat || 'leaf'; const flat = opts.flat ?? 0.75; const sway = (opts.sway ?? 0.05) * c.y;
    const core = new THREE.IcosahedronGeometry(r * (this.lod ? 0.95 : 0.72), this.lod ? 0 : 1); core.scale(1, flat, 1);
    const pos = core.attributes.position as THREE.BufferAttribute; for (let i = 0; i < pos.count; i++) { const k = 0.85 + this.R() * 0.3; pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) * k, pos.getZ(i) * k); }
    core.computeVertexNormals(); core.translate(c.x, c.y, c.z);
    this.parts[this.route(mat)].push(this.finish(core, new THREE.Color(color).multiplyScalar(0.8), sway, 0.3, true));
    if (this.lod) return;
    const n = opts.cards ?? 5;
    for (let i = 0; i < n; i++) {
      const p = new THREE.PlaneGeometry(r * 1.5, r * 1.5);
      p.applyQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(this.R() * 3, this.R() * 3, this.R() * 3)));
      const d = new THREE.Vector3(this.R() - 0.5, (this.R() - 0.3) * flat, this.R() - 0.5).multiplyScalar(r * 0.9);
      p.translate(c.x + d.x, c.y + d.y, c.z + d.z);
      this.parts[mat === 'glow' ? 'glowCard' : 'leaf'].push(this.finish(p, color, sway, 1, null));
    }
  }
  /** Generic solid shape (cones, caps, petals, rocks). */
  solid(g: THREE.BufferGeometry, color: THREE.ColorRepresentation, mat: Mat, sway: number, flutter = 0) { this.parts[this.route(mat)].push(this.finish(g, color, sway, flutter, mat !== 'wood', mat === 'wood' || mat === 'stone')); }
  build(height: number, radius: number): Built {
    const parts: Built['parts'] = {};
    (Object.keys(this.parts) as Mat[]).forEach((k) => { if (this.parts[k].length) parts[k] = mergeGeometries(this.parts[k]); });
    return { parts, height, radius };
  }
}
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

// ---------------- species (shapes follow the blueprint sheet) ----------------
function canopy(K: Kit): Built {
  K.seasonal = true; const R = K.R; const bark = '#6b5340';
  // massive gnarled trunk with buttress roots
  K.limb([v(0, -0.5, 0), v(0.3, 3, 0.2), v(-0.2, 6, 0), v(0, 8.5, 0)], 2.0, 1.1, bark);
  const nRoots = K.lod ? 4 : 7;
  for (let i = 0; i < nRoots; i++) { const a = (i / nRoots) * Math.PI * 2 + R() * 0.4; const d = 3.5 + R() * 2.5; K.limb([v(Math.cos(a) * 0.8, 2.5, Math.sin(a) * 0.8), v(Math.cos(a) * d * 0.5, 0.8, Math.sin(a) * d * 0.5), v(Math.cos(a) * d, -0.3, Math.sin(a) * d)], 0.9, 0.2, bark, 'wood', 0); }
  // spreading limbs, crown clusters at limb ends, vines hanging below
  const tips: THREE.Vector3[] = [];
  const nB = K.lod ? 4 : 6;
  for (let i = 0; i < nB; i++) {
    const a = (i / nB) * Math.PI * 2 + R() * 0.5; const reach = 5 + R() * 3; const h = 10 + R() * 3;
    const tip = v(Math.cos(a) * reach, h, Math.sin(a) * reach); tips.push(tip);
    K.limb([v(0, 7.5, 0), v(Math.cos(a) * reach * 0.5, h - 1.5, Math.sin(a) * reach * 0.5), tip], 0.8, 0.25, bark);
  }
  const greens = ['#8fbf3a', '#a8c93f', '#6f9e32', '#b5d14a'];
  for (const t of tips) for (let j = 0; j < (K.lod ? 1 : 3); j++) K.cluster(t.clone().add(v((R() - 0.5) * 3, 1 + R() * 1.5, (R() - 0.5) * 3)), 3.2 + R() * 1.2, greens[Math.floor(R() * 4)], { cards: 6, flat: 0.6, sway: 0.03 });
  K.cluster(v(0, 14, 0), 4.5, greens[1], { cards: 7, flat: 0.55, sway: 0.03 });
  if (!K.lod) for (const t of tips) for (let j = 0; j < 4; j++) {
    const top = t.clone().add(v((R() - 0.5) * 4, -0.5, (R() - 0.5) * 4)); const len = 3 + R() * 4;
    K.limb([top, top.clone().add(v(R() - 0.5, -len * 0.5, R() - 0.5)), top.clone().add(v(0, -len, 0))], 0.09, 0.05, '#9fc23a', 'leaf', 0.06);
  }
  return K.build(17, 10);
}

function blossom(K: Kit): Built {
  const R = K.R; const bark = '#4e3a33';
  K.limb([v(0, -0.3, 0), v(0.8, 2, 0.2), v(-0.3, 4, 0), v(0.4, 5.5, 0.3)], 0.55, 0.28, bark);
  for (let i = 0; i < 3; i++) { const a = R() * 6.28; K.limb([v(0, 0.6, 0), v(Math.cos(a) * 1.4, -0.2, Math.sin(a) * 1.4)], 0.35, 0.12, bark, 'wood', 0); }
  const pinks = ['#c873e0', '#e48fd8', '#a35bd0', '#f3a8de'];
  const nB = K.lod ? 3 : 5;
  for (let i = 0; i < nB; i++) {
    const a = (i / nB) * 6.28 + R(); const tip = v(Math.cos(a) * (2.5 + R() * 1.5), 6 + R() * 1.5, Math.sin(a) * (2.5 + R() * 1.5));
    K.limb([v(0.3, 5, 0.2), tip], 0.22, 0.08, bark);
    K.cluster(tip.clone().add(v(0, 0.6, 0)), 1.9 + R() * 0.6, pinks[Math.floor(R() * 4)], { cards: 5, flat: 0.7, sway: 0.05 });
    // wisteria drapes: hanging flower racemes
    if (!K.lod) for (let j = 0; j < 4; j++) {
      const top = tip.clone().add(v((R() - 0.5) * 2.6, -0.3, (R() - 0.5) * 2.6)); const len = 1.2 + R() * 2;
      const g = new THREE.ConeGeometry(0.28, len, 5); g.rotateX(Math.PI); g.translate(top.x, top.y - len / 2, top.z); K.solid(g, pinks[Math.floor(R() * 4)], 'leaf', 0.06 * top.y, 0.6);
    }
  }
  K.cluster(v(0.3, 7.5, 0.2), 2.2, pinks[0], { cards: 5, flat: 0.7, sway: 0.05 });
  return K.build(9, 4.5);
}

function palm(K: Kit): Built {
  K.seasonal = true; const R = K.R; const lean = (R() - 0.5) * 2.5;
  const top = v(lean, 11, lean * 0.3);
  K.limb([v(0, -0.3, 0), v(lean * 0.2, 4, 0), v(lean * 0.6, 8, lean * 0.15), top], 0.5, 0.3, '#8a7356');
  if (!K.lod) for (let y = 1; y < 10.5; y += 0.7) { const t = y / 11; const g = new THREE.TorusGeometry(0.5 - t * 0.18, 0.06, 4, 10); g.rotateX(Math.PI / 2); g.translate(lean * t * t, y, lean * 0.3 * t * t); K.solid(g, '#6d5a42', 'wood', 0); }
  // arching fronds: rib + leaflet blades
  const nF = K.lod ? 6 : 10; const greens = ['#9ccc3c', '#7fb236', '#b4d94a'];
  for (let i = 0; i < nF; i++) {
    const a = (i / nF) * 6.28 + R() * 0.3; const len = 4.5 + R() * 1.5; const droop = 0.6 + R() * 0.5; const col = greens[i % 3];
    const pts: THREE.Vector3[] = []; for (let k = 0; k <= 4; k++) { const t = k / 4; pts.push(top.clone().add(v(Math.cos(a) * len * t, 1.2 * t - droop * len * t * t * 0.6, Math.sin(a) * len * t))); }
    K.limb(pts, 0.07, 0.03, col, 'leaf', 0.05);
    const side = v(-Math.sin(a), 0, Math.cos(a));
    for (let k = 1; k < (K.lod ? 4 : 9); k++) {
      const t = k / (K.lod ? 4 : 9); const p = new THREE.CatmullRomCurve3(pts).getPoint(t); const w = 1.4 * Math.sin(t * Math.PI) + 0.3;
      for (const sg of [-1, 1]) {
        const g = new THREE.BufferGeometry(); const tip = p.clone().addScaledVector(side, sg * w).add(v(0, -0.35 * w, 0)); const back = new THREE.CatmullRomCurve3(pts).getPoint(Math.max(0, t - 0.08));
        g.setAttribute('position', new THREE.Float32BufferAttribute([p.x, p.y, p.z, tip.x, tip.y, tip.z, back.x, back.y, back.z], 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([0.5, 0.5, 0.5, 0.5, 0.5, 0.5], 2)); g.computeVertexNormals();
        K.solid(g, col, 'leaf', 0.05 * p.y, 1);
      }
    }
  }
  for (let i = 0; i < 3; i++) { const g = new THREE.SphereGeometry(0.3, 6, 5); g.translate(top.x + (R() - 0.5) * 0.6, top.y - 0.4, top.z + (R() - 0.5) * 0.6); K.solid(g, '#6b4a26', 'wood', 0.4); }
  return K.build(12.5, 5);
}

function conifer(K: Kit): Built {
  K.seasonal = true; const R = K.R; const H = 15 + R() * 4;
  K.limb([v(0, -0.3, 0), v(0, H * 0.9, 0)], 0.5, 0.08, '#4a3a2c');
  const tiers = K.lod ? 4 : 8; const greens = ['#2f5e34', '#3c6e3a', '#28502e'];
  for (let i = 0; i < tiers; i++) {
    const t = i / tiers; const y = 2 + t * (H - 3); const r = (1 - t) * 3.6 + 0.6; const h = (H / tiers) * 1.6;
    const g = new THREE.ConeGeometry(r, h, K.lod ? 6 : 9, 1); const pos = g.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < pos.count; k++) if (pos.getY(k) < 0) { const j = 0.8 + R() * 0.4; pos.setXYZ(k, pos.getX(k) * j, pos.getY(k) - R() * 0.4, pos.getZ(k) * j); }
    g.rotateY(R() * 3); g.translate(0, y + h / 2, 0); g.computeVertexNormals();
    K.solid(g, greens[i % 3], 'leaf', 0.025 * y, 0.15);
    if (!K.lod && i < tiers - 1) K.cluster(v((R() - 0.5) * r, y + h * 0.2, (R() - 0.5) * r), r * 0.5, greens[(i + 1) % 3], { cards: 0, flat: 0.5, sway: 0.025 });
  }
  // faint blue glints as on the sheet — a few tiny glow seeds
  if (!K.lod) for (let i = 0; i < 6; i++) { const y = 3 + R() * (H - 5); const r = (1 - (y - 2) / H) * 3; const a = R() * 6.28; const g = new THREE.OctahedronGeometry(0.12); g.translate(Math.cos(a) * r, y, Math.sin(a) * r); K.solid(g, '#9fe0ff', 'glow', 0.025 * y); }
  return K.build(H, 4);
}

function crimson(K: Kit): Built {
  const R = K.R; const bark = '#3e302c';
  K.limb([v(0, -0.3, 0), v(-0.5, 2.5, 0.3), v(0.3, 4.5, 0)], 0.5, 0.3, bark);
  const reds = ['#d8341f', '#ef5a24', '#b8231c', '#f27a2a'];
  const nB = K.lod ? 4 : 6;
  for (let i = 0; i < nB; i++) {
    const a = (i / nB) * 6.28 + R() * 0.6; const tip = v(Math.cos(a) * (2.6 + R() * 1.4), 5 + R() * 2.5, Math.sin(a) * (2.6 + R() * 1.4));
    K.limb([v(0.3, 4, 0), tip.clone().multiplyScalar(0.6).add(v(0, 1.5, 0)), tip], 0.25, 0.08, bark);
    // layered maple tiers: flattened clusters
    K.cluster(tip, 1.8 + R() * 0.8, reds[Math.floor(R() * 4)], { cards: 5, flat: 0.5, sway: 0.05 });
  }
  K.cluster(v(0, 7.8, 0), 2.4, reds[1], { cards: 6, flat: 0.55, sway: 0.05 });
  return K.build(9, 4.5);
}

function lumina(K: Kit): Built {
  const R = K.R; const stem = '#6c5f86';
  // several twisted stalks, each topped by a glowing umbrella cap with hanging light strands
  const n = K.lod ? 3 : 4; let H = 0;
  for (let i = 0; i < n; i++) {
    const h = 4 + i * 1.8 + R() * 1.2; H = Math.max(H, h); const a = R() * 6.28; const off = i === 0 ? 0 : 1 + R() * 0.8;
    const top = v(Math.cos(a) * off * 1.6, h, Math.sin(a) * off * 1.6);
    K.limb([v(Math.cos(a) * off * 0.3, -0.3, Math.sin(a) * off * 0.3), v(Math.cos(a + 1) * off, h * 0.5, Math.sin(a + 1) * off), top], 0.32 - i * 0.04, 0.16, stem);
    const capR = 2.6 - i * 0.35 + R() * 0.4;
    const cap = new THREE.SphereGeometry(capR, K.lod ? 8 : 16, K.lod ? 3 : 6, 0, Math.PI * 2, 0, Math.PI * 0.42); cap.scale(1, 0.45, 1); cap.translate(top.x, top.y - capR * 0.22, top.z);
    K.solid(cap, '#2fa8f0', 'glow', 0.05 * h, 0.1);
    const under = new THREE.CircleGeometry(capR * 0.88, K.lod ? 8 : 16); under.rotateX(Math.PI / 2); under.translate(top.x, top.y - capR * 0.22, top.z); K.solid(under, '#1a3f6e', 'glow', 0.05 * h);
    K.cluster(top.clone().add(v(0, -capR * 0.45, 0)), capR * 0.55, '#bfe8ff', { mat: 'glow', cards: 4, flat: 0.4, sway: 0.05 });
    if (!K.lod) for (let j = 0; j < 7; j++) {
      const aa = (j / 7) * 6.28; const p = top.clone().add(v(Math.cos(aa) * capR * 0.8, -capR * 0.2, Math.sin(aa) * capR * 0.8)); const len = 0.8 + R() * 1.6;
      K.limb([p, p.clone().add(v(0, -len, 0))], 0.035, 0.02, '#8fe4ff', 'glow', 0.06);
    }
  }
  if (!K.lod) for (let i = 0; i < 5; i++) { const g = new THREE.SphereGeometry(0.15, 5, 4); g.translate((R() - 0.5) * 3, 0.1, (R() - 0.5) * 3); K.solid(g, '#7ff0ff', 'glow', 0); }
  return K.build(H + 1, 3);
}

// ground set: shrubs, ferns, flowers, rocks, mushrooms
function shrub(K: Kit): Built { K.seasonal = true; const R = K.R; const g = ['#4e8a35', '#5f9c3a', '#3e7230']; for (let i = 0; i < (K.lod ? 2 : 4); i++) K.cluster(v((R() - 0.5) * 1.6, 0.6 + R() * 0.5, (R() - 0.5) * 1.6), 0.9 + R() * 0.4, g[i % 3], { cards: 3, flat: 0.7, sway: 0.08 }); return K.build(1.8, 1.6); }
function fern(K: Kit): Built {
  K.seasonal = true; const R = K.R;
  for (let i = 0; i < (K.lod ? 1 : 2); i++) K.cluster(v((R() - 0.5) * 0.6, 0.45, (R() - 0.5) * 0.6), 0.75, '#6aa83a', { cards: 4, flat: 0.5, sway: 0.08 });
  return K.build(1, 1.5);
}
function flowers(K: Kit): Built {
  const R = K.R;
  for (let i = 0; i < (K.lod ? 3 : 7); i++) { const p = v((R() - 0.5) * 1.6, 0, (R() - 0.5) * 1.6); const h = 0.4 + R() * 0.4;
    K.limb([p, p.clone().add(v(0, h, 0))], 0.025, 0.02, '#4f7d2c', 'leaf', 0.1);
    const head = new THREE.IcosahedronGeometry(0.13 + R() * 0.06, 0); head.scale(1, 0.5, 1); head.translate(p.x, p.y + h, p.z); K.solid(head, '#ffffff', 'leaf', 0.1 * h, 0.5); }
  return K.build(0.8, 1);
}
function rock(K: Kit): Built { const g = new THREE.DodecahedronGeometry(1, K.lod ? 0 : 1); const pos = g.attributes.position as THREE.BufferAttribute; for (let i = 0; i < pos.count; i++) pos.setY(i, pos.getY(i) * 0.6); g.computeVertexNormals(); K.solid(g, '#9a9b96', 'stone', 0); K.cluster(v(0.2, 0.55, 0), 0.5, '#6b9a3a', { cards: 2, flat: 0.3, sway: 0 }); return K.build(1, 1); }
function mushroom(K: Kit): Built {
  const R = K.R;
  for (let i = 0; i < (K.lod ? 2 : 4); i++) { const p = v((R() - 0.5) * 1.2, 0, (R() - 0.5) * 1.2); const h = 0.3 + R() * 0.5;
    K.limb([p, p.clone().add(v(0, h, 0))], 0.06, 0.05, '#e8e0d0', 'leaf', 0);
    const cap = new THREE.SphereGeometry(0.22 + R() * 0.15, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2); cap.scale(1, 0.6, 1); cap.translate(p.x, p.y + h, p.z); K.solid(cap, i % 2 ? '#e0582a' : '#6fd8ff', i % 2 ? 'leaf' : 'glow', 0); }
  return K.build(0.8, 0.8);
}

const BUILDERS: Record<SpeciesId, (K: Kit) => Built> = { canopy, blossom, palm, conifer, crimson, lumina, shrub, fern, flowers, rock, mushroom };
export const TREE_SPECIES: SpeciesId[] = ['canopy', 'blossom', 'palm', 'conifer', 'crimson', 'lumina'];

/** Build one variant of a species at an LOD (0 = hero, 1 = distant). Same seed → same silhouette. */
export function buildSpecies(id: SpeciesId, seed: number, lod: number) { return BUILDERS[id](new Kit(rng(seed), lod)); }

// ---------------- the forest: placement, instancing, LOD ----------------
/** Ground height of the biosphere and its surrounding hills, in track-frame v. Shared with the terrain mesh. */
export const bioGround = (s: number, u: number) => -6 + Math.max(0, Math.abs(u) - 42) * 0.45 + (Math.sin(s * 0.03 + u * 0.05) + Math.sin(s * 0.011 - u * 0.02)) * 4 * Math.min(1, Math.max(0, Math.abs(u) - 42) / 20);
export const riverU = (s: number) => -24 + Math.sin(s * 0.012) * 8;

interface Inst { m: THREE.Matrix4; p: THREE.Vector3; c: THREE.Color; }
interface Variant { id: SpeciesId; lod: [Built, Built]; inst: Inst[]; meshes: { lod: number; mesh: THREE.InstancedMesh }[]; }

export class Forest {
  group = new THREE.Group(); variants: Variant[] = []; stats = { instances: 0, drawn: 0, hi: 0 };
  private timer = 0; hiDist: number; farDist: number;
  constructor(private track: Track, quality: 'high' | 'low') {
    this.hiDist = quality === 'high' ? 120 : 70; this.farDist = quality === 'high' ? 900 : 600;
    const density = quality === 'high' ? 1 : 0.55;
    this.place(density);
  }

  private variant(id: SpeciesId, seed: number) {
    const v: Variant = { id, lod: [buildSpecies(id, seed, 0), buildSpecies(id, seed, 1)], inst: [], meshes: [] };
    this.variants.push(v); return v;
  }

  private place(density: number) {
    const T = this.track; const L = T.length; const s0 = L * 0.665, s1 = L * 0.995; const R = rng(4242);
    const pick = <X>(a: X[]) => a[Math.floor(R() * a.length)];
    const V = Object.fromEntries((Object.keys(BUILDERS) as SpeciesId[]).map((id) => [id, [this.variant(id, 100 + id.length * 7), this.variant(id, 900 + id.length * 13)]])) as Record<SpeciesId, Variant[]>;
    const placed: { s: number; u: number; r: number }[] = [];
    const free = (s: number, u: number, r: number) => { for (const p of placed) { const ds = p.s - s, du = p.u - u; const m = (p.r + r) * 0.6; if (Math.abs(ds) < m && ds * ds + du * du < m * m) return false; } return true; };
    const domeH = (u: number) => 30 * Math.sqrt(Math.max(0, 1 - (u / 40) ** 2)); // headroom under the habitat glass
    const put = (id: SpeciesId, s: number, u: number, scale: number, tint?: THREE.Color) => {
      const v = pick(V[id]); const b = v.lod[0];
      const g = bioGround(s, u); const m = this.track.matrix(s, u, g - 0.2, 1);
      m.multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler((R() - 0.5) * 0.08, R() * 6.28, (R() - 0.5) * 0.08))).multiply(new THREE.Matrix4().makeScale(scale * (0.9 + R() * 0.2), scale, scale * (0.9 + R() * 0.2)));
      const c = tint ?? new THREE.Color().setHSL(0, 0, 0.85 + R() * 0.3);
      v.inst.push({ m, p: this.track.point(s, u, g + b.height * scale * 0.5), c }); placed.push({ s, u, r: b.radius * scale });
    };
    const tries = (n: number, f: () => void) => { for (let i = 0; i < n * density; i++) f(); };
    // 1. emergent canopy giants: outside the glass on the hills, plus a few framing the passage inside
    tries(70, () => { const s = s0 - 40 + R() * (s1 - s0 + 80); const u = (R() < 0.5 ? -1 : 1) * (48 + R() * 50); const sc = 1.1 + R() * 0.7; if (free(s, u, 10 * sc)) put('canopy', s, u, sc); });
    tries(30, () => { const s = s0 + 30 + R() * (s1 - s0 - 60); const u = (R() < 0.5 ? -1 : 1) * (T.halfWidth(s) + 13 + R() * 6); const sc = Math.min(1.1, domeH(u) / 18); if (Math.abs(u - riverU(s)) > 11 && free(s, u, 10 * sc)) put('canopy', s, u, sc); });
    // 2. conifers on the high ground (highland zone)
    tries(260, () => { const s = s0 - 60 + R() * (s1 - s0 + 120); const u = (R() < 0.5 ? -1 : 1) * (85 + R() * 40); const sc = 0.8 + R() * 0.7; if (free(s, u, 3.5 * sc)) put('conifer', s, u, sc); });
    // 3. palms along the river banks (tropical zone)
    tries(90, () => { const s = s0 + R() * (s1 - s0); const u = riverU(s) + (R() < 0.5 ? -1 : 1) * (6.5 + R() * 3); const sc = Math.min(1.2, (domeH(u) - 2) / 13) * (0.8 + R() * 0.3); if (Math.abs(u) > T.halfWidth(s) + 4 && free(s, u, 4 * sc)) put('palm', s, u, sc); });
    // 4. medium decorative trees inside the passage (mix by zone: blossom near the start, crimson in the middle, lumina deep inside)
    tries(1100, () => {
      const s = s0 + R() * (s1 - s0); const W = T.halfWidth(s); const u = (R() < 0.5 ? -1 : 1) * (W + 5 + R() ** 0.7 * 30);
      if (Math.abs(u) > 38 || Math.abs(u - riverU(s)) < 7) return;
      const f = (s - s0) / (s1 - s0); const r = R();
      const id: SpeciesId = r < 0.15 ? 'lumina' : f < 0.4 ? (r < 0.6 ? 'blossom' : 'crimson') : f < 0.7 ? (r < 0.55 ? 'crimson' : 'blossom') : (r < 0.55 ? 'lumina' : 'crimson');
      const sc = Math.min(1.3, (domeH(u) - 1) / 9) * (0.75 + R() * 0.5); if (sc < 0.5) return;
      if (free(s, u, 4.5 * sc)) put(id, s, u, sc);
    });
    // 5. outside medium trees for depth
    tries(260, () => { const s = s0 - 40 + R() * (s1 - s0 + 80); const u = (R() < 0.5 ? -1 : 1) * (44 + R() * 45); const id = pick<SpeciesId>(['crimson', 'blossom', 'lumina', 'palm']); const sc = 0.9 + R() * 0.6; if (free(s, u, 4.5 * sc)) put(id, s, u, sc); });
    // 6. understory & ground set: kept off the racing surface (|u| > W + 1.5)
    const flowerTints = ['#ffd84a', '#ff6fa8', '#ffffff', '#9f7bff', '#ff8a3a'].map((c) => new THREE.Color(c));
    tries(2600, () => { const s = s0 + R() * (s1 - s0); const W = T.halfWidth(s); const u = (R() < 0.5 ? -1 : 1) * (W + 1.8 + R() * 34); if (Math.abs(u - riverU(s)) < 5.5 || Math.abs(u) > 39) return;
      const r = R(); const id: SpeciesId = r < 0.32 ? 'shrub' : r < 0.6 ? 'fern' : r < 0.85 ? 'flowers' : r < 0.94 ? 'rock' : 'mushroom';
      put(id, s, u, 0.7 + R() * 0.7, id === 'flowers' ? pick(flowerTints) : undefined); });
    // build instanced meshes: per variant × LOD × material
    for (const v of this.variants) {
      if (!v.inst.length) continue;
      for (const lod of [0, 1]) for (const [k, geo] of Object.entries(v.lod[lod].parts) as [Mat, THREE.BufferGeometry][]) {
        const mesh = new THREE.InstancedMesh(geo, materialFor(v.id, k), v.inst.length); mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false; mesh.count = 0; mesh.visible = false; v.inst.forEach((_, i) => mesh.setColorAt(i, new THREE.Color(1, 1, 1)));
        this.group.add(mesh); v.meshes.push({ lod, mesh });
      }
      this.stats.instances += v.inst.length;
    }
  }

  /** Wind + distance LOD. Re-buckets instances into hero/distant meshes a few times per second. */
  update(t: number, cam: THREE.Vector3, dt: number, force = false) {
    wind.uTime.value = t;
    this.timer -= dt; if (this.timer > 0 && !force) return; this.timer = 0.2;
    const hi2 = this.hiDist ** 2, far2 = this.farDist ** 2; let drawn = 0, hiN = 0;
    for (const v of this.variants) {
      const counts = [0, 0];
      const hiMeshes = v.meshes.filter((m) => m.lod === 0).map((m) => m.mesh), loMeshes = v.meshes.filter((m) => m.lod === 1).map((m) => m.mesh);
      // small ground plants vanish sooner than trees
      const isSmall = v.lod[0].height < 2; const far = isSmall ? Math.min(far2, 160 ** 2) : far2; const hi = isSmall ? Math.min(hi2, 60 ** 2) : hi2;
      for (const it of v.inst) {
        const d = it.p.distanceToSquared(cam); if (d > far) continue;
        const lod = d < hi ? 0 : 1; const list = lod ? loMeshes : hiMeshes; const i = counts[lod]++;
        for (const m of list) { m.setMatrixAt(i, it.m); m.setColorAt(i, it.c); }
      }
      for (const m of hiMeshes) { m.count = counts[0]; m.visible = counts[0] > 0; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
      for (const m of loMeshes) { m.count = counts[1]; m.visible = counts[1] > 0; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
      drawn += counts[0] + counts[1]; hiN += counts[0];
    }
    this.stats.drawn = drawn; this.stats.hi = hiN;
  }

  /** Triangle counts per species/LOD (for QA). */
  budget() {
    const out: Record<string, [number, number]> = {};
    for (const id of Object.keys(BUILDERS) as SpeciesId[]) {
      const tri = (b: Built) => Object.values(b.parts).reduce((a, g) => a + (g ? g.attributes.position.count / 3 : 0), 0);
      out[id] = [Math.round(tri(buildSpecies(id, 1, 0))), Math.round(tri(buildSpecies(id, 1, 1)))];
    }
    return out;
  }
}

/** Export one species (LOD0 + LOD1 as named children) to a GLB ArrayBuffer — used by tests/export-trees.cjs. */
export async function exportSpeciesGLB(id: SpeciesId, seed = 100): Promise<ArrayBuffer> {
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
  const root = new THREE.Group(); root.name = id;
  [0, 1].forEach((lod) => {
    const b = buildSpecies(id, seed, lod); const g = new THREE.Group(); g.name = `${id}_LOD${lod}`; g.visible = lod === 0;
    for (const [k, geo] of Object.entries(b.parts) as [Mat, THREE.BufferGeometry][]) {
      const gg = geo.clone(); gg.setAttribute('_wind', gg.attributes.aWind); gg.deleteAttribute('aWind');
      const src = materialFor(id, k) as THREE.MeshStandardMaterial; const mat = new THREE.MeshStandardMaterial({ map: src.map, alphaMap: src.alphaMap, normalMap: src.normalMap, vertexColors: true, roughness: src.roughness, alphaTest: src.alphaTest, side: src.side, emissive: src.emissive, emissiveIntensity: src.emissiveIntensity, emissiveMap: src.emissiveMap, color: src.color });
      mat.name = `tree_${k}`; const mesh = new THREE.Mesh(gg, mat); mesh.name = `${id}_${k}`; g.add(mesh);
    }
    root.add(g);
  });
  return await new Promise((res, rej) => new GLTFExporter().parse(root, (r) => res(r as ArrayBuffer), rej, { binary: true }));
}
