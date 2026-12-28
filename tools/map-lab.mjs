// The star map without the game.
//   node tools/map-lab.mjs <jobs.json> <out folder> [name,name]
// A job: { name, go: { system, body, dir, radii }, eval, mouse, wait, size: [w, h], lang }
// mouse: ['click', x, y], ['drag', x, y, to x, to y], ['wheel', x, y, dy, times]
import { mkdirSync, readFileSync } from 'node:fs';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const [file, out, only] = process.argv.slice(2), jobs = JSON.parse(readFileSync(file, 'utf8')).filter((j) => !only || only.split(',').some((o) => j.name.includes(o)));
mkdirSync(out, { recursive: true });
const { server, port } = await startServer(0), browser = await launchWebGPUHardwareBrowser();
const stop = setTimeout(() => { console.error('too long'); process.exit(3); }, 110000); stop.unref();
try {
  let page = null, lang = null;
  for (const job of jobs) {
    if (!page || (job.lang ?? 'zh-CN') !== lang) {
      await page?.close(); lang = job.lang ?? 'zh-CN'; page = await browser.newPage({ viewport: { width: 1600, height: 900 }, locale: lang });
      page.on('response', (r) => { if (r.status() >= 400 && !r.url().endsWith('favicon.ico')) console.log('HTTP', r.status(), r.url()); });
      page.on('pageerror', (e) => console.log('ERROR', String(e.stack || e).slice(0, 1200)));
      page.on('console', (m) => { if (!/favicon|404/.test(m.text()) && ['error', 'warning'].includes(m.type())) console.log(m.text().slice(0, 1500)); });
      await page.goto(`http://127.0.0.1:${port}/tools/map-lab.html`); await page.waitForFunction(() => window.ready, null, { timeout: 60000 });
    }
    const t = Date.now(), [width, height] = job.size ?? [1600, 900]; await page.setViewportSize({ width, height });
    const at = job.go ? await page.evaluate((go) => window.lab.go(go), job.go) : null, said = job.eval ? await page.evaluate((code) => (0, eval)(`(async () => { ${code} })()`), job.eval) : '';
    for (const [act, x, y, u, v] of job.mouse ?? []) {
      await page.mouse.move(x, y);
      if (act === 'click') await page.mouse.click(x, y);
      if (act === 'drag') { await page.mouse.down(); await page.mouse.move(u, v, { steps: 12 }); await page.mouse.up(); }
      if (act === 'wheel') for (let i = 0; i < (v ?? 1); i++) { await page.mouse.wheel(0, u); await page.waitForTimeout(60); }
      await page.waitForTimeout(500);
    }
    await page.waitForTimeout(job.wait ?? 900);
    await page.screenshot({ path: `${out}/${job.name}.png` }); console.log(job.name, ((Date.now() - t) / 1000).toFixed(1) + 's', JSON.stringify(at), said === undefined ? '' : JSON.stringify(said));
  }
} finally { await browser.close(); server.close(); }
process.exit(0);
