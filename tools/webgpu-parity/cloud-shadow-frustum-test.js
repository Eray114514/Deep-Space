import assert from 'node:assert/strict';
import { Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { cloudShadowInView, cloudShadowWedge } from '../../src/webgpu/post/cloud/lite-cloud-pass.js';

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

// Check the projected receiver wedge for every heading, including the
// angle wrap, looking along the light, and offset/jittered projections.
const left = new Vector3(), right = new Vector3();
const sx = new Vector3(1, 0, 0), sy = new Vector3(0, 0, 1);
u.uShadowX = { value: sx };
u.uShadowY = { value: sy };
u.uShadowExtent = { value: 25000 };
const jittered = { uInvProjection: { value: new Matrix4() }, uFullPixelAngle: { value: 0.001 } };
const texel = u.uShadowExtent.value / 512;
eye.set(800000, 900000, -400000);
u.uWorldToLocal.value.identity();
let active = 0, full = 0;
for (const offset of [false, true]) {
  if (!offset) camera.clearViewOffset();
  else camera.setViewOffset(1600, 900, 200, 80, 900, 700);
  jittered.uInvProjection.value.copy(u.uInvProjection.value);
  jittered.uInvProjection.value.elements[8] += 0.001;
  for (let i = 0; i < 32; i++) for (const pitch of [0, 0.34, 1.56, -1.56]) {
    u.uCameraWorld.value.makeRotationY(i * Math.PI / 16).multiply(new Matrix4().makeRotationX(pitch));
    cloudShadowWedge(u, jittered, left, right);
    if (!left.lengthSq()) {
      assert.equal(right.lengthSq(), 0);
      full++;
      continue;
    }
    active++;
    for (const view of [u, jittered]) for (let x = -1; x <= 1; x += 0.25) for (let y = -1; y <= 1; y += 0.25) {
      ray.set(x, y, 1).applyMatrix4(view.uInvProjection.value).transformDirection(u.uCameraWorld.value);
      for (const distance of [0, 1000, 70000, 1e6]) {
        const p = tangent.copy(eye).addScaledVector(ray, distance);
        const guard = 9 * texel + 40 * distance * jittered.uFullPixelAngle.value;
        for (const n of [left, right]) {
          assert.ok(p.dot(sx) * n.x + p.dot(sy) * n.y + n.z >= guard);
        }
      }
    }
  }
}
assert.ok(active >= 64 && full >= 64);
console.log('Cloud shadow filter coverage passed', { active, full });
