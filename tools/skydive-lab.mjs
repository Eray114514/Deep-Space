// A whole jump in its own small page (no game): the game's own controller, rig
// and explorer, from the ramp to a wing on the ground, as sheets of frames.
//   node tools/skydive-lab.mjs <jobs.json> <out folder> [names]
// jobs: [{ name, cols, start: { agl, light, ground, water }, script: [[seconds, 'KeyW', { yaw, pitch }]],
//          open: <seconds>, from, to, fps | times (with down: true, counted from the touchdown), views: [{ eye } | { from, at, fov, land }], shot: { w, h, ss } }]
// COST=1 times the main thread's part of it instead; OLDER=/path/to/an/older/src
// the graphics card's, that one and this one by turns.
import { mkdirSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';

const root = pathToFileURL(process.cwd() + '/').href;
const { startServer } = await import(root + 'tools/server.js'), { launchWebGPUHardwareBrowser } = await import(root + 'tools/browser.js');
const [file, out, only] = process.argv.slice(2);
const jobs = JSON.parse(readFileSync(file, 'utf8')).filter((j) => !only || only.split(',').some((o) => j.name.includes(o)));
mkdirSync(out, { recursive: true });
const { server, port } = await startServer(0), browser = await launchWebGPUHardwareBrowser();
const stop = setTimeout(() => { console.error('too long'); process.exit(3); }, 240000); stop.unref();
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
  page.on('response', (r) => { if (r.status() >= 400 && !r.url().endsWith('favicon.ico')) console.log('HTTP', r.status(), r.url()); });
  page.on('pageerror', (e) => console.log('ERROR', String(e.stack || e).slice(0, 1200)));
  const said = new Set();
  page.on('console', (m) => { if (said.has(m.text())) return; said.add(m.text()); if (process.env.LOUD || m.type() === 'error' && !/favicon|404/.test(m.text())) console.log(m.text().slice(0, 900)); });
  const html = relative(process.cwd(), fileURLToPath(new URL('./skydive-lab.html', import.meta.url))).replace(/\\/g, '/');
  await page.goto(`http://127.0.0.1:${port}/${encodeURI(html)}`);
  await page.waitForFunction(() => window.ready, null, { timeout: 90000 });
  if (process.env.COST) { console.log(JSON.stringify(await page.evaluate(() => window.cost()), null, 1)); jobs.length = 0; }
  if (process.env.OLDER) { console.log(JSON.stringify(await page.evaluate((f) => window.gpu(f), process.env.OLDER), null, 1)); jobs.length = 0; }
  for (const job of jobs) {
    const began = Date.now(), times = job.times || Array.from({ length: Math.round((job.to - job.from) * job.fps) + 1 }, (_, i) => job.from + i / job.fps);
    const { png, bad, labels, log } = await page.evaluate((j) => window.play(j), { ...job, times });
    for (const b of bad.slice(0, 3)) console.log('GPU', b.slice(0, 1500));
    if (log.length) console.log(log.join('\n'));
    const { w = 480, h = 300 } = job.shot || {}, cols = job.cols || png.length;
    const tiles = await Promise.all(png.map(async (p, i) => {
      const text = labels[i];
      const label = text ? [{ input: Buffer.from(`<svg width="${w}" height="16"><rect width="${text.length * 6.7 + 6}" height="16" opacity=".5"/><text x="3" y="12" font-size="12" font-family="Consolas" fill="#fff">${text}</text></svg>`), left: 0, top: 0 }] : [];
      return { input: await sharp(Buffer.from(p, 'base64')).composite(label).png().toBuffer(), left: (i % cols) * (w + 2), top: Math.floor(i / cols) * (h + 2) };
    }));
    await sharp({ create: { width: cols * (w + 2) - 2, height: Math.ceil(png.length / cols) * (h + 2) - 2, channels: 3, background: '#000' } })
      .composite(tiles).jpeg({ quality: 90 }).toFile(`${out}/${job.name}.jpg`);
    console.log(job.name, png.length, 'pictures', ((Date.now() - began) / 1000).toFixed(1) + 's');
  }
} finally { await browser.close(); server.close(); }
process.exit(0);
