// Hold the actual presented frame as terrain and water stream independently.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
const output = 'test-results/webgpu-world/surface-streaming';
await mkdir(output, { recursive: true });
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = callback => raf(function tick(time) {
      if (window.holdStreamingFrame) raf(tick);
      else callback(time);
    });
  });
  await page.goto(`http://127.0.0.1:${port}/?renderer=webgpu&quality=high&time=0&freeze=1&nolock=1&nohero=1&farflora=0&buildms=25`);
  await page.waitForFunction(() => window.NMS?.booted, null, { timeout: 180000 });
  await page.evaluate(() => {
    const { renderer, nodePipeline } = NMS._internals;
    const submit = nodePipeline.submitFrame.bind(nodePipeline);
    nodePipeline.submitFrame = work => {
      const render = (options = {}) => submit(draw => work(frame => draw({ ...frame, ...options })));
      const ok = render();
      if (window.captureStreamingFrame && ok !== false) {
        window.captureStreamingFrame = false;
        window.holdStreamingFrame = true;
        window.redrawStreamingFrame = render;
      }
      return ok;
    };
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 540;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    window.captureSurface = options => {
      window.redrawStreamingFrame(options);
      ctx.drawImage(renderer.domElement, 0, 0, canvas.width, canvas.height);
      const { data } = ctx.getImageData(0, 0, 960, 540);
      let peak = 0;
      for (let y = 285; y < 485; y++) {
        let count = 0;
        for (let x = 805; x < 947; x++) {
          const i = 4 * (y * 960 + x);
          // A slightly inclined water chord straddles adjacent pixel rows.
          const crest = Math.max(data[i-3840], data[i], data[i+3840]);
          if (crest > 47 && crest - Math.max(data[i-15360], data[i+15360]) > 24) count++;
        }
        peak = Math.max(peak, count);
      }
      return { peak, image: canvas.toDataURL() };
    };
    NMS.teleport(0, 0.13, { horizon: true, pitch: -0.27 });
    NMS.shipViewDebug.setViewMode('cockpit');
  });
  await page.waitForTimeout(1700);
  await page.evaluate(() => {
    if (!NMS.land(0, 0, 'meadow') || !NMS.faceShip()) throw new Error('Meadow pad unavailable');
    window.captureStreamingFrame = true;
  });
  const waitHeld = () => page.waitForFunction(() => window.holdStreamingFrame, null, { polling: 50, timeout: 90000 });
  async function save(name, options) {
    const { peak, image } = await page.evaluate(options => window.captureSurface(options), options);
    await writeFile(`${output}/${name}.png`, Buffer.from(image.split(',')[1], 'base64'));
    return peak;
  }
  await waitHeld();
  await save('parked-coarse');
  const pad = await page.evaluate(() => {
    const { ship } = NMS._internals, planet = ship.parkedPlanet;
    const dir = ship.parkedLocal.clone().normalize(), sample = {};
    const displayed = planet.lod.renderedRadiusAt(dir, sample);
    const contact = planet.surfaceRadius(dir);
    return { cell: sample.cellSize, error: contact - displayed, offset: planet.terrainMaterial.userData.wgslWorld.landingPad.w };
  });
  await save('parked-uncorrected', { parkedShip: null });
  assert.ok(pad.cell > 40 && Math.abs(pad.error) > 0.1, JSON.stringify(pad));
  assert.ok(Math.abs(pad.error - pad.offset) < 0.001, JSON.stringify(pad));
  await page.evaluate(() => {
    window.holdStreamingFrame = false;
    if (!NMS._internals.universe.system.planets.some((_,i) => NMS.dive(i))) throw new Error('Dive unavailable');
  });
  await page.waitForFunction(() => NMS.stats().terrainChunks > 650, null, { timeout: 90000 });
  await page.evaluate(() => { window.captureStreamingFrame = true; });
  await waitHeld();
  await save('dive');
  await page.evaluate(() => {
    const p = NMS._internals.ship.parkedPlanet;
    p.terrainMaterial.visible = false;
    // Level-one water chords viewed from beneath the near-water patch leave
    // the same grazing slit that appears before the seabed arrives in play.
    const visit = node => {
      if (node.mesh) node.mesh.visible = node.level === 1;
      for (const child of node.children || []) visit(child);
    };
    for (const root of p.waterLod.roots) {
      if (!root.children) p.waterLod.createChildren(root);
      for (const child of root.children) if (!child.mesh) p.waterLod.buildNodeMesh(child);
      visit(root);
    }
  });
  const exposed = await save('dive-uncovered', { underwater: false });
  const fixed = await save('dive-coarse');
  console.log({ pad, brightPixelsAcross142: { exposed, fixed } });
  assert.ok(exposed > 100 && fixed < 30, `horizon pixels ${exposed} / ${fixed}`);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.close();
}
