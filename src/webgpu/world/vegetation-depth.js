// Current-frame opaque depth precedes the plant draw. Reversed-depth sky is
// zero, so a single open pixel invalidates a tile as a complete occluder.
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

export class VegetationDepth {
  constructor(device) {
    this.device = device;
    this.pipelines = [true, false].map(first => device.createComputePipeline({ label: 'plant occlusion reduction',
      layout: 'auto', compute: { module: device.createShaderModule({ code: reduction(first) }), entryPoint: 'main' } }));
  }

  build(encoder, depth) {
    if (depth.sampleCount !== 1 || !(depth.usage & GPUTextureUsage.TEXTURE_BINDING)) return null;
    if (this.source !== depth) {
      this.texture?.destroy();
      const levels = 4;
      const width = 8 * Math.ceil(depth.width / 64), height = 8 * Math.ceil(depth.height / 64);
      this.texture = this.device.createTexture({ label: 'plant farthest opaque depth', size: [width,height],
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
      const pass = encoder.beginComputePass({label:'vegetation min depth'});
      pass.setPipeline(pipeline);
      pass.setBindGroup(0,group);
      pass.dispatchWorkgroups(x,y);
      pass.end();
    }
    return this.view;
  }
}
