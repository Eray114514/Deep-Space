// Same-camera A/B/B/A. Pin the already-streamed surface and switch the sun
// between its native single map and the depth array on the same renderer.
import { writeFile } from 'node:fs/promises';
import { startServer } from '../../tools/server.js';
import { launchWebGPUHardwareBrowser } from '../../tools/browser.js';

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser({
  args: ['--disable-gpu-vsync', '--disable-frame-rate-limit'],
});
const results = {};
const errors = [];
const lowSunOnly = process.argv.includes('--low-sun');
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (/GPUValidationError|Error while parsing WGSL/.test(m.text())) errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${port}/?renderer=webgpu&quality=ultra&freeze=1&time=0&nohero=1&nolock=1`);
  await page.waitForFunction(() => window.NMS?.booted, null, { timeout: 240000 });
  await page.evaluate(() => { NMS.setAdaptiveQualityLocked(true); NMS.resetAdaptiveQuality(); });
  for (const pose of lowSunOnly ? ['meadow-low-sun'] : ['meadow','forest-sunset']) {
    await page.evaluate(name => {
      NMS.setBuildBudget(50);
      if (name === 'meadow-low-sun') {
        NMS.setTime(0); NMS.land(0,0,'meadow'); NMS.setLocalSunAltitude(0,7,{azimuthHint:[1,0,0]});
      } else if (name === 'meadow') { NMS.land(0,0,'meadow'); NMS.setSunAltitude(0,38); }
      else NMS.land(2,0,'sunset');
    },pose);
    await page.waitForTimeout(5000);
    // Ocean work elsewhere in the system may remain queued. This measurement
    // pins the exact same populated geometry for all four samples.
    await page.waitForFunction(() => !NMS.stats().terrainPending, null, { timeout: 45000 })
      .catch(error => { if (error.name !== 'TimeoutError') throw error; });
    if (await page.evaluate(() => NMS.stats().terrainChunks < 300)) throw Error('Ground geometry is incomplete');
    await page.evaluate(() => NMS.setBuildBudget(0));
    results[pose] = await page.evaluate(async () => {
      const world = NMS._pipeline.world, light = world.shadow.light.shadow;
      const config = light.cascades;
      const { flushChunkQueue, pendingChunks } = await import('/src/quadtree.js');
      const activeLods = Array.from(NMS._internals.universe.planets()).flatMap(p => [p.lod,p.waterLod]).filter(Boolean);
      const updates = activeLods.map(lod => lod.update);
      activeLods.forEach(lod => { lod.update = () => {}; });
      const rows = [];
      try {
        const deadline = performance.now() + 90000;
        while (pendingChunks() && performance.now() < deadline) {
          flushChunkQueue(30);
          await new Promise(requestAnimationFrame);
        }
        if (pendingChunks()) throw Error('Frozen scene still has unbuilt chunks');
        for (const on of [false,true,true,false]) {
          light.cascades = on ? config : null;
          await new Promise(resolve => setTimeout(resolve,2200));
          if (Boolean(world.shadow.count) !== on) throw Error('Sun did not switch mode');
          const intervals = [];
          NMS.resetPerformanceStats();
          let previous = await new Promise(requestAnimationFrame);
          const start = previous;
          while (previous - start < 5500) {
            const now = await new Promise(requestAnimationFrame);
            intervals.push(now - previous);
            previous = now;
          }
          intervals.sort((a,b) => a-b);
          const stats = NMS.stats();
          rows.push({ cascades: world.shadow.count, fps: stats.averageFps,
            raf: intervals.length * 1000 / (previous-start), p50: intervals[intervals.length >> 1],
            p95: intervals[Math.floor(intervals.length*.95)], chunks: stats.terrainChunks, water: stats.waterChunks,
            position: NMS._internals.nav.pos.toArray(), facing: NMS._internals.camera.quaternion.toArray() });
        }
      } finally {
        light.cascades = config;
        activeLods.forEach((lod,i) => { lod.update = updates[i]; });
      }
      if (rows.some(row => row.chunks !== rows[0].chunks || row.water !== rows[0].water)) {
        throw Error('LOD changed between paired samples: ' + JSON.stringify(rows));
      }
      return rows;
    });
    if (lowSunOnly && results[pose].filter(r=>r.cascades).some(r=>r.cascades !== 5)) {
      throw Error('Low-sun benchmark requires four object layers and the far terrain layer');
    }
    console.log(pose, results[pose].map(v=>({layers:v.cascades,fps:v.fps,p95:v.p95,chunks:v.chunks})));
  }
  const file = lowSunOnly ? 'paired-low-sun.json' : 'paired.json';
  await writeFile(new URL(file,import.meta.url), JSON.stringify({ results,errors },null,2));
  if (errors.length) throw Error(errors.join('\n'));
} finally {
  await browser.close();
  server.close();
}
