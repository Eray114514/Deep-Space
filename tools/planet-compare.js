// Run after planet-baseline.js. Preserve the baseline directory when changing the generator.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { blindParent, census, fixtures, hash, survey } from './planet-census.js';
import { metric, compare, uniquePairs, quantile, vector, distance } from './planet-similarity.js';

const out = process.argv[2] || 'test-results/planet-generation/current';
const save = (name, data) => writeFile(out + '/' + name + '.json', JSON.stringify(data, null, 2) + '\n');
const coarse = JSON.parse(await readFile(out + '/coarse.json'));
const { rows, summary } = census();
assert.equal(summary.fingerprint, coarse.fingerprint);
const byKey = new Map(rows.map(r => [r.key, r]));
const worlds = coarse.samples.map(({ key, samples }) => {
  const { systemId, holdout, body } = byKey.get(key);
  return { key, holdout, type: body.type, temp: body.equilibriumK, features: samples[0].features,
    parent: body.parentId && systemId + '/' + body.parentId };
});
assert.equal(worlds.length, summary.landable);
const selected = new Map();
function select(key, reason) {
  if (!selected.has(key)) selected.set(key, []);
  selected.get(key).push(reason);
}

for (const key of fixtures) select(key, 'baseline');
const groups = {};
const pairs = [];
const calibration = [];
for (const partition of ['development', 'holdout']) {
  const set = worlds.filter(r => r.holdout === (partition === 'holdout'));
  const { nearest, siblings } = compare(set);
  groups[partition] = { nearest, siblings };
  const shortlist = uniquePairs(nearest).slice(0, 40);
  pairs.push(...shortlist, ...siblings.slice(0, 12));
  for (const { a, b } of [...shortlist, ...siblings.slice(0, 12)]) {
    select(a, 'close');
    select(b, 'close');
  }
  for (const [type, subset] of Object.entries(Object.groupBy(set, r => r.type))) {
    const ordered = subset.sort((a, b) => a.features.relief - b.features.relief);
    for (const q of [0, .5, 1]) select(ordered[Math.floor((ordered.length - 1) * q)].key, type + '-' + q);
    if (partition === 'development') {
      // Fixed hash order, unrelated to distance. Estimate the noise floor on
      // different meridians, independently of the selected nearest neighbours.
      const ids = subset.map(r => r.key).sort((a, b) => hash(a).localeCompare(hash(b))).slice(0, 6);
      for (const key of ids) {
        select(key, 'calibrate');
        calibration.push(key);
      }
    }
  }
  for (const t of [190, 215, 235, 330, 350, 620]) {
    const pool = set.filter(r => Boolean(r.parent) === (t === 215));
    for (const sign of [-1, 1]) {
      const match = pool.filter(r => sign * (r.temp - t) >= 0)
        .sort((a, b) => Math.abs(a.temp - t) - Math.abs(b.temp - t))[0];
      if (match) select(match.key, 'threshold-' + t);
    }
  }
  select(nearest.at(-1).a, 'isolated');
  select(nearest[Math.floor(nearest.length / 2)].a, 'median');
  const family = partition === 'development' ? 'MW-0002/planet-7' : blindParent;
  pairs.push(...siblings.filter(r => r.parent === family && !pairs.includes(r)));
  // A deliberately different relief pair to check sensitivity without using colour.
  const sorted = set.slice().sort((a, b) => a.features.relief - b.features.relief);
  const a = sorted[0].key, b = sorted.at(-1).key;
  select(a, 'contrast');
  select(b, 'contrast');
  pairs.push({ a, b, control: true });
}

const keys = [...selected.keys()];
const fine = await survey(keys.map(key => byKey.get(key)), metric.fineCount, metric.phases);
await save('refined', fine.map(r => ({ ...r, reasons: selected.get(r.key) })));
const high = new Map(fine.map(r => [r.key, r.samples.map(s => vector(s.features))]));
const noise = calibration.map(key => distance(...high.get(key)));
const reference = process.argv[3] && JSON.parse(await readFile(process.argv[3], 'utf8'));
if (reference) assert.deepEqual(reference.metric, metric, 'Changed metric, rebaseline both builds');
// Freeze the 48-world development P95 from MILKY-038 at 689a8e92.
const threshold = reference?.threshold ?? 0.0447368049739836;
const details = pairs.map(pair => {
  const a = high.get(pair.a), b = high.get(pair.b);
  const phases = a.map((v, i) => distance(v, b[i]));
  return { ...pair, holdout: byKey.get(pair.a).holdout, phases,
    worst: Math.max(...phases), withinNoise: Math.max(...phases) <= threshold };
}).sort((a, b) => a.worst - b.worst);
const stats = values => ({ n: values.length, p10: quantile(values, .1), median: quantile(values, .5),
  p90: quantile(values, .9) });
const result = { metric, fingerprint: summary.fingerprint, threshold,
  calibration: { ...stats(noise), p95: quantile(noise, .95), pass: noise.filter(d => d <= threshold).length },
  refined: fine.length, partitions: {}, details };
for (const [name, data] of Object.entries(groups)) {
  const candidates = details.filter(p => p.holdout === (name === 'holdout') && !p.parent && !p.control);
  const sameParent = Object.values(Object.groupBy(data.siblings, pair => pair.parent));
  result.partitions[name] = {
    nearest: stats(data.nearest.map(p => p.distance)), siblingPairs: stats(data.siblings.map(p => p.distance)),
    siblingGroups: stats(sameParent.map(g => quantile(g.map(p => p.distance), .5))),
    refinedNearest: stats(candidates.map(p => p.worst)), withinNoise: candidates.filter(p => p.withinNoise).length,
  };
}
await save('neighbours', groups);
await save('similarity', result);
const picks = details.find(p => !p.holdout && !p.control && !p.parent);
const referenceSites = [picks.a, picks.b, ...['isolated', 'median'].map(reason =>
  keys.find(key => !byKey.get(key).holdout && selected.get(key).includes(reason)))];
await save('selection', referenceSites.map((key, i) => ({ id: ['pair-a', 'pair-b', 'isolated', 'median'][i], key })));
await save('blind', fixtures.filter(key => key.startsWith(blindParent + '-moon-'))
  .map((key, i) => ({ id: 'blind-' + i, key })));
console.log(JSON.stringify({ ...result, details: undefined }, null, 2));
console.log(referenceSites);
