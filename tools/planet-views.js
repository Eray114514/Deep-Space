// node tools/planet-views.js output routes.json [filter] [disk,3000,1000,300] [webgpu|webgl]
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { startServer } from './server.js';
import { launchHardwareBrowser, launchWebGPUHardwareBrowser } from './browser.js';

const [out, path, filter = '.', views = 'disk,3000,1000', backend = 'webgpu'] = process.argv.slice(2);
const routes = JSON.parse(await readFile(path, 'utf8')).filter(r => new RegExp(filter).test(r.id));
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const source = { head: git('rev-parse', 'HEAD'), changes: git('status', '--short', '--', 'src') };
assert.ok(routes.length);
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const idleMs = Number(process.env.PLANET_IDLE_MS || 20000);
async function settle(page) {
  await page.waitForTimeout(1250);
  await page.waitForFunction(() => NMS.idle(), null, { timeout: idleMs })
    .catch(e => { if (e.name !== 'TimeoutError') throw e; });
  const n = await page.evaluate(() => NMS._pipeline?.framePacer?.submitted ?? null);
  if (n !== null) await page.waitForFunction(n => NMS._pipeline.framePacer.completed >= n + 5, n, { timeout: 150000 });
  await page.waitForTimeout(850);
}

// Each leg gives signed great-circle km, clearance in m, frames, and yaw
// in degrees. Only the initial visit teleports. Leave LOD and caches intact.
async function fly(page, pose, from, to) {
  return page.evaluate(async ({ pose, from, to }) => {
    const { universe } = NMS._internals, V = NMS._THREE.Vector3;
    const i = universe.system.planets.findIndex(p => p.bodyId === pose.bodyId);
    const p = universe.system.planets[i], d = new V(...pose.dir), f = new V(...pose.forward);
    const axis = d.clone().cross(f).normalize();
    let location, worstPending = 0;
    for (let frame = 1; frame <= to[2]; frame++) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const at = k => from[k] + (to[k] - from[k])*frame/to[2];
      const angle = at(0)*1000/p.R;
      const dir = d.clone().applyAxisAngle(axis, angle);
      const forward = f.clone().applyAxisAngle(axis, angle).applyAxisAngle(dir, at(3)*Math.PI/180);
      location = NMS.setContinuousAtmosphereAltitude(i, 0, {
        dir: dir.toArray(), forward: forward.toArray(), pitch: pose.pitch, clearance: at(1),
      });
      if (!Number.isFinite(location?.altitude)) throw Error('Invalid flight altitude');
      if (frame % 12 === 0 || frame === to[2]) worstPending = Math.max(worstPending, NMS.stats().terrainPending);
    }
    const last = NMS.frame();
    while (NMS.frame() <= last) await new Promise(resolve => requestAnimationFrame(resolve));
    return { ...location, i, worstPending };
  }, { pose, from, to });
}

let browser;
try {
  const options = { args: ['--use-angle=d3d11', '--enable-gpu', '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] };
  browser = await (backend === 'webgpu' ? launchWebGPUHardwareBrowser(options) : launchHardwareBrowser(options));
  const viewport = { width: 1360, height: 768 };
  const page = await browser.newPage({ viewport });
  const errors = [], report = [];
  page.on('pageerror', e => { console.error(e.message); errors.push(e.message); });
  page.on('console', m => {
    if (/invalid shader|validation error|compilation failure|error while parsing|shader error/i.test(m.text())) {
      errors.push(m.text().slice(0, 900));
    }
  });
  const query = process.env.PLANET_QUERY || '';
  await page.goto('http://127.0.0.1:' + port + '/?nohero=1&time=0&freeze=1&quality=ultra&fsr=native&renderer=' + backend + '&' + query);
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
        NMS.setTime(route.hours ?? 0);
        const d = new V(...(route.axis ?? [.289237702, .533059081, .795103495])).normalize();
        const f = route.forward ? new V(...route.forward) : new V(0, 1, 0).cross(d).normalize().negate();
        const [level, km = '0'] = String(view).split('@');
        const axis = d.clone().cross(f).normalize(), angle = Number(km) * 1000 / p.R;
        d.applyAxisAngle(axis, angle);
        f.applyAxisAngle(axis, angle);
        const disk = level === 'disk', alt = disk ? 1.65 * p.R : Number(level);
        const h = Math.max(p.height(d, p.fullMaxFreq), p.hasLiquid ? p.seaLevel : -Infinity);
        const pitch = disk ? -Math.PI / 2 : route.pitch ?? (alt > 5000 ? -.57 : alt > 1500 ? -.29 : -.14);
        if (!NMS.teleport(i, (h + alt) / p.R, { dir: d.toArray(), forward: f.toArray(), horizon: true, pitch })) {
          throw Error('Teleport failed');
        }
        if (route.hours == null) {
          const elevation = route.sun ?? (disk ? 39 : 25);
          NMS.setLocalSunAltitude(i, elevation, { azimuthHint: axis.toArray() });
          if (Math.abs(Math.asin(d.dot(p.sunDirLocal))*180/Math.PI - elevation) > 3) {
            NMS.setLocalSunAltitude(i, elevation);
          }
        }
        return { bodyId, starId, dir: d.toArray(), forward: f.toArray(), pitch, h, alt, type: p.type, frame: NMS.frame(),
          sun: Math.asin(d.dot(p.sunDirLocal)) * 180 / Math.PI, hours: NMS.stats().cosmicHours };
      }, { route, view });
      await settle(page);
      const readState = () => {
        const s = NMS.stats(), r = NMS._rocks;
        const planet = NMS._internals.universe.system.planets.find(p => p.plumes?.pool.length);
        const plumes = planet?.plumes?.pool.filter(p => p.visible).length ?? 0;
        const contacts = r?.groundContacts.map(rock => [rock.root.x, rock.root.y, rock.root.z]
          .map(n => Math.round(n*100)).join(',')).sort() || [];
        let signature = 2166136261;
        for (const digit of contacts.join('|')) signature = Math.imul(signature ^ digit.charCodeAt(0), 16777619);
        return { idle: NMS.idle(), pending: s.terrainPending, water: s.waterPending, frame: NMS.frame(),
          renderer: s.rendererBackend, alt: s.alt, csm: s.sunCascades, fov: s.fov, hours: s.cosmicHours,
          gpu: s.gpu, quality: s.quality, grass: s.grass, trees: s.trees, rocks: r?.meshes.reduce((n,m) => n + m.count, 0),
          contacts: contacts.length, signature, scans: r?.pendingScans, plumes };
      };
      const stats = await page.evaluate(readState);
      stats.frames = await page.evaluate(() => NMS.frame()) - pose.frame;
      stats.query = query;
      const key = route.id + '-' + view;
      console.log(key, pose.type, stats.idle, stats.pending, stats.alt, stats.frames);
      await page.screenshot({ path: out + '/' + key + '.png' });
      const track = [];
      report.push({ key, pose, stats, track });
      let from = [0, pose.alt, 0, 0], position;
      async function record(suffix) {
        const state = await page.evaluate(readState);
        track.push({ suffix, position, state });
        console.log(key, suffix, JSON.stringify(state));
        await page.screenshot({ path: out + '/' + key + '-' + suffix + '.png' });
      }
      for (const to of route.track || []) {
        position = await fly(page, pose, from, to);
        await record('move' + track.length);
        from = to;
      }
      if (position) {
        await settle(page);
        await record(await page.evaluate(() => NMS.idle()) ? 'settled' : 'timeout');
      }
      if (route.block) {
        const target = await page.evaluate(pose => {
          const field = NMS._rocks, p = field.planet;
          if (p?.bodyId !== pose.bodyId || field.blocks.disabled) throw Error('Missing local rock worker');
          const blocks = field.groundContacts.filter(r => /^(strata|joint)-/.test(r.asset.id)
            && r.asset.role === 'boulder' && r.footprint >= 1.5);
          blocks.sort((a, b) => a.root.distanceToSquared(field.assigned) - b.root.distanceToSquared(field.assigned));
          const block = blocks[0];
          if (!block) throw Error('No local boulder in frame');
          const { asset, root, up, footprint } = block;
          const forward = p.sunDirLocal.clone().projectOnPlane(up).normalize().applyAxisAngle(up, 2.25);
          return { id: asset.id, root: root.toArray(), footprint, forward: forward.toArray() };
        }, pose);
        for (const [label, size] of [['mid', 10], ['near', 2.5], ['backlit', 4]]) {
          position = await page.evaluate(({ pose, target, size, label }) => {
            const V = NMS._THREE.Vector3;
            const i = NMS._internals.universe.system.planets.findIndex(p => p.bodyId === pose.bodyId);
            const forward = new V(...target.forward);
            if (label === 'backlit') forward.applyAxisAngle(new V(...target.root).normalize(), -2.05);
            const eye = new V(...target.root).addScaledVector(forward, -size * target.footprint).normalize();
            if (!NMS.landAt(i, eye.toArray(), forward.toArray())) throw Error('Boulder view landing failed');
            const { walkCtl } = NMS._internals;
            const aim = new V(...target.root).sub(walkCtl.posLocal).dot(eye) + .32 * target.footprint;
            walkCtl.pitch = Math.atan2(aim, size * target.footprint);
            walkCtl.updateQuat();
            return { ...target, eye: eye.toArray() };
          }, { pose, target, size, label });
          await settle(page);
          await record(label);
        }
      }
      if (route.walk) {
        assert.ok(await page.evaluate(({ pose, position }) => {
          const i = NMS._internals.universe.system.planets.findIndex(p => p.bodyId === pose.bodyId);
          return NMS.landAt(i, position?.dir ?? pose.dir, position?.forward ?? pose.forward);
        }, { pose, position }));
        await settle(page);
        await record('walk');
      }
      await writeFile(out + '/shots.json', JSON.stringify({
        source, viewport, browser: browser.version(), routes, report, errors,
      }, null, 2));
      assert.deepEqual(errors, []);
    }
  }
} finally {
  await browser?.close();
  server.close();
}
