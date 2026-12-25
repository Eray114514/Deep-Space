// Real map dispatch, live ephemeris, no frozen positions or teleport between targets.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchHardwareBrowser, launchWebGPUHardwareBrowser } from './browser.js';
import { ARRIVAL_FACTOR } from '../src/voyage-route.js';

const gl = process.argv.includes('--webgl');
const extended = process.argv.includes('--targets');
const backend = gl ? 'webgl' : 'webgpu';
const tour = process.argv.includes('--tour');
const out = 'test-results/universe-scale/' + (tour ? 'tour' : 'approach') + (gl ? '-gl' : '');
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await (gl ? launchHardwareBrowser() : launchWebGPUHardwareBrowser());
const page = await browser.newPage({ viewport: { width: 1440, height: 810 } });
const errors = [];
page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
page.on('console', m => {
  if (/GPUValidationError|invalid shader|compilation failure/i.test(m.text())) errors.push(m.text().slice(0, 300));
});
const wait = predicate => page.waitForFunction(predicate, null, { timeout: 120000 });
try {
  await page.goto('http://127.0.0.1:' + port + '/?nohero=1&nolock=1&quality=ultra&fsr=quality&renderer=' + backend);
  await wait(() => window.NMS?.booted && NMS.startupGates().systemBuilt && NMS.frame() > 10);
  if (tour) {
    await page.evaluate(() => NMS.flyTo(1));
    await wait(() => NMS.voyage?.flying);
    await page.keyboard.press('g');
    await wait(() => !NMS.voyage);
    assert.equal(await page.evaluate(() => NMS.state), 'space');
    console.log('Pilot takeover passed');
  }
  const targets = extended ? [['MW-0002', 'planet-7', 'storm'], ['MW-0002', 'planet-7', 'dayStorm'], ['MW-0002', 'planet-7', 'gap'],
    ['0,0,0', 'planet-0', 'coordinates'], ['0,0,0', 'planet-0', 'low'], ['0,0,0', 'planet-0', 'port']] : [];
  const route = tour ? [['0,0,0', 'planet-0', 'port'], ['MW-0002', 'planet-7', 'dayStorm'],
    ['MW-0903', 'planet-0', 'site'], ['black-hole:sagittarius-a', 'black-hole-0', 'hole'],
    ['0,0,0', 'planet-0', 'low']]
    : [['MW-0002', 'planet-7-moon-0', 'moon'], ['MW-0002', 'planet-7', 'giant'],
      ...targets, ['0,0,0', 'planet-0', 'home']];
  for (const [id, bodyId, name] of route) {
    console.log('Selecting', id, bodyId);
    const local = await page.evaluate(async ({ id, bodyId }) => {
      NMS.openStarMap();
      const { universe, starMap } = NMS._internals;
      const local = universe.system.star.id === id;
      if (local) starMap.selectStar(universe.system.star, false);
      else NMS.selectStarMapTarget(id);
      await starMap.enterSystem();
      if (starMap.selectedStar?.id !== id) throw Error('Missing system ' + id);
      const body = starMap.systemPreview(starMap.selectedStar).bodies.find(b => b.bodyId === bodyId);
      if (!body) throw Error('Missing target ' + bodyId);
      starMap.onBodySelect(body);
      return local;
    }, { id, bodyId });
    const precise = tour ? name !== 'hole' : targets.some(entry => entry[2] === name);
    if (precise) await page.selectOption('#sm-arrival', name, { timeout: 5000 });
    if (name === 'coordinates') {
      assert.equal(await page.locator('#sm-detailGravity').textContent(), '1.00 g');
      const inputs = page.locator('.arrivalCoords input');
      await inputs.first().fill('91');
      await page.locator('#sm-routeAction').click();
      assert.equal(await page.evaluate(() => NMS._internals.starMap.isOpen), true);
      await inputs.first().fill('-12');
      await inputs.last().fill('44');
      await page.waitForTimeout(500);
      await page.screenshot({path: out + '/map.jpg', quality: 94});
    }
    await page.locator('#sm-routeAction').click();
    // Picking a place never moves the ship. The drive key does.
    await wait(() => !NMS._internals.starMap.isOpen && NMS.course);
    assert.equal(await page.evaluate(() => !!NMS.voyage), false);
    if (!local) assert.equal(await page.evaluate(() => NMS.course.bodyId), bodyId);
    await page.keyboard.press('g');
    await wait(() => NMS.voyage);
    await wait(() => NMS.state === 'space' && !NMS.voyage);
    // To a place in another system it goes on from orbit by itself.
    if (precise && !local) {
      await wait(() => NMS.voyage);
      await wait(() => !NMS.voyage);
    }
    await page.waitForTimeout(1400);
    const result = await page.evaluate(bodyId => {
      const { universe, nav } = NMS._internals;
      const p = universe.system.bodyById.get(bodyId);
      const dir = nav.pos.clone().sub(p.posUniv);
      if (p.isBlackHole) return { id: universe.system.star.id, backend: NMS.stats().rendererBackend,
        clearance: dir.length()/p.spec.accretionRadius };
      const factor = dir.length() / p.R;
      const local = dir.clone().normalize().applyQuaternion(p.frameOrientation.clone().invert());
      const base = universe.civilizationSites.find(s => s.systemId === universe.system.star.id && s.bodyId === bodyId);
      const ring = p.ringSpec;
      const port = universe.system.ports.find(o => o.planet === p);
      return { id: universe.system.star.id, name: p.name, factor, visible: p.group.visible,
        lat: Math.asin(local.y)*180/Math.PI, lon: Math.atan2(local.z,local.x)*180/Math.PI,
        height: dir.length()-p.R, storm: p.environment?.weather.storms[0].axis.dot(local),
        closestStorm: p.environment && Math.max(...p.environment.weather.storms.map(s => s.axis.dot(local))),
        look: nav.pos.clone().set(0,0,-1).applyQuaternion(nav.quat).dot(dir.clone().normalize()),
        gap: ring?.present ? (dir.length()-ring.innerR)/(ring.outerR-ring.innerR)-ring.gaps[0] : null,
        port: port && nav.pos.distanceTo(port.posUniv),
        base: base && local.clone().fromArray(base.landingZone.normal).normalize().dot(local),
        phase: dir.normalize().dot(p.sunDirWorld), backend: NMS.stats().rendererBackend };
    }, bodyId);
    console.log(name, result);
    await page.screenshot({ path: out + '/' + name + '.jpg', type: 'jpeg', quality: 94 });
    assert.equal(result.backend, gl ? 'webgl2' : 'webgpu');
    assert.equal(result.id, id);
    if (name === 'hole') {
      assert.ok(Math.abs(result.clearance - 2.15) < .02);
      continue;
    }
    if (precise) {
      assert.ok(result.visible && result.height > 10000);
      if (name === 'storm') assert.ok(result.storm > .999);
      if (name === 'gap') assert.ok(result.gap !== null && Math.abs(result.gap) < .001);
      if (name === 'coordinates') assert.ok(Math.abs(result.lat+12)<1 && Math.abs(result.lon-44)<1);
      if (name === 'site') assert.ok(result.base > .999);
      if (name === 'dayStorm') assert.ok(result.closestStorm > .999 && result.phase > 0);
      if (name === 'low') assert.ok(result.look > -.65 && result.look < -.25);
      if (name === 'port') assert.ok(result.port > 100000 && result.port < 112000);
      continue;
    }
    assert.ok(result.visible && (name === 'giant' ? result.factor > 3 && result.factor < 7
      : Math.abs(result.factor - ARRIVAL_FACTOR) < .06));
    assert.ok(result.phase > 0);
  }
  if (tour) {
    // A separate surface fixture, since the low-orbit look does not land.
    await page.evaluate(() => NMS.land(NMS._internals.universe.system.planets.findIndex(p => p.bodyId === 'planet-0')));
    await wait(() => NMS.state === 'walk');
    await page.waitForTimeout(3000);
    await page.screenshot({path: out + '/surface.jpg', quality: 94});
    await page.evaluate(() => NMS.takeoff());
    await wait(() => NMS.state === 'space');
    console.log('Surface fixture and takeoff passed');
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.close();
}
