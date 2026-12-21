import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { Planet } from '../src/planet.js';
import { TerrainHeightField } from '../src/terrain-height-field.js';
import { classifySurface, climateAt, fillBasins } from '../src/surface-climate.js';
import { census, fixtures } from './planet-census.js';
import { deform } from '../src/crust.js';

// A depth tile in a deep ocean needs the surviving seamount, but no
// continental noise. Only the vent's own roughness may be sampled.
{
  const vent = { x: 1, y: 0, z: 0, age: 0, extent: .01, peak: 1000 };
  let samples = 0;
  const field = { hasLiquid: true, contAmp: 1000, crust: { domain: 4, strike: 17, vents: [vent] },
    nD: { noise() { samples++; return 0; } } };
  const result = {};
  deform(field, 1, 0, 0, -1000, Infinity, result);
  assert.equal(samples, 1);
  assert.equal(result.rise, 620);
  assert.equal(result.flow, 1);
  deform(field, 0, 0, 1, -1000, Infinity, result);
  assert.equal(samples, 1);
  assert.deepEqual(result, { rise: 0, fold: 0, scarp: 0, flow: 0 });
}

for (const beds of [[1], [1, 1, 2, 4], [-1, -.5, .1, .6, .69]]) {
  for (const volume of [0, .04, .5, 1, 8]) {
    const sea = fillBasins(beds, volume);
    assert.ok(Math.abs(sea.residual) < 1e-12);
    if (!volume) assert.equal(sea.coverage, 0);
    if (volume >= 8) assert.equal(sea.coverage, 1);
  }
}
for (const pressure of [0, .17, 1, 10]) {
  const pole = climateAt(267, Math.PI / 2, 1, 0, pressure);
  assert.ok(pole.winter < pole.local && pole.summer > pole.local);
  assert.deepEqual(pole, climateAt(267, Math.PI / 2, -1, 0, pressure));
  const steady = climateAt(267, 0, 1, 1000, pressure);
  assert.equal(steady.summer, steady.winter);
  if (!pressure) assert.deepEqual(steady, climateAt(267, 0, 1, 0, pressure));
}
const { rows } = census();
const shared = [new Set(), new Set()];
let checked = 0, refined = 0, worst = 0, resurfaced = 0;
const seen = new Set();
for (const { body, key, tuning } of rows) {
  if (!body.landable) continue;
  const { climate } = body.formation;
  assert.ok(climate.reason && Number.isFinite(climate.meanK), key);
  assert.equal(tuning.type ?? climate.dominant, body.type, key);
  if (key !== '0,0,0/planet-0') {
    shared[+body.isMoon].add(climate.dominant);
    const twin = { ...body, formation: { ...body.formation }, isMoon: !body.isMoon };
    assert.equal(classifySurface(twin, false), climate.dominant, key);
  }
  if (climate.sea) {
    const { residual, coverage, samples, areaError } = climate.sea;
    assert.ok(Math.abs(residual) < 1e-12 && areaError >= 0);
    if (Math.abs(coverage - .72) <= .09) assert.equal(samples, 512);
    if (samples === 512) refined++;
  }
  if (!fixtures.includes(key) && seen.has(body.type)) continue;
  const p = new Planet({ ...body, tuning, posUniv: new Vector3(), streamWeather: true, deferRoots: true });
  const worker = TerrainHeightField.fromSnapshot(structuredClone(p.createGridSnapshot()));
  const placement = TerrainHeightField.fromSnapshot(structuredClone(p.createTerrainSnapshot()));
  assert.equal(placement.liquid, p.liquid, key);
  for (const cutoff of [48, 350, p.fullMaxFreq]) {
    for (let i = 0; i < 80; i++) {
      const t = (i - 40) / 40;
      const d = new Vector3(i % 2 ? 1 : -1, i % 4 < 2 ? 1 : -1, t).normalize();
      const h = p.height(d, cutoff);
      assert.ok(Number.isFinite(h));
      assert.equal(worker.height(d, cutoff), h, key);
      if (p.liquid === 'lava') assert.equal(placement.biomeAt(d, h), p.biomeAt(d, h), key);
      assert.equal(worker.landMoisture(d, cutoff), p.landMoisture(d, cutoff), key);
      worst = Math.max(worst, Math.abs(p.height(d.setX(d.x + 1e-11).normalize(), cutoff) - h));
      checked++;
    }
  }
  if (body.type === 'ice' && p.crust) {
    const original = p.crust.retention;
    for (let i = 0; i < 80; i++) {
      const d = new Vector3().setFromSphericalCoords(1, Math.acos((i-39.5)/40), i*2.4);
      worker.crust.retention = 1;
      const old = worker.height(d, p.fullMaxFreq);
      worker.crust.retention = 0;
      if (Math.abs(old - worker.height(d, p.fullMaxFreq)) > 2) resurfaced++;
    }
    assert.equal(p.crust.retention, original, 'worker must own its crust');
  }
  seen.add(body.type);
}
assert.ok(resurfaced > 0, 'old scars must disappear on resurfaced ice');
assert.equal(seen.size, 8);
assert.deepEqual(shared[0], shared[1], 'both populations must span the same surface families');
assert.ok(worst < .01, String(worst));
console.log(JSON.stringify({ families: [...seen], checked, worst, refined, resurfaced }));
