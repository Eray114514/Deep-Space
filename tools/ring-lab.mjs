// Pictures of a ringed giant in the game's renderer, without the game.
//   node tools/ring-lab.mjs <out folder> <jobs.json> [--sheet columns] [--page <folder of ring-lab.html>]
// jobs: { name: { giant: 'MW-0005/planet-6', eye, look, sun, ... } } (window.shoot in ring-lab.page.js).
// A job with "path": { to: { eye, look }, frames } is flown from its own place to that one.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const at = p => import(pathToFileURL(resolve(p)).href);
const { startServer } = await at('tools/server.js'), { launchWebGPUHardwareBrowser } = await at('tools/browser.js');
const { buildGalaxyCatalog } = await at('src/galaxy-layout.js'), { generateSystemSpec } = await at('src/astronomy.js');
const { applySystemBodyTuning, getGalaxyConfig } = await at('src/world-config.js');

const [out, list, ...more] = process.argv.slice(2), opt = (n, d) => more.includes('--' + n) ? more[more.indexOf('--' + n) + 1] : d;
const jobs = Object.entries(JSON.parse(readFileSync(list, 'utf8'))), { seed } = getGalaxyConfig(), sheet = +opt('sheet', 0);
const stars = new Map(buildGalaxyCatalog(seed).map(s => [s.id, s]));
function spec(name) {
  const [star, body] = name.split('/');
  const s = applySystemBodyTuning(generateSystemSpec(seed, stars.get(star)), () => null).bodies.find(b => b.bodyId === body);
  const { seed: own, type, radius, equilibriumK, ringSystem, atmosphere } = s;
  return { seed: own, name: 'lab', type, radius, equilibriumK, ringSystem, atmosphere };
}
const mix = (a, b, t) => a + (b - a) * t;
// heights are flown evenly in their logarithm, everything else evenly
function between(a, b, t) {
  const o = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) o[k] = k === 'h' && a.h * b.h > 0 ? a.h * (b.h / a.h) ** t : mix(a[k] ?? b[k], b[k] ?? a[k], t);
  return o;
}
mkdirSync(out, { recursive: true });
const { server, port } = await startServer(0), browser = await launchWebGPUHardwareBrowser(), tiles = [], times = {};
const t0 = Date.now(), since = () => ((Date.now() - t0) / 1000).toFixed(1) + 's';
setTimeout(() => { console.error('too long'); process.exit(3); }, 900000).unref();
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
  page.on('response', r => { if (r.status() >= 400 && !/favicon|giant-atlas/.test(r.url())) console.log('HTTP', r.status(), r.url()); });
  page.on('pageerror', e => console.log('ERROR', String(e.stack || e).slice(0, 1500)));
  page.on('console', m => { if (/error|warning/.test(m.type()) && !/favicon|404/.test(m.text())) console.log(m.text().slice(0, 1500)); });
  await page.goto(`http://127.0.0.1:${port}/${opt('page', 'tools')}/ring-lab.html?vgpages=0&vg=0`);
  await page.waitForFunction(() => window.ready, null, { timeout: 120000 });
  console.log('ready', since());
  for (const [name, { giant = 'MW-0005/planet-6', path, ...job }] of jobs) {
    const s = { ...spec(giant), ...job.spec }, n = path?.frames ?? 1;
    for (let i = 0; i < n; i++) {
      const j = { ...job, spec: s };
      if (path) { const t = i / (n - 1); j.eye = between(job.eye, path.to.eye ?? {}, t); if (path.to.look) j.look = job.look.map((v, k) => mix(v, path.to.look[k], t)); j.settle = i ? job.settle ?? 3 : 8; }
      const { png, bad, draw } = await page.evaluate(j => window.shoot(j), j);
      for (const b of bad) console.log('GPU', b.slice(0, 2500));
      const jpg = Buffer.from(png, 'base64'), file = path ? `${name}-${String(i).padStart(3, '0')}` : name;
      writeFileSync(`${out}/${file}.${job.raw ? 'png' : 'jpg'}`, jpg); tiles.push(jpg);
      if (draw) times[file] = draw;
      if (!path || !(i % 20)) console.log(file, draw || '', since());
    }
  }
  if (Object.keys(times).length) writeFileSync(`${out}/times.json`, JSON.stringify(times, null, 1));
  if (sheet) {
    const W = +opt('tile', 800), { width, height } = await sharp(tiles[0]).metadata(), H = Math.round(W * height / width), rows = Math.ceil(tiles.length / sheet), gap = 6;
    await sharp({ create: { width: sheet * (W + gap), height: rows * (H + gap), channels: 3, background: '#111' } })
      .composite(await Promise.all(tiles.map(async (t, i) => ({ input: await sharp(t).resize(W, H).toBuffer(), left: (i % sheet) * (W + gap), top: Math.floor(i / sheet) * (H + gap) })))).jpeg({ quality: 90 }).toFile(`${out}/sheet.jpg`);
  }
} finally { await browser.close(); server.close(); }
process.exit(0);
