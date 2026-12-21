// Fixed-camera surface captures for the planet-surface rewrite (batch T).
// One hardware-GPU Chrome page walks the same ladder every run — far orbit,
// approach, high and low flight, standing on the ground — so before/after
// pairs line up shot for shot. See docs/_archive/2026-11-28/planet-surface-rewrite.md.
//
//   node tools/surface-shots.js [--out test-results/surface-shots/<name>]
//     [--planet 0] [--only orbit,walk] [--hud] [--clouds] [--query "a=1&b=2"]
//     [--renderer webgl|webgpu]  (fails if the page boots another backend)
//
// Reuse a captured forest location with --site forest --site-report path/to/report.json.
// --site vista stands on open ground facing the nearest mountain: the long view.
// --site basin replays the same surveyed valley on Rhea, independent of changes in peak height.
// --ridge compares the displayed triangles with full-frequency height on the same rays.
// --canopy-dive --site forest --only 12-forest runs a continuous descent and climb.
// --site survey --site-report path/to/report.json reuses the basin camera ladder
// at any fixed site.dir and site.forward, with local sunlight and fresh heights.
// Add --only B4 --descent to time two continuous diagonal descents at the normal streaming budget.
// Add --return for a low pass out of the survey and back across the cube seam.
// Add --profile to --return for queue and per-stage CPU timing and sampled GPU markers.
// --profile-cpu instead samples submission, shadow CPU time and worker delivery without GPU markers.
// --view-waits with --return measures frustum-visible parents waiting on builds or neighbours.
// --lod-pops with --return replays consecutive terrain states at one pose. Run separately from timing.
// The clear-sky weather fixture is the default: this tool judges the ground.
// (vclouds=0 is not a substitute, it brings back the opaque legacy cloud shell.)

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { measurePasses } from './webgpu-world/pass-timings.js';
import { installSurfaceWaitProbe } from './surface-wait-probe.js';
import { installSurfacePopProbe } from './surface-pop-probe.js';
import { chromium } from 'playwright';
import { startServer } from './server.js';
import { resolveSystemChromePath } from './browser.js';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const OUT = option('out', `test-results/surface-shots/${new Date().toISOString().replace(/[:.]/g, '-')}`);
const PLANET = Number(option('planet', 0));
const ONLY = option('only', '').split(',').filter(Boolean);
const WIDTH = Number(option('width', 1600));
const HEIGHT = Number(option('height', 900));

// For each azimuth sample both surfaces at identical angular stations.
// Compare the highest projected point, not just height at the reference
// summit: a different, nearer ridge can take over the skyline.
function ridgeProfile(index) {
  const p = NMS._planet(index), lod = p.lod, eye = lod.camLocal;
  const up = eye.clone().normalize(), forward = lod.viewForward.clone().normalize();
  const right = forward.clone().cross(up).normalize();
  if (!right.lengthSq()) throw Error('A ridge profile needs a horizontal heading');
  const horizontal = up.clone().cross(right), dir = up.clone(), sample = { track: true };
  const pitch = Math.asin(forward.dot(up));
  const focal = NMS._internals.camera.projectionMatrix.elements[5] * innerHeight / 2;
  const radius = eye.length(), results = [];
  for (let i = -40; i <= 40; i++) {
    const az = Math.atan(i / 40 * .45 * innerWidth / focal);
    const tangent = horizontal.clone().multiplyScalar(Math.cos(az)).addScaledVector(right, Math.sin(az));
    let ref = -Infinity, shown = -Infinity, distance, level, cell, crest;
    for (let m = 250; m < 65000; m *= 1.012) {
      const sin = Math.sin(m / p.R), cos = Math.cos(m / p.R);
      dir.copy(up).multiplyScalar(cos).addScaledVector(tangent, sin);
      const mesh = lod.renderedRadiusAt(dir, sample);
      if (mesh == null) continue;
      const actual = p.R + p.height(dir, p.fullMaxFreq);
      const angle = Math.atan2(actual * cos - radius, actual * sin * Math.cos(az));
      if (angle > ref) {
        ref = angle;
        distance = Math.round(m);
        level = sample.node.level;
        cell = Math.round(sample.cellSize);
        crest = sample.node.crest;
      }
      shown = Math.max(shown, Math.atan2(mesh * cos - radius, mesh * sin * Math.cos(az)));
    }
    if (Number.isFinite(ref) && Math.abs(ref - pitch) < Math.atan(innerHeight / (2 * focal))) {
      const px = focal * (Math.tan(ref - pitch) - Math.tan(shown - pitch));
      results.push({ i, px, distance, level, cell, crest });
    }
  }
  const sorted = results.map(r => Math.abs(r.px)).sort((a,b) => a - b);
  return { median: sorted[sorted.length >> 1], p95: sorted[Math.floor(sorted.length * .95)], rays: results };
}

// metres are above the terrain under the camera; pitch is radians (negative
// looks down from the horizon)
const flight = (metres, pitch) => (i, site) => {
  const altFactor = (site.terrainRadius - site.R + metres) / site.R;
  const opts = JSON.stringify({ dir: site.dir, horizon: true, pitch, forward: site.forward });
  return `NMS.teleport(${i}, ${altFactor}, ${opts})`;
};
const SCENES = [
  { name: '01-orbit-disk', js: (i) => `NMS.teleport(${i}, 1.6)` },
  { name: '02-orbit-300km', js: flight(300000, -1.2) },
  { name: '03-orbit-100km', js: flight(100000, -0.9) },
  { name: '04-high-30km', js: flight(30000, -0.5) },
  { name: '05-flight-8km', js: flight(8000, -0.32) },
  { name: '06-flight-2km', js: flight(2000, -0.22) },
  { name: '07-flight-400m', js: flight(400, -0.14) },
  { name: '07b-flight-15m', js: flight(15, -0.18) },
  { name: '08-walk', js: (i) => `NMS.land(${i}, 0, 'meadow')` },
  { name: '09-walk-turn', js: (i) => `NMS.land(${i}, 140, 'meadow')` },
  { name: '10-walk-ground', js: (i) => `NMS.land(${i}, 60, 'meadow'); NMS.lookPitch(-55)` },
];

await mkdir(OUT, { recursive: true });
const { server, port } = await startServer(0);
const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH || resolveSystemChromePath();
if (!executablePath) throw new Error('No system Chrome/Edge found; set PLAYWRIGHT_EXECUTABLE_PATH');
const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl', '--enable-webgpu'],
});
const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
const errors = [];
page.on('console', message => {
  if (/invalid shader|validation error|compilation failure/i.test(message.text()) && errors.length < 10) {
    errors.push(message.text().slice(0,600));
    console.error(errors.at(-1));
  }
});
page.on('pageerror', (error) => { errors.push(String(error)); console.error('PAGEERROR:', String(error).split('\n')[0]); });

const backend = option('renderer', '');
if (backend && !['webgl', 'webgpu'].includes(backend)) throw new Error('Invalid renderer: ' + backend);
const query = ['nohero=1', backend ? `renderer=${backend}&time=0&freeze=1` : '',
  flag('clouds') ? '' : 'weather=clear', option('query', '')].filter(Boolean).join('&');
await page.goto(`http://127.0.0.1:${port}/?${query}`);
await page.waitForFunction('window.NMS && window.NMS.booted', null, { timeout: 180000 });
const booted = await page.evaluate(() => NMS.stats().rendererBackend);
if (backend && booted !== (backend === 'webgl' ? 'webgl2' : backend)) throw new Error(`Requested ${backend}, booted ${booted}`);
if (backend) await page.evaluate(() => { NMS.setAdaptiveQualityLocked(true); NMS.resetAdaptiveQuality(); });
console.log('renderer', booted);
// The first frame can precede the final system placement by several
// ticks. A shot taken during that handoff can end up back in orbit.
await page.waitForFunction(() => NMS.startupGates().systemBuilt && NMS.frame() > 10, null, { timeout: 60000 });
if (!flag('hud')) {
  await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
}

// every flight shot hangs over the same inland meadow the walk shots stand on
await page.evaluate(`NMS.land(${PLANET}, 0, 'meadow')`);
await page.waitForTimeout(500);
// mid-afternoon light, frozen: relief reads through its shadows and every run matches
await page.evaluate(`NMS.setSunAltitude(${PLANET}, ${Number(option('sun', 38))}); NMS.setTimeFrozen(true)`);
const site = await page.evaluate(`(() => {
  const ref = NMS.referenceState();
  const len = Math.hypot(...ref.playerLocal);
  return {
    dir: ref.playerLocal.map((v) => v / len),
    terrainRadius: ref.terrainRadius,
    R: NMS.planets()[${PLANET}].R,
  };
})()`);

// --site forest: move every shot to closed woodland near the meadow, in the
// same daylight, and add shots from inside the trees with the ship hidden
if (option('site', 'meadow') === 'forest') {
  const prior = option('site-report', '');
  const forest = prior ? JSON.parse(await readFile(prior, 'utf8')).site : await page.evaluate(`(() => {
    const p = NMS._ff.planet;
    if (!p) return null;
    const base = ${JSON.stringify(site.dir)};
    const V = p.sunDirLocal.constructor;
    const up = new V(...base), e1 = new V(-up.z, 0, up.x).normalize(), e2 = new V().crossVectors(up, e1);
    const at = (x, y) => new V().copy(up).addScaledVector(e1, x / p.R).addScaledVector(e2, y / p.R).normalize();
    // forest climate is not yet a wood: ask the cover the trees are planted by
    const wooded = (d) => {
      const h = p.height(d, p.fullMaxFreq);
      return p.biomeAt(d, h) === 'forest'
        && p.woodlandCover(d, p.landT(h), p.landMoisture(d), p.fullMaxFreq) > 0.6 ? h : null;
    };
    for (let ring = 1; ring < 400; ring++) {
      for (let k = 0; k < 12; k++) {
        const a = k / 12 * Math.PI * 2 + ring * 0.7, r = ring * 1500;
        const x = Math.cos(a) * r, y = Math.sin(a) * r, d = at(x, y), h = wooded(d);
        if (h == null || d.dot(p.sunDirLocal) < 0.45) continue;
        if ([[400, 0], [-400, 0], [0, 400], [0, -400]].every(([ox, oy]) => wooded(at(x + ox, y + oy)) != null)) {
          return { dir: d.toArray(), terrainRadius: p.R + h, R: p.R };
        }
      }
    }
    return null;
  })()`);
  if (!forest) throw new Error('no sunlit woodland found near the landing site');
  Object.assign(site, forest);
  if (prior) site.terrainRadius = await page.evaluate(({ i, dir }) => {
    const p = NMS._planet(i);
    return p.R + p.height(new NMS._THREE.Vector3(...dir), p.fullMaxFreq);
  }, { i: PLANET, dir: site.dir });
  SCENES.push({ name: '11-forest-down-8km', js: flight(8000, -1.44) },
    { name: '12-forest-down-2km', js: flight(2000, -1.44) },
    { name: '13-forest-down-400m', js: flight(400, -1.44) },
    { name: '14-canopy-backlight', js: (i, s) => `(() => {
      NMS.shipVisible(false);
      ${flight(180, -.12)(i, s)};
      NMS.setLocalSunAltitude(${i}, 11);
      const p = NMS._planet(${i});
      return NMS.setContinuousAtmosphereAltitude(${i}, 0, {
        dir: ${JSON.stringify(s.dir)}, clearance: 180, pitch: -.12, forward: p.sunDirLocal.toArray()
      });
    })()` });
  SCENES.splice(SCENES.findIndex((scene) => scene.name === '08-walk'), 2,
    { name: '08-canopy-60m', js: flight(60, -0.3) },
    { name: '09-eye-level', js: (i, s) => 'NMS.shipVisible(false); ' + flight(2.2, 0)(i, s) },
    { name: '10-eye-level-up', js: flight(2.2, 0.35) });
}

// --site vista: the nearest dry, sunlit ground with a mountain a few kilometres
// off, every shot facing it. This is the view that judges far terrain.
if (option('site', 'meadow') === 'vista') {
  const vista = await page.evaluate(`(() => {
    const p = NMS._ff.planet;
    if (!p) return null;
    const V = p.sunDirLocal.constructor;
    const up = new V(...${JSON.stringify(site.dir)}), e1 = new V(-up.z, 0, up.x).normalize(), e2 = new V().crossVectors(up, e1);
    const at = (x, y) => new V().copy(up).addScaledVector(e1, x / p.R).addScaledVector(e2, y / p.R).normalize();
    const land = (d) => { const h = p.height(d, p.fullMaxFreq); return h > p.seaLevel + 4 ? h : null; };
    let best = null;
    for (let ring = 1; ring < 260 && !(best && best.rise > 900); ring++) {
      for (let k = 0; k < 10; k++) {
        const a = k / 10 * Math.PI * 2 + ring * 0.7, r = ring * 2500;
        const x = Math.cos(a) * r, y = Math.sin(a) * r, d = at(x, y), h = land(d);
        if (h == null || d.dot(p.sunDirLocal) < 0.5) continue;
        for (let j = 0; j < 8; j++) {
          const b = j / 8 * Math.PI * 2;
          const near = land(at(x + Math.cos(b) * 1500, y + Math.sin(b) * 1500));
          const peak = land(at(x + Math.cos(b) * 7000, y + Math.sin(b) * 7000));
          const mid = land(at(x + Math.cos(b) * 4000, y + Math.sin(b) * 4000));
          if (near == null || peak == null || mid == null || Math.abs(near - h) > 120) continue;
          const rise = Math.max(peak, mid) - h;
          if (rise > 450 && (!best || rise > best.rise)) {
            const target = at(x + Math.cos(b) * 7000, y + Math.sin(b) * 7000);
            best = { rise, dir: d.toArray(), forward: target.sub(d).normalize().toArray(), terrainRadius: p.R + h, R: p.R };
          }
        }
      }
    }
    return best;
  })()`);
  if (!vista) throw new Error('no mountain view found near the landing site');
  console.log('vista: mountain rises', Math.round(vista.rise), 'm');
  Object.assign(site, vista);
  SCENES.length = 0;
  SCENES.push({ name: 'V0-settle', js: flight(2000, -0.2) },
    { name: 'V1-eye', js: (i, s) => 'NMS.shipVisible(false); ' + flight(2.2, 0.04)(i, s) },
    { name: 'V2-60m', js: (i, s) => 'NMS.shipVisible(false); ' + flight(60, -0.04)(i, s) },
    { name: 'V3-400m', js: (i, s) => 'NMS.shipVisible(false); ' + flight(400, -0.12)(i, s) },
    { name: 'V4-2km', js: (i, s) => 'NMS.shipVisible(false); ' + flight(2000, -0.24)(i, s) },
    { name: 'V5-down-600m', js: (i, s) => 'NMS.shipVisible(false); ' + flight(600, -1.2)(i, s) });
}

const survey = option('site', '') === 'survey';
if (survey || option('site', 'meadow') === 'basin') {
  if (survey) {
    const prior = JSON.parse(await readFile(option('site-report', ''), 'utf8')).site;
    Object.assign(site, await page.evaluate(({ i, prior, sun }) => {
      const p = NMS._planet(i);
      const dir = new NMS._THREE.Vector3(...prior.dir).normalize();
      const terrainRadius = p.R + p.height(dir, p.fullMaxFreq);
      NMS.shipVisible(false);
      NMS.teleport(i, (terrainRadius + 3000) / p.R - 1, { dir: dir.toArray(), horizon: true,
        forward: prior.forward, pitch: -0.39 });
      NMS.setLocalSunAltitude(i, sun);
      return { dir: dir.toArray(), terrainRadius, R: p.R, forward: prior.forward };
    }, { i: PLANET, prior, sun: Number(option('sun', 38)) }));
  } else {
    if (PLANET !== 0) throw new Error('The basin fixture is on Rhea');
    Object.assign(site, await page.evaluate(() => {
      const p = NMS._planet(0);
      const dir = new NMS._THREE.Vector3(0.6990960995932617, -0.20012228739163196, 0.6864515377086932);
      NMS.shipVisible(false);
      return { dir: dir.toArray(), terrainRadius: p.R + p.height(dir, p.fullMaxFreq), R: p.R,
        forward: [-0.14605116675421165, -0.9791825085691958, -0.14096336971664064] };
    }));
  }
  SCENES.length = 0;
  for (const [name, altitude, pitch] of [
    ['B0-space-300km', 300000, -1.34], ['B1-orbit-120km', 120000, -1.37],
    ['B2-high-30km', 30000, -1.18], ['B3-high-10km', 10000, -0.88],
    ['B4-flight-3km', 3000, -0.39], ['B5-flight-500m', 500, -0.08], ['B6-eye', 2.2, 0.06],
  ]) SCENES.push({ name, js: flight(altitude, pitch) });
  SCENES.push({ name: 'B7-grazing-sun', js: (i, s) => `NMS.setLocalSunAltitude(${i},12);` + flight(1800, -0.24)(i, s) });
}

// --landing: land in the chosen site with the real L-key flow and record the
// downwash: mid-descent, from the ramp after touchdown, and the scar from above
if (flag('landing')) {
  const shoot = async (name) => {
    await page.screenshot({ path: `${OUT}/${name}.png` });
    console.log('ok', name);
  };
  await page.evaluate(flight(110, -0.55)(PLANET, site));
  try { await page.waitForFunction('window.NMS.idle()', null, { timeout: 90000 }); } catch {}
  await page.waitForTimeout(1500);
  await shoot('L1-before');
  await page.keyboard.press('KeyL');
  await page.waitForTimeout(1900);
  await shoot('L2-descent');
  await page.waitForTimeout(3200);
  await shoot('L3-touchdown');
  const pad = await page.evaluate(() => NMS.referenceState().shipLocal);
  if (pad) {
    const len = Math.hypot(...pad);
    const padSite = { ...site, dir: pad.map((v) => v / len) };
    await page.evaluate('NMS.shipVisible(false); ' + flight(60, -1.35)(PLANET, padSite));
    await page.waitForTimeout(3000);
    await shoot('L4-scar-above');
    const side = { ...padSite, dir: padSite.dir.map((v, i) => v + [0.7, -0.4, 0.3][i] * 55 / site.R) };
    await page.evaluate('NMS.shipVisible(false); ' + flight(6, -0.1)(PLANET, side));
    await page.waitForTimeout(3000);
    await shoot('L5-scar-side');
  }
  await browser.close();
  server.close();
  process.exit(errors.length ? 1 : 0);
}

const report = [];
if (flag('descent') && option('site', '') !== 'basin') throw new Error('--descent requires --site basin');
for (const scene of SCENES) {
  if (ONLY.length && !ONLY.some((part) => scene.name.includes(part))) continue;
  const ok = await page.evaluate(scene.js(PLANET, site));
  if (ok === false) { console.warn(`${scene.name}: scene unavailable`); continue; }
  const expected = scene.name.match(/(?:flight|forest-down|high)-(\d+)(km|m)$/);
  const target = expected ? Number(expected[1]) * (expected[2] === 'km' ? 1000 : 1) : null;
  if (target !== null && (!report.length || (scene.name === 'B4-flight-3km' && (flag('return') || flag('descent'))))) {
    // At cold boot the orbit update can land just after the teleport.
    // Retry once before settling, never during the measured route.
    const first = await page.evaluate(() => NMS.frame());
    await page.waitForFunction(f => NMS.frame() > f + 2, first, { timeout: 30000 });
    if (Math.abs(await page.evaluate(() => NMS.stats().alt) - target) > 100) {
      await page.evaluate(scene.js(PLANET, site));
    }
  }
  const settleStart = Date.now();
  let settled = true;
  try {
    const startFrame = await page.evaluate(() => NMS.frame());
    await page.waitForFunction(frame => NMS.frame() > frame + 1 && NMS.idle(), startFrame, { timeout: 90000 });
  } catch {
    settled = false;
    const pending = await page.evaluate(() => {
      const { terrainPending, waterPending, nearWater } = NMS.stats();
      return { terrainPending, waterPending, patch: nearWater?.pending, trees: NMS._ff?.pending() };
    });
    console.warn(`${scene.name}: settle timeout (continuing)`, pending);
  }
  const settleMs = Date.now() - settleStart;
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${OUT}/${scene.name}.png` });
  // A callback while the GPU queue is full does not present a new view.
  const before = await page.evaluate(() => {
    NMS.resetPerformanceStats();
    return NMS._internals.nodePipeline.world?.stats?.drawn;
  });
  await page.waitForTimeout(2000);
  const { stats, after, prefetched, residualSplits, pages } = await page.evaluate(index => {
    const { universe, nodePipeline } = NMS._internals;
    const totals = { terrain: 0, water: 0 };
    for (const body of universe.system.planets) {
      totals.terrain += body.lod?.sampleHits || 0;
      totals.water += body.waterLod?.sampleHits || 0;
    }
    const cache = NMS._planet(index).terrainMaterial?.userData.wgslWorld?.pages;
    const pages = cache && { resident: cache.entries.size, uploads: cache.uploads, pending: cache.queue.length,
      failed: !!cache.failed };
    return { pages, stats: NMS.stats(), after: nodePipeline.world?.stats?.drawn, prefetched: totals,
      residualSplits: NMS._planet(index).lod.reliefSplits };
  }, PLANET);
  const fps = stats.averageFps;
  if (target !== null && Math.abs(stats.alt - target) > 100) {
    throw Error(`Camera missed ${scene.name} at ${Math.round(stats.alt)} m`);
  }
  // Three's WebGPU render.calls is cumulative. Its triangle counter also
  // excludes native render bundles and indirect draws.
  const native = booted === 'webgpu';
  const draws = native ? Math.round((after - before) / Math.max(1, stats.performanceFrames)) : stats.calls;
  const tris = native ? null : stats.tris;
  const ridge = flag('ridge') ? await page.evaluate(ridgeProfile, PLANET) : undefined;
  report.push({ scene: scene.name, settled, settleMs, prefetched, pages, residualSplits, ridge, fps, p95Ms: stats.p95FrameMs, draws, tris,
    chunks: stats.chunks, alt: Math.round(stats.alt) });
  const geometry = native ? `worldDraws=${draws}` : `draws=${draws} tris=${(tris / 1e6).toFixed(2)}M`;
  console.log(`ok ${scene.name}  fps=${fps} ${geometry} chunks=${stats.chunks} alt=${Math.round(stats.alt)}`);
  if (flag('canopy-dive') && scene.name === '12-forest-down-2km') {
    await page.evaluate(() => { NMS.shipVisible(false); NMS.lodReset(); });
    const motion = [];
    for (let start = 0; start < 240; start += 30) {
      motion.push(...await page.evaluate(async ({ start, dir, index }) => {
        const rows = [], pacer = NMS._internals.nodePipeline.framePacer;
        const stamp = () => pacer?.submitted ?? NMS.frame();
        for (let i = start + 1; i <= start + 30; i++) {
          const t = Math.sin(i * Math.PI / 240) ** 2;
          const clearance = 2000 - 1880 * t;
          const before = stamp();
          if (!NMS.setContinuousAtmosphereAltitude(index, 0, { dir, clearance, pitch: -1.44 + .98 * t })) {
            throw Error('Canopy dive unavailable');
          }
          const first = performance.now();
          do {
            await new Promise(requestAnimationFrame);
            if (performance.now() - first > 30000) throw Error('Stalled canopy dive');
          } while (stamp() === before);
          rows.push({ i, clearance, submitted: stamp(), pending: NMS._planet(index).lod.pendingBuilds });
        }
        await new Promise(requestAnimationFrame);
        return rows;
      }, { start, dir: site.dir, index: PLANET }));
      await page.screenshot({ path: `${OUT}/canopy-${start + 30}.png` });
    }
    const lod = await page.evaluate(() => NMS.lod());
    await writeFile(`${OUT}/canopy.json`, JSON.stringify({ motion, lod }, null, 2));
    console.log('canopy dive', motion.length, lod);
  }
  if (flag('descent') && scene.name === 'B4-flight-3km') {
    const descent = await page.evaluate(async (s) => {
      const { Vector3 } = NMS._THREE;
      const start = new Vector3(...s.dir);
      const right = new Vector3(...s.forward).cross(start).normalize();
      const pose = t => NMS.setContinuousAtmosphereAltitude(0, 0, {
        dir: start.clone().addScaledVector(right, 2000*t/s.R).normalize().toArray(),
        forward: s.forward, clearance: 3000-2520*t, pitch: -0.39+0.31*t,
      });
      const frame = () => new Promise(requestAnimationFrame);
      const trials = [];
      NMS.setBuildBudget(0);
      for (let trial = 0; trial < 2; trial++) {
        if (!pose(0)) throw new Error('Basin flight unavailable');
        await new Promise(resolve => setTimeout(resolve, trial ? 5000 : 1500));
        NMS.resetPerformanceStats();
        const t0 = await frame();
        let last = t0, maxRaf = 0, peak = 0, frames = 0;
        do {
          const now = await frame();
          maxRaf = Math.max(maxRaf, now-last);
          pose(Math.min(1, (now-t0)/13000));
          last = now;
          if (++frames%15 === 0) peak = Math.max(peak, NMS.stats().terrainPending);
        } while (last-t0 < 13000);
        const { averageFps, p95FrameMs, maximumFrameMs, performanceFrames, longFrames, terrainPending } = NMS.stats();
        let stable = 0;
        while (stable < 6 && performance.now()-last < 15000) {
          await frame();
          stable = NMS.stats().terrainPending ? 0 : stable+1;
        }
        trials.push({ averageFps, p95FrameMs, maximumFrameMs, performanceFrames, longFrames, maxRaf, peak,
          terrainPending, drainMs: stable === 6 ? Math.round(performance.now()-last) : null });
      }
      return trials;
    }, site);
    console.log('basin descent', descent);
    await writeFile(`${OUT}/descent.json`, JSON.stringify(descent, null, 2));
  }
  if (flag('return') && scene.name === 'B4-flight-3km') {
    if (Math.abs(stats.alt - 3000) > 100) throw Error('Basin return must start at 3 km clearance');
    const profile = flag('profile');
    const cpu = flag('profile-cpu') && !profile;
    const pops = flag('lod-pops');
    if ((pops || flag('view-waits')) && !native) throw new Error('Flight probes require WebGPU submissions');
    if (pops && (profile || cpu || flag('view-waits'))) throw new Error('Run --lod-pops separately from profiling');
    // These optional markers include queue idle and nested phases. Keep
    // them out of the default cadence benchmark and report separately.
    const timings = profile ? page.evaluate(measurePasses, 26000)
      .catch(error => ({ unavailable: String(error) })) : null;
    if (flag('view-waits')) await page.evaluate(installSurfaceWaitProbe);
    if (pops) await page.evaluate(installSurfacePopProbe);
    const pass = await page.evaluate(async ({ s, profile, cpu }) => {
      const { Vector3 } = NMS._THREE;
      const start = new Vector3(...s.dir);
      const side = new Vector3(...s.forward).cross(start).normalize();
      const frame = () => new Promise(requestAnimationFrame);
      NMS.setBuildBudget(0);
      NMS.lodReset();
      NMS.resetPerformanceStats();
      const t0 = await frame();
      const stats = () => {
        const { sampleHits, sampleReuses, sampleMisses } = NMS._planet(0).lod;
        return [sampleHits, sampleReuses, sampleMisses];
      };
      const initial = stats();
      const pacer = NMS._internals.nodePipeline.framePacer;
      const submitted = pacer?.submitted, completed = pacer?.completed;
      // Measure scene cadence too. A RAF may advance the scripted flight
      // while the renderer waits on two outstanding GPU submissions.
      const submit = pacer?.submittedFrame;
      const draws = [], stages = new Map();
      const startPending = NMS._planet(0).lod.pendingBuilds;
      const record = (key, ms) => {
        if (!stages.has(key)) stages.set(key, []);
        stages.get(key).push(ms);
      };
      const undo = [], workers = [], frames = [];
      // The completed fence average lags this frame. It includes queue wait.
      let counters = {}, received = 0, lastDeferred = pacer?.deferred;
      const tree = NMS._planet(0).lod;
      if (cpu) {
        const pipeline = NMS._internals.nodePipeline;
        const old = tree.gridProfile;
        tree.gridProfile = workers;
        undo.push(() => { tree.gridProfile = old; });
        // CPU wall times nest. They include driver waits and must not
        // be added to GPU marker values or to their parent measurement.
        const watch = (owner, key) => {
          const original = owner?.[key];
          if (!original) return;
          owner[key] = function (...args) {
            const start = performance.now();
            try { return original.apply(this, args); }
            finally {
              const ms = performance.now() - start;
              counters[key] = (counters[key] || 0) + ms;
              counters[key+'Count'] = (counters[key+'Count'] || 0) + 1;
              record(key, ms);
            }
          };
          undo.push(() => { owner[key] = original; });
        };
        // Time from handing control to the pacer to the next simulation.
        // Includes RAF alignment, other browser tasks and any GPU wait.
        const schedule = pacer?.schedule;
        if (schedule) {
          pacer.schedule = function (callback, idleWork) {
            const start = performance.now();
            const full = this.pending >= 2;
            return schedule.call(this, ts => {
              const key = full ? 'fullQueueWait' : 'refreshWait';
              counters[key] = (counters[key] || 0) + performance.now() - start;
              callback(ts);
            }, idleWork);
          };
          undo.push(() => { pacer.schedule = schedule; });
        }
        watch(pipeline, 'submitFrame');
        watch(pipeline.world?.shadow, 'drawCascades');
        // Compare first uploads at equal visible work. Count bytes handed to
        // writeBuffer, separately from GPU timings and shadow-only geometry.
        const world = pipeline.world;
        if (world?.streamBuffers) {
          const original = world.gpuBuffer;
          world.gpuBuffer = function (source, usage, bindings, slot) {
            const before = this.uploadBytes;
            const result = original.call(this, source, usage, bindings, slot);
            const bytes = this.uploadBytes - before;
            if (bytes && this.streamBuffers.owners.has(source)) {
              counters.gridBytes = (counters.gridBytes || 0) + bytes;
              counters.gridWrites = (counters.gridWrites || 0) + 1;
              if (source.stride === 19) {
                counters.landVertices = (counters.landVertices || 0) + source.count;
              }
            }
            return result;
          };
          undo.push(() => { world.gpuBuffer = original; });
        }
        const device = pipeline.renderer?.backend?.device;
        watch(device?.queue, 'submit');
        watch(device, 'createBuffer');
        watch(device, 'createRenderBundleEncoder');
      }
      if (submit) pacer.submittedFrame = function () {
        draws.push(performance.now());
        window.surfaceWaitProbe?.capture(draws.at(-1)-t0);
        window.surfacePopProbe?.capture(draws.at(-1)-t0);
        if (profile || cpu) {
          const build = NMS.sceneBuildState();
          if (cpu) {
            const now = draws.at(-1);
            frames.push({ ...counters, time: now-t0, gap: now-(draws.at(-2) ?? t0),
              pending: tree.pendingBuilds, received: workers.length-received,
              deferred: pacer.deferred-lastDeferred, meanFenceMs: pacer.completionMs,
              streaming: build.spentMs, ...Object.fromEntries(build.records.map(r => [r.name,r.elapsedMs])) });
            lastDeferred = pacer.deferred;
            received = workers.length;
            counters = {};
          }
          record('streaming', build.spentMs);
          for (const { name, elapsedMs } of build.records) record(name, elapsedMs);
        }
        return submit.call(this);
      };
      const samples = [];
      let peak = 0, last = t0, maxRaf = 0, rafOver50 = 0;
      try {
        do {
          const now = await frame();
          maxRaf = Math.max(maxRaf, now-last);
          if (now-last > 50) rafOver50++;
          const t = Math.min(1,(now-t0)/26000);
          const lateral = 18000*Math.sin(Math.PI*t)**2;
          const dir = start.clone().addScaledVector(side,lateral/s.R).normalize();
          const clearance = 480+2520*Math.abs(2*t-1)**6;
          const pose = NMS.setContinuousAtmosphereAltitude(0,0,{dir:dir.toArray(),
            forward:s.forward,clearance,pitch:-.08-.31*(clearance-480)/2520});
          if (!pose) throw new Error('Basin return unavailable');
          const lod = NMS._planet(0).lod;
          peak = Math.max(peak,lod.pendingBuilds);
          samples.push([now-t0,lateral,pose.altitude,lod.pendingBuilds,lod.reliefSplits]);
          last = now;
        } while (last-t0<26000);
      } finally {
        if (submit) pacer.submittedFrame = submit;
        for (const restore of undo) restore();
      }
      for (const job of workers) {
        record('gridDelivery', job.elapsed);
        record('gridCompute', job.compute);
        record('gridOutsideWorker', Math.max(0, job.elapsed-job.compute));
      }
      const gridProfile = cpu ? { returned: workers.length, stale: workers.filter(job => !job.accepted).length,
        reused: workers.filter(job => job.reused).length, sharedEdges: workers.reduce((n,job) => n+job.edges,0) } : undefined;
      const uploadProfile = cpu ? Object.fromEntries(['gridBytes','gridWrites','landVertices'].map(name => {
        const values = frames.map(row => row[name] || 0).sort((a,b) => a-b);
        return [name, { total: values.reduce((a,b) => a+b, 0), p95: values[Math.ceil(values.length*.95)-1],
          max: values.at(-1) }];
      })) : undefined;
      const cpuMs = Object.fromEntries([...stages].map(([name, values]) => {
        values.sort((a,b) => a-b);
        return [name, { samples: values.length, median: values[values.length >> 1],
          p95: values[Math.ceil(values.length*.95)-1], max: values.at(-1) }];
      }));
      const gaps = draws.slice(1).map((t,i) => t - draws[i]).sort((a,b) => a-b);
      const submissionGaps = gaps.length ? {
        p95Ms: gaps[Math.ceil(gaps.length*0.95)-1],
        p99Ms: gaps[Math.ceil(gaps.length*0.99)-1],
        maxMs: gaps.at(-1), over50: gaps.filter(dt => dt > 50).length,
      } : null;
      const fullRouteSubmitted = pacer ? pacer.submitted - submitted : null;
      const fullRouteCompleted = pacer ? pacer.completed - completed : null;
      const fullRouteGpuFps = pacer ? fullRouteCompleted * 1000 / (last-t0) : null;
      const waits = window.surfaceWaitProbe?.finish(performance.now()-t0);
      const { averageFps, p95FrameMs, maximumFrameMs, longFrames } = NMS.stats();
      let stable = 0;
      while (stable<6 && performance.now()-last<15000) {
        await frame();
        stable = NMS.stats().terrainPending ? 0 : stable+1;
      }
      const [prefetched, reused, synchronous] = stats().map((n, i) => n-initial[i]);
      // Engine stats cover a rolling window. Keep the full 26 s cadence
      // separate so a fast final ascent cannot hide a slow low pass.
      const intervals = samples.map((row,i) => row[0] - (samples[i-1]?.[0] ?? 0)).sort((a,b) => a-b);
      const fullRouteRafHz = samples.length * 1000 / (last-t0);
      const fullRouteP95Ms = intervals[Math.ceil(intervals.length*.95)-1];
      return { startPending, frames: cpu ? frames : undefined, cpuMs, gridProfile, uploadProfile, averageFps,p95FrameMs,maximumFrameMs,longFrames,peak,fullRouteRafHz,fullRouteP95Ms,
        fullRouteSubmitted,fullRouteCompleted,fullRouteGpuFps,submissionGaps,maxRaf,rafOver50,prefetched,reused,synchronous,waits,
        drainMs: stable===6 ? Math.round(performance.now()-last) : null, lod:NMS.lod(), samples };
    }, { s: site, profile, cpu });
    pass.startSettled = settled;
    if (pops) {
      const { strip, ...diagnostic } = await page.evaluate(() => window.surfacePopProbe.finish());
      await writeFile(`${OUT}/pop-worst.png`, Buffer.from(strip.split(',')[1], 'base64'));
      await writeFile(`${OUT}/pops.json`, JSON.stringify(diagnostic, null, 2));
      console.log('terrain-only pairs', diagnostic.totals, 'worst', diagnostic.worstPair);
      continue; // readbacks perturb submission timing
    }
    if (pass.waits) {
      if (!pass.waits.rows.length) throw new Error('--view-waits requires frame submissions');
      await writeFile(`${OUT}/view-waits.json`, JSON.stringify(pass.waits.rows));
      pass.waits = pass.waits.totals;
    }
    if (timings) pass.gpuMarkersMs = await timings;
    await writeFile(`${OUT}/return.json`,JSON.stringify(pass));
    console.log('basin return', { ...pass, samples:pass.samples.length });
  }
}

await writeFile(`${OUT}/report.json`, JSON.stringify({ query, planet: PLANET, width: WIDTH, height: HEIGHT, site, report, errors }, null, 2));
await browser.close();
server.close();
console.log(`saved to ${OUT}`);
if (errors.length) process.exitCode = 1;
