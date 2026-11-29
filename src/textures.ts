import * as THREE from 'three';
import { rng } from './track';

function canvas(w: number, h: number) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')!] as const; }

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
  const [c, g] = canvas(512, 512); g.scale(4, 4); g.fillStyle = '#000'; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#ffa030'; g.lineWidth = 14; g.lineCap = 'round';
  for (const y of [40, 100]) { g.beginPath(); g.moveTo(16, y); g.lineTo(64, y - 30); g.lineTo(112, y); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.repeat.set(1, 1); return t;
}
export function windowTexture() {
  const [c, g] = canvas(1024, 128); g.scale(4, 4); const R = rng(17); g.fillStyle = '#000'; g.fillRect(0, 0, 256, 32);
  for (let x = 0; x < 256; x += 8) if (R() < 0.7) { g.fillStyle = `rgba(255,${200 + R() * 55},${140 + R() * 80},${0.5 + R() * 0.5})`; g.fillRect(x + 1, 8, 6, 16); }
  const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.repeat.set(4, 1); t.colorSpace = THREE.SRGBColorSpace; return t;
}
