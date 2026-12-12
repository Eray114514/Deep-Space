// Compare the CPU query used by terrain lighting with the actual forecast
// shader at the same cloud-base positions, including a spinning forecast,
// a stationary mountain range, the longitude wrap and both poles.
import assert from 'node:assert/strict';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage();
  await page.route('**/forecast-fixture', route => route.fulfill({ contentType: 'text/html',
    body: '<script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/webgpu":"/vendor/three.webgpu.js"}}</script>' }));
  await page.goto(`http://127.0.0.1:${port}/forecast-fixture`);
  const result = await page.evaluate(async () => {
    const { Vector3 } = await import('three');
    const { LiteCloudPassWebGPU } = await import('/src/webgpu/post/cloud/lite-cloud-pass.js');
    const { cloudWeatherWGSL, frontCoverageWGSL } = await import('/src/webgpu/post/cloud/cloud-field-wgsl.js');
    const { buildLiteCloudNoise } = await import('/src/cloud/lite-cloud-noise.js');
    const device = await (await navigator.gpu.requestAdapter()).requestDevice();
    const points = [new Vector3(0, 1, 0), new Vector3(0, -1, 0),
      new Vector3(1, 0, 1e-6), new Vector3(1, 0, -1e-6)];
    for (let i = 0; i < 252; i++) {
      const y = (i + 0.5) / 126 - 1;
      const r = Math.sqrt(1 - y * y), phi = i * 2.39996323;
      points.push(new Vector3(r * Math.cos(phi), y, r * Math.sin(phi)));
    }
    const width = 64, height = 32, n = 32;
    const noise = buildLiteCloudNoise(n);
    const atlas = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const a = 2 * Math.PI * x / width;
      atlas.set([128 + 18 * Math.sin(a * 3 + y), 176 + 78 * Math.cos(a * 2 - y * 0.4),
        128, 120 + 100 * Math.sin(y * 0.3 + a)], (y * width + x) * 4);
    }
    const forecast = { userData: { weatherAtlas: { width, height, northFirst: true, data: atlas } } };
    const pass = Object.create(LiteCloudPassWebGPU.prototype);
    pass.activePlanet = { R: 1200000, cloudSpin: 0.63, weatherHours: 3.92,
      cloudShadowTex: forecast, cloudWeatherHiTex: forecast, weatherField: { synoptic: true } };
    pass.terrainLift = true;
    pass.marchUniforms = { uLiftBase: { value: 1800 }, uLiftMax: { value: 5000 },
      uSurfaceRange: { value: 7000 }, uShellDepth: { value: 11000 },
      uNoise: { value: { image: { width: n, data: noise } } } };
    const reference = points.map(p => pass.weatherSampleAt(p));
    const c = Math.cos(0.63), s = Math.sin(0.63);
    const code = /* wgsl */`
      struct Params {
        uCloudMat: mat3x3f, uSynoptic: f32, uShellBase: f32, uShellDepth: f32,
        uSurfaceRange: f32, uLiftOn: f32, uLiftBase: f32, uLiftMax: f32, uEvolve: f32, uHasHiAtlas: f32,
      }
      const U = Params(mat3x3f(${c},0.0,${s}, 0.0,1.0,0.0, ${-s},0.0,${c}),
        1.0, 1201800.0, 11000.0, 7000.0, 1.0, 1800.0, 5000.0, 0.28, 1.0);
      @group(0) @binding(0) var uCloudTex: texture_2d<f32>;
      @group(0) @binding(1) var uSurfaceTex: texture_2d<f32>;
      @group(0) @binding(2) var uNoise: texture_3d<f32>;
      @group(0) @binding(3) var sNoise: sampler;
      @group(0) @binding(4) var<storage, read_write> data: array<vec4f>;
      ${cloudWeatherWGSL}
      ${frontCoverageWGSL}
      @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
        let p = normalize(data[id.x].xyz);
        let w = weatherSampleAt(p * (U.uShellBase + liftAt(p)));
        let distance = 66000.0 + f32(id.x) * 64.0;
        // A cirrus sheet in front of low clouds, and an isolated thin wisp.
        let split = frontCoverage(vec3f(68000.0, 79000.0, 77000.0), distance);
        let wisp = frontCoverage(vec3f(71000.0), distance);
        data[id.x] = vec4f(w.cov, U.uLiftBase + w.lift + w.lclShift, split, wisp);
      }
    `;
    const texture = (data, size, dimension) => {
      const tex = device.createTexture({ format: 'rgba8unorm', size, dimension,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      device.queue.writeTexture({ texture: tex }, data, { bytesPerRow: size[0] * 4, rowsPerImage: size[1] }, size);
      return tex.createView();
    };
    const weather = texture(atlas, [width, height], '2d');
    const volume = texture(noise, [n, n, n], '3d');
    const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear',
      addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat' });
    const size = points.length * 16;
    const buffer = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    const read = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buffer, 0, new Float32Array(points.flatMap(p => [...p.toArray(), 0])));
    const pipeline = await device.createComputePipelineAsync({ layout: 'auto',
      compute: { module: device.createShaderModule({ code }), entryPoint: 'main' } });
    const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
      entries: [weather, weather, volume, sampler, { buffer }].map((resource, binding) => ({ binding, resource })) });
    const encoder = device.createCommandEncoder();
    const compute = encoder.beginComputePass();
    compute.setPipeline(pipeline);
    compute.setBindGroup(0, group);
    compute.dispatchWorkgroups(points.length / 64);
    compute.end();
    encoder.copyBufferToBuffer(buffer, 0, read, 0, size);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const data = new Float32Array(read.getMappedRange());
    const cover = reference.map((w, i) => Math.abs(w.cover - data[i * 4]));
    const base = reference.map((w, i) => Math.abs(w.cloudBaseAlt - data[i * 4 + 1]));
    const masks = [2, 3].map(channel => reference.map((_, i) => data[i * 4 + channel]));
    read.unmap();
    device.destroy();
    return { masks, maxCover: Math.max(...cover), meanCover: cover.reduce((a, b) => a + b) / cover.length,
      maxBase: Math.max(...base) };
  });
  const { masks, ...errors } = result;
  console.log('CPU vs WebGPU weather errors', errors);
  assert.ok(result.meanCover < 0.004 && result.maxCover < 0.025 && result.maxBase < 12);
  for (const mask of masks) {
    assert.equal(mask[0], 0);
    assert.equal(mask.at(-1), 1, 'terrain beyond the cloud must not invalidate sky history');
    assert.ok(mask.some(v => v > 0.2 && v < 0.8), 'cloud entry must be feathered');
    assert.ok(mask.every((v, i) => !i || v >= mask[i - 1]), 'coverage must increase with receiver distance');
  }
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
