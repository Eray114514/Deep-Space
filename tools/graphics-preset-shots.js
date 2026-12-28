// The stills of the graphics menu: six places, each in all four presets.
// node tools/graphics-preset-shots.js [ultra high balanced performance] [--only=sky,ridge]
// node tools/graphics-preset-shots.js --encode  (ffmpeg, after all four runs)
// Outputs are review candidates, never overwrite the shipped stills here.
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { startServer } from './server.js';
import { GRAPHICS_SETTINGS_KEY, QUALITY_PROFILES, presetRenderScale, sanitizeGraphicsSettings } from '../src/graphics-settings.js';

const out = process.argv.find(arg => arg.startsWith('--out='))?.slice(6) || 'test-results/graphics-presets';
await mkdir(out + '/presets', { recursive: true });
const tiers = process.argv.slice(2).filter(a => !a.startsWith('--'));
const only = process.argv.find(a => a.startsWith('--only='))?.slice(7).split(',');
// On foot, or `metres` above the ground or the sea. The light is that of an hour, or
// of the first with the `sun` that high and that far to the `side` of the view, both
// in degrees; `weather` is the hour of the weather. Ultra has clouds of its own, elsewhere
// in the same sky: look for an hour that suits both.
const poses = [
  { id: 'canopy', dir: [0.123911964, 0.646945814, 0.7524007835], forward: [-0.0013718, 0.0022966, -0.0017558],
    metres: 60, pitch: -.06, hours: 5.852664845, weather: 1200 },
  { id: 'grove', dir: [0.0123828, -0.754050925, 0.656699222], forward: [-0.487599762, 0.568819305, 0.66233758],
    pitch: .04, hours: 3.25554482, weather: 900 },
  { id: 'grass', dir: [0.331738461, -0.345363679, -0.87788013], forward: [-0.533456358, -0.836181944, 0.127373745],
    pitch: -.03, hours: 205.50169, weather: 900 },
  { id: 'ridge', dir: [0.0123828, -0.754050925, 0.656699222], forward: [0.99982, 0, -0.01885],
    metres: 700, pitch: -.1, sun: 24, side: 110, weather: 1200 },
  { id: 'sky', dir: [0.036946956, 0.228466224, -0.972850506], forward: [0.989668453, -0.143321059, 0.003927855],
    metres: 6250, above: 'sea', pitch: -.07, sun: 16, side: 40, weather: 2100 },
  { id: 'marsh', dir: [0.569671623, 0.281096623, -0.772307536], forward: [0.739798081, 0.233954779, 0.630843848],
    pitch: -.02, hours: 1286.05406, weather: 350 },
];

if (process.argv.includes('--encode')) {
  for (const { id } of poses) {
    let baseline;
    for (const tier of Object.keys(QUALITY_PROFILES)) {
      const file = id + '-' + tier;
      const frame = JSON.parse(await readFile(out + '/' + file + '.json', 'utf8'));
      baseline ??= frame;
      // Metres for the place, quaternion parts for the view.
      const off = (key, most) => frame[key].some((v, i) => Math.abs(v - baseline[key][i]) > most);
      if (off('position', .02) || off('facing', 1e-5) || off('sun', 1e-5) || !frame.settled ||
          Math.abs(frame.dpr - presetRenderScale({ fsr: 'auto' }, QUALITY_PROFILES[tier])) > 0.001 || frame.quality !== tier || frame.stage !== 0) throw Error('Unmatched capture: ' + file);
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', out + '/' + file + '.png', '-vf', 'scale=1600:900:flags=lanczos',
        '-quality', '80', '-frames:v', '1', out + '/presets/' + file + '.webp']);
    }
  }
  process.exit(0);
}

async function capture(page, pose, tier) {
  await page.evaluate(async ({ dir, forward, metres, above, pitch, hours = 0, sun, side, weather }) => {
    const V = NMS._THREE.Vector3, { planets } = NMS._internals.universe.system, p = planets[0];
    cancelAnimationFrame(window.presetAnchorFrame);
    const d = new V(...dir).normalize(), f = new V(...forward);
    f.addScaledVector(d, -f.dot(d)).normalize();
    NMS.setBuildBudget(50);
    // The weather runs on by the clock on the wall: hold it at one hour.
    window.weatherHour = weather;
    for (const q of planets) {
      if (!q.setWeatherTime) continue;
      const set = q.heldWeather ??= q.setWeatherTime.bind(q);
      q.setWeatherTime = () => set(window.weatherHour);
      set(weather);
    }
    NMS.setTimeFrozen(true);
    NMS.setTime(hours);
    const ground = above === 'sea' ? 0 : Math.max(p.height(d, p.fullMaxFreq), p.seaLevel);
    const { vegetationDisturbance } = await import('/src/vegetation/disturbance.js');
    const stand = () => {
      if (metres) return NMS.teleport(0, (ground + metres) / p.R, { dir: d.toArray(), forward: f.toArray(), horizon: true, pitch });
      // The ship lands beside whoever stands here, on the plants of the picture: keep them, and it in orbit.
      vegetationDisturbance.addScar = () => null;
      NMS.landAt(0, d.toArray(), f.toArray());
      delete vegetationDisturbance.addScar;
      const { ship, walkCtl } = NMS._internals;
      Object.assign(ship, { orbitalStandby: true, hoverMode: null, landingPose: null, parkedLocal: null,
        parkedLocalQuat: null, parkedPosUniv: null, parkAmt: 0 });
      walkCtl.pitch = pitch;
      walkCtl.updateQuat();
    };
    stand();
    if (sun) {
      NMS.setLocalSunAltitude(0, sun, { azimuthHint: f.clone().applyAxisAngle(d, side * Math.PI / 180).toArray() });
      stand();
    }
    NMS.setTimeFrozen(true);
    NMS.shipVisible(false);
    const { nav, walkCtl } = NMS._internals;
    const anchor = metres ? d.clone().multiplyScalar(p.R + ground + metres) : walkCtl.posLocal.clone();
    const facing = p.frameOrientation.clone().invert().multiply(nav.quat);
    window.presetAnchor = anchor.toArray();
    // A frozen clock can move the reference body between placing the camera and its next frame.
    const hold = () => {
      if (!metres) walkCtl.posLocal.copy(anchor);
      p.localPositionToWorld(anchor, nav.pos);
      nav.vel.set(0, 0, 0);
      if (metres) nav.quat.copy(p.frameOrientation).multiply(facing);
      window.presetAnchorFrame = requestAnimationFrame(hold);
    };
    hold();
  }, pose);
  await page.waitForTimeout(400);
  // Everything built, the clouds of this hour worked out, and nothing asked of the shader
  // compiler for a while: what waits for it is not drawn.
  const settled = await page.waitForFunction(() => {
    const g = NMS.startupGates(), now = performance.now(), p = NMS._internals.universe.system.planets[0], w = p.weatherStream;
    const hour = w && Math.floor(p.weatherHours / w.frameHours) * w.frameHours;
    const clouds = w?.published && !w.pending.size && w.frames.has(hour) && w.frames.has(hour + w.frameHours);
    if (!clouds || !NMS.idle() || window.compiling || g.postPipelinesWarmPending || g.surfaceBootstrapPending) window.busyAt = now;
    return now - (window.busyAt ??= now) > 4000;
  }, null, { timeout: 300000 }).then(() => true, () => false);
  await page.evaluate(() => { window.busyAt = undefined; NMS.setBuildBudget(0); });
  // Clouds, light and the iris come to rest over many frames.
  await page.evaluate(() => new Promise(done => { let n = 0; const step = () => ++n > 150 ? done() : requestAnimationFrame(step); step(); }));
  const result = await page.evaluate(() => {
    const s = NMS.stats(), { nav, camera, universe } = NMS._internals, p = universe.system.planets[0];
    return { quality: s.quality, stage: s.adaptiveStage, dpr: s.dpr,
      position: p.worldPositionToLocal(nav.pos, new NMS._THREE.Vector3()).toArray(),
      anchor: window.presetAnchor, facing: camera.quaternion.toArray(), sun: p.sunDirLocal.toArray(), gpu: s.gpu };
  });
  if (result.position.some((value, i) => Math.abs(value - result.anchor[i]) > 0.02)) throw Error('Camera moved at ' + pose.id);
  if (result.quality !== tier || result.stage !== 0) throw Error(JSON.stringify(result));
  const file = out + '/' + pose.id + '-' + tier;
  await writeFile(file + '.json', JSON.stringify({ ...result, settled }));
  await page.screenshot({ path: file + '.png', timeout: 120000 });
  console.log(tier, pose.id, settled);
}

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  for (const tier of tiers.length ? tiers : ['ultra', 'high', 'balanced', 'performance']) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    const errors = [];
    page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
    page.on('console', m => {
      if (/GPUValidationError|Error while parsing WGSL|GPUPipelineError/i.test(m.text())) errors.push(m.text());
    });
    await page.addInitScript(([key, data]) => localStorage.setItem(key, JSON.stringify(data)),
      [GRAPHICS_SETTINGS_KEY, sanitizeGraphicsSettings({ quality: tier, fsr: 'auto', adaptive: 'off' })]);
    await page.addInitScript(() => {
      window.compiling = 0;
      for (const kind of ['createRenderPipelineAsync', 'createComputePipelineAsync']) {
        const make = GPUDevice.prototype[kind];
        GPUDevice.prototype[kind] = function (wanted) {
          window.compiling++;
          return make.call(this, wanted).finally(() => window.compiling--);
        };
      }
    });
    // Drifting seeds come and go right in front of the lens: leave them out.
    await page.goto('http://127.0.0.1:' + port + '/?renderer=webgpu&freeze=1&time=0&nolock=1&nohero=1&life=gull,eagle,mallard,goose,insects,leaves,sky');
    await page.waitForFunction(() => window.NMS?.booted && NMS.startupGates().systemBuilt && NMS.frame() > 10, null, { timeout: 300000 });
    await page.addStyleTag({ content: 'body > *:not(#app){visibility:hidden!important}' });
    await page.evaluate(() => {
      NMS.setAdaptiveQualityLocked(true);
      NMS.resetAdaptiveQuality();
      NMS.setTimeFrozen(true);
      NMS.setTerrainFollow(false);
    });
    console.log('ready', tier);
    for (const pose of poses) if (!only || only.includes(pose.id)) await capture(page, pose, tier);
    await page.close();
    if (errors.length) throw Error(errors.slice(0, 2).join('\n'));
  }
} finally {
  await browser.close();
  server.close();
}
