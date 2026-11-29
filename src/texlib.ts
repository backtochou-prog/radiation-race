import * as THREE from 'three';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';

/**
 * RADIATION RACE Complete Texture Library loader (public/assets/textures, see README.txt + manifest.json there).
 * - one TextureLoader, one cache: every (set, map, repeat) pair is uploaded to the GPU once and shared
 * - textures are loaded lazily (only what a material actually references)
 * - release() disposes textures no material uses any more (e.g. after a season swap)
 */
const loader = new THREE.TextureLoader();
const cache = new Map<string, { tex: THREE.Texture; refs: number }>();
const BASE = './assets/textures/';
const KTX_BASE = './assets/textures-ktx2/';
export let maxAniso = 8;
export function setAnisotropy(n: number) { maxAniso = Math.min(16, n); }

/** Data maps (normal/roughness/AO/…) are linear; Albedo/Emissive/sprites are sRGB. */
const SRGB = new Set(['Albedo', 'Emissive', 'Night_Lights', 'SpriteSheet', 'Ark_Icon', 'Nomade_Icon']);

/**
 * HD / compressed path: tools/hd_textures.py synthesises 2K/1K detail, tools/encode_ktx2.mjs encodes Basis KTX2.
 * tier 'high' = 2K colour/normal (+1K data maps), 'low' = 1K (phones, Quest, Performance).
 * tex() returns a neutral placeholder immediately; when the KTX2 arrives every material slot / shader uniform
 * holding the placeholder is swapped for the GPU-compressed texture (one-time). PNG is the fallback.
 */
let ktx: KTX2Loader | null = null; let tier: 'high' | 'low' | 'png' = 'png';
const roots: THREE.Object3D[] = []; let pending = 0; const idleWaiters: (() => void)[] = [];
export const texStats = { ktx2: 0, png: 0, failed: 0, tier: 'png' as string };
export function initKTX2(renderer: THREE.WebGLRenderer, t: 'high' | 'low', ...sceneRoots: THREE.Object3D[]) {
  try { ktx = new KTX2Loader().setTranscoderPath('./basis/').detectSupport(renderer); tier = t; texStats.tier = t; roots.push(...sceneRoots); }
  catch { ktx = null; tier = 'png'; }
}
export function addTextureRoot(o: THREE.Object3D) { roots.push(o); }
/** resolves when no texture loads are in flight (or after `timeout` ms) */
export function texturesIdle(timeout = 10000) { return new Promise<void>((res) => { if (pending === 0) return res(); idleWaiters.push(res); setTimeout(res, timeout); }); }
const settle = () => { if (--pending === 0) idleWaiters.splice(0).forEach((f) => f()); };

const placeholderData: Record<string, number[]> = { Normal: [128, 128, 255, 255], Opacity: [255, 255, 255, 255], Roughness: [200, 200, 200, 255], Metallic: [0, 0, 0, 255], AO: [255, 255, 255, 255], Emissive: [0, 0, 0, 255], Night_Lights: [0, 0, 0, 255], Clouds: [0, 0, 0, 255], Foam: [0, 0, 0, 255], Translucency: [0, 0, 0, 255] };
function placeholder(map: string) { const t = new THREE.DataTexture(new Uint8Array(placeholderData[map] || [110, 110, 110, 255]), 1, 1); t.needsUpdate = true; return t; }

function swapEverywhere(from: THREE.Texture, to: THREE.Texture) {
  const slots = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap'] as const;
  const seen = new Set<THREE.Material>();
  for (const r of roots) r.traverse((o) => {
    const ms = (o as THREE.Mesh).material; if (!ms) return;
    for (const m of Array.isArray(ms) ? ms : [ms]) {
      if (seen.has(m)) continue; seen.add(m); let hit = false; const mm = m as unknown as Record<string, unknown>;
      for (const k of slots) if (mm[k] === from) { mm[k] = to; hit = true; }
      const u = (m as THREE.ShaderMaterial).uniforms; if (u) for (const key in u) if (u[key].value === from) { u[key].value = to; }
      if (hit) m.needsUpdate = true;
    }
  });
}

export function tex(set: string, map: string, repeat: [number, number] = [1, 1]) {
  const key = `${set}/${map}@${repeat[0]}x${repeat[1]}`;
  let e = cache.get(key);
  if (!e) {
    const srgb = SRGB.has(map);
    const setup = (t: THREE.Texture) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); t.anisotropy = maxAniso; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
    if (ktx && tier !== 'png') {
      const ph = setup(placeholder(map)); const entry = { tex: ph as THREE.Texture, refs: 0 }; e = entry; pending++;
      const png = () => loader.load(`${BASE}${set}/${map}.png`, (t) => { setup(t); swapEverywhere(entry.tex, t); entry.tex = t; texStats.png++; settle(); }, undefined, () => { texStats.failed++; settle(); });
      ktx.load(`${KTX_BASE}${tier}/${set}/${map}.ktx2`, (t) => {
        setup(t); if (srgb) t.colorSpace = THREE.SRGBColorSpace; else t.colorSpace = THREE.NoColorSpace;
        swapEverywhere(entry.tex, t); entry.tex.dispose(); entry.tex = t; texStats.ktx2++; settle();
      }, undefined, () => png());
    } else {
      const t = loader.load(`${BASE}${set}/${map}.png`); setup(t); texStats.png++; e = { tex: t, refs: 0 };
    }
    cache.set(key, e);
  }
  e.refs++; return e.tex;
}
/** Drop one reference to every texture on a material; dispose the ones nobody uses. */
export function release(m: THREE.Material) {
  const mm = m as unknown as Record<string, unknown>;
  for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap']) {
    const t = mm[k] as THREE.Texture | null | undefined; if (!t) continue;
    for (const [key, e] of cache) if (e.tex === t && --e.refs <= 0) { e.tex.dispose(); cache.delete(key); }
  }
}
export const cacheStats = () => ({ textures: cache.size });

type PBROpts = THREE.MeshStandardMaterialParameters & { emissiveMapOn?: boolean; alpha?: boolean; ao?: boolean };
/** Standard PBR material from a library folder (Albedo, Normal, Roughness, Metallic, AO [+Emissive, Opacity]). */
export function pbr(set: string, repeat: [number, number] = [1, 1], o: PBROpts = {}) {
  const { emissiveMapOn, alpha, ao = true, ...rest } = o;
  const p: THREE.MeshStandardMaterialParameters = {
    map: tex(set, 'Albedo', repeat), normalMap: tex(set, 'Normal', repeat), roughnessMap: tex(set, 'Roughness', repeat),
    metalnessMap: tex(set, 'Metallic', repeat), metalness: 1, roughness: 1,
  };
  if (ao) { p.aoMap = tex(set, 'AO', repeat); p.aoMapIntensity = 0.8; }
  if (emissiveMapOn) { p.emissiveMap = tex(set, 'Emissive', repeat); p.emissive = new THREE.Color('#ffffff'); }
  if (alpha) { p.alphaMap = tex(set, 'Opacity', repeat); p.transparent = true; }
  return new THREE.MeshStandardMaterial({ ...p, ...rest });
}
/** Physical glass with transmission (high quality) or plain alpha blending (performance mode). */
export function glass(set: string, repeat: [number, number], transmission: boolean, o: THREE.MeshPhysicalMaterialParameters = {}) {
  return new THREE.MeshPhysicalMaterial({
    map: tex(set, 'Albedo', repeat), normalMap: tex(set, 'Normal', repeat), roughnessMap: tex(set, 'Roughness', repeat),
    emissiveMap: tex(set, 'Emissive', repeat), emissive: '#ffffff', emissiveIntensity: 0.25,
    alphaMap: tex(set, 'Opacity', repeat), transparent: true, side: THREE.DoubleSide, depthWrite: false,
    metalness: 0, roughness: 1, ior: 1.45, thickness: 0.2,
    transmission: transmission ? 0.85 : 0, opacity: transmission ? 1 : 0.45, ...o,
  });
}

/** 4×2 sprite sheet (8 frames) — returns a texture whose offset steps through frames. */
export function spriteSheet(set: string) {
  const t = loader.load(`${BASE}${set}/SpriteSheet.png`); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.repeat.set(1 / 4, 1 / 2);
  const setFrame = (f: number) => { const i = ((Math.floor(f) % 8) + 8) % 8; t.offset.set((i % 4) / 4, i < 4 ? 0.5 : 0); };
  setFrame(0); return { tex: t, setFrame };
}
export const iconUrl = (ship: 'ark' | 'nomade') => `${BASE}28_Ship_Select_Icons/${ship === 'ark' ? 'Ark' : 'Nomade'}_Icon.png`;
