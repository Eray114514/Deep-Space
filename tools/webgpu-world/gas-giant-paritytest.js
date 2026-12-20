// Compare the shared gas and ice giant weather field on both backends.
// node tools/webgpu-world/gas-giant-paritytest.js [case-substring]
import { runWorldParity, report } from './world-parity.js';

const giantView = (starId, altFactor = 2.2) => `(() => {
  const { universe, nav } = NMS._internals;
  const star = universe.starById(${JSON.stringify(starId)});
  if (!star) throw new Error('Star not found: ' + ${JSON.stringify(starId)});
  nav.pos.copy(star.pos).add(new NMS._THREE.Vector3(0, 0, 3e11));
  universe.setSystem(star, false, { fadeInPlanets: false });
  universe.system.buildBody(star.id === 'MW-0002' ? 'planet-7' : 'planet-3');
  const idx = universe.system.planets.findIndex((p) => p.isGasGiant && p.ring);
  if (idx < 0) throw new Error('No ringed GasGiant in ' + ${JSON.stringify(starId)});
  NMS.setTime(0);
  NMS.teleport(idx, ${altFactor}, { dir: universe.system.planets[idx].sunDirLocal.toArray() });
})()`;

const select = `(scene) => {
  const gg = NMS._internals.universe.system.planets.find((p) => p.isGasGiant && p.ring);
  return gg?.mesh ? [gg.mesh] : [];
}`;

const CASES = [
  { name: 'gas-giant-ringed', view: giantView('MW-0002'), settle: 3000, select },
  { name: 'ice-giant-ringed', view: giantView('MW-0001'), settle: 3000, select },
];

const only = process.argv[2];
let pass = true;
for (const c of CASES) {
  if (only && !c.name.includes(only)) continue;
  pass = report(await runWorldParity({ ...c, query: '&time=0&freeze=1' })) && pass;
}
console.log(pass ? 'gas-giant parity: PASS' : 'gas-giant parity: FAIL');
if (!pass) process.exitCode = 1;
