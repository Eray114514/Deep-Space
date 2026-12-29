// What a player sees when the game cannot be drawn: a browser without WebGPU,
// and one whose graphics card does not answer. Then the questions before the
// start: a 32-bit browser, little memory, and a last visit that broke off.
// Needs no graphics card itself.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startServer } from './server.js';
import { resolveSystemChromePath } from './browser.js';

const { server, port } = await startServer(0);
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || resolveSystemChromePath() || undefined,
  args: ['--disable-gpu'],
});
async function meet(locale, prepare) {
  const page = await browser.newPage({ locale });
  const loads = [];
  page.on('framenavigated', () => loads.push(1));
  await page.addInitScript(prepare);
  await page.goto(`http://127.0.0.1:${port}/?renderer=webgl`);
  await page.waitForFunction(() => !document.getElementById('graphics-notice').classList.contains('hidden'), null, { timeout: 60000 });
  const seen = () => page.evaluate(() => {
    const shown = (id) => { const e = document.getElementById(id); return Boolean(e?.offsetParent) && e.textContent; };
    return {
      title: shown('graphics-notice-title'), summary: shown('graphics-notice-summary'),
      steps: [...document.querySelectorAll('#graphics-notice-steps b')].map((e) => e.textContent),
      copy: shown('graphics-notice-copy'), retry: shown('graphics-notice-retry'), detail: shown('graphics-notice-detail'),
      loading: Boolean(document.getElementById('loading')?.offsetParent), game: Boolean(window.NMS),
      canvases: document.querySelectorAll('#app canvas').length,
    };
  });
  return { page, seen, loads };
}
try {
  const without = () => { delete Navigator.prototype.gpu; };
  const silent = () => { GPU.prototype.requestAdapter = async () => null; };
  await Promise.all([
    (async () => {
      const { page, seen } = await meet('zh-CN', without);
      const early = await seen();
      assert.match(early.title, /浏览器/);
      assert.equal(early.steps.length, 3);
      assert.match(early.steps[0], /Chrome.*Edge/);
      assert.ok(early.copy && early.retry && !early.loading);
      // The game's own modules arrive later and must neither start nor clear the notice.
      await page.waitForLoadState('networkidle');
      const late = await seen();
      assert.equal(late.title, early.title);
      assert.equal(late.game, false);
      assert.equal(late.canvases, 0);
    })(),
    (async () => {
      const { seen } = await meet('en-US', without);
      assert.match((await seen()).title, /browser/i);
    })(),
    (async () => {
      const { seen, loads } = await meet('zh-CN', silent);
      const notice = await seen();
      assert.match(notice.title, /显卡/);
      assert.match(notice.summary, /不用更换/);
      assert.equal(notice.copy, false, 'another browser would not help');
      assert.ok(notice.retry && notice.detail);
      assert.equal(notice.game, false);
      assert.equal(loads.length, 1);
    })(),
  ]);

  // An old browser cannot parse the page's other scripts: the card says so by itself.
  {
    const page = await browser.newPage({ locale: 'zh-CN' });
    await page.addInitScript(() => { HTMLScriptElement.supports = () => false; });
    await page.route('**/src/**', route => route.abort());
    await page.goto(`http://127.0.0.1:${port}/`);
    assert.match(await page.innerText('#loading-help'), /最新版的 Chrome 或 Edge/);
    assert.equal(await page.isVisible('#loading-percent'), false, 'the card still stands at 0%');
    await page.close();
  }

  // The questions. main.js is cut down to its first lines: it waits for the gate.
  const waits = "window.deepSpaceBoot?.begun(); if (window.deepSpaceGate) await window.deepSpaceGate; window.started = true;";
  async function visit(context, prepare = () => {}) {
    const page = await context.newPage();
    await page.addInitScript(prepare);
    await page.route('**/src/main.js*', route => route.fulfill({ contentType: 'text/javascript', body: waits }));
    await page.goto(`http://127.0.0.1:${port}/`);
    const asked = () => page.waitForFunction(() => window.started ? 'started' : !document.getElementById('graphics-notice').classList.contains('hidden')
      && document.getElementById('graphics-notice-title').textContent).then(handle => handle.jsonValue());
    return { page, asked, quality: () => page.evaluate(() => JSON.parse(localStorage.getItem('deep-space.graphics.v1'))?.quality) };
  }
  const plenty = () => Object.defineProperty(Navigator.prototype, 'deviceMemory', { get: () => 16, configurable: true });
  const little = () => Object.defineProperty(Navigator.prototype, 'deviceMemory', { get: () => 4, configurable: true });
  // Eight is a real eight only in a browser that can say sixteen.
  const eight = () => Object.defineProperty(Navigator.prototype, 'deviceMemory', { get: () => 8, configurable: true });
  const older = () => {
    Object.defineProperty(Navigator.prototype, 'deviceMemory', { get: () => 8, configurable: true });
    Object.defineProperty(NavigatorUAData.prototype, 'brands', { get: () => [{ brand: 'Chromium', version: '140' }] });
  };
  for (const [prepare, answer] of [[eight, /约 8 GB|内存可能不够/], [older, /started/]]) {
    const context = await browser.newContext({ locale: 'zh-CN' });
    assert.match(await (await visit(context, prepare)).asked(), answer);
    await context.close();
  }
  // The driver was refused memory twice (main.js): said to be that, with a way on.
  {
    const context = await browser.newContext({ locale: 'zh-CN' });
    const { page, asked } = await visit(context, plenty);
    assert.equal(await asked(), 'started');
    const lost = (light) => page.evaluate(async (light) => {
      const { showGraphicsNotice } = await import('/src/graphics-notice.js');
      window.chosen = null;
      showGraphicsNotice('webgpu-memory', 'failed with E_OUTOFMEMORY', { light }).then((choice) => { window.chosen = choice; });
    }, light);
    await lost(false);
    assert.match(await page.innerText('#graphics-notice-title'), /内存不够/);
    assert.match(await page.innerText('#graphics-notice-steps'), /关掉其他网页[^]*虚拟内存/);
    assert.match(await page.innerText('#graphics-notice-detail'), /E_OUTOFMEMORY/);
    assert.equal(await page.locator('#graphics-notice-light').count(), 0, 'nothing lighter than the lightest');
    await lost(true);
    await page.click('#graphics-notice-light');
    await page.waitForFunction(() => window.chosen === 'light');
    await context.close();
  }
  const narrow = () => { NavigatorUAData.prototype.getHighEntropyValues = async () => ({ bitness: '32' }); };
  {
    const context = await browser.newContext({ locale: 'zh-CN' });
    const first = await visit(context, plenty);
    assert.equal(await first.asked(), 'started', 'a fit browser was asked something');
    await first.page.evaluate(() => window.deepSpaceRun({ phase: 'playing', quality: 'balanced' }));
    // Open in another tab, loaded again, left: nothing has broken off.
    const second = await visit(context, plenty);
    assert.equal(await second.asked(), 'started', 'a visit still open counted as broken off');
    await second.page.reload();
    assert.equal(await second.asked(), 'started', 'a reload counted as broken off');
    await second.page.goto('about:blank');
    // Taken away: the page is gone and its note is still there.
    const third = await visit(context, plenty);
    assert.equal(await third.asked(), 'started');
    await third.page.evaluate(() => window.deepSpaceRun({ phase: 'loading', quality: 'balanced' }));
    const session = await context.newCDPSession(third.page);
    session.send('Page.crash').catch(() => {});
    await third.page.waitForEvent('crash');
    const fourth = await visit(context, plenty);
    assert.match(await fourth.asked(), /上次没加载完/);
    assert.equal(await fourth.page.evaluate(() => Boolean(window.started)), false, 'the game did not wait');
    await fourth.page.click('#graphics-notice-light');
    await fourth.page.waitForFunction(() => window.started);
    assert.equal(await fourth.quality(), 'performance');
    await context.close();
  }
  {
    const context = await browser.newContext({ locale: 'zh-CN' });
    const page = await visit(context, little);
    assert.match(await page.asked(), /内存可能不够/);
    await page.page.click('#graphics-notice-go');
    await page.page.waitForFunction(() => window.started);
    assert.equal(await page.quality(), undefined, 'the preset changed without being asked');
    await page.page.reload();
    assert.equal(await page.asked(), 'started', 'asked twice');
    await context.close();
  }
  {
    const context = await browser.newContext({ locale: 'en-US' });
    const page = await visit(context, narrow);
    assert.match(await page.asked(), /64-bit/);
    await page.page.click('#graphics-notice-anyway');
    await page.page.waitForFunction(() => window.started);
    await context.close();
  }
  // Drawn with the graphics in the processor: said before the download, once, and
  // again after the browser has had a card in between.
  {
    const context = await browser.newContext({ locale: 'zh-CN' });
    const drawn = (vendor, model) => `Object.defineProperty(Navigator.prototype, 'deviceMemory', { get: () => 4, configurable: true });
      GPU.prototype.requestAdapter = async () => ({ info: { vendor: '${vendor}', architecture: '', description: '${model}' } });`;
    const processor = drawn('intel', 'Intel(R) Iris(R) Xe Graphics'), card = drawn('nvidia', 'NVIDIA GeForce RTX 4060 Laptop GPU');
    const first = await visit(context, processor);
    assert.match(await first.asked(), /独立显卡/);
    assert.match(await first.page.innerText('#graphics-notice-summary'), /Intel Iris Xe/);
    assert.equal(await first.page.locator('#graphics-notice-steps li').count(), 3);
    assert.match(await first.page.innerText('#graphics-notice-steps'), /chrome\.exe|exe 文件/);
    assert.ok(await first.page.isVisible('#graphics-notice-settings') && await first.page.isVisible('#graphics-notice-copy'));
    assert.equal(await first.page.evaluate(() => Boolean(window.started)), false, 'the game did not wait');
    await first.page.evaluate(() => localStorage.setItem('deep-space.graphics.v1', JSON.stringify({ quality: 'ultra' })));
    await first.page.reload();
    await first.asked();
    await first.page.click('#graphics-notice-insist');
    await first.page.waitForFunction(() => window.started);
    assert.equal(await first.quality(), 'auto', 'a preset picked for the card was kept');
    await first.page.reload();
    assert.equal(await first.asked(), 'started', 'asked twice, or about memory as well');
    await first.page.goto('about:blank');
    const second = await visit(context, card);
    assert.equal(await second.asked(), 'started', 'a card was taken for integrated graphics');
    await second.page.goto('about:blank');
    const third = await visit(context, processor);
    assert.match(await third.asked(), /独立显卡/, 'silent although the card is idle again');
    await context.close();
  }
  console.log('graphics notice: integrated graphics, no WebGPU (zh, en), no graphics card, an old browser, 32-bit, little memory, a broken visit OK');
} finally {
  await browser.close();
  server.close();
}
