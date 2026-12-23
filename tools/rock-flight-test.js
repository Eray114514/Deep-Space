// node tools/rock-flight-test.js [output] [--published [--blocked | --slow]]
// Fresh browser per cold approach, then a warm return in the same landing.
// --published switches rocks only. Other catalogue choices stay at dev defaults.
// Compare sibling published/, slow/ and blocked/ runs with rockorientationtest.js.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { ROCKS_LOCAL, ROCKS_PUBLISHED } from '../src/rock-catalog.js';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const { values: { published, blocked, slow }, positionals } = parseArgs({
  allowPositionals: true, options: {
    published: { type: 'boolean' }, blocked: { type: 'boolean' }, slow: { type: 'boolean' },
  },
});
assert.ok(positionals.length <= 1 && !(blocked && slow) && (published || !(blocked || slow)),
  'Usage: node tools/rock-flight-test.js [output] [--published [--blocked | --slow]]');
const mode = blocked ? 'blocked' : slow ? 'slow' : published ? 'published' : 'local';
const out = positionals[0] || 'test-results/rock-flight' + (published ? '-' + mode : '');

async function observeNetwork(page, origin) {
  const cdp = await page.context().newCDPSession(page);
  const site = new URL('/', ROCKS_PUBLISHED).href;
  const urlPattern = site + '*';
  const local = origin + ROCKS_LOCAL;
  const requests = new Map(), applied = new Map();
  await cdp.send('Network.enable');
  let rule, ruleId;
  if (blocked) await cdp.send('Network.setBlockedURLs', { urls: [urlPattern] });
  if (slow) {
    rule = { urlPattern, latency: 100, downloadThroughput: 10_000_000 / 8, uploadThroughput: -1 };
    const result = await cdp.send('Network.emulateNetworkConditionsByRule', {
      offline: false, matchedNetworkConditions: [rule],
    });
    [ruleId] = result.ruleIds;
    assert.ok(ruleId, 'Chrome must acknowledge the asset-site network rule');
  }
  // ExtraInfo can precede requestWillBeSent. Track rule matches separately
  // so an unthrottled run cannot be mistaken for a slow-site measurement.
  cdp.on('Network.requestWillBeSentExtraInfo', ({ requestId, appliedNetworkConditionsId }) => {
    if (appliedNetworkConditionsId) applied.set(requestId, appliedNetworkConditionsId);
  });
  cdp.on('Network.requestWillBeSent', ({ requestId, request: { url }, timestamp }) => {
    if (url.startsWith(site) || url.startsWith(local)) requests.set(requestId, { url, timestamp });
  });
  cdp.on('Network.responseReceived', ({ requestId, response, timestamp }) => {
    const r = requests.get(requestId);
    if (!r) return;
    // The renderer can handle this event after the network stack finished
    // the whole transfer, particularly during shader compilation.
    const t = response.timing;
    r.status = response.status;
    r.diskCache = response.fromDiskCache;
    r.responseEventMs = Math.round((timestamp - r.timestamp) * 1000);
    if (t?.receiveHeadersEnd >= 0) r.headersMs = Math.round((t.requestTime - r.timestamp) * 1000 + t.receiveHeadersEnd);
  });
  cdp.on('Network.loadingFinished', ({ requestId, encodedDataLength, timestamp }) => {
    const r = requests.get(requestId);
    if (r) Object.assign(r, { bytes: encodedDataLength, ms: Math.round((timestamp - r.timestamp) * 1000) });
  });
  cdp.on('Network.loadingFailed', ({ requestId, errorText, blockedReason, timestamp }) => {
    const r = requests.get(requestId);
    if (r) Object.assign(r, { failure: blockedReason || errorText, ms: Math.round((timestamp - r.timestamp) * 1000) });
  });
  return () => {
    const hits = Array.from(requests, ([requestId, r]) => ({ ...r, appliedRule: applied.get(requestId) }));
    const rocks = hits.filter(r => r.url.startsWith(published ? ROCKS_PUBLISHED : local));
    const ok = rocks.filter(r => r.status >= 200 && r.status < 300 && r.bytes > 0);
    const summary = {
      rockRequests: rocks.length, manifest: rocks.filter(r => r.url.endsWith('/manifest.json')).length,
      glbOK: ok.filter(r => r.url.endsWith('.glb')).length,
      bytes: rocks.reduce((sum, r) => sum + (r.bytes ?? 0), 0),
      failed: rocks.filter(r => r.failure || r.status >= 400).length,
      blocked: rocks.filter(r => r.failure === 'inspector').length,
      throttled: slow ? rocks.filter(r => r.appliedRule === ruleId).length : 0,
      throttledGlbOK: slow ? ok.filter(r => r.url.endsWith('.glb') && r.appliedRule === ruleId).length : 0,
      outsideSite: Array.from(applied).filter(([id, value]) => value === ruleId && !requests.get(id)?.url.startsWith(site)).length,
    };
    return { mode, site, rule, ruleId, summary, hits };
  };
}

function maxEmptyMs(samples) {
  let since, max = 0;
  for (const s of samples) {
    if (!s.largePixels) since ??= s.elapsed;
    if (since != null) max = Math.max(max, s.elapsed - since);
    if (s.largePixels) since = null;
  }
  return Math.round(max);
}

function timings(samples, arrival, drain) {
  // Never compare coverage at a different location or heading with the
  // settled target. Use the median of the final idle half-second as baseline.
  const fixed = samples.filter(s => s.elapsed >= arrival.elapsed);
  const idle = fixed.filter(s => s.elapsed >= arrival.elapsed + drain).map(s => s.largePixels).sort((a, b) => a - b);
  const stablePixels = idle[Math.floor(idle.length / 2)];
  const assigned = samples.find(s => s.attached && s.rocks > 0);
  const first = samples.findIndex(s => s.largePixels > 0);
  const first90 = fixed.find(s => stablePixels > 0 && s.largePixels >= stablePixels * .9);
  return {
    firstAssignedMs: assigned ? Math.round(assigned.elapsed) : null,
    firstVisibleMs: first < 0 ? null : Math.round(samples[first].elapsed),
    firstVisibleHeight: first < 0 ? null : Math.round(samples[first].clearance),
    // At 12 km nothing should be visible yet. Keep that initial interval
    // separate from holes after first sight and gaps at or below 185 m.
    maxEmptyMs: maxEmptyMs(samples.slice(first < 0 || arrival.leg !== 'approach' ? 0 : first)),
    maxEmptyLowMs: maxEmptyMs(samples.filter(s => s.clearance <= 185)),
    stablePixels, arrivalFraction: stablePixels ? arrival.largePixels / stablePixels : null,
    t90Ms: first90 ? Math.round(first90.elapsed - arrival.elapsed) : null,
    sampleGapMs: Math.round(samples.reduce((gap, s, i) => Math.max(gap, s.elapsed - (samples[i - 1]?.elapsed ?? 0)), 0)),
  };
}

await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
let browser;
try {
  browser = await launchWebGPUHardwareBrowser();
  assert.ok(browser, 'The rock flight test needs system Chrome or Edge with WebGPU');
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const origin = 'http://127.0.0.1:' + port;
  const network = await observeNetwork(page, origin);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {
    if (/validation error|invalid shader|error while parsing WGSL/i.test(m.text())) errors.push(m.text().slice(0, 400));
  });
  const source = published ? '&rocks=published' : '';
  await page.goto(origin + '/?nohero=1&time=0&freeze=1&quality=ultra&fsr=native&renderer=webgpu' + source);
  await page.waitForFunction(() => window.NMS?.booted && NMS.startupGates().systemBuilt && NMS.frame() > 10,
    null, { timeout: 180000 });
  await page.addStyleTag({ content: 'body > *:not(#app){visibility:hidden!important}' });
  const info = await page.evaluate(async () => {
    const { rockPresence } = await import('/src/rock-field.js'), { handAt } = await import('/src/rock-reach.js');
    const { universe, nav, camera } = NMS._internals, { Vector3: V, Matrix4 } = NMS._THREE;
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
    // Clip and union projected ellipses fitted to the active instance
    // transforms. Size includes distance fade. Ignore litter and small rocks
    // even when close. Terrain occlusion and exact silhouettes require images.
    const width = innerWidth, height = innerHeight, mask = new Uint8Array(width * height);
    const view = new Matrix4(), instance = new Matrix4(), modelView = new Matrix4();
    const largeRoles = new Set(['outcrop', 'ledge', 'boulder']);
    const coverage = () => {
      if (rocks.planet !== p || !rocks.count || !p.group.visible) return { largePixels: 0, largeInView: 0 };
      mask.fill(0);
      let largePixels = 0, largeInView = 0;
      const proj = camera.projectionMatrix.elements;
      const fx = width * .5 * Math.abs(proj[0]), fy = height * .5 * Math.abs(proj[5]);
      for (const asset of rocks.assets) {
        if (!largeRoles.has(asset.role)) continue;
        const [w, h, d] = asset.about.size;
        const centreY = .5 * h - (asset.about.ground ?? 0);
        for (const mesh of asset.meshes) {
          if (!mesh.visible || !mesh.count) continue;
          view.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
          for (let i = 0; i < mesh.count; i++) {
            mesh.getMatrixAt(i, instance);
            instance.elements[3] = 0;   // the share of it that has not come in yet
            const m = modelView.multiplyMatrices(view, instance).elements;
            const depth = -(m[14] + centreY * m[6]);
            if (depth <= camera.near || depth >= camera.far) continue;
            if (Math.max(w, d) * Math.hypot(m[0], m[1], m[2]) < 2.4) continue;
            const cx = width * .5 + fx * (m[12] + centreY * m[4]) / depth;
            const cy = height * .5 - fy * (m[13] + centreY * m[5]) / depth;
            const rx = fx * .5 / depth * Math.hypot(w * m[0], h * m[4], d * m[8]);
            const ry = fy * .5 / depth * Math.hypot(w * m[1], h * m[5], d * m[9]);
            if (cx + rx < 0 || cx - rx >= width || cy + ry < 0 || cy - ry >= height) continue;
            let inView = false;
            for (let y = Math.max(0, Math.ceil(cy - ry)); y <= cy + ry && y < height; y++) {
              const half = rx * Math.sqrt(Math.max(0, 1 - ((y - cy) / ry) ** 2));
              const right = Math.min(width - 1, Math.floor(cx + half));
              for (let x = Math.max(0, Math.ceil(cx - half)); x <= right; x++) {
                inView = true;
                const index = y * width + x;
                if (!mask[index]) { mask[index] = 1; largePixels++; }
              }
            }
            if (inView) largeInView++;
          }
        }
      }
      return { largePixels, largeInView };
    };

    // This barren flight has no trees or landing pad exclusions. The shared
    // growth test recovers IDs of assigned rocks in the rotating body frame.
    // Check against the live count to catch capacity clipping or rule drift.
    const inspectRoots = () => {
      const key = rock => [rock.asset.id, ...rock.root.toArray()].join('/');
      const instances = [], contacts = rocks.groundContacts.map(key), nearby = [];
      for (const tier of rocks.tiers) {
        for (const cell of tier.cells.values()) {
          for (const rock of cell) {
            // Same physical disc across altitudes and network modes. Ignore
            // the variable streaming fringe, readiness and distance fade.
            if (rock.up.distanceToSquared(position) * p.R ** 2 < 96 ** 2) nearby.push(key(rock));
            if (!rock.asset.meshes) continue;
            const distance = rock.root.distanceTo(rocks.assigned);
            // (further out its far one stands there instead: src/rock-distance.js)
            const twin = rocks.beyond && rock.asset.fades && !rock.asset.wood;
            if (twin ? distance < handAt(rock.sight, tier.radius) * 1.05 + rocks.slack
              : rockPresence(distance, rock.reach, rock.asset.flat, tier.radius, tier.padding, tier.regolith) >= .02) {
              instances.push(key(rock));
            }
          }
        }
      }
      const north = new V().crossVectors(position, side).normalize();
      const heights = [];
      for (const dx of [-64, 0, 64]) for (const dz of [-64, 0, 64]) {
        const dir = position.clone().addScaledVector(side, dx / p.R).addScaledVector(north, dz / p.R).normalize();
        heights.push(p.height(dir, p.fullMaxFreq));
      }
      const roles = Object.entries(rocks.roles).map(([role, assets]) => [role, assets.map(a =>
        [a.id, a.about.size, a.reach, a.footprint, a.longest])]);
      return { identities: instances.length, contacts: contacts.length, nearby: nearby.length, ground: heights[4],
        fingerprints: { catalogue: JSON.stringify(roles), terrain: JSON.stringify(heights),
          nearby: nearby.sort().join('\n'), assigned: instances.sort().join('\n'), contacts: contacts.sort().join('\n') } };
    };

    const settled = () => rocks.planet === p && rocks.ready && !rocks.pendingScans && !p.lod.pendingBuilds && !rocks.dirty
      && !rocks.busy && rocks.tiers.every(tier => !tier.queue.length && !tier.pending.size);
    let hold;
    window.route = async (leg, x0, x1, h0, h1, duration) => {
      cancelAnimationFrame(hold);
      const start = performance.now();
      const forward = side.clone().multiplyScalar(x1 > x0 ? 1 : -1).toArray();
      const samples = [];
      let t = 0, arrival, idleSince;
      for (;;) {
        const x = x0 + (x1 - x0) * t;
        const clearance = t === 1 ? h1 : h0 * (h1 / h0) ** t;
        const dir = position.copy(centre).addScaledVector(side, x / p.R).normalize().toArray();
        if (!NMS.setContinuousAtmosphereAltitude(system.planets.indexOf(p), 0,
          { dir, forward, clearance, pitch: -.27 })) throw Error('Route lost its body');
        // The newly requested pose has not yet been rendered. Sample the
        // first game frame after it, including while holding the endpoint.
        const before = NMS.frame(), requested = performance.now();
        do {
          await new Promise(requestAnimationFrame);
          if (performance.now() - requested > 30000) throw Error('Game frame stalled during ' + leg);
        } while (NMS.frame() === before);
        const elapsed = performance.now() - start;
        samples.push({ leg, frame: NMS.frame(), elapsed, x, clearance, pending: p.lod.pendingBuilds,
          attached: rocks.planet === p, placing: rocks.ready, unrequested: rocks.scanQueue?.ids.length,
          models: rocks.assets.length, procedural: rocks.assets.filter(a => a.procedural).length,
          pendingScans: rocks.pendingScans, rocks: rocks.count,
          worker: !!rocks.worker, busy: !!rocks.busy, jobs: rocks.tiers.map(tier => tier.pending.size),
          queues: rocks.tiers.map(tier => tier.queue.length + tier.pending.size), ...coverage() });
        if (t === 1) {
          arrival ??= samples.at(-1);
          idleSince = settled() ? idleSince ?? elapsed : null;
          if (idleSince != null && elapsed - idleSince >= 500) break;
          if (elapsed - arrival.elapsed > 30000) return { arrival, samples, timeout: true };
        }
        t = Math.min(1, elapsed / duration);
      }
      // Height assist keeps moving the ship after we release the controls.
      // Pin the endpoint while streaming drains so both passes test exactly
      // the same 3D distances to the shadow and visibility cutoffs.
      const end = { dir: position.toArray(), forward, clearance: h1, pitch: -.27 };
      const hover = () => {
        NMS.setContinuousAtmosphereAltitude(system.planets.indexOf(p), 0, end);
        hold = requestAnimationFrame(hover);
      };
      hover();
      const assets = rocks.assets.map(a => ({
        id: a.id, role: a.role, source: a.procedural ? 'procedural' : 'scan',
        count: a.meshes.reduce((sum, mesh) => sum + mesh.count, 0),
        contactGrid: !!a.about.grid?.top?.some(v => Number.isFinite(v) && v !== -32768),
      })).sort((a, b) => a.id.localeCompare(b.id));
      return { arrival, samples, drain: idleSince - arrival.elapsed,
        count: rocks.count, position: rocks.assigned.toArray(), assets,
        full: rocks.meshes.filter(m => m.count === m.instanceMatrix.count).map(m => m.name),
        ...inspectRoots() };
    };
    const stats = NMS.stats();
    return { backend: stats.rendererBackend, radius: p.R, seed: p.intSeed, name: p.name,
      quality: stats.quality, fsrScale: stats.fsrScale, gpu: stats.gpu, viewport: [width, height],
      coverage: 'Projected ellipse union in CSS pixels, boulder/ledge/outcrop/cliff span >= 2.4 m, no terrain occlusion' };
  });
  assert.equal(info.backend, 'webgpu');
  info.browser = browser.version();
  console.log(mode, info);
  await page.waitForTimeout(2200);
  const stops = [], samples = [];
  const report = { info, stops, samples, errors };
  try {
    for (const args of [['approach', 12500, 5800, 12000, 185, 12500],
      ['stop', 5800, 4000, 185, 40, 4400], ['turn', 4000, 5900, 40, 40, 4200], ['return', 5900, 4000, 40, 40, 4200]]) {
      const { samples: leg, ...stop } = await page.evaluate(args => window.route(...args), args);
      samples.push(...leg);
      stop.name = args[0];
      stops.push(stop);
      if (stop.timeout) throw Error(stop.name + ' did not settle: ' + JSON.stringify(leg.at(-1)));
      // Only fingerprints go to disk. Keep the report independent of raw
      // catalogue dimensions and the order in which the worker finished.
      for (const [label, rows] of Object.entries(stop.fingerprints)) {
        stop.fingerprints[label] = createHash('sha256').update(rows).digest('hex');
      }
      if (stop.name === 'return') {
        const first = stops[1].fingerprints;
        stop.sameInstances = stop.fingerprints.assigned === first.assigned;
        stop.sameContacts = stop.fingerprints.contacts === first.contacts;
      }
      Object.assign(stop, timings(leg, stop.arrival, stop.drain));
      stop.drain = Math.round(stop.drain);
      console.log(stop.name, stop.arrival.rocks, '->', stop.count, 'rocks, projected px',
        stop.arrival.largePixels, '->', stop.stablePixels, 't90 ms', stop.t90Ms, 'drain ms', stop.drain);
      if (stop.name === 'approach') {
        console.log('first visible ms', stop.firstVisibleMs, 'at m', stop.firstVisibleHeight);
        for (const source of ['procedural', 'scan']) {
          console.log(source, stop.assets.filter(a => a.source === source).map(a => a.id).join(', ') || '-');
        }
      }
      await page.screenshot({ path: out + '/' + stop.name + '.png' });
    }
  } finally {
    report.network = network();
    console.log('network', report.network.summary);
    await writeFile(out + '/flight.json', JSON.stringify(report, null, 2));
  }
  console.table(stops.map(({ name, arrival, drain, count, stablePixels, t90Ms, maxEmptyMs, maxEmptyLowMs }) =>
    ({ name, arrival: arrival.rocks, drain, count, arrivalPixels: arrival.largePixels, stablePixels, t90Ms, maxEmptyMs, maxEmptyLowMs })));
  assert.deepEqual(errors, []);
  const { summary, hits, site } = report.network;
  assert.ok(summary.manifest, 'No rock manifest request from the selected source');
  if (published) {
    assert.ok(hits.every(r => r.url.startsWith(site)), 'Unexpected local rock request');
    if (blocked) {
      assert.ok(hits.every(r => r.failure === 'inspector'), 'Asset site was not fully blocked');
    } else {
      assert.ok(summary.glbOK > 0, 'No successful published GLB transfers');
      if (slow) {
        assert.ok(summary.throttledGlbOK === summary.glbOK && summary.outsideSite === 0,
          'Check CDP asset-site rule matches');
      } else {
        assert.ok(stops[0].assets.some(a => a.source === 'scan' && a.count > 0), 'No published scan was drawn');
      }
    }
  }
  for (const stop of stops) {
    assert.ok(stop.count > 0 && stop.stablePixels > 0, stop.name + ' has no large rocks in view');
    assert.equal(stop.identities, stop.count, 'Assigned ID reconstruction must match the draw count');
    assert.ok(stop.assets.every(a => !a.count || a.contactGrid), 'Missing contact grid');
    if (blocked) assert.ok(stop.assets.every(a => a.source === 'procedural'), 'Blocked landing used a scan');
  }
  assert.ok(Math.hypot(...stops[1].position.map((x, i) => x - stops[3].position[i])) < .1,
    'compare the same ship position');
  assert.equal(stops[1].count, stops[3].count, 'return to the same point must restore the rock population');
  assert.ok(stops[1].contacts > 0, 'Missing ground contacts at 40 m');
  assert.deepEqual(stops[3].fingerprints, stops[1].fingerprints, 'Return changed terrain, catalogue, anchors or contacts');
  console.log('return matches', stops[3].identities, 'identities and', stops[3].contacts, 'contact roots');
} finally {
  await browser?.close();
  server.close();
}
