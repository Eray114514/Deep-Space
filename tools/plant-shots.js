// Plant model captures on WebGPU (hardware Chrome), for E8.
//   node tools/plant-shots.js <label> [alien] [gallery]
// alien:   two vegetated alien worlds (home-system exotic moon, MW-0001 toxic)
//          at walking height and from 40 m, sun 40 degrees.
// gallery: tools/plant-gallery.html, one of each species, the shrub and the
//          three grass levels at close, mid and far range.
//          gallery-<type> (lush, ocean, toxic, exotic) shows that world type's species.
// catalog-<species>[+<species>] (or catalog-all): each species at its three
//          stages, on its own and as a small wood, on the home palette.
// Output: test-results/plant-models/<label>/..., or $PLANT_SHOTS_OUT/<label>/...
import { mkdir, writeFile } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const [label = 'after', ...parts] = process.argv.slice(2);
const want = (p) => !parts.length || parts.includes(p);
const out = `${process.env.PLANT_SHOTS_OUT || 'test-results/plant-models'}/${label}`;
const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
const errors = new Set();
try {
  for (const part of parts.length ? parts.filter(p => /^(gallery|catalog)/.test(p)) : ['gallery']) {
    const catalog = part.startsWith('catalog') ? part.slice(8).replaceAll('+', ',') || 'all' : '';
    const type = catalog ? '' : part.split('-')[1] || '';
    const dir = `${out}/${part}`;
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on('pageerror', e => errors.add(e.stack || e.message));
    page.on('console', m => { if (m.type() === 'error' && !/favicon|status of 404/.test(m.text() + m.location()?.url)) errors.add(m.text()); });
    await page.goto(`http://127.0.0.1:${port}/tools/plant-gallery.html${catalog ? '?catalog=' + catalog : type ? '?type=' + type : ''}`);
    await page.waitForFunction(() => window.GALLERY?.ready, null, { timeout: 120000 }).catch((e) => {
      throw new Error(`gallery did not start: ${[...errors].join(' | ') || e.message}`);
    });
    const views = (await page.evaluate(() => GALLERY.views())).filter(v => !catalog || !/^(shrub|grass|edge)/.test(v));
    await mkdir(dir, { recursive: true });
    for (const view of views) {
      const data = await page.evaluate(v => GALLERY.shot(v), view);
      await writeFile(`${dir}/${view}.jpg`, Buffer.from(data, 'base64'));
      console.log(part, view);
    }
    const info = await page.evaluate(() => GALLERY.info());
    await writeFile(`${dir}/info.json`, JSON.stringify(info, null, 2));
    await page.close();
  }
  if (want('alien')) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on('pageerror', e => errors.add(e.stack || e.message));
    page.on('console', m => {
      if (/GPUValidationError|Error while parsing WGSL|GPUPipelineError|Invalid RenderPipeline/.test(m.text())) errors.add(m.text());
    });
    const query = new URLSearchParams({ renderer: 'webgpu', quality: 'ultra', nolock: '1', nohero: '1', time: '0', fsr: 'native' });
    await page.goto(`http://127.0.0.1:${port}/?${query}`);
    await page.waitForFunction(() => window.NMS?.booted, null, { timeout: 240000 });
    await page.evaluate(() => { NMS.setAdaptiveQualityLocked(true); NMS.resetAdaptiveQuality(); NMS.setTimeFrozen(true); });
    await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
    await mkdir(out + '/alien', { recursive: true });
    const settle = async () => {
      await page.evaluate(() => NMS.setBuildBudget(50));
      await page.waitForTimeout(3000);
      await page.waitForFunction(() => NMS.stats().terrainPending === 0, null, { timeout: 150000 }).catch(() => {});
      await page.evaluate(() => NMS.setBuildBudget(0));
      await page.waitForTimeout(2500);
    };
    const snap = async (name) => {
      await settle();
      await page.screenshot({ path: `${out}/alien/${name}.jpg`, type: 'jpeg', quality: 92 });
      console.log('alien', name);
    };
    // Walk to a spot whose surroundings grow trees, facing along the slope.
    const findGrove = (i) => {
      const p = NMS._planet(i), T = NMS._THREE;
      const up = new T.Vector3().fromArray(NMS.referenceState().playerLocal).normalize();
      const east = new T.Vector3(-up.z, 0, up.x).normalize(), north = new T.Vector3().crossVectors(up, east);
      const at = (x, y) => up.clone().addScaledVector(east, x / p.R).addScaledVector(north, y / p.R).normalize();
      const leafy = d => ['forest', 'slime', 'weird'].includes(p.biomeAt(d, p.height(d, p.fullMaxFreq)))
        && !(p.hasLiquid && p.height(d, p.fullMaxFreq) < p.seaLevel + 2);
      for (let ring = 1; ring < 300; ring++) for (let k = 0; k < 12; k++) {
        const a = k * Math.PI / 6 + ring * 0.7, x = ring * 900 * Math.cos(a), y = ring * 900 * Math.sin(a);
        if ([[0, 0], [300, 0], [-300, 0], [0, 300], [0, -300]].every(([i2, j]) => leafy(at(x + i2, y + j)))) {
          NMS.setWalkDirection(at(x, y).toArray());
          return p.biomeAt(at(x, y), p.height(at(x, y), p.fullMaxFreq));
        }
      }
      return null;
    };
    const visit = async (tag, index) => {
      if (await page.evaluate(i => NMS.land(i, 0), index) === false) { console.warn('cannot land', tag); return; }
      await page.waitForTimeout(1500);
      const biome = await page.evaluate(findGrove, index);
      console.log(tag, 'biome', biome);
      if (!biome) return;
      await page.evaluate(i => NMS.setLocalSunAltitude(i, 40), index);
      await snap(`${tag}-walk`);
      await page.evaluate(() => NMS.lookYaw(120));
      await snap(`${tag}-walk-turn`);
      await page.evaluate(i => {
        const ref = NMS.referenceState(), l = Math.hypot(...ref.playerLocal), p = NMS._planet(i);
        NMS.teleport(i, (ref.terrainRadius - p.R + 40) / p.R, { dir: ref.playerLocal.map(v => v / l), horizon: true, pitch: -0.2 });
      }, index);
      await snap(`${tag}-40m`);
    };
    const home = await page.evaluate(() => NMS.planets().map(p => ({ i: p.i, type: p.type, isMoon: p.isMoon })));
    const exotic = home.find(p => p.type === 'exotic');
    if (exotic) await visit('exotic', exotic.i);
    await page.evaluate(() => { NMS.teleport(0, 6); });
    await page.waitForTimeout(3000);
    await page.evaluate(() => NMS.warpToStar('MW-0001'));
    await page.waitForFunction(() => NMS.stats()?.state !== 'warp' && NMS.planets().some(b => b.type === 'toxic'), null, { timeout: 150000 });
    await page.waitForTimeout(4000);
    const foreign = await page.evaluate(() => NMS.planets().map(p => ({ i: p.i, type: p.type, isMoon: p.isMoon })));
    const toxic = foreign.find(p => p.type === 'toxic');
    if (toxic) await visit('toxic', toxic.i);
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
if (errors.size) { console.error([...errors].join('\n')); process.exitCode = 1; }
