import assert from 'node:assert/strict';
import { Quaternion, Vector3, Vector4 } from 'three';
import { ScrubContact } from '../src/vegetation/scrub-contact.js';
import { woodCharts } from '../src/vegetation/understorey-light.js';

const desc = {}, planet = { terrainMaterial: { userData: { wgslWorld: desc } }, group: { quaternion: new Quaternion() } };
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
// An outcrop adds its debris only to the material plane, directed
// towards the scan's local +Z, without spilling into grass shelter.
const cliff = { root: eye, asset: {role:'cliff', about:{size:[30,40,44]}},
  quaternion: new Quaternion(), turn:4, scale:1, contactRadius:22 };
rocks.groundContacts.push(cliff);
chart.update(scatter, rocks, offset(39), 0);
const { data: pixels, width, height } = chart.map.image;
assert.equal(height, 2*width);
assert.equal(sample(eye,-60), rock);
const debris = z => {
  chart.sync(eye,u,v);
  const delta = new Vector4(0,0,z,1);
  return pixels[Math.floor(delta.dot(u)*width) + (width+Math.floor(delta.dot(v)*width))*width];
};
assert.ok(debris(35) > 85 && debris(-35) === 0);
cliff.quaternion.setFromAxisAngle(new Vector3(0,1,0),Math.PI);
chart.update(scatter,rocks,eye,0);
assert.ok(debris(-35) > 85 && debris(35) === 0);
rocks.groundContacts.pop();
chart.update(scatter,rocks,offset(39),0);
assert.equal(debris(-35),0);
chart.update(scatter, rocks, eye, 800);
assert.equal(desc.scrub, null);
assert.equal(chart.map, null);
// The light under a wood is looked up by place, from the eye: in the planet's
// axes for what is planted in them, in the scene's for what only knows those.
desc.stands = { map: {}, u: new Vector4(1e-4, 0, 2e-5, 0.5), v: new Vector4(0, 3e-7, 1e-4, 0.5), range: new Vector4(1, 4200, 1e-4, 0) };
planet.group.quaternion.setFromAxisAngle(new Vector3(1, 2, -1).normalize(), 1.1);
woodCharts.update(planet, eye);
const place = new Vector3(31, -4, 57), turned = place.clone().applyQuaternion(planet.group.quaternion);
const on = (axis, p) => p.dot(axis) + axis.w;
for (const [axis, from] of [['uWoodStandU', desc.stands.u], ['uWoodStandV', desc.stands.v]]) {
  const truth = on(from, eye.clone().add(place));
  assert.ok(Math.abs(on(woodCharts.uniforms[axis].value, place) - truth) < 1e-9);
  assert.ok(Math.abs(on(woodCharts.world[axis].value, turned) - truth) < 1e-9);
}
console.log('PASS: scrub and stone footprints survive rebasing and respect exclusions');
