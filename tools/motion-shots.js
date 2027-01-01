// The panels of the game coming and going, frame by frame: every animation is held still and
// set to one moment after another, and the pictures are laid side by side. No game, no GPU
// (tools/ui-stage.js stands where src/main.js stands).
//
//   node tools/motion-shots.js                       all of them, 1600×900
//   node tools/motion-shots.js album pause           some of them (--list)
//   node tools/motion-shots.js album --size hd --lang en --pad
//   node tools/motion-shots.js album --at 0,60,120   other moments (ms) for both ways
//   node tools/motion-shots.js album --calm          as for somebody who wants less motion
//
// Output: test-results/motion/<name>-<size>.jpg, opening above, closing below, and how light
// each picture is on the whole: glass that goes empty, or a layer that is missing for a
// moment, shows there as a jump.
import { mkdir, readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startServer } from './server.js';
import { resolveSystemChromePath } from './browser.js';

const OUT = 'test-results/motion', SIZES = { small: [1024, 640], hd: [1280, 720], wide: [1600, 900] };
// [what is up before, how it opens, how it closes]; `made` is what the stage has put up, `ui` the game's own UI.
const SCENES = {
  pause: ['pause', () => motion.openPanel(id('pause-overlay'), { kind: 'pause' }), () => motion.closePanel(id('pause-overlay'), { kind: 'pause' })],
  settings: ['settings-display', () => ui.showGraphicsSettings(true), () => ui.showGraphicsSettings(false)],
  'settings-tab': ['settings-display', () => ui.graphicsMenu.selectTab('world'), null],
  'settings-pause': ['pause', () => ui.showGraphicsSettings(true), () => ui.showGraphicsSettings(false)],
  news: ['news', () => ui.news.open(), () => ui.news.close()],
  cloud: ['cloud', () => made.cloud.open(), () => made.cloud.close()],
  tutorial: ['perf-tutorial', () => ui.showPerfTutorial(true), () => ui.showPerfTutorial(false)],
  notice: ['notice-low', () => motion.openPanel(id('graphics-notice'), { kind: 'notice' }), () => motion.closePanel(id('graphics-notice'), { kind: 'notice' })],
  route: ['hud', () => ui.showRouteChoice(true, 'Tau Ceti'), () => ui.showRouteChoice(false)],
  compare: ['settings-display', () => ui.graphicsMenu.comparison.open(), () => ui.graphicsMenu.comparison.close()],
  album: ['album-photos', () => made.album.open('photos'), () => made.album.close()],
  'album-survey': ['album-survey', () => made.album.open('survey'), () => made.album.close()],
  'album-tab': ['album-photos', () => made.album.tabs.survey.click(), null],
  'album-photo': ['album-photos', () => made.album.look(made.album.roll[3]), () => made.album.close()],
  'album-next': ['album-photo', () => made.album.view.querySelector('.album-after').click(), () => made.album.shut()],
  'album-pause': ['pause', () => made.album.open('photos'), () => made.album.close(), 'album-photos'],
  farshore: ['farshore-chat', () => made.farshore.open('dm', 'bantang'), () => made.farshore.close()],
  ship: ['ship-file', () => made.fleet.open(), () => made.fleet.close()],
  radio: ['radio', () => made.radio.open(), () => made.radio.close()],
  starmap: ['starmap', () => made.map.open(), () => made.map.close()],
  'starmap-system': ['starmap', () => { const { map } = made; map.mode = 'system'; map.root.classList.replace('mode-galaxy', 'mode-system'); map.updateRail(); map.updateHints(); map._turnPanels(1); }, null],
  photo: ['photo-lens', () => made.photo.open(made.photoFrom), () => made.photo.close()],
  'photo-tab': ['photo-lens', () => made.photo.selectTab('color'), null],
};

const names = [], options = { size: 'wide', lang: 'zh-CN', at: null, bg: '.github/readme/shafts.webp', pad: false, calm: false, list: false }, args = process.argv.slice(2);
while (args.length) { const arg = args.shift(); if (['--pad', '--calm', '--list'].includes(arg)) options[arg.slice(2)] = true; else if (/^--(size|lang|at|bg)$/.test(arg)) options[arg.slice(2)] = args.shift(); else if (arg.startsWith('--')) throw Error('Unknown option: ' + arg); else names.push(arg); }
if (options.list) { console.log(Object.keys(SCENES).join('\n')); process.exit(); }
const chosen = names.length ? names : Object.keys(SCENES); for (const name of chosen) if (!SCENES[name]) throw Error('Unknown: ' + name);
const moments = options.at?.split(',').map(Number), OPEN = moments ?? [0, 40, 80, 120, 160, 200, 250, 320, 420, 700], CLOSE = moments ?? [0, 25, 50, 75, 100, 125, 150, 175, 240];
const backdrop = await readFile(options.bg); await mkdir(OUT, { recursive: true });
const { server, port } = await startServer(0), browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || resolveSystemChromePath(), headless: true, args: ['--disable-gpu'] }); let faults = 0;

async function shoot(name, size) {
  const [width, height] = SIZES[size], [state, open, close, first] = SCENES[name];
  const page = await browser.newPage({ viewport: { width, height }, locale: options.lang, reducedMotion: options.calm ? 'reduce' : 'no-preference' });
  page.on('pageerror', (error) => { faults++; console.error(name, String(error).split('\n')[0]); });
  await page.route('**/src/main.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: "import '../tools/ui-stage.js';" }));
  await page.route('**/__ui-backdrop', (route) => route.fulfill({ body: backdrop }));
  await page.goto(`http://127.0.0.1:${port}/`); await page.waitForFunction(() => window.uiStage, null, { timeout: 30000 });
  await page.addStyleTag({ content: '#app { background: url(/__ui-backdrop) center / cover; }' });
  await page.evaluate(async ([state, first, pad]) => {
    const { made, ui } = window.uiStage; Object.assign(window, { made, ui, id: (name) => document.getElementById(name), motion: await import('/src/panel-motion.js') });
    for (const one of [first, state].filter(Boolean)) { await window.uiStage.show(one, { pad }); if (one === first) { await new Promise((done) => setTimeout(done, 900)); made.album?.close(); await new Promise((done) => setTimeout(done, 400)); } } await document.fonts.ready;
    // (no stars are drawn here: what opens the map goes without them)
    if (made.map) Object.assign(made.map, { ensureRenderer: () => true, buildGalaxy() {}, resize() {}, animate() {}, clock: { start() {} }, ensureSysview: () => null, markSystemVisited() {}, refreshDiscoveryState() {}, selectStar() {} });
  }, [state, first, options.pad]);
  await page.waitForTimeout(1300);
  // From here on time stands still unless it is set: what is started is held at its beginning.
  await page.evaluate(() => {
    const start = Element.prototype.animate; window.held = []; window.hold = false;
    Element.prototype.animate = function (...how) { const a = start.apply(this, how); if (window.hold) { a.pause(); window.held.push(a); } return a; };
    window.to = (ms) => { for (const a of document.getAnimations()) if (!window.held.includes(a) && !(a instanceof CSSAnimation && a.effect.getTiming().iterations === Infinity)) { a.pause(); window.held.push(a); } for (const a of window.held) if (a.playState !== 'idle') a.currentTime = ms; };
    window.go = () => { window.hold = false; for (const a of window.held) if (a.playState !== 'idle') { try { a.finish(); } catch { a.cancel(); } } window.held = []; };
  });
  const way = async (act, times) => {
    const shots = []; await page.evaluate(`window.hold = true; void (${act})();`); await page.waitForTimeout(250);
    for (const ms of times) { await page.evaluate((t) => window.to(t), ms); shots.push({ ms, png: await page.screenshot({ type: 'jpeg', quality: 88 }) }); }
    await page.evaluate(() => window.go()); await page.waitForTimeout(450); return shots;
  };
  const tab = !close || name === 'album-next' || state === 'pause' && name !== 'pause';
  if (!tab && name !== 'album-photo') { await page.evaluate(`void (${close})()`); await page.waitForTimeout(500); }
  const opening = await way(open, OPEN), closing = close ? await way(close, CLOSE) : [];
  const left = await page.evaluate(() => document.querySelectorAll('.is-leaving').length); if (left) { faults++; console.error(name, 'something is still leaving'); }
  await page.close(); return { opening, closing };
}

async function sheet(name, size, { opening, closing }) {
  const [width, height] = SIZES[size], wide = 480, high = Math.round(wide * height / width), page = await browser.newPage({ viewport: { width: 5 * (wide + 6) + 6, height: 200 } });
  const figures = (list, way) => list.map(({ ms, png }) => `<figure><img width="${wide}" height="${high}" src="data:image/jpeg;base64,${png.toString('base64')}"><figcaption>${way} ${ms} ms <b></b></figcaption></figure>`).join('');
  await page.setContent(`<style>body{margin:0;padding:6px;background:#fff;font:13px/1.5 sans-serif}div{display:grid;grid-template-columns:repeat(5,${wide}px);gap:6px;margin-bottom:10px}figure{margin:0}img{display:block}b{float:right;font-weight:400}</style><div>${figures(opening, 'open')}</div><div>${figures(closing, 'close')}</div>`);
  const light = await page.evaluate(async () => { const all = []; for (const img of document.images) { await img.decode(); const c = new OffscreenCanvas(64, 36), g = c.getContext('2d'); g.drawImage(img, 0, 0, 64, 36); const { data } = g.getImageData(0, 0, 64, 36); let sum = 0; for (let i = 0; i < data.length; i += 4) sum += data[i] * .21 + data[i + 1] * .72 + data[i + 2] * .07; const mean = sum / data.length * 4; img.nextElementSibling.lastChild.textContent = mean.toFixed(0); all.push(Math.round(mean)); } return all; });
  const file = `${OUT}/${name}-${size}${options.lang === 'zh-CN' ? '' : '-' + options.lang}${options.pad ? '-pad' : ''}${options.calm ? '-calm' : ''}.jpg`; await page.screenshot({ path: file, fullPage: true, quality: 84, type: 'jpeg' }); await page.close();
  console.log(`${file}  light: ${light.slice(0, opening.length).join(' ')}${closing.length ? ' | ' + light.slice(opening.length).join(' ') : ''}`);
}

try { for (const size of options.size.split(',')) for (const name of chosen) await sheet(name, size, await shoot(name, size)); } finally { await browser.close(); server.close(); }
if (faults) process.exitCode = 1;
