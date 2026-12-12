// Default Rhea weather. The separate cloud stability test pins a sparser
// forecast to exercise temporal reconstruction in the gaps.
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { startServer } from './server.js';

function detail(image, top, bottom) {
  const { data, width } = image;
  let count = 0, contrast = 0, bright = 0, clipped = 0;
  // Average small blocks before comparing adjacent parts of each bank.
  // Single-pixel jitter should not count as relief.
  for (let y = top; y < bottom; y += 6) {
    let previous;
    for (let x = 240; x < width - 240; x += 8) {
      let value = 0;
      for (let j = 0; j < 6; j++) {
        for (let i = 0; i < 8; i++) {
          const k = ((y + j) * width + x + i) * 4;
          value += data[k] * 0.2126 + data[k + 1] * 0.7152 + data[k + 2] * 0.0722;
        }
      }
      value /= 48;
      if (previous !== undefined) contrast += Math.abs(value - previous);
      previous = value;
      bright += Number(value > 180);
      clipped += Number(value > 248);
      count++;
    }
  }
  return { contrast: contrast / count, bright: bright / count, clipped: clipped / count };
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
  await page.goto(`http://127.0.0.1:${port}/?renderer=webgpu&quality=balanced&fsr=native&time=${hours}&freeze=1&nohero=1`);
  await page.waitForFunction(() => window.NMS?.booted, null, { timeout: 180000 });
  await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
  await page.evaluate(() => {
    NMS.setAdaptiveQualityLocked(true);
    NMS.resetAdaptiveQuality();
  });

  async function capture(dir, height, pitch, measure) {
    await page.evaluate(({ dir, height, pitch, hours, forward }) => {
      NMS.setTime(hours);
      const pose = pitch == null ? { dir } : { dir, pitch, forward, horizon: true };
      NMS.teleport(0, height / NMS._planet(0).R, pose);
      NMS.shipVisible(false);
    }, { dir, height, pitch, hours, forward });
    await page.waitForFunction(({ height, hours }) => {
      const c = NMS._pipeline.cloudPass;
      const p = NMS._planet(0);
      return c.activePlanet === p && c.target.width > 1 && c.settleFrames === 0
        && Math.abs(c.previousCamera.length() - p.R - height) < 10
        && Math.abs(p.cloudShadowTex.userData.weatherAtlas.hours - hours) < 0.001;
    }, { height, hours }, { timeout: 90000 });
    await page.evaluate(async () => {
      NMS.shipVisible(false);
      for (let i = 0; i < 48; i++) await new Promise(requestAnimationFrame);
    });
    const stats = measure(PNG.sync.read(await page.screenshot()));
    console.log(height, stats);
    return stats;
  }

  const bank = await capture(coast, 30000, -0.62, image => detail(image, 240, 900));
  const ice = await capture(coast, 9000, 0.35, image => detail(image, 90, 650));
  // Exclude the stellar disc and the bright horizon.
  const sunset = await capture(dusk, 56000, -0.45, image => detail(image, 550, 980));
  // Just above the lower deck, left of the sun. A flat layer misses the window.
  const towers = await capture(dusk, 8000, 0.23, image => cloudStructure(image, 200, 710, 760, 830));
  const orbit = await capture(coast, 640000, null, image => cloudStructure(image, 330, 150, 1590, 850));
  assert.deepEqual(errors, []);
  assert.ok(bank.contrast > 3.5 && bank.bright > 0.3 && bank.bright < 0.9, 'Daylit bank lost its shaded troughs or bright crests');
  assert.ok(ice.contrast > 1.8 && ice.bright < 0.05, 'Cirrus lost fine structure or filled the blue sky');
  assert.ok(sunset.bright > 0.003 && sunset.bright < 0.1 && sunset.clipped < 0.002, 'Sunset needs isolated, unclipped highlights');
  assert.ok(towers.fraction > 0.20 && towers.broad > 0.18, 'Expected separate sunlit towers above the deck');
  assert.ok(orbit.fraction > 0.25 && orbit.broad > 0.25 && orbit.fragmentation < 0.49,
    'Orbital weather should retain broad banks without dissolving into flecks');
  console.log('PASS: daylight relief, cirrus, twilight towers and connected orbital weather');
} finally {
  await browser.close();
  server.close();
}
