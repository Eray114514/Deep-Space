// Body-local impact survey. Usage: node tools/impact-shots.js [dir] [webgpu|webgl] [native|quality] [filter] [--cycles [--residency]]
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchHardwareBrowser, launchWebGPUHardwareBrowser } from './browser.js';

const [out = 'test-results/impact', renderer = 'webgpu', fsr = 'native', filter = ''] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const cycles = process.argv.includes('--cycles');
const residency = process.argv.includes('--residency');
if (residency) assert.ok(cycles, '--residency requires --cycles');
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
const lastVisit = new Map();
async function measureResidency(page, cdp, key, info) {
  const settled = await page.evaluate(() => window.readResidency());
  await page.waitForTimeout(10000);
  const cooled = await page.evaluate(async () => {
    await NMS._pipeline.world.device.queue.onSubmittedWorkDone();
    return window.readResidency();
  });
  // Collect only after the normal cooldown read. GC is diagnostic and
  // can perturb a subsequent frame, so keep it outside the timing probes.
  await cdp.send('HeapProfiler.collectGarbage');
  const afterGC = await page.evaluate(() => window.readResidency(true));
  const id = info.starId + '/' + info.bodyId;
  const prior = lastVisit.get(id);
  lastVisit.set(id, { key, afterGC });
  const metrics = ['net', 'live', 'collected', 'free', 'tile', 'history', 'sharedIndex', 'scene', 'other'];
  const delta = prior && Object.fromEntries(metrics.map(k => [k, afterGC[k] - prior.afterGC[k]]));
  const mib = value => +(value / 1048576).toFixed(2);
  console.log(key, 'MiB after GC', Object.fromEntries(metrics.map(k => [k, mib(afterGC[k])])),
    'live before/after cooldown', mib(settled.live), mib(cooled.live));
  let changes;
  if (prior) {
    const groups = new Map(prior.afterGC.groups.map(g => [g.key, g]));
    changes = afterGC.groups.map(g => {
      const old = groups.get(g.key);
      const diff = k => (g[k] - (old?.[k] ?? 0)) * g.size;
      return { key: g.key, net: diff('created') - diff('destroyed'), live: diff('live'),
        collected: diff('collected'), free: diff('free'), active: diff('tile') + diff('history'),
        scene: diff('scene'), other: diff('other'), example: g.example };
    }).filter(g => g.net || g.live || g.free || g.active || g.other || g.scene)
      .sort((a, b) => Math.max(Math.abs(b.net), Math.abs(b.live)) - Math.max(Math.abs(a.net), Math.abs(a.live)));
    console.log('change in bytes from', prior.key);
    console.table(changes.slice(0, 8));
  }
  return { settled, cooled, afterGC, from: prior?.key, delta, changes };
}
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
let browser;
try {
  browser = await (renderer === 'webgpu' ? launchWebGPUHardwareBrowser() : launchHardwareBrowser());
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const cdp = residency && await page.context().newCDPSession(page);
  if (survey) await page.addInitScript(track => {
    // Count requested buffer storage minus explicit destroys. Excludes texture
    // storage and driver/GC reclamation. This is not a VRAM usage counter.
    const bytes = new WeakMap();
    const memory = window.surveyMemory = { buffers: 0, peak: 0 };
    const groups = new Map(), pending = new Set(), records = new WeakMap();
    const create = GPUDevice.prototype.createBuffer, destroy = GPUBuffer.prototype.destroy;
    GPUDevice.prototype.createBuffer = function(desc) {
      const buffer = create.call(this, desc);
      bytes.set(buffer, buffer.size);
      memory.buffers += buffer.size;
      memory.peak = Math.max(memory.peak, memory.buffers);
      if (track) {
        const { label, size, usage } = buffer;
        const key = usage + '/' + size + '/' + label;
        let group = groups.get(key);
        if (!group) {
          // One stack per distinct descriptor. Repeated terrain uploads and
          // per-material allocations do not pay for a fresh trace.
          const site = new Error().stack.split('\n').slice(2, 6).map(line =>
            line.trim().replace(/https?:\/\/[^/]+\//g, '')).join(' <- ');
          group = { key, label, size, usage, site, created: 0, destroyed: 0, collected: 0 };
          groups.set(key, group);
        }
        group.created++;
        const entry = { group, ref: new WeakRef(buffer) };
        records.set(buffer, entry);
        pending.add(entry);
      }
      return buffer;
    };
    GPUBuffer.prototype.destroy = function() {
      memory.buffers -= bytes.get(this) ?? 0;
      bytes.delete(this);
      const entry = track && records.get(this);
      if (entry && pending.delete(entry)) entry.group.destroyed++;
      return destroy.call(this);
    };
    if (!track) return;
    // Keep no strong references to GPU handles between measurements. The
    // difference between net and live is JS wrappers lost without destroy.
    window.readResidency = (details = false) => {
      const { world, framePacer } = NMS._pipeline;
      const streams = world.streamBuffers;
      const owners = new Map();
      for (const bucket of streams.free.values()) for (const b of bucket) owners.set(b, 'free');
      let tiles = 0;
      for (const ref of streams.geometries.sources) {
        const tile = streams.tiles.get(ref.deref());
        if (!tile) continue;
        tiles++;
        for (const source of tile.attributes) {
          const b = streams.vertices.get(source)?.buffer;
          if (b) owners.set(b, 'tile');
        }
        for (const b of tile.snapshots) owners.set(b, 'history');
      }
      for (const index of world.gridIndices) {
        const b = world.buffers.get(index)?.buffer;
        if (b) owners.set(b, 'sharedIndex');
      }
      // Resolve unlabelled non-grid attributes to an example mesh while it
      // still belongs to this scene. Store only strings in the report.
      NMS._internals.scene.traverse(mesh => {
        const geometry = mesh.geometry;
        if (!geometry || geometry.isStreamedGrid) return;
        for (const a of [...Object.values(geometry.attributes), geometry.index, mesh.instanceMatrix, mesh.instanceColor]) {
          if (!a) continue;
          const b = world.buffers.get(a.data || a)?.buffer;
          if (!b || owners.has(b)) continue;
          owners.set(b, 'scene');
          const g = records.get(b)?.group;
          if (g) g.example ??= mesh.name || mesh.parent?.name || mesh.material?.name || geometry.type;
        }
      });
      const amounts = { created: 0, destroyed: 0, collected: 0, live: 0, free: 0, tile: 0, history: 0,
        sharedIndex: 0, scene: 0, other: 0 };
      for (const g of groups.values()) {
        g.free = g.tile = g.history = g.sharedIndex = g.scene = g.other = 0;
      }
      for (const entry of pending) {
        const b = entry.ref.deref();
        if (b) entry.group[owners.get(b) ?? 'other']++;
        else {
          entry.group.collected++;
          pending.delete(entry);
        }
      }
      for (const g of groups.values()) {
        g.live = g.created - g.destroyed - g.collected;
        for (const k in amounts) amounts[k] += g[k] * g.size;
      }
      const { pages, ...geometry } = NMS.geometryPageStats();
      const stats = NMS.stats();
      return {
        ms: performance.now(), frame: stats.frame, completed: framePacer.completed,
        idle: NMS.idle(), pending: stats.terrainPending, alt: stats.alt, chunks: stats.chunks,
        net: memory.buffers, ...amounts,
        pool: { bytes: streams.bytes, budget: streams.budget, tiles, coldTiles: streams.coldTiles,
          retiredBytes: streams.retiredBytes, reused: streams.reused, gridIndices: world.gridIndices.size },
        programs: world.programs.size, objects: world.objectBatches.length, pairs: world.pairBatches.length,
        geometry: { ...geometry, pages: pages.length }, groups: details ? [...groups.values()] : undefined,
      };
    };
  }, residency);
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
    residency: window.readResidency?.(),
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
      if (residency) stats.residency = await measureResidency(page, cdp, key, info);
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
      if (residency) {
        const { settled, cooled, afterGC } = stats.residency;
        assert.ok(cooled.completed > settled.completed, 'No frame retired during cooldown');
        assert.ok(Math.abs(cooled.alt - settled.alt) < 1, 'Camera drifted during cooldown');
        for (const r of [settled, cooled, afterGC]) {
          assert.equal(r.net, r.live + r.collected);
          assert.equal(r.free, r.pool.bytes);
          assert.ok(r.free <= r.pool.budget);
        }
      }
      assert.deepEqual(errors, []);
    }
  }
} finally {
  await browser?.close();
  server.close();
}
