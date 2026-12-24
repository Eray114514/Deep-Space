// Real player routes. No archived-route fixture, deep link or forced warp.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';

const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
const page = await browser.newPage({ viewport: { width: 1440, height: 810 } });
const errors = new Set();
page.on('pageerror', e => errors.add(e.message));
page.on('console', m => {
  if (m.type() === 'error' || /GPUValidationError|shader error/i.test(m.text())) errors.add(m.text().slice(0, 500));
});
const out = process.env.SHOT_OUT;
const capture = async name => {
  if (!out) return;
  await page.screenshot({ path: `${out}/${name}.png` });
};
const waitFor = (predicate, arg) => page.waitForFunction(predicate, arg, { timeout: 120000 });
try {
  if (out) await mkdir(out, { recursive: true });
  await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&freeze=1&time=0&weather=clear`);
  await page.evaluate(() => NMS.land(0, 0, 'meadow'));
  await waitFor(() => NMS.state === 'walk');
  console.log('Preparing daylight flight');
  await page.evaluate(() => { NMS.setSunAltitude(0, 38); NMS.setTimeFrozen(true); });
  // Let the renderer publish the new reference-body transform before
  // switching from a body-fixed walker to a free-flight position.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())))));
  await page.evaluate(() => {
    const ref = NMS.referenceState(), radius = NMS.planets()[0].R;
    NMS.teleport(0, (ref.terrainRadius - radius + 460) / radius, {
      dir: ref.playerLocal, horizon: true, pitch: .06,
    });
  });
  await waitFor(() => NMS.state === 'space' && NMS.alt() < 500 && NMS.alt() > 420 &&
    NMS._internals.universe.backdropMaterial.uniforms.uDim.value > .999);
  await page.evaluate(() => {
    const { warpConduit, universe } = NMS._internals;
    const check = window.transitCheck = { pulsed: false, foregroundLeak: false,
      choice: false, rift: false, swap: null, system: NMS.system().id };
    const observe = () => {
      const flow = NMS.stats().transitChannels;
      if (NMS.state === 'space' && flow.fold > .7 && flow.shockAmp > .2) {
        check.pulsed = true;
        check.foregroundLeak ||= warpConduit.group.visible || warpConduit.stars.visible
          || universe.starMaterial.uniforms.uDim.value < .999;
      }
      check.choice ||= !document.querySelector('#route-choice').classList.contains('hidden');
      check.rift ||= NMS.riftState().active || !document.querySelector('#fold-nav').hidden;
      if (NMS.system().id !== check.system && check.swap === null) {
        check.swap = { visible: warpConduit.group.visible, coverage: warpConduit.state.coverage, sky: flow.sky };
      }
      requestAnimationFrame(observe);
    };
    requestAnimationFrame(observe);
  });
  await page.waitForTimeout(1200);
  console.log('Pulse altitude', await page.evaluate(() => NMS.alt()));
  await page.keyboard.press('Space');
  await waitFor(() => transitCheck.pulsed && !NMS.stats().pulse && NMS.stats().transitChannels.shockAmp === 0);
  assert.equal(await page.evaluate(() => transitCheck.foregroundLeak), false);
  console.log('Daylight pulse refracts the scene with no foreground particles');
  await page.evaluate(() => NMS.teleport(0, 2.5, { horizon: true, pitch: -.35 }));
  await waitFor(() => NMS._internals.universe.backdropMaterial.uniforms.uDim.value === 0);
  await page.keyboard.press('m');
  await waitFor(() => NMS.starMapOpen);
  const target = await page.evaluate(() => {
    const { universe, starMap } = NMS._internals;
    const star = universe.nearStarsList.find(s => s.id === 'MW-0919');
    NMS.selectStarMapTarget(star.id);
    const body = starMap.systemPreview(star).bodies.find(b => b.bodyId === 'planet-4');
    return { id: star.id, index: body.index, body: body.bodyId };
  });
  await page.locator(`#sm-systemGlyph [data-glyph-index="${target.index}"]`).click({ force: true });
  await waitFor(() => document.querySelector('#sm-planetLeft').classList.contains('active'));
  await capture('00-map');
  // Exercise the obsolete shortcut and even the hidden control synchronously,
  // while the actual navigation click still owns the pending destination.
  await page.evaluate(() => {
    document.querySelector('#sm-routeAction').addEventListener('click', () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit2', cancelable: true }));
      document.querySelector('#route-rift-btn').click();
    }, { once: true });
  });
  await page.locator('#sm-routeAction').click();
  await waitFor(() => NMS.course && !NMS.starMapOpen || transitCheck.rift || transitCheck.choice);
  assert.equal(await page.evaluate(() => !!NMS.voyage), false, 'choosing a star moves nothing');
  assert.equal(await page.evaluate(() => NMS.course.bodyId), target.body);
  await page.keyboard.press('g');
  await waitFor(() => NMS.voyage?.between);
  await page.keyboard.press('g');
  assert.equal(await page.evaluate(() => !!NMS.voyage && !NMS.voyage.left), true, 'no way out between two stars');
  console.log('The drive key set off for another star', target);
  for (const left of out ? [12, 9, 6, 4, 2, 1, .4] : []) {
    await waitFor(s => !NMS.voyage || NMS.voyage.remaining < s, left);
    await capture('star-' + left);
  }
  await waitFor(id => NMS.state === 'space' && !NMS.voyage && NMS.system().id === id, target.id);
  await page.waitForTimeout(600);
  await capture('zz-arrival');
  const result = await page.evaluate(() => ({ ...transitCheck, arrived: NMS.system().id,
    conduit: NMS._internals.warpConduit.group.visible, starMap: NMS.starMapOpen }));
  console.log(result);
  for (const key of ['choice', 'rift', 'conduit', 'starMap']) assert.equal(result[key], false, key);
  assert.equal(result.arrived, target.id);
  assert.deepEqual([...errors], []);
} catch (error) {
  console.error(await page.evaluate(() => ({ state: window.NMS?.state, alt: window.NMS?.alt(),
    check: window.transitCheck, warp: window.NMS?.warpPreparationState() })).catch(() => null));
  throw error;
} finally {
  if (errors.size) console.error([...errors].slice(0, 4));
  await browser.close();
  server.close();
}
