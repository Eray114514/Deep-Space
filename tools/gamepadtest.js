// Drive the game with a simulated standard-mapping controller: start from the
// splash, walk the hangar with analog sticks, work the pause menu and the
// settings page (rebind a button), fly with analog thrust and a rate-command
// stick, pick a star on the map with the centre reticle, and hand back to
// the keyboard. Screenshots go to test-results/gamepad.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchTestBrowser } from './test-renderer.js';

const out = 'test-results/gamepad';
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const B = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, VIEW: 8, MENU: 9, LS: 10, RS: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const pad = {
      id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', index: 0, connected: true,
      mapping: 'standard', timestamp: 0,
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    };
    // A driver that reports the released left trigger as half pulled.
    pad.buttons[6] = { pressed: true, touched: false, value: 0.5 };
    window.__pad = pad;
    window.__padValue = (i, v) => { pad.buttons[i] = { pressed: v > 0.1, touched: v > 0, value: v }; pad.timestamp++; };
    window.__padSet = (i, on) => { pad.buttons[i] = { pressed: on, touched: on, value: on ? 1 : 0 }; pad.timestamp++; };
    window.__padAxes = (a) => { a.forEach((v, i) => { if (v != null) pad.axes[i] = v; }); pad.timestamp++; };
    navigator.getGamepads = () => [pad, null, null, null];
  });
  const tap = async (i, hold = 90) => {
    await page.evaluate((b) => window.__padSet(b, true), i);
    await wait(hold);
    await page.evaluate((b) => window.__padSet(b, false), i);
    await wait(240);
  };
  const axes = (a) => page.evaluate((v) => window.__padAxes(v), a);
  const padState = () => page.evaluate(async () => {
    const { pad } = await import('/src/pad-state.js');
    return { context: pad.context, active: pad.active, family: pad.family, move: { ...pad.move } };
  });

  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => window.NMS?.booted, null, { timeout: 180000 });
  await page.waitForSelector('#loading', { state: 'hidden', timeout: 120000 }).catch(() => {});
  await page.waitForSelector('#hero-splash:not(.hidden)', { timeout: 60000 });
  await wait(800);

  // ---- splash and title menu ----------------------------------------------
  await tap(B.A);
  await page.waitForSelector('#hero-overlay:not(.hidden)', { timeout: 20000 });
  await wait(1600);
  assert.equal(await page.evaluate(() => document.body.classList.contains('input-gamepad')), true, 'controller becomes the input device');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#hero-start-btn')).cursor), 'none', 'no cursor over menus');
  await page.screenshot({ path: `${out}/hero.png` });
  await tap(B.A);
  await page.waitForSelector('#hero-overlay', { state: 'hidden', timeout: 30000 });
  await page.waitForFunction(() => document.pointerLockElement === document.querySelector('canvas'), null, { timeout: 30000 });
  // Hold A through the opening shot to skip it.
  await page.evaluate(() => window.__padSet(0, true));
  await wait(1500);
  await page.evaluate(() => window.__padSet(0, false));
  await page.waitForFunction(() => ['hangar', 'walk', 'shipwalk', 'space'].includes(window.NMS.state), null, { timeout: 60000 });
  await wait(2500);

  // ---- on foot: analog movement, no faked W, rate look -------------------
  await page.evaluate(() => {
    window.__seen = { w: 0, look: 0 };
    window.addEventListener('keydown', (e) => { if (e.code === 'KeyW') window.__seen.w++; }, true);
    document.addEventListener('mousemove', (e) => { if (e.movementX > 0) window.__seen.look += e.movementX; });
  });
  await axes([0, -0.5, 0.8, 0]);
  await wait(1200);
  const foot = await padState();
  await page.screenshot({ path: `${out}/walk.png` });
  await axes([0, 0, 0, 0]);
  const seen = await page.evaluate(() => window.__seen);
  console.log('foot', foot, seen);
  assert.equal(foot.context, 'foot', 'the hangar is played on foot');
  assert.equal(foot.family, 'xbox', 'an Xbox pad is drawn as one');
  assert.ok(foot.move.y < -0.3 && foot.move.y > -0.7, 'half a push is half a walk');
  assert.equal(seen.w, 0, 'the left stick is analog on foot, not a W key');
  assert.ok(seen.look > 100, 'the right stick turns the view');

  // ---- pause menu, settings, rebinding -----------------------------------
  await tap(B.MENU);
  await page.waitForSelector('#pause-overlay:not(.hidden)', { timeout: 10000 });
  await tap(B.DOWN);
  await page.screenshot({ path: `${out}/pause.png` });
  const settingsBtn = await page.evaluate(() => [...document.querySelectorAll('#pause-overlay .menu-item')]
    .filter((b) => !b.disabled && b.offsetParent).findIndex((b) => b.id === 'pause-settings-btn'));
  const current = await page.evaluate(() => [...document.querySelectorAll('#pause-overlay .menu-item')]
    .filter((b) => !b.disabled && b.offsetParent).findIndex((b) => b.classList.contains('is-current')));
  for (let i = current; i < settingsBtn; i++) await tap(B.DOWN);
  await tap(B.A);
  await page.waitForSelector('#graphics-settings-panel:not(.hidden)', { timeout: 10000 });
  await tap(B.LB);                                  // game -> controls (wraps)
  await page.waitForFunction(() => document.querySelector('[data-setting="padbind.flight.ascend"]'), null, { timeout: 5000 });
  const firstRow = await page.evaluate(() => document.querySelector('.gfx-row')?.dataset.setting);
  assert.equal(firstRow, 'controls.gamepadLook', 'controls lead with the controller in hand');
  await wait(300);
  const live = await page.evaluate(() => document.querySelector('.gfx-pad-live')?.textContent || '');
  await page.screenshot({ path: `${out}/settings-status.png` });
  assert.ok(/LT 0%（原始 50%/.test(live), 'the status line shows the calibrated trigger: ' + live);
  // Walk down to the first flight binding (six preference rows above it).
  for (let i = 0; i < 6; i++) await tap(B.DOWN);
  assert.equal(await page.evaluate(() => document.querySelector('.gfx-row.selected')?.dataset.setting), 'padbind.flight.ascend');
  await page.screenshot({ path: `${out}/settings-controls.png` });
  await tap(B.A);                                   // start capture
  assert.equal(await page.evaluate(() => !!document.querySelector('.gfx-row.capturing')), true, 'capture armed');
  await tap(B.RS);                                  // ascend -> RS
  await page.screenshot({ path: `${out}/settings-rebound.png` });
  await tap(B.X);                                   // apply
  const bindings = await page.evaluate(() => JSON.parse(localStorage.getItem('deepspace.prefs.v1')).controls.padBindings);
  console.log('padBindings', bindings);
  assert.deepEqual(bindings, { 'flight.ascend': 'RS', 'flight.freeLook': 'A' }, 'rebinding swaps the two actions');
  await page.waitForSelector('#graphics-settings-panel.hidden', { state: 'attached', timeout: 5000 }).catch(() => {});
  if (await page.evaluate(() => !document.getElementById('graphics-settings-panel').classList.contains('hidden'))) await tap(B.B);
  await tap(B.B);                                   // resume
  await page.waitForSelector('#pause-overlay.hidden', { state: 'attached', timeout: 10000 });
  assert.equal(await page.evaluate(() => document.pointerLockElement === document.querySelector('canvas')), true, 'resume takes the virtual lock again');

  // ---- flight: analog thrust, rate-command steering ----------------------
  await page.evaluate(() => window.NMS.teleport(0, 2.5));
  await page.waitForFunction(() => window.NMS.state === 'space', null, { timeout: 30000 });
  await wait(1500);
  const flight = (fn) => page.evaluate(async (src) => {
    const { pad } = await import('/src/pad-state.js');
    return new Function('pad', 'ctl', src)(pad, pad.flight);
  }, fn);
  await flight('ctl.nav.vel.set(0, 0, 0); ctl.angularVelocity.set(0, 0, 0);');
  await axes([0, -0.45, 0, 0]);
  await wait(4000);
  const half = await flight('return { speed: ctl.nav.vel.length(), throttle: ctl.throttleInput, context: pad.context };');
  await axes([0, -1, 0, 0]);
  await wait(4000);
  const full = await flight('return { speed: ctl.nav.vel.length(), boost: ctl.boostLevel };');
  await page.evaluate(() => window.__padValue(6, 1));
  await wait(1200);
  const pulled = await flight('return { boost: ctl.boostLevel };');
  await page.evaluate(() => window.__padValue(6, 0.5));
  await wait(800);
  const released = await flight('return { boost: ctl.boostLevel };');
  console.log('trigger', { full, pulled, released });
  assert.equal(full.boost, 0, 'a half-reading released trigger does not boost');
  assert.ok(full.speed < 520, 'a full stick stays within the unboosted limit');
  assert.ok(pulled.boost > 0, 'pulling the trigger boosts');
  assert.equal(released.boost, 0, 'letting the trigger back to its rest reading ends the boost');
  await axes([0, 0, 0.7, 0]);
  await wait(600);
  const steer = await flight('return { yaw: ctl.angularVelocity.y, stick: ctl.steerInput.x };');
  await page.screenshot({ path: `${out}/flight.png` });
  await axes([0, 0, 0, 0]);
  await wait(500);
  const settled = await flight('return { yaw: ctl.angularVelocity.y };');
  console.log('flight', { half, full, steer, settled });
  assert.equal(half.context, 'flight');
  const hud = await page.evaluate(() => [...document.querySelectorAll('#ship-hud-key-lmb .kc, #ship-hud-key-space .kc')].map((k) => k.dataset.pad));
  assert.deepEqual(hud, ['RT', 'LS'], 'flight HUD names the controller buttons');
  assert.ok(half.speed > 5, 'a pushed stick thrusts');
  assert.ok(full.speed > half.speed * 1.3, 'a full push goes faster than half a push');
  assert.ok(steer.yaw < -0.2 && steer.stick > 0.3, 'a held right stick holds a turn rate');
  assert.ok(Math.abs(settled.yaw) < Math.abs(steer.yaw) * 0.5, 'releasing the stick stops the turn');

  // High-speed cruise burns the drive on its own; the boost key stays dark.
  await tap(B.UP);
  await wait(5000);
  const cruise = await flight('return { cruise: ctl.cruise, boost: ctl.boostLevel, lit: document.getElementById("ship-hud-key-rmb")?.classList.contains("is-on") };');
  console.log('cruise', cruise);
  if (cruise.cruise && cruise.boost > 0) assert.equal(cruise.lit, false, 'the boost key does not light for cruise');
  else console.log('cruise did not engage here; boost-key check skipped');
  await tap(B.UP);
  await wait(800);

  // ---- star map: centre reticle ------------------------------------------
  await tap(B.VIEW);
  await page.waitForFunction(() => document.body.classList.contains('starmap-open'), null, { timeout: 15000 });
  await wait(2500);
  await axes([0.6, 0.2, 0, 0]);
  await wait(500);
  await axes([0, 0, 0, 0]);
  await wait(600);
  await page.screenshot({ path: `${out}/starmap.png` });
  const hints = await page.evaluate(() => document.querySelector('#starmap-overlay').textContent.includes('选择准星下的恒星'));
  assert.equal(hints, true, 'map hints speak controller');
  const map = (src) => page.evaluate(async (code) => {
    const { pad } = await import('/src/pad-state.js');
    return new Function('map', code)(pad.surfaces.starmap);
  }, src);
  const reach = 'return map.camera.position.distanceTo(map.controls.target);';
  const farReach = await map(reach);
  await page.evaluate(() => window.__padValue(7, 1));
  await wait(500);
  await page.evaluate(() => window.__padValue(7, 0));
  const nearReach = await map(reach);
  console.log('galaxy zoom', { farReach, nearReach });
  assert.ok(nearReach < farReach * 0.8, 'RT zooms the galaxy in, with the left trigger at its odd rest reading');

  // ---- system view: point at a planet, select it, zoom ---------------------
  await map('map.selectStar(map.getUniverse().system.star, false); return map.enterSystem();');
  await page.waitForFunction(() => document.querySelector('#starmap-overlay')?.textContent.includes('指向天体'), null, { timeout: 20000 });
  await wait(2500);
  await axes([0.95, 0.1, 0, 0]);
  await wait(160);
  await axes([0, 0, 0, 0]);
  await wait(400);
  const hovered = await map('return { name: map.sysview.padHover?.name || null, body: !!map.sysview.padHover, reticle: map._padReticle?.classList.contains("is-body") };');
  await page.screenshot({ path: `${out}/system-hover.png` });
  await axes([-0.95, -0.1, 0, 0]);
  await wait(160);
  await axes([0, 0, 0, 0]);
  await wait(400);
  const second = await map('return map.sysview.padHover?.name || null;');
  await tap(B.A);
  await wait(1100);
  const chosen = await map('return { selected: map.selectedPlanet?.name || null, distance: map.sysview.cameraDistance };');
  await page.evaluate(() => window.__padValue(7, 1));
  await wait(500);
  await page.evaluate(() => window.__padValue(7, 0));
  await wait(400);
  const zoomed = await map('return map.sysview.cameraDistance;');
  await page.screenshot({ path: `${out}/system.png` });
  console.log('system', { hovered, second, chosen, zoomed });
  assert.ok(hovered.body && hovered.reticle, 'the left stick highlights a body and frames it');
  assert.notEqual(second, hovered.name, 'pushing again moves the highlight on');
  assert.equal(chosen.selected, second, 'A selects the highlighted body');
  assert.ok(zoomed < chosen.distance * 0.9, 'RT zooms the system view');
  await tap(B.B);
  await wait(1500);
  await tap(B.B);
  await page.waitForFunction(() => !document.body.classList.contains('starmap-open'), null, { timeout: 15000 });

  // ---- a real keypress hands the prompts back to the keyboard -------------
  await page.keyboard.press('ShiftLeft');
  await wait(300);
  assert.equal(await page.evaluate(() => document.body.classList.contains('input-gamepad')), false, 'keyboard takes over');
  assert.deepEqual(errors, []);
  console.log('gamepadtest: PASS');
} finally {
  await browser.close();
  server.close();
}
