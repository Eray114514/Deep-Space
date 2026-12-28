// Pictures and measurements of the third-person lab.
//   node tools/third-person-lab.mjs <jobs.json> <out folder> [names]
// jobs: [{ name, begin, script, times | every: [from, to, step], cols, views, w, h }]
// AUDIT=1 prints what pictures do not show instead of taking them.
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const [file, out, only] = process.argv.slice(2);
const jobs = JSON.parse(readFileSync(file, 'utf8')).filter((j) => !only || only.split(',').some((o) => (o[0] === '=' ? j.name === o.slice(1) : j.name.includes(o))));
if (out) mkdirSync(out, { recursive: true });
const { server, port } = await startServer(0), browser = await launchWebGPUHardwareBrowser();
const stop = setTimeout(() => { console.error('too long'); process.exit(3); }, 110000); stop.unref();
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  page.on('pageerror', (e) => console.log('ERROR', String(e.stack || e).slice(0, 1500)));
  page.on('console', (m) => { if (process.env.LOUD || m.type() === 'error' && !/favicon/.test(m.text())) console.log(m.text().slice(0, 1200)); });
  await page.goto(`http://127.0.0.1:${port}/tools/third-person-lab.html?hold`);
  await page.waitForFunction(() => window.ready, null, { timeout: 25000 });
  await page.addScriptTag({ path: fileURLToPath(new URL('./third-person/audit.js', import.meta.url)) });
  for (const job of jobs) {
    const { name, script = [[1, '']], begin = {}, cols, w = 300, h = 400, views = [null] } = job;
    const times = job.times || !job.every && [] || Array.from({ length: Math.round((job.every[1] - job.every[0]) / job.every[2]) + 1 }, (_, i) => job.every[0] + i * job.every[2]);
    if (process.env.AUDIT) { for (const line of await page.evaluate((j) => window.audit(j), { ...job, until: job.until || times.at(-1) + .3 })) console.log(name.padEnd(14), line); continue; }
    const began = Date.now(), shots = await page.evaluate(async ({ begin, script, times, views, w, h }) => {
      tp.begin(begin); const list = [];
      for (const t of times) { tp.run(script, t); for (const v of views) list.push(await tp.shoot(w, h, v)); }
      return { list, bad: [...new Set(tp.bad)] };
    }, { begin, script, times, views, w, h });
    for (const b of shots.bad.slice(0, 2)) console.log('GPU', b.slice(0, 900));
    const wide = cols || Math.min(8, shots.list.length), tiles = await Promise.all(shots.list.map(async (p, i) => {
      const text = times[Math.floor(i / views.length)].toFixed(2);
      return { input: await sharp(Buffer.from(p, 'base64')).composite([{ input: Buffer.from(`<svg width="44" height="18"><rect width="44" height="18" opacity=".5"/><text x="4" y="14" font-size="13" font-family="Consolas" fill="#fff">${text}</text></svg>`), left: 0, top: 0 }]).png().toBuffer(), left: (i % wide) * (w + 2), top: Math.floor(i / wide) * (h + 2) };
    }));
    await sharp({ create: { width: wide * (w + 2) - 2, height: Math.ceil(tiles.length / wide) * (h + 2) - 2, channels: 3, background: '#000' } }).composite(tiles).jpeg({ quality: 88 }).toFile(`${out}/${name}.jpg`);
    console.log(name, tiles.length, 'pictures', ((Date.now() - began) / 1000).toFixed(1) + 's');
  }
} finally { await browser.close(); server.close(); }
process.exit(0);
