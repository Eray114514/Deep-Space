// Run after npm run build:pages. The shipped page on a line that loses a file:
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
let loads = 0, lossy = 0;
const server = http.createServer(async (request, response) => {
  const path = new URL(request.url, 'http://x').pathname.replace(/^\/$/, '/index.html');
  if (path === '/index.html') loads++;
  if (path === LOST && loads <= lossy) { response.writeHead(503, { 'Cache-Control': 'no-store' }).end(); return; }
  try {
    const body = await readFile('dist' + path);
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
  lossy = lost;
  const context = await browser.newContext({ locale });
  const page = await context.newPage();
  const seen = { texts: new Set(), running: false };
  page.on('console', message => { if (/深空 v/.test(message.text())) seen.running = true; });
  await page.exposeFunction('sawText', text => seen.texts.add(text));
  await page.addInitScript(() => setInterval(() => {
    const text = document.getElementById('loading-text')?.textContent;
    if (text) window.sawText(text);
  }, 50));
  await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'commit' });
  const until = async (test) => {
    for (const end = Date.now() + 40000; !await test();) {
      assert.ok(Date.now() < end, `timed out: ${[...seen.texts].slice(-3).join(' | ')}`);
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

  // Lost every time: three more tries, then the reason and a button.
  const gone = await open(Infinity, 'en-US');
  await gone.until(() => gone.page.locator('#loading-help:not(.hidden) button').isVisible().catch(() => false));
  assert.equal(loads, 4);
  assert.match(await gone.page.textContent('#loading-help'), /Some files did not arrive.*Try again.*planet\.js/);
  lossy = 0;
  await gone.page.click('#loading-help button');
  await gone.until(() => gone.seen.running);
  await gone.close();
  console.log('PASS: the loading card counts modules, tries again, and says what is missing.');
} finally {
  await browser.close();
  server.close();
}
