import * as THREE from 'three';
import { Track, PLANET_RADIUS, SECTION_BOUNDS, rng, Obstacle, CHOKES } from './track';
import { Forest, bioGround } from './trees';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { pbr, tex } from './texlib';
import { stripeTexture, glowSprite, chevronTexture, windowTexture } from './textures';

/** Builds a partial tube (arc from a0..a1 radians, 0 = right, PI/2 = up) along the track. */
function tube(track: Track, s0: number, s1: number, ru: number, rv: number, segs: number, radial: number, a0 = 0, a1 = Math.PI * 2, vOff = 0) {
  const pos: number[] = []; const uv: number[] = []; const idx: number[] = [];
  const p = new THREE.Vector3(), t = new THREE.Vector3(), r = new THREE.Vector3(), u = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const s = s0 + (s1 - s0) * (i / segs); track.frame(s, p, t, r, u);
    for (let j = 0; j <= radial; j++) {
      const a = a0 + (a1 - a0) * (j / radial);
      const x = p.x + r.x * Math.cos(a) * ru + u.x * (Math.sin(a) * rv + vOff);
      const y = p.y + r.y * Math.cos(a) * ru + u.y * (Math.sin(a) * rv + vOff);
      const z = p.z + r.z * Math.cos(a) * ru + u.z * (Math.sin(a) * rv + vOff);
      pos.push(x, y, z); uv.push(j / radial, (s - s0) / 20);
    }
  }
  for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) { const a = i * (radial + 1) + j, b = a + radial + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}

/** Flat ribbon across the track at height v, from u0..u1. */
function ribbon(track: Track, s0: number, s1: number, u0: number | ((s: number) => number), u1: number | ((s: number) => number), v: number, segs: number, uvScale = 20) {
  const pos: number[] = []; const uv: number[] = []; const idx: number[] = []; const P = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const s = s0 + (s1 - s0) * (i / segs);
    const a = typeof u0 === 'function' ? u0(s) : u0, b = typeof u1 === 'function' ? u1(s) : u1;
    track.point(s, a, v, P); pos.push(P.x, P.y, P.z); track.point(s, b, v, P); pos.push(P.x, P.y, P.z);
    uv.push(0, (s - s0) / uvScale, 1, (s - s0) / uvScale);
  }
  for (let i = 0; i < segs; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}

function mergeGeoms(list: THREE.BufferGeometry[]) {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = []; let off = 0;
  for (const g0 of list) { const g = g0.index ? g0 : g0; const p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv;
    for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(n.getX(i), n.getY(i), n.getZ(i)); uv.push(u ? u.getX(i) : 0, u ? u.getY(i) : 0); }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(g.index.getX(i) + off); else for (let i = 0; i < p.count; i++) idx.push(i + off);
    off += p.count; }
  const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); out.setIndex(idx); return out;
}

export class World {
  group = new THREE.Group();
  obstacleMeshes = new Map<number, { mesh: THREE.InstancedMesh; i: number; m: THREE.Matrix4 }>();
  private animated: ((t: number) => void)[] = [];
  /** shared library materials (one GPU material each, reused across meshes) */
  private asteroidMat = pbr('12_Asteroid_Rock', [2, 2], { metalness: 0, flatShading: true });
  private wornMetal = pbr('02_Worn_Metal', [1, 1]);
  private techPanels = pbr('03_Technical_Panels', [2, 2]);
  private hazard = pbr('20_Industrial_Hazard_Stripes', [1, 2], { emissiveMapOn: true, emissiveIntensity: 0.6 });
  private gateMats: THREE.MeshStandardMaterial[] = [];
  hemi!: THREE.HemisphereLight; forest!: Forest;
  /** LIGHT BUDGET: every point light is "virtual" (data only); a fixed pool of POOL real lights is re-pointed at the
   *  nearest/strongest virtual lights a few times per second. Light count never changes → no shader recompiles,
   *  and lit materials loop over 4 lights instead of 17 (big GPU win, essential on Quest 2). */
  vlights: THREE.PointLight[] = []; private pool: THREE.PointLight[] = []; private poolT = 0;
  addLight(l: THREE.PointLight) { this.vlights.push(l); l.updateMatrixWorld(); }
  updateLights(cam: THREE.Vector3, dt: number) {
    this.poolT -= dt; const reassign = this.poolT <= 0; if (reassign) this.poolT = 0.25;
    if (reassign) {
      const score = (l: THREE.PointLight) => { const d = l.position.distanceTo(cam); return d > l.distance * 1.5 + 60 ? Infinity : d / Math.max(1, l.distance); };
      const ranked = this.vlights.map((l) => [score(l), l] as const).filter((x) => x[0] < Infinity).sort((a, b) => a[0] - b[0]);
      this.pool.forEach((p, i) => { const v = ranked[i]?.[1]; p.userData.src = v || null; });
    }
    for (const p of this.pool) { const v = p.userData.src as THREE.PointLight | null; if (v) { p.position.copy(v.position); p.color.copy(v.color); p.intensity = v.intensity; p.distance = v.distance; p.decay = v.decay; } else p.intensity = 0; }
  }
  /** stars, backdrop dome, sun glow and nebulae: re-centred on the camera every frame (infinitely distant sky) */
  skyGroup = new THREE.Group(); sunDir = new THREE.Vector3(-0.6, 0.35, -0.7).normalize();
  private cpArches: { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; base: THREE.Vector3; t: number }[] = [];
  private sweepers: { o: Obstacle; mesh: THREE.InstancedMesh; i: number }[] = [];
  private tint = new THREE.Color('#4a6c9a');

  constructor(public track: Track, scene: THREE.Scene, quality: 'high' | 'low') {
    scene.add(this.group);
    for (let i = 0; i < (quality === 'high' ? 4 : 2); i++) { const p = new THREE.PointLight('#ffffff', 0, 1, 2); this.pool.push(p); this.group.add(p); }
    this.sky(scene, quality);
    this.planet();
    this.orbital();
    this.industrial();
    this.biosphere();
    this.trackGuides();
    this.obstaclesBuild();
    this.orbitalExtras(quality);
    this.industrialExtras();
    this.biosphereExtras();
    this.forest = new Forest(track, quality as 'high' | 'low'); this.group.add(this.forest.group);
    this.cpArches.forEach((a) => (a.mesh.userData.dynamic = true));
    this.mergeStatic(this.group);
  }
  /** Draw-call reduction: bake static meshes that share a material (direct children of a static group) into one mesh. */
  mergeStatic(group: THREE.Object3D, min = 3) {
    const by = new Map<THREE.Material, THREE.Mesh[]>();
    for (const o of group.children) {
      const m = o as THREE.Mesh; if (!m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh || m.userData.dynamic || Array.isArray(m.material) || m.children.length) continue;
      const l = by.get(m.material as THREE.Material) || []; l.push(m); by.set(m.material as THREE.Material, l);
    }
    let removed = 0;
    for (const [mat, list] of by) {
      if (list.length < min) continue;
      const geos: THREE.BufferGeometry[] = [];
      for (const m of list) { m.updateMatrix(); const g = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(m.matrix); for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)); geos.push(g); }
      const merged = mergeGeometries(geos); if (!merged) continue; geos.forEach((g) => g.dispose());
      const mesh = new THREE.Mesh(merged, mat); mesh.renderOrder = list[0].renderOrder; group.add(mesh);
      for (const m of list) { group.remove(m); removed++; }
    }
    this.mergedAway = (this.mergedAway || 0) + removed; return removed;
  }
  mergedAway = 0;

  private um = new THREE.Matrix4(); private ur = new THREE.Matrix4(); private us = new THREE.Matrix4(); private corridorC = new THREE.Vector3(); nearCorridor = true;
  update(t: number, raceTime = t, cam?: THREE.Vector3) {
    if (cam) this.nearCorridor = cam.distanceTo(this.corridorC) < 1400; // skip corridor machinery animation when far away
    this.animated.forEach((f) => f(t));
    const m = this.um, r = this.ur, sc = this.us;
    for (const sw of this.sweepers) {
      if (!sw.o.alive) continue;
      this.track.matrix(sw.o.s, this.track.obstacleU(sw.o, raceTime), 0, 1, m);
      m.multiply(r.makeRotationY(raceTime * 4)).multiply(sc.makeScale(sw.o.r, 1, sw.o.r));
      sw.mesh.setMatrixAt(sw.i, m); sw.mesh.instanceMatrix.needsUpdate = true;
      const e = this.obstacleMeshes.get(sw.o.index); if (e) e.m.copy(m);
    }
    for (const a of this.cpArches) if (a.t > 0) {
      a.t = Math.max(0, a.t - 1 / 60); const k = a.t;
      a.mat.emissiveIntensity = 2.2 + k * 8; a.mesh.scale.set(a.base.x * (1 + k * 0.25), a.base.y * (1 + k * 0.25), 1);
    }
  }
  /** Flash a checkpoint arch (0..2) or the finish line (3). */
  pulseCheckpoint(i: number) { const a = this.cpArches[i]; if (a) a.t = 1; }
  /** Sector-coloured fill light: cold orbit, sodium-orange industry, green biosphere. */
  sectionLight(section: number, dt: number) {
    const target = ['#4a6c9a', '#9a6238', '#4f9a6a'][section];
    this.tint.lerp(new THREE.Color(target), Math.min(1, dt * 1.5)); this.hemi.color.copy(this.tint);
  }

  private sky(scene: THREE.Scene, quality: string) {
    scene.background = new THREE.Color('#03060c');
    scene.fog = new THREE.FogExp2('#050a14', 0.00045);
    const n = quality === 'high' ? 6000 : 2500; const R = rng(3); const pos = new Float32Array(n * 3); const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const th = R() * Math.PI * 2, ph = Math.acos(2 * R() - 1), r = 4000;
      pos.set([r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph), r * Math.sin(ph) * Math.sin(th)], i * 3);
      const w = 0.5 + R() * 0.5; const warm = R() < 0.2; col.set([w, w * (warm ? 0.8 : 0.95), w * (warm ? 0.6 : 1)], i * 3);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const stars = new THREE.Points(g, new THREE.PointsMaterial({ size: 2.2, sizeAttenuation: false, vertexColors: true, fog: false }));
    // 22 Space Backdrop: albedo dome + additive emissive layer behind the star points
    const skyG = new THREE.SphereGeometry(4600, 48, 24);
    const sky = new THREE.Mesh(skyG, new THREE.MeshBasicMaterial({ map: tex('22_Space_Backdrop', 'Albedo', [3, 2]), side: THREE.BackSide, fog: false, depthWrite: false }));
    const skyGlow = new THREE.Mesh(skyG, new THREE.MeshBasicMaterial({ map: tex('22_Space_Backdrop', 'Emissive', [3, 2]), side: THREE.BackSide, fog: false, depthWrite: false, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending }));
    sky.renderOrder = skyGlow.renderOrder = -10; sky.frustumCulled = skyGlow.frustumCulled = false;
    this.skyGroup.add(sky, skyGlow, stars); this.group.add(this.skyGroup);
    // distant star + lighting
    const sunDir = new THREE.Vector3(-0.6, 0.35, -0.7).normalize();
    const sun = new THREE.DirectionalLight('#ffe2c0', 3.2); sun.position.copy(sunDir.clone().multiplyScalar(1000)); this.group.add(sun);
    this.hemi = new THREE.HemisphereLight('#4a6c9a', '#1b130c', 0.8); this.group.add(this.hemi);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowSprite('rgba(255,220,180,1)'), blending: THREE.AdditiveBlending, fog: false, depthWrite: false }));
    glow.position.copy(sunDir.clone().multiplyScalar(3500)); glow.scale.setScalar(500); this.skyGroup.add(glow);
    // nebula wisps
    for (let i = 0; i < 5; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowSprite(i % 2 ? 'rgba(40,120,140,0.35)' : 'rgba(150,70,40,0.25)'), blending: THREE.AdditiveBlending, fog: false, depthWrite: false }));
      const a = R() * 6.28; sp.position.set(Math.cos(a) * 3600, (R() - 0.5) * 2000, Math.sin(a) * 3600); sp.scale.setScalar(1500 + R() * 1500); this.skyGroup.add(sp);
    }
  }

  private planet() {
    // 21 Planet Surface: albedo/normal/roughness, Night_Lights as emissive, Clouds as a separate rotating shell
    const P = (m: string) => tex('21_Planet_Surface', m, [2, 1]);
    const m = new THREE.Mesh(new THREE.SphereGeometry(PLANET_RADIUS, 96, 64), new THREE.MeshStandardMaterial({ map: P('Albedo'), normalMap: P('Normal'), roughnessMap: P('Roughness'), roughness: 1, metalness: 0, emissiveMap: P('Night_Lights'), emissive: '#ffffff', emissiveIntensity: 1.2 }));
    const clouds = new THREE.Mesh(new THREE.SphereGeometry(PLANET_RADIUS * 1.015, 72, 48), new THREE.MeshStandardMaterial({ color: '#ffffff', alphaMap: P('Clouds'), transparent: true, opacity: 0.55, depthWrite: false, roughness: 1, metalness: 0 }));
    this.group.add(m, clouds); this.animated.push((t) => { m.rotation.y = t * 0.004; clouds.rotation.y = t * 0.007; });
    const atmo = new THREE.Mesh(new THREE.SphereGeometry(PLANET_RADIUS * 1.06, 64, 48), new THREE.ShaderMaterial({
      transparent: true, blending: THREE.AdditiveBlending, side: THREE.BackSide, depthWrite: false,
      uniforms: { c: { value: new THREE.Color('#3effa8') } },
      vertexShader: 'varying vec3 n; varying vec3 v; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.); n = normalize(normalMatrix*normal); v = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }',
      fragmentShader: 'uniform vec3 c; varying vec3 n; varying vec3 v; void main(){ float f = pow(1.0 - abs(dot(n, v)), 2.5); gl_FragColor = vec4(c, f*0.9); }',
    }));
    this.group.add(atmo);
    // radiation belt ring
    const belt = new THREE.Mesh(new THREE.RingGeometry(PLANET_RADIUS * 1.35, PLANET_RADIUS * 1.75, 128), new THREE.MeshBasicMaterial({ map: stripeTexture('#000000', '#4fe0b0', 30, true), transparent: true, opacity: 0.35, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }));
    belt.rotation.x = Math.PI / 2 - 0.35; this.group.add(belt);
  }

  private orbital() {
    const T = this.track; const L = T.length; const R = rng(42);
    // illuminated gates
    const gateG = new THREE.TorusGeometry(1, 0.035, 8, 48);
    T.gates.forEach((s, i) => {
      const mat = new THREE.MeshStandardMaterial({ color: '#111', emissive: i % 2 ? '#ff8a33' : '#3fe6ff', emissiveIntensity: 2.4, metalness: 0.5 });
      this.gateMats.push(mat);
      const W = T.halfWidth(s);
      const g = new THREE.Mesh(gateG, mat); g.applyMatrix4(T.matrix(s, 0, 2, 1)); g.scale.set(W + 4, W * 0.6 + 4, W); this.group.add(g);
      const fr = new THREE.Mesh(new THREE.TorusGeometry(1, 0.06, 4, 8), new THREE.MeshStandardMaterial({ color: '#39424f', metalness: 0.9, roughness: 0.4 }));
      fr.applyMatrix4(T.matrix(s, 0, 2, 1)); fr.scale.set(W + 6, W * 0.6 + 6, W); this.group.add(fr);
    });
    this.animated.push((t) => this.gateMats.forEach((m, i) => (m.emissiveIntensity = 1.6 + Math.sin(t * 3 + i) * 0.9)));
    // decorative asteroid field around ring
    const n = 700; const rock = this.asteroidMat;
    const im = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), rock, n); const m = new THREE.Matrix4(); const q = new THREE.Quaternion(); const e = new THREE.Euler();
    for (let i = 0; i < n; i++) {
      const s = R() * L * SECTION_BOUNDS[0]; const side = R() < 0.5 ? -1 : 1; const u = side * (30 + R() * 160); const v = (R() - 0.5) * 120;
      const p = T.point(s, u, v); const sc = 2 + R() ** 3 * 22; e.set(R() * 6, R() * 6, R() * 6); q.setFromEuler(e);
      m.compose(p, q, new THREE.Vector3(sc, sc * (0.6 + R() * 0.5), sc * (0.7 + R() * 0.4))); im.setMatrixAt(i, m);
    }
    this.group.add(im);
    // orbital station pylons
    const pyl = this.techPanels;
    for (let s = 300; s < L * SECTION_BOUNDS[0]; s += 260) {
      const side = (s / 260) % 2 < 1 ? -1 : 1;
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(3, 4, 60, 8), pyl); tower.applyMatrix4(T.matrix(s, side * 46, -10)); this.group.add(tower);
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.5, 10, 8), new THREE.MeshBasicMaterial({ color: '#ff9a40' })); beacon.position.copy(T.point(s, side * 46, 21)); this.group.add(beacon);
    }
  }

  private industrial() {
    const T = this.track; const L = T.length; const s0 = L * 0.355, s1 = L * 0.645;
    const metal = pbr('10_Industrial_Corridor_Walls', [6, 1], { side: THREE.BackSide }); // 10 corridor walls
    const g = tube(T, s0, s1, 14.5, 10, 600, 8, 0, Math.PI * 2, 2);
    this.group.add(new THREE.Mesh(g, metal));
    // outer hull visible from orbit
    const hull = new THREE.Mesh(tube(T, s0, s1, 16, 11.5, 300, 8, 0, Math.PI * 2, 2), pbr('10_Industrial_Corridor_Walls', [6, 1], { color: '#9aa3ad' }));
    this.group.add(hull);
    // ribs + hazard lights
    const ribG = new THREE.TorusGeometry(1, 0.06, 4, 8); ribG.rotateZ(Math.PI / 8);
    const count = Math.floor((s1 - s0) / 14);
    const ribs = new THREE.InstancedMesh(ribG, new THREE.MeshStandardMaterial({ color: '#8a93a0', metalness: 1, roughness: 0.3 }), count);
    const lights = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.25, 3), new THREE.MeshStandardMaterial({ color: '#000', emissive: '#ff7a1f', emissiveIntensity: 3 }), count * 2);
    const m = new THREE.Matrix4(); const sc = new THREE.Matrix4();
    for (let i = 0; i < count; i++) {
      const s = s0 + i * 14; T.matrix(s, 0, 2, 1, m); sc.makeScale(14.2, 9.8, 6); ribs.setMatrixAt(i, m.clone().multiply(sc));
      lights.setMatrixAt(i * 2, T.matrix(s + 7, -13.2, -4.5)); lights.setMatrixAt(i * 2 + 1, T.matrix(s + 7, 13.2, -4.5));
    }
    this.group.add(ribs, lights);
    const floor = new THREE.Mesh(ribbon(T, s0, s1, -12, 12, -6.3, 600, 6), pbr('11_Industrial_Floor_Grating', [3, 1], { side: THREE.DoubleSide }));
    this.group.add(floor);
    // overhead conduits
    const copper = new THREE.MeshStandardMaterial({ color: '#b5662f', metalness: 1, roughness: 0.35 });
    this.group.add(new THREE.Mesh(this.offsetTube(s0, s1, 9, 9.5, 0.5), copper), new THREE.Mesh(this.offsetTube(s0, s1, -9, 9.5, 0.5), copper));
    // section point lights (few, for mood)
    for (let k = 0; k < 4; k++) { const pl = new THREE.PointLight('#ff8a3a', 400, 120, 2); pl.position.copy(T.point(s0 + (s1 - s0) * (k + 0.5) / 4, 0, 6)); this.addLight(pl); }
  }

  private offsetTube(s0: number, s1: number, u: number, v: number, r: number) {
    const pts: THREE.Vector3[] = []; for (let i = 0; i <= 200; i++) pts.push(this.track.point(s0 + (s1 - s0) * i / 200, u, v));
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 400, r, 6);
  }

  private biosphere() {
    const T = this.track; const L = T.length; const s0 = L * 0.665, s1 = L * 0.995; const R = rng(99);
    // transparent habitat shell
    const glass = new THREE.MeshPhysicalMaterial({ color: '#9fe8ff', metalness: 0, roughness: 0.05, transmission: 0, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false, emissive: '#0d3340', emissiveIntensity: 0.3 });
    this.group.add(new THREE.Mesh(tube(T, s0, s1, 40, 30, 500, 24, 0, Math.PI, -6), glass));
    // lattice ribs of the dome
    const ribs: THREE.Vector3[][] = [];
    const ribMat = new THREE.LineBasicMaterial({ color: '#7fd7e8', transparent: true, opacity: 0.35 });
    for (let s = s0; s < s1; s += 24) { const pts: THREE.Vector3[] = []; for (let j = 0; j <= 16; j++) { const a = Math.PI * j / 16; pts.push(T.point(s, Math.cos(a) * 40, Math.sin(a) * 30 - 6)); } ribs.push(pts); }
    const lg = new THREE.BufferGeometry().setFromPoints(ribs.flatMap((p) => p.slice(1).flatMap((x, i) => [p[i], x])));
    this.group.add(new THREE.LineSegments(lg, ribMat));
    // ground
    const ground = new THREE.Mesh(ribbon(T, s0, s1, -40, 40, -6, 500, 8), pbr('09_Biosphere_Floor', [10, 1], { side: THREE.DoubleSide, metalness: 0 })); // 09 Biosphere Floor
    this.group.add(ground);
    // river winding beside the track
    const riverU = (s: number) => -24 + Math.sin(s * 0.012) * 8;
    // 16 Water Surface (scrolling albedo + normal) with 23 Water Foam riding on top
    const waterMat = pbr('16_Water_Surface', [1, 3], { ao: false, transparent: true, opacity: 0.92, side: THREE.DoubleSide, metalness: 0.2, emissive: '#06222c' });
    const river = new THREE.Mesh(ribbon(T, s0, s1, (s) => riverU(s) - 5, (s) => riverU(s) + 5, -5.85, 500, 10), waterMat);
    const foamMat = new THREE.MeshStandardMaterial({ color: '#ffffff', alphaMap: tex('23_Water_Foam', 'Foam', [1, 4]), normalMap: tex('23_Water_Foam', 'Normal', [1, 4]), roughnessMap: tex('23_Water_Foam', 'Roughness', [1, 4]), transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide });
    const foam = new THREE.Mesh(river.geometry, foamMat); foam.position.y = 0.02;
    this.group.add(river, foam);
    this.animated.push((t) => { for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap'] as const) { const tx = waterMat[k]; if (tx) tx.offset.y = -t * 0.25; } for (const k of ['alphaMap', 'normalMap', 'roughnessMap'] as const) { const tx = foamMat[k]; if (tx) tx.offset.y = -t * 0.4; } });
    // waterfalls from the habitat wall
    // waterfalls: 23 Water Foam as the falling-water mask
    const fallTex = tex('23_Water_Foam', 'Foam', [1, 2]);
    const fallMat = new THREE.MeshBasicMaterial({ color: '#cfefff', alphaMap: fallTex, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
    this.animated.push((t) => { (fallMat.alphaMap || fallTex).offset.y = t * 1.5; }); // read the slot: KTX2 swaps the texture after load
    for (let k = 0; k < 4; k++) {
      const s = s0 + (s1 - s0) * (0.15 + k * 0.22);
      const fall = new THREE.Mesh(new THREE.PlaneGeometry(10, 26), fallMat); fall.applyMatrix4(T.matrix(s, -36, 7)); fall.rotateY(Math.PI / 2); this.group.add(fall);
      const mist = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowSprite('rgba(220,250,255,0.6)'), transparent: true, depthWrite: false })); mist.position.copy(T.point(s, -33, -4)); mist.scale.setScalar(16); this.group.add(mist);
    }
    // illuminated arches spanning the track
    const archMat = new THREE.MeshStandardMaterial({ color: '#0b1a1a', emissive: '#7dffd0', emissiveIntensity: 2 });
    for (let s = s0 + 60; s < s1 - 30; s += 110) {
      const a = new THREE.Mesh(new THREE.TorusGeometry(1, 0.025, 6, 40, Math.PI), archMat); a.applyMatrix4(T.matrix(s, 0, -6)); a.scale.set(T.halfWidth(s) + 3, 14, 1); this.group.add(a);
    }
    // bioluminescent spores
    const n = 1500; const pos = new Float32Array(n * 3); const P = new THREE.Vector3();
    for (let i = 0; i < n; i++) { T.point(s0 + R() * (s1 - s0), (R() - 0.5) * 70, -4 + R() * 20, P); pos.set([P.x, P.y, P.z], i * 3); }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const spores = new THREE.Points(sg, new THREE.PointsMaterial({ color: '#b7ffcf', size: 0.22, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.group.add(spores);
    const hl = new THREE.PointLight('#9effd8', 300, 150, 2); hl.position.copy(T.point((s0 + s1) / 2, 0, 15)); this.addLight(hl);
  }

  private trackGuides() {
    const T = this.track; const L = T.length;
    const mat = new THREE.MeshBasicMaterial({ color: '#3fe6ff', transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const matO = mat.clone(); matO.color.set('#ff8a33');
    this.group.add(new THREE.Mesh(ribbon(T, 0, L, (s) => -T.halfWidth(s) - 0.4, (s) => -T.halfWidth(s), -3.5, 3000), mat));
    this.group.add(new THREE.Mesh(ribbon(T, 0, L, (s) => T.halfWidth(s), (s) => T.halfWidth(s) + 0.4, -3.5, 3000), matO));
    // finish line
    const fl = new THREE.Mesh(new THREE.PlaneGeometry(1, 3), new THREE.MeshBasicMaterial({ map: (() => { const t = stripeTexture('#ffffff', '#000000', 4); return t; })(), side: THREE.DoubleSide, transparent: true, opacity: 0.85 }));
    fl.applyMatrix4(T.matrix(0, 0, -3.4)); fl.rotateX(-Math.PI / 2); fl.scale.set(44, 1, 1); this.group.add(fl);
    const arch = new THREE.Mesh(new THREE.TorusGeometry(1, 0.04, 8, 64, Math.PI), new THREE.MeshStandardMaterial({ color: '#000', emissive: '#ffffff', emissiveIntensity: 2.5 }));
    arch.applyMatrix4(T.matrix(0, 0, -3.5)); arch.scale.set(26, 16, 1); this.group.add(arch);
    // checkpoint rings
    T.checkpoints.slice(0, -1).forEach((f) => {
      const s = f * L; const mat = new THREE.MeshStandardMaterial({ color: '#000', emissive: '#c9ff5a', emissiveIntensity: 2.2 }); const c = new THREE.Mesh(new THREE.TorusGeometry(1, 0.03, 6, 48, Math.PI), mat);
      c.applyMatrix4(T.matrix(s, 0, -3.5)); c.scale.set(T.halfWidth(s) + 2, 12, 1); this.group.add(c);
      this.cpArches.push({ mesh: c, mat, base: c.scale.clone(), t: 0 });
    });
    this.cpArches.push({ mesh: arch, mat: arch.material as THREE.MeshStandardMaterial, base: arch.scale.clone(), t: 0 });
  }

  private obstaclesBuild() {
    const T = this.track; const kinds: Obstacle['kind'][] = ['asteroid', 'pillar', 'crate', 'rock', 'sweeper'];
    const geo: Record<string, THREE.BufferGeometry> = {
      asteroid: new THREE.IcosahedronGeometry(1, 1), pillar: new THREE.CylinderGeometry(1, 1, 13, 8), crate: new THREE.BoxGeometry(1.6, 1.6, 1.6), rock: new THREE.DodecahedronGeometry(1, 0), sweeper: (() => { const g = new THREE.CylinderGeometry(0.7, 0.7, 13, 6); const b = new THREE.BoxGeometry(2.6, 1.2, 0.5); const pos: THREE.BufferGeometry[] = [g]; for (let k = -2; k <= 2; k++) { const bb = b.clone(); bb.rotateY(k * 1.1); bb.translate(0, k * 2.4, 0); pos.push(bb); } return mergeGeoms(pos); })(),
    };
    const mat: Record<string, THREE.Material> = {
      asteroid: this.asteroidMat,
      pillar: this.hazard,
      crate: this.techPanels,
      rock: pbr('15_Rock_Surface', [1, 1], { metalness: 0, flatShading: true }),
      sweeper: this.hazard,
    };
    const R = rng(5);
    for (const k of kinds) {
      const list = T.obstacles.filter((o) => o.kind === k); if (!list.length) continue;
      const im = new THREE.InstancedMesh(geo[k], mat[k], list.length); if (k === 'sweeper') im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      list.forEach((o, i) => {
        const v = k === 'pillar' ? 0 : k === 'rock' ? -4 : k === 'crate' ? -4.4 : (R() - 0.5) * 2;
        const m = T.matrix(o.s, o.u, v, 1);
        const sc = k === 'pillar' ? new THREE.Matrix4().makeScale(o.r, 1, o.r) : new THREE.Matrix4().makeScale(o.r, o.r * (k === 'rock' ? 1.8 : 1), o.r);
        if (k === 'asteroid' || k === 'rock') m.multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(R() * 6, R() * 6, R() * 6)));
        m.multiply(sc); im.setMatrixAt(i, m); this.obstacleMeshes.set(o.index, { mesh: im, i, m: m.clone() });
        if (k === 'sweeper') this.sweepers.push({ o, mesh: im, i });
      });
      this.group.add(im);
    }
  }

  // ================= upgrades: richer sectors =================
  private orbitalExtras(quality: string) {
    const T = this.track; const L = T.length; const R = rng(2024); const end = L * SECTION_BOUNDS[0];
    // asteroid formations: a big parent rock with satellites, some with glowing radioactive veins
    const veins = this.asteroidMat;
    const nC = 26, per = 14; const im = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 1), veins, nC * (per + 1));
    const crystals = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: '#0d2a1d', emissive: '#2fd486', emissiveIntensity: 0.9, roughness: 0.2, metalness: 0.4 }), nC * 5);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(); let k = 0, c = 0;
    for (let i = 0; i < nC; i++) {
      const s = 150 + (i / nC) * (end - 300); const side = i % 2 ? 1 : -1; const center = T.point(s, side * (50 + R() * 60), (R() - 0.3) * 50);
      const big = 14 + R() * 18; e.set(R() * 6, R() * 6, R() * 6); q.setFromEuler(e); m.compose(center, q, new THREE.Vector3(big, big * 0.7, big * 0.85)); im.setMatrixAt(k++, m);
      for (let j = 0; j < per; j++) {
        const d = new THREE.Vector3(R() - 0.5, (R() - 0.5) * 0.6, R() - 0.5).normalize().multiplyScalar(big * (1.2 + R() * 1.2));
        const sc = 1 + R() * big * 0.25; e.set(R() * 6, R() * 6, R() * 6); q.setFromEuler(e); m.compose(center.clone().add(d), q, new THREE.Vector3(sc, sc * 0.8, sc)); im.setMatrixAt(k++, m);
      }
      for (let j = 0; j < 5; j++) {
        const d = new THREE.Vector3(R() - 0.5, R() - 0.5, R() - 0.5).normalize().multiplyScalar(big * 0.85);
        e.set(R(), R(), R()); q.setFromEuler(e); const sc = 0.8 + R() * 1.4; m.compose(center.clone().add(d), q, new THREE.Vector3(sc * 0.4, sc * 1.6, sc * 0.4)); crystals.setMatrixAt(c++, m);
      }
    }
    this.group.add(im, crystals);
    // floating debris: hull plates and girders tumbling slowly (instances re-posed every frame)
    const nD = quality === 'high' ? 260 : 120;
    const debris = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.12, 1.6), this.wornMetal, nD);
    debris.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const dd = Array.from({ length: nD }, () => ({ p: T.point(R() * end, (R() < 0.5 ? -1 : 1) * (26 + R() * 50), (R() - 0.5) * 40), ax: new THREE.Vector3(R() - 0.5, R() - 0.5, R() - 0.5).normalize(), w: 0.2 + R() * 1.2, s: 0.6 + R() * 2.5, drift: new THREE.Vector3(R() - 0.5, R() - 0.5, R() - 0.5).multiplyScalar(3) }));
    const dq = new THREE.Quaternion(), dm = new THREE.Matrix4(), dp = new THREE.Vector3(), ds = new THREE.Vector3();
    this.animated.push((t) => { for (let i = 0; i < nD; i++) { const d = dd[i]; dq.setFromAxisAngle(d.ax, t * d.w); dp.copy(d.p).addScaledVector(d.drift, Math.sin(t * 0.2 + i)); dm.compose(dp, dq, ds.setScalar(d.s)); debris.setMatrixAt(i, dm); } debris.instanceMatrix.needsUpdate = true; });
    this.group.add(debris);
    // animated boost zones
    const padTex = chevronTexture(); const padMat = new THREE.MeshBasicMaterial({ map: padTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    for (const p of T.pads) {
      const g = ribbon(T, p.s, p.s + p.len, p.u - 4, p.u + 4, -3.3, 24, 8); this.group.add(new THREE.Mesh(g, padMat));
      const frame = new THREE.Mesh(new THREE.TorusGeometry(1, 0.08, 4, 4), new THREE.MeshStandardMaterial({ color: '#000', emissive: '#ffb040', emissiveIntensity: 2.5 }));
      frame.applyMatrix4(T.matrix(p.s, p.u, -1)); frame.rotateZ(Math.PI / 4); frame.scale.set(4, 4, 1); this.group.add(frame);
    }
    this.animated.push((t) => { padTex.offset.y = -t * 2.5; padMat.opacity = 0.75 + Math.sin(t * 8) * 0.25; });
    // planetary atmosphere: second haze shell + polar aurora curtains
    const haze = new THREE.Mesh(new THREE.SphereGeometry(PLANET_RADIUS * 1.18, 64, 48), new THREE.ShaderMaterial({
      transparent: true, blending: THREE.AdditiveBlending, side: THREE.BackSide, depthWrite: false, uniforms: { c: { value: new THREE.Color('#2a8cff') } },
      vertexShader: 'varying vec3 n; varying vec3 v; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.); n = normalize(normalMatrix*normal); v = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }',
      fragmentShader: 'uniform vec3 c; varying vec3 n; varying vec3 v; void main(){ float f = pow(1.0 - abs(dot(n, v)), 4.0); gl_FragColor = vec4(c, f*0.5); }' }));
    this.group.add(haze);
    const aurTex = stripeTexture('#000000', '#6dffb5', 24, true); aurTex.repeat.set(4, 1);
    const aurMat = new THREE.MeshBasicMaterial({ map: aurTex, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    [1, -1].forEach((pole) => { const a = new THREE.Mesh(new THREE.CylinderGeometry(PLANET_RADIUS * 0.45, PLANET_RADIUS * 0.6, 60, 64, 1, true), aurMat); a.position.y = pole * PLANET_RADIUS * 0.92; this.group.add(a); });
    this.animated.push((t) => { aurTex.offset.x = t * 0.02; aurMat.opacity = 0.35 + Math.sin(t * 0.7) * 0.15; });
  }

  private industrialExtras() {
    const T = this.track; const L = T.length; const s0 = L * 0.355, s1 = L * 0.645;
    this.corridorC.copy(T.point(L * 0.5, 0, 0));
    const steel = this.wornMetal;
    const dark = this.techPanels;
    // cross-braced trusses along the walls
    const nT = Math.floor((s1 - s0) / 14); const truss = new THREE.InstancedMesh(new THREE.BoxGeometry(0.35, 0.35, 19), steel, nT * 4);
    const m = new THREE.Matrix4(), r = new THREE.Matrix4(); let k = 0;
    for (let i = 0; i < nT; i++) { const s = s0 + i * 14 + 7; for (const side of [-1, 1]) for (const dir of [-1, 1]) { T.matrix(s, side * 13.6, 2, 1, m); m.multiply(r.makeRotationX(dir * 0.75)); truss.setMatrixAt(k++, m); } }
    this.group.add(truss);
    // moving machinery: ceiling pistons stamping, wall fans spinning
    const nP = Math.floor((s1 - s0) / 45); const piston = new THREE.InstancedMesh(new THREE.BoxGeometry(3, 6, 3), dark, nP); piston.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const head = new THREE.InstancedMesh(new THREE.BoxGeometry(3.6, 0.6, 3.6), new THREE.MeshStandardMaterial({ color: '#111', emissive: '#ff6a10', emissiveIntensity: 1.5 }), nP); head.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const pist = Array.from({ length: nP }, (_, i) => ({ s: s0 + 20 + i * 45, u: (i % 3 - 1) * 6, ph: i * 1.7 }));
    const pm = new THREE.Matrix4();
    this.animated.push((t) => { if (!this.nearCorridor) return; pist.forEach((p, i) => { const y = 10.5 - Math.max(0, Math.sin(t * 2 + p.ph)) ** 4 * 2.6; T.matrix(p.s, p.u, y + 3, 1, pm); piston.setMatrixAt(i, pm); T.matrix(p.s, p.u, y, 1, pm); head.setMatrixAt(i, pm); }); piston.instanceMatrix.needsUpdate = head.instanceMatrix.needsUpdate = true; });
    this.group.add(piston, head);
    const fanG = mergeGeoms([0, 1, 2, 3].map((j) => { const b = new THREE.BoxGeometry(0.5, 3.6, 0.15); b.translate(0, 1.8, 0); b.rotateZ(j * Math.PI / 2 + 0.3); return b; }));
    const fans = new THREE.InstancedMesh(fanG, steel, Math.floor((s1 - s0) / 60) * 2); fans.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const fanPos: [number, number][] = []; for (let s = s0 + 30; s < s1 - 30 && fanPos.length < fans.count; s += 60) { fanPos.push([s, -1], [s, 1]); }
    fans.count = fanPos.length;
    const fanHousing = new THREE.InstancedMesh(new THREE.TorusGeometry(4, 0.4, 6, 24), dark, fanPos.length);
    fanPos.forEach(([s, side], i) => { T.matrix(s, side * 14.2, 2, 1, m); m.multiply(r.makeRotationY(Math.PI / 2)); fanHousing.setMatrixAt(i, m); });
    const fz = new THREE.Matrix4();
    this.animated.push((t) => { if (!this.nearCorridor) return; fanPos.forEach(([s, side], i) => { T.matrix(s, side * 14.1, 2, 1, m); m.multiply(r.makeRotationY(Math.PI / 2)).multiply(fz.makeRotationZ(t * 6 * side)); fans.setMatrixAt(i, m); }); fans.instanceMatrix.needsUpdate = true; });
    this.group.add(fans, fanHousing);
    // warning beacons: blinking lamps with rotating light beams
    const nB = Math.floor((s1 - s0) / 70);
    const beaconMat = new THREE.MeshStandardMaterial({ color: '#200', emissive: '#ff2a10', emissiveIntensity: 3 });
    const beamMat = new THREE.MeshBasicMaterial({ color: '#ff5020', transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const beamG = new THREE.ConeGeometry(2.2, 12, 12, 1, true); beamG.translate(0, -6, 0); beamG.rotateZ(Math.PI / 2);
    const beams: THREE.Mesh[] = [];
    for (let i = 0; i < nB; i++) {
      const s = s0 + 35 + i * 70; const side = i % 2 ? 1 : -1; const pos = T.point(s, side * 9, 8.5);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.6, 10, 8), beaconMat); lamp.position.copy(pos); this.group.add(lamp);
      void beamG; void beamMat;
    }
    const lights = this.vlights.filter((l) => l.color.getHexString() === 'ff8a3a');
    const lightsBox = this.group.children.find((o) => (o as THREE.InstancedMesh).isInstancedMesh && ((o as THREE.Mesh).material as THREE.MeshStandardMaterial).emissive?.getHexString() === 'ff7a1f') as THREE.Mesh | undefined;
    const ax = new THREE.Vector3(0, 1, 0);
    this.animated.push((t) => {
      const blink = Math.sin(t * 6) > 0 ? 1 : 0.1; beaconMat.emissiveIntensity = 0.5 + blink * 3.5;
      beams.forEach((b, i) => { b.quaternion.copy(b.userData.q).multiply(new THREE.Quaternion().setFromAxisAngle(ax, t * 3 + i)); });
      lights.forEach((l, i) => (l.intensity = 320 + Math.sin(t * 2.3 + i * 1.7) * 140));
      if (lightsBox) ((lightsBox.material as THREE.MeshStandardMaterial).emissiveIntensity = 2.2 + Math.sin(t * 4) * 0.8);
    });
    const red = new THREE.PointLight('#ff2a10', 250, 70, 2); this.addLight(red);
    this.animated.push((t) => { const i = Math.floor(t / 3) % Math.max(1, nB); red.position.copy(T.point(s0 + 35 + i * 70, 0, 6)); red.intensity = Math.sin(t * 6) > 0 ? 300 : 40; });
    // choke collars: heavy blast-door frames that pinch the corridor
    const collarMat = this.hazard;
    for (const c of CHOKES) for (const off of [-12, 0, 12]) {
      const s = c * L + off; const W = T.halfWidth(s);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.12, 6, 8), collarMat); ring.applyMatrix4(T.matrix(s, 0, 2)); ring.rotateZ(Math.PI / 8); ring.scale.set(W + 2.5, 9, 5); this.group.add(ring);
      for (const side of [-1, 1]) { const wall = new THREE.Mesh(new THREE.BoxGeometry(14.5 - W, 18, 4), collarMat); wall.applyMatrix4(T.matrix(s, side * (W + (14.5 - W) / 2 + 0.6), 2)); this.group.add(wall); }
    }
  }

  private biosphereExtras() {
    const T = this.track; const L = T.length; const s0 = L * 0.665, s1 = L * 0.995; const R = rng(311);
    // terraced hills outside the dome give the passage depth
    const hills = this.terrain(s0 - 60, s1 + 60, 130, bioGround);
    this.group.add(new THREE.Mesh(hills, pbr('14_Moss_Ground', [30, 30], { metalness: 0 })));
    // illuminated habitats: glass domes with lit window bands, and tall transparent towers
    const glass = new THREE.MeshPhysicalMaterial({ color: '#bff4ff', transparent: true, opacity: 0.22, roughness: 0.05, metalness: 0.1, depthWrite: false, side: THREE.DoubleSide, emissive: '#1d5566', emissiveIntensity: 0.4 });
    const windows = new THREE.MeshStandardMaterial({ color: '#000', emissive: '#ffd59a', emissiveIntensity: 2.2, map: windowTexture(), emissiveMap: windowTexture(), transparent: true });
    const frameMat = new THREE.MeshStandardMaterial({ color: '#c8d3de', metalness: 0.8, roughness: 0.3 });
    for (let s = s0 + 90, j = 0; s < s1 - 60; s += 150, j++) {
      const side = j % 2 ? 1 : -1; const u = side * (58 + R() * 30); const base = T.point(s, u, -6 + Math.max(0, Math.abs(u) - 42) * 0.45);
      const q = new THREE.Quaternion().setFromRotationMatrix(T.matrix(s, 0, 0));
      const rad = 9 + R() * 6;
      const dome = new THREE.Mesh(new THREE.SphereGeometry(rad, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), glass); dome.position.copy(base); dome.quaternion.copy(q); this.group.add(dome);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.98, rad * 0.98, 2.2, 32, 1, true), windows); band.position.copy(base); band.quaternion.copy(q); band.translateY(1.4); this.group.add(band);
      const inner = new THREE.PointLight('#ffcf8a', 120, rad * 3, 2); inner.position.copy(base); inner.quaternion.copy(q); inner.translateY(rad * 0.5); this.addLight(inner);
      if (j % 2 === 0) {
        const h = 40 + R() * 30; const tower = new THREE.Mesh(new THREE.CylinderGeometry(3.5, 4.5, h, 12, 1, true), glass); tower.position.copy(base); tower.quaternion.copy(q); tower.translateX(side * (rad + 8)); tower.translateY(h / 2); this.group.add(tower);
        for (let f = 4; f < h; f += 5) { const floor = new THREE.Mesh(new THREE.TorusGeometry(3.7, 0.12, 4, 20), f % 10 ? frameMat : windows); floor.position.copy(tower.position); floor.quaternion.copy(q); floor.translateY(f - h / 2); floor.rotateX(Math.PI / 2); this.group.add(floor); }
        const walk = new THREE.Mesh(new THREE.BoxGeometry(rad + 8, 0.6, 2), frameMat); walk.position.copy(base); walk.quaternion.copy(q); walk.translateX(side * (rad + 8) / 2); walk.translateY(6); this.group.add(walk);
      }
    }
    // waterfall mist & splash pulses
    const mist: THREE.Sprite[] = []; this.group.traverse((o) => { if ((o as THREE.Sprite).isSprite && o.scale.x === 16) mist.push(o as THREE.Sprite); });
    this.animated.push((t) => mist.forEach((sp, j) => { const k = 14 + Math.sin(t * 3 + j) * 3; sp.scale.set(k, k, 1); }));
    // drifting spores: gently sway the whole cloud
    const spores = this.group.children.find((o) => (o as THREE.Points).isPoints && ((o as THREE.Points).material as THREE.PointsMaterial).color?.getHexString() === 'b7ffcf');
    if (spores) this.animated.push((t) => { spores.position.y = Math.sin(t * 0.5) * 1.2; ((spores as THREE.Points).material as THREE.PointsMaterial).opacity = 0.6 + Math.sin(t * 2) * 0.25; });
  }

  /** Grid terrain strip along the track: height(s, u) relative to the track frame. */
  private terrain(s0: number, s1: number, uMax: number, h: (s: number, u: number) => number) {
    const segS = 160, segU = 40; const pos: number[] = [], idx: number[] = [], uvs: number[] = []; const P = new THREE.Vector3();
    for (let i = 0; i <= segS; i++) for (let j = 0; j <= segU; j++) { const s = s0 + (s1 - s0) * i / segS; const u = -uMax + 2 * uMax * j / segU; this.track.point(s, u, h(s, u), P); pos.push(P.x, P.y, P.z); uvs.push(j / segU, i / segS); }
    for (let i = 0; i < segS; i++) for (let j = 0; j < segU; j++) { const a = i * (segU + 1) + j, b = a + segU + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
  }

  setObstacleVisible(index: number, vis: boolean) {
    const e = this.obstacleMeshes.get(index); if (!e) return;
    e.mesh.setMatrixAt(e.i, vis ? e.m : new THREE.Matrix4().makeScale(0, 0, 0)); e.mesh.instanceMatrix.needsUpdate = true;
  }
}
