// node tools/planet-baseline.js [out]   Run without competing GPU captures.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { flightCatalog, GalaxyCatalog } from '../src/galaxy-layout.js';
import { auditScale } from './universe-scale-audit.js';
import { catalogueRow, census, seed, survey } from './planet-census.js';
import { typeReads } from './planet-type-reads.js';

const out = process.argv[2] || 'test-results/planet-generation/current';
const start = performance.now();
await mkdir(out, { recursive: true });
const save = (name, value) => writeFile(out + '/' + name + '.json', JSON.stringify(value) + '\n');
const records = flightCatalog(new GalaxyCatalog(seed)).records;
const { summary, rows } = census(records);
assert.equal(summary.fingerprint, census(records.slice().reverse()).summary.fingerprint);
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
console.log(summary);
await save('catalogue', { commit, summary, fieldOrder: ['type', 'radiusM', 'renderOrbitM', 'periodHours'],
  rows: rows.map(catalogueRow) });
await save('orbits', auditScale().live);
await save('type-reads', await typeReads());
const solid = rows.filter(r => r.body.landable);
const samples = await survey(solid, 256);
await save('coarse', { fingerprint: summary.fingerprint, samples });
console.log('Sampled', solid.length, 'solid bodies in', Math.round(performance.now() - start), 'ms');
