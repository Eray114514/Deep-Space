// One WebGPU session for a keyboard tap, the touch action and a running
// jump onto the real lowered ramp. Keep the camera and body in the berth.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';

const out = process.env.SHOT_OUT || 'test-results/tianque/jump';
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
try {
  const page = await browser.newPage({ hasTouch: true, viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', e => { errors.push(String(e)); console.error(e); });
  const quality = process.env.QUALITY || 'performance';
  await openTestGame(page, `http://127.0.0.1:${port}/?quality=${quality}`);
  const wait = predicate => page.waitForFunction(predicate, null, { timeout: 90000 });
  const photo = name => page.screenshot({ path: `${out}/${name}.png` });
  const action = page.locator('#btn-jump');
  await page.locator('#hero-splash').tap();
  await wait(() => NMS._internals.arrival?.ready && !document.querySelector('#hero-overlay').classList.contains('hero-settling'));
  await page.locator('#hero-start-btn').tap();
  await wait(() => NMS.state === 'hangar' && !NMS._internals.arrival && NMS._internals.surfaceGameplay.fpBody.root.visible);
  const floor = await page.evaluate(() => {
    NMS.setAdaptiveQualityLocked(true);
    NMS.resetAdaptiveQuality();
    const d = NMS._internals.departure;
    d.pitch = -1.32;
    return d.eye.y;
  });
  await page.evaluate(() => NMS.resetPerformanceStats());
  await wait(() => NMS.stats().performanceFrames >= 15);
  await photo('standing');
  await page.keyboard.press('Space');
  await wait(() => NMS._internals.surfaceGameplay.fpBody.wAir > .9);
  await photo('jump');
  await wait(() => NMS._internals.departure.grounded);
  assert.equal(await page.evaluate(() => NMS._internals.departure.eye.y), floor);
  assert.equal(await action.getAttribute('aria-label'), '跳跃');
  await action.tap();
  const apex = await wait(() => {
    const d = NMS._internals.departure;
    return d.verticalSpeed < 0 && d.eye.y;
  });
  const height = await apex.jsonValue();
  assert.ok(height > floor + .7 && height <= floor + .901);
  await wait(() => NMS._internals.departure.grounded);
  await page.evaluate(() => {
    const d = NMS._internals.departure;
    d.pitch = -.2;
    d.eye.z = d.stand - d.view.rampTipLocal().z - 4;
  });
  await wait(() => document.querySelector('#btn-jump').getAttribute('aria-label') === '交互');
  // Measure work tied to crossing, independent of the test GPU's frame rate.
  await page.evaluate(() => {
    const { nodePipeline: pipeline, scene } = NMS._internals;
    const light = pipeline.indirectLight;
    const check = window.rampCheck = {
      epoch: pipeline.frameState.epoch, active: light.active,
      targets: [...light.transport.layers.values()], scans: 0,
    };
    const prewarm = pipeline.prewarm;
    pipeline.prewarm = function (root, ...args) {
      if (root === scene) check.scans++;
      return prewarm.call(this, root, ...args);
    };
  });
  await page.keyboard.down('Shift');
  await page.keyboard.down('w');
  await wait(() => NMS._internals.departure.velocity.z > 5);
  await page.keyboard.press('Space');
  await wait(() => !NMS._internals.departure.grounded);
  await wait(() => NMS.state === 'shipwalk');
  await page.keyboard.up('w');
  await page.keyboard.up('Shift');
  assert.ok(await page.evaluate(() => {
    const { departure: d, shipView } = NMS._internals;
    return d.grounded && d.bodyPos.y === d.floorAt(d.bodyPos.x, d.bodyPos.z)
      && d.bodyPos.z < shipView.rampTipLocal().z - .41;
  }), 'touch down on the ramp before boarding');
  await photo('ramp');
  await page.keyboard.press('f');
  assert.ok(await page.evaluate(() => NMS._internals.shipView.rampWalkable()),
    'the door stays down under the player');
  await page.keyboard.down('s');
  await wait(() => {
    const d = NMS._internals.departure;
    return NMS.state === 'hangar' && d.bodyPos.z > d.view.rampTipLocal().z + 1;
  });
  await page.keyboard.up('s');
  // Keep looking with one finger held across the whole threshold.
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: y == null ? [] : [{ x: 740, y, id: 1 }],
  });
  const pitch = await page.evaluate(() => NMS._internals.departure.pitch);
  await touch('touchStart', 360);
  await touch('touchMove', 330);
  await page.keyboard.down('w');
  await wait(() => NMS.state === 'shipwalk' && NMS._internals.shipView.walkPos.z < 14);
  await page.keyboard.up('w');
  await touch('touchMove', 300);
  await touch('touchEnd');
  const turn = await page.evaluate(() => NMS._internals.shipView.walkPitch);
  assert.ok(Math.abs(turn - pitch - .0024 * 60) < .001, 'one continuous touch drag across both floors');
  const result = await page.evaluate(() => {
    const { nodePipeline: pipeline } = NMS._internals;
    const { epoch, active, targets, scans } = window.rampCheck;
    const light = pipeline.indirectLight;
    return {
      cuts: pipeline.frameState.epoch - epoch, scans,
      lighting: light.active === active && light.enabled === active,
      reused: !active || (targets.length > 0 && targets.every(t => [...light.transport.layers.values()].includes(t))),
    };
  });
  assert.deepEqual(result, { cuts: 0, scans: 0, lighting: true, reused: true });
  assert.deepEqual(errors, []);
  console.log('PASS warehouse jump, touch, ramp landing, walk off and reboard with continuous history and lighting', quality);
} finally {
  await browser.close();
  server.close();
}
