import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startServer } from './server.js';
import { resolveSystemChromePath } from './browser.js';

// node tools/giant-flight.js [--ice] [--renderer webgl] [--flight|--brake|--manual] [--impact 0.6]
// --bench [--fsr quality] [--rounds 3] takes stationary GPU timestamps separately from flight timings.
// --depths captures a frozen descent and a deterministic discharge. --night starts on the dark side.
// --flight uses G + Shift across the expanded system. --hold stops and restarts a central flight.
// --diagnose uses both RAF stamps and elapsed time.
// --gc and --allocations are intrusive profiling options, not normal frame-rate measurements.
// --banks for the eye and layered sky, --voyage --hud for six manual legs.
// --crossing for the full sun-shadow-sun passage on the gas giant.
// --weather [--bare] for the fixed chart, --brake --landmark 0 --live for an actual round trip.
const args = process.argv.slice(2);
const opt = (key, fallback) => args.includes('--' + key) ? args[args.indexOf('--' + key) + 1] : fallback;
const out = opt('out', 'test-results/giant-flight');
const ice = args.includes('--ice');
const bare = args.includes('--bare');
const crossing = args.includes('--crossing');
const voyage = args.includes('--voyage');
// --descent [--collar] follows a fixed radial through the eye or its cloudy wall.
// Add --flight --record --hud to fly it with G instead of placing fixed cameras.
const descent = args.includes('--descent');
// --oblique checks the upper limb against the rear arc of a ring.
const oblique = args.includes('--oblique');
// --survey --live --record --hud follows the same chord, drops G and
// flies on thrust. Add --collar to target the storm wall instead.
const survey = args.includes('--survey');
// --shadows separates the near arc from its shadow on the same planet.
const shadows = args.includes('--shadows');
// --poles follows the night arc from the sunlit pole to the cloud tops.
const poles = args.includes('--poles');
const banks = poles || shadows || survey || oblique || descent || args.includes('--banks') || voyage || crossing;
const weather = args.includes('--weather') || banks;
const target = Number(opt('landmark', weather ? 0 : -1));
const renderer = opt('renderer', 'webgpu');
const impact = Number(opt('impact', 0));
const flight = args.includes('--flight') || args.includes('--brake');
const manual = args.includes('--manual');
const record = args.includes('--record');
const bench = args.includes('--bench') ? await import('./perf-webgpu-bench.js') : null;
if ([poles, shadows, survey, oblique, descent, crossing, voyage, args.includes('--depths')].filter(Boolean).length > 1 ||
    ((poles || oblique || shadows || survey) && (flight || manual || target < 0 || (bench && !oblique)))) {
  throw Error('Choose a single shot sequence. Only --oblique supports --bench in the ring survey.');
}
if (descent && (args.includes('--brake') || args.includes('--depths') || target < 0)) {
  throw Error('--descent needs a storm and either fixed views or a one-way --flight');
}
// A fixed chord crossing the upper limb, then a short level survey
// over the front and back of the same storm. Keep the far ring in shot.
const obliqueShots = [
  ...[1.65, .72, .36, .18, .105, .099, .075, .056, .054, .038, .026, .021, .016, .009].map(
    (h, i) => ['slant' + i, h, 'slant']),
  ['remote', 3.3, 'disk'], ['planet', 1.45, 'disk'], ['polar', .82, 'polar'], ['belts', .34, 'disk'],
  ['diskStorm', .42], ['stream', .22], ['bank', .06], ['summit', .017],
  ['ledge', .08, .31, 15, -30, -11], ['side', .1, .41, 6, 73, -4],
  ['calm', 1.65, 1.24, 10, 30, -9], ['sun', -.4, .55, 22, -85, -9],
];
const shadowShots = [
  ['orbit', 4.65, 'quarter'], ['front', 2.45, 'quarter'], ['far', 3.3, 'disk'], ['planet', 1.45, 'disk'],
  ['transit', 1.45, 'transit'], ['lit', 1.68, 'lit'], ['unlit', 1.68, 'unlit'], ['low', .61, 'unlit'],
  ['projected', .36, 'projected'], ['close', .12, 'projected'], ['haze', .044, 'projected'],
  ['bank', .014, 'projected'], ['crescent', 2.85, 'crescent'], ['rim', 1.1, 'rim'],
  ['nightArc', 2.2, 'nightArc'], ['eclipse', .95, 'eclipse'],
];
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || resolveSystemChromePath(), headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl', '--enable-webgpu'],
});
const viewport = { width: 1600, height: 900 };
const page = await browser.newPage({ viewport, recordVideo: record ? { dir: out, size: viewport } : undefined });
const errors = [], report = [];
const onError = message => {
  if (errors.length >= 6) return;
  console.error(message.slice(0, 900));
  errors.push(message);
};
page.on('pageerror', e => onError(e.stack ?? e.message));
page.on('console', m => {
  if (args.includes('--diagnose') && m.type() === 'error') console.warn(m.text().slice(0, 340));
  if (errors.length < 6 && /GPUValidationError|validation error|invalid shader|compilation failure|Error while parsing WGSL|WebGLProgram: Shader Error|shader compilation|INVALID_OPERATION: useProgram|program not valid/i.test(m.text())) onError(m.text());
});
const shot = name => page.screenshot({ path: out + '/' + name + '.jpg', type: 'jpeg', quality: 95 });
try {
  const params = new URLSearchParams({ nohero: '1', shaderchecks: '1', quality: 'ultra',
    fsr: opt('fsr', 'native'), renderer, time: '0', freeze: args.includes('--live') ? '0' : '1' });
  if (args.includes('--diagnose')) await page.addInitScript(() => {
    const schedule = window.requestIdleCallback.bind(window);
    window.slowIdle = [];
    window.requestIdleCallback = (fn, options) => schedule(deadline => {
      const start = performance.now();
      fn(deadline);
      const cost = performance.now() - start;
      if (cost > 7) window.slowIdle.push([start, cost, deadline.didTimeout, String(fn).slice(0, 130)]);
    }, options);
  });
  if (bench) await page.addInitScript(bench.pageInstrumentation);
  await page.goto('http://127.0.0.1:' + port + '/?' + params);
  await page.waitForFunction('window.NMS && NMS.booted && NMS.startupGates().systemBuilt && NMS.frame()>10',
    null, { timeout: 180000 });
  const actual = await page.evaluate(() => NMS.stats().rendererBackend);
  if (actual !== (renderer === 'webgl' ? 'webgl2' : renderer)) throw Error('Unexpected renderer ' + actual);
  const body = await page.evaluate(({ ice, impact, bare, target, banks, collar }) => {
    NMS.setAdaptiveQualityLocked(true);
    NMS.resetAdaptiveQuality();
    const { universe, nav, spaceCtl, ship } = NMS._internals;
    const id = ice ? 'MW-0001' : 'MW-0002';
    const star = universe.starById(id);
    nav.pos.copy(star.pos).add(new NMS._THREE.Vector3(0, 0, 3e11));
    const sys = universe.setSystem(star, false, { fadeInPlanets: false });
    const bodyId = ice ? (bare ? 'planet-4' : 'planet-3') : (bare ? 'planet-6' : 'planet-7');
    sys.buildBody(bodyId);
    const i = sys.planets.findIndex(p => p.bodyId === bodyId);
    const p = sys.planets[i];
    NMS.shipVisible(true);
    NMS.teleport(i, 4.2);
    window.testGiant = p;
    const storm = p.environment.weather.storms[target];
    if (target >= 0) {
      if (!storm || Boolean(p.ring) === bare) throw Error('Weather fixture changed');
      let best = -2, time = 0;
      for (let k = 0; k < 32; k++) {
        const hour = p.spec.rotationPeriodHours * k / 32;
        NMS.setTime(hour);
        const mu = storm.axis.dot(p.sunDirLocal);
        const score = banks ? -Math.abs(mu - .52) : mu;
        if (score > best) { best = score; time = hour; }
      }
      NMS.setTime(time);
      window.testStorm = storm;
      // Elliptical storm radii, km above the reference sphere, degrees
      // clockwise from local north and degrees above the horizontal.
      window.bankPose = (x, y, km, yaw, pitch) => {
        const T = NMS._THREE, angle = Math.PI / 180;
        const up = storm.axis.clone().addScaledVector(storm.east, x * storm.center.w)
          .addScaledVector(storm.north, y * storm.center.w * storm.aspect).normalize();
        const east = storm.east.clone().projectOnPlane(up).normalize();
        const north = east.clone().cross(up).normalize();
        const forward = north.multiplyScalar(Math.cos(yaw * angle)).addScaledVector(east, Math.sin(yaw * angle))
          .multiplyScalar(Math.cos(pitch * angle)).addScaledVector(up, Math.sin(pitch * angle));
        NMS.teleport(sys.planets.indexOf(p), km * 1000 / p.R, { dir: up.toArray() });
        nav.quat.setFromRotationMatrix(new T.Matrix4().lookAt(new T.Vector3(), p.localOffsetToWorld(forward),
          p.localOffsetToWorld(up)));
        ship.shipQuat?.copy(nav.quat);
        spaceCtl.resetDrive();
      };
      // A low pass through the auroral oval on the nightward polar cap.
      window.ovalPose = (rho, h, yaw, pitch, sign = 1, azimuth = 0) => {
        const T = NMS._THREE, angle = Math.PI / 180;
        const axis = new T.Vector3(0, sign, 0);
        const radial = p.sunDirLocal.clone().projectOnPlane(axis).normalize().negate().applyAxisAngle(axis, azimuth * angle);
        const up = axis.multiplyScalar(Math.sqrt(1 - rho * rho)).addScaledVector(radial, rho);
        const forward = radial.projectOnPlane(up).normalize().applyAxisAngle(up, yaw * angle)
          .multiplyScalar(Math.cos(pitch * angle)).addScaledVector(up, Math.sin(pitch * angle));
        NMS.teleport(sys.planets.indexOf(p), h, { dir: up.toArray() });
        nav.quat.setFromRotationMatrix(new T.Matrix4().lookAt(new T.Vector3(), p.localOffsetToWorld(forward),
          p.localOffsetToWorld(up)));
        ship.shipQuat?.copy(nav.quat);
        spaceCtl.resetDrive();
      };
      window.stormPose = (h, angle = 'eye') => {
        const T = NMS._THREE;
        const axis = storm.axis.clone();
        if (collar && angle === 'eye') axis.addScaledVector(storm.east, -.24 * storm.center.w)
          .addScaledVector(storm.north, .48 * storm.center.w * storm.aspect).normalize();
        let up = new T.Vector3(0, 1, 0);
        if (angle === 'slant') {
          const normal = p.ringNormalLocal || up;
          const equator = p.sunDirLocal.clone().projectOnPlane(normal).normalize();
          const latitude = Math.acos(p.R / ((p.ringSpec?.innerR + p.ringSpec?.outerR) * .5 || 2 * p.R)) + .14;
          axis.copy(equator).multiplyScalar(Math.cos(latitude)).addScaledVector(normal, Math.sin(latitude));
          const tangent = normal.clone().projectOnPlane(axis).normalize().negate();
          const toward = axis.clone().negate().multiplyScalar(.14).addScaledVector(tangent, Math.sqrt(1 - .14 ** 2));
          const span = Math.sqrt((1 + h) ** 2 - 1 + .14 ** 2) - .14;
          const start = axis.clone().addScaledVector(toward, -span).normalize();
          NMS.teleport(sys.planets.indexOf(p), h, { dir: start.toArray() });
          nav.quat.setFromRotationMatrix(new T.Matrix4().lookAt(new T.Vector3(), p.localOffsetToWorld(toward),
            p.localOffsetToWorld(axis)));
          ship.shipQuat?.copy(nav.quat);
          spaceCtl.resetDrive();
          return;
        }
        if (['quarter', 'transit', 'lit', 'unlit', 'projected', 'crescent', 'nightArc'].includes(angle)) {
          const normal = p.ringNormalLocal || up;
          const sign = Math.sign(p.sunDirLocal.dot(normal)) || 1;
          const base = p.sunDirLocal.clone().projectOnPlane(normal).normalize();
          const turn = { quarter: 1.03, crescent: 2.11, nightArc: 2.79 }[angle] || 0;
          const rise = { quarter: .41, crescent: -.32, nightArc: .36, transit: .085, lit: .31, unlit: -.36 }[angle];
          if (angle === 'projected') {
            // Trace the starlight from the dense inner ring to the clouds.
            const point = base.multiplyScalar((p.ringSpec?.innerRadiusRatio || 1.35) * .71
              + (p.ringSpec?.outerRadiusRatio || 2.27) * .29);
            const along = point.dot(p.sunDirLocal);
            const lateral = point.addScaledVector(p.sunDirLocal, -along);
            axis.copy(lateral).addScaledVector(p.sunDirLocal, Math.sqrt(Math.max(0, 1 - lateral.lengthSq()))).normalize();
          } else {
            axis.copy(base).applyAxisAngle(normal, turn).addScaledVector(normal, sign * rise).normalize();
          }
        } else if (angle === 'north' || angle === 'south') {
          axis.set(0, angle === 'north' ? 1 : -1, 0);
          up = p.sunDirLocal.clone().projectOnPlane(axis).normalize();
        } else if (angle === 'polar') {
          axis.set(0, Math.sign(p.sunDirLocal.y), 0).lerp(p.sunDirLocal, .22).normalize();
          up = p.sunDirLocal.clone();
        } else if (angle === 'rim') {
          axis.crossVectors(p.sunDirLocal, up).normalize().lerp(p.sunDirLocal, .17);
          axis.y += .35;
          axis.normalize();
        } else if (angle === 'eclipse' || angle === 'disk') {
          axis.copy(p.sunDirLocal);
          if (angle === 'disk') axis.y += .29;
          axis.normalize();
        }
        const idx = sys.planets.indexOf(p);
        NMS.setEclipseFixture(idx, angle === 'eclipse' ? { radius: .15 * p.R } : null);
        NMS.teleport(idx, h, { dir: axis.toArray() });
        nav.quat.setFromRotationMatrix(new T.Matrix4().lookAt(p.localOffsetToWorld(axis),
          new T.Vector3(), p.localOffsetToWorld(up)));
        ship.shipQuat?.copy(nav.quat);
        spaceCtl.resetDrive();
      };
    }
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
    return { id, bodyId, radius: p.R, name: p.name, seed: p.seed, impact,
      stars: sys.starViews.length, ring: p.ringSpec, sources: p.stellarLightField?.sources.map(s => ({
        size: s.radius / s.distance, energy: s.irradianceFraction, direction: s.localDirection.toArray(),
      })), storm: storm?.id, start: NMS.time().hours, light: storm?.axis.dot(p.sunDirLocal) };
  }, { ice, impact, bare, target, banks, collar: args.includes('--collar') });
  console.log(actual, body);
  // A warp or debug relocation can beat the asynchronous WebGPU draw.
  // Time the first resident deck and wait for it before taking a sighting.
  const readyAt = await page.evaluate(async () => {
    const { nodePipeline } = NMS._internals;
    const start = performance.now(), pacer = nodePipeline.framePacer;
    if (!pacer) return null;
    const first = pacer.completed;
    for (;;) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const variants = nodePipeline.world?.materials?.get(window.testGiant.terrainMaterial)?.pipelines;
      const elapsed = performance.now() - start;
      if (pacer.completed > first + 2 && variants && [...variants.values()].some(e => e.pipeline)) return elapsed;
      if (elapsed > 30000) throw Error('No orbit draw ' + JSON.stringify([NMS.startupGates(), pacer.snapshot()]));
    }
  });
  console.log('Orbit preparation (ms)', readyAt);
  await page.waitForTimeout(3000);
  if (!args.includes('--hud')) await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
  // Fixed-view comparisons start on the real shader. The cold start and
  // missing-frame checks are separate in giant-streamtest.
  const waitForDisk = async () => {
    if (renderer !== 'webgpu') return;
    await page.waitForFunction(() => {
      const v = window.testGiant.volume;
      const variants = v && NMS._internals.nodePipeline.world.materials.get(v.material)?.pipelines;
      return variants && [...variants.values()].some(e => e.pipeline);
    }, null, { timeout: 60000 });
  };
  if (bench) {
    await page.evaluate(bench.installSections);
    // --bench --oblique uses the same fixed views with the ship visible.
    const views = oblique ? ['planet', 'slant9', 'ledge', 'side', 'summit']
      : ['orbit', 'ring', 'skim', 'inside', 'deep'];
    const rounds = Number(opt('rounds', '1'));
    if (!Number.isInteger(rounds) || rounds < 1) throw Error('Expected positive --rounds');
    // Revisit each view after the other poses, with the same clock
    // and fixed quality. A first-use sample alone can hide a regression.
    for (let i = 0; i < rounds * views.length; i++) {
      const name = views[i % views.length];
      const round = 1 + Math.floor(i / views.length);
      if (bare && name === 'ring') continue;
      const view = oblique && obliqueShots.find(([id]) => id === name).slice(1);
      const pose = await page.evaluate(({ name, view }) => {
        const { nav, universe, ship } = NMS._internals, p = window.testGiant;
        if (view) {
          if (view.length === 5) window.bankPose(...view);
          else window.stormPose(...view);
        } else if (name === 'ring') {
          const n = p.ringNormalLocal.clone(), s = p.sunDirLocal;
          const x = s.clone().addScaledVector(n, -s.dot(n)).normalize().applyAxisAngle(n, .4);
          const { innerR, outerR } = p.ringSpec;
          NMS.teleport(universe.system.planets.indexOf(p), (innerR + .32 * (outerR - innerR)) / p.R - 1,
            { dir: x.toArray() });
          const fwd = n.clone().cross(x).addScaledVector(x, -.35).normalize();
          nav.quat.setFromRotationMatrix(new NMS._THREE.Matrix4().lookAt(new NMS._THREE.Vector3(),
            p.localOffsetToWorld(fwd), p.localOffsetToWorld(n)));
          ship.shipQuat?.copy(nav.quat);
        } else {
          const poses = { orbit: [1.7], skim: [.023, -.29], inside: [-.006, 1.57], deep: [-.4] };
          window.giantPose(...poses[name]);
        }
        return { local: p.worldPositionToLocal(nav.pos).toArray(), camera: nav.quat.toArray() };
      }, { name, view });
      if (!i) await waitForDisk();
      await page.waitForTimeout(1700);
      const timing = await page.evaluate(bench.samplePage, 2200);
      console.log(name, timing.presentedFps, timing.presented.p95, timing.cpu.mean, timing.gpu?.mean);
      report.push({ name, pose, timing, round });
      if (round === 1) await shot(name);
    }
  } else if (survey) {
    // Place the start once. Use the actual drive, brake and flight controls
    // thereafter, measuring range along the course in the rotating frame.
    await page.evaluate(collar => {
      if (collar) window.bankPose(.08, .31, 15, -30, -7);
      else window.stormPose(15000 / window.testGiant.R, 'slant');
      const { nav } = NMS._internals, p = window.testGiant;
      const forward = new NMS._THREE.Vector3(0, 0, -1).applyQuaternion(nav.quat);
      const goal = p.worldPositionToLocal(nav.pos);
      const axis = p.worldOffsetToLocal(forward);
      nav.pos.addScaledVector(forward, collar ? -360000 : -520000);
      window.distanceLeft = () => goal.clone().sub(p.worldPositionToLocal(nav.pos)).dot(axis);
    }, args.includes('--collar'));
    if (args.includes('--cockpit')) await page.keyboard.press('KeyV');
    await waitForDisk();
    const checkpoint = async name => {
      const row = await page.evaluate(name => {
        const { nav, spaceCtl: ctl } = NMS._internals, p = window.testGiant;
        return { name, alt: nav.pos.distanceTo(p.posUniv) - p.R, left: window.distanceLeft(),
          cruise: ctl.cruise, field: ctl.fieldSpeed, speed: ctl.speed, time: performance.now() };
      }, name);
      console.log(row);
      report.push(row);
      await shot(name);
      return row;
    };
    await page.waitForTimeout(2000);
    await checkpoint('start');
    await page.keyboard.press('KeyG');
    await page.waitForFunction('NMS._internals.spaceCtl.cruise', null, { timeout: 5000 });
    await page.waitForFunction('window.distanceLeft() < 145000', null, { timeout: 50000 });
    const approach = await checkpoint('approach');
    await page.waitForFunction('window.distanceLeft() < NMS._internals.spaceCtl.stopDistance + 7000', null, { timeout: 25000 });
    await page.keyboard.press('KeyG');
    await page.waitForFunction('!NMS._internals.spaceCtl.cruise && NMS._internals.spaceCtl.fieldSpeed < .1',
      null, { timeout: 12000 });
    await page.keyboard.press('KeyX');
    await page.waitForFunction('NMS._internals.spaceCtl.speed < .001', null, { timeout: 15000 });
    const off = await checkpoint('off');
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(10000);
    await page.keyboard.up('KeyW');
    const glide = await checkpoint('glide');
    await page.keyboard.press('KeyX');
    await page.waitForFunction('NMS._internals.spaceCtl.speed < .001', null, { timeout: 15000 });
    await page.waitForTimeout(1600);
    const hold = await checkpoint('hold');
    if (!approach.cruise || approach.field < 1000 || glide.cruise || glide.field ||
        glide.speed > 500 || off.left - glide.left < 500 || hold.alt < 0 || hold.alt > 24000) throw Error('Survey missed the deck');
  } else if (crossing) {
    // At fixed local time the line from this break in the collar crosses
    // the updraft and emerges on its inner side. No mid-flight relocation.
    await page.evaluate(() => {
      window.bankPose(-.24, .48, 12, 157, 0);
      const { nav } = NMS._internals, p = window.testGiant;
      const start = p.worldPositionToLocal(nav.pos);
      window.bankDistance = () => p.worldPositionToLocal(nav.pos).distanceTo(start);
    });
    if (args.includes('--cockpit')) await page.keyboard.press('KeyV');
    await page.waitForTimeout(2200);
    await page.keyboard.down('ShiftLeft');
    try {
      for (const metres of [0, 3000, 5200, 8500, 11200, 14000, 16500]) {
        await page.waitForFunction(t => window.bankDistance() >= t, metres, { timeout: 25000 });
        const row = await page.evaluate(() => {
          const { air } = window.testGiant;
          return { metres: window.bankDistance(), immersion: air.immersion, sun: air.sunlight,
            speed: NMS._internals.spaceCtl.speed, height: NMS.alt() };
        });
        console.log('through', JSON.stringify(row));
        report.push(row);
        await shot('wall-' + metres);
      }
    } finally { await page.keyboard.up('ShiftLeft'); }
    if (report[0].sun < .65 || report.at(-1).sun < .65 ||
        !report.some(s => s.immersion > .8 && s.sun < .3)) throw Error('Missed cloud wall');
  } else if (voyage) {
    // Relocate once per route. Fly both legs with normal controls and a
    // continuous clock, including the camera switch, brake and reverse.
    const save = async name => {
      const row = await page.evaluate(() => {
        const { nav, spaceCtl } = NMS._internals, p = window.testGiant;
        const axis = new NMS._THREE.Vector3(0, 0, -1).applyQuaternion(nav.quat);
        return { alt: NMS.alt(), speed: spaceCtl.speed, along: nav.vel.dot(axis),
          position: p.worldPositionToLocal(nav.pos).toArray(), forward: p.worldOffsetToLocal(axis).toArray(),
          eye: p.air.eye, immersion: p.air.immersion, sun: p.air.sunlight, time: NMS.time().hours };
      });
      if (!Number.isFinite(row.alt + row.speed + row.sun + row.immersion)) throw Error('Invalid flight ' + name);
      report.push({ name, ...row });
      await shot(name);
      return row;
    };
    const stop = async () => {
      await page.keyboard.press('KeyX');
      await page.waitForFunction(() => NMS._internals.spaceCtl.speed < .001, null, { timeout: 12000 });
    };
    const delta = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
    for (const [route, ...pose] of [
      ['open', 1.65, 1.24, 14, 30, -9], ['tower', .1, .41, 9, 0, -6], ['eye', 0, 0, 1, 0, -3],
    ]) {
      await page.evaluate(pose => window.bankPose(...pose), pose);
      await page.waitForTimeout(1700);
      for (const view of ['chase', 'cockpit']) {
        const tag = route + '-' + view;
        const start = await save(tag + '-start');
        await page.keyboard.down('KeyW');
        await page.waitForTimeout(4200);
        await page.keyboard.up('KeyW');
        const flying = await save(tag + '-forward');
        await stop();
        const hold = await save(tag + '-hold');
        await page.waitForTimeout(550);
        const drift = Math.abs(await page.evaluate(() => NMS.alt()) - hold.alt);
        await page.evaluate(sign => NMS._internals.spaceCtl.captureSteering(sign * 175, 0, .0034),
          view === 'chase' ? 1 : -1);
        await page.waitForTimeout(1100);
        await page.keyboard.down('KeyS');
        await page.waitForTimeout(2150);
        await page.keyboard.up('KeyS');
        const back = await save(tag + '-reverse');
        await stop();
        const travel = delta(start.position, hold.position), turn = delta(hold.forward, back.forward);
        console.log(tag, { travel, turn, drift, reverse: back.along });
        if (!(travel > 100 && flying.along > 20 && back.along < -2 && turn > .03 && drift < .25)) {
          throw Error('Flight controls or reference frame discontinuity at ' + tag);
        }
        await page.keyboard.press('KeyV');
        await page.waitForTimeout(850);
      }
    }
  } else if (manual) {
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
  } else if (!flight || args.includes('--depths')) {
    if (weather) await page.evaluate(() => NMS.shipVisible(false));
    if (args.includes('--cockpit')) {
      await page.keyboard.press('KeyV');
      await page.waitForTimeout(1500);
    }
    const shots = poles ? [
      ['northWide', 2.8, 'north'], ['polar', .82, 'polar'], ['north', .39, 'north'], ['south', .39, 'south'],
      ['ovalFar', .18, .047, 16, -14], ['ovalHigh', .198, .024, 0, -6],
      ['ovalMid', .26, .017, 90, -5], ['ovalAcross', .29, .009, 191, 9],
      ['ovalRim', .286, .013, 101, -3, -1], ['ovalBack', .304, .008, -131, 13, -1, 50],
      ['ovalEdge', .14, .015, -34, 3, -1], ['ovalDusk', .22, .012, 115, 3, 1, 87],
    ] : shadows ? shadowShots : oblique ? obliqueShots : descent ? [
      ['disk', 1.65], ['far', .65], ['approach', .36], ['outer', .286], ['handoff', .24],
      ['mid', .18], ['low', .13], ['vortex', .10], ['join', .076], ['joined', .074],
      ['color', .055], ['lower', .038], ['cloud', .028], ['top', .02], ['tower', .012],
      ['surface', .006], ['ledge', .08, .31, 15, -30, -11], ['side', .1, .41, 6, 73, -4],
    ] : args.includes('--depths') ? [
      ['inside', -.04, -.12], ['storm', -.16], ['lightning', -.16], ['dark', -.27], ['deep', -.58],
      ['mantle', -.79], ['center', -1], ['outbound', -.58, -Math.PI / 2, 0, -1],
      ['rise', -.01, -1.57, 0, -1], ['night', .006, -.14, 0, -1],
      ['sunrise', -.006, 1.57], ['breakout', .005, .045], ['day', .016, .07],
    ] : banks ? [
      ['approach', .46], ['handoff', .21], ['vortex', .10], ['cloud', .028],
      ['high', .12, .17, 36, 15, -28], ['ledge', .08, .31, 15, -30, -11],
      ['shoulder', .1, .41, 9, 0, -6], ['side', .1, .41, 6, 73, -4],
      ['eye', 0, 0, 1, 0, -3], ['trench', .07, .27, -2, 5, 2],
      ['gap', .4, .94, -4, 125, 3], ['under', .32, .78, -8, 25, 16],
      ['backlit', -.4, .55, 22, -85, -9], ['calm', 1.65, 1.24, 10, 30, -9],
    ] : weather ? [
      ['disk', 1.65, 'disk'], ['polar', .95, 'polar'], ['rim', 1.1, 'rim'],
      ['north', .39, 'north'], ['south', .39, 'south'],
      ['eclipse', .95, 'eclipse'], ['orbit', 1.1], ['approach', .46], ['handoff', .21],
      ['vortex', .10], ['cloud', .028], ['inside', -.018],
    ] : [
      ['orbit', 0.7], ['approach', 0.12], ['skim', 0.023, -0.29], ['tower', 0.004, -0.12],
      ['datum', 0, -0.08], ['inside', -0.04, -0.12], ['storm', -0.16], ['deep', -0.58],
      ['center', -1], ['rise', -0.01, -1.57, 0, -1], ['exit', 0.12, -1.57, 0, -1],
    ];
    for (const [name, ...pose] of shots) {
      if (args.includes('--before') && pose[0] < -0.05) continue;
      await page.evaluate(({ pose, weather, banks, poles }) => {
        if (poles && pose.length > 2) window.ovalPose(...pose);
        else if (banks && pose.length === 5) window.bankPose(...pose);
        else if (weather) window.stormPose(...pose);
        else window.giantPose(...pose);
      }, { pose, weather, banks, poles });
      if (name === 'lightning') await page.evaluate(() => {
        // Freeze an event whose axis lies in the camera frustum.
        const { nav } = NMS._internals, p = window.testGiant;
        const eye = p.worldPositionToLocal(nav.pos);
        const dir = p.worldOffsetToLocal(new NMS._THREE.Vector3(0, 0, -1).applyQuaternion(nav.quat));
        const cell = p.environment.interior;
        for (let i = 0; i < 80; i++) {
          cell.delay = .001;
          cell.advance(.15, eye);
          if (cell.direction.dot(dir) > .91) return;
        }
        throw Error('No visible lightning in fixture');
      });
      if (name === 'dark') await page.evaluate(() => { window.testGiant.environment.interior.age = 2; });
      // The ring survey starts outside the medium at 4.65 radii.
      if (name === shots[shadows ? 1 : 0][0]) await waitForDisk();
      await page.waitForTimeout(descent || oblique ? 360 : 700);
      const sample = await page.evaluate(async duration => {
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
          if (t - t0 >= duration) break;
        }
        gaps.sort((a, b) => a - b);
        const p = window.testGiant;
        const { camera, nav } = NMS._internals;
        const w = NMS._internals.nodePipeline?.world;
        const v = p.volume;
        const variants = w?.materials?.get(v?.material)?.pipelines;
        return { immersion: p.air.immersion, sunlight: p.air.sunlight,
          volume: v && { visible: v.visible, weight: v.material.uniforms.uBlend.value,
            backing: p.mesh.visible, order: v.renderOrder, pipelines: variants &&
              Object.fromEntries([...variants].map(([key, e]) => [key.split('|')[0], !!e.pipeline])) },
          center: p.posUniv.clone().sub(nav.pos).sub(camera.position).applyQuaternion(camera.quaternion.clone().invert())
            .divideScalar(p.R).toArray(), fov: camera.fov,
          hours: NMS.time().hours, local: p.worldPositionToLocal(nav.pos).toArray(),
          camera: camera.quaternion.toArray(), sun: p.sunDirLocal.toArray(), frames: count() - first, p95: gaps[Math.floor(gaps.length * .95)], worst: gaps.at(-1), alt: nav.pos.distanceTo(p.posUniv) - p.R };
      }, descent || oblique ? 320 : 1000);
      if ((descent && (!sample.volume?.visible || (name !== 'disk' && sample.volume.weight !== 1))) ||
          (oblique && name.startsWith('slant') && (!sample.volume?.visible ||
            (pose[0] <= 1.5 && sample.volume.weight !== 1) || !sample.frames))) {
        throw Error('Volume lost on approach at ' + name);
      }
      console.log(name, JSON.stringify(sample));
      report.push({ name, pose, ...sample });
      await shot(name);
      if (shadows && !bare && ['planet', 'lit', 'unlit', 'projected', 'transit'].includes(name)) {
        const foreground = name === 'transit' && await page.screenshot();
        await page.evaluate(() => { window.testGiant.ring.mesh.visible = false; });
        await page.waitForTimeout(500);
        await shot(name + '-shadow');
        const shadow = await page.screenshot();
        if (foreground) {
          // A shallow view from outside the central opening is the
          // positive control. The near arc MUST cross the opaque disk.
          const arc = await ringLeak(foreground, shadow, sample);
          report.at(-1).foreground = arc;
          if (arc.below < 100) throw Error('Front arc lost in the cloud pass');
        }
        await page.evaluate(() => {
          window.testGiant.terrainMaterial.uniforms.uRingShadowEnabled.value = 0;
        });
        await page.waitForTimeout(500);
        await shot(name + '-clear');
        const { PNG } = await import('pngjs');
        const a = PNG.sync.read(shadow);
        const b = PNG.sync.read(await page.screenshot());
        report.at(-1).shadow = attenuation(a.data, b.data, a.width, a.height);
        console.log('Projected shadow', name, report.at(-1).shadow);
        await page.evaluate(() => {
          window.testGiant.terrainMaterial.uniforms.uRingShadowEnabled.value = 1;
          window.testGiant.ring.mesh.visible = true;
        });
      }
      if (oblique && !bare && name.startsWith('slant') && pose[0] < .11) {
        const on = await page.screenshot();
        // An occluded ring can still disable reconstruction of the banks
        // in front of it. Compare the actual FSR input on both sides.
        const checkMask = name === 'slant11' && actual === 'webgpu' &&
          await page.evaluate(() => !!NMS._internals.nodePipeline?.fsrEnabled);
        const captureMask = async () => {
          await page.evaluate(() => { NMS._internals.nodePipeline.fsrDebug = 'composition'; });
          await page.waitForTimeout(300);
          const mask = await page.screenshot();
          await page.evaluate(() => { NMS._internals.nodePipeline.fsrDebug = 'off'; });
          return mask;
        };
        const before = checkMask && await captureMask();
        await page.evaluate(() => { window.testGiant.ring.mesh.visible = false; });
        await page.waitForTimeout(300);
        await shot(name + '-clear');
        const off = await page.screenshot();
        const diff = await ringLeak(on, off, sample);
        report.at(-1).leak = diff;
        console.log('Ring differential', name, diff);
        if (checkMask) {
          const mask = await ringLeak(before, await captureMask(), sample);
          report.at(-1).mask = mask;
          console.log('FSR composition differential', mask);
          if (mask.below > 0) throw Error('Ring rejects history behind opaque cloud');
        }
        await page.evaluate(() => { window.testGiant.ring.mesh.visible = true; });
      }
      if (errors.length) throw Error(errors.join('\n'));
    }
  }
  if (flight) {
    const brake = args.includes('--brake');
    await page.evaluate(({ impact, brake, night, entry }) => {
      // Only the starting pose is placed. From here on use the game's
      // normal flight update, key bindings and body-relative frame.
      if (window.testStorm) window.stormPose(entry);
      else window.giantPose(brake ? 0.035 : 0.32, (night ? 1 : -1) * Math.PI / 2, impact, night ? -1 : 1);
    }, { impact, brake, night: args.includes('--night'), entry: descent ? 3.65 : .88 });
    await page.waitForTimeout(1000);
    if (args.includes('--cockpit') && !args.includes('--depths')) {
      await page.keyboard.press('KeyV');
      // Keep first-use cockpit assets out of the drive startup sample.
      await page.waitForTimeout(3000);
    }
    if (target >= 0) await shot('orbit');
    if (brake) {
      await page.keyboard.down('KeyW');
      await page.waitForTimeout(1600);
      await page.keyboard.up('KeyW');
    }
    if (args.includes('--queue')) await page.evaluate(cold => {
      // Separate JS encoding from elapsed time until submitted work
      // drains. The latter includes preceding renders and callback delay.
      const warp = NMS._internals.nodePipeline?.warp;
      if (!warp?.pass?.device) throw Error('Queue probe requires WebGPU');
      // Test-only control with identical rendering and camera timing.
      if (cold) warp.prepareDrive = null;
      const start = performance.now(), meter = window.gQueue = { draws: [], cold };
      const pass = warp.pass, render = warp.render.bind(warp);
      if (pass.prewarmAsync) {
        const prepare = pass.prewarmAsync.bind(pass);
        pass.prewarmAsync = async format => {
          meter.begin = performance.now() - start;
          await prepare(format);
          meter.ready = performance.now() - start;
        };
      }
      warp.render = (...params) => {
        if (meter.draws.length >= 4) return render(...params);
        const t = performance.now();
        const result = render(...params);
        const row = { ms: t - start, js: performance.now() - t };
        meter.draws.push(row);
        pass.device.queue.onSubmittedWorkDone().then(() => { row.drain = performance.now() - t; });
        return result;
      };
    }, args.includes('--cold-transit'));
    // A valid command buffer can still contain only a placeholder shader.
    // Count actual draws (not prewarm requests) throughout the fly-in.
    if (descent) await page.evaluate(() => {
      const w = NMS._internals.nodePipeline?.world;
      if (!w) return;
      const render = w.pipeline;
      const volume = window.giantDraws = { full: 0, preview: 0, missed: 0, firstWeight: null };
      w.pipeline = function (material, ...args) {
        const result = render.call(this, material, ...args);
        if (!args[10] && args[1] !== 'shadow' && material === window.testGiant.volume?.material) {
          volume.firstWeight ??= material.uniforms.uBlend.value;
          if (!result) volume.missed++;
          else {
            let full = false;
            for (const variant of args[0].pipelines.values()) full ||= variant.pipeline === result;
            if (full) volume.full++;
            else volume.preview++;
          }
        }
        return result;
      };
    });
    await page.keyboard.press('KeyG');
    await page.waitForFunction('NMS._internals.spaceCtl.cruise', null, { timeout: 5000 });
    await page.keyboard.down('ShiftLeft');
    console.log('G engaged', Math.round(await page.evaluate(() => performance.now())));
    // Optional main-thread trace. Keep the peaks and GC attribution only,
    // never write a large Chrome trace or enable tracing in ordinary runs.
    const cdp = args.includes('--trace') || args.includes('--gc') ? await page.context().newCDPSession(page) : null;
    const peaks = [];
    if (cdp) {
      cdp.on('Tracing.dataCollected', ({ value }) => {
        for (const e of value) {
          if (e.name === 'giant-flight-start' || e.dur >= 12000) {
            peaks.push([e.ts, e.dur, e.name, e.pid, e.tid, e.args?.usedHeapSizeBefore ?? e.args?.data?.url, e.args?.usedHeapSizeAfter ?? e.args?.data?.lineNumber]);
          }
        }
      });
      await cdp.send('Tracing.start', { categories: args.includes('--gc')
        ? 'blink.user_timing,v8,disabled-by-default-v8.gc' : 'blink.user_timing,devtools.timeline,v8,toplevel' });
    }
    const monitor = page.evaluate(async ({ brake, descent }) => {
      const p = window.testGiant;
      const { nav, spaceCtl: ctl, camera, nodePipeline } = NMS._internals;
      const T = NMS._THREE;
      const count = () => nodePipeline?.framePacer?.completed ?? NMS.frame();
      const tick = () => new Promise(resolve => requestAnimationFrame(resolve));
      const prev = p.worldPositionToLocal(nav.pos);
      const dir = p.worldOffsetToLocal(new T.Vector3(0, 0, -1).applyQuaternion(nav.quat));
      const fwd = dir.clone(), cur = prev.clone(), cam = camera.quaternion.clone();
      const t0 = await tick(), first = count(), gaps = [], path = [], stalls = [];
      performance.mark('giant-flight-start');
      let last = t0, prevCount = first, maxGap = 0, worstHeight = 0;
      let minR = Infinity, maxStep = 0, maxTurn = 0, maxSpeed = 0, maxDrift = 0;
      let switched = false, crossing = null, outbound = null;
      let entered = null, transitSeconds = null, previousSpeed = ctl.speed;
      const tasks = [];
      const observer = new PerformanceObserver(list => {
        for (const e of list.getEntries()) tasks.push([(e.startTime - t0) * .001, e.duration]);
      });
      observer.observe({ type: 'longtask' });
      const longFrames = [];
      let attribution = null;
      if (window.slowIdle && PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) {
        attribution = new PerformanceObserver(list => {
          for (const e of list.getEntries()) longFrames.push({
            dt: (e.startTime - t0) * .001, duration: e.duration, blocking: e.blockingDuration,
            scripts: e.scripts.filter(s => s.duration >= 8).map(s => ({
              ms: s.duration, caller: s.invoker, source: s.sourceURL, name: s.sourceFunctionName,
              offset: s.sourceCharPosition, layout: s.forcedStyleAndLayoutDuration, pause: s.pauseDuration,
            })),
          });
        });
        attribution.observe({ type: 'long-animation-frame' });
      }
      let peakUpload = 0;
      const warp = nodePipeline?.warp;
      const spool = window.slowIdle && warp ? { firstUse: null, maxGap: 0, at: null } : null;
      const pacer = nodePipeline?.framePacer;
      const cadence = spool && pacer ? [] : null;
      let maxRefresh = 0, lastTick = t0, maxPending = 0, issued = pacer?.submitted;
      let prevWall = performance.now(), lastCompletion = prevWall, maxCallbackGap = 0, maxCallbackAge = 0;
      const wallGaps = [];
      // Measure time spent inside the game's frame separately from time
      // waiting for the browser to deliver the next refresh or queue fence.
      let maxWork = 0, maxWait = 0, lastSchedule = 0, maxFenceWait = 0, maxFreeWait = 0;
      if (cadence) {
        const schedule = pacer.schedule;
        let begin = 0, blocked = false, client;
        const wrapped = ts => {
          begin = performance.now();
          const wait = begin - lastSchedule;
          maxWait = Math.max(maxWait, wait);
          if (blocked) maxFenceWait = Math.max(maxFenceWait, wait);
          else maxFreeWait = Math.max(maxFreeWait, wait);
          client(ts);
        };
        pacer.schedule = function (callback, idle) {
          client = callback;
          lastSchedule = performance.now();
          if (begin) maxWork = Math.max(maxWork, lastSchedule - begin);
          blocked = this.pending >= 2;
          schedule.call(this, wrapped, idle);
        };
      }
      for (;;) {
        const t = await tick(), dt = (t - t0) * 0.001;
        if (cadence) {
          const now = performance.now();
          maxCallbackGap = Math.max(maxCallbackGap, now - prevWall);
          maxCallbackAge = Math.max(maxCallbackAge, now - t);
          prevWall = now;
          maxRefresh = Math.max(maxRefresh, t - lastTick);
          maxPending = Math.max(maxPending, pacer.pending);
          lastTick = t;
        }
        p.worldPositionToLocal(nav.pos, cur);
        // The HUD may track a passing moon on a long descent. Attribute
        // frame gaps to the destination giant, in the same frame as the path.
        const distance = cur.length();
        const ratio = distance / p.R, altitude = distance - p.R;
        peakUpload = Math.max(peakUpload, nodePipeline?.world?.uploadBytes || 0);
        if (spool && dt < 4) {
          if (warp.enabled && spool.firstUse === null) spool.firstUse = dt;
          if (prevCount !== count() && t - last > spool.maxGap) {
            spool.maxGap = t - last;
            spool.at = dt;
          }
        }
        const along = cur.dot(dir) / p.R;
        const step = prev.distanceTo(cur);
        // One simulation tick advances at most 100 ms. Use the actual
        // velocity band, including the deep-space run in and out.
        if (step > Math.max(4000, .101 * Math.max(previousSpeed, ctl.speed))) {
          throw Error('Unexpected displacement ' + JSON.stringify({ step, previousSpeed, speed: ctl.speed, dt }));
        }
        previousSpeed = ctl.speed;
        if (ratio <= 1 && entered === null) entered = dt;
        if (ratio > 1 && entered !== null && transitSeconds === null) transitSeconds = dt - entered;
        maxStep = Math.max(step, maxStep);
        maxTurn = Math.max(cam.angleTo(camera.quaternion), maxTurn);
        maxSpeed = Math.max(ctl.speed, maxSpeed);
        minR = Math.min(minR, ratio);
        if (!brake) {
          fwd.set(0, 0, -1).applyQuaternion(nav.quat);
          maxDrift = Math.max(maxDrift, dir.angleTo(p.worldOffsetToLocal(fwd, fwd)));
        }
        if (!Number.isFinite(maxTurn + maxStep + maxDrift + ctl.speed + altitude + NMS.alt()) || NMS.state !== 'space') {
          throw Error('Invalid pose or loss of flight control at ' + dt);
        }
        prev.copy(cur);
        cam.copy(camera.quaternion);
        if (prevCount !== count()) {
          if (cadence) {
            const wallGap = prevWall - lastCompletion;
            wallGaps.push(wallGap);
            lastCompletion = prevWall;
            if (t - last >= 25 || wallGap >= 25) cadence.push({ dt, gap: t - last, wallGap, maxRefresh, maxPending,
              maxCallbackGap, maxCallbackAge, maxWork, maxWait, maxFenceWait, maxFreeWait,
              submitted: pacer.submitted - issued, completed: count() - prevCount, alt: altitude });
            maxCallbackGap = maxCallbackAge = maxWork = maxWait = maxFenceWait = maxFreeWait = 0;
            maxRefresh = maxPending = 0;
            issued = pacer.submitted;
          }
          if (t - last > 50) stalls.push([dt, t - last, altitude, along, nodePipeline?.world?.uploadBytes || 0]);
          if (t - last > maxGap) { maxGap = t - last; worstHeight = Math.round(altitude); }
          gaps.push(t - last);
          prevCount = count();
          last = t;
        }
        if (path.length <= dt * 4) path.push([dt, ratio, along, ctl.speed, ctl.cruise, p.air.layer,
          p.volume?.material.uniforms.uBlend.value ?? 0]);
        const v = window.testStorm;
        if (v && ((!crossing && p.air.cloudHeight < 0) || (brake && switched && !outbound && p.air.cloudHeight >= 0))) {
          // Angular separation in units of the instantaneous semi-minor axis.
          const error = cur.angleTo(v.axis) / (v.center.w * v.aspect);
          const hit = { error, hour: NMS.time().hours, id: p.air.storm, eye: p.air.eye };
          if (crossing) outbound = hit;
          else crossing = hit;
        }
        if (descent && ratio < .938) {
          if (!ctl.cruise || along > 0) throw Error('G stopped before reaching the deck');
          break;
        }
        if (ratio < 0.95) switched = true;
        if (switched && ratio > (brake ? (v ? 1.16 : 1.01) : 1.3)) {
          if (brake ? along > 0 : along < 0) throw Error('Wrong exit hemisphere');
          if (!ctl.cruise) throw Error('G dropped before exit');
          break;
        }
        if (t - last > 4000 || dt > 320) throw Error('Stalled ' + JSON.stringify(path.slice(-2)));
      }
      observer.disconnect();
      attribution?.disconnect();
      gaps.sort((a, b) => a - b);
      wallGaps.sort((a, b) => a - b);
      const wall = cadence ? {
        p95: wallGaps[Math.floor(wallGaps.length * .95)], p99: wallGaps[Math.floor(wallGaps.length * .99)],
        max: wallGaps.at(-1), over50: wallGaps.filter(ms => ms > 50).length,
      } : null;
      if (window.slowIdle) {
        const idle = window.slowIdle.filter(e => e[0] > t0);
        for (const e of idle) e[0] = (e[0] - t0) * .001;
        window.slowIdle = idle;
      }
      return { seconds: (last - t0) * 0.001, transitSeconds, frames: count() - first, samples: gaps.length, maxGap, worstHeight, wall,
        p50: gaps[Math.floor(gaps.length * .50)], p95: gaps[Math.floor(gaps.length * .95)], p99: gaps[Math.floor(gaps.length * .99)],
        over50: stalls.length, over100: gaps.filter(g => g > 100).length, minR, maxStep, maxTurn, maxDrift, maxSpeed, crossing, outbound, peakUpload, spool, tasks, path, stalls, cadence, longFrames };
    }, { brake, descent });
    if (target >= 0 && !descent) {
      for (const [name, ratio] of [['inbound', .39], ['handoff', .2], ['close', .09], ['entry', -.02]]) {
        await page.waitForFunction(h => NMS.alt() < window.testGiant.R * h, ratio, { timeout: 95000 });
        await shot(name);
      }
    }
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
        // Track the moving eye from below with small pointer corrections.
        const v = window.testStorm, p = window.testGiant;
        if (!v) return;
        const stick = spaceCtl.steerInput, rate = spaceCtl.angularVelocity;
        const clamp = x => Math.max(-.68, Math.min(.68, x));
        for (;;) {
          const direction = p.localPositionToWorld(v.axis.clone().multiplyScalar(p.R))
            .sub(nav.pos).normalize().applyQuaternion(nav.quat.clone().invert());
          const yaw = Math.atan2(direction.x, -direction.z);
          const pitch = Math.asin(direction.y);
          const x = clamp(yaw * 5 + .32 * rate.y), y = clamp(-pitch * 5 + .32 * rate.x);
          spaceCtl.captureSteering((x - stick.x) / .0034, (y - stick.y) / .0034, .0034);
          if (Math.hypot(yaw, pitch) < .003 && rate.length() < .009) break;
          if (performance.now() - t0 > 14000) throw Error('Could not reacquire storm');
          await new Promise(resolve => requestAnimationFrame(resolve));
        }
      });
      await page.waitForTimeout(1300);
      await page.keyboard.press('KeyG');
      await page.waitForFunction('NMS._internals.spaceCtl.cruise', null, { timeout: 4000 });
      console.log('Held, turned and restarted G', stopped);
    }
    if (args.includes('--allocations')) {
      // Sample after spool and the initial resource warm-up. Measure collected
      // objects as well as survivors, normalized by completed draws, not RAFs.
      await page.waitForTimeout(14000);
      const heap = await page.context().newCDPSession(page);
      await heap.send('HeapProfiler.enable');
      await heap.send('HeapProfiler.startSampling', { samplingInterval: 65536,
        includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
      const counter = () => page.evaluate(() => ({
        count: NMS._internals.nodePipeline.framePacer?.completed ?? NMS.frame(),
        ms: performance.now(), speed: NMS._internals.spaceCtl.speed, height: NMS.alt(),
      }));
      const begin = await counter();
      await page.waitForTimeout(12500);
      const end = await counter();
      const { profile } = await heap.send('HeapProfiler.stopSampling');
      await heap.detach();
      const sites = new Map(), frames = end.count - begin.count;
      if (!frames) throw Error('No completed frames during allocation sample');
      let bytes = 0;
      function visit({ selfSize, callFrame: f, children }) {
        if (selfSize) {
          const key = f.functionName + ' ' + f.url.split('/').pop() + ':' + (f.lineNumber + 1);
          sites.set(key, (sites.get(key) || 0) + selfSize);
          bytes += selfSize;
        }
        for (const child of children || []) visit(child);
      }
      visit(profile.head);
      const top = [...sites].sort((a, b) => b[1] - a[1]).slice(0, 60)
        .map(([site, size]) => [site, Math.round(size / frames)]);
      await writeFile(out + '/allocations.json', JSON.stringify({
        begin, end, frames, bytesPerFrame: Math.round(bytes / frames), top,
      }, null, 2));
    }
    if (args.includes('--hold')) {
      // Brake on approach using the same projected stop distance shown to
      // the pilot, hold in the central region, then leave under G again.
      await page.waitForFunction(() => {
        const { spaceCtl } = NMS._internals;
        return spaceCtl.fieldSpeed > 30000 && NMS.alt() + window.testGiant.R <= spaceCtl.stopDistance;
      }, null, { timeout: 125000 });
      await page.keyboard.press('KeyX');
      await page.waitForFunction('NMS._internals.spaceCtl.speed < 0.001', null, { timeout: 22000 });
      const stop = await page.evaluate(() => NMS.alt());
      await page.waitForTimeout(1400);
      if (Math.abs(await page.evaluate(() => NMS.alt()) - stop) > .1
          || Math.abs(stop + body.radius) > .003 * body.radius) throw Error('Failed to hold at centre');
      await page.evaluate(() => {
        if (document.getElementById('giant-course').hidden || !document.getElementById('flight-drive').hidden) {
          throw Error('Missing centre guidance or false ETA');
        }
      });
      console.log('Centre hold (m)', stop + body.radius);
      await shot('hold');
      await page.keyboard.press('KeyG');
      await page.waitForFunction('NMS._internals.spaceCtl.cruise', null, { timeout: 4000 });
    }
    if (!brake && args.includes('--proof')) {
      // Opt in, since taking a screenshot can distort frame timings.
      // A grazing chord may never reach 7% depth.
      await page.waitForFunction(depth => NMS.alt() < -window.testGiant.R * depth
        && document.getElementById('flight-drive').textContent.includes('预计出云'),
      Math.min(.07, (1 - impact) * .75), { timeout: 80000 });
      await shot('eta');
    }
    const result = await monitor;
    await page.keyboard.up('ShiftLeft');
    if (descent) result.draws = await page.evaluate(() => window.giantDraws);
    if (cdp) {
      const done = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve));
      await cdp.send('Tracing.end');
      await done;
      const mark = peaks.find(e => e[2] === 'giant-flight-start');
      if (!mark) throw Error('Missing trace time origin');
      const trace = peaks.filter(e => e[3] === mark[3] && e[4] === mark[4])
        .map(([ts, dur, name, , , start, end]) => [(ts - mark[0]) / 1e6, dur / 1000, name, start, end]);
      await writeFile(out + '/trace.json', JSON.stringify(trace, null, 2));
    }
    if (args.includes('--diagnose')) {
      await writeFile(out + '/idle.json', JSON.stringify(await page.evaluate(() => window.slowIdle), null, 2));
    }
    if (args.includes('--queue')) result.queue = await page.evaluate(() => window.gQueue);
    const { path, stalls, cadence, longFrames, ...metrics } = result;
    console.log(JSON.stringify(metrics));
    report.push(result);
    await shot(descent ? 'inside' : 'emerged');
    if (descent) {
      if (result.draws && (!result.draws.full || result.draws.firstWeight > .01
          || result.draws.preview || result.draws.missed)) {
        throw Error('Discontinuous volume ' + JSON.stringify(result.draws));
      }
      if (!result.crossing || result.crossing.id !== body.storm || result.minR >= .94 || result.maxDrift > .01) {
        throw Error('Missed inbound storm ' + JSON.stringify(result.crossing));
      }
    } else if (target >= 0) {
      const hits = brake ? [result.crossing, result.outbound] : [result.crossing];
      if (!hits.every(hit => hit && hit.id === body.storm && hit.error < .05 && hit.eye > .65)) {
        throw Error('Storm registration failed ' + JSON.stringify(hits));
      }
    }
    if (result.maxTurn > 0.25 || result.maxSpeed < 20000 || (!descent && !result.transitSeconds)
        || (!brake && !descent && (Math.abs(result.minR - impact) > .003 || result.maxDrift > .01))) {
      throw Error('Unexpected motion discontinuity');
    }
  }
  if (errors.length) throw Error(errors.join('\n'));
  const version = await page.evaluate(() => NMS.version);
  await writeFile(out + '/report.json', JSON.stringify({ actual, version, viewport, parameters: Object.fromEntries(params),
    args, body, readyAt, report }, null, 2));
  if (oblique && !bare && !bench) {
    if (report.filter(r => r.leak).length !== obliqueShots.filter(
      ([name, h]) => name.startsWith('slant') && h < .11).length) throw Error('Incomplete limb sweep');
    if (!report.some(r => r.leak?.above > 1000)) throw Error('Ring missing above the limb');
    if (report.some(r => r.leak?.below > 0)) throw Error('Ring leaks through the deep atmosphere');
  }
  if (shadows && !bare && !ice) {
    const m = report.find(r => r.name === 'projected')?.shadow;
    if (!m || m.affected < 50 || m.peak < 13) throw Error('Missing projected shadow');
    if (m.min < .63) throw Error('Shadow crushed the cloud highlights');
  }
} finally {
  if (errors.length) console.log(errors);
  await page.context().close();
  await browser.close();
  server.close();
}

function attenuation(a, b, width, height) {
  // Compare small areas to tolerate temporal dither. Measure changes
  // only on well lit tiles so empty sky cannot masquerade as an umbra.
  let affected = 0, min = 1, total = 0, peak = 0;
  const n = 16;
  for (let j = 0; j + n <= height; j += n) for (let i = 0; i + n <= width; i += n) {
    let light = 0, shadow = 0;
    for (let y = j; y < j + n; y++) for (let x = i; x < i + n; x++) {
      const k = 4 * (y * width + x);
      shadow += a[k] + a[k + 1] + a[k + 2];
      light += b[k] + b[k + 1] + b[k + 2];
    }
    if (light < n * n * 3 * 96) continue;
    const loss = (light - shadow) / (n * n * 3);
    if (loss > 10) affected++;
    min = Math.min(min, shadow / light);
    peak = Math.max(peak, loss);
    total++;
  }
  return { affected, total, peak, min };
}

// The camera lies inside the central ring opening in these poses. A
// ray that passes through the datum must not see the ring behind it.
// Allow two pixels at the silhouette and a small postprocess tolerance.
async function ringLeak(on, off, { center: [x, y, z], fov }) {
  const { PNG } = await import('pngjs');
  const { data: a, width, height } = PNG.sync.read(on);
  const { data: b } = PNG.sync.read(off);
  const slope = 2 * Math.tan(fov * Math.PI / 360) / height;
  const r2 = x * x + y * y + z * z;
  // Accumulate signed luminance over small tiles. Subpixel jitter at
  // a cloud edge changes individual samples in both directions. Light
  // through a missing column changes a whole neighbourhood together.
  const columns = Math.ceil(width / 8);
  const energy = new Float32Array(columns * Math.ceil(height / 8));
  let below = 0, above = 0;
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    const k = 4 * (j * width + i);
    const delta = (a[k] - b[k] + a[k + 1] - b[k + 1] + a[k + 2] - b[k + 2]) / 3;
    const u = (i + .5 - width / 2) * slope, v = (height / 2 - j - .5) * slope;
    const dot = Math.max(0, u * x + v * y - z);
    const impact = Math.sqrt(Math.max(0, r2 - dot * dot / (1 + u * u + v * v)));
    if (impact < 1 - 2 * slope) energy[(j >> 3) * columns + (i >> 3)] += delta;
    if (impact > 1.01 && Math.abs(delta) >= 12) above++;
  }
  for (const sum of energy) if (Math.abs(sum) > 64 * 8) below++;
  return { below, above };
}
