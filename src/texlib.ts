import * as THREE from 'three';

/**
 * RADIATION RACE Complete Texture Library loader (public/assets/textures, see README.txt + manifest.json there).
 * - one TextureLoader, one cache: every (set, map, repeat) pair is uploaded to the GPU once and shared
 * - textures are loaded lazily (only what a material actually references)
 * - release() disposes textures no material uses any more (e.g. after a season swap)
 */
const loader = new THREE.TextureLoader();
const cache = new Map<string, { tex: THREE.Texture; refs: number }>();
const BASE = './assets/textures/';
export let maxAniso = 8;
export function setAnisotropy(n: number) { maxAniso = Math.min(8, n); }

/** Data maps (normal/roughness/AO/…) are linear; Albedo/Emissive/sprites are sRGB. */
const SRGB = new Set(['Albedo', 'Emissive', 'Night_Lights', 'SpriteSheet', 'Ark_Icon', 'Nomade_Icon']);

export function tex(set: string, map: string, repeat: [number, number] = [1, 1]) {
  const key = `${set}/${map}@${repeat[0]}x${repeat[1]}`;
  let e = cache.get(key);
  if (!e) {
    const t = loader.load(`${BASE}${set}/${map}.png`); // HTTP cache dedupes the download for repeat variants
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); t.anisotropy = maxAniso;
    if (SRGB.has(map)) t.colorSpace = THREE.SRGBColorSpace;
    e = { tex: t, refs: 0 }; cache.set(key, e);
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
