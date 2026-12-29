// This file is part of the FidelityFX SDK.
//
// Copyright (C) 2026 Advanced Micro Devices, Inc.
// 
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files(the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and /or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions :
//
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
// THE SOFTWARE.

import { bindings } from './bindings.js';
import { lensLayout, withFarLens } from './far-lens.js';

export function jitterPhaseCount(renderWidth, displayWidth) {
  return Math.floor(8 * (displayWidth / renderWidth) ** 2);
}

function halton(index, base) {
  let fraction = 1, value = 0;
  while (index > 0) {
    fraction = Math.fround(fraction / base);
    value = Math.fround(value + Math.fround((index % base) * fraction));
    index = Math.floor(index / base);
  }
  return value;
}

// Projection displacement in render pixels, +X right, +Y down. A texel
// samples the unjittered scene at (texelCenter - jitter) / renderSize.
export function jitterOffset(frame, phaseCount) {
  if (!Number.isInteger(phaseCount) || phaseCount < 1 || !Number.isInteger(frame) || frame < 0) {
    throw new RangeError('Expected a positive phase count and nonnegative frame index');
  }
  const i = frame % phaseCount + 1;
  return [Math.fround(halton(i, 2) - 0.5), Math.fround(halton(i, 3) - 0.5)];
}

// Only these intermediates write constant zeroes and one to the spare
// lanes. A sampled R or RG texture supplies the same missing components.
// Keep the original precision, including both halves of a motion vector.
const narrowFormats = {
  current_luma: 'r16float',
  farthest_depth: 'r16float',
  farthest_depth_mip1: 'r16float',
  luma_instability: 'r16float', // shares farthest_depth
  dilated_motion_vectors: 'rg16float',
  accumulation: 'r8unorm',
  shading_change: 'r8unorm',
  new_locks: 'r8unorm',
};

function storageCode(device, code) {
  if (!device.features?.has('texture-formats-tier1')) return code;
  return code.replace(/(var rw_(\w+)_0\s*:\s*texture_storage_2d<)(\w+)/g,
    (match, prefix, name) => narrowFormats[name] ? prefix + narrowFormats[name] : match);
}

async function makePipeline(device, label, code, constants = {}) {
  const module = device.createShaderModule({ label, code });
  return device.createComputePipelineAsync({ label, layout: 'auto', compute: { module, entryPoint: 'CS', constants } });
}

// Raw GPUDevice and GPUTexture inputs. Each dispatch submits its own complete
// command buffer so later uniform writes cannot overtake earlier frames.
export class FsrUpscaler {
  static async create(device) {
    const pipelines = {};
    await Promise.all(Object.keys(bindings).map(async name => {
      const file = await fetch(new URL('./' + name + '.wgsl', import.meta.url));
      if (!file.ok) throw new Error('Cannot load FSR shader ' + name);
      const code = storageCode(device, await file.text());
      pipelines[name] = await makePipeline(device, name, code);
      if (name === 'rcas') pipelines.lens = await makePipeline(device, 'rcas.lens', withFarLens(code));
      if (name === 'accumulate') pipelines.sharpen = await makePipeline(device, 'accumulate.sharpen', code, { applySharpening: true });
      if (name === 'prepare-inputs') {
        // A depth attachment returns a scalar, an R32Float color copy returns
        // vec4. Both are unfiltered single-sample loads with the same value.
        const depthCode = code.replace('r_input_depth_0 : texture_2d<f32>', 'r_input_depth_0 : texture_depth_2d')
          .replace(/(textureLoad\(\(r_input_depth_0\).*?)\.x\);/, '$1);');
        pipelines.depth = await makePipeline(device, 'prepare-inputs.depth', depthCode);
      }
    }));
    return new FsrUpscaler(device, pipelines);
  }

  constructor(device, pipelines) {
    this.device = device;
    this.pipelines = pipelines;
    this.textures = [];
    this.sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
    const uniform = (label, size) => device.createBuffer({ label, size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.constants = uniform('FSR constants', 160);
    this.spd = uniform('SPD constants', 32);
    this.rcas = uniform('RCAS constants', 16);
    this.lens = uniform('far lens', lensLayout.length * 4);
  }

  setSize(renderW, renderH, displayW, displayH, output = null) {
    const dims = [renderW, renderH, displayW, displayH];
    if (dims.some(n => !Number.isInteger(n) || n < 8 || n > this.device.limits.maxTextureDimension2D) ||
        renderW > displayW || renderH > displayH || Math.max(renderW, renderH) > 4096 ||
        renderW * renderH * 4 > this.device.limits.maxStorageBufferBindingSize) {
      throw new RangeError('Invalid FSR dimensions (8 pixel minimum, 12 SPD levels, upscale only)');
    }
    if (this.size?.every((n, i) => n === dims[i]) && this.externalOutput === output) return;
    if (output && (output.width !== displayW || output.height !== displayH || output.format !== 'rgba16float'
        || output.sampleCount !== 1 || !(output.usage & GPUTextureUsage.STORAGE_BINDING))) {
      throw new RangeError('Invalid FSR storage output');
    }
    this.releaseImages();
    this.size = dims;
    const texture = (label, format, w = renderW, h = renderH, mipLevelCount = 1) => {
      const t = this.device.createTexture({ label, format, size: [w, h], mipLevelCount,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING |
          GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT });
      this.textures.push(t);
      return t;
    };
    const pair = (...args) => [texture(...args), texture(...args)];
    const halfW = Math.floor(renderW / 2), halfH = Math.floor(renderH / 2);
    const formats = this.device.features?.has('texture-formats-tier1') ? narrowFormats : {};
    this.luma = pair('luma', formats.current_luma ?? 'rgba16float');
    this.history = pair('internal upscaled color', 'rgba16float', displayW, displayH);
    this.lumaHistory = pair('luma history', 'rgba16float');
    this.accumulation = pair('accumulation', formats.accumulation ?? 'rgba8unorm');
    this.frameInfo = pair('frame info', 'rgba32float', 1, 1);
    // Only owned allocations enter textures. The display target outlives
    // render-size changes and its render graph owns its disposal.
    this.externalOutput = output;
    this.output = output ?? texture('upscaled output', 'rgba16float', displayW, displayH);
    this.exposure = texture('manual exposure', 'rgba32float', 1, 1);
    this.locks = texture('new locks', formats.new_locks ?? 'rgba8unorm', displayW, displayH);
    this.depthBuffer = this.device.createBuffer({ label: 'reconstructed previous depth',
      size: renderW * renderH * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const mips = texture('shading change pyramid', 'rgba16float', halfW, halfH, 3);
    const tiles = texture('SPD level 5', 'rgba16float', Math.max(1, renderW >> 6), Math.max(1, renderH >> 6)).createView();
    const resources = {
      cbFSR3Upscaler: { buffer: this.constants }, cbSPD: { buffer: this.spd }, cbRCAS: { buffer: this.rcas },
      s_LinearClamp: this.sampler, r_spd_mips: mips.createView(), rw_spd_mip5: tiles, lumaTiles: tiles,
      r_reconstructed_previous_nearest_depth: { buffer: this.depthBuffer },
      rw_reconstructed_previous_nearest_depth: { buffer: this.depthBuffer },
      rw_upscaled_output: this.output.createView(), r_new_locks: this.locks.createView(),
      rw_new_locks: this.locks.createView(),
    };
    for (let i = 0; i < 3; i++) resources['rw_spd_mip' + i] = mips.createView({ baseMipLevel: i, mipLevelCount: 1 });
    const intermediate = (name, format, w, h) => {
      const view = texture(name, format, w, h).createView();
      resources['r_' + name] = resources['rw_' + name] = view;
    };
    intermediate('dilated_motion_vectors', formats.dilated_motion_vectors ?? 'rgba16float');
    intermediate('dilated_depth', 'r32float');
    intermediate('farthest_depth', formats.farthest_depth ?? 'rgba16float');
    intermediate('farthest_depth_mip1', formats.farthest_depth_mip1 ?? 'rgba16float', halfW, halfH);
    intermediate('shading_change', formats.shading_change ?? 'rgba8unorm', halfW, halfH);
    intermediate('dilated_reactive_masks', 'rgba8unorm');
    // The pyramid is the last reader of full-size far depth. Later passes
    // use only mip1, and instability overwrites every pixel before accumulate.
    resources.r_luma_instability = resources.rw_luma_instability = resources.r_farthest_depth;
    this.resources = resources;
    this.zeroMask = texture('zero mask', 'rgba8unorm', 1, 1);
    this.mipCount = Math.floor(Math.log2(Math.max(renderW, renderH)));
    this.device.queue.writeBuffer(this.spd, 0, new Uint32Array([this.mipCount,
      Math.ceil(renderW / 64) * Math.ceil(renderH / 64), 0, 0, renderW, renderH, 0, 0]));
    this.reset();
  }

  reset() {
    this.frame = 0;
    this.lastJitter = [0, 0];
    this.lastPreExposure = 1;
  }

  // Color: linear HDR. Motion: previous UV minus current UV, free of jitter.
  // Optional masks: render-resolution red [0,1]. frameTimeDelta in ms,
  // cameraFovVertical in radians. Omit exposure for AMD's auto exposure.
  // sharpness=null disables RCAS. timestampWrites(name) may return a WebGPU
  // compute-pass timestampWrites descriptor for external profiling. lens: the
  // height above the ground, in metres, where things far off are to be softened
  // instead of sharpened (far-lens.js); 0 elsewhere.
  dispatch({ color, depth, motionVectors, jitter, reactiveMask, transparencyMask, exposure,
    preExposure = 1, cameraNear, cameraFar, cameraFovVertical, frameTimeDelta, reset = false,
    sharpness = null, lens = 0, timestampWrites }) {
    if (!this.size) throw new Error('Call setSize before dispatch');
    const [w, h, dw, dh] = this.size;
    for (const t of [color, depth, motionVectors, reactiveMask, transparencyMask].filter(Boolean)) {
      if (t.width !== w || t.height !== h || t.sampleCount !== 1) throw new RangeError('FSR input dimensions must match render size');
    }
    if (!(cameraNear > 0 && cameraFar > cameraNear && cameraFovVertical > 0 && cameraFovVertical < Math.PI &&
          Number.isFinite(frameTimeDelta) && Number.isFinite(preExposure) && preExposure > 0) ||
        (exposure != null && !(Number.isFinite(exposure) && exposure > 0)) ||
        (sharpness != null && !(sharpness >= 0 && sharpness <= 1))) throw new RangeError('Invalid FSR camera, time or exposure');
    if (reset) this.reset();
    const phases = jitterPhaseCount(w, dw);
    jitter ??= jitterOffset(this.frame, phases);
    const packed = new ArrayBuffer(160);
    new Int32Array(packed).set([w, h, w, h, dw, dh, dw, dh, w, h, dw, dh]);
    const q = cameraFar === Infinity ? 2 ** -23 : cameraNear / (cameraFar - cameraNear);
    const tanY = Math.tan(cameraFovVertical / 2), tanX = tanY * w / h;
    new Float32Array(packed).set([-q, cameraFar === Infinity ? cameraNear : q * cameraFar, tanX, tanY,
      ...jitter, ...this.lastJitter, 1, 1, w / dw, h / dh, 0, 0, tanX, phases,
      Math.max(0, Math.min(1, frameTimeDelta / 1000)), this.frame ? preExposure / this.lastPreExposure : 1,
      1, this.frame, 1, 1, 1, 1 / 3, -1 / 3], 12);
    const { device } = this;
    device.queue.writeBuffer(this.constants, 0, packed);
    if (exposure != null) device.queue.writeTexture({ texture: this.exposure }, new Float32Array([exposure, 0, 0, 0]), {}, [1, 1]);
    device.queue.writeBuffer(this.rcas, 0, new Float32Array([sharpness == null ? 0 : 2 ** (2 * sharpness - 2), 0, 0, 0]));
    const soften = lens > 0, finish = soften || sharpness != null;
    if (soften) device.queue.writeBuffer(this.lens, 0, new Float32Array([cameraNear, Math.min(cameraFar, 1e12), lens, 0, ...jitter, w / dw, h / dh]));
    const i = this.frame % 2, prev = 1 - i;
    const encoder = device.createCommandEncoder({ label: 'FSR 3.1.5' });
    const clear = (texture, clearValue = [0, 0, 0, 0]) => encoder.beginRenderPass({
      colorAttachments: [{ view: texture.createView(), loadOp: 'clear', storeOp: 'store', clearValue }],
    }).end();
    if (!this.frame) {
      for (const pair of [this.accumulation, this.history, this.lumaHistory, this.luma]) clear(pair[prev]);
      clear(this.frameInfo[prev], [-1, 1, 0, 0]);
    }
    clear(this.locks);
    encoder.clearBuffer(this.depthBuffer);
    // Each ping-pong direction reuses its groups while the supplied textures
    // and shader variants stay the same. A resize releases both records.
    const inputs = [color, depth, motionVectors, reactiveMask, transparencyMask, exposure == null, finish, soften];
    let record = this.groups[i];
    if (!record || inputs.some((input, index) => input !== record.inputs[index])) {
      const r = { ...this.resources, r_input_color_jittered: color.createView(), r_input_depth: depth.createView(),
        r_input_motion_vectors: motionVectors.createView(), r_reactive_mask: (reactiveMask ?? this.zeroMask).createView(),
        r_transparency_and_composition_mask: (transparencyMask ?? this.zeroMask).createView(),
        r_input_exposure: (exposure == null ? this.frameInfo[i] : this.exposure).createView(),
        previousFrameInfo: this.frameInfo[prev].createView(), rw_frame_info: this.frameInfo[i].createView(),
        rw_current_luma: this.luma[i].createView(), r_current_luma: this.luma[i].createView(),
        r_previous_luma: this.luma[prev].createView(), r_internal_upscaled_color: this.history[prev].createView(),
        rw_internal_upscaled_color: this.history[i].createView(), r_rcas_input: this.history[i].createView(),
        r_luma_history: this.lumaHistory[prev].createView(), rw_luma_history: this.lumaHistory[i].createView(),
        r_accumulation: this.accumulation[prev].createView(), rw_accumulation: this.accumulation[i].createView() };
      record = { inputs, passes: {} };
      for (const name of Object.keys(bindings)) {
        let pipeline = this.pipelines[name];
        if (name === 'prepare-inputs' && depth.format.startsWith('depth')) pipeline = this.pipelines.depth;
        if (name === 'accumulate' && finish) pipeline = this.pipelines.sharpen;
        const entries = bindings[name].map((key, binding) => ({ binding, resource: r[key] }));
        if (name === 'rcas' && soften) {
          pipeline = this.pipelines.lens;
          entries.push({ binding: 4, resource: { buffer: this.lens } }, { binding: 5, resource: r.r_input_depth });
        }
        const group = device.createBindGroup({ label: name, layout: pipeline.getBindGroupLayout(0), entries });
        record.passes[name] = { pipeline, group };
      }
      this.groups[i] = record;
    }
    const run = (name, width, height, groupSize = 8) => {
      const { pipeline, group } = record.passes[name];
      const pass = encoder.beginComputePass({ label: name, timestampWrites: timestampWrites?.(name) });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(Math.ceil(width / groupSize), Math.ceil(height / groupSize));
      pass.end();
    };
    run('prepare-inputs', w, h);
    run('luma-pyramid', w, h, 64);
    if (this.mipCount > 6) run('luma-tail', 1, 1);
    run('shading-change-pyramid', w, h, 64);
    run('shading-change', w >> 1, h >> 1);
    run('prepare-reactivity', w, h);
    run('luma-instability', w, h);
    run('accumulate', dw, dh);
    if (finish) run('rcas', dw, dh, 16);
    device.queue.submit([encoder.finish()]);
    this.lastJitter = [...jitter];
    this.lastPreExposure = preExposure;
    this.frame++;
    return this.output;
  }

  releaseImages() {
    for (const t of this.textures) t.destroy();
    this.textures.length = 0;
    this.depthBuffer?.destroy();
    this.output = this.externalOutput = null;
    this.size = null;
    this.groups = [null, null];
  }

  dispose() {
    this.releaseImages();
    for (const buffer of [this.constants, this.spd, this.rcas, this.lens]) buffer.destroy();
  }
}

