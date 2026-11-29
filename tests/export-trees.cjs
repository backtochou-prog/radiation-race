// Exports the six tree species (LOD0+LOD1) to public/assets/trees/*.glb via the running preview build.
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
  const pg = await b.newPage(); await pg.goto('http://localhost:4173/'); await pg.waitForFunction(() => window.__rrTrees, null, { timeout: 90000 });
  const dir = path.join(__dirname, '..', 'public', 'assets', 'trees'); fs.mkdirSync(dir, { recursive: true });
  for (const id of ['canopy', 'blossom', 'palm', 'conifer', 'crimson', 'lumina']) {
    const bytes = await pg.evaluate(async (id) => Array.from(new Uint8Array(await window.__rrTrees.exportSpeciesGLB(id))), id);
    fs.writeFileSync(path.join(dir, `${id}.glb`), Buffer.from(bytes)); console.log(id, bytes.length, 'bytes');
  }
  await b.close();
})();
