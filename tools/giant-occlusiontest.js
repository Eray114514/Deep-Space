// The cloud shells of the two sunlit moons used to shine through the
// fully opaque giant. Test the final composite with and without those
// shells, including a positive control where the moon is above the limb.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { PNG } from 'pngjs';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { startServer } from './server.js';

const out = 'test-results/universe-scale/occultation';
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('http://127.0.0.1:' + port +
    '/?nohero=1&renderer=webgpu&freeze=1&quality=ultra&fsr=quality&time=0');
  await page.waitForFunction(() => window.NMS?.booted && NMS.startupGates().systemBuilt && NMS.frame() > 10,
    null, { timeout: 180000 });
  await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
  await page.evaluate(() => {
    const { universe, nav } = NMS._internals;
    const star = universe.starById('MW-0903');
    nav.pos.copy(star.pos).add(new NMS._THREE.Vector3(0, 0, 3e11));
    const sys = universe.setSystem(star, false, { fadeInPlanets: false });
    for (const id of ['planet-2', 'planet-2-moon-0', 'planet-2-moon-2']) {
      if (!sys.bodyById.has(id)) sys.buildBody(id);
    }
    const p = sys.bodyById.get('planet-2');
    NMS.setTime(1);
    NMS.shipVisible(false);
    NMS.setAdaptiveQualityLocked(true);
    window.alignMoon = (index, exposed) => {
      const m = sys.bodyById.get('planet-2-moon-' + index);
      const axis = p.posUniv.clone().sub(m.posUniv).normalize();
      const pole = p.localOffsetToWorld(p.ringNormalLocal.clone());
      if (exposed) axis.addScaledVector(pole, 1.4).normalize();
      const dir = p.worldOffsetToLocal(axis);
      NMS.teleport(sys.planets.indexOf(p), 19938600 / p.R, { dir: dir.toArray() });
      NMS.setPosition(...nav.pos.toArray(), ...m.posUniv.toArray());
      window.shells = m.cloudBands.map(band => band.mesh.material);
      return window.shells.length;
    };
  });
  const shot = async name => {
    const start = await page.evaluate(() => NMS.frame());
    await page.waitForFunction(f => NMS.frame() > f + 24, start);
    const png = PNG.sync.read(await page.screenshot({ path: out + '/' + name + '.png' }));
    const pixels = [];
    for (let y = 438; y < 462; y++) {
      for (let x = 788; x < 812; x++) {
        const i = 4 * (y * png.width + x);
        pixels.push(png.data[i], png.data[i + 1], png.data[i + 2]);
      }
    }
    return pixels;
  };
  for (const [index, exposed] of [[0, false], [2, false], [2, true]]) {
    const name = 'moon-' + index + (exposed ? '-sky' : '-behind');
    assert.ok(await page.evaluate(args => window.alignMoon(...args), [index, exposed]));
    await page.waitForTimeout(index ? 1000 : 5000);
    const on = await shot(name);
    await page.evaluate(() => { for (const m of window.shells) m.visible = false; });
    const off = await shot(name + '-off');
    await page.evaluate(() => { for (const m of window.shells) m.visible = true; });
    const changed = on.filter((v, i) => Math.abs(v - off[i]) > 50).length;
    console.log(name, changed);
    assert.ok(exposed ? changed > 30 : changed < 10, 'Unexpected satellite cloud visibility at ' + name);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.close();
}
