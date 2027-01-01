// The panels of the game opened, closed, turned round halfway and hurried, in a real browser over the game's own
// page: what is closed is closed at once, and nothing is left of it a moment later. No game, no GPU.
//   node tools/panelmotiontest.js
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { resolveSystemChromePath } from './browser.js';
import { startServer } from './server.js';

const { server, port } = await startServer(0), browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || resolveSystemChromePath(), headless: true, args: ['--disable-gpu'] }), faults = [];
// [the state of tools/ui-stage.js that puts it up, its root, open, close, where the focus is to be when it is open]
const PANELS = {
  pause: ['pause', '#pause-overlay', "motion.openPanel(id('pause-overlay'), { kind: 'pause' })", "motion.closePanel(id('pause-overlay'), { kind: 'pause' })"],
  settings: ['settings-display', '#graphics-settings-panel', 'ui.showGraphicsSettings(true)', 'ui.showGraphicsSettings(false)', 'inside'],
  news: ['news', '#news', 'ui.news.open()', 'ui.news.close()', 'inside'],
  cloud: ['cloud', '#cloud', 'made.cloud.open()', 'made.cloud.close()', 'inside'],
  tutorial: ['perf-tutorial', '#perf-tutorial', 'ui.showPerfTutorial(true)', 'ui.showPerfTutorial(false)', 'inside'],
  route: ['hud', '#route-choice', "ui.showRouteChoice(true, 'x')", 'ui.showRouteChoice(false)'],
  compare: ['settings-display', '.gfx-compare', 'ui.graphicsMenu.comparison.open()', 'ui.graphicsMenu.comparison.close()', 'inside'],
  album: ['album-photos', '.album', "made.album.open('photos')", 'made.album.close()', 'inside'],
  ship: ['ship-file', '.fleet', 'made.fleet.open()', 'made.fleet.close()', 'inside'],
  radio: ['radio', '#ship-radio-panel', 'made.radio.open()', 'made.radio.close()'],
  photo: ['photo-lens', '#photo-mode', 'made.photo.open(made.photoFrom)', 'made.photo.close()'],
  starmap: ['starmap', '#starmap-overlay', 'made.map.open()', 'made.map.close()'],
};

async function stage(state, options = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, locale: 'zh-CN', ...options }); page.setDefaultTimeout(8000); page.on('pageerror', (e) => faults.push(`${state}: ${e}`));
  await page.route('**/src/main.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: "import '../tools/ui-stage.js';" }));
  await page.goto(`http://127.0.0.1:${port}/`); await page.waitForFunction(() => window.uiStage);
  await page.evaluate(async (state) => {
    await window.uiStage.show(state); const { made, ui } = window.uiStage; Object.assign(window, { made, ui, id: (name) => document.getElementById(name), motion: await import('/src/panel-motion.js') });
    if (made.map) Object.assign(made.map, { ensureRenderer: () => true, buildGalaxy() {}, resize() {}, animate() {}, clock: { start() {} }, ensureSysview: () => null, markSystemVisited() {}, refreshDiscoveryState() {}, selectStar() {} });
    window.look = (where) => {
      const root = document.querySelector(where), dialog = root.tagName === 'DIALOG', moving = root.getAnimations({ subtree: true }).filter((a) => !(a instanceof CSSTransition || a instanceof CSSAnimation));
      return { open: dialog ? root.open : !root.classList.contains('hidden'), ghost: root.classList.contains('is-leaving'), inert: root.inert, display: getComputedStyle(root).display, drawn: root.getClientRects().length > 0 && getComputedStyle(root).visibility !== 'hidden', style: root.style.getPropertyValue('display'),
        moving: moving.length, focus: root.contains(document.activeElement), hit: root.contains(document.elementFromPoint(innerWidth / 2, innerHeight / 2)), ghosts: document.querySelectorAll('.is-leaving').length };
    };
  }, state);
  await page.waitForTimeout(900); return page;
}
const still = (page) => page.waitForTimeout(900);
// (everything that is asked within one call happens before the next picture is drawn)
const act = (page, what, where) => page.evaluate(([what, where]) => { (0, eval)(what); return window.look(where); }, [what, where]);
const look = (page, where) => page.evaluate((where) => window.look(where), where);
function gone(seen, name) { assert.deepEqual([seen.open, seen.ghost, seen.inert, seen.drawn, seen.style, seen.moving, seen.ghosts], [false, false, false, false, '', 0, 0], `${name}: closed, with nothing left of it ${JSON.stringify(seen)}`); }
function up(seen, name) { assert.deepEqual([seen.open, seen.ghost, seen.inert, seen.drawn, seen.style, seen.moving, seen.ghosts], [true, false, false, true, '', 0, 0], `${name}: open and at rest ${JSON.stringify(seen)}`); }

async function panel(name) {
  const [state, where, open, close, focus] = PANELS[name], page = await stage(state);
  if (name === 'route' || name === 'compare') { await act(page, open, where); await still(page); } up(await look(page, where), name);
  // closing: closed in the same breath, out of reach, and still in the picture
  let seen = await act(page, close, where); assert.ok(!seen.open && seen.ghost && seen.inert && seen.drawn && !seen.focus && !seen.hit, `${name}: closed at once, only its picture stays ${JSON.stringify(seen)}`);
  await still(page); gone(await look(page, where), name);
  // and again
  seen = await act(page, open, where); assert.ok(seen.open && seen.moving > 0 && !seen.inert, `${name}: opens ${JSON.stringify(seen)}`); if (focus) { await page.waitForTimeout(60); assert.ok((await look(page, where)).focus, `${name}: the focus is on it while it is still opening`); }
  await still(page); up(await look(page, where), name);
  // turned round on the way out, and on the way in
  await act(page, close, where); await page.waitForTimeout(60); seen = await act(page, open, where); assert.ok(seen.open && !seen.ghost && !seen.inert, `${name}: turned round on its way out`); await still(page); up(seen = await look(page, where), name); if (focus) assert.ok(seen.focus, `${name}: focus after turning round`);
  const full = await page.evaluate((where) => document.querySelector(where).textContent.trim().length, where); assert.ok(full > 0 || name === 'starmap', `${name}: what is on it was not taken off`);
  await act(page, close, where); await still(page); await act(page, open, where); await page.waitForTimeout(70); await act(page, close, where); await still(page); gone(await look(page, where), name);
  // in a hurry
  for (let i = 0; i < 7; i++) { await act(page, i % 2 ? close : open, where); await page.waitForTimeout(25); } await still(page); up(await look(page, where), name);
  await act(page, `${close}; ${open}; ${close}`, where); await still(page); gone(await look(page, where), name);
  await page.close();
}

async function pages() {
  // a page over the pause menu: the menu makes way, and is whole again afterwards, with the focus on the row one came from
  const page = await stage('pause'); await act(page, 'ui.showGraphicsSettings(true)', '#pause-overlay'); await still(page); let menu = await page.evaluate(() => getComputedStyle(document.getElementById('pause-overlay')).visibility); assert.equal(menu, 'hidden', 'the pause menu is out of sight under a page');
  await act(page, 'ui.showGraphicsSettings(false)', '#pause-overlay'); await still(page); up(await look(page, '#pause-overlay'), 'pause after a page'); assert.equal(await page.evaluate(() => document.activeElement.id), 'pause-settings-btn');
  // both at once: back to the game out of the settings
  await act(page, "ui.showGraphicsSettings(true)", '#pause-overlay'); await page.waitForTimeout(50); await act(page, "ui.showGraphicsSettings(false); motion.closePanel(id('pause-overlay'), { kind: 'pause' })", '#pause-overlay'); await still(page); gone(await look(page, '#pause-overlay'), 'pause'); gone(await look(page, '#graphics-settings-panel'), 'settings');
  // another language in the middle of it
  await act(page, "motion.openPanel(id('pause-overlay'), { kind: 'pause' }); ui.showGraphicsSettings(true)", '#pause-overlay'); await still(page); await act(page, 'ui.showGraphicsSettings(false)', '#pause-overlay'); await act(page, 'motion.settlePanels()', '#pause-overlay');
  gone(await look(page, '#graphics-settings-panel'), 'settings when the language changes'); await still(page); up(await look(page, '#pause-overlay'), 'pause when the language changes');
  // done: once, when it has gone, and never for one that was opened again
  const done = await page.evaluate(async () => { const el = id('pause-overlay'), calls = [], wait = (ms) => new Promise((r) => setTimeout(r, ms)), put = (name) => motion.closePanel(el, { kind: 'pause', done: () => calls.push(name) }); put('a'); const early = calls.length; await wait(600); motion.openPanel(el, { kind: 'pause' }); put('b'); await wait(40); motion.openPanel(el, { kind: 'pause' }); await wait(600); put('c'); put('d'); await wait(600); put('e'); return [early, calls]; });
  assert.deepEqual(done, [0, ['a', 'd', 'e']], 'when `done` is called'); await page.close();
}

async function late() {
  // what is put on a page while it is still opening waits for its turn as well: the answer of a server comes at once here
  const page = await stage('cloud'); await act(page, 'made.cloud.close()', '#cloud'); await still(page);
  const seen = await page.evaluate(async () => { made.cloud.open(); made.cloud.draw(); await Promise.resolve(); return [...document.querySelectorAll('#cloud :is(.cloud-do, .cloud-what) > *')].map((el) => Number(getComputedStyle(el).opacity)); });
  assert.ok(seen.length > 4 && seen.every((opacity) => opacity === 0), `nothing of it is there before the page is: ${seen}`); await still(page); up(await look(page, '#cloud'), 'cloud, drawn again'); await page.close();
}

async function keys() {
  // a menu on its way out leaves the arrow keys to the game
  const page = await stage('pause');
  const taken = await page.evaluate(() => { const press = () => !document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })), open = press(); motion.closePanel(id('pause-overlay'), { kind: 'pause' }); return [open, press()]; });
  assert.deepEqual(taken, [true, false], 'the arrows belong to the menu while it is open, and not a moment longer'); await page.close();
}

async function calm() {
  const page = await stage('album-photos', { reducedMotion: 'reduce' }), moves = () => page.evaluate(() => document.getAnimations().filter((a) => a.effect.getKeyframes().some((k) => k.translate || k.scale)).map((a) => `${a.constructor.name} ${a.effect.target?.className} ${JSON.stringify(a.effect.getKeyframes())}`));
  await act(page, 'made.album.close()', '.album'); assert.deepEqual(await moves(), [], 'nothing moves for who wants it still'); await still(page); gone(await look(page, '.album'), 'album, still'); await act(page, "made.album.open('photos')", '.album'); assert.deepEqual(await moves(), []); await still(page); up(await look(page, '.album'), 'album, still'); await page.close();
}

const only = process.argv.slice(2), jobs = [...Object.keys(PANELS).filter((name) => !only.length || only.includes(name)).map((name) => () => panel(name)), ...(only.length ? [] : [pages, late, keys, calm])], failed = [];
try {
  await Promise.all([0, 1, 2].map(async () => { for (let job; (job = jobs.shift());) try { await job(); } catch (error) { failed.push(error); } }));
  for (const error of failed) console.error(error.message?.slice(0, 900) ?? error); assert.deepEqual(faults, []); assert.equal(failed.length, 0);
  console.log('Panels: opening, closing, turning round, hurrying, languages and less motion. All right.');
} finally { await browser.close(); server.close(); }
