// The mouse that is kept for the game while it is fullscreen (src/soft-pointer.js): a real Chrome,
// really fullscreen, with Esc held by the Keyboard Lock and the mouse locked; the real index.html,
// style sheets and screens, with tools/ui-stage.js in place of src/main.js. No game and no GPU.
//   node tools/softpointertest.js [directory for pictures] [--only pause,settings,...]
// What Chrome itself draws over the page (its "hold Esc" notice) no headless browser shows. What
// is checked is its cause: that the browser's own lock is neither let go nor taken again.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { resolveSystemChromePath } from './browser.js';
import { startServer } from './server.js';

const args = process.argv.slice(2), at = args.indexOf('--only'), only = at < 0 ? null : args.splice(at, 2)[1].split(','), out = args[0];
if (out) mkdirSync(out, { recursive: true });
const { server, port } = await startServer(0), faults = [], backdrop = readFileSync('.github/readme/shafts.webp');
// (with its scroll bars, which a headless browser would leave out)
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || resolveSystemChromePath(), headless: true, args: ['--disable-gpu'], ignoreDefaultArgs: ['--hide-scrollbars'] });

async function stage(state, { full = true, raw = false } = {}) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, locale: 'zh-CN' }); page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => faults.push(`${state}: ${String(e.stack).slice(0, 400)}`));
  await page.route('**/src/main.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: "import '../tools/ui-stage.js';" }));
  await page.route('**/__backdrop', (route) => route.fulfill({ body: backdrop }));
  // The browser's own lock, counted beneath everything of the game.
  await page.addInitScript(() => {
    const D = Document.prototype, E = Element.prototype, { exitPointerLock: exit } = D, { requestPointerLock: ask } = E, held = Object.getOwnPropertyDescriptor(D, 'pointerLockElement').get;
    window.native = { raw: [], asked: 0, freed: 0, changed: 0, held: () => held.call(document), free: () => exit.call(document) };
    D.exitPointerLock = function () { native.freed++; return exit.call(this); };
    E.requestPointerLock = function (options) { native.asked++; native.raw.push(!!options?.unadjustedMovement); return ask.call(this, options); };
    window.addEventListener('pointerlockchange', (e) => { if (e.isTrusted) native.changed++; }, true);
    window.heard = []; document.addEventListener('pointerlockchange', () => heard.push(document.pointerLockElement ? 'locked' : 'free'));
    const pad = { id: 'Xbox', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) };
    window.padOn = () => { navigator.getGamepads = () => [pad, null, null, null]; }; window.padSet = (i, on) => { pad.buttons[i] = { pressed: on, touched: on, value: +on }; pad.timestamp++; };
  });
  await page.goto(`http://127.0.0.1:${port}/`); await page.waitForFunction(() => window.uiStage);
  await page.addStyleTag({ content: '#app { background: url(/__backdrop) center / cover; }' });
  await page.evaluate(async ([full, raw]) => {
    const [{ gamePrefs }, shell] = await Promise.all([import('/src/game-prefs.js'), import('/src/game-shell.js')]); window.shell = shell;
    // (a raw mouse would be the one on the desk of whoever owns this machine)
    const prefs = structuredClone(gamePrefs.get()); prefs.controls.rawMouse = raw; prefs.display.fullscreen = full; gamePrefs.set(prefs, { persist: false });
    const play = document.createElement('canvas'); play.id = 'play'; document.getElementById('app').append(play);
    for (const el of document.querySelectorAll('#hero-splash, #hero-overlay, #loading')) el.classList.add('hidden');
    window.addEventListener('click', () => { if (full) shell.enterFullscreen({ force: true }); }, { once: true, capture: true });
  }, [full, raw]);
  await page.mouse.click(800, 450); if (full) await page.waitForFunction(() => window.shell.escIsOurs());
  await page.evaluate(() => window.addEventListener('pointerdown', () => document.getElementById('play').requestPointerLock(), { once: true, capture: true }));
  await page.mouse.click(800, 450); await page.waitForFunction(() => document.pointerLockElement?.id === 'play'); await page.waitForTimeout(350);

  // The real mouse only tells how far it went: where the drawn pointer is, is for the page to say.
  const real = { x: 800, y: 450 }, me = {
    page, run: (fn, arg) => page.evaluate(fn, arg), wait: (ms) => page.waitForTimeout(ms),
    spot: () => page.evaluate(() => { const m = new DOMMatrix(getComputedStyle(document.getElementById('soft-pointer')).transform); return { x: m.e, y: m.f }; }),
    async to(x, y, steps = 4) {
      for (let n = 0; n < 6; n++) {
        const now = await me.spot(), dx = x - now.x, dy = y - now.y; if (Math.hypot(dx, dy) < 1) return;
        const k = Math.min(1, 240 / Math.hypot(dx, dy)); real.x += dx * k; real.y += dy * k; await page.mouse.move(real.x, real.y, { steps }); await me.wait(30);
      }
      const now = await me.spot(); assert.ok(Math.hypot(x - now.x, y - now.y) < 2, `the pointer is at ${now.x}, ${now.y}, not ${x}, ${y}`);
    },
    box: async (selector, n = 0) => { const box = await page.locator(selector).nth(n).boundingBox(); assert.ok(box, `${selector} is there`); return box; },
    async over(selector, { n = 0, fx = .5, fy = .5 } = {}) { const b = await me.box(selector, n); await me.to(b.x + b.width * fx, b.y + b.height * fy); return b; },
    async click(selector, how) { await me.over(selector, how); await page.mouse.down(); await page.mouse.up(); await me.wait(60); },
    lower: async () => { await page.evaluate(() => document.exitPointerLock()); await me.wait(60); },
    take: async () => { await page.evaluate(() => document.getElementById('play').requestPointerLock()); await me.wait(60); },
    kept: () => page.evaluate(() => ({ page: document.pointerLockElement?.id ?? null, browser: native.held()?.id ?? null, asked: native.asked, freed: native.freed, changed: native.changed, shown: !!document.querySelector('#soft-pointer:popover-open') })),
    shot: (name) => out && page.screenshot({ path: `${out}/${name}.png` }),
  };
  await page.evaluate((s) => window.uiStage.show(s), state); await me.wait(1300);
  return me;
}
const KEPT = { page: null, browser: 'play', asked: 1, freed: 0, changed: 1, shown: true };
const tests = {
  // Menus that open and close: the browser hears nothing of it.
  async pause() {
    const s = await stage('pause');
    for (let i = 0; i < 6; i++) { await s.lower(); assert.deepEqual(await s.kept(), KEPT); await s.take(); assert.deepEqual(await s.kept(), { ...KEPT, page: 'play', shown: false }); }
    assert.deepEqual(await s.run(() => heard.splice(0)), ['locked', ...Array(6).fill(['free', 'locked']).flat()]);
    // asked for and let go in one breath, and the other way round
    await s.run(() => { const play = document.getElementById('play'); document.exitPointerLock(); play.requestPointerLock(); }); await s.wait(40); assert.equal((await s.kept()).page, 'play');
    await s.run(() => { document.exitPointerLock(); }); await s.wait(40); await s.run(() => { document.getElementById('play').requestPointerLock(); document.exitPointerLock(); }); await s.wait(40); assert.deepEqual(await s.kept(), KEPT);
    assert.equal(await s.run(() => document.activeElement?.id), 'resume-btn');
    await s.over('#pause-settings-btn'); assert.ok(await s.run(() => document.getElementById('pause-settings-btn').classList.contains('is-current') && document.getElementById('pause-settings-btn').matches('[data-over]')));
    await s.shot('pause'); await s.click('#pause-settings-btn'); await s.wait(600); assert.ok(await s.run(() => !document.getElementById('graphics-settings-panel').classList.contains('hidden')), 'a click opens the settings');
    // a key on what has the focus clicks once, as ever
    await s.run(() => { window.hits = 0; const b = document.getElementById('graphics-settings-default'); b.addEventListener('click', (e) => { hits++; e.stopImmediatePropagation(); }, true); b.focus(); }); await s.page.keyboard.press('Enter'); assert.equal(await s.run(() => hits), 1);
    await s.page.close();
  },
  async settings() {
    const s = await stage('settings-audio'); await s.lower();
    const row = '.gfx-list [data-setting="audio.master"]', value = () => s.run((r) => document.querySelector(`${r} input`).valueAsNumber, row), box = await s.box(`${row} input`), first = await value();
    await s.run((r) => { window.told = []; const input = document.querySelector(`${r} input`); for (const type of ['input', 'change']) input.addEventListener(type, () => told.push(type)); }, row);
    await s.to(box.x + box.width * .25, box.y + box.height / 2); await s.page.mouse.down(); await s.wait(50); const low = await value(); await s.to(box.x + box.width * .7, box.y + 30); const high = await value(); await s.page.mouse.up(); await s.wait(80);
    assert.ok(Math.abs(low - 25) <= 5 && Math.abs(high - 70) <= 5, `slider: ${first}, ${low}, ${high}`); assert.equal(await s.run(() => told.at(-1)), 'change'); assert.equal(await s.run(() => told.filter((t) => t === 'change').length), 1);
    await s.to(box.x + box.width * .4, box.y + 30); assert.equal(await value(), high, 'let go, it stays'); await s.shot('settings');
    // a row of choices, by its arrows; the row under the pointer is the chosen one
    await s.click('[data-tab="controls"]'); const raw = '[data-setting="controls.rawMouse"]', said = () => s.run((r) => document.querySelector(`${r} strong`).textContent, raw), was = await said(); await s.click(`${raw} i`, { n: 1 }); assert.notEqual(await said(), was); await s.click(`${raw} i`); assert.equal(await said(), was);
    assert.ok(await s.run((r) => document.querySelector(r).classList.contains('selected'), raw));
    // a key bound anew
    await s.run(() => document.querySelector('[data-setting^="bind."]').scrollIntoView({ block: 'center' })); await s.wait(150); const bind = '[data-setting="bind.KeyW"]'; await s.run((b) => document.querySelector(b).scrollIntoView({ block: 'center' }), bind); await s.wait(150);
    await s.click(bind); assert.ok(await s.run((b) => document.querySelector(b).classList.contains('capturing'), bind)); await s.page.keyboard.press('KeyJ'); assert.equal(await s.run((b) => document.querySelector(`${b} kbd`).textContent, bind), 'J');
    // the wheel, in steps that run into each other
    await s.run(() => { document.querySelector('.gfx-list').scrollTop = 0; window.tops = []; const note = () => { tops.push(document.querySelector('.gfx-list').scrollTop); requestAnimationFrame(note); }; note(); }); await s.over('.gfx-list'); await s.page.mouse.wheel(0, 120); await s.page.mouse.wheel(0, 120); await s.wait(700);
    const tops = await s.run(() => tops), steps = tops.slice(1).map((t, i) => t - tops[i]).filter((d) => d > .2); assert.ok(Math.abs(tops.at(-1) - 240) < 2, `scrolled to ${tops.at(-1)}`); assert.ok(steps.length > 6 && Math.max(...steps) < 120, `smoothly: ${steps.map((d) => Math.round(d))}`);
    // its scroll bar
    const list = await s.box('.gfx-list'); await s.to(list.x + list.width - 4, list.y + 60); await s.page.mouse.down(); const bar = await s.run(() => document.querySelector('.gfx-list').scrollTop); await s.to(list.x + list.width - 4, list.y + 200); await s.page.mouse.up(); assert.ok(await s.run(() => document.querySelector('.gfx-list').scrollTop) > bar + 60, 'the bar drags');
    assert.equal((await s.kept()).changed, 1); await s.page.close();
  },
  // :hover of the style sheets, and what lies under a pointer that does not move
  async hover() {
    const s = await stage('pause'); await s.run(() => {
      const style = document.createElement('style'); style.id = 'late'; style.textContent = '@media all { #probe:hover { color: rgb(1, 2, 3); } #probe:not(:hover) { opacity: .5; } } #probe:active { outline: 3px solid red; } #probe:focus-visible { background: rgb(9, 9, 9); }';
      document.head.append(style); document.body.insertAdjacentHTML('beforeend', '<button id="probe" style="position:fixed;z-index:99999;left:900px;top:300px;width:200px;height:80px">x</button><label id="lab" style="position:fixed;z-index:99999;left:900px;top:400px"><input type="checkbox" id="tick"> tick</label>');
      window.log = []; for (const type of ['pointerover', 'mouseover', 'pointerenter', 'mouseenter', 'pointerleave', 'mouseleave', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'wheel']) document.getElementById('probe').addEventListener(type, (e) => log.push(type + (e.detail && /^(click|mousedown)/.test(type) ? e.detail : '')));
    });
    await s.lower(); const look = () => s.run(() => { const c = getComputedStyle(document.getElementById('probe')); return [c.color === 'rgb(1, 2, 3)', c.opacity === '1', c.outlineStyle === 'solid', c.backgroundColor === 'rgb(9, 9, 9)']; });
    await s.wait(500); assert.deepEqual(await look(), [false, false, false, false]); await s.page.keyboard.press('Shift'); await s.page.keyboard.press('KeyQ'); await s.over('#probe'); assert.deepEqual(await look(), [true, true, false, false]);
    await s.page.mouse.down(); assert.deepEqual(await look(), [true, true, true, false], 'pressed, and no ring of the keyboard about it'); assert.equal(await s.run(() => document.activeElement.id), 'probe'); await s.page.mouse.up(); await s.page.mouse.down(); await s.page.mouse.up(); await s.page.mouse.click(0, 0, { button: 'right' }).catch(() => {});
    await s.wait(60); const log = await s.run(() => log); assert.deepEqual(log.slice(0, 15), ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointerdown', 'mousedown1', 'pointerup', 'mouseup', 'click1', 'pointerdown', 'mousedown2', 'pointerup', 'mouseup', 'click2', 'dblclick'], log.join(' '));
    await s.page.close(); const q = await stage('pause'); await q.lower(); await q.to(1000, 500);
    await q.run(() => document.body.insertAdjacentHTML('beforeend', '<button id="late" style="position:fixed;z-index:99999;left:900px;top:450px;width:200px;height:100px" onmouseenter="window.came=1">x</button>')); await q.wait(250); assert.ok(await q.run(() => window.came && document.getElementById('late').matches('[data-over]')), 'it came to lie under the pointer');
    await q.run(() => document.getElementById('late').remove()); await q.wait(200); assert.ok(await q.run(() => document.querySelectorAll('[data-over]').length > 0));
    await q.run(() => document.body.insertAdjacentHTML('beforeend', '<div style="position:fixed;z-index:99999;left:900px;top:600px;background:#222"><label id="lab"><input type="checkbox" id="tick"> tick it</label><details id="more"><summary>more</summary>x</details><button id="off" disabled onclick="window.bad=1">off</button></div>'));
    await q.click('#lab', { fx: .8 }); await q.click('#more summary'); await q.click('#off'); assert.deepEqual(await q.run(() => [document.getElementById('tick').checked, document.getElementById('more').open, !!window.bad]), [true, true, false]);
    // the right button brings no menu of the browser, but what asks for one hears of it
    await q.run(() => { window.menu = 0; document.addEventListener('contextmenu', (e) => { menu += e.defaultPrevented ? 1 : 10; }); }); await q.page.mouse.down({ button: 'right' }); await q.page.mouse.up({ button: 'right' }); assert.equal(await q.run(() => menu), 1); await q.page.close();
  },
  async text() {
    const s = await stage('cloud'); await s.lower(); await s.wait(200); await s.run(() => document.activeElement.blur()); await s.click('#cloud input'); assert.ok(await s.run(() => document.activeElement.matches('#cloud input'))); await s.page.keyboard.type('nova@example.com'); assert.equal(await s.run(() => document.activeElement.value), 'nova@example.com'); await s.shot('cloud'); await s.page.close();
    const m = await stage('starmap'); await m.run(() => { uiStage.made.map.buildGalaxy = () => {}; });   // (there is no galaxy here to look through)
    await m.lower(); await m.click('#sm-search'); assert.equal(await m.run(() => document.activeElement.id), 'sm-search'); await m.page.keyboard.type('alpha beta'); const field = await m.box('#sm-search'), picked = () => m.run(() => { const f = document.getElementById('sm-search'); return f.value.slice(f.selectionStart, f.selectionEnd); });
    await m.to(field.x + 12, field.y + field.height / 2); await m.page.mouse.down(); await m.page.mouse.up(); await m.page.keyboard.type('X'); assert.match(await m.run(() => document.getElementById('sm-search').value), /^.{1,3}X/, 'the caret goes where it was clicked'); await m.wait(600);
    await m.page.mouse.down(); await m.page.mouse.up(); await m.page.mouse.down(); await m.page.mouse.up(); assert.match(await picked(), /^\w+$/, 'two clicks take a word'); await m.wait(600);
    await m.to(field.x + 4, field.y + 20); await m.page.mouse.down(); await m.to(field.x + 60, field.y + 20); await m.page.mouse.up(); assert.ok((await picked()).length > 3, 'dragged over'); assert.equal(await m.run(() => getComputedStyle(document.getElementById('sm-search')).cursor), 'text'); await m.shot('starmap');
    await m.to(field.x + field.width - 5, field.y + field.height / 2); await m.page.mouse.down(); await m.page.mouse.up(); assert.equal(await m.run(() => document.getElementById('sm-search').value), '', 'its cross empties it'); await m.click('#sm-modeBar .modeBack'); await m.page.close();
  },
  async list() {
    const s = await stage('starmap-body'); await s.lower(); const menu = '#sm-arrival'; await s.run((m) => { window.chosen = []; document.querySelector(m).addEventListener('change', (e) => chosen.push(e.target.selectedIndex)); }, menu);
    const many = await s.run((m) => document.querySelector(m).options.length, menu); assert.ok(many > 1); await s.click(menu); assert.ok(await s.page.isVisible('#soft-list')); await s.over('#soft-list > div', { n: many - 1 }); await s.wait(60); await s.shot('list'); await s.click('#soft-list > div', { n: many - 1 });
    assert.deepEqual(await s.run(() => chosen), [many - 1]); assert.equal(await s.page.locator('#soft-list').count(), 0);
    await s.click(menu); await s.page.keyboard.press('ArrowUp'); await s.page.keyboard.press('Enter'); assert.deepEqual(await s.run(() => chosen), [many - 1, many - 2]); await s.click(menu); await s.page.keyboard.press('Escape'); assert.equal(await s.page.locator('#soft-list').count(), 0); await s.click(menu); await s.to(800, 300); await s.page.mouse.down(); await s.page.mouse.up(); assert.equal(await s.page.locator('#soft-list').count(), 0); await s.page.close();
  },
  // What holds on to the pointer while it is dragged
  async drag() {
    const s = await stage('photo-lens'); await s.lower(); await s.run(() => { window.caught = []; for (const type of ['gotpointercapture', 'lostpointercapture', 'pointerup', 'click']) document.addEventListener(type, (e) => caught.push(`${type}:${e.target.className.split(' ')[0]}`), true); });
    await s.to(760, 300); const stageOf = await s.run(() => document.querySelector('[data-over]:last-of-type') && document.elementFromPoint(760, 300).className); await s.page.mouse.down(); await s.to(900, 420); const holding = await s.run(() => document.querySelector('.is-dragging')?.className ?? null); await s.shot('photo-drag'); const panel = await s.box('.pm-slider'); await s.to(panel.x + panel.width / 2, panel.y + 5); assert.ok(await s.run(() => !!document.querySelector('.is-dragging'))); await s.page.mouse.up(); await s.wait(60);
    assert.ok(holding, `held by ${stageOf}`); assert.equal(await s.run(() => document.querySelector('.is-dragging')), null); const caught = await s.run(() => caught.map((c) => c.split(':')[0])); assert.deepEqual(caught.slice(0, 3), ['gotpointercapture', 'pointerup', 'lostpointercapture'], caught.join(' '));
    const b = await s.over('.pm-slider', { fx: .2 }); const v = () => s.run(() => document.querySelector('.pm-slider').value), a = await v(); await s.page.mouse.down(); await s.to(b.x + b.width * .8, b.y + 5); await s.page.mouse.up(); assert.notEqual(await v(), a); await s.shot('photo'); await s.page.close();
    const r = await stage('radio'); await r.lower(); const vol = await r.over('.radio-vol-slider', { fx: .5 }); await r.page.mouse.down(); await r.to(vol.x + vol.width * .1, vol.y + 9); await r.page.mouse.up(); assert.ok(await r.run(() => Number(document.querySelector('.radio-vol-slider').value)) < 20); await r.shot('radio'); await r.page.close();
    // a dialog of the browser's top layer: the pointer lies on it, not under
    const f = await stage('ship-file'); await f.lower(); await f.wait(300); assert.ok(await f.run(() => !!document.querySelector('dialog[open]'))); await f.click('[data-view]', { n: 2 }); const turned = await f.run(() => document.querySelectorAll('[data-view]')[2].matches('.active, [aria-pressed="true"], .is-selected')); assert.ok(turned, 'another view'); const ship = await f.box('.fleet-stage canvas'); await f.to(ship.x + ship.width / 2, ship.y + ship.height / 2); await f.page.mouse.down(); await f.to(ship.x + ship.width / 2 + 120, ship.y + ship.height / 2); await f.shot('ship-file'); await f.page.mouse.up(); await f.click('[data-close]'); await f.wait(600); assert.equal(await f.run(() => !!document.querySelector('dialog[open]')), false); await f.page.close();
  },
  async farshore() {
    const s = await stage('farshore-chat'); await s.lower(); const row = async (n) => { const list = s.page.locator('.fs-list button'); return list.nth(n); }; await (await row(0)).waitFor(); await s.over('.fs-list button', { n: 2 }); await s.wait(250); await s.shot('farshore'); await s.click('.fs-list button', { n: 2 }); await s.wait(300); assert.ok(await s.run(() => document.querySelectorAll('.fs-list button')[2].matches('.is-selected')), 'another letter');
    await s.page.close(); const t = await stage('farshore-talk'); await t.lower(); await t.over('.fs-page'); await t.page.mouse.wheel(0, 300); await t.wait(500); assert.ok(await t.run(() => [...document.querySelectorAll('.fs-page, .fs-list')].some((el) => el.scrollTop > 20) || [...document.querySelectorAll('.fs-page')].every((el) => el.scrollHeight <= el.clientHeight + 2))); await t.shot('farshore-talk'); await t.page.close();
    const a = await stage('album-photos'); await a.lower(); await a.wait(500); await a.over('.album-body button', { n: 2 }); await a.wait(200); await a.shot('album'); await a.click('.album-body button', { n: 2 }); await a.wait(400); await a.shot('album-photo'); assert.ok(await a.run(() => document.activeElement !== document.body && !document.activeElement.matches(':focus-visible')), 'no ring of the keyboard after a press'); assert.ok(await a.page.locator('.album-after, .album-before').count()); await a.page.close();
  },
  // The browser takes the mouse back: its own pointer serves, until the game has the mouse again.
  async lost() {
    const s = await stage('pause'); await s.lower(); await s.over('#pause-settings-btn'); await s.run(() => native.free()); await s.page.waitForFunction(() => !native.held()); await s.wait(60);
    assert.equal((await s.kept()).shown, false); assert.equal(await s.run(() => document.querySelectorAll('[data-over], [data-under], [data-press]').length), 0); assert.deepEqual(await s.run(() => heard), ['locked', 'free'], 'the page knew it was free');
    await s.page.mouse.move(300, 300); await s.page.hover('#pause-map-btn'); assert.ok(await s.run(() => document.getElementById('pause-map-btn').matches(':hover.is-current'))); await s.page.click('#pause-settings-btn'); await s.wait(500); assert.ok(await s.run(() => !document.getElementById('graphics-settings-panel').classList.contains('hidden')));
    // taken again with a click, it is kept again
    await s.run(() => window.addEventListener('pointerdown', () => document.getElementById('play').requestPointerLock(), { once: true, capture: true })); await s.page.mouse.click(1500, 850); await s.page.waitForFunction(() => document.pointerLockElement?.id === 'play'); await s.lower(); const again = await s.kept(); assert.deepEqual([again.page, again.browser, again.shown], [null, 'play', true]);
    // out of fullscreen the mouse is really free
    await s.run(() => document.exitFullscreen()); await s.page.waitForFunction(() => !native.held()); await s.wait(60); assert.equal((await s.kept()).shown, false); await s.page.close();
  },
  async window() {
    const s = await stage('pause', { full: false }); assert.equal(await s.run(() => document.fullscreenElement), null); await s.lower(); await s.page.waitForFunction(() => !native.held()); const { asked, freed, browser: held } = await s.kept(); assert.deepEqual([asked, freed, held], [1, 1, null]); assert.equal(await s.page.locator('#soft-pointer').count(), 0); await s.page.click('#pause-settings-btn'); await s.wait(400); assert.ok(await s.run(() => !document.getElementById('graphics-settings-panel').classList.contains('hidden'))); await s.page.close();
  },
  // A raw mouse is read as the system's own while there is a pointer, and raw again in the game, and the lock is not let go for it.
  // (Where the pointer goes is not looked at: a raw mouse is the one on the desk, even for a browser without a window.)
  async raw() {
    const s = await stage('pause', { raw: true }); for (let i = 0; i < 4; i++) { await s.lower(); await s.wait(80); assert.deepEqual([(await s.kept()).page, (await s.kept()).browser], [null, 'play']); await s.take(); await s.wait(80); assert.equal((await s.kept()).page, 'play'); }
    const { freed, lost } = await s.run(() => ({ freed: native.freed, lost: !native.held() })); assert.deepEqual([freed, lost], [0, false]); assert.deepEqual(await s.run(() => native.raw), [true, ...Array(4).fill([false, true]).flat()]); assert.equal(await s.run(() => heard.filter((h) => h === 'free').length), 4, 'nothing the page would take for a loss'); await s.page.close();
  },
  // A controller puts the pointer away, and the mouse brings it back.
  async pad() {
    const s = await stage('pause'); await s.lower(); await s.over('#pause-map-btn'); await s.run(() => window.padOn()); await s.run(() => window.padSet(13, true)); await s.wait(120); await s.run(() => window.padSet(13, false)); await s.wait(250); const seen = () => s.run(() => [document.body.classList.contains('input-gamepad'), [...document.getElementById('soft-pointer').children].some((c) => c.style.display === 'block'), document.querySelectorAll('[data-over]').length]);
    assert.deepEqual(await seen(), [true, false, 0]); await s.shot('pad'); await s.page.mouse.move(420, 360, { steps: 6 }); await s.wait(200); const now = await seen(); assert.deepEqual(now.slice(0, 2), [false, true]); assert.ok(now[2] > 0);
    // with the controller the game has its mouse back without asking the browser
    await s.run(() => window.padSet(13, true)); await s.wait(120); await s.run(() => window.padSet(13, false)); await s.take(); const k = await s.kept(); assert.deepEqual([k.page, k.asked, k.shown], ['play', 1, false]); await s.page.close();
  },
};
let failed = 0;
try {
  for (const [name, test] of Object.entries(tests)) { if (only && !only.includes(name)) continue; try { await test(); console.log('ok  ', name); } catch (error) { failed++; console.error('FAIL', name, '\n', String(error.stack).split('\n').slice(0, 14).join('\n')); } }
  assert.deepEqual(faults, []);
} finally { await browser.close(); server.close(); }
if (failed) process.exitCode = 1; else console.log('The pointer that is drawn: all right.');
