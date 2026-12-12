// Matched WebGPU reference frames and presented timings for the graphics menu.
// node tools/graphics-preset-shots.js [ultra balanced performance high]
// node tools/graphics-preset-shots.js --encode  (ffmpeg, after all four runs)
// Outputs are review candidates, never overwrite the shipped stills here.
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { startServer } from './server.js';
import { GRAPHICS_SETTINGS_KEY, QUALITY_PROFILES, sanitizeGraphicsSettings } from '../src/graphics-settings.js';

const out = 'test-results/graphics-presets';
await mkdir(out, { recursive: true });
const tiers = process.argv.slice(2);
const wood = [0.7340454700370445, -0.2613807969558525, 0.6267833173440545];
const meadow = [0.7111639051763997, -0.16372881189175806, 0.6836949437656872];
const mountain = [0.6307471980033158, -0.39026249999999996, 0.6707109312548261];
const poses = [
  { id: 'sky', dir: wood, clearance: 9800, pitch: -0.27, sun: 17 },
  { id: 'ridge', dir: mountain, forward: [0.630188811438179, -0.38693683812063345, 0.6731581873849134],
    clearance: 1400, pitch: -0.17, sun: 32 },
  { id: 'canopy', dir: wood, clearance: 115, pitch: -0.42, sun: 32 },
  { id: 'grove', dir: wood, sun: 41 },
  { id: 'grass', dir: meadow, sun: 48 },
];

if (tiers.includes('--encode')) {
  await mkdir(out + '/presets', { recursive: true });
  for (const { id } of poses) {
    let baseline;
    for (const tier of Object.keys(QUALITY_PROFILES)) {
      const file = id + '-' + tier;
      const frame = JSON.parse(await readFile(out + '/' + file + '.json', 'utf8'));
      baseline ??= frame;
      const mismatch = ['position', 'facing'].some(key =>
        frame[key].some((value, i) => Math.abs(value - baseline[key][i]) > 1e-6));
      if (mismatch || !frame.settled || frame.pending.some(Boolean) || frame.dpr !== 1 ||
          frame.quality !== tier || frame.stage !== 0) throw Error('Unmatched capture: ' + file);
      // Crop the first-person foreground identically across all presets.
      const filter = ['grove', 'grass'].includes(id) ? 'crop=1024:576:204:0' : 'scale=1280:720:flags=lanczos';
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', out + '/' + file + '.png', '-vf', filter,
        '-quality', '86', '-frames:v', '1', out + '/presets/' + file + '.webp']);
    }
  }
  process.exit(0);
}

async function capture(page, pose, tier) {
  await page.evaluate(({ dir, clearance, pitch, sun, forward = [0, 0, -1] }) => {
    NMS.setBuildBudget(50);
    if (clearance) {
      const opts = { dir, forward, clearance, horizon: true, pitch };
      NMS.teleport(0, clearance / NMS._planet(0).R, opts);
      NMS.setContinuousAtmosphereAltitude(0, 0, opts);
    } else NMS.landAt(0, dir, forward);
    NMS.shipVisible(false);
    NMS.setLocalSunAltitude(0, sun);
  }, pose);
  await page.waitForTimeout(1400);
  const settled = await page.evaluate(async ground => {
    const start = performance.now();
    let last = '', since = start;
    while (performance.now() - start < 42000) {
      const s = NMS.stats();
      const mesh = [s.terrainChunks, s.waterChunks].join('/');
      if (mesh !== last || s.terrainPending || s.waterPending ||
          (ground && (s.grassField?.pending || NMS._ff.pending()))) since = performance.now();
      else if (performance.now() - since >= 1400) return true;
      last = mesh;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    return false;
  }, !pose.clearance);
  await page.evaluate(() => NMS.setBuildBudget(0));
  await page.waitForTimeout(1200);
  await page.evaluate(() => NMS.resetPerformanceStats());
  await page.waitForTimeout(3200);
  const result = await page.evaluate(() => {
    const s = NMS.stats();
    const { nav, camera } = NMS._internals;
    return { quality: s.quality, fps: s.averageFps, p95: s.p95FrameMs, frames: s.performanceFrames,
      pending: [s.terrainPending, s.waterPending], stage: s.adaptiveStage, dpr: s.dpr,
      position: nav.pos.toArray(), facing: camera.quaternion.toArray(), gpu: s.gpu };
  });
  if (result.quality !== tier || result.stage !== 0 || !result.frames) throw Error(JSON.stringify(result));
  const file = out + '/' + pose.id + '-' + tier;
  await writeFile(file + '.json', JSON.stringify({ ...result, settled }));
  await page.screenshot({path: file + '.png'});
  console.log(tier, pose.id, settled, result.fps, result.p95, result.pending);
}

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  for (const tier of tiers.length ? tiers : ['ultra', 'balanced', 'performance', 'high']) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 810 } });
    const errors = [];
    page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
    page.on('console', m => {
      if (/GPUValidationError|Error while parsing WGSL|GPUPipelineError/i.test(m.text())) errors.push(m.text());
    });
    await page.addInitScript(([key, data]) => localStorage.setItem(key, JSON.stringify(data)),
      [GRAPHICS_SETTINGS_KEY, sanitizeGraphicsSettings({ quality: tier, fsr: 'native', adaptive: 'off' })]);
    await page.goto('http://127.0.0.1:' + port + '/?renderer=webgpu&freeze=1&time=53&nohero=1&worldlab=1');
    await page.waitForFunction(() => window.NMS?.booted, null, {timeout: 200000});
    await page.addStyleTag({ content: 'body > *:not(#app){visibility:hidden!important}' });
    await page.evaluate(() => {
      NMS.setAdaptiveQualityLocked(true);
      NMS.resetAdaptiveQuality();
      NMS.setTimeFrozen(true);
    });
    console.log('ready', tier);
    for (const pose of poses) await capture(page, pose, tier);
    await page.close();
    if (errors.length) throw Error(errors.slice(0, 2).join('\n'));
  }
} finally {
  await browser.close();
  server.close();
}
