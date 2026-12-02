// Visual audit captures (not a test): the default player look -- real weather,
// post on, HUD hidden -- over a fixed ladder of planets, altitudes and times.
// Groups: A home planet (day/dusk/night/coast/space), B other home bodies,
// C/D foreign systems (gas giant, lava, desert, barren, toxic, ice giant),
// E black hole, F star map. Output: test-results/visual-audit-<date>/.
//   node tools/visual-audit.js [--only A,B] [--out dir] [--renderer webgl|webgpu]
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startServer } from './server.js';
import { resolveSystemChromePath } from './browser.js';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const OUT = opt('out', `test-results/visual-audit-${new Date().toISOString().slice(0, 10)}`);
const ONLY = (opt('only', '') || '').split(',').filter(Boolean);
const backend = opt('renderer', '');
if (backend && !['webgl', 'webgpu'].includes(backend)) throw new Error('Invalid audit renderer: ' + backend);
await mkdir(OUT, { recursive: true });

const { server, port } = await startServer(0);
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || resolveSystemChromePath(), headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl', '--enable-webgpu'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => { errors.push(String(e)); console.error('PAGEERROR', String(e).split('\n')[0]); });
page.on('console', message => {
  if (/GPUValidationError|Error while parsing WGSL|THREE\.WebGLProgram: Shader Error/.test(message.text())) {
    errors.push(message.text());
  }
});
const query = new URLSearchParams({ nohero: '1' });
if (backend) {
  query.set('renderer', backend);
  query.set('time', '0');
  query.set('freeze', '1');
}
await page.goto(`http://127.0.0.1:${port}/?${query}`);
await page.waitForFunction('window.NMS && window.NMS.booted', null, { timeout: 180000 });
const actual = await page.evaluate(() => NMS.stats().rendererBackend);
if (backend && actual !== (backend === 'webgl' ? 'webgl2' : backend)) {
  throw new Error(`Requested ${backend} but booted ${actual}`);
}
if (backend) await page.evaluate(() => { NMS.setAdaptiveQualityLocked(true); NMS.resetAdaptiveQuality(); });
await page.addStyleTag({ content: 'body.audit-nohud > *:not(#app) { visibility: hidden !important; }' });
const hud = (on) => page.evaluate((v) => document.body.classList.toggle('audit-nohud', !v), on);
await hud(false);

const report = [];
const reportPath = `${OUT}/report-${ONLY.join('') || 'all'}.json`;
const saveReport = () => writeFile(reportPath, JSON.stringify({ backend: actual, report, errors }, null, 2));
const ev = (js) => page.evaluate(js);
async function settle(extra = 2500) {
  try { await page.waitForFunction('window.NMS.idle()', null, { timeout: 60000 }); } catch { console.warn('  settle timeout'); }
  await page.waitForTimeout(extra);
}
async function shot(name, js, { wait = 2500, withHud = false } = {}) {
  try {
    if (js) { const ok = await ev(js); if (ok === false) { console.warn(`skip ${name}`); return; } }
    await hud(withHud);
    await settle(wait);
    await page.screenshot({ path: `${OUT}/${name}.png` });
    const s = await page.evaluate(() => {
      const { state, alt, calls, tris, fps, terrainChunks, waterChunks } = NMS.stats();
      return { state, alt: Math.round(alt || 0), calls, tris, fps, terrainChunks, waterChunks,
        inertMaterials: Object.keys(NMS.webgpuInert().materials) };
    });
    report.push({ name, ...s });
    if (s.inertMaterials.length) errors.push(`${name} hid ${s.inertMaterials.join(', ')}`);
    await saveReport();
    console.log('ok', name, JSON.stringify(s));
  } catch (e) { errors.push(name + ': ' + e.message); console.warn('FAIL', name, String(e).split('\n')[0]); }
}
// camera above the current walk site (metres above terrain, pitch radians)
const siteJs = `(() => { const ref = NMS.referenceState(); const l = Math.hypot(...ref.playerLocal); return { dir: ref.playerLocal.map(v => v / l), tr: ref.terrainRadius }; })()`;
const flyJs = (i, site, R, metres, pitch, extra = {}) =>
  `NMS.teleport(${i}, ${(site.tr - R + metres) / R}, ${JSON.stringify({ dir: site.dir, horizon: true, pitch, ...extra })})`;
async function ladder(prefix, i, list) {
  const R = await ev(`NMS.planets()[${i}].R`);
  const site = await ev(siteJs);
  for (const [name, m, pitch] of list) await shot(`${prefix}-${name}`, flyJs(i, site, R, m, pitch));
  return site;
}
const want = (g) => !ONLY.length || ONLY.includes(g);
async function warp(id) {
  await ev('NMS.teleport(0, 6)'); await page.waitForTimeout(3000);
  const ret = await ev(`NMS.warpToStar('${id}')`);
  await page.waitForTimeout(1500);
  console.log('warp', id, ret, await ev('NMS.stats()?.state'));
  await page.waitForFunction(`NMS.stats()?.state !== 'warp'`, null, { timeout: 60000 });
  let last = -1, stable = 0;
  for (let k = 0; k < 60 && stable < 8; k++) {
    await page.waitForTimeout(2000);
    const n = await ev('NMS.planets().length');
    stable = n > 0 && n === last ? stable + 1 : 0; last = n;
  }
  return ev('NMS.planets().map(p => ({ i: p.i, type: p.type, isMoon: p.isMoon, R: p.R }))');
}
const pick = (list, type, moon = null) => list.find((p) => p.type === type && (moon == null || p.isMoon === moon));

// ---------- A: home lush planet, default weather ----------
if (want('A')) {
  await ev(`NMS.land(0, 0, 'meadow')`); await page.waitForTimeout(800);
  await ev(`NMS.setSunAltitude(0, 38); NMS.setTimeFrozen(true)`);
  await shot('A01-home-orbit-disk', 'NMS.teleport(0, 1.6)', { wait: 4000 });
  await ev(`NMS.land(0, 0, 'meadow')`); await page.waitForTimeout(500);
  await ladder('A', 0, [['02-300km', 300000, -1.2], ['03-30km', 30000, -0.5], ['04-8km', 8000, -0.32],
    ['05-2km', 2000, -0.22], ['06-400m', 400, -0.14], ['07-60m', 60, -0.12], ['07b-2km-down', 2000, -1.4]]);
  await shot('A08-walk-meadow', `NMS.land(0, 0, 'meadow')`, { wait: 5000 });
  await shot('A09-walk-turn', `NMS.lookYaw(140)`);
  await shot('A10-walk-ground', `NMS.lookPitch(-45)`);
  await shot('A11-walk-weapon', `NMS.lookPitch(40); NMS.surfaceWeapon(0)`, { wait: 3000, withHud: true });
  await shot('A12-walk-faceship', `NMS.faceShip()`);
  // golden hour / twilight / night at the same site family
  await ev(`NMS.setSunAltitude(0, 4, { faceSun: true })`);
  await shot('A13-golden-walk-sun', null, { wait: 4000 });
  await shot('A14-golden-walk-away', `NMS.lookYaw(180)`);
  let site = await ev(siteJs); const R0 = await ev('NMS.planets()[0].R');
  await shot('A15-golden-2km', flyJs(0, site, R0, 2000, -0.15));
  await ev(`NMS.setSunAltitude(0, -5)`);
  await shot('A16-twilight-walk', null, { wait: 4000 });
  await ev(`NMS.setSunAltitude(0, -30)`);
  await shot('A17-night-walk', null, { wait: 4000 });
  await shot('A18-night-walk-up', `NMS.lookPitch(35)`);
  site = await ev(siteJs);
  await shot('A19-night-2km', flyJs(0, site, R0, 2000, -0.2));
  await shot('A20-night-orbit', `(() => { const s = NMS._planet(0).sunDirLocal; return NMS.teleport(0, 0.9, { dir: [-s.x + 0.5, -s.y + 0.3, -s.z] }); })()`, { wait: 4000 });
  await shot('A21-terminator-orbit', `(() => { const p = NMS._planet(0), s = p.sunDirLocal; const t = new s.constructor(s.z, 0.2, -s.x).normalize(); return NMS.teleport(0, 0.8, { dir: t.toArray() }); })()`, { wait: 4000 });
  // coast and sea
  await ev(`NMS.setSunAltitude(0, 25)`);
  await shot('A22-coast-320m', `NMS.coast(0, 320)`, { wait: 5000 });
  await shot('A23-coast-30m', `NMS.coast(0, 30)`, { wait: 5000 });
  await ev(`NMS.setSunAltitude(0, 6, { faceSun: true })`);
  await shot('A24-coast-sunset-60m', `NMS.coast(0, 60)`, { wait: 5000 });
  await ev(`NMS.setSunAltitude(0, 40)`);
  await shot('A25-underwater', `NMS.dive(0)`, { wait: 5000 });
  // space: ship and star
  await shot('A26-ship-chase-space', `NMS.teleport(0, 0.35); NMS.shipDistance(); NMS.shipViewDebug.setViewMode('chase')`, { wait: 4000 });
  await shot('A27-ship-cockpit-space', `NMS.shipViewDebug.setViewMode('cockpit')`, { wait: 3000, withHud: true });
  await shot('A28-star-approach', `NMS.approachStar(0, 3)`, { wait: 4000 });
  await shot('A29-deep-space', `NMS.approachStar(0, 40, { yaw: 2.4 })`, { wait: 3000 });
}

// ---------- B: other home-system bodies ----------
if (want('B')) {
  const list = await ev('NMS.planets().map(p => ({ i: p.i, type: p.type, isMoon: p.isMoon, R: p.R }))');
  for (const [tag, type, moon] of [['ocean', 'ocean', false], ['ice', 'ice', false], ['exotic', 'exotic', true]]) {
    const p = pick(list, type, moon); if (!p) continue;
    await shot(`B-${tag}-orbit`, `NMS.teleport(${p.i}, 1.4)`, { wait: 4000 });
    if (type === 'ocean') { await shot(`B-${tag}-coast`, `NMS.coast(${p.i}, 300)`, { wait: 5000 }); continue; }
    if (await ev(`NMS.land(${p.i}, 0)`) === false) continue;
    await page.waitForTimeout(800);
    await ladder(`B-${tag}`, p.i, [['30km', 30000, -0.5], ['2km', 2000, -0.22]]);
    await shot(`B-${tag}-walk`, `NMS.land(${p.i}, 0)`, { wait: 5000 });
  }
}

// ---------- C/D: foreign systems ----------
async function foreign(prefix, id, types) {
  const list = await warp(id);
  console.log(id, JSON.stringify(list.map((p) => p.type)));
  for (const type of types) {
    const p = pick(list, type, false) || pick(list, type); if (!p) { console.warn('no', type); continue; }
    if (type === 'gasGiant' || type === 'iceGiant') {
      await shot(`${prefix}-${type}-far`, `NMS.teleport(${p.i}, 2.2)`, { wait: 4000 });
      await shot(`${prefix}-${type}-near`, `NMS.teleport(${p.i}, 0.25)`, { wait: 4000 });
      await shot(`${prefix}-${type}-limb`, `NMS.teleport(${p.i}, 0.04, { horizon: true, pitch: -0.05 })`, { wait: 4000 });
      continue;
    }
    await shot(`${prefix}-${type}-orbit`, `NMS.teleport(${p.i}, 1.4)`, { wait: 4000 });
    if (await ev(`NMS.land(${p.i}, 0)`) === false) continue;
    await page.waitForTimeout(800);
    await ladder(`${prefix}-${type}`, p.i, [['30km', 30000, -0.5], ['2km', 2000, -0.22], ['200m', 200, -0.12]]);
    await shot(`${prefix}-${type}-walk`, `NMS.land(${p.i}, 0)`, { wait: 5000 });
    await shot(`${prefix}-${type}-walk-turn`, `NMS.lookYaw(150)`);
  }
}
if (want('C')) await foreign('C', 'MW-0002', ['gasGiant', 'lava', 'desert', 'barren', 'lush']);
if (want('D')) await foreign('D', 'MW-0001', ['toxic', 'iceGiant']);
if (want('E')) {
  await ev('NMS.teleport(0, 6)'); await page.waitForTimeout(3000);
  console.log('bh', await ev('NMS.warpToBlackHole()'));
  await page.waitForTimeout(1000);
  await page.waitForFunction(`NMS.stats()?.state !== 'warp'`, null, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(15000);
  await shot('E-blackhole', null, { wait: 4000 });
}
if (want('F')) {
  await shot('F-starmap', `NMS.openStarMap()`, { wait: 4000, withHud: true });
  await ev('NMS.closeStarMap()');
}

await saveReport();
await browser.close(); server.close();
console.log('done', OUT, 'errors', errors.length);
if (errors.length) process.exitCode = 1;
