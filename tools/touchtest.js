// Touch/mobile test: emulates a phone (Pixel 7 descriptor + CDP-dispatched
// trusted touch events) and exercises every gesture: drag-look, pinch-fly,
// tap-to-travel, virtual joystick walking, jump and take-off buttons.

import { launchTestBrowser, openTestGame } from './test-renderer.js';
import { PACE } from '../src/locomotion.js';
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { devices } from 'playwright';

const OUT = 'screenshots/phone';
await mkdir(OUT, { recursive: true });
const { server, port } = await startServer(0);

const phone = devices['Pixel 7'];
const browser = await launchTestBrowser();
// deviceScaleFactor 1: SwiftShader can't push a real phone's pixel count;
// CSS layout (what we test) is identical
const ctx = await browser.newContext({ ...phone, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => { errors.push(String(e)); console.error('PAGEERROR:', String(e).split('\n')[0]); });

const cdp = await ctx.newCDPSession(page);
const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
const sleep = (ms) => page.waitForTimeout(ms);

async function dragTouch(x0, y0, x1, y1, steps = 12, holdMs = 0) {
  await touch('touchStart', [{ x: x0, y: y0, id: 1 }]);
  for (let i = 1; i <= steps; i++) {
    await touch('touchMove', [{ x: x0 + (x1 - x0) * i / steps, y: y0 + (y1 - y0) * i / steps, id: 1 }]);
    await sleep(16);
  }
  if (holdMs) await sleep(holdMs);
  await touch('touchEnd', []);
}

async function pinch(cx, cy, gap0, gap1, steps = 14) {
  const pts = (g) => [{ x: cx - g / 2, y: cy, id: 1 }, { x: cx + g / 2, y: cy, id: 2 }];
  await touch('touchStart', pts(gap0));
  for (let i = 1; i <= steps; i++) {
    await touch('touchMove', pts(gap0 + (gap1 - gap0) * i / steps));
    await sleep(16);
  }
  await touch('touchEnd', []);
}

async function tap(x, y) {
  await touch('touchStart', [{ x, y, id: 1 }]);
  await sleep(16);
  await touch('touchEnd', []);
}

async function rectOf(sel) {
  return page.evaluate((s) => {
    const r = document.querySelector(s).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, sel);
}

let failed = 0;
function check(cond, msg) {
  console.log(cond ? `✓ ${msg}` : `✗ FAIL: ${msg}`);
  if (!cond) failed++;
}

async function waitForIdle(label, timeout) {
  try {
    await page.waitForFunction(() => {
      const stats = NMS.stats();
      // The general idle helper includes an eight-rendered-frame quiet tail.
      // At sub-1-FPS SwiftShader speeds that tail can outlive the whole gesture
      // suite even though every chunk queue is already empty. Input isolation
      // only needs the queues drained; hardware/full-scene gates retain the
      // stricter quiet-frame contract.
      return NMS.idle() || (stats.pending === 0 && !stats.nearWater?.pending);
    }, null, { timeout, polling: 500 });
  } catch (error) {
    const stats = await page.evaluate('NMS.stats()');
    throw new Error(`${label} did not settle in ${timeout} ms: ${JSON.stringify({
      terrainPending: stats.terrainPending,
      waterPending: stats.waterPending,
      pending: stats.pending,
      nearWater: stats.nearWater,
      frame: stats.frame,
    })}`, { cause: error });
  }
}

// post=0 & vclouds=0: this suite verifies gestures; visuals are the desktop
// suite's job, and SwiftShader can't afford bloom or the volumetric raymarch
// on a phone viewport (heavy frames coarsen the synthesized joystick drags)
// A phone meets the "use a computer" plate first, with the game held behind it.
const gate = page.click('#mobile-gate-try');
await openTestGame(page, `http://127.0.0.1:${port}/?worldlab=1&seed=EUCLID&nohero=1&freeze=1&time=0&buildms=360&post=0&vclouds=0&farflora=0`);
await gate;
// Ocean optics have dedicated normal-HUD GPU gates. Skipping their fragment
// program here keeps this gesture-only portability test responsive on
// SwiftShader while the water/terrain LOD queues themselves still run.
await page.evaluate(() => {
  for (let i = 0; i < NMS.planets().length; i++) {
    const material = NMS._planet(i)?.liquidMat;
    if (material) material.visible = false;
  }
});
const W = phone.viewport.width, H = phone.viewport.height;
const CX = W / 2, CY = H / 2;

// -- detection & layout ------------------------------------------------------
check(await page.evaluate('NMS.isTouch'), 'touch mode detected');
check((await page.evaluate('document.getElementById("hint").textContent')).includes('双指'),
  'touch hints shown');
check(await page.evaluate('document.getElementById("touch-ui").classList.contains("hidden")'),
  'joystick hidden in space');
await waitForIdle('initial orbit', 150000);
await page.evaluate('NMS.setBuildBudget(2.6)');
await page.screenshot({ path: `${OUT}/phone-01-space.png` });

// -- one-finger drag = look ---------------------------------------------------
const q0 = await page.evaluate('NMS.quat()');
await dragTouch(CX - 120, CY, CX + 120, CY + 40);
const q1 = await page.evaluate('NMS.quat()');
check(Math.abs(q0[0] - q1[0]) + Math.abs(q0[1] - q1[1]) + Math.abs(q0[3] - q1[3]) > 0.01,
  'drag rotates the view');

// -- pinch = fly --------------------------------------------------------------
await page.evaluate('NMS.teleport(0, 2.2)');
// Wait for altitude to reflect the new pose, then measure the coast after
// the gesture. Pinch applies finite thrust only while the fingers move.
const snapshot = () => page.evaluate(() => ({
  pos: NMS.pos(), speed: NMS._internals.nav.vel.length(), altitude: NMS.alt(),
}));
await waitForIdle('pinch fixture', 120000);
await pinch(CX, CY, 90, 360);
await sleep(300);
const release = await snapshot();
await sleep(4200);
const coast = await snapshot();
const d = Math.hypot(...coast.pos.map((v, i) => v - release.pos[i]));
const drop = release.altitude - coast.altitude;
check(release.speed > 0.1 && Math.abs(release.speed - coast.speed) < 0.01,
  `pinch-out accelerates and coasts after release (${release.speed.toFixed(2)} → ${coast.speed.toFixed(2)} m/s)`);
check(d > release.speed && drop > 0.95 * d && drop < 1.05 * d,
  `pinch-out flies toward the planet (${drop.toFixed(2)} m altitude loss over ${d.toFixed(2)} m)`);

// -- tap a planet = set a course ----------------------------------------------------
await page.evaluate('NMS.teleport(0, 6)');
// settle first: a tap must not straddle the post-teleport chunk-build stalls
await page.evaluate('NMS.setBuildBudget(360)');
try {
  await waitForIdle('planet tap fixture', 120000);
} catch { console.warn('tap-settle timeout (continuing)'); }
await page.evaluate('NMS.setBuildBudget(2.6)');
await sleep(300);
await page.evaluate(`window.__evt = [];
  for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
    window.addEventListener(t, (e) => window.__evt.push(
      [t, e.pointerId, Math.round(e.clientX), Math.round(e.clientY), Math.round(performance.now())]), true);
  }`);
await tap(CX, CY);                       // the planet fills the view center
await sleep(400);
const tapState = await page.evaluate('({ state: NMS.state, course: NMS.course?.body?.bodyId, moving: !!NMS.voyage })');
const locked = tapState.state === 'space' && !!tapState.course && !tapState.moving;
check(locked, 'tap on planet sets a course without moving the ship');
if (!locked) {
  console.log('  debug __lastClick:', JSON.stringify(await page.evaluate('window.__lastClick || null')));
  console.log('  debug events:', JSON.stringify(await page.evaluate('window.__evt')));
}
await page.evaluate('NMS.teleport(0, 2.2)');   // cancel via teleport

// -- walking with the virtual joystick ----------------------------------------
await page.evaluate('NMS.setBuildBudget(360)');
await page.evaluate('NMS.land(0)');
await sleep(300);
check(!(await page.evaluate('document.getElementById("touch-ui").classList.contains("hidden")')),
  'joystick visible when walking');
try {
  await waitForIdle('surface fixture', 150000);
} catch { console.warn('surface settle timeout (continuing)'); }
await page.evaluate('NMS.setBuildBudget(2.6)');
await page.screenshot({ path: `${OUT}/phone-02-surface.png` });

// The scenic landing camera can face away from the ramp. Choose the stick
// direction in the actual walking frame so we don't run under the hull.
const away = await page.evaluate(() => {
  const { ship, walkCtl } = NMS._internals;
  const dir = walkCtl.posLocal.clone().sub(ship.parkedLocal)
    .projectOnPlane(walkCtl.posLocal.clone().normalize())
    .applyQuaternion(walkCtl.quat.clone().invert());
  const length = Math.hypot(dir.x, dir.z);
  if (!(length > 1)) throw Error('Expected a parked ship beside the landing site');
  return { x: dir.x / length, y: dir.z / length };
});
const joy = await rectOf('#joystick');
const deflect = px => touch('touchMove', [{ x: joy.x + away.x * px, y: joy.y + away.y * px, id: 1 }]);
const w0 = await page.evaluate('NMS.pos()');
await touch('touchStart', [{ x: joy.x, y: joy.y, id: 1 }]);
await deflect(30);
await sleep(1200);
// A 30 px deflection on the 36 px stick is below the run threshold.
const stickSpeed = await page.evaluate('NMS.walkSpeed()');
const walkTarget = PACE.walk * 30 / 36;
check(Math.abs(stickSpeed - walkTarget) < 0.15,
  `partial stick walks at the requested pace (${stickSpeed.toFixed(2)} m/s)`);
await deflect(42);
await sleep(1200);
const runSpeed = await page.evaluate('NMS.walkSpeed()');
await touch('touchEnd', []);
const w1 = await page.evaluate('NMS.pos()');
const walked = Math.hypot(w1[0] - w0[0], w1[1] - w0[1], w1[2] - w0[2]);
check(runSpeed > 3 && Math.abs(runSpeed - PACE.run) < 0.3,
  `full stick drives a run (${runSpeed.toFixed(2)} m/s)`);
check(walked > 1.2, `walker actually moved (${walked.toFixed(1)} m)`);

// -- jump button ---------------------------------------------------------------
const jumpBtn = await rectOf('#btn-jump');
await touch('touchStart', [{ x: jumpBtn.x, y: jumpBtn.y, id: 1 }]);
await sleep(80);
await touch('touchEnd', []);
let maxAlt = 0;
for (let i = 0; i < 14; i++) {
  maxAlt = Math.max(maxAlt, await page.evaluate('NMS.alt()'));
  await sleep(50);
}
check(maxAlt > 2.3, `jump button jumps (peak ${maxAlt.toFixed(2)} m)`);

// -- board-ship button ----------------------------------------------------------
const toBtn = await rectOf('#btn-takeoff');
await tap(toBtn.x, toBtn.y);
await sleep(200);
const st = await page.evaluate('NMS.state');
check(st === 'boarding' || st === 'shipwalk',
  `ship button starts boarding (state=${st})`);
try {
  // The 0.9 s boarding tween still needs multiple rendered frames; SwiftShader
  // can make that wall-clock slow even with the water material skipped.
  await page.waitForFunction('window.NMS.state === "shipwalk"', null, { timeout: 90000 });
} catch {
  check(false, 'boarding completed within 90 s');
}
if (await page.evaluate('NMS.state === "shipwalk"')) {
  check(await page.locator('#joystick').isVisible() && await page.locator('#btn-takeoff').isHidden(),
    'boarding swaps surface actions for cabin controls');
  const cabinButton = await rectOf('#btn-jump');
  await tap(cabinButton.x, cabinButton.y);
  check(await page.evaluate('NMS.shipViewState().rampTarget === 0'), 'cabin action closes the open ramp');
  await tap(cabinButton.x, cabinButton.y);
  check(await page.evaluate('NMS.shipViewState().rampTarget === 1'), 'cabin action opens the ramp again');
  const cabin = await page.evaluate('NMS.shipViewState()');
  await dragTouch(CX, CY, CX + 65, CY + 10);
  check(Math.abs(await page.evaluate('NMS.shipViewState().walkYaw') - cabin.walkYaw) > .12,
    'finger drag turns the player in the cabin');
  const stick = await rectOf('#joystick');
  await dragTouch(stick.x, stick.y, stick.x, stick.y - 28, 4, 1100);
  check(await page.evaluate('NMS.shipViewState().walkPos[2]') < cabin.walkPos[2] - .2,
    'cabin joystick moves the player through the hold');
}
await sleep(600);
await page.screenshot({ path: `${OUT}/phone-03-shipwalk.png` });

console.log(errors.length || failed
  ? `DONE: ${failed} check failure(s), ${errors.length} page error(s)`
  : 'DONE — all touch checks passed, no page errors');
await browser.close();
server.close();
process.exit(errors.length || failed ? 1 : 0);
