import * as T from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { WebGPUPostChain } from '../../src/webgpu/world/post-chain.js';
import { SMAAPassWebGPU } from '../../src/webgpu/post/smaa/smaa-pass.js';
import { flipRows, computeChannelStats } from '../webgpu-parity/parity-common.js';

// SMAA input is the post-OutputPass frame: display-encoded values in a
// half-float target. Fixtures are built in top-left row order, in [0, 1].

const hash = (x, y) => {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

// Hard-edged (point-sampled) shapes: every slope class, long near-horizontal
// and near-vertical edges past the 32-step search, 1-px lines and checkers,
// contrasts either side of the 0.04 threshold, single-channel edges, noise.
function shapes(w, h) {
  const rgb = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = (x + 0.5) / w;
    const v = (y + 0.5) / h;
    let c = [0.06 + 0.1 * v, 0.08 + 0.05 * u, 0.16];
    // Half-planes at many slopes in vertical bands.
    const band = Math.floor(u * 8);
    const slopes = [0.004, 0.03, 0.18, 0.5, 1, 2.3, 8, 60];
    const k = slopes[band];
    const lx = x - band * w / 8;
    if (y > h * 0.15 + lx * k * (band % 2 ? 1 : -1) + (band % 2 ? 0 : w / 8 * k) && y < h * 0.55) c = [0.82, 0.74, 0.6];
    // Disk.
    if ((x - w * 0.22) ** 2 + (y - h * 0.75) ** 2 < (h * 0.16) ** 2) c = [0.95, 0.3, 0.12];
    // Near-threshold steps (0.035, 0.045, 0.08) on a mid grey.
    if (y > h * 0.62 && x > w * 0.42 && x < w * 0.62) {
      const step = [0.035, 0.045, 0.08][Math.floor((y - h * 0.62) / (h * 0.38) * 3)] ?? 0.08;
      c = Array(3).fill(0.5 + (((x - Math.floor(w * 0.42)) >> 3) & 1) * step);
    }
    // Green-only edge.
    if (y > h * 0.62 && x >= w * 0.62 && x < w * 0.72) c = [0.3, (x + y * 0.37) % 9 < 4.5 ? 0.3 : 0.62, 0.3];
    // 1-px lines and a checker.
    if (x >= w * 0.72 && y > h * 0.62) c = (x + y) % 2 ? [0.9, 0.9, 0.9] : [0.1, 0.1, 0.1];
    if (y === Math.floor(h * 0.58) || x === Math.floor(w * 0.36)) c = [1, 1, 0.85];
    // Noise patch for local-contrast adaptation.
    if (x > w * 0.3 && x < w * 0.4 && y > h * 0.62) c = c.map((s, i) => s + 0.12 * (hash(x * 3 + i, y) - 0.5));
    rgb.set(c.map((s) => Math.min(1, Math.max(0, s))), (y * w + x) * 3);
  }
  return rgb;
}

// A lit, unanti-aliased three scene: silhouettes, panel lines, creases.
function scene(gl, w, h) {
  const target = new T.WebGLRenderTarget(w, h, { type: T.FloatType });
  const s = new T.Scene();
  s.background = new T.Color(0.015, 0.02, 0.045);
  const cam = new T.PerspectiveCamera(38, w / h, 0.1, 200);
  cam.position.set(3.4, 2.0, 5.6);
  cam.lookAt(0, 0.35, 0);
  const sun = new T.DirectionalLight(0xfff1dc, 2.6);
  sun.position.set(4, 6, 3);
  s.add(sun, new T.AmbientLight(0x6070a0, 0.5));
  const mat = (color, flat = false) => new T.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.2, flatShading: flat });
  const ground = new T.Mesh(new T.PlaneGeometry(80, 80), mat(0x4d5a3c));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.6;
  const hull = new T.Mesh(new T.BoxGeometry(2.6, 0.35, 1.1), mat(0xb8bcc4));
  hull.rotation.set(0.12, 0.42, 0.05);
  const fin = new T.Mesh(new T.BoxGeometry(0.05, 0.8, 0.9), mat(0x8a929e));
  fin.position.set(-0.9, 0.5, -0.2);
  fin.rotation.set(0.1, 0.42, -0.3);
  s.add(ground, hull, fin);
  for (let i = 0; i < 7; i++) {
    const line = new T.Mesh(new T.BoxGeometry(2.62, 0.012, 0.012), mat(0x22262c));
    line.position.set(0, 0.176, -0.5 + i * 0.16);
    hull.add(line);
  }
  const rock = new T.Mesh(new T.IcosahedronGeometry(0.7, 1), mat(0x6b5a4a, true));
  rock.position.set(1.6, -0.2, -1.4);
  const ring = new T.Mesh(new T.TorusGeometry(0.55, 0.06, 12, 48), mat(0xd0a050));
  ring.position.set(-1.7, 0.4, 0.6);
  ring.rotation.set(1.1, 0.3, 0);
  const mast = new T.Mesh(new T.CylinderGeometry(0.015, 0.015, 4, 6), mat(0xe0e0e0));
  mast.position.set(-0.4, 1.2, -2.5);
  mast.rotation.z = 0.06;
  const ridge = new T.Mesh(new T.BoxGeometry(30, 0.6, 0.6), mat(0x39402f));
  ridge.position.set(0, -0.55, -14);
  ridge.rotation.z = 0.012;
  s.add(rock, ring, mast, ridge);
  gl.setRenderTarget(target);
  gl.render(s, cam);
  const linear = new Float32Array(w * h * 4);
  gl.readRenderTargetPixels(target, 0, 0, w, h, linear);
  gl.setRenderTarget(null);
  target.dispose();
  const top = flipRows(linear, w, h, 4);
  const rgb = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    for (let c = 0; c < 3; c++) rgb[i * 3 + c] = Math.min(1, Math.max(0, top[i * 4 + c])) ** (1 / 2.2);
  }
  return rgb;
}

function toHalf(rgb, w, h) {
  const data = new Uint16Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = T.DataUtils.toHalfFloat(rgb[i * 3]);
    data[i * 4 + 1] = T.DataUtils.toHalfFloat(rgb[i * 3 + 1]);
    data[i * 4 + 2] = T.DataUtils.toHalfFloat(rgb[i * 3 + 2]);
    data[i * 4 + 3] = T.DataUtils.toHalfFloat(1);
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

function readGL(renderer, target, width, height) {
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

function png(width, height, fill) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  fill(img.data);
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL().split(',')[1];
}

function compare(stage, ref, actual, width, height) {
  const a = Float32Array.from(ref, T.DataUtils.fromHalfFloat);
  const b = Float32Array.from(actual, T.DataUtils.fromHalfFloat);
  const stats = computeChannelStats(a, b, width, height);
  let mismatched = 0;
  const diff = png(width, height, (out) => {
    for (let i = 0; i < a.length; i += 4) {
      let d = 0;
      for (let c = 0; c < 4; c++) d = Math.max(d, Math.abs(a[i + c] - b[i + c]));
      if (!(d <= 1e-2)) mismatched++;
      out[i] = Number.isFinite(d) ? d * 1000 * 255 : 255;
      out[i + 3] = 255;
    }
  });
  // Weights and edges are mostly zero: show them scaled so the image is legible.
  const view = (src) => png(width, height, (out) => {
    for (let i = 0; i < src.length; i += 4) {
      for (let c = 0; c < 3; c++) out[i + c] = Math.min(255, Math.max(0, src[i + c] * 255));
      if (stage === 'weights') out[i + 2] = Math.min(255, (src[i + 2] + src[i + 3]) * 255);
      out[i + 3] = 255;
    }
  });
  return {
    stage, width, height, stats, pixelsOver1e2: mismatched,
    diff, webgl: view(a), webgpu: view(b),
    nonZero: a.reduce((n, v, i) => n + (i % 4 < 2 && v !== 0 ? 1 : 0), 0),
  };
}

// The worst final-stage pixels with the weights the blend read for them
// (here, right neighbour, the row below on screen) on both backends.
function explain(raw, w, h) {
  const f = (arr, x, y) => (x < w && y < h ? Array.from(arr.slice((y * w + x) * 4, (y * w + x) * 4 + 4), (v) => +T.DataUtils.fromHalfFloat(v).toFixed(5)) : null);
  const [ref, act] = raw.final;
  const rows = [];
  for (let i = 0; i < w * h; i++) {
    let d = 0;
    for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(T.DataUtils.fromHalfFloat(ref[i * 4 + c]) - T.DataUtils.fromHalfFloat(act[i * 4 + c])));
    if (d > 1e-2) rows.push([d, i % w, Math.floor(i / w)]);
  }
  rows.sort((p, q) => q[0] - p[0]);
  return rows.slice(0, 12).map(([d, x, y]) => ({
    at: `${x},${y}`, d: +d.toFixed(4),
    wGL: [f(raw.weights[0], x, y), f(raw.weights[0], x + 1, y), f(raw.weights[0], x, y + 1)],
    wGPU: [f(raw.weights[1], x, y), f(raw.weights[1], x + 1, y), f(raw.weights[1], x, y + 1)],
    outGL: f(ref, x, y), outGPU: f(act, x, y),
  }));
}

export async function run() {
  const gl = new T.WebGLRenderer();
  gl.setClearColor(0x000000, 0); // src/main.js
  const gpu = new WebGPURenderer();
  await gpu.init();
  if (!gpu.backend.isWebGPUBackend) throw Error('WebGPU unavailable');
  const device = gpu.backend.device;
  device.pushErrorScope('validation');

  // The production WebGL setup (src/legacy-render-pipeline.js).
  const reference = new SMAAPass();
  reference.clear = true;
  reference._materialEdges.defines.SMAA_THRESHOLD = '0.04';
  reference._materialWeights.defines.SMAA_MAX_SEARCH_STEPS = '32';
  await Promise.all([reference._areaTexture.image.decode(), reference._searchTexture.image.decode()]);
  reference._areaTexture.needsUpdate = true;
  reference._searchTexture.needsUpdate = true;

  // The production WebGPU instance comes from the post chain.
  const post = new WebGPUPostChain(gpu, new T.PerspectiveCamera(), { liteClouds: false, gtaoEnabled: false });
  const smaa = post.smaa;
  if (!(smaa instanceof SMAAPassWebGPU)) throw Error('post chain has no SMAA pass (coarse pointer?)');
  await smaa.loaded;
  await smaa.checkCompilation();

  const cases = [];
  for (const [name, width, height, dpr] of [['shapes', 256, 160, 1], ['fractional', 121, 70, 1.25], ['scene', 480, 270, 1]]) {
    // EffectComposer hands SMAAPass the unrounded size; GL truncates it for
    // the textures and viewports, so the input target is whole pixels.
    const sizeW = width * dpr;
    const sizeH = height * dpr;
    const w = Math.floor(sizeW);
    const h = Math.floor(sizeH);
    const rgb = name === 'scene' ? scene(gl, w, h) : shapes(w, h);
    const pixels = toHalf(rgb, w, h);

    const glInput = new T.WebGLRenderTarget(w, h, { type: T.HalfFloatType, depthBuffer: false });
    const glOutput = new T.WebGLRenderTarget(w, h, { type: T.HalfFloatType, depthBuffer: false });
    uploadGL(gl, glInput, pixels);
    reference.setSize(sizeW, sizeH);
    reference.render(gl, glOutput, glInput, 0, false);

    const gpuInput = new T.RenderTarget(w, h, { type: T.HalfFloatType, depthBuffer: false });
    const gpuOutput = new T.RenderTarget(w, h, { type: T.HalfFloatType, depthBuffer: false });
    gpu.initRenderTarget(gpuInput);
    gpu.initRenderTarget(gpuOutput);
    device.queue.writeTexture({ texture: gpu.backend.get(gpuInput.texture).texture }, pixels, { bytesPerRow: w * 8 }, [w, h]);
    const refInput = readGL(gl, glInput, w, h);
    const actInput = await readGPU(gpu, gpuInput);
    if (pixels.some((v, i) => v !== refInput[i] || v !== actInput[i])) {
      throw Error(`${name}: uploaded SMAA inputs differ from the fixture`);
    }
    smaa.setSize(sizeW, sizeH);
    if (!smaa.render(gpuInput, gpuOutput)) throw Error('SMAA did not run');

    const raw = {
      // The SMAA intermediates are stored in GL row order on both backends.
      edges: [readGL(gl, reference._edgesRT, w, h), flipRows(await readGPU(gpu, smaa._edgesRT), w, h, 4)],
      weights: [readGL(gl, reference._weightsRT, w, h), flipRows(await readGPU(gpu, smaa._weightsRT), w, h, 4)],
      final: [readGL(gl, glOutput, w, h), await readGPU(gpu, gpuOutput)],
    };
    const stages = Object.entries(raw).map(([stage, [ref, act]]) => compare(stage, ref, act, w, h));
    stages.at(-1).details = explain(raw, w, h);
    // The pass must change the image (guards against a pass-through).
    const changed = raw.final[1].some((v, i) => i % 4 < 3 && v !== pixels[i]);
    cases.push({ name, size: `${w}x${h}`, resolution: [1 / sizeW, 1 / sizeH], changed, input: png(w, h, (out) => {
      for (let i = 0; i < w * h; i++) {
        for (let c = 0; c < 3; c++) out[i * 4 + c] = rgb[i * 3 + c] * 255;
        out[i * 4 + 3] = 255;
      }
    }), stages });
    for (const t of [glInput, glOutput, gpuInput, gpuOutput]) t.dispose();
  }
  const error = await device.popErrorScope();
  if (error) throw Error(error.message);
  reference.dispose();
  post.dispose();
  gl.dispose();
  gpu.dispose();
  return cases;
}
