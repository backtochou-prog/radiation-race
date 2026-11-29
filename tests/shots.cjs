// Screenshots of each sector + abilities for a ship. Usage: node tests/shots.cjs <ark|nomade> <outdir>
const { chromium } = require('playwright');
(async () => {
  const ship = process.argv[2] || 'nomade', out = process.argv[3] || '/tmp/rrtest';
  const b = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
  const pg = await b.newPage({ viewport: { width: 1280, height: 720 } });
  const errs = []; pg.on('pageerror', e => errs.push(e.message));
  await pg.goto('http://localhost:4173/'); await pg.waitForFunction(() => window.__rr && window.__rr.state === 'menu', null, { timeout: 60000 });
  await pg.evaluate((s) => { const g = window.__rr; g.startRace(s); g.countdown = 0; g.show('race'); g.autopilot = new (g.ai.constructor)(1); g.autopilotHold = true; }, ship);
  const L = await pg.evaluate(() => window.__rr.track.length);
  const shots = [...(process.argv[4] ? JSON.parse(process.argv[4]) : [['orbital', 0.08], ['industrial', 0.42], ['choke', 0.425], ['biosphere', 0.78], ['habitat', 0.86]])];
  for (const [name, f] of shots) {
    await pg.evaluate((d) => { const g = window.__rr; g.player.dist = d; g.rival.dist = d + 30; g.rival.u = 4; g.player.speed = g.rival.speed = 85; g.player.specialCd = 99; g.rival.specialCd = 99; }, f * L);
    await pg.waitForTimeout(2200); await pg.screenshot({ path: `${out}/${ship}-${name}.png` });
  }
  await pg.evaluate(() => { const g = window.__rr; g.player.specialCd = 0; g.player.ctrl.special = false; g.autopilot = null; g.input.keys.add('KeyW'); g.input.keys.add('Space'); });
  await pg.waitForTimeout(500); await pg.screenshot({ path: `${out}/${ship}-ability.png` });
  await pg.evaluate(() => { window.__rr.input.keys.delete('Space'); window.__rr.input.keys.add('ShiftLeft'); });
  await pg.keyboard.press('KeyC'); await pg.waitForTimeout(900); await pg.screenshot({ path: `${out}/${ship}-cockpit.png` });
  console.log('errors', errs); await b.close();
})();
