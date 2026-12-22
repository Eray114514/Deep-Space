// World-material parity: the planet analytic cloud deck (applyCloudField in
// src/shaders-webgl.js, port src/webgpu/world/materials/cloud-field-wgsl.js)
// through the capture-replay framework (world-parity.js).
//   node tools/webgpu-world/cloud-field-paritytest.js
// It uses 居里星 (home system planet index 2: ocean world, two decks) with the
// 'cumulus' weather fixture: non-synoptic decks (uLocalLayer 0, RGBA8 atlases,
// unshifted shells with relief), 0.6 R oblique. The decks of a synoptic world
// are left out: on WebGPU they grow the clouds of the volume pass, on WebGL
// they cut the forecast into plain clumps.
// The game hides the active planet's decks behind the lite cloud pass, so the
// view pins both decks visible. Time is frozen at hour 0; the weather atlases
// are replayed byte-for-byte (captureTexels).
import { runWorldParity, report } from './world-parity.js';

const INDEX = 2;

const view = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const frame = () => new Promise(requestAnimationFrame);
  NMS.setTimeFrozen(true);
  NMS.setTime(0);
  const p = NMS._internals.universe.system.planets[${INDEX}];
  if (!p?.cloudMesh || !p.cloudMesh2) throw new Error('planet ${INDEX} lacks two cloud decks');
  NMS.setWeatherFixture(${INDEX}, 'cumulus');
  const T = NMS._THREE;
  const dir = p.sunDirLocal.clone().lerp(new T.Vector3(0.3, 0.55, -0.4).normalize(), 0.3).normalize();
  NMS.teleport(${INDEX}, 0.6, { dir: dir.toArray() });
  for (const mesh of [p.cloudMesh, p.cloudMesh2]) {
    Object.defineProperty(mesh, 'visible', { configurable: true, get: () => true, set() {} });
  }
  await frame(); await frame();
  await sleep(3000);
})()`;

const select = `() => {
  const p = NMS._internals.universe.system.planets[${INDEX}];
  return [p.cloudMesh, p.cloudMesh2];
}`;

const result = await runWorldParity({
  name: 'cloud-field', view, select, settle: 3000,
  captureTexels: ['uWeatherSystem', 'uSurfaceAtlas'],
});
if (!report({ ...result, view: '居里星 decks, cumulus fixture' })) process.exitCode = 1;
