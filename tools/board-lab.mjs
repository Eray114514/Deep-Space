// Pictures of the board lab, as it rides.
//   node tools/board-lab.mjs <jobs.json> <out folder> [names]
// jobs: [{ name, begin: { z, x, speed }, script: [[seconds, { steer, … }]] | 'demo', times | every: [from, to, step], cols, views, w, h }]
//       or { name, hang: [{ until, speed, lean, yaw, pitch, view }] }: somebody on the hoist's line (lab.hang)
import { mkdirSync, readFileSync } from 'node:fs';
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
  await page.goto(`http://127.0.0.1:${port}/tools/board-lab.html?hold`);
  await page.waitForFunction(() => window.ready, null, { timeout: 60000 });
  for (const job of jobs) {
    const { name, script = [[1, {}]], begin = {}, cols, w = 300, h = 400, views = [null] } = job;
    const times = job.times || !job.every && [] || Array.from({ length: Math.round((job.every[1] - job.every[0]) / job.every[2]) + 1 }, (_, i) => job.every[0] + i * job.every[2]);
    const began = Date.now(), shots = await page.evaluate(async ({ begin, script, times, views, w, h, hang }) => {
      lab.begin(begin); const list = [];
      if (hang) { for (const how of hang) { await lab.hang(how); list.push(await lab.shoot(w, h, how.view ?? null)); } return { list, log: [], bad: [...new Set(lab.bad)] }; }
      for (const t of times) { lab.run(script, t); for (const v of views) list.push(await lab.shoot(w, h, v)); }
      return { list, log: lab.log.splice(0), bad: [...new Set(lab.bad)] };
    }, { begin, script, times, views, w, h, hang: job.hang });
    for (const e of shots.log) console.log('   ', JSON.stringify(e, (k, v) => typeof v === 'number' ? +v.toFixed(2) : v));
    for (const b of shots.bad.slice(0, 2)) console.log('GPU', b.slice(0, 900));
    const wide = cols || Math.min(8, shots.list.length), tiles = await Promise.all(shots.list.map(async (p, i) => {
      const text = (job.hang?.[i].until ?? times[Math.floor(i / views.length)]).toFixed(2);
      return { input: await sharp(Buffer.from(p, 'base64')).composite([{ input: Buffer.from(`<svg width="44" height="18"><rect width="44" height="18" opacity=".5"/><text x="4" y="14" font-size="13" font-family="Consolas" fill="#fff">${text}</text></svg>`), left: 0, top: 0 }]).png().toBuffer(), left: (i % wide) * (w + 2), top: Math.floor(i / wide) * (h + 2) };
    }));
    await sharp({ create: { width: wide * (w + 2) - 2, height: Math.ceil(tiles.length / wide) * (h + 2) - 2, channels: 3, background: '#000' } }).composite(tiles).jpeg({ quality: 88 }).toFile(`${out}/${name}.jpg`);
    console.log(name, tiles.length, 'pictures', ((Date.now() - began) / 1000).toFixed(1) + 's');
  }
} finally { await browser.close(); server.close(); }
process.exit(0);
