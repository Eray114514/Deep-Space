// WebGL vs WebGPU frame benchmark on the real GPU (not part of npm test).
//   node tools/perf-webgpu-bench.js [--backend=webgl|webgpu|both] [--poses=a,b]
//     [--warm=6000] [--sample=6000] [--trace=15000] [--headed] [--vsync]
//     [--width=1600] [--height=900] [--extra=&query] [--shots=directory]
//     [--sustained] also measure throughput without GPU timestamp readbacks,
//     after destination publication in the warp pose, then time both backends
//     every eighth frame outside the throughput interval.
//     [--profile-cpu] record a separate V8 sampling window after timing.
//     [--plant-scissor] retain plant vertex processing with 1px camera coverage.
//     [--pair-refresh] alternate reusing an elapsed refresh and waiting for the next RAF.
//     [--pair-crowns] compare tree coverage prepass on/off on the same settled pose.
//     [--pair-crowns=shade] keep coverage and compare writable vs equal depth.
//     [--verify-crowns] compare equal and writable crown shading pixel for pixel after timing.
//     [--plant-groups] measure the cost of each tier by omitting its camera draws.
//     [--probe-plants] omit only plant camera draws, bracketed by full draws.
//     [--pair-shadow-inputs] compare full and depth-only vertex inputs on a settled WebGPU pose.
//     [--home-forest] append a closed wood on the home planet.
//     --poses=meadow,short --home-forest --profile-vegetation --settle-ground
//     measures the tall meadow, cropped grass and woodland on foot.
//     [--settle-ground] finish terrain and water streaming before both windows.
//     [--pair-indirect] follow each WebGPU ground pose with off/default/default/off
//     lighting windows in the same page, with the terrain and water LODs pinned.
// Same poses on both backends, adaptive quality locked at stage 0 and the
// clock frozen. Per pose it records:
//   - frame interval and wall time in main-thread rAF callbacks (includes stalls),
//   - an exclusive-time breakdown of the render path (world phases, three's
//     render, foreground, each post pass; composer passes on WebGL),
//   - GPU time: WebGPU timestamp queries in a separate window (sum of pass
//     durations per frame); WebGL the game's own timer-query EMA,
//   - API traffic per frame in a separate counting window: draws, pipelines,
//     bind groups, buffer/uniform bytes (WebGPU) or GL calls (WebGL),
//   - for `orbit2` / `warp`, terrain chunk progress for --trace ms after a
//     teleport to another body (or 2x --trace ms after warping to the nearest
//     star; rows marked W are still inside the warp).
// Results: test-results/perf/webgpu-bench-<stamp>.json and a printed table.
// Vsync and the frame-rate cap are disabled so the interval is throughput.
// fps is the game's presented-frame counter. The per-label GPU split is only
// indicative (a pass timestamp can include the previous pass's tail); trust
// the per-frame span and A/B toggles. Laptop dGPUs may sit in a low power
// state under this load: check `nvidia-smi -q -d PERFORMANCE` before
// reading GPU-bound poses as absolute numbers.
import { mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { execSync } from 'node:child_process';
import { measurePasses } from './webgpu-world/pass-timings.js';
import { verifyCrownDepth } from './webgpu-world/verify-crown-depth.js';
import { startServer } from './server.js';
import { launchHardwareBrowser, launchWebGPUHardwareBrowser, resolveSystemChromePath } from './browser.js';

const argv = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, ...v] = a.replace(/^--/, '').split('=');
  return [k, v.length ? v.join('=') : true];
}));
const backends = argv.backend && argv.backend !== 'both' ? [argv.backend] : ['webgpu'];
const WARM = Number(argv.warm) || 6000;
const SAMPLE = Number(argv.sample) || 6000;
const TRACE = Number(argv.trace) || 15000;
const WIDTH = Number(argv.width) || 1600;
const HEIGHT = Number(argv.height) || 900;
// Freeze the clock before boot. Freezing after shader warmup alone made
// the same requested solar altitude select different days and azimuths.
const extra = argv.extra || '';
const query = new URLSearchParams(extra);
const EXTRA = extra + (query.has('time') ? '' : '&time=0') + (query.has('freeze') ? '' : '&freeze=1');
const quality = argv.quality || 'high';

// Each pose: a setup expression evaluated in the page (null = boot view).
const POSES = {
  start: null,
  meadow: `NMS.land(0, 0, 'meadow'); NMS.setSunAltitude(0, 38)`,
  'forest-sunset': `NMS.land(2, 0, 'sunset')`,
  underwater: `NMS.dive(0)`,
  orbit2: 'trace',
  warp: 'warp',
};
const poses = argv.poses ? String(argv.poses).split(',') : Object.keys(POSES);
// The scenic meadow search follows daylight and may even pick a forest
// after another pose. Keep its original behaviour outside vegetation runs.
if (argv['profile-vegetation']) {
  POSES.meadow = `NMS.landAt(0, [0.7110618195911113, -0.16472108522397114, 0.6835627643475142], [0, 0, -1]);
    NMS.setLocalSunAltitude(0, 38)`;
}
// Fix facing as well as position. Otherwise landAt faces perpendicular to
// the sun left by the preceding pose, which changes the visible tree count.
POSES.short = `NMS.landAt(0, [0.7111639051763997, -0.16372881189175806, 0.6836949437656872], [0, 0, -1]);
  NMS.setLocalSunAltitude(0, 48)`;
// The old clip coordinate now has only horizon trees. Use the same wood
// as gpu-vegetation-groundtest.js and verify that it still contains trees.
POSES['home-forest'] = `NMS.landAt(0, [0.598365, 0.488171, 0.635333], [0, 0, -1]);
  NMS.setLocalSunAltitude(0, 55)`;
if (argv['home-forest'] && !poses.includes('home-forest')) poses.push('home-forest');

function gpuBusy() {
  try {
    const out = execSync('nvidia-smi --query-gpu=utilization.gpu --format=csv,noheader,nounits', { encoding: 'utf8' });
    return Number(out.trim().split('\n')[0]);
  } catch { return null; }
}

/* ----------------------------------------------------------- page side */

// Installed before any page script. Everything lives on window.__bench.
function pageInstrumentation() {
  const B = window.__bench = {
    frames: [], cpu: 0, frameTs: -1, sections: null, gpuFrames: new Map(), frameId: 0,
    counting: false, counts: {}, gpu: { enabled: false },
  };
  // Group RAF callbacks by timestamp. Keep fence continuations separate
  // even when a low-resolution clock gives both the same timestamp.
  const raf = window.requestAnimationFrame.bind(window);
  B.presentation = () => window.NMS?._internals?.nodePipeline?.framePacer?.submitted ?? window.NMS?.frame?.();
  const flush = () => {
    if (B.frameTs < 0) return;
    const serial = B.presentation();
    const presented = serial == null || serial !== B.lastSerial;
    B.lastSerial = serial;
    if (presented && B.terrain && window.NMS?.booted) {
      const t = NMS.sceneBuildState().records.find(r => r.name === 'terrain');
      B.terrain.push([B.end,B.cpu,t?.elapsedMs ?? 0,t?.grantMs ?? 0]);
    }
    if (presented && B.calls) {
      const { render } = NMS._internals.renderer.info;
      B.calls.push(render.drawCalls ?? render.calls);
    }
    B.frames.push({ ts: B.frameTs, resumed: B.resumed, start: B.start, end: B.end, cpu: B.cpu, id: B.frameId, s: B.sections, presented });
    if (B.frames.length > 30000) B.frames.splice(0, 10000);
  };
  B.invoke = (cb, ts, resumed = false) => {
    if (ts !== B.frameTs || resumed !== B.resumed) {
      flush();
      B.frameTs = ts; B.cpu = 0; B.frameId++; B.sections = null;
      B.start = performance.now();
      B.resumed = resumed;
    }
    const t0 = performance.now();
    try { cb(ts); } finally { B.end = performance.now(); B.cpu += B.end - t0; }
  };
  window.requestAnimationFrame = cb => raf(ts => B.invoke(cb, ts));

  // Exclusive-time section timers (installed later on live objects).
  const stack = [];
  const counters = [];
  B.setThroughputMode = enabled => {
    B.throughput = enabled;
    for (const { proto, name, original, wrapped } of counters) {
      if (proto[name] === (enabled ? wrapped : original)) proto[name] = enabled ? original : wrapped;
    }
  };
  B.wrap = (obj, name, label) => {
    const fn = obj?.[name];
    if (typeof fn !== 'function' || fn.__benchWrapped) return false;
    const wrapped = function (...args) {
      if (B.throughput) return fn.apply(this, args);
      const l = typeof label === 'function' ? label(args) : label;
      const frame = { child: 0 };
      stack.push(frame);
      const t0 = performance.now();
      try { return fn.apply(this, args); } finally {
        const dt = performance.now() - t0;
        stack.pop();
        if (stack.length) stack[stack.length - 1].child += dt;
        const s = B.sections ||= {};
        s[l] = (s[l] || 0) + dt - frame.child;
        if (!stack.length) s['@total'] = (s['@total'] || 0) + dt;
      }
    };
    wrapped.__benchWrapped = true;
    obj[name] = wrapped;
    return true;
  };

  const count = (key, n = 1) => { if (B.counting) B.counts[key] = (B.counts[key] || 0) + n; };
  const hook = (proto, name, key, extra) => {
    const fn = proto?.[name];
    if (typeof fn !== 'function') return;
    const wrapped = function (...args) {
      if (B.counting) { count(key); if (extra) extra(args, this); }
      return fn.apply(this, args);
    };
    proto[name] = wrapped;
    counters.push({ proto, name, original: fn, wrapped });
  };

  /* ---- WebGPU: counters and injected timestamp queries */
  if (globalThis.GPUAdapter) {
    const requestDevice = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice = function (desc = {}) {
      if (this.features.has('timestamp-query')) {
        const req = new Set(desc.requiredFeatures || []);
        req.add('timestamp-query');
        desc = { ...desc, requiredFeatures: [...req] };
      }
      return requestDevice.call(this, desc).then((device) => {
        if (device.features.has('timestamp-query')) {
          B.gpu.device = device;
          B.gpu.querySet = device.createQuerySet({ type: 'timestamp', count: 4096 });
          B.gpu.next = 0;
          B.gpu.pool = [];
        }
        return device;
      });
    };
    const D = GPUDevice.prototype;
    hook(D, 'createBindGroup', 'createBindGroup');
    hook(D, 'createRenderPipeline', 'createRenderPipeline');
    hook(D, 'createRenderPipelineAsync', 'createRenderPipelineAsync');
    hook(D, 'createComputePipeline', 'createComputePipeline');
    hook(D, 'createShaderModule', 'createShaderModule');
    hook(D, 'createBuffer', 'createBuffer', (a) => count('createBufferBytes', a[0]?.size || 0));
    hook(D, 'createTexture', 'createTexture');
    hook(D, 'createSampler', 'createSampler');
    hook(D, 'createBindGroupLayout', 'createBindGroupLayout');
    hook(D, 'createCommandEncoder', 'createCommandEncoder');
    const Q = GPUQueue.prototype;
    hook(Q, 'writeBuffer', 'writeBuffer', (a) => {
      const data = a[2];
      const bytes = a[4] !== undefined ? a[4] * (data.BYTES_PER_ELEMENT || 1) : (data.byteLength - (a[3] || 0) * (data.BYTES_PER_ELEMENT || 1));
      count('writeBufferBytes', bytes);
    });
    hook(Q, 'writeTexture', 'writeTexture');
    hook(Q, 'copyExternalImageToTexture', 'copyExternalImageToTexture');
    const P = GPURenderPassEncoder.prototype;
    hook(P, 'draw', 'draw');
    hook(P, 'drawIndexed', 'drawIndexed');
    hook(P, 'drawIndirect', 'drawIndirect');
    hook(P, 'drawIndexedIndirect', 'drawIndexedIndirect');
    hook(P, 'setPipeline', 'setPipeline');
    hook(P, 'setBindGroup', 'setBindGroup');
    hook(P, 'setVertexBuffer', 'setVertexBuffer');
    hook(P, 'executeBundles', 'executeBundles');
    hook(GPUComputePassEncoder.prototype, 'dispatchWorkgroups', 'dispatch');

    // GPU time: every pass without its own timestampWrites gets a pair.
    // Indices travel encoder -> command buffer -> submit; after each submit
    // they are resolved into a mappable buffer and summed into that frame.
    const E = GPUCommandEncoder.prototype;
    const begin = (name) => {
      const fn = E[name];
      E[name] = function (desc = {}) {
        const g = B.gpu;
        if (g.enabled && g.querySet && !desc.timestampWrites && g.next + 2 <= 4096) {
          const i = g.next; g.next += 2;
          desc = { ...desc, timestampWrites: { querySet: g.querySet, beginningOfPassWriteIndex: i, endOfPassWriteIndex: i + 1 } };
          (this.__q ||= []).push(i);
          (g.labels ||= [])[i] = desc.label || this.label || name;
        }
        return fn.call(this, desc);
      };
    };
    begin('beginRenderPass');
    begin('beginComputePass');
    const finish = E.finish;
    E.finish = function (...a) {
      const cb = finish.apply(this, a);
      if (this.__q) cb.__q = this.__q;
      return cb;
    };
    const submit = Q.submit;
    Q.submit = function (buffers) {
      if (B.counting) count('submit');
      const r = submit.call(this, buffers);
      const g = B.gpu;
      if (!g.enabled || !g.querySet) return r;
      const indices = [];
      for (const cb of buffers) if (cb.__q) indices.push(...cb.__q);
      if (!indices.length) return r;
      const lo = Math.min(...indices), hi = Math.max(...indices) + 2;
      const size = 4096 * 8;
      const resolve = g.resolve ||= g.device.createBuffer({ size, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
      const read = g.pool.pop() || g.device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      const enc = g.device.createCommandEncoder();
      enc.resolveQuerySet(g.querySet, lo, hi - lo, resolve, 0);
      enc.copyBufferToBuffer(resolve, 0, read, 0, (hi - lo) * 8);
      submit.call(this, [enc.finish()]);
      const frame = B.frameId;
      const labels = indices.map(i => String(g.labels[i] || '?').replace(/[0-9]+/g, '#'));
      const sample = read.mapAsync(GPUMapMode.READ, 0, (hi - lo) * 8).then(() => {
        const t = new BigUint64Array(read.getMappedRange(0, (hi - lo) * 8));
        let sum = 0, first = Infinity, last = 0;
        const byLabel = {};
        for (const [j, i] of indices.entries()) {
          const a = Number(t[i - lo]), b = Number(t[i + 1 - lo]);
          if (b > a && a > 0) {
            sum += b - a; first = Math.min(first, a); last = Math.max(last, b);
            const l = labels[j];
            byLabel[l] = (byLabel[l] || 0) + (b - a) / 1e6;
          }
        }
        read.unmap();
        g.pool.push(read);
        const f = B.gpuFrames.get(frame) || { sum: 0, first: Infinity, last: 0, passes: 0 };
        for (const [l, v] of Object.entries(byLabel)) (f.labels ||= {})[l] = ((f.labels ||= {})[l] || 0) + v;
        f.sum += sum / 1e6; f.first = Math.min(f.first, first); f.last = Math.max(f.last, last); f.passes += indices.length;
        B.gpuFrames.set(frame, f);
      }).catch(error => { read.destroy(); g.readError = String(error); });
      g.reads.push(sample);
      // Copies into separate readback buffers are ordered on the same queue.
      if (g.next > 3000) g.next = 0;
      return r;
    };
  }

  /* ---- WebGL counters */
  if (globalThis.WebGL2RenderingContext) {
    const G = WebGL2RenderingContext.prototype;
    for (const n of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'drawRangeElements']) hook(G, n, 'draw');
    hook(G, 'useProgram', 'useProgram');
    hook(G, 'bindFramebuffer', 'bindFramebuffer');
    hook(G, 'bindTexture', 'bindTexture');
    hook(G, 'bindVertexArray', 'bindVertexArray');
    hook(G, 'compileShader', 'compileShader');
    hook(G, 'linkProgram', 'linkProgram');
    hook(G, 'bufferData', 'bufferData', (a) => count('bufferBytes', a[1]?.byteLength || (typeof a[1] === 'number' ? a[1] : 0)));
    hook(G, 'bufferSubData', 'bufferSubData', (a) => count('bufferBytes', a[2]?.byteLength || 0));
    hook(G, 'texImage2D', 'texImage');
    hook(G, 'texSubImage2D', 'texImage');
    for (const n of Object.getOwnPropertyNames(G)) {
      if (!/^uniform(Matrix)?[1-4]/.test(n)) continue;
      const vector = n.endsWith('v');
      const scalars = Number(n.match(/[1-4]/)[0]) * (n.includes('Matrix') ? Number(n.match(/[1-4](?=f)/)?.[0] || n.match(/[1-4]/)[0]) : 1);
      hook(G, n, 'uniformCalls', (a) => count('uniformBytes', vector ? (a[a.length - 1]?.length || 0) * 4 : scalars * 4));
    }
  }
}

// After boot: section timers on the live render path.
async function installSections(vegetation = false) {
  const B = window.__bench;
  const { renderer, nodePipeline: P, scene } = NMS._internals;
  // Time the fence callback and the next RAF separately. A delayed JS
  // promise includes browser dispatch time, not just device execution.
  const pacer = P.framePacer;
  if (pacer && !B.pacerSamples) {
    const samples = B.pacerSamples = [];
    const submit = pacer.submittedFrame, wake = pacer.wake, resume = pacer.resume;
    // A fence can release a refresh that has already happened. Track
    // this CPU slice without counting it as another display callback.
    if (resume) pacer.resume = callback => resume.call(pacer, ts => B.invoke(callback, ts, true));
    pacer.submittedFrame = function () {
      const now = performance.now();
      if (samples.length >= 10000) samples.splice(0, 5000);
      samples.push({ id: B.frameId, start: B.start, submit: now, queued: this.pending });
      return submit.call(this);
    };
    pacer.wake = () => {
      const last = samples.at(-1);
      if (last && pacer.waiting) last.ready = performance.now();
      wake();
    };
  }
  const done = [];
  const w = (o, n, l) => B.wrap(o, n, l) && done.push(typeof l === 'string' ? l : n);
  if (vegetation) {
    w(scene, 'updateMatrixWorld', 'world.matrices');
    w(NMS._internals.universe, 'update', 'universe.update');
    const { Scatter } = await import('/src/scatter.js');
    w(Scatter.prototype, 'update', 'veg.scatter');
    w(Scatter.prototype, 'commitJob', 'veg.scatter.publish');
    if (P.world?.vegetation) {
      const { GpuScatter } = await import('/src/vegetation/gpu-field.js');
      const { WoodlandFloor } = await import('/src/vegetation/woodland-floor.js');
      const { SurfaceCells } = await import('/src/vegetation/surface-cells.js');
      w(GpuScatter.prototype, 'update', 'veg.scatter');
      w(WoodlandFloor.prototype, 'update', 'veg.floor');
      w(SurfaceCells.prototype, 'alignGrass', 'veg.align');
      w(P.world.vegetation, 'prepare', 'veg.encodeVisibility');
    }
    w(NMS._plants, 'update', 'veg.plants');
    w(NMS._plants, 'assign', 'veg.plants.assign');
    w(NMS._rocks, 'update', 'veg.rocks');
    w(NMS._rocks, 'assign', 'veg.rocks.assign');
    w(NMS._ff, 'update', 'veg.forest');
    w(NMS._ff, 'repack', 'veg.forest.repack');
    w(P.world, 'drawState', args => {
      if (args[0].name.startsWith('plant:')) return 'plant.drawState';
      return /^(scatter|trees):/.test(args[0].name) ? 'veg.drawState' : 'other.drawState';
    });
    const attributes = B.vegetationAttributes ??= new WeakSet();
    scene.traverse(mesh => {
      if (!/^(scatter|trees):/.test(mesh.name)) return;
      for (const attr of [mesh.instanceMatrix, mesh.instanceColor, mesh.geometry.attributes.aRand, mesh.geometry.attributes.aBorn]) {
        if (attr) attributes.add(attr);
      }
    });
    w(P.world, 'gpuBuffer', args => attributes.has(args[0]) ? 'veg.bufferLookupAndUpload' : 'world.otherBuffers');
    w(P.world?.shadow, 'drawCascades', 'world.cascades');
    w(scene, 'traverseVisible', 'world.visibleTraversal');
  }
  w(P, 'submitFrame', 'pipeline.submitFrame');
  w(renderer, 'render', 'three.render');
  if (renderer.isWebGPURenderer) {
    const world = P.world;
    if (world) {
      w(world, 'beginFrame', 'world.beginFrame+shadow');
      w(world, 'draw', (a) => 'world.draw.' + a[3]);
    }
    w(P.foregroundPass, 'draw', 'foreground.draw');
    w(P.parkedInteriorPass, 'draw', 'parkedInterior.draw');
    const post = P.post;
    if (post) {
      w(post, 'run', 'post.run(glue)');
      for (const k of ['gtao', 'atmosphere', 'cloud', 'blackHole', 'portal', 'warp', 'bloom', 'smaa', 'grade']) w(post[k], 'render', 'post.' + k);
      w(post.atmosphere, 'prepareTransport', 'post.atmosphere.prepareTransport');
      w(post.toneQuad, 'render', 'post.toneQuad');
      w(post.plainQuad, 'render', 'post.plainQuad');
    }
  } else {
    for (const pass of P.composer?.passes || []) {
      w(pass, 'render', 'pass.' + (pass.constructor?.name || 'anon'));
    }
  }
  // Scene size: objects the WebGPU guard and world draw traverse every call.
  let objects = 0, visible = 0, meshes = 0;
  scene.traverse(() => objects++);
  scene.traverseVisible((o) => { visible++; if (o.isMesh || o.isPoints) meshes++; });
  const t0 = performance.now();
  for (let i = 0; i < 20; i++) scene.traverseVisible(() => {});
  return { wrapped: done, objects, visible, meshes, traverseVisibleMs: +((performance.now() - t0) / 20).toFixed(3) };
}

async function samplePage(ms) {
  const B = window.__bench;
  await new Promise((r) => setTimeout(r, 300));
  NMS.resetPerformanceStats();
  const startId = B.frameId + 1;
  const g0 = NMS._internals.nodePipeline.world?.stats?.drawn ?? 0;
  // Observe the game's callbacks passively. An unthrottled benchmark RAF
  // was spending CPU on thousands of empty callbacks between presentations.
  const calls = B.calls = [];
  await new Promise((r) => setTimeout(r, ms));
  B.calls = null;
  const endId = B.frameId - 1;
  const st = NMS.stats();
  const g1 = NMS._internals.nodePipeline.world?.stats?.drawn ?? 0;
  // Resolving and mapping timestamp queries after each submit changes the
  // measured frame rate on WebGPU. Keep those commands out of the CPU and
  // presentation interval. Advance both backends for the same extra window.
  const gpuStart = B.frameId + 1;
  B.gpuFrames.clear();
  B.gpu.reads = [];
  B.gpu.readError = null;
  B.gpu.enabled = true;
  await new Promise(r => setTimeout(r, Math.min(ms, 2000)));
  B.gpu.enabled = false;
  const gpuEnd = B.frameId - 1;
  await Promise.all(B.gpu.reads);
  if (B.gpu.readError) throw Error(B.gpu.readError);
  B.gpu.reads = [];
  const frames = B.frames.filter((f) => f.id >= startId && f.id <= endId);
  const intervals = [];
  const refreshes = frames.filter(f => !f.resumed);
  for (let i = 1; i < refreshes.length; i++) intervals.push(refreshes[i].ts - refreshes[i - 1].ts);
  const cpu = [];
  let busy = 0;
  for (const f of frames) {
    busy += f.cpu;
    if (f.presented) { cpu.push(busy); busy = 0; }
  }
  const draws = B.frames.filter(f => f.presented);
  const timed = draws.filter(f => f.id >= gpuStart && f.id <= gpuEnd)
    .map(f => B.gpuFrames.get(f.id)).filter(g => g?.sum > 0);
  const gpu = timed.map(g => g.sum);
  const gpuSpan = timed.map(g => (g.last - g.first) / 1e6);
  const passes = timed.map(g => g.passes);
  const gpuLabels = {};
  for (const g of timed) for (const [k, v] of Object.entries(g.labels)) gpuLabels[k] = (gpuLabels[k] || 0) + v;
  for (const k of Object.keys(gpuLabels)) gpuLabels[k] = +(gpuLabels[k] / Math.max(1, gpu.length)).toFixed(3);
  const sections = {};
  for (const f of frames) for (const [k, v] of Object.entries(f.s || {})) sections[k] = (sections[k] || 0) + v;
  const submissions = frames.filter(f => f.presented).length;
  for (const k of Object.keys(sections)) sections[k] = +(sections[k] / Math.max(1, submissions)).toFixed(3);
  const q = (arr, p) => { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); return +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(2); };
  const mean = (arr) => arr.length ? +(arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2) : null;
  // rAF timestamps are shared by all callbacks. Use actual callback starts
  // for gaps. Join by submission frame, never by asynchronous readback order.
  // The clocks overlap: a gap can include browser work or pacing, and the
  // GPU span includes copies and gaps between passes, not just shader work.
  const windowStats = (first, last, withGpu) => {
    const interval = [], callbacks = [], gap = [], passMs = [], span = [], separation = [];
    const records = withGpu ? draws : B.frames;
    for (let i = 1; i < records.length; i++) {
      const f = records[i - 1], next = records[i];
      if (f.id < first || next.id > last) continue;
      if (withGpu) {
        const g = B.gpuFrames.get(f.id);
        if (!(g?.sum > 0) || !(g.last >= g.first)) continue;
        passMs.push(g.sum);
        span.push((g.last - g.first) / 1e6);
        const following = B.gpuFrames.get(next.id);
        if (following?.sum > 0 && following.first >= g.last) separation.push((following.first - g.last) / 1e6);
      }
      interval.push(next.start - f.start);
      callbacks.push(f.cpu);
      gap.push(next.start - f.end);
    }
    if (!interval.length) return null;
    return { frames: interval.length, intervalMs: mean(interval), callbacksMs: mean(callbacks),
      betweenCallbacksMs: mean(gap), p95Ms: q(interval, 0.95),
      ...(withGpu ? { passMs: mean(passMs), gpuSpanMs: mean(span),
        betweenGpuSpansMs: mean(separation), adjacentPairs: separation.length } : {}) };
  };
  // Attribute slow intervals to all callbacks between two submissions,
  // including skipped RAFs. Keep timestamps out of this window.
  const samples = (B.pacerSamples || []).filter(f => f.id >= startId && f.id <= endId);
  const submissionsMs = [];
  for (let i = 1; i < samples.length; i++) {
    const prev = samples[i - 1], f = samples[i];
    const ready = prev.ready ?? prev.submit;
    submissionsMs.push({ interval: f.submit - prev.submit, wait: ready - prev.submit,
      dispatch: f.start - ready, cpu: f.submit - f.start, queued: f.queued });
  }
  const slow = [];
  let interval;
  for (const f of frames) {
    if (f.presented) {
      if (interval) {
        const ms = f.start - interval.start;
        const { cpu, sections } = interval;
        slow.push({ ms: +ms.toFixed(2), cpu: +cpu.toFixed(2), gaps: +(ms - cpu).toFixed(2),
          sections: Object.fromEntries(Object.entries(sections).filter(([k]) => k !== '@total')
            .sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => [k, +v.toFixed(2)])) });
      }
      interval = { start: f.start, cpu: 0, sections: {} };
    }
    if (!interval) continue;
    interval.cpu += f.cpu;
    for (const [k, v] of Object.entries(f.s || {})) interval.sections[k] = (interval.sections[k] || 0) + v;
  }
  return {
    submissionTiming: submissionsMs.length ? {
      p99: q(submissionsMs.map(f => f.interval), .99),
      long: submissionsMs.filter(f => f.interval > 50).length,
      mean: Object.fromEntries(['interval', 'wait', 'dispatch', 'cpu', 'queued'].map(k => [k, mean(submissionsMs.map(f => f[k]))])),
      slowest: submissionsMs.sort((a, b) => b.interval - a.interval).slice(0, 8)
        .map(row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, +v.toFixed(2)]))),
    } : null,
    slowest: slow.sort((a, b) => b.ms - a.ms).slice(0, 8),
    frames: frames.length,
    callbackWindow: windowStats(startId, endId, false),
    timestampWindow: windowStats(gpuStart, gpuEnd, true),
    // Frames the game actually submitted (rAFs that rendered the world).
    presentedFps: st.averageFps, low1Fps: st.low1Fps,
    presented: { frames: st.performanceFrames, p50: st.medianFrameMs, p95: st.p95FrameMs, max: st.maximumFrameMs },
    pacing: st.renderPacing,
    rafFps: intervals.length ? +(1000 / mean(intervals)).toFixed(1) : null,
    interval: { mean: mean(intervals), p50: q(intervals, 0.5), p95: q(intervals, 0.95), p99: q(intervals, 0.99), max: q(intervals, 1) },
    cpu: { mean: mean(cpu), p50: q(cpu, 0.5), p95: q(cpu, 0.95), max: q(cpu, 1) },
    gpu: gpu.length ? { mean: mean(gpu), p50: q(gpu, 0.5), p95: q(gpu, 0.95), spanMean: mean(gpuSpan), passesPerFrame: mean(passes), frames: gpu.length, byLabel: gpuLabels } : null,
    gpuEmaGL: st.adaptiveGovernor?.gpuEmaMs ?? null,
    threeCalls: mean(calls),
    worldDrawsPerFrame: st.performanceFrames ? +((g1 - g0) / st.performanceFrames).toFixed(1) : null,
    sections,
    state: st.state, dpr: st.dpr, quality: st.quality, adaptiveStage: st.adaptiveStage,
    tris: st.tris, chunks: st.terrainChunks, pending: st.pending, grass: st.grass, trees: st.trees,
  };
}

async function countPage(frames) {
  const B = window.__bench;
  B.counts = {};
  const serial = () => B.presentation() ?? B.frameId;
  const startId = serial();
  B.counting = true;
  const until = performance.now() + 30000;
  await new Promise((resolve, reject) => {
    const tick = () => {
      if (serial() - startId >= frames) resolve();
      else if (performance.now() > until) reject(Error('Timed out counting presented frames'));
      else setTimeout(tick, 16);
    };
    setTimeout(tick, 16);
  });
  B.counting = false;
  const n = serial() - startId;
  return Object.fromEntries(Object.entries(B.counts).map(([k, v]) => [k, +(v / n).toFixed(1)]));
}

async function sampleSustained(ms) {
  const { universe, nodePipeline, camera, nav } = NMS._internals;
  const bench = window.__bench;
  const firstFrame = bench.frameId + 1;
  bench.setThroughputMode(true);
  try {
    NMS.resetPerformanceStats();
    await new Promise(resolve => setTimeout(resolve, ms));
  } finally {
    bench.setThroughputMode(false);
  }
  const stats = NMS.stats();
  const cpuFrames = bench.frames.filter(f => f.id >= firstFrame && f.id < bench.frameId);
  const refreshes = cpuFrames.filter(f => !f.resumed);
  const intervals = refreshes.slice(1).map((f, i) => f.ts - refreshes[i].ts);
  const elapsed = refreshes.length > 1 ? refreshes.at(-1).ts - refreshes[0].ts : 0;
  intervals.sort((a, b) => a - b);
  const result = { fps: stats.averageFps, raf: elapsed ? 1000 * intervals.length / elapsed : null,
    presented: { frames: stats.performanceFrames, p50: stats.medianFrameMs, p95: stats.p95FrameMs, max: stats.maximumFrameMs },
    pacing: stats.renderPacing,
    frames: intervals.length, p95Ms: intervals[Math.floor(intervals.length * 0.95)],
    chunks: stats.terrainChunks, waterChunks: stats.waterChunks, terrainPending: stats.terrainPending,
    waterPending: stats.waterPending, bodies: universe.system.planets.length,
    visibleBodies: universe.system.planets.filter(p => p.group.visible).length };
  result.cpuMs = cpuFrames.reduce((sum, f) => sum + f.cpu, 0) / Math.max(1, cpuFrames.filter(f => f.presented).length);
  result.pose = { hours: NMS.time().hours, position: nav.pos.toArray(), quaternion: camera.quaternion.toArray(),
    planet: nodePipeline.atmospherePass.activePlanet?.name, fov: camera.fov };
  return result;
}

// Keep the timed streaming window above. Measure steady throughput separately:
// elapsed wall time alone gives the faster builder a different workload.
async function waitForChunks(timeoutMs = 90000) {
  const start = performance.now();
  let lastTerrain = -1, lastWater = -1, quietSince = start;
  while (performance.now() - start < timeoutMs) {
    const now = performance.now(), stats = NMS.stats();
    if (stats.terrainPending || stats.waterPending || lastTerrain !== stats.terrainChunks || lastWater !== stats.waterChunks) {
      quietSince = now;
      lastTerrain = stats.terrainChunks;
      lastWater = stats.waterChunks;
    } else if (now - quietSince >= 2000) return { settled: true, ms: Math.round(now - start) };
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  return { settled: false, ms: Math.round(performance.now() - start) };
}

// Teleport to another rocky body and record terrain refinement.
// mode 'teleport': another rocky body of this system. mode 'warp': warp to
// the nearest star and follow whichever body is nearest after arrival.
async function tracePage([ms, mode]) {
  const B = window.__bench;
  const { universe, nav } = NMS._internals;
  let target = null, planet = null;
  if (mode === 'warp') {
    NMS.teleport(0, 6);
    await new Promise((r) => setTimeout(r, 3000));
  } else {
    const list = NMS.planets();
    target = list.find((p) => p.i !== 0 && p.landable && !p.isMoon) || list.find((p) => p.i !== 0 && p.landable);
    planet = universe.system.planets[target.i];
  }
  const nearestBody = () => {
    let best = null, d = Infinity;
    for (const p of universe.planets()) {
      if (!p.lod) continue;
      const x = p.posUniv.distanceTo(nav.pos) - p.R;
      if (x < d) { d = x; best = p; }
    }
    return best;
  };
  const rows = [];
  let buildMs = 0, grantMs = 0, frames = 0;
  let tracking = true;
  const perFrame = () => {
    if (!tracking) return;
    const r = NMS.sceneBuildState().records.find((x) => x.name === 'terrain');
    if (r) { buildMs += r.elapsedMs; grantMs += r.grantMs; }
    frames++;
    requestAnimationFrame(perFrame);
  };
  const t0 = performance.now();
  const f0 = B.frameId;
  const star = mode === 'warp' ? NMS.warpToStar() : null;
  if (mode !== 'warp') NMS.teleport(target.i, 1.4);
  requestAnimationFrame(perFrame);
  let next = 0;
  while (performance.now() - t0 < ms) {
    const t = performance.now() - t0;
    if (t >= next) {
      const body = planet || (NMS.state !== 'warp' ? (NMS._internals.spaceCtl.focus?.lod ? NMS._internals.spaceCtl.focus : nearestBody()) : null);
      rows.push({ t: Math.round(t), state: NMS.state, body: body?.name, chunks: body?.lod.countChunks() ?? 0, pending: NMS.stats().terrainPending,
        frames: B.frameId - f0, buildMs: +buildMs.toFixed(1), grantMs: +grantMs.toFixed(1) });
      next += 500;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  tracking = false;
  return { mode, star, planet: target?.i ?? null, type: target?.type ?? null, R: target?.R ?? null, rows };
}

/* ----------------------------------------------------------- node side */

async function profileCpu(page) {
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('Profiler.enable');
    await session.send('Profiler.setSamplingInterval', { interval: 250 });
    await session.send('Profiler.start');
    await page.waitForTimeout(3200);
    const { profile } = await session.send('Profiler.stop');
    const hits = new Map();
    for (const { callFrame: f, hitCount } of profile.nodes) {
      if (!hitCount) continue;
      const label = f.functionName + '@' + f.url.split('/').pop().split('?')[0] + ':' + (f.lineNumber + 1);
      hits.set(label, (hits.get(label) || 0) + hitCount);
    }
    return Object.fromEntries([...hits].sort((a, b) => b[1] - a[1]).slice(0, 60));
  } finally {
    await session.detach();
  }
}

// Keep placement, compute culling, shadows, traversal and bindings identical.
// Removing coverage also changes downstream shading, so compare both the
// individual pass timestamps and whole-frame throughput. Never ship this mode.
async function probePlants(page) {
  const samples = [];
  try {
    const groups = argv['plant-groups'] ? ['near', 'mid', 'far', 'horizon', 'grass', 'understory'] : [];
    for (const omit of [...groups, ...(argv['plant-scissor'] ? ['scissor'] : []), true, false]) {
      await page.evaluate(skip => {
        const veg = NMS._internals.nodePipeline.world.vegetation;
        delete veg.draw;
        if (skip) {
          const draw = veg.draw;
          veg.draw = function (pass, mesh) {
            // Retain every instance and vertex, with almost no fragment coverage.
            if (skip === 'scissor' && pass.label === 'wgsl-world:vegetation') pass.setScissorRect(0, 0, 1, 1);
            const kind = mesh.userData.vegetationKind;
            const group = mesh.geometry.attributes.aRand ? kind : kind.startsWith('grass') ? 'grass' : 'understory';
            if (pass.label !== 'wgsl-world:vegetation' || (skip !== true && skip !== group)) draw.call(this, pass, mesh);
          };
        }
      }, omit);
      const timing = await page.evaluate(samplePage, SAMPLE);
      samples.push({ omit, timing });
      console.log('plant probe', { omit, fps: timing.presentedFps, gpu: timing.gpu?.mean,
        plants: timing.gpu?.byLabel['wgsl-world:vegetation'], cpu: timing.cpu.mean });
    }
  } finally {
    await page.evaluate(() => { delete NMS._internals.nodePipeline.world.vegetation.draw; });
  }
  return samples;
}

async function pairedDepth(page, crowns = false) {
  const rows = [];
  await page.evaluate(trees => {
    if (trees === 'shade') {
      const variants = NMS._internals.nodePipeline.world.depthVariants;
      if (!variants) throw Error('Crown coverage pipelines required');
      const get = variants.get;
      window.__bench.depthInputs = enabled => {
        if (enabled) delete variants.get;
        else variants.get = function (key) {
          const pair = get.call(this, key);
          return pair && { depth: pair.depth, shade: key };
        };
      };
      return;
    }
    const saved = new Map();
    NMS._internals.scene.traverse(mesh => {
      for (const material of [].concat(mesh.material || [])) {
        const desc = material?.userData?.wgslWorld;
        if (trees) {
          if (desc?.depthEntry) saved.set(desc, ['depthEntry', desc.depthEntry]);
          continue;
        }
        if (desc?.rigidDepth) saved.set(desc, ['rigidDepth', desc.rigidDepth]);
        if (desc?.shadowLocations) saved.set(desc, ['shadowLocations', desc.shadowLocations]);
      }
    });
    if (!saved.size) throw Error('No depth-only material inputs to compare');
    window.__bench.depthInputs = enabled => {
      for (const [desc, [key, value]] of saved) desc[key] = enabled ? value : undefined;
    };
  }, crowns);
  try {
    // Mirror ABBA with BAAB. This balances both warmup drift and the cost
    // of switching pipelines versus repeating the previous sample.
    for (const depth of [false, true, true, false, true, false, false, true]) {
      await page.evaluate(on => window.__bench.depthInputs(on), depth);
      await page.waitForTimeout(1000);
      const sample = await page.evaluate(sampleSustained, SAMPLE);
      const counts = await page.evaluate(countPage, 64);
      const ref = rows[0]?.sample ?? sample;
      if (sample.terrainPending || sample.waterPending || sample.chunks !== ref.chunks ||
          sample.waterChunks !== ref.waterChunks || sample.pose.position.some((v, i) => v !== ref.pose.position[i]) ||
          sample.pose.quaternion.some((v, i) => Math.abs(v - ref.pose.quaternion[i]) > 1e-6)) {
        throw Error('Scene changed during depth comparison');
      }
      let power = null;
      try {
        power = execSync('nvidia-smi --query-gpu=pstate,power.draw,clocks.gr --format=csv,noheader',
          { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      } catch { /* Optional on non-NVIDIA machines. */ }
      const timing = crowns ? await page.evaluate(samplePage, SAMPLE) : undefined;
      rows.push({ depth, sample, counts, power, timing });
      console.log(depth ? 'depth' : 'full', sample.fps, sample.cpuMs.toFixed(2), counts.setVertexBuffer, counts.setBindGroup, power,
        ...(timing ? [timing.gpu?.mean, timing.gpu?.byLabel['wgsl-world:vegetation']] : []));
    }
  } finally {
    await page.evaluate(() => {
      window.__bench.depthInputs(true);
      delete window.__bench.depthInputs;
    });
  }
  return rows;
}

// Compare a second RAF after an early refresh with consuming that refresh
// at queue release. Keep both variants bounded to two pending submissions.
async function pairedRefresh(page) {
  const rows = [];
  await page.evaluate(() => {
    const pacer = NMS._internals.nodePipeline.framePacer;
    if (!pacer?.resume) throw Error('A WebGPU refresh reservation is required');
    const resume = pacer.resume;
    window.__bench.reuseRefresh = reuse => {
      pacer.resume = reuse ? resume : callback => requestAnimationFrame(callback);
    };
  });
  try {
    for (const reuse of [false, true, true, false, true, false, false, true]) {
      await page.evaluate(value => window.__bench.reuseRefresh(value), reuse);
      await page.waitForTimeout(500);
      const sample = await page.evaluate(sampleSustained, SAMPLE);
      const ref = rows[0]?.sample ?? sample;
      if (sample.terrainPending || sample.waterPending || sample.chunks !== ref.chunks ||
          sample.waterChunks !== ref.waterChunks || sample.pose.position.some((v, i) => v !== ref.pose.position[i]) ||
          sample.pose.quaternion.some((v, i) => Math.abs(v - ref.pose.quaternion[i]) > 1e-6)) {
        throw Error('Scene changed during refresh comparison');
      }
      rows.push({ reuse, sample });
      console.log(reuse ? 'reuse' : 'next', sample.fps, sample.presented.p95, sample.cpuMs.toFixed(2));
    }
  } finally {
    await page.evaluate(() => {
      window.__bench.reuseRefresh(true);
      delete window.__bench.reuseRefresh;
    });
  }
  return rows;
}

async function pairedIndirect(page) {
  const rows = [];
  await page.evaluate(async () => {
    const { universe, nodePipeline } = NMS._internals;
    const light = nodePipeline.indirectLight;
    const lods = Array.from(universe.planets()).flatMap(p => [p.lod, p.waterLod]).filter(Boolean);
    const updates = lods.map(lod => lod.update);
    const { diffuse, reflections } = light;
    window.__bench.setIndirect = enabled => {
      light.diffuse = enabled && diffuse;
      light.reflections = enabled && reflections;
    };
    window.__bench.restoreIndirect = () => {
      window.__bench.setIndirect(true);
      lods.forEach((lod, i) => { lod.update = updates[i]; });
      delete window.__bench.setIndirect;
      delete window.__bench.restoreIndirect;
    };
    lods.forEach(lod => { lod.update = () => {}; });
  });
  try {
    await page.evaluate(async () => {
      const { flushChunkQueue, pendingChunks } = await import('/src/quadtree.js');
      const deadline = performance.now() + 90000;
      while (pendingChunks() && performance.now() < deadline) {
        flushChunkQueue(30);
        await new Promise(requestAnimationFrame);
      }
      if (pendingChunks()) throw Error('Ground geometry is still streaming in the paired benchmark');
    });
    for (const enabled of [false, true, true, false]) {
      await page.evaluate(on => window.__bench.setIndirect(on), enabled);
      await page.waitForTimeout(2200);
      const timing = await page.evaluate(samplePage, SAMPLE);
      const sustained = await page.evaluate(sampleSustained, SAMPLE);
      if (!timing.gpu?.frames) throw Error('Missing GPU timestamps in the paired benchmark');
      if (rows.length && (rows[0].sustained.chunks !== sustained.chunks || rows[0].sustained.waterChunks !== sustained.waterChunks)) {
        throw Error('Ground geometry changed during the paired benchmark');
      }
      rows.push({ setting: enabled ? 'default' : 'off', timing, sustained });
    }
  } finally { await page.evaluate(() => window.__bench.restoreIndirect()); }
  return rows;
}

async function runBackend(backend) {
  const { server, port } = await startServer(0);
  const args = ['--enable-webgpu-developer-features'];
  if (!argv.vsync) args.push('--disable-gpu-vsync', '--disable-frame-rate-limit');
  const opts = { headless: !argv.headed, args };
  const browser = backend === 'webgpu'
    ? await launchWebGPUHardwareBrowser(opts)
    : await launchHardwareBrowser({ ...opts, executablePath: resolveSystemChromePath() });
  if (!browser) throw new Error('No system Chrome for WebGPU');
  const result = { backend, poses: {} };
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
    page.on('pageerror', (e) => errors.push(String(e).split('\n')[0]));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
    await page.addInitScript(pageInstrumentation);
    const t0 = Date.now();
    await page.goto(`http://127.0.0.1:${port}/?renderer=${backend}&nolock=1&nohero=1&quality=${encodeURIComponent(quality)}${EXTRA}`);
    await page.waitForFunction('window.NMS?.booted', null, { timeout: 240000 });
    result.bootMs = Date.now() - t0;
    const actual = await page.evaluate(() => (NMS._internals.renderer.isWebGPURenderer ? 'webgpu' : 'webgl'));
    if (actual !== backend) throw new Error(`Requested ${backend}, got ${actual}`);
    await page.evaluate(() => { NMS.setAdaptiveQualityLocked(true); NMS.resetAdaptiveQuality(); NMS.setTimeFrozen(true); });
    await page.waitForTimeout(1000);
    result.scene = await page.evaluate(installSections, Boolean(argv['profile-vegetation']));
    result.gpuUtilBefore = gpuBusy();
    for (const pose of poses) {
      const setup = POSES[pose];
      const entry = {};
      if (setup === 'trace' || setup === 'warp') {
        entry.trace = await page.evaluate(tracePage, [setup === 'warp' ? TRACE * 2 : TRACE, setup === 'warp' ? 'warp' : 'teleport']);
      } else if (setup) {
        await page.evaluate(setup);
      }
      await page.waitForTimeout(setup === 'trace' || setup === 'warp' ? 1000 : WARM);
      if (argv['pair-refresh'] || argv['settle-ground'] || argv['pair-shadow-inputs'] || argv['pair-crowns']) {
        await page.evaluate(() => NMS.setBuildBudget(40));
        try {
          entry.initialBuild = await page.evaluate(waitForChunks, 240000);
          if (!entry.initialBuild.settled) throw Error('Terrain or water still changing at ' + pose);
        } finally {
          await page.evaluate(() => NMS.setBuildBudget(0));
        }
      }
      if (pose === 'home-forest' || pose === 'short' || (pose === 'meadow' && argv['profile-vegetation'])) {
        await page.waitForFunction(() => {
          const stats = NMS.stats();
          return !stats.terrainPending && !stats.grassField.pending && !NMS._ff.pending();
        }, null, { polling: 500, timeout: 240000 });
      }
      await page.evaluate(installSections, Boolean(argv['profile-vegetation'])); // late-created objects (world, post)
      entry.timing = await page.evaluate(samplePage, SAMPLE);
      entry.counts = await page.evaluate(countPage, 60);
      if (argv['profile-cpu']) entry.cpuSamples = await profileCpu(page);
      if (backend === 'webgpu' && argv['pair-shadow-inputs']) entry.shadowInputs = await pairedDepth(page);
      if (backend === 'webgpu' && argv['pair-crowns']) entry.crowns = await pairedDepth(page, argv['pair-crowns']);
      if (backend === 'webgpu' && (argv['probe-plants'] || argv['plant-groups'] || argv['plant-scissor'])) entry.plantProbe = await probePlants(page);
      if (argv['profile-vegetation']) {
        entry.power = execSync('nvidia-smi --query-gpu=pstate,power.draw,clocks.gr --format=csv,noheader', {encoding:'utf8'}).trim();
        entry.vegetation = await page.evaluate(async () => {
          // Request all visible tree counts together, outside the timed windows.
          // Debug readback is asynchronous and its initial value is zero.
          const field = NMS._ff;
          if (field.field && field.meshes?.length) {
            const meshes = field.meshes.filter(mesh => mesh.visible && mesh.count);
            field.debugStats();
            const records = NMS._internals.nodePipeline.world.vegetation.meshes;
            const end = performance.now() + 4000;
            while (meshes.some(mesh => mesh.sampleVegetation || records.get(mesh)?.reading)
                && performance.now() < end) await new Promise(requestAnimationFrame);
          }
          const stats = NMS.stats();
          const submitted = field.meshes?.filter(mesh => mesh.visible && mesh.count) || [];
          return { grass:stats.grassLods, trees:field.debugStats().levels, quality:stats.quality, plants:NMS._plants?.count,
            treeMeshes:submitted.length, treeDraws:field.field ? submitted.filter(mesh => mesh.vegetationDrawn).length : submitted.length };
        });
        if (pose === 'home-forest' && !entry.vegetation.trees?.near && !entry.vegetation.trees?.mid) {
          throw Error('The home-forest view has no near or mid trees. Check the site before comparing performance.');
        }
        console.log(pose, entry.power, JSON.stringify(entry.timing.sections));
      }
      if (argv.sustained) {
        if (pose === 'warp') {
          await page.waitForFunction(id => {
            const sys = NMS._internals.universe.system;
            return NMS.state === 'space' && sys.star.id === id && sys.built && sys.planets.every(p => p.group.visible);
          }, entry.trace.star, { timeout: 240000 });
          await page.waitForTimeout(WARM);
        }
        const build = await page.evaluate(waitForChunks);
        entry.sustained = await page.evaluate(sampleSustained, SAMPLE);
        entry.sustained.build = build;
        entry.sustained.passes = await page.evaluate(measurePasses, SAMPLE);
        console.log(`${backend} ${pose} sustained ${entry.sustained.fps} FPS, ${entry.sustained.chunks} chunks, ${entry.sustained.visibleBodies} visible bodies`);
      }
      if (argv['pair-indirect'] && backend === 'webgpu' && (pose === 'meadow' || pose === 'forest-sunset')) {
        entry.indirectPair = await pairedIndirect(page);
      }
      if (argv['pair-refresh'] && backend === 'webgpu') entry.refreshPair = await pairedRefresh(page);
      if (argv.shots) {
        await mkdir(argv.shots, { recursive: true });
        await page.screenshot({ path: `${argv.shots}/${backend}-${pose}.png` });
      }
      if (argv['profile-vegetation'] && ['meadow', 'short', 'forest-sunset', 'home-forest'].includes(pose)) {
        const start = await page.evaluate(() => {
          const w = NMS._internals.walkCtl;
          for (const code of ['KeyW', 'ShiftLeft']) window.dispatchEvent(new KeyboardEvent('keydown', { code }));
          return w.posLocal.toArray();
        });
        try {
          entry.walk = await page.evaluate(samplePage, SAMPLE);
        } finally {
          entry.walkDistance = await page.evaluate(origin => {
            const w = NMS._internals.walkCtl;
            for (const code of ['KeyW', 'ShiftLeft']) window.dispatchEvent(new KeyboardEvent('keyup', { code }));
            return w.posLocal.distanceTo(w.posLocal.clone().fromArray(origin));
          }, start);
        }
        entry.walkPower = execSync('nvidia-smi --query-gpu=pstate,power.draw,clocks.gr --format=csv,noheader', {encoding:'utf8'}).trim();
        const pair = entry.walk.timestampWindow;
        if (pair) console.log(`${pose} walk ${entry.walk.presentedFps} FPS, instrumented ${pair.frames} frames`
          + ` interval ${pair.intervalMs} ms, callbacks ${pair.callbacksMs} ms, between ${pair.betweenCallbacksMs} ms`
          + ` GPU passes ${pair.passMs} ms, span ${pair.gpuSpanMs} ms`);
      }
      entry.gpuUtil = gpuBusy();
      if (backend === 'webgpu' && argv['verify-crowns']) {
        entry.crownPixels = await page.evaluate(verifyCrownDepth);
        console.log('Crown HDR comparison', entry.crownPixels);
      }
      result.poses[pose] = entry;
      const t = entry.timing;
      console.log(`${backend.padEnd(6)} ${pose.padEnd(14)} fps ${t.presentedFps} (raf ${t.rafFps})  submitted p50 ${t.presented.p50} p95 ${t.presented.p95}  cpu ${t.cpu.mean}  gpu ${t.gpu?.mean ?? t.gpuEmaGL}  draws ${entry.counts.draw ?? 0}+${entry.counts.drawIndexed ?? 0}`);
    }
  } finally {
    result.errors = [...new Set(errors)].slice(0, 20);
    await browser.close();
    server.close();
  }
  return result;
}

export { pageInstrumentation, installSections, samplePage, countPage, profileCpu };

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const busy = gpuBusy();
  if (busy !== null && busy > 20) console.warn(`GPU utilisation is ${busy}% before the run: another session may be using it.`);
  const results = [];
  for (const backend of backends) results.push(await runBackend(backend));
  await mkdir('test-results/perf', { recursive: true });
  const file = `test-results/perf/webgpu-bench-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  await writeFile(file, JSON.stringify({ width: WIDTH, height: HEIGHT, warm: WARM, sample: SAMPLE, results }, null, 2));

  console.log('\npose            backend  fps    raf    p50ms  p95ms  cpu ms  gpu ms  threeCalls worldDraws  pipelines  bindGroups  writeBuf(KB)');
  for (const pose of poses) for (const r of results) {
    const e = r.poses[pose];
    if (!e) continue;
    const t = e.timing, c = e.counts;
    const gpu = t.gpu?.mean ?? t.gpuEmaGL;
    const pipes = (c.createRenderPipeline || 0) + (c.createRenderPipelineAsync || 0) + (c.linkProgram || 0);
    const kb = r.backend === 'webgpu' ? (c.writeBufferBytes || 0) / 1024 : ((c.bufferBytes || 0) + (c.uniformBytes || 0)) / 1024;
    console.log([pose.padEnd(15), r.backend.padEnd(7), String(t.presentedFps).padEnd(6), String(t.rafFps).padEnd(6), String(t.presented.p50).padEnd(6), String(t.presented.p95).padEnd(6),
      String(t.cpu.mean).padEnd(7), String(gpu).padEnd(7), String(t.threeCalls).padEnd(10), String(t.worldDrawsPerFrame).padEnd(11),
      String(pipes).padEnd(10), String(c.createBindGroup || 0).padEnd(11), kb.toFixed(1)].join(' '));
  }
  for (const r of results) {
    for (const [pose, e] of Object.entries(r.poses)) {
      const top = Object.entries(e.timing.sections).sort((a, b) => b[1] - a[1]).slice(0, 12);
      console.log(`\n${r.backend} ${pose} sections (ms/frame, exclusive):`, top.map(([k, v]) => `${k}=${v}`).join('  '));
      if (e.timing.gpu?.byLabel) console.log(`${r.backend} ${pose} GPU by pass label (ms/frame):`, Object.entries(e.timing.gpu.byLabel).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => `${k}=${v}`).join('  '));
      if (e.trace) console.log(`${r.backend} ${e.trace.mode} trace ${e.trace.star || 'planet ' + e.trace.planet}:`, e.trace.rows.map((x) => `${x.t}ms:${x.state === 'warp' ? 'W' : ''}${x.chunks}c/${x.frames}f/${x.buildMs}b`).join(' '));
    }
    if (r.errors.length) console.log(r.backend, 'errors:', r.errors);
  }
  console.log('\nwritten', file);
}
