import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { GalaxyCatalog, flightCatalog } from '../src/galaxy-layout.js';
import { blindParent, census, fixtures, holdout, seed, survey } from './planet-census.js';
import { sphere, largestPatch, measureBody, sampleSurface } from './planet-survey.js';
import { vector, distance, compare, uniquePairs } from './planet-similarity.js';

const records = flightCatalog(new GalaxyCatalog(seed)).records.slice(0, 3);
const { rows, summary } = census(records);
assert.equal(summary.fingerprint, census(records.slice().reverse()).summary.fingerprint);
assert.ok(records.every(s => !holdout(s.id)));
const family = census([new GalaxyCatalog(seed).getSystem(blindParent.split('/')[0])]).rows;
assert.ok(family.every(r => r.holdout));
assert.deepEqual(family.filter(r => r.body.parentId === blindParent.split('/')[1]).map(r => r.key).sort(),
  fixtures.filter(key => key.startsWith(blindParent + '-moon-')));
assert.deepEqual(summary.invalid, []);
const home = rows.find(r => r.key === '0,0,0/planet-0');
assert.equal(home.body.radius, 2500000);
const moon = rows.find(r => r.key === 'MW-0002/planet-7-moon-0');
const probe = [home, moon, rows.find(r => r.key === 'MW-0001/planet-0-moon-0')];
const measured = await survey(probe, 256, [0], 2);
assert.deepEqual(measured, probe.map(r => measureBody(r, 256)));
for (const { samples: [s] } of measured) {
  assert.equal(Object.values(s.shares).reduce((a, b) => a + b), 256);
  assert.ok(s.features.waterPatch <= s.features.water);
}
const { adj, points } = sphere(256);
assert.equal(largestPatch(points.map(() => true), adj), 1);
assert.ok(points.every(p => Math.abs(p.length() - 1) < 1e-12));
assert.ok(Math.abs(points.reduce((sum, p) => sum + p.y ** 2, 0) / points.length - 1 / 3) < .0001);
assert.equal(largestPatch([1, 0, 1, 1], [[1], [0, 2], [1, 3], [2]]), .5);

// Rotating the physical field and its sampling frame together must preserve
// every measurement. Rotating only the samples estimates integration error.
function synthetic(angle, amplitude = 1200, liquid = 'water') {
  const axis = new Vector3(Math.cos(angle), 0, -Math.sin(angle));
  return { R: 600000, fullMaxFreq: 4096, hasLiquid: true, seaLevel: 0, liquid,
    height: d => amplitude * d.dot(axis), biomeAt: () => 'rock', pal: { slopeLo: .05, slopeHi: .3 } };
}
const sample = (p, phase) => sampleSurface(p, 256, phase).features;
const hills = sample(synthetic(0), 0), base = vector(hills);
assert.equal(distance(base, vector({ ...hills, color: 'blue', name: 'changed', seed: 29 })), 0);
assert.deepEqual(hills, sample(synthetic(.87), .87));
assert.ok(Math.abs(hills.water - .5) < .02);
assert.equal(sample(synthetic(0, 1200, 'ice'), 0).water, 0);
assert.ok(distance(base, vector(sample(synthetic(0), .87))) < distance(base, vector(sample(synthetic(0, 10), 0))));
assert.throws(() => vector({}), /Missing feature/);

const data = Array.from({ length: 60 }, (_, i) => ({
  key: 'id' + i, parent: i < 4 ? 'one' : null,
  features: { ...hills, relief: (i * 371) % 521, steepSlope: i % 7 / 30 },
}));
const { nearest, siblings } = compare(data);
assert.equal(siblings.length, 6);
assert.equal(nearest.length, data.length);
assert.deepEqual(nearest, compare(data.slice().reverse()).nearest);
for (const pair of nearest) {
  const a = vector(data.find(r => r.key === pair.a).features);
  assert.equal(pair.distance, Math.min(...data.filter(r => r.key !== pair.a).map(r => distance(a, vector(r.features)))));
}
assert.equal(uniquePairs([{ a: 'x', b: 'y' }, { a: 'y', b: 'x' }]).length, 1);
console.log('PASS: catalogue order, physical survey, worker parity, controls and exact neighbours');
