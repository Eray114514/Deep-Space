import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ChunkedLOD, gridTopology } from '../src/quadtree.js';
import { StreamBuffers } from '../src/webgpu/world/stream-buffers.js';
import { TerrainMorphAttribute, expandMorph } from '../src/terrain-morph.js';
import { writeGridMorph } from '../src/webgpu/world/grid-morph.js';
import { compactSurface, SurfaceStream } from '../src/terrain-vertices.js';
import { vertexField } from '../src/webgpu/world/vertex-formats.js';

// A worker tile may go cold and upload again before a child ever asks for
// its CPU copy. The format lookup and uploads must leave the columns packed.
for (const fixed of [0, 3, 10, 19]) {
  const stride = 19, count = 33 * 37, bits = new Uint32Array(count * stride);
  for (let i = 0; i < bits.length; i++) {
    const c = i % stride;
    bits[i] = c < fixed ? [0x80000000, 0x7f800001, 0x3f800000][c % 3] : Math.imul(i, 394253);
  }
  const mesh = { packed: new Float32Array(bits.buffer), stride, relativePositions: new Float32Array(3 * count), shadow: {} };
  compactSurface(mesh);
  if (!fixed) { assert.equal(mesh.packed.buffer, bits.buffer); continue; }
  assert.equal(mesh.packed.length, (stride - fixed) * count + fixed);
  const stream = new SurfaceStream(structuredClone(mesh));
  const field = stream.field(3, 1);
    const source = new Float32Array(bits.buffer, bits.byteOffset, bits.length);
    for (const i of [0, 1, count - 1]) {
      assert.equal(field.getX(i), source[i * stride + 1]);
      assert.equal(field.getY(i), source[i * stride + 2]);
      assert.equal(field.getZ(i), source[i * stride + 3]);
    }
    assert.ok(stream.surfaceColumns);
  assert.equal(vertexField(field, { type: 'float', width: 3 }, 2048).arrayStride, stride * 4);
  const scratch = new Uint32Array(bits.length);
  for (let i = 0; i < 2; i++) {
    scratch.fill(0xdeadbeef);
    assert.deepEqual(stream.expand(scratch), bits);
    assert.equal(stream.mirror, undefined);
  }
  const retained = field.array;
  assert.deepEqual(new Uint32Array(retained.buffer), bits);
  assert.equal(stream.surfaceColumns, null);
  assert.equal(field.array, retained);
    field.setX(0, 7);
    assert.equal(field.getX(0), 7);
}

// The compact representation must give exactly the same 32-bit endpoints
// as a full grid, before and after a CPU reader holds on to its array.
for (const n of [16, 17, 24, 64]) {
  const skirt = [0, n, n * (n + 1), (n + 1) ** 2 - 1, n >> 1];
  const count = (n + 1) ** 2 + skirt.length;
  const mirrored = new TerrainMorphAttribute(count, n, skirt, 1);
  const retained = mirrored.array;
  const full = new THREE.BufferAttribute(new Float32Array(count), 1);
  const record = attr => {
    const out = new Float32Array(56);
    writeGridMorph(out, 0, { gridMorph: { cells: n }, attributes: { aLodMorph: attr } });
    return out;
  };
  for (let frame = 0; frame < 32; frame++) {
    const weights = Array.from({ length: 9 }, (_, i) => ((frame + 3) * i + frame) % 13 / 12);
    if (frame < 2) weights.fill(.5);
    weights[1] = weights[0] + 5e-7;
    weights[6] = weights[0] - 5e-7;
    if (frame === 1) weights[5] = 1;
    const compact = new TerrainMorphAttribute(count, n, skirt, 1);
    compact.setShape(weights);
    mirrored.setShape(weights);
    expandMorph(full.array, n, skirt, weights);
    assert.deepEqual(record(compact), record(full));
    assert.equal(compact.mirror, undefined);
    assert.equal(mirrored.array, retained);
    assert.deepEqual(retained, full.array);
    assert.deepEqual(compact.array, full.array);
    assert.deepEqual(compact.clone().array, full.array);
  }
}

function finish(iterator) {
  let step;
  do step = iterator.next(); while (!step.done);
  return step.value;
}

for (const n of [4, 17, 24]) {
  for (let mask = 0; mask < 16; mask++) {
    const edges = [0, 1, 2, 3].filter(i => mask & (1 << i));
    const first = gridTopology(n, edges);
    first.next();
    const index = finish(gridTopology(n, edges));
    assert.equal(finish(first), index);
    assert.equal(index.count, n * n * 6 + n * 12 * edges.length);
    assert.ok(index.array.every(i => i < (n + 1) * (n + 1 + edges.length)));
    assert.deepEqual(Array.from(index.array.slice(0, 6)), [0, 1, n + 1, 1, n + 2, n + 1]);
  }
}

// A shared edge must produce exactly the same geometry when visited first
// or last. Check both edge directions, parent interpolation and skirts.
function buildSiblings(cold) {
  let samples = 0;
  const planet = {
    R: 1200000, hAmp: 300, maxLevel: 3, gridCells: 9, group: new THREE.Group(),
    terrainMaterial: new THREE.MeshBasicMaterial(), freqAtLevel: level => 16 << level,
    height: (v, f) => { samples++; return Math.sin(v.y * f + v.x) * v.z * 300; },
  };
  const lod = new ChunkedLOD(planet);
  const root = lod.roots[1];
  lod.createChildren(root);
  const arrays = [];
  for (const child of root.children) {
    if (cold) lod.boundaries.clear();
    lod.buildNodeMesh(child);
    for (const attribute of Object.values(child.mesh.geometry.attributes)) arrays.push(attribute.array.slice());
  }
  lod.dispose();
  planet.terrainMaterial.dispose();
  assert.equal(lod.boundaries.size, 0);
  return { arrays, samples };
}
const cold = buildSiblings(true), shared = buildSiblings(false);
assert.deepEqual(shared.arrays, cold.arrays);
assert.equal(cold.samples - shared.samples, (2 * 10 + 2 * 8) * 5);

const allocated = new Set();
const device = {
  createBuffer(descriptor) {
    const buffer = { ...descriptor, destroy() { assert.ok(allocated.delete(this)); } };
    allocated.add(buffer);
    return buffer;
  },
};
const vertices = new WeakMap(), histories = new WeakMap(), layouts = new WeakMap();
const pool = new StreamBuffers(device, vertices, histories, layouts, 256);
const source = new THREE.InterleavedBuffer(new Float32Array(16), 4);
const geometry = new THREE.BufferGeometry();
geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(source, 3, 0));
geometry.setAttribute('aLodMorph', new THREE.InterleavedBufferAttribute(source, 1, 3));
for (let cycle = 0; cycle < 100; cycle++) {
  pool.watch(geometry);
  pool.watch(geometry);
  layouts.set(geometry, {});
  histories.set(source, {});
  const buffer = pool.allocate(source, { size: 64, usage: 1 });
  vertices.set(source, { buffer });
  const old = pool.allocate(source, { size: 64, usage: 2 }, true);
  assert.notEqual(buffer, old);
  assert.equal(old.usage, 2);
  pool.discardSnapshot(source, old);
  pool.allocate(source, { size: 64, usage: 2 }, true);
  pool.allocate(source, { size: 512, usage: 2 }, true);
  if (cycle % 2) geometry.dispatchEvent({ type: 'grid-cold' });
  else geometry.dispose();
  assert.ok(!geometry.hasEventListener('grid-cold', pool.onCold));
  geometry.dispose();
  assert.ok(!pool.tiles.has(geometry));
  assert.equal(pool.geometries.sources.size, 0);
  assert.equal(pool.bytes, 128);
  assert.equal(allocated.size, 2);
  assert.ok(!vertices.has(source) && !histories.has(source) && !layouts.has(geometry));
}
assert.equal(pool.reused, 198);
assert.equal(pool.coldTiles, 50);
const ridge = new THREE.BufferGeometry().setIndex([0,1,3,0,3,2]);
ridge.ridgeDiagonals = new Uint8Array([1]);
pool.watch(ridge);
const privateIndex = pool.allocate(ridge.index, { size: 12, usage: 4 });
vertices.set(ridge.index, { buffer: privateIndex });
ridge.dispose();
assert.ok(!vertices.has(ridge.index));
const regular = new THREE.BufferGeometry().setIndex([0,1,2,1,3,2]);
regular.index.gridTopology = {};
pool.watch(regular);
assert.ok(!pool.owners.has(regular.index));
regular.dispose();
// What the start warms the ground up with is a copy of a tile, that never was one of the quadtree's.
const copy = geometry.clone(), land = copy.attributes.position.data;
const packed = pool.groundSurface(copy, land);
assert.equal(packed.landSource, land);
assert.equal(pool.groundSurface(copy, land), packed);
vertices.set(packed, { buffer: pool.allocate(packed, { size: 64, usage: 1 }) });
copy.dispose();
assert.ok(!pool.tiles.has(copy) && !pool.owners.has(packed) && !vertices.has(packed));
pool.watch(geometry);
vertices.set(source, { buffer: pool.allocate(source, { size: 64, usage: 1 }) });
pool.allocate(source, { size: 64, usage: 2 }, true);
pool.dispose();
assert.ok(!pool.tiles.has(geometry));
assert.ok(!geometry.hasEventListener('dispose', pool.geometries.onDispose));
geometry.dispose();
pool.dispose();
assert.equal(allocated.size, 0);
console.log('Streamed topology, temporal history retirement and bounded buffer reuse passed');
