// node tools/engine-arrivaltest.js [out] [webgpu|webgl] [site URL]
// Repeat a station approach on cold and warm navigations in the same context.
// No timing based on the screenshot intervals. For a release, pass its static URL.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { startServer } from './server.js';
import { patience } from './test-renderer.js';
import { REVISION } from '../vendor/three.core.js';
import { TITLE_HOURS } from '../src/station/arrival.js';

const [out = 'test-results/engine-arrival', api = 'webgpu', site] = process.argv.slice(2);
const browser = await launchWebGPUHardwareBrowser({ headless: true });
assert.ok(browser, 'Hardware browser required');
const errors = [], runs = [];
let server;
try {
  await mkdir(out, { recursive: true });
  const local = site ? null : await startServer(0, { cacheAssets: true });
  server = local?.server;
  const url = new URL(site || 'http://127.0.0.1:' + local.port + '/');
  url.search = new URLSearchParams({ renderer: api, nohero: 1,
    nolock: 1, shaderchecks: 1, quality: 'ultra', fsr: 'native', time: 0, freeze: 1 });
  const page = await browser.newPage({ viewport: { width: 1440, height: 810 } });
  await page.addInitScript(() => performance.setResourceTimingBufferSize(8192));
  function fault(message) {
    if (errors.length >= 12) return;
    console.error(message.slice(0, 900));
    errors.push(message.slice(0, 4000));
  }
  page.on('pageerror', e => fault(e.stack || String(e)));
  page.on('console', m => {
    if (/GPUValidationError|validation error|invalid shader|compilation failure|shader error|ERROR: 0:|device lost|multiple instances of three|Deferred WORLD publication failed/i.test(m.text())
      || (m.type() === 'error' && !m.text().startsWith('Failed to load resource'))) fault(m.text());
  });
  page.on('response', r => {
    if (r.status() >= 400 && r.request().resourceType() === 'script') fault('Failed module ' + r.url());
  });
  for (const visit of ['cold', 'warm']) {
    const start = performance.now();
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.NMS?.booted && NMS.startupGates().systemBuilt &&
      NMS.stats().performanceFrames > 5, null, { timeout: 120000 * patience });
    const bootMs = Math.round(performance.now() - start);
    const info = await page.evaluate(async hours => {
      const { universe, nav, ship, camera } = NMS._internals;
      const port = universe.system.homePort;
      await port.ready;
      NMS.setAdaptiveQualityLocked(true);
      NMS.setTimeFrozen(true);
      NMS.setTime(hours);
      if (!NMS.teleport(universe.system.planets.indexOf(port.planet), 0.35)) throw Error('Station planet missing');
      NMS.shipVisible(false);
      const T = await import('three');
      // Resolve the release's versioned module. Never instantiate another Three graph.
      const source = performance.getEntriesByType('resource').find(e => new URL(e.name).pathname.endsWith('/src/station/arrival.js'));
      if (!source) throw Error('Missing arrival module');
      const { StationArrival } = await import(source.name);
      const arrival = new StationArrival(port, null, false);
      window.placeArrival = t => {
        NMS.shipVisible(false);
        arrival.pose(nav, innerWidth / innerHeight, t);
        ship.shipQuat?.copy(nav.quat);
        universe.updateRelative(nav.pos);
      };
      return { revision: T.REVISION, same: camera instanceof T.Camera && T.Vector3 === NMS._THREE.Vector3,
        backend: NMS.stats().rendererBackend, station: port.site.id, home: universe.system.star.id };
    }, TITLE_HOURS);
    console.log(visit, bootMs, info);
    assert.equal(info.revision, REVISION);
    assert.equal(info.same, true);
    assert.equal(info.backend, api === 'webgpu' ? 'webgpu' : 'webgl2');
    const run = { visit, bootMs, ...info, frames: [] };
    runs.push(run);
    await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
    for (const [index, time] of [0, 3.6, 5.65].entries()) {
      await page.evaluate(async ([t0, t1]) => {
        for (let i = 1; i <= 45; i++) {
          window.placeArrival(t0 + (t1 - t0) * i / 45);
          await new Promise(requestAnimationFrame);
        }
      }, [[0, 0, 3.6][index], time]);
      // Simulation frames can advance while a shader is still compiling.
      // Wait for submissions at the requested pose, including the first cold draw.
      await page.evaluate(() => NMS.resetPerformanceStats());
      await page.waitForFunction(t => {
        window.placeArrival(t);
        return NMS.stats().performanceFrames >= 36;
      }, time, { timeout: 60000 });
      run.frames.push(await page.evaluate(() => {
        const { renderer, nav, universe } = NMS._internals;
        return { frame: NMS.frame(), range: nav.pos.distanceTo(universe.system.homePort.posUniv),
          memory: { ...renderer.info.memory } };
      }));
      await page.screenshot({ path: out + '/' + visit + '-' + index + '.jpg', quality: 94 });
    }
    assert.ok(run.frames[2].frame > run.frames[0].frame, 'Frozen arrival');
    await page.evaluate(() => {
      delete window.placeArrival;
      NMS.shipVisible(true);
      NMS.teleport(0);
    });
    assert.deepEqual(errors, []);
    const away = await page.evaluate(() => NMS.warpToStar());
    assert.ok(away && away !== info.home, 'No neighbouring star');
    run.warps = [];
    for (const id of [away, info.home]) {
      if (id === info.home) assert.equal(await page.evaluate(home => NMS.warpToStar(home), id), id);
      await page.waitForFunction(target => NMS.state === 'space' && NMS.startupGates().systemBuilt &&
        NMS._internals.universe.system.star.id === target, id, { timeout: 120000 });
      console.log(visit, 'arrived', id);
      assert.deepEqual(errors, []);
      run.warps.push(await page.evaluate(() => ({
        id: NMS._internals.universe.system.star.id, frame: NMS.frame(),
        memory: { ...NMS._internals.renderer.info.memory },
      })));
    }
    assert.equal(await page.evaluate(async () => {
      const port = NMS._internals.universe.system.homePort;
      await port?.ready;
      return port?.site.id;
    }), info.station);
    assert.deepEqual(errors, []);
    await writeFile(out + '/arrival.json', JSON.stringify({ browser: browser.version(), runs, errors }, null, 2));
  }
} catch (error) {
  errors.push(error.message);
  throw error;
} finally {
  await writeFile(out + '/arrival.json', JSON.stringify({ browser: browser.version(), runs, errors }, null, 2));
  await browser.close();
  server?.close();
}
