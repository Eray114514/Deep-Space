// Screenshot the same deterministic view on WebGL 2 and on WebGPU and report
// the per-pixel difference (the C2+ gate for migrated world materials).
//   node tools/webgpu-spike/backendcompare.js <view> [extra query]
// Views: deep-space, orbit, ground. HUD hidden; the world clock is frozen.
import { mkdir, writeFile } from 'node:fs/promises';
import { startServer } from '../server.js';
import { launchHardwareBrowser, launchWebGPUHardwareBrowser, resolveSystemChromePath } from '../browser.js';

const view = process.argv[2] || 'deep-space';
const extra = process.argv[3] || '';
const out = 'test-results/webgpu-spike/compare';
// POST=1 keeps the post chain on (compares the migrated passes too).
const postQuery = process.env.POST ? '' : '&post=0';
const tag = process.env.POST ? '-post' : '';
await mkdir(out, { recursive: true });

const VIEWS = {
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
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).split('\n')[0]));
  await page.goto(`http://127.0.0.1:${port}/?renderer=${backend}&nolock=1&nohero=1${postQuery}${extra}`);
  await page.waitForFunction('window.NMS?.booted', null, { timeout: 120000 });
  await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
  await page.evaluate(VIEWS[view]);
  // Compare world materials only: no ship, and both backends without post.
  await page.evaluate(() => { NMS._internals.ship.group.visible = false; const s = NMS._internals.ship; s.__hide ||= setInterval(() => { s.group.visible = false; }, 50); });
  await page.waitForTimeout(6000);
  const png = await page.screenshot();
  await writeFile(`${out}/${view}${tag}-${backend}.png`, png);
  await browser.close();
  server.close();
  return { png, errors };
}

const gl = await shoot('webgl');
const gpu = await shoot('webgpu');

// Decode both PNGs in a browser and diff them there (no image dependency).
const browser = await launchHardwareBrowser({ executablePath: resolveSystemChromePath() });
const page = await browser.newPage();
const stats = await page.evaluate(async ([a, b]) => {
  const load = (b64) => new Promise((resolve) => { const i = new Image(); i.onload = () => resolve(i); i.src = `data:image/png;base64,${b64}`; });
  const [ia, ib] = await Promise.all([load(a), load(b)]);
  const c = document.createElement('canvas'); c.width = ia.width; c.height = ia.height;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(ia, 0, 0); const da = x.getImageData(0, 0, c.width, c.height).data;
  x.drawImage(ib, 0, 0); const db = x.getImageData(0, 0, c.width, c.height).data;
  const diff = x.createImageData(c.width, c.height);
  let sum = 0, max = 0, over8 = 0, over32 = 0, topSum = 0, topMax = 0, topOver8 = 0;
  const topRows = Math.floor(c.height * 0.35);
  const n = c.width * c.height;
  for (let i = 0; i < n; i++) {
    const d = Math.max(Math.abs(da[i * 4] - db[i * 4]), Math.abs(da[i * 4 + 1] - db[i * 4 + 1]), Math.abs(da[i * 4 + 2] - db[i * 4 + 2]));
    sum += d; if (d > max) max = d; if (d > 8) over8++; if (d > 32) over32++;
    if (Math.floor(i / c.width) < topRows) { topSum += d; if (d > topMax) topMax = d; if (d > 8) topOver8++; }
    const v = Math.min(255, d * 4);
    diff.data[i * 4] = v; diff.data[i * 4 + 1] = v * 0.4; diff.data[i * 4 + 2] = 0; diff.data[i * 4 + 3] = 255;
  }
  x.putImageData(diff, 0, 0);
  const tn = topRows * c.width;
  return { top35: { meanAbs8bit: +(topSum / tn).toFixed(2), max: topMax, pctOver8: +(topOver8 / tn * 100).toFixed(2) }, meanAbs8bit: +(sum / n).toFixed(2), max, pctOver8: +(over8 / n * 100).toFixed(2), pctOver32: +(over32 / n * 100).toFixed(2), diff: c.toDataURL('image/png').split(',')[1] };
}, [gl.png.toString('base64'), gpu.png.toString('base64')]);
await writeFile(`${out}/${view}${tag}-diff.png`, Buffer.from(stats.diff, 'base64'));
await browser.close();
delete stats.diff;
console.log(view, JSON.stringify(stats), 'errors gl', gl.errors.length, 'gpu', gpu.errors.length);
