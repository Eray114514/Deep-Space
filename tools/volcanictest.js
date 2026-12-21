import assert from 'node:assert/strict';
import { Vector3, Vector4, Quaternion, Group } from 'three';
import { VolcanicPlumes } from '../src/volcanic-plumes.js';
import { evaluateTripodPad, GEAR_PADS } from '../src/ship-landing.js';
import { TerrainHeightField } from '../src/terrain-height-field.js';

const dir = new Vector3(0, 1, 0), forward = new Vector3(0, 0, -1);
const field = Object.assign(Object.create(TerrainHeightField.prototype), {
  R: 5000000, fullMaxFreq: 800, seaLevel: -300, hAmp: 1000, liquid: 'lava', hasLiquid: true,
  seaRadius: 4999700, height: () => 0, surfaceRadius: () => 5000000,
  localPositionToWorld: (p, out) => out.copy(p), frameOrientation: new Quaternion(),
});
const evaluate = () => evaluateTripodPad(field, dir, forward, { horizonQuat: (_d, _f, q) => q.identity() });
assert.ok(evaluate()?.landable);
for (const [x, z] of [[0, 0], ...GEAR_PADS, [0, 19.6]]) {
  field.meltAt = d => Math.hypot(d.x * field.R - x, d.z * field.R - z) < .02 ? .78 : 0;
  assert.equal(evaluate(), null, 'unsafe at ' + [x, z]);
}
delete field.meltAt;
field.crust = { vents: [{ x: 0, y: 1, z: 0, extent: .001, age: 0 }] };
field.nB = field.nA = { noise: () => .8 };
field.pal = {};
const out = new Vector4();
field.extrasAt(dir, 0, 800, out);
assert.equal(out.w, field.meltAt(dir, 0));
assert.equal(field.biomeAt(dir, 0), 'ember');
assert.equal(evaluate(), null);
field.crust.vents[0].age = .95;
assert.equal(field.biomeAt(dir, 0), 'ash');
assert.ok(evaluate()?.landable);
const vent = field.crust.vents[0];
field.sunDirLocal = dir;
field.group = new Group();
Object.assign(vent, { peak: 3200, age: 0 });
const plume = new VolcanicPlumes(field);
const camera = new Vector3(0, field.R+5000, 10000);
plume.update(camera.clone().multiplyScalar(3), 1);
assert.equal(field.group.children.length, 0);
plume.update(camera, 1);
assert.ok(plume.pool.some(p => p.visible));
assert.ok(plume.map.image.data.some((x,i) => i%4 === 3 && x > 120));
const allocated = plume.pool.length;
for (let i = 0; i < 10; i++) plume.update(camera, 10);
assert.equal(plume.pool.length, allocated);
plume.update(camera.clone().multiplyScalar(3), 1);
assert.ok(plume.pool.every(p => !p.visible));
plume.dispose();
assert.equal(field.group.children.length, 0);
console.log('PASS vent cooling, material, biome, gear, ramp clearance and plume reuse');
