// Sampling heap profiler (CDP) over free-flight frames → top allocating functions.
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const pg = await b.newPage({ viewport: { width: 640, height: 360 } });
  await pg.goto('http://localhost:4173/?nominify'); await pg.waitForFunction(() => window.__rr && window.__rr.state === 'menu', null, { timeout: 120000 });
  await pg.evaluate(() => { const g = window.__rr, F = g.flight; g.mode = 'flight'; F.start('nomade'); F.skip(); F.introT = 18.5; g.show('race'); F.autopilot = true; for (let i = 0; i < 20; i++) g.frame(); });
  const cdp = await pg.context().newCDPSession(pg);
  await cdp.send('HeapProfiler.enable'); await cdp.send('HeapProfiler.startSampling', { samplingInterval: 4096, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
  await pg.evaluate(() => { const g = window.__rr; g.renderer.setAnimationLoop(null); for (let i = 0; i < 60; i++) g.frame(); });
  const { profile } = await cdp.send('HeapProfiler.stopSampling');
  const agg = new Map();
  const walk = (n, stack) => { const f = n.callFrame; const name = `${f.functionName || '(anon)'} ${f.url.split('/').pop()}:${f.lineNumber}:${f.columnNumber}`; const s = stack.concat(name); if (n.selfSize) { const key = s.slice(-3).join(' < '); agg.set(key, (agg.get(key) || 0) + n.selfSize); } (n.children || []).forEach((c) => walk(c, s)); };
  walk(profile.head, []);
  const top = [...agg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14);
  const total = [...agg.values()].reduce((a, b) => a + b, 0);
  console.log('total sampled KB over 60 frames:', (total / 1024).toFixed(0));
  for (const [k, v] of top) console.log((v / 1024).toFixed(0).padStart(6), 'KB ', k.slice(-230));
  await b.close();
})();
