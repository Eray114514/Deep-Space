// Exercise the real title and pause menus, including a live FSR change and
// a full resource rebuild. Keep the saved settings local to this browser.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const out = 'test-results/gfx-page';
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(30000);
  const ready = () => page.waitForFunction(() => window.NMS?.booted, null, { timeout: 180000 });
  const errors = [];
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
  page.on('console', m => {
    if (/GPUValidationError|Error while parsing WGSL|GPUPipelineError/i.test(m.text())) errors.push(m.text());
  });
  const click = selector => page.locator(selector).click();
  const press = key => page.keyboard.press(key);
  const panel = page.locator('#graphics-settings-panel');
  const shot = async name => {
    await panel.locator('.gfx-guide img').evaluate(img => img.decode());
    await page.waitForTimeout(500);
    await page.screenshot({path: out + '/' + name + '.png'});
    const overflow = await panel.evaluate(el => [...el.querySelectorAll('.gfx-shell,.gfx-body,.gfx-row')]
      .filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.className));
    assert.deepEqual(overflow, []);
    console.log(name);
  };
  await page.goto('http://127.0.0.1:' + port + '/?renderer=webgpu');
  await ready();
  await click('#hero-splash');
  await click('#hero-settings-btn');
  await shot('display');
  assert.equal(await panel.locator('.selected').getAttribute('data-setting'), 'quality');
  const compareReady = () => page.waitForFunction(() =>
    document.querySelector('.gfx-compare[open] [role=status]')?.textContent === '');
  await press('KeyV');
  await compareReady();
  await shot('compare');
  await press('ArrowRight');
  assert.equal(await panel.locator('.gfx-compare input').inputValue(), '53');
  await press('KeyE');
  await click('[data-side=left]');
  await compareReady();
  assert.equal(await panel.locator('[data-scene] strong').textContent(), '林下');
  await press('Escape');
  assert.equal(await panel.isVisible(), true);
  assert.equal(await panel.locator('#graphics-settings-apply').isDisabled(), true);
  await press('KeyE');
  await shot('world');
  await press('KeyE');
  const tree = panel.locator('[data-setting=treeReach] strong');
  const initial = await tree.textContent();
  await click('[data-setting=reach] i:first-of-type');
  assert.equal(await tree.textContent(), initial);
  await shot('flora');
  await press('KeyE');
  await click('[data-setting=shadows]');
  await shot('light');
  await press('Escape');
  assert.equal(await panel.isVisible(), false);
  await click('#hero-settings-btn');
  assert.equal(await panel.locator('#graphics-settings-apply').isDisabled(), true);
  await click('[data-setting=adaptive]');
  await click('[data-setting=fsr]');
  await page.locator('[data-setting=sharpness] input').focus();
  await press('ArrowRight');
  await press('KeyF');
  console.log('live applied');
  assert.equal(await panel.isVisible(), false);
  const stats = await page.evaluate(() => NMS.stats());
  assert.equal(stats.adaptiveMaxStage, 0);
  assert.equal(stats.fsrScale, 2 / 3);
  assert.equal(stats.fsrSharpness, 0.6);
  // Change reconstruction ratios without reloading or touching terrain.
  for (const scale of [1 / 1.7, 0.5]) {
    await click('#hero-settings-btn');
    await click('[data-setting=fsr]');
    await click('#graphics-settings-apply');
    await page.waitForFunction(value => {
      const stats = NMS.stats();
      return stats.fsrScale === value && Math.abs(stats.dpr - value * devicePixelRatio) < 0.01;
    }, scale);
    await page.waitForTimeout(300);
  }
  await click('#hero-start-btn');
  console.log('starting flight');
  await page.waitForSelector('#hero-overlay.hidden', { state: 'attached' });
  await page.waitForFunction(() => !document.body.classList.contains('hero-active'), null, { timeout: 120000 });
  await press('Escape');
  await click('#pause-settings-btn');
  await shot('pause');
  const before = await page.evaluate(() => NMS.stats());
  await click('[data-tab=world]');
  await click('[data-setting=terrain]');
  await click('[data-setting=bloom]');
  await click('[data-tab=light]');
  for (const key of ['shadows', 'ao', 'lighting']) await click('[data-setting=' + key + ']');
  await press('KeyF');
  assert.equal(await panel.isVisible(), false);
  const live = await page.evaluate(() => NMS.stats());
  assert.notEqual(live.graphicsDetail.terrain, before.graphicsDetail.terrain);
  assert.equal(live.graphicsDetail.bloom, !before.graphicsDetail.bloom);
  assert.equal(live.graphicsDetail.ao, !before.graphicsDetail.ao);
  assert.equal(live.graphicsDetail.reflections, before.graphicsDetail.reflections);
  assert.equal(live.graphicsDetail.diffuse, live.graphicsOverrides.lighting !== 'performance');
  assert.equal(live.shadowDistance, before.shadowDistance);
  assert.equal(await page.locator('#pause-overlay').isVisible(), true);
  await click('#pause-settings-btn');
  await press('KeyR');
  await page.locator('[data-setting=quality]').focus();
  for (let i = 0; i < 3; i++) await press('ArrowRight');
  await press('KeyE');
  await press('ArrowRight');
  await press('KeyE');
  await press('KeyE');
  await press('ArrowRight');
  await Promise.all([page.waitForEvent('load'), press('KeyF')]);
  await ready();
  const after = await page.evaluate(() => NMS.stats());
  assert.equal(after.quality, 'high');
  assert.deepEqual(after.graphicsOverrides, { terrain: 'ultra', shadows: 'ultra' });
  assert.equal(after.shadowDistance, 500);
  assert.equal(after.adaptiveMaxStage, 3);
  assert.deepEqual(errors, []);
  console.log('PASS: hero, pause, cancellation, live settings and custom preset reload');
} finally {
  await browser.close();
  server.close();
}
