// World-material parity self-test: the space backdrop (space-radiance-wgsl.js)
// through the capture-replay framework (world-parity.js).
//   node tools/webgpu-world/space-radiance-paritytest.js
import { runWorldParity, report } from './world-parity.js';

const select = `(scene) => {
  const meshes = [];
  scene.traverse((o) => { if (o.isMesh && o.name === 'space-radiance-background') meshes.push(o); });
  return meshes;
}`;
report(await runWorldParity({ name: 'space-radiance', view: 'deep-space', select }));
