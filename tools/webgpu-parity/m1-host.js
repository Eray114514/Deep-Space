// M1 host self-test:
//  1) Check WgslPass bindings and readback using shared weather inputs.
//     The two renderers now model cloud density differently. Check actual
//     cloud passes in lite-cloud-paritytest.js, not against the original spike.
//  2) Verify 3D box-filter mipmap parity (GL gl.generateMipmap vs WgslPass).
//  3) Verify MRT (count: 3), 2D RenderTarget mipmap generation, depth DataTexture
//     upload (kind: 'depth'), and rendering to canvas (target = null).
import * as THREE from 'three/webgpu';
import { cloudFieldGLSL } from '../../src/cloud/lite-cloud-pass.js';
import { buildLiteCloudNoise, LITE_CLOUD_NOISE_SIZE } from '../../src/cloud/lite-cloud-noise.js';
import {
  cloudFieldBindingsWGSL, cloudFieldTextures, cloudFieldUniformLayout, cloudLiftWGSL, weatherAtlasWGSL,
} from '../../src/webgpu/post/cloud/cloud-field-wgsl.js';
import { fullscreenVsWGSL, wgslStructFromLayout } from '../../src/webgpu/post/common/depth-wgsl.js';
import { WgslPass } from '../../src/webgpu/post/wgsl-pass.js';

const W = 512, H = 256;
const N = LITE_CLOUD_NOISE_SIZE;
const log = (...a) => { document.getElementById('log').textContent += a.join(' ') + '\n'; };

const R = 6371000;
const P = {
  shellBase: R + 1500, surfaceRange: 3200, liftBase: 1500, liftOn: 1, liftMax: 2600,
};

function rotationMatrix3(axis, angle) {
  const l = Math.hypot(...axis);
  const [x, y, z] = axis.map((v) => v / l);
  const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
  // THREE.Matrix3.set takes row-major arguments and stores column-major in .elements
  return new THREE.Matrix3().set(
    t * x * x + c, t * x * y - s * z, t * x * z + s * y,
    t * x * y + s * z, t * y * y + c, t * y * z - s * x,
    t * x * z - s * y, t * y * z + s * x, t * z * z + c,
  );
}
const CLOUD_MAT3 = rotationMatrix3([0.3, 0.8, 0.2], 0.7);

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

const noiseData = buildLiteCloudNoise(N);
const cloudAtlasData = atlas(11);
const surfaceAtlasData = atlas(29);

function compileGL(gl, vs, fs) {
  const make = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, make(gl.VERTEX_SHADER, vs));
  gl.attachShader(prog, make(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  return prog;
}

function runWebGLCloudField() {
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const gl = canvas.getContext('webgl2');
  if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('no EXT_color_buffer_float');
  const vs = `#version 300 es
    void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
  const fs = `#version 300 es
    precision highp float; precision highp int;
    ${cloudFieldGLSL}
    uniform vec2 uSize;
    out vec4 outColor;
    void main() {
      vec2 uv = gl_FragCoord.xy / uSize;
      vec3 p = normalize(vec3(uv * 2.0 - 1.0, 0.5)) * uShellBase;
      vec3 q = uCloudMat * p;
      vec3 weather = weatherAt(p);
      float cover = synopticCoverage(weatherAtlasSample(uCloudTex, q).r, 0.42);
      outColor = vec4(cover, weather.y / uLiftMax, weather.z, textureLod(uNoise, q / uShellBase, 0.0).b);
    }`;
  const prog = compileGL(gl, vs, fs);
  gl.useProgram(prog);

  const tex3 = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_3D, tex3);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, N, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, noiseData);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.REPEAT);
  gl.generateMipmap(gl.TEXTURE_3D);

  const tex2 = (unit, data) => {
    const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 128, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  };
  tex2(1, cloudAtlasData); tex2(2, surfaceAtlasData);

  const u = (n) => gl.getUniformLocation(prog, n);
  gl.uniform1i(u('uNoise'), 0); gl.uniform1i(u('uCloudTex'), 1); gl.uniform1i(u('uSurfaceTex'), 2);
  gl.uniformMatrix3fv(u('uCloudMat'), false, CLOUD_MAT3.elements);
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
  const cloudOut = new Float32Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, cloudOut);

  // Also test 3D mipmap sampling across lods 0..4 on the same WebGL context
  const mipFs = `#version 300 es
    precision highp float;
    precision highp sampler3D;
    uniform sampler3D uNoise;
    out vec4 outColor;
    void main() {
      vec2 uv = gl_FragCoord.xy / vec2(${W}.0, ${H}.0);
      float lod = floor(uv.y * 4.0) + fract(uv.x * 2.0) * 0.75;
      vec3 coord = vec3(uv.x * 1.7 + 0.13, uv.y * 1.3 + 0.29, fract(uv.x * 0.7 + uv.y * 0.5) + 0.07);
      outColor = textureLod(uNoise, coord, lod);
    }`;
  const mipProg = compileGL(gl, vs, mipFs);
  gl.useProgram(mipProg);
  gl.uniform1i(gl.getUniformLocation(mipProg, 'uNoise'), 0);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  const mipOut = new Float32Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, mipOut);

  return { cloudOut, mipOut };
}

async function readGpuTextureFloat(device, gpuTex, w, h, flipY = true) {
  const bytesPerRow = Math.ceil((w * 16) / 256) * 256;
  const read = device.createBuffer({
    size: bytesPerRow * h,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  const enc = device.createCommandEncoder();
  enc.copyTextureToBuffer({ texture: gpuTex }, { buffer: read, bytesPerRow }, [w, h]);
  device.queue.submit([enc.finish()]);
  await read.mapAsync(GPUMapMode.READ);
  const mapped = new Uint8Array(read.getMappedRange());
  const out = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const srcRow = new Float32Array(mapped.buffer, mapped.byteOffset + y * bytesPerRow, w * 4);
    const dstY = flipY ? h - 1 - y : y;
    out.set(srcRow, dstY * w * 4);
  }
  read.unmap();
  read.destroy();
  return out;
}

function compareFloatRGBA(a, b, names) {
  const n = a.length / 4;
  return names.map((name, c) => {
    let max = 0, sum = 0, over3 = 0, over2 = 0, refMax = 0, nan = 0;
    for (let i = c; i < a.length; i += 4) {
      const va = a[i], vb = b[i];
      if (!Number.isFinite(va) || !Number.isFinite(vb)) { nan++; continue; }
      const d = Math.abs(va - vb);
      if (d > max) max = d;
      sum += d;
      if (Math.abs(va) > refMax) refMax = Math.abs(va);
      if (d > 1e-3) over3++;
      if (d > 1e-2) over2++;
    }
    return { name, maxAbs: max, meanAbs: sum / n, pctOver1e3: (over3 / n) * 100, pctOver1e2: (over2 / n) * 100, refMax, nonFinite: nan };
  });
}

async function runTests() {
  const glRes = runWebGLCloudField();

  const renderer = new THREE.WebGPURenderer({ antialias: false });
  renderer.setSize(W, H);
  renderer.setPixelRatio(1);
  document.body.appendChild(renderer.domElement);
  await renderer.init();
  const device = renderer.backend.device;
  const gpuErrors = [];
  device.addEventListener('uncapturederror', (e) => gpuErrors.push(e.error.message));

  // Build Three.js Data3DTexture and DataTextures (host uploads + generates 3D box mipmaps)
  const noiseTex = new THREE.Data3DTexture(noiseData, N, N, N);
  noiseTex.format = THREE.RGBAFormat;
  noiseTex.type = THREE.UnsignedByteType;
  noiseTex.minFilter = THREE.LinearMipmapLinearFilter;
  noiseTex.magFilter = THREE.LinearFilter;
  noiseTex.wrapS = noiseTex.wrapT = noiseTex.wrapR = THREE.RepeatWrapping;
  noiseTex.generateMipmaps = true;
  noiseTex.needsUpdate = true;

  const makeAtlasTex = (data) => {
    const t = new THREE.DataTexture(data, 256, 128, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.minFilter = THREE.NearestFilter;
    t.magFilter = THREE.NearestFilter;
    t.needsUpdate = true;
    return t;
  };
  const cloudTex = makeAtlasTex(cloudAtlasData);
  const surfaceTex = makeAtlasTex(surfaceAtlasData);

  // ---- Test 1: Shared weather inputs via WgslPass. Sample the unwarped
  // atlas before the two renderers apply different advection and breakup.
  const cloudHarnessWGSL = /* wgsl */`
    ${wgslStructFromLayout('WeatherUniforms', cloudFieldUniformLayout)}
    @group(0) @binding(0) var<uniform> U: WeatherUniforms;
    ${cloudFieldBindingsWGSL}
    ${weatherAtlasWGSL}
    ${cloudLiftWGSL}
    ${fullscreenVsWGSL}
    @fragment fn fs(input: VsOut) -> @location(0) vec4f {
      let uv = vec2f(input.vUv.x, 1.0 - input.vUv.y);
      let p = normalize(vec3f(uv * 2.0 - 1.0, 0.5)) * U.uShellBase;
      let q = U.uCloudMat * p;
      let atlas = weatherAtlasSample(uCloudTex, q);
      let cover = synopticCoverage(atlas.r, 0.42);
      return vec4f(cover, liftAt(p) / U.uLiftMax, atlas.b, textureSampleLevel(uNoise, sNoise, q / U.uShellBase, 0.0).b);
    }
  `;

  const cloudUniforms = {
    uCloudMat: { value: CLOUD_MAT3 },
    uShellBase: { value: P.shellBase },
    uSurfaceRange: { value: P.surfaceRange },
    uLiftBase: { value: P.liftBase },
    uLiftOn: { value: P.liftOn },
    uLiftMax: { value: P.liftMax },
    uNoise: { value: noiseTex },
    uCloudTex: { value: cloudTex },
    uSurfaceTex: { value: surfaceTex },
  };
  const cloudPass = new WgslPass(renderer, {
    label: 'm1-weather-inputs',
    code: cloudHarnessWGSL,
    uniforms: cloudUniforms,
    layout: cloudFieldUniformLayout,
    textures: { 1: cloudFieldTextures[1], 3: cloudFieldTextures[3], 4: cloudFieldTextures[4] },
  });
  await cloudPass.checkCompilation();

  const outRT = new THREE.RenderTarget(W, H, { type: THREE.FloatType, depthBuffer: false });
  cloudPass.render(outRT);
  const cloudGpuOut = await readGpuTextureFloat(device, renderer.backend.get(outRT.texture).texture, W, H, true);
  const cloudStats = compareFloatRGBA(glRes.cloudOut, cloudGpuOut, ['coverage', 'lift', 'stratiform', 'noise']);

  // ---- Test 2: 3D mipmap parity
  const mipPass = new WgslPass(renderer, {
    label: 'm1-3d-mip',
    code: /* wgsl */`
      @group(0) @binding(1) var uNoise: texture_3d<f32>;
      @group(0) @binding(2) var uNoiseSampler: sampler;
      @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
        let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
        return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
      }
      @fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
        let size = vec2f(${W}.0, ${H}.0);
        let uv = vec2f(pos.x, size.y - pos.y) / size;
        let lod = floor(uv.y * 4.0) + fract(uv.x * 2.0) * 0.75;
        let coord = vec3f(uv.x * 1.7 + 0.13, uv.y * 1.3 + 0.29, fract(uv.x * 0.7 + uv.y * 0.5) + 0.07);
        return textureSampleLevel(uNoise, uNoiseSampler, coord, lod);
      }
    `,
    uniforms: { uNoise: { value: noiseTex } },
    layout: [],
    textures: {
      1: { uniform: 'uNoise', kind: '3d', sampler: true },
    },
  });
  await mipPass.checkCompilation();
  mipPass.render(outRT);
  const mipGpuOut = await readGpuTextureFloat(device, renderer.backend.get(outRT.texture).texture, W, H, true);
  const mipStats = compareFloatRGBA(glRes.mipOut, mipGpuOut, ['r', 'g', 'b', 'a']);

  // ---- Test 3: MRT (count: 3, HalfFloatType = 24 bytes <= 32 byte WebGPU default limit)
  // + 2D RenderTarget mipmap + depth DataTexture + canvas (null)
  const mrtRT = new THREE.RenderTarget(16, 16, { count: 3, type: THREE.HalfFloatType, depthBuffer: false });
  const depthValues = new Float32Array(16 * 16);
  for (let i = 0; i < 256; i++) depthValues[i] = (i + 0.5) / 256;
  const depthDataTex = new THREE.DataTexture(depthValues, 16, 16, THREE.RedFormat, THREE.FloatType);
  depthDataTex.needsUpdate = true;

  const mrtPass = new WgslPass(renderer, {
    label: 'm1-mrt-depth',
    code: /* wgsl */`
      struct U { scale: f32, pad0: f32, pad1: f32, pad2: f32 }
      @group(0) @binding(0) var<uniform> u: U;
      @group(0) @binding(1) var tDepth: texture_depth_2d;
      struct Out {
        @location(0) a: vec4f,
        @location(1) b: vec4f,
        @location(2) c: vec4f,
      }
      @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
        let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
        return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
      }
      @fragment fn fs(@builtin(position) pos: vec4f) -> Out {
        let d = textureLoad(tDepth, vec2i(pos.xy), 0);
        return Out(vec4f(d, 0.0, 0.0, 1.0), vec4f(0.0, d * u.scale, 0.0, 1.0), vec4f(0.0, 0.0, 1.0 - d, 1.0));
      }
    `,
    uniforms: { scale: { value: 2.0 }, tDepth: { value: depthDataTex } },
    layout: [['scale', 'f32']],
    textures: { 1: { uniform: 'tDepth', kind: 'depth' } },
  });
  await mrtPass.checkCompilation();
  mrtPass.render(mrtRT);

  // Read back HalfFloat MRT attachments via a quick copy/readback helper
  async function readHalfFloatTex(gpuTex, w, h) {
    const bytesPerRow = Math.ceil((w * 8) / 256) * 256;
    const read = device.createBuffer({ size: bytesPerRow * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: gpuTex }, { buffer: read, bytesPerRow }, [w, h]);
    device.queue.submit([enc.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const mapped = new Uint8Array(read.getMappedRange());
    const out = new Float32Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      const row = new Uint16Array(mapped.buffer, mapped.byteOffset + y * bytesPerRow, w * 4);
      for (let i = 0; i < w * 4; i++) out[y * w * 4 + i] = THREE.DataUtils.fromHalfFloat(row[i]);
    }
    read.unmap();
    read.destroy();
    return out;
  }

  const mrt0 = await readHalfFloatTex(renderer.backend.get(mrtRT.textures[0]).texture, 16, 16);
  const mrt1 = await readHalfFloatTex(renderer.backend.get(mrtRT.textures[1]).texture, 16, 16);
  const mrt2 = await readHalfFloatTex(renderer.backend.get(mrtRT.textures[2]).texture, 16, 16);
  let mrtMaxErr = 0;
  for (let i = 0; i < 256; i++) {
    const d = depthValues[i];
    mrtMaxErr = Math.max(
      mrtMaxErr,
      Math.abs(mrt0[i * 4] - THREE.DataUtils.fromHalfFloat(THREE.DataUtils.toHalfFloat(d))),
      Math.abs(mrt1[i * 4 + 1] - THREE.DataUtils.fromHalfFloat(THREE.DataUtils.toHalfFloat(d * 2.0))),
      Math.abs(mrt2[i * 4 + 2] - THREE.DataUtils.fromHalfFloat(THREE.DataUtils.toHalfFloat(1.0 - d))),
    );
  }

  // 2D RenderTarget with generateMipmaps: true
  const rtMip = new THREE.RenderTarget(16, 16, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
  });
  const rtMipWritePass = new WgslPass(renderer, {
    label: 'm1-rt-mip-write',
    code: /* wgsl */`
      @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
        let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
        return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
      }
      @fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
        let v = select(0.2, 0.8, pos.x >= 8.0);
        return vec4f(v, 0.5, 0.0, 1.0);
      }
    `,
    uniforms: {},
    layout: [],
    textures: {},
  });
  await rtMipWritePass.checkCompilation();
  rtMipWritePass.render(rtMip);
  const rtMipLevelCount = renderer.backend.get(rtMip.texture).texture.mipLevelCount;

  const rtMipReadRT = new THREE.RenderTarget(4, 4, { type: THREE.FloatType, depthBuffer: false });
  const rtMipReadPass = new WgslPass(renderer, {
    label: 'm1-rt-mip-read',
    code: /* wgsl */`
      @group(0) @binding(1) var srcTex: texture_2d<f32>;
      @group(0) @binding(2) var srcSamp: sampler;
      @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
        let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
        return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
      }
      @fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
        return textureSampleLevel(srcTex, srcSamp, vec2f(0.5, 0.5), 4.0);
      }
    `,
    uniforms: { srcTex: { value: rtMip.texture } },
    layout: [],
    textures: { 1: { uniform: 'srcTex', kind: '2d', sampler: true } },
  });
  await rtMipReadPass.checkCompilation();
  rtMipReadPass.render(rtMipReadRT);
  const rtMipSample = await readGpuTextureFloat(device, renderer.backend.get(rtMipReadRT.texture).texture, 4, 4, false);

  // Canvas render (target = null)
  const canvasPass = new WgslPass(renderer, {
    label: 'm1-canvas',
    code: /* wgsl */`
      @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
        let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
        return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
      }
      @fragment fn fs() -> @location(0) vec4f { return vec4f(0.2, 0.4, 0.6, 1.0); }
    `,
  });
  await canvasPass.checkCompilation();
  canvasPass.render(null);

  // Clean up
  cloudPass.dispose();
  mipPass.dispose();
  mrtPass.dispose();
  rtMipWritePass.dispose();
  rtMipReadPass.dispose();
  canvasPass.dispose();
  outRT.dispose();
  mrtRT.dispose();
  rtMip.dispose();
  rtMipReadRT.dispose();
  noiseTex.dispose();
  cloudTex.dispose();
  surfaceTex.dispose();
  depthDataTex.dispose();

  // Wait for GPU queue to catch any async validation errors
  await device.queue.onSubmittedWorkDone();

  const result = {
    cloudStats,
    mipStats,
    mrtMaxErr,
    rtMipLevelCount,
    rtMipTopAvgR: rtMipSample[0], // average of 0.2 and 0.8 = 0.5
    gpuErrors,
  };
  log(JSON.stringify(result, null, 2));
  return result;
}

window.m1Result = runTests().catch((e) => {
  log('ERROR ' + (e.stack || e));
  return { error: String(e.stack || e) };
});
