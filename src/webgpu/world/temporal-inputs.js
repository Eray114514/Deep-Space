import { lightingFormats } from './lighting-surface.js';
import { temporalFormats } from './temporal-material.js';

const kinds = lighting => Object.fromEntries(['background','opaque','transparent'].map(phase => [
  phase, Array.from({length:8},(_,mask) => (phase==='transparent' ? 'temporal-blend' : 'temporal')
    + (lighting ? '-light:' : ':') + mask),
]));
const motionKinds = kinds(false);
const lightKinds = kinds(true);

// A frame may render one camera several times, with shadow or RTT passes in
// between. Snapshot once per presented view and keep the previous payload
// fixed for every draw in the current submission.
export function previousValues(owner, camera, frame, values) {
  owner.temporalHistory ??= new WeakMap();
  let pair = owner.temporalHistory.get(camera);
  if (!pair || pair.current.length !== values.length) {
    pair = { frame: frame.id, current: values.slice(), previous: values.slice() };
    owner.temporalHistory.set(camera, pair);
    return pair.previous;
  }
  if (pair.frame !== frame.id) {
    const scratch = pair.previous;
    pair.previous = pair.current;
    // On re-entry after culling, snap to this pose without allocating a
    // third snapshot for every returning object and material.
    if (pair.frame !== frame.previousId) pair.previous.set(values);
    pair.current = scratch;
    pair.frame = frame.id;
  }
  pair.current.set(values);
  return pair.previous;
}

// The same for a drawn object, whose second matrix takes it to the eye. One
// that was not drawn last frame has no matrix of that time to go by. It is
// taken to have stood where it stands: frame.still says how such a thing moved
// past the eye since. Without it a tile of ground that comes into being under
// a fast ship has no motion at all, and is painted over with whatever was at
// that place of the picture a frame ago. stands: that is so in every frame,
// though its matrix may leap (the sea is laid out anew round the ship).
export function previousObject(owner, camera, frame, values, stands = false) {
  const pair = owner.temporalHistory?.get(camera), known = !stands && pair && (pair.frame === frame.id || pair.frame === frame.previousId);
  const before = previousValues(owner, camera, frame, values);
  if (known || !frame.still || frame.eye !== camera) return before;
  const m = frame.still.elements;
  for (let c = 16; c < 32; c += 4) for (let r = 0; r < 4; r++) {
    before[c + r] = m[r] * values[c] + m[4 + r] * values[c + 1] + m[8 + r] * values[c + 2] + m[12 + r] * values[c + 3];
  }
  return before;
}

const BASE_LABELS = ['motion', 'reactive', 'composition', 'surface depth'];
const LIGHTING_LABELS = ['material', 'probe specular'];

export class TemporalInputs {
  constructor(device) {
    this.device = device;
    this.images = [];
    this.baseImages = [];
    this.lightingImages = [];
    this.baseViews = [];
    this.lightingViews = [];
  }

  begin(width, height, valid, jitter, lighting = false, deferClear = false) {
    const resized = this.width !== width || this.height !== height;
    const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC;
    if (resized) {
      this.dispose();
      this.width = width;
      this.height = height;
      this.baseImages = temporalFormats.map((format, i) => this.device.createTexture({
        label: 'FSR ' + BASE_LABELS[i], size: [width, height], format, usage,
      }));
      this.baseViews = this.baseImages.map(t => t.createView());
    }
    if (resized || this.lighting !== lighting) {
      if (lighting && !this.lightingImages.length) {
        this.lightingImages = lightingFormats.map((format, i) => this.device.createTexture({
          label: 'FSR ' + LIGHTING_LABELS[i], size: [width, height], format, usage,
        }));
        this.lightingViews = this.lightingImages.map(t => t.createView());
      }
      this.lighting = lighting;
      this.kinds = lighting ? lightKinds : motionKinds;
      this.formats = lighting ? [...temporalFormats, ...lightingFormats] : temporalFormats;
      this.images = lighting ? [...this.baseImages, ...this.lightingImages] : this.baseImages;
      this.drawViews = lighting ? [...this.baseViews, ...this.lightingViews] : this.baseViews;
      this.initial = this.drawViews.map((view, i) => ({ view, clearValue: [i === 3 ? -1 : 0, 0, 0, 0],
        loadOp: 'clear', storeOp: 'store' }));
      this.preserved = this.drawViews.map(view => ({ view, loadOp: 'load', storeOp: 'store' }));
      this.views = this.baseViews;
    }
    // A numeric identity avoids keeping a linked list of old frame objects.
    const lastId = this.frame?.id ?? 0;
    this.frame = { id: lastId + 1, previousId: valid && lastId ? lastId : -1 };
    this.jitter = jitter;
    this.clear(deferClear);
  }

  // Fold initialization into the first native colour pass. A view with
  // only three.js objects still needs valid empty masks and a -1 depth tag.
  clear(defer = false) {
    this.clearPending = true;
    if (!defer) this.flushClear();
  }

  attachments() {
    if (!this.clearPending) return this.preserved;
    this.clearPending = false;
    return this.initial;
  }

  flushClear() {
    if (!this.clearPending) return;
    const encoder = this.device.createCommandEncoder();
    encoder.beginRenderPass({ label: 'empty temporal layer', colorAttachments: this.attachments() }).end();
    this.device.queue.submit([encoder.finish()]);
  }

  // Three's blended decals and sprites can change HDR without writing depth.
  // Capture their visible contribution between the two native draw phases.
  captureNodeColor(color) {
    if (!this.nodeColor || this.nodeColor.width !== color.width || this.nodeColor.height !== color.height) {
      this.nodeColor?.destroy();
      this.nodeColor = this.device.createTexture({ label: 'FSR before node materials',
        size: [color.width, color.height], format: color.format,
        usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING });
    }
    const encoder = this.device.createCommandEncoder();
    encoder.copyTextureToTexture({ texture: color }, { texture: this.nodeColor }, [color.width, color.height]);
    this.device.queue.submit([encoder.finish()]);
  }

  markNodeColor(color) {
    if (!this.nodePipeline) {
      const module = this.device.createShaderModule({ code: /* wgsl */`
        @group(0) @binding(0) var before: texture_2d<f32>;
        @group(0) @binding(1) var after: texture_2d<f32>;
        @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
          return vec4f(vec2f(f32((i<<1u)&2u),f32(i&2u))*2.0-1.0,0.0,1.0);
        }
        struct Result { @location(0) reactive: f32, @location(1) composition: f32, @location(2) tag: f32 }
        @fragment fn fs(@builtin(position) p: vec4f) -> Result {
          let a = textureLoad(before,vec2i(p.xy),0).rgb;
          let b = textureLoad(after,vec2i(p.xy),0).rgb;
          let diff = abs(a-b)/(vec3f(0.05)+max(a,b));
          let amount = min(1.0,max(diff.r,max(diff.g,diff.b)));
          if (amount < 1.0/255.0) { discard; }
          return Result(amount,amount,-2.0);
        }` });
      this.nodePipeline = this.device.createRenderPipeline({ layout: 'auto', vertex: { module, entryPoint: 'vs' },
        fragment: { module, entryPoint: 'fs', targets: temporalFormats.slice(1).map(format => ({ format })) } });
    }
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginRenderPass({ colorAttachments: this.views.slice(1).map(view => ({
      view, loadOp: 'load', storeOp: 'store' })) });
    pass.setPipeline(this.nodePipeline);
    pass.setBindGroup(0, this.device.createBindGroup({ layout: this.nodePipeline.getBindGroupLayout(0), entries: [
      { binding: 0, resource: this.nodeColor.createView() }, { binding: 1, resource: color.createView() },
    ] }));
    pass.draw(3);
    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }

  dispose() {
    this.nodeColor?.destroy();
    this.nodeColor = null;
    this.baseImages.forEach(t => t.destroy());
    this.lightingImages.forEach(t => t.destroy());
    this.baseImages = [];
    this.lightingImages = [];
    this.baseViews = [];
    this.lightingViews = [];
    this.images = [];
    this.initial = this.preserved = this.views = this.drawViews = null;
    this.width = this.height = 0;
    this.lighting = undefined;
    this.clearPending = false;
  }
}
