// Mobile QA: phone in landscape, tap through menus, hold GAS pedal, drag the thumbstick.
const { chromium, devices } = require('playwright');
(async () => {
  const out = process.argv[2] || '/tmp/rrtest';
  const b = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
  const ctx = await b.newContext({ ...devices['Pixel 7 landscape'] }); const pg = await ctx.newPage();
  const errs = []; pg.on('pageerror', e => errs.push(e.message));
  await pg.goto('http://localhost:4173/'); await pg.waitForFunction(() => window.__rr && window.__rr.state === 'menu', null, { timeout: 90000 });
  await pg.tap('[data-act=select]'); await pg.waitForTimeout(500);
  await pg.tap('.card[data-ship=ark]'); await pg.tap('[data-act=go]');
  await pg.waitForFunction(() => window.__rr.state === 'race', null, { timeout: 90000 });
  const box = async (s) => pg.locator(s).boundingBox();
  const gas = await box('.pedal.gas'), stick = await box('#stick');
  await pg.mouse.move(gas.x + gas.width / 2, gas.y + gas.height / 2); await pg.mouse.down();
  await pg.waitForTimeout(3000);
  const s1 = await pg.evaluate(() => ({ speed: window.__rr.player.speed, throttle: window.__rr.player.ctrl.throttle }));
  await pg.mouse.up();
  // stick: drag right
  const cx = stick.x + stick.width / 2, cy = stick.y + stick.height / 2;
  await pg.mouse.move(cx, cy); await pg.mouse.down(); await pg.mouse.move(cx + 60, cy, { steps: 5 }); await pg.waitForTimeout(400);
  const s2 = await pg.evaluate(() => ({ steer: window.__rr.player.ctrl.steer, knob: document.getElementById('knob').style.transform }));
  await pg.screenshot({ path: `${out}/mobile-race.png` });
  await pg.mouse.up(); await pg.waitForTimeout(100);
  const s3 = await pg.evaluate(() => ({ stickSteer: window.__rr.input.touch.steer, knob: document.getElementById('knob').style.transform }));
  console.log(JSON.stringify({ afterGas: s1, stickRight: s2, released: s3, errs })); await b.close();
})();
