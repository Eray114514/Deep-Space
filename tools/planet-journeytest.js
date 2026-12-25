// One live session from the orbital spawn to a solid moon and back.
// The map targets, final descent to 145 m, ramp exit and takeoff use NMS fixtures.
// Route dispatch, both warps, G engagement/release, braking, L, F and W run in-game.
// Skips the title/hangar, continuous descent, save reload and visual/performance checks.
import assert from 'node:assert/strict';
import { DRIVE } from '../src/flight-drive.js';
import { ARRIVAL_FACTOR } from '../src/voyage-route.js';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';

const moon = 'planet-7-moon-0';
const home = '0,0,0';
const started = performance.now();
const { server, port } = await startServer(0);
let browser;
try {
  browser = await launchTestBrowser();
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {
    if (/GPUValidationError|validation error|invalid shader|compilation failure|shader error|ERROR: 0:|device lost/i.test(m.text())
        && errors.length < 5) errors.push(m.text().slice(0, 500));
  });
  function report(stage, data) {
    console.log(((performance.now() - started) / 1000).toFixed(1) + 's', stage, data);
    assert.deepEqual(errors, []);
  }
  const wait = (fn, arg, timeout = 45000) => page.waitForFunction(fn, arg, { timeout });
  const homeSample = () => page.evaluate(() => {
    const { universe, spaceCtl } = NMS._internals;
    const { star, homePort, bodyById } = universe.system;
    const p = bodyById.get('planet-0');
    if (!p || spaceCtl.focus !== p || homePort?.planet !== p) throw Error('Missing home world or port');
    const heights = [[1, 2, 3], [-2, 3, 1], [3, -1, 2]].map(axis =>
      p.height(new NMS._THREE.Vector3(...axis).normalize(), p.fullMaxFreq));
    return { id: star.id, port: homePort.site.id, seed: p.seed, radius: p.R, heights };
  });
  async function warp(id, bodyId, parentId = null) {
    const preview = await page.evaluate(async ({ id, bodyId }) => {
      NMS.openStarMap();
      const { starMap } = NMS._internals;
      if (NMS.selectStarMapTarget(id) !== id) throw Error('Missing system ' + id);
      await starMap.enterSystem();
      const body = starMap.systemPreview(starMap.selectedStar).bodies.find(b => b.bodyId === bodyId);
      if (!body?.landable) throw Error('Missing solid target ' + bodyId);
      starMap.onBodySelect(body);
      return { seed: body.seed, radius: body.radius, parentId: body.parentId };
    }, { id, bodyId });
    assert.equal(preview.parentId, parentId);
    await page.locator('#sm-routeAction').click();
    await wait(() => NMS.course && !NMS._internals.starMap.isOpen);
    assert.equal(await page.evaluate(() => NMS.course.bodyId), bodyId);
    await page.keyboard.press('g');
    await wait(() => NMS.voyage);
    // A flight between the stars runs for up to 42 s of its own clock, longer on a busy machine.
    await wait(() => NMS.state === 'space' && !NMS.voyage && NMS._internals.spaceCtl.enabled, null, 150000);
    const arrival = await page.evaluate(bodyId => {
      const { universe, nav, spaceCtl } = NMS._internals;
      const p = universe.system.bodyById.get(bodyId);
      if (!p?.group.visible || spaceCtl.focus !== p) throw Error('Lost target ' + bodyId);
      return { system: universe.system.star.id, range: nav.pos.distanceTo(p.posUniv),
        body: { seed: p.seed, radius: p.R, parentId: p.parentPlanet?.bodyId ?? null } };
    }, bodyId);
    assert.equal(arrival.system, id);
    assert.deepEqual(arrival.body, preview);
    assert.ok(Math.abs(arrival.range / preview.radius - ARRIVAL_FACTOR) < .06, 'arrival outside target orbit');
    report('Arrived', arrival);
    return arrival.range;
  }

  await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&quality=performance&time=0&shaderchecks=1`);
  await wait(() => NMS.state === 'space' && NMS.startupGates().systemBuilt && NMS.frame() > 10);
  const spawn = await homeSample();
  assert.equal(spawn.id, home);
  assert.equal(spawn.port, 'RHEA-TQ');
  assert.ok(spawn.heights.every(Number.isFinite));
  report('Orbital spawn', spawn);

  const range = await warp('MW-0002', moon, 'planet-7');
  await wait(min => NMS._internals.spaceCtl.altitude > min, DRIVE.takeover);
  await page.keyboard.press('KeyG');
  await wait(({ range, speed }) => {
    const { spaceCtl, nav } = NMS._internals;
    return spaceCtl.cruise && spaceCtl.fieldSpeed > speed && nav.pos.distanceTo(spaceCtl.focus.posUniv) < range - 15000;
  }, { range, speed: 3 * DRIVE.boostLimit });
  report('G approach (m/s)', await page.evaluate(() => NMS._internals.spaceCtl.fieldSpeed));
  await page.keyboard.press('KeyG');
  await wait(() => !NMS._internals.spaceCtl.cruise && NMS._internals.spaceCtl.fieldSpeed === 0);
  await page.keyboard.press('KeyX');
  await wait(() => NMS.state === 'space' && NMS._internals.spaceCtl.speed < 1);
  report('Drive off, remaining altitude (m)', await page.evaluate(() => NMS.alt()));

  // Use the real gear footprint near the flight path. Resolve the current index
  // only at teleport time as deferred system construction can reorder planets.
  const frame = await page.evaluate(async moon => {
    const { findLandingSite } = await import('/src/ship-landing.js');
    const { Vector3, Matrix4, Quaternion } = NMS._THREE;
    const { universe, nav, spaceCtl } = NMS._internals;
    const p = universe.system.bodyById.get(moon);
    if (spaceCtl.focus !== p) throw Error('Lost moon during G approach');
    const start = p.worldPositionToLocal(nav.pos).normalize();
    const fwd = new Vector3(1, 0, 0);
    if (Math.abs(start.x) > .9) fwd.set(0, 0, 1);
    fwd.projectOnPlane(start).normalize();
    const horizonQuat = (up, heading, out) => out.setFromRotationMatrix(
      new Matrix4().lookAt(new Vector3(), heading.clone().projectOnPlane(up), up));
    for (let i = 0; i < 32; i++) {
      const dir = start.clone().addScaledVector(fwd, i * 120 / p.R).normalize();
      const ground = p.surfaceRadius(dir);
      if (ground < p.seaRadius) continue;
      const pos = dir.clone().multiplyScalar(ground + 145);
      if (!findLandingSite(p, pos, horizonQuat(dir, fwd, new Quaternion()), { horizonQuat }).landable) continue;
      NMS.shipViewDebug.setViewMode('cockpit');
      if (!NMS.teleport(universe.system.planets.indexOf(p), (ground + 145) / p.R - 1,
        { dir: dir.toArray(), horizon: true, forward: fwd.toArray() })) throw Error('Descent fixture failed');
      return NMS.frame();
    }
    throw Error('No dry landing site near approach');
  }, moon);
  await wait(f => NMS.frame() > f + 2 && NMS.alt() > 80 && NMS.alt() < 210, frame);
  await page.keyboard.press('KeyL');
  await wait(() => NMS.state === 'landing');
  await wait(() => NMS.state === 'landed');
  assert.ok(await page.evaluate(moon => {
    const { ship, universe } = NMS._internals;
    return ship.parkedPlanet === universe.system.bodyById.get(moon) && !ship.hoverMode && !ship.afloat && ship.parkAmt > .98;
  }, moon), 'expected ground contact on the moon');
  report('Touchdown', moon);

  await page.keyboard.press('KeyF');
  await wait(() => NMS.state === 'shipwalk' && NMS.shipViewState().seatT >= 1);
  await page.evaluate(() => NMS.shipViewDebug.teleportNearRamp());
  assert.ok(await page.evaluate(() => NMS.exitShip()), 'ramp exit failed');
  await wait(() => NMS.state === 'walk');
  const start = await page.evaluate(() => {
    NMS.lookYaw(180);
    return NMS._internals.walkCtl.posLocal.toArray();
  });
  await page.keyboard.down('KeyW');
  try {
    await wait(start => {
      const w = NMS._internals.walkCtl;
      const origin = new NMS._THREE.Vector3(...start);
      return w.active && w.posLocal.clone().sub(origin).projectOnPlane(origin.normalize()).length() > 1.5;
    }, start);
  } finally {
    await page.keyboard.up('KeyW');
  }
  const { state, bodyId, eyeClearance } = await page.evaluate(() => NMS.referenceState());
  assert.equal(state, 'walk');
  assert.equal(bodyId, moon);
  assert.ok(eyeClearance > 0 && eyeClearance < 6, 'walker lost ground contact');
  report('Walked >1.5 m, eye clearance (m)', eyeClearance);

  assert.ok(await page.evaluate(() => NMS.takeoff()));
  await wait(() => NMS.state === 'space');
  await warp(home, 'planet-0');
  assert.deepEqual(await homeSample(), spawn);
  report('Return matched home terrain and port', spawn.id);
} finally {
  await browser?.close();
  server.close();
}
