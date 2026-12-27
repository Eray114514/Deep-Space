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
    const { cloudFieldWGSL, frontCoverageWGSL } = await import('/src/webgpu/post/cloud/cloud-field-wgsl.js');
    const { buildLiteCloudNoise, buildCloudCells } = await import('/src/cloud/lite-cloud-noise.js');
    const device = await (await navigator.gpu.requestAdapter()).requestDevice();
    // Both the atlas writer and the ray lookup specialize their slice
    // addressing. Exercise a live quality switch in both directions.
    const clouds = new LiteCloudPassWebGPU({ backend: { device } }, null, null);
    const grids = [];
    const models = [];
    for (const steps of [96, 56, 80, 96]) {
      clouds.setQuality({ steps });
      await clouds.checkCompilation();
      models.push(Boolean(clouds.volume));
      if (clouds.volume) {
        grids.push(clouds.volume.size ** 3);
      } else {
        const { width, height } = clouds.lightVolume.targets[0];
        grids.push(width * height);
      }
    }
    clouds.dispose();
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
    // two lows that wind the bands up, as packLows() writes them
    const lows = new Float32Array(32);
    lows.set([0.21, 0.14, 0.05, 1.1, -0.06, -0.13, 0.17, -0.8]);
    const forecast = { userData: { weatherAtlas: { width, height, northFirst: true, data: atlas, lows } } };
    const matrix = (from) => `mat4x4f(${[...lows.subarray(from, from + 16)].map(v => v.toFixed(6)).join()})`;
    const pass = Object.create(LiteCloudPassWebGPU.prototype);
    pass.activePlanet = { R: 1200000, cloudSpin: 0.63, weatherHours: 3.92,
      cloudShadowTex: forecast, cloudWeatherHiTex: forecast, weatherField: { synoptic: true } };
    pass.terrainLift = true;
    pass.marchUniforms = { uLiftBase: { value: 1800 }, uLiftMax: { value: 5000 },
      uSurfaceRange: { value: 7000 }, uShellDepth: { value: 11000 },
      uDetailNoise: { value: { image: { width: n, data: noise } } } };
    const reference = points.map(p => pass.weatherSampleAt(p));
    const c = Math.cos(0.63), s = Math.sin(0.63);
    // Identical directions, noise and potential isolate the climate response.
    const climates = ['temperate', 'marine', 'polar', 'arid', 'front', 'storm', 'desertStorm', 'layered'];
    const code = /* wgsl */`
      struct Params {
        uCloudMat: mat3x3f, uSynoptic: f32, uShellBase: f32, uShellDepth: f32,
        uSurfaceRange: f32, uLiftOn: f32, uLiftBase: f32, uLiftMax: f32, uEvolve: f32, uHasHiAtlas: f32,
        uClimate: vec3f, uWarp: f32, uLowsA: mat4x4f, uLowsB: mat4x4f,
      }
      var<private> U = Params(mat3x3f(${c},0.0,${s}, 0.0,1.0,0.0, ${-s},0.0,${c}),
        1.0, 1201800.0, 11000.0, 7000.0, 1.0, 1800.0, 5000.0, 0.28, 1.0, vec3f(0.0), 11000.0,
        ${matrix(0)}, ${matrix(16)});
      @group(0) @binding(0) var uCloudTex: texture_2d<f32>;
      @group(0) @binding(1) var uSurfaceTex: texture_2d<f32>;
      @group(0) @binding(2) var uNoise: texture_3d<f32>;
      @group(0) @binding(3) var sNoise: sampler;
      @group(0) @binding(4) var<storage, read_write> data: array<vec4f>;
      @group(0) @binding(5) var uDetailNoise: texture_3d<f32>;
      @group(0) @binding(6) var sDetailNoise: sampler;
      @group(0) @binding(7) var uCells: texture_3d<f32>;
      ${cloudFieldWGSL}
      ${frontCoverageWGSL}
      @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
        let index = id.y * ${points.length}u + id.x;
        let p = normalize(data[index].xyz);
        if (id.y > 0u) {
          let desert = id.y == 4u || id.y == 7u;
          // Compare identical marine columns with and without upper moisture.
          let layered = id.y == 8u;
          U.uClimate = vec3f(vec3<bool>(id.y == 2u || layered, id.y == 3u, desert));
          let front = id.y >= 5u && !layered;
          let tower = id.y >= 6u && !layered;
          let weather = WeatherSample(0.84, 0.0, select(0.8, 0.05, tower),
            select(0.10, 0.82, tower), 0.0, select(0.4, 1.0, layered),
            select(0.04, 0.95, front), select(0.58, 0.86, tower), select(0.0, 0.5, front));
          applyCloudWeather(weather);
          var column = vec4f(0.0);
          for (var k = 0; k < 32; k++) {
            let h = (f32(k) + 0.5) / 32.0;
            let pos = p * (U.uShellBase + h * U.uShellDepth);
            let d = cloudDensity(pos, weather.cov, 2, 1.0, 0.0);
            column.x += d;
            if (h > 0.30) { column.y += d; }
            if (h > 0.30 && h < 0.47) { column.w += d; }
            if (d > 0.03) { column.z = h; }
          }
          data[index] = column;
          return;
        }
        let w = weatherSampleAt(p * (U.uShellBase + liftAt(p)));
        let distance = 66000.0 + f32(id.x) * 64.0;
        // A cirrus sheet in front of low clouds, and an isolated thin wisp.
        let split = frontCoverage(vec3f(68000.0, 79000.0, 77000.0), distance, 0.6);
        let wisp = frontCoverage(vec3f(71000.0), distance, 0.9);
        data[id.x] = vec4f(w.cov, U.uLiftBase + w.lift + w.lclShift, split, wisp);
      }
    `;
    const texture = (data, size, dimension, mipLevelCount = 1) => {
      const tex = device.createTexture({ format: 'rgba8unorm', size, dimension, mipLevelCount,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      for (let mipLevel = 0, level = data, s = size; mipLevel < mipLevelCount; mipLevel++) {
        device.queue.writeTexture({ texture: tex, mipLevel }, level, { bytesPerRow: s[0] * 4, rowsPerImage: s[1] }, s);
        if (mipLevel + 1 < mipLevelCount) { level = halve(level, s[0]); s = s.map(v => v >> 1); }
      }
      return tex.createView();
    };
    // the wide folds of the air are read from the third mip
    const halve = (from, n) => {
      const m = n >> 1, next = new Uint8Array(m ** 3 * 4);
      for (let i = 0; i < next.length; i++) {
        const texel = i >> 2, x = texel % m, y = Math.floor(texel / m) % m, z = Math.floor(texel / m / m);
        let sum = 0;
        for (let c = 0; c < 8; c++) sum += from[(((2 * z + (c >> 2)) * n + 2 * y + (c >> 1 & 1)) * n + 2 * x + (c & 1)) * 4 + (i & 3)];
        next[i] = Math.round(sum / 8);
      }
      return next;
    };
    const weather = texture(atlas, [width, height], '2d');
    const volume = texture(noise, [n, n, n], '3d', 3);
    const cells = texture(buildCloudCells(64), [64, 64, 64], '3d');
    const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear',
      addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat' });
    const size = points.length * 16 * (1 + climates.length);
    const buffer = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    const read = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const directions = points.flatMap(p => [...p.toArray(), 0]);
    const input = new Float32Array(size / 4);
    for (let i = 0; i <= climates.length; i++) input.set(directions, i * directions.length);
    device.queue.writeBuffer(buffer, 0, input);
    const module = device.createShaderModule({ code });
    const faults = (await module.getCompilationInfo()).messages.filter(m => m.type === 'error')
      .map(m => `${m.message} | ${code.split('\n')[m.lineNum - 1]?.trim().slice(0, 120)}`);
    if (faults.length) throw new Error(faults.join('; '));
    const pipeline = await device.createComputePipelineAsync({ layout: 'auto',
      compute: { module, entryPoint: 'main' } });
    const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
      entries: [weather, weather, volume, sampler, { buffer }, volume, sampler, cells].map((resource, binding) => ({ binding, resource })) });
    const encoder = device.createCommandEncoder();
    const compute = encoder.beginComputePass();
    compute.setPipeline(pipeline);
    compute.setBindGroup(0, group);
    compute.dispatchWorkgroups(points.length / 64, 1 + climates.length);
    compute.end();
    encoder.copyBufferToBuffer(buffer, 0, read, 0, size);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const data = new Float32Array(read.getMappedRange());
    const cover = reference.map((w, i) => Math.abs(w.cover - data[i * 4]));
    const base = reference.map((w, i) => Math.abs(w.cloudBaseAlt - data[i * 4 + 1]));
    const masks = [2, 3].map(channel => reference.map((_, i) => data[i * 4 + channel]));
    const columns = Object.fromEntries(climates.map((key, j) => {
      const mean = channel => points.reduce((sum, _, i) =>
        sum + data[4 * ((j + 1) * points.length + i) + channel], 0) / points.length;
      return [key, { density: mean(0), upper: mean(1), height: mean(2), gap: mean(3) }];
    }));
    read.unmap();
    device.destroy();
    return { masks, columns, grids, models, maxCover: Math.max(...cover), meanCover: cover.reduce((a, b) => a + b) / cover.length,
      maxBase: Math.max(...base) };
  });
  const { masks, columns, grids, models, ...errors } = result;
  assert.deepEqual(models, [true, false, true, true], 'Balanced must also use the volumetric cache');
  assert.deepEqual(grids, [160 ** 3, 48 ** 3, 128 ** 3, 160 ** 3]);
  console.table(columns);
  const { temperate, marine, polar, arid, front, storm, desertStorm, layered } = columns;
  assert.ok(layered.upper > 0.02 && layered.gap < 0.001
    && Math.abs(layered.density - layered.upper - marine.density) < 0.001,
    'A detached middle deck should leave a clear interval and preserve the marine layer below');
  assert.ok(marine.density > polar.density * 1.4 && polar.density > 0.1,
    'Marine banks should be denser than cold broken sheets');
  assert.ok(arid.density > 0 && arid.density < temperate.density * 0.4,
    'Dry weather should leave scattered low clouds');
  assert.ok(front.height > 1.5 * marine.height && front.density > marine.density * 1.5,
    'Wet frontal overcast must be thicker than a marine inversion');
  assert.ok(storm.upper > 0.6 && desertStorm.upper > 0.5 && front.upper < storm.upper * 0.2,
    'Moist convection should break through the cap even on a dry world');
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
