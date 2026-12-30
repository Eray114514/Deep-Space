// Cold disk, direct near arrival, repeated traversal and disposal. A pipeline
// that is merely requested does not count as a draw. No synchronous readback.
// node tools/giant-streamtest.js [--profile] [--auto --fsr quality] [--out path]
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startServer } from './server.js';
import { resolveSystemChromePath } from './browser.js';
import assert from 'node:assert/strict';

const args = process.argv.slice(2);
const opt = (key, fallback) => args.includes('--' + key) ? args[args.indexOf('--' + key) + 1] : fallback;
const out = opt('out', 'test-results/giant-stream');
const renderer = opt('renderer', 'webgpu');
const fsr = opt('fsr', 'native');
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || resolveSystemChromePath(), headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgpu'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => {
  if (/GPUValidationError|validation error|invalid shader|compilation failure|Error while parsing WGSL|WebGLProgram: Shader Error|INVALID_OPERATION|giant preparation failed/i.test(m.text())) errors.push(m.text().slice(0, 500));
});
try {
  // Not freeze=1: that would hold up the opening itself
  const params = new URLSearchParams({ nohero: '1', shaderchecks: '1',
    quality: args.includes('--auto') ? 'auto' : 'ultra', fsr, renderer, time: '0' });
  await page.goto('http://127.0.0.1:' + port + '/?' + params);
  await page.waitForFunction('window.NMS && NMS.booted && NMS.startupGates().systemBuilt && NMS.startupGates().loadingCleared && NMS.frame()>10', null, { timeout: 180000 });
  const result = await page.evaluate(async ({ profile, automatic }) => {
    const { universe: u, nav, nodePipeline: pipe, renderer } = NMS._internals;
    const w = pipe.world, pacer = pipe.framePacer;
    const tick = () => new Promise(resolve => requestAnimationFrame(resolve));
    const count = () => pacer?.completed ?? NMS.frame();
    NMS.setAdaptiveQualityLocked(!automatic);
    NMS.resetAdaptiveQuality();
    const ids = new Set(), textures = new Set(), rows = [];
    const tasks = [];
    const mark = performance.now();
    const observer = profile && PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')
      ? new PerformanceObserver(list => {
        for (const entry of list.getEntries()) for (const script of entry.scripts) {
          if (script.startTime >= mark && script.duration > 30) tasks.push([rows.length, Math.round(script.startTime - mark),
            'frame', Math.round(script.duration), script.sourceFunctionName, script.sourceURL.split('/').pop(),
            script.invoker]);
        }
      }) : null;
    observer?.observe({ type: 'long-animation-frame' });
    if (profile) {
      for (const [owner, key] of [[Object.getPrototypeOf(u.system), '_constructBody'],
        [Object.getPrototypeOf(u.system), 'stageNextWeather'], [w, 'prewarm'],
        [pipe, 'prepare'], [pipe, 'submitFrame'], [renderer, 'compileAsync']]) {
        if (!owner?.[key]) continue;
        const run = owner[key];
        owner[key] = function(...args) {
          const begin = performance.now();
          const result = run.apply(this, args);
          const elapsed = performance.now() - begin;
          if (elapsed > 9 || key === '_constructBody') tasks.push([rows.length, Math.round(begin - mark),
            key, Math.round(elapsed), args[0]?.bodyId || '', result?.type, result?.cloudAtlasWidth,
            !!result?.cloudSpeciesTex, !!result?.weatherField?.synoptic, !!result?.drainage]);
          return result;
        };
      }
    }
    let body, seen = false, missed = 0, hits = 0, ready = 0, start, buildMs, full = 0;
    let cloudDraws = 0, cloudPreview = 0;
    const pipeline = w?.pipeline;
    if (w) w.pipeline = function(material, ...rest) {
      const result = pipeline.call(this, material, ...rest);
      const [state, kind] = rest;
      const warming = rest[10];
      if (!warming && kind !== 'shadow' && body &&
          (material === body.terrainMaterial || material === body.volume?.material)) {
        if (result) {
          if (!seen) ready = performance.now() - start;
          let production = false;
          for (const variant of state.pipelines.values()) production ||= variant.pipeline === result;
          if (!full && production) full = performance.now() - start;
          if (material === body.volume?.material) {
            if (production) cloudDraws++;
            else cloudPreview++;
          }
          seen = true;
          hits++;
        } else missed++;
      }
      return result;
    };
    function visit(id, bodyId) {
      const star = u.starById(id);
      if (u.system.star.id !== id) {
        nav.pos.copy(star.pos);
        u.setSystem(star, true, { fadeInPlanets: false });
      }
      const t = performance.now();
      body = u.system.buildBody(bodyId);
      buildMs = performance.now() - t;
      if (!body?.isGasGiant) throw Error('Missing fixture ' + id + '/' + bodyId);
    }
    async function sample(name, height, ms) {
      const index = u.system.planets.indexOf(body);
      if (index < 0 || !NMS.teleport(index, height)) throw Error('No target');
      missed = hits = ready = full = cloudDraws = cloudPreview = 0;
      seen = false;
      start = performance.now();
      const gaps = [];
      let prev = await tick(), first = count(), last = first, peak = 0, live = 0;
      // Keep the last flight leg open until the final satellite is
      // published. A fast frame with a permanently hidden body must fail.
      const building = () => !u.system.built || u.system.planets.some(p => p.weatherDeadline || !p.group.visible)
        || NMS.stats().worldPublication?.state === 'pending';
      while (performance.now() - start < ms || gaps.length < 6 || (name === 'leave' && building())) {
        const t = await tick(), now = count();
        if (performance.now() - start > 30000) throw Error('Stalled ' + name + ' ' + JSON.stringify({
          system: u.system.star.id, built: u.system.built, frames: gaps.length,
          unpublished: u.system.planets.filter(p => p.weatherDeadline || !p.group.visible).map(p => p.bodyId),
          publication: NMS.stats().worldPublication, pending: NMS.startupGates().pendingChunks,
        }));
        if (last !== now) {
          if (last !== first) gaps.push(t - prev);
          last = now;
          prev = t;
          peak = Math.max(peak, w?.uploadBytes || 0);
        }
      }
      const elapsed = performance.now() - start;
      const geometry = new Set(), materials = new Set();
      for (const p of u.system.planets) if (p.isGasGiant) {
        if (p.volume) live++;
        for (const mesh of [p.mesh, p.haze, p.volume]) if (mesh) {
          geometry.add(mesh.geometry);
          ids.add(mesh.geometry.id);
          materials.add(mesh.material);
        }
      }
      let bytes = 0;
      for (const g of geometry) bytes += g.attributes.position.array.byteLength + g.index.array.byteLength;
      for (const m of materials) for (const key of ['uPattern', 'uCloud']) {
        const texture = m.uniforms[key]?.value;
        if (texture) textures.add(texture.id);
      }
      gaps.sort((a, b) => a - b);
      const q = f => +gaps[Math.floor(f * (gaps.length - 1))].toFixed(2);
      rows.push({ name, height, id: u.system.star.id, body: body.bodyId, buildMs, ready, full, hits, missed, cloudDraws, cloudPreview, live, bytes,
        built: u.system.built, scale: NMS.stats().fsrScale, bodies: u.system.planets.length, pending: NMS.startupGates().pendingChunks,
        geometries: ids.size, textures: textures.size, peak, fps: (last - first) * 1000 / elapsed,
        p50: q(.5), p95: q(.95), p99: q(.99), max: q(1), over50: gaps.filter(g => g > 50).length });
      if (name === 'leave') for (const p of u.system.planets) {
        if (!p.deferRoots) continue;
        if (p.lod?.roots?.some(r => !r.mesh) || p.waterLod?.roots?.some(r => !r.mesh)) {
          throw Error('Published incomplete surface ' + p.bodyId);
        }
        if (p.cloudShadowTex && !p.cloudShadowTex.image.data.some(Boolean)) throw Error('Empty forecast ' + p.bodyId);
      }
      buildMs = 0;
    }
    try {
      visit('MW-0002', 'planet-7');
      await sample('orbit', 4.2, 2400);
      await sample('cold', -.14, 2500);
      for (let i = 0; i < 3; i++) {
        const home = i % 2 === 0;
        visit(home ? 'MW-0001' : 'MW-0002', home ? 'planet-3' : 'planet-7');
        await sample('switch', 2.4, 1350);
        await sample('disk', 1.5, 1350);
        await sample('near', .46, 1350);
        await sample('approach', .31, 1350);
        await sample('skim', .02, 1700);
        await sample('deep', -.4, 1500);
        await sample('leave', 4.2, 1700);
      }
    } finally {
      observer?.disconnect();
      if (w) w.pipeline = pipeline;
    }
    return { actual: NMS.stats().rendererBackend, fsr: pipe.fsrEnabled, rows, tasks };
  }, { profile: args.includes('--profile'), automatic: args.includes('--auto') });
  await writeFile(out + '/report.json', JSON.stringify({ ...result, parameters: Object.fromEntries(params), errors }, null, 2));
  console.table(result.rows.map(({ name, buildMs, ready, hits, missed, live, geometries, textures, p95, max }) =>
    ({ name, build: Math.round(buildMs), ready: Math.round(ready), hits, missed, live, geometries, textures, p95, max })));
  assert.equal(result.actual, renderer === 'webgl' ? 'webgl2' : renderer);
  assert.deepEqual(errors, []);
  for (const row of result.rows) {
    assert.ok(row.live <= 1 && row.geometries <= 2 && row.textures <= 2, JSON.stringify(row));
    if (row.name === 'leave') {
      assert.equal(row.live, 0);
      assert.ok(row.built);
    }
    const inRange = row.name !== 'orbit' && row.name !== 'leave';
    // The volume is asked for from 2.6 radii up, and takes over from the disk below 0.38
    const drawn = inRange && row.height < .38;
    assert.ok(row.live === (inRange ? 1 : 0) || row.name === 'switch', JSON.stringify(row));
    if (renderer === 'webgpu') {
      assert.equal(row.missed, 0, JSON.stringify(row));
      if (drawn) assert.ok(row.cloudDraws > 0, JSON.stringify(row));
      assert.ok(row.hits > 0 && row.full > 0, JSON.stringify(row));
    }
  }
} finally {
  await browser.close();
  server.close();
}
