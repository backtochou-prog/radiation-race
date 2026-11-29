// Texture-library QA: loads every sector + both ships + all seasons, records each texture request,
// flags 404s / console errors, and lists library files the game never requested.
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
(async () => {
  const out = process.argv[2] || '/tmp/rrtest';
  const b = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
  const pg = await b.newPage({ viewport: { width: 1280, height: 720 } });
  const req = new Set(), bad = [], errs = [];
  pg.on('response', (r) => { const u = decodeURIComponent(r.url()); if (u.includes('/assets/textures/')) { req.add(u.split('/assets/textures/')[1]); if (r.status() >= 400) bad.push(u + ' ' + r.status()); } });
  pg.on('pageerror', e => errs.push(e.message)); pg.on('console', m => (m.type() === 'error' || /THREE\.|WebGL/.test(m.text())) && errs.push(m.text().slice(0, 200)));
  await pg.goto('http://localhost:4173/'); await pg.waitForFunction(() => window.__rr && window.__rr.state === 'menu', null, { timeout: 90000 });
  await pg.evaluate(() => { window.__rr.show('select'); }); await pg.waitForTimeout(2500); await pg.screenshot({ path: `${out}/tx-select.png` });
  const L = await pg.evaluate(() => window.__rr.track.length);
  for (const ship of ['ark', 'nomade']) {
    await pg.evaluate((s) => { const g = window.__rr; g.startRace(s); g.countdown = 0; g.show('race'); g.autopilot = new (g.ai.constructor)(1); g.autopilotHold = true; }, ship);
    for (const [name, f] of [['orbital', 0.1], ['industrial', 0.45], ['biosphere', 0.8]]) {
      await pg.evaluate((d) => { const g = window.__rr; g.player.dist = d; g.rival.dist = d + 30; g.player.speed = g.rival.speed = 60; g.player.specialCd = 0; g.autopilot.drive = (me) => { me.ctrl.throttle = 1; me.ctrl.boost = true; me.ctrl.special = true; me.ctrl.steer = 0; }; }, f * L);
      await pg.waitForTimeout(2200); await pg.screenshot({ path: `${out}/tx-${ship}-${name}.png`, timeout: 120000 });
    }
  }
  for (const season of ['Spring', 'Autumn', 'Winter', 'Summer']) {
    await pg.evaluate((s) => { document.querySelector('#set-season').value = s; document.querySelector('#set-season').onchange(); }, season);
    await pg.waitForTimeout(1500); if (season !== 'Summer') await pg.screenshot({ path: `${out}/tx-season-${season}.png`, timeout: 120000 });
  }
  const lib = path.join(__dirname, '..', 'public', 'assets', 'textures'); const all = [];
  for (const d of fs.readdirSync(lib)) { const p = path.join(lib, d); if (fs.statSync(p).isDirectory()) for (const f of fs.readdirSync(p)) all.push(`${d}/${f}`); }
  const unused = all.filter((f) => !req.has(f));
  console.log(JSON.stringify({ requested: req.size, libraryFiles: all.length, failed: bad, errors: [...new Set(errs)].slice(0, 10), unused }, null, 1));
  await b.close();
})();
