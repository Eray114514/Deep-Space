// The wrist's hologram over pictures of the game, without the game.
//   node tools/wrist-lab.mjs <jobs.json> <out folder> [name,name]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const [file, out, only] = process.argv.slice(2), jobs = JSON.parse(readFileSync(file, 'utf8')).filter((j) => !only || only.split(',').some((o) => j.name.includes(o)));
mkdirSync(out, { recursive: true });
const { server, port } = await startServer(0), browser = await launchWebGPUHardwareBrowser();
const stop = setTimeout(() => { console.error('too long'); process.exit(3); }, 110000); stop.unref();
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
  page.on('response', (r) => { if (r.status() >= 400 && !r.url().endsWith('favicon.ico')) console.log('HTTP', r.status(), r.url()); });
  page.on('pageerror', (e) => console.log('ERROR', String(e.stack || e).slice(0, 1200)));
  page.on('console', (m) => { if (!/favicon|404/.test(m.text())) console.log(m.text().slice(0, 900)); });
  await page.goto(`http://127.0.0.1:${port}/tools/wrist-lab.html`);
  await page.waitForFunction(() => window.ready, null, { timeout: 60000 });
  for (const job of jobs) {
    const t = Date.now(), { png, bad, found, count } = await page.evaluate((j) => window.play(j), job);
    for (const b of bad.slice(0, 3)) console.log('GPU', b.slice(0, 1400));
    writeFileSync(`${out}/${job.name}.png`, Buffer.from(png, 'base64')); console.log(job.name, count, 'plates', ((Date.now() - t) / 1000).toFixed(1) + 's', job.survey ? JSON.stringify(found?.map((f) => f.kind)) : '');
  }
} finally { await browser.close(); server.close(); }
process.exit(0);
