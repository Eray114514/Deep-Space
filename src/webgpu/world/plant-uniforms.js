import { sameWords } from '../post/wgsl-pass.js';

// Each species has its own wind, scale and previous-frame values. Keep its
// binding at a stable aligned offset, but send adjacent records to the queue
// together. Pages own no meshes or materials, even after changing planets.
export class PlantUniforms {
  constructor(device) {
    this.device = device;
    this.pages = [];
    this.frame = 0;
  }

  claim(size, phase) {
    let page, index;
    for (const candidate of this.pages) {
      if (candidate.size !== size || candidate.phase !== phase) continue;
      index = candidate.slots.findIndex(slot => !slot || slot.seen < this.frame - 1);
      if (index >= 0) { page = candidate; break; }
    }
    if (!page) {
      const alignment = this.device.limits.minUniformBufferOffsetAlignment;
      const stride = Math.ceil(size / alignment) * alignment;
      const count = Math.max(1, Math.min(64, Math.floor(128 * 1024 / stride)));
      const data = new ArrayBuffer(count * stride);
      const buffer = this.device.createBuffer({ label: 'wgsl-world.plant-pairs', size: data.byteLength,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      page = { size, phase, stride, buffer, data, slots: new Array(count), start: Infinity, end: 0 };
      this.pages.push(page);
      index = 0;
    }
    const offset = page.stride * index;
    if (page.slots[index]) page.slots[index].live = false;
    return page.slots[index] = {
      live: true, page, words: new Uint32Array(page.data, offset, size / 4),
      resource: { buffer: page.buffer, offset, size },
    };
  }

  stage(binding, words, phase) {
    let slot = binding.plantSlot;
    if (!slot?.live) {
      slot = binding.plantSlot = this.claim(words.byteLength, phase);
      binding.materialGroup = null;
    } else if (sameWords(slot.words, words)) {
      slot.seen = this.frame;
      return;
    }
    slot.seen = this.frame;
    const { page, resource } = slot;
    slot.words.set(words);
    page.start = Math.min(page.start, resource.offset);
    page.end = Math.max(page.end, resource.offset + resource.size);
  }

  flush() {
    for (const page of this.pages) {
      if (!page.end) continue;
      this.device.queue.writeBuffer(page.buffer, page.start, page.data, page.start, page.end - page.start);
      page.start = Infinity;
      page.end = 0;
    }
  }

  dispose() {
    for (const page of this.pages) page.buffer.destroy();
    this.pages.length = 0;
  }
}
