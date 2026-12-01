import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';
import { allChannelsPass } from '../webgpu-parity/parity-common.js';

const browser = await launchWebGPUHardwareBrowser();
assert.ok(browser, 'Bloom parity requires a system WebGPU browser');
const { server, port } = await startServer(0);
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${port}/tools/webgpu-post/bloom-parity.html`);
  const cases = await page.evaluate(async () => (await import('./bloom-parity.js')).run());
  const results = [];
  for (const { name, stages } of cases) {
    const dir = 'test-results/webgpu-parity/reports/bloom/' + name;
    await mkdir(dir, { recursive: true });
    for (const { stage, width, height, stats, diff } of stages) {
      await writeFile(`${dir}/${stage}-diff.png`, Buffer.from(diff, 'base64'));
      results.push({ fixture: name, stage, size: `${width}x${height}`,
        maxAbs: Math.max(...stats.map(s => s.maxAbs)), meanAbs: Math.max(...stats.map(s => s.meanAbs)),
        pctOver1e2: Math.max(...stats.map(s => s.pctOver1e2)), pass: allChannelsPass(stats) });
      if (!allChannelsPass(stats)) console.table(stats);
    }
  }
  console.table(results);
  assert.deepEqual(errors, []);
  assert.ok(results.every(row => row.pass), 'Bloom failed post-pass float thresholds');
  console.log('bloom-paritytest: ALL STAGES PASSED');
} finally {
  await browser.close();
  server.close();
}
