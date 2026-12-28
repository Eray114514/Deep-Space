// The grown plants of the ground, as they are shipped: node tools/groundplanttest.js
// Every kind the field draws from them is there, whole, and what its file says it is.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLANTS, PLANTS_GROWN } from '../src/plant-catalog.js';
import { SETS } from '../src/plant-placement.js';
import { CARD_KINDS, CARD_MODELS, CARD_TIERS } from '../src/plant-cards.js';

const root = fileURLToPath(new URL('..', import.meta.url)), dir = join(root, PLANTS_GROWN);
const { plants, cards } = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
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
  // (a climber is grown lying flat, as it lies on the bark: its height is how thick it is)
  assert.ok(height > (['ivy', 'shingle_plant'].includes(id) ? 0.02 : 0.05) && height < 2, `${id} stands ${height} m tall`);
  assert.ok(materials.some(({ name }) => name === 'far'), `${id} has no pictures`);
  // every individual at three levels, each lighter than the one before
  const names = new Set((JSON.parse(data.subarray(20, 20 + length)).nodes ?? []).map(({ name }) => name).concat(meshes.map(({ name }) => name)));
  for (let v = 0; v < variants; v++) for (let level = 0; level < 3; level++) assert.ok(names.has(`v${v}_l${level}`), `${id} lacks v${v}_l${level}`);
  const about = extras ?? scenes?.[0]?.extras;
  if (about) assert.equal(about.mean?.length, 3, `${id} does not say what colour it is`);
}
// The cards that stand for them further off: one picture and one table, of every kind that is sown there
{
  const table = readFileSync(join(dir, cards.file)), picture = readFileSync(join(dir, cards.picture)), named = (data) => createHash('sha1').update(data).digest('hex').slice(0, 8);
  bytes += table.length + picture.length;
  assert.equal(cards.file, `cards.${named(table)}.bin`, 'the table of the cards is not what was written: node tools/grow-ground-cards.mjs');
  assert.equal(cards.picture, `cards.${named(picture)}.webp`, 'the picture of the cards is not what was written');
  assert.deepEqual(readdirSync(dir).filter((name) => name.startsWith('cards.')).sort(), [cards.file, cards.picture].sort(), 'old cards lie about');
  assert.equal(cards.models.length, CARD_MODELS); let first = 0;
  for (const [k, model] of cards.models.entries()) {
    const kind = CARD_KINDS.find(({ id }) => id === model.id);
    assert.equal(kind.first + model.variant * CARD_TIERS.length + model.tier, k, 'the cards are out of order'); assert.equal(model.first, first); first += model.cards;
    assert.ok(model.cards > 2 && model.cards <= CARD_TIERS[model.tier].cards, `${model.id} has ${model.cards} cards`);
    if (plants[model.id]) assert.ok(kind.variants === plants[model.id].variants, `${model.id}: its cards are of ${kind.variants} individuals, its meshes of ${plants[model.id].variants}`);
  }
  assert.equal(table.length, first * 128); const numbers = new Float32Array(table.buffer.slice(table.byteOffset, table.byteOffset + table.length)); assert.ok(numbers.every(Number.isFinite));
}
assert.ok(bytes < 14.5e6, `the grown plants take ${(bytes / 1e6).toFixed(1)} MB`);
console.log(`PASS: ${Object.keys(plants).length} grown kinds of ground plant, ${(bytes / 1e6).toFixed(2)} MB, all as they were written`);
