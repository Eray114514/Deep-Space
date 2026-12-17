import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { Planet } from '../src/planet.js';
import { TerrainHeightField } from '../src/terrain-height-field.js';
import { carveDrainage, channelAt, REACH_STRIDE, routeRunoff } from '../src/terrain-drainage.js';
import { canonicalHomeBody } from './canonical-planet-fixture.js';

// Two tributaries, one below its downstream sill. The marine solve must
// cross that pass, whereas the dry low point retains its own catchment.
const links = [[1], [0,2,3], [1,4], [1,5], [2], [3]];
const heights = Float64Array.of(-1, 25, 16, 44, 500, 300);
const wet = routeRunoff(links, heights, false);
assert.deepEqual([...wet.parent], [-1,0,1,1,2,3]);
assert.deepEqual([...wet.area], [6,5,2,2,1,1]);
assert.ok(wet.deposit[2] > 0);
const dry = routeRunoff(links, heights, true);
assert.equal(dry.parent[2], -1);
assert.equal(dry.area[2], 2);
for (const flow of [wet, dry]) {
  let total = 0;
  for (const [i,j] of flow.parent.entries()) {
    if (j >= 0) assert.ok(flow.spill[i] > flow.spill[j]);
    else total += flow.area[i];
  }
  assert.equal(total, heights.length);
}

// A flat coastal reach fed by a small headwater. Neither coarse terrain
// nor fine terrain may dam the main channel or cut the adjacent high ridge.
const flat = { noise: () => 0 };
const reach = {
  hasLiquid: true, seaLevel: 0, nA: flat, nB: flat, nD: flat, _channel: {},
  drainage: { size: 1, step: 0.02, depth: 300, offsets: [0,1], entries: [0],
    reaches: [1,0,0, 0,0.02,0, 2500,0.008,0.65,0, 50,0,0.175] },
};
assert.equal(reach.drainage.reaches.length, REACH_STRIDE);
for (const cap of [80, 550, 50000]) {
  const centre = t => new Vector3(1,0.02*t,0).normalize();
  assert.ok(carveDrainage(reach, centre(0), 55, cap) > 0);
  for (let k = 3; k <= 10; k++) {
    assert.ok(carveDrainage(reach, centre(k/10), 55, cap) < 0);
    assert.ok(carveDrainage(reach, centre(k/10), 800, cap) > 0);
  }
  const bank = t => channelAt(reach, new Vector3(1,0.02*t,0.00094).normalize()).mouth;
  assert.ok(bank(0.8) > bank(0.3));
}

const { spec, tuning } = canonicalHomeBody();
// The ordinary planet must generate its own network without either survey.
const make = () => new Planet({ ...spec, tuning: { radiusMeters: tuning.radiusMeters },
  posUniv: new Vector3(), deferRoots: true });
const p = make(), other = make();
assert.deepEqual(p.drainage, other.drainage);
other.dispose();
const snapshot = p.createTerrainSnapshot();
const worker = TerrainHeightField.fromSnapshot(snapshot);
const { reaches, entries, offsets } = p.drainage;
assert.ok(reaches.length > 1000 && entries.length > 0);
assert.equal(offsets.at(-1), entries.length);
snapshot.drainage.reaches.fill(NaN);
assert.deepEqual(worker.drainage.reaches, reaches);
assert.notEqual(worker.drainage.entries.buffer, entries.buffer);

// At one set of positions ignore the spatial index entirely. Missing a
// warped channel on a bin boundary would open cracks across worker tiles.
const full = TerrainHeightField.fromSnapshot(p.createTerrainSnapshot());
const all = Uint32Array.from({ length: reaches.length/REACH_STRIDE }, (_, i) => i*REACH_STRIDE);
Object.assign(full.drainage, { size: 1, offsets: [0,all.length], entries: all });
const d = new Vector3();
let active = 0, fans = 0, mouths = 0, crossings = 0;
const samples = [];
for (let i = 0; i < 8192; i++) {
  const y = 1 - 2*(i+0.5)/8192, r = Math.sqrt(1-y*y), a = i*2.39996323;
  d.set(r*Math.cos(a), y, r*Math.sin(a));
  const flow = channelAt(p, d);
  if (flow.valley > 0.02) active++;
  if (flow.fan > 0.01) fans++;
  if (flow.mouth > 0.01) mouths++;
  if (i%7 === 0) {
    // Bypass both levels of culling for the reference sample.
    Object.assign(full._channel, { source: full.drainage, cell: 0, local: all, cx: d.x, cy: d.y, cz: d.z });
    const raw = channelAt(full, d);
    for (const k of ['valley','bed','fan','mouth']) assert.equal(flow[k], raw[k]);
  }
  const cap = [80, 330, 2100, p.fullMaxFreq][i%4];
  samples.push([d.clone(), cap, p.height(d,cap), p.landMoisture(d)]);
}
for (const [dir, cap, height, moisture] of samples.reverse()) {
  assert.equal(worker.height(dir,cap), height);
  assert.equal(worker.landMoisture(dir), moisture);
}
assert.ok(active > 100 && fans > 10 && mouths > 0);
for (const sign of [-1,1]) for (let k = -500; k <= 500; k++) {
  const sample = eps => d.set(1,k/500,sign*(1+eps)).normalize();
  const a = channelAt(p,sample(-1e-10)).valley;
  const b = channelAt(worker,sample(1e-10)).valley;
  assert.ok(Math.abs(a-b) < 1e-5);
  if (a > 0.05) crossings++;
}
assert.ok(crossings > 0);

// Walk back and forth across local candidate changes. Compare against
// a cold lookup at each point, including both edges of a tributary.
for (let i = 0; i < reaches.length; i += REACH_STRIDE*51) {
  const centre = new Vector3().fromArray(reaches, i);
  const tangent = new Vector3().fromArray(reaches, i+3).cross(centre).normalize();
  for (let j = -40; j <= 40; j++) {
    d.copy(centre).addScaledVector(tangent, p.drainage.step*j/70).normalize();
    worker._channel = {};
    const hot = channelAt(p, d), cold = channelAt(worker, d);
    for (const key of ['valley','bed','fan','mouth']) assert.equal(hot[key], cold[key]);
  }
}
p.dispose();
console.log('PASS: watershed routing, deposition, sphere seams and reversed worker queries',
  { active, fans, mouths, crossings });
