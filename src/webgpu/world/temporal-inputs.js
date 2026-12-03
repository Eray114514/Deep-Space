import { temporalFormats } from './temporal-material.js';

// A frame may render one camera several times, with shadow or RTT passes in
// between. Snapshot once per presented view and keep the previous payload
// fixed for every draw in the current submission.
export function previousValues(owner, camera, frame, values) {
  owner.temporalHistory ??= new WeakMap();
  let pair = owner.temporalHistory.get(camera);
  if (!pair || pair.current.length !== values.length) {
    pair = { current: values.slice(), previous: values.slice() };
    owner.temporalHistory.set(camera, pair);
  }
  if (pair.frame !== frame.id) {
    const scratch = pair.previous;
    pair.previous = pair.frame === frame.previousId ? pair.current : values.slice();
    pair.current = scratch;
    pair.frame = frame.id;
  }
  pair.current.set(values);
  return pair.previous;
}

export class TemporalInputs {
  constructor(device) {
    this.device = device;
    this.images = [];
  }

  begin(width, height, valid, jitter) {
    if (this.width !== width || this.height !== height) {
      this.dispose();
      this.width = width;
      this.height = height;
      this.images = temporalFormats.map((format, i) => this.device.createTexture({
        label: 'FSR ' + ['motion', 'reactive', 'composition', 'surface depth'][i],
        size: [width, height], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
      }));
      this.views = this.images.map(t => t.createView());
    }
    // A numeric identity avoids keeping a linked list of old frame objects.
    this.frame = { id: (this.frame?.id || 0) + 1, previousId: valid ? this.frame?.id : -1 };
    this.jitter = jitter;
    this.clear();
  }

  clear() {
    const encoder = this.device.createCommandEncoder();
    encoder.beginRenderPass({colorAttachments: this.views.map((view, i) => ({ view,
      clearValue: [i === 3 ? -1 : 0, 0, 0, 0], loadOp: 'clear', storeOp: 'store' }))}).end();
    this.device.queue.submit([encoder.finish()]);
  }

  dispose() {
    this.images.forEach(t => t.destroy());
    this.images = [];
  }
}
