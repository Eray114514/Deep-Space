// Browser end-to-end test for Photo Mode (space, surface, cockpit, capture, pointer lock).
//   npm run test:photo
//   TEST_RENDERER=webgl npm run test:photo

import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { launchTestBrowser, openTestGame, testRenderer } from './test-renderer.js';
import { startServer } from './server.js';

const OUT = 'test-results/photo-mode';
await mkdir(OUT, { recursive: true });
const tag = testRenderer === 'webgl' ? 'webgl-' : '';

const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
const shaderErrors = [];
page.on('pageerror', (error) => errors.push(String(error)));
page.on('console', (message) => {
  const text = message.text();
  if (message.type() === 'error') errors.push(text);
  if (/WebGLProgram|shader error|INVALID_OPERATION|WGSL|tint/i.test(text) && message.type() === 'error') {
    shaderErrors.push(text);
  }
});

let failures = 0;
const check = (ok, label) => {
  console.log(`${ok ? '✓' : '✗'} ${label}`);
  if (!ok) failures++;
};

try {
  await openTestGame(page, `http://127.0.0.1:${port}/?nohero=1&nolock=1&buildms=25`);
  await page.waitForTimeout(800);

  // ---- Scenario A: Space ----------------------------------------------------
  const vignetteBefore = await page.evaluate(() => NMS._pipeline.grade?.uniforms?.uVignette?.value ?? null);
  const openedA = await page.evaluate(() => NMS.photo.open());
  check(openedA === true, 'Scene A: photo mode opens in space');
  await page.waitForTimeout(250);

  const stateA0 = await page.evaluate(() => ({
    photo: NMS.photo.state(),
    bodyPhotoClass: document.body.classList.contains('photo-mode'),
    hudVisibility: getComputedStyle(document.getElementById('ship-hud-stage')).visibility,
  }));
  check(stateA0.photo.active, 'Scene A: photo state is active');
  check(stateA0.bodyPhotoClass, 'Scene A: body has photo-mode class');
  check(stateA0.hudVisibility === 'hidden', `Scene A: #ship-hud-stage hidden (${stateA0.hudVisibility})`);

  // The quality switch is local to this visit, even when exiting during
  // a transition. A WebGL visit offers no unsupported GPU action.
  const button = page.locator('#photo-mode .pm-quality');
  const base = await page.evaluate(() => {
    const { quality, dpr, rendererBackend } = NMS.stats();
    return { quality, dpr, rendererBackend, saved: localStorage.getItem('deep-space.graphics.v1') };
  });
  check(await button.getAttribute('aria-pressed') === 'false', 'Preview is off on entry');
  if (base.rendererBackend === 'webgpu') {
    await button.click();
    check(await button.getAttribute('aria-pressed') === 'true', 'Preview switch responds');
    const capture = await page.evaluate(() => NMS.photo.capture({ clean: true }));
    const preview = await page.evaluate(() => NMS.photo.state().preview);
    check(preview?.ready && preview.frames >= 16 && capture.meanLuma > 0.02, 'Shutter waited for stable preview');
    const restored = await page.evaluate(() => {
      NMS.photo.close();
      const { quality, dpr } = NMS.stats();
      return { quality, dpr, saved: localStorage.getItem('deep-space.graphics.v1') };
    });
    check(restored.quality === base.quality && restored.dpr === base.dpr && restored.saved === base.saved,
      'Exit restores effective profile and DPR without saving the preview');
    await page.evaluate(() => {
      NMS.photo.open();
      document.querySelector('.pm-quality').click();
      NMS.photo.close();
      NMS.photo.open();
    });
    await page.waitForTimeout(150);
    check(await button.getAttribute('aria-pressed') === 'false' && await page.evaluate(() => !NMS.photo.state().preview),
      'A cancelled preview cannot re-enter after a late import');
  } else {
    check(await button.isDisabled(), 'WebGL preview disabled');
  }

  // Fly forward + boost for 3s and verify radius clamp
  await page.evaluate(() => NMS.photo.input({ forward: 1, boost: true }));
  await page.waitForTimeout(3000);
  await page.evaluate(() => NMS.photo.input({ forward: 0, boost: false }));
  const afterFly = await page.evaluate(() => NMS.photo.state());
  check(
    afterFly.distance > 10 && afterFly.distance <= afterFly.radius + 0.01,
    `Scene A: bounded distance ${afterFly.distance.toFixed(2)} / ${afterFly.radius} m`,
  );

  // Reset camera, apply Cinema preset + 2.39:1 aspect + thirds grid
  await page.evaluate(() => {
    NMS.photo.close();
  });
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    NMS.photo.open();
    NMS.photo.set({ preset: 'cinema', aspect: '2.39:1', grid: 'thirds' });
  });
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(OUT, `${tag}01-space-cinema-ui.png`) });

  // Capture PNG via real grade pipeline & readback
  const cap = await page.evaluate(() => NMS.photo.capture({ download: false }));
  const capAspect = cap.width / Math.max(1, cap.height);
  check(Math.abs(capAspect - 2.39) < 0.015, `Scene A: capture aspect ${capAspect.toFixed(3)} (${cap.width}x${cap.height})`);
  check(cap.size > 50 * 1024, `Scene A: capture size ${(cap.size / 1024).toFixed(1)} KB > 50 KB`);
  check(cap.meanLuma > 0.02, `Scene A: capture non-black meanLuma ${cap.meanLuma.toFixed(4)}`);

  // Hide UI screenshot (wait past shutter flash fade so image shows true cinema grade)
  await page.waitForTimeout(550);
  await page.evaluate(() => NMS.photo.toggleUi(true));
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(OUT, `${tag}02-space-ui-hidden.png`) });

  // Also inspect Color tab & presets swatch grid
  await page.evaluate(() => {
    NMS.photo.toggleUi(false);
    document.querySelector('#photo-mode .pm-tab[data-tab="color"]')?.click();
  });
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(OUT, `${tag}06-color-tab-presets.png`) });

  // Close and verify cleanup + grade restore
  await page.evaluate(() => NMS.photo.close());
  await page.waitForTimeout(250);
  const afterCloseA = await page.evaluate(() => ({
    active: NMS.photo.state().active,
    bodyPhotoClass: document.body.classList.contains('photo-mode'),
    vignette: NMS._pipeline.grade?.uniforms?.uVignette?.value ?? null,
  }));
  check(!afterCloseA.active && !afterCloseA.bodyPhotoClass, 'Scene A: photo mode exits cleanly');
  if (vignetteBefore != null && afterCloseA.vignette != null) {
    check(
      Math.abs(afterCloseA.vignette - vignetteBefore) < 1e-5,
      `Scene A: vignette restored (${afterCloseA.vignette} === ${vignetteBefore})`,
    );
  }

  // ---- Scenario B: Surface Walk & Time-of-Day -------------------------------
  const landed = await page.evaluate(() => NMS.land(0, 0, 'meadow'));
  check(landed === true, 'Scene B: landed on planet 0 meadow');
  await page.waitForTimeout(1800);

  const hoursBefore = await page.evaluate(() => {
    const h = NMS.time().hours;
    NMS.photo.open();
    NMS.photo.input({ forward: -1, up: 0.35 });
    return h;
  });
  await page.waitForTimeout(750);
  await page.evaluate(() => {
    NMS.photo.input({ forward: 0, up: 0 });
    NMS.photo.look(0, 40);
  });
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(OUT, `${tag}03-surface-walk-open.png`) });

  // Shift local solar time by +0.25 day
  await page.evaluate(() => NMS.photo.set({ time: 0.25 }));
  await page.waitForTimeout(550);
  const hoursShifted = await page.evaluate(() => NMS.time().hours);
  check(Math.abs(hoursShifted - hoursBefore) > 0.5, `Scene B: time shifted (${hoursBefore.toFixed(2)} -> ${hoursShifted.toFixed(2)})`);
  await page.screenshot({ path: join(OUT, `${tag}04-surface-walk-time-shift.png`) });

  const hoursAfter = await page.evaluate(() => {
    NMS.photo.close();
    return NMS.time().hours;
  });
  await page.waitForTimeout(200);
  check(
    Math.abs(hoursAfter - hoursBefore) < 1e-4,
    `Scene B: time restored after close (${hoursAfter.toFixed(4)} === ${hoursBefore.toFixed(4)})`,
  );

  // Verify real parked shipwalk state: nav.pos <-> ship.parkedPosUniv invariance on time shift
  const boarding = await page.evaluate(() => {
    const { ship, nav } = NMS._internals;
    return { state: NMS.state, paused: NMS.paused, away: ship.parkedPosUniv?.distanceTo(nav.pos), taken: NMS.board() };
  });
  check(boarding.taken, `Scene B: whoever put the camera away can go aboard ${JSON.stringify(boarding)}`);
  const asked = Date.now();
  await page.waitForFunction(() => NMS.state === 'shipwalk', null, { timeout: 30000 });
  console.log(`aboard after ${((Date.now() - asked) / 1000).toFixed(1)} s`);
  await page.waitForTimeout(250);
  const shipwalkDrift = await page.evaluate(async () => {
    const { ship, nav } = NMS._internals;
    if (!ship.parkedPosUniv || !ship.parkedPlanet) return null;
    const distBefore = nav.pos.distanceTo(ship.parkedPosUniv);
    NMS.photo.open();
    NMS.photo.set({ time: 0.2 });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const distAfter = nav.pos.distanceTo(ship.parkedPosUniv);
    NMS.photo.close();
    return Math.abs(distAfter - distBefore);
  });
  if (shipwalkDrift != null) {
    check(shipwalkDrift < 0.05, `Scene B: shipwalk parked ship-to-player distance preserved on time shift (drift ${shipwalkDrift.toFixed(4)} m)`);
  }

  // ---- Scenario C: Space Cockpit Flying Outward 25m -------------------------
  await page.evaluate(() => {
    NMS.teleport(0, 0.35);
    NMS.shipViewDebug.setViewMode('cockpit');
  });
  await page.waitForTimeout(900);
  await page.evaluate(() => {
    NMS.photo.open();
    NMS.photo.input({ forward: -1, up: 0.25, boost: true });
  });
  await page.waitForFunction(() => NMS.photo.state().distance >= 15, null, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    NMS.photo.input({ forward: 0, up: 0, boost: false });
    NMS.photo.look(0, 35);
  });
  await page.waitForTimeout(350);
  const stateC = await page.evaluate(() => NMS.photo.state());
  check(stateC.distance >= 15, `Scene C: cockpit photo camera moved outward (${stateC.distance.toFixed(1)} m)`);
  await page.screenshot({ path: join(OUT, `${tag}05-space-cockpit-outside.png`) });
  await page.evaluate(() => NMS.photo.close());
  await page.waitForTimeout(200);

  // ---- Scenario D: Real pointer-lock P -> Esc recovery (no nolock) ----------
  await page.evaluate(() => {
    window.NMS_NOLOCK = false;
    NMS.shipViewDebug.setViewMode('chase');
  });
  await page.mouse.click(640, 360);
  await page.waitForFunction(
    () => document.pointerLockElement === document.querySelector('#app canvas'),
    null,
    { timeout: 10000 },
  );
  await page.keyboard.press('KeyP');
  await page.waitForTimeout(250);
  const stateD1 = await page.evaluate(() => ({
    active: NMS.photo.state().active,
    paused: NMS.stats().paused,
    locked: Boolean(document.pointerLockElement),
  }));
  check(stateD1.active && stateD1.paused && !stateD1.locked, `Scene D: KeyP opened photo mode and released pointer lock (${JSON.stringify(stateD1)})`);

  await page.keyboard.press('Escape');
  // (the browser takes its time over giving the pointer back, the more so on a busy machine)
  await page.waitForFunction(() => !NMS.photo.state().active && (!NMS.stats().paused || !document.getElementById('pause-overlay').classList.contains('hidden')), null, { timeout: 8000 }).catch(() => {});
  const stateD2 = await page.evaluate(() => ({
    active: NMS.photo.state().active,
    paused: NMS.stats().paused,
    pauseVisible: !document.getElementById('pause-overlay').classList.contains('hidden'),
  }));
  check(
    !stateD2.active && (!stateD2.paused || stateD2.pauseVisible),
    `Scene D: Esc exited cleanly without hidden-pause deadlock (${JSON.stringify(stateD2)})`,
  );

  check(errors.length === 0, `no page/console errors (${errors.length ? errors[0] : '0'})`);
  check(shaderErrors.length === 0, `no shader errors (${shaderErrors.length ? shaderErrors[0] : '0'})`);
} finally {
  await browser.close();
  server.close();
}

if (failures > 0) {
  console.error(`\nphotomodetest: ${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nphotomodetest: ALL PASSED');
