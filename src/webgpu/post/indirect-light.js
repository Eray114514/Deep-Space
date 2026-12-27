import { surfaceCodec } from '../world/lighting-surface.js';
import { LocalTransport } from './local-transport.js';

const triangle = /* wgsl */`
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((i<<1u)&2u),f32(i&2u))*2.0-1.0,0,1);
}`;

const debugModes = ['normal', 'roughness', 'metalness','diffuse','reflection'];

export class IndirectLight {
  constructor(renderer, options) {
    this.renderer = renderer;
    this.debug = debugModes.includes(options.debug) ? options.debug : null;
    this.requested = options;
    this.setQuality(options);
    this.fade = 1;
    this.groundShare = 0.30;
    this.transport = new LocalTransport(this);
    this.pipelines = new Map();
    this.pendingPipelines = new Map();
  }

  get enabled() { return !!this.debug || this.diffuse || this.reflections; }
  get device() { return this.renderer.backend.device; }

  setQuality({stride=2,taps=8,traceSteps=48}) {
    this.stride = stride || 2;
    this.taps = taps || 4;
    this.traceSteps = traceSteps;
    this.diffuse = !!this.requested.diffuse && stride>0 && taps>0;
    this.reflections = !!this.requested.reflections && traceSteps>0;
  }

  // ready: asked only when this view would be the first to be lit in full.
  beginView(camera, cameraMode, suspended, ready = null) {
    this.mainCamera = camera;
    const proximity = this.lightingFrame?.proximity ?? 0;
    const t = Math.min(1,Math.max(0,(proximity-0.90)/0.08));
    const cabin = cameraMode?.startsWith('shipwalk/');
    const indoor = this.indoor = cabin || (cameraMode?.endsWith('/cockpit')
      && !cameraMode.startsWith('walk/') && !cameraMode.startsWith('skydive/'));
    let target = suspended ? 0 : indoor ? 1 : t*t*(3-2*t);
    // Switched off it never becomes active, and would ask again on every frame.
    if (target > 0 && this.enabled && !this.active && ready && !ready()) target = this.fade = 0;
    const now = performance.now();
    const step = Math.min(1,(now-(this.lastTime ?? now-300))/220);
    this.fade += Math.sign(target-this.fade)*Math.min(step,Math.abs(target-this.fade));
    this.lastTime = now;
    // Keep the entire sky integral on the receiver. A screen-space miss,
    // silhouette or rejected history must never remove indirect daylight.
    // Only the cabin's baked fill reserves a share for the fixtures.
    this.fillShare = this.fade * (indoor ? 0.12 : 0);
    this.groundShare = cabin ? 0.30 : 1 / Math.PI;
    const active = this.enabled && ((!suspended && !!this.debug) || this.fade>0);
    if (!active && this.active) this.transport.dispose();
    this.active = active;
    return active;
  }

  prewarmPipeline(label, code, formats) {
    if (this.pipelines.has(label)) return Promise.resolve(this.pipelines.get(label));
    if (this.pendingPipelines.has(label)) return this.pendingPipelines.get(label);
    const module = this.device.createShaderModule({ label, code: triangle + code });
    const promise = this.device.createRenderPipelineAsync({ label, layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: formats.map(f => typeof f === 'string' ? { format: f } : f) } })
      .then(pipe => {
        if (!this.pipelines.has(label)) this.pipelines.set(label, pipe);
        this.pendingPipelines.delete(label);
        return this.pipelines.get(label);
      }).catch(error => {
        this.pendingPipelines.delete(label);
        throw error;
      });
    this.pendingPipelines.set(label, promise);
    return promise;
  }

  async prewarm() {
    if (!this.enabled) return;
    await this.transport.prewarm();
  }

  pipeline(label, code, formats) {
    let pipe = this.pipelines.get(label);
    if (!pipe) {
      const module = this.device.createShaderModule({ label, code: triangle + code });
      pipe = this.device.createRenderPipeline({ label, layout: 'auto', vertex: { module, entryPoint: 'vs' },
        fragment: { module, entryPoint: 'fs', targets: formats.map(f => typeof f === 'string' ? {format:f} : f) } });
      this.pipelines.set(label, pipe);
    }
    return pipe;
  }

  draw(encoder, pipeline, resources, colors, load = false) {
    const pass = encoder.beginRenderPass({ label: pipeline.label, colorAttachments: colors.map(view => ({
      view, loadOp: load ? 'load' : 'clear', storeOp: 'store', clearValue: [0,0,0,0],
    })) });
    const group = this.device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
      entries: resources.map((resource, binding) => ({ binding, resource })) });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.draw(3);
    pass.end();
  }

  debugTarget(width,height) {
    if (this.debugImage?.width !== width || this.debugImage.height !== height) {
      this.debugImage?.destroy();
      this.debugImage = this.device.createTexture({ label: 'lighting debug', size: [width,height], format: 'rgba8unorm',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    }
    return this.debugImage;
  }

  apply(world, target, camera, inputs, state, layer = null) {
    if (!this.debug || this.debug==='diffuse' || this.debug==='reflection') {
      return this.transport.apply(world,target,camera,inputs,state,layer);
    }
    this.debugTarget(target.width,target.height);
    const code = surfaceCodec + /* wgsl */`
      @group(0) @binding(0) var material: texture_2d<u32>;
      @group(0) @binding(1) var tag: texture_2d<f32>;
      @group(0) @binding(2) var depth: texture_depth_2d;
      @fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {
        let xy=vec2i(p.xy);
        let data=textureLoad(material,xy,0).xy;
        let z=textureLoad(tag,xy,0).x;
        if (z <= 0.0 || z < textureLoad(depth,xy,0)*0.99999 || data.y>>24u == 0u) { discard; }
        let m=unpack4x8unorm(data.x);
        return vec4f(${this.debug === 'normal' ? 'octDecode(m.xy)*0.5+0.5' : this.debug === 'roughness' ? 'vec3f(m.z)' : 'vec3f(m.w)'},1);
      }`;
    const pipe = this.pipeline('lighting debug ' + this.debug, code, ['rgba8unorm']);
    const encoder = this.device.createCommandEncoder();
    this.draw(encoder,pipe,[inputs.drawViews[4],inputs.views[3],world.gpuTexture(target.depthTexture).createView()],
      [this.debugImage.createView()], layer !== null);
    this.device.queue.submit([encoder.finish()]);
  }

  presentDebug() {
    this.renderer.setRenderTarget(null);
    const canvas = this.renderer.getContext().getCurrentTexture();
    const pipe = this.pipeline('present lighting debug ' + canvas.format, /* wgsl */`
      @group(0) @binding(0) var img: texture_2d<f32>;
      @group(0) @binding(1) var<uniform> size: vec2f;
      @fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {
        return vec4f(textureLoad(img,vec2i(p.xy/size*vec2f(textureDimensions(img))),0).rgb,1);
      }`, [canvas.format]);
    this.debugSize ??= this.device.createBuffer({size: 8, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST});
    this.device.queue.writeBuffer(this.debugSize,0,new Float32Array([canvas.width,canvas.height]));
    const encoder = this.device.createCommandEncoder();
    this.draw(encoder,pipe,[this.debugImage.createView(),{buffer:this.debugSize}],[canvas.createView()]);
    this.device.queue.submit([encoder.finish()]);
    return null;
  }

  dispose() {
    this.transport.dispose();
    this.debugImage?.destroy();
    this.debugSize?.destroy();
  }
}
