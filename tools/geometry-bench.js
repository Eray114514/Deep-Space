// Serial native WebGPU profiles for the same production cameras, with
// timestamp readbacks outside the throughput window. Use VG_RUN=0,base,1,
// pages,shipping,auto,slow or a comma-separated subset. WARM=1 revisits
// baseline and shipping builds. BUILD_TRACE=1 profiles the approach with
// normal and screenshot terrain budgets. PROFILE=gate adds CPU sampling.
import { mkdir, writeFile } from 'node:fs/promises';
import { startServer } from './server.js';
import { requireGeometryBake } from './geometry-bake-check.js';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { pageInstrumentation, installSections, samplePage, countPage, profileCpu } from './perf-webgpu-bench.js';
import { TITLE_HOURS } from '../src/station/arrival.js';

const out = process.env.SHOT_OUT || 'test-results/geometry-bench';
const sample = Number(process.env.SAMPLE || 3200);
const trials = {
  '0': 'vg=0&vgpages=0',
  base: 'vgpages=0',
  shipping: '',
  '1': 'vg=1&vgpages=0',
  pages: 'vgpages=1',
  auto: 'vgpages=1&fsr=quality',
  slow: 'vgpages=1',
};
const cameras = {
  hero: [undefined,undefined,undefined, TITLE_HOURS],
  shell: [[300000,277500,-298750],[0,-1800,0],-.735,TITLE_HOURS],
  blend: [[214800,198690,-213905],[0,-1800,0],-.735,TITLE_HOURS],
  zoom: [[190006,176064,-189033],[0,-1800,0],-.735,TITLE_HOURS, null, 3],
  gate: [[0,10,581],[0,-40,-25],.04,1.55,'A01'],
  truss: [[209,147,69],[138,103,7],-.07,1.51,'A01'],
  deck: [[-16,9,38],[-7,5,0],0,.25,'A01'],
};

function memoryProbe() {
  if (!globalThis.GPUBuffer) return;
  // Resource size estimate, not the driver's actual resident working set.
  // Excludes alignment, swapchain, private driver allocations and the DOM.
  performance.setResourceTimingBufferSize(10000);
  const bytes = window.geometryMemory = { total: 0, peak: 0, buffers: 0, textures: 0 };
  const tracked = new WeakMap();
  const track = (proto, method, kind, measure) => {
    const make = GPUDevice.prototype[method];
    GPUDevice.prototype[method] = function(desc) {
      const o = make.call(this, desc);
      const n = measure(o);
      tracked.set(o, n);
      bytes[kind] += n;
      bytes.total += n;
      bytes.peak = Math.max(bytes.total, bytes.peak);
      return o;
    };
    const drop = proto.destroy;
    proto.destroy = function() {
      const n = tracked.get(this) || 0;
      tracked.delete(this);
      bytes[kind] -= n;
      bytes.total -= n;
      return drop.call(this);
    };
  };
  track(GPUBuffer.prototype, 'createBuffer', 'buffers', b => b.size);
  track(GPUTexture.prototype, 'createTexture', 'textures', t => {
    const components = t.format.match(/^(rgba|bgra|rg|r)(8|16|32)/);
    const stride = components ? components[1].length * +components[2] / 8 : 4;
    let size = 0;
    for (let k = 0; k < t.mipLevelCount; k++) size += Math.max(1,t.width >> k) * Math.max(1,t.height >> k)
      * Math.max(1,t.depthOrArrayLayers >> (t.dimension === '3d' ? k : 0));
    return size * stride * t.sampleCount;
  });
}

async function setup([eye, aim, roll, time, bay, zoom = 1]) {
  const { camera, universe, nav } = NMS._internals;
  const port = universe.system.homePort;
  await port.ready;
  NMS.setTime(time);
  if (!NMS.stationView(eye, aim, roll, bay)) throw new Error('Station not built');
  NMS.shipVisible(false);
  camera.zoom = zoom;
  camera.updateProjectionMatrix();
  if (!eye) {
    const { StationArrival } = await import('/src/station/arrival.js');
    // Hold on the menu without signalling that a trip has started.
    const shot = new StationArrival(port,null,true);
    shot.pose(nav, innerWidth/innerHeight);
    universe.updateRelative(nav.pos);
  }
  port.aperture = bay ? 1 : 0;
}

// The camera tools use a large terrain build grant for offline captures.
// Repeat the same dolly with the actual game budget, swapping order so cache
// warmup cannot be mistaken for improvement. Keep it outside timing windows.
async function traceApproach(page) {
  const traces = [];
  for (const budget of [25,0,0,25]) {
    await page.evaluate(() => NMS.setBuildBudget(25));
    await page.evaluate(setup, cameras.zoom);
    await page.waitForTimeout(3300);
    await page.evaluate(value => {
      NMS.setBuildBudget(value);
      window.__bench.terrain = [];
    },budget);
    await page.evaluate(setup,cameras.gate);
    await page.waitForTimeout(5900);
    const rows = await page.evaluate(() => {
      const out = window.__bench.terrain;
      window.__bench.terrain = null;
      return out;
    });
    const slow = rows.filter(r => r[1]>20);
    const peak = Math.max(...rows.map(r => r[2]));
    console.log('Terrain budget',budget||'normal','frames',rows.length,'CPU >20 ms',slow.length,
      'during builds',slow.filter(r => r[2]>15).length,'peak build',peak.toFixed(2));
    traces.push({budget,rows});
  }
  return traces;
}

async function run(url, key, page, warm, errors) {
  errors.length = 0;
  if (!warm) {
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => {
      if (m.type() === 'error' || /invalid shader|validation error|compilation failure/i.test(m.text())) {
        errors.push(m.text().slice(0,400));
      }
    });
    await page.addInitScript(pageInstrumentation);
    await page.addInitScript(memoryProbe);
  }
  const settings = key === 'auto' ? '' : '&quality=ultra&fsr=native';
  const name = key + (warm ? '-warm' : '');
  const target = url + '/?renderer=webgpu&nohero=1&scene=station&time=0&freeze=1&buildms=25&nolock=1&'
    + trials[key] + settings;
  if (warm) await page.goto('about:blank');
  if (key === 'slow') {
    // Limit only the detail channel. Root and collision remain accessible.
    await page.route(/virtual-geometry\/[a-f0-9]{32}\.bin$/, async route => {
      const response = await route.fetch();
      const size = (await response.body()).byteLength;
      await new Promise(resolve => setTimeout(resolve, 220 + size/1600));
      await route.fulfill({ response }).catch(() => {});
    });
  }
  const t = Date.now();
  await page.goto(target);
  await page.waitForFunction(() => window.NMS?.booted, null, {timeout: 240000});
  const result = { name, bootMs: Date.now()-t, poses: {}, errors };
  await page.evaluate(lock => {
    if (lock) { NMS.setAdaptiveQualityLocked(true); NMS.resetAdaptiveQuality(); }
    NMS.setTimeFrozen(true);
    NMS.setBuildBudget(0);
  }, key !== 'auto');
  await page.evaluate(installSections, false);
  for (const id of (process.env.POSES || 'hero,zoom,gate,truss,deck').split(',')) {
    await page.evaluate(setup, cameras[id]);
    const start = Date.now();
    await page.evaluate(() => NMS.resetPerformanceStats());
    await page.waitForFunction(() => NMS.stats().performanceFrames >= 2, null, {timeout:60000});
    result.firstViewMs ??= Date.now() - t;
    await page.waitForTimeout(600);
    const first = await page.evaluate(() => NMS.geometryPageStats());
    await page.waitForFunction(() => {
      const s = NMS.geometryPageStats();
      return s.errors || !s.pending && !s.pages.some(p => p.state === 'ready');
    }, null, {timeout:90000});
    const settleMs = Date.now() - start;
    // Exclude the initial shader installation from steady-state frames.
    await page.waitForTimeout(id === 'hero' ? 4500 : 2100);
    const timing = await page.evaluate(samplePage, sample);
    const counts = await page.evaluate(countPage, 30);
    const stats = await page.evaluate(() => ({ memory: { ...window.geometryMemory },
      pages: NMS.geometryPageStats(), backend: NMS.stats().rendererBackend }));
    if (stats.backend !== 'webgpu' || stats.pages.errors || stats.pages.missing || !timing.gpu?.frames ||
        (key !== 'auto' && timing.adaptiveStage)) throw new Error('Incomplete geometry profile ' + id + ' ' +
          JSON.stringify([stats.backend, stats.pages.errors, stats.pages.missing, timing.gpu?.frames, timing.adaptiveStage]));
    const profile = process.env.PROFILE?.split(',').includes(id) ? await profileCpu(page) : null;
    result.poses[id] = { timing, counts, ...stats, settleMs, firstMissing: first.missing, profile };
    console.log(name, id, timing.presentedFps, JSON.stringify(timing.presented), timing.cpu.mean, timing.gpu.mean,
      first.missing, stats.pages.loaded, stats.memory.peak);
  }
  if (process.env.BUILD_TRACE) result.buildTrace = await traceApproach(page);
  result.assets = await page.evaluate(() => performance.getEntriesByType('resource')
    .filter(e => /\/assets\/(station|halcyon|virtual-geometry)\//.test(e.name))
    .map(e => [new URL(e.name).pathname, e.transferSize, e.encodedBodySize, e.duration]));
  await writeFile(out + '/' + name + '.json', JSON.stringify(result));
  if (errors.length) throw new Error(errors.join('\n'));
}

await mkdir(out, { recursive: true });
const { server, port } = await startServer(0, { cacheAssets: true });
const browser = await launchWebGPUHardwareBrowser({headless:true, args: ['--enable-webgpu-developer-features','--disk-cache-size=805306368']});
try {
  for (const key of (process.env.VG_RUN || '0,base,pages,1,slow,auto').split(',')) {
    if (!Object.hasOwn(trials,key)) throw new Error('Invalid run ' + key);
    if (!trials[key].includes('vgpages=0')) await requireGeometryBake(port);
    const page = await browser.newPage({viewport:{width:1440,height:810}});
    const errors = [];
    await run('http://127.0.0.1:' + port, key, page, false, errors);
    if (process.env.WARM && ['pages','base','shipping'].includes(key)) await run('http://127.0.0.1:' + port, key, page, true, errors);
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
