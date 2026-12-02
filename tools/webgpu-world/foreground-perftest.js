// Compare the game's normal foreground with a single-sample control. Measure
// throughput without GPU queries first, then profile every eighth frame.
import { writeFile, mkdir } from 'node:fs/promises';
import { measurePasses } from './pass-timings.js';
import { startServer } from '../server.js';
import { launchHardwareBrowser, launchWebGPUHardwareBrowser, resolveSystemChromePath } from '../browser.js';

function enableTimestamps() {
  if (!globalThis.GPUAdapter) return;
  const request = GPUAdapter.prototype.requestDevice;
  GPUAdapter.prototype.requestDevice = function (descriptor = {}) {
    if (this.features.has('timestamp-query')) {
      const features = new Set(descriptor.requiredFeatures);
      features.add('timestamp-query');
      descriptor = { ...descriptor, requiredFeatures: [...features] };
    }
    return request.call(this, descriptor);
  };
}

async function sampleThroughput() {
  const times = [];
  const start = performance.now();
  let last = await new Promise(requestAnimationFrame);
  while (performance.now() - start < 6000) {
    const next = await new Promise(requestAnimationFrame);
    times.push(next - last);
    last = next;
  }
  times.sort((a, b) => a - b);
  return { fps: NMS.stats().averageFps, raf: 1000 * times.length / times.reduce((a, b) => a + b, 0),
    p50: times[Math.floor(times.length * 0.5)], p95: times[Math.floor(times.length * 0.95)] };
}

const { server, port } = await startServer(0);
const rows = [];
try {
  for (const backend of ['webgl', 'webgpu']) {
    const options = { headless: true, args: ['--disable-gpu-vsync', '--disable-frame-rate-limit', '--enable-webgpu-developer-features'] };
    const browser = backend === 'webgpu' ? await launchWebGPUHardwareBrowser(options)
      : await launchHardwareBrowser({ ...options, executablePath: resolveSystemChromePath() });
    try {
      const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      await page.addInitScript(enableTimestamps);
      await page.goto(`http://127.0.0.1:${port}/?renderer=${backend}&quality=high&nohero=1&nolock=1`);
      await page.waitForFunction('window.NMS?.booted', null, { timeout: 240000 });
      const actual = await page.evaluate(() => NMS._internals.renderer.isWebGPURenderer ? 'webgpu' : 'webgl');
      if (actual !== backend) throw Error('Backend fallback to ' + actual);
      const normal = await page.evaluate(() => {
        NMS.setAdaptiveQualityLocked(true);
        NMS.resetAdaptiveQuality();
        NMS.setTimeFrozen(true);
        return NMS._internals.nodePipeline.foregroundPass.msaaSamples;
      });
      for (const pose of ['start', 'orbit2']) {
        if (pose === 'orbit2') {
          await page.evaluate(() => {
            const target = NMS.planets().find(p => p.i && p.landable && !p.isMoon);
            NMS.teleport(target.i, 1.4);
          });
          await page.waitForTimeout(15000);
        }
        // Repeat the normal setting to expose power-state and streaming drift.
        for (const samples of [normal, 1, normal]) {
          await page.evaluate(n => { NMS._internals.nodePipeline.foregroundPass.msaaSamples = n; }, samples);
          await page.waitForTimeout(6000);
          const timing = await page.evaluate(sampleThroughput);
          const passes = await page.evaluate(measurePasses);
          const active = await page.evaluate(() => {
            const pass = NMS._internals.nodePipeline.foregroundPass;
            return { enabled: pass.enabled, clearDepth: pass.clearDepth, layers: [...pass.layers] };
          });
          if (!Object.keys(passes).some(key => /foreground/i.test(key))) throw Error('No foreground timing samples');
          const row = { backend, pose, samples, active, timing, passes };
          rows.push(row);
          console.log(JSON.stringify(row));
        }
      }
      if (errors.length) throw Error([...new Set(errors)].join('\n'));
    } finally { await browser.close(); }
  }
} finally { server.close(); }
await mkdir('test-results/perf', { recursive: true });
await writeFile('test-results/perf/foreground-passes.json', JSON.stringify(rows, null, 2));
