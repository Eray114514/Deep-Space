// WebGPU migration spike: run the cloud-field parity page on the hardware GPU
// and report WebGL 2 vs WebGPU differences.  node tools/webgpu-spike/paritytest.js
import { mkdir, writeFile } from 'node:fs/promises';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

const out = 'test-results/webgpu-spike';
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
if (!browser) { console.error('no system Chrome'); process.exit(2); }
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on('pageerror', (e) => console.error('PAGEERROR', String(e).split('\n')[0]));
await page.goto(`http://127.0.0.1:${port}/tools/webgpu-spike/parity.html`);
const result = await page.evaluate(() => window.parityResult);
if (result.error) { console.error(result.error); process.exitCode = 1; }
else {
  for (const [k, v] of Object.entries(result.images)) await writeFile(`${out}/parity-${k}.png`, Buffer.from(v.split(',')[1], 'base64'));
  console.log('WebGL :', result.glRenderer);
  console.log('WebGPU:', result.gpuRenderer);
  console.table(result.stats);
}
await browser.close();
server.close();
