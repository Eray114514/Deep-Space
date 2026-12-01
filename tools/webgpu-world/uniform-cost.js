// Measure synchronous CPU render submission and actual world-uniform queue writes.
// Pass a revision to interleave a second renderer from that revision at the same
// camera/LOD. Both use the current frame pipeline, game and material ports.
import { execFileSync } from 'node:child_process';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';
import { VIEWS } from './world-parity.js';

const reference = process.argv[2];
const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  if (reference) {
    await page.route('**/src/webgpu/world/reference-mesh.js', (route) => route.fulfill({
      contentType: 'application/javascript',
      body: execFileSync('git', ['show', reference + ':src/webgpu/world/wgsl-mesh.js'], { encoding: 'utf8' }),
    }));
  }
  await page.goto(`http://127.0.0.1:${port}/?renderer=webgpu&nolock=1&nohero=1&post=0`);
  await page.waitForFunction(() => window.NMS?.booted && NMS._pipeline.world, null, { timeout: 180000 });
  await page.evaluate(async (paired) => {
    const pipe = NMS._pipeline;
    const worlds = { current: pipe.world };
    if (paired) {
      const { WgslWorldRenderer } = await import('/src/webgpu/world/reference-mesh.js');
      worlds.reference = new WgslWorldRenderer(pipe.renderer);
    }
    const queue = pipe.world.device.queue;
    const write = queue.writeBuffer;
    let worldActive = false;
    let bytes = 0, material = 0;
    for (const world of Object.values(worlds)) {
      for (const method of ['beginFrame', 'updateLights', 'draw']) {
        const original = world[method];
        world[method] = function (...args) {
          worldActive = true;
          try { return original.apply(this, args); } finally { worldActive = false; }
        };
      }
    }
    queue.writeBuffer = function (buffer, offset, data, ...rest) {
      if (worldActive && buffer.usage & GPUBufferUsage.UNIFORM) {
        const size = rest[1] == null ? data.byteLength - (rest[0] || 0) * (data.BYTES_PER_ELEMENT || 1)
          : rest[1] * (data.BYTES_PER_ELEMENT || 1);
        bytes += size;
        // The frame, light and per-object buffers have explicit identities;
        // track group 2 through the public draw state on the original renderer.
        if (buffer.label === 'wgsl-world.material' || group2.has(buffer)) material += size;
      }
      return write.call(this, buffer, offset, data, ...rest);
    };
    const group2 = new WeakSet();
    for (const world of Object.values(worlds)) {
      const original = world.drawState;
      world.drawState = function (...args) {
        const entry = original.apply(this, args);
        if (entry.uniformBuffer) group2.add(entry.uniformBuffer);
        return entry;
      };
    }
    window.measureFrame = () => new Promise((resolve) => {
      // Intercept the NORMAL game draw, after the simulation has published
      // new uniforms. Render each version once at that exact simulation step.
      // Alternating which renderer submits first balances queue backpressure.
      const submit = pipe.submitFrame;
      const samples = [];
      let frame = 0;
      const timeout = setTimeout(() => {
        pipe.submitFrame = submit;
        resolve([]);
      }, 120000);
      pipe.submitFrame = function (work) {
        const order = Object.entries(worlds);
        if (frame % 2) order.reverse();
        let drew = false, options;
        const measure = ([renderer, world], draw) => {
          pipe.world = world;
          const previous = world.stats.drawn;
          bytes = 0; material = 0;
          const start = performance.now();
          const result = draw(options);
          const ms = performance.now() - start;
          if (frame >= 8) samples.push({ renderer, bytes, material, ms, draws: world.stats.drawn - previous });
          return result;
        };
        try {
          const result = submit.call(pipe, (draw) => work((opts) => {
            options = opts;
            drew = true;
            return measure(order[0], draw);
          }));
          if (drew) {
            if (order[1]) submit.call(pipe, (draw) => measure(order[1], draw));
            if (++frame === 48) {
              clearTimeout(timeout);
              pipe.submitFrame = submit;
              resolve(samples);
            }
          }
          return result;
        } finally {
          pipe.world = worlds.current;
        }
      };
    });
  }, Boolean(reference));
  for (const view of ['ground', 'lowflight', 'orbit']) {
    await page.evaluate(VIEWS[view]);
    await page.waitForTimeout(8000);
    const samples = await page.evaluate(() => window.measureFrame());
    if (!samples.length) throw new Error('No game render submissions at ' + view);
    for (const renderer of new Set(samples.map((s) => s.renderer))) {
      const rows = samples.filter((s) => s.renderer === renderer);
      const median = (key) => {
        const xs = rows.map((s) => s[key]).sort((a, b) => a - b);
        return (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2;
      };
      console.log(JSON.stringify({ view, renderer, samples: rows.length, draws: median('draws'),
        uniformBytes: median('bytes'), materialBytes: median('material'), cpuMs: +median('ms').toFixed(2) }));
    }
  }
} finally {
  await browser.close();
  server.close();
}
