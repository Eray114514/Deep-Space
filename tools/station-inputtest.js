// A berth from the star map and a deliberately interrupted first trip. The second trip
// must reuse the exterior and request only the failed part of the station.
import assert from 'node:assert/strict';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';

const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.setDefaultTimeout(240000);   // (a slow machine may take many seconds over a frame)
  const errors = [];
  let hull = 0, crown = 0;
  const downloads = new Map([['/assets/zhenhai/hangar.glb', 0], ['/assets/station/hangar.glb', 0]]);
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = message.text();
    for (const [file, count] of downloads) {
      if (count === 1 && text.includes('404') &&
          (message.location().url.endsWith(file) || (text.includes('berth') && text.includes(file)))) return;
    }
    errors.push(`${text.slice(0, 500)} ${message.location().url}`);
  });
  page.on('request', request => {
    if (request.url().endsWith('/zhenhai-harbour.glb')) hull++;
    if (request.url().endsWith('/station/crown.glb')) crown++;
  });
  // (a missing file: what a server cannot send for the moment is asked for again without the pilot, binary-asset.js)
  for (const file of downloads.keys()) {
    await page.route('**' + file, route => {
      const count = downloads.get(file) + 1;
      downloads.set(file, count);
      return count > 1 ? route.continue() : route.fulfill({ status: 404, body: 'test interruption' });
    });
  }
  const wait = (fn, timeout = 240000) => page.waitForFunction(fn, null, { timeout });
  const open = async () => {
    await page.evaluate(() => NMS.openStarMap());
    await wait(() => NMS.starMapOpen && document.querySelector('[data-port="CURIE-ZH"]:enabled'));
  };
  await openTestGame(page, `http://127.0.0.1:${port}/?nohero=1&quality=performance&time=1.5`);
  await open();
  await page.locator('[data-sm-tab="system"]').click();
  await wait(() => document.querySelector('.mode-system:not(.sm-transitioning-in) #sm-portList button:enabled'));
  for (const [width, height] of [[1024,640], [1920,1080], [1280,720]]) {
    await page.setViewportSize({ width, height });
    const count = await page.evaluate(() => {
      document.querySelector('#starmap-overlay').__starMapController.resize();
      return [...document.querySelectorAll('#sm-portList button')].filter(el => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return width > 0 && height > 0 && x >= 0 && x + width <= innerWidth && y >= 0 && y + height <= innerHeight
          && el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      }).length;
    });
    assert.equal(count, 2, `both berths clickable at ${width}×${height}`);
    if (process.env.SHOT_OUT) await page.screenshot({ path: `${process.env.SHOT_OUT}/system-${width}.png` });
  }
  const zh = page.locator('[data-port="CURIE-ZH"]');
  await zh.click();
  await wait(() => NMS.state === 'space' && document.querySelector('#hint').textContent.includes('泊位加载失败'));
  await open();
  await zh.click();
  await wait(() => NMS.course && NMS.port('zh').hall && document.pointerLockElement);
  assert.equal(await page.evaluate(() => !!NMS.voyage), false, 'choosing a berth does not move the ship');
  await page.keyboard.press('g');
  await wait(() => NMS.voyage?.flying);
  // (a whole trip, in the game's own time: a slow machine takes minutes over it)
  // (and with the mouse let go of on the last of it the game waits, and then goes on from there)
  const goOn = async () => {
    await wait(() => NMS.stats().paused);
    assert.equal(await page.evaluate(() => !!NMS.voyage?.flying), true, 'a pause does not end the trip');
    await page.locator('#resume-btn').click();
    await wait(() => !NMS.stats().paused && document.pointerLockElement);
  };
  await wait(() => NMS.port('zh').posUniv.distanceTo(NMS._internals.nav.pos) < 2e5 && (document.exitPointerLock(), true), 300000);
  await goOn();
  await wait(() => NMS.state === 'space' && !NMS.voyage, 300000);
  assert.equal(hull, 1);
  assert.equal(downloads.get('/assets/zhenhai/hangar.glb'), 2);
  // A pilot flying in manually can retry without opening the map.
  await page.evaluate(() => NMS.stationView([0, 0, 620], [0, 0, 0], 0, 'A01', 'tq'));
  await wait(() => NMS.port('tq').retryBerth);
  const prompt = (words) => page.waitForFunction((words) => document.querySelector('#interact-prompt').textContent.includes(words), words, { timeout: 240000 });
  await prompt('重新加载泊位');
  await page.keyboard.press('l');
  await wait(() => NMS.port('tq').hall);
  await prompt('进港着陆');
  assert.equal(crown, 1);
  assert.equal(downloads.get('/assets/station/hangar.glb'), 2);
  await open();
  await page.locator('[data-port="RHEA-TQ"]').click();
  await wait(() => NMS.course && document.pointerLockElement);
  await page.evaluate(() => { NMS.stationView([0, 0, 9000], [0, 0, 0], 0, 'A01', 'tq'); });
  // The canvas owns the pointer here, so this one is on the drive key.
  await page.keyboard.press('g');
  await wait(() => NMS.voyage?.flying);
  await page.evaluate(() => document.exitPointerLock());
  await goOn();
  await wait(() => NMS.state === 'space' && !NMS.voyage, 300000);
  assert.equal(await page.evaluate(() => NMS.stats().paused), false);
  assert.deepEqual(errors, []);
  console.log('PASS berth list at desktop sizes, browser lock release, D04 and A01 download retries');
} finally {
  await browser.close();
  server.close();
}
