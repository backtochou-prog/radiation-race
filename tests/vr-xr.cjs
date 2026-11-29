// Emulated Meta Quest 2 (IWER) test of the VR cockpit. Tests logic only: NOT headset performance, NOT a real Quest.
const { chromium } = require('playwright'); const fs = require('fs');
const IWER = '/root/jumanji-vr/node_modules/iwer/build/iwer.min.js';
let fail = 0; const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fail = 1; };
(async () => {
  const out = process.argv[2] || '/tmp/rrtest';
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const pg = await b.newPage({ viewport: { width: 480, height: 270 } });
  const errs = []; pg.on('pageerror', (e) => errs.push(String(e))); pg.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await pg.addInitScript({ content: fs.readFileSync(IWER, 'utf8') + ';window.__dev = new IWER.XRDevice(IWER.metaQuest2); window.__dev.installRuntime({ forceInstall: true }); window.__dev.position.set(0, 1.2, 0);' });
  await pg.goto('http://localhost:4173/'); await pg.waitForFunction(() => window.__rr && window.__rr.state === 'menu', null, { timeout: 120000 });
  await pg.waitForTimeout(500);
  const ev = (f, a) => pg.evaluate(f, a);
  // wait for N rendered XR frames (software GL runs ~1-2 fps: fixed sleeps are unreliable)
  const frames = async (n) => { const f0 = await ev(() => window.__rr.vr.stats.frames); await pg.waitForFunction((t) => window.__rr.vr.stats.frames >= t, f0 + n, { timeout: 120000, polling: 100 }); };
  const label = await ev(() => document.querySelector('#vr-btn').textContent);
  ok(/VR Cockpit \(Quest\)/.test(label), `menu offers "${label}" under the emulated Quest 2`);
  await ev(() => document.querySelector('#vr-btn').click());
  await pg.waitForFunction(() => window.__rr.vr.presenting && window.__rr.flight.active, null, { timeout: 120000 });
  await frames(8);
  let st = await ev(() => ({ state: window.__rr.state, ready: window.__rr.vr.ready }));
  ok(st.ready, 'cockpit GLB loaded'); ok(st.state === 'intro', `free flight started in the guided intro (${st.state})`);
  // seated calibration: head on the pilot eye point
  await ev(() => window.__rr.vr.recenter()); await frames(2);
  st = await ev(() => { const vr = window.__rr.vr; const h = vr.headWorld(); const e = vr.cockpit.localToWorld(new h.constructor(0, 0.62, 0.7)); return { d: h.distanceTo(e) }; });
  ok(st.d < 0.06, `recenter puts the head on the seated eye point (error ${(st.d * 100).toFixed(1)} cm)`);
  // hand over to manual flight
  await ev(() => { const g = window.__rr, F = g.flight; F.skip(); F.introT = 18.5; g.show('race'); document.querySelector('#fhud').classList.remove('intro'); });
  // helper: move a controller (IWER global space) so its grip lands on a cockpit-space point
  await ev(() => {
    // targets are expressed in seat space (rig-relative): stable even though the ship flies at hundreds of m/s
    window.__moveTo = async (hand, local) => {
      const vr = window.__rr.vr; const c = vr.ctrls.find((k) => k.hand === hand); const d = window.__dev.controllers[hand];
      const tgt = () => vr.seat.worldToLocal(vr.cockpit.localToWorld(local.clone()));
      for (let i = 0; i < 4; i++) { const err = tgt().sub(c.grip.position); d.position.set(d.position.x + err.x, d.position.y + err.y, d.position.z + err.z); { const f0 = window.__rr.vr.stats.frames; while (window.__rr.vr.stats.frames < f0 + 2) await new Promise((r) => setTimeout(r, 50)); } }
      return tgt().distanceTo(c.grip.position);
    };
  });
  const handleLocal = (kind) => ev((k) => { const vr = window.__rr.vr; const g = vr.grabs.find((x) => x.kind === k); return vr.cockpit.worldToLocal(g.handle.getWorldPosition(g.handle.position.clone())).toArray(); }, kind);
  // ---- right stick grab → yaw/pitch
  const hr = await handleLocal('stickR');
  const err = await ev(async (p) => { const V = window.__rr.camera.position.constructor; return window.__moveTo('right', new V(...p)); }, hr);
  ok(err < 0.05, `right controller placed on the flight stick (${(err * 100).toFixed(1)} cm)`);
  const glowNear = await ev(() => window.__rr.vr.grabs.find((g) => g.kind === 'stickR').glow.emissiveIntensity);
  ok(glowNear > 0.5, `stick glows as interactable when the hand is near (${glowNear.toFixed(2)})`);
  const h0 = await ev(() => window.__rr.vr.stats.haptics);
  await ev(() => window.__dev.controllers.right.updateButtonValue('squeeze', 1)); await frames(2);
  st = await ev(() => ({ held: window.__rr.vr.grabs.find((g) => g.kind === 'stickR').hand, haptics: window.__rr.vr.stats.haptics, api: window.__rr.vr.stats.hapticAPI }));
  ok(st.held === 'right', 'grip/squeeze grabs the right flight stick');
  ok(st.haptics > h0 || st.api === 'none', `grab haptic pulse fired (api: ${st.api}, pulses ${st.haptics - h0})`);
  await ev(() => { const d = window.__dev.controllers.right; d.position.x += 0.08; d.position.z -= 0.06; }); await frames(3);
  st = await ev(() => { const F = window.__rr.flight; for (let i = 0; i < 6; i++) F.step(1 / 120); const g = window.__rr.vr.grabs.find((x) => x.kind === 'stickR'); return { x: g.x, y: g.y, yaw: F.player.input.yaw, pitch: F.player.input.pitch, rot: g.pivot.rotation.z }; });
  ok(st.yaw > 0.4, `moving the grabbed stick right yaws right (input ${st.yaw.toFixed(2)})`);
  ok(st.pitch < -0.3, `pushing it forward pitches nose-down (input ${st.pitch.toFixed(2)})`);
  ok(Math.abs(st.rot) > 0.15, `virtual stick follows the hand (tilt ${st.rot.toFixed(2)} rad)`);
  await ev(() => window.__dev.controllers.right.updateButtonValue('squeeze', 0)); await frames(11);
  st = await ev(() => { const g = window.__rr.vr.grabs.find((x) => x.kind === 'stickR'); return { hand: g.hand, x: g.x }; });
  ok(!st.hand && Math.abs(st.x) < 0.2, `released stick springs back to centre (x ${st.x.toFixed(2)})`);
  // ---- throttle lever → acceleration, stays put when released
  const ht = await handleLocal('throttle');
  await ev(async (p) => { const V = window.__rr.camera.position.constructor; return window.__moveTo('left', new V(...p)); }, ht);
  await ev(() => window.__dev.controllers.left.updateButtonValue('squeeze', 1)); await frames(2);
  await ev(() => { window.__dev.controllers.left.position.z -= 0.14; }); await frames(3);
  await ev(() => window.__dev.controllers.left.updateButtonValue('squeeze', 0)); await frames(2);
  st = await ev(() => { const F = window.__rr.flight; const v0 = F.player.speed; for (let i = 0; i < 240; i++) F.step(1 / 120); const th = window.__rr.vr.grabs.find((g) => g.kind === 'throttle'); return { y: th.y, thr: F.player.input.throttle, dv: F.player.speed - v0, state: F.player.state }; });
  ok(st.y > 0.5, `throttle lever pushed forward and stays there after release (${st.y.toFixed(2)})`);
  ok(st.thr > 0.4 && st.dv > 0, `throttle lever accelerates the ship (+${st.dv.toFixed(1)} m/s in 2 s, ${st.state})`);
  // pull it back past the detent → coast then brake
  await ev(async (p) => { const V = window.__rr.camera.position.constructor; const vr = window.__rr.vr; const g = vr.grabs.find((x) => x.kind === 'throttle'); return window.__moveTo('left', vr.cockpit.worldToLocal(g.handle.getWorldPosition(new V()))); }, null);
  await ev(() => window.__dev.controllers.left.updateButtonValue('squeeze', 1)); await frames(2);
  console.log('  dbg after 2nd squeeze', JSON.stringify(await ev(() => { const vr = window.__rr.vr; const c = vr.ctrls.find((k) => k.hand === 'left'); const g = vr.grabs.find((x) => x.kind === 'throttle'); return { grabbed: c.grabbed && c.grabbed.kind, squeeze: c.squeeze, hands: vr.grabs.map((x) => x.hand), d: c.grip.getWorldPosition(g.handle.position.clone()).distanceTo(g.handle.getWorldPosition(g.handle.position.clone())) }; })));
  await ev(() => { window.__dev.controllers.left.position.z += 0.26; }); await frames(3);
  st = await ev(() => { const F = window.__rr.flight; for (let i = 0; i < 12; i++) F.step(1 / 120); return { brake: F.player.input.brake, thr: F.player.input.throttle, y: window.__rr.vr.grabs.find((g) => g.kind === 'throttle').y }; });
  ok(st.brake > 0.2 && st.thr === 0, `throttle pulled behind the detent brakes (lever ${st.y.toFixed(2)}, brake ${st.brake.toFixed(2)})`);
  await ev(() => window.__dev.controllers.left.updateButtonValue('squeeze', 0)); await frames(2);
  // ---- tactile button by direct touch (RECENTER)
  const p0 = await ev(() => window.__rr.vr.stats.presses);
  const bl = await ev(() => { const vr = window.__rr.vr; const b = vr.buttons.find((x) => x.id === 'recenter'); const w = b.mesh.getWorldPosition(b.mesh.position.clone()); const q = vr.seat.getWorldQuaternion(b.mesh.quaternion.clone()); const back = new w.constructor(0, 0, 0.07).applyQuaternion(window.__rr.vr.ctrls[1].grip.getWorldQuaternion(q.clone())); return vr.cockpit.worldToLocal(w.add(back)).toArray(); });
  await ev(async (p) => { const V = window.__rr.camera.position.constructor; return window.__moveTo('right', new V(...p)); }, bl); await frames(2);
  st = await ev(() => ({ presses: window.__rr.vr.stats.presses }));
  ok(st.presses > p0, `touching a dashboard button presses it (${st.presses - p0} press)`);
  // ---- ray + trigger (CAM → external view)
  const view0 = await ev(() => window.__rr.vr.settings.view);
  await ev(async () => {
    const vr = window.__rr.vr; const V = window.__rr.camera.position.constructor; const b = vr.buttons.find((x) => x.id === 'cam');
    const bLocal = vr.cockpit.worldToLocal(b.mesh.getWorldPosition(new V()));
    await window.__moveTo('right', bLocal.clone().add(new V(0.05, 0.25, 0.25)));
    const c = vr.ctrls.find((k) => k.hand === 'right');
    const bs = vr.seat.worldToLocal(vr.cockpit.localToWorld(bLocal.clone())); const dir = bs.sub(c.ray.position).normalize(); // seat space = XR reference space
    const q = c.ray.quaternion.clone().setFromUnitVectors(new V(0, 0, -1), dir); window.__dev.controllers.right.quaternion.set(q.x, q.y, q.z, q.w);
    await new Promise((r) => setTimeout(r, 900));
  });
  console.log('  dbg ray', JSON.stringify(await ev(() => { const vr = window.__rr.vr; const c = vr.ctrls.find((k) => k.hand === 'right'); const V = window.__rr.camera.position.constructor; const b = vr.buttons.find((x) => x.id === 'cam');
    const o = c.ray.getWorldPosition(new V()); const dir = new V(0, 0, -1).applyQuaternion(c.ray.getWorldQuaternion(c.ray.quaternion.clone())); const bw = b.mesh.getWorldPosition(new V()); const to = bw.clone().sub(o);
    return { dist: to.length(), angleDeg: dir.angleTo(to) * 57.3, rayLocalQ: c.ray.quaternion.toArray(), devQ: [window.__dev.controllers.right.quaternion.x, window.__dev.controllers.right.quaternion.y, window.__dev.controllers.right.quaternion.z, window.__dev.controllers.right.quaternion.w] }; })));
  const hover = await ev(() => window.__rr.vr.ctrls.find((k) => k.hand === 'right').hover?.id || null);
  ok(hover === 'cam', `controller ray hovers the CAM button (${hover})`);
  await ev(() => window.__dev.controllers.right.updateButtonValue('trigger', 1)); await frames(2);
  await ev(() => window.__dev.controllers.right.updateButtonValue('trigger', 0)); await frames(2);
  st = await ev(() => ({ view: window.__rr.vr.settings.view, cockpitVisible: window.__rr.vr.cockpit.visible }));
  ok(st.view !== view0 && st.view === 'external' && !st.cockpitVisible, `trigger on CAM switches cockpit → external view (${st.view})`);
  await pg.screenshot({ path: `${out}/vr-external.png`, timeout: 180000 });
  await ev(() => window.__rr.vr.buttons.find((x) => x.id === 'cam').action()); await frames(5);
  await pg.screenshot({ path: `${out}/vr-cockpit.png`, timeout: 180000 });
  // ---- impact haptics + simplified layout
  const h1 = await ev(() => window.__rr.vr.stats.haptics); await ev(() => window.__rr.vr.impact(0.8)); const h2 = await ev(() => window.__rr.vr.stats.haptics);
  ok(h2 > h1 || (await ev(() => window.__rr.vr.stats.hapticAPI)) === 'none', `impact sends a stronger pulse to both controllers (${h2 - h1})`);
  await ev(() => { const d = window.__dev.controllers.right; d.quaternion.set(0, 0, 0, 1); d.position.x += 0.4; window.__dev.controllers.left.position.x -= 0.4; window.__rr.vr.settings.layout = 'physical'; window.__rr.vr.buttons.find((x) => x.id === 'layout').action(); }); await frames(2);
  await ev(() => { window.__dev.controllers.right.updateAxes('thumbstick', -1, 0); window.__dev.controllers.right.updateButtonValue('trigger', 1); }); await frames(2);
  st = await ev(() => { const F = window.__rr.flight; for (let i = 0; i < 6; i++) F.step(1 / 120); return { layout: window.__rr.vr.settings.layout, yaw: F.player.input.yaw, thr: F.player.input.throttle }; });
  ok(st.layout === 'simple' && st.yaw < -0.5 && st.thr > 0.5, `simplified layout (${st.layout}): thumbstick yaws (${st.yaw.toFixed(2)}), trigger thrusts (${st.thr.toFixed(2)})`);
  await ev(() => { window.__dev.controllers.right.updateAxes('thumbstick', 0, 0); window.__dev.controllers.right.updateButtonValue('trigger', 0); window.__rr.vr.buttons.find((x) => x.id === 'layout').action(); });
  // ---- exit back to desktop
  await ev(() => window.__rr.vr.exit()); await pg.waitForFunction(() => !window.__rr.vr.presenting, null, { timeout: 30000 }); await pg.waitForTimeout(1500);
  st = await ev(() => ({ state: window.__rr.state, camParent: window.__rr.camera.parent === window.__rr.scene, xr: window.__rr.renderer.xr.enabled }));
  ok(st.camParent && !st.xr, 'leaving VR restores the desktop camera and renderer');
  ok(st.state === 'paused', `game pauses on VR exit (${st.state})`);
  ok(errs.length === 0, `no page errors (${errs.slice(0, 3).join(' | ')})`);
  await b.close(); process.exit(fail);
})();
