// Default Rhea weather. The separate cloud stability test pins a sparser
// forecast to exercise temporal reconstruction in the gaps.
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { startServer } from './server.js';

function detail(image, top, bottom, left = 240, right = image.width - 240) {
  const { data, width } = image;
  const luminance = [];
  let count = 0, contrast = 0, bright = 0, clipped = 0;
  // Average small blocks before comparing adjacent parts of each bank.
  // Single-pixel jitter should not count as relief.
  for (let y = top; y < bottom; y += 6) {
    let previous;
    for (let x = left; x < right; x += 8) {
      let value = 0;
      for (let j = 0; j < 6; j++) {
        for (let i = 0; i < 8; i++) {
          const k = ((y + j) * width + x + i) * 4;
          value += data[k] * 0.2126 + data[k + 1] * 0.7152 + data[k + 2] * 0.0722;
        }
      }
      value /= 48;
      luminance.push(value);
      if (previous !== undefined) contrast += Math.abs(value - previous);
      previous = value;
      bright += Number(value > 180);
      clipped += Number(value > 248);
      count++;
    }
  }
  luminance.sort((a, b) => a - b);
  return { contrast: contrast / count, bright: bright / count, clipped: clipped / count,
    shade: luminance[Math.floor(count * 0.1)], light: luminance[Math.floor(count * 0.9)] };
}

// Compare pixel-scale variation to the contrast of the shaded folds.
// Measure in green to avoid weighting the blue sky above the bank.
function edgeGrain({ data, width }) {
  let sum = 0, count = 0;
  for (let y = 315; y < 650; y++) {
    for (let x = 280; x < 1430; x++) {
      const i = (y * width + x) * 4 + 1;
      const mean = (data[i - 4] + data[i + 4] + data[i - width * 4] + data[i + width * 4]) / 4;
      sum += (data[i] - mean) ** 2;
      count++;
    }
  }
  return Math.sqrt(sum / count);
}

// Count changes across a few pixels relative to changes across whole cloud
// clusters. The red channel separates white crests from the blue sea here.
function cloudStructure({ data, width }, left, top, right, bottom) {
  const bright = (x, y) => data[(y * width + x) * 4] > 170;
  let area = 0, fine = 0, broad = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const lit = bright(x, y);
      area += Number(lit);
      fine += Number(lit !== bright(x + 8, y));
      broad += Number(lit !== bright(x + 72, y));
    }
  }
  const count = (right - left) * (bottom - top);
  return { fraction: area / count, broad: broad / count, fragmentation: fine / Math.max(1, broad) };
}

// Sample only the sky. A blue gap has to be large enough to expose
// the upper atmosphere, not just a cold tint on the underside of a cloud.
function skyBreaks({ data, width, height }) {
  let blue = 0, white = 0, count = 0;
  for (let y = 24; y < height * 0.56; y += 3) {
    for (let x = 56; x < width - 56; x += 3) {
      const i = (y * width + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      blue += Number(b - r > 39 && g - r > 15 && r < 166);
      white += Number(r > 171 && b - r < 25);
      count++;
    }
  }
  return { blue: blue / count, white: white / count };
}

const browser = await launchWebGPUHardwareBrowser({ headless: true });
assert.ok(browser, 'Cloud relief requires hardware WebGPU');
const { server, port } = await startServer(0);
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1024 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (/GPUValidationError|Error while parsing WGSL|GPUPipelineError/.test(message.text())) errors.push(message.text());
  });
  const hours = 53.039775160270636;
  const coast = [0.879267036107751, -0.017137202507462552, 0.47602079314301904];
  const dusk = [0.8160902460924662, -0.09166666666666656, -0.5706083879991253];
  const forward = [0.573020950602349, 0, 0.8195407190437705];
  const quality = process.argv.includes('--ultra') ? 'ultra' : 'balanced';
  // Pixel windows below belong to the classic field. Exercise it even
  // on Ultra so the opt-out path continues to meet its existing limits.
  console.log('Classic cloud relief', quality);
  await page.goto(`http://127.0.0.1:${port}/?renderer=webgpu&quality=${quality}&cloudModel=classic&fsr=native&time=${hours}&freeze=1&nohero=1`);
  await page.waitForFunction(() => window.NMS?.booted, null, { timeout: 180000 });
  await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
  await page.evaluate(() => {
    NMS.setAdaptiveQualityLocked(true);
    NMS.resetAdaptiveQuality();
  });

  async function capture(dir, height, pitch, measure, clearance = false, heading = forward, settle = 48) {
    const altitude = await page.evaluate(({ dir, height, pitch, hours, forward, clearance }) => {
      NMS.setTime(hours);
      const pose = pitch == null ? { dir } : { dir, pitch, forward, horizon: true };
      NMS.teleport(0, clearance ? 0.012 : height / NMS._planet(0).R, pose);
      NMS.shipVisible(false);
      return clearance ? NMS.setContinuousAtmosphereAltitude(0, 0, { ...pose, clearance: height }).altitude : height;
    }, { dir, height, pitch, hours, forward: heading, clearance });
    await page.waitForFunction(({ height, hours }) => {
      const c = NMS._pipeline.cloudPass;
      const p = NMS._planet(0);
      return c.activePlanet === p && c.target.width > 1 && c.settleFrames === 0
        && Math.abs(c.previousCamera.length() - p.R - height) < 10
        && Math.abs(p.cloudShadowTex.userData.weatherAtlas.hours - hours) < 0.001;
    }, { height: altitude, hours }, { timeout: 90000 });
    // History only accumulates on rendered frames. A busy GPU can skip
    // presentation across multiple animation callbacks after a teleport.
    const start = await page.evaluate(() => {
      NMS.shipVisible(false);
      return NMS._pipeline.frameState.sequence;
    });
    await page.waitForFunction(([start, frames]) => NMS._pipeline.frameState.sequence - start >= frames,
      [start, settle], { timeout: 90000 });
    const stats = measure(PNG.sync.read(await page.screenshot()));
    console.log(height, stats);
    return stats;
  }

  // Follow the curved coastal bank as the camera levels out. Its shaded
  // ridges must stay visible between orbit and flight without breaking
  // the bank into isolated bright flecks.
  const approach = image => ({
    ...detail(image, 330, 880),
    ...cloudStructure(image, 360, 400, 1460, 900),
  });
  const high = await capture(coast, 90000, -0.85, approach);
  assert.equal(await page.evaluate(() => NMS._pipeline.cloudPass.marchUniforms.uLightOrigin.value.w), 0,
    'Local cloud lighting should be inactive above the deck at long range');
  const middle = await capture(coast, 56000, -0.74, approach);
  // Arrive at exactly the same high-altitude view along two perpendicular
  // paths. Stale subpixel history used to comb the cloud edges in whichever
  // direction the camera had travelled, even with the upscaler disabled.
  const sweep = await page.evaluate(async ({ coast, forward }) => {
    const source = NMS._renderer.domElement;
    const canvas = document.createElement('canvas');
    const w = canvas.width = 660, h = canvas.height = 270;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const normal = new NMS._THREE.Vector3(...coast).normalize();
    const along = new NMS._THREE.Vector3(...forward);
    along.addScaledVector(normal, -along.dot(normal)).normalize();
    const deadline = performance.now() + 45000;
    async function approachFrom(axis, retry = true) {
      for (let frame = -36; frame <= 0; frame++) {
        const offset = (3459 / 22) * frame / NMS._planet(0).R;
        const dir = normal.clone().addScaledVector(axis, offset).normalize().toArray();
        NMS.setContinuousAtmosphereAltitude(0, 63700, { dir, forward, pitch: -0.72 });
        const start = NMS._pipeline.frameState.sequence;
        do {
          await new Promise(requestAnimationFrame);
          if (performance.now() > deadline) throw new Error('Timed out waiting for orbital cloud movement');
        } while (start === NMS._pipeline.frameState.sequence);
      }
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(source, 680, 270, w, h, 0, 0, w, h);
      const pixels = ctx.getImageData(0, 0, w, h).data;
      // The WebGPU canvas can already be cleared at readback. Replay
      // the approach once: an extra still frame would hide the trail.
      if (!pixels.some((v, i) => i % 4 === 1 && v > 0)) {
        if (retry) return approachFrom(axis, false);
        throw new Error('Empty cloud sweep readback');
      }
      return pixels;
    }
    const a = await approachFrom(along);
    const b = await approachFrom(along.clone().cross(normal));
    const edge = (p, i) => p[i] - (p[i - 16] + p[i + 16] + p[i - w * 16] + p[i + w * 16]) / 4;
    let energy = 0, difference = 0, count = 0;
    for (let y = 4; y < h - 4; y++) {
      for (let x = 4; x < w - 4; x++) {
        const i = (y * w + x) * 4 + 1;
        const p = edge(a, i), q = edge(b, i);
        energy += (p * p + q * q) / 2;
        difference += (p - q) ** 2;
        count++;
      }
    }
    return { contrast: Math.sqrt(energy / count), mismatch: Math.sqrt(difference / energy) };
  }, { coast, forward });
  console.log('Orbital sweep', sweep);
  assert.ok(sweep.contrast > 5.2 && sweep.mismatch < 0.48,
    'Oblique cloud edges should retain detail without streaks along the flight path');
  const bank = await capture(coast, 30000, -0.62, image => detail(image, 240, 900));
  // Follow the same bank down. The left shelf rises above the skyline at
  // flight height, while the channel to its right exposes the sea from above.
  const channel = await capture(coast, 18000, -0.13, image => ({
    left: cloudStructure(image, 400, 610, 900, 870).fraction,
    right: cloudStructure(image, 1150, 610, 1490, 870).fraction,
  }));
  const crest = await capture(coast, 8000, -0.13, image => ({
    ...cloudStructure(image, 380, 300, 660, 400),
    // Sample the continuous deck below the skyline, excluding the sea gap.
    deck: detail(image, 560, 920, 264, 1248),
  }));
  const rim = await capture(coast, 6200, -0.185, image => ({
    grain: edgeGrain(image), ...detail(image, 260, 850),
  }));
  // Follow the rim at a small but nonzero velocity. Subtract the local
  // mean before comparing frames so the passing banks do not count as
  // flicker. Sample the presented image, including FSR reconstruction.
  const flight = await page.evaluate(async ({ coast, forward }) => {
    const source = NMS._internals.renderer.domElement;
    const canvas = document.createElement('canvas');
    const w = canvas.width = 960, h = canvas.height = 384;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const band = (p, i) => p[i] - (p[i - 8] + p[i + 8] + p[i - w * 8] + p[i + w * 8]) * 0.25;
    let previous, sum = 0, detail = 0, count = 0;
    let rimSum = 0, rimCount = 0, spikes = 0;
    const deadline = performance.now() + 30000;
    for (let frame = 0; frame < 32; frame++) {
      const dir = coast.map((v, i) => v + forward[i] * frame * 6 / 1200000);
      NMS.setContinuousAtmosphereAltitude(0, 6200, { dir, forward, pitch: -0.185 });
      const start = NMS._pipeline.frameState.sequence;
      do {
        await new Promise(requestAnimationFrame);
        if (performance.now() > deadline) throw new Error('Timed out waiting for moving cloud frames');
      } while (start === NMS._pipeline.frameState.sequence);
      if (frame < 7) continue;
      ctx.drawImage(source, 480, 200, w, h, 0, 0, w, h);
      const pixels = ctx.getImageData(0, 0, w, h).data;
      for (let y = 2; previous && y < h - 2; y += 2) {
        for (let x = 2; x < w - 2; x += 2) {
          const i = (y * w + x) * 4 + 1;
          const value = band(pixels, i);
          const change = value - band(previous, i);
          sum += change ** 2;
          // A few bright sparks can be hidden in the mean over the sky.
          // Select edges in the previous frame, before measuring change.
          const slope = Math.abs(previous[i + 8] - previous[i - 8])
            + Math.abs(previous[i + w * 8] - previous[i - w * 8]);
          if (slope >= 14) {
            rimSum += change ** 2;
            rimCount++;
            if (Math.abs(change) > 3) spikes++;
          }
          detail += value ** 2;
          count++;
        }
      }
      previous = pixels;
    }
    return {
      flicker: Math.sqrt(sum / count), detail: Math.sqrt(detail / count),
      rimRms: Math.sqrt(rimSum / rimCount), spikeRate: spikes / rimCount, rimCount,
    };
  }, { coast, forward });
  console.log('Moving rim', flight);
  assert.ok(flight.detail > 0.75 && flight.flicker < 0.43,
    'Moving cloud edges should retain fine structure without sparkling');
  assert.ok(flight.rimCount > 150000 && flight.rimRms < 0.55 && flight.spikeRate < 0.001,
    'Bright moving rims should remain distinct and free of frequent high-contrast spikes');
  if (quality === 'ultra') {
    // Test the presented image. Blurring every edge would also lower the
    // spike count, so require a floor on the moving detail band as well.
    assert.ok(flight.detail > 1.10 && flight.spikeRate < 0.0002,
      'Ultra flight should retain fine folds with fewer than two rim spikes per 10,000 samples');
  }
  const mist = await capture(coast, 3400, -0.156, image => detail(image, 260, 850));
  // Follow the projected heading through the bank. The old deck stayed
  // opaque all the way through these three positions. A clear valley
  // should still have a wall on the right and a bank across its entrance.
  const radial = coast.reduce((sum, v, i) => sum + v * forward[i], 0);
  const tangent = forward.map((v, i) => v - radial * coast[i]);
  const along = metres => coast.map((v, i) => v + tangent[i] * metres / (1200000 * Math.hypot(...tangent)));
  const entrance = await capture(along(10500), 4500, 0.04, image => detail(image, 180, 864));
  const valley = image => ({
    ...detail(image, 180, 864),
    wall: detail(image, 270, 720, 1060, 1540),
  });
  const passage = await capture(along(13000), 4500, 0.04, valley);
  const bend = await capture(along(16000), 4500, 0.04, valley);
  // Inspect occupied cells in the sampled interior, excluding the atlas
  // apron. Neighbours should light some shadowed cells but leave others
  // sheltered. A global ambient boost would fail this check.
  const lighting = await page.evaluate(async () => {
    const volume = NMS._pipeline.cloudPass.lightVolume;
    const [incident, gathered] = volume.targets.slice(1);
    const { width, height } = gathered;
    const side = Math.round(Math.cbrt(width * height));
    const center = (side - 1) / 2;
    const [source, result] = await Promise.all([incident, gathered].map(target =>
      NMS._renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height)));
    let open = 0, filled = 0, sheltered = 0;
    for (let i = 0; i < width * height; i++) {
      const x = i % width, y = Math.floor(i / width);
      const z = Math.floor(y / side) * (width / side) + Math.floor(x / side);
      if (Math.hypot(x % side - center, y % side - center, z - center) > 13) continue;
      const k = i * 4;
      if (source[k + 2] >= 250) continue; // nearly transparent
      if (result[k] > 170) open++;
      if (source[k + 1] >= 5) continue; // sunlit
      if (result[k + 1] > 15) filled++;
      if (result[k] < 30 && result[k + 1] < 3) sheltered++;
    }
    const u = NMS._pipeline.cloudPass.marchUniforms;
    const field = u.tCloudField.value === volume.targets[0].texture;
    return { open, filled, sheltered, field, side };
  });
  console.log('Valley light probes', lighting);
  assert.equal(lighting.side, quality === 'ultra' ? 160 : 48);
  assert.ok(lighting.field, 'The march must sample the current density grid');
  assert.ok(lighting.open > 100 && lighting.filled > 15 && lighting.sheltered > 100,
    'Expected sky exposure, neighbour fill and deep shelter in the same valley');
  // The camera crosses the geometric shell at 2,152 m, slightly below
  // this bank. The shadow on its underside used to flash at the crossing.
  const underside = image => detail(image, 30, 240).shade;
  // Jumping from the dark valley to the bright coastline leaves the
  // exposure meter adapting beyond frame 48. Let both endpoints settle
  // and also straddle the actual shell within one metre to separate a
  // discontinuity from the normal parallax across the 12 m interval.
  const atBase = height => capture(coast, height, -0.143, underside, false, forward, 96);
  const beforeExit = await atBase(2158);
  const afterExit = await atBase(2146);
  const justBelow = await atBase(2151);
  const justAbove = await atBase(2152);
  assert.ok(Math.abs(justAbove - justBelow) < 1, 'Cloud underside jumped at the geometric base');
  const ice = await capture(coast, 9000, 0.35, image => detail(image, 90, 650));
  // Exclude the stellar disc and the bright horizon.
  const sunset = await capture(dusk, 56000, -0.45, image => detail(image, 550, 980));
  // Backlit cumulus below the sun. Include the crest and its shaded shoulder.
  const silver = await capture([-0.8112135268666778, 0.2162222222222222, 0.54330522217793],
    6900, -0.112, image => detail(image, 300, 840, 248, 1640), false,
    [0.5664883777776956, 0.5209796179264364, 0.6384913120380099]);
  // Just above the lower deck, left of the sun. A flat layer misses the window.
  const towers = await capture(dusk, 8000, 0.23, image => cloudStructure(image, 200, 710, 760, 830));
  const orbit = await capture(coast, 640000, null, image => cloudStructure(image, 330, 150, 1590, 850));
  // Two elevations under the same broken deck, plus an opaque storm core.
  const meadow = [0.7111639051763997, -0.16372881189175806, 0.6836949437656872];
  const low = await capture(meadow, 106, 0.27, skyBreaks, true);
  const up = await capture(meadow, 106, 1.18, skyBreaks, true);
  const overcast = await capture([0.995, 0.055, 0.05], 106, 1.18, skyBreaks, true);
  // At 22 degrees elevation a broken deck casts both shafts and
  // shadows across these hills. The third MRT stores signed loss.
  await capture([0.9990100507483439, -0.03534017373538466, -0.027018338663657604],
    1350, 0.1, image => detail(image, 320, 900), false,
    [0.02155129584616302, -0.1752685360930319, 1.0261171872175014]);
  const beams = await page.evaluate(async () => {
    const target = NMS._pipeline.cloudPass.target;
    const width = Math.floor(target.width / 32) * 32;
    const pixels = await NMS._renderer.readRenderTargetPixelsAsync(target, 0, 0, width, target.height, 2);
    let lit = 0, shaded = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const loss = NMS._THREE.DataUtils.fromHalfFloat(pixels[i]);
      if (loss < -0.08) lit++;
      if (loss > 0.02) shaded++;
    }
    return { lit: lit / (width * target.height), shaded: shaded / (width * target.height) };
  });
  console.log('Beams', beams);
  assert.ok(beams.lit > 0.04 && beams.shaded > 0.10, 'Expected both sunlit air and cast shadows');
  // A shower over open water. The signed shaft target carries the
  // independently integrated rain opacity in alpha, even below the deck.
  await capture([0.9980190994291745, 0.04472120380243151, 0.04424806329140974],
    1920, 0.18, image => detail(image, 470, 840), false,
    [-0.07753770023995357, 0.8719020264968548, 0.48350259692392267]);
  const shower = await page.evaluate(async () => {
    const { target } = NMS._pipeline.cloudPass;
    const width = Math.floor(target.width / 32) * 32;
    const pixels = await NMS._renderer.readRenderTargetPixelsAsync(target, 0, 0, width, target.height, 2);
    let rain = 0, clear = 0;
    for (let i = 3; i < pixels.length; i += 4) {
      const alpha = NMS._THREE.DataUtils.fromHalfFloat(pixels[i]);
      if (alpha > 0.20) rain++;
      if (alpha < 0.01) clear++;
    }
    return { rain: rain / (width * target.height), clear: clear / (width * target.height) };
  });
  console.log('Shower', shower);
  assert.ok(shower.rain > 0.015 && shower.clear > 0.2, 'Expected a local rain curtain with open sky above');
  assert.deepEqual(errors, []);
  assert.ok(high.contrast > 7.5 && middle.contrast > 8.3,
    'Coastal ridges lost their relief during the approach');
  for (const view of [high, middle]) {
    assert.ok(view.broad > 0.30 && view.fragmentation < 0.60,
      'Mid-altitude cloud cells should still form connected banks');
  }
  assert.ok(bank.contrast > 3.5 && bank.bright > 0.3 && bank.bright < 0.9, 'Daylit bank lost its shaded troughs or bright crests');
  assert.ok(channel.left > channel.right + 0.10, 'The low channel merged into the surrounding cloud deck');
  assert.ok(crest.fraction > 0.15 && crest.fraction < 0.90, 'Expected a distinct crest with sky above the coastal bank');
  assert.ok(crest.deck.light > 205 && crest.deck.shade > 105 && crest.deck.light - crest.deck.shade > 65,
    'Daylight flight needs bright caps and distinct, open shadows on the same bank');
  // The smoothed bank still scores about 5.6 on 8 px blocks. Require
  // resolved folds while limiting both single-pixel noise and opaque fill.
  assert.ok(rim.grain < 1.0 && rim.contrast > 5.8 && rim.bright < 0.72,
    'Cloud rims should break into fine folds without grain or filling the shaded gaps');
  assert.ok(mist.light - mist.shade > 42 && mist.contrast > 0.22 && mist.contrast < 1.5,
    'Inside the bank, mist should have soft layers without exposing the full landscape');
  for (const view of [passage, bend]) {
    assert.ok(view.contrast > 2.0 && view.contrast > entrance.contrast + 1.0 && view.light - view.shade > 55,
      'Flight should emerge from mist into a connected valley between the towers');
    // The height-only fill left about 54 levels across the wall on
    // entry, dropping to 30 as the camera flew into its shadow.
    const minSpan = view === passage ? 60 : 34;
    assert.ok(view.wall.shade > 95 && view.wall.light - view.wall.shade > minSpan,
      'The shaded wall should retain both an open core and lit folds around the bend');
  }
  assert.ok(Math.abs(beforeExit - afterExit) < 4, 'Cloud underside flashed when leaving the shell');
  assert.ok(ice.contrast > 1.8 && ice.bright < 0.05, 'Cirrus lost fine structure or filled the blue sky');
  assert.ok(sunset.bright > 0.003 && sunset.bright < 0.1 && sunset.clipped < 0.002, 'Sunset needs isolated, unclipped highlights');
  assert.ok(silver.light > 205 && silver.light - silver.shade > 110
    && silver.contrast > 5.5 && silver.clipped < 0.007,
    'Backlit cumulus should retain a bright rim and shaded folds without bleaching the shoulder');
  assert.ok(towers.fraction > 0.20 && towers.broad > 0.18, 'Expected separate sunlit towers above the deck');
  assert.ok(orbit.fraction > 0.25 && orbit.broad > 0.25 && orbit.fragmentation < 0.49,
    'Orbital weather should retain broad banks without dissolving into flecks');
  assert.ok(low.blue > 0.05 && low.white > 0.20, 'Low flight should see both sky and cloud banks');
  assert.ok(up.blue > 0.20 && up.white > 0.04, 'The broken deck became a solid ceiling or disappeared');
  assert.ok(overcast.blue < 0.07, 'A dense storm should still close the sky');
  console.log('PASS: daylight relief, moving rims, shafts, interior mist, shell crossing, cirrus, twilight and orbital weather');
} finally {
  await browser.close();
  server.close();
}

if (process.argv.includes('--ultra') && !process.argv.includes('--classic')) {
  await import('./cloudvolumegputest.js');
}
