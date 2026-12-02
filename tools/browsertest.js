// Fast browser smoke: one server + one Chromium + one boot, then the core
// assertions most likely to break in a large change (shader/runtime errors,
// galaxy+planet generation, render pipeline, flight input, pause UI).
//
//   npm run test:smoke
//
// This is NOT a replacement for the focused browser suites (gameplaytest,
// seamtest, touchtest, astroplaytest, starmaptest, pointerlocktest, rifttest).
// Those remain the full verification layer; test:smoke is the daily
// post-change check that runs in well under a minute once booted.

import { launchTestBrowser, openTestGame } from './test-renderer.js';
import { PNG } from 'pngjs';
import { startServer } from './server.js';

const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
const shaderErrors = [];
page.on('pageerror', (error) => errors.push(String(error)));
page.on('console', (message) => {
  const text = message.text();
  if (message.type() === 'error') errors.push(text);
  if (/WebGLProgram|shader error|INVALID_OPERATION/i.test(text)) shaderErrors.push(text);
});

let failures = 0;
const check = (ok, label) => {
  console.log(`${ok ? '✓' : '✗'} ${label}`);
  if (!ok) failures++;
};

try {
  const bootStart = Date.now();
  await openTestGame(page, `http://127.0.0.1:${port}/?nohero=1&quality=low&post=0&farflora=0&buildms=25`);
  console.log(`boot in ${((Date.now() - bootStart) / 1000).toFixed(1)}s`);

  // 1. No runtime or shader errors during boot — catches the bulk of large
  //    changes (broken modules, bad shader edits, copy/blit regressions).
  check(errors.length === 0, `no pageerror during boot${errors.length ? `: ${errors[0].split('\n')[0]}` : ''}`);
  check(shaderErrors.length === 0, `no shader errors during boot${shaderErrors.length ? `: ${shaderErrors[0].split('\n')[0]}` : ''}`);

  // 2. Galaxy + system + planet generation survived.
  const system = await page.evaluate('NMS.system()');
  check(/[\u3400-\u9fff].*星系$/.test(system.name), `system name generated (${system.name})`);
  check(system.stars.length >= 1 && system.bodies.length >= 1,
    `system has stars (${system.stars.length}) and bodies (${system.bodies.length})`);
  const planets = await page.evaluate('NMS.planets()');
  check(planets.length >= 1, `${planets.length} planets generated`);

  // 3. Render pipeline produces non-empty pixels — catches black-screen
  //    regressions (shader/copy/depth/occlusion) that boot without throwing.
  await page.waitForTimeout(500);
  const png = PNG.sync.read(await page.screenshot());
  let sumSq = 0;
  let samples = 0;
  for (let i = 0; i < png.data.length; i += 4 * 97) {
    const luma = png.data[i] * 0.3 + png.data[i + 1] * 0.59 + png.data[i + 2] * 0.11;
    sumSq += luma * luma;
    samples++;
  }
  const rms = Math.sqrt(sumSq / samples);
  check(rms > 5, `canvas renders non-empty content (luma RMS ${rms.toFixed(1)})`);

  // 4. Pointer lock + camera input — the flight input pipeline. mouse.click
  //    dispatches a trusted CDP event directly, bypassing Playwright's
  //    actionability wait (which stalls when a boot overlay or active canvas
  //    redraw keeps the element from settling). Do NOT pass nolock=1 in the
  //    boot URL: that sets window.NMS_NOLOCK and disables pointer lock entirely.
  await page.mouse.click(640, 360);
  await page.waitForFunction(
    () => document.pointerLockElement === document.querySelector('#app canvas'),
    null,
    { timeout: 10000 },
  );
  const quatBefore = await page.evaluate('NMS._internals.nav.quat.toArray()');
  // Rigid previous/current projections feed TemporalAA reprojection, which
  // only the WebGL pipeline records (TAA is rebuilt on WebGPU in a later step).
  const rigidHistory = await page.evaluate(() => !NMS._internals.renderer.isWebGPURenderer);
  if (rigidHistory) await page.evaluate(() => {
    const pipeline = NMS._pipeline, frame = pipeline.frameState;
    const { camera, ship } = NMS._internals;
    const T = NMS._THREE, point = new T.Vector3(.4, -.2, .7);
    const current = new T.Matrix4(), previous = new T.Matrix4();
    const pass = pipeline.foregroundPass, render = pass.render;
    const result = window.__rigidSmoke = { samples: 0, error: 0, movement: 0 };
    let last;
    pass.render = function (...args) {
      if (ship.foregroundOnly && frame.rigidProjection(ship.group, current, previous)) {
        const expected = ship.group.localToWorld(point.clone()).project(camera);
        const observed = point.clone().applyMatrix4(current);
        result.samples++;
        result.error = Math.max(result.error, expected.distanceTo(observed));
        if (last?.sequence === frame.sequence - 1)
          result.error = Math.max(result.error, last.point.distanceTo(point.clone().applyMatrix4(previous)));
        result.movement = Math.max(result.movement, observed.distanceTo(point.clone().applyMatrix4(previous)));
        last = { sequence: frame.sequence, point: expected };
      }
      return render.apply(this, args);
    };
    NMS.shipViewDebug.setViewMode('chase');
  });
  if (!rigidHistory) await page.evaluate(() => NMS.shipViewDebug.setViewMode('chase'));
  await page.mouse.move(780, 420);
  await page.waitForTimeout(100);
  const quatAfter = await page.evaluate('NMS._internals.nav.quat.toArray()');
  const cameraMoved = quatAfter.some((value, index) => Math.abs(value - quatBefore[index]) > 1e-5);
  check(cameraMoved, 'pointer lock relays mouse motion to camera');
  if (rigidHistory) {
    await page.waitForFunction(() => window.__rigidSmoke.samples >= 3 && window.__rigidSmoke.movement > 1e-5,
      null, { timeout: 10000 });
    const rigid = await page.evaluate(() => window.__rigidSmoke);
    check(rigid.error < 1e-10, `foreground ship preserves actual current and previous local-to-screen projections (${JSON.stringify(rigid)})`);
  } else console.log('- rigid TAA history: WebGL pipeline only (skipped on WebGPU)');

  // 5. Escape opens the pause surface — the UI pipeline.
  await page.keyboard.press('Escape');
  const pauseVisible = await page.evaluate(
    () => !document.getElementById('pause-overlay').classList.contains('hidden'),
  );
  check(pauseVisible, 'Escape opens the pause surface');
} finally {
  await browser.close();
  server.close();
}

if (failures) {
  console.error(`\nFAIL: ${failures} smoke check(s) failed`);
  process.exit(1);
}
console.log('\nPASS: browser smoke');
