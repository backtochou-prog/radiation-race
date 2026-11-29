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
  constructor(scene: THREE.Scene, n = 1500) {
    this.n = n; this.pos = new Float32Array(n * 3); this.col = new Float32Array(n * 3); this.vel = new Float32Array(n * 3); this.life = new Float32Array(n);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.points = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.35, map: dot(), alphaTest: 0.01, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.points.frustumCulled = false; scene.add(this.points);
  }
  emit(p: THREE.Vector3, v: THREE.Vector3, c: THREE.Color, life: number) {
    const i = this.head; this.head = (this.head + 1) % this.n;
    this.pos.set([p.x, p.y, p.z], i * 3); this.vel.set([v.x, v.y, v.z], i * 3); this.col.set([c.r, c.g, c.b], i * 3); this.life[i] = life;
  }
  update(dt: number) {
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) continue; this.life[i] -= dt; const f = this.life[i] <= 0 ? 0 : 1 - dt * 2.5;
      for (let k = 0; k < 3; k++) { this.pos[i * 3 + k] += this.vel[i * 3 + k] * dt; this.col[i * 3 + k] *= f; }
    }
    this.points.geometry.attributes.position.needsUpdate = true; this.points.geometry.attributes.color.needsUpdate = true;
  }
  clear() { this.life.fill(0); this.col.fill(0); }
}
