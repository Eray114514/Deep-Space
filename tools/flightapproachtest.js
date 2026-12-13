// Hold a real Shift key from orbit through the atmosphere. Capture the
// rendered exhaust as well as controller intent on every simulation step.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';

const out = 'test-results/flight-approach';
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', e => { console.error(e.message); errors.push(e.message); });
  page.on('console', m => {
    if (/validation error|invalid shader|compilation failure|shader error|ERROR: 0:/i.test(m.text()) && errors.length < 5) {
      console.error(m.text().slice(0, 700));
      errors.push(m.text());
    }
  });
  await openTestGame(page, `http://127.0.0.1:${port}/?quality=performance&nohero=1&nolock=1&scene=orbit&weather=clear&shaderchecks=1`);
  await page.evaluate(async () => {
    const { findLandingSite } = await import('/src/ship-landing.js');
    const { Matrix4, Vector3 } = await import('three');
    const { universe, spaceCtl, ship } = NMS._internals;
    const planet = universe.system.planets[0];
    // Preselect a dry site with the real gear footprint. The game also
    // calls high hover 'landed', so verify actual ground contact below.
    const start = planet.scenicDir(planet.sunDirLocal);
    const tangent = new Vector3().crossVectors(start, planet.sunDirLocal).normalize();
    const horizonQuat = (up, heading, out) => {
      const right = new Vector3().crossVectors(heading, up).normalize();
      const fwd = new Vector3().crossVectors(up, right);
      return out.setFromRotationMatrix(new Matrix4().makeBasis(right, up, fwd.negate()));
    };
    for (let i = 0; i < 80; i++) {
      const dir = start.clone().addScaledVector(tangent, i * 120 / planet.R).normalize();
      const ground = planet.surfaceRadius(dir);
      if (ground < planet.seaRadius) continue;
      const at = dir.clone().multiplyScalar(ground + 71);
      const q = planet.frameOrientation.clone().identity().setFromUnitVectors(new Vector3(0, 0, 1), dir);
      if (!findLandingSite(planet, at, q, { horizonQuat }).landable) continue;
      NMS.teleport(0, (420000 + ground - planet.R) / planet.R, { dir: dir.toArray() });
      break;
    }
    NMS.shipViewDebug.setViewMode('chase');
    window.diagnostics = { maxHeat: 0, maxSpeed: 0 };
    const update = spaceCtl.update.bind(spaceCtl);
    window.run = { start: performance.now(), time: 0, minBoost: 1, minExhaust: 1, contacts: NMS.terrainFollowState().clampContacts };
    spaceCtl.update = dt => {
      update(dt);
      if (!run.time && !spaceCtl.boostLevel) return;
      run.time += dt;
      diagnostics.maxHeat = Math.max(diagnostics.maxHeat, spaceCtl.heat);
      diagnostics.maxSpeed = Math.max(diagnostics.maxSpeed, spaceCtl.speed);
      run.minBoost = Math.min(run.minBoost, spaceCtl.boostLevel);
      if (run.time > 2) run.minExhaust = Math.min(run.minExhaust, ship.ext.exhaust.thrust);
    };
  });
  await page.waitForFunction(() => NMS.alt() > 419000);
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.press('g');
  for (const height of [340000, 130000, 85000, 52000, 20000, 5000, 500, 72]) {
    await page.waitForFunction(h => NMS.alt() < h, height, { timeout: 90000 });
    const data = await page.evaluate(() => ({
      ...window.run, realSeconds: (performance.now() - window.run.start) / 1000, alt: NMS.alt(), speed: NMS._internals.spaceCtl.speed, heat: NMS._internals.spaceCtl.heat, ...diagnostics,
      contactsNow: NMS.terrainFollowState().clampContacts,
    }));
    console.log(height, JSON.stringify(data));
    if (height !== 72) await page.screenshot({ path: out + '/' + height + '.jpg' });
    assert.ok(data.minBoost >= .79 && data.minExhaust > .4);
    assert.equal(data.contactsNow, data.contacts);
    if (height === 500) {
      assert.ok(data.time > 50 && data.time < 100);
      assert.ok(data.maxHeat > .4 && data.maxSpeed > 13000);
    }
  }
  await page.waitForFunction(() => NMS._internals.nav.vel.length() < 2);
  const flare = await page.evaluate(() => NMS.terrainFollowState());
  console.log('Flare', flare);
  assert.ok(flare.keelClearance > 0);
  assert.equal(flare.clampContacts, 0);
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.press('x');
  await page.waitForFunction(() => NMS._internals.nav.vel.length() < 1);
  await page.keyboard.press('l');
  await page.waitForFunction(() => NMS.state === 'landed', null, { timeout: 60000 });
  await page.screenshot({ path: out + '/landed.jpg' });
  assert.equal(await page.evaluate(() => NMS._internals.ship.hoverMode), null);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.close();
}
