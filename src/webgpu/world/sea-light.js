// What the short waves of the sea do to the sun on its way to the sand: under a crest
// it is drawn together, under a trough spread, and on the bed lies a net of bright
// lines that runs with the waves.
//
// The shortest of the three tiles of the wind sea (sea-waves.js) is drawn as a mesh as
// the light sees it on the bed, every corner moved by as much as the water bends the ray
// there. Where the mesh is drawn together the light is stronger by as much, and where it
// folds over itself, both layers of it add up. So the net fits the waves one sees over
// it. Four of them, for four depths: they are the four channels of one picture.
//
// It lies in the pictures of water-ripples.js, two layers further on: the slopes of the
// waves, for the sight that is bent as it goes down, and the net.
import { SEA_TILES } from './sea-waves.js';
import { RIPPLE_CELLS, RIPPLE_FORMAT, RIPPLE_MIPS, SLOPE_LAYER, NET_LAYER, waterRipples, mipWGSL } from './water-ripples.js';

export const NET_TILE = SEA_TILES[2];
/** How far a ray goes aside on its way down for a slope of one, in metres, in each of the nets. */
export const NET_LENSES = [.035, .11, .33, 1.0];
/** ... and how much of that belongs to a metre of water: 1 - 1 / 1.333, of a small slope. */
export const BENDS = .25;
const N = RIPPLE_CELLS, CELLS = 256, RIM = 34, SIDE = CELLS + 2 * RIM;   // of the mesh, and what of it comes in from the next tile

const copyWGSL = /* wgsl */`
@group(0) @binding(0) var slopes: texture_2d<f32>;
@group(0) @binding(1) var into: texture_storage_2d<${RIPPLE_FORMAT}, write>;
@group(0) @binding(2) var tiled: sampler;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  textureStore(into, id.xy, vec4f(textureSampleLevel(slopes, tiled, (vec2f(id.xy) + 0.5) / ${N}.0, 0.0).xy, 0.0, 0.0));
}`;
const netWGSL = /* wgsl */`
override LENS: f32;
@group(0) @binding(0) var slopes: texture_2d<f32>;
struct Out { @builtin(position) at: vec4f, @location(0) was: vec2f }
@vertex fn corner(@builtin(vertex_index) i: u32) -> Out {
  let cell = vec2i(i32(i % ${SIDE + 1}u), i32(i / ${SIDE + 1}u)) - ${RIM};
  let lean = textureLoad(slopes, cell & vec2i(${CELLS - 1}), 0).xy; let was = (vec2f(cell) + 0.5) / ${CELLS}.0;
  let at = was + lean * (LENS / ${NET_TILE}); return Out(vec4f(at.x * 2.0 - 1.0, 1.0 - at.y * 2.0, 0.5, 1.0), was * ${N}.0);
}
@fragment fn light(in: Out) -> @location(0) vec4f {
  let a = dpdx(in.was); let b = dpdy(in.was); return vec4f(min(abs(a.x * b.y - a.y * b.x), 24.0));
}`;

const known = new WeakMap();
export function seaLight(device) {
  let it = known.get(device);
  if (!it) known.set(device, it = new SeaLight(device));
  return it;
}

class SeaLight {
  constructor(device) {
    this.device = device; this.pipes = null; this.ripples = waterRipples(device); this.seen = null; this.groups = null; this.ready = false;
    const module = (label, code) => device.createShaderModule({ label, code }), net = module('sea net', netWGSL);
    const compute = (label, code) => device.createComputePipelineAsync({ label, layout: 'auto', compute: { module: module(label, code), entryPoint: 'main' } });
    // One layout for the four, so that they share what they read
    this.layout = device.createBindGroupLayout({ label: 'sea net', entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, texture: { sampleType: 'unfilterable-float' } }] });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [this.layout] }), add = { srcFactor: 'one', dstFactor: 'one' };
    Promise.all([compute('sea net slopes', copyWGSL), compute('sea net mip', mipWGSL), ...NET_LENSES.map((lens, i) => device.createRenderPipelineAsync({ label: 'sea net', layout,
      vertex: { module: net, entryPoint: 'corner', constants: { LENS: lens } }, primitive: { topology: 'triangle-list' },
      fragment: { module: net, entryPoint: 'light', targets: [{ format: RIPPLE_FORMAT, writeMask: 1 << i, blend: { color: add, alpha: add } }] } }))])
      .then(([copy, mip, ...nets]) => { this.pipes = { copy, mip, nets }; }, (error) => { console.warn('no light under the sea', error); });
  }

  #allocate(sea) {
    const { device, ripples: { texture }, pipes } = this, index = new Uint32Array(SIDE * SIDE * 6);
    for (let y = 0, k = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) { const a = y * (SIDE + 1) + x, b = a + SIDE + 1; index.set([a, b, a + 1, a + 1, b, b + 1], k); k += 6; }
    this.count = index.length;
    this.index = device.createBuffer({ label: 'sea net', size: index.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(this.index, 0, index);
    const view = (from, baseArrayLayer, baseMipLevel) => from.createView({ dimension: '2d', baseArrayLayer, arrayLayerCount: 1, baseMipLevel, mipLevelCount: 1 });
    const group = (layout, label, ...resources) => device.createBindGroup({ label, layout, entries: resources.map((resource, binding) => ({ binding, resource })) });
    const tiled = device.createSampler({ addressModeU: 'repeat', addressModeV: 'repeat', magFilter: 'linear', minFilter: 'linear' });
    this.net = view(texture, NET_LAYER, 0);
    // (the sea keeps two frames of itself: whichever it has written last)
    this.groups = [2, 5].map((layer) => {
      const from = view(sea.slopes.texture, layer, 0);
      return { copy: group(pipes.copy.getBindGroupLayout(0), 'sea net slopes', from, view(texture, SLOPE_LAYER, 0), tiled), net: group(this.layout, 'sea net', from) };
    });
    this.mips = [SLOPE_LAYER, NET_LAYER].map((layer) => Array.from({ length: RIPPLE_MIPS - 1 }, (_, i) => ({ group: group(pipes.mip.getBindGroupLayout(0), 'sea net mip', view(texture, layer, i), view(texture, layer, i + 1)), size: Math.ceil((N >> i + 1) / 8) })));
    this.source = sea.slopes.texture;
  }

  /** The net of the sea as it is now. */
  step(sea) {
    if (!this.pipes || !sea.slopes.texture || sea.time === this.seen) return;
    if (this.source !== sea.slopes.texture) this.#allocate(sea);
    this.seen = sea.time;
    const { device, pipes } = this, groups = this.groups[sea.layer ? 1 : 0], encoder = device.createCommandEncoder({ label: 'sea net' });
    let pass = encoder.beginComputePass({ label: 'sea net' });
    const mips = (chain) => { pass.setPipeline(pipes.mip); for (const { group, size } of chain) { pass.setBindGroup(0, group); pass.dispatchWorkgroups(size, size); } };
    pass.setPipeline(pipes.copy); pass.setBindGroup(0, groups.copy); pass.dispatchWorkgroups(N / 8, N / 8); mips(this.mips[0]); pass.end();
    const drawn = encoder.beginRenderPass({ label: 'sea net', colorAttachments: [{ view: this.net, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    drawn.setBindGroup(0, groups.net); drawn.setIndexBuffer(this.index, 'uint32');
    for (const pipe of pipes.nets) { drawn.setPipeline(pipe); drawn.drawIndexed(this.count); }
    drawn.end();
    pass = encoder.beginComputePass({ label: 'sea net' }); mips(this.mips[1]); pass.end();
    device.queue.submit([encoder.finish()]); this.ready = true;
  }
}
