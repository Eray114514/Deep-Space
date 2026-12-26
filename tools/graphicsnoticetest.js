// What a player sees when the game cannot be drawn: a browser without WebGPU,
// and one whose graphics card does not answer. Needs no graphics card itself.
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
  console.log('graphics notice: no WebGPU (zh, en) and no graphics card OK');
} finally {
  await browser.close();
  server.close();
}
