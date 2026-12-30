// Pictures of the giants in the game's renderer, without the game.
//   node tools/giant-lab.mjs <out folder> <jobs.json> [--sheet columns]
// jobs: { name: { giant: 'MW-0002/planet-7', at, high, look, turn, sun, ... } } (window.shoot in
// giant-lab.page.js). --sheet puts them all on one page as well.
import { mkdirSync, readFileSync } from 'node:fs';
import sharp from 'sharp';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { buildGalaxyCatalog } from '../src/galaxy-layout.js';
import { generateSystemSpec } from '../src/astronomy.js';
import { applySystemBodyTuning, getGalaxyConfig } from '../src/world-config.js';

const [out, list, ...more] = process.argv.slice(2);
const jobs = Object.entries(JSON.parse(readFileSync(list, 'utf8'))), { seed } = getGalaxyConfig();
const stars = new Map(buildGalaxyCatalog(seed).map(s => [s.id, s])), sheet = more.includes('--sheet') ? +more[more.indexOf('--sheet') + 1] : 0;
function spec(name) {
  const [star, body] = name.split('/');
  const s = applySystemBodyTuning(generateSystemSpec(seed, stars.get(star)), () => null).bodies.find(b => b.bodyId === body);
  const { seed: own, type, radius, equilibriumK, ringSystem, atmosphere } = s;
  return { seed: own, name: s.name, type, radius, equilibriumK, ringSystem, atmosphere };
}
mkdirSync(out, { recursive: true });
const { server, port } = await startServer(0), browser = await launchWebGPUHardwareBrowser(), tiles = [];
const t0 = Date.now(), since = () => ((Date.now() - t0) / 1000).toFixed(1) + 's';
setTimeout(() => { console.error('too long'); process.exit(3); }, 900000).unref();
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
  page.on('response', r => { if (r.status() >= 400 && !/favicon|giant-atlas/.test(r.url())) console.log('HTTP', r.status(), r.url()); });
  page.on('pageerror', e => console.log('ERROR', String(e.stack || e).slice(0, 1500)));
  page.on('console', m => { if (/error|warning/.test(m.type()) && !/favicon|404/.test(m.text())) console.log(m.text().slice(0, 900)); });
  await page.goto(`http://127.0.0.1:${port}/tools/giant-lab.html?vgpages=0&vg=0`);
  await page.waitForFunction(() => window.ready, null, { timeout: 120000 });
  console.log('ready', since());
  for (const [name, { giant, noRing, ...job }] of jobs) {
    const s = spec(giant); if (noRing) s.ringSystem = null;
    const { png, bad, bake, draw } = await page.evaluate(j => window.shoot(j), { ...job, spec: { ...s, ...job.spec } });
    for (const b of bad) console.log('GPU', b.slice(0, 1200));
    const jpg = await sharp(Buffer.from(png, 'base64')).jpeg({ quality: 92 }).toBuffer();
    await sharp(jpg).toFile(`${out}/${name}.jpg`); tiles.push(jpg);
    console.log(name, 'bake', bake, 'draw', draw, since());
  }
  if (sheet) {
    const { width, height } = await sharp(tiles[0]).metadata(), rows = Math.ceil(tiles.length / sheet), gap = 6;
    await sharp({ create: { width: sheet * (width + gap), height: rows * (height + gap), channels: 3, background: '#111' } })
      .composite(tiles.map((input, i) => ({ input, left: (i % sheet) * (width + gap), top: Math.floor(i / sheet) * (height + gap) }))).jpeg({ quality: 90 }).toFile(`${out}/sheet.jpg`);
  }
} finally { await browser.close(); server.close(); }
process.exit(0);
