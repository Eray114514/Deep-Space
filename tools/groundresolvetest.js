import assert from 'node:assert/strict';
import * as THREE from 'three';
import { distantView, groundHits, groundResolve, groundResolveWGSL } from '../src/webgpu/world/ground-resolve.js';
import { temporalShader } from '../src/webgpu/world/temporal-material.js';

globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUTextureUsage ??= { RENDER_ATTACHMENT: 16, TEXTURE_BINDING: 4 };
const { FRAME_WGSL } = await import('../src/webgpu/world/wgsl-mesh.js');
const { landWGSL, mineralWGSL } = await import('../src/webgpu/world/materials/terrain-wgsl.js');
for (const ground of [landWGSL, mineralWGSL]) for (const lighting of [false, true]) {
  const args = [FRAME_WGSL + ground, 'vs', false, 0, [], false, false, lighting];
  const base = temporalShader(...args);
  const extended = temporalShader(...args, groundResolveWGSL);
  assert.ok(extended.startsWith(base));
  assert.equal(extended.split('fn fsrShade(').length, 2);
  assert.equal(extended.split(base.slice(base.lastIndexOf('return TemporalPixel('), -2)).length, 3);
  assert.doesNotMatch(base, /\bvMat\.y\b/);
  assert.ok(extended.includes('if (miss) { discard; }'));
}

// The sampled position is in front of the camera in positive view distances.
// Include jitter and an asymmetric projection in the round trip.
for (const range of [4200, 12000, 95000, 290000]) {
  const p = new THREE.Matrix4().makePerspective(-1.3, 1.1, 0.6, -0.8, 1, 9000000, THREE.WebGPUCoordinateSystem, true);
  p.elements[8] += 0.0003;
  const point = new THREE.Vector3(-0.2 * range, 0.28 * range, -range);
  const ndc = point.clone().applyMatrix4(p), m = p.elements;
  const along = m[14] / (Math.fround(ndc.z) + m[10]);
  const eye = new THREE.Vector3(-(ndc.x + m[8]) / m[0], -(ndc.y + m[9]) / m[5], 1).multiplyScalar(along);
  assert.ok(eye.add(point).length() < range * 1e-6);
}

const camera = { matrixWorld: new THREE.Matrix4().makeTranslation(10000, 5123, -3000) };
const tileAt = x => ({ matrixWorld: new THREE.Matrix4().makeTranslation(x, 5123, -3000),
  material: { userData: { wgslWorld: { distantLand: 4200 } } } });
assert.ok(distantView([tileAt(20000), tileAt(14200)], camera));
assert.ok(!distantView([tileAt(20000), tileAt(5801)], camera));

const pipelines = [], destroyed = [];
const device = {
  createBindGroupLayout: d => d, createBindGroup: d => d, createPipelineLayout: d => d,
  createRenderPipelineAsync(d) { pipelines.push(d); return Promise.resolve(d); },
  createTexture(d) { return { createView: v => v, destroy: () => destroyed.push(d.size) }; },
};
const world = { device };
const variants = { source: { fragment: { module: {}, constants: { test: 1 } }, depthStencil: { format: 'depth32float' } } };
const tile = { getBindGroupLayout: i => i };
assert.equal(groundResolve(world, variants, tile), null);
assert.equal(groundResolve(world, variants, tile), null);
await Promise.all(pipelines);
const ready = groundResolve(world, variants, tile);
assert.equal(pipelines.length, 2);
assert.equal(ready.mark.depthStencil.depthCompare, 'equal');
assert.equal(ready.read.depthStencil.depthWriteEnabled, false);
assert.deepEqual(ready.read.fragment.constants, { test: 1, distantLand: 1 });
const size = { width: 2560, height: 1600 };
const a = groundHits(world, size);
assert.equal(groundHits(world, size), a);
assert.deepEqual(a.attachments.map(x => x.view.baseArrayLayer), [0, 1]);
assert.notEqual(groundHits(world, { width: 1024, height: 768 }), a);
assert.deepEqual(destroyed, [[2560, 1600, 2]]);
console.log('Ground resolve shares the original material, depth and motion, reusing one pair of full-size layers.');
