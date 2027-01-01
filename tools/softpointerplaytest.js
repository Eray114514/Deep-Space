// The pointer that is drawn (src/soft-pointer.js) in the whole game: really fullscreen, the mouse
// locked as a player locks it. Menus are opened and closed in port and in space, and after each
// the view is where it was, no key sticks, and the browser has heard nothing of it.
//   node tools/softpointerplaytest.js [directory for pictures] [--only port,space]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame, patience } from './test-renderer.js';

const args = process.argv.slice(2), at = args.indexOf('--only'), only = at < 0 ? ['port', 'space'] : args.splice(at, 2)[1].split(','), out = args[0] ?? 'test-results/softpointer'; mkdirSync(out, { recursive: true });
const { server, port } = await startServer(0), browser = await launchTestBrowser({ headless: true }), errors = [], wait = (ms) => new Promise((done) => setTimeout(done, ms));
let page, real;
async function open(query) {
  page = await browser.newPage({ viewport: { width: 1600, height: 900 }, locale: 'zh-CN' }); page.on('pageerror', (e) => { errors.push(String(e.stack).slice(0, 300)); console.log('PAGEERROR', errors.at(-1)); });
  await page.addInitScript(() => {
    const D = Document.prototype, E = Element.prototype, { exitPointerLock: exit } = D, { requestPointerLock: ask } = E, held = Object.getOwnPropertyDescriptor(D, 'pointerLockElement').get;
    window.native = { asked: 0, freed: 0, changed: 0, held: () => held.call(document) };
    D.exitPointerLock = function () { native.freed++; return exit.call(this); }; E.requestPointerLock = function (o) { native.asked++; return ask.call(this, o); };
    window.addEventListener('pointerlockchange', (e) => { if (e.isTrusted) native.changed++; }, true);
  });
  await openTestGame(page, `http://127.0.0.1:${port}/?quality=performance&${query}`);
  // (a raw mouse would be the one on the desk of whoever owns this machine)
  await page.evaluate(async () => { const { gamePrefs } = await import('/src/game-prefs.js'), p = structuredClone(gamePrefs.get()); p.controls.rawMouse = false; gamePrefs.set(p, { persist: false }); window.shell = await import('/src/game-shell.js'); });
  real = { x: 800, y: 450 };
}
const until = async (what, fn, arg, ms = 30000) => { try { await page.waitForFunction(fn, arg, { timeout: ms * patience }); } catch { await picture('failed'); throw new Error(`waited in vain: ${what}; ${JSON.stringify(await facts())}`); } };
const picture = (name) => page.screenshot({ path: `${out}/game-${name}.png`, timeout: 60000 }).catch(() => console.log('no picture', name));
const facts = () => page.evaluate(() => ({ state: NMS.state, paused: NMS.paused, page: document.pointerLockElement?.localName ?? null, browser: native.held()?.localName ?? null, asked: native.asked, freed: native.freed, changed: native.changed, shown: !!document.querySelector('#soft-pointer:popover-open'), full: !!document.fullscreenElement, ours: shell.escIsOurs() }));
const press = async (key, ms = 90) => { await page.keyboard.down(key); await wait(ms); await page.keyboard.up(key); await wait(120); };
// the mouse only tells how far it went
const shove = async (dx, dy, steps = 4) => {
  if (real.x + dx < 40 || real.x + dx > 1560 || real.y + dy < 40 || real.y + dy > 860) { const d = { x: 800 - real.x, y: 450 - real.y }; real.x = 800; real.y = 450; await page.mouse.move(800, 450); if (await page.evaluate(() => !!document.querySelector('#soft-pointer:popover-open'))) return d; }
  real.x += dx; real.y += dy; await page.mouse.move(real.x, real.y, { steps }); return null;
};
const spot = () => page.evaluate(() => { const m = new DOMMatrix(getComputedStyle(document.getElementById('soft-pointer')).transform); return { x: m.e, y: m.f }; });
const to = async (x, y) => { for (let n = 0; n < 14; n++) { const now = await spot(), dx = x - now.x, dy = y - now.y, far = Math.hypot(dx, dy); if (far < 1.5) return; const k = Math.min(1, 200 / far); await shove(dx * k, dy * k); await wait(40); } throw new Error(`the pointer does not get to ${x}, ${y}: ${JSON.stringify(await spot())}`); };
const over = async (selector, n = 0) => { const box = await page.locator(selector).nth(n).boundingBox(); assert.ok(box, `${selector} is there`); await to(box.x + box.width / 2, box.y + box.height / 2); await wait(120); };
const hit = async (selector, n = 0) => { await over(selector, n); await page.mouse.down(); await wait(60); await page.mouse.up(); await wait(150); };
const isKept = async (what) => { await until(`${what}: the pointer`, () => !!document.querySelector('#soft-pointer:popover-open')); const f = await facts(); assert.deepEqual([f.page, f.browser, f.asked, f.freed, f.changed], [null, 'canvas', 1, 0, 1], `${what}: ${JSON.stringify(f)}`); };
const isBack = async (what) => { await until(`${what}: back in the game`, () => document.pointerLockElement?.localName === 'canvas' && !NMS.paused); await wait(250); const f = await facts(); assert.deepEqual([f.browser, f.asked, f.freed, f.changed, f.shown], ['canvas', 1, 0, 1, false], `${what}: ${JSON.stringify(f)}`); };

const run = {
  // from the title, as a player comes
  async port() {
    await open('home=0'); await page.waitForSelector('#hero-splash:not(.hidden)', { timeout: 120000 * patience }); await wait(900); await page.mouse.click(800, 450); await page.waitForSelector('#hero-overlay:not(.hidden)', { timeout: 20000 * patience }); await wait(1800); const start = await page.locator('#hero-start-btn').boundingBox(); real = { x: start.x + 40, y: start.y + start.height / 2 }; await page.mouse.click(real.x, real.y);
    await until('the port', () => NMS.state === 'hangar' && !NMS._internals.arrival && shell.escIsOurs() && document.pointerLockElement, null, 120000); await wait(2500); console.log('in port', JSON.stringify(await facts())); await shove(1, 1);
    const d = () => page.evaluate(() => { const p = NMS._internals.departure; return { yaw: p.yaw, pitch: p.pitch, x: p.eye.x, z: p.eye.z }; }), same = (a, b, what) => assert.ok(Math.abs(a.yaw - b.yaw) < 2e-3 && Math.abs(a.pitch - b.pitch) < 2e-3, `${what}: the view leapt from ${JSON.stringify(a)} to ${JSON.stringify(b)}`), still = async (what) => { await wait(500); const a = await d(); await wait(400); const b = await d(); assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < .01, `${what}: a key sticks`); };
    const a = await d(); await shove(120, 0); await wait(200); const b = await d(); assert.ok(Math.abs(a.yaw - b.yaw) > .02, 'the mouse turns the view');
    // Esc with a key held down, let go in the menu
    await page.keyboard.down('w'); await wait(300); await press('Escape'); await until('the pause menu', () => NMS.paused && !document.getElementById('pause-overlay').classList.contains('hidden')); await wait(500); await isKept('pause'); const c = await d(); await page.keyboard.up('w'); await over('#pause-settings-btn'); await picture('pause');
    await hit('#pause-settings-btn'); await until('the settings', () => !document.getElementById('graphics-settings-panel').classList.contains('hidden')); await wait(500); await hit('[data-tab="audio"]'); await wait(200); await over('.gfx-list [data-setting="audio.music"] input'); await page.mouse.down(); const s = await spot(); await to(s.x - 60, s.y); await page.mouse.up(); await wait(100); await picture('settings'); await press('Escape'); await wait(500); if (await page.evaluate(() => !document.getElementById('graphics-settings-panel').classList.contains('hidden'))) await press('Escape');
    await hit('#pause-album-btn'); await until('the album', () => document.querySelector('.album:not(.hidden)')); await wait(700); await picture('album'); await press('Escape'); await wait(700);
    await isKept('pause still'); await hit('#resume-btn'); await isBack('the menu closed'); same(c, await d(), 'resume'); await still('resume'); await page.keyboard.down('w'); await wait(400); await page.keyboard.up('w'); const e = await d(); assert.ok(Math.hypot(e.x - c.x, e.z - c.z) > .1, 'and it still walks'); const f = await d(); await shove(90, 0); await wait(200); assert.ok(Math.abs((await d()).yaw - f.yaw) > .015, 'and looks about');
    // Farshore, at the desk
    const stand = (x, z, yaw) => page.evaluate(([x, z, yaw]) => { const p = NMS._internals.departure; p.velocity.setScalar(0); p.eye.x = x; p.eye.z = z; p.yaw = yaw; p.pitch = .07; }, [x, z, yaw]); await stand(0, -190, 0); await wait(300); await stand(-5.84, -189.81, -.83); await until('the desk', () => NMS._internals.departure.atDispatch()); await wait(400);
    for (let n = 0; n < 3; n++) { const g = await d(); await press('KeyF'); await until('Farshore', () => NMS._internals.farshore.isOpen && !!document.querySelector('.fs-list')); await wait(700); await isKept('Farshore'); if (!n) { await over('.fs-list button', 1); await picture('farshore'); await hit('.fs-list button', 1); await over('.fs-list'); await page.mouse.wheel(0, 240); await wait(500); } await press('Escape'); await until('put away', () => !NMS._internals.farshore.isOpen); await isBack('Farshore closed'); same(g, await d(), 'Farshore'); }
    await still('Farshore'); await picture('back'); await page.close();
  },
  async space() {
    await open('nohero=1'); await page.waitForFunction(() => NMS.startupGates().loadingCleared, null, { timeout: 120000 * patience }); await wait(800); await page.mouse.click(800, 450); await until('the mouse', () => document.pointerLockElement); await page.evaluate(() => window.addEventListener('mousedown', () => shell.enterFullscreen({ force: true }), { once: true, capture: true })); await page.mouse.click(800, 450); await until('fullscreen', () => shell.escIsOurs()); await wait(800); console.log('in space', JSON.stringify(await facts()));
    const q = () => page.evaluate('NMS._internals.nav.quat.toArray()'), turn = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a.reduce((sum, v, i) => sum + v * b[i], 0)))) * 57.3; await wait(1500); const idle = turn(await q(), (await wait(700), await q())); console.log('left alone it turns', idle.toFixed(3), 'degrees');
    for (let n = 0; n < 2; n++) {
      const a = await q(); await press('KeyM'); await until('the star map', () => document.body.classList.contains('starmap-open') && document.getElementById('sm-search')); await wait(2200); await isKept('the star map');
      if (!n) { await to(900, 420); await page.mouse.down(); await to(1000, 480); await page.mouse.up(); await page.mouse.wheel(0, -240); await wait(500); await hit('#sm-search'); await page.keyboard.type('ab'); assert.equal(await page.evaluate(() => document.getElementById('sm-search').value), 'ab'); await picture('starmap'); await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace'); await to(900, 500); await page.mouse.down(); await page.mouse.up(); await wait(200); }
      await page.evaluate(() => document.activeElement?.blur?.()); for (let k = 0; k < 4 && await page.evaluate(() => document.body.classList.contains('starmap-open')); k++) { await press('Escape'); await wait(1300); } await isBack('the map closed'); const by = turn(a, await q()); assert.ok(by < .6, `the ship turned by ${by} degrees`);
    }
    const b = await q(); await press('KeyN'); await until('the radio', () => !!document.querySelector('.radio-vol-slider')?.offsetParent); await wait(900); await isKept('the radio'); await over('.radio-vol-slider'); await picture('radio'); await press('Escape'); await isBack('the radio closed'); assert.ok(turn(b, await q()) < .6);
    await press('KeyP'); await until('photo mode', () => !!document.querySelector('.pm-slider')?.offsetParent); await wait(1200); await isKept('photo mode'); await to(1000, 400); await page.mouse.down(); await to(1120, 430); await page.mouse.up(); await picture('photo'); await press('Escape'); await isBack('photo mode closed');
    const c = await q(); await press('Escape'); await until('the pause menu', () => NMS.paused); await wait(700); await isKept('pause'); await hit('#resume-btn'); await isBack('on'); assert.ok(turn(c, await q()) < .6); const e = await q(); await shove(140, 0); await wait(500); assert.ok(turn(e, await q()) > .4, 'the mouse flies the ship'); await page.close();
  },
};
try { for (const name of only) { await run[name](); console.log('ok  ', name); } assert.deepEqual(errors, []); console.log('The pointer that is drawn, in the game: all right.'); } finally { await browser.close(); server.close(); }
