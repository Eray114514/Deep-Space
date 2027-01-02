// Pictures of HALCYON's drives in the game's renderer, without the game.
//   node tools/exhaust-lab.mjs <out.jpg> <columns> <tile width> [view:state[:seconds[:env]] ...]
//   node tools/exhaust-lab.mjs <out.jpg> 1 1500 lip:cruise:3:air
//   node tools/exhaust-lab.mjs cost [view:state ...]
// SHIPASSETS=some/dir (under the project) tries a ship that is not installed yet.
// Views, states and environments are listed in exhaust-lab.page.js.  A state is
// flown from cold (or from the state before a `>`): `off>cruise` at 0.3 s is an
// engine three tenths into its start.
import { writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const [out, cols, tile, ...list] = process.argv.slice(2);
const { server, port } = await startServer(0), browser = await launchWebGPUHardwareBrowser();
setTimeout(() => { console.error('too long'); process.exit(3); }, 75000).unref();
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
  page.on('pageerror', (e) => console.log('ERROR', String(e.stack || e).slice(0, 1500)));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) console.log(m.text().slice(0, 900)); });
  await page.goto(`http://127.0.0.1:${port}/tools/exhaust-lab.html${process.env.SHIPASSETS ? `?shipassets=/${process.env.SHIPASSETS}/` : ''}`);
  await page.waitForFunction(() => window.ready, null, { timeout: 60000 });
  const read = (s) => { const [view, state, t = '3', env = 'vacuum'] = s.split(':'); return { view, state, t: Number(t), env }; };
  if (out === 'cost') console.log(await page.evaluate((l) => window.cost(l), [cols, tile, ...list].filter(Boolean).map(read)));
  else {
    const w = Number(tile), h = Math.round(w * 9 / 16), n = Number(cols), tiles = [];
    for (const [i, s] of list.entries()) {
      const { png, bad } = await page.evaluate((j) => window.shoot(j), { ...read(s), w, h });
      for (const b of bad) console.log('GPU', b.slice(0, 1500));
      const label = Buffer.from(`<svg width="${w}" height="26"><text x="8" y="19" font-family="sans-serif" font-size="15" fill="#fff" stroke="#000" stroke-width=".4">${s.replace('>', '→')}</text></svg>`);
      tiles.push({ input: await sharp(Buffer.from(png, 'base64')).composite([{ input: label, left: 0, top: 0 }]).png().toBuffer(), left: (i % n) * w, top: Math.floor(i / n) * h });
    }
    const sheet = sharp({ create: { width: w * Math.min(n, list.length), height: h * Math.ceil(list.length / n), channels: 3, background: '#000' } });
    writeFileSync(out, await sheet.composite(tiles).jpeg({ quality: 92 }).toBuffer());
    console.log('drew', out);
  }
} catch (e) { console.log(String(e.message).slice(0, 600)); } finally { await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 4000))]); server.close(); }   // (a closing browser may hang)
process.exit(0);
