// The lists a far wood is drawn from must hold all of it, on the very frame it
// comes into sight: a plant without room is not drawn, and the ones without are
// the furthest, a hillside at a time. On a graphics card that only keeps count.
//   node tools/farwoodroomtest.js
import assert from 'node:assert/strict';
import * as THREE from 'three';

for (const name of ['GPUBufferUsage', 'GPUShaderStage', 'GPUTextureUsage', 'GPUMapMode']) globalThis[name] ??= new Proxy({}, { get: () => 1 });
const { VegetationDraws } = await import('../src/webgpu/world/vegetation-draws.js');
const { VegetationVisibility } = await import('../src/webgpu/world/vegetation-visibility.js');
const { VoxelTrees } = await import('../src/webgpu/world/voxel-trees.js');
const { roomFor } = await import('../src/webgpu/world/plant-voxels.js');

const anything = () => new Proxy(function () {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : key === 'then' ? undefined : anything()), apply: () => anything() });
const device = { limits: { maxStorageBufferBindingSize: 2 ** 31 - 4, maxBufferSize: 2 ** 31 - 4, minUniformBufferOffsetAlignment: 256, minStorageBufferOffsetAlignment: 256 }, features: new Set(), queue: anything(),
  createBuffer: ({ size }) => ({ size, destroy() {}, mapAsync: () => new Promise(() => {}) }), createBindGroup: () => ({}), createShaderModule: anything, createComputePipeline: anything, createTexture: anything, createSampler: anything, createBindGroupLayout: anything, createPipelineLayout: anything };
globalThis.GPUBuffer ??= class {};

// A camera and a cascade reuse the slots, never the counts. Returning a slot
// must leave every other mesh's bindings and recorded draws intact.
{
  const draws = new VegetationDraws(device), copies = [], used = [];
  draws.visibility = { prepare() {}, dispose() {}, release() {} };
  const make = () => {
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 1);
    draws.register(mesh);
    return mesh;
  };
  const a = make(), b = make(), ra = draws.meshes.get(a), rb = draws.meshes.get(b);
  assert.equal(ra.args.buffer, rb.args.buffer);
  assert.notEqual(ra.args.offset, rb.args.offset);
  assert.equal(rb.args.offset % device.limits.minStorageBufferOffsetAlignment, 0);
  const encoder = { copyBufferToBuffer(...args) { copies.push(args); } };
  const pass = { drawIndexedIndirect(...args) { used.push(args); } };
  for (const sun of [true, false]) {
    draws.prepare({}, encoder, [a, b], null, null, null, null, null, sun);
    draws.draw(pass, b);
  }
  assert.equal(copies.length, 2);
  assert.ok(copies.every(([src, from, dst, to, bytes]) =>
    src === rb.ranges && !from && dst === rb.args.buffer && !to && bytes >= rb.args.offset + 20));
  assert.deepEqual(used, Array(2).fill([rb.args.buffer, rb.args.offset]));
  a.dispose();
  const c = make();
  assert.equal(draws.meshes.get(c).args.offset, ra.args.offset);
  assert.equal(draws.meshes.get(b).args, rb.args);
  draws.dispose();
}

// Detached leaves must have arguments before their first view, including
// variants that finish loading after the first visible frame.
{
  const draws = new VegetationDraws(device);
  const make = () => new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 1);
  const parent = make(), first = make(), next = make();
  const plant = parent.userData.leaves = { registered: 0, draws: [first] };
  const take = (items, shadow = false) => draws.leaves.take(items, new THREE.Matrix4().makeScale(.0001, 1, 1), shadow, draws);
  assert.equal(take([parent], true), null);
  assert.equal(take([]), null);
  assert.ok(!draws.meshes.has(first));
  assert.deepEqual(take([{ mesh: parent }]), [plant]);
  const args = draws.meshes.get(first).args;
  plant.draws.push(next);
  assert.deepEqual(take([parent]), [plant]);
  assert.equal(draws.meshes.get(first).args, args);
  assert.notEqual(draws.meshes.get(next).args.offset, args.offset);
  first.dispose();
  assert.ok(!draws.meshes.has(first));
  draws.dispose();
}

// A sparse field can cross a table boundary. A reused range must not move
// any of the other views' instance or colour streams.
{
  const { FieldBatches, FIELD_ROWS } = await import('../src/webgpu/world/field-batches.js');
  const batches = new FieldBatches(device), field = {}, buffer = {}, rows = [], calls = [];
  const view = new Float32Array(64);
  for (let i = 0; i < FIELD_ROWS + 1; i++) {
    const row = { args: { buffer, offset: i * 256 } };
    batches.allocate(row, 64);
    batches.stage(field, row, view, 97);
    rows.push(row);
  }
  assert.equal(rows[1].region.aux.offset, 64 * 16);
  assert.equal(rows[1].region.matrix.offset, 64 * 64);
  assert.equal(rows[1].prior.offset, rows[1].region.matrix.offset);
  assert.equal(rows[1].run.words[68 + 64], 64);
  assert.equal(rows[1].run.words[68 + 65], 65);
  const pass = { setPipeline() {}, setBindGroup() {}, dispatchWorkgroups(...size) { calls.push(size); } };
  batches.dispatch(pass, anything(), anything(), {});
  assert.deepEqual(calls, [[2, FIELD_ROWS], [2, 1]]);
  const next = {}, kept = rows[3].region;
  for (const i of [1, 0, 2]) batches.release(rows[i]);
  batches.allocate(next, 192);
  assert.equal(next.matrix, rows[3].matrix);
  assert.equal(next.region.first, 0);
  assert.equal(kept, rows[3].region);
  batches.release(next);
  for (const row of rows.slice(3)) batches.release(row);
  assert.equal(batches.pages.length, 0);
}

// A flake may stand for two variants. Sharing output must keep each one's
// previous transform beside its current one, including after growth.
{
  const draws = new VegetationDraws(device), records = new Map(), args = {};
  const plant = { mesh: { name: 'leaf' }, batches: [], draws: [] };
  const make = (level, variant, room, buffer) => {
    const mesh = { userData: { level, variant, room } };
    const record = { args: { buffer, offset: records.size * 256 } };
    records.set(mesh, record);
    plant.draws.push(mesh);
    return record;
  };
  const a = make(4, 1, 125, args), b = make(6, 1, 256, args), c = make(6, 0, 64, {});
  draws.leaves.pack(plant, records);
  assert.equal(plant.batches.length, 2);
  assert.equal(a.matrix, b.matrix);
  assert.notEqual(a.matrix, c.matrix);
  assert.equal(a.prior.buffer, b.prior.buffer);
  assert.equal(b.prior.offset, 128 * 64);
  const table = plant.batches[0].table;
  assert.deepEqual([...table.slice(104)], [128, 256, 65, 33, 128, 256, 65, 33]);
  assert.equal(table[4 * 17 + 1], 125);
  plant.draws[0].userData.room = 512;
  draws.leaves.pack(plant, records);
  assert.equal(b.prior.offset, 512 * 64);
  assert.ok(b.matrix.size >= b.prior.offset + b.prior.size);
  for (const batch of plant.batches) batch.dispose();
  draws.dispose();
}

// Every tree of a wood of one kind has its place in the list of that kind.
const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 1e5), vectors = { uCamL: { value: new THREE.Vector3() } };
for (const trees of [70, 5000, 131072, 131073, 180000, 420000, 700000]) {
  const record = { capacity: 0, words: new Uint32Array(5), args: { buffer: {}, offset: 256, size: 20 }, ranges: {} };
  const mesh = Object.assign(new THREE.Mesh(new THREE.BoxGeometry(), { userData: { wgslWorld: { uniforms: vectors } } }), { name: 'oaks' });
  Object.assign(mesh.userData, { treePick: 0, stageScale: [1, 1, 1, 1], distant: { device, kit: { show: anything() }, field: {}, cut: 0, listed: {}, gather: () => Array(32).fill({ first: 0, runs: 1, trees }) } });
  const pass = Object.assign(Object.create(VegetationVisibility.prototype), { device, empty: {}, strikes: {}, emptyView: {} });
  pass.showDistant({ vegetation: { meshes: new Map([[mesh, record]]) } }, anything(), [mesh], camera, camera.projectionMatrix, [2560, 1440], null, null);
  assert.ok(record.capacity >= trees, `${trees} oaks in sight, and a list for ${record.capacity}`);
  assert.equal(record.matrix.size, 64 * record.capacity);
  if (trees > 131072) assert.ok(record.capacity - trees < 65536, `a list for ${record.capacity} for ${trees} oaks`);
}

// What woods came to at 1440 lines (metres up: plants on the pages in sight, plants and batches
// claimed), and what they come to on a screen half as tall again.
const seen = { 'turning into a wood': [204097, 186605, 2110104], 'the same, further round': [294247, 246679, 2462383], 'up a wooded ridge, 60 m': [427493, 316418, 3169386], 'from 1600 m': [459677, 330624, 1453834], 'a wood of oaks, 500 m': [436213, 303059, 1493911] };
const encoder = anything(), clip = new THREE.Matrix4().elements;
for (const [name, [asked, plants, batches]] of Object.entries(seen)) for (const tall of [1, 1.5]) {
  const need = [plants, batches * tall * tall], kit = { device, layouts: {}, wide: true, samples: 1, steps: [], open: anything() }, trees = new VoxelTrees(kit, { room: [1 << 17, 1 << 20], store: 1 << 16 }), view = trees.view();
  trees.encode(encoder, view, { clip, eye: [0, 0, 0], scale: 1200 * tall, width: 64, height: 64, first: 400, ahead: roomFor(asked, 1200 * tall) }, []);
  trees.lists.room.forEach((room, k) => { assert.ok(room >= need[k], `${name}: ${need[k]} ${k ? 'batches' : 'plants'}, room for ${room}`); assert.ok(room <= 4 * Math.max(need[k], 2 ** 19), `${name}: room for ${room}, far more than ${need[k]}`); });
}
console.log('far woods: every plant in sight has its place in the lists: PASS');
