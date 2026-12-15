// Injected only by cloud-study --bench. Collect GPU intervals across the
// whole flight without mapping buffers or submitting extra work mid-frame.
export function installCloudTimers() {
  const request = GPUAdapter.prototype.requestDevice;
  GPUAdapter.prototype.requestDevice = function (options = {}) {
    if (!this.features.has('timestamp-query')) return request.call(this, options);
    const features = new Set(options.requiredFeatures);
    features.add('timestamp-query');
    return request.call(this, { ...options, requiredFeatures: [...features] });
  };

  const capacity = 2048;
  const pools = [];
  let active;
  const proto = GPUCommandEncoder.prototype;
  for (const method of ['beginRenderPass', 'beginComputePass']) {
    const begin = proto[method];
    proto[method] = function (desc = {}) {
      const label = desc.label || this.label;
      if (active && !desc.timestampWrites && /^(LiteCloud|Cloud |Thermal|AtmospherePassWebGPU)/.test(label)) {
        let pool = pools.at(-1);
        if (!pool || pool.labels.length >= capacity / 2) {
          const set = active.device.createQuerySet({ type: 'timestamp', count: capacity });
          pools.push(pool = { set, labels: [] });
        }
        const start = pool.labels.length * 2;
        pool.labels.push({ label, frame: active.samples.length });
        desc = { ...desc, timestampWrites: {
          querySet: pool.set, beginningOfPassWriteIndex: start, endOfPassWriteIndex: start + 1,
        } };
      }
      return begin.call(this, desc);
    };
  }

  window.benchmarkClouds = async ({ key, count }) => {
    const { frame, stats, prepare, set } = window.study;
    await prepare(key);
    const device = window.NMS._renderer.backend.device;
    const gpu = device.features.has('timestamp-query');
    const before = stats();
    const samples = [];
    let last = performance.now();
    if (gpu) active = { device, samples };
    try {
      for (let i = 0; i < count; i++) {
        set(key, i / Math.max(1, count - 1));
        await frame();
        const now = performance.now();
        const { sequence, historyFrame, march, history } = stats();
        if (sequence !== before.sequence + i + 1) throw new Error('Non-contiguous benchmark frames');
        const n = window.NMS;
        const queueMs = n._pipeline.framePacer?.completionMs;
        const sample = { sequence, historyFrame, ms: now - last, march, history, queueMs, passes: {} };
        if (i % 16 === 0) {
          const { adaptiveGovernor, adaptiveStage, terrainPending, waterPending } = n.stats();
          sample.adaptive = { ...adaptiveGovernor, adaptiveStage, terrainPending, waterPending };
        }
        samples.push(sample);
        last = now;
      }
    } finally {
      active = null;
    }
    const after = stats();
    for (const { set, labels } of pools.splice(0)) {
      const size = labels.length * 16;
      const buffer = device.createBuffer({ size, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
      const staging = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const encoder = device.createCommandEncoder();
      encoder.resolveQuerySet(set, 0, labels.length * 2, buffer, 0);
      encoder.copyBufferToBuffer(buffer, 0, staging, 0, size);
      device.queue.submit([encoder.finish()]);
      await staging.mapAsync(GPUMapMode.READ);
      const stamps = new BigUint64Array(staging.getMappedRange());
      labels.forEach(({ frame, label }, i) => {
        const duration = Number(stamps[i * 2 + 1] - stamps[i * 2]) / 1e6;
        const { passes } = samples[frame];
        passes[label] = (passes[label] || 0) + duration;
      });
      staging.destroy();
      buffer.destroy();
      set.destroy();
    }
    if (gpu && samples.some(s => !Object.keys(s.passes).some(label => label.startsWith('LiteCloudMarch')))) {
      throw new Error('Incomplete GPU timings for ' + key);
    }
    return { gpu, before, after, samples };
  };
}

export function cloudTimings({ samples, gpu }) {
  function summary(values) {
    values.sort((a, b) => a - b);
    const at = p => Number(values[Math.ceil(values.length * p) - 1].toFixed(2));
    return { median: at(0.5), p95: at(0.95), max: at(1) };
  }
  const frame = summary(samples.map(s => s.ms));
  const names = new Set(samples.flatMap(s => Object.keys(s.passes)));
  if (!gpu || !names.size) return { frame, cloud: null };
  const perPass = {};
  for (const name of names) perPass[name] = summary(samples.map(s => s.passes[name] || 0));
  // Surface shading is part of the air pass on the volume path. Keep
  // both totals so the comparison also includes the cost moved there.
  const air = samples.map(s => s.passes.AtmospherePassWebGPU || 0);
  const sky = samples.map(s => Object.values(s.passes).reduce((a, b) => a + b, 0));
  const cloud = summary(sky.map((ms, i) => ms - air[i]));
  return { frame, cloud, sky: summary(sky), perPass };
}
