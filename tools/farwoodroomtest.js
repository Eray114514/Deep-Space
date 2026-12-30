// The lists a far wood is drawn from must hold all of it, on the very frame it
// comes into sight: a plant without room is not drawn, and the ones without are
// the furthest, a hillside at a time. On a graphics card that only keeps count.
//   node tools/farwoodroomtest.js
import assert from 'node:assert/strict';
import * as THREE from 'three';

for (const name of ['GPUBufferUsage', 'GPUShaderStage', 'GPUTextureUsage', 'GPUMapMode']) globalThis[name] ??= new Proxy({}, { get: () => 1 });
const { VegetationVisibility } = await import('../src/webgpu/world/vegetation-visibility.js');
const { VoxelTrees } = await import('../src/webgpu/world/voxel-trees.js');
const { roomFor } = await import('../src/webgpu/world/plant-voxels.js');

const anything = () => new Proxy(function () {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : key === 'then' ? undefined : anything()), apply: () => anything() });
const device = { limits: { maxStorageBufferBindingSize: 2 ** 31 - 4, maxBufferSize: 2 ** 31 - 4, minUniformBufferOffsetAlignment: 256 }, features: new Set(), queue: anything(),
  createBuffer: ({ size }) => ({ size, destroy() {}, mapAsync: () => new Promise(() => {}) }), createBindGroup: () => ({}), createShaderModule: anything, createComputePipeline: anything, createTexture: anything, createSampler: anything, createBindGroupLayout: anything, createPipelineLayout: anything };
globalThis.GPUBuffer ??= class {};

// Every tree of a wood of one kind has its place in the list of that kind.
const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 1e5), vectors = { uCamL: { value: new THREE.Vector3() } };
for (const trees of [70, 5000, 131072, 131073, 180000, 420000, 700000]) {
  const record = { capacity: 0, words: new Uint32Array(5), args: {} };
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
