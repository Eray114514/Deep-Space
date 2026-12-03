import * as THREE from 'three';
import { temporalFormats } from './temporal-material.js';

const vertex = /* wgsl */`
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0, 0.0, 1.0);
}`;
const resolve = /* wgsl */`
struct Params { reprojection: mat4x4f, projection: vec4f, jitterLayer: vec4f, effects: vec4f, }
@group(0) @binding(0) var<uniform> u: Params;
@group(0) @binding(1) var vectors: texture_2d<f32>;
@group(0) @binding(2) var reaction: texture_2d<f32>;
@group(0) @binding(3) var composition: texture_2d<f32>;
@group(0) @binding(4) var tag: texture_2d<f32>;
@group(0) @binding(5) var visible: texture_depth_2d;
@group(0) @binding(6) var base: texture_2d<f32>;
@group(0) @binding(7) var composed: texture_2d<f32>;
struct Surface { @location(0) motion: vec2f, @location(1) reactive: f32, @location(2) mask: f32, @location(3) depth: f32, }
@fragment fn fs(@builtin(position) pixel: vec4f) -> Surface {
  let p = vec2i(pixel.xy);
  let z = textureLoad(visible,p,0);
  let authored = textureLoad(tag,p,0).x;
  let blend = textureLoad(composition,p,0).x;
  if (u.jitterLayer.z > 0.5 && z == 0.0 && authored < 0.0) { discard; }
  let size = vec2f(textureDimensions(visible));
  let uv = pixel.xy / size;
  let clip = vec4f(uv * vec2f(2,-2) + vec2f(-1,1), z, 1);
  let prev = u.reprojection * clip;
  let cameraMotion = prev.xy / max(prev.w, 1e-8) * vec2f(0.5,-0.5) + 0.5 - (uv - u.jitterLayer.xy / size);
  let matched = abs(authored-z) <= max(1e-10, 0.00001*z) || (blend > 0.0 && authored >= z);
  let motion = select(clamp(cameraMotion, vec2f(-2), vec2f(2)), textureLoad(vectors,p,0).xy, matched);
  let a = textureLoad(base,p,0).rgb;
  let b = textureLoad(composed,p,0).rgb;
  let diff = abs(a-b) / (vec3f(0.2) + max(a,b));
  let contribution = max(diff.r,max(diff.g,diff.b)) * u.effects.x;
  let fallback = select(0.3, 0.0, matched || (authored < 0.0 && z == 0.0));
  let reactive = max(select(fallback,textureLoad(reaction,p,0).x,matched), contribution*0.55);
  let mask = max(select(fallback,blend,matched), contribution);
  let distance = u.projection.y / max(z + u.projection.x, 1e-15);
  let mainZ = clamp(u.projection.w / max(distance,1e-8) - u.projection.z, 0.0, 1.0);
  return Surface(motion, reactive, mask, select(z, mainZ, u.jitterLayer.z > 0.5));
}`;

export class TemporalSurface {
  constructor(device) {
    this.device = device;
    this.images = [];
    this.viewsByCamera = new WeakMap();
    this.matrix = new THREE.Matrix4();
    this.shift = new THREE.Matrix4();
    this.projection = new THREE.Matrix4();
    this.data = new Float32Array(28);
    this.constants = device.createBuffer({size: 112, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST});
    const module = device.createShaderModule({label: 'FSR visible surface', code: vertex + resolve});
    this.pipeline = device.createRenderPipeline({layout: 'auto', vertex: {module, entryPoint: 'vs'},
      fragment: {module, entryPoint: 'fs', targets: temporalFormats.map(format => ({format}))}});
  }

  compose(inputs, state, camera, depth, base, color, layer = false) {
    const {device, data} = this;
    if (this.images[0]?.width !== depth.width || this.images[0]?.height !== depth.height) {
      this.images.forEach(t => t.destroy());
      this.images = temporalFormats.map(format => device.createTexture({label: 'FSR resolved ' + format,
        size: [depth.width, depth.height], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING}));
      this.views = this.images.map(t => t.createView());
    }
    const c = state.current, prev = state.previous;
    let last = this.viewsByCamera.get(camera);
    if (!last) this.viewsByCamera.set(camera, last = { vp: new THREE.Matrix4(), current: new THREE.Matrix4() });
    if (last.frame !== inputs.frame.id) {
      last.vp.copy(last.current);
      last.valid = last.frame === inputs.frame.previousId;
      last.frame = inputs.frame.id;
    }
    this.projection.copy(camera.projectionMatrix);
    this.projection.elements[8] -= c.jitterNdc.x;
    this.projection.elements[9] -= c.jitterNdc.y;
    last.current.multiplyMatrices(this.projection, camera.matrixWorldInverse);
    this.matrix.copy(last.valid ? last.vp : last.current);
    if (last.valid && !layer) this.matrix.multiply(this.shift.makeTranslation(
      c.origin.x-prev.origin.x, c.origin.y-prev.origin.y, c.origin.z-prev.origin.z));
    this.matrix.multiply(camera.matrixWorld).multiply(camera.projectionMatrixInverse);
    data.set(this.matrix.elements);
    data.set([camera.projectionMatrix.elements[10], camera.projectionMatrix.elements[14],
      c.projection.elements[10], c.projection.elements[14], inputs.jitter.x, inputs.jitter.y,
      Number(layer), 0, Number(!layer && base !== color), 0, 0, 0], 16);
    device.queue.writeBuffer(this.constants, 0, data);
    const entries = [{binding: 0, resource: {buffer: this.constants}}];
    [...inputs.views, depth.createView(), base.createView(), color.createView()].forEach((resource,i) => entries.push({binding:i+1,resource}));
    const group = device.createBindGroup({layout:this.pipeline.getBindGroupLayout(0), entries});
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({colorAttachments:this.views.map(view => ({view,loadOp:layer?'load':'clear',storeOp:'store',clearValue:[0,0,0,0]}))});
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0,group);
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
  }

  dispose() {
    this.images.forEach(t => t.destroy());
    this.constants.destroy();
  }
}

export function drawTemporalDebug(device, target, images, history, mode) {
  const index = ['motion', 'reactive', 'composition', 'history'].indexOf(mode);
  if (index < 0) return false;
  const source = index === 3 ? history : images[index];
  const shader = /* wgsl */`
    @group(0) @binding(0) var source: texture_2d<f32>;
    @fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {
      let v = textureLoad(source,vec2i(p.xy * vec2f(textureDimensions(source)) / vec2f(${target.width},${target.height})),0);
      return vec4f(${index === 0 ? 'vec3f(0.5+v.xy*16,0.5)' : index === 3 ? 'vec3f(clamp(v.a,0,1))' : 'vec3f(v.x)'},1);
    }`;
  const cache = debugPipelines.get(device) ?? new Map();
  debugPipelines.set(device,cache);
  let pipeline = cache.get(shader);
  if (!pipeline) {
    const module = device.createShaderModule({code:vertex+shader});
    pipeline = device.createRenderPipeline({layout:'auto',vertex:{module,entryPoint:'vs'},fragment:{module,entryPoint:'fs',targets:[{format:target.format}]}});
    cache.set(shader,pipeline);
  }
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginRenderPass({colorAttachments:[{view:target.createView(),loadOp:'clear',storeOp:'store',clearValue:[0,0,0,0]}]});
  pass.setPipeline(pipeline);
  pass.setBindGroup(0,device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:source.createView()}]}));
  pass.draw(3);
  pass.end();
  device.queue.submit([encoder.finish()]);
  return true;
}
const debugPipelines = new WeakMap();

