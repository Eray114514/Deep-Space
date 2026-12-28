// Deterministic browser regression for unified in-flight free-look (chase & cockpit),
// wheel orbit zoom, double-tap Z lock, and thrust authority while looking around.
import assert from 'node:assert/strict';
import { launchTestBrowser, openTestGame } from './test-renderer.js';
import { startServer } from './server.js';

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

const readPose = () => page.evaluate(() => {
  const { nav, camera, ship, shipView, spaceCtl } = window.NMS._internals;
  const T = window.NMS._THREE;
  const forward = new T.Vector3(0, 0, -1).applyQuaternion(nav.quat).normalize();
  const velDir = nav.vel.lengthSq() > 1e-6 ? nav.vel.clone().normalize() : null;
  const velAngleToNav = velDir ? velDir.angleTo(forward) : 0;
  return {
    state: window.NMS.state,
    view: window.NMS.shipViewState(),
    navQuat: nav.quat.toArray(),
    camQuat: camera.quaternion.toArray(),
    shipQuat: ship.group.quaternion.toArray(),
    camPos: camera.position.toArray(),
    shipPos: ship.group.position.toArray(),
    camToNavAngle: camera.quaternion.angleTo(nav.quat),
    shipToNavAngle: ship.group.quaternion.angleTo(nav.quat),
    camToShipDist: camera.position.distanceTo(ship.group.position),
    speed: nav.vel.length(),
    velAngleToNav,
    wheelImpulse: spaceCtl.wheelImpulse,
    steerInput: { ...spaceCtl.steerInput },
    crosshairHidden: document.getElementById('crosshair')?.classList.contains('hidden') ?? false,
  };
});

// The view swings back in a second, told in the game's own time: where a frame takes longer
// than the game will count for one, that is more than a second by the clock.
const recentred = async () => {
  await page.waitForTimeout(950);
  let pose;
  for (let looks = 0; looks < 12; looks++) {
    await waitFrames(3);
    pose = await readPose();
    if (Math.abs(pose.view.freeYaw) < 0.05 && Math.abs(pose.view.freePitch) < 0.05 && pose.camToNavAngle < 0.06) break;
  }
  return pose;
};

const quatAngle = (a, b) => page.evaluate(([qa, qb]) => {
  const T = window.NMS._THREE;
  return new T.Quaternion(...qa).angleTo(new T.Quaternion(...qb));
}, [a, b]);

try {
  // Boot without nolock so real Pointer Lock relays mouse movement.
  await openTestGame(page, `http://127.0.0.1:${port}/?nohero=1&quality=low&post=0&farflora=0&buildms=25`);

  // Place ship in clean high orbit (outside lowOrbit frame rotation and horizonAssist)
  // so nav.quat invariance under free-look can be asserted strictly.
  await page.evaluate(() => {
    window.NMS.teleport(0, 1.5);
    window.NMS.shipViewDebug.setViewMode('chase');
    const { nav, spaceCtl } = window.NMS._internals;
    const T = window.NMS._THREE;
    spaceCtl.clearTransientInput();
    const fwd = new T.Vector3(0, 0, -1).applyQuaternion(nav.quat).normalize();
    nav.vel.copy(fwd).multiplyScalar(800);
  });
  await waitFrames(4);

  // Acquire Pointer Lock on the game canvas.
  await page.mouse.click(640, 360);
  await page.waitForFunction(
    () => document.pointerLockElement === document.querySelector('#app canvas'),
    null,
    { timeout: 10000 },
  );
  // Zero out any residual steering from the click frame and give clean forward velocity.
  await page.evaluate(() => {
    const { nav, spaceCtl, shipView } = window.NMS._internals;
    const T = window.NMS._THREE;
    spaceCtl.clearTransientInput();
    shipView.clearFreeLook({ resetAngles: true });
    const fwd = new T.Vector3(0, 0, -1).applyQuaternion(nav.quat).normalize();
    nav.vel.copy(fwd).multiplyScalar(180);
  });
  await waitFrames(3);

  // 1. Chase view: hold KeyZ + orbit mouse ~175 deg horizontally & tilt pitch.
  await page.mouse.move(140, 380);
  await page.evaluate(() => {
    const { nav, spaceCtl, shipView } = window.NMS._internals;
    const T = window.NMS._THREE;
    spaceCtl.clearTransientInput();
    shipView.clearFreeLook({ resetAngles: true });
    const fwd = new T.Vector3(0, 0, -1).applyQuaternion(nav.quat).normalize();
    nav.vel.copy(fwd).multiplyScalar(180);
  });
  await waitFrames(3);
  const chaseBefore = await readPose();
  await page.keyboard.down('KeyZ');
  await page.mouse.move(1090, 280, { steps: 12 });
  await waitFrames(4);
  const chaseOrbit = await readPose();

  const navDriftChase = await quatAngle(chaseBefore.navQuat, chaseOrbit.navQuat);
  check(chaseOrbit.view.freeLookActive === true, 'chase KeyZ activates free-look');
  check(chaseOrbit.camToNavAngle > 2.95,
    `chase free-look reaches >=170° orbit away from nav.quat (${(chaseOrbit.camToNavAngle * 180 / Math.PI).toFixed(1)}°)`);
  check(navDriftChase < 1e-3,
    `chase free-look keeps nav.quat invariant (${(navDriftChase * 180 / Math.PI).toFixed(4)}° drift)`);
  check(chaseOrbit.velAngleToNav < 0.02,
    `chase free-look keeps velocity aligned with nav.quat (${(chaseOrbit.velAngleToNav * 180 / Math.PI).toFixed(2)}°)`);
  check(chaseOrbit.shipToNavAngle < 0.05,
    `ship hull stays anchored to nav.quat instead of spinning with camera (${(chaseOrbit.shipToNavAngle * 180 / Math.PI).toFixed(2)}°)`);
  check(Math.hypot(...chaseOrbit.camPos) > 15 && chaseOrbit.camToShipDist > 25 && chaseOrbit.camToShipDist < 60,
    `chase camera orbits around hull (offset=${Math.hypot(...chaseOrbit.camPos).toFixed(1)}m, distToShip=${chaseOrbit.camToShipDist.toFixed(1)}m)`);
  check(chaseOrbit.crosshairHidden === true, 'crosshair hides during chase free-look orbit');

  // 2. Scroll wheel adjusts chase orbit distance (0.55x..2.2x) instead of throttle.
  await page.mouse.wheel(0, 240);
  await page.mouse.wheel(0, 240);
  await page.waitForTimeout(260);
  await waitFrames(3);
  const zoomedOut = await readPose();
  check(zoomedOut.view.chaseZoom > 1.25 && zoomedOut.wheelImpulse === 0,
    `wheel-down zooms chase orbit out (${zoomedOut.view.chaseZoom.toFixed(2)}x) without throttle impulse`);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -240);
  await page.waitForTimeout(260);
  await waitFrames(3);
  const zoomedIn = await readPose();
  check(zoomedIn.view.chaseZoom < 0.9 && zoomedIn.view.chaseZoom >= 0.55,
    `wheel-up zooms chase orbit in (${zoomedIn.view.chaseZoom.toFixed(2)}x)`);

  // 3. KeyW still accelerates the ship along nav.quat while KeyZ free-look is held.
  const speedBeforeW = zoomedIn.speed;
  const navQuatBeforeW = zoomedIn.navQuat;
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(350);
  await waitFrames(3);
  await page.keyboard.up('KeyW');
  const afterW = await readPose();
  const navDriftW = await quatAngle(navQuatBeforeW, afterW.navQuat);
  check(afterW.speed > speedBeforeW + 1 && afterW.speed < speedBeforeW + 24,
    `KeyW accelerates ship during chase free-look (${speedBeforeW.toFixed(0)} -> ${afterW.speed.toFixed(0)} m/s)`);
  check(navDriftW < 1e-3,
    `KeyW during free-look leaves nav.quat invariant (${(navDriftW * 180 / Math.PI).toFixed(4)}°)`);

  // 4. Release KeyZ -> orbit angles recenter within 1 s, chaseZoom persists until MMB click reset.
  await page.keyboard.up('KeyZ');
  const chaseRecentered = await recentred();
  check(chaseRecentered.view.freeLookActive === false
    && Math.abs(chaseRecentered.view.freeYaw) < 0.05
    && Math.abs(chaseRecentered.view.freePitch) < 0.05
    && chaseRecentered.view.chaseZoom < 0.92
    && chaseRecentered.crosshairHidden === false
    && chaseRecentered.camToNavAngle < 0.06,
  `chase free-look recenters angles cleanly while keeping chaseZoom & crosshair (yaw=${chaseRecentered.view.freeYaw}, pitch=${chaseRecentered.view.freePitch}, zoom=${chaseRecentered.view.chaseZoom}, camAngle=${(chaseRecentered.camToNavAngle * 180 / Math.PI).toFixed(2)}°)`);
  // Quick MMB click resets chaseZoom cleanly back to 1.0x.
  await page.mouse.click(640, 360, { button: 'middle' });
  await page.waitForTimeout(320);
  await waitFrames(3);
  const chaseZoomReset = await readPose();
  check(Math.abs(chaseZoomReset.view.chaseZoom - 1) < 0.03,
    `MMB click resets chaseZoom back to 1.0x (${chaseZoomReset.view.chaseZoom.toFixed(3)}x)`);

  // 5. Middle mouse button (MMB) hold also activates chase free-look.
  await page.mouse.move(400, 360);
  await page.evaluate(() => { window.NMS._internals.spaceCtl.clearTransientInput(); });
  await waitFrames(2);
  const mmbBefore = await readPose();
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(760, 300, { steps: 8 });
  await waitFrames(3);
  const mmbDuring = await readPose();
  const navDriftMmb = await quatAngle(mmbBefore.navQuat, mmbDuring.navQuat);
  check(mmbDuring.view.freeLookActive && mmbDuring.camToNavAngle > 0.8 && navDriftMmb < 1e-3,
    `MMB activates chase free-look without turning ship (camAngle=${(mmbDuring.camToNavAngle * 180 / Math.PI).toFixed(1)}°)`);
  await page.mouse.up({ button: 'middle' });
  await page.waitForTimeout(900);
  await waitFrames(2);

  // 6. Double-tap KeyZ toggles free-look lock; single tap KeyZ releases it.
  await page.keyboard.press('KeyZ');
  await page.waitForTimeout(90);
  await page.keyboard.press('KeyZ');
  await waitFrames(2);
  const lockedState = await readPose();
  check(lockedState.view.freeLookLocked === true && lockedState.view.freeLookActive === true,
    'double-tap KeyZ locks free-look after key release');
  await page.keyboard.press('KeyZ');
  await waitFrames(2);
  const unlockedState = await readPose();
  check(unlockedState.view.freeLookLocked === false && unlockedState.view.freeLookActive === false,
    'single KeyZ tap unlocks free-look');

  // 7. Cockpit view: KeyZ free-look + KeyW acceleration + recenter within 1 s.
  await page.keyboard.press('KeyV');
  await page.waitForFunction(() => window.NMS.shipViewState().viewMode === 'cockpit', null, { timeout: 10000 });
  await page.mouse.move(360, 360);
  await page.evaluate(() => {
    const { nav, spaceCtl, shipView } = window.NMS._internals;
    const T = window.NMS._THREE;
    spaceCtl.clearTransientInput();
    shipView.clearFreeLook({ resetAngles: true });
    const fwd = new T.Vector3(0, 0, -1).applyQuaternion(nav.quat).normalize();
    nav.vel.copy(fwd).multiplyScalar(180);
  });
  await waitFrames(3);

  const cockpitBefore = await readPose();
  await page.keyboard.down('KeyZ');
  await page.mouse.move(780, 290, { steps: 8 });
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(300);
  await waitFrames(3);
  await page.keyboard.up('KeyW');
  const cockpitDuring = await readPose();
  const navDriftCockpit = await quatAngle(cockpitBefore.navQuat, cockpitDuring.navQuat);
  check(cockpitDuring.view.freeLookActive && cockpitDuring.camToNavAngle > 0.8,
    `cockpit KeyZ free-look turns head (${(cockpitDuring.camToNavAngle * 180 / Math.PI).toFixed(1)}°)`);
  check(navDriftCockpit < 1e-3,
    `cockpit KeyZ free-look keeps nav.quat invariant (${(navDriftCockpit * 180 / Math.PI).toFixed(4)}°)`);
  check(cockpitDuring.speed > cockpitBefore.speed + 1 && cockpitDuring.speed < cockpitBefore.speed + 24,
    `KeyW accelerates ship during cockpit free-look (${cockpitBefore.speed.toFixed(0)} -> ${cockpitDuring.speed.toFixed(0)} m/s)`);

  await page.keyboard.up('KeyZ');
  const cockpitRecentered = await recentred();
  check(cockpitRecentered.camToNavAngle < 0.06 && Math.abs(cockpitRecentered.view.freeYaw) < 0.05,
    `cockpit free-look recenters within 1 s (camAngle=${(cockpitRecentered.camToNavAngle * 180 / Math.PI).toFixed(2)}°)`);

  // 8. Cockpit RMB legacy free-look still works and does not boost.
  await page.mouse.move(400, 360);
  await page.evaluate(() => {
    window.NMS._internals.spaceCtl.clearTransientInput();
    window.NMS._internals.nav.vel.set(0, 0, 0);
  });
  await waitFrames(2);
  const rmbBefore = await readPose();
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(720, 310, { steps: 6 });
  await waitFrames(3);
  const rmbDuring = await readPose();
  const navDriftRmb = await quatAngle(rmbBefore.navQuat, rmbDuring.navQuat);
  await page.mouse.up({ button: 'right' });
  check(rmbDuring.view.freeLookActive && rmbDuring.camToNavAngle > 0.7 && navDriftRmb < 1e-3 && rmbDuring.speed < 1,
    `cockpit RMB free-look still works without boosting (camAngle=${(rmbDuring.camToNavAngle * 180 / Math.PI).toFixed(1)}°, speed=${rmbDuring.speed.toFixed(1)})`);

  // Real controls. Forward thrust at cruise, then engine cutoff, a change
  // of attitude and an independent vector stop. No pose writes in this run.
  const shot = async name => {
    if (process.env.SHOT_OUT) await page.screenshot({path: process.env.SHOT_OUT + '/' + name + '.png'});
  };
  await page.keyboard.press('g');
  await page.waitForFunction(() => NMS._internals.spaceCtl.charge === 1 && NMS._internals.nav.vel.length() > 90);
  await shot('cruise');
  await page.keyboard.press('g');
  await waitFrames(3);
  const coast = await readPose();
  await page.mouse.move(110, 340, {steps: 7});
  // Until it has turned: how many frames that takes is up to the machine.
  let turned;
  for (let looks = 0; looks < 12; looks++) {
    await waitFrames(28);
    turned = await readPose();
    if (turned.velAngleToNav > .06) break;
  }
  check(Math.abs(turned.speed - coast.speed) < .001 && turned.velAngleToNav > .06,
    'turning in vacuum preserves course and speed');
  await shot('drift');
  await page.keyboard.press('x');
  await waitFrames(4);
  const braking = await readPose();
  check(braking.speed > 0 && braking.speed < coast.speed, 'X applies a finite counter-burn');
  await shot('stop');
  await page.waitForFunction(() => NMS._internals.nav.vel.length() === 0);
  await page.keyboard.down('r');
  await page.waitForFunction(() => NMS._internals.nav.vel.length() >= 2);
  await page.keyboard.up('r');
  const lift = await readPose();
  check(Math.abs(lift.velAngleToNav - Math.PI / 2) < .01, 'R moves vertically in the ship frame');
  await page.keyboard.press('x');
  await page.waitForFunction(() => NMS._internals.nav.vel.length() === 0);

  // 9. The key reference lives in Settings > Controls, reachable from pause.
  await page.keyboard.press('Escape');
  await page.waitForFunction(
    () => !document.getElementById('pause-overlay').classList.contains('hidden'),
    null,
    { timeout: 10000 },
  );
  await page.evaluate(() => document.getElementById('pause-settings-btn').click());
  await page.evaluate(() => document.querySelector('#graphics-settings-panel [data-tab=controls]').click());
  const controlsText = await page.evaluate(() => document.querySelector('#graphics-settings-panel .gfx-list')?.textContent || '');
  check(controlsText.includes('自由视角') && controlsText.includes('切换视角'),
    'settings controls page lists the flight and free-look keybindings');

  assert.deepEqual(errors, [], `unexpected runtime/console errors: ${errors.join(' | ')}`);
} finally {
  await browser.close();
  server.close();
}

if (failures) {
  console.error(`\nFAIL: ${failures} freelook check(s) failed`);
  process.exit(1);
}
console.log('\nPASS: in-flight free-look (chase Z/MMB/double-tap/wheel-zoom, cockpit Z/RMB, thrust authority, recenter, pause legend)');
