// Field meshes scan the same cells with different ranges and species.
// Keep output ranges stable across cameras so the recorded draws stay valid.
export const FIELD_ROWS = 60; // 60 * 272 fits the minimum 16 KiB uniform binding.
const WORDS = 68;
class Streams {
  constructor(device, slots) {
    this.slots = slots;
    this.free = [{ first: 0, count: slots }];
    this.runs = [];
    const vertex = (label, size) => device.createBuffer({ label, size,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_SRC });
    this.matrix = vertex('field transforms', slots * 64);
    this.prior = vertex('field history', slots * 64);
    this.aux = vertex('field colours', slots * 16);
  }

  claim(record, count) {
    const i = this.free.findIndex(span => span.count >= count);
    if (i < 0) return false;
    const span = this.free[i], first = span.first;
    span.first += count;
    span.count -= count;
    if (!span.count) this.free.splice(i, 1);
    record.matrix = this.matrix;
    record.aux = this.aux;
    const slice = (buffer, bytes) => ({ buffer, offset: first * bytes, size: count * bytes });
    record.prior = record.block = slice(this.prior, 64);
    record.region = { page: this, first, count, matrix: slice(this.matrix, 64), aux: slice(this.aux, 16) };
    return true;
  }

  release({ first, count }) {
    const free = this.free;
    let at = 0;
    while (at < free.length && free[at].first < first) at++;
    if (first + count === free[at]?.first) count += free.splice(at, 1)[0].count;
    if (at && free[at - 1].first + free[at - 1].count === first) free[at - 1].count += count;
    else free.splice(at, 0, { first, count });
    return free[0].count === this.slots;
  }

  dispose() {
    this.matrix.destroy();
    this.prior.destroy();
    this.aux.destroy();
    for (const run of this.runs) run.uniform.destroy();
  }
}

export class FieldBatches {
  constructor(device) {
    this.device = device;
    this.pages = [];
    this.active = [];
  }

  allocate(record, count) {
    for (const page of this.pages) if (page.claim(record, count)) return;
    const page = new Streams(this.device, Math.max(65536, count));
    this.pages.push(page);
    page.claim(record, count);
  }

  release(record) {
    const { page } = record.region;
    if (page.release(record.region)) {
      this.pages.splice(this.pages.indexOf(page), 1);
      page.dispose();
    }
    record.region = record.run = record.aux = null;
  }

  stage(field, record, view, count) {
    const { page, first } = record.region, args = record.args.buffer;
    // Keep a short scan out of a dispatch many times its width.
    const width = Math.ceil(count / 64), bin = 31 - Math.clz32(width);
    let run = record.run;
    if (!run || run.field !== field || run.bin !== bin || run.n === FIELD_ROWS || run.page !== page || run.args !== args) {
      run = page.runs.find(r => r.field === field && r.bin === bin && r.args === args && r.n < FIELD_ROWS);
      if (!run) {
        const data = new Float32Array(FIELD_ROWS * WORDS);
        const uniform = this.device.createBuffer({ label: 'field view table', size: data.byteLength,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        run = { page, field, args, bin, uniform, data, words: new Uint32Array(data.buffer), groups: new Map(), n: 0, width: 0 };
        page.runs.push(run);
      }
      record.run = run;
    }
    if (!run.n) this.active.push(run);
    const offset = run.n++ * WORDS;
    run.data.set(view, offset);
    run.words[offset + 64] = first;
    run.words[offset + 65] = record.args.offset / 4 + 1;
    run.width = Math.max(run.width, width);
  }

  dispatch(pass, pipeline, owner, depth) {
    if (!this.active.length) return;
    pass.setPipeline(pipeline);
    for (const run of this.active) {
      const { page, field, args, uniform, groups } = run;
      const { cells, boxes, soil } = field, { woodStand, woodBed } = owner;
      let binding = groups.get(depth);
      if (!binding || binding.cells !== cells || binding.boxes !== boxes || binding.soil !== soil
          || binding.woodStand !== woodStand || binding.woodBed !== woodBed) {
        const buffers = [uniform, cells, boxes, soil, page.matrix, page.aux, owner.shelter, args, page.prior];
        const entries = buffers.map((buffer, binding) => ({ binding, resource: { buffer } }));
        entries.push({ binding: 9, resource: depth }, { binding: 10, resource: { buffer: owner.wood } },
          { binding: 11, resource: woodStand.createView() }, { binding: 12, resource: owner.woodSampler },
          { binding: 13, resource: woodBed.createView() }, { binding: 14, resource: { buffer: owner.strikes } });
        binding = { cells, boxes, soil, woodStand, woodBed,
          group: this.device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries }) };
        if (groups.size >= 3) groups.clear();
        groups.set(depth, binding);
      }
      this.device.queue.writeBuffer(uniform, 0, run.data, 0, run.n * WORDS);
      pass.setBindGroup(0, binding.group);
      pass.dispatchWorkgroups(run.width, run.n);
      run.width = run.n = 0;
    }
    this.active.length = 0;
  }

  dispose() {
    for (const page of this.pages) page.dispose();
    this.pages.length = 0;
  }
}
