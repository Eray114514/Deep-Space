// World-material parity self-test: SkyDome ShaderMaterial (src/effects.js,
// ported in src/webgpu/world/materials/sky-dome-wgsl.js) through the
// capture-replay framework (world-parity.js).
//   node tools/webgpu-world/sky-dome-paritytest.js [case-substring]
import { runWorldParity, report } from './world-parity.js';

// SkyDome lives on SKY_BACKDROP_LAYER (layer 4). Enable that layer on the main
// camera so both WebGL capture and WebGPU replay draw it with the same camera.
const SELECT = `(scene) => {
  const { camera } = NMS._internals;
  const sky = scene.children.find((o) => o?.isMesh && o.renderOrder === -7 && o.material?.uniforms?.uAlpha);
  if (!sky) return [];
  sky.visible = true;
  sky.material.depthTest = true; // as the sniper scope draws it: the WebGPU main view leaves the dome out
  camera.layers.mask |= sky.layers.mask;
  return [sky];
}`;

const CASES = [
  {
    name: 'sky-dome-day',
    view: `(() => {
      NMS.land(0, 0, 'meadow');
      NMS.setSunAltitude(0, 34, { faceSun: true });
      NMS._internals.walkCtl.pitch = 0.22;
    })()`,
    settle: 4000,
    select: SELECT,
  },
  {
    name: 'sky-dome-dusk',
    view: `(() => {
      NMS.land(0, 0, 'meadow');
      NMS.setSunAltitude(0, 3, { faceSun: true });
      NMS._internals.walkCtl.pitch = 0.04;
    })()`,
    settle: 4000,
    select: SELECT,
  },
  {
    name: 'sky-dome-lowflight',
    view: `(() => {
      NMS.teleport(0, 0.0022, { horizon: true, pitch: -0.05 });
    })()`,
    settle: 4000,
    select: SELECT,
  },
];

const only = process.argv[2];
let pass = true;
for (const c of CASES) {
  if (only && !c.name.includes(only)) continue;
  pass = report(await runWorldParity(c)) && pass;
}
console.log(pass ? 'sky-dome parity: PASS' : 'sky-dome parity: FAIL');
