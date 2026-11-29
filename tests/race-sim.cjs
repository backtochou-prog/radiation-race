// Headless QA: runs full 3-lap races with an autopilot in the player's seat, for both ships.
// Usage: npm run preview (port 4173) then NODE_PATH=<dir with playwright> node tests/race-sim.cjs [runs]
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
  const pg = await b.newPage({ viewport: { width: 1280, height: 720 } });
  const errs = []; pg.on('pageerror', e => errs.push(e.message)); pg.on('console', m => m.type()==='error' && errs.push(m.text()));
  await pg.goto('http://localhost:4173/'); await pg.waitForFunction(() => window.__rr && window.__rr.state === 'menu', null, { timeout: 60000 });
  const runs = process.argv[2] ? +process.argv[2] : 1; const skill = process.argv[3] ? +process.argv[3] : 0.97;
  for (const ship of ['ark', 'nomade']) for (let k = 0; k < runs; k++) {
    const res = await pg.evaluate(([ship, skill]) => {
      const g = window.__rr; g.chosen = ship; g.startRace(ship); g.countdown = 0; g.show('race');
      g.autopilot = new (g.ai.constructor)(skill);
      const log = { p: {}, r: {} }; let t = 0;
      const orig = g.handleEvents.bind(g); const hitKinds = {}; const oi = g.track.obstacles; const origImpact = g.player.impact.bind(g.player);
      g.player.impact = (h, sg) => { let best = null, bd = 1e9; for (const o of oi) { const d = Math.abs(g.track.wrap(g.player.dist) - o.s); if (d < bd) { bd = d; best = o; } } if (best) hitKinds[best.kind] = (hitKinds[best.kind] || 0) + 1; origImpact(h, sg); };
      g.handleEvents = (r) => { const L = r.isPlayer ? log.p : log.r; for (const e of r.events) L[e] = (L[e] || 0) + 1; orig(r); };
      let maxU = 0, stuck = 0;
      while (g.state === 'race' && t < 400) { g.step(1/120); t += 1/120; maxU = Math.max(maxU, Math.abs(g.rival.u) - g.track.halfWidth(g.rival.dist)); if (g.rival.speed < 5 && t > 5) stuck++; }
      g.handleEvents = orig; g.autopilot = null;
      return { ship, state: g.state, title: document.querySelector('#r-title').textContent, laps: g.player.lapTimes.map(x=>x.toFixed(1)).join('/'), rival: g.rival.lapTimes.map(x=>x.toFixed(1)).join('/'), rivalFinished: g.rival.finished, stuckFrames: stuck, outOfBounds: +maxU.toFixed(2), ev: log, hitKinds };
    }, [ship, skill]);
    console.log(JSON.stringify(res));
  }
  console.log('ERRORS', JSON.stringify(errs.slice(0, 5))); await b.close();
})();
