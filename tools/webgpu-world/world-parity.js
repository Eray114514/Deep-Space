// WGSL world-material parity framework (migration C2, docs/engine-webgpu.md).
//
// Boots the WebGL game, brings a view up, captures what the selected meshes
// drew and with which state (world-parity-page.js capture), then boots the
// WebGPU game at the same view, replays that state on the same meshes through
// their WGSL ports and compares the two float images. Used by every
// tools/webgpu-world/*-paritytest.js for game materials.
//
//   import { runWorldParity, VIEWS } from './world-parity.js';
//   const r = await runWorldParity({ name: 'stars', view: 'deep-space',
//     select: `(scene) => { const m = []; scene.traverse((o) => { if (o.material?.name === 'star-photosphere') m.push(o); }); return m; }` });
//
// The selector must pick the same meshes in the same order on both backends
// (scene traversal order is deterministic for a given seed and pose).
import { mkdir, writeFile } from 'node:fs/promises';
import { startServer } from '../server.js';
import { launchHardwareBrowser, launchWebGPUHardwareBrowser, resolveSystemChromePath } from '../browser.js';

export const VIEWS = {
  'deep-space': `(() => { const { nav } = NMS._internals; const T = NMS._THREE; const p = NMS._internals.universe.system.planets[0];
    const away = p.sunDirWorld.clone().negate().add(new T.Vector3(0.35, 0.22, -0.4)).normalize();
    nav.pos.copy(p.posUniv).addScaledVector(away, p.R * 12); nav.vel.set(0, 0, 0);
    nav.quat.setFromRotationMatrix(new T.Matrix4().lookAt(new T.Vector3(), away, new T.Vector3(0, 1, 0))); })()`,
  orbit: `NMS.teleport(0, 0.13, { horizon: true, pitch: -0.27 })`,
  lowflight: `NMS.teleport(0, 0.0022, { horizon: true, pitch: -0.05 })`,
  ground: `NMS.land(0, 0, 'meadow')`,
};

const OUT = 'test-results/webgpu-world/parity';

async function inGame(backend, view, settle, work, query = '') {
  const { server, port } = await startServer(0);
  const browser = backend === 'webgpu'
    ? await launchWebGPUHardwareBrowser()
    // WORLD_PARITY_GL_ANGLE=gl|swiftshader|vulkan picks the WebGL reference backend.
    // Default D3D11/FXC miscompiles some hashes (see docs/engine-webgpu.md, G11).
    : await launchHardwareBrowser({
      executablePath: resolveSystemChromePath(),
      args: process.env.WORLD_PARITY_GL_ANGLE ? [`--use-angle=${process.env.WORLD_PARITY_GL_ANGLE}`] : [],
    });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).split('\n')[0]));
  page.on('console', (m) => {
    const text = m.text();
    if (m.type() === 'error' && /WGSL|GPUValidation|Invalid|wgsl-world/i.test(text)) errors.push(text.slice(0, 300));
  });
  try {
    await page.goto(`http://127.0.0.1:${port}/?renderer=${backend}&fsr=off&csm=0&nolock=1&nohero=1&post=0${query}`);
    await page.waitForFunction('window.NMS?.booted', null, { timeout: 180000 });
    const adapter = await page.evaluate(async (backend) => {
      const { renderer } = NMS._internals;
      if (!!renderer.isWebGPURenderer !== (backend === 'webgpu')) throw new Error('Backend fallback during ' + backend + ' parity');
      if (renderer.isWebGPURenderer) {
        const info = renderer.backend.device.adapterInfo || {};
        return [info.vendor, info.architecture, info.device].filter(Boolean).join(' ');
      }
      const { trackOutdoorProbe } = await import('/tools/webgpu-world/world-parity-page.js');
      trackOutdoorProbe();
      const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
      return gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL || gl.RENDERER);
    }, backend);
    if (view) await page.evaluate(VIEWS[view] || view);
    await page.waitForTimeout(settle);
    const result = await work(page);
    return { result, errors, adapter };
  } finally {
    await browser.close();
    server.close();
  }
}

/**
 * Run one parity case. Returns { stats, notes, errors, pass } and writes
 * <name>-webgl.png, -webgpu.png and -diff.png to test-results/webgpu-world/parity.
 * thresholds: meanAbs relative to the value range, and the share of pixels
 * (percent) whose error exceeds 1e-2.
 */
export async function runWorldParity({
  name, view, select, width = 640, height = 360, settle = 6000, captureTexels = [], layerCamera = null, query = '',
  thresholds = { meanRel: 1e-4, pct1e2: 0.5 },
}) {
  await mkdir(OUT, { recursive: true });
  const gl = await inGame('webgl', view, settle, (page) => page.evaluate(async ([src, w, h, texels, viewCamera]) => {
    const { capture } = await import('/tools/webgpu-world/world-parity-page.js');
    return capture(src, w, h, texels, viewCamera);
  }, [select, width, height, captureTexels, layerCamera]), query);
  if (!gl.result) throw new Error(`${name}: WebGL capture failed ${gl.errors.join('; ')}`);
  const captured = gl.result;

  const gpu = await inGame('webgpu', view, settle, (page) => page.evaluate(async ([cap, src]) => {
    const { replay, floatsFromB64 } = await import('/tools/webgpu-world/world-parity-page.js');
    const out = await replay(cap, src);
    // Compare in the page (no image dependency in Node); WebGL rows run bottom-up.
    const a = floatsFromB64(cap.pixels), b = floatsFromB64(out.pixels);
    const W = cap.width, H = cap.height;
    const stats = ['r', 'g', 'b', 'a'].map((ch, c) => {
      let max = 0, sum = 0, over3 = 0, over2 = 0, lo = Infinity, hi = -Infinity, nonFinite = 0, maxAt = '';
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const va = a[((H - 1 - y) * W + x) * 4 + c], vb = b[(y * W + x) * 4 + c];
        if (!Number.isFinite(vb)) { nonFinite++; continue; }
        lo = Math.min(lo, va); hi = Math.max(hi, va);
        const d = Math.abs(va - vb);
        sum += d;
        if (d > max) { max = d; maxAt = `${x},${y}`; }
        if (d > 1e-3) over3++;
        if (d > 1e-2) over2++;
      }
      const n = W * H;
      return { ch, maxAbs: +max.toPrecision(4), meanAbs: +(sum / n).toPrecision(4), range: +(hi - lo).toPrecision(4), pct1e3: +(over3 / n * 100).toFixed(3), pct1e2: +(over2 / n * 100).toFixed(3), nonFinite, maxAt };
    });
    const png = (pixels, flip, scale = 1, diffWith = null) => {
      const canvas = document.createElement('canvas');
      canvas.width = W; canvas.height = H;
      const ctx = canvas.getContext('2d');
      const img = ctx.createImageData(W, H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const s = ((flip ? H - 1 - y : y) * W + x) * 4, d = (y * W + x) * 4;
        if (diffWith) {
          let e = 0;
          for (let c = 0; c < 3; c++) e = Math.max(e, Math.abs(diffWith[((H - 1 - y) * W + x) * 4 + c] - pixels[d + c]));
          img.data[d] = Math.min(255, e * 255 * 50); img.data[d + 1] = Math.min(255, e * 255 * 20); img.data[d + 2] = 0;
        } else {
          for (let c = 0; c < 3; c++) {
            const v = Math.max(0, pixels[s + c] * scale);
            img.data[d + c] = Math.round(255 * Math.min(1, Math.pow(v / (1 + v), 1 / 2.2)));
          }
        }
        img.data[d + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      return canvas.toDataURL('image/png').split(',')[1];
    };
    return { stats, notes: out.notes, world: out.stats, images: { webgl: png(a, true), webgpu: png(b, false), diff: png(b, false, 1, a) } };
  }, [captured, select]), query);
  const r = gpu.result;
  for (const [k, v] of Object.entries(r.images)) await writeFile(`${OUT}/${name}-${k}.png`, Buffer.from(v, 'base64'));
  const errors = [...gl.errors, ...gpu.errors];
  const pass = errors.length === 0 && r.stats.every((s) => s.nonFinite === 0
    && s.meanAbs <= thresholds.meanRel * Math.max(1, s.range) && s.pct1e2 <= thresholds.pct1e2);
  return { name, view, meshes: captured.meshes.length, stats: r.stats, notes: r.notes, world: r.world,
    adapters: { webgl: gl.adapter, webgpu: gpu.adapter }, errors, pass };
}

/** Print a result table and set the exit code; returns pass. */
export function report(result) {
  console.log(`\n=== ${result.name} (${result.view}, ${result.meshes} mesh${result.meshes === 1 ? '' : 'es'}) world ${JSON.stringify(result.world)}`);
  console.table(result.stats);
  if (result.notes.length) console.log('notes:\n  ' + result.notes.slice(0, 20).join('\n  '));
  if (result.errors.length) console.log('errors:\n  ' + result.errors.slice(0, 10).join('\n  '));
  if (!result.pass) console.log('adapters:', result.adapters);
  console.log(`${result.name}: ${result.pass ? 'PASS' : 'FAIL'}`);
  if (!result.pass) process.exitCode = 1;
  return result.pass;
}
