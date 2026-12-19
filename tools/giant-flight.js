import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startServer } from './server.js';
import { resolveSystemChromePath } from './browser.js';

// node tools/giant-flight.js [--ice] [--renderer webgl] [--flight|--brake|--manual] [--impact 0.6]
const args = process.argv.slice(2);
const opt = (key, fallback) => args.includes('--' + key) ? args[args.indexOf('--' + key) + 1] : fallback;
const out = opt('out', 'test-results/giant-flight');
const ice = args.includes('--ice');
const renderer = opt('renderer', 'webgpu');
const impact = Number(opt('impact', 0));
const flight = args.includes('--flight') || args.includes('--brake');
const manual = args.includes('--manual');
const record = args.includes('--record');
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || resolveSystemChromePath(), headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl', '--enable-webgpu'],
});
const viewport = { width: 1600, height: 900 };
const page = await browser.newPage({ viewport, recordVideo: record ? { dir: out, size: viewport } : undefined });
const errors = [], report = [];
page.on('pageerror', e => { if (errors.length < 6) errors.push(e.stack ?? e.message); });
page.on('console', m => {
  if (errors.length < 6 && /GPUValidationError|validation error|invalid shader|compilation failure|Error while parsing WGSL|WebGLProgram: Shader Error|shader compilation|INVALID_OPERATION: useProgram|program not valid/i.test(m.text())) errors.push(m.text());
});
const shot = name => page.screenshot({ path: out + '/' + name + '.jpg', type: 'jpeg', quality: 95 });
try {
  const params = new URLSearchParams({ nohero: '1', shaderchecks: '1', quality: 'ultra',
    fsr: 'native', renderer, time: '0', freeze: args.includes('--live') ? '0' : '1' });
  await page.goto('http://127.0.0.1:' + port + '/?' + params);
  await page.waitForFunction('window.NMS && NMS.booted && NMS.startupGates().systemBuilt && NMS.frame()>10',
    null, { timeout: 180000 });
  const actual = await page.evaluate(() => NMS.stats().rendererBackend);
  if (actual !== (renderer === 'webgl' ? 'webgl2' : renderer)) throw Error('Unexpected renderer ' + actual);
  const body = await page.evaluate(({ ice, impact }) => {
    NMS.setAdaptiveQualityLocked(true);
    NMS.resetAdaptiveQuality();
    const { universe, nav, spaceCtl, ship } = NMS._internals;
    const id = ice ? 'MW-0001' : 'MW-0002';
    const star = universe.nearStarsList.find(s => s.id === id);
    nav.pos.copy(star.pos).add(new NMS._THREE.Vector3(0, 0, 3e11));
    const sys = universe.setSystem(star, false, { fadeInPlanets: false });
    const bodyId = ice ? 'planet-3' : 'planet-7';
    sys.buildBody(bodyId);
    const i = sys.planets.findIndex(p => p.bodyId === bodyId);
    const p = sys.planets[i];
    NMS.shipVisible(true);
    NMS.teleport(i, 2);
    window.testGiant = p;
    window.giantPose = (height, pitch = -Math.PI / 2, offset = 0, side = 1) => {
      const T = NMS._THREE;
      const rad = p.sunDirLocal.clone().add(new T.Vector3(0.31, 0.13, 0.19)).normalize();
      const right = new T.Vector3().crossVectors(rad, new T.Vector3(0, 1, 0)).normalize();
      const up = new T.Vector3().crossVectors(right, rad).normalize();
      const dir = rad.clone().multiplyScalar(side * Math.sqrt(Math.max(0, (1 + height) ** 2 - offset ** 2))).addScaledVector(right, offset);
      NMS.teleport(i, height, { dir: dir.toArray() });
      const fwd = rad.clone().multiplyScalar(Math.sin(pitch)).addScaledVector(right, Math.cos(pitch));
      nav.quat.setFromRotationMatrix(new T.Matrix4().lookAt(new T.Vector3(), p.localOffsetToWorld(fwd), p.localOffsetToWorld(up)));
      ship.shipQuat?.copy(nav.quat);
      spaceCtl.resetDrive();
    };
    return { id, bodyId, radius: p.R, name: p.name, seed: p.seed, impact };
  }, { ice, impact });
  console.log(actual, body);
  await page.waitForTimeout(3000);
  if (!args.includes('--hud')) await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
  if (manual) {
    // Start just above the local mean deck. Cross both it and the
    // reference radius under ordinary thrust, with no field drive.
    await page.evaluate(() => {
      const p = window.testGiant;
      window.giantPose(0);
      window.bankHeight = () => p.environment.sample(p.worldPositionToLocal(NMS._internals.nav.pos)).cloudHeight;
      window.giantPose((500 + Math.max(0, -window.bankHeight())) / p.R);
    });
    if (args.includes('--cockpit')) await page.keyboard.press('KeyV');
    await page.waitForTimeout(1000);
    const start = await page.evaluate(() => window.bankHeight());
    await page.keyboard.down('KeyW');
    await page.waitForFunction(() => window.bankHeight() < -500 && NMS.alt() < -500, null, { timeout: 50000 });
    await page.keyboard.up('KeyW');
    await page.keyboard.press('KeyX');
    await page.waitForFunction(() => NMS._internals.spaceCtl.speed < 0.001, null, { timeout: 15000 });
    const depth = await page.evaluate(() => -window.bankHeight());
    const height = await page.evaluate(() => NMS.alt());
    await page.waitForTimeout(1200);
    const drift = Math.abs(await page.evaluate(() => NMS.alt()) - height);
    if (!(start > 0 && depth > 500 && drift < 0.1) ||
        !await page.evaluate(() => NMS.state === 'space' && !NMS._internals.spaceCtl.cruise)) {
      throw Error('Manual penetration or hold failed');
    }
    await shot('manual');
    console.log('Conventional thrust and stop', { start, depth, drift });
    report.push({ start, depth, drift });
  } else if (!flight) {
    const shots = [
      ['orbit', 0.7], ['approach', 0.12], ['skim', 0.023, -0.29], ['tower', 0.004, -0.12],
      ['datum', 0, -0.08], ['inside', -0.04, -0.12], ['storm', -0.16], ['deep', -0.58],
      ['center', -1], ['rise', -0.01, -1.57, 0, -1], ['exit', 0.12, -1.57, 0, -1],
    ];
    for (const [name, ...pose] of shots) {
      if (args.includes('--before') && pose[0] < -0.05) continue;
      await page.evaluate(p => window.giantPose(...p), pose);
      await page.waitForTimeout(700);
      const sample = await page.evaluate(async () => {
        const tick = () => new Promise(resolve => requestAnimationFrame(resolve));
        const count = () => NMS._internals.nodePipeline?.framePacer?.completed ?? NMS.frame();
        const t0 = await tick(), first = count(), gaps = [];
        let last = t0, prev = first;
        while (true) {
          const t = await tick();
          if (prev !== count()) {
            gaps.push(t - last);
            last = t;
            prev = count();
          }
          if (t - t0 >= 1000) break;
        }
        gaps.sort((a, b) => a - b);
        const p = window.testGiant;
        const { camera, nav } = NMS._internals;
        return { hours: NMS.time().hours, local: p.worldPositionToLocal(nav.pos).toArray(),
          camera: camera.quaternion.toArray(), sun: p.sunDirLocal.toArray(), frames: count() - first, p95: gaps[Math.floor(gaps.length * .95)], worst: gaps.at(-1), alt: NMS.alt() };
      });
      console.log(name, JSON.stringify(sample));
      report.push({ name, pose, ...sample });
      await shot(name);
      if (errors.length) throw Error(errors.join('\n'));
    }
  }
  if (flight) {
    const brake = args.includes('--brake');
    await page.evaluate(({ impact, brake }) => {
      // Only the starting pose is placed. From here on use the game's
      // normal flight update, key bindings and body-relative frame.
      window.giantPose(brake ? 0.035 : 0.32, -Math.PI / 2, impact);
    }, { impact, brake });
    await page.waitForTimeout(1000);
    if (args.includes('--cockpit')) await page.keyboard.press('KeyV');
    if (brake) {
      await page.keyboard.down('KeyW');
      await page.waitForTimeout(1600);
      await page.keyboard.up('KeyW');
    }
    await page.keyboard.press('KeyG');
    await page.waitForFunction('NMS._internals.spaceCtl.cruise', null, { timeout: 5000 });
    console.log('G engaged', Math.round(await page.evaluate(() => performance.now())));
    const monitor = page.evaluate(async ({ brake }) => {
      const p = window.testGiant;
      const { nav, spaceCtl: ctl, camera, nodePipeline } = NMS._internals;
      const T = NMS._THREE;
      const count = () => nodePipeline?.framePacer?.completed ?? NMS.frame();
      const tick = () => new Promise(resolve => requestAnimationFrame(resolve));
      const prev = p.worldPositionToLocal(nav.pos);
      const dir = p.worldOffsetToLocal(new T.Vector3(0, 0, -1).applyQuaternion(nav.quat));
      const fwd = dir.clone(), cur = prev.clone(), cam = camera.quaternion.clone();
      const t0 = await tick(), first = count(), gaps = [], path = [], stalls = [];
      let last = t0, prevCount = first, maxGap = 0, worstHeight = 0;
      let minR = Infinity, maxStep = 0, maxTurn = 0, maxSpeed = 0, maxDrift = 0;
      let switched = false;
      const tasks = [];
      const observer = new PerformanceObserver(list => {
        for (const e of list.getEntries()) tasks.push([(e.startTime - t0) * .001, e.duration]);
      });
      observer.observe({ type: 'longtask' });
      let peakUpload = 0;
      for (;;) {
        const t = await tick(), dt = (t - t0) * 0.001;
        p.worldPositionToLocal(nav.pos, cur);
        const ratio = cur.length() / p.R;
        peakUpload = Math.max(peakUpload, nodePipeline?.world?.uploadBytes || 0);
        const along = cur.dot(dir) / p.R;
        const step = prev.distanceTo(cur);
        maxStep = Math.max(step, maxStep);
        maxTurn = Math.max(cam.angleTo(camera.quaternion), maxTurn);
        maxSpeed = Math.max(ctl.speed, maxSpeed);
        minR = Math.min(minR, ratio);
        if (!brake) {
          fwd.set(0, 0, -1).applyQuaternion(nav.quat);
          maxDrift = Math.max(maxDrift, dir.angleTo(p.worldOffsetToLocal(fwd, fwd)));
        }
        if (!Number.isFinite(maxTurn + maxStep + maxDrift + ctl.speed + NMS.alt()) || NMS.state !== 'space') {
          throw Error('Invalid pose or loss of flight control at ' + dt);
        }
        prev.copy(cur);
        cam.copy(camera.quaternion);
        if (prevCount !== count()) {
          if (t - last > 50) stalls.push([dt, t - last, NMS.alt(), along, nodePipeline?.world?.uploadBytes || 0]);
          if (t - last > maxGap) { maxGap = t - last; worstHeight = Math.round(NMS.alt()); }
          gaps.push(t - last);
          prevCount = count();
          last = t;
        }
        if (path.length <= dt * 4) path.push([dt, ratio, along, ctl.speed, ctl.cruise, p.air.layer]);
        if (ratio < 0.95) switched = true;
        if (switched && ratio > (brake ? 1.01 : 1.3)) {
          if (brake ? along > 0 : along < 0) throw Error('Wrong exit hemisphere');
          if (!ctl.cruise) throw Error('G dropped before exit');
          break;
        }
        if (t - last > 4000 || dt > 240) throw Error('Stalled ' + JSON.stringify(path.slice(-2)));
      }
      observer.disconnect();
      gaps.sort((a, b) => a - b);
      return { seconds: (last - t0) * 0.001, frames: count() - first, samples: gaps.length, maxGap, worstHeight,
        p95: gaps[Math.floor(gaps.length * .95)], p99: gaps[Math.floor(gaps.length * .99)],
        over50: stalls.length, minR, maxStep, maxTurn, maxDrift, maxSpeed, peakUpload, tasks, path, stalls };
    }, { brake });
    if (brake) {
      await page.waitForFunction('NMS.alt() < -window.testGiant.R * .07', null, { timeout: 60000 });
      await page.keyboard.press('KeyX');
      await page.waitForFunction('NMS._internals.spaceCtl.speed < 0.001', null, { timeout: 20000 });
      const stopped = await page.evaluate('NMS.alt()');
      await page.waitForTimeout(1200);
      if (Math.abs(await page.evaluate('NMS.alt()') - stopped) > 0.1) throw Error('Failed to hold in gas');
      await shot('halt');
      // Feed the same steering input that pointer lock sends. No attitude writes.
      await page.evaluate(async () => {
        const { nav, spaceCtl } = NMS._internals;
        const start = nav.quat.clone(), t0 = performance.now();
        while (nav.quat.angleTo(start) < 2.92) {
          spaceCtl.captureSteering(300, 0, .0034);
          if (performance.now() - t0 > 10000) throw Error('Steering blocked');
          await new Promise(resolve => requestAnimationFrame(resolve));
        }
      });
      await page.waitForTimeout(1300);
      await page.keyboard.press('KeyG');
      await page.waitForFunction('NMS._internals.spaceCtl.cruise', null, { timeout: 4000 });
      console.log('Held, turned and restarted G', stopped);
    }
    if (!brake && args.includes('--proof')) {
      // Opt in, since taking a screenshot can distort frame timings.
      await page.waitForFunction(() => NMS.alt() < -window.testGiant.R * .07
        && document.getElementById('flight-drive').textContent.includes('预计出云'),
      null, { timeout: 80000 });
      await shot('eta');
    }
    const result = await monitor;
    const { path, stalls, ...metrics } = result;
    console.log(JSON.stringify(metrics));
    report.push(result);
    await shot('emerged');
    if (result.maxStep > 4000 || result.maxTurn > 0.25 || result.maxSpeed < 20000
        || (!brake && (Math.abs(result.minR - impact) > .003 || result.maxDrift > .01))) {
      throw Error('Unexpected motion discontinuity');
    }
  }
  if (errors.length) throw Error(errors.join('\n'));
  const version = await page.evaluate(() => NMS.version);
  await writeFile(out + '/report.json', JSON.stringify({ actual, version, viewport, parameters: Object.fromEntries(params),
    args, body, report }, null, 2));
} finally {
  if (errors.length) console.log(errors);
  await page.close();
  await browser.close();
  server.close();
}
