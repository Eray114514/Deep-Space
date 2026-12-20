// World-material parity: the planet analytic cloud deck (applyCloudField in
// src/shaders-webgl.js, port src/webgpu/world/materials/cloud-field-wgsl.js)
// through the capture-replay framework (world-parity.js).
//   node tools/webgpu-world/cloud-field-paritytest.js [orbit|remote|near|legacy]
// All cases use 居里星 (home system planet index 2: ocean world, two decks).
// The game hides the active planet's decks behind the lite cloud pass, so the
// view pins both decks visible; `near` also pins the opacities planet.js
// sets at volumeBlend 0.5 (0.88 * 0.5, 0.28 * 0.5). Time is frozen at hour 0;
// the weather atlases are replayed byte-for-byte (captureTexels).
//   orbit   whole planet from 1.4 R above the sunlit side: lower + upper
//           deck, synoptic weather (localLayer low / high)
//   near    7.5 km above the sea between the synoptic decks (lower ~2-6 km,
//           upper 11.2 km), looking along the horizon: lower deck front
//           faces below, upper deck back faces above, both half-transparent
//   legacy  the 'cumulus' weather fixture: non-synoptic decks (uLocalLayer 0,
//           RGBA8 atlases, unshifted shells with relief), 0.6 R oblique
import { runWorldParity, report } from './world-parity.js';

const INDEX = 2;

function deckView({ altitude, pitch = null, fixture = null, opacity = null, sunMix = 0.55 }) {
  return `(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const frame = () => new Promise(requestAnimationFrame);
    NMS.setTimeFrozen(true);
    NMS.setTime(0);
    const p = NMS._internals.universe.system.planets[${INDEX}];
    if (!p?.cloudMesh || !p.cloudMesh2) throw new Error('planet ${INDEX} lacks two cloud decks');
    ${fixture ? `NMS.setWeatherFixture(${INDEX}, '${fixture}');` : ''}
    const T = NMS._THREE;
    const dir = p.sunDirLocal.clone().lerp(new T.Vector3(0.3, 0.55, -0.4).normalize(), ${sunMix}).normalize();
    NMS.teleport(${INDEX}, ${altitude}, { dir: dir.toArray()${pitch === null ? '' : `, horizon: true, pitch: ${pitch}`} });
    const opacity = ${JSON.stringify(opacity)};
    for (const [k, mesh] of [p.cloudMesh, p.cloudMesh2].entries()) {
      Object.defineProperty(mesh, 'visible', { configurable: true, get: () => true, set() {} });
      if (opacity) Object.defineProperty(mesh.material, 'opacity', { configurable: true, get: () => opacity[k], set() {} });
    }
    await frame(); await frame();
    await sleep(3000);
  })()`;
}

const CASES = {
  orbit: deckView({ altitude: 1.4 }),
  remote: deckView({ altitude: 16, sunMix: 0.9 }),
  near: deckView({ altitude: 7500 / 560000, pitch: 0.04, opacity: [0.44, 0.14] }),
  legacy: deckView({ altitude: 0.6, fixture: 'cumulus', sunMix: 0.3 }),
};

const select = `() => {
  const p = NMS._internals.universe.system.planets[${INDEX}];
  return [p.cloudMesh, p.cloudMesh2];
}`;

const only = process.argv[2];
let ok = true;
for (const [key, view] of Object.entries(CASES)) {
  if (only && only !== key) continue;
  const result = await runWorldParity({
    name: `cloud-field-${key}`, view, select, settle: 3000,
    captureTexels: ['uWeatherSystem', 'uSurfaceAtlas'],
  });
  ok = report({ ...result, view: `居里星 decks, ${key}` }) && ok;
}
if (!ok) process.exitCode = 1;
