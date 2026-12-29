// A compute pass normally sees the same textures for many frames. Keep one
// set per ping-pong slot and rebuild it only when a GPU resource changes.
export class AirBindings {
  constructor(device, label) {
    this.device = device;
    this.label = label;
    this.entries = [];
    this.slots = [];
    this.group = null;
  }

  set(binding, resource) {
    let entry = this.slots[binding];
    if (!entry) {
      entry = this.slots[binding] = { binding, resource };
      this.entries.push(entry);
    } else if (entry.resource === resource) return;
    else entry.resource = resource;
    this.group = null;
  }

  buffer(binding, buffer) {
    if (this.slots[binding]?.resource.buffer !== buffer) this.set(binding, { buffer });
  }

  texture(binding, texture, descriptor) {
    if (this.slots[binding]?.texture === texture) return;
    this.set(binding, texture.createView(descriptor));
    this.slots[binding].texture = texture;
  }

  bind(pass, pipeline) {
    if (this.pipeline !== pipeline || !this.group) {
      this.pipeline = pipeline;
      this.group = this.device.createBindGroup({
        label: this.label, layout: pipeline.getBindGroupLayout(0), entries: this.entries,
      });
    }
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.group);
  }

  clear() {
    this.entries.length = this.slots.length = 0;
    this.group = null;
  }
}

export function uniformViews(layout) {
  const buffer = new ArrayBuffer(layout.byteSize);
  return {
    buffer, bytes: new Uint8Array(buffer), f32: new Float32Array(buffer),
    i32: new Int32Array(buffer), u32: new Uint32Array(buffer),
  };
}
