// How one frame of film is exposed: `samples` steps through the time the shutter
// stands open, and one step over the time it is shut. Gives when each step ends,
// in seconds from the start of the frame, and how much of the clock it takes.
export function exposure(fps, samples, shutter) {
  if (samples === 1) return [{ at: 0, dt: 1 / fps }];
  const step = shutter / fps / samples;
  return Array.from({ length: samples }, (_, k) => ({ at: k * step, dt: k ? step : (1 - shutter) / fps + step }));
}

// Where in the open lens each step of a frame is taken, in parts of its radius: along a
// spiral that is as dense everywhere, so that one step lies beside the next.
export function pupil(samples) {
  return Array.from({ length: samples }, (_, k) => {
    const r = Math.sqrt((k + 0.5) / samples), turn = 2 * Math.sqrt(Math.PI * (k + 0.5));
    return [r * Math.cos(turn), r * Math.sin(turn)];
  });
}

// The steps of one frame added up as light, not as the codes that stand for it.
// One picture drawn once has edges like stairs, and a lens that moves blurs.
export function exposer(device, width, height) {
  const usage = GPUTextureUsage;
  const taken = device.createTexture({ size: [width, height], format: 'rgba8unorm-srgb',
    usage: usage.COPY_DST | usage.RENDER_ATTACHMENT | usage.TEXTURE_BINDING });
  const sum = device.createTexture({ size: [width, height], format: 'rgba16float',
    usage: usage.RENDER_ATTACHMENT | usage.TEXTURE_BINDING });
  const film = new OffscreenCanvas(width, height), context = film.getContext('webgpu');
  const format = 'rgba8unorm';
  context.configure({ device, format, alphaMode: 'opaque' });
  const pass = (code, target, blend) => device.createRenderPipeline({ layout: 'auto',
    vertex: { module: device.createShaderModule({ code: `
      @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
        return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);
      }` }) },
    fragment: { module: device.createShaderModule({ code }), targets: [{ format: target, blend }] } });
  const one = { operation: 'add', srcFactor: 'one', dstFactor: 'one' };
  const add = pass(`
    @group(0) @binding(0) var source: texture_2d<f32>;
    @fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f { return vec4f(textureLoad(source, vec2i(p.xy), 0).rgb, 1.0); }`,
    'rgba16float', { color: one, alpha: one });
  const print = pass(`
    @group(0) @binding(0) var source: texture_2d<f32>;
    fn grain(p: vec2f) -> f32 { return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715)))) - 0.5; }
    @fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {
      let sum = textureLoad(source, vec2i(p.xy), 0);
      let light = sum.rgb / sum.a;
      let code = select(1.055 * pow(light, vec3f(1.0 / 2.4)) - 0.055, light * 12.92, light <= vec3f(0.0031308));
      // (the sum is finer than eight bits: a smooth sky would show the steps)
      return vec4f(code + grain(p.xy) / 255.0, 1.0);
    }`, format);
  const bind = (pipeline, texture) => device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: texture.createView() }] });
  const taking = bind(add, taken), printing = bind(print, sum);
  let held = 0;
  const draw = (pipeline, group, view, loadOp) => {
    const encoder = device.createCommandEncoder();
    const run = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp, storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    run.setPipeline(pipeline);
    run.setBindGroup(0, group);
    run.draw(3);
    run.end();
    device.queue.submit([encoder.finish()]);
  };
  return {
    film,
    expose(canvas) {
      device.queue.copyExternalImageToTexture({ source: canvas }, { texture: taken }, [width, height]);
      draw(add, taking, sum.createView(), held++ ? 'load' : 'clear');
    },
    print() {
      draw(print, printing, context.getCurrentTexture().createView(), 'clear');
      held = 0;
      return film;
    },
  };
}
