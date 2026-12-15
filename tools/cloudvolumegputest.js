// Hardware WebGPU. Read the actual world-space field before and after
// changes of lens, altitude, light and body. Use the same flight path
// as the visual comparison so that the motion regression is repeatable.
import assert from 'node:assert/strict';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { startServer } from './server.js';
import { cloudVolumeProbe } from './cloud-volume-probe.js';

const hours = 53.039775160270636;
const browser = await launchWebGPUHardwareBrowser({ headless: true });
assert.ok(browser, 'The volume test requires a hardware WebGPU browser');
const { server, port } = await startServer(0);
try {
  const page = await browser.newPage({ viewport: { width: 1536, height: 864 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {
    if (/GPUValidationError|Error while parsing|GPUPipelineError|device lost/i.test(m.text())) errors.push(m.text());
  });
  const query = new URLSearchParams({
    renderer: 'webgpu', quality: 'ultra', fsr: 'native', freeze: 1, nohero: 1, time: hours,
  });
  await page.goto(`http://127.0.0.1:${port}/?${query}`);
  await page.waitForFunction(() => window.NMS?.booted, null, { timeout: 180000 });
  await page.evaluate(async hours => {
    const { createStudyCamera } = await import('/tools/cloud-study-camera.js');
    const n = window.NMS;
    const c = n._pipeline.cloudPass;
    if (!c.volume) throw new Error('Ultra did not select the volume renderer');
    n.setAdaptiveQualityLocked(true);
    n.resetAdaptiveQuality();
    n.setTime(hours);
    async function advance(count) {
      const start = n._pipeline.frameState.sequence;
      const limit = performance.now() + 30000;
      do {
        await new Promise(requestAnimationFrame);
        if (performance.now() > limit) throw new Error('Waiting for cloud frames');
      } while (n._pipeline.frameState.sequence - start < count);
    }
    function select(planet) {
      const cam = createStudyCamera(n, { planet, seed: null });
      const p = n._planet(planet);
      const dir = cam.up.clone().addScaledVector(cam.fw, 16000 / p.R).normalize();
      const pose = { dir: dir.toArray(), horizon: true, pitch: 0.04, forward: cam.forward.toArray() };
      n.teleport(planet, 4500 / p.R, pose);
      n.shipVisible(false);
      window.fixture = { p, c, pose, cam, select, advance };
    }
    select(0);
  }, hours);
  async function ready(index) {
    await page.waitForFunction(({ index, hours }) => {
      const { p, c } = window.fixture;
      const atlas = p.cloudShadowTex?.userData.weatherAtlas;
      return p === NMS._planet(index) && c.activePlanet === p && c.volume.forecastKey?.[0] === p
        && Math.abs(atlas.hours - hours) < 0.001 && c.marchUniforms.uLightOrigin.value.w > 0;
    }, { index, hours }, { timeout: 90000 });
    await page.evaluate(() => window.fixture.advance(12));
  }
  await ready(0);
  const probe = anchor => page.evaluate(cloudVolumeProbe, { anchor });
  const first = await probe();
  console.log('Fixed valley cells', { ...first, columns: [Math.min(...first.columns), Math.max(...first.columns)] });
  assert.ok(Math.max(...first.columns) - Math.min(...first.columns) > 80, 'Expected sunlit and shaded cells');
  const checks = [];
  for (const change of ['lens', 'slide', 'lamp', 'evict', 'return']) {
    await page.evaluate(async change => {
      const { cam, c, p, pose, advance } = window.fixture;
      if (change === 'lens') {
        Object.defineProperty(c.camera, 'fov', { configurable: true, get: () => 73, set() {} });
        c.camera.updateProjectionMatrix();
        NMS.setContinuousAtmosphereAltitude(0, 4500, { ...pose, pitch: -0.61, forward: cam.side.toArray() });
      } else if (change === 'slide') {
        Object.defineProperty(c.camera, 'fov', { configurable: true, writable: true, value: 52 });
        c.camera.updateProjectionMatrix();
        const d = cam.up.clone().addScaledVector(cam.fw, 16980 / p.R).addScaledVector(cam.side, 710 / p.R);
        NMS.setContinuousAtmosphereAltitude(0, 5490, { ...pose, dir: d.normalize().toArray() });
      } else if (change === 'lamp') {
        const air = c.atmospherePass;
        const update = air.updatePlanetUniforms;
        air.updatePlanetUniforms = function (...args) {
          update.apply(this, args);
          this.uniforms.uSunDirection0.value.copy(cam.fw).addScaledVector(cam.up, 0.32).normalize();
        };
        window.fixture.restore = () => { air.updatePlanetUniforms = update; };
      } else if (change === 'evict') {
        window.fixture.restore();
        cam.set('pole', 0.5);
      } else {
        NMS.setContinuousAtmosphereAltitude(0, 4500, pose);
      }
      await advance(7);
    }, change);
    if (change === 'evict') continue;
    const now = await probe(first.anchor);
    console.log(change, now.centre, now.digest, now.lightDigest, now.mismatch);
    checks.push({ change, now });
  }
  for (const index of [2, 4, 0]) {
    await page.evaluate(index => window.fixture.select(index), index);
    await ready(index);
    const now = await probe();
    console.log('Body', index, { ...now, columns: [Math.min(...now.columns), Math.max(...now.columns)] });
    assert.ok(now.field && !now.mismatch);
    if (index !== 0) assert.notEqual(now.digest, first.digest, 'Other worlds must not inherit Rhea density');
    if (index === 0) checks.push({ change: 'body', now });
  }
  // Descending past the backlit shoulder reveals distant ice behind
  // a fast foreground. A stale silhouette is darker in transmission
  // or brighter in radiance than every ray in its current neighbourhood.
  const reveal = (route, start, end, total) => page.evaluate(async ({ route, start, end, total }) => {
    const { cam, c, advance } = window.fixture;
    const { fromHalfFloat } = NMS._THREE.DataUtils;
    cam.set(route, start / total);
    c.resetHistory();
    await advance(24);
    const raw = c.target;
    const history = c.history[c.historyIndex];
    if (history.width !== raw.width * 2 || history.height !== raw.height * 2) throw new Error('Expected interleaved rays');
    const width = raw.width / 2;
    const height = Math.floor(raw.height * 0.39);
    const collect = (target, scale) => NMS._renderer.readRenderTargetPixelsAsync(target, width * scale, 0,
      width * scale, height * scale);
    const frames = [];
    for (let i = start + 1; i <= end; i++) {
      cam.set(route, i / total);
      await advance(1);
      if (i >= start + 18) {
        frames.push(Promise.all([collect(raw, 1), collect(c.history[c.historyIndex], 2)]));
      }
    }
    let clear = 0, unsupported = 0, opaque = 0, worst = 0;
    for (const [low, high] of await Promise.all(frames)) {
      for (let y = 2; y < height - 2; y++) {
        for (let x = 2; x < width - 2; x++) {
          const k = 4 * (y * width + x);
          if (fromHalfFloat(low[k + 3]) < 0.2) opaque++;
          let floor = 1, ceiling = 0;
          for (let j = -1; j <= 1; j++) {
            for (let i = -1; i <= 1; i++) {
              const a = k + (j * width + i) * 4;
              floor = Math.min(floor, fromHalfFloat(low[a + 3]));
              ceiling = Math.max(ceiling, fromHalfFloat(low[a + 1]));
            }
          }
          if (floor < 0.70) continue;
          // Check every display location in the cell. At half a ray of
          // displacement a tie can otherwise fail in just one quadrant.
          const q = 4 * ((2 * y) * (2 * width) + 2 * x);
          let error = 0;
          for (let quadrant = 0; quadrant < 4; quadrant++) {
            const pixel = q + (quadrant & 1) * 4 + (quadrant >> 1) * 8 * width;
            error = Math.max(error, floor - fromHalfFloat(high[pixel + 3]),
              fromHalfFloat(high[pixel + 1]) - ceiling);
          }
          clear++;
          if (error > 0.05) unsupported++;
          worst = Math.max(worst, error);
        }
      }
    }
    return { clear, opaque, unsupported, worst };
  }, { route, start, end, total });
  const trail = await reveal('descent', 232, 269, 780);
  // A nearly stationary, translucent layer can also pick up the history
  // of a much closer bank leaving the top edge during level flight.
  const overhead = await reveal('flight', 232, 282, 480);
  console.log('Revealed background', { trail, overhead });
  assert.ok(first.wet > 5000 && first.empty > 25000 && first.occupied > 3000,
    'The window must intersect the valley and its walls');
  assert.ok(first.open > 20 && first.filled > 500 && first.sheltered > 30 && first.indirectRange[1] > 45,
    'Open sky, reflected light and deep shelter must coexist in one neighbourhood');
  assert.ok(first.field && !first.mismatch);
  for (const sample of [trail, overhead]) {
    assert.ok(sample.clear > 50000 && sample.opaque > 8000, 'Expected a cloud leaving clear sky');
    assert.ok(sample.unsupported / sample.clear < 0.001 && sample.worst < 0.25, 'A departing tower left a ghost');
  }
  // Probe the radiance and transmission passed to the compositor. Moving
  // a few metres must preserve both fine relief and its frame coherence.
  // Read before FSR and exposure so a black canvas / repeated screenshot
  // cannot satisfy the stability check.
  const relief = await page.evaluate(async () => {
    const { cam, c, advance } = window.fixture;
    const { fromHalfFloat } = NMS._THREE.DataUtils;
    const read = (...args) => NMS._renderer.readRenderTargetPixelsAsync(...args);
    cam.set('rim');
    c.resetHistory();
    await advance(32);
    const w = 768, h = 320;
    const captures = [];
    for (let frame = 0; frame < 32; frame++) {
      cam.set('rim', 0, Math.max(frame - 12, 0) * 2.67);
      await advance(1);
      captures.push(read(c.history[c.historyIndex], 384, 135, w, h));
    }
    const buffers = await Promise.all(captures);
    const band = (p, i) => p[i] - (p[i + 2] + p[i - 2] + p[i + w * 2] + p[i - w * 2]) * 0.25;
    let previous, detail = 0, still = 0, moving = 0, clear = 0, opaque = 0, spikes = 0;
    for (const [frame, buffer] of buffers.entries()) {
      const green = new Float32Array(w * h);
      for (let i = 0; i < green.length; i++) {
        const g = fromHalfFloat(buffer[i * 4 + 1]);
        green[i] = 255 * g / (1 + g);
        if (!frame) {
          const t = fromHalfFloat(buffer[4 * i + 3]);
          if (t < 0.05) opaque++;
          if (t > 0.8) clear++;
        }
      }
      for (let y = 2; previous && y < h - 2; y++) {
        for (let x = 2; x < w - 2; x++) {
          const i = y * w + x;
          const local = band(green, i);
          const change = local - band(previous, i);
          if (frame <= 12) still += change ** 2;
          else {
            detail += local ** 2;
            moving += change ** 2;
            if (Math.abs(change) > 10) spikes++;
          }
        }
      }
      previous = green;
    }
    const count = (w - 4) * (h - 4);
    return {
      clear, opaque, still: Math.sqrt(still / (12 * count)), moving: Math.sqrt(moving / (19 * count)),
      detail: Math.sqrt(detail / (19 * count)), spikes: spikes / (19 * count),
    };
  });
  console.log('Moving backlit edges', relief);
  assert.ok(relief.opaque > 70000 && relief.clear > 25000 && relief.detail > 3.25,
    'The moving tower lost its gaps or fine folds');
  assert.ok(relief.still < 0.24 && relief.moving < relief.detail * 0.14 && relief.spikes < 0.0004,
    'Local highlights are crawling or sparkling in flight');
  // A small, bright foreground lobe can trail across a second opaque
  // cloud with no change in transmission. Compare the arrival frame
  // to the settled image at that exact pose, before post processing.
  const arrival = await page.evaluate(async () => {
    const { cam, c, advance } = window.fixture;
    const { fromHalfFloat } = NMS._THREE.DataUtils;
    const width = 768, height = 432;
    const read = () => NMS._renderer.readRenderTargetPixelsAsync(
      c.history[c.historyIndex], 384, 48, width, height);
    cam.set('front', 0, -600);
    c.resetHistory();
    await advance(20);
    for (let i = 43; i >= 0; i--) {
      cam.set('front', 0, -i * (410 / 30));
      await advance(1);
    }
    const moving = read();
    await advance(36);
    const [a, b] = await Promise.all([moving, read()]);
    const brightness = x => 255 * x / (1 + x);
    let opaque = 0, total = 0, outliers = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (fromHalfFloat(b[i + 3]) > 0.04) continue;
      const error = Math.abs(brightness(fromHalfFloat(a[i + 1])) - brightness(fromHalfFloat(b[i + 1])));
      opaque++;
      total += error;
      if (error > 12) outliers++;
    }
    return { opaque, mean: total / opaque, outliers: outliers / opaque };
  });
  console.log('Backlit flight arrival', arrival);
  assert.ok(arrival.opaque > 100000 && arrival.mean < 2 && arrival.outliers < 0.02,
    'Bright foreground detail trailed across the backlit wall');
  // Issue both draws and copies before yielding to the next animation
  // frame. This compares the same subpixel rays, weather and light cache.
  const deferred = await page.evaluate(async () => {
    const { cam, c, advance } = window.fixture;
    const { fromHalfFloat } = NMS._THREE.DataUtils;
    const split = c.marchPass;
    const combined = split.createReference();
    const draw = pass => {
      pass.render(c.target);
      const { width, height } = c.target;
      return Promise.all([0, 1, 2].map(i =>
        NMS._renderer.readRenderTargetPixelsAsync(c.target, 0, 0, width, height, i)));
    };
    try {
      await combined.checkCompilation();
      const differences = [];
      for (const key of ['rim', 'coast', 'beams']) {
        cam.set(key);
        await advance(12);
        const [expected, actual] = await Promise.all([draw(combined), draw(split)]);
        differences.push(expected.map((plane, attachment) => {
          const value = plane.BYTES_PER_ELEMENT === 2 ? fromHalfFloat : n => n;
          let changed = 0;
          for (let i = 0; i < plane.length; i++) {
            const a = value(plane[i]);
            const b = value(actual[attachment][i]);
            if (!(Math.abs(a - b) <= 0.001 * (1 + Math.abs(a)))) changed++;
          }
          return changed / plane.length;
        }));
      }
      return differences;
    } finally {
      combined.dispose();
    }
  });
  console.log('Changed fractions in light, depth and shafts', deferred);
  assert.ok(deferred.flat().every(error => error < 0.0001), 'Splitting cloud lighting changed the rays');

  // A translucent foreground can end in front of an opaque wall. The
  // lighting estimate must not switch abruptly as those two contributions
  // trade places. Observe the raw march, before either temporal pass.
  const mist = await page.evaluate(async () => {
    const { cam, c, advance } = window.fixture;
    const { fromHalfFloat } = NMS._THREE.DataUtils;
    const read = (...args) => NMS._renderer.readRenderTargetPixelsAsync(...args);
    const captures = [];
    // The central 256 × 160 rays all see a nearby veil backed by a dark bank.
    const w = 256, h = 160;
    const exit = frame => (49 + frame / 12) / 420;
    cam.set('valley', exit(95));
    await advance(14);
    for (let i = 95; i <= 105; i++) {
      cam.set('valley', exit(i));
      await advance(1);
      captures.push(read(c.target, 320, 185, w, h));
    }
    let hardEdges = 0;
    let dark = Infinity, bright = 0;
    for (const data of await Promise.all(captures)) {
      let sum = 0;
      for (let y = 0; y < h; y++) {
        let last = 0;
        for (let x = 0; x < w; x++) {
          const g = fromHalfFloat(data[(x + y * w) * 4 + 1]);
          const intensity = 255 * g / (1 + g);
          sum += intensity;
          if (x && Math.abs(intensity - last) > 4) hardEdges++;
          last = intensity;
        }
      }
      bright = Math.max(bright, sum / (w * h));
      dark = Math.min(dark, sum / (w * h));
    }
    // Descend through the feathered top of a low parcel at about 8 m
    // per frame. Uncovered sky should fade into mist across several
    // samples, instead of disappearing in a single frame.
    const entry = frame => (251 + (104 + frame * 0.6) * 23 / 216) / 780;
    cam.set('descent', entry(0));
    await advance(14);
    const sky = [];
    for (let i = 0; i <= 23; i++) {
      cam.set('descent', entry(i));
      await advance(1);
      sky.push(read(c.target, 64, 34, 128, 64));
    }
    const through = (await Promise.all(sky)).map(data => {
      let total = 0;
      for (let i = 3; i < data.length; i += 4) total += fromHalfFloat(data[i]);
      return total / (128 * 64);
    });
    const jump = Math.max(...through.slice(1).map((t, i) => Math.abs(through[i] - t)));
    return { clear: Math.max(...through), dense: Math.min(...through), jump, dark, bright, hardEdges };
  });
  console.log('Translucent boundary', mist);
  assert.ok(mist.bright - mist.dark > 15 && mist.hardEdges < 200, 'A contour appeared in the foreground mist');
  assert.ok(mist.clear > 0.8 && mist.dense < 0.08 && mist.jump < 0.335, 'Abrupt change in visibility entering a parcel');

  const transport = await page.evaluate(async () => {
    const { cam, c, advance } = window.fixture;
    const { fromHalfFloat } = NMS._THREE.DataUtils;
    const sample = async key => {
      cam.set(key);
      await advance(20);
      const { width, height } = c.target;
      const pixels = await NMS._renderer.readRenderTargetPixelsAsync(c.target, 0, 0, width, height, 2);
      let lit = 0, shaded = 0, rain = 0, clear = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const loss = fromHalfFloat(pixels[i]);
        const alpha = fromHalfFloat(pixels[i + 3]);
        if (loss < -0.08) lit++;
        if (loss > 0.02) shaded++;
        if (alpha > 0.20) rain++;
        if (alpha < 0.01) clear++;
      }
      const n = width * height;
      return { lit: lit / n, shaded: shaded / n, rain: rain / n, clear: clear / n };
    };
    return { open: await sample('clear'), beams: await sample('beams'), shower: await sample('shower') };
  });
  console.log('Atmospheric transport', transport);
  const { open, beams, shower } = transport;
  assert.ok(open.shaded < 0.02 && beams.lit > 0.04 && beams.shaded > 0.10,
    'Light shafts and cast shadows should follow the broken deck, leaving clear air unshadowed');
  assert.ok(shower.rain > 0.015 && shower.clear > 0.2 && open.rain < 0.01,
    'Expected a local shower with clear air outside the rain shaft');
  assert.deepEqual(errors, []);
  for (const { change, now } of checks) {
    assert.equal(now.digest, first.digest, 'The density changed after ' + change);
    assert.ok(now.field && !now.mismatch);
    if (change === 'lamp') assert.notEqual(now.lightDigest, first.lightDigest);
    else {
      assert.equal(now.lightDigest, first.lightDigest, 'The lighting changed after ' + change);
      // The order of floating point additions in the parallel scan can
      // vary at a grid crossing. Permit one quantization step.
      const error = Math.max(...now.columns.map((v, i) => Math.abs(v - first.columns[i])));
      assert.ok(error <= 1, 'Sun column changed by ' + error + ' after ' + change);
    }
  }
  console.log('PASS: frozen volume is independent of the camera and survives a round trip');
} finally {
  await browser.close();
  server.close();
}
