import * as THREE from 'three';
import { rng } from './track';

function canvas(w: number, h: number) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')!] as const; }

/** Armour plating: panel seams, rivets and grime, tinted per ship. */
export function panelTexture(base: string, seed = 1, cells = 6) {
  const [c, g] = canvas(512, 512); const R = rng(seed);
  g.fillStyle = base; g.fillRect(0, 0, 512, 512);
  const step = 512 / cells;
  for (let y = 0; y < cells; y++) for (let x = 0; x < cells; x++) {
    const l = (R() - 0.5) * 22; g.fillStyle = `rgba(${l > 0 ? 255 : 0},${l > 0 ? 255 : 0},${l > 0 ? 255 : 0},${Math.abs(l) / 255})`;
    const sx = R() < 0.3 ? 2 : 1; g.fillRect(x * step, y * step, step * sx, step);
  }
  g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = 3;
  for (let i = 0; i <= cells; i++) { g.beginPath(); g.moveTo(i * step, 0); g.lineTo(i * step, 512); g.stroke(); g.beginPath(); g.moveTo(0, i * step); g.lineTo(512, i * step); g.stroke(); }
  g.fillStyle = 'rgba(255,255,255,0.18)';
  for (let i = 0; i <= cells; i++) for (let j = 0; j <= cells; j++) { g.beginPath(); g.arc(i * step + 6, j * step + 6, 1.6, 0, 7); g.fill(); }
  for (let i = 0; i < 1400; i++) { g.fillStyle = `rgba(0,0,0,${R() * 0.12})`; g.fillRect(R() * 512, R() * 512, 1 + R() * 3, 1 + R() * 3); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t;
}

function noise2(seed: number) {
  const R = rng(seed); const G = 64; const grid = new Float32Array(G * G).map(() => R());
  const at = (x: number, y: number) => grid[((y % G + G) % G) * G + ((x % G + G) % G)];
  return (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const sx = xf * xf * (3 - 2 * xf), sy = yf * yf * (3 - 2 * yf);
    const a = at(xi, yi) + (at(xi + 1, yi) - at(xi, yi)) * sx; const b = at(xi, yi + 1) + (at(xi + 1, yi + 1) - at(xi, yi + 1)) * sx;
    return a + (b - a) * sy;
  };
}

/** Irradiated world: teal oceans of sediment, sulphur continents, glowing fissures. */
export function planetTextures() {
  const W = 1024, H = 512; const [c, g] = canvas(W, H); const [ec, eg] = canvas(W, H);
  const n = noise2(11); const img = g.createImageData(W, H); const eimg = eg.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = x / W * 16, v = y / H * 8;
    let h = 0, a = 1, f = 1; for (let o = 0; o < 5; o++) { h += n(u * f, v * f) * a; a *= 0.5; f *= 2.03; }
    h /= 1.9; const lat = Math.abs(y / H - 0.5) * 2;
    let r, gg, b;
    if (h < 0.47) { r = 18 + h * 40; gg = 58 + h * 90; b = 72 + h * 80; }
    else { const k = (h - 0.47) * 3; r = 92 + k * 90; gg = 96 + k * 60; b = 60 + k * 20; }
    if (lat > 0.82) { const k = (lat - 0.82) * 5; r += (200 - r) * k; gg += (215 - gg) * k; b += (210 - b) * k; }
    const i = (y * W + x) * 4; img.data[i] = r; img.data[i + 1] = gg; img.data[i + 2] = b; img.data[i + 3] = 255;
    const fis = Math.max(0, 1 - Math.abs(h - 0.55) * 40) * (lat < 0.8 ? 1 : 0);
    eimg.data[i] = 60 * fis; eimg.data[i + 1] = 255 * fis; eimg.data[i + 2] = 140 * fis; eimg.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0); eg.putImageData(eimg, 0, 0);
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace;
  const emissive = new THREE.CanvasTexture(ec); emissive.colorSpace = THREE.SRGBColorSpace;
  return { map, emissive };
}

export function stripeTexture(colA: string, colB: string, stripes = 16, vertical = false) {
  const [c, g] = canvas(64, 256); g.fillStyle = colA; g.fillRect(0, 0, 64, 256);
  const R = rng(5);
  for (let i = 0; i < stripes * 3; i++) { g.fillStyle = colB; g.globalAlpha = 0.2 + R() * 0.6; vertical ? g.fillRect(R() * 64, 0, 1 + R() * 3, 256) : g.fillRect(0, R() * 256, 64, 2 + R() * 10); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function glowSprite(color: string) {
  const [c, g] = canvas(128, 128); const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, color); gr.addColorStop(0.25, color); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function chevronTexture() {
  const [c, g] = canvas(128, 128); g.fillStyle = '#000'; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#ffa030'; g.lineWidth = 14; g.lineCap = 'round';
  for (const y of [40, 100]) { g.beginPath(); g.moveTo(16, y); g.lineTo(64, y - 30); g.lineTo(112, y); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.repeat.set(1, 1); return t;
}
export function windowTexture() {
  const [c, g] = canvas(256, 32); const R = rng(17); g.fillStyle = '#000'; g.fillRect(0, 0, 256, 32);
  for (let x = 0; x < 256; x += 8) if (R() < 0.7) { g.fillStyle = `rgba(255,${200 + R() * 55},${140 + R() * 80},${0.5 + R() * 0.5})`; g.fillRect(x + 1, 8, 6, 16); }
  const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.repeat.set(4, 1); t.colorSpace = THREE.SRGBColorSpace; return t;
}
