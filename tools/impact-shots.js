// Body-local impact survey. Usage: node tools/impact-shots.js [dir] [webgpu|webgl] [native|quality] [filter]
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchHardwareBrowser, launchWebGPUHardwareBrowser } from './browser.js';

const [out = 'test-results/impact', renderer = 'webgpu', fsr = 'native', filter = ''] = process.argv.slice(2);
const cycles = process.argv.includes('--cycles');
const survey = cycles || process.argv.includes('--survey');
if (survey) assert.equal(renderer, 'webgpu', 'The walk probe requires the WebGPU frame pacer');
const selection = process.argv.find(arg => arg.startsWith('--selection='))?.slice(12);
const sites = [
  ['lovelace', 'MW-0001', 'planet-0-moon-0', [.289237702, .533059081, .795103495], 35548],
  ['banks', 'MW-0002', 'planet-1', [-.831822559, -.554201078, -.030535157], 98316],
];
if (cycles) {
  const pair = sites.splice(0);
  for (let i = 1; i <= 3; i++) {
    for (const [name, ...args] of pair) sites.push([name + '-' + i, ...args]);
  }
} else if (survey) {
  for (let m = 0; m < 4; m++) {
    sites.push(['larissa-' + m, 'MW-0002', 'planet-7-moon-' + m, [.289237702, .533059081, .795103495]]);
  }
}
if (selection) {
  sites.length = 0;
  for (const { id, key } of JSON.parse(await readFile(selection, 'utf8'))) {
    sites.push([id, ...key.split('/'), [.289237702, .533059081, .795103495]]);
  }
}
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
let browser;
try {
  browser = await (renderer === 'webgpu' ? launchWebGPUHardwareBrowser() : launchHardwareBrowser());
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  if (survey) await page.addInitScript(() => {
    // Count requested buffer storage minus explicit destroys. Excludes texture
    // storage and driver/GC reclamation. This is not a VRAM usage counter.
    const bytes = new WeakMap();
    const memory = window.surveyMemory = { buffers: 0, peak: 0 };
    const create = GPUDevice.prototype.createBuffer, destroy = GPUBuffer.prototype.destroy;
    GPUDevice.prototype.createBuffer = function(desc) {
      const buffer = create.call(this, desc);
      bytes.set(buffer, buffer.size);
      memory.buffers += buffer.size;
      memory.peak = Math.max(memory.peak, memory.buffers);
      return buffer;
    };
    GPUBuffer.prototype.destroy = function() {
      memory.buffers -= bytes.get(this) ?? 0;
      bytes.delete(this);
      return destroy.call(this);
    };
  });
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
  const boot = await page.evaluate(() => ({
    msToGate: performance.now(), gpu: NMS.stats().gpu, memory: window.surveyMemory,
    viewport: [innerWidth, innerHeight], browser: navigator.userAgent,
  }));
  let previous;
  for (const site of sites) {
    const views = selection || cycles ? ['disk'] : site[4] ? ['disk', 'basin', 'rim', 'low', 'ground', 'sun'] : ['disk', 'rim'];
    const poses = views.filter(name => new RegExp(filter).test(site[0] + '-' + name));
    if (!poses.length) continue;
    const info = await page.evaluate(([, starId, bodyId, axis, radius]) => {
      const { universe, nav } = NMS._internals, V = NMS._THREE.Vector3;
      const start = performance.now(), from = universe.system.star.id;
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
      radius ??= p.R * .08;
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
      return { starId, bodyId, radius: p.R, seed: p.intSeed, name: p.name, type: p.type,
        from, setupMs: performance.now() - start, start };
    }, site);
    if (!survey && !selection) assert.equal(info.type, 'barren');
    if ((survey || selection) && renderer === 'webgpu') {
      await page.waitForFunction(n => NMS._pipeline.framePacer.completed >= n + 4,
        await page.evaluate(() => NMS._pipeline.framePacer.submitted), { timeout: 150000 });
      info.firstFourMs = await page.evaluate(t => performance.now() - t, info.start);
    }
    console.log(info);
    await page.waitForTimeout(1500);
    for (const name of poses) {
      const pose = await page.evaluate(n => window.aim(n), name);
      const aimed = performance.now();
      const key = site[0] + '-' + name;
      await page.waitForTimeout(1200);
      await page.waitForFunction(() => NMS.idle() && (!NMS._rocks.planet ||
        (NMS._rocks.ready && !NMS._rocks.pendingScans && !NMS._rocks.busy && !NMS._rocks.dirty)),
        null, { timeout: 16000 }).catch(e => { if (e.name !== 'TimeoutError') throw e; });
      const waited = performance.now();
      // Simulation and LOD can keep advancing while a pipeline compiles.
      // Confirm the GPU has actually retired frames from this pose.
      const submitted = await page.evaluate(() => NMS._internals.nodePipeline.framePacer?.submitted ?? null);
      if (submitted !== null) await page.waitForFunction(n => NMS._internals.nodePipeline.framePacer.completed >= n + 4,
        submitted, { timeout: 150000 });
      await page.waitForTimeout(1100);
      const stats = await page.evaluate(() => ({ idle: NMS.idle(), count: NMS._rocks.count,
        memory: window.surveyMemory, heap: performance.memory?.usedJSHeapSize,
        textures: NMS._renderer.info.memory.textures, geometries: NMS._renderer.info.memory.geometries,
        pending: NMS.stats().terrainPending, renderer: NMS.stats().rendererBackend, alt: NMS.stats().alt }));
      console.log(key, stats.idle, stats.count, stats.alt, pose.sun);
      report.push({ key, info, pose, stats });
      const capture = performance.now();
      const current = await page.screenshot({ path: out + '/' + key + '.png' });
      stats.probeMs = { settle: waited - aimed, retireAndRead: capture - waited, screenshot: performance.now() - capture };
      assert.ok(!previous?.equals(current), 'Renderer did not present a new view');
      previous = current;
      if (survey && name === 'ground') {
        await page.keyboard.down('KeyW');
        stats.walk = await page.evaluate(async () => {
          const { framePacer, world } = NMS._pipeline;
          const start = performance.now(), from = NMS._walk.posLocal.clone(), gaps = [];
          let previous = start, submitted = framePacer.submitted, peak = 0;
          while (performance.now() - start < 6000) {
            await new Promise(requestAnimationFrame);
            if (submitted === framePacer.submitted) continue;
            submitted = framePacer.submitted;
            const now = performance.now();
            gaps.push(now - previous);
            previous = now;
            peak = Math.max(peak, world.uploadBytes);
          }
          return { gaps, peak, metres: from.distanceTo(NMS._walk.posLocal), memory: window.surveyMemory };
        });
        await page.keyboard.up('KeyW');
        assert.ok(stats.walk.metres > 1, 'Walk fixture did not move');
      }
      await writeFile(out + '/report.json', JSON.stringify({ renderer, fsr, boot, report, errors }, null, 2));
      assert.deepEqual(errors, []);
    }
  }
} finally {
  await browser?.close();
  server.close();
}
