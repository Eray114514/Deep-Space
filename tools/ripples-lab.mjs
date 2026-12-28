// Pictures of src/webgpu/world/water-ripples.js by itself, without the game.
//   node tools/ripples-lab.mjs <out.jpg> <columns> <tile width> scene[:view[:seconds]] ...
// Scenes are listed in ripples-lab.page.js; views: three, top, eye.
import { writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const [out, cols, tile, ...list] = process.argv.slice(2);
const { server, port } = await startServer(0), browser = await launchWebGPUHardwareBrowser();
setTimeout(() => { console.error('too long'); process.exit(3); }, 110000).unref();
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
  page.on('pageerror', (e) => console.log('ERROR', String(e.stack || e).slice(0, 1500)));
  page.on('console', (m) => { if (/error|warning/.test(m.type()) && !/favicon/.test(m.text())) console.log(m.text().slice(0, 1200)); });
  page.on('response', (r) => { if (r.status() >= 400) console.log(r.status(), r.url()); });
  await page.goto(`http://127.0.0.1:${port}/tools/ripples-lab.html`);
  await page.waitForFunction(() => window.ready, null, { timeout: 20000 });
  const w = Number(tile), h = Math.round(w * 9 / 16), n = Number(cols), tiles = [];
  for (const [i, s] of list.entries()) {
    const [scene, view = 'three', t] = s.split(':'), { png, bad, took } = await page.evaluate((j) => window.shoot(j), { scene, view, t: Number(t) || 0, w, h });
    for (const b of bad.slice(0, 3)) console.log('GPU', b.slice(0, 1200));
    console.log(s, took.toFixed(2) + ' ms a step');
    tiles.push({ input: Buffer.from(png, 'base64'), left: (i % n) * w, top: Math.floor(i / n) * h });
  }
  writeFileSync(out, await sharp({ create: { width: w * Math.min(n, list.length), height: h * Math.ceil(list.length / n), channels: 3, background: '#000' } }).composite(tiles).jpeg({ quality: 92 }).toBuffer());
} catch (e) { console.log(String(e.message).slice(0, 600)); } finally { await browser.close(); server.close(); }
process.exit(0);
