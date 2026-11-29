// Phone (Pixel 7 landscape, touch) free-flight check: trails short, HUD uncluttered, behind-marker, nav assist recovery.
const { chromium, devices } = require('playwright');
(async () => {
  const out = process.argv[2] || '/tmp/rrtest';
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await b.newContext({ ...devices['Pixel 7 landscape'] }); const pg = await ctx.newPage(); const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  await pg.goto('http://localhost:4173/'); await pg.waitForFunction(() => window.__rr && window.__rr.state === 'menu', null, { timeout: 120000 });
  const r = await pg.evaluate(() => {
    const g = window.__rr, F = g.flight; g.act('flight'); g.chosen = 'ark'; F.start('ark'); F.skip(); F.introT = 18.5; g.show('race'); document.querySelector('#fhud').classList.remove('intro');
    const p = F.player; const bc = F.fw.beacons[0].pos;
    // fly past the beacon like in the recording: 600 m beyond it, heading away at 330 m/s
    const away = p.pos.clone().sub(bc).normalize(); p.pos.copy(bc).addScaledVector(away, -600).add({ x: 0, y: 200, z: 0 });
    const m = new p.quat.constructor(); p.quat.setFromUnitVectors(new away.constructor(0, 0, -1), away.clone().negate()); p.vel.copy(p.forward).multiplyScalar(330);
    for (let i = 0; i < 3; i++) g.frame();
    const behind = document.querySelector('#f-mark').classList.contains('behind');
    const ang0 = p.forward.angleTo(bc.clone().sub(p.pos)); const d0 = p.pos.distanceTo(bc);
    g.renderer.setAnimationLoop(null); for (let i = 0; i < 120 * 8; i++) F.step(1 / 120);
    const ang1 = p.forward.angleTo(bc.clone().sub(p.pos)); const d1 = p.pos.distanceTo(bc);
    return { assistOn: g.constructor && JSON.parse(localStorage.getItem('radiation-race:v1') || '{}').settings?.navAssist, behind, angleToBeaconDeg: [Math.round(ang0 * 57.3), Math.round(ang1 * 57.3)], distance: [Math.round(d0), Math.round(d1)], beacon: p.beacon, pr: g.renderer.getPixelRatio() };
  });
  console.log(JSON.stringify(r));
  await pg.evaluate(() => { const g = window.__rr; g.input.touch.gas = true; g.renderer.setAnimationLoop(() => g.frame()); });
  await pg.waitForTimeout(4000); await pg.screenshot({ path: `${out}/phone-flight.png`, timeout: 120000 });
  const tr = await pg.evaluate(() => { const T = window.__rr.trails.ark[0]; let L = 0; const p = T.pts; for (let i = 1; i < p.length; i++) L += p[i].distanceTo(p[i - 1]); return { maxLen: T.maxLen, stored: Math.round(L) }; });
  console.log('trail', JSON.stringify(tr), 'errors', errs); await b.close();
})();
