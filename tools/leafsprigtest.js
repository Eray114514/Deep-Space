// Real leaves (src/vegetation/procgen/leaf-*.js) stand where the cards of a
// plant stood, chosen by the number of a card's vertices: the table of sprigs,
// the cards and the leaves have to tell the same plant.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildTreeSpecies, disposeTreeSpecies, growOrder, packTree, treeEntries, unpackTree } from '../src/vegetation/tree-species.js';
import { SHRUBS } from '../src/vegetation/procgen/shrubs.js';
import { speciesByName } from '../src/vegetation/procgen/species.js';
import { makeRng } from '../src/rng.js';
import { growCushion } from '../src/vegetation/procgen/shrub-grower.js';
import { LEAF_FORMS, LEAF_SHAPES, drawLeafForm } from '../src/vegetation/procgen/leaf-form.js';
import { LEAF_SPRIGS, SPRIG_LEVELS, formOf, growLeafSprig, sprigMesh } from '../src/vegetation/procgen/leaf-sprig.js';

const color = (r, g, b) => new THREE.Color(r, g, b);
const trees = buildTreeSpecies({ seed: 'leaves', intSeed: 5, type: 'terran', climate: {} },
  { trunk: color(0.12, 0.08, 0.05), canopy: color(0.05, 0.1, 0.02), canopy2: color(0.09, 0.13, 0.03), crownRain: null, grass: color(0.1, 0.14, 0.03) }, { names: ['oak', 'fig', 'kapok', 'tier'] });
const wearers = [trees.shrub, ...treeEntries(trees)];
assert.ok(wearers.length > 1);
const levels = wearers.flatMap(({ name, geometries: { near, mid } }) => [[name, near], ...(mid !== near && mid.userData.sprigs ? [[`${name} further off`, mid]] : [])]);
assert.ok(levels.length > wearers.length);
for (const [name, geometry] of levels) {
  const { from, corners, count, spans, places, kind, texture } = geometry.userData.sprigs, { data } = texture.image, at = geometry.attributes.position;
  assert.ok(LEAF_SPRIGS[kind], `${name} wears a kind of leaf that can be grown`);
  assert.equal(from + corners * count, at.count, `${name}: the cards are the last of its vertices, as many to each`);
  let real = 0;
  for (let i = 0; i < count; i++) {
    const row = data.subarray(i * 16, i * 16 + 16), middle = [0, 1, 2].map((k) => row[k] + row[4 + k] * row[3] * 0.5), card = [0, 0, 0];
    for (let v = 0; v < corners; v++) for (let k = 0; k < 3; k++) card[k] += at.array[(from + i * corners + v) * 3 + k] / corners;
    // (close by a sprig has its foot on the wood, up to 0.45 of it from where its card has it)
    assert.ok(Math.hypot(...card.map((c, k) => c - middle[k])) < (corners === 6 ? 0.5 : 0.3) * row[3], `${name}: card ${i} is not where the table has it`);
    // a byte of sky and two of direction, exact in a 32-bit float
    assert.ok(Number.isInteger(row[11]) && row[11] >= 0 && row[11] < 2 ** 24);
    assert.ok(row[15] >= -1 && row[15] < 1);
    real += row[15] >= 0;
  }
  // no stick with leaves hangs in the air at arm's length
  if (geometry === trees.shrub.geometries.near) assert.equal(geometry.userData.sprigs.loose, 0, `${name}: sprigs on no wood`);
  // a bough close to the eye comes apart into twigs, which lie where it lay
  const boughs = count - real, twigs = places.length / 8 - real;
  assert.equal(twigs, corners === 6 ? 6 * boughs : 0, `${name}: a bough without its twigs`);
  assert.equal(spans.reduce((sum, [, n]) => sum + n, 0), real + twigs, `${name}: every card but the boughs has a sprig`);
  assert.ok(real > 0.85 * count);
  for (let i = 0; i < places.length; i += 8) {
    const id = places[i + 5];
    assert.equal(Math.fround(places[i + 4]), data[id * 16 + 15], `${name}: the list and the table disagree about sprig ${id}`);
    assert.ok(id < count === places[i + 4] >= 0 && places[i + 4] >= -2);
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(data[id * 16 + k] + data[id * 16 + 4 + k] * data[id * 16 + 3] * 0.5 - places[i + k]) < 1e-3);
  }
}
disposeTreeSpecies(trees);

for (const kind of Object.keys(LEAF_SPRIGS)) {
  for (let variant = 0; variant < 4; variant++) {
    let last = Infinity;
    for (let level = 0; level < SPRIG_LEVELS; level++) {
      const sprig = growLeafSprig(kind, variant), mesh = sprigMesh(sprig, level, LEAF_SPRIGS[kind].card), triangles = mesh.index.length / 3, points = mesh.position.length / 3;
      // (a sprig of a dozen leaves has none to spare past one flake to each, and the first flakes of leaves as long as
      // an arm stand in for their blades while those are being drawn: they have an outline, and pay for it)
      assert.ok(triangles < 0.75 * last || (level === 4 && LEAF_SPRIGS[kind].rows && triangles <= 2 * last) || (level > 4 && triangles <= last && (LEAF_SPRIGS[kind].flakes || sprig.leaves.length < 48)), `${kind} ${variant}: level ${level} is no lighter than the one before`);
      last = triangles;
      assert.ok(mesh.position.every((v) => Number.isFinite(v) && Math.abs(v) < 1.6));
      assert.ok(mesh.index.every((i) => i < points));
      assert.ok(LEAF_FORMS[formOf(kind)], `${kind} wears a blade that nobody can draw`);
      // (a blade squashed flat at its point has no way to face there, and is drawn black)
      for (const way of [mesh.normal, mesh.along]) for (let i = 0; i < points; i++) assert.ok(Math.abs(Math.hypot(way[i * 3], way[i * 3 + 1], way[i * 3 + 2]) - 1) < 0.02, `${kind} ${variant}: level ${level} has a vertex that faces nowhere`);
      for (let i = 0; i < points; i++) assert.ok(mesh.kind[i * 4] < 33 * LEAF_SHAPES || mesh.kind[i * 4] > 200, `${kind}: a leaf without a drawing`);
      // (how wide its map is rides above the number of the drawing: leaf-wgsl.js lays drops and holes out by it)
      if (level < 4) for (let i = 0; i < points; i++) if (mesh.kind[i * 4] < 200) { const [, , w, h] = LEAF_FORMS[formOf(kind)].frame; assert.ok(Math.abs(Math.floor(mesh.kind[i * 4] / LEAF_SHAPES) / 32 - (LEAF_SPRIGS[kind].wide ?? 1) * w / h) < 0.02, `${kind}: its leaves are not as wide as they say`); }
    }
  }
}

// a kind is drawn from its numbers alone: the same leaf every time, no two individuals alike
const sum = (maps) => Object.values(maps).filter(ArrayBuffer.isView).map((a) => a.reduce((h, v) => (Math.imul(h, 31) + v) >>> 0, 7)).join();
for (const kind of Object.keys(LEAF_FORMS)) {
  const first = sum(drawLeafForm(kind, 0, 96));
  assert.equal(sum(drawLeafForm(kind, 0, 96)), first);
  assert.notEqual(sum(drawLeafForm(kind, 1, 96)), first);
}
// Whatever stands no higher than one's eyes is leaves and not pictures of them, on wood of its own.
// (reeds and the great leaves of a rainforest are meshes all the way, ./blade-grower.js)
for (const [name, { individuals, crown }] of Object.entries(SHRUBS)) {
  if (['blades', 'reeds'].includes(crown.form)) continue;
  individuals.forEach((_, variant) => {
    const { near } = growOrder({ name, stage: 'tall', variant, seed: `leaves:${name}:${variant}`, slot: 0, impostor: -1, bark: [0.12, 0.08, 0.05], barkTint: 1, leaf: [0.06, 0.1, 0.03] }).geometries, { sprigs } = near.userData;
    assert.ok(sprigs, `${name} ${variant}: pictures of leaves up to the eye`);
    const count = sprigs.places.length / 8; assert.ok(sprigs.loose <= 0.05 * count, `${name} ${variant}: ${sprigs.loose} of ${count} sprigs on no wood`);
    if (process.env.TELL) console.log(name, variant, 'sprigs', count, 'loose', sprigs.loose, 'triangles', near.index.count / 3, 'cards', near.userData.cards / 6);
    // none is hung up by its cut end: the great boughs of a cushion come out of it and lean along it
    if (crown.form !== 'cushion') return;
    const boughs = growCushion(speciesByName(name, 'tall', variant), makeRng(`boughs:${name}:${variant}`)).cards.filter((card) => card.bough), hung = boughs.filter(({ axis }) => axis[1] < -0.2);
    assert.ok(boughs.length > 9 && !hung.length, `${name} ${variant}: ${hung.length} of ${boughs.length} boughs hang from the skin`);
  });
}
// A plant grown in a thread (src/vegetation/tree-nursery.js) comes back with its leaves.
{
  const { sprigs } = trees.shrub.geometries.near.userData, own = { ...sprigs, texture: null, data: [...sprigs.texture.image.data], places: [...sprigs.places] };
  const { tree, buffers } = packTree(trees.shrub), back = unpackTree(structuredClone(tree, { transfer: buffers })).geometries.near.userData.sprigs;
  assert.ok(back?.texture.isDataTexture, 'the leaves were lost on the way');
  assert.deepEqual({ ...back, texture: null, data: [...back.texture.image.data], places: [...back.places] }, own);
}
console.log(`PASS: real leaves stand where the cards say, at ${SPRIG_LEVELS} levels, drawn the same every time`);
