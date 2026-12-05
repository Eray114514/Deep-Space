// Deterministic browser regression for mouse-wheel optical FOV zoom (first-person
// cockpit flight, landed cockpit, interior shipwalk, surface walk) and chase
// distance zoom, verifying wheel never drives ship speed and reset paths work cleanly.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchTestBrowser, openTestGame } from './test-renderer.js';
import { startServer } from './server.js';

const saveShots = process.argv.includes('--shots');
const shotDir = path.resolve('test-results/view-zoom');
if (saveShots) fs.mkdirSync(shotDir, { recursive: true });

const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => { errors.push(String(e)); console.error('[pageerror]', e); });
page.on('console', (m) => {
  if (m.type() === 'error') { errors.push(m.text()); console.error('[console.error]', m.text().slice(0, 400)); }
});

let failures = 0;
const check = (ok, label) => {
  console.log(`${ok ? '✓' : '✗'} ${label}`);
  if (!ok) failures++;
};

const waitFrames = (n = 3) => page.evaluate((count) => new Promise((resolve) => {
  let left = count;
  const step = () => {
    if (--left <= 0) resolve();
    else requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}), n);

const readState = () => page.evaluate(() => {
  const { nav, camera, spaceCtl, shipView } = window.NMS._internals;
  const indicator = document.getElementById('zoom-indicator');
  return {
    state: window.NMS.state,
    fov: +camera.fov.toFixed(2),
    speed: +nav.vel.length().toFixed(3),
    wheelImpulse: spaceCtl.wheelImpulse,
    view: window.NMS.shipViewState(),
    lookScale: +shipView.fpLookScale().toFixed(3),
    indicatorHidden: indicator?.classList.contains('hidden') ?? true,
    indicatorText: indicator?.textContent?.trim() || '',
    crosshairHidden: document.getElementById('crosshair')?.classList.contains('hidden') ?? false,
    weaponIndex: window.NMS.surfaceWeaponState().index,
  };
});

try {
  await openTestGame(page, `http://127.0.0.1:${port}/?renderer=webgl&nohero=1&quality=low&post=0&farflora=0&buildms=25`);

  await page.evaluate(() => {
    window.NMS.teleport(0, 1.8);
    window.NMS.shipViewDebug.setViewMode('cockpit');
    const { nav, spaceCtl, shipView } = window.NMS._internals;
    spaceCtl.clearTransientInput();
    shipView.clearFreeLook({ resetAngles: true, resetZoom: true });
    nav.vel.set(0, 0, 0);
  });
  await waitFrames(6);

  // Acquire Pointer Lock on canvas
  await page.mouse.click(640, 360);
  await page.waitForFunction(
    () => document.pointerLockElement === document.querySelector('#app canvas'),
    null,
    { timeout: 10000 },
  );
  await page.evaluate(() => {
    window.NMS._internals.nav.vel.set(0, 0, 0);
    window.NMS._internals.spaceCtl.clearTransientInput();
    window.NMS._internals.shipView.clearFreeLook({ resetAngles: true, resetZoom: true });
  });
  await page.waitForTimeout(350);
  await waitFrames(4);

  // 1. Cockpit flight: wheel-up magnifies optical FOV without changing ship speed
  const cockpitNormal = await readState();
  if (saveShots) await page.screenshot({ path: path.join(shotDir, '1-cockpit-normal.png') });
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -120);
  await page.waitForTimeout(420);
  await waitFrames(4);
  const cockpitZoomed = await readState();
  if (saveShots) await page.screenshot({ path: path.join(shotDir, '2-cockpit-zoomed.png') });

  check(cockpitZoomed.wheelImpulse === 0 && cockpitZoomed.speed < 1e-2,
    `cockpit wheel never drives ship speed (speed=${cockpitZoomed.speed}, wheelImpulse=${cockpitZoomed.wheelImpulse})`);
  check(cockpitZoomed.view.fpZoom > 2.4 && cockpitZoomed.fov < 34 && cockpitZoomed.fov < cockpitNormal.fov - 28,
    `cockpit wheel-up narrows FOV (${cockpitNormal.fov}° -> ${cockpitZoomed.fov}°, zoom=${cockpitZoomed.view.fpZoom}x)`);
  check(cockpitZoomed.lookScale < 0.45,
    `cockpit look sensitivity scales down while zoomed (${cockpitZoomed.lookScale})`);
  check(!cockpitZoomed.indicatorHidden && cockpitZoomed.indicatorText.includes('×'),
    `zoom HUD indicator shows while zoomed ("${cockpitZoomed.indicatorText}")`);

  // Cockpit MMB quick click resets zoom cleanly to normal view
  await page.mouse.click(640, 360, { button: 'middle' });
  await page.waitForTimeout(450);
  await waitFrames(4);
  const cockpitReset = await readState();
  check(Math.abs(cockpitReset.view.fpZoom - 1) < 0.03
    && Math.abs(cockpitReset.fov - cockpitNormal.fov) < 1.2
    && cockpitReset.indicatorHidden,
  `cockpit MMB click resets back to normal view (${cockpitReset.fov}°, zoom=${cockpitReset.view.fpZoom}x)`);

  // 2. Third-person chase (without holding Z): wheel adjusts chase distance, never speed, keeps crosshair
  await page.keyboard.press('KeyV');
  await page.waitForFunction(() => window.NMS.shipViewState().viewMode === 'chase', null, { timeout: 10000 });
  await page.evaluate(() => {
    window.NMS._internals.nav.vel.set(0, 0, 0);
    window.NMS._internals.spaceCtl.clearTransientInput();
  });
  await waitFrames(4);
  await page.mouse.wheel(0, 220);
  await page.mouse.wheel(0, 220);
  await page.waitForTimeout(300);
  await waitFrames(3);
  const chaseFar = await readState();
  check(chaseFar.speed < 1e-2 && chaseFar.wheelImpulse === 0 && chaseFar.view.chaseZoom > 1.35 && !chaseFar.crosshairHidden,
    `chase normal flight wheel adjusts distance without speed or hiding crosshair (zoom=${chaseFar.view.chaseZoom}x)`);
  await page.mouse.click(640, 360, { button: 'middle' });
  await page.waitForTimeout(320);
  await waitFrames(3);
  const chaseReset = await readState();
  check(Math.abs(chaseReset.view.chaseZoom - 1) < 0.03 && chaseReset.indicatorHidden,
    `chase MMB click resets chaseZoom to 1.0x (${chaseReset.view.chaseZoom}x)`);

  // 3. Ship interior walk (shipwalk): wheel zooms in for close inspection, scales look, resets via wheel-down & MMB
  await page.keyboard.press('KeyV');
  await page.waitForFunction(() => window.NMS.shipViewState().viewMode === 'cockpit', null, { timeout: 10000 });
  await page.keyboard.press('KeyF');
  await page.waitForFunction(() => window.NMS.state === 'shipwalk' && window.NMS.shipViewState().seatT >= 1, null, { timeout: 10000 });
  await page.waitForTimeout(350);
  await waitFrames(4);

  const cabinNormal = await readState();
  if (saveShots) await page.screenshot({ path: path.join(shotDir, '3-shipwalk-normal.png') });
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -120);
  await page.waitForTimeout(420);
  await waitFrames(4);
  const cabinZoomed = await readState();
  if (saveShots) await page.screenshot({ path: path.join(shotDir, '4-shipwalk-zoomed.png') });

  check(cabinZoomed.state === 'shipwalk' && cabinZoomed.view.fpZoom > 2.4 && cabinZoomed.fov < 36,
    `shipwalk wheel-up magnifies interior view (${cabinNormal.fov}° -> ${cabinZoomed.fov}°, zoom=${cabinZoomed.view.fpZoom}x)`);

  // Scrolling down returns cleanly to exact 1.0x floor (never overshoots wider than normal)
  for (let i = 0; i < 10; i++) await page.mouse.wheel(0, 140);
  await page.waitForTimeout(420);
  await waitFrames(4);
  const cabinFloor = await readState();
  check(cabinFloor.view.fpZoom === 1 && Math.abs(cabinFloor.fov - cabinNormal.fov) < 1.2,
    `shipwalk wheel-down stops cleanly at 1.0x floor (${cabinFloor.fov}°, zoom=${cabinFloor.view.fpZoom}x)`);

  // Zoom in again and verify MMB click + Backspace both reset cleanly
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -120);
  await page.waitForTimeout(350);
  await page.mouse.click(640, 360, { button: 'middle' });
  await page.waitForTimeout(420);
  await waitFrames(4);
  const cabinMmbReset = await readState();
  check(Math.abs(cabinMmbReset.view.fpZoom - 1) < 0.03 && cabinMmbReset.indicatorHidden,
    `shipwalk MMB click resets zoom immediately (${cabinMmbReset.view.fpZoom}x)`);

  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -120);
  await page.waitForTimeout(350);
  await page.keyboard.press('Backspace');
  await page.waitForTimeout(420);
  await waitFrames(4);
  const cabinKeyReset = await readState();
  check(Math.abs(cabinKeyReset.view.fpZoom - 1) < 0.03,
    `Backspace resets zoom cleanly (${cabinKeyReset.view.fpZoom}x)`);

  // 4. Surface walk: wheel zooms FOV (both drawn & holstered) without switching weapon
  const landRes = await page.evaluate(() => {
    const ok = window.NMS.land(0);
    return { ok, state: window.NMS.state };
  });
  check(landRes.ok && landRes.state === 'walk', `NMS.land(0) enters surface walk (ok=${landRes.ok}, state=${landRes.state})`);
  await page.waitForTimeout(350);
  await waitFrames(4);
  const walkNormal = await readState();
  const slotBefore = walkNormal.weaponIndex;
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -120);
  await page.waitForTimeout(400);
  await waitFrames(4);
  const walkZoomed = await readState();
  check(walkZoomed.view.fpZoom > 2.0 && walkZoomed.fov < 35 && walkZoomed.weaponIndex === slotBefore,
    `surface walk wheel zooms FOV without switching weapon (${walkNormal.fov}° -> ${walkZoomed.fov}°, slot=${walkZoomed.weaponIndex})`);
  await page.keyboard.press('KeyG');
  await page.waitForTimeout(350);
  await waitFrames(4);
  const walkHolsteredZoom = await readState();
  check(walkHolsteredZoom.fov < 36,
    `surface walk maintains zoomed FOV when weapon is holstered (${walkHolsteredZoom.fov}°)`);
  await page.mouse.click(640, 360, { button: 'middle' });
  await page.waitForTimeout(420);
  await waitFrames(4);
  const walkReset = await readState();
  check(Math.abs(walkReset.view.fpZoom - 1) < 0.03 && Math.abs(walkReset.fov - 62) < 1.5,
    `surface walk MMB click resets back to normal 62° (${walkReset.fov}°)`);

  // 5. Landed cockpit: board ship and sit in pilot seat, verify wheel zoom works while landed
  await page.evaluate(() => { window.NMS.board(); });
  await page.waitForFunction(() => window.NMS.state === 'shipwalk' && window.NMS.shipViewState().seatT >= 1, null, { timeout: 15000 });
  await page.evaluate(() => { window.NMS.shipViewDebug.teleportNearSeat(); });
  await waitFrames(2);
  await page.keyboard.press('KeyF');
  await page.waitForFunction(() => window.NMS.state === 'landed' && window.NMS.shipViewState().seatT >= 1, null, { timeout: 10000 });
  await page.waitForTimeout(350);
  await waitFrames(4);
  const landedNormal = await readState();
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -120);
  await page.waitForTimeout(420);
  await waitFrames(4);
  const landedZoomed = await readState();
  if (saveShots) await page.screenshot({ path: path.join(shotDir, '5-landed-cockpit-zoomed.png') });
  check(landedZoomed.state === 'landed' && landedZoomed.view.fpZoom > 2.4 && landedZoomed.fov < 34,
    `landed cockpit wheel-up magnifies view (${landedNormal.fov}° -> ${landedZoomed.fov}°, zoom=${landedZoomed.view.fpZoom}x)`);
  await page.mouse.click(640, 360, { button: 'middle' });
  await page.waitForTimeout(420);
  await waitFrames(4);
  const landedReset = await readState();
  check(Math.abs(landedReset.view.fpZoom - 1) < 0.03 && landedReset.indicatorHidden,
    `landed cockpit MMB click resets back to normal (${landedReset.fov}°, zoom=${landedReset.view.fpZoom}x)`);

  assert.deepEqual(errors, [], `unexpected runtime/console errors: ${errors.join(' | ')}`);
} finally {
  await browser.close();
  server.close();
}

if (failures) {
  console.error(`\nFAIL: ${failures} view zoom check(s) failed`);
  process.exit(1);
}
console.log('\nPASS: wheel view zoom & reset verified across cockpit, chase, shipwalk, and surface walk');
