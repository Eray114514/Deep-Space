// Pictures of the race lab: node tools/ibex-race-lab.mjs <jobs.json> <out folder> [names]
// jobs: [{ name, t (seconds since they stood there), night, view | views, w, h, cols, cost }], in the order of t
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const [file, out, only] = process.argv.slice(2), query = process.env.WHERE ? `&${process.env.WHERE}` : '', jobs = JSON.parse(readFileSync(file, 'utf8')).filter((j) => !only || only.split(',').some((o) => j.name.includes(o))); mkdirSync(out, { recursive: true });
const { server, port } = await startServer(0), browser = await launchWebGPUHardwareBrowser(); setTimeout(() => { console.error('too long'); process.exit(3); }, 110000).unref();
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 400 } }); page.on('pageerror', (e) => console.log('ERROR', String(e.stack || e).slice(0, 1500))); page.on('console', (m) => { if (process.env.LOUD || (m.type() === 'error' || m.type() === 'warning') && !/favicon|404/.test(m.text())) console.log(m.text().slice(0, 1500)); });
  await page.goto(`http://127.0.0.1:${port}/tools/ibex-race-lab.html?hold${query}&lang=zh-CN`); await page.waitForFunction(() => window.ready, null, { timeout: 80000 }); console.log(JSON.stringify(await page.evaluate(() => lab.course)));
  for (const { name, t = 3, night = 0, view, w = 960, h = 600, again, cost, hud, say } of jobs) {
    if (hud) { await page.setViewportSize({ width: w, height: h }); await page.evaluate(({ t, night, view, w, h, say }) => { if (lab.t > t + .01) lab.begin(); lab.night(night); lab.until(t); lab.hud(w, h, view, say); }, { t, night, view, w, h, say }); await page.waitForTimeout(420); await page.screenshot({ path: `${out}/${name}.jpg`, quality: 92 }); console.log(name); continue; }
    const [picture, bad, ms] = await page.evaluate(async ({ t, night, view, w, h, again, cost }) => { if (again || lab.t > t + .01) lab.begin(); lab.night(night); lab.until(t); const p = await lab.shot(w, h, view); return [p, [...new Set(lab.bad)].slice(0, 2), cost ? await lab.cost(2560, 1440, view) : null]; }, { t, night, view, w, h, again, cost });
    writeFileSync(`${out}/${name}.jpg`, Buffer.from(picture, 'base64')); for (const b of bad) console.log('GPU', b.slice(0, 1200)); console.log(name, ms ? `with ${ms.on.map((v) => v.toFixed(2))} ms, without ${ms.off.map((v) => v.toFixed(2))} ms (whole, cpu)` : ''); if (bad.length) break;
  }
} finally { await browser.close(); server.close(); }
process.exit(0);
