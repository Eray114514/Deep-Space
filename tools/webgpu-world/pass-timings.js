// Serialized into a live game page by Playwright. GPU times include all
// commands in each phase, including attachment resolves and copies. WebGPU
// markers bracket queue submissions, so a phase can include GPU idle time
// while the CPU encodes its next submission. Nested phase times overlap.
export async function measurePasses(ms = 6000) {
  const { nodePipeline: pipeline, renderer } = NMS._internals;
  const results = new Map();
  function record(label, ms) {
    if (!results.has(label)) results.set(label, []);
    results.get(label).push(ms);
  }
  if (!renderer.isWebGPURenderer) {
    pipeline.startProfiling({ every: 8, maxPending: 256, history: 160 });
    try {
      await new Promise(resolve => setTimeout(resolve, ms));
      const profile = pipeline.performanceSnapshot();
      if (!profile.supported) throw Error('WebGL timer queries unavailable');
      for (const row of profile.records) {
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
    wrap(renderer, 'render', args => args[0] === NMS._internals.scene ? 'three scene' : 'three auxiliary');
    wrap(pipeline.foregroundPass, 'draw', 'foreground');
    wrap(pipeline.parkedInteriorPass, 'draw', 'parked');
    for (const name of ['atmosphere','gtao','cloud','blackHole','portal','warp','bloom','grade','smaa']) {
      wrap(pipeline.post?.[name], 'render', name);
    }
    wrap(pipeline.post?.toneQuad, 'render', 'tone mapping');
    wrap(pipeline.post?.plainQuad, 'render', 'output copy');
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
    try { await new Promise(resolve => setTimeout(resolve, ms)); }
    finally { pipeline.submitFrame = submit; for (const undo of restore) undo(); }
    await Promise.all(pending);
  }
  if (!results.size) throw Error('No GPU pass timestamps returned');
  return Object.fromEntries([...results].map(([label, values]) => {
    values.sort((a, b) => a - b);
    return [label, { frames: values.length, medianMs: +values[Math.floor(values.length / 2)].toFixed(3) }];
  }));
}
