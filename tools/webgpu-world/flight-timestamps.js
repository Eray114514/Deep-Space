// Installed inside the diagnostic page only. Tag real passes instead of
// submitting marker passes between them. Read back up to eight frames per
// batch; if all slots are busy, let the game proceed without a sample.
export function installFlightTimestamps() {
  const { nodePipeline: pipeline, renderer } = NMS._internals;
  const device = renderer.backend.device;
  if (!device.features.has('timestamp-query')) throw Error('Timestamp queries unavailable');
  const capacity = 2048, size = capacity * 8;
  const slots = Array.from({ length: 3 }, () => ({
    set: device.createQuerySet({ type: 'timestamp', count: capacity }),
    resolve: device.createBuffer({ size, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }),
    read: device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }),
    pending: null,
  }));
  const rows = [], errors = [];
  let slot, current, next = 0, batch = [], missed = 0;
  const flush = () => {
    if (!next) return;
    const active = slot, frames = batch;
    const encoder = device.createCommandEncoder();
    encoder.resolveQuerySet(active.set, 0, next, active.resolve, 0);
    encoder.copyBufferToBuffer(active.resolve, 0, active.read, 0, next * 8);
    device.queue.submit([encoder.finish()]);
    active.pending = active.read.mapAsync(GPUMapMode.READ).then(() => {
      const values = new BigUint64Array(active.read.getMappedRange());
      for (const { frame, pairs, skipped } of frames) {
        const passes = Object.create(null);
        let totalMs = 0, missing = 0;
        for (const [label, i] of pairs) {
          const a = values[i], b = values[i + 1];
          if (!a || b < a) { missing++; continue; }
          const ms = Number(b - a) / 1e6;
          passes[label] = (passes[label] || 0) + ms;
          totalMs += ms;
        }
        rows.push({ frame, totalMs, passes, measured: pairs.length - missing, skipped, missing });
      }
    }).catch(e => errors.push(String(e))).finally(() => {
      active.read.unmap();
      active.pending = null;
    });
    slot = null;
    next = 0;
    batch = [];
  };
  const restore = [];
  function override(object, key, value) {
    const descriptor = Object.getOwnPropertyDescriptor(object, key);
    restore.push(() => {
      if (descriptor) Object.defineProperty(object, key, descriptor);
      else delete object[key];
    });
    object[key] = value;
  }
  // Only wrap encoders created by this device during a synchronous submission.
  const create = device.createCommandEncoder;
  override(device, 'createCommandEncoder', function(...args) {
    const encoder = create.apply(this, args);
    if (!current) return encoder;
    const owner = current;
    for (const method of ['beginRenderPass', 'beginComputePass']) {
      const begin = encoder[method];
      encoder[method] = function(desc = {}) {
        if (current !== owner || desc.timestampWrites || next + 2 > capacity) {
          owner.skipped++;
          return begin.call(this, desc);
        }
        const index = next;
        next += 2;
        owner.pairs.push([desc.label || encoder.label || method, index]);
        return begin.call(this, { ...desc, timestampWrites: {
          querySet: slot.set, beginningOfPassWriteIndex: index, endOfPassWriteIndex: index + 1,
        } });
      };
    }
    return encoder;
  });
  const submit = pipeline.submitFrame;
  override(pipeline, 'submitFrame', function(...args) {
    slot ??= slots.find(s => !s.pending);
    if (!slot) { missed++; return submit.apply(this, args); }
    current = { frame: NMS.frame(), pairs: [], skipped: 0 };
    try { return submit.apply(this, args); }
    finally {
      if (current.pairs.length) batch.push(current);
      current = null;
      if (batch.length >= 8 || next >= capacity - 256) flush();
    }
  });
  window.stopFlightTimestamps = async () => {
    delete window.stopFlightTimestamps;
    for (const undo of restore) undo();
    try {
      flush();
      await Promise.all(slots.map(s => s.pending));
      if (errors.length || !rows.length) throw Error(errors.join(', ') || 'No GPU samples');
      return { missed, rows: rows.sort((a, b) => a.frame - b.frame) };
    } finally {
      for (const s of slots) { s.read.destroy(); s.resolve.destroy(); s.set.destroy(); }
    }
  };
}
