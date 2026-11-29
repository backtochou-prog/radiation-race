// Encode the synthesised HD PNGs to KTX2 (Basis ETC1S; normal maps in normal-map mode) in two tiers.
//   public/assets/textures-ktx2/high/<set>/<map>.ktx2  colour/normal/emissive/opacity @2K (planet 4K×2K), data maps @1K
//   public/assets/textures-ktx2/low/<set>/<map>.ktx2   everything @1K (phones, Quest, Performance)
// usage: node tools/encode_ktx2.mjs <hd2k dir> <hd1k dir> <out dir> <workerIndex> <workerCount>
import { encodeToKTX2 } from 'ktx2-encoder'; import { PNG } from 'pngjs'; import fs from 'fs'; import path from 'path';
const [hd2k, hd1k, out, wi = '0', wn = '1'] = process.argv.slice(2);
const dec = async (buf) => { const p = PNG.sync.read(Buffer.from(buf)); return { data: new Uint8Array(p.data), width: p.width, height: p.height }; };
// maps the game never samples (see docs) are skipped
const UNUSED = (set, map) => (set.startsWith('17_') && (map === 'AO' || map === 'Metallic')) || (/^0[78]_/.test(set) && (map === 'AO' || map === 'Metallic')) || (set === '16_Water_Surface' && map === 'AO') || (set === '19_Emissive_Shield_Cyan' && map !== 'Emissive') || (set === '21_Planet_Surface' && map === 'Height');
const HI = new Set(['Albedo', 'Normal', 'Emissive', 'Opacity', 'Night_Lights', 'Clouds']);
const SRGB = new Set(['Albedo', 'Emissive', 'Night_Lights']);
const jobs = [];
for (const set of fs.readdirSync(hd2k).sort()) for (const f of fs.readdirSync(path.join(hd2k, set)).sort()) {
  const map = f.replace('.png', ''); if (UNUSED(set, map)) continue;
  jobs.push({ tier: 'high', set, map, src: path.join(HI.has(map) ? hd2k : hd1k, set, f) });
  jobs.push({ tier: 'low', set, map, src: path.join(hd1k, set, f) });
}
const mine = jobs.filter((_, i) => i % +wn === +wi); let done = 0;
for (const j of mine) {
  const dst = path.join(out, j.tier, j.set, j.map + '.ktx2'); if (fs.existsSync(dst)) { done++; continue; }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const normal = j.map === 'Normal';
  const opts = { isUASTC: false, compressionLevel: 1, generateMipmap: true, imageDecoder: dec, qualityLevel: normal ? 255 : 170, isNormalMap: normal, isPerceptual: SRGB.has(j.map), isSetKTX2SRGBTransferFunc: SRGB.has(j.map) };
  const origLog = console.log; console.log = () => {}; const data = await encodeToKTX2(new Uint8Array(fs.readFileSync(j.src)), opts); console.log = origLog;
  fs.writeFileSync(dst, data); done++; if (done % 10 === 0) console.log(`worker ${wi}: ${done}/${mine.length}`);
}
console.log(`worker ${wi} finished ${done}/${mine.length}`);
