// HD texture QA: KTX2 tiers load without failures; same close-up views rendered with PNG vs KTX2 for comparison.
const { chromium } = require('playwright');
(async () => {
  const out = process.argv[2] || '/tmp/rrtest';
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const mode of ['png', 'high', 'low']) {
    const pg = await b.newPage({ viewport: { width: 1280, height: 720 } }); const errs = []; pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
    const bad = []; pg.on('response', (r) => r.status() >= 400 && bad.push(r.status() + ' ' + r.url()));
    await pg.goto(`http://localhost:4173/?tex=${mode}`); await pg.waitForFunction(() => window.__rr && window.__rr.ready, null, { timeout: 180000 });
    // close-up of the Nomade on the select turntable
    await pg.evaluate(() => { const g = window.__rr; g.show('select'); g.pick('nomade'); document.querySelector('#select').style.display = 'none'; g.previewModels.ark.root.visible = false; g.frame = ((f) => function () { g.previewModels.nomade.root.rotation.y = 0.9; f.call(g); g.previewModels.nomade.root.rotation.y = 0.9; })(g.constructor.prototype.frame); g.previewCam.position.set(8.2, 1.6, -1.2); g.previewCam.lookAt(5.5, 0.3, 0.2); });
    await pg.waitForTimeout(3000); await pg.screenshot({ path: `${out}/tex-${mode}-nomade.png`, timeout: 180000 });
    // flight: Ark next to an asteroid field
    await pg.evaluate(() => { const g = window.__rr, F = g.flight; document.querySelector('#select').style.display = ''; g.frame = g.constructor.prototype.frame.bind(g); g.act('flight'); g.chosen = 'ark'; F.start('ark'); F.skip(); F.introT = 18.5; g.show('race'); document.querySelector('#fhud').classList.remove('intro');
      const p = F.player; p.pos.copy(F.fw.beacons[1].pos).add({ x: 120, y: 40, z: 160 }); p.vel.set(0, 0, 0); F.camOff.set(0, 0, 0); });
    await pg.waitForTimeout(3500); await pg.screenshot({ path: `${out}/tex-${mode}-asteroids.png`, timeout: 180000 });
    const stats = await pg.evaluate(() => ({ gpuTextures: window.__rr.renderer.info.memory.textures, tex: window.__tex }));
    console.log(mode, JSON.stringify({ stats, failedRequests: bad.slice(0, 5), errors: errs.slice(0, 5) }));
    await pg.close();
  }
  await b.close();
})();
