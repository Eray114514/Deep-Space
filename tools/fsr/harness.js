import { FsrUpscaler, jitterOffset, jitterPhaseCount } from '../../src/webgpu/post/fsr/fsr-upscaler.js';
import { baseline, cutFrame, frames, groundTruth, height, inputs, width } from './scenes.js';
import { measure, paint } from './metrics.js';

const methods = ['No AA', 'TAA', 'FSR', 'RCAS'];
const camera = { cameraNear: 0.1, cameraFar: 1000, cameraFovVertical: 1.05, frameTimeDelta: 1000 / 60 };
export const panels = [0, 10, 14, 15, 25];

function encodeBytes(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}

function fixtureTextures(device, w, h) {
  const make = format => device.createTexture({ format, size: [w, h],
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  const color = make('rgba32float'), depth = make('r32float'), motionVectors = make('rg32float'), mask = make('r8unorm');
  const write = (texture, array) => device.queue.writeTexture({ texture }, array,
    { bytesPerRow: array.byteLength / h }, [w, h]);
  return { color, depth, motionVectors, reactiveMask: mask, transparencyMask: mask,
    upload(image) { write(color, image.color); write(depth, image.depth); write(motionVectors, image.motion); write(mask, image.mask); },
    dispose() { for (const t of [color, depth, motionVectors, mask]) t.destroy(); } };
}

async function outputs(device, fsr, buffer) {
  const row = Math.ceil(width * 8 / 256) * 256, size = row * height;
  const encoder = device.createCommandEncoder();
  for (const [i, texture] of [fsr.history[(fsr.frame - 1) % 2], fsr.output].entries()) {
    encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: row, offset: size * i }, [width, height]);
  }
  device.queue.submit([encoder.finish()]);
  await buffer.mapAsync(GPUMapMode.READ);
  const half = new Float16Array(buffer.getMappedRange());
  const images = [0, 1].map(i => {
    const rgb = new Float32Array(width * height * 3);
    for (let y = 0, p = 0; y < height; y++) for (let x = 0; x < width; x++, p += 3) {
      const n = (i * size + y * row) / 2 + x * 4;
      for (let c = 0; c < 3; c++) rgb[p + c] = half[n + c];
    }
    return rgb;
  });
  const packed = new Uint8Array(half.buffer, size, size).slice();
  buffer.unmap();
  return { images, packed };
}

export async function setup() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter || adapter.info.isFallbackAdapter) throw new Error('FSR test requires a hardware adapter');
  const device = await adapter.requestDevice({ requiredFeatures: adapter.features.has('timestamp-query') ? ['timestamp-query'] : [] });
  const errors = [];
  device.addEventListener('uncapturederror', event => errors.push(event.error.message));
  const fsr = await FsrUpscaler.create(device);
  return { device, fsr, errors, adapter: { vendor: adapter.info.vendor, architecture: adapter.info.architecture,
    description: adapter.info.description, shaderF16: adapter.features.has('shader-f16'),
    subgroups: adapter.features.has('subgroups'), timestamps: device.features.has('timestamp-query') } };
}

// Exercise the phase-2 entry points on an odd grid, including a real reversed
// depth attachment. Constant HDR must survive jitter, exposure and a reset.
export async function checkInputs({ device, fsr, errors }) {
  const w = 67, h = 47;
  const t = fixtureTextures(device, w, h);
  const depth = device.createTexture({ format: 'depth32float', size: [w, h],
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
  const read = device.createBuffer({ size: 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  try {
    const image = inputs('edge', 0, w, h, [0, 0]);
    for (let i = 0; i < w * h; i++) image.color.set([2, 0.5, 1, 1], i * 4);
    image.depth.fill(0.25);
    t.upload(image);
    const enc = device.createCommandEncoder();
    enc.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: depth.createView(),
      depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 0.25 } }).end();
    device.queue.submit([enc.finish()]);
    fsr.setSize(w, h, 99, 73);
    for (const z of [t.depth, depth]) {
      fsr.reset();
      const out = fsr.dispatch({ ...camera, color: t.color, depth: z, motionVectors: t.motionVectors,
        exposure: 2, preExposure: 1.5, cameraFar: Infinity });
      const copy = device.createCommandEncoder();
      copy.copyTextureToBuffer({ texture: out, origin: [49, 36] }, { buffer: read }, [1, 1]);
      device.queue.submit([copy.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const values = Array.from(new Float16Array(read.getMappedRange()));
      read.unmap();
      if (!values.every((v, i) => Math.abs(v - [2, 0.5, 1, 1][i]) < 0.005)) {
        throw new Error('Manual exposure/depth input changed constant HDR: ' + values);
      }
    }
    if (errors.length) throw new Error(errors.join('\n'));
  } finally { read.destroy(); depth.destroy(); t.dispose(); }
}

export async function runScene({ device, fsr, errors }, scene, native, nativeComparison = false) {
  const w = native ? width : width * 2 / 3, h = native ? height : height * 2 / 3;
  const textures = fixtureTextures(device, w, h), phases = jitterPhaseCount(w, width);
  const buf = device.createBuffer({ size: Math.ceil(width * 8 / 256) * 256 * height * 2,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const previous = [], rows = methods.map(() => []), exported = [];
  let previousReference, cutResetMax = null;
  const canvas = document.createElement('canvas'), gutter = 60, title = 20;
  canvas.width = width * panels.length + gutter; canvas.height = height * 5 + title;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#171a20'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'white'; ctx.font = '12px system-ui';
  ['4×4 ref', ...methods].forEach((label, i) => ctx.fillText(label, 3, title + height * (i + 0.5)));
  panels.forEach((f, i) => ctx.fillText(scene + '  f' + f, gutter + width * i + 4, 14));
  fsr.setSize(w, h, width, height);
  try {
    let staticRef;
    for (let f = 0; f < frames; f++) {
      const reset = f === 0 || (scene === 'cut' && f === cutFrame);
      const jitter = jitterOffset(scene === 'cut' && f >= cutFrame ? f - cutFrame : f, phases);
      const image = inputs(scene, f, w, h, jitter);
      textures.upload(image);
      const args = { ...camera, ...textures, reset, jitter, sharpness: 0.55 };
      fsr.dispatch(args);
      const { images, packed } = await outputs(device, fsr, buf);
      if (scene === 'cut' && f === cutFrame) {
        const fresh = new FsrUpscaler(device, fsr.pipelines);
        fresh.setSize(w, h, width, height); fresh.dispatch(args);
        const clean = (await outputs(device, fresh, buf)).images[0];
        cutResetMax = clean.reduce((v, n, i) => Math.max(v, Math.abs(n - images[0][i])), 0);
        fresh.dispose();
      }
      const noAA = baseline(inputs(scene, f, w, h, [0, 0]), w, h, [0, 0]);
      const taa = baseline(image, w, h, jitter, reset ? null : previous[1]);
      const all = [noAA, taa, ...images];
      const isStatic = ['edge', 'wire', 'glints', 'texture'].includes(scene);
      const ref = isStatic ? (staticRef ??= groundTruth(scene, f)) : groundTruth(scene, f);
      all.forEach((rgb, i) => {
        const m = measure(rgb, ref, reset ? null : previous[i], previousReference, scene, f);
        if (!Number.isFinite(m.rmse)) throw new Error('Nonfinite output ' + [scene, f, methods[i]]);
        rows[i].push(m); previous[i] = rgb;
      });
      previousReference = ref;
      const col = panels.indexOf(f);
      if (col >= 0) {
        [ref, ...all].forEach((rgb, y) => paint(ctx, rgb, gutter + col * width, title + y * height));
        if (nativeComparison) exported.push(encodeBytes(packed));
      }
    }
    if (errors.length) throw new Error(errors.join('\n'));
    const summary = rows.map((row, i) => {
      const mean = (key, slice) => slice.reduce((sum, m) => sum + m[key], 0) / slice.length;
      const trail = row.filter(m => m.trailPixels > 0);
      return { method: methods[i], rmseFirst: row[0].rmse, rmseLast: row.at(-1).rmse,
        meanRmse: mean('rmse', row), flicker: mean('temporal', row.slice(-8)),
        trailLength: trail.length ? Math.max(...trail.map(m => m.trailLength)) : null,
        trailEnergy: trail.length ? trail.reduce((s, m) => s + m.trailEnergy, 0) / trail.reduce((s, m) => s + m.trailPixels, 0) : null,
        sharpness: row.at(-1).edge, cutError: scene === 'cut' ? row[cutFrame].rmse : null };
    });
    return { scene, mode: native ? 'Native AA' : 'Quality', summary, cutResetMax, exported,
      strip: canvas.toDataURL('image/png').split(',')[1] };
  } finally { textures.dispose(); buf.destroy(); }
}

export async function timePasses({ device, fsr, errors }, native) {
  if (!device.features.has('timestamp-query')) throw new Error('Timestamp queries unavailable');
  const w = native ? 2560 : 1707, h = native ? 1440 : 960;
  fsr.setSize(w, h, 2560, 1440);
  const textures = fixtureTextures(device, w, h);
  textures.upload(inputs('rotation', 12, w, h, [0, 0]));
  // Keep the laptop GPU busy between samples. A MAP_READ round trip after
  // every frame lets boost clocks drift between otherwise identical draws.
  const batchSize = 16, queriesPerFrame = 18, bytes = batchSize * queriesPerFrame * 8;
  const querySet = device.createQuerySet({ type: 'timestamp', count: batchSize * queriesPerFrame });
  const resolve = device.createBuffer({ size: bytes, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size: bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const measurements = {};
  try {
    for (let batch = 0; batch < 12; batch++) {
      const names = [];
      for (let f = 0; f < batchSize; f++) {
        let index = f * queriesPerFrame;
        fsr.dispatch({ ...camera, ...textures, sharpness: 0.55, reset: batch === 0 && f === 0,
          timestampWrites(name) {
            if (f === 0) names.push(name);
            return { querySet, beginningOfPassWriteIndex: index++, endOfPassWriteIndex: index++ };
          } });
      }
      const enc = device.createCommandEncoder();
      enc.resolveQuerySet(querySet, 0, batchSize * queriesPerFrame, resolve, 0);
      enc.copyBufferToBuffer(resolve, 0, read, 0, read.size);
      device.queue.submit([enc.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const ts = new BigUint64Array(read.getMappedRange());
      if (batch >= 8) for (let f = 0; f < batchSize; f++) {
        let total = 0;
        names.forEach((name, i) => {
          const index = f * queriesPerFrame + i * 2;
          const ms = Number(ts[index + 1] - ts[index]) / 1e6;
          (measurements[name] ??= []).push(ms); total += ms;
        });
        (measurements.total ??= []).push(total);
      }
      read.unmap();
    }
    if (errors.length) throw new Error(errors.join('\n'));
    return Object.fromEntries(Object.entries(measurements).map(([k, a]) => {
      a.sort((x, y) => x - y);
      return [k, { p50: (a[31] + a[32]) / 2, p10: a[6], p90: a[57] }];
    }));
  } finally { querySet.destroy(); read.destroy(); resolve.destroy(); textures.dispose(); }
}

