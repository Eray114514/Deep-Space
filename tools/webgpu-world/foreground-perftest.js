// Compare the game's normal foreground with a single-sample control. Measure
// throughput without GPU queries first, then profile every eighth frame.
import { writeFile, mkdir } from 'node:fs/promises';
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

async function measurePasses() {
  const { nodePipeline: pipeline, renderer } = NMS._internals;
  const results = new Map();
  function record(label, ms) {
    if (!results.has(label)) results.set(label, []);
    results.get(label).push(ms);
  }
  if (!renderer.isWebGPURenderer) {
    pipeline.startProfiling({ every: 8, maxPending: 256, history: 160 });
    try {
      await new Promise(resolve => setTimeout(resolve, 6000));
      for (const row of pipeline.performanceSnapshot().records) {
        if (row.gpuMs != null) record(row.name, row.gpuMs);
      }
    } finally { pipeline.stopProfiling(); }
  } else {
    const device = renderer.backend.device;
    if (!device.features.has('timestamp-query')) throw Error('Timestamp queries unavailable');
    // Queue markers bracket all commands in the phase, including copies and
    // resolves. Resolve and map once per sampled frame outside those intervals.
    const restore = [], pending = [];
    let frame = null, sequence = 0;
    const mark = () => {
      const i = frame.next++;
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass({ timestampWrites: { querySet: frame.set, beginningOfPassWriteIndex: i } });
      pass.end();
      device.queue.submit([encoder.finish()]);
      return i;
    };
    const wrap = (object, method, label) => {
      if (!object?.[method]) return;
      const original = object[method];
      restore.push(() => { object[method] = original; });
      object[method] = function (...args) {
        if (!frame || frame.next + 2 > 252) return original.apply(this, args);
        const first = mark();
        try { return original.apply(this, args); }
        finally { frame.pairs.push([typeof label === 'function' ? label(args) : label, first, mark()]); }
      };
    };
    wrap(pipeline.foregroundPass, 'draw', 'foreground');
    wrap(pipeline.parkedInteriorPass, 'draw', 'parked');
    for (const name of ['atmosphere','gtao','cloud','blackHole','portal','warp','bloom','grade','smaa']) {
      wrap(pipeline.post?.[name], 'render', name);
    }
    wrap(pipeline.world, 'beginFrame', 'world shadows and lights');
    wrap(pipeline.world, 'draw', args => (args[4]?.clipDepth ? 'layer ' : 'world ') + args[3]);
    wrap(pipeline.world, 'primeMultisampleColor', 'foreground prime');
    wrap(renderer, 'copyTextureToTexture', args => args[0] === pipeline.foregroundPass.msaaTarget?.texture
      ? 'foreground copy back' : 'other texture copy');
    const submit = pipeline.submitFrame;
    pipeline.submitFrame = function (...args) {
      if (++sequence % 8) return submit.apply(this, args);
      const set = device.createQuerySet({ type: 'timestamp', count: 256 });
      frame = { set, next: 0, pairs: [] };
      const start = mark();
      try { return submit.apply(this, args); }
      finally {
        frame.pairs.push(['frame', start, mark()]);
        const { pairs, next } = frame;
        frame = null;
        const size = next * 8;
        const resolve = device.createBuffer({ size, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
        const read = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        const encoder = device.createCommandEncoder();
        encoder.resolveQuerySet(set, 0, next, resolve, 0);
        encoder.copyBufferToBuffer(resolve, 0, read, 0, size);
        device.queue.submit([encoder.finish()]);
        pending.push(read.mapAsync(GPUMapMode.READ).then(() => {
          const values = new BigUint64Array(read.getMappedRange());
          const totals = new Map();
          for (const [label, a, b] of pairs) {
            if (values[b] >= values[a]) totals.set(label, (totals.get(label) || 0) + Number(values[b] - values[a]) / 1e6);
          }
          for (const [label, ms] of totals) record(label, ms);
          read.unmap();
        }).finally(() => { read.destroy(); resolve.destroy(); set.destroy(); }));
      }
    };
    try { await new Promise(resolve => setTimeout(resolve, 6000)); }
    finally { pipeline.submitFrame = submit; for (const undo of restore) undo(); }
    await Promise.all(pending);
  }
  return Object.fromEntries([...results].map(([label, values]) => {
    values.sort((a, b) => a - b);
    return [label, { frames: values.length, medianMs: +values[Math.floor(values.length / 2)].toFixed(3) }];
  }));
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
