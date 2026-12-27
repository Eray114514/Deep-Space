// Hardware regressions for cloud flicker and view-ray banding.
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { startServer } from './server.js';

const browser = await launchWebGPUHardwareBrowser({ headless: true });
assert.ok(browser, 'Cloud stability requires a hardware WebGPU browser');
const { server, port } = await startServer(0);
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1040 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (/GPUValidationError|Error while parsing WGSL|GPUPipelineError/.test(message.text())) {
      errors.push(message.text());
    }
  });
  // The shoulder windows and clear-area thresholds were measured in this
  // specific broken-cloud field. Keep it independent of the planet preset.
  await page.goto(`http://127.0.0.1:${port}/?renderer=webgpu&quality=ultra&fsr=native&time=304&freeze=1&nohero=1&worldlab=1&clouds=0.42`);
  await page.waitForFunction(() => window.NMS?.booted, null, { timeout: 180000 });
  assert.equal(await page.evaluate(() => NMS._planet(0).cloudCoverage), 0.42);
  await page.evaluate(() => {
    const pose = {
      dir: [0.4354397797292774, -0.09214285714285708, -0.8954897498614205],
      forward: [0.29578766846719684, 0.9541623538257242, 0.04564929051467404],
      clearance: 81400, pitch: -0.8, horizon: true,
    };
    NMS.setAdaptiveQualityLocked(true);
    NMS.resetAdaptiveQuality();
    NMS.teleport(0, 0.07, pose);
    NMS.setContinuousAtmosphereAltitude(0, 0, pose);
  });
  await page.waitForFunction(() => {
    const { cloudPass } = NMS._pipeline;
    const altitude = cloudPass.previousCamera.length() - NMS._planet(0).R;
    return altitude > 81000 && altitude < 85000 && cloudPass.settleFrames === 0;
  });
  await page.waitForTimeout(2000);

  const result = await page.evaluate(async () => {
    const { cloudPass, frameState, fsrEnabled } = NMS._pipeline;
    const { fromHalfFloat } = NMS._THREE.DataUtils;
    if (!cloudPass.volume) throw new Error('Wrong cloud model');
    const width = 192, height = 96;
    const left = 0.53;
    const phases = new Set();
    let previous, coverage = 0, differences = 0, largeChanges = 0;
    let lastCapture = frameState.sequence;
    for (let frame = 0; frame < 32; frame++) {
      // Include frames spent mapping the previous GPU buffer. Adding seven
      // more after a one-frame readback would revisit the same FSR phase.
      await new Promise((resolve, reject) => {
        const deadline = performance.now() + 10000;
        function wait() {
          const elapsed = frameState.sequence - lastCapture;
          if (elapsed >= 7 && elapsed % 8 !== 0) resolve();
          else if (performance.now() > deadline) reject(new Error('Timed out waiting for presented frames'));
          else requestAnimationFrame(wait);
        }
        requestAnimationFrame(wait);
      });
      lastCapture = frameState.sequence;
      phases.add(frameState.previous.jitterPixels.toArray().join(','));
      const target = cloudPass.history[cloudPass.historyIndex];
      // 192 pixels at eight bytes per pixel meet the 256-byte readback alignment.
      const pixels = await NMS._renderer.readRenderTargetPixelsAsync(target,
        Math.floor(target.width * left), Math.floor(target.height * 0.35), width, height);
      const alpha = new Float32Array(width * height);
      for (let i = 0; i < alpha.length; i++) {
        alpha[i] = 1 - fromHalfFloat(pixels[i * 4 + 3]);
        coverage += alpha[i];
        if (previous) {
          const difference = Math.abs(alpha[i] - previous[i]);
          differences += difference;
          largeChanges += Number(difference > 35 / 255);
        }
      }
      previous = alpha;
    }
    return {
      fsrEnabled, phases: phases.size, coverage: coverage / (32 * width * height),
      averageChange: differences / (31 * width * height),
      fractionChanging: largeChanges / (31 * width * height),
    };
  });

  console.log(result);
  assert.ok(result.fsrEnabled && result.phases >= 5, 'Native FSR jitter phases must be exercised');
  assert.ok(result.coverage > 0.04 && result.coverage < 0.9, 'Fixture must contain both clouds and gaps');
  assert.ok(result.averageChange < 0.006 && result.fractionChanging < 0.008,
    'Cloud history changed too much with the camera and weather held still');
  console.log('PASS: cloud opacity is stable during native FSR jitter');

  const atlas = await page.evaluate(async () => {
    const { WgslPass } = await import('/src/webgpu/post/wgsl-pass.js');
    const { fullscreenVsWGSL } = await import('/src/webgpu/post/common/depth-wgsl.js');
    const renderer = NMS._renderer;
    const { DataUtils, HalfFloatType, RenderTarget } = NMS._THREE;
    const { cloudPass } = NMS._pipeline;
    const planet = NMS._planet(0);
    const surface = planet.cloudWeatherHiTex;
    const target = new RenderTarget(4, 1, { type: HalfFloatType, depthBuffer: false });
    const uniforms = { atlas: { value: null } };
    const probe = new WgslPass(renderer, {
      label: 'Cloud weather atlas regression', uniforms,
      textures: { 1: { uniform: 'atlas', kind: '2d' } },
      code: `${fullscreenVsWGSL}
        @group(0) @binding(1) var atlas: texture_2d<f32>;
        @fragment fn fs(in: VsOut) -> @location(0) vec4f {
          let size = vec2i(textureDimensions(atlas));
          return textureLoad(atlas, size / 2 + vec2i(i32(in.pos.x), 0), 0);
        }
      `,
    });
    const read = async () => {
      const { data, width, height } = surface.image;
      const offset = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4;
      const expected = data.slice(offset, offset + 16);
      const low = planet.cloudShadowTex.image.data;
      let peak = 0, separation = 0;
      for (let k = 2; k < data.length; k += 4) {
        peak = Math.max(peak, data[k]);
        separation = Math.max(separation, Math.abs(data[k] - low[k - 1]));
      }
      // Read the actual resource bound by the volume shader, including when
      // Three.js initialized and owns the GPU allocation.
      const binding = cloudPass.marchPass._bindingSpecs.find(spec => spec.uniform === 'uSurfaceTex');
      const texture = binding.boundTexture;
      uniforms.atlas.value = texture;
      probe.render(target);
      const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, 4, 1);
      return {
        format: texture.format,
        peak, separation,
        error: Math.max(...expected.map((value, i) => Math.abs(value - DataUtils.fromHalfFloat(pixels[i])))),
      };
    };
    try {
      const before = await read();
      const version = surface.version;
      NMS.setTimeFrozen(false);
      const deadline = performance.now() + 15000;
      while (surface.version < version + 3 && performance.now() < deadline) {
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
      return { before, after: await read(), publications: surface.version - version };
    } finally {
      NMS.setTimeFrozen(true);
      probe.dispose();
      target.dispose();
    }
  });
  console.log(atlas);
  assert.ok(atlas.publications >= 3, 'Weather must publish new forecasts during the GPU check');
  for (const capture of [atlas.before, atlas.after]) {
    assert.ok(capture.peak > 0.3 && capture.peak <= 1, 'Expected organized rainbands in Hi.B');
    assert.ok(capture.separation > 0.1, 'Hi.B must not duplicate convection from Lo.G');
    assert.equal(capture.format, 'rgba32float', 'The cloud surface atlas must be uploaded as floats');
    assert.ok(capture.error < 0.002, 'The volume shader must read the published atlas channels');
  }
  console.log('PASS: live weather uploads preserve the surface atlas values on the cloud GPU path');

  await page.setViewportSize({ width: 1920, height: 1016 });
  await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
  // Let the flight loop consume the change in the planet's reference
  // frame before positioning the ship relative to the new ephemeris.
  async function changeTime(hours) {
    const sequence = await page.evaluate(value => {
      NMS.setTime(value);
      return NMS._pipeline.frameState.sequence;
    }, hours);
    await page.waitForFunction(first => NMS._pipeline.frameState.sequence - first >= 2,
      sequence, { timeout: 90000 });
  }
  await changeTime(127.2);
  await page.evaluate(() => {
    NMS.shipVisible(false);
    const pose = {
      dir: [0.9927209350444639, 0.1, -0.06712037786280275],
      forward: [-0.08248226302692974, 0.15840593731290298, -0.98392288077368],
      clearance: 13800, pitch: -0.42, horizon: true,
    };
    NMS.teleport(0, 0.01, pose);
    NMS.setContinuousAtmosphereAltitude(0, 0, pose);
  });
  await page.waitForFunction(() => {
    const { cloudPass } = NMS._pipeline;
    const planet = NMS._planet(0);
    const altitude = cloudPass.previousCamera.length() - planet.R;
    return altitude > 13000 && altitude < 16000 && cloudPass.settleFrames === 0
      && planet.weatherStream.ready && !planet.weatherStream.held
      && Math.abs(planet.cloudShadowTex.userData.weatherAtlas.hours - 127.2) < 0.001;
  }, null, { timeout: 90000 });
  // Only presented frames rebuild the history after a teleport. A fixed
  // delay can capture a partly settled shoulder when the GPU is busy.
  const start = await page.evaluate(() => NMS._pipeline.frameState.sequence);
  await page.waitForFunction(first => NMS._pipeline.frameState.sequence - first >= 48,
    start, { timeout: 90000 });

  // Average along the bands in the shadowed cloud face, then measure the
  // residual at a six-row scale to reject the cloud's broad lighting gradient.
  const { data, width } = PNG.sync.read(await page.screenshot());
  // Average over multiple updrafts to distinguish screen-aligned bands from folds.
  const windows = [
    [145, 158, true, 1635, 282], [190, 410, true, 1560, 389],
    // Include the bright shoulder above the last bank, across jitter phases.
    [295, 605, true, 1355, 358], [475, 340, true, 1060, 430],
  ];
  for (const [left, top, transition, span = 100, height = 80] of windows) {
    const rows = [];
    for (let y = top; y < top + height; y++) {
      let luma = 0;
      for (let x = left; x < left + span; x++) {
        const i = (y * width + x) * 4;
        luma += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      }
      rows.push(luma / span);
    }
    const bandingRms = Math.sqrt(rows.slice(3, -3).reduce((sum, luma, i) =>
      sum + (luma - (rows[i] + rows[i + 6]) * 0.5) ** 2, 0) / (rows.length - 6));
    const range = Math.max(...rows) - Math.min(...rows);
    console.log({ left, top, range, bandingRms });
    if (transition) assert.ok(range > 18, 'Fixture must include the cloud lighting transition');
    assert.ok(bandingRms < 0.75, 'The distant cloud face has coherent horizontal bands');
  }
  assert.deepEqual(errors, []);
  console.log('PASS: distant cloud lighting is free of visible step bands at 13.8 km');

  // The original coastline now holds scattered cumuli. Keep that view
  // and check the dense bank separately, before bloom or tone mapping.
  await page.setViewportSize({ width: 1920, height: 1040 });
  const orbitHour = 53.039775160270636;
  await changeTime(orbitHour);
  async function orbitalCoverage(dir) {
    await page.evaluate(dir => {
      NMS.teleport(0, 271000 / NMS._planet(0).R, { dir });
      NMS.shipVisible(false);
    }, dir);
    await page.waitForFunction(hours => {
      const { cloudPass } = NMS._pipeline;
      const planet = NMS._planet(0);
      return Math.abs(cloudPass.previousCamera.length() - planet.R - 271000) < 10
        && cloudPass.settleFrames === 0
        && planet.weatherStream.ready && !planet.weatherStream.held
        && cloudPass.volume.relief.charts.every(c => c.now && !c.next && c.due <= 0)
        && Math.abs(planet.cloudShadowTex.userData.weatherAtlas.hours - hours) < 0.001;
    }, orbitHour, { timeout: 90000 });
    const start = await page.evaluate(() => NMS._pipeline.frameState.sequence);
    await page.waitForFunction(first => NMS._pipeline.frameState.sequence - first >= 48,
      start, { timeout: 90000 });
    return page.evaluate(async () => {
      const { cloudPass } = NMS._pipeline;
      const target = cloudPass.history[cloudPass.historyIndex];
      const { fromHalfFloat } = NMS._THREE.DataUtils;
      // Cover the central 63% of the width and 60% of the height in Ultra.
      // Align half-float RGBA rows to the 256-byte readback boundary.
      const width = Math.round(target.width * 0.63 / 32) * 32;
      const height = Math.round(target.height * 0.60);
      const pixels = await NMS._renderer.readRenderTargetPixelsAsync(target,
        Math.floor((target.width - width) / 2), Math.floor((target.height - height) / 2), width, height);
      const alpha = new Float32Array(width * height);
      for (let i = 0; i < alpha.length; i++) alpha[i] = 1 - fromHalfFloat(pixels[i * 4 + 3]);
      let clear = 0, opaque = 0, flecks = 0, count = 0;
      // A disconnected fleck stands out against a mostly clear ring.
      // Cloud edges with opaque neighbours should not count.
      for (let y = 6; y < height - 6; y++) {
        for (let x = 6; x < width - 6; x++) {
          const i = y * width + x;
          count++;
          if (alpha[i] < 0.02) clear++;
          if (alpha[i] > 0.9) opaque++;
          if (alpha[i] < 0.12) continue;
          let ring = 0;
          for (const dy of [-5, 0, 5]) {
            for (const dx of [-5, 0, 5]) {
              if (dx || dy) ring += alpha[i + dy * width + dx];
            }
          }
          if (ring < 8 * 0.12 && alpha[i] > ring / 8 + 0.10) flecks++;
        }
      }
      // A dense lobe in the lower left of the second crop and the
      // clear water beyond it are distinct regions of the picture.
      // Measure the core locally, the gaps and isolated flecks across
      // the entire view. Coordinates are relative to the readback.
      if (width !== 1216 || height !== 624) throw new Error('Unexpected cloud readback size');
      let core = 0;
      for (let y = 432; y < 624; y++) {
        for (let x = 32; x < 288; x++) {
          if (alpha[y * width + x] > 0.9) core++;
        }
      }
      return { clear: clear / count, opaque: opaque / count, flecks: flecks / count, core: core / (256 * 192) };
    });
  }

  const coast = await orbitalCoverage([0.879267036107751, -0.017137202507462552, 0.47602079314301904]);
  console.log({ coast });
  assert.ok(coast.clear > 0.5 && coast.clear < 0.8, 'Expected broken low clouds at the coast');
  assert.ok(coast.flecks < 0.015, 'Too many isolated fragments in the scattered coastal field');
  assert.ok(coast.opaque > 0.002 && coast.opaque < 0.03, 'Expected isolated opaque cores');
  const gaps = await orbitalCoverage([-0.2685409522713371, 0.8311495743062888, -0.4869046539967332]);
  console.log(gaps);
  assert.ok(gaps.opaque > 0.065, 'The orbital bank has lost its extent');
  assert.ok(gaps.core > 0.21, 'The fixture must retain the dense bank');
  assert.ok(gaps.clear > 0.19, 'A thin sheet is filling the gaps between cloud banks');
  assert.ok(gaps.flecks < 0.007, 'Isolated cloud samples are visible in clear gaps');
  assert.deepEqual(errors, []);
  console.log('PASS: orbital clouds retain open gaps and opaque banks at 271 km');
} finally {
  await browser.close();
  server.close();
}
