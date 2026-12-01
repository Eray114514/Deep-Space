// Boot the game with ?renderer=webgpu on the hardware GPU and report how far it
// gets: page errors, console errors (deduplicated), boot flag, screenshot.
//   node tools/webgpu-spike/bootprobe.js [extra query]
import { mkdir } from 'node:fs/promises';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

const out = 'test-results/webgpu-spike';
await mkdir(out, { recursive: true });
const extra = process.argv[2] || '';
const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const seen = new Map();
const note = (kind, text) => {
  const key = `${kind} ${text.slice(0, 220)}`;
  seen.set(key, (seen.get(key) || 0) + 1);
};
page.on('pageerror', (e) => note('PAGEERROR', String(e.stack || e).split('\n').slice(0, 4).join(' | ')));
page.on('console', (m) => {
  const t = m.type();
  if (t === 'error' || t === 'warning') note(t.toUpperCase(), m.text());
  if (process.env.FULL && m.text().includes(process.env.FULL)) console.log('FULL:', m.text());
  if (t === 'info' && /Renderer:|WEBGPU-COMPILE|WEBGPU-RENDER|BADPIPE/.test(m.text())) note('INFO', m.text());
});
await page.addInitScript(() => {
  const sample = () => {
    if (window.NMS?.startupGates?.().loadingCleared) window.__loadingClearedMs = performance.now();
    else requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
  globalThis.__webgpuCompileDebug = true;
  const orig = GPUDevice.prototype.createRenderPipelineAsync;
  GPUDevice.prototype.createRenderPipelineAsync = function (d) {
    if (d.depthStencil && !d.depthStencil.format) {
      const frames = new Error().stack.split(String.fromCharCode(10)).slice(2, 30);
      console.info('BADPIPE', d.label, frames.map((l) => l.trim().replace(/https?:\/\/[^/]+\//, '')).join(' <- '));
    }
    return orig.call(this, d);
  };
});
await page.goto(`http://127.0.0.1:${port}/?renderer=webgpu&nolock=1${extra}`);
const t0 = Date.now();
let booted = false;
for (let i = 0; i < 40; i++) {
  await page.waitForTimeout(3000);
  const g = await page.evaluate(() => (window.NMS?.startupGates ? { booted: Boolean(NMS.booted), ...NMS.startupGates() } : null)).catch(() => null);
  if (!g) continue;
  const open = Object.entries(g).filter(([k, v]) => v === false || (k.endsWith('Pending') && v === true) || (k === 'pendingChunks' && v > 0)).map(([k, v]) => `${k}=${v}`);
  console.log(`+${((Date.now() - t0) / 1000).toFixed(0)}s`, open.join(' ') || 'all open');
  if (g.loadingCleared) { booted = g.booted; break; }
}
await page.waitForTimeout(4000);
await page.screenshot({ path: `${out}/boot-webgpu.png` });
console.log('booted:', booted);
console.log('navigation to loading cleared (ms):', await page.evaluate(() => window.__loadingClearedMs));
const gpu = await page.evaluate(() => window.NMS?._internals.renderer.backend?.isWebGPUBackend === true);
if (booted && gpu) {
  const inert = await page.evaluate(() => NMS.webgpuInert?.());
  await (await import('node:fs/promises')).writeFile(`${out}/webgpu-inert.json`, JSON.stringify(inert, null, 2));
  console.log('unmigrated materials:', Object.keys(inert?.materials || {}).length, ' inert pass paths:', Object.keys(inert?.passes || {}).length);
}
for (const [k, n] of seen) console.log(`${String(n).padStart(4)}x ${k}`);
if (!booted || !gpu || [...seen.keys()].some((k) => /^(?:ERROR|PAGEERROR)|BADPIPE|deadline passed|startup shader prewarm released/.test(k))) {
  process.exitCode = 1;
}
await browser.close();
server.close();
