import * as THREE from 'three';

/** Speed streaks in camera space; opacity and length follow speed. */
export class SpeedLines {
  obj: THREE.LineSegments; private pos: Float32Array; private n = 160; private seeds: Float32Array;
  constructor(camera: THREE.Camera) {
    this.pos = new Float32Array(this.n * 6); this.seeds = new Float32Array(this.n * 3);
    for (let i = 0; i < this.n; i++) { const a = Math.random() * Math.PI * 2; const r = 6 + Math.random() * 14; this.seeds.set([Math.cos(a) * r, Math.sin(a) * r * 0.7, -Math.random() * 80], i * 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.obj = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#cfefff', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    this.obj.frustumCulled = false; camera.add(this.obj);
  }
  setColor(c: string) { (this.obj.material as THREE.LineBasicMaterial).color.set(c); }
  update(dt: number, speed: number, boost: boolean) {
    const k = Math.max(0, (speed - 45) / 70); (this.obj.material as THREE.LineBasicMaterial).opacity = Math.min(0.32, k * (boost ? 0.5 : 0.22));
    const len = 1 + speed * 0.04 * (boost ? 1.8 : 1);
    for (let i = 0; i < this.n; i++) {
      let z = this.seeds[i * 3 + 2] + speed * dt * 1.4; if (z > 2) z -= 82; this.seeds[i * 3 + 2] = z;
      const x = this.seeds[i * 3], y = this.seeds[i * 3 + 1]; this.pos.set([x, y, z, x, y, z - len], i * 6);
    }
    this.obj.geometry.attributes.position.needsUpdate = true;
  }
}

function dot() { const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d')!; const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, '#fff'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 32, 32); return new THREE.CanvasTexture(c); }

/** Pooled additive particles for engine trails and impact sparks. */
export class Particles {
  points: THREE.Points; private n: number; private pos: Float32Array; private col: Float32Array; private vel: Float32Array; private life: Float32Array; private head = 0;
  /** sheet: optional 4×2 sprite sheet from the texture library, animated globally (frame advances with time). */
  sheet: { tex: THREE.Texture; setFrame: (f: number) => void } | null = null; private ft = 0;
  constructor(scene: THREE.Scene, n = 1500, size = 0.35, sheet: { tex: THREE.Texture; setFrame: (f: number) => void } | null = null, fps = 12) {
    this.sheet = sheet; this.fps = fps;
    this.n = n; this.pos = new Float32Array(n * 3); this.col = new Float32Array(n * 3); this.vel = new Float32Array(n * 3); this.life = new Float32Array(n);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.points = new THREE.Points(g, new THREE.PointsMaterial({ size, map: sheet ? sheet.tex : dot(), alphaTest: 0.01, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.points.frustumCulled = false; scene.add(this.points);
  }
  emit(p: THREE.Vector3, v: THREE.Vector3, c: THREE.Color, life: number) {
    const i = this.head; this.head = (this.head + 1) % this.n;
    this.pos.set([p.x, p.y, p.z], i * 3); this.vel.set([v.x, v.y, v.z], i * 3); this.col.set([c.r, c.g, c.b], i * 3); this.life[i] = life;
  }
  private fps = 12;
  update(dt: number) {
    if (this.sheet) { this.ft += dt * this.fps; this.sheet.setFrame(this.ft); }
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) continue; this.life[i] -= dt; const f = this.life[i] <= 0 ? 0 : 1 - dt * 2.5;
      for (let k = 0; k < 3; k++) { this.pos[i * 3 + k] += this.vel[i * 3 + k] * dt; this.col[i * 3 + k] *= f; }
    }
    this.points.geometry.attributes.position.needsUpdate = true; this.points.geometry.attributes.color.needsUpdate = true;
  }
  clear() { this.life.fill(0); this.col.fill(0); }
}

/** Fading ribbon following a point (engine exhaust trail). */
export class Trail {
  mesh: THREE.Mesh; private pts: THREE.Vector3[] = []; private pos: Float32Array; private col: Float32Array; private n: number;
  width = 0.6; color = new THREE.Color('#ff7a1f'); intensity = 1;
  /** max ribbon length in world units (frame-count trails stretched into 50–90 m beams at speed) */
  maxLen = Infinity;
  constructor(scene: THREE.Scene, n = 48) {
    this.n = n; this.pos = new Float32Array(n * 2 * 3); this.col = new Float32Array(n * 2 * 3);
    const idx: number[] = []; for (let i = 0; i < n - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(this.col, 3)); g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false; scene.add(this.mesh);
  }
  get last() { return this.pts[0]; }
  reset() { this.pts.length = 0; this.col.fill(0); this.mesh.geometry.attributes.color.needsUpdate = true; }
  push(p: THREE.Vector3, side: THREE.Vector3) {
    const reuse = this.pts.length >= this.n ? this.pts.pop()! : new THREE.Vector3(); this.pts.unshift(reuse.copy(p)); // ring reuse: no per-frame allocation
    let acc = 0, live = this.pts.length;
    for (let i = 1; i < this.pts.length; i++) { acc += this.pts[i].distanceTo(this.pts[i - 1]); if (acc > this.maxLen) { live = i; break; } }
    for (let i = 0; i < this.n; i++) {
      const q = this.pts[Math.min(i, live - 1)]; const f = 1 - i / (this.n - 1);
      const w = this.width * (0.3 + 0.7 * f);
      this.pos.set([q.x - side.x * w, q.y - side.y * w, q.z - side.z * w, q.x + side.x * w, q.y + side.y * w, q.z + side.z * w], i * 6);
      const k = i < live ? f * f * f * this.intensity : 0;
      this.col.set([this.color.r * k, this.color.g * k, this.color.b * k, this.color.r * k, this.color.g * k, this.color.b * k], i * 6);
    }
    this.mesh.geometry.attributes.position.needsUpdate = true; this.mesh.geometry.attributes.color.needsUpdate = true;
  }
}

/** Expanding ring used for ability activation and checkpoint pulses. */
export class Shockwaves {
  private pool: { m: THREE.Mesh; t: number; dur: number; size: number }[] = [];
  constructor(private scene: THREE.Scene) {}
  spawn(matrix: THREE.Matrix4, color: string, size: number, dur = 0.7) {
    let e = this.pool.find((p) => p.t >= p.dur);
    if (!e) { const m = new THREE.Mesh(new THREE.TorusGeometry(1, 0.06, 6, 64), new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); m.matrixAutoUpdate = false; this.scene.add(m); e = { m, t: 0, dur, size }; this.pool.push(e); }
    e.t = 0; e.dur = dur; e.size = size; (e.m.material as THREE.MeshBasicMaterial).color.set(color); e.m.userData.base = matrix.clone(); e.m.visible = true;
  }
  update(dt: number) {
    for (const e of this.pool) {
      if (e.t >= e.dur) { e.m.visible = false; continue; }
      e.t += dt; const f = Math.min(1, e.t / e.dur); const sc = e.size * (0.2 + f * (2 - f));
      e.m.matrix.copy(e.m.userData.base).multiply(new THREE.Matrix4().makeScale(sc, sc, sc * 3));
      (e.m.material as THREE.MeshBasicMaterial).opacity = (1 - f) * 0.9;
    }
  }
}

/** One-shot animated sprite-sheet bursts (e.g. 27 Shield Effect Sprites on Energy Shield activation). */
export class SheetBursts {
  private pool: { sp: THREE.Sprite; t: number; dur: number; size: number; setFrame: (f: number) => void }[] = [];
  constructor(scene: THREE.Scene, make: () => { tex: THREE.Texture; setFrame: (f: number) => void }, n = 3) {
    for (let i = 0; i < n; i++) { const sh = make(); const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: sh.tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); sp.visible = false; scene.add(sp); this.pool.push({ sp, t: 1, dur: 1, size: 1, setFrame: sh.setFrame }); }
  }
  spawn(pos: THREE.Vector3, size: number, dur = 0.7, color = '#ffffff') {
    const e = this.pool.find((p) => p.t >= p.dur) || this.pool[0];
    e.t = 0; e.dur = dur; e.size = size; e.sp.position.copy(pos); e.sp.visible = true; (e.sp.material as THREE.SpriteMaterial).color.set(color);
  }
  update(dt: number) {
    for (const e of this.pool) {
      if (e.t >= e.dur) { e.sp.visible = false; continue; }
      e.t += dt; const f = Math.min(1, e.t / e.dur); e.setFrame(f * 7.99);
      const k = e.size * (0.6 + f * 0.9); e.sp.scale.set(k, k, 1); (e.sp.material as THREE.SpriteMaterial).opacity = 1 - f * f;
    }
  }
}
