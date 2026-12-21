// Compare the actual WGSL used by colour, depth and motion with the CPU
// seam owner, including mixed-level neighbours and every skirt vertex.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ChunkedLOD } from '../../src/quadtree.js';
import { TerrainMorphAttribute } from '../../src/terrain-morph.js';
import { gridBands, writeGridMorph, GRID_MORPH } from '../../src/webgpu/world/grid-morph.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';
import { startServer } from '../server.js';

const cells = 24, stride = cells + 1;
const skirt = [];
for (let i = 0; i <= cells; i++) skirt.push(i, i + cells * stride, i * stride, i * stride + cells);
const count = stride ** 2 + skirt.length;
const gridMorph = { topology: {}, cells, skirt };
const bands = gridBands(gridMorph);
assert.equal(bands.gridTopology, gridBands(gridMorph).gridTopology);
const attr = new THREE.BufferAttribute(new Float32Array(count), 1);
const geometry = new THREE.BufferGeometry().setAttribute('aLodMorph', attr);
geometry.gridMorph = gridMorph;
const compact = new TerrainMorphAttribute(count, cells, skirt, 1);
const node = { level: 2, gridCells: cells, skirtSrc: skirt, mesh: { visible: true, geometry } };
const lod = { edgeChanges: new Set([node]) };
const parameters = [], expected = [];
for (let frame = 0; frame < 24; frame++) {
  node.morph = frame % 7 / 6;
  node.edgePeers = Array.from({ length: 8 }, (_, i) => {
    const k = (frame * (i + 1) + i * 7) % 11;
    return { mesh: { visible: k > 1, geometry: new THREE.BufferGeometry() }, splitActive: k === 1, morph: k / 10 };
  });
  ChunkedLOD.prototype.syncVisibleEdgeMorphs.call(lod);
  const object = new Float32Array(56);
  if (frame === 12) geometry.setAttribute('aWaterCell', new THREE.BufferAttribute(new Float32Array(count).fill(35.5), 1));
  writeGridMorph(object, 0, geometry);
  assert.equal(object[47], frame < 12 ? 0 : 35.5);
  compact.setShape(node._appliedMorph);
  const native = new Float32Array(56);
  writeGridMorph(native, 0, { gridMorph, attributes: { ...geometry.attributes, aLodMorph: compact } });
  assert.equal(compact.mirror, undefined);
  assert.deepEqual(native, object);
  parameters.push(...native);
  expected.push(...attr.array);
}
const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${port}/src/version.js`);
  const result = await page.evaluate(async ({ wgsl, weights, codes, length }) => {
    const device = await (await navigator.gpu.requestAdapter()).requestDevice();
    const code = `
      struct Tile {
        model: mat4x4f, view: mat4x4f, normal: mat3x3f, receiveShadow: f32,
        hasBands: f32, morphCenter: f32, morphEdges: vec4f, morphCorners: vec4f,
      }
      @group(0) @binding(0) var<storage, read> tiles: array<Tile>;
      @group(0) @binding(1) var<storage, read> bands: array<f32>;
      @group(0) @binding(2) var<storage, read_write> output: array<f32>;
      var<private> object: Tile;
      ${wgsl}
      @compute @workgroup_size(64) fn check(@builtin(global_invocation_id) id: vec3u) {
        if (id.x >= arrayLength(&output)) { return; }
        object = tiles[id.x / arrayLength(&bands)];
        output[id.x] = gridMorphValue(bands[id.x % arrayLength(&bands)]);
      }`;
    const pipeline = await device.createComputePipelineAsync({ layout: 'auto',
      compute: { module: device.createShaderModule({ code }), entryPoint: 'check' } });
    const data = [new Float32Array(weights), new Float32Array(codes), new Float32Array(length)];
    const entries = data.map((array, binding) => {
      const buffer = device.createBuffer({ size: array.byteLength,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
      device.queue.writeBuffer(buffer, 0, array);
      return { binding, resource: { buffer } };
    });
    const read = device.createBuffer({ size: length * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries }));
    pass.dispatchWorkgroups(Math.ceil(length / 64));
    pass.end();
    encoder.copyBufferToBuffer(entries[2].resource.buffer, 0, read, 0, length * 4);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const values = Array.from(new Float32Array(read.getMappedRange()));
    device.destroy();
    return values;
  }, { wgsl: GRID_MORPH, weights: parameters, codes: [...bands.array], length: expected.length });
  let worst = 0;
  for (let i = 0; i < expected.length; i++) worst = Math.max(worst, Math.abs(result[i] - expected[i]));
  assert.ok(worst < 1e-6, 'CPU/GPU morph disagreement: ' + worst);
  console.log('PASS: grid morph on GPU, samples', expected.length, 'max error', worst);
} finally {
  await browser.close();
  server.close();
}
