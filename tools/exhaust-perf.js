// GPU cost of the HALCYON VII exhaust at 2560x1440 on the hardware GPU.
//
// The shared pass timer (tools/webgpu-world/pass-timings.js: WebGPU timestamp
// queries, WebGL timer queries) times the pass that draws the ship, with the
// plumes hidden and with them shown, in alternation.  To lift the difference
// clear of the timer noise the "shown" state draws COPIES pairs of the same
// volumes on top of each other; the difference divided by COPIES is the cost
// of the one pair the game draws.
//
//   node tools/exhaust-perf.js [webgpu|webgl] [--view game,rear34,throat]
//                              [--rounds 4] [--copies 4] [--ms 2500]
import { mkdir, writeFile } from 'node:fs/promises';
import { measurePasses } from './webgpu-world/pass-timings.js';
import { startServer } from './server.js';
import { CHASE_MOUNT_Y, CHASE_MOUNT_Z } from '../src/halcyon/ship/ships/halcyon.js';
import { EXHAUST_SHAPE } from '../src/halcyon/ship/exhaust-shape.js';
import { launchWebGPUHardwareBrowser, launchHardwareBrowser, resolveSystemChromePath } from './browser.js';

const args = process.argv.slice(2);
const backend = args[0] === 'webgl' ? 'webgl' : 'webgpu';
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const rounds = Number(option('rounds', 4));
const copies = Number(option('copies', 4));
const sampleMs = Number(option('ms', 2500));
const VIEWS = {
  game: [0, 0, 0, CHASE_MOUNT_Z, 0, -CHASE_MOUNT_Y],
  rear34: [-34, 22, 0, 36, 0, -1],
  low: [-18, 3, 0, 34, -2, 1.5],
  nozzle: { eye: [11.5, 2.6, 24.5], aim: EXHAUST_SHAPE.origin },
  throat: { eye: [6.9, 1.5, 31], aim: EXHAUST_SHAPE.origin },   // camera inside the plume
};
const views = option('view', 'game,rear34,nozzle,throat').split(',').filter((k) => VIEWS[k]);
const CASES = [
  ['vacuum cruise', 0, { speed: 4.2e5, warp: 0, boost: 0 }],
  ['vacuum boost', 0, { speed: 6.5e5, warp: 0, boost: 1 }],
  ['air boost', 0.8, { speed: 6.5e5, warp: 0, boost: 1 }],
];

function enableTimestamps() {
  if (!globalThis.GPUAdapter) return;
  const request = GPUAdapter.prototype.requestDevice;
  GPUAdapter.prototype.requestDevice = function (descriptor = {}) {
    if (this.features.has('timestamp-query')) {
      const features = new Set(descriptor.requiredFeatures);
      features.add('timestamp-query');
      descriptor = { ...descriptor, requiredFeatures: [...features] };
    }
    return request.call(this, descriptor);
  };
}

const { server, port } = await startServer(0);
const options = { headless: true, args: ['--disable-gpu-vsync', '--disable-frame-rate-limit', '--enable-webgpu-developer-features'] };
const browser = backend === 'webgpu' ? await launchWebGPUHardwareBrowser(options)
  : await launchHardwareBrowser({ ...options, executablePath: resolveSystemChromePath() });
if (!browser) throw new Error('A hardware browser is required for the exhaust cost measurement.');

const page = await browser.newPage({ viewport: { width: 2560, height: 1440 } });
page.on('pageerror', (e) => console.error('PAGEERROR:', String(e).split('\n')[0]));
await page.addInitScript(enableTimestamps);
await page.goto(`http://127.0.0.1:${port}/?renderer=${backend}&nolock=1&nohero=1&farflora=0&time=0&freeze=1`);
await page.waitForFunction('window.NMS?.booted', null, { timeout: 240000 });
await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
const info = await page.evaluate(async (count) => {
  NMS.setAdaptiveQualityLocked(true);
  NMS.resetAdaptiveQuality();
  NMS.teleport(0, 0.13, { horizon: true, pitch: -0.27 });
  const { ship } = NMS._internals;
  const rig = ship.ext.exhaust;
  const extra = [];
  for (let i = 1; i < count; i++) {
    for (const mesh of rig.meshes) {
      const copy = new NMS._THREE.Mesh(mesh.geometry, mesh.material);
      copy.position.copy(mesh.position);
      copy.scale.copy(mesh.scale);
      copy.renderOrder = mesh.renderOrder;
      copy.frustumCulled = false;
      copy.visible = false;
      mesh.parent.add(copy);
      extra.push(copy);
    }
  }
  window.__exhaust = { pose: null, state: null, air: 0, on: false };
  const update = ship.update.bind(ship);
  ship.update = (dt, nav, ...rest) => {
    update(dt, nav, ...rest);
    const pose = window.__exhaust.pose;
    if (!pose) return;
    const q = nav.quat;
    const Q = q.constructor, V = ship.group.position.constructor;
    if (pose.eye) {
      const eye = new V(...pose.eye), aim = new V(...pose.aim);
      const localCamera = new NMS._THREE.Matrix4().lookAt(eye, aim, new V(0, 1, 0));
      const orient = new Q().setFromRotationMatrix(localCamera).invert();
      ship.group.quaternion.copy(q).multiply(orient);
      ship.group.position.copy(eye).negate().applyQuaternion(ship.group.quaternion);
      return;
    }
    const rad = Math.PI / 180;
    const rel = new Q().setFromAxisAngle(new V(1, 0, 0), pose[1] * rad)
      .multiply(new Q().setFromAxisAngle(new V(0, 1, 0), pose[0] * rad))
      .multiply(new Q().setFromAxisAngle(new V(0, 0, 1), pose[2] * rad));
    ship.group.quaternion.copy(q).multiply(rel);
    ship.group.position.set(pose[4], pose[5], -pose[3]).applyQuaternion(q);
  };
  const engineFx = ship.updateEngineFx.bind(ship);
  ship.updateEngineFx = (dt, speed, warp, boost) => {
    const forced = window.__exhaust.state;
    if (!forced) return engineFx(dt, speed, warp, boost);
    ship.airDensity = window.__exhaust.air;
    engineFx(dt, forced.speed, forced.warp, forced.boost);
    const mask = rig.meshes[0].layers.mask;
    for (const mesh of rig.meshes) mesh.visible = window.__exhaust.on;
    for (const copy of extra) {
      copy.layers.mask = mask;
      copy.visible = window.__exhaust.on;
    }
  };
  let adapter = '';
  if (navigator.gpu) {
    const a = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    adapter = a ? [a.info.vendor, a.info.architecture, a.info.description].join(' ').trim() : '';
  }
  const canvas = NMS._renderer.domElement;
  return { backend: NMS.stats().rendererBackend, adapter, viewport: [innerWidth, innerHeight],
    drawingBuffer: [canvas.width, canvas.height], foregroundOnly: ship.foregroundOnly };
}, copies);
console.log(JSON.stringify(info));
await page.waitForTimeout(6000);

const median = (values) => [...values].sort((a, b) => a - b)[values.length >> 1];
const results = [];
for (const view of views) {
  await page.evaluate((pose) => { window.__exhaust.pose = pose; }, VIEWS[view]);
  for (const [label, air, state] of CASES) {
    await page.evaluate((next) => { Object.assign(window.__exhaust, next, { on: false }); }, { air, state });
    await page.waitForTimeout(2500);
    const deltas = {};
    const base = {};
    for (let i = 0; i < rounds; i++) {
      await page.evaluate(() => { window.__exhaust.on = false; });
      await page.waitForTimeout(250);
      const off = await page.evaluate(measurePasses, sampleMs);
      await page.evaluate(() => { window.__exhaust.on = true; });
      await page.waitForTimeout(250);
      const on = await page.evaluate(measurePasses, sampleMs);
      for (const key of Object.keys(on)) {
        if (!off[key]) continue;
        (deltas[key] ||= []).push((on[key].medianMs - off[key].medianMs) / copies);
        (base[key] ||= []).push(off[key].medianMs);
      }
    }
    // every timed pass is listed: the one that holds the ship moves, the rest are the noise floor
    const row = { view, state: label };
    for (const key of Object.keys(deltas)) {
      const sorted = [...deltas[key]].sort((a, b) => a - b);
      row[key] = { passMs: +median(base[key]).toFixed(3), exhaustMs: +median(deltas[key]).toFixed(3),
        minMs: +sorted[0].toFixed(3), maxMs: +sorted.at(-1).toFixed(3) };
    }
    results.push(row);
    console.log(JSON.stringify(row));
  }
}
await mkdir('test-results/exhaust', { recursive: true });
await writeFile(`test-results/exhaust/perf-${backend}.json`,
  JSON.stringify({ info, rounds, copies, sampleMs, results }, null, 2));
await browser.close();
server.close();
