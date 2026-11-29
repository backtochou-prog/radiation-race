// Free-flight visuals: intro shots, handover, cruising, overspeed HUD, tunnel, cockpit.
const { chromium } = require('playwright');
(async () => {
  const out = process.argv[2] || '/tmp/rrtest'; const ship = process.argv[3] || 'nomade';
  const b = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
  const pg = await b.newPage({ viewport: { width: 1280, height: 720 } }); const errs = []; pg.on('pageerror', e => errs.push(e.message));
  await pg.goto('http://localhost:4173/'); await pg.waitForFunction(() => window.__rr && window.__rr.state === 'menu', null, { timeout: 90000 });
  await pg.screenshot({ path: `${out}/fl-menu.png`, timeout: 120000 });
  await pg.evaluate((s) => { const g = window.__rr; g.act('flight'); g.chosen = s; g.act('go'); }, ship);
  const shot = async (name, ms = 1500) => { await pg.waitForTimeout(ms); await pg.screenshot({ path: `${out}/fl-${ship}-${name}.png`, timeout: 120000 }); };
  // intro time is advanced manually (software GL is too slow for real time)
  for (const [name, t] of (process.argv[4] === 'quick' ? [] : [['intro-a', 2], ['intro-b', 6.5], ['intro-c', 11]])) {
    await pg.evaluate((t) => { const F = window.__rr.flight; while (F.introT < t) { F.introT += 0.05; F.advancePath(0.05); } }, t); await shot(name, 2500);
  }
  await pg.evaluate(() => { const g = window.__rr, F = g.flight; F.skip(); F.introT = 18.5; g.show('race'); document.querySelector('#fhud').classList.remove('intro'); F.autopilot = true; for (let i = 0; i < 120 * 6; i++) { F.step(1 / 120); F.time += 1 / 120; } });
  await shot('cruise', 2500);
  await pg.evaluate(() => { const F = window.__rr.flight; F.player.vel.copy(F.player.forward).multiplyScalar(F.player.danger * 1.35); F.autopilot = false; window.__rr.input.keys.add('KeyW'); });
  await shot('overspeed', 2500);
  await pg.evaluate(() => { const g = window.__rr, F = g.flight; g.input.keys.delete('KeyW'); const T = g.track; const i = Math.floor(T.N * 0.45); F.player.pos.copy(T.pos[i]).addScaledVector(T.up[i], 2); F.player.vel.copy(T.tan[i]).multiplyScalar(120); F.player.quat.setFromRotationMatrix(new (F.player.quat.constructor === Object ? Object : window.__rr.camera.matrix.constructor)().lookAt(F.player.pos, F.player.pos.clone().add(T.tan[i]), T.up[i])); F.camOff.set(0, 0, 0); F.autopilot = true; });
  await shot('tunnel', 3000);
  await pg.keyboard.press('KeyC'); await shot('cockpit', 2500); await pg.keyboard.press('KeyC');
  console.log('errors', errs); await b.close();
})();
