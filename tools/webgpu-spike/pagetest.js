// Open a spike page on the hardware GPU, wait for window[resultKey], screenshot.
//   node tools/webgpu-spike/pagetest.js skeleton skeletonResult
import { mkdir } from 'node:fs/promises';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

const [name = 'skeleton', key = 'skeletonResult', waitMs = '1500'] = process.argv.slice(2);
const out = 'test-results/webgpu-spike';
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser({ args: ['--disable-gpu-vsync', '--disable-frame-rate-limit'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => { errors.push(String(e)); console.error('PAGEERROR', String(e).split('\n').slice(0, 3).join(' | ')); });
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.error(m.type().toUpperCase(), m.text().slice(0, 400)); });
await page.goto(`http://127.0.0.1:${port}/tools/webgpu-spike/${name}.html${process.argv[5] || ''}`);
await page.waitForFunction((k) => window[k], key, { timeout: 180000 });
await page.waitForTimeout(+waitMs);
const result = await page.evaluate(async (k) => await window[k], key);
await page.screenshot({ path: `${out}/${name}.png` });
console.log(JSON.stringify(result, null, 2));
console.log('errors', errors.length);
await browser.close();
server.close();
