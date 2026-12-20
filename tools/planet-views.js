// node tools/planet-views.js output routes.json [filter] [disk,3000,1000,300] [webgpu|webgl]
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchHardwareBrowser, launchWebGPUHardwareBrowser } from './browser.js';

const [out, path, filter = '.', views = 'disk,3000,1000', backend = 'webgpu'] = process.argv.slice(2);
const routes = JSON.parse(await readFile(path, 'utf8')).filter(r => new RegExp(filter).test(r.id));
assert.ok(routes.length);
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
let browser;
try {
  browser = await (backend === 'webgpu' ? launchWebGPUHardwareBrowser() : launchHardwareBrowser());
  const page = await browser.newPage({ viewport: { width: 1360, height: 768 } });
  const errors = [], report = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {
    if (/invalid shader|validation error|compilation failure|error while parsing|shader error/i.test(m.text())) {
      errors.push(m.text().slice(0, 900));
    }
  });
  await page.goto('http://127.0.0.1:' + port + '/?nohero=1&time=0&freeze=1&quality=ultra&fsr=native&renderer=' + backend);
  await page.waitForFunction(() => window.NMS?.booted && NMS.startupGates().systemBuilt && NMS.frame() > 10,
    null, { timeout: 240000 });
  await page.addStyleTag({ content: 'body > *:not(#app){visibility:hidden!important}' });
  assert.equal(await page.evaluate(() => NMS.stats().rendererBackend), backend === 'webgl' ? 'webgl2' : backend);
  for (const route of routes) {
    for (const view of (route.views || views.split(','))) {
      const pose = await page.evaluate(({ route, view }) => {
        const { universe, nav } = NMS._internals, V = NMS._THREE.Vector3;
        const [starId, bodyId] = route.key.split('/');
        NMS.shipVisible(false);
        NMS.setAdaptiveQualityLocked(true);
        NMS.resetAdaptiveQuality();
        if (universe.system.star.id !== starId) {
          const star = universe.starById(starId);
          nav.pos.copy(star.pos).add(new V(0, 0, 3e11));
          universe.setSystem(star, false, { fadeInPlanets: false });
        }
        const sys = universe.system;
        sys.buildBody(bodyId);
        const i = sys.planets.findIndex(p => p.bodyId === bodyId), p = sys.planets[i];
        const d = new V(...(route.axis ?? [.289237702, .533059081, .795103495])).normalize();
        const f = route.forward ? new V(...route.forward) : new V(0, 1, 0).cross(d).normalize().negate();
        const [level, km = '0'] = String(view).split('@');
        const axis = d.clone().cross(f).normalize(), angle = Number(km) * 1000 / p.R;
        d.applyAxisAngle(axis, angle);
        f.applyAxisAngle(axis, angle);
        const disk = level === 'disk', alt = disk ? 1.65 * p.R : Number(level);
        const h = Math.max(p.height(d, p.fullMaxFreq), p.seaLevel);
        const pitch = disk ? -Math.PI / 2 : route.pitch ?? (alt > 5000 ? -.57 : alt > 1500 ? -.29 : -.14);
        if (!NMS.teleport(i, (h + alt) / p.R, { dir: d.toArray(), forward: f.toArray(), horizon: true, pitch })) {
          throw Error('Teleport failed');
        }
        NMS.setLocalSunAltitude(i, route.sun ?? (disk ? 39 : 25), { azimuthHint: axis.toArray() });
        return { bodyId, starId, dir: d.toArray(), forward: f.toArray(), pitch, h, alt, type: p.type,
          sun: Math.asin(d.dot(p.sunDirLocal)) * 180 / Math.PI };
      }, { route, view });
      await page.waitForTimeout(1250);
      await page.waitForFunction(() => NMS.idle(), null, { timeout: 20000 })
        .catch(e => { if (e.name !== 'TimeoutError') throw e; });
      const n = await page.evaluate(() => NMS._pipeline?.framePacer?.submitted ?? null);
      if (n !== null) await page.waitForFunction(n => NMS._pipeline.framePacer.completed >= n + 5, n, { timeout: 150000 });
      await page.waitForTimeout(850);
      const stats = await page.evaluate(() => ({ idle: NMS.idle(), pending: NMS.stats().terrainPending,
        renderer: NMS.stats().rendererBackend, alt: NMS.stats().alt }));
      const key = route.id + '-' + view;
      console.log(key, pose.type, stats.idle, stats.pending, stats.alt);
      await page.screenshot({ path: out + '/' + key + '.png' });
      report.push({ key, pose, stats });
      await writeFile(out + '/shots.json', JSON.stringify({ report, errors }, null, 2));
      assert.deepEqual(errors, []);
    }
  }
} finally {
  await browser?.close();
  server.close();
}
