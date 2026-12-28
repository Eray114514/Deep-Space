// Pictures of ARGALI and STORK in the game's renderer, without the game.
//   node tools/rover-lab.mjs <jobs.json> <out folder> [name,name]
// jobs: { name: { eye, look, light, ground, show, ... } } (window.shoot in rover-lab.page.js), or { name: { wear: {...} } } for what is worn on snow (window.wear)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const [file, out, only] = process.argv.slice(2);
const jobs = Object.entries(JSON.parse(readFileSync(file, 'utf8'))).filter(([name]) => !only || only.split(',').includes(name));
mkdirSync(out, { recursive: true });
const { server, port } = await startServer(0), browser = await launchWebGPUHardwareBrowser();
setTimeout(() => { console.error('too long'); process.exit(3); }, 240000).unref();
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
  page.on('response', (r) => { if (r.status() >= 400 && !r.url().endsWith('favicon.ico')) console.log('HTTP', r.status(), r.url()); });
  page.on('pageerror', (e) => console.log('ERROR', String(e.stack || e).slice(0, 1500)));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) console.log(m.text().slice(0, 900)); });
  await page.goto(`http://127.0.0.1:${port}/tools/rover-lab.html`);
  await page.waitForFunction(() => window.ready, null, { timeout: 45000 });
  for (const [name, job] of jobs) {
    const began = Date.now(), { png, bad } = await page.evaluate((j) => j.wear ? window.wear(j.wear) : window.shoot(j), job);
    for (const b of bad) console.log('GPU', b.slice(0, 1200));
    await sharp(Buffer.from(png, 'base64')).jpeg({ quality: 92 }).toFile(`${out}/${name}.jpg`);
    if (job.driver) console.log(JSON.stringify(await page.evaluate(() => window.bones)));
    console.log(name, ((Date.now() - began) / 1000).toFixed(1) + 's');
  }
  writeFileSync(`${out}/screens.png`, Buffer.from(await page.evaluate(() => window.screens()), 'base64'));
} finally { await browser.close(); server.close(); }
process.exit(0);
