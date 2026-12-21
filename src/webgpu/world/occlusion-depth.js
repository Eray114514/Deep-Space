// Current-frame farthest depth. With reversed Z, a single open pixel
// invalidates a tile as a complete occluder. Never use a previous frame.
const reduction = first => /* wgsl */`
@group(0) @binding(0) var source: ${first ? 'texture_depth_2d' : 'texture_2d<f32>'};
@group(0) @binding(1) var result: texture_storage_2d<r32float, write>;
@compute @workgroup_size(8,8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(result))) { return; }
  let stride = ${first ? '8u' : '2u'};
  let limit = textureDimensions(source);
  var d = 1.0;
  for (var y = 0u; y < stride; y++) {
    for (var x = 0u; x < stride; x++) {
      let p = id.xy * stride + vec2u(x,y);
      if (all(p < limit)) { d = min(d, textureLoad(source, vec2i(p), 0)${first ? '' : '.r'}); }
      else { d = 0.0; }
    }
  }
  textureStore(result, id.xy, vec4f(d));
}`;

// Clouds, rigid meshes and vegetation reduce different depth images but
// run the same two shaders. Share only immutable pipelines on one device.
const pipelines = new WeakMap();

export class OcclusionDepth {
  constructor(device, label, levels = 4) {
    this.device = device;
    this.label = label;
    this.levelCount = levels;
    let shared = pipelines.get(device);
    if (!shared) pipelines.set(device, shared = []);
    const count = levels > 1 ? 2 : 1;
    for (let i = shared.length; i < count; i++) {
      shared.push(device.createComputePipeline({ label: i ? 'occlusion reduction' : 'occlusion depth input',
        layout: 'auto', compute: { module: device.createShaderModule({ code: reduction(i === 0) }), entryPoint: 'main' } }));
    }
    this.pipelines = shared;
  }

  build(encoder, depth) {
    if (depth.sampleCount !== 1 || !(depth.usage & GPUTextureUsage.TEXTURE_BINDING)) return null;
    if (this.source !== depth) {
      this.texture?.destroy();
      const levels = this.levelCount;
      const align = 2 ** (levels - 1);
      const width = align * Math.ceil(depth.width / (8 * align)), height = align * Math.ceil(depth.height / (8 * align));
      this.texture = this.device.createTexture({ label: this.label + ' farthest opaque depth', size: [width,height],
        format: 'r32float', mipLevelCount: levels, usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
      this.view = this.texture.createView();
      let source = depth.createView();
      this.levels = Array.from({length: levels}, (_, i) => {
        const out = this.texture.createView({ baseMipLevel: i, mipLevelCount: 1 });
        const pipeline = this.pipelines[Number(i > 0)];
        const group = this.device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
          entries:[{binding:0,resource:source},{binding:1,resource:out}]});
        source = out;
        return { pipeline, group, x: Math.ceil((width >> i)/8), y: Math.ceil((height >> i)/8) };
      });
      this.source = depth;
    }
    for (const { pipeline, group, x, y } of this.levels) {
      const pass = encoder.beginComputePass({ label: this.label + ' min depth' });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0,group);
      pass.dispatchWorkgroups(x,y);
      pass.end();
    }
    return this.view;
  }

  dispose() {
    this.texture?.destroy();
    this.texture = this.view = this.source = this.levels = null;
  }
}

// Both visibility passes use the current view's reversed-Z pyramid.
export const behindDepthWGSL = /* wgsl */`
fn behind(c: vec4f, e: vec4f) -> bool {
  if (u.viewport.z == 0.0 || c.w <= e.w || c.z + e.z >= c.w - e.w) { return false; }
  let a = (c.xy-e.xy)/(c.w-e.w); let b = (c.xy+e.xy)/(c.w-e.w);
  let d = (c.xy-e.xy)/(c.w+e.w); let f = (c.xy+e.xy)/(c.w+e.w);
  let lo = clamp(min(a,d)*0.5+0.5, vec2f(0), vec2f(1));
  let hi = clamp(max(b,f)*0.5+0.5, vec2f(0), vec2f(1));
  let p = vec2u(vec2f(lo.x, 1.0-hi.y)*u.viewport.xy)/8u;
  let q = vec2u(vec2f(hi.x, 1.0-lo.y)*u.viewport.xy)/8u;
  let level = min(u32(ceil(log2(f32(max(max(q.x-p.x,q.y-p.y),1u))))), textureNumLevels(pyramid)-1u);
  let last = textureDimensions(pyramid,level)-1u;
  let p0 = min(p >> vec2u(level),last); let p1 = min(q >> vec2u(level),last);
  if (any(p1-p0 > vec2u(1))) { return false; }
  let z = min(min(textureLoad(pyramid,p0,level).x,textureLoad(pyramid,p1,level).x),
              min(textureLoad(pyramid,vec2u(p0.x,p1.y),level).x,textureLoad(pyramid,vec2u(p1.x,p0.y),level).x));
  return (c.z+e.z)/(c.w-e.w) + 1e-6 < z;
}
`;
