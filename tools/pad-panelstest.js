// Controller play in the two panels that handle the pad themselves: the
// hangar fleet viewer (turn, zoom, pan, presets, ship switch, close) and the
// ship radio drawer (track cursor, play, volume on the triggers, lyrics,
// acoustic, power, mode, close). Both are opened through the controller's
// own bindings and never touched with the mouse or keyboard. Screenshots go
// to test-results/pad-panels.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchTestBrowser } from './test-renderer.js';

const out = 'test-results/pad-panels';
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
    // (nothing here is done with a mouse: one that moves is the owner's of this machine)
    for (const type of ['mousemove', 'pointermove', 'wheel']) window.addEventListener(type, (e) => { if (e.isTrusted) e.stopImmediatePropagation(); }, true);
    const pad = {
      id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', index: 0, connected: true,
      mapping: 'standard', timestamp: 0,
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    };
    window.__pad = pad;
    window.__padValue = (i, v) => { pad.buttons[i] = { pressed: v > 0.1, touched: v > 0, value: v }; pad.timestamp++; };
    window.__padSet = (i, on) => { pad.buttons[i] = { pressed: on, touched: on, value: on ? 1 : 0 }; pad.timestamp++; };
    window.__padAxes = (a) => { a.forEach((v, i) => { if (v != null) pad.axes[i] = v; }); pad.timestamp++; };
    navigator.getGamepads = () => [pad, null, null, null];
  });
  const tap = async (i, hold = 90) => {
    // (held for two pictures at the least: on a busy machine one of them takes longer than a finger does)
    const drawn = async (ms) => { const from = await page.evaluate(() => window.NMS?.frame?.() ?? 0); await wait(ms); await page.waitForFunction((n) => (window.NMS?.frame?.() ?? 1e9) >= n + 2, from, { timeout: 4000 }).catch(() => {}); };
    await page.evaluate((b) => window.__padSet(b, true), i);
    await drawn(hold);
    await page.evaluate((b) => window.__padSet(b, false), i);
    await drawn(240);
  };
  const holdButton = async (i, ms) => {
    await page.evaluate((b) => window.__padSet(b, true), i);
    await wait(ms);
    await page.evaluate((b) => window.__padSet(b, false), i);
    await wait(200);
  };
  const trigger = async (i, ms) => {
    await page.evaluate((b) => window.__padValue(b, 1), i);
    await wait(ms);
    await page.evaluate((b) => window.__padValue(b, 0), i);
    await wait(200);
  };
  const axes = (a) => page.evaluate((v) => window.__padAxes(v), a);
  const context = () => page.evaluate(async () => (await import('/src/pad-state.js')).pad.context);
  // The button a context binds to a default key code (bindings may change).
  const bound = (code, ctx) => page.evaluate(async ([c, x]) => {
    const { buttonForCode, BUTTON_INDEX } = await import('/src/pad-bindings.js');
    const { gamePrefs } = await import('/src/game-prefs.js');
    const button = buttonForCode(c, x, gamePrefs.get().controls.padBindings);
    return button ? BUTTON_INDEX[button] : null;
  }, [code, ctx]);
  const padFocused = (selector) => page.evaluate((sel) => [...document.querySelectorAll(`${sel} .pad-focus`)]
    .filter((el) => el.tagName !== 'CANVAS').map((el) => el.outerHTML.slice(0, 60)), selector);

  await page.goto(`http://127.0.0.1:${port}/?home=0`);
  await page.waitForFunction(() => window.NMS?.booted, null, { timeout: 180000 });
  await page.waitForSelector('#loading', { state: 'hidden', timeout: 120000 }).catch(() => {});
  await page.waitForSelector('#hero-splash:not(.hidden)', { timeout: 60000 });
  await wait(800);
  await tap(B.A);
  await page.waitForSelector('#hero-overlay:not(.hidden)', { timeout: 20000 });
  await wait(1600);
  await tap(B.A);
  await page.waitForSelector('#hero-overlay', { state: 'hidden', timeout: 30000 });
  await page.waitForFunction(() => document.pointerLockElement === document.querySelector('canvas'), null, { timeout: 30000 });
  await page.evaluate(() => window.__padSet(0, true));
  await wait(1500);
  await page.evaluate(() => window.__padSet(0, false));
  await page.waitForFunction(() => window.NMS.state === 'hangar', null, { timeout: 60000 });
  await wait(2500);

  // ---- fleet viewer -------------------------------------------------------
  // Stand at the dispatch desk, facing it, and press the interact button.
  // The open floor in front of the desk (the station departure survey's
  // dispatch view, stepped in to within reach).
  await page.evaluate(() => {
    const d = window.NMS._internals.departure;
    const desk = d.bay.dispatch;
    const ax = -5.4 - desk.x, az = -191 - desk.z, len = Math.hypot(ax, az);
    const r = Math.min(3.2, desk.reach * 0.7);
    d.eye.x = desk.x + ax / len * r;
    d.eye.z = desk.z + az / len * r;
    d.yaw = Math.atan2(-ax, -az);
    d.pitch = 0;
    d.velocity?.setScalar?.(0);
  });
  await page.waitForFunction(() => window.NMS._internals.departure.atDispatch(), null, { timeout: 5000 }).catch(async (e) => {
    console.log('dispatch', await page.evaluate(() => {
      const d = window.NMS._internals.departure;
      return { eye: d.eye.toArray?.(), yaw: d.yaw, pitch: d.pitch, desk: d.bay.dispatch, state: window.NMS.state };
    }));
    throw e;
  });
  const interact = await bound('KeyF', 'foot');
  assert.ok(interact != null, 'on foot some button interacts');
  await tap(interact);
  // the desk has the board first; the ship's file is at the foot of it
  await page.waitForFunction(() => document.querySelectorAll('.fs-foot button').length > 1, null, { timeout: 10000 });
  await wait(400);
  await tap(B.Y, 200);
  await page.waitForFunction(() => document.querySelector('dialog.fleet')?.open, null, { timeout: 20000 }).catch(async (e) => {
    await page.screenshot({ path: `${out}/no-file.png` });
    console.log('no file', await page.evaluate(async () => {
      const { pad } = await import('/src/pad-state.js'), { farshore, departure } = window.NMS._internals;
      return { context: pad.context, board: farshore.isOpen, file: farshore.view.file?.textContent ?? null, foot: document.querySelector('.fs-foot')?.textContent, desk: departure.atDispatch(), frame: window.NMS.frame() };
    }));
    throw e;
  });
  await page.waitForFunction(() => document.querySelector('dialog.fleet [data-status]')?.hidden, null, { timeout: 30000 });
  await wait(900);
  const viewer = (src) => page.evaluate(async (code) => {
    const { pad } = await import('/src/pad-state.js');
    return new Function('v', 'pad', code)(pad.surfaces.fleet.viewer, pad);
  }, src);
  const fleet0 = await viewer('return { ctx: pad.context, yaw: v.yaw, pitch: v.pitch, zoom: v.zoom, ships: v.ships.length, index: v.index, legends: v.dialog.querySelectorAll(".fleet-pad .kc").length };');
  await page.screenshot({ path: `${out}/fleet-open.png` });
  console.log('fleet open', fleet0);
  assert.equal(fleet0.ctx, 'panel', 'the viewer takes the controller as a panel');
  assert.ok(fleet0.legends >= 8, 'controller legends are drawn beside the controls');

  await axes([0.85, 0, 0, 0]);
  await wait(700);
  await axes([0, 0.7, 0, 0]);
  await wait(400);
  await axes([0, 0, 0, 0]);
  await wait(150);
  const turned = await viewer('return { yaw: v.yaw, pitch: v.pitch, active: v.active };');
  await trigger(B.RT, 700);
  const zoomed = await viewer('return { zoom: v.zoom, out: v.dialog.querySelector("output").value };');
  await axes([0, 0, 0.8, -0.6]);
  await wait(500);
  await axes([0, 0, 0, 0]);
  await wait(200);
  const panned = await viewer('return { panX: v.panX, panY: v.panY };');
  await page.screenshot({ path: `${out}/fleet-inspect.png` });
  await trigger(B.LT, 400);
  const unzoomed = await viewer('return v.zoom;');
  console.log('fleet', { turned, zoomed, panned, unzoomed });
  assert.ok(Math.abs(turned.yaw - fleet0.yaw) > 25, 'the left stick turns the ship');
  assert.ok(turned.pitch - fleet0.pitch > 8, 'pulling the left stick back tilts it');
  assert.equal(turned.active, -1, 'a turned ship leaves the presets');
  assert.ok(zoomed.zoom > 1.4, 'RT zooms in');
  assert.ok(Math.abs(panned.panX) > 0.05 && Math.abs(panned.panY) > 0.03, 'the right stick pans');
  assert.ok(unzoomed < zoomed.zoom * 0.85, 'LT zooms out');

  await tap(B.RIGHT);
  await tap(B.RIGHT);
  await wait(600);
  const preset = await viewer('return { active: v.active, pressed: v.dialog.querySelector("[data-view=\\"1\\"]").getAttribute("aria-pressed") };');
  await page.screenshot({ path: `${out}/fleet-preset.png` });
  await tap(B.LEFT);
  await wait(600);
  const back = await viewer('return v.active;');
  assert.equal(preset.active, 1, 'the d-pad steps through the view presets');
  assert.equal(preset.pressed, 'true', 'the chosen preset is marked');
  assert.equal(back, 0, 'left steps back');
  await tap(B.RB);
  await wait(400);
  const shipNext = await viewer('return v.index;');
  if (fleet0.ships > 1) assert.equal(shipNext, (fleet0.index + 1) % fleet0.ships, 'RB shows the next ship');
  else assert.equal(shipNext, fleet0.index, 'with one ship RB stays');
  await axes([0.9, 0, 0, 0]);
  await wait(300);
  await axes([0, 0, 0, 0]);
  await tap(B.Y);
  await wait(700);
  const reset = await viewer('return { active: v.active, zoom: v.zoom, panX: v.panX };');
  assert.equal(reset.active, 0, 'Y resets to the overview');
  assert.equal(reset.zoom, 1, 'reset zoom');
  assert.deepEqual(await padFocused('dialog.fleet'), [], 'no focus walk inside the viewer');
  await tap(B.B);
  await wait(500);
  const closed = await page.evaluate(async () => ({
    open: document.querySelector('dialog.fleet').open,
    ctx: (await import('/src/pad-state.js')).pad.context,
    lock: document.pointerLockElement === document.querySelector('canvas'),
  }));
  console.log('fleet closed', closed);
  assert.equal(closed.open, false, 'B closes the viewer');
  assert.equal(closed.ctx, 'foot', 'and hands the pad back to walking');
  assert.equal(closed.lock, true, 'with the view locked again');

  // ---- ship radio ---------------------------------------------------------
  await page.evaluate(() => window.NMS.teleport(0, 2.5));
  await page.waitForFunction(() => window.NMS.state === 'space', null, { timeout: 30000 });
  await wait(1500);
  const radioButton = await bound('KeyN', 'flight');
  if (radioButton != null) await tap(radioButton);
  else await page.evaluate(() => window.NMS.radio.open());
  await page.waitForFunction(() => document.body.classList.contains('radio-open'), null, { timeout: 10000 });
  await wait(600);
  await page.evaluate(() => { window.NMS.radio.setVolume(0.5); window.NMS.radio.setMuted(false); });
  const radio = () => page.evaluate(async () => {
    const s = window.NMS.radio.state();
    const cursor = document.querySelector('#ship-radio-panel .radio-track-row.is-cursor');
    return {
      ctx: (await import('/src/pad-state.js')).pad.context,
      open: window.NMS.radio.isOpen(), power: s.powerOn, playing: s.playing, volume: s.volume, muted: s.muted,
      mode: s.mode, acoustic: s.acousticMode, current: s.currentId, tracks: s.tracks.length,
      cursor: cursor ? Number(cursor.dataset.index) : -1, cursorId: cursor?.dataset.trackId || null,
      lyrics: document.querySelector('#ship-radio-panel [data-action="lyrics"]').getAttribute('aria-pressed'),
      legends: [...document.querySelectorAll('#ship-radio-panel .radio-pad-legend .kc')].filter((k) => k.getClientRects().length).length,
    };
  });
  const r0 = await radio();
  await page.screenshot({ path: `${out}/radio-open.png` });
  console.log('radio open', r0);
  assert.equal(r0.ctx, 'panel', 'the drawer takes the controller as a panel');
  assert.ok(r0.legends >= 10, 'the footer shows controller legends');

  await tap(B.DOWN);
  await tap(B.DOWN);
  const r1 = await radio();
  assert.equal(r1.cursor, (r0.cursor + 2) % r0.tracks, 'the d-pad moves the track cursor');
  await holdButton(B.DOWN, 900);
  const r2 = await radio();
  const held = (r2.cursor - r1.cursor + r0.tracks) % r0.tracks;
  assert.ok(held >= 3, 'holding the d-pad repeats: ' + held);
  await axes([0, -0.9, 0, 0]);
  await wait(120);
  await axes([0, 0, 0, 0]);
  await wait(200);
  const r3 = await radio();
  assert.equal(r3.cursor, (r2.cursor - 1 + r0.tracks) % r0.tracks, 'the left stick moves the cursor too');
  await tap(B.A);
  await wait(400);
  const r4 = await radio();
  assert.equal(r4.current, r3.cursorId, 'A plays the track under the cursor');
  assert.equal(r4.power, true, 'and powers the radio on');
  await page.screenshot({ path: `${out}/radio-playing.png` });

  await trigger(B.RT, 600);
  const louder = (await radio()).volume;
  await trigger(B.LT, 900);
  const quieter = (await radio()).volume;
  console.log('volume', { louder, quieter });
  assert.ok(louder > 0.62, 'RT turns the volume up');
  assert.ok(quieter < louder - 0.2, 'LT turns it down');

  const beforeX = await radio();
  await tap(B.X);
  const afterX = await radio();
  assert.notEqual(afterX.playing, beforeX.playing, 'X pauses / resumes');
  await tap(B.X);
  await tap(B.Y);
  const afterY = await radio();
  assert.notEqual(afterY.mode, beforeX.mode, 'Y cycles the play mode');
  await tap(B.RS);
  await wait(300);
  const lyricsOn = await radio();
  await page.screenshot({ path: `${out}/radio-lyrics.png` });
  await tap(B.RS);
  const lyricsOff = await radio();
  assert.equal(lyricsOn.lyrics, 'true', 'RS shows the lyrics');
  assert.equal(lyricsOff.lyrics, 'false', 'and back to the list');
  await tap(B.LS);
  const afterLS = await radio();
  assert.notEqual(afterLS.acoustic, beforeX.acoustic, 'LS switches hi-fi / cabin');
  await tap(B.RB);
  await wait(300);
  const afterRB = await radio();
  assert.notEqual(afterRB.current, r4.current, 'RB skips to another track');
  const mutedBefore = afterRB.muted;
  await tap(B.VIEW);
  const afterView = await radio();
  assert.equal(afterView.power, false, 'VIEW powers the radio off');
  assert.equal(afterView.muted, mutedBefore, 'and does not mute');
  assert.equal(afterView.open, true, 'nothing closed the drawer on the way');
  await tap(B.VIEW);
  assert.deepEqual(await padFocused('#ship-radio-panel'), [], 'no focus walk inside the drawer');
  await tap(B.B);
  await wait(400);
  const rEnd = await radio();
  console.log('radio closed', rEnd);
  assert.equal(rEnd.open, false, 'B closes the drawer');
  assert.equal(rEnd.ctx, 'flight', 'and the pad flies again');
  assert.deepEqual(errors, []);
  console.log('pad-panelstest: PASS');
} finally {
  await browser.close();
  server.close();
}
