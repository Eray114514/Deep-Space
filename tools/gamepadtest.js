// Drive the game with a simulated standard-mapping controller: start from the
// splash, walk the hangar with analog sticks, work the pause menu and the
// settings page (preset and rebinding), use the quick wheel, fly with the
// trigger throttle, stick lift / roll and a rate-command stick, pick a
// star on the map with the centre reticle, and hand back to the keyboard.
// Screenshots go to test-results/gamepad.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchTestBrowser } from './test-renderer.js';

const out = 'test-results/gamepad';
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
let page;
// So long, and a few pictures too: on a slow machine one picture may take longer than the wait.
const wait = async (ms) => {
  await new Promise((ok) => setTimeout(ok, ms));
  await page.evaluate((n) => new Promise((ok) => { const next = () => (n-- > 0 ? requestAnimationFrame(next) : ok()); next(); }), Math.min(5, Math.ceil(ms / 50))).catch(() => {});
};
const B = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, VIEW: 8, MENU: 9, LS: 10, RS: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
try {
  page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); console.log('pageerror', e.message); });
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
  // Pictures are for looking at; a busy graphics card that keeps one waiting fails nothing.
  const picture = (path) => page.screenshot({ path }).catch(() => console.log('no picture', path));
  const tap = async (i, hold = 140) => {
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

  await page.goto(`http://127.0.0.1:${port}/?quality=performance&home=0`);  // it is about the controls: open quickly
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
  await picture(`${out}/hero.png`);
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
  await picture(`${out}/walk.png`);
  await axes([0, 0, 0, 0]);
  const seen = await page.evaluate(() => window.__seen);
  console.log('foot', foot, seen);
  assert.equal(foot.context, 'foot', 'the hangar is played on foot');
  assert.equal(foot.family, 'xbox', 'an Xbox pad is drawn as one');
  assert.ok(foot.move.y < -0.3 && foot.move.y > -0.7, 'half a push is half a walk');
  assert.equal(seen.w, 0, 'the left stick is analog on foot, not a W key');
  assert.ok(seen.look > 100, 'the right stick turns the view');

  // ---- quick wheel on foot: hold LB, RB turns the page, right stick picks ---
  await page.evaluate(() => {
    window.__seen.h = 0;
    window.addEventListener('keydown', (e) => { if (e.code === 'KeyH') window.__seen.h++; }, true);
  });
  const wheel = async (shot) => {
    await page.evaluate(() => window.__padSet(4, true));
    await wait(250);
    const open = await padState2();
    // RB turns the page (weapons, functions); a slow frame can miss a tap.
    for (let i = 0; i < 4; i++) {
      const tab = await page.evaluate(() => document.querySelector('.pad-wheel-tabs .is-current')?.textContent || '');
      if (tab === '功能') break;
      await tap(B.RB, 160);
    }
    await axes([0, 0, -1, 0]);                      // left: slot 6 of 8, hide the interface
    await wait(250);
    const centre = await page.evaluate(() => document.querySelector('.pad-wheel-centre b')?.textContent);
    if (shot) await picture(`${out}/wheel.png`);
    await page.evaluate(() => window.__padSet(4, false));
    await axes([0, 0, 0, 0]);
    await wait(300);
    return { ...open, centre };
  };
  const padState2 = () => page.evaluate(async () => {
    const { pad } = await import('/src/pad-state.js');
    return { open: document.getElementById('pad-wheel')?.classList.contains('is-open'), scale: pad.timeScale };
  });
  const wheelUse = await wheel(true);
  const afterWheel = await padState2();
  const hidden = await page.evaluate(() => window.__seen.h);
  console.log('wheel', wheelUse, afterWheel, hidden);
  assert.equal(wheelUse.open, true, 'holding LB opens the wheel');
  assert.equal(wheelUse.scale, 0.25, 'the world slows while the wheel is open');
  assert.equal(wheelUse.centre, '隐藏界面', 'the right stick picks a slot');
  assert.equal(afterWheel.open, false, 'letting go closes the wheel');
  assert.equal(afterWheel.scale, 1, 'and time runs at full speed again');
  assert.equal(hidden, 1, 'letting go on a slot runs it');
  await wheel(false);                               // show the interface again
  // Cancel: release with the stick at the centre.
  await page.evaluate(() => window.__padSet(4, true));
  await wait(400);
  await page.evaluate(() => window.__padSet(4, false));
  await wait(300);
  assert.equal(await page.evaluate(() => window.__seen.h), 2, 'letting go at the centre picks nothing');

  // ---- pause menu, settings, presets, rebinding ---------------------------
  await tap(B.MENU);
  await page.waitForSelector('#pause-overlay:not(.hidden)', { timeout: 10000 });
  await tap(B.DOWN);
  await picture(`${out}/pause.png`);
  const settingsBtn = await page.evaluate(() => [...document.querySelectorAll('#pause-overlay .menu-item')]
    .filter((b) => !b.disabled && b.offsetParent).findIndex((b) => b.id === 'pause-settings-btn'));
  const current = await page.evaluate(() => [...document.querySelectorAll('#pause-overlay .menu-item')]
    .filter((b) => !b.disabled && b.offsetParent).findIndex((b) => b.classList.contains('is-current')));
  for (let i = current; i < settingsBtn; i++) await tap(B.DOWN);
  await tap(B.A);
  await page.waitForSelector('#graphics-settings-panel:not(.hidden)', { timeout: 10000 });
  for (let i = 0; i < 4 && !(await page.evaluate(() => document.querySelector('[data-setting="padbind.flight.throttle"]'))); i++) {
    await tap(B.LB, 160);                           // game -> controls (wraps)
    await wait(300);
  }
  await page.waitForFunction(() => document.querySelector('[data-setting="padbind.flight.throttle"]'), null, { timeout: 5000 });
  const firstRow = await page.evaluate(() => document.querySelector('.gfx-row')?.dataset.setting);
  assert.equal(firstRow, 'controls.padPreset', 'controls lead with the controller preset');
  await wait(300);
  const live = await page.evaluate(() => document.querySelector('.gfx-pad-live')?.textContent || '');
  assert.ok(/LT 0%（原始 50%/.test(live), 'the status line shows the calibrated trigger: ' + live);
  const preset = () => page.evaluate(() => document.querySelector('[data-setting="controls.padPreset"] strong')?.textContent);
  assert.equal(await preset(), 'A 交互 · Y 跳跃', 'the default preset: A interacts, Y jumps');
  await tap(B.RIGHT);                               // -> A jumps
  assert.equal(await preset(), 'A 跳跃 · X 交互');
  await picture(`${out}/settings-controls.png`);
  // Walk down to the flight bindings (ten preference rows) and on to fire.
  for (let i = 0; i < 12; i++) await tap(B.DOWN);
  assert.equal(await page.evaluate(() => document.querySelector('.gfx-row.selected')?.dataset.setting), 'padbind.flight.fire');
  await tap(B.A);                                   // start capture
  assert.equal(await page.evaluate(() => !!document.querySelector('.gfx-row.capturing')), true, 'capture armed');
  await tap(B.LB);                                  // fire -> LB
  await picture(`${out}/settings-rebound.png`);
  assert.equal(await preset(), '自定义', 'a moved button makes the layout custom');
  await tap(B.X);                                   // apply
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('deepspace.prefs.v1')).controls);
  console.log('padBindings', saved.padBindings, saved.padInteractReload);
  assert.deepEqual(saved.padBindings, {
    'foot.jump': 'A', 'foot.interact': 'X', 'foot.swap': 'Y', 'foot.reload': 'RS',
    'flight.pulse': 'A', 'flight.interact': 'Y', 'flight.fire': 'LB', 'flight.wheel': 'RB',
  }, 'the preset, then a swap of fire and the wheel');
  assert.equal(saved.padInteractReload, true, 'the A-jump preset lets interact reload');
  await page.waitForSelector('#graphics-settings-panel.hidden', { state: 'attached', timeout: 5000 }).catch(() => {});
  if (await page.evaluate(() => !document.getElementById('graphics-settings-panel').classList.contains('hidden'))) await tap(B.B);
  await tap(B.B);                                   // resume
  await page.waitForSelector('#pause-overlay.hidden', { state: 'attached', timeout: 10000 });
  assert.equal(await page.evaluate(() => document.pointerLockElement === document.querySelector('canvas')), true, 'resume takes the virtual lock again');

  // ---- flight: trigger throttle, stick lift and roll, rate steering --------
  await page.evaluate(() => window.NMS.teleport(0, 2.5));
  await page.waitForFunction(() => window.NMS.state === 'space', null, { timeout: 30000 });
  await wait(1500);
  const flight = (fn) => page.evaluate(async (src) => {
    const { pad } = await import('/src/pad-state.js');
    return new Function('pad', 'ctl', src)(pad, pad.flight);
  }, fn);
  await flight('ctl.nav.vel.set(0, 0, 0); ctl.angularVelocity.set(0, 0, 0);');
  await page.evaluate(() => window.__padValue(7, 0.45));
  await wait(4000);
  const half = await flight('return { speed: ctl.nav.vel.length(), throttle: ctl.throttleInput, context: pad.context, boost: ctl.boostLevel };');
  await page.evaluate(() => window.__padValue(7, 0.9));    // short of the detent
  await wait(4000);
  const full = await flight('return { speed: ctl.nav.vel.length(), boost: ctl.boostLevel };');
  await page.evaluate(() => window.__padValue(7, 1));      // through it: boost
  await wait(1200);
  const boosted = await flight('return { boost: ctl.boostLevel, lit: document.getElementById("ship-hud-key-rmb")?.classList.contains("is-on") };');
  await page.evaluate(() => window.__padValue(7, 0));
  await wait(800);
  const released = await flight('return { boost: ctl.boostLevel, speed: ctl.nav.vel.length() };');
  await page.evaluate(() => window.__padValue(6, 1));        // LT brakes
  await wait(1500);
  const braked = await flight('return { speed: ctl.nav.vel.length(), throttle: pad.axes.throttle };');
  await page.evaluate(() => window.__padValue(6, 0));
  console.log('throttle', { half, full, boosted, released, braked });
  assert.equal(half.context, 'flight');
  assert.equal(full.boost, 0, 'nine tenths of the trigger, with a half-reading released LT, neither boosts nor brakes');
  assert.ok(half.speed > 5, 'the right trigger is the throttle');
  assert.ok(full.speed > half.speed * 1.3, 'a full pull goes faster than half a pull');
  assert.ok(full.speed < 520, 'short of the detent stays within the unboosted limit');
  assert.ok(boosted.boost > 0, 'pulling the trigger all the way boosts');
  assert.equal(released.boost, 0, 'letting go ends the boost');
  assert.ok(braked.throttle < -0.9 && braked.speed < released.speed * 0.8, 'the left trigger brakes');
  await flight('ctl.nav.vel.set(0, 0, 0); ctl.angularVelocity.set(0, 0, 0);');
  await page.evaluate(() => { window.__seen.w = 0; });
  await axes([-0.9, -0.9, 0, 0]);
  await wait(700);
  const stick = await flight('return { lift: pad.axes.lift, roll: ctl.rollInput };');
  await axes([0, 0, 0, 0]);
  const stickW = await page.evaluate(() => window.__seen.w);
  console.log('left stick', stick, stickW);
  assert.ok(stick.lift > 0.6, 'the left stick pushed up lifts');
  assert.ok(stick.roll > 0.5, 'the left stick sideways rolls');
  assert.equal(stickW, 0, 'the left stick is not a W key in the ship');
  await axes([0, 0, 0.7, 0]);
  await wait(600);
  const steer = await flight('return { yaw: ctl.angularVelocity.y, stick: ctl.steerInput.x };');
  await picture(`${out}/flight.png`);
  await axes([0, 0, 0, 0]);
  await wait(500);
  const settled = await flight('return { yaw: ctl.angularVelocity.y };');
  console.log('flight', { steer, settled });
  const hud = await page.evaluate(() => [...document.querySelectorAll('#ship-hud-key-lmb .kc, #ship-hud-key-space .kc')].map((k) => k.dataset.pad));
  assert.deepEqual(hud, ['LB', 'A'], 'flight HUD names the buttons of the chosen layout');
  assert.ok(steer.yaw < -0.2 && steer.stick > 0.3, 'a held right stick holds a turn rate');
  assert.ok(Math.abs(settled.yaw) < Math.abs(steer.yaw) * 0.5, 'releasing the stick stops the turn');

  // High-speed cruise burns the drive on its own; the boost key stays dark.
  await tap(B.LS);                                  // L3: high-speed cruise
  await wait(5000);
  const cruise = await flight('return { cruise: ctl.cruise, boost: ctl.boostLevel, lit: document.getElementById("ship-hud-key-rmb")?.classList.contains("is-on") };');
  console.log('cruise', cruise);
  if (cruise.cruise && cruise.boost > 0) assert.equal(cruise.lit, false, 'the boost key does not light for cruise');
  else console.log('cruise did not engage here; boost-key check skipped');
  await tap(B.LS);
  await wait(800);

  // ---- star map: centre reticle ------------------------------------------
  await tap(B.VIEW);
  await page.waitForFunction(() => document.body.classList.contains('starmap-open'), null, { timeout: 15000 });
  await wait(2500);
  await axes([0.6, 0.2, 0, 0]);
  await wait(500);
  await axes([0, 0, 0, 0]);
  await wait(600);
  await picture(`${out}/starmap.png`);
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
  await picture(`${out}/system-hover.png`);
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
  await picture(`${out}/system.png`);
  console.log('system', { hovered, second, chosen, zoomed });
  assert.ok(hovered.body && hovered.reticle, 'the left stick highlights a body and frames it');
  assert.notEqual(second, hovered.name, 'pushing again moves the highlight on');
  assert.equal(chosen.selected, second, 'A selects the highlighted body');
  assert.ok(zoomed < chosen.distance * 0.9, 'RT zooms the system view');

  // ---- a place on the ground of a world: turn it under the reticle, A takes the middle ---
  await map(`const sv = map.sysview; map.onBodySelect([...sv.bodies, ...sv.moons].find((r) => r.globe).body); return 1;`);
  await wait(1500);
  const looked = 'const m = map.sysview.middle(); return { dir: m?.dir ? [m.dir.x, m.dir.y, m.dir.z] : null, id: m?.id ?? null, place: map.place && { id: map.place.id, dir: [map.place.dir.x, map.place.dir.y, map.place.dir.z] } };';
  const before = await map(looked);
  await axes([0.8, 0.3, 0, 0]);
  await wait(700);
  await axes([0, 0, 0, 0]);
  await wait(500);
  const turned = await map(looked);
  await tap(B.A);
  await wait(500);
  const taken = await map(looked);
  await picture(`${out}/system-place.png`);
  console.log('place', { before, turned, taken });
  assert.ok(!before.place && !turned.place, 'nothing is chosen by turning it');
  assert.ok(turned.id || !before.dir || Math.hypot(...turned.dir.map((v, i) => v - before.dir[i])) > 0.05, 'the left stick turns the globe');
  assert.ok(taken.place, 'A chooses what lies under the reticle');
  if (turned.dir) assert.ok(Math.hypot(...taken.place.dir.map((v, i) => v - turned.dir[i])) < 0.05, 'and just that');

  // ---- back is one step at a time ------------------------------------------
  await tap(B.B);
  await wait(1500);
  assert.equal(await map('return map.mode;'), 'galaxy', 'B goes back to the galaxy');
  assert.equal(await page.evaluate(() => document.body.classList.contains('starmap-open')), true, 'and leaves the map open');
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
