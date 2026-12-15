// Reproducible, hardware-rendered cloud comparisons in the actual game.
// node tools/cloud-study.js --out study --views cockpit,rim,sun2,v6,sea --moving
// node tools/cloud-study.js --out tower --single 18 --views side,lit,shade,lip
// node tools/cloud-study.js --out single --plain --raw --full --views front,rim
// node tools/cloud-study.js --out oracle --reference --views front,rim
// node tools/cloud-study.js --out turn --single 18 --path orbit --frames 360
// node tools/cloud-study.js --out descent --path descent --frames 1441 --landmarks
// node tools/cloud-study.js --out cost --bench --views flight,coast,below,disk --frames 120 --width 2560 --height 1360
import { mkdir, writeFile } from 'node:fs/promises';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { installCloudTimers, cloudTimings } from './cloud-study-timing.js';
import { startServer } from './server.js';

const args = process.argv.slice(2);
const flag = key => args.includes('--' + key);
const option = (key, fallback) => flag(key) ? args[args.indexOf('--' + key) + 1] : fallback;
const options = {
  width: Number(option('width', 1440)),
  height: Number(option('height', 810)),
  hours: Number(option('time', 53.039775160270636)),
  planet: Number(option('planet', 0)),
  quality: option('quality', 'ultra'),
  engine: option('engine', ''),
  fsr: option('fsr', flag('plain') ? 'off' : 'native'),
  plain: flag('plain'),
  sun: flag('sun') ? Number(option('sun')) : null,
  fov: flag('fov') ? Number(option('fov')) : null,
  exposure: Number(option('exposure', 1)),
  inspect: option('inspect', 'beauty'),
  motion: option('path', ''),
  frames: Number(option('frames', 240)),
  warmup: Number(option('warmup', 40)),
  cockpit: flag('cockpit'),
  seed: flag('single') ? Number(option('single', 18)) : null,
  moving: flag('moving'),
  landmarks: flag('landmarks'),
  live: flag('live'),
  adaptive: flag('adaptive'),
  reference: flag('reference'),
  raw: flag('raw'),
  full: flag('full'),
  png: flag('png'),
  bench: flag('bench'),
  views: option('views', flag('single') ? 'side,lit,shade,lip' : 'cockpit,rim,front,sea,sun2,v6,sun3').split(','),
};
const out = 'test-results/cloud-rebuild/' + option('out', String(Date.now()));
await mkdir(out, { recursive: true });
if (options.reference) {
  if (options.live || options.bench || options.moving) {
    throw new Error('A reference image combines strips of one frozen view. Use --path for a sequence of fixed poses.');
  }
  Object.assign(options, { fsr: 'off', plain: true, adaptive: false, raw: true });
}
if (options.landmarks && (options.bench || options.planet !== 0 || options.seed !== null || options.live)) {
  throw new Error('Landmarks are for image captures in the frozen Rhea weather field');
}
const browser = await launchWebGPUHardwareBrowser({ args: ['--use-angle=d3d11', '--enable-gpu'] });
if (!browser) throw new Error('Install system Chrome or Edge to render the cloud study');
const { server, port } = await startServer(0);
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: options.width, height: options.height } });
  page.on('pageerror', e => { errors.push(e.stack); console.error(e.stack?.slice(0, 1700)); });
  page.on('console', message => {
    const s = message.text();
    if (/GPUValidationError|Error while parsing|GPUPipelineError|device lost|invalid shader|Uncaptured error/i.test(s)) {
      if (errors.length < 5) console.error(s.slice(0, 2100));
      errors.push(s.slice(0, 2100));
    }
  });
  if (options.bench) await page.addInitScript(installCloudTimers);
  await page.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = cb => {
      const run = t => window.studyHold ? raf(run) : cb(t);
      return raf(run);
    };
  });
  const query = new URLSearchParams({
    renderer: 'webgpu', nohero: '1', quality: options.quality, fsr: options.fsr,
    time: options.hours, freeze: options.live ? 0 : 1,
  });
  if (options.plain) query.set('post', '0');
  if (options.engine) query.set('cloudModel', options.engine);
  await page.goto(`http://127.0.0.1:${port}/?${query}`);
  await page.waitForFunction(() => window.NMS?.booted, null, { timeout: 180000 });
  await page.addStyleTag({ content: 'body > *:not(#app) { visibility:hidden !important; }' });
  const info = await page.evaluate(async o => {
    const n = window.NMS;
    const pipe = n._pipeline;
    const c = pipe.cloudPass;
    const p = n._planet(o.planet);
    if (!p?.cloudShadowTex) throw new Error('This planet has no weather atlas');
    const { createStudyCamera } = await import('/tools/cloud-study-camera.js');
    const { up, forward, fw, side, set } = createStudyCamera(n, o);
    if (o.fov !== null) {
      // The game normally eases towards its flight FOV every frame.
      // Keep just the diagnostic lens fixed throughout that process.
      Object.defineProperty(c.camera, 'fov', { configurable: true, get: () => o.fov, set() {} });
      c.camera.updateProjectionMatrix();
    }
    n.setAdaptiveQualityLocked(!o.adaptive);
    n.resetAdaptiveQuality();
    n.setTime(o.hours);
    n.teleport(o.planet, 6200 / p.R, { dir: up.toArray(), horizon: true, pitch: -0.185, forward: forward.toArray() });
    n.shipVisible(false);

    // Diagnostic relighting of the participating medium. Keep the deck
    // and star azimuth fixed. Surfaces and star discs stay at game time.
    const air = c.atmospherePass;
    const update = air.updatePlanetUniforms.bind(air);
    air.updatePlanetUniforms = (...args) => {
      update(...args);
      if (o.sun === null) return;
      const u = air.uniforms;
      const a = o.sun * Math.PI / 180;
      const horizon = p.sunDirLocal.clone().addScaledVector(up, -p.sunDirLocal.dot(up)).normalize();
      u.uSunDirection0.value.copy(horizon).multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a));
      u.uSunEnergy0.value += u.uSunEnergy1.value;
      u.uSunEnergy1.value = 0;
    };

    // Renderer history resets to zero on a resolution/view change. A
    // benchmark must still advance one presentation at a time, otherwise
    // all frames until the old history count are charged to a single pose.
    let presentations = 0;
    async function frame(count = 1) {
      const start = presentations;
      const until = performance.now() + 90000;
      do {
        await new Promise(requestAnimationFrame);
        if (performance.now() > until) throw new Error('Cloud study frame stalled');
      } while (presentations < start + count);
    }
    // Copy the presented WebGPU image before the browser recycles its swap
    // chain. drawImage on the source canvas can return a stale frame when
    // multiple RAFs are in flight, especially during a slow reference march.
    const scratch = document.createElement('canvas');
    const renderer = n._renderer;
    const source = renderer.domElement;
    if (o.plain && pipe.post.glare) pipe.post.glare.enabled = false;
    const device = renderer.backend.device;
    const probe = o.landmarks
      ? (await import('/tools/cloud-study-markers.js')).createLandmarkProbe(n, p, c, { up, fw, side })
      : null;
    let pending = null;
    const draw = pipe.post.run.bind(pipe.post);
    pipe.post.run = (...args) => {
      if (o.plain) renderer.toneMappingExposure = o.exposure;
      const result = draw(...args);
      if (args[3] !== false) presentations++;
      if (pending && args[3] !== false) {
        const save = pending;
        pending = null;
        const texture = renderer.getContext().getCurrentTexture();
        const { width, height, format } = texture;
        const bytesPerRow = Math.ceil(width / 64) * 256;
        const buffer = device.createBuffer({ size: height * bytesPerRow, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        const encoder = device.createCommandEncoder();
        encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [width, height]);
        const current = stats();
        const read = probe?.(encoder, current);
        device.queue.submit([encoder.finish()]);
        window.studyHold = true;
        save({ width, height, buffer, bytesPerRow, format, stats: current, read });
      }
      return result;
    };
    // The full integral traces two suns and the zenith at every
    // occupied step. Keep each diagnostic GPU submission small enough
    // for the display driver, preserving full-frame rays and coordinates.
    function stripeReference() {
      const strip = { y: 0, active: false, count: 0 };
      const march = c.marchPass;
      const render = march.render.bind(march);
      march.render = (target, args) => {
        const { width, height } = target;
        if (!strip.active && strip.y > 0) return;
        const rows = strip.active ? Math.max(1, Math.floor(65536 / width)) : 1;
        const y = strip.y;
        const h = Math.min(rows, height - y);
        render(target, { ...args, loadOp: y ? 'load' : 'clear', scissor: { x: 0, y, width, height: h } });
        if (strip.active) {
          strip.y += h;
          strip.count++;
          strip.active = strip.y < height;
        }
      };
      return strip;
    }
    async function snap() {
      const strip = window.study.strip;
      if (strip) {
        window.studyHold = false;
        Object.assign(strip, { active: true, count: 0, y: 0 });
        const start = performance.now();
        while (strip.active) {
          if (performance.now() - start > 120000) throw new Error('Reference rays stalled');
          await frame();
        }
      }
      const presented = new Promise(resolve => { pending = resolve; });
      window.studyHold = false;
      const { width, height, buffer, bytesPerRow, format, stats, read } = await presented;
      try {
        if (!/^(bgra|rgba)8unorm/.test(format)) throw new Error('Unsupported output format ' + format);
        await Promise.all([buffer.mapAsync(GPUMapMode.READ), read?.()]);
        const src = new Uint8Array(buffer.getMappedRange());
        const rgba = new Uint8ClampedArray(width * height * 4);
        for (let y = 0; y < height; y++) rgba.set(src.subarray(y * bytesPerRow, y * bytesPerRow + width * 4), y * width * 4);
        if (format.startsWith('bgra')) {
          for (let i = 0; i < rgba.length; i += 4) {
            const b = rgba[i];
            rgba[i] = rgba[i + 2];
            rgba[i + 2] = b;
          }
        }
        scratch.width = width;
        scratch.height = height;
        scratch.getContext('2d').putImageData(new ImageData(rgba, width, height), 0, 0);
        const data = scratch.toDataURL(o.png ? 'image/png' : 'image/jpeg', 0.98);
        return { data: data.split(',')[1], stats };
      } finally {
        buffer.destroy();
        if (!o.motion) window.studyHold = false;
      }
    }
    function stats() {
      const u = c.marchUniforms;
      return {
        sequence: presentations, stripes: window.study.strip?.count, historyFrame: pipe.frameState.sequence,
        phase: c.subpixelIndex, rayFrame: u.uFrame.value, subpixel: u.uSubpixel.value.toArray(),
        exposure: renderer.toneMappingExposure, fov: c.camera.fov,
        fsr: pipe.fsrEnabled, inspect: u.uInspect?.value, id: p.id,
        size: [source.width, source.height], march: [c.target.width, c.target.height],
        history: [c.history[c.historyIndex].width, c.history[c.historyIndex].height],
        near: u.uFlightGrid.value, steps: c.steps, volume: Boolean(c.volume),
        shell: [u.uShellBase.value - p.R, u.uShellDepth.value, u.uShellTop.value - p.R],
        time: p.weatherHours, atlas: p.cloudShadowTex.userData.weatherAtlas.hours,
        eye: u.uCameraLocal.value.toArray(), sun: u.uSunDirection0.value.toArray(),
        sunEnergy: u.uSunEnergy0.value, scale: u.uRadianceScale.value,
        secondary: u.uSunDirection1.value.toArray(), secondaryEnergy: u.uSunEnergy1.value,
        spin: p.cloudMesh.quaternion.toArray(), grid: u.uLightOrigin.value.toArray(),
        sunColor: u.uSunColor0.value.toArray(), view: c.previousLocalToView.toArray(),
        projection: c.resolveUniforms.uPrevProjection.value.toArray(),
        deck: u.uCloudMat.value.toArray(),
      };
    }
    async function prepare(key) {
      const cockpit = o.cockpit || key === 'cockpit';
      n.shipViewDebug.setViewMode(cockpit ? 'cockpit' : 'chase');
      n.shipVisible(cockpit);
      set(key, 0);
      c.resetHistory();
      c.frame = c.subpixelIndex = 0;
      await frame(o.warmup);
    }
    window.study = { c, p, stripeReference, frame, stats, snap, prepare, set, up, fw, side };
    return { name: p.name, radius: p.R, type: p.type, index: o.planet, adapter: n._renderer.backend.device.adapterInfo?.vendor };
  }, options);
  console.log(info);
  await page.waitForFunction(live => {
    const { c, p } = window.study;
    return c.activePlanet === p && c.target.width > 1 &&
      (live || Math.abs(p.cloudShadowTex.userData.weatherAtlas.hours - p.weatherHours) < 0.001);
  }, options.live, { timeout: 90000 });
  const initial = await page.evaluate(async o => {
    const { c, p, frame, stats, up, fw, side } = window.study;
    if (o.inspect !== 'beauty') {
      const index = ['beauty', 'silhouette', 'direct', 'indirect', 'vertical', 'horizontal', 'depth', 'bounce', 'range'].indexOf(o.inspect);
      if (index < 0 || !c.volume) throw new Error('Unsupported cloud inspection ' + o.inspect);
      if ((index === 4 || index === 5) && o.seed === null) throw new Error('Slices require --single');
      c.marchUniforms.uInspect.value = index;
    }
    if (o.seed !== null || o.reference) {
      if (!c.volume) throw new Error('Cloud volume path is not active');
      c.volume.study({ seed: o.seed, up, fw, side, radius: p.R, reference: o.reference });
    }
    const slice = o.inspect === 'vertical' || o.inspect === 'horizontal';
    if (o.reference) window.study.strip = window.study.stripeReference();
    if (o.raw || slice) c.temporalEnabled = false;
    if (o.reference || o.full || slice) {
      c.setQuality({ scale: 1, baseScale: 1 });
      c.maxPixels = o.width * o.height;
    }
    await frame(5);
    return stats();
  }, options);
  console.log(initial);
  const report = { options, info, initial, shots: {} };
  const save = async (name, { data, stats }) => {
    report.shots[name] = stats;
    const file = out + '/' + name + (options.png ? '.png' : '.jpg');
    await writeFile(file, Buffer.from(data, 'base64'));
    console.log(file, stats.sequence, stats.march.join('×'));
  };
  if (options.bench) {
    report.bench = {};
    for (const key of options.motion ? [options.motion] : options.views) {
      const result = await page.evaluate(args => window.benchmarkClouds(args), { key, count: options.frames });
      const timing = cloudTimings(result);
      report.bench[key] = { ...result, timing };
      console.log(key, result.after.march, timing);
    }
  } else if (options.motion) {
    if (options.frames < 2) throw new Error('A flight needs at least two frames');
    await page.evaluate(k => window.study.prepare(k), options.motion);
    let last = 0;
    for (let i = 0; i < options.frames; i++) {
      const shot = await page.evaluate(async ({ key, t }) => {
        const s = window.study;
        s.set(key, t);
        return s.snap();
      }, { key: options.motion, t: i / (options.frames - 1) });
      if (last && !options.reference && last + 1 !== shot.stats.sequence) throw new Error('Non-contiguous motion frames');
      last = shot.stats.sequence;
      await save(String(i).padStart(5, '0'), shot);
    }
  } else {
    for (const key of options.views) {
      const pair = await page.evaluate(async ({ key, moving }) => {
        const s = window.study;
        await s.prepare(key);
        const still = await s.snap();
        if (!moving) return { still };
        for (let i = -44; i < 0; i++) {
          s.set(key, 0, i * (key === 'coast' ? 3459 / 22 : 410 / 30));
          await s.frame();
        }
        s.set(key, 0, 0);
        return { still, moving: await s.snap() };
      }, { key, moving: options.moving });
      await save(key, pair.still);
      if (pair.moving) await save(key + '-moving', pair.moving);
      if (errors.length) break;
    }
  }
  await writeFile(out + '/study.json', JSON.stringify({ ...report, errors }, null, 2));
  if (errors.length) throw new Error(errors[0]);
} finally {
  await browser.close();
  server.close();
}
