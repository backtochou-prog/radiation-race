// CPU profile of the free-flight frame by subsystem + draw calls/triangles + heap churn, at several locations.
// Software GL: absolute GPU numbers are meaningless; JS times and counts are what matter.
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
  const pg = await b.newPage({ viewport: { width: 960, height: 540 } });
  await pg.goto('http://localhost:4173/'); await pg.waitForFunction(() => window.__rr && window.__rr.state === 'menu', null, { timeout: 120000 });
  const res = await pg.evaluate(async () => {
    const g = window.__rr, F = g.flight; g.mode = 'flight'; g.chosen = 'nomade'; F.start('nomade'); F.skip(); F.introT = 18.5; g.show('race'); F.autopilot = true;
    // instrument
    const T = {}; const wrap = (obj, name, label) => { const f = obj[name].bind(obj); obj[name] = (...a) => { const t0 = performance.now(); const r = f(...a); T[label] = (T[label] || 0) + performance.now() - t0; return r; }; };
    wrap(F, 'step', 'physics+AI (per 1/120 step)'); wrap(F.fw, 'update', 'flightworld.update (dust)'); wrap(g.world, 'update', 'world.update (anims)');
    wrap(g.world.forest, 'update', 'forest LOD'); wrap(F, 'hud', 'HUD (DOM+gauge)'); wrap(F, 'placeShip', 'placeShip x2 (fx)'); wrap(F, 'camera', 'camera');
    wrap(g.particles, 'update', 'particles'); wrap(g.smoke, 'update', 'smoke'); wrap(g.exhaust, 'update', 'exhaust');
    const render = g.renderer.render.bind(g.renderer); let calls = 0, tris = 0, rs = 0;
    g.renderer.render = (s, c) => { const t0 = performance.now(); render(s, c); T['renderer.render (CPU submit)'] = (T['renderer.render (CPU submit)'] || 0) + performance.now() - t0; rs++; };
    const L = g.track.length; const spots = { 'start/space': null, 'asteroid field': F.fw.beacons[1].pos, 'biosphere': g.track.point(L * 0.8, 0, 3) };
    const out = {};
    for (const [name, pos] of Object.entries(spots)) {
      if (pos) { F.player.pos.copy(pos).add({ x: 0, y: 30, z: 0 }); }
      for (const k in T) delete T[k];
      const frames = 30; const heap0 = performance.memory.usedJSHeapSize; let peak = heap0;
      for (let i = 0; i < frames; i++) { g.frame(); peak = Math.max(peak, performance.memory.usedJSHeapSize); }
      const info = g.renderer.info.render;
      out[name] = { perFrameMs: Object.fromEntries(Object.entries(T).map(([k, v]) => [k, +(v / frames).toFixed(3)]).sort((a, b) => b[1] - a[1])), drawCalls: info.calls, triangles: info.triangles, heapGrowthKBperFrame: +(((peak - heap0) / 1024) / frames).toFixed(1), textures: g.renderer.info.memory.textures, geometries: g.renderer.info.memory.geometries };
    }
    out.counts = { spheres: F.fw.spheres.length, forestInstances: g.world.forest.stats.instances, sceneObjects: (() => { let n = 0; g.scene.traverse(() => n++); return n; })() };
    return out;
  });
  console.log(JSON.stringify(res, null, 1)); await b.close();
})();
