// node tools/rhea-scale-study.js [1200 2500] [--clear] [--paired] [--stills] [--views=disk,ground]
//   [--quality=ultra|performance] (both use fixed FSR Quality)
//   [--continuous] [--smooth] [--qhd] [--timings] [--profile] [--uploads] [--layers] [--grids] [--pass-times] [--commands] [--waits] [--gc]
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { flightCadence } from './flight-cadence.js';
import { installSurfaceWaitProbe } from './surface-wait-probe.js';
import { installFlightTimestamps } from './webgpu-world/flight-timestamps.js';
import { region } from '../src/rhea-relief-data.js';
import { measurePasses } from './webgpu-world/pass-timings.js';

const args = process.argv.slice(2);
const km = args.filter(x => !x.startsWith('--')).map(Number);
const clear = args.includes('--clear');
const paired = args.includes('--paired');
const only = args.find(arg => arg.startsWith('--views='))?.slice(8).split(',');
const continuous = args.includes('--continuous');
const qhd = args.includes('--qhd');
const quality = args.find(arg => arg.startsWith('--quality='))?.slice(10) ?? 'ultra';
assert.ok(['ultra', 'performance'].includes(quality), 'Unknown study preset');
const root = 'test-results/universe-scale/rhea' + (continuous ? '-continuous' : '') + (qhd ? '-qhd' : '') + (paired ? '-paired' : '') + (clear ? '-clear' : '') + (quality === 'ultra' ? '' : '-' + quality) + (only ? '-' + only.join('-') : '');
const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();

// Keep only main-thread pauses. Nested V8 subphases share a wall-clock
// interval with the parent event. Never charge that interval twice.
async function traceCollection(page) {
  const cdp = await page.context().newCDPSession(page);
  const events = [];
  let mark;
  cdp.on('Tracing.dataCollected', ({ value }) => {
    for (const e of value) {
      if (e.name === 'rhea-gc-origin') mark = e;
      else if (e.dur >= 1000 && /GC|GarbageCollect/.test(e.name)) events.push(e);
    }
  });
  await cdp.send('Tracing.start', { categories: 'blink.user_timing,v8,disabled-by-default-v8.gc' });
  const origin = await page.evaluate(() => performance.mark('rhea-gc-origin').startTime);
  return async flight => {
    const done = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve));
    await cdp.send('Tracing.end');
    const { dataLossOccurred } = await done;
    await cdp.detach();
    assert.ok(mark && !dataLossOccurred, 'Incomplete GC trace');
    const pauses = [];
    for (const e of events.filter(e => e.pid === mark.pid && e.tid === mark.tid)
      .sort((a, b) => a.ts - b.ts || b.dur - a.dur)) {
      const start = origin + (e.ts - mark.ts) / 1000;
      const end = start + e.dur / 1000;
      const last = pauses.at(-1);
      if (last && last.end > start) last.end = Math.max(last.end, end);
      else pauses.push({ name: e.name, start, end });
    }
    const first = flight.fences.find(f => f.frame > flight.samples[0].frame);
    return pauses.filter(p => p.end >= first.start && p.start <= flight.end);
  };
}
const views = [
  // Height above the datum and pitch below the local horizontal in radians.
  ['port-altitude', 420000, -.71],
  ['limb', 100000, -.34], ['region', 100000, -1.32],
  ['clouds', 15500, -.18], ['valley', 3000, -.32, true],
  ['foothills', 500, -.07, true], ['ground', 28, .055, true],
  ['disk', null, -Math.PI / 2],
];

// Controlled exclusions after the measured route and screenshot. Omit only
// colour draws. Shadow work, placement, streaming, and all other passes stay
// active. Depth and overdraw change together, so deltas are not additive.
async function measureGroundLayers(page) {
  const results = [];
  for (const skip of ['none', 'rock', 'vegetation', 'none']) {
    await page.evaluate(skip => {
      const world = NMS._internals.nodePipeline.world;
      const draw = world.draw;
      const probe = window.groundLayers = { draw, counts: {}, removed: 0 };
      world.draw = function(scene, camera, target, phase, options) {
        const lists = this.colorLists;
        if (phase === 'opaque' && lists?.scene === scene && lists.camera === camera &&
            lists.next === phase && !options?.clipDepth) {
          const counts = {}, items = lists.opaque;
          let n = 0;
          for (const item of items) {
            const mesh = item.mesh || item;
            const kind = mesh.userData.vegetationKind || (mesh.name.startsWith('rock:') ? 'rock'
              : mesh.geometry?.attributes.aLodMorph ? 'terrain' : 'other');
            counts[kind] = (counts[kind] ?? 0) + 1;
            if (skip === 'vegetation' ? !mesh.userData.vegetationKind : skip !== kind) items[n++] = item;
          }
          probe.removed = items.length - n;
          items.length = n;
          probe.counts = counts;
        }
        return draw.apply(this, arguments);
      };
    }, skip);
    let elapsed, data;
    try {
      await page.waitForTimeout(600);
      elapsed = await page.evaluate(measurePasses, 3000);
    } finally {
      data = await page.evaluate(() => {
        const { draw, counts, removed } = window.groundLayers;
        NMS._internals.nodePipeline.world.draw = draw;
        delete window.groundLayers;
        return { counts, removed };
      });
    }
    results.push({ skip, ...data, opaque: elapsed['world opaque'], frame: elapsed.frame });
  }
  return results;
}

async function study(radius) {
  const out = root + '/' + radius;
  await mkdir(out, { recursive: true });
  const page = await browser.newPage({ viewport: qhd ? { width: 2560, height: 1440 } : { width: 1600, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {
    if (/invalid shader|validation error|compilation failure|error while parsing WGSL/i.test(m.text())) {
      errors.push(m.text().slice(0, 400));
    }
  });
  const query = new URLSearchParams({ nohero: 1, renderer: 'webgpu', quality, fsr: 'quality',
    freeze: 1, time: 0, rheaKm: radius });
  if (clear) query.set('weather', 'clear');
  try {
    await page.goto('http://127.0.0.1:' + port + '/?' + query);
    await page.waitForFunction(() => window.NMS?.booted && NMS.startupGates().systemBuilt && NMS.frame() > 10,
      null, { timeout: 180000 });
    await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
    const site = await page.evaluate(({ up, v }) => {
      const p = NMS._planet(0), { Vector3 } = NMS._THREE;
      NMS.setAdaptiveQualityLocked(true);
      NMS.resetAdaptiveQuality();
      NMS.setTimeFrozen(true);
      NMS.shipVisible(false);
      NMS.teleport(0, 1.6, { dir: up });
      const light = NMS.setLocalSunAltitude(0, 28, { azimuthHint: p.reliefChart.u });
      // Fixed metre offsets in the surveyed valley, not fixed degrees.
      const dir = new Vector3(...up).addScaledVector(new Vector3(...v), -7000 / p.R).normalize();
      const altitude = p.height(dir, p.fullMaxFreq);
      const stats = NMS.stats();
      return { dir: dir.toArray(), up, forward: v, R: p.R, altitude, light, sun: p.sunDirLocal.toArray(),
        backend: stats.rendererBackend, gpu: stats.gpu, fsr: stats.fsrScale, levels: [p.canonicalMaxLevel, p.maxLevel],
        quality: stats.quality, renderDpr: stats.dpr, detail: stats.graphicsDetail,
        atmosphere: p.atmoHeight, sea: p.seaLevel, gravity: p.gravity };
    }, { up: region.up, v: region.v });
    assert.equal(site.R, radius * 1000);
    assert.equal(site.backend, 'webgpu');
    assert.equal(site.quality, quality);
    console.log(radius, site);
    const report = { site, views: [], errors };
    // At startup a queued frame can still show the departure camera.
    // Wait for actual GPU completions before requesting the first view.
    await page.waitForFunction(count => NMS._internals.nodePipeline.framePacer.completed > count + 12,
      await page.evaluate(() => NMS._internals.nodePipeline.framePacer.completed));
    if (continuous) {
      const session = args.includes('--profile') && await page.context().newCDPSession(page);
      if (session) {
        await session.send('Profiler.enable');
        await session.send('Profiler.setSamplingInterval', { interval: 500 });
        await session.send('Profiler.start');
      }
      const passTimes = args.includes('--pass-times');
      if (passTimes) await page.evaluate(installFlightTimestamps);
      const commands = args.includes('--commands');
      const endCollection = args.includes('--gc') && await traceCollection(page);
      const uploads = !!endCollection || passTimes || commands || args.includes('--uploads');
      if (args.includes('--waits')) await page.evaluate(installSurfaceWaitProbe);
      report.flight = await page.evaluate(continuousFlight, { ...site, commands, trace: !!session, grids: args.includes('--grids'),
        smooth: args.includes('--smooth'), uploads });
      if (passTimes) report.flight.gpuPasses = await page.evaluate(() => window.stopFlightTimestamps());
      if (session) {
        const { profile } = await session.send('Profiler.stop');
        await writeFile(out + '/descent.cpuprofile', JSON.stringify(profile));
        // CDP monotonic time and performance.now have different origins.
        // Anchor to the last sample, immediately before Profiler.stop.
        const end = report.flight.end;
        const nodes = new Map(profile.nodes.map(n => [n.id, n.callFrame]));
        let time = profile.startTime;
        for (const [i, id] of profile.samples.entries()) {
          time += profile.timeDeltas[i];
          const ms = end + (time - profile.endTime) / 1000;
          const spike = report.flight.spikes.find(s => ms >= s.start && ms <= s.start + s.gap);
          if (!spike) continue;
          const frame = nodes.get(id);
          const key = frame.functionName + '@' + frame.url.split('/').at(-1);
          const hits = spike.samples ??= {};
          hits[key] = (hits[key] ?? 0) + 1;
        }
      }
      if (endCollection) report.flight.gc = await endCollection(report.flight);
      console.table(report.flight.bands);
      if (uploads) {
        const stats = report.flight.cadence = flightCadence(report.flight);
        if (stats.commands) console.table(stats.commands);
        if (report.flight.waits) console.log('Frustum and ground waits', report.flight.waits.totals);
        console.table({ submit: stats.submit, enqueueGap: stats.enqueueGap, callbackGap: stats.callbackGap,
          ...(passTimes ? { passSum: stats.passSum } : {}) });
      }
      if (args.includes('--timings')) {
        report.cpu = await page.evaluate(() => NMS.stats());
        report.gpu = await page.evaluate(measurePasses, 3500);
      }
      await writeFile(out + '/report.json', JSON.stringify(report, null, 2));
      await page.screenshot({ path: out + '/surface.jpg', type: 'jpeg', quality: 95 });
      if (args.includes('--layers')) {
        const layers = await measureGroundLayers(page);
        await writeFile(out + '/layers.json', JSON.stringify(layers, null, 2));
        console.log(layers);
      }
      assert.deepEqual(errors, []);
      return;
    }
    for (const [name, h, pitch, ground] of views) {
      if (only && !only.includes(name)) continue;
      const elapsed = Date.now();
      const start = await page.evaluate(({ site, h, pitch, ground }) => {
        const height = h === null ? site.R * 1.6 : h + (ground ? site.altitude : 0);
        NMS.teleport(0, height / site.R, { dir: ground ? site.dir : site.up,
          horizon: h !== null, forward: site.forward, pitch });
        NMS.shipVisible(false);
        return NMS._internals.nodePipeline.framePacer.completed;
      }, { site, h, pitch, ground });
      await page.waitForFunction(f => NMS._internals.nodePipeline.framePacer.completed > f + 24 && NMS.idle(),
        start, { timeout: 45000 })
        .catch(e => { if (e.name !== 'TimeoutError') throw e; });
      await page.waitForTimeout(1400);
      const data = await page.evaluate(() => {
        const p = NMS._planet(0), { nav, camera } = NMS._internals;
        const stats = NMS.stats();
        return { settled: NMS.idle(), altitude: stats.alt, datum: nav.pos.distanceTo(p.posUniv) - p.R,
          fov: camera.fov, chunks: stats.chunks, terrain: stats.terrainPending, water: stats.waterPending };
      });
      console.log(radius, name, data);
      report.views.push({ name, ...data, settleMs: Date.now() - elapsed });
      await page.screenshot({ path: out + '/' + name + '.jpg', type: 'jpeg', quality: 95 });
      if (name === 'valley' && !args.includes('--stills')) {
        if (paired) {
          report.pairs = [];
          for (const fixture of clear ? ['clear', null] : [null, 'clear']) {
            if (report.pairs.length) {
              await page.evaluate(({ fixture, site }) => {
                NMS.teleport(0, (3000 + site.altitude) / site.R, {
                  dir: site.dir, horizon: true, forward: site.forward, pitch: -.32,
                });
                NMS.setWeatherFixture(0, fixture);
              }, { fixture, site });
              await page.waitForTimeout(6000);
            }
            const passes = await page.evaluate(measurePasses, 3500)
              .catch(e => ({ unavailable: e.message }));
            const descents = await page.evaluate(descend, site);
            report.pairs.push({ fixture, passes, descents });
            console.log(radius, fixture, passes, descents);
            await writeFile(out + '/report.json', JSON.stringify(report, null, 2));
          }
          report.descents = report.pairs[0].descents;
        } else report.descents = await page.evaluate(descend, site);
        console.log(radius, 'descents', report.descents);
      }
      await writeFile(out + '/report.json', JSON.stringify(report, null, 2));
    }
    assert.deepEqual(errors, []);
  } finally {
    if (errors.length) console.log(errors.slice(0, 3));
    await page.close();
  }
}

async function continuousFlight(site) {
  const { framePacer } = NMS._internals.nodePipeline;
  const p = NMS._planet(0), tick = () => new Promise(requestAnimationFrame);
  const samples = [], spikes = [], bands = [];
  const trees = [p.lod, p.waterLod].filter(Boolean);
  const originalProfiles = trees.map(t => t.gridProfile);
  if (site.grids) for (const tree of trees) tree.gridProfile = [];
  // Count worker service separately from browser delivery. A second queued
  // tile on one worker includes its predecessor's service in elapsed time.
  function gridSample(tree) {
    const jobs = tree.gridProfile;
    let compute = 0, elapsed = 0, stale = 0, reused = 0, previousMs = 0, slow = 0;
    for (const job of jobs) {
      compute += job.compute;
      elapsed += job.elapsed;
      previousMs += job.previousMs ?? 0;
      if (job.slow) slow++;
      if (!job.accepted) stale++;
      if (job.reused) reused++;
    }
    const count = jobs.length;
    jobs.length = 0;
    return { count, stale, reused, compute, elapsed, previousMs, slow, ground: tree.groundLodDeficit };
  }
  const pipeline = NMS._internals.nodePipeline;
  const submit = pipeline.submitFrame;
  const writes = [], world = pipeline.world, gpuBuffer = world.gpuBuffer;
  const streams = world.streamBuffers, watch = streams.watch;
  const fences = [], queue = framePacer.queue;
  // Diagnostic runs only. Time synchronous API calls, including any
  // browser backpressure. Tree updates happen before submitFrame. Scopes
  // nest (e.g. draw includes writeBuffer), so never sum these durations.
  const restore = [];
  let commands = site.commands ? {} : undefined;
  if (site.commands) {
    function time(owner, key, label = key) {
      const original = owner[key];
      const own = Object.hasOwn(owner, key);
      owner[key] = function(...args) {
        const stats = commands[label] ??= { count: 0, ms: 0, max: 0 };
        const start = performance.now();
        const result = original.apply(this, args);
        const elapsed = performance.now() - start;
        stats.count++;
        stats.ms += elapsed;
        if (elapsed > stats.max) stats.max = elapsed;
        if (key.startsWith('createRenderPipeline') || key.startsWith('createComputePipeline')) {
          (stats.labels ??= []).push(args[0].label || args[0].vertex?.module?.label || '');
        }
        return result;
      };
      restore.push(() => { if (own) owner[key] = original; else delete owner[key]; });
    }
    for (const key of ['createBuffer', 'createBindGroup', 'createTexture', 'createRenderPipeline',
      'createComputePipeline', 'createRenderPipelineAsync', 'createComputePipelineAsync',
      'createRenderBundleEncoder']) time(GPUDevice.prototype, key);
    for (const key of ['submit', 'writeBuffer', 'writeTexture', 'copyExternalImageToTexture']) time(GPUQueue.prototype, key);
    time(GPUCommandEncoder.prototype, 'finish');
    time(GPURenderPassEncoder.prototype, 'executeBundles');
    time(world, 'beginFrame');
    time(world, 'draw');
    for (const tree of trees) {
      const name = tree === p.lod ? 'land' : 'sea';
      time(tree, 'update', name);
      time(tree, 'syncVisibleEdgeMorphs', name + 'Edges');
    }
  }
  const waterSources = new WeakSet();
  function tag(geometry) {
    if (!geometry?.attributes.aDepth) return;
    for (const attr of Object.values(geometry.attributes)) waterSources.add(attr.data || attr);
  }
  if (site.uploads) {
    for (const ref of streams.geometries.sources) tag(ref.deref());
    streams.watch = function(geometry) {
      if (!this.tiles.has(geometry)) tag(geometry);
      return watch.call(this, geometry);
    };
    // Observe the game's own completion promise. Sampling the counter
    // once per animation frame conflates delivery with JS scheduling.
    framePacer.queue = { onSubmittedWorkDone() {
      const promise = queue.onSubmittedWorkDone();
      const fence = { frame: NMS.frame(), start: performance.now(), h: altitude };
      fences.push(fence);
      promise.then(() => { fence.end = performance.now(); }, () => { fence.failed = true; });
      return promise;
    } };
  }
  let grid = 0, water = 0, other = 0, calls = 0;
  if (site.uploads) world.gpuBuffer = function(attribute, usage, bindings, slot) {
    const before = this.uploadBytes;
    const result = gpuBuffer.call(this, attribute, usage, bindings, slot);
    const bytes = this.uploadBytes - before;
    if (bytes) {
      calls++;
      if (!this.streamBuffers.owners.has(attribute)) other += bytes;
      else if (waterSources.has(attribute)) water += bytes;
      else grid += bytes;
    }
    return result;
  };
  let submissions = [], uploadPeak = 0;
  pipeline.submitFrame = function(...args) {
    const start = performance.now();
    grid = water = other = calls = 0;
    try { return submit.apply(this, args); }
    finally {
      submissions.push(performance.now() - start);
      uploadPeak = Math.max(uploadPeak, this.world.uploadBytes || 0);
      if (site.uploads) writes.push({ start, h: altitude, frame: NMS.frame(), ms: submissions.at(-1),
        grid, water, other, calls, bytes: this.world.uploadBytes, completed: framePacer.completed, commands });
      if (site.commands) commands = {};
    }
  };
  const resources = [];
  let altitude = 400000;
  if (site.trace) {
    const queue = GPUQueue.prototype;
    const copy = queue.copyExternalImageToTexture;
    queue.copyExternalImageToTexture = function(source, dst, size) {
      resources.push({ altitude, frame: NMS.frame(), key: 'image', label: dst.texture.label,
        width: dst.texture.width, height: dst.texture.height, url: source.source.src?.slice(0, 110) });
      return copy.call(this, source, dst, size);
    };
    // Test page only. Correlate first-use pipelines and large texture
    // transfers with the completed-frame gaps, without blocking the GPU.
    for (const [proto, key] of [[GPUDevice.prototype, 'createRenderPipeline'],
      [GPUDevice.prototype, 'createComputePipeline'], [GPUQueue.prototype, 'writeTexture']]) {
      const original = proto[key];
      proto[key] = function(...args) {
        const [desc, data, , extent] = args;
        if (!data || data.byteLength >= 512 * 1024) resources.push({ altitude, frame: NMS.frame(),
          key, label: desc.texture?.label || desc.label || desc.vertex?.module?.label,
          sourceBytes: data?.byteLength, extent, format: desc.texture?.format });
        return original.apply(this, args);
      };
    }
  }
  // One uninterrupted approach. Log per-tree residency outside the hot path
  // instead of polling NMS.stats() (which walks every planet) every frame.
  const anchors = [[0, 400000, -.8], [10, 100000, -.34], [18, 15500, -.18],
    [25, 3000, -.32], [38, 480, -.07], [48, 12, .02], [56, 12, .02]];
  // Monotone cubic on log height and pitch. Keep the same waypoints
  // and durations without a velocity kink at the measurement boundaries.
  const curve = anchors.map(([s, h, pitch]) => [s, Math.log(h), pitch]);
  function slope(i, axis) {
    if (!i || i === curve.length - 1) return 0;
    const a = curve[i-1], b = curve[i], c = curve[i+1];
    const left = (b[axis] - a[axis]) / (b[0] - a[0]);
    const right = (c[axis] - b[axis]) / (c[0] - b[0]);
    return left * right > 0 ? 2 * left * right / (left + right) : 0;
  }
  function arc(i, axis, t) {
    const a = curve[i-1], b = curve[i];
    return a[axis] + (b[axis] - a[axis]) * t*t*(3-2*t)
      + (b[0]-a[0])*t*(1-t)*((1-t)*slope(i-1, axis) - t*slope(i, axis));
  }
  const pose = (h, pitch) => NMS.setContinuousAtmosphereAltitude(0, 0,
    { dir: site.dir, forward: site.forward, pitch, clearance: h });
  if (!pose(400000, -.8)) throw Error('Continuous flight unavailable');
  await new Promise(resolve => setTimeout(resolve, 5000));
  NMS.resetPerformanceStats();
  let now = await tick(), last = now, next = now, count = framePacer.completed;
  const waits = window.surfaceWaitProbe;
  for (let i = 1; i < anchors.length; i++) {
    const [a, high, from] = anchors[i - 1], [b, low, to] = anchors[i];
    const start = now, first = count, gaps = [];
    submissions = [];
    uploadPeak = 0;
    let t;
    do {
      now = await tick();
      waits?.capture(now);
      t = Math.min(1, (now - start) / ((b - a) * 1000));
      const h = site.smooth ? Math.exp(arc(i, 1, t)) : high * (low / high) ** t;
      altitude = h;
      pose(h, site.smooth ? arc(i, 2, t) : from + (to - from) * t);
      if (count !== framePacer.completed) {
        const gap = now - last;
        if (gap > 50) spikes.push({ h, gap, start: last, frame: NMS.frame(), heap: performance.memory?.usedJSHeapSize,
          pacing: framePacer.snapshot() });
        gaps.push(gap);
        last = now;
        count = framePacer.completed;
      }
      if (now >= next || t === 1) {
        const terrain = p.lod.debugStats(), water = p.waterLod?.debugStats();
        const buffers = NMS._internals.nodePipeline.world.streamBuffers;
        const gpu = { grids: buffers.geometries.sources.size, reused: buffers.reused, free: buffers.bytes,
          cold: buffers.coldTiles, retiredBytes: buffers.retiredBytes };
        if (site.commands) {
          gpu.banded = gpu.compact = 0;
          for (const ref of buffers.geometries.sources) {
            const geometry = ref.deref();
            if (!geometry?.gridMorph) continue;
            gpu.banded++;
            if (geometry.attributes.aLodMorph.pending) gpu.compact++;
          }
        }
        const grids = site.grids ? trees.map(gridSample) : undefined;
        samples.push({ h, frame: NMS.frame(), heap: performance.memory?.usedJSHeapSize, terrain, water, gpu, grids });
        next = now + 500;
      }
    } while (t < 1);
    gaps.sort((a, b) => a - b);
    submissions.sort((a, b) => a - b);
    const { terrain, water } = samples.at(-1);
    bands.push({ high, low, fps: Math.round(1000 * (count - first) / (now - start)),
      p95: gaps[Math.floor(gaps.length * .95)], p99: gaps[Math.floor(gaps.length * .99)],
      submitMedian: submissions[Math.floor(submissions.length * .5)],
      submitP95: submissions[Math.floor(submissions.length * .95)], uploadPeak,
      max: gaps.at(-1), over50: gaps.filter(g => g > 50).length,
      terrain: terrain.chunks, water: water?.chunks, visible: terrain.visible, pending: terrain.pending });
  }
  pipeline.submitFrame = submit;
  for (const undo of restore) undo();
  if (site.grids) trees.forEach((tree, i) => { tree.gridProfile = originalProfiles[i]; });
  if (site.uploads) {
    world.gpuBuffer = gpuBuffer;
    streams.watch = watch;
    framePacer.queue = queue;
  }
  return { bands, samples, spikes, resources, writes, fences, waits: waits?.finish(now),
    smooth: site.smooth, end: performance.now() };
}

async function descend(site) {
  const { Vector3 } = NMS._THREE, { framePacer } = NMS._internals.nodePipeline;
  const start = new Vector3(...site.dir), right = new Vector3(...site.forward).cross(start).normalize();
  const pose = t => NMS.setContinuousAtmosphereAltitude(0, 0, {
    dir: start.clone().addScaledVector(right, 2000 * t / site.R).normalize().toArray(),
    forward: site.forward, clearance: 3000 - 2520 * t, pitch: -.32 + .25 * t,
  });
  const tick = () => new Promise(requestAnimationFrame);
  const runs = [];
  for (let pass = 0; pass < 2; pass++) {
    if (!pose(0)) throw Error('Continuous flight unavailable');
    await new Promise(resolve => setTimeout(resolve, pass ? 5000 : 1500));
    NMS.resetPerformanceStats();
    const t0 = await tick(), first = framePacer.completed, gaps = [];
    let last = t0, prev = t0, completed = first, peak = 0, waterPeak = 0, next = 0;
    do {
      last = await tick();
      pose(Math.min(1, (last - t0) / 13000));
      if (completed !== framePacer.completed) {
        gaps.push(last - prev);
        prev = last;
        completed = framePacer.completed;
      }
      if (last >= next) {
        const stats = NMS.stats();
        peak = Math.max(peak, stats.terrainPending);
        waterPeak = Math.max(waterPeak, stats.waterPending);
        next = last + 150;
      }
    } while (last - t0 < 13000);
    if (!gaps.length) throw Error('No completed GPU frames');
    gaps.sort((a,b) => a - b);
    const stats = NMS.stats();
    let stable = 0;
    while (stable < 6 && performance.now() - last < 20000) {
      await tick();
      const s = NMS.stats();
      stable = s.terrainPending || s.waterPending ? 0 : stable + 1;
    }
    runs.push({ fps: (completed - first) * 1000 / (last - t0), p95: gaps[Math.floor(gaps.length * .95)],
      p99: gaps[Math.floor(gaps.length * .99)], max: gaps.at(-1), over50: gaps.filter(g => g > 50).length,
      peak, waterPeak, remaining: stats.terrainPending, water: stats.waterPending,
      drainMs: stable === 6 ? Math.round(performance.now() - last) : null });
  }
  return runs;
}

try {
  for (const value of km.length ? km : [1200, 2500, 3000, 4500]) await study(value);
} finally {
  await browser.close();
  server.close();
}
