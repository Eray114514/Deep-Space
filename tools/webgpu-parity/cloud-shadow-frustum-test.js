import assert from 'node:assert/strict';
import { Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { cloudShadowInView } from '../../src/webgpu/post/cloud/lite-cloud-pass.js';

const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 200);
const u = Object.fromEntries(Object.entries({
  uShellTop: 14000, uShellDepth: 1000, uShellBase: 13000, uLiftMax: 3500,
  uCameraLocal: new Vector3(), uCameraWorld: new Matrix4(), uWorldToLocal: new Matrix4(),
  uInvProjection: camera.projectionMatrixInverse,
}).map(([name, value]) => [name, { value }]));

const eye = u.uCameraLocal.value;
// GPU rays reconstruct distance beyond the camera's far plane.
eye.set(0, 0, 1e6);
assert.equal(cloudShadowInView(u, camera), true);
eye.negate();
assert.equal(cloudShadowInView(u, camera), false);
eye.set(0, 0, -17000); // inside the lifted deck's ground-shadow fade
assert.equal(cloudShadowInView(u, camera), true);

camera.setViewOffset(1600, 900, 0, 0, 900, 700);
u.uCameraWorld.value.makeRotationY(0.71).setPosition(7e9, 8e9, 9e9);
u.uWorldToLocal.value.makeRotationZ(-0.49);
const radius = 13000 + 3500 + 2600;
const ray = new Vector3(), tangent = new Vector3();
let checked = 0;
for (const distance of [4e4, 1e6, 1e8]) {
  for (const x of [-1, -0.5, 0, 0.5, 1]) for (const y of [-1, 0, 1]) {
    ray.set(x, y, 1).applyMatrix4(camera.projectionMatrixInverse)
      .transformDirection(u.uCameraWorld.value).transformDirection(u.uWorldToLocal.value);
    tangent.set(0, 1, 0).cross(ray).normalize();
    // The chosen pixel ray grazes the shadow receiver sphere.
    eye.copy(ray).multiplyScalar(-distance).addScaledVector(tangent, radius - 1);
    assert.ok(cloudShadowInView(u, camera), `culled a receiver at ${x},${y}, distance ${distance}`);
    checked++;
  }
}
console.log(`Cloud shadow visibility passed ${checked} grazing rays, lifted receivers and far clipping`);
