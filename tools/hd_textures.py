"""
HD texture synthesis for the RADIATION RACE texture library.

The supplied library is 768x768. Upscaling alone adds no detail, so each map is:
  1. Lanczos-upscaled to the target size,
  2. given *new* tileable high-frequency detail generated at the target resolution, chosen per material class
     (metal grain + micro-scratches, rock grain + cracks, bark fibres, moss clumps, water ripples, backdrop stars),
  3. for normal maps: the detail height is converted to a tangent-space detail normal (OpenGL +Y) and blended
     with the upscaled normal (UDN blend); roughness / AO receive matching variation.
Everything is deterministic (seeded) and wraps on all edges.

usage: python3 tools/hd_textures.py <src_dir> <dst_dir> <size> [set-filter]
"""
import os, sys, numpy as np
from PIL import Image, ImageFilter

def tnoise(size, cells, seed):
    """tileable value noise: random lattice with wrap, bicubic-ish upsample via PIL on a tiled 3x3 then crop."""
    rng = np.random.default_rng(seed)
    g = rng.random((cells, cells)).astype(np.float32)
    big = np.tile(g, (3, 3))
    im = Image.fromarray((big * 255).astype(np.uint8)).resize((size * 3, size * 3), Image.BICUBIC)
    a = np.asarray(im, np.float32)[size:2 * size, size:2 * size] / 255.0
    return a

def fbm(size, base, octaves, seed, gain=0.5):
    out = np.zeros((size, size), np.float32); amp = 1.0; tot = 0.0; c = base
    for o in range(octaves):
        if c > size: break
        out += tnoise(size, c, seed + o * 101) * amp; tot += amp; amp *= gain; c *= 2
    return out / tot

def scratches(size, n, seed, horizontal_bias=0.0):
    rng = np.random.default_rng(seed); h = np.zeros((size, size), np.float32)
    for _ in range(n):
        x, y = rng.random() * size, rng.random() * size
        ang = rng.normal(0, 0.25) if rng.random() < horizontal_bias else rng.random() * np.pi
        L = rng.integers(size // 40, size // 6); depth = 0.4 + rng.random() * 0.6
        t = np.arange(L, dtype=np.float32)
        xs = ((x + np.cos(ang) * t) % size).astype(int); ys = ((y + np.sin(ang) * t) % size).astype(int)
        h[ys, xs] = np.maximum(h[ys, xs], depth)
    return np.asarray(Image.fromarray((h * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.6)), np.float32) / 255.0

def cracks(size, seed):
    n = fbm(size, 8, 4, seed); r = 1.0 - np.abs(n - 0.5) * 2.0
    return np.clip((r - 0.93) / 0.07, 0, 1) ** 2

def stars(size, n, seed):
    rng = np.random.default_rng(seed); s = np.zeros((size, size, 3), np.float32)
    for _ in range(n):
        x, y = rng.integers(0, size, 2); b = rng.random() ** 3; w = 0.7 + 0.3 * rng.random()
        col = np.array([w, w * (0.9 + 0.1 * rng.random()), 1.0]) * b
        s[y, x] = np.maximum(s[y, x], col)
    return np.asarray(Image.fromarray((np.clip(s, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.5)), np.float32) / 255.0 * 2.5

CLASS = {
    'metal': ['01_Ark_Hull_Plates', '02_Worn_Metal', '03_Technical_Panels', '04_Nomade_Hull', '05_Nomade_Ceramic_Composite', '06_Engine_Nacelle_Metal', '10_Industrial_Corridor_Walls', '11_Industrial_Floor_Grating', '20_Industrial_Hazard_Stripes', '18_Emissive_Engine_Orange'],
    'rock': ['12_Asteroid_Rock', '15_Rock_Surface'],
    'ground': ['09_Biosphere_Floor', '14_Moss_Ground'],
    'bark': ['13_Tree_Bark'],
    'water': ['16_Water_Surface'],
    'planet': ['21_Planet_Surface'],
    'sky': ['22_Space_Backdrop'],
}
def klass(name):
    for k, v in CLASS.items():
        if name in v: return k
    return None

def detail_height(k, size, seed):
    if k == 'metal': return fbm(size, size // 16, 3, seed) * 0.55 + scratches(size, size // 6, seed + 7, 0.6) * 0.25
    if k == 'rock': return fbm(size, size // 32, 4, seed) * 0.8 - cracks(size, seed + 3) * 0.9
    if k == 'ground': return fbm(size, size // 24, 4, seed) * 0.7 + (fbm(size, 16, 3, seed + 9) > 0.62) * 0.25
    if k == 'bark':
        n = np.asarray(Image.fromarray((fbm(size, size // 8, 3, seed) * 255).astype(np.uint8)).resize((size // 8, size), Image.BICUBIC).resize((size, size), Image.BICUBIC), np.float32) / 255
        return n * 0.8 + fbm(size, size // 16, 2, seed + 2) * 0.3
    if k == 'water': return fbm(size, size // 32, 3, seed) * 0.5
    if k == 'planet': return fbm(size, size // 64, 5, seed) * 0.6
    return fbm(size, size // 32, 3, seed) * 0.3

def to_normal(h, strength):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * strength; dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * strength
    n = np.stack([-dx, dy, np.ones_like(h)], -1); n /= np.linalg.norm(n, axis=-1, keepdims=True); return n

def process_set(src, dst, name, size):
    k = klass(name); folder = os.path.join(src, name); os.makedirs(os.path.join(dst, name), exist_ok=True)
    seed = abs(hash(name)) % 10000 if False else sum(map(ord, name))
    W, H = (size * 2, size) if k == 'planet' else (size, size)
    det = detail_height(k, size, seed) if k else None
    if det is not None and k == 'planet': det = np.concatenate([det, det], 1)
    det = det - det.mean() if det is not None else None
    for f in sorted(os.listdir(folder)):
        if not f.endswith('.png'): continue
        m = f[:-4]; im = Image.open(os.path.join(folder, f))
        mode = 'RGBA' if im.mode in ('RGBA', 'LA') else ('L' if im.mode in ('L', 'I', 'I;16') else 'RGB')
        im = im.convert(mode)
        if k == 'planet': im = Image.fromarray(np.tile(np.asarray(im), (1, 2, 1) if mode != 'L' else (1, 2)))  # tileable square → 2:1 equirect
        up = im.resize((W, H), Image.LANCZOS)
        a = np.asarray(up, np.float32) / 255.0
        if det is not None and m not in ('Opacity', 'Clouds', 'Night_Lights', 'Emissive', 'Foam') and not (k == 'sky'):
            if m == 'Normal':
                base = a[..., :3] * 2 - 1; dn = to_normal(det, {'metal': 3.5, 'rock': 8, 'ground': 7, 'bark': 8, 'water': 3, 'planet': 4}.get(k, 4))
                n = np.stack([base[..., 0] + dn[..., 0], base[..., 1] + dn[..., 1], base[..., 2] * dn[..., 2]], -1)  # UDN-style blend
                n /= np.linalg.norm(n, axis=-1, keepdims=True); a[..., :3] = n * 0.5 + 0.5
            elif m == 'Albedo':
                amp = {'metal': 0.10, 'rock': 0.16, 'ground': 0.14, 'bark': 0.16, 'water': 0.06, 'planet': 0.08}.get(k, 0.08)
                a[..., :3] = np.clip(a[..., :3] * (1 + det[..., None] * amp * 2), 0, 1)
            elif m == 'Roughness':
                a = np.clip(a + (det if a.ndim == 2 else det[..., None]) * 0.18, 0, 1)
            elif m in ('AO', 'Height'):
                a = np.clip(a + (np.minimum(det, 0) if a.ndim == 2 else np.minimum(det, 0)[..., None]) * 0.5, 0, 1)
        if k == 'sky' and m == 'Emissive': a = np.clip(a * 0.6 + stars(size, size * 3, seed), 0, 1)
        Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8), mode if mode != 'L' else 'L').save(os.path.join(dst, name, f), optimize=False, compress_level=1)

if __name__ == '__main__':
    src, dst, size = sys.argv[1], sys.argv[2], int(sys.argv[3]); filt = sys.argv[4] if len(sys.argv) > 4 else ''
    sets = [d for d in sorted(os.listdir(src)) if os.path.isdir(os.path.join(src, d)) and filt in d and not d.startswith(('24_', '25_', '26_', '27_', '28_'))]
    for s in sets:
        process_set(src, dst, s, size if not s.startswith('17_') else min(size, 1536)); print('done', s, flush=True)
