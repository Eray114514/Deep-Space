import assert from 'node:assert/strict';
import { GpuFarFlora } from '../src/vegetation/gpu-field.js';
import { RAIN_KIND } from '../src/vegetation/tree-country.js';
import { packVertexSlots } from '../src/webgpu/world/pack-vertex-slots.js';

// Sparse summit with the first trees beyond the exact occupancy prefix.
const meshes = [0, 1, RAIN_KIND].map(treePick => ({ visible: false, userData: { treePick } }));
const trees = {
  stageTier: GpuFarFlora.prototype.stageTier,
  planet: {}, tiers: [{ tier: { name: 'far' }, meshes }], density: 1.38,
  field: { cells: Array(500), temperateFirst: 260, rainFirst: 500,
    hasTreeGroup: (pick, cells) => cells > 260 },
};
const calls = [];
const world = { stageTreeGeometry: (mesh, shadow) => calls.push([mesh.userData.treePick,shadow]) };
const step = (alt, renderer = world) => GpuFarFlora.prototype.stageApproach.call(trees,renderer,alt);
step(2000);
step(80);
assert.equal(calls.length, 0);
for (let frame = 0; frame < 8; frame++) {
  step(1200);
  assert.equal(calls.length, Math.min(4, frame + 1));
}
assert.deepEqual(calls, [[0,false],[0,true],[1,false],[1,true]]);
assert.ok(meshes.every(m => !m.visible));
step(1000, { ...world });
assert.equal(calls.length, 5);

// Interleaved float payload with non-zero offset and unaligned fallback.
const buffers = [['float32x2',12,4],['uint8x2',4,0]].map(([format,arrayStride,offset]) =>
  ({stepMode:'vertex', arrayStride, attributes:[{format,offset}]}));
const a = new Uint32Array([0,5,0x7fc00102,6,7,8,9]).subarray(1);
const b = new Uint8Array([0,10,11,0,0,12,13,0,0]).subarray(1);
const sources = [a,b].map(array => ({array,count:2,version:0}));
const second = sources[1];
const [update] = packVertexSlots(buffers,sources,1);
update();
const packed = new Uint32Array(sources[0].array.buffer);
assert.deepEqual(Array.from(packed), [0x7fc00102,6,0xb0a,8,9,0xd0c]);
update();
assert.equal(sources[0].version,1);
second.version++;
b[4]=14;
update();
assert.equal(packed[5],0xd0e);
console.log('Approach staging and packed vertex bytes passed');
