// SMAA stage parity: the same post-OutputPass input through three's WebGL
// SMAAPass (game tuning) and the WGSL port from the WebGPU post chain.
// Compares edges, blend weights and the final blend per fixture.
// Run: node tools/webgpu-post/smaa-paritytest.js
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';
import { allChannelsPass } from '../webgpu-parity/parity-common.js';

const browser = await launchWebGPUHardwareBrowser();
assert.ok(browser, 'SMAA parity requires a system WebGPU browser');
const { server, port } = await startServer(0);
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${port}/tools/webgpu-post/smaa-parity.html`);
  const cases = await page.evaluate(async () => (await import('./smaa-parity.js')).run());
  const results = [];
  for (const { name, size, changed, input, stages } of cases) {
    const dir = `test-results/webgpu-parity/reports/smaa/${name}`;
    await mkdir(dir, { recursive: true });
    await writeFile(`${dir}/input.png`, Buffer.from(input, 'base64'));
    for (const { stage, stats, pixelsOver1e2, nonZero, diff, webgl, webgpu, details } of stages) {
      await writeFile(`${dir}/${stage}-diff.png`, Buffer.from(diff, 'base64'));
      await writeFile(`${dir}/${stage}-webgl.png`, Buffer.from(webgl, 'base64'));
      await writeFile(`${dir}/${stage}-webgpu.png`, Buffer.from(webgpu, 'base64'));
      const pass = allChannelsPass(stats);
      results.push({
        fixture: name, stage, size,
        maxAbs: Math.max(...stats.map((s) => s.maxAbs)),
        meanAbs: Math.max(...stats.map((s) => s.meanAbs)),
        pctOver1e2: Math.max(...stats.map((s) => s.pctOver1e2)),
        pixelsOver1e2,
        nonFinite: stats.reduce((n, s) => n + s.nonFinite, 0),
        refNonZeroRG: nonZero,
        pass,
      });
      if (!pass || process.argv.includes('--details')) {
        console.table(stats);
        if (details?.length) console.log(`${name}.${stage} worst pixels:`, JSON.stringify(details, null, 1));
      }
    }
    assert.ok(changed, `${name}: SMAA left the image unchanged`);
    assert.ok(stages[0].nonZero > 0 && stages[1].nonZero > 0, `${name}: reference found no edges/weights`);
  }
  console.table(results);
  assert.deepEqual(errors, []);
  assert.ok(results.every((row) => row.pass), 'SMAA failed post-pass float thresholds; inspect test-results/webgpu-parity/reports/smaa/');
  console.log('smaa-paritytest: ALL STAGES PASSED');
} finally {
  await browser.close();
  server.close();
}
