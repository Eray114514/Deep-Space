// World-material parity self-test: RainSystem ShaderMaterials (rain-drops and
// rain-splashes in src/weather/rain.js, ported in
// src/webgpu/world/materials/rain-wgsl.js) through the capture-replay
// framework (world-parity.js).
//   node tools/webgpu-world/rain-paritytest.js [case-substring]
import { runWorldParity, report } from './world-parity.js';

const rainView = (pitch) => `(() => {
  NMS.land(0, 0, 'meadow');
  NMS.setSunAltitude(0, 28, { faceSun: true });
  NMS.setWeatherFixture(0, 'storm');
  const { walkCtl, weatherEffects } = NMS._internals;
  walkCtl.pitch = ${pitch};
  weatherEffects.rainFx.level = 1;
})()`;

const selectRain = (which) => `(scene) => {
  const { rainFx } = NMS._internals.weatherEffects;
  rainFx.level = 1;
  rainFx.uniforms.uRain.value = 1;
  rainFx.group.visible = true;
  const meshes = [];
  if (${JSON.stringify(which)}.includes('drops')) {
    rainFx.drops.visible = true;
    meshes.push(rainFx.drops);
  }
  if (${JSON.stringify(which)}.includes('splashes')) {
    rainFx.splashes.visible = true;
    meshes.push(rainFx.splashes);
  }
  return meshes;
}`;

const CASES = [
  {
    name: 'rain-drops',
    view: rainView(-0.10),
    settle: 4500,
    select: selectRain(['drops']),
  },
  {
    name: 'rain-splashes',
    view: rainView(-0.58),
    settle: 4500,
    select: selectRain(['splashes']),
  },
  {
    name: 'rain-combined',
    view: rainView(-0.32),
    settle: 4500,
    select: selectRain(['drops', 'splashes']),
  },
];

const only = process.argv[2];
let pass = true;
for (const c of CASES) {
  if (only && !c.name.includes(only)) continue;
  pass = report(await runWorldParity(c)) && pass;
}
console.log(pass ? 'rain parity: PASS' : 'rain parity: FAIL');
