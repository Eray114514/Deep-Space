// Hybrid input and a deliberately interrupted first trip. The second trip
// must reuse the exterior and request only the failed part of the station.
import assert from 'node:assert/strict';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';

const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true });
  const errors = [];
  let hull = 0, crown = 0;
  const downloads = new Map([['/assets/zhenhai/hangar.glb', 0], ['/assets/station/hangar.glb', 0]]);
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = message.text();
    for (const [file, count] of downloads) {
      if (count === 1 && text.includes('503') &&
          (message.location().url.endsWith(file) || (text.includes('berth') && text.includes(file)))) return;
    }
    errors.push(`${text.slice(0, 500)} ${message.location().url}`);
  });
  page.on('request', request => {
    if (request.url().endsWith('/zhenhai-harbour.glb')) hull++;
    if (request.url().endsWith('/station/crown.glb')) crown++;
  });
  for (const file of downloads.keys()) {
    await page.route('**' + file, route => {
      const count = downloads.get(file) + 1;
      downloads.set(file, count);
      return count > 1 ? route.continue() : route.fulfill({ status: 503, body: 'test interruption' });
    });
  }
  const wait = fn => page.waitForFunction(fn, null, { timeout: 75000 });
  const open = async () => {
    await page.evaluate(() => NMS.openStarMap());
    await wait(() => NMS.starMapOpen && document.querySelector('[data-port="CURIE-ZH"]:enabled'));
  };
  await openTestGame(page, `http://127.0.0.1:${port}/?nohero=1&quality=performance&time=1.5`);
  assert.ok(await page.evaluate(() => NMS.isTouch));
  await open();
  await page.locator('[data-sm-tab="system"]').tap();
  await wait(() => document.querySelector('.mode-system:not(.sm-transitioning-in) #sm-portList button:enabled'));
  for (const [width, height] of [[320,640], [393,852], [568,320], [844,390]]) {
    await page.setViewportSize({ width, height });
    const count = await page.evaluate(() => {
      document.querySelector('#starmap-overlay').__starMapController.resize();
      return [...document.querySelectorAll('#sm-portList button')].filter(el => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return width >= 44 && height >= 44 && x >= 0 && x + width <= innerWidth && y >= 0 && y + height <= innerHeight
          && el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      }).length;
    });
    assert.equal(count, 2, `both berths tappable at ${width}×${height}`);
    if (process.env.SHOT_OUT) await page.screenshot({ path: `${process.env.SHOT_OUT}/system-${width}.png` });
  }
  const zh = page.locator('[data-port="CURIE-ZH"]');
  await zh.tap();
  await wait(() => NMS.state === 'space' && document.querySelector('#hint').textContent.includes('泊位加载失败'));
  await open();
  await zh.tap();
  await wait(() => NMS.course && NMS.port('zh').hall);
  assert.equal(await page.evaluate(() => !!NMS.voyage), false, 'choosing a berth does not move the ship');
  const go = page.locator('#touch-voyage');
  await go.tap();
  await wait(() => NMS.voyage?.flying);
  await wait(() => NMS.state === 'flyto');
  assert.equal(hull, 1);
  assert.equal(downloads.get('/assets/zhenhai/hangar.glb'), 2);
  await page.evaluate(async () => {
    const { gamePrefs } = await import('/src/game-prefs.js');
    const button = document.querySelector('.abort-port');
    gamePrefs.set(gamePrefs.get(), { persist: false });
    if (!button || button.isConnected) throw new Error('expected a redraw of the touch prompt');
  });
  await page.locator('.abort-port').tap();
  await wait(() => NMS.state === 'space');
  // A pilot flying in manually can retry without opening the map.
  await page.evaluate(() => NMS.stationView([0, 0, 620], [0, 0, 0], 0, 'A01', 'tq'));
  await wait(() => NMS.port('tq').retryBerth);
  const land = page.locator('#land-btn');
  await wait(() => document.querySelector('#land-btn').innerText.includes('重新加载泊位'));
  await land.tap();
  await wait(() => NMS.port('tq').hall && document.querySelector('#land-btn').textContent.includes('进港着陆'));
  assert.equal(crown, 1);
  assert.equal(downloads.get('/assets/station/hangar.glb'), 2);
  await open();
  await page.locator('[data-port="RHEA-TQ"]').click();
  await wait(() => NMS.course && document.pointerLockElement);
  await page.evaluate(() => { NMS.stationView([0, 0, 9000], [0, 0, 0], 0, 'A01', 'tq'); });
  // The canvas owns the pointer here, so this one is on the drive key.
  await page.keyboard.press('g');
  await wait(() => NMS.state === 'flyto');
  await page.evaluate(() => document.exitPointerLock());
  await wait(() => NMS.state === 'space' && !document.pointerLockElement);
  assert.equal(await page.evaluate(() => NMS.stats().paused), false);
  assert.deepEqual(errors, []);
  console.log('PASS narrow panels, touch abort after redraw, browser lock release, D04 and A01 download retries');
} finally {
  await browser.close();
  server.close();
}
