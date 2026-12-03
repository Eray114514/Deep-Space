// World-material parity self-test: the three star layers (star-wgsl.js)
// through the capture-replay framework (world-parity.js). Each layer alone
// close to the star (granulation, prominences and corona near field), then
// all three together from far away (corona far-field glare and streak).
// The WGSL ports are compared in their legacy look (?star=legacy): the
// default WebGPU star is a light source on purpose (src/star-look.js).
//   node tools/webgpu-world/star-paritytest.js [case-substring]
import { runWorldParity, report } from './world-parity.js';

const NEAR = 'NMS.approachStar(0, 3)';
const FAR = 'NMS.approachStar(0, 40)';

const byName = (...names) => `(scene) => {
  const names = ${JSON.stringify(names)};
  const meshes = [];
  scene.traverse((o) => { if (o.isMesh && names.includes(o.name)) meshes.push(o); });
  return meshes;
}`;

const CASES = [
  { name: 'star-photosphere', view: NEAR, select: byName('star-photosphere') },
  { name: 'star-prominences', view: NEAR, select: byName('star-prominences') },
  { name: 'star-corona', view: NEAR, select: byName('star-corona') },
  { name: 'star-far', view: FAR, select: byName('star-photosphere', 'star-prominences', 'star-corona') },
];

const only = process.argv[2];
let pass = true;
for (const c of CASES) {
  if (only && !c.name.includes(only)) continue;
  pass = report(await runWorldParity({ ...c, query: '&star=legacy' })) && pass;
}
console.log(pass ? 'star parity: PASS' : 'star parity: FAIL');
