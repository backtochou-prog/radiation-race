// Forest QA: screenshots through the Biosphere + draw-call / triangle / LOD stats.
const { chromium } = require('playwright');
(async () => {
  const out = process.argv[2] || '/tmp/rrtest';
  const b = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
  const pg = await b.newPage({ viewport: { width: 1280, height: 720 } });
  const errs = []; pg.on('pageerror', e => errs.push(e.message)); pg.on('console', m => m.type()==='error' && errs.push(m.text()));
  await pg.goto('http://localhost:4173/'); await pg.waitForFunction(() => window.__rr && window.__rr.state === 'menu', null, { timeout: 90000 });
  console.log('budget tris [hi, lo]', JSON.stringify(await pg.evaluate(() => window.__rr.world.forest.budget())));
  await pg.evaluate(() => { const g = window.__rr; g.startRace('nomade'); g.countdown = 0; g.show('race'); g.autopilot = new (g.ai.constructor)(1); g.autopilotHold = true; });
  const L = await pg.evaluate(() => window.__rr.track.length);
  const shots = process.argv[3] ? JSON.parse(process.argv[3]) : [['bio-a', 0.70], ['bio-b', 0.80], ['bio-c', 0.90]];
  for (const [name, f] of shots) {
    await pg.evaluate((d) => { const g = window.__rr; g.player.dist = d; g.rival.dist = d + 30; g.player.speed = g.rival.speed = 60; g.player.specialCd = 99; g.rival.specialCd = 99; }, f * L);
    await pg.waitForTimeout(2500);
    const st = await pg.evaluate(() => { const g = window.__rr; const i = g.renderer.info.render; return { calls: i.calls, tris: i.triangles, forest: g.world.forest.stats }; });
    console.log(name, JSON.stringify(st));
    await pg.screenshot({ path: `${out}/${name}.png` });
  }
  console.log('errors', errs); await b.close();
})();
