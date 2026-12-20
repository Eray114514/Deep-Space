// Real streaming route, cold approach to a barren impact apron and a warm
// return. Timings are diagnostic only. Check the settled instance count
// and the identities of rocks contributing contact shadows near the ship.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const out = process.argv[2] || 'test-results/rock-flight';
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
let browser;
try {
  browser = await launchWebGPUHardwareBrowser();
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {
    if (/validation error|invalid shader|error while parsing WGSL/i.test(m.text())) errors.push(m.text().slice(0, 400));
  });
  const source = process.argv.includes('--published') ? '&rocks=published' : '';
  await page.goto('http://127.0.0.1:' + port + '/?nohero=1&time=0&freeze=1&quality=ultra&fsr=native&renderer=webgpu' + source);
  await page.waitForFunction(() => window.NMS?.booted && NMS.startupGates().systemBuilt && NMS.frame() > 10,
    null, { timeout: 180000 });
  await page.addStyleTag({ content: 'body > *:not(#app){visibility:hidden!important}' });
  const info = await page.evaluate(() => {
    const { universe, nav } = NMS._internals, V = NMS._THREE.Vector3;
    NMS.shipVisible(false);
    NMS.setAdaptiveQualityLocked(true);
    NMS.resetAdaptiveQuality();
    const star = universe.starById('MW-0001');
    nav.pos.copy(star.pos).add(new V(0, 0, 3e11));
    const system = universe.setSystem(star, false, { fadeInPlanets: false });
    system.buildBody('planet-0-moon-0');
    const p = system.planets.find(body => body.bodyId === 'planet-0-moon-0');
    const centre = new V(.29455569488989825, .5223333333333333, .8002529796863102).normalize();
    const side = new V(0, 1, 0).cross(centre).normalize();
    NMS.teleport(system.planets.indexOf(p), 1.2, { dir: centre.toArray() });
    const rocks = NMS._rocks;
    const position = new V();
    const samples = [];
    let hold;
    window.route = async (x0, x1, h0, h1, duration) => {
      cancelAnimationFrame(hold);
      const start = performance.now();
      const forward = side.clone().multiplyScalar(x1 > x0 ? 1 : -1).toArray();
      let t = 0, next = 0;
      do {
        await new Promise(requestAnimationFrame);
        const time = performance.now() - start;
        t = Math.min(1, time / duration);
        const x = x0 + (x1 - x0) * t;
        const clearance = h0 * (h1 / h0) ** t;
        const dir = position.copy(centre).addScaledVector(side, x / p.R).normalize().toArray();
        if (!NMS.setContinuousAtmosphereAltitude(system.planets.indexOf(p), 0,
          { dir, forward, clearance, pitch: -.27 })) throw Error('Route lost its body');
        if (time >= next || t === 1) {
          samples.push({ frame: NMS.frame(), elapsed: time, x, clearance, pending: p.lod.pendingBuilds,
            attached: rocks.planet === p, placing: rocks.ready, unrequested: rocks.scanQueue?.ids.length,
            models: rocks.assets.length, pendingScans: rocks.pendingScans,
            rocks: rocks.count, queues: rocks.tiers.map(tier => tier.queue.length + tier.pending.size) });
          next = time + 100;
        }
      } while (t < 1);
      // Height assist keeps moving the ship after we release the controls.
      // Pin the endpoint while streaming drains so both passes test exactly
      // the same 3D distances to the shadow and visibility cutoffs.
      const end = { dir: position.toArray(), forward, clearance: h1, pitch: -.27 };
      const hover = () => {
        NMS.setContinuousAtmosphereAltitude(system.planets.indexOf(p), 0, end);
        hold = requestAnimationFrame(hover);
      };
      hold = requestAnimationFrame(hover);
      return samples.at(-1);
    };
    window.rockSamples = samples;
    window.settled = () => rocks.planet === p && rocks.ready && !rocks.pendingScans && !p.lod.pendingBuilds && !rocks.dirty
      && !rocks.busy && rocks.tiers.every(tier => !tier.queue.length && !tier.pending.size);
    return { backend: NMS.stats().rendererBackend, radius: p.R, seed: p.intSeed, name: p.name };
  });
  assert.equal(info.backend, 'webgpu');
  console.log(info);
  await page.waitForTimeout(2200);
  const stops = [];
  let firstRocks;
  for (const [name, ...args] of [['approach', 12500, 5800, 12000, 185, 12500],
    ['stop', 5800, 4000, 185, 40, 4400], ['turn', 4000, 5900, 40, 40, 4200], ['return', 5900, 4000, 40, 40, 4200]]) {
    const arrival = await page.evaluate(args => window.route(...args), args);
    console.log(name, arrival);
    const start = performance.now();
    await page.waitForFunction(() => window.settled(), null, { timeout: 30000 });
    const drain = Math.round(performance.now() - start);
    await page.waitForTimeout(500);
    const { count, position, full } = await page.evaluate(() => {
      const field = NMS._rocks;
      return { count: field.count, position: field.assigned.toArray(),
        full: field.meshes.filter(m => m.count === m.instanceMatrix.count).map(m => m.name) };
    });
    console.log('settled', { count, position, full, drain });
    let contacts;
    assert.ok(count > 0);
    if (name === 'stop' || name === 'return') {
      // These roots are in the rotating body frame. Render transforms
      // include a changing origin and small transient ground offsets.
      const roots = await page.evaluate(() => NMS._rocks.groundContacts.map(rock =>
        [rock.asset.id, ...rock.root.toArray()].join('/')).sort());
      assert.ok(roots.length > 0);
      contacts = roots.length;
      if (firstRocks) assert.deepEqual(roots, firstRocks);
      else firstRocks = roots;
    }
    stops.push({ name, arrival, drain, count, contacts, position, full });
    await page.screenshot({ path: out + '/' + name + '.png' });
  }
  const samples = await page.evaluate(() => window.rockSamples);
  console.log('first instances', samples.find(s => s.rocks > 0));
  await writeFile(out + '/flight.json', JSON.stringify({ info, stops, samples, errors }, null, 2));
  console.table(stops.map(({ name, arrival, drain, count }) => ({ name, arrival: arrival.rocks, drain, count })));
  assert.deepEqual(errors, []);
  assert.ok(Math.hypot(...stops[1].position.map((x, i) => x - stops[3].position[i])) < .1,
    'compare the same ship position');
  assert.equal(stops[1].count, stops[3].count, 'return to the same point must restore the rock population');
} finally {
  await browser?.close();
  server.close();
}
