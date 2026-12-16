// Beauty captures of the HALCYON VII in the real game renderer: boots once,
// then holds the hull at a series of poses in front of the flight camera so
// the same star, planet and post chain light every angle.
//
//   node tools/ship-shots.js [view,view,...]
//   node tools/ship-shots.js --isobath [--shape-review | --final-review] [--movie] [--out dir] [--only id,id] [--renderer webgpu|webgl] [--no-compare]
import { mkdir } from 'node:fs/promises';
import { clusterQuery, sampleClusters } from './cluster-sample.js';
import { startServer } from './server.js';
import { launchBrowser, launchHardwareBrowser, resolveSystemChromePath } from './browser.js';
import { launchTestBrowser, openTestGame, testRenderer } from './test-renderer.js';

const cliArgs = process.argv.slice(2);
const isIsobathMode = cliArgs.includes('--isobath')
  || cliArgs[0] === 'isobath'
  || (cliArgs.includes('--mode') && cliArgs[cliArgs.indexOf('--mode') + 1] === 'isobath');

if (isIsobathMode) {
  const { runIsobathShots } = await import('./ship-shots-isobath.js');
  await runIsobathShots(cliArgs);
  process.exit(process.exitCode || 0);
}

const OUT = process.env.SHOT_OUT || 'screenshots/ship';
await mkdir(OUT, { recursive: true });
const VIEWS = {
  distant: [-90, 5, 0, 320, 0, 0],
  // name: [yaw°, pitch°, roll°, distance, right, up]   (ship pose relative to the camera)
  chase: [0, 14, 0, 42, 0, -3],
  rear34: [-34, 22, 0, 32, 0, -1],
  side: [-90, 5, 0, 42, 0, 0],
  front34: [-145, 21, 0, 32, 0, -1],
  front: [180, 9, 0, 39, 0, -1],
  top: [-90, 80, 0, 43, 0, 0],
  belly: [-140, -40, 0, 42, 0, 0],
  canopy: [-150, 12, 0, 23, 2.5, -1.2],
  engines: [-22, 8, 0, 23, -3, -1],
};
const wanted = (process.argv[2] || Object.keys(VIEWS).join(',')).split(',');
// Ship-local eye and aim point, in metres. Preserve a repeatable viewing distance
// when inspecting actual fittings rather than moving the whole ship to screen centre.
const DETAIL_VIEWS = {
  'foredeck-detail': { eye: [-5, 5.0, -16.4], aim: [-.5, 1.98, -13.5] },
  'shoulder-detail': { eye: [10.1, 7.1, 15.7], aim: [6.5, 2.9, 9.2] },
  'service-flank': { eye: [-4.72, .93, 13.22], aim: [-3.82, 1.08, 11.67] },
  'survey-head': { eye: [-6.70, 3.68, -4.84], aim: [-3.90, 3.10, -2.84] },
  'ramp-detail': { eye: [-2.6, 2.15, 22.0], aim: [0, 1.35, 15.47] },
  'nose-rcs': { eye: [-5.6, 1.35, -16.8], aim: [-1.4, 1.05, -13.2] },
  'nozzle-petals': { eye: [10.6, 2.55, 20.6], aim: [6.56, 1.25, 16.4] },
};

const { server, port } = await startServer(0);
const browser = testRenderer ? await launchTestBrowser()
  : process.env.SHIP_GPU ? await launchHardwareBrowser({ executablePath: resolveSystemChromePath() }) : await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on('pageerror', (e) => console.error('PAGEERROR:', String(e).split('\n')[0]));
page.on('console', (m) => { if (m.type() === 'error') console.error('CONSOLE:', m.text().slice(0, 300)); });
await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&farflora=0&buildms=25&time=0&freeze=1${clusterQuery}`);
const frames = Number(process.env.BENCH_FRAMES || 0);
if (!Number.isInteger(frames) || frames < 0 || frames > 600) throw new RangeError('BENCH_FRAMES must be 0..600');
if (process.env.VG || frames) await page.evaluate(() => { NMS.setAdaptiveQualityLocked(true); NMS.resetAdaptiveQuality(); });
await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
await page.evaluate(() => {
  // Day-side grazing orbit puts the actual sun above the flight path and the limb below.
  NMS.teleport(0, 0.13, { horizon: true, pitch: -0.27 });
  const { ship } = NMS._internals;
  const original = ship.update.bind(ship);
  window.__shipPose = null;
  ship.update = (dt, nav, ...rest) => {
    original(dt, nav, ...rest);
    const pose = window.__shipPose;
    if (!pose) return;
    const q = nav.quat;
    const Q = q.constructor, V = ship.group.position.constructor;
    if (pose.eye) {
      const eye = new V(...pose.eye), aim = new V(...pose.aim);
      const localCamera = new NMS._THREE.Matrix4().lookAt(eye, aim, new V(0,1,0));
      const orient = new Q().setFromRotationMatrix(localCamera).invert();
      ship.group.quaternion.copy(q).multiply(orient);
      ship.group.position.copy(eye).negate().applyQuaternion(ship.group.quaternion);
      return;
    }
    const rad = Math.PI / 180;
    const rel = new Q().setFromAxisAngle(new V(1, 0, 0), pose[1] * rad)
      .multiply(new Q().setFromAxisAngle(new V(0, 1, 0), pose[0] * rad))
      .multiply(new Q().setFromAxisAngle(new V(0, 0, 1), pose[2] * rad));
    ship.group.quaternion.copy(q).multiply(rel);
    ship.group.position.set(pose[4], pose[5], -pose[3]).applyQuaternion(q);
  };
});
for (const name of wanted) {
  const view = VIEWS[name] || DETAIL_VIEWS[name];
  if (!view) { console.error('unknown view', name); continue; }
  await page.evaluate((pose) => { window.__shipPose = pose; }, view);
  await page.waitForTimeout(2600);
  await sampleClusters(page, name);
  if (frames) {
    // Do not charge the accelerated capture queue to gameplay frames.
    await page.evaluate(() => { NMS.setBuildBudget(0); NMS.resetPerformanceStats(); });
    await page.waitForFunction(count => NMS.stats().performanceFrames >= count, frames, { timeout: 120000 });
    const stats = await page.evaluate(() => {
      const { performanceFrames, averageFps, medianFrameMs, p95FrameMs, dpr, adaptiveStage } = NMS.stats();
      return { performanceFrames, averageFps, medianFrameMs, p95FrameMs, dpr, adaptiveStage };
    });
    console.log('BENCH', name, JSON.stringify(stats));
    if (stats.adaptiveStage !== 0) throw new Error('Adaptive quality changed');
  }
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log('✓', name);
  if (name === 'distant' && process.env.VG_SWEEP === '1') {
    // Sample the side-on hull at matched distances on approach and retreat.
    // Diagnostic readbacks are deliberately outside the frame benchmark.
    const samples = await page.evaluate(async () => {
      const frame = () => new Promise(requestAnimationFrame);
      const samples = [];
      for (let i = 0; i <= 240; i++) {
        const metres = 320 * Math.pow(26/320, 1 - Math.abs(i/120 - 1));
        window.__shipPose[3] = metres;
        await frame();
        if (i % 20) continue;
        await frame();
        await frame();
        const { draws, errors } = await globalThis.__rigidClusterStats();
        if (!draws.length || errors.length || draws.some(d => d.triangles > d.total)) throw new Error('Invalid cut');
        samples.push({ metres: Math.round(metres), saved: draws.reduce((s,d) => s+d.savedByLod, 0),
          far: draws.reduce((s,d) => s+(d.distant || 0), 0) });
      }
      return samples;
    });
    console.log('SWEEP', JSON.stringify(samples));
    if (samples[0].saved <= samples[6].saved || samples[12].saved <= samples[6].saved
        || samples[0].far <= samples[6].far || samples[12].far <= samples[6].far) {
      throw new Error('Expected finer detail when approaching the hull');
    }
  }
}
await browser.close();
server.close();
