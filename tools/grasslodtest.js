// The GPU changes index buffers at the end of a reduction. At that point
// every non-degenerate triangle must be identical, including its shading.
import assert from 'node:assert/strict';
import { Vector3, Vector4 } from 'three';
import { COVER_WAVES, coverPhase, meadowTurns } from '../src/terrain-detail-frame.js';
import { makeRng } from '../src/rng.js';
import { buildMeadowPatch } from '../src/vegetation/procgen/meadow.js';
import { GRASS_LOD, grassReach } from '../src/vegetation/grass-lod.js';
import { discover, GRASS_GRID, SurfaceCells } from '../src/vegetation/surface-cells.js';

function triangles(mesh, target) {
  const names = target ? ['lodPosition', 'lodNormal', 'lodColor'] : ['position', 'normal', 'color'];
  const [positions, normals, colors] = names.map(name => mesh.getAttribute(name));
  const vertices = [];
  for (let i = 0; i < positions.count; i++) {
    const vertex = [positions, normals, colors].flatMap(a => [a.getX(i), a.getY(i), a.getZ(i)]);
    assert.ok(vertex.every(Number.isFinite));
    vertices.push({ point: vertex.slice(0, 3).join(), data: vertex.join() });
  }
  const indices = mesh.index.array;
  const result = [];
  for (let i = 0; i < indices.length; i += 3) {
    const a = vertices[indices[i]], b = vertices[indices[i + 1]], c = vertices[indices[i + 2]];
    if (a.point === b.point || b.point === c.point || a.point === c.point) continue;
    result.push([a.data, b.data, c.data]);
  }
  return result;
}

for (const breed of ['meadow', 'dry', 'verge', 'tall']) {
  const wide = buildMeadowPatch(makeRng(breed + ':wide'), breed, 'wide',
    { flower: null, accent: null, tint: [1, 1, 1] });
  assert.ok(wide.index.count <= 40 * 3);
  assert.ok(wide.userData.meadowColor.every(v => Number.isFinite(v) && v > 0));
  const crest = buildMeadowPatch(makeRng(breed + ':crest'), breed, 'crest',
    { flower: null, accent: null, tint: [1, 1, 1] });
  assert.equal(triangles(crest, false).length, 10);
  assert.ok(crest.userData.meadowColor.every(v => Number.isFinite(v) && v > 0));
  crest.computeBoundingBox();
  assert.ok(crest.boundingBox.min.y < -0.15 && crest.boundingBox.max.y > 0.1);
  for (const flower of [null, 'daisy', 'clover', 'dandelion']) {
    const { grass, grassMid, grassFar } = buildMeadowPatch(makeRng(breed + flower), breed, 'near',
      { flower, accent: null, tint: [0.1, 0.2, 0.05] });
    for (const [fine, coarse] of [[grass, grassMid], [grassMid, grassFar]]) {
      assert.deepEqual(triangles(fine, true), triangles(coarse, false), breed + ' ' + flower);
      assert.ok(coarse.index.count < fine.index.count * 0.5);
    }
    assert.ok(grassFar.index.count >= 3 * 13);
    const cover = grass.getAttribute('lodPosition');
    const detail = grass.getAttribute('lodNormal');
    assert.equal(detail.itemSize, 4);
    let marked = 0;
    for (let i = 0; i < detail.count; i++) {
      const uv = detail.getW(i);
      if (uv === 0) continue;
      assert.ok(Number.isInteger(uv) && uv >= 256 && uv < 129 * 256 && uv % 256 <= 254);
      assert.notEqual(cover.getW(i), 0);
      marked++;
    }
    assert.ok(marked > 60);
    let straw = 0, runners = 0, rosettes = 0;
    for (let i = 0; i < cover.count; i++) {
      const t = cover.getW(i);
      if (t === 2) { rosettes++; continue; }
      assert.ok(Math.abs(t) <= 1);
      if (t < 0) straw++;
      if (t > 0) runners++;
    }
    assert.ok(straw > 0 && rosettes > 0);
    assert.equal(runners > 0, ['meadow', 'verge'].includes(breed));
    for (let i = 0; i < grassMid.attributes.lodPosition.count; i++) {
      assert.equal(grassMid.attributes.lodPosition.getW(i), 0);
    }
  }
}
assert.ok(GRASS_LOD.near * GRASS_LOD.min * (1 - GRASS_LOD.jitter) > 8);
assert.ok(GRASS_LOD.mid * GRASS_LOD.band > GRASS_LOD.near);
assert.ok(grassReach(GRASS_LOD.mid) < 54);

// Rebase either the ground shader or the vegetation grid while keeping
// the same point in view, including negative body-local coordinates.
const root = new Vector3(924321.11, -248351.49, 688619.31);
for (const offset of [new Vector3(0, 1.7, -2.5), new Vector3(-32, 2.4, 17.1), new Vector3(297, -134, 57)]) {
  const origin = root.clone().add(offset);
  const phase = coverPhase(origin, new Vector4());
  const packed = Math.fround(meadowTurns(origin));
  COVER_WAVES.forEach((v, i) => {
    const wave = new Vector3(...v);
    const atRoot = Math.fround(phase.getComponent(i)) - wave.dot(offset);
    assert.ok(Math.abs(Math.sin(atRoot) - Math.sin(wave.dot(root))) < 1e-6);
    const turns = (packed >>> (6 * i)) & 63;
    for (const cells of [4, 8, 16, 32, 64, 128]) {
      const q = (atRoot + 2 * Math.PI * turns) / 64;
      assert.ok(Math.abs(Math.sin(q * cells) - Math.sin(wave.dot(root) * cells / 64)) < 1e-6);
    }
  });
}

// Room for the plants of a field is made once, for all the cells that can ever come within range.
for (const [radius, size, margin] of [[84, 9], [120, 9], [340, 9, 54], [707, 22, 76]]) {
  const field = new SurfaceCells(false, radius), pad = margin ?? 18;
  field.size = size; field.margin = margin;
  for (let k = 0; k < 24; k++) {
    const a = k * 2.399963, z = 1 - 2 * (k + 0.5) / 24, r = Math.sqrt(1 - z * z);
    const plan = discover(new Vector3(r * Math.cos(a), z, r * Math.sin(a)), { R: 2.5e6 }, size, radius + 2 * pad, false);
    for (const range of [12, 60, Infinity]) {
      const cells = plan.filter(({ distance }) => distance <= range + 2 * size + pad).length;
      assert.ok(cells <= field.most(range) && field.most(range) < 2.2 * cells, `${cells} of ${field.most(range)} within ${range} m`);
    }
  }
}

// The same low turf used to disappear under this triangle past 22 m and
// emerge again on approach. Neither travel direction may change the fit.
const field = new SurfaceCells(false, 84);
const camera = new Vector3(0, 1200001.7, 0);
const ground = 1200000;
const data = new Float32Array(24);
data[4] = data[10] = field.size;
const count = (GRASS_GRID + 1) ** 2;
field.cells = [{ origin: new Vector3(-4.5, ground, -4.5), data, contact: new Float32Array(count) }];
field.contact = new Float32Array(1 + count);
field.contact[0] = 1;
field.planet = { lod: { renderedRadiusAt(dir, sample) {
  sample.cellSize = 3.6;
  return (ground + 0.2) / dir.y;
} } };
field.alignGrass(camera);
assert.ok(field.contact.subarray(1).every(h => Math.abs(h - 0.2) < 1e-5));
assert.ok(field.cells[0].contact.every(h => h === 0));
for (const distance of [16, 22, 38, 50, 38, 22, 16, 0]) {
  field.alignedAt = -Infinity;
  field.alignGrass(camera.clone().add(new Vector3(distance, 0, 0)));
  assert.ok(field.contact.subarray(1).every(h => Math.abs(h - 0.2) < 1e-5));
}
field.alignGrass(camera, 60);
assert.ok(field.contact.subarray(1).every(h => h === 0));
assert.ok(field.cells[0].contact.every(h => h === 0));

// The cached hit is valid only while the same visible geometry and its
// per-vertex morph survive. Both a new LOD and edge stitching invalidate it.
const mesh = { visible:true, geometry:{ id:1, attributes:{ aLodMorph:{ version:0 } } } };
const node = { mesh, splitActive:false };
let samples = 0;
field.planet.lod.renderedRadiusAt = (dir, sample) => {
  samples++;
  sample.cellSize = 1;
  sample.node = node;
  sample.geometryId = mesh.geometry.id;
  sample.version = mesh.geometry.attributes.aLodMorph.version;
  return (ground + sample.geometryId * 0.1 + sample.version * 0.05) / dir.y;
};
const align = () => { field.alignedAt = -Infinity; field.alignGrass(camera); };
align();
assert.equal(samples, count);
align();
assert.equal(samples, count);
mesh.geometry.attributes.aLodMorph.version++;
align();
assert.equal(samples, 2 * count);
assert.ok(Math.abs(field.contact[1] - 0.15) < 1e-5);
mesh.geometry.id++;
align();
assert.equal(samples, 3 * count);
assert.ok(Math.abs(field.contact[1] - 0.25) < 1e-5);
mesh.visible = false;
align();
assert.equal(samples, 4 * count);

// Broad replacements have no collision prefix. Their first visible
// roots must still agree with the blade field, even after reordering.
mesh.visible = true;
const wide = new SurfaceCells(false, 340);
wide.inner = 96;
wide.margin = 54;
wide.planet = field.planet;
wide.cells = [{ origin:field.cells[0].origin.clone(), data }];
wide.distances = [110];
wide.contact = new Float32Array(1);
const farEye = camera.clone().add(new Vector3(110, 0, 0));
wide.alignGrass(farEye);
assert.deepEqual(wide.contact, field.contact);
const before = samples;
wide.cells.unshift({ origin:new Vector3(0, ground, 80), data });
wide.distances.unshift(30);
wide.baseContact = null;
wide.contact = new Float32Array(1);
wide.alignGrass(farEye);
assert.deepEqual(wide.contact.subarray(1 + count), field.contact.subarray(1));
assert.equal(samples, before + count);
assert.equal(wide.cells[1].contact, undefined);
console.log('PASS: meadow LOD boundaries preserve geometry and shading for 16 patch variants');
