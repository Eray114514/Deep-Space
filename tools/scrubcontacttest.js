import assert from 'node:assert/strict';
import { Vector3, Vector4 } from 'three';
import { ScrubContact } from '../src/vegetation/scrub-contact.js';

const desc = {}, planet = { terrainMaterial: { userData: { wgslWorld: desc } } };
const eye = new Vector3(0, 1200000, 0);
const offset = x => eye.clone().add(new Vector3(x, 0, 0));
const data = new Float32Array(24);
data[11] = data[17] = 1;
const field = {
  planet, radius: 500, stride: 1, shrubDensity: 1, origin: eye, boxCount: 0,
  cells: [{ origin: offset(120), data, contact: new Float32Array(1), seed: 126 }],
};
const scatter = { planet, shrubField: field };
const rocks = { planet, groundContacts: [{ root: offset(-60), contactRadius: 2 }] };
const chart = new ScrubContact(), u = new Vector4(), v = new Vector4();
function sample(camera, x) {
  chart.sync(camera, u, v);
  const delta = offset(x).sub(camera);
  const p = new Vector4(delta.x, delta.y, delta.z, 1);
  const { width, data } = chart.map.image;
  return data[Math.floor(p.dot(u) * width) + Math.floor(p.dot(v) * width) * width];
}
chart.update(scatter, rocks, eye, 0);
assert.equal(desc.scrub, chart);
const shrub = sample(eye, 120), rock = sample(eye, -60);
assert.ok(shrub > 100 && rock > 100);
assert.equal(sample(eye, 0), 0);
assert.equal(sample(offset(14.5), 120), shrub);
chart.sync(offset(2000), u, v);
assert.equal(u.lengthSq()+v.lengthSq(), 0);
chart.update(scatter, rocks, offset(39), 0);
assert.equal(sample(offset(39), 120), shrub);
assert.equal(sample(offset(39), -60), rock);
field.boxData = [120, 0, 0, 20, 1, 0, 0, 3, 0, 0, 1, 3];
field.boxCount = 1;
chart.update(scatter, rocks, eye, 0);
assert.equal(sample(eye, 120), 0);
assert.equal(sample(eye, -60), rock);
chart.update(scatter, rocks, eye, 800);
assert.equal(desc.scrub, null);
assert.equal(chart.map, null);
console.log('PASS: scrub and stone footprints survive rebasing and respect exclusions');
