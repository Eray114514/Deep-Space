import * as T from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { UnrealBloomPass } from '../../vendor/jsm/postprocessing/UnrealBloomPass.js';
import { hardenBloom } from '../../src/halcyon/gfx/sanitize.js';
import { WebGPUFramePipeline } from '../../src/webgpu/frame.js';
import '../../src/webgpu/world/index.js';
import { flipRows, computeChannelStats } from '../webgpu-parity/parity-common.js';

// CPU fixture in top-left row order. Exercise borders, asymmetric impulses,
// extended emitters, a threshold ramp, negative radiance and the 64 HDR cap.
function fixture(w, h, threshold, corrupt) {
  const data = new Uint16Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let rgb = [0.02 + y / h / 8, x / w / 4, 0.125];
    if (y < h / 5) rgb = Array(3).fill(threshold + (x / w - 0.4) * 0.06);
    if (x < 7 && y > h / 3) rgb = [-1, 3.2, 0.5];
    if (x > w * 0.68 && y > h * 0.62) rgb = [4.5, 0.6, 2];
    if (x % 41 < 3 && y % 35 < 4) rgb = [92, 0.8, 8];
    const i = (w * y + x) * 4;
    data.set([...rgb, x % 9 / 5].map(T.DataUtils.toHalfFloat), i);
    // An area larger than the filter footprint, with NaN, +Inf, -Inf, NaN.
    if (corrupt && x >= 16 && x < 32 && y >= 16 && y < 32) data.set([0x7e01, 0x7c00, 0xfc00, 0xfe01], i);
  }
  return data;
}

function uploadGL(renderer, target, pixels) {
  renderer.initRenderTarget(target);
  const gl = renderer.getContext();
  gl.bindTexture(gl.TEXTURE_2D, renderer.properties.get(target.texture).__webglTexture);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, target.width, target.height, gl.RGBA, gl.HALF_FLOAT,
    flipRows(pixels, target.width, target.height, 4));
  renderer.resetState();
}

function readGL(renderer, target) {
  const { width, height } = target;
  const pixels = new Uint16Array(width * height * 4);
  renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
  return flipRows(pixels, width, height, 4);
}

async function readGPU(renderer, target) {
  const { width, height } = target;
  // r188 strips the WebGPU copy padding before returning the typed array.
  const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
  if (!(pixels instanceof Uint16Array) || pixels.length !== width * height * 4) {
    throw Error(`Expected packed RGBA16F readback at ${width}x${height}`);
  }
  return pixels;
}

function compare(stage, ref, actual, width, height) {
  const a = Float32Array.from(ref, T.DataUtils.fromHalfFloat);
  const b = Float32Array.from(actual, T.DataUtils.fromHalfFloat);
  const stats = computeChannelStats(a, b, width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const diff = ctx.createImageData(width, height);
  for (let i = 0; i < a.length; i += 4) {
    let d = 0;
    for (let c = 0; c < 4; c++) d = Math.max(d, Math.abs(a[i + c] - b[i + c]));
    diff.data[i] = Number.isFinite(d) ? d * 1000 * 255 : 255;
    diff.data[i + 3] = 255;
  }
  ctx.putImageData(diff, 0, 0);
  return { stage, width, height, stats, diff: canvas.toDataURL().split(',')[1] };
}

export async function run() {
  const gl = new T.WebGLRenderer();
  const gpu = new WebGPURenderer();
  await gpu.init();
  if (!gpu.backend.isWebGPUBackend) throw Error('WebGPU unavailable');
  const device = gpu.backend.device;
  device.pushErrorScope('validation');
  const reference = new UnrealBloomPass(new T.Vector2(1, 1), 0.5, 0.4, 1.05);
  hardenBloom(reference, 64);
  const frame = new WebGPUFramePipeline(gpu, new T.Scene(), new T.PerspectiveCamera(), {
    liteClouds: false, gtaoEnabled: false, bloomEnabled: false,
  });
  const bloom = frame.bloom;
  if (bloom !== frame.post.bloom || bloom.enabled !== false) throw Error('frame bloom mapping');
  for (const pass of [frame.post.atmosphere, frame.post.portal, frame.post.blackHole, frame.post.warp]) pass.enabled = false;
  const glInput = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType });
  const gpuInput = frame.sceneTarget;
  const savedH0 = new T.RenderTarget(1, 1, { type: T.HalfFloatType, depthBuffer: false });

  // Both production passes reuse horizontal mip 0 for the composite. Take
  // its snapshot at the draw boundary, before either backend overwrites it.
  let glH0;
  const draw = reference._fsQuad.render.bind(reference._fsQuad);
  reference._fsQuad.render = (renderer) => {
    draw(renderer);
    if (reference._fsQuad.material === reference.separableBlurMaterials[0] &&
        renderer.getRenderTarget() === reference.renderTargetsHorizontal[0]) glH0 = readGL(gl, reference.renderTargetsHorizontal[0]);
  };
  const horizontal = bloom.mips[0].horizontal;
  const drawH0 = horizontal.render.bind(horizontal);
  horizontal.render = (target, options) => {
    drawH0(target, options);
    options.encoder.copyTextureToTexture({ texture: gpu.backend.get(target.texture).texture },
      { texture: gpu.backend.get(savedH0.texture).texture }, [target.width, target.height]);
  };

  const cases = [];
  for (const [name, cssW, cssH, dpr] of [['default', 256, 160, 1], ['resized', 151, 87, 1.25], ['sanitize', 128, 96, 1]]) {
    frame.setSize(cssW, cssH, dpr);
    reference.setSize(cssW * dpr, cssH * dpr);
    const { width, height } = gpuInput;
    glInput.setSize(width, height);
    savedH0.setSize(bloom.bright.width, bloom.bright.height);
    gpu.initRenderTarget(savedH0);
    gpu.initRenderTarget(gpuInput);
    if (name === 'resized') {
      for (const pass of [reference, bloom]) {
        pass.threshold = 1.38;
        pass.radius = 0.32;
        pass.strength = 0.21;
        pass.bloomTintColors.forEach((v, i) => v.set(0.25 + 0.15 * i, 1 - 0.12 * i, 0.4 + 0.1 * i));
      }
    }
    const pixels = fixture(width, height, reference.threshold, name === 'sanitize');
    const uploadGPU = () => device.queue.writeTexture({ texture: gpu.backend.get(gpuInput.texture).texture },
      pixels, { bytesPerRow: width * 8 }, [width, height]);
    if (name === 'default') {
      frame.post.run(null, gpuInput, uploadGPU, false);
      if (!(await readGPU(gpu, gpuInput)).every((v, i) => v === pixels[i])) throw Error('disabled bloom changed input');
      bloom.enabled = true;
    }
    // Populate the scene at the foreground callback. A bloom draw earlier
    // in the chain would miss these emitters. Stop before the display pass.
    frame.post.run(null, gpuInput, uploadGPU, false);
    uploadGL(gl, glInput, pixels);
    reference.render(gl, null, glInput, 0, false);

    const stages = [];
    async function check(stage, refTarget, target, refPixels) {
      const { width: w, height: h } = refTarget;
      if (target.width !== w || target.height !== h) throw Error(name + '.' + stage + ' mip size');
      stages.push(compare(stage, refPixels ?? readGL(gl, refTarget), await readGPU(gpu, target), w, h));
    }
    await check('bright', reference.renderTargetBright, bloom.bright);
    if (name === 'default') {
      // The gently sloping source crosses the threshold across this row.
      // The prefilter must preserve a smooth ramp through that crossing.
      const { width } = bloom.bright;
      const bright = await readGPU(gpu, bloom.bright);
      const row = Array.from({ length: width }, (_, x) =>
        T.DataUtils.fromHalfFloat(bright[(width * 6 + x) * 4]));
      if (row[0] <= 0 || row.at(-1) <= row[0]
          || row.some((value, x) => x > 0 && Math.abs(value - row[x - 1]) > 0.002)) {
        throw Error('Bloom extraction introduced a contour in a smooth luminance ramp');
      }
    }
    for (const [i, mip] of bloom.mips.entries()) {
      await check('h' + i, reference.renderTargetsHorizontal[i], i === 0 ? savedH0 : mip.h, i === 0 ? glH0 : undefined);
      await check('v' + i, reference.renderTargetsVertical[i], mip.v);
    }
    await check('composite', reference.renderTargetsHorizontal[0], bloom.mips[0].h);
    if (name === 'sanitize') {
      // The additive destination still contains the original corrupt pixels.
      // The extracted light and every mip must be finite.
      const clean = await readGPU(gpu, bloom.bright);
      const i = (12 * bloom.bright.width + 12) * 4;
      const texel = Array.from(clean.slice(i, i + 4), T.DataUtils.fromHalfFloat);
      const cappedGreen = 64 - reference.threshold / 0.7152;
      if (texel[0] !== 0 || Math.abs(texel[1] - cappedGreen) > 0.04 || texel[2] !== 0 || texel[3] !== 0) {
        throw Error('sanitize RGBA: ' + texel);
      }
    } else {
      await check('add', glInput, gpuInput);
    }
    cases.push({ name, stages });
  }
  const error = await device.popErrorScope();
  if (error) throw Error(error.message);
  savedH0.dispose();
  glInput.dispose();
  reference.dispose();
  frame.sceneTarget.dispose();
  frame.dispose();
  gl.dispose();
  gpu.dispose();
  return cases;
}
