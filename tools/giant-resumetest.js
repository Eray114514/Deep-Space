import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { resolveSystemChromePath } from './browser.js';
import { startServer } from './server.js';

// Start at the normal title in a fresh browser context. Deliberately give
// the save an incorrect array index so only the canonical IDs can work.
const browser = await chromium.launch({
  executablePath: resolveSystemChromePath(), headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgpu'],
});
const { server, port } = await startServer(0);
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem('deepspace.save.v1', JSON.stringify({
    v: 1, savedAt: Date.now(), systemId: 'MW-0002', bodyId: 'planet-7', bodyIndex: 0,
    bodyName: '拉里萨星', local: [0, 0, 0], mode: 'giant',
  })));
  await page.goto('http://127.0.0.1:' + port + '/?save=1&renderer=webgpu&quality=ultra');
  await page.waitForFunction('window.NMS && NMS.booted', null, { timeout: 145000 });
  assert.equal(await page.evaluate(() => NMS.stats().rendererBackend), 'webgpu');
  // Only actual colour submissions count. The first view under the warp
  // reveal matters even before the saved location is restored.
  await page.evaluate(() => {
    const world = NMS._internals.nodePipeline.world;
    const pipeline = world.pipeline;
    const tally = window.giantDraws = { requested: null, first: null, full: 0, preview: 0, missed: 0 };
    world.pipeline = function(material, ...args) {
      const result = pipeline.call(this, material, ...args);
      const [state, kind] = args;
      if (kind === 'shadow' || !material.uniforms?.uBolt) return result;
      if (args[10]) tally.requested ??= performance.now();
      else {
        tally.first ??= performance.now();
        if (!result) tally.missed++;
        else if ([...state.pipelines.values()].some(e => e.pipeline === result)) tally.full++;
        else tally.preview++;
      }
      return result;
    };
  });
  await page.locator('#hero-splash').click({ timeout: 40000 });
  await page.locator('#hero-continue-btn').click({ timeout: 40000 });
  await page.waitForFunction(() => NMS._internals.universe.system.star.id === 'MW-0002'
    && NMS.state === 'space' && NMS.alt() < -1690000, null, { timeout: 85000 });
  await page.waitForTimeout(2100);
  const state = await page.evaluate(() => {
    const { universe, nav, spaceCtl, audio } = NMS._internals;
    const p = universe.system.bodyById.get('planet-7');
    return { radius: p.worldPositionToLocal(nav.pos).length(), speed: spaceCtl.speed,
      guide: document.getElementById('giant-course').textContent,
      pressureGain: audio.rumble?.amp.gain.value };
  });
  if (process.argv[2]) await page.screenshot({ path: process.argv[2], type: 'jpeg', quality: 94 });
  assert.deepEqual(errors, []);
  const draws = await page.evaluate(() => window.giantDraws);
  console.log('Arrival cloud draws', draws);
  assert.ok(draws.requested !== null && draws.requested < draws.first, 'No volume preparation before arrival');
  assert.ok(draws.full > 0 && draws.missed === 0, 'Missing volume during warp or resume');
  assert.ok(state.radius < 1 && state.speed < .1, JSON.stringify(state));
  assert.match(state.guide, /任意方向/);
  assert.ok(state.pressureGain > .01, 'The pressure oscillator should be audible at the centre');
  // Return to the convective zone and wait for an actual in-game event,
  // including propagation time, without injecting a flash into the mixer.
  await page.evaluate(() => {
    const { universe } = NMS._internals;
    const body = universe.system.bodyById.get('planet-7');
    NMS.teleport(universe.system.planets.indexOf(body), -.16);
  });
  await page.waitForFunction(() => NMS._internals.audio.echoes?.length > 0, null, { timeout: 20000 });
  await page.waitForFunction(() => NMS._internals.audio.sfx.played.thunder >= 2, null, { timeout: 15000 });
  assert.deepEqual(errors, []);
  console.log('PASS: cross-system giant centre resume', state);
} finally {
  await browser.close();
  server.close();
}
