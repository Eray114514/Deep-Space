// M5b capture + WebGPU parity test for PortalCompositePass.
// Captures a live spatial rift (plane-open) plus planar cleft tearing (plane-cleft)
// and wormhole sphere mouth (sphere-mouth) branches on real scene/portal textures.
// Run: node tools/webgpu-parity/portal-composite-paritytest.js [--recapture]
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { capturePass, CAPTURES_ROOT } from './capture.js';
import { replayPass } from './replay-runner.js';

const PORTAL_SCENES = ['plane-open', 'plane-cleft', 'sphere-mouth'];
const args = process.argv.slice(2);
const recapture = args.includes('--recapture');
const scenesIdx = args.indexOf('--scenes');
const scenes = scenesIdx >= 0 ? args[scenesIdx + 1].split(',').filter(Boolean) : PORTAL_SCENES;

let riftOpened = false;
async function ensureRiftOpen(page) {
  if (riftOpened) return;
  const target = await page.evaluate(() => {
    const { universe, starMap } = NMS._internals;
    for (const star of universe.nearStarsList) {
      const preview = starMap.systemPreview(star);
      const body = preview.bodies.find((c) => !c.isMoon && !['gasGiant', 'iceGiant', 'blackHole'].includes(c.type));
      if (body) return { starId: star.id, bodyIndex: body.index };
    }
    return null;
  });
  if (!target) throw new Error('No neighboring planet target found for rift capture');

  await page.evaluate((id) => {
    NMS.openStarMap();
    NMS.selectStarMapTarget(id);
  }, target.starId);
  await page.locator(`#sm-systemGlyph [data-glyph-index="${target.bodyIndex}"]`).click({ force: true });
  await page.waitForFunction(() => document.querySelector('#sm-planetLeft')?.classList.contains('active'));
  await page.locator('#sm-routeAction').click({ force: true });
  await page.waitForFunction(() => !document.getElementById('route-choice').classList.contains('hidden'));
  await page.waitForTimeout(250);
  await page.locator('#route-rift-btn').click();

  await page.waitForFunction(() => {
    const rift = NMS.riftState();
    return rift && rift.phase === 'open' && rift.open > 0.95 && rift.composite && rift.farRendered;
  }, null, { timeout: 90000 });
  await page.waitForTimeout(800);
  riftOpened = true;
}

const missing = scenes.filter((s) => !existsSync(join(CAPTURES_ROOT, 'portal-composite', s, 'manifest.json')));
if (recapture || missing.length > 0) {
  await capturePass({
    passName: 'portal-composite',
    scenes: recapture ? scenes : missing,
    beforeScene: async (page) => { await ensureRiftOpen(page); },
  });
}

const summary = await replayPass({
  passName: 'portal-composite',
  scenes,
  diffScale: 1000,
  exposure: 0.7,
});

assert.equal(summary.pageErrors.length, 0, `Page errors: ${summary.pageErrors.join('; ')}`);
assert.equal(summary.allPassed, true, 'PortalCompositePass failed parity thresholds; inspect test-results/webgpu-parity/reports/portal-composite/');
console.log('portal-composite-paritytest: ALL SCENES PASSED');
