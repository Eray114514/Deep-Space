// Screenshots of the menus and the HUD, in flight and on foot, without booting
// the game: the real index.html, style sheets and UI modules, with
// tools/ui-stage.js in place of src/main.js. No world and no GPU, so it runs in
// seconds beside other work that is holding the memory.
//
//   node tools/ui-shots.js                          every state, 1600×900
//   node tools/ui-shots.js pause settings           states by name or prefix
//   node tools/ui-shots.js hud --size wide,small    small, hd, laptop, wide, ultra
//   node tools/ui-shots.js hud --bg shot.png        over another backdrop (or none)
//   node tools/ui-shots.js pause --pad              with controller glyphs
//   node tools/ui-shots.js --lang en                in another language (files end -en)
//   node tools/ui-shots.js --list
//
// Output: test-results/ui/<state>-<size>.png and sheet-<size>.jpg.
// The star map's panels, photo mode, the radio and the ship file are shown
// without their 3D views. What it cannot show: those views, anything main.js
// writes at run time, and the way the HUD reads in motion over the real
// picture. Check those in the game.
import { mkdir, readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startServer } from './server.js';
import { resolveSystemChromePath } from './browser.js';

const SIZES = {
  small: [1024, 640], hd: [1280, 720], laptop: [1366, 768], wide: [1600, 900], ultra: [2560, 1080],
};
const OUT = 'test-results/ui';

const names = [];
const options = { size: 'wide', bg: '.github/readme/shafts.webp', pad: false, list: false, lang: 'zh-CN' };
const args = process.argv.slice(2);
while (args.length) {
  const arg = args.shift();
  if (arg === '--pad') options.pad = true;
  else if (arg === '--list') options.list = true;
  else if (arg === '--size' || arg === '--bg' || arg === '--lang') options[arg.slice(2)] = args.shift();
  else if (arg.startsWith('--')) throw Error('Unknown option: ' + arg);
  else names.push(arg);
}
const sizes = options.size.split(',');
for (const size of sizes) if (!SIZES[size]) throw Error('Unknown size: ' + size);
const backdrop = options.bg === 'none' ? null : await readFile(options.bg);

const suffix = options.lang === 'zh-CN' ? '' : `-${options.lang}`;

const { server, port } = await startServer(0);
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || resolveSystemChromePath(),
  headless: true, args: ['--disable-gpu'],
});
let failures = 0;

async function open(size) {
  const [width, height] = SIZES[size];
  // The game picks its language from the browser, as it would for a player.
  const page = await browser.newPage({ viewport: { width, height }, locale: options.lang });
  page.on('pageerror', error => { failures++; console.error('page error:', String(error).split('\n')[0]); });
  page.on('response', response => {
    if (response.status() >= 400) { failures++; console.error(response.status(), response.url()); }
  });
  await page.route('**/src/main.js*', route => route.fulfill(
    { contentType: 'text/javascript', body: "import '../tools/ui-stage.js';" }));
  await page.route('**/__ui-backdrop', route => route.fulfill({ body: backdrop }));
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => window.uiStage, null, { timeout: 30000 });
  return page;
}

async function shoot(state, size) {
  const page = await open(size);
  if (backdrop) await page.addStyleTag({ content: '#app { background: url(/__ui-backdrop) center / cover; }' });
  await page.evaluate(([state, pad]) => window.uiStage.show(state, { pad }), [state, options.pad]);
  await page.evaluate(() => document.fonts.ready);
  // Menu entrances and the HUD's boot sequence take up to a second and a half.
  await page.waitForTimeout(/^(hud|walk)/.test(state) ? 2000 : 900);
  const file = `${OUT}/${state}-${size}${suffix}.png`;
  await page.screenshot({ path: file });
  await page.close();
  return { state, file };
}

// One page of labelled thumbnails per size, to look through at a glance.
async function sheet(shots, size) {
  const [width, height] = SIZES[size];
  const thumb = width > height ? 640 : 260;
  const columns = Math.min(shots.length, width > height ? 3 : 5);
  const figures = await Promise.all(shots.map(async ({ state, file }) =>
    `<figure><img src="data:image/png;base64,${(await readFile(file)).toString('base64')}"><figcaption>${state}</figcaption></figure>`));
  const page = await browser.newPage({ viewport: { width: columns * (thumb + 8) + 8, height: 200 } });
  await page.setContent(`<style>
    body { margin: 0; padding: 4px; display: grid; grid-template-columns: repeat(${columns}, ${thumb}px); gap: 8px; background: #fff; }
    figure { margin: 0; font: 14px/1.6 sans-serif; } img { display: block; width: 100%; }
  </style>${figures.join('')}`);
  const file = `${OUT}/sheet-${size}${suffix}.jpg`;
  await page.screenshot({ path: file, fullPage: true, quality: 82 });
  await page.close();
  return file;
}

try {
  const probe = await open('wide');
  const all = await probe.evaluate(() => window.uiStage.states);
  await probe.close();
  const states = names.length ? all.filter(state => names.some(name => state === name || state.startsWith(name + '-'))) : all;
  const unknown = names.filter(name => !all.some(state => state === name || state.startsWith(name + '-')));
  if (options.list) console.log(all.join('\n'));
  else {
    if (unknown.length) throw Error(`Unknown state: ${unknown.join(', ')}. States: ${all.join(', ')}`);
    await mkdir(OUT, { recursive: true });
    for (const size of sizes) {
      const shots = [];
      for (const state of states) shots.push(await shoot(state, size));
      console.log(`${shots.length} states → ${await sheet(shots, size)}`);
    }
  }
} finally {
  await browser.close();
  server.close();
}
if (failures) process.exitCode = 1;
