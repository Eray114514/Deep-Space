// Pictures of the explorer alone, in its own small page (no game).
//   node tools/explorer-lab.mjs <jobs.json> <out folder>
// jobs: [{ name, cols, start, script, times, views, shot }]; one sheet each.
import { mkdirSync, readFileSync } from 'node:fs';
import sharp from 'sharp';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const [file, out, only] = process.argv.slice(2);
const jobs = JSON.parse(readFileSync(file, 'utf8')).filter((j) => !only || only.split(',').some((o) => j.name.includes(o)));
mkdirSync(out, { recursive: true });
const { server, port } = await startServer(0), browser = await launchWebGPUHardwareBrowser();
const stop = setTimeout(() => { console.error('too long'); process.exit(3); }, 240000); stop.unref();
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
  page.on('response', (r) => { if (r.status() >= 400 && !r.url().endsWith('favicon.ico')) console.log('HTTP', r.status(), r.url()); });
  page.on('pageerror', (e) => console.log('ERROR', String(e.stack || e).slice(0, 1200)));
  page.on('console', (m) => { if (process.env.LOUD || m.type() === 'error' && !/favicon|404/.test(m.text())) console.log(m.text().slice(0, 900)); });
  await page.goto(`http://127.0.0.1:${port}/tools/explorer-lab.html`);
  await page.waitForFunction(() => window.ready, null, { timeout: 90000 });
  for (const job of jobs) {
    if (process.env.AUDIT) {
      const { script = [[1, '']], start, name } = job, seconds = Math.max(...(job.times || [6])) + .5;
      const trace = process.env.TRACE?.split(',').map(Number) || null, after = Number(process.env.AFTER) || .5;
      const { worst, rows } = await page.evaluate((j) => window.audit(j), { script, start, seconds, trace, after });
      for (const r of rows) console.log(r);
      console.log(name.padEnd(16), Object.entries(worst).map(([k, w]) => `${k} ${w.value} (${w.what} ${w.at}s)`).join(' | '));
      continue;
    }
    if (process.env.HOLLOW) { const line = []; for (const wide of [62, 78]) { const w = await page.evaluate((j) => window.hollow(j), { ...job, wide }); line.push(`${wide}: open ${w.rim.toFixed(2).padStart(6)} ${(w.rimAt || '').padEnd(26)} cut ${w.cut.toFixed(1)} sink ${w.sink.toFixed(2)} behind ${w.behind.toFixed(2)}`); } console.log(job.name.padEnd(17), line.join(' | ')); continue; }
    const began = Date.now(), { png, bad, triangles } = await page.evaluate((j) => window.play(j), job);
    for (const b of bad.slice(0, 3)) console.log('GPU', b.slice(0, 900));
    const { w = 640, h = 640 } = job.shot || {}, cols = job.cols || png.length, times = job.times || [1], n = job.views?.length || 1;
    const tiles = await Promise.all(png.map(async (p, i) => {
      const text = job.labels?.[i] ?? (n > 1 && times.length === 1 ? '' : `${times[Math.floor(i / n)].toFixed(2)}s`);
      const label = text ? [{ input: Buffer.from(`<svg width="${w}" height="20"><rect width="${text.length * 8 + 8}" height="20" opacity=".5"/><text x="4" y="15" font-size="14" font-family="Consolas" fill="#fff">${text}</text></svg>`), left: 0, top: 0 }] : [];
      return { input: await sharp(Buffer.from(p, 'base64')).composite(label).png().toBuffer(), left: (i % cols) * (w + 2), top: Math.floor(i / cols) * (h + 2) };
    }));
    await sharp({ create: { width: cols * (w + 2) - 2, height: Math.ceil(png.length / cols) * (h + 2) - 2, channels: 3, background: '#000' } })
      .composite(tiles).jpeg({ quality: 90 }).toFile(`${out}/${job.name}.jpg`);
    console.log(job.name, png.length, 'pictures', triangles, 'triangles', ((Date.now() - began) / 1000).toFixed(1) + 's');
  }
} finally { await browser.close(); server.close(); }
process.exit(0);
