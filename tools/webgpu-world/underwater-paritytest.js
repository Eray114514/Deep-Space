// Parity test for UnderwaterSystem.shaftMat (src/underwater.js ->
// src/webgpu/world/materials/underwater-wgsl.js).
//
// Note: UnderwaterSystem.snowMat and sprayMat render on THREE.Points with
// variable gl_PointSize and gl_PointCoord; WgslWorldRenderer currently skips
// non-Mesh objects and WebGPU point-list has no point size/coord, so those two
// remain blocked on renderer point-sprite support.
import assert from 'node:assert/strict';
import { runWorldParity, report } from './world-parity.js';

const diveView = `(() => {
  const { universe } = NMS._internals;
  NMS.setTimeFrozen(true);
  for (let i = 0; i < universe.system.planets.length; i++) {
    if (NMS.dive(i)) break;
  }
})()`;

const makeSelect = ({ time, strength, color, tilt }) => `(scene, THREE) => {
  const { underwaterEffects, camera } = NMS._internals;
  const { shaftGroup, shaftMesh, shaftMat } = underwaterEffects;
  shaftGroup.visible = true;
  shaftMesh.visible = true;
  const up = new THREE.Vector3(0, 1, 0);
  const axis = new THREE.Vector3(${tilt[0]}, ${tilt[1]}, ${tilt[2]}).normalize();
  const camQ = camera.getWorldQuaternion(new THREE.Quaternion());
  shaftGroup.position.set(0, 0, 0);
  shaftGroup.quaternion.copy(camQ).multiply(new THREE.Quaternion().setFromUnitVectors(up, axis));
  shaftGroup.updateMatrixWorld(true);
  shaftMat.uniforms.uTime.value = ${time};
  shaftMat.uniforms.uStrength.value = ${strength};
  shaftMat.uniforms.uColor.value.setRGB(${color[0]}, ${color[1]}, ${color[2]});
  return [shaftMesh];
}`;

const cases = [
  {
    name: 'underwater-shafts-day',
    view: diveView,
    select: makeSelect({ time: 4.25, strength: 0.92, color: [0.32, 0.82, 0.92], tilt: [0.22, 0.95, -0.20] }),
  },
  {
    name: 'underwater-shafts-deep',
    view: diveView,
    select: makeSelect({ time: 17.6, strength: 0.55, color: [0.18, 0.54, 0.78], tilt: [-0.30, 0.91, 0.28] }),
  },
];

for (const cfg of cases) {
  const result = await runWorldParity({ ...cfg, width: 640, height: 360, settle: 2000 });
  report(result);
  assert.ok(result.stats[2].range > 0.002 && result.stats[3].range > 0.05,
    `${cfg.name}: shafts must render non-zero signal`);
}
