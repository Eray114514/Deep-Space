import assert from 'node:assert/strict';
import * as THREE from 'three';
import { gridTopology } from '../src/quadtree.js';
import { groundOrder, groundBlocks, BLOCK_INDICES } from '../src/ground-blocks.js';
import { drawGround, visibleGround } from '../src/ground-visible.js';
import { packGroundSurface } from '../src/webgpu/world/ground-surface.js';
import { compactSurface, SurfaceStream } from '../src/terrain-vertices.js';

const task = gridTopology(64, [0, 1, 2, 3]);
let result;
do result = task.next(); while (!result.done);
const indices = result.value.array.slice();
for (let i = 0; i < 4096; i += 13) {
  indices[6 * i + 2] = indices[6 * i + 4];
  indices[6 * i + 3] = indices[6 * i];
}
const ordered = groundOrder(indices);
const triples = a => Array.from({ length: a.length / 3 }, (_, i) => a.subarray(3 * i, 3 * i + 3).join()).sort();
assert.deepEqual(triples(ordered), triples(indices));
for (let mask = 1; mask < 0x100000; mask += 53) {
  let touched = 0;
  drawGround({ drawIndexed(count, instances, start = 0) {
    assert.ok(count > 0 && start + count <= indices.length);
    for (let i = start; i < start + count;) {
      const skirt = i >= BLOCK_INDICES * 16;
      const k = skirt ? 16 + (i - BLOCK_INDICES * 16) / 768 : i / BLOCK_INDICES;
      assert.ok(Number.isInteger(k) && !(touched & (1 << k)));
      touched |= 1 << k;
      i += skirt ? 768 : BLOCK_INDICES;
    }
  } }, mask, indices.length);
  assert.equal(touched, mask);
}

const count = 65 * 65, points = new Float32Array(count * 3);
const deltas = new Float32Array(count * 6), surface = new Float32Array(count * 19);
for (let i = 0; i < count; i++) {
  points.set([(i % 65) - 32, Math.floor(i / 65) - 32, 0], 3 * i);
  for (let c = 0; c < 19; c++) surface[19 * i + c] = Math.sin(c < 4 ? c : i + c);
}
if (typeof Float16Array !== 'undefined') {
  const full = new Float32Array(count * 13), half = new Float16Array(full.buffer);
  const mesh = { shadow: true, packed: surface, stride: 19, relativePositions: points };
  compactSurface(mesh);
  for (const stream of [new SurfaceStream(mesh), new THREE.InterleavedBuffer(surface, 19)]) {
    packGroundSurface(stream, { full, half });
    for (let i = 0; i < count; i += 7) {
      [3, 4, 8, 18, 9, 10, 11].forEach((c, j) => assert.equal(full[13 * i + 6 + j], surface[19 * i + c]));
      [0, 1, 2, 7, 12, 13, 14, 17, 5, 6, 15, 16].forEach((c, j) =>
        assert.equal(half[26 * i + j], Math.f16round(surface[19 * i + c])));
    }
  }
}

const camera = new THREE.PerspectiveCamera(54, 1, 0.1, 1e5);
const R = 2400000, parent = { matrixWorld: new THREE.Matrix4() };
const material = { userData: { wgslWorld: { uniforms: {
  uLandingPad: { value: { w: 0 } }, uWoodRise: { value: { x: 2500, w: 34000 } },
} } } };
const tile = (x, y, z) => {
  const position = new THREE.Vector3(x, y, R + z);
  const geometry = { groundBlocks: groundBlocks(points, deltas, surface, null, position),
    drawRange: { start: 0, count: Infinity }, index: { count: 16 * BLOCK_INDICES },
    attributes: { aLodMorph: { pending: Array(9).fill(0) } }, groundSkirts: 0 };
  return { parent, material, position, geometry };
};
const a = tile(0, 0, 0), b = tile(500, 0, 0);
for (const x of [0, 500, 0]) {
  camera.position.set(x, 0, R + 100);
  camera.lookAt(x, 0, R);
  camera.updateMatrixWorld();
  const draws = [a, b];
  visibleGround(draws, camera);
  assert.deepEqual(draws, [x ? b : a]);
  assert.equal(draws[0].groundMask, 0xffff);
}
camera.position.set(0, 0, R - 100);
camera.lookAt(0, 0, R);
camera.updateMatrixWorld();
const back = [a];
visibleGround(back, camera);
assert.equal(back.length, 0);
a.geometry.attributes.aLodMorph.pending[0] = 0.5;
back.push(a);
visibleGround(back, camera);
assert.equal(back.length, 1);
console.log('Ground indices, skirt spans, packed channels, view changes and morph bounds passed.');
