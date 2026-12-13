import * as THREE from 'three';
import { temporalFormats } from './temporal-material.js';

const vertex = /* wgsl */`
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0, 0.0, 1.0);
}`;
const resolve = /* wgsl */`
struct Params { reprojection: mat4x4f, projection: vec4f, jitterLayer: vec4f, effects: vec4f, invProjection: mat4x4f, previousCloud: mat4x4f, }
@group(0) @binding(0) var<uniform> u: Params;
@group(0) @binding(1) var vectors: texture_2d<f32>;
@group(0) @binding(2) var reaction: texture_2d<f32>;
@group(0) @binding(3) var composition: texture_2d<f32>;
@group(0) @binding(4) var tag: texture_2d<f32>;
@group(0) @binding(5) var visible: texture_depth_2d;
@group(0) @binding(6) var base: texture_2d<f32>;
@group(0) @binding(7) var composed: texture_2d<f32>;
@group(0) @binding(8) var deck: texture_2d<f32>;
@group(0) @binding(9) var cloud: texture_2d<f32>;
struct Surface { @location(0) motion: vec2f, @location(1) reactive: f32, @location(2) mask: f32, @location(3) depth: f32, }
fn isOpaqueLayer(z: f32, authored: f32) -> bool {
  if (u.jitterLayer.w > 0.5) {
    return authored != -1.0 && abs(authored - z) <= max(1e-10, 0.00001 * z);
  }
  return z > 0.0;
}
@fragment fn fs(@builtin(position) pixel: vec4f) -> Surface {
  let p = vec2i(pixel.xy);
  let z = textureLoad(visible,p,0);
  let authored = textureLoad(tag,p,0).x;
  let blend = textureLoad(composition,p,0).x;
  if (u.jitterLayer.z > 0.5) {
    let opaque = isOpaqueLayer(z, authored);
    // Keep world motion vectors and depth intact behind translucent foreground
    // overlays (cockpit windshield glazing, HUD combiner). Only opaque or
    // predominantly opaque foreground surfaces replace the world's reprojection.
    if (!opaque && (authored == -1.0 || blend < 0.5)) { discard; }
  }
  let size = vec2f(textureDimensions(visible));
  let uv = pixel.xy / size;
  let surfaceZ = select(z, authored, u.jitterLayer.z > 0.5 && z == 0.0 && authored > 0.0);
  let clip = vec4f(uv * vec2f(2,-2) + vec2f(-1,1), surfaceZ, 1);
  let prev = u.reprojection * clip;
  let cameraMotion = prev.xy / max(prev.w, 1e-8) * vec2f(0.5,-0.5) + 0.5 - (uv - u.jitterLayer.xy / size);
  let matched = abs(authored-z) <= max(1e-10, 0.00001*z) || (blend > 0.0 && authored >= z);
  var motion = select(clamp(cameraMotion, vec2f(-2), vec2f(2)), textureLoad(vectors,p,0).xy, matched);
  let a = textureLoad(base,p,0).rgb;
  let b = textureLoad(composed,p,0).rgb;
  let diff = abs(a-b) / (vec3f(0.2) + max(a,b));
  let contribution = max(diff.r,max(diff.g,diff.b)) * u.effects.x;
  let nodeOverlay = authored == -2.0;
  let fallback = select(0.3, 0.0, matched || (authored == -1.0 && z == 0.0));
  if (u.effects.y > 0.5) {
    let cloudUv = uv - u.jitterLayer.xy / size;
    let depths = textureLoad(deck,vec2i(cloudUv*vec2f(textureDimensions(deck))),0).zw;
    let transmission = textureLoad(cloud,vec2i(cloudUv*vec2f(textureDimensions(cloud))),0).a;
    let ray = normalize((u.invProjection * vec4f(clip.xy,1,1)).xyz);
    // Occlusion uses the mean range, but parallax follows the weighted
    // inverse range. Match the cloud resolve when a wisp crosses a far bank.
    let distance = mix(depths.x, depths.y, u.effects.z) * 1000.0;
    let sceneDistance = u.projection.y / max(z+u.projection.x,1e-14) / max(-ray.z,1e-5);
    if (depths.x > 0.0 && depths.x * 1000.0 < sceneDistance && transmission < 0.98) {
      let priorCloud = u.previousCloud * vec4f(ray * distance,1);
      let prevUv = priorCloud.xy / max(priorCloud.w,1e-8) * vec2f(0.5,-0.5) + 0.5;
      let cloudMotion = prevUv - cloudUv;
      motion = mix(motion,clamp(cloudMotion,vec2f(-2),vec2f(2)),1.0-transmission);
    }
  }
  let reactive = max(select(fallback,textureLoad(reaction,p,0).x,matched || nodeOverlay), contribution*0.55);
  let mask = max(select(fallback,blend,matched || nodeOverlay), contribution);
  let distance = u.projection.y / max(surfaceZ + u.projection.x, 1e-15);
  let mainZ = clamp(u.projection.w / max(distance,1e-8) - u.projection.z, 0.0, 1.0);
  return Surface(motion, reactive, mask, select(z, mainZ, u.jitterLayer.z > 0.5));
}`;
const overlayResolve = /* wgsl */`
struct Params { reprojection: mat4x4f, projection: vec4f, jitterLayer: vec4f, effects: vec4f, invProjection: mat4x4f, previousCloud: mat4x4f, }
@group(0) @binding(0) var<uniform> u: Params;
@group(0) @binding(1) var reaction: texture_2d<f32>;
@group(0) @binding(2) var composition: texture_2d<f32>;
@group(0) @binding(3) var tag: texture_2d<f32>;
@group(0) @binding(4) var visible: texture_depth_2d;
struct OverlaySurface { @location(0) motion: vec2f, @location(1) reactive: f32, @location(2) mask: f32, @location(3) depth: f32, }
@fragment fn fs(@builtin(position) pixel: vec4f) -> OverlaySurface {
  let p = vec2i(pixel.xy);
  let z = textureLoad(visible,p,0);
  let authored = textureLoad(tag,p,0).x;
  let blend = textureLoad(composition,p,0).x;
  let opaque = select(z > 0.0, authored != -1.0 && abs(authored - z) <= max(1e-10, 0.00001 * z), u.jitterLayer.w > 0.5);
  if (opaque || authored == -1.0 || blend >= 0.5) { discard; }
  let reactive = textureLoad(reaction,p,0).x;
  if (reactive <= 0.0 && blend <= 0.0) { discard; }
  return OverlaySurface(vec2f(0.0), reactive, blend, 0.0);
}`;
const MAX_BLEND = {
  color: { operation: 'max', srcFactor: 'one', dstFactor: 'one' },
  alpha: { operation: 'max', srcFactor: 'one', dstFactor: 'one' },
};

export class TemporalSurface {
  constructor(device) {
    this.device = device;
    this.images = [];
    this.viewsByCamera = new WeakMap();
    this.matrix = new THREE.Matrix4();
    this.shift = new THREE.Matrix4();
    this.projection = new THREE.Matrix4();
    this.data = new Float32Array(60);
    this.constants = device.createBuffer({size: 240, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST});
    const module = device.createShaderModule({label: 'FSR visible surface', code: vertex + resolve});
    this.pipeline = device.createRenderPipeline({layout: 'auto', vertex: {module, entryPoint: 'vs'},
      fragment: {module, entryPoint: 'fs', targets: temporalFormats.map(format => ({format}))}});
    const overlayModule = device.createShaderModule({label: 'FSR translucent overlay', code: vertex + overlayResolve});
    this.overlayPipeline = device.createRenderPipeline({layout: 'auto', vertex: {module: overlayModule, entryPoint: 'vs'},
      fragment: {module: overlayModule, entryPoint: 'fs', targets: temporalFormats.map((format, i) => (
        i === 1 || i === 2 ? { format, blend: MAX_BLEND } : { format, writeMask: 0 }
      ))}});
  }

  compose(inputs, state, camera, depth, base, color, layer = false, clouds = null, distortion = false, sharedDepth = false) {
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
    if (!layer) this.worldCamera = camera;
    if (last.valid && camera === this.worldCamera) this.matrix.multiply(this.shift.makeTranslation(
      c.origin.x-prev.origin.x, c.origin.y-prev.origin.y, c.origin.z-prev.origin.z));
    this.matrix.multiply(camera.matrixWorld).multiply(camera.projectionMatrixInverse);
    data.set(this.matrix.elements);
    data.set([camera.projectionMatrix.elements[10], camera.projectionMatrix.elements[14],
      c.projection.elements[10], c.projection.elements[14], inputs.jitter.x, inputs.jitter.y,
      Number(layer), Number(sharedDepth), !layer && base !== color ? (distortion ? 1 : 0.28) : 0,
      Number(!!clouds), clouds?.flight ?? 0, 0], 16);
    data.set(camera.projectionMatrixInverse.elements, 28);
    if (clouds) data.set(clouds.motionProjection.elements,44);
    device.queue.writeBuffer(this.constants, 0, data);
    const depthView = depth.createView();
    const entries = [{binding: 0, resource: {buffer: this.constants}}];
    [...inputs.views, depthView, base.createView(), color.createView(), (clouds?.deck || base).createView(), (clouds?.resolved || base).createView()].forEach((resource,i) => entries.push({binding:i+1,resource}));
    const group = device.createBindGroup({layout:this.pipeline.getBindGroupLayout(0), entries});
    const overlayGroup = layer ? device.createBindGroup({layout:this.overlayPipeline.getBindGroupLayout(0), entries: [
      {binding: 0, resource: {buffer: this.constants}},
      {binding: 1, resource: inputs.views[1]},
      {binding: 2, resource: inputs.views[2]},
      {binding: 3, resource: inputs.views[3]},
      {binding: 4, resource: depthView},
    ]}) : null;
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({colorAttachments:this.views.map(view => ({view,loadOp:layer?'load':'clear',storeOp:'store',clearValue:[0,0,0,0]}))});
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0,group);
    pass.draw(3);
    if (overlayGroup) {
      pass.setPipeline(this.overlayPipeline);
      pass.setBindGroup(0,overlayGroup);
      pass.draw(3);
    }
    pass.end();
    device.queue.submit([encoder.finish()]);
  }

  // Number of consecutive reprojected frames with usable correspondence.
  // This diagnostic is separate from the SDK's thin-feature lock strength.
  historyAge(valid) {
    const {device,images} = this, {width,height} = images[0];
    if (!this.age || this.age[0].width !== width || this.age[0].height !== height) {
      this.age?.forEach(t => t.destroy());
      this.age = [0,1].map(() => device.createTexture({label:'FSR history age',size:[width,height],format:'rg32float',
        usage:GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING}));
      this.ageIndex = 0;
      valid = false;
    }
    const last = this.age[this.ageIndex];
    const next = this.age[this.ageIndex = 1 - this.ageIndex];
    if (!this.agePipeline) {
      const module = device.createShaderModule({code:vertex + `
        @group(0) @binding(0) var motion: texture_2d<f32>;
        @group(0) @binding(1) var mask: texture_2d<f32>;
        @group(0) @binding(2) var depth: texture_2d<f32>;
        @group(0) @binding(3) var history: texture_2d<f32>;
        @fragment fn fs(@builtin(position) pixel: vec4f) -> @location(0) vec2f {
          let p = vec2i(pixel.xy);
          let size = vec2f(textureDimensions(depth));
          let previous = pixel.xy + textureLoad(motion,p,0).xy * size;
          let last = textureLoad(history,vec2i(clamp(previous,vec2f(0),size-1)),0).xy;
          let z = textureLoad(depth,p,0).x;
          let keep = all(previous>=vec2f(0)) && all(previous<size) && textureLoad(mask,p,0).x<0.5
            && abs(last.y-z) <= 0.1*max(z,0.000001);
          return vec2f(select(1.0,min(last.x+1,255),keep),z);
        }`});
      this.agePipeline = device.createRenderPipeline({layout:'auto',vertex:{module,entryPoint:'vs'},
        fragment:{module,entryPoint:'fs',targets:[{format:'rg32float'}]}});
    }
    const enc = device.createCommandEncoder();
    if (!valid) enc.beginRenderPass({colorAttachments:[{view:last.createView(),loadOp:'clear',storeOp:'store',clearValue:[0,0,0,0]}]}).end();
    const pass = enc.beginRenderPass({colorAttachments:[{view:next.createView(),loadOp:'clear',storeOp:'store',clearValue:[0,0,0,0]}]});
    pass.setPipeline(this.agePipeline);
    pass.setBindGroup(0,device.createBindGroup({layout:this.agePipeline.getBindGroupLayout(0),
      entries:[images[0],images[2],images[3],last].map((t,binding)=>({binding,resource:t.createView()}))}));
    pass.draw(3);
    pass.end();
    device.queue.submit([enc.finish()]);
    return next;
  }

  dispose() {
    this.age?.forEach(t => t.destroy());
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
      return vec4f(${index === 0 ? 'vec3f(0.5+v.xy*16,0.5)' : index === 3 ? 'vec3f(clamp(log2(1.0+v.r)/8.0,0,1))' : 'vec3f(v.x)'},1);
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
