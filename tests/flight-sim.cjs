// Free-flight QA: autopilot in the player's seat flies all beacons vs the AI rival, for both ships.
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
  const pg = await b.newPage({ viewport: { width: 640, height: 360 } });
  const errs = []; pg.on('pageerror', e => errs.push(e.message)); pg.on('console', m => m.type() === 'error' && errs.push(m.text()));
  await pg.goto('http://localhost:4173/'); await pg.waitForFunction(() => window.__rr && window.__rr.state === 'menu', null, { timeout: 90000 });
  for (const ship of (process.argv[2] ? [process.argv[2]] : ['nomade', 'ark'])) {
    const res = await pg.evaluate((ship) => {
      const g = window.__rr; const F = g.flight; g.mode = 'flight'; g.chosen = ship; F.start(ship); F.skip(); F.introT = 18.5; g.show('race'); F.autopilot = true;
      const p = F.player, r = F.rival; const log = { beacons: [], rivalBeacons: [], overSec: 0, maxSpeed: 0, nan: false };
      let t = 0, pb = 0, rb = 0;
      while (t < 420 && !(p.finished && r.finished)) {
        F.step(1 / 120); F.time += 1 / 120; t += 1 / 120;
        if (p.beacon !== pb) { pb = p.beacon; log.beacons.push(+t.toFixed(1)); }
        if (r.beacon !== rb) { rb = r.beacon; log.rivalBeacons.push(+t.toFixed(1)); }
        if (p.speed > p.danger) log.overSec += 1 / 120; log.maxSpeed = Math.max(log.maxSpeed, p.speed);
        if (!isFinite(p.pos.x) || !isFinite(r.pos.x)) { log.nan = true; break; }
      }
      return { ship, playerFinished: p.finished, playerTime: +p.finishTime.toFixed(1), rivalFinished: r.finished, rivalTime: +r.finishTime.toFixed(1), playerHits: p.hits, rivalHits: r.hits, top: Math.round(log.maxSpeed), danger: p.spec.danger, overSec: +log.overSec.toFixed(1), beacons: log.beacons, rivalBeacons: log.rivalBeacons, nan: log.nan, simTime: +t.toFixed(1) };
    }, ship);
    console.log(JSON.stringify(res));
  }
  console.log('errors', errs.slice(0, 5)); await b.close();
})();
