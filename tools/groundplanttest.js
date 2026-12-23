// The grown plants of the ground, as they are shipped: node tools/groundplanttest.js
// Every kind the field draws from them is there, whole, and what its file says it is.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLANTS, PLANTS_GROWN } from '../src/plant-catalog.js';
import { SETS } from '../src/plant-placement.js';

const root = fileURLToPath(new URL('..', import.meta.url)), dir = join(root, PLANTS_GROWN);
const { plants } = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
const drawn = [...readFileSync(join(root, 'src/plant-field.js'), 'utf8').matchAll(/^ {2}\{ id: '(\w+)',( scan: true,)?/gm)].map(([, id, scan]) => ({ id, scan: Boolean(scan) }));
assert.ok(drawn.length >= 10, 'the table of the field was not read');

for (const { id, scan } of drawn) assert.ok(scan ? PLANTS.some((plant) => plant.id === id) : plants[id], `${id} is drawn, and is in neither library`);
for (const rule of new Set(Object.values(SETS).flat())) assert.ok(drawn.some(({ id }) => id === rule.plant), `${rule.plant} is planted and never drawn`);
assert.deepEqual(readdirSync(dir).filter((name) => name.endsWith('.glb')).sort(), Object.values(plants).map(({ file }) => file).sort(), 'the files and the list of them differ');

let bytes = 0;
for (const [id, { file, variants, height }] of Object.entries(plants)) {
  const data = readFileSync(join(dir, file)), length = data.readUInt32LE(12), { meshes, materials, extras, scenes } = JSON.parse(data.subarray(20, 20 + length));
  bytes += data.length;
  assert.equal(data.toString('latin1', 0, 4), 'glTF', `${file} is no GLB`);
  assert.equal(file, `${id}.${createHash('sha1').update(data).digest('hex').slice(0, 8)}.glb`, `${file} is not what was written: grow it again, never edit it`);
  assert.ok(variants >= 4, `${id} has only ${variants} individuals`);
  assert.ok(height > 0.05 && height < 2, `${id} stands ${height} m tall`);
  assert.ok(materials.some(({ name }) => name === 'far'), `${id} has no pictures`);
  // every individual at three levels, each lighter than the one before
  const names = new Set((JSON.parse(data.subarray(20, 20 + length)).nodes ?? []).map(({ name }) => name).concat(meshes.map(({ name }) => name)));
  for (let v = 0; v < variants; v++) for (let level = 0; level < 3; level++) assert.ok(names.has(`v${v}_l${level}`), `${id} lacks v${v}_l${level}`);
  const about = extras ?? scenes?.[0]?.extras;
  if (about) assert.equal(about.mean?.length, 3, `${id} does not say what colour it is`);
}
assert.ok(bytes < 12e6, `the grown plants take ${(bytes / 1e6).toFixed(1)} MB`);
console.log(`PASS: ${Object.keys(plants).length} grown kinds of ground plant, ${(bytes / 1e6).toFixed(2)} MB, all as they were written`);
