import * as THREE from 'three';
import { Track, rng, PLANET_RADIUS } from './track';
import { pbr, tex } from './texlib';
import { glowSprite } from './textures';
import { Sphere, TubeCollider, SphereGrid } from './flight';

/**
 * OPEN SPACE around the Halo Run planet. The existing track world (planet, Halo ring, Industrial Corridor,
 * Biosphere) becomes the inner landmark cluster; this adds the wider system:
 *  - Derelict Ring Station, Abandoned Refinery, lighthouse pylons (space structures)
 *  - two collidable asteroid fields + a belt around the ice moon
 *  - Ice moon, distant gas giant with rings and atmosphere, a pulsar landmark
 *  - 8 navigation beacons (the semi-open objective) and the cinematic opening path
 * All collision volumes are exported as spheres (+ the corridor tube) for swept collision in flight.ts.
 */
export interface Beacon { pos: THREE.Vector3; normal: THREE.Vector3; radius: number; name: string; ring: THREE.Mesh; tunnel?: boolean; }

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export class FlightWorld {
  group = new THREE.Group(); spheres: Sphere[] = []; grid!: SphereGrid; beacons: Beacon[] = []; tube: TubeCollider;
  introPath: THREE.CatmullRomCurve3; landmarks: { name: string; pos: THREE.Vector3 }[] = [];
  private anim: ((t: number) => void)[] = [];
  dust: THREE.Points; private dustPos: Float32Array; private dustN: number;

  constructor(private track: Track, scene: THREE.Scene, quality: 'high' | 'low', private addLight: (l: THREE.PointLight) => void = () => {}) {
    scene.add(this.group); this.group.visible = false;
    const q = quality === 'high' ? 1 : 0.55; this.dustN = quality === 'high' ? 900 : 450;
    this.planetColliders();
    this.ringStation(V(6200, 900, 5200));
    this.refinery(V(-2600, 700, -3800));
    this.asteroidField(V(3800, 200, 2600), 1500, Math.round(900 * q), 77, 'Shattered Field');
    this.asteroidField(V(-900, -300, 4300), 900, Math.round(420 * q), 91, 'Drift Cluster');
    this.iceMoon(V(-4200, -1200, 6500), 700, Math.round(500 * q));
    this.gasGiant(V(-14000, 3000, -19000), 4200);
    this.pulsar(V(17000, 8000, -15000));
    this.trackColliders();
    this.tube = this.corridorTube();
    this.placeBeacons();
    this.grid = new SphereGrid(this.spheres);
    this.introPath = new THREE.CatmullRomCurve3([V(10400, 2600, 10200), V(9300, 1900, 9300), V(8200, 1500, 8100), V(7300, 1150, 6900), V(6750, 1000, 6050)], false, 'centripetal');
    // space dust for parallax near the camera
    this.dustPos = new Float32Array(this.dustN * 3); for (let i = 0; i < this.dustPos.length; i++) this.dustPos[i] = (Math.random() - 0.5) * 500;
    const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(this.dustPos, 3));
    this.dust = new THREE.Points(dg, new THREE.PointsMaterial({ color: '#cfe4ff', map: glowSprite('rgba(255,255,255,1)'), size: 0.9, transparent: true, opacity: 0.6, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }));
    this.dust.frustumCulled = false; this.group.add(this.dust);
  }

  update(t: number, cam: THREE.Vector3, speed: number) {
    this.anim.forEach((f) => f(t));
    // wrap dust into a 500-unit cube around the camera → parallax that never runs out
    const p = this.dustPos; const H = 250;
    for (let i = 0; i < this.dustN; i++) for (let k = 0; k < 3; k++) {
      const c = k === 0 ? cam.x : k === 1 ? cam.y : cam.z; let d = p[i * 3 + k] - c;
      if (d > H) d -= 2 * H; else if (d < -H) d += 2 * H; p[i * 3 + k] = c + d;
    }
    this.dust.geometry.attributes.position.needsUpdate = true;
    (this.dust.material as THREE.PointsMaterial).opacity = 0.12 + Math.min(0.3, speed / 1200);
    (this.dust.material as THREE.PointsMaterial).size = 0.35 + Math.min(0.45, speed / 900);
  }

  // ---------------------------------------------------------------- colliders for the existing world
  private planetColliders() { this.spheres.push({ c: V(0, 0, 0), r: PLANET_RADIUS * 1.01, kind: 'planet' }); this.landmarks.push({ name: 'Irradiated World', pos: V(0, 0, 0) }); }
  private trackColliders() {
    for (const o of this.track.obstacles) if (o.kind === 'asteroid' || o.kind === 'rock' || o.kind === 'pillar') this.spheres.push({ c: this.track.point(o.s, o.u, 0), r: o.r * (o.kind === 'pillar' ? 1 : 0.9), kind: 'track' });
  }
  /** The Industrial Corridor as an elliptic tube: fly through it, bounce off its walls (inside and out). */
  private corridorTube(): TubeCollider {
    const T = this.track; const i0 = Math.floor(T.N * 0.36), i1 = Math.floor(T.N * 0.64);
    const c = new THREE.Vector3(); for (let i = i0; i < i1; i++) c.add(T.pos[i]); c.divideScalar(i1 - i0);
    let rad = 0; for (let i = i0; i < i1; i++) rad = Math.max(rad, T.pos[i].distanceTo(c)); rad += 40;
    const d = new THREE.Vector3(), n = new THREE.Vector3();
    return {
      inner: 0.97, outer: 1.12,
      inside: (p, hint) => {
        if (p.distanceTo(c) > rad) return null;
        let best = hint.i >= i0 && hint.i < i1 ? hint.i : -1, bd = best >= 0 ? T.pos[best].distanceToSquared(p) : Infinity;
        if (best >= 0) { for (let k = -24; k <= 24; k++) { const j = best + k; if (j < i0 || j >= i1) continue; const dd = T.pos[j].distanceToSquared(p); if (dd < bd) { bd = dd; best = j; } } }
        if (best < 0 || bd > 60 * 60) { bd = Infinity; for (let j = i0; j < i1; j += 2) { const dd = T.pos[j].distanceToSquared(p); if (dd < bd) { bd = dd; best = j; } } }
        hint.i = best; if (bd > 40 * 40 || best <= i0 + 2 || best >= i1 - 3) return null; // open ends
        d.subVectors(p, T.pos[best]); const x = d.dot(T.right[best]), y = d.dot(T.up[best]) - 2;
        const e = Math.sqrt((x / 14.5) ** 2 + (y / 10) ** 2);
        n.copy(T.right[best]).multiplyScalar(x / 14.5 ** 2).addScaledVector(T.up[best], y / 10 ** 2).normalize();
        return { e, n };
      },
    };
  }

  // ---------------------------------------------------------------- structures
  private ringStation(c: THREE.Vector3) {
    this.landmarks.push({ name: 'Derelict Ring Station', pos: c });
    const g = new THREE.Group(); g.position.copy(c); g.lookAt(V(3800, 200, 2600)); this.group.add(g);
    const hull = pbr('03_Technical_Panels', [40, 2]); const metal = pbr('02_Worn_Metal', [4, 4]); const walls = pbr('10_Industrial_Corridor_Walls', [8, 2]);
    const R = 260;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(R, 24, 14, 96, Math.PI * 1.72), hull); ring.rotation.z = 0.4; g.add(ring);
    // broken segment drifting away + debris
    const shard = new THREE.Mesh(new THREE.TorusGeometry(R, 24, 10, 16, 0.35), hull); shard.rotation.z = 0.4 + Math.PI * 1.8; shard.position.set(30, -20, 40); g.add(shard);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(48, 60, 110, 16), walls); hub.rotation.x = Math.PI / 2; g.add(hub);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + 0.2; if (i === 4) continue; const sp = new THREE.Mesh(new THREE.CylinderGeometry(6, 6, R - 50, 8), metal); sp.position.set(Math.cos(a) * (R / 2 + 20), Math.sin(a) * (R / 2 + 20), 0); sp.rotation.z = a - Math.PI / 2; g.add(sp); }
    const lampMat = new THREE.MeshStandardMaterial({ color: '#200', emissive: '#ff5a20', emissiveIntensity: 3 });
    const lamps = new THREE.InstancedMesh(new THREE.SphereGeometry(3, 8, 6), lampMat, 40);
    for (let i = 0; i < 40; i++) { const a = (i / 40) * Math.PI * 1.72 + 0.4; lamps.setMatrixAt(i, new THREE.Matrix4().setPosition(Math.cos(a) * (R + 26), Math.sin(a) * (R + 26), 0)); } g.add(lamps);
    this.anim.push((t) => { lampMat.emissiveIntensity = Math.sin(t * 3) > 0 ? 3 : 0.4; g.rotateZ(0.0008); });
    g.updateMatrixWorld(true);
    // colliders: spheres along the ring arc, hub, spokes
    const w = new THREE.Vector3();
    for (let i = 0; i <= 80; i++) { const a = (i / 80) * Math.PI * 1.72 + 0.4; w.set(Math.cos(a) * R, Math.sin(a) * R, 0); this.spheres.push({ c: g.localToWorld(w.clone()), r: 26, kind: 'dyn' }); }
    this.spheres.push({ c: g.localToWorld(V(0, 0, 0)), r: 62, kind: 'station' }, { c: g.localToWorld(V(0, 0, 45)), r: 55, kind: 'station' }, { c: g.localToWorld(V(0, 0, -45)), r: 55, kind: 'station' });
    // the ring keeps turning slowly; colliders are rebuilt from the group every few seconds
    const base = this.spheres.length;
    this.anim.push(((last = 0) => (t: number) => {
      if (t - last < 0.5) return; last = t; g.updateMatrixWorld(true);
      for (let i = 0; i <= 80; i++) { const a = (i / 80) * Math.PI * 1.72 + 0.4; this.spheres[base - 84 + i].c.copy(g.localToWorld(w.set(Math.cos(a) * R, Math.sin(a) * R, 0))); }
    })());
    const l = new THREE.PointLight('#ff8a4a', 4000, 900, 1.5); l.position.copy(c); this.addLight(l);
  }

  private refinery(c: THREE.Vector3) {
    this.landmarks.push({ name: 'Abandoned Refinery', pos: c });
    const g = new THREE.Group(); g.position.copy(c); this.group.add(g);
    const walls = pbr('10_Industrial_Corridor_Walls', [3, 8]); const metal = pbr('02_Worn_Metal', [2, 6]); const hazard = pbr('20_Industrial_Hazard_Stripes', [2, 1], { emissiveMapOn: true, emissiveIntensity: 0.8 });
    const towers: [number, number, number, number][] = [[0, 0, 0, 420], [140, -40, 60, 320], [-120, 20, -80, 360], [60, 60, -170, 260], [-60, -60, 180, 300]];
    for (const [x, y, z, h] of towers) {
      const t = new THREE.Mesh(new THREE.CylinderGeometry(34, 40, h, 14), walls); t.position.set(x, y, z); g.add(t);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(41, 41, 14, 14, 1, true), hazard); band.position.set(x, y + h * 0.3, z); g.add(band);
      const tank = new THREE.Mesh(new THREE.SphereGeometry(46, 16, 12), metal); tank.position.set(x, y + h / 2 + 30, z); g.add(tank);
      for (let k = -h / 2; k <= h / 2; k += 40) this.spheres.push({ c: c.clone().add(V(x, y + k, z)), r: 42, kind: 'station' });
      this.spheres.push({ c: c.clone().add(V(x, y + h / 2 + 30, z)), r: 48, kind: 'station' });
    }
    // girders between towers (thin: visual only, flagged in report) + glowing vents
    for (let i = 0; i < towers.length; i++) for (let j = i + 1; j < towers.length; j++) if ((i + j) % 2) {
      const a = V(towers[i][0], towers[i][1] + 60, towers[i][2]), b = V(towers[j][0], towers[j][1] - 40, towers[j][2]);
      const len = a.distanceTo(b); const gir = new THREE.Mesh(new THREE.BoxGeometry(6, 6, len), metal); gir.position.copy(a).lerp(b, 0.5); gir.lookAt(c.clone().add(b)); g.add(gir);
      for (let k = 0.15; k < 1; k += 0.2) this.spheres.push({ c: c.clone().add(a.clone().lerp(b, k)), r: 6, kind: 'station' });
    }
    const vent = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowSprite('rgba(120,255,160,0.9)'), blending: THREE.AdditiveBlending, depthWrite: false }));
    vent.position.set(0, 260, 0); vent.scale.setScalar(240); g.add(vent); this.anim.push((t) => { vent.material.opacity = 0.5 + Math.sin(t * 1.7) * 0.3; });
    const l = new THREE.PointLight('#7dffb0', 3000, 900, 1.5); l.position.copy(c).add(V(0, 260, 0)); this.addLight(l);
  }

  private asteroidField(c: THREE.Vector3, radius: number, n: number, seed: number, name: string) {
    this.landmarks.push({ name, pos: c });
    const R = rng(seed); const mat = pbr('12_Asteroid_Rock', [2, 2], { metalness: 0, flatShading: true });
    const im = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), mat, n); const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    for (let i = 0; i < n; i++) {
      const dir = V(R() - 0.5, (R() - 0.5) * 0.45, R() - 0.5).normalize(); const r = radius * Math.cbrt(R());
      const p = c.clone().addScaledVector(dir, r); const s = 6 + R() ** 3 * 110;
      e.set(R() * 6, R() * 6, R() * 6); q.setFromEuler(e); m.compose(p, q, V(s, s * (0.65 + R() * 0.35), s * (0.75 + R() * 0.25))); im.setMatrixAt(i, m);
      this.spheres.push({ c: p, r: s * 0.78, kind: 'rock' });
    }
    this.group.add(im);
  }

  private iceMoon(c: THREE.Vector3, r: number, belt: number) {
    this.landmarks.push({ name: 'Ice Moon', pos: c });
    const P = (m: string) => tex('21_Planet_Surface', m, [2, 1]);
    const moon = new THREE.Mesh(new THREE.SphereGeometry(r, 64, 48), new THREE.MeshStandardMaterial({ map: P('Albedo'), normalMap: P('Normal'), roughnessMap: P('Roughness'), color: '#ffffff', emissive: '#1a2a3a', emissiveIntensity: 0.6, roughness: 0.95, metalness: 0 }));
    moon.position.copy(c); this.group.add(moon); this.anim.push((t) => { moon.rotation.y = t * 0.01; });
    this.spheres.push({ c, r: r * 1.01, kind: 'planet' });
    this.group.add(this.atmosphere(c, r * 1.05, '#9fd8ff', 3.5, 0.55));
    const R = rng(5); const mat = pbr('12_Asteroid_Rock', [1, 1], { metalness: 0, flatShading: true, color: '#c8d6e8' });
    const im = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), mat, belt); const m = new THREE.Matrix4();
    for (let i = 0; i < belt; i++) {
      const a = R() * Math.PI * 2, d = r * (1.8 + R() * 0.7); const p = c.clone().add(V(Math.cos(a) * d, (R() - 0.5) * 40, Math.sin(a) * d)); const s = 4 + R() ** 2 * 40;
      m.compose(p, new THREE.Quaternion().setFromEuler(new THREE.Euler(R() * 6, R() * 6, 0)), V(s, s, s)); im.setMatrixAt(i, m); this.spheres.push({ c: p, r: s * 0.8, kind: 'rock' });
    }
    this.group.add(im);
  }

  private gasGiant(c: THREE.Vector3, r: number) {
    this.landmarks.push({ name: 'Vesper (gas giant)', pos: c });
    const mat = new THREE.ShaderMaterial({
      fog: false, uniforms: { t: { value: 0 }, sun: { value: V(-0.6, 0.35, -0.7).normalize() } },
      vertexShader: 'varying vec2 vUv; varying vec3 vN; void main(){ vUv = uv; vN = normalize(mat3(modelMatrix)*normal); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `uniform float t; uniform vec3 sun; varying vec2 vUv; varying vec3 vN;
        float h(float x){ return fract(sin(x*91.7)*4375.85); }
        void main(){ float y = vUv.y; float w = sin(y*60.0 + sin(vUv.x*12.0 + t*0.05)*1.6) * 0.5 + 0.5; float b = sin(y*17.0 + 1.3)*0.5+0.5;
          vec3 c = mix(vec3(0.75,0.55,0.38), vec3(0.95,0.85,0.68), w); c = mix(c, vec3(0.55,0.32,0.22), b*0.45);
          float storm = smoothstep(0.08, 0.0, length((vUv - vec2(0.62, 0.38)) * vec2(1.0, 2.2))); c = mix(c, vec3(0.78,0.3,0.18), storm);
          float l = clamp(dot(vN, sun), 0.0, 1.0); gl_FragColor = vec4(c * (0.08 + 0.95*l), 1.0); }`,
    });
    const g = new THREE.Mesh(new THREE.SphereGeometry(r, 96, 64), mat); g.position.copy(c); g.rotation.z = 0.35; this.group.add(g);
    this.anim.push((t) => { mat.uniforms.t.value = t; g.rotation.y = t * 0.003; });
    this.group.add(this.atmosphere(c, r * 1.04, '#ffcf9a', 3, 0.7));
    const ringMat = new THREE.ShaderMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false, fog: false,
      vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `varying vec2 vP; void main(){ float d = length(vP); float x = (d - ${(r * 1.4).toFixed(1)}) / ${(r * 1.0).toFixed(1)};
        float a = (sin(x*90.0)*0.5+0.5) * (sin(x*23.0+1.0)*0.4+0.6) * smoothstep(0.0,0.05,x) * smoothstep(1.0,0.9,x); gl_FragColor = vec4(vec3(0.9,0.8,0.65), a*0.55); }` });
    const ring = new THREE.Mesh(new THREE.RingGeometry(r * 1.4, r * 2.4, 160, 1), ringMat); ring.position.copy(c); ring.rotation.x = Math.PI / 2 - 0.35; ring.rotation.y = 0.2; this.group.add(ring);
    this.spheres.push({ c, r, kind: 'planet' });
  }

  private pulsar(c: THREE.Vector3) {
    this.landmarks.push({ name: 'Pulsar', pos: c });
    const core = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowSprite('rgba(190,230,255,1)'), blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    core.position.copy(c); core.scale.setScalar(1400); this.group.add(core);
    const beamMat = new THREE.MeshBasicMaterial({ color: '#9fd8ff', transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(20, 520, 9000, 24, 1, true), beamMat); beam.position.copy(c); this.group.add(beam);
    this.anim.push((t) => { beam.rotation.z = t * 0.6; beam.rotation.x = 0.5; core.material.opacity = 0.7 + Math.sin(t * 9) * 0.3; });
  }

  private atmosphere(c: THREE.Vector3, r: number, color: string, power: number, alpha = 1) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 64, 48), new THREE.ShaderMaterial({
      transparent: true, blending: THREE.AdditiveBlending, side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { c: { value: new THREE.Color(color) } },
      vertexShader: 'varying vec3 n; varying vec3 v; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.); n = normalize(normalMatrix*normal); v = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }',
      fragmentShader: `uniform vec3 c; varying vec3 n; varying vec3 v; void main(){ float f = pow(1.0 - abs(dot(n, v)), ${power.toFixed(1)}); gl_FragColor = vec4(c, f * ${alpha.toFixed(2)}); }` }));
    m.position.copy(c); return m;
  }

  // ---------------------------------------------------------------- beacons (the semi-open objective)
  private placeBeacons() {
    const T = this.track; const L = T.length;
    const corridorIn = T.point(L * 0.375, 0, 2), corridorOut = T.point(L * 0.625, 0, 2);
    const list: [string, THREE.Vector3, number, THREE.Vector3?][] = [
      ['Ring Station', V(6200, 900, 5200), 70],
      ['Shattered Field', V(3800, 260, 2600), 60],
      ['Field Exit', V(2200, -60, 1200), 60],
      ['Corridor Entry', corridorIn, 9, T.tan[T.idx(L * 0.375)].clone()],
      ['Corridor Exit', corridorOut, 9, T.tan[T.idx(L * 0.625)].clone()],
      ['Drift Cluster', V(-900, -260, 4300), 60],
      ['Ice Moon Belt', V(-4200 + 1500, -1200, 6500), 70],
      ['Refinery', V(-2600, 980, -3800), 70],
    ];
    const beaconMat = new THREE.MeshStandardMaterial({ color: '#000', emissive: '#c9ff5a', emissiveIntensity: 2.5 });
    list.forEach(([name, pos, radius, nrm], i) => {
      const next = list[i + 1]?.[1] ?? T.point(0, 0, 4);
      const normal = nrm ?? next.clone().sub(pos).normalize();
      const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, Math.max(0.6, radius * 0.04), 10, 64), beaconMat.clone());
      ring.position.copy(pos); ring.lookAt(pos.clone().add(normal)); this.group.add(ring);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowSprite('rgba(201,255,90,0.6)'), blending: THREE.AdditiveBlending, depthWrite: false, fog: false })); glow.scale.setScalar(radius * 6); ring.add(glow);
      this.beacons.push({ pos, normal, radius, name, ring, tunnel: !!nrm });
    });
    // finish: the Halo Run start gate
    const fin = T.point(0, 0, 4); const fr = new THREE.Mesh(new THREE.TorusGeometry(24, 1.2, 10, 64), beaconMat.clone()); fr.position.copy(fin); fr.lookAt(fin.clone().add(T.tan[0])); this.group.add(fr);
    this.beacons.push({ pos: fin, normal: T.tan[0].clone(), radius: 24, name: 'Halo Gate', ring: fr });
    this.anim.push((t) => this.beacons.forEach((b, i) => { b.ring.rotation.z = t * 0.3 + i; }));
  }
  /** Highlight the next beacon, dim the rest. */
  setActiveBeacon(i: number) {
    this.beacons.forEach((b, k) => { const m = b.ring.material as THREE.MeshStandardMaterial; m.emissive.set(k === i ? '#c9ff5a' : k < i ? '#3a4a2a' : '#5fd0ff'); m.emissiveIntensity = k === i ? 3.2 : k < i ? 0.6 : 1.2; const gl = b.ring.children[0] as THREE.Sprite | undefined; if (gl) gl.visible = k === i; });
  }
}
