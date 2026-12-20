// Body-local impact survey. Usage: node tools/impact-shots.js [dir] [webgpu|webgl] [native|quality] [filter]
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchHardwareBrowser, launchWebGPUHardwareBrowser } from './browser.js';

const [out = 'test-results/impact', renderer = 'webgpu', fsr = 'native', filter = ''] = process.argv.slice(2);
const sites = [
  ['lovelace', 'MW-0001', 'planet-0-moon-0', [.289237702, .533059081, .795103495], 35548],
  ['banks', 'MW-0002', 'planet-1', [-.831822559, -.554201078, -.030535157], 98316],
];
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
let browser;
try {
  browser = await (renderer === 'webgpu' ? launchWebGPUHardwareBrowser() : launchHardwareBrowser());
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const errors = [], report = [];
  page.on('pageerror', e => { console.error(e.message); errors.push(e.message); });
  page.on('console', m => {
    if (/invalid shader|validation error|compilation failure|error while parsing|shader error/i.test(m.text())) {
      errors.push(m.text().slice(0, 900));
    }
  });
  await page.goto('http://127.0.0.1:' + port + '/?nohero=1&time=0&freeze=1&quality=ultra&fsr=' + fsr + '&renderer=' + renderer);
  await page.waitForFunction(() => window.NMS?.booted && NMS.startupGates().systemBuilt && NMS.frame() > 10,
    null, { timeout: 180000 });
  await page.addStyleTag({ content: 'body > *:not(#app){visibility:hidden!important}' });
  assert.equal(await page.evaluate(() => NMS.stats().rendererBackend), renderer === 'webgl' ? 'webgl2' : renderer);
  let previous;
  for (const site of sites) {
    const poses = ['disk', 'basin', 'rim', 'low', 'ground', 'sun'].filter(name => new RegExp(filter).test(site[0] + '-' + name));
    if (!poses.length) continue;
    const info = await page.evaluate(([, starId, bodyId, axis, radius]) => {
      const { universe, nav } = NMS._internals, V = NMS._THREE.Vector3;
      NMS.shipVisible(false);
      NMS.setAdaptiveQualityLocked(true);
      NMS.resetAdaptiveQuality();
      const star = universe.starById(starId);
      nav.pos.copy(star.pos).add(new V(0, 0, 3e11));
      const sys = universe.setSystem(star, false, { fadeInPlanets: false });
      sys.buildBody(bodyId);
      const i = () => sys.planets.findIndex(p => p.bodyId === bodyId);
      const p = sys.planets[i()];
      const center = new V(...axis).normalize(), side = new V(0, 1, 0).cross(center).normalize();
      window.aim = name => {
        const [offset, clearance, pitch, sun] = {
          disk: [0, p.R * 1.65, -Math.PI / 2, 39],
          basin: [.48, radius * 2.45, -1.38, 21],
          rim: [1.32, radius * .26, -.44, 13],
          low: [1.08, 185, -.19, 22],
          ground: [1.08, 1.7, -.17, 26],
          sun: [.86, 630, -.12, 8],
        }[name];
        const dir = center.clone().addScaledVector(side, offset * radius / p.R).normalize();
        const forward = side.clone().negate();
        if (!NMS.teleport(i(), (p.height(dir, p.fullMaxFreq) + Math.max(clearance, 110)) / p.R,
          { dir: dir.toArray(), forward: forward.toArray(), horizon: true, pitch })) throw Error('Teleport failed');
        NMS.setLocalSunAltitude(i(), sun, { azimuthHint: name === 'sun' ? forward.toArray() : side.toArray() });
        if (name === 'ground') {
          if (!NMS.land(i(), 0)) throw Error('Landing failed');
          NMS._walk.enter(p, dir.clone().multiplyScalar(p.surfaceRadius(dir) + NMS._walk.eyeHeight), forward);
          if (!NMS.setWalkDirection(dir.toArray())) throw Error('Walk pose failed');
          NMS.lookPitch(pitch * 180 / Math.PI);
          NMS.shipVisible(false);
        }
        return { dir: dir.toArray(), clearance, pitch, sun: Math.asin(dir.dot(p.sunDirLocal)) * 180 / Math.PI };
      };
      NMS.teleport(i(), 1.65);
      return { starId, bodyId, radius: p.R, seed: p.intSeed, name: p.name, type: p.type };
    }, site);
    assert.equal(info.type, 'barren');
    console.log(info);
    await page.waitForTimeout(1500);
    for (const name of poses) {
      const pose = await page.evaluate(n => window.aim(n), name);
      const key = site[0] + '-' + name;
      await page.waitForTimeout(1200);
      await page.waitForFunction(() => NMS.idle() && (!NMS._rocks.planet ||
        (NMS._rocks.ready && !NMS._rocks.pendingScans && !NMS._rocks.busy && !NMS._rocks.dirty)),
        null, { timeout: 16000 }).catch(e => { if (e.name !== 'TimeoutError') throw e; });
      // Simulation and LOD can keep advancing while a pipeline compiles.
      // Confirm the GPU has actually retired frames from this pose.
      const submitted = await page.evaluate(() => NMS._internals.nodePipeline.framePacer?.submitted ?? null);
      if (submitted !== null) await page.waitForFunction(n => NMS._internals.nodePipeline.framePacer.completed >= n + 4,
        submitted, { timeout: 150000 });
      await page.waitForTimeout(1100);
      const stats = await page.evaluate(() => ({ idle: NMS.idle(), count: NMS._rocks.count,
        pending: NMS.stats().terrainPending, renderer: NMS.stats().rendererBackend, alt: NMS.stats().alt }));
      console.log(key, stats.idle, stats.count, stats.alt, pose.sun);
      report.push({ key, info, pose, stats });
      const current = await page.screenshot({ path: out + '/' + key + '.png' });
      assert.ok(!previous?.equals(current), 'Renderer did not present a new view');
      previous = current;
      await writeFile(out + '/report.json', JSON.stringify({ renderer, fsr, report, errors }, null, 2));
      assert.deepEqual(errors, []);
    }
  }
} finally {
  await browser?.close();
  server.close();
}
