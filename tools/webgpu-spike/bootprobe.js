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
  if (t === 'info' && /Renderer:/.test(m.text())) note('INFO', m.text());
});
await page.goto(`http://127.0.0.1:${port}/?renderer=webgpu&nolock=1${extra}`);
const booted = await page.waitForFunction('window.NMS?.booted', null, { timeout: 90000 }).then(() => true).catch(() => false);
await page.waitForTimeout(4000);
await page.screenshot({ path: `${out}/boot-webgpu.png` });
console.log('booted:', booted);
for (const [k, n] of seen) console.log(`${String(n).padStart(4)}x ${k}`);
await browser.close();
server.close();
