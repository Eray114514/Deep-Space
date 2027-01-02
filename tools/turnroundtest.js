// All the way round, in the real game, with a mouse that is not locked: after a controller has been in hand, and in a
// browser that refuses the lock. On foot, and with the map on the wrist up.  node tools/turnroundtest.js
import assert from 'node:assert/strict';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame, patience } from './test-renderer.js';

const { server, port } = await startServer(0), browser = await launchTestBrowser(), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const WIDE = 1100, HIGH = 700, QUERY = 'nohero=1&scene=home&fresh=0&time=3.7&quality=performance';
try {
  for (const how of ['controller', 'refused']) {
    const page = await browser.newPage({ viewport: { width: WIDE, height: HIGH } }), errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript((how) => {
      const pad = { id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) };
      window.__axes = (v) => { pad.axes = v; pad.timestamp++; }; if (how === 'controller') Object.defineProperty(navigator, 'userActivation', { value: { isActive: false, hasBeenActive: false } });      // (the test's own calls count as a press)
      navigator.getGamepads = () => [how === 'controller' ? pad : null, null, null, null];
      if (how === 'refused') Element.prototype.requestPointerLock = () => Promise.reject(new DOMException('no', 'NotAllowedError'));
    }, how);
    await openTestGame(page, `http://127.0.0.1:${port}/?${QUERY}`); await page.waitForFunction(() => window.NMS?.booted && NMS.startupGates().loadingCleared && NMS._internals.departure?.stay?.inside, null, { timeout: 120000 * patience });
    const held = () => page.evaluate(() => !!document.pointerLockElement), yaw = () => page.evaluate(() => NMS._internals.departure.yaw);
    await page.evaluate(() => { const d = NMS._internals.departure; d.stay.putBack(d, { place: 'ring', at: [0, -1.2] }); d.yaw = 0; });
    if (how === 'controller') { await page.evaluate(() => __axes([0, 0, .9, 0])); await page.waitForFunction(() => document.pointerLockElement, null, { timeout: 20000 * patience }).catch(() => {}); await page.evaluate(() => __axes([0, 0, 0, 0])); await wait(300); }
    else for (let i = 0; i < 6 && !(await held()); i++) { await page.mouse.click(WIDE / 2, HIGH / 2); await wait(800); }
    assert.ok(await held(), `${how}: the game goes on as if the mouse were held; ${JSON.stringify(await page.evaluate(async () => { const { pad } = await import('/src/pad-state.js'); return { pad: pad.active, context: pad.context, body: document.body.className, activation: navigator.userActivation?.isActive, paused: !document.getElementById('pause-overlay').classList.contains('hidden') }; }))}`);
    const round = async (what) => {
      await page.mouse.move(WIDE / 2, HIGH / 2); await wait(150); const from = await yaw(); await page.mouse.move(WIDE - 1, HIGH / 2, { steps: 12 }); await wait(200); const across = Math.abs(await yaw() - from);
      const t = Date.now(); while (Math.abs(await yaw() - from) < 2 * Math.PI && Date.now() - t < 15000 * patience) await wait(100);
      const all = Math.abs(await yaw() - from); console.log(how, what, `across the window ${across.toFixed(2)}, in all ${all.toFixed(2)} rad`); assert.ok(all >= 2 * Math.PI, `${how}, ${what}: all the way round`);
      await page.mouse.move(WIDE / 2, HIGH / 2, { steps: 4 }); await wait(250); const still = await yaw(); await wait(500); assert.ok(Math.abs(await yaw() - still) < .02, 'and it stands still again');
    };
    await round('on foot'); await page.keyboard.press('Tab'); await page.waitForFunction(() => NMS.wrist.map.open >= 1, null, { timeout: 20000 * patience }); await round('with the wrist up');
    await page.screenshot({ path: `test-results/turnround-${how}.jpg`, type: 'jpeg', quality: 85 }).catch(() => {});
    if (how === 'controller') {
      // the right button, held, looks round as well, and only pressed it puts the map away
      const from = await yaw(); await page.mouse.down({ button: 'right' }); await page.mouse.move(WIDE / 2 + 200, HIGH / 2, { steps: 8 }); await page.mouse.up({ button: 'right' }); await wait(150); assert.ok(Math.abs(await yaw() - from) > .3, 'held, the right button turns'); assert.ok(await page.evaluate(() => NMS.wrist.map.wanted), 'and the map stays');
      await page.mouse.click(WIDE / 2, HIGH / 2, { button: 'right' }); await wait(150); assert.ok(!(await page.evaluate(() => NMS.wrist.map.wanted)), 'pressed, it puts it away');
      // and with that press the browser has taken the mouse, and keeps it
      await wait(1500); const after = await page.evaluate(() => ({ locked: !!document.pointerLockElement, virtual: document.body.classList.contains('pad-locked'), paused: !document.getElementById('pause-overlay').classList.contains('hidden') }));
      assert.deepEqual(after, { locked: true, virtual: false, paused: false }, 'the real lock takes over');
    }
    assert.deepEqual(errors, []); await page.close();
  }
  console.log('PASS: all the way round without a locked mouse');
} finally { await browser.close(); server.close(); }
