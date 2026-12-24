// Real leaves (src/vegetation/procgen/leaf-*.js) stand where the cards of a
// plant stood, chosen by the number of a card's vertices: the table of sprigs,
// the cards and the leaves have to tell the same plant.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildTreeSpecies, disposeTreeSpecies, packTree, treeEntries, unpackTree } from '../src/vegetation/tree-species.js';
import { LEAF_FORMS, LEAF_SHAPES, drawLeafForm } from '../src/vegetation/procgen/leaf-form.js';
import { LEAF_SPRIGS, growLeafSprig, sprigMesh } from '../src/vegetation/procgen/leaf-sprig.js';

const color = (r, g, b) => new THREE.Color(r, g, b);
const trees = buildTreeSpecies({ seed: 'leaves', intSeed: 5, type: 'terran', climate: {} },
  { trunk: color(0.12, 0.08, 0.05), canopy: color(0.05, 0.1, 0.02), canopy2: color(0.09, 0.13, 0.03), crownRain: null, grass: color(0.1, 0.14, 0.03) }, { names: ['oak'] });
const wearers = [trees.shrub, ...treeEntries(trees).filter((entry) => entry.name === 'oak')];
assert.ok(wearers.length > 1);
for (const { name, geometries: { near } } of wearers) {
  const { from, count, spans, places, kind, texture } = near.userData.sprigs, { data } = texture.image, at = near.attributes.position;
  assert.ok(LEAF_SPRIGS[kind], `${name} wears a kind of leaf that can be grown`);
  assert.equal(from + 6 * count, at.count, `${name}: the cards are the last of its vertices, six to each`);
  let real = 0;
  for (let i = 0; i < count; i++) {
    const row = data.subarray(i * 16, i * 16 + 16), middle = [0, 1, 2].map((k) => row[k] + row[4 + k] * row[3] * 0.5), card = [0, 0, 0];
    for (let v = 0; v < 6; v++) for (let k = 0; k < 3; k++) card[k] += at.array[(from + i * 6 + v) * 3 + k] / 6;
    assert.ok(Math.hypot(...card.map((c, k) => c - middle[k])) < 0.16 * row[3], `${name}: card ${i} is not where the table has it`);
    // a byte of sky and two of direction, exact in a 32-bit float
    assert.ok(Number.isInteger(row[11]) && row[11] >= 0 && row[11] < 2 ** 24);
    assert.ok(row[15] === -1 || row[15] >= 0 && row[15] < 1);
    real += row[15] >= 0;
  }
  assert.equal(spans.reduce((sum, [, n]) => sum + n, 0), real, `${name}: every card but the boughs has a sprig`);
  assert.ok(real > 0.85 * count);
  for (let i = 0; i < places.length; i += 8) {
    const id = places[i + 5];
    assert.equal(Math.fround(places[i + 4]), data[id * 16 + 15], `${name}: the list and the table disagree about sprig ${id}`);
  }
}
disposeTreeSpecies(trees);

for (const kind of Object.keys(LEAF_SPRIGS)) {
  for (let variant = 0; variant < 4; variant++) {
    let last = Infinity;
    for (let level = 0; level < 4; level++) {
      const mesh = sprigMesh(growLeafSprig(kind, variant), level, LEAF_SPRIGS[kind].card), triangles = mesh.index.length / 3, points = mesh.position.length / 3;
      assert.ok(triangles < 0.75 * last, `${kind} ${variant}: level ${level} is no lighter than the one before`);
      last = triangles;
      assert.ok(mesh.position.every((v) => Number.isFinite(v) && Math.abs(v) < 1.6));
      assert.ok(mesh.index.every((i) => i < points));
      // (a blade squashed flat at its point has no way to face there, and is drawn black)
      for (const way of [mesh.normal, mesh.along]) for (let i = 0; i < points; i++) assert.ok(Math.abs(Math.hypot(way[i * 3], way[i * 3 + 1], way[i * 3 + 2]) - 1) < 0.02, `${kind} ${variant}: level ${level} has a vertex that faces nowhere`);
      for (let i = 0; i < points; i++) assert.ok(mesh.kind[i * 4] < LEAF_SHAPES || mesh.kind[i * 4] > 200, `${kind}: a leaf without a drawing`);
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
// A plant grown in a thread (src/vegetation/tree-nursery.js) comes back with its leaves.
{
  const { sprigs } = trees.shrub.geometries.near.userData, own = { ...sprigs, texture: null, data: [...sprigs.texture.image.data], places: [...sprigs.places] };
  const { tree, buffers } = packTree(trees.shrub), back = unpackTree(structuredClone(tree, { transfer: buffers })).geometries.near.userData.sprigs;
  assert.ok(back?.texture.isDataTexture, 'the leaves were lost on the way');
  assert.deepEqual({ ...back, texture: null, data: [...back.texture.image.data], places: [...back.places] }, own);
}
console.log('PASS: real leaves stand where the cards say, at four levels, drawn the same every time');
