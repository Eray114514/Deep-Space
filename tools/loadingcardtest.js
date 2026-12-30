// Run after npm run build:pages. The shipped page on a line that loses a file,
// and on a host that hands out some files of the release before:
// the loading card counts what arrives, loads again by itself, and when that
// does not help says so. No graphics card needed: it stops where one would be.
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { chromium } from 'playwright';
import { resolveSystemChromePath } from './browser.js';

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const LOST = '/src/planet.js';
const THREAD = '/src/terrain-grid-worker.js', PART = '/src/webgpu/world/index.js';
let loads = 0, lossy = 0, stale = null, late = false;
const given = {};
const server = http.createServer(async (request, response) => {
  const path = new URL(request.url, 'http://x').pathname.replace(/^\/$/, '/index.html');
  if (path === '/index.html') loads++;
  if (path === LOST && loads <= lossy) { response.writeHead(503, { 'Cache-Control': 'no-store' }).end(); return; }
  try {
    let body = await readFile('dist' + path);
    given[path] = (given[path] ?? 0) + 1;
    // (the release before, for as long as the host has not changed over)
    if (stale?.path === path && given[path] <= stale.times) body = Buffer.concat([body, Buffer.from('\n// the one before\n')]);
    if (late && path === '/index.html' && loads === 1) body = Buffer.from(body.toString().replace(/sha256-(.)/g, (_, c) => 'sha256-' + (c === 'A' ? 'B' : 'A')));
    if (late && path === '/build.json' && loads === 1) body = Buffer.from('{"version":"a newer one"}');
    response.writeHead(200, { 'Content-Type': MIME[extname(path)] ?? 'application/octet-stream', 'Cache-Control': 'max-age=600' }).end(body);
  } catch { response.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || resolveSystemChromePath(), headless: true, args: ['--disable-gpu'],
});

// The file is lost in the first `lost` loads of the page.
async function open(lost, locale = 'zh-CN') {
  loads = 0;
  for (const path of Object.keys(given)) delete given[path];
  lossy = lost;
  const context = await browser.newContext({ locale });
  const page = await context.newPage();
  const seen = { texts: new Set(), running: 0 };      // (which load of the page came so far)
  page.on('console', message => { if (/深空 v/.test(message.text())) seen.running = loads; });
  await page.exposeFunction('sawText', text => seen.texts.add(text));
  await page.addInitScript(() => setInterval(() => {
    const text = document.getElementById('loading-text')?.textContent;
    if (text) window.sawText(text);
  }, 50));
  await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'commit' });
  const until = async (test) => {
    for (const end = Date.now() + 70000; !await test();) {
      assert.ok(Date.now() < end, `timed out: ${[...seen.texts].slice(-3).join(" | ")} (page loaded ${loads}, files ${JSON.stringify([given[LOST], given[THREAD]])}, running ${seen.running})`);
      await page.waitForTimeout(100);
    }
  };
  return { page, seen, until, close: () => context.close() };
}

try {
  // Nothing lost, then one file lost once: the game starts either way.
  const whole = await open(0);
  await whole.until(() => whole.seen.running);
  assert.equal(loads, 1);
  await whole.close();

  const once = await open(1);
  await once.until(() => once.seen.running);
  assert.equal(loads, 2, 'a lost module did not load again');
  assert.ok([...once.seen.texts].some(text => /重试 1 \/ 3/.test(text)), 'the retry was not announced');
  await once.close();

  // An old copy under the new address, which the browser would keep for hours:
  // refused, fetched again until it is the right one, and only then the game.
  // So for one that is imported at once, one that is imported later, and one of a thread.
  for (const path of [LOST, PART, THREAD]) {
    stale = { path, times: 3 };
    const mixed = await open(0);
    await mixed.until(() => mixed.seen.running === 2 && given[path] === 4);
    const kept = await mixed.page.evaluate(async (path) => {
      const name = Object.keys(JSON.parse(document.querySelector('script[type="importmap"]').textContent).integrity).find(key => key.startsWith('.' + path + '?'));
      return (await fetch(name, { cache: 'force-cache' })).text();
    }, path);
    assert.ok(!kept.includes('the one before'), `the browser kept the old ${path}`);
    assert.equal(given[path], 4, `${path} was asked for more often than it had to be`);
    await mixed.close();
  }
  stale = null;

  // The page itself is the old one: nothing fits it, so nothing is fetched twice.
  late = true;
  const old = await open(0);
  await old.until(() => old.seen.running === 2);
  assert.ok(given[LOST] <= 3, 'scripts were fetched again for a page that is out of date');
  await old.close();
  late = false;

  // Lost every time: three more tries, then the reason and a button.
  const gone = await open(Infinity, 'en-US');
  await gone.until(() => gone.page.locator('#loading-help:not(.hidden) button').isVisible().catch(() => false));
  assert.equal(loads, 4);
  assert.match(await gone.page.textContent('#loading-help'), /Some files did not arrive.*Try again.*planet\.js/);
  lossy = 0;
  await gone.page.click('#loading-help button');
  await gone.until(() => gone.seen.running);
  await gone.close();
  console.log('PASS: the loading card counts modules, tries again, refuses files of another release, and says what is missing.');
} finally {
  await browser.close();
  server.close();
}
