// Half-resolution transparent rendering with depth-aware bilateral upsampling.
//
// Materials opt in with `material.userData.wgslWorld.halfRes = true` and a
// fragment entry point `fs_half` returning `{ @location(0) color: vec4f,
// @location(1) depth: f32 }` (premultiplied HDR radiance + reversed-Z depth).
// Group 3 binding 0 provides the half-res farthest occluder depth (`r16float`)
// so occluded pixels can discard early without a depth-only `@builtin(frag_depth)`
// render pass (which triggers a ~1.8 ms stall on NVIDIA D3D12/Dawn).
//
// Each half-res run executes three passes in one command encoder:
//   1. Depth downsample: full-res depth -> half-res `r16float` color target
//      storing the farthest depth (`min` in reversed-Z) of each 2x2 block.
//   2. Half-res draw: render meshes into half-res rgba16f + r16f plume depth
//      (max-blended), discarding against `halfMinDepth` at group 3 binding 0.
//   3. Full-res bilateral composite: fast hardware-bilinear path in the interior
//      of the plume, falling back to 4-tap depth-aware weights on hull edges.
import * as THREE from 'three';
import { forgetHaze, hazeWaits, noteHaze } from '../post/common/haze-in-air.js';

const DEPTH_DOWNSAMPLE_WGSL = /* wgsl */`
@group(0) @binding(0) var fullDepth: texture_depth_2d;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0);
}

@fragment fn fs(@builtin(position) p: vec4f) -> @location(0) f32 {
  let dims = vec2i(textureDimensions(fullDepth));
  let lim = dims - vec2i(1);
  if (SCALE == 1) { return textureLoad(fullDepth, min(vec2i(p.xy), lim), 0); }
  let base = vec2i(p.xy) * SCALE;
  let d00 = textureLoad(fullDepth, min(base, lim), 0);
  let d10 = textureLoad(fullDepth, min(base + vec2i(1, 0), lim), 0);
  let d01 = textureLoad(fullDepth, min(base + vec2i(0, 1), lim), 0);
  let d11 = textureLoad(fullDepth, min(base + vec2i(1, 1), lim), 0);
  // Reversed-Z: min is the farthest of the 2x2 full-res pixels.
  return min(min(d00, d10), min(d01, d11));
}
`;

const COMPOSITE_COMMON_WGSL = /* wgsl */`
@group(0) @binding(0) var halfColor: texture_2d<f32>;
@group(0) @binding(1) var halfPlumeDepth: texture_2d<f32>;
@group(0) @binding(2) var halfMinDepth: texture_2d<f32>;
@group(0) @binding(3) var fullDepthTex: texture_depth_2d;
@group(0) @binding(4) var linearSampler: sampler;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0);
}

fn bilateralSample(p: vec2f) -> vec4f {
  // pixel for pixel, and each was stopped at its own depth: nothing to be weighed
  if (SCALE == 1) { return textureLoad(halfColor, vec2i(p), 0); }
  let fullDims = vec2i(textureDimensions(fullDepthTex));
  let halfDims = vec2i(textureDimensions(halfColor));
  let uv = (p / f32(SCALE)) / vec2f(halfDims);
  let z4 = textureGather(0, halfPlumeDepth, linearSampler, uv);
  let maxZ = max(max(z4.x, z4.y), max(z4.z, z4.w));
  if (maxZ <= 0.0) {
    return vec4f(0.0);
  }
  let fullCoord = clamp(vec2i(p), vec2i(0), fullDims - vec2i(1));
  let fullZ = textureLoad(fullDepthTex, fullCoord, 0);
  // Reversed-Z: if the full-res opaque surface is closer than the volume, reject.
  if (fullZ > maxZ * 1.005 + 1e-6) {
    return vec4f(0.0);
  }
  // Fast interior path: all 4 neighbor taps have valid volume depth in front of
  // this pixel's opaque surface, so hardware bilinear filtering is exact.
  let minZ = min(min(z4.x, z4.y), min(z4.z, z4.w));
  if (minZ > 0.0 && fullZ <= minZ * 1.005 + 1e-6) {
    return textureSampleLevel(halfColor, linearSampler, uv, 0.0);
  }

  let hp = p / f32(SCALE) - vec2f(0.5);
  let base = vec2i(floor(hp));
  let frac = fract(hp);
  let maxH = halfDims - vec2i(1);
  let i00 = clamp(base, vec2i(0), maxH);
  let i10 = clamp(base + vec2i(1, 0), vec2i(0), maxH);
  let i01 = clamp(base + vec2i(0, 1), vec2i(0), maxH);
  let i11 = clamp(base + vec2i(1, 1), vec2i(0), maxH);

  let z00 = textureLoad(halfPlumeDepth, i00, 0).r;
  let z10 = textureLoad(halfPlumeDepth, i10, 0).r;
  let z01 = textureLoad(halfPlumeDepth, i01, 0).r;
  let z11 = textureLoad(halfPlumeDepth, i11, 0).r;

  let c00 = textureLoad(halfColor, i00, 0);
  let c10 = textureLoad(halfColor, i10, 0);
  let c01 = textureLoad(halfColor, i01, 0);
  let c11 = textureLoad(halfColor, i11, 0);

  let d00 = textureLoad(halfMinDepth, i00, 0).r;
  let d10 = textureLoad(halfMinDepth, i10, 0).r;
  let d01 = textureLoad(halfMinDepth, i01, 0).r;
  let d11 = textureLoad(halfMinDepth, i11, 0).r;

  let wx0 = 1.0 - frac.x;
  let wx1 = frac.x;
  let wy0 = 1.0 - frac.y;
  let wy1 = frac.y;

  // Exclude taps occluded by a foreground hull surface (z == 0 and
  // halfMinDepth > maxZ) or lying behind this pixel's own opaque depth.
  let occludeCut = maxZ * 0.995;
  let valid00 = select(d00 <= occludeCut, fullZ <= z00 * 1.005 + 1e-6, z00 > 0.0);
  let valid10 = select(d10 <= occludeCut, fullZ <= z10 * 1.005 + 1e-6, z10 > 0.0);
  let valid01 = select(d01 <= occludeCut, fullZ <= z01 * 1.005 + 1e-6, z01 > 0.0);
  let valid11 = select(d11 <= occludeCut, fullZ <= z11 * 1.005 + 1e-6, z11 > 0.0);

  let w00 = select(0.0, wx0 * wy0, valid00);
  let w10 = select(0.0, wx1 * wy0, valid10);
  let w01 = select(0.0, wx0 * wy1, valid01);
  let w11 = select(0.0, wx1 * wy1, valid11);
  let wSum = w00 + w10 + w01 + w11;
  if (wSum <= 1e-5) {
    return vec4f(0.0);
  }
  return (c00 * w00 + c10 * w10 + c01 * w01 + c11 * w11) / wSum;
}
`;

const COMPOSITE_COLOR_WGSL = COMPOSITE_COMMON_WGSL + /* wgsl */`
@fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let c = bilateralSample(p.xy);
  if (max(max(c.r, c.g), max(c.b, c.a)) < 2e-4) { discard; }
  return c;
}
`;

const COMPOSITE_TEMPORAL_WGSL = COMPOSITE_COMMON_WGSL + /* wgsl */`
struct Out {
  @location(0) color: vec4f,
  @location(1) reactive: f32,
  @location(2) composition: f32,
}
@fragment fn fs(@builtin(position) p: vec4f) -> Out {
  let c = bilateralSample(p.xy);
  if (max(max(c.r, c.g), max(c.b, c.a)) < 2e-4) { discard; }
  return Out(c, clamp(c.a * 0.85, 0.0, 0.95), clamp(c.a, 0.0, 1.0));
}
`;

const BLEND_PREMULT = {
  color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
};
const BLEND_MAX = {
  color: { operation: 'max', srcFactor: 'one', dstFactor: 'one' },
  alpha: { operation: 'max', srcFactor: 'one', dstFactor: 'one' },
};

// 12 edges of an axis-aligned box, indexing into 8 corners.
const BOX_EDGES = [
  0, 1, 2, 3, 4, 5, 6, 7,
  0, 2, 1, 3, 4, 6, 5, 7,
  0, 4, 1, 5, 2, 6, 3, 7,
];
const _mvp = new THREE.Matrix4();
const _pv = new THREE.Matrix4();
const _clip = new Float32Array(8 * 4);

function projectBoundsRect(items, camera, width, height, out) {
  _pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let anyVisible = false;
  for (let n = 0; n < items.length; n++) {
    const item = items[n];
    const mesh = item.mesh || item;
    const bounds = mesh.userData.halfResBounds || item.material.userData.halfResBounds;
    if (!bounds) {
      out[0] = 0; out[1] = 0; out[2] = width; out[3] = height;
      return true;
    }
    _mvp.multiplyMatrices(_pv, mesh.matrixWorld);
    const e = _mvp.elements;
    const xs = [bounds.minX, bounds.maxX];
    const ys = [bounds.minY, bounds.maxY];
    const zs = [bounds.minZ, bounds.maxZ];
    let idx = 0;
    for (let iz = 0; iz < 2; iz++) {
      const z = zs[iz];
      for (let iy = 0; iy < 2; iy++) {
        const y = ys[iy];
        for (let ix = 0; ix < 2; ix++) {
          const x = xs[ix];
          _clip[idx++] = e[0] * x + e[4] * y + e[8] * z + e[12];
          _clip[idx++] = e[1] * x + e[5] * y + e[9] * z + e[13];
          _clip[idx++] = e[2] * x + e[6] * y + e[10] * z + e[14];
          _clip[idx++] = e[3] * x + e[7] * y + e[11] * z + e[15];
        }
      }
    }
    const nearW = 1e-4;
    const include = (cx, cy, cw) => {
      const nx = cx / cw, ny = cy / cw;
      const px = (nx * 0.5 + 0.5) * width;
      const py = (0.5 - ny * 0.5) * height;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
      anyVisible = true;
    };
    let inFront = 0;
    for (let c = 0; c < 8; c++) {
      const w = _clip[c * 4 + 3];
      if (w > nearW) {
        inFront++;
        include(_clip[c * 4], _clip[c * 4 + 1], w);
      }
    }
    if (inFront === 0) continue;
    if (inFront < 8) {
      for (let k = 0; k < BOX_EDGES.length; k += 2) {
        const a = BOX_EDGES[k] * 4, b = BOX_EDGES[k + 1] * 4;
        const wa = _clip[a + 3], wb = _clip[b + 3];
        if ((wa > nearW) !== (wb > nearW)) {
          const t = (nearW - wa) / (wb - wa);
          include(_clip[a] + (_clip[b] - _clip[a]) * t, _clip[a + 1] + (_clip[b + 1] - _clip[a + 1]) * t, nearW);
        }
      }
    }
  }
  if (!anyVisible) return false;
  const pad = 6;
  const x0 = Math.max(0, Math.floor(minX) - pad);
  const y0 = Math.max(0, Math.floor(minY) - pad);
  const x1 = Math.min(width, Math.ceil(maxX) + pad);
  const y1 = Math.min(height, Math.ceil(maxY) + pad);
  if (x1 <= x0 || y1 <= y0) return false;
  out[0] = x0; out[1] = y0; out[2] = x1 - x0; out[3] = y1 - y0;
  return true;
}

export class HalfResTransparent {
  /** scale: full pixels to one of these, 2 or 1.  At 1 the layer only gains its own look at the depth. */
  constructor(device, shaderModule, scale = 2) {
    this.scale = scale;
    this.device = device;
    this.shaderModule = shaderModule;
    this.width = 0;
    this.height = 0;
    this.colorFormat = null;
    this.halfColor = null;
    this.halfPlumeDepth = null;
    this.other = null;      // a second pair of those, once one frame has needed it
    this.inAir = false;
    this.halfMinDepth = null;
    this.halfColorView = null;
    this.halfPlumeDepthView = null;
    this.halfMinDepthView = null;
    this.minDepthGroup = null;
    this.downsamplePipeline = null;
    this.compositePipelines = new Map();
    this.downsampleBind = null;
    this.compositeBind = null;
    this.scissor = new Int32Array(4);
    this.linearSampler = device.createSampler({
      label: 'half-res-transparent.linear',
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });
    this.depthBindLayout = device.createBindGroupLayout({
      label: 'half-res-transparent.depth-group',
      entries: [{
        binding: 0,
        visibility: GPUShaderStage.FRAGMENT,
        texture: { sampleType: 'float', viewDimension: '2d' },
      }],
    });
  }

  ensureTargets(fullWidth, fullHeight, colorFormat) {
    const hw = Math.max(1, Math.ceil(fullWidth / this.scale));
    const hh = Math.max(1, Math.ceil(fullHeight / this.scale));
    if (this.width === hw && this.height === hh && this.colorFormat === colorFormat) return;
    this.releaseTargets();
    this.width = hw;
    this.height = hh;
    this.colorFormat = colorFormat;
    const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
    this.#plumeTargets();
    this.halfMinDepth = this.device.createTexture({
      label: 'half-res-transparent.min-depth', size: [hw, hh], format: 'r16float', usage,
    });
    this.halfMinDepthView = this.halfMinDepth.createView();
    this.minDepthGroup = this.device.createBindGroup({
      layout: this.depthBindLayout,
      entries: [{ binding: 0, resource: this.halfMinDepthView }],
    });
  }

  #plumeTargets() {
    const size = [this.width, this.height], usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
    this.halfColor = this.device.createTexture({ label: 'half-res-transparent.color', size, format: this.colorFormat, usage });
    this.halfPlumeDepth = this.device.createTexture({ label: 'half-res-transparent.plume-depth', size, format: 'r16float', usage });
    this.halfColorView = this.halfColor.createView();
    this.halfPlumeDepthView = this.halfPlumeDepth.createView();
  }

  // Smoke that the air pass has not looked at yet (haze-in-air.js) is not drawn over:
  // the next of these layers in the same frame goes into textures of its own.
  #turnOver() {
    const { halfColor, halfPlumeDepth, halfColorView, halfPlumeDepthView } = this;
    if (this.other) Object.assign(this, this.other); else this.#plumeTargets();
    this.other = { halfColor, halfPlumeDepth, halfColorView, halfPlumeDepthView };
  }

  // Before the first of these layers is in view, or its frame waits for both programs.
  prewarm(colorFormat) {
    this.#downsamplePipeline();
    this.#compositePipeline(colorFormat, true);
  }

  #downsamplePipeline() {
    if (this.downsamplePipeline) return this.downsamplePipeline;
    const module = this.shaderModule(`const SCALE = ${this.scale};` + DEPTH_DOWNSAMPLE_WGSL, 'half-res.depth-downsample');
    this.downsamplePipeline = this.device.createRenderPipeline({
      label: 'half-res.depth-downsample',
      layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format: 'r16float' }] },
    });
    return this.downsamplePipeline;
  }

  #compositePipeline(colorFormat, withTemporal) {
    const key = colorFormat + (withTemporal ? '|t' : '');
    let pipeline = this.compositePipelines.get(key);
    if (pipeline) return pipeline;
    const module = this.shaderModule(
      `const SCALE = ${this.scale};` + (withTemporal ? COMPOSITE_TEMPORAL_WGSL : COMPOSITE_COLOR_WGSL),
      withTemporal ? 'half-res.composite-temporal' : 'half-res.composite',
    );
    const targets = [{ format: colorFormat, blend: BLEND_PREMULT }];
    if (withTemporal) {
      targets.push(
        { format: 'r8unorm', blend: BLEND_MAX },
        { format: 'r8unorm', blend: BLEND_MAX },
      );
    }
    pipeline = this.device.createRenderPipeline({
      label: withTemporal ? 'half-res.composite-temporal' : 'half-res.composite',
      layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets },
    });
    this.compositePipelines.set(key, pipeline);
    return pipeline;
  }

  computeScissor(items, camera, fullWidth, fullHeight) {
    this.inAir = items.some(item => item.material.userData.wgslWorld?.inAir);
    return projectBoundsRect(items, camera, fullWidth, fullHeight, this.scissor);
  }

  encodeDownsample(encoder, fullDepthView) {
    const pipeline = this.#downsamplePipeline();
    if (this.downsampleBind?.view !== fullDepthView) {
      const group = this.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: fullDepthView }],
      });
      this.downsampleBind = { view: fullDepthView, group };
    }
    const [sx, sy, sw, sh] = this.scissor;
    const hx0 = Math.max(0, Math.floor(sx / this.scale) - 2);
    const hy0 = Math.max(0, Math.floor(sy / this.scale) - 2);
    const hx1 = Math.min(this.width, Math.ceil((sx + sw) / this.scale) + 2);
    const hy1 = Math.min(this.height, Math.ceil((sy + sh) / this.scale) + 2);
    const pass = encoder.beginRenderPass({
      colorAttachments: [{
        view: this.halfMinDepthView, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0],
      }],
    });
    pass.setScissorRect(hx0, hy0, Math.max(1, hx1 - hx0), Math.max(1, hy1 - hy0));
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.downsampleBind.group);
    pass.draw(3);
    pass.end();
  }

  beginHalfPass(encoder) {
    if (hazeWaits(this.device, this.halfColor)) this.#turnOver();
    const [sx, sy, sw, sh] = this.scissor;
    const hx0 = Math.max(0, Math.floor(sx / this.scale) - 2);
    const hy0 = Math.max(0, Math.floor(sy / this.scale) - 2);
    const hx1 = Math.min(this.width, Math.ceil((sx + sw) / this.scale) + 2);
    const hy1 = Math.min(this.height, Math.ceil((sy + sh) / this.scale) + 2);
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        { view: this.halfColorView, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] },
        { view: this.halfPlumeDepthView, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] },
      ],
    });
    pass.setScissorRect(hx0, hy0, Math.max(1, hx1 - hx0), Math.max(1, hy1 - hy0));
    pass.setBindGroup(3, this.minDepthGroup);
    return pass;
  }

  encodeComposite(encoder, colorView, colorFormat, fullDepthView, temporal) {
    const withTemporal = Boolean(temporal);
    const pipeline = this.#compositePipeline(colorFormat, withTemporal);
    if (this.compositeBind?.pipeline !== pipeline
      || this.compositeBind.fullDepth !== fullDepthView
      || this.compositeBind.halfColor !== this.halfColorView) {
      const group = this.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.halfColorView },
          { binding: 1, resource: this.halfPlumeDepthView },
          { binding: 2, resource: this.halfMinDepthView },
          { binding: 3, resource: fullDepthView },
          { binding: 4, resource: this.linearSampler },
        ],
      });
      this.compositeBind = { pipeline, fullDepth: fullDepthView, halfColor: this.halfColorView, group };
    }
    const colorAttachments = [{ view: colorView, loadOp: 'load', storeOp: 'store' }];
    if (withTemporal) {
      colorAttachments.push(
        { view: temporal.views[1], loadOp: 'load', storeOp: 'store' },
        { view: temporal.views[2], loadOp: 'load', storeOp: 'store' },
      );
    }
    const [sx, sy, sw, sh] = this.scissor;
    const pass = encoder.beginRenderPass({ colorAttachments });
    pass.setScissorRect(sx, sy, sw, sh);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.compositeBind.group);
    pass.draw(3);
    pass.end();
    if (this.inAir) noteHaze(this.device, this.halfColor, this.halfPlumeDepth);
  }

  releaseTargets() {
    forgetHaze(this.device);
    for (const pair of [this, this.other]) { pair?.halfColor?.destroy(); pair?.halfPlumeDepth?.destroy(); }
    this.other = null;
    this.halfMinDepth?.destroy();
    this.halfColor = this.halfPlumeDepth = this.halfMinDepth = null;
    this.halfColorView = this.halfPlumeDepthView = this.halfMinDepthView = null;
    this.minDepthGroup = null;
    this.downsampleBind = null;
    this.compositeBind = null;
    this.width = this.height = 0;
  }

  dispose() {
    this.releaseTargets();
  }
}
