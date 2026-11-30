// World-material parity self-test: GasGiant's patched MeshStandardMaterial
// (src/gas-giant-webgl.js, ported in gas-giant-wgsl.js) through the
// capture-replay framework (world-parity.js).
//
// Tests both a ringed gas giant (MW-0002 拉里萨星) and a ringed ice giant
// (MW-0001 德尔斐星).
//
// Note on anisotropy: makeBands() sets map.anisotropy = 4, while
// WgslWorldRenderer.sampler() (src/webgpu/world/wgsl-mesh.js) does not yet
// forward texture.anisotropy to GPUDevice.createSampler({ maxAnisotropy }).
// The `*-aniso1` cases align both backends to anisotropy = 1 to verify pure
// shader/lighting/ring-shadow parity; the `*-ringed` cases keep the unmodified
// anisotropy = 4 and will pass once wgsl-mesh.js forwards maxAnisotropy.
//   node tools/webgpu-world/gas-giant-paritytest.js [case-substring]
import { runWorldParity, report } from './world-parity.js';

const giantView = (starId, altFactor = 2.2) => `(() => {
  const { universe } = NMS._internals;
  const star = universe.starById(${JSON.stringify(starId)});
  if (!star) throw new Error('Star not found: ' + ${JSON.stringify(starId)});
  universe.setSystem(star, false, { fadeInPlanets: false });
  const idx = universe.system.planets.findIndex((p) => p.isGasGiant && p.ring);
  if (idx < 0) throw new Error('No ringed GasGiant in ' + ${JSON.stringify(starId)});
  NMS.teleport(idx, ${altFactor});
})()`;

const select = (forceAniso1) => `(scene) => {
  const gg = NMS._internals.universe.system.planets.find((p) => p.isGasGiant && p.ring);
  if (!gg?.mesh) return [];
  if (${forceAniso1}) {
    gg.terrainMaterial.map.anisotropy = 1;
    gg.terrainMaterial.map.needsUpdate = true;
  }
  return [gg.mesh];
}`;

const CASES = [
  { name: 'gas-giant-aniso1', view: giantView('MW-0002', 2.2), settle: 3000, select: select(true) },
  { name: 'ice-giant-aniso1', view: giantView('MW-0001', 2.2), settle: 3000, select: select(true) },
  { name: 'gas-giant-ringed', view: giantView('MW-0002', 2.2), settle: 3000, select: select(false) },
  { name: 'ice-giant-ringed', view: giantView('MW-0001', 2.2), settle: 3000, select: select(false) },
];

const only = process.argv[2];
let pass = true;
for (const c of CASES) {
  if (only && !c.name.includes(only)) continue;
  pass = report(await runWorldParity(c)) && pass;
}
console.log(pass ? 'gas-giant parity: PASS' : 'gas-giant parity: FAIL');
