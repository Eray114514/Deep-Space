// The ship moves under the kept sun maps, so it casts into a map of its own that
// is drawn every frame. Checked without a GPU: which map holds it, and that the
// ground under its shadow is found in that map on every frame of a low flight.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { WorldShadow } from '../src/webgpu/world/world-shadow.js';
import { WorldLights } from '../src/webgpu/world/lights.js';
import { LIGHTS_OFFSET as OFFSET, MAX_CASCADES } from '../src/webgpu/world/light-layout.js';

globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 1, RENDER_ATTACHMENT: 2, COPY_SRC: 4, COPY_DST: 8 };
const view = { createView: () => ({}), destroy() {} };
const device = { createTexture: () => ({ ...view }), createSampler: () => ({}),
  createCommandEncoder: () => ({ copyTextureToTexture() {}, finish() {} }), queue: { submit() {} } };

const material = new THREE.MeshBasicMaterial();
material.userData.wgslWorld = {};
const box = (size) => { const m = new THREE.Mesh(new THREE.BoxGeometry(size, size / 4, size), material); m.castShadow = true; return m; };
const hull = new THREE.Group(), part = box(12), rock = box(3);
hull.add(part);

// a world without spin, a hundred metres of ground under a sun at forty degrees
const centre = new THREE.Vector3(0, -800000, 0);
const body = { posUniv: centre, frameOrientation: new THREE.Quaternion(), bodyId: 'test',
  worldPositionToLocal: (p, out) => out.copy(p).sub(centre), worldOffsetToLocal: (v, out) => out.copy(v),
  localOffsetToWorld: (v, out) => out.copy(v) };
const sun = new THREE.DirectionalLight();
const up = new THREE.Vector3(0, 1, 0), toSun = new THREE.Vector3(Math.cos(0.7), Math.sin(0.7), 0);
sun.position.copy(toSun).multiplyScalar(4000);
sun.updateMatrixWorld(); sun.target.updateMatrixWorld();

const context = { origin: new THREE.Vector3(), body, hull, resolution: 1024, close: 3.5,
  splits: [20, 160, 1920], terrainRange: 0, terrainWeight: 0 };
sun.shadow.cascades = context;
const shadow = new WorldShadow(device), lights = new WorldLights();

const altitude = 16, speed = 84 / 60;
for (let frame = 0; frame < 40; frame++) {
  context.origin.set(0, altitude, -speed * frame);
  // camera-relative places: the ship ahead of the eye, a rock on the ground
  hull.position.set(0, -4, -24);
  rock.position.set(8, -altitude + 1.5, -40);
  hull.updateMatrixWorld(true); rock.updateMatrixWorld(true);
  const drawn = new Map();
  shadow.drawCascades(sun, context, [part, rock], (slice, target, candidates) => {
    drawn.set(slice, slice.gather(candidates).map((c) => c.mesh || c));
  });
  for (const [slice, casters] of drawn) {
    if (slice !== shadow.hull) assert.ok(!casters.includes(part), `frame ${frame}: the ship was cast into a kept map`);
  }
  assert.deepEqual(drawn.get(shadow.hull), [part], `frame ${frame}: the ship's map is drawn each frame and holds the ship only`);

  lights.f32.fill(0);
  lights.writeShadow(shadow);
  const layer = lights.u32[OFFSET.cascadeConfig / 4 + 2];
  assert.equal(layer, shadow.hullIndex, 'the shader reads the ship map on top of the slices');
  assert.ok(layer < MAX_CASCADES, 'and has a matrix slot of its own');
  const matrix = new THREE.Matrix4().fromArray(lights.f32, OFFSET.cascadeMatrices / 4 + 16 * layer);
  // where the sun ray through the ship meets the ground
  const ground = hull.position.clone().addScaledVector(toSun, -(altitude - 4) / toSun.dot(up));
  const at = ground.clone().applyMatrix4(matrix), ship = hull.position.clone().applyMatrix4(matrix);
  for (const v of [at.x, at.y, at.z]) assert.ok(v >= 0 && v <= 1, `frame ${frame}: ground outside the ship map (${at.toArray()})`);
  assert.ok(Math.hypot(at.x - ship.x, at.y - ship.y) < 1e-6 && at.z > ship.z, `frame ${frame}: the shadow does not lie under the ship`);
}
console.log('hull shadow: 40 frames, the ship is cast anew each frame and into no kept map');
