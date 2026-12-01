// Screenshot the same deterministic view on WebGL 2 and on WebGPU and report
// the per-pixel difference (the C2+ gate for migrated world materials).
//   node tools/webgpu-spike/backendcompare.js <view> [extra query]
// Views: deep-space, orbit, ground, outpost, outpost-managed.
// The managed view saves the full frame, isolated HDR lighting (sRGB preview)
// and the isolated presented frame. BACKLIT=1 turns the camera around.
// LIGHT_DIAGNOSTICS=1 repeats the HDR draw without shadows, env maps or sun.
import { mkdir, writeFile } from 'node:fs/promises';
import { startServer } from '../server.js';
import { launchHardwareBrowser, launchWebGPUHardwareBrowser, resolveSystemChromePath } from '../browser.js';
import { outpostView, managedOutpost } from './outpost-view.js';

const view = process.argv[2] || 'deep-space';
const extra = process.argv[3] || '';
const out = process.env.COMPARE_OUT || 'test-results/webgpu-spike/compare';
// POST=1 keeps the post chain on (compares the migrated passes too).
const postQuery = process.env.POST ? '' : '&post=0';
const tag = (process.env.BACKLIT ? '-backlit' : '') + (process.env.POST ? '-post' : '');
await mkdir(out, { recursive: true });

const VIEWS = {
  outpost: outpostView,
  'outpost-managed': outpostView,
  'deep-space': `(() => { const { nav, universe } = NMS._internals; const T = NMS._THREE; const p = universe.system.planets[0];
    const away = p.sunDirWorld.clone().negate().add(new T.Vector3(0.35, 0.22, -0.4)).normalize();
    nav.pos.copy(p.posUniv).addScaledVector(away, p.R * 12); nav.vel.set(0, 0, 0);
    nav.quat.setFromRotationMatrix(new T.Matrix4().lookAt(new T.Vector3(), away, new T.Vector3(0, 1, 0))); })()`,
  orbit: `NMS.teleport(0, 0.13, { horizon: true, pitch: -0.27 })`,
  ground: `NMS.land(0, 0, 'meadow')`,
};

async function shoot(backend) {
  const { server, port } = await startServer(0);
  const browser = backend === 'webgpu'
    ? await launchWebGPUHardwareBrowser()
    : await launchHardwareBrowser({ executablePath: resolveSystemChromePath() });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e).split('\n')[0]));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(`http://127.0.0.1:${port}/?renderer=${backend}&nolock=1&nohero=1${postQuery}${extra}`);
    await page.waitForFunction('window.NMS?.booted', null, { timeout: 180000 });
    const actual = await page.evaluate(() => NMS._internals.renderer.isWebGPURenderer ? 'webgpu' : 'webgl');
    if (actual !== backend) throw new Error(`Requested ${backend}, got ${actual}`);
    await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
    if (VIEWS[view] === outpostView) await page.evaluate(outpostView, !process.env.BACKLIT);
    else await page.evaluate(VIEWS[view]);
    // Keep the player's ship out of the world comparison.
    await page.evaluate(() => { NMS._internals.ship.group.visible = false; const s = NMS._internals.ship; s.__hide ||= setInterval(() => { s.group.visible = false; }, 50); });
    await page.waitForTimeout(6000);
    let png, presented, full;
    if (view === 'outpost-managed') {
      full = await page.screenshot({ path: `${out}/outpost${tag}-${backend}.png` });
      const { png: encoded, ...stats } = await page.evaluate(managedOutpost, 'lit');
      console.log(backend, JSON.stringify(stats));
      png = Buffer.from(encoded, 'base64');
      if (process.env.LIGHT_DIAGNOSTICS) for (const mode of ['noshadow', 'noenv', 'nosun']) {
        const { png: diagnostic, ...state } = await page.evaluate(managedOutpost, mode);
        console.log(backend, mode, JSON.stringify(state));
        await writeFile(`${out}/${view}${tag}-${mode}-${backend}.png`, Buffer.from(diagnostic, 'base64'));
      }
      await page.evaluate(() => {
        window.__outpostFrames = 0;
        window.__outpostSelection = window.__outpostMeshes;
      });
      await page.waitForFunction(() => window.__outpostFrames >= 6);
      presented = await page.screenshot({ path: `${out}/${view}${tag}-presented-${backend}.png` });
    } else {
      png = await page.screenshot();
    }
    await writeFile(`${out}/${view}${tag}-${backend}.png`, png);
    return { png, presented, full, errors };
  } finally {
    await browser.close();
    server.close();
  }
}

const gl = await shoot('webgl');
const gpu = await shoot('webgpu');

// Decode both PNGs in a browser and diff them there (no image dependency).
const browser = await launchHardwareBrowser({ executablePath: resolveSystemChromePath() });
const page = await browser.newPage();
async function compare(a, b, suffix, mask) {
  const stats = await page.evaluate(async ([a, b, mask]) => {
    const load = (b64) => new Promise((resolve) => { const i = new Image(); i.onload = () => resolve(i); i.src = `data:image/png;base64,${b64}`; });
    const [ia, ib] = await Promise.all([load(a), load(b)]);
    const silhouette = mask && await load(mask);
    const c = document.createElement('canvas'); c.width = ia.width; c.height = ia.height;
    const x = c.getContext('2d', { willReadFrequently: true });
    const read = (image) => {
      x.globalCompositeOperation = 'copy';
      x.drawImage(image, 0, 0);
      if (silhouette) {
        x.globalCompositeOperation = 'destination-in';
        x.imageSmoothingEnabled = false;
        x.drawImage(silhouette, 0, 0, c.width, c.height);
      }
      return x.getImageData(0, 0, c.width, c.height).data;
    };
    const da = read(ia), db = read(ib);
    const diff = x.createImageData(c.width, c.height);
    let sum = 0, max = 0, over8 = 0, over32 = 0, topSum = 0, topMax = 0, topOver8 = 0;
    let covered = 0, coveredSum = 0, coveredOver8 = 0, silhouetteMismatch = 0;
    const errorHistogram = new Uint32Array(256);
    let lumaGL = 0, lumaGPU = 0;
    const luma = (rgba, index) => 0.2126 * rgba[index] + 0.7152 * rgba[index + 1] + 0.0722 * rgba[index + 2];
    const topRows = Math.floor(c.height * 0.35);
    const n = c.width * c.height;
    for (let i = 0; i < n; i++) {
      const d = Math.max(Math.abs(da[i * 4] - db[i * 4]), Math.abs(da[i * 4 + 1] - db[i * 4 + 1]), Math.abs(da[i * 4 + 2] - db[i * 4 + 2]));
      sum += d; if (d > max) max = d; if (d > 8) over8++; if (d > 32) over32++;
      const a = da[i * 4 + 3], b = db[i * 4 + 3];
      if (a !== b) silhouetteMismatch++;
      if (a || b) {
        covered++;
        coveredSum += d;
        if (d > 8) coveredOver8++;
        errorHistogram[d]++;
        lumaGL += luma(da, i * 4);
        lumaGPU += luma(db, i * 4);
      }
      if (Math.floor(i / c.width) < topRows) { topSum += d; if (d > topMax) topMax = d; if (d > 8) topOver8++; }
      const v = Math.min(255, d * 4);
      diff.data[i * 4] = v; diff.data[i * 4 + 1] = v * 0.4; diff.data[i * 4 + 2] = 0; diff.data[i * 4 + 3] = 255;
    }
    x.putImageData(diff, 0, 0);
    const tn = topRows * c.width;
    let samples = 0;
    const median = errorHistogram.findIndex((count) => (samples += count) >= covered / 2);
    const foreground = { covered, meanAbs8bit: +(coveredSum / covered).toFixed(3), median,
      pctOver8: +(100 * coveredOver8 / covered).toFixed(2),
      lumaGL: +(lumaGL / covered).toFixed(2), lumaGPU: +(lumaGPU / covered).toFixed(2) };
    if (!silhouette) foreground.silhouetteMismatch = silhouetteMismatch;
    return { foreground, top35: { meanAbs8bit: +(topSum / tn).toFixed(2), max: topMax, pctOver8: +(topOver8 / tn * 100).toFixed(2) }, meanAbs8bit: +(sum / n).toFixed(2), max, pctOver8: +(over8 / n * 100).toFixed(2), pctOver32: +(over32 / n * 100).toFixed(2), diff: c.toDataURL('image/png').split(',')[1] };
  }, [a.toString('base64'), b.toString('base64'), mask?.toString('base64')]);
  await writeFile(`${out}/${view}${tag}${suffix}-diff.png`, Buffer.from(stats.diff, 'base64'));
  delete stats.diff;
  console.log(view + suffix, JSON.stringify(stats));
}
try {
  await compare(gl.png, gpu.png, '');
  if (gl.presented) {
    await compare(gl.presented, gpu.presented, '-presented', gl.png);
    await compare(gl.full, gpu.full, '-in-scene', gl.png);
  }
} finally {
  await browser.close();
}
if (gl.errors.length || gpu.errors.length) {
  console.error('WebGL errors', gl.errors, 'WebGPU errors', gpu.errors);
  process.exitCode = 1;
}
