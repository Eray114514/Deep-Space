// M1 host browser self-test runner.
// Run: node tools/webgpu-parity/m1-hosttest.js
import assert from 'node:assert/strict';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
if (!browser) {
  console.error('no system Chrome');
  server.close();
  process.exit(2);
}

try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  const pageErrors = [];
  page.on('pageerror', (e) => {
    pageErrors.push(String(e));
    console.error('PAGEERROR', String(e));
  });
  page.on('console', (m) => {
    if (m.type() === 'error') console.error('CONSOLE ERROR', m.text());
  });

  await page.goto(`http://127.0.0.1:${port}/tools/webgpu-parity/m1-host.html`);
  const result = await page.evaluate(() => window.m1Result);

  if (result.error) {
    throw new Error(result.error);
  }

  console.log('--- Weather input bindings and readback (via WgslPass) ---');
  console.table(result.cloudStats);
  console.log('--- 3D Mipmap Parity (GL generateMipmap vs WgslPass box mip) ---');
  console.table(result.mipStats);
  console.log('--- MRT + Depth Upload + 2D RT Mip ---');
  console.log({
    mrtMaxErr: result.mrtMaxErr,
    rtMipLevelCount: result.rtMipLevelCount,
    rtMipTopAvgR: result.rtMipTopAvgR,
    gpuErrors: result.gpuErrors,
  });

  assert.equal(pageErrors.length, 0, `page errors: ${pageErrors.join('; ')}`);
  assert.equal(result.gpuErrors.length, 0, `WebGPU uncaptured errors: ${result.gpuErrors.join('; ')}`);

  // Reject empty channels even when both backends produced zero.
  assert.deepEqual(result.cloudStats.map(s => s.name), ['coverage', 'lift', 'stratiform', 'noise']);
  for (const s of result.cloudStats) {
    assert.ok(s.refMax > 0.1, `${s.name}: empty reference`);
    assert.equal(s.nonFinite, 0, `${s.name}: nonFinite`);
    assert.ok(s.meanAbs < 1e-4 * Math.max(s.refMax, 1e-3), `${s.name}: meanAbs ${s.meanAbs}`);
    assert.ok(s.pctOver1e2 < 0.1, `${s.name}: pctOver1e2 ${s.pctOver1e2}`);
  }

  // 3D mipmap parity: check quantization match with GL
  for (const s of result.mipStats) {
    assert.equal(s.nonFinite, 0, `mip ${s.name}: nonFinite`);
    assert.ok(s.meanAbs < 1e-4, `mip ${s.name}: meanAbs ${s.meanAbs}`);
    assert.ok(s.pctOver1e2 < 0.1, `mip ${s.name}: pctOver1e2 ${s.pctOver1e2}`);
  }

  // MRT + depth DataTexture upload exactness
  assert.ok(result.mrtMaxErr < 1e-6, `mrtMaxErr ${result.mrtMaxErr}`);
  // 2D RenderTarget mipmap generation
  assert.equal(result.rtMipLevelCount, 5, 'expected 5 mip levels for 16x16 RT');
  assert.ok(Math.abs(result.rtMipTopAvgR - 0.5) < 1e-3, `rtMipTopAvgR ${result.rtMipTopAvgR}`);

  console.log('m1-hosttest: ALL PASSED');
} finally {
  await browser.close();
  server.close();
}
