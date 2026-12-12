// Exercise the real splash animation without the cost of a world boot.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchTestBrowser } from './test-renderer.js';

const out = 'test-results/hero';
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 768 }, deviceScaleFactor: 1.75 });
  await page.route('**/src/main.js*', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.goto('http://127.0.0.1:' + port + '/');
  await page.evaluate(async () => {
    const { UI } = await import('/src/ui.js');
    const ui = new UI();
    document.querySelector('#loading').classList.add('hidden');
    ui.showSplash();
    ui.hideSplash();
  });
  const check = async (id, name) => {
    await page.waitForTimeout(240);
    const delta = await page.evaluate(() => {
      const row = document.querySelector('.hero-menu .is-current');
      const cursor = document.querySelector('.hero-menu .menu-cursor');
      const a = row.getBoundingClientRect(), b = cursor.getBoundingClientRect();
      return [row.id, ...['left', 'top', 'width', 'height'].map(k => Math.round(a[k] - b[k]))];
    });
    console.log(name, delta);
    await page.locator('.hero-card').screenshot({ path: out + '/' + name + '.png' });
    assert.deepEqual(delta, [id, 0, 0, 0, 0]);
  };
  await page.waitForSelector('#hero-overlay:not(.hero-settling):not(.hidden)');
  await check('hero-start-btn', 'initial');
  await page.hover('#hero-settings-btn');
  await check('hero-settings-btn', 'hover');
  await page.keyboard.press('ArrowUp');
  await check('hero-start-btn', 'keyboard');
  await page.mouse.move(0, 0);
  await page.setViewportSize({ width: 1024, height: 740 });
  await check('hero-start-btn', 'resized');
  await page.evaluate(async () => {
    for (const link of document.querySelectorAll('link[rel$="icon"]')) {
      const img = new Image();
      img.src = link.href;
      await img.decode();
    }
  });
} finally {
  await browser.close();
  server.close();
}
