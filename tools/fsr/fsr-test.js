import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { launchWebGPUHardwareBrowser } from '../browser.js';
import { startServer } from '../server.js';
import { scenes } from './scenes.js';

const dir = process.env.FSR_RESULTS || 'test-results/fsr31', exportNative = process.argv.includes('--export-native');
await mkdir(dir + '/strips', { recursive: true });
if (exportNative) await mkdir(dir + '/reference', { recursive: true });
const browser = await launchWebGPUHardwareBrowser({ args: ['--enable-webgpu-developer-features'] });
assert.ok(browser, 'FSR requires a hardware WebGPU browser');
const { server, port } = await startServer(0);
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('http://127.0.0.1:' + port + '/tools/fsr/index.html');
  const adapter = await page.evaluate(async () => {
    window.bench = await import('./harness.js');
    window.ctx = await window.bench.setup();
    await window.bench.checkInputs(window.ctx);
    return window.ctx.adapter;
  });
  const result = { adapter, cases: [], timings: {} };
  console.log(adapter);
  for (const native of [true, false]) {
    const mode = native ? 'native' : 'quality';
    for (const scene of scenes) {
      const row = await page.evaluate(async args => window.bench.runScene(window.ctx, ...args), [scene, native, exportNative]);
      const { strip, exported, ...entry } = row;
      await writeFile(dir + '/strips/' + mode + '-' + scene + '.png', Buffer.from(strip, 'base64'));
      if (exportNative) await writeFile(dir + '/reference/' + mode + '-' + scene + '.wgpu',
        Buffer.concat(exported.map(s => Buffer.from(s, 'base64'))));
      result.cases.push(entry);
      console.log(mode, scene, entry.summary.map(m => m.rmseLast.toFixed(5)).join(' '));
      if (scene === 'cut') assert.equal(entry.cutResetMax, 0, 'reset must reproduce a fresh context');
    }
    result.timings[mode] = await page.evaluate(n => window.bench.timePasses(window.ctx, n), native);
    console.log(mode, result.timings[mode]);
  }
  await writeFile(dir + '/measurements.json', JSON.stringify(result, null, 2));
  assert.deepEqual(errors, []);
  for (const row of result.cases.filter(r => ['wire', 'glints', 'texture'].includes(r.scene))) {
    assert.ok(row.summary[2].rmseLast < row.summary[0].rmseLast, row.mode + ' ' + row.scene + ' convergence vs no AA');
    assert.ok(row.summary[2].flicker < row.summary[1].flicker * 0.8, row.mode + ' ' + row.scene + ' stability vs TAA');
  }
  for (const row of result.cases.filter(r => ['fast', 'disocclusion'].includes(r.scene))) {
    assert.ok(row.summary[2].trailEnergy < row.summary[1].trailEnergy * 0.5, row.mode + ' ' + row.scene + ' trail energy vs TAA');
  }
  for (const row of result.cases.filter(r => r.scene === 'edge')) {
    assert.ok(row.summary[3].sharpness > row.summary[2].sharpness, row.mode + ' RCAS edge response');
  }
  await page.evaluate(() => { window.ctx.fsr.dispose(); window.ctx.device.destroy(); });
  console.log('PASS: FSR 3.1.5 standalone');
} finally { await browser.close(); server.close(); }

