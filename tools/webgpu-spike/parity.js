// WebGPU migration spike, test 1: is a line-for-line GLSL -> WGSL translation
// numerically faithful? The production cloud field GLSL runs untouched on
// WebGL 2; its WGSL translation runs on WebGPU; both read identical noise and
// weather inputs and write float32 results that are compared texel by texel.
import { cloudFieldGLSL } from '../../src/cloud/lite-cloud-pass.js';
import { buildLiteCloudNoise, LITE_CLOUD_NOISE_SIZE } from '../../src/cloud/lite-cloud-noise.js';
import { cloudFieldWGSL, harnessWGSL, harnessGLSL } from './cloud-field-wgsl.js';

const W = 512, H = 256;
const N = LITE_CLOUD_NOISE_SIZE;
const log = (...a) => { document.getElementById('log').textContent += a.join(' ') + '\n'; };

// ---------------------------------------------------------------- inputs
const R = 6371000;
const P = {
  synoptic: 1, shellBase: R + 1500, shellDepth: 9900, surfaceRange: 3200, liftBase: 1500,
  liftOn: 1, liftMax: 2600, sharp: 5, haze: 0.05, billow: 0.4, lightLod: 0, evolve: 7.37, warp: 11000,
};
P.shellTop = P.shellBase + P.shellDepth + P.liftMax;
// A non-trivial rotation (column-major 3x3), as the spinning weather frame.
function rotation(axis, angle) {
  const [x, y, z] = (() => { const l = Math.hypot(...axis); return axis.map((v) => v / l); })();
  const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
  // row-major then transposed to column-major
  const m = [t * x * x + c, t * x * y - s * z, t * x * z + s * y,
    t * x * y + s * z, t * y * y + c, t * y * z - s * x,
    t * x * z - s * y, t * y * z + s * x, t * z * z + c];
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}
const CLOUD_MAT = rotation([0.3, 0.8, 0.2], 0.7);

function hash(i, j, k) {
  let h = (i * 374761393 + j * 668265263 + k * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function smoothNoise(x, y, scale, k) {
  const xs = x / scale, ys = y / scale, x0 = Math.floor(xs), y0 = Math.floor(ys);
  const fx = xs - x0, fy = ys - y0, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash(x0, y0, k), b = hash(x0 + 1, y0, k), c = hash(x0, y0 + 1, k), d = hash(x0 + 1, y0 + 1, k);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
// 256x128 RGBA8 weather atlases: coverage blobs in R, surface height in G.
function atlas(k) {
  const w = 256, h = 128, out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    out[i] = Math.round(255 * (0.6 * smoothNoise(x, y, 23, k) + 0.4 * smoothNoise(x, y, 7, k + 1)));
    out[i + 1] = Math.round(255 * (0.5 * smoothNoise(x, y, 31, k + 2) + 0.5 * smoothNoise(x, y, 9, k + 3)));
    out[i + 2] = Math.round(255 * smoothNoise(x, y, 13, k + 4));
    out[i + 3] = 255;
  }
  return out;
}
const noise = buildLiteCloudNoise(N);
const cloudAtlas = atlas(11), surfaceAtlas = atlas(29);

// ---------------------------------------------------------------- WebGL 2
function runWebGL() {
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const gl = canvas.getContext('webgl2');
  if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('no EXT_color_buffer_float');
  const vs = `#version 300 es
    void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
  const fs = `#version 300 es
    precision highp float; precision highp int;
    ${cloudFieldGLSL}
    ${harnessGLSL}`;
  const shader = (type, src) => {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, shader(gl.VERTEX_SHADER, vs));
  gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);
  const tex3 = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_3D, tex3);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, N, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, noise);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.REPEAT);
  const tex2 = (unit, data) => {
    const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 128, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  };
  tex2(1, cloudAtlas); tex2(2, surfaceAtlas);
  const u = (n) => gl.getUniformLocation(prog, n);
  gl.uniform1i(u('uNoise'), 0); gl.uniform1i(u('uCloudTex'), 1); gl.uniform1i(u('uSurfaceTex'), 2);
  gl.uniformMatrix3fv(u('uCloudMat'), false, CLOUD_MAT);
  for (const [k, v] of Object.entries(P)) gl.uniform1f(u('u' + k[0].toUpperCase() + k.slice(1)), v);
  gl.uniform2f(u('uSize'), W, H);
  const target = gl.createTexture();
  gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, target);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, W, H);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
  gl.viewport(0, 0, W, H);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  const out = new Float32Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, out);   // row 0 = bottom
  return { out, renderer: gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) };
}

// ---------------------------------------------------------------- WebGPU
async function runWebGPU() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('no WebGPU adapter');
  const device = await adapter.requestDevice();
  const errors = [];
  device.addEventListener('uncapturederror', (e) => errors.push(e.error.message));
  const module = device.createShaderModule({ code: cloudFieldWGSL + harnessWGSL });
  const info = await module.getCompilationInfo();
  const msgs = info.messages.filter((m) => m.type === 'error');
  if (msgs.length) throw new Error(msgs.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join('\n'));
  const noiseTex = device.createTexture({ size: [N, N, N], dimension: '3d', format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  device.queue.writeTexture({ texture: noiseTex }, noise, { bytesPerRow: N * 4, rowsPerImage: N }, [N, N, N]);
  const atlasTex = (data) => {
    const t = device.createTexture({ size: [256, 128], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    device.queue.writeTexture({ texture: t }, data, { bytesPerRow: 1024 }, [256, 128]);
    return t;
  };
  const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat' });
  // CloudUniforms: mat3x3 (3 x vec4 = 48 bytes) + 16 floats
  const ub = new Float32Array(12 + 16);
  for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) ub[c * 4 + r] = CLOUD_MAT[c * 3 + r];
  ub.set([P.synoptic, P.shellBase, P.shellTop, P.shellDepth, P.surfaceRange, P.liftBase, P.liftOn, P.liftMax,
    P.sharp, P.haze, P.billow, P.lightLod, P.evolve, P.warp, 0, 0], 12);
  const ubuf = device.createBuffer({ size: ub.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(ubuf, 0, ub);
  const hbuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(hbuf, 0, new Float32Array([W, H, 0, 0]));
  const pipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module, entryPoint: 'vs' },
    fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba32float' }] },
    primitive: { topology: 'triangle-list' },
  });
  const bind = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: ubuf } },
      { binding: 1, resource: noiseTex.createView() },
      { binding: 2, resource: sampler },
      { binding: 3, resource: atlasTex(cloudAtlas).createView() },
      { binding: 4, resource: atlasTex(surfaceAtlas).createView() },
      { binding: 5, resource: { buffer: hbuf } },
    ],
  });
  const target = device.createTexture({ size: [W, H], format: 'rgba32float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
  const read = device.createBuffer({ size: W * H * 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const enc = device.createCommandEncoder();
  const pass = enc.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
  pass.setPipeline(pipeline); pass.setBindGroup(0, bind); pass.draw(3); pass.end();
  enc.copyTextureToBuffer({ texture: target }, { buffer: read, bytesPerRow: W * 16 }, [W, H]);
  device.queue.submit([enc.finish()]);
  await read.mapAsync(GPUMapMode.READ);
  const raw = new Float32Array(read.getMappedRange().slice(0));
  read.unmap();
  if (errors.length) throw new Error(errors.join('\n'));
  // flip rows so row 0 = bottom, as WebGL reads
  const out = new Float32Array(W * H * 4);
  for (let y = 0; y < H; y++) out.set(raw.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4);
  const ai = adapter.info || {};
  return { out, renderer: `${ai.vendor || ''} ${ai.architecture || ''} ${ai.description || ''}`.trim() };
}

// ---------------------------------------------------------------- compare
function view(title, data, channel, scale = 1, diff = null) {
  const c = document.createElement('canvas'); c.width = W; c.height = H; c.title = title;
  const ctx = c.getContext('2d'); const img = ctx.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const s = (y * W + x) * 4, d = ((H - 1 - y) * W + x) * 4;
    const v = diff ? Math.abs(data[s + channel] - diff[s + channel]) * scale : data[s + channel] * scale;
    const g = Math.max(0, Math.min(255, Math.round(v * 255)));
    img.data[d] = diff ? g : g; img.data[d + 1] = diff ? Math.round(g * 0.35) : g; img.data[d + 2] = diff ? 0 : g; img.data[d + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const wrap = document.createElement('div'); wrap.textContent = title; wrap.appendChild(c);
  document.getElementById('views').appendChild(wrap);
  return c.toDataURL('image/png');
}

window.parityResult = (async () => {
  const gl = runWebGL();
  const gpu = await runWebGPU();
  const names = ['density(24-step column)', 'coverage', 'crown', 'ceiling'];
  const stats = names.map((name, c) => {
    let max = 0, sum = 0, over3 = 0, over2 = 0, refMax = 0, nan = 0;
    for (let i = c; i < gl.out.length; i += 4) {
      const a = gl.out[i], b = gpu.out[i];
      if (!Number.isFinite(a) || !Number.isFinite(b)) { nan++; continue; }
      const d = Math.abs(a - b);
      max = Math.max(max, d); sum += d; refMax = Math.max(refMax, Math.abs(a));
      if (d > 1e-3) over3++;
      if (d > 1e-2) over2++;
    }
    const n = W * H;
    return { name, maxAbs: max, meanAbs: sum / n, pctOver1e3: over3 / n * 100, pctOver1e2: over2 / n * 100, refMax, nonFinite: nan };
  });
  const images = {
    gl: view('WebGL 2 (production GLSL)', gl.out, 0, 1.6),
    gpu: view('WebGPU (WGSL translation)', gpu.out, 0, 1.6),
    diff: view('|diff| x 1000', gl.out, 0, 1000, gpu.out),
  };
  log(JSON.stringify({ gl: gl.renderer, gpu: gpu.renderer, stats }, null, 2));
  return { glRenderer: gl.renderer, gpuRenderer: gpu.renderer, stats, images };
})().catch((e) => { log('ERROR ' + (e.stack || e)); return { error: String(e.stack || e) }; });
