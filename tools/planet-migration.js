// Compare frozen distributions on identical IDs as well as today's classes.
// Run after planet-baseline.js and planet-compare.js for both output directories.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { compare, quantile } from './planet-similarity.js';
import { makeRng } from '../src/rng.js';

const [before, after] = process.argv.slice(2);
const read = async (dir, name) => JSON.parse(await readFile(dir + '/' + name + '.json'));
async function open(dir) {
  const catalogue = await read(dir, 'catalogue');
  const { fingerprint, samples } = await read(dir, 'coarse');
  const sim = await read(dir, 'similarity');
  assert.equal(fingerprint, catalogue.summary.fingerprint);
  assert.equal(sim.fingerprint, fingerprint);
  const c = new Map(catalogue.rows.map(r => [r.key, r]));
  const rows = new Map(samples.map(({ key, samples }) => {
    const { projected, holdout } = c.get(key);
    return [key, { key, type: projected[0], holdout, features: samples[0].features }];
  }));
  return { c, rows, neighbours: await read(dir, 'neighbours'), sim };
}
const a = await open(before), b = await open(after);
assert.deepEqual([...a.c.keys()].sort(), [...b.c.keys()].sort());
assert.deepEqual([...a.rows.keys()].sort(), [...b.rows.keys()].sort());
for (const [key, r] of b.c) {
  const prev = a.c.get(key);
  assert.equal(prev.parent, r.parent, key);
  assert.equal(prev.holdout, r.holdout, key);
  assert.equal(prev.landable, r.landable, key);
}
assert.equal(a.sim.threshold, b.sim.threshold);
const threshold = a.sim.threshold;
const lush = table => [...table.rows.values()].filter(r => r.type === 'lush').map(r => r.key);
const prev = lush(a), next = lush(b);
const summary = (table, keys) => {
  const worlds = keys.map(k => table.rows.get(k));
  const nearest = compare(worlds).nearest;
  const dist = values => [.1, .5, .9].map(q => quantile(values, q));
  const measures = Object.fromEntries(['relief', 'water', 'forest', 'grass', 'steepSlope', 'trough', 'patchEdges']
    .map(name => [name, dist(worlds.map(w => w.features[name]))]));
  const onLand = worlds.filter(r => r.features.water < 1).map(r =>
    (r.features.forest + r.features.grass) / (1 - r.features.water));
  return { count: keys.length, neighbour: dist(nearest.map(r => r.distance)), ...measures, onLand: dist(onLand) };
};
const result = {
  threshold, before: summary(a, prev), sameTargets: summary(b, prev), now: summary(b, next),
  entered: next.filter(key => a.rows.get(key).type !== 'lush'),
  left: prev.filter(key => b.rows.get(key).type !== 'lush'),
};
function incidences(data, field, limit) {
  const pairs = data.neighbours.holdout[field], bySystem = new Map();
  for (const p of pairs) {
    const key = p.a.split('/')[0];
    if (!bySystem.has(key)) bySystem.set(key, [0,0]);
    const cell = bySystem.get(key);
    if (p.distance <= limit) cell[0]++;
    cell[1]++;
  }
  return bySystem;
}
function paired(field, limit) {
  const old = incidences(a, field, limit), current = incidences(b, field, limit);
  const ids = [...old.keys()].sort();
  assert.deepEqual([...current.keys()].sort(), ids);
  const rate = (m, sample) => {
    let count = 0, hits = 0;
    for (const id of sample) { const cell = m.get(id); hits += cell[0]; count += cell[1]; }
    return hits / count;
  };
  // Paired block bootstrap on systems, not correlated individual moons.
  const rng = makeRng('migration:1:' + field), differences = [];
  for (let i = 0; i < 2000; i++) {
    const sample = ids.map(() => ids[Math.floor(ids.length*rng())]);
    differences.push(rate(current, sample)-rate(old, sample));
  }
  return { systems: ids.length, from: rate(old, ids), to: rate(current, ids),
    change95: [.025, .975].map(p => quantile(differences, p)) };
}
// A secondary check of the effect of the new sampling noise on BOTH
// populations. Never replace the frozen decision threshold with this value.
const sensitivity = { threshold: b.sim.calibration.p95 };
for (const field of ['nearest','siblings']) {
  result[field] = paired(field, threshold);
  sensitivity[field] = paired(field, sensitivity.threshold);
}
result.sensitivity = sensitivity;
await writeFile(after + '/migration.json', JSON.stringify(result, null, 2));
console.log(JSON.stringify({ ...result, entered: result.entered.length, left: result.left.length }));
