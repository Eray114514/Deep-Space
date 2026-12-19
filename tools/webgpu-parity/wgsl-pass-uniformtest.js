// Pure Node unit test for WgslPass uniform packing and box-filter mipmaps.
// Run: node tools/webgpu-parity/wgsl-pass-uniformtest.js
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  WgslPass,
  computeUniformLayout,
  packUniforms,
  generateBoxMipmaps2D,
  generateBoxMipmaps3D,
} from '../../src/webgpu/post/wgsl-pass.js';

// Reuse a vegetation uniform buffer across changing footprints and a
// shorter list. Neither stale components nor padding may survive.
{
  const layout = computeUniformLayout([
    ['count', 'i32'], ['pos', 'array<vec4f, 3>'], ['pressure', 'array<vec4<f32>, 2>'], ['tail', 'f32'],
  ]);
  const pos = [new THREE.Vector4(1, 2, 3, 4), new THREE.Vector4(5, 6, 7, 8), [9, 10, 11, 12]];
  const pressure = new Float32Array([1, 0, 0.5, 1, 2, 3, 4, 5]);
  const uniforms = { pos: { value: pos }, pressure: { value: pressure }, tail: { value: 42 } };
  const buffer = packUniforms(layout, uniforms);
  const f32 = new Float32Array(buffer);
  assert.deepEqual([...f32.slice(4, 25)], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, ...pressure, 42]);
  pos.length = 1;
  pos[0].y = -9;
  pressure[2] = 0.75;
  packUniforms(layout, uniforms, { buffer, bytes: new Uint8Array(buffer), f32 });
  assert.deepEqual([...f32.slice(4, 25)], [1, -9, 3, 4, 0, 0, 0, 0, 0, 0, 0, 0, ...pressure, 42]);
}

// 1. Scalar, vec2, vec3 + trailing scalar packing, vec4, mat3x3f, mat4x4f alignment
{
  const layout = computeUniformLayout([
    ['uScalarA', 'f32'],       // 0..4
    ['uVec2', 'vec2f'],        // align 8 -> 8..16
    ['uVec3', 'vec3f'],        // align 16 -> 16..28 (size 12)
    ['uPackAfterVec3', 'f32'], // align 4 -> 28..32 (packs into vec3 tail!)
    ['uVec3b', 'vec3f'],       // align 16 -> 32..44
    ['uVec2AfterVec3', 'vec2f'], // align 8 -> 48..56 (cannot fit at 44)
    ['uInt', 'i32'],           // align 4 -> 56..60
    ['uUint', 'u32'],          // align 4 -> 60..64
    ['uMat3', 'mat3x3f'],      // align 16 -> 64..112 (48 bytes)
    ['uAfterMat3', 'f32'],     // align 4 -> 112..116 (NOT 108!)
    ['uMat4', 'mat4x4f'],      // align 16 -> 128..192 (64 bytes)
    ['uColor', 'vec3f'],       // align 16 -> 192..204
  ]);

  const byName = Object.fromEntries(layout.fields.map((f) => [f.name, f]));
  assert.equal(byName.uScalarA.offset, 0);
  assert.equal(byName.uVec2.offset, 8);
  assert.equal(byName.uVec3.offset, 16);
  assert.equal(byName.uPackAfterVec3.offset, 28);
  assert.equal(byName.uVec3b.offset, 32);
  assert.equal(byName.uVec2AfterVec3.offset, 48);
  assert.equal(byName.uInt.offset, 56);
  assert.equal(byName.uUint.offset, 60);
  assert.equal(byName.uMat3.offset, 64);
  assert.equal(byName.uMat3.size, 48);
  assert.equal(byName.uAfterMat3.offset, 112);
  assert.equal(byName.uMat4.offset, 128);
  assert.equal(byName.uMat4.size, 64);
  assert.equal(byName.uColor.offset, 192);
  assert.equal(layout.structSize, 208);
  assert.equal(layout.byteSize, 208);

  const m3 = new THREE.Matrix3().set(
    1, 4, 7,
    2, 5, 8,
    3, 6, 9,
  ); // column-major elements: [1,2,3, 4,5,6, 7,8,9]
  const m4 = new THREE.Matrix4().set(
    10, 14, 18, 22,
    11, 15, 19, 23,
    12, 16, 20, 24,
    13, 17, 21, 25,
  );
  const buf = packUniforms(layout, {
    uScalarA: { value: 1.5 },
    uVec2: { value: new THREE.Vector2(2.5, -3.5) },
    uVec3: { value: new THREE.Vector3(4, 5, 6) },
    uPackAfterVec3: { value: 7.25 },
    uVec3b: { value: new THREE.Vector3(-1, -2, -3) },
    uVec2AfterVec3: { value: new THREE.Vector2(8, 9) },
    uInt: { value: -42 },
    uUint: { value: 3000000000 },
    uMat3: { value: m3 },
    uAfterMat3: { value: 99.5 },
    uMat4: { value: m4 },
    uColor: { value: new THREE.Color(0.25, 0.5, 0.75) },
  });

  const f32 = new Float32Array(buf);
  const i32 = new Int32Array(buf);
  const u32 = new Uint32Array(buf);

  assert.equal(f32[0], 1.5);
  assert.equal(f32[1], 0); // padding zeroed
  assert.deepEqual([...f32.slice(2, 4)], [2.5, -3.5]);
  assert.deepEqual([...f32.slice(4, 8)], [4, 5, 6, 7.25]);
  assert.deepEqual([...f32.slice(8, 11)], [-1, -2, -3]);
  assert.equal(f32[11], 0);
  assert.deepEqual([...f32.slice(12, 14)], [8, 9]);
  assert.equal(i32[14], -42);
  assert.equal(u32[15], 3000000000);
  // mat3x3f: 3 columns each padded to 4 floats
  assert.deepEqual([...f32.slice(16, 28)], [1, 2, 3, 0, 4, 5, 6, 0, 7, 8, 9, 0]);
  assert.equal(f32[28], 99.5);
  assert.deepEqual([...f32.slice(32, 48)], [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]);
  assert.deepEqual([...f32.slice(48, 51)], [0.25, 0.5, 0.75]);
}

// 2. Arrays in uniform address space (vec4f arrays: scalar list, Vector4[], Vector3[], Color[], flat Float32Array; mat3x3f[], mat4x4f[])
{
  const layout = computeUniformLayout([
    ['uScalars', 'array<vec4f, 4>'],     // 0..64 (stride 16)
    ['uVec4s', 'array<vec4f, 2>'],       // 64..96
    ['uVec3s', 'array<vec3f, 2>'],       // 96..128 (stride 16)
    ['uColors', 'array<vec4f, 2>'],      // 128..160
    ['uFlatVec4s', 'array<vec4f, 2>'],   // 160..192
    ['uMat3s', 'array<mat3x3f, 2>'],     // 192..288 (stride 48)
    ['uMat4s', 'array<mat4x4f, 2>'],     // 288..416 (stride 64)
  ]);

  assert.equal(layout.byteSize, 416);

  const m3a = new THREE.Matrix3().identity();
  const m3b = new THREE.Matrix3().set(2, 0, 0, 0, 3, 0, 0, 0, 4);
  const m4a = new THREE.Matrix4().identity();
  const m4b = new THREE.Matrix4().makeTranslation(5, 6, 7);

  const buf = packUniforms(layout, {
    uScalars: { value: [11, 22, 33, 44] },
    uVec4s: { value: [new THREE.Vector4(1, 2, 3, 4), new THREE.Vector4(5, 6, 7, 8)] },
    uVec3s: { value: [new THREE.Vector3(9, 10, 11), new THREE.Vector3(12, 13, 14)] },
    uColors: { value: [new THREE.Color(1, 0.5, 0.25), new THREE.Color(0, 0.75, 1)] },
    uFlatVec4s: { value: new Float32Array([10, 20, 30, 40, 50, 60, 70, 80]) },
    uMat3s: { value: [m3a, m3b] },
    uMat4s: { value: [m4a, m4b] },
  });

  const f32 = new Float32Array(buf);
  assert.deepEqual([...f32.slice(0, 16)], [
    11, 0, 0, 0,
    22, 0, 0, 0,
    33, 0, 0, 0,
    44, 0, 0, 0,
  ]);
  assert.deepEqual([...f32.slice(16, 24)], [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual([...f32.slice(24, 32)], [9, 10, 11, 0, 12, 13, 14, 0]);
  assert.deepEqual([...f32.slice(32, 40)], [1, 0.5, 0.25, 1, 0, 0.75, 1, 1]);
  assert.deepEqual([...f32.slice(40, 48)], [10, 20, 30, 40, 50, 60, 70, 80]);
  assert.deepEqual([...f32.slice(48, 60)], [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
  assert.deepEqual([...f32.slice(60, 72)], [2, 0, 0, 0, 0, 3, 0, 0, 0, 0, 4, 0]);
  assert.deepEqual([...f32.slice(72, 88)], [...m4a.elements]);
  assert.deepEqual([...f32.slice(88, 104)], [...m4b.elements]);
}

// 3. Reject non-16-byte-stride uniform arrays per WGSL uniform address space rules
{
  assert.throws(() => computeUniformLayout([['bad', 'array<f32, 4>']]), /multiple of 16/);
  assert.throws(() => computeUniformLayout([['bad', 'array<vec2f, 4>']]), /multiple of 16/);
  assert.throws(() => computeUniformLayout([['bad', 'invalidType']]), /Unsupported WGSL/);
}

// 4. Box-filter 2D mipmaps (POT + NPOT + HalfFloat + Float32)
{
  // 4x4 RGBA8
  const data = new Uint8Array(4 * 4 * 4);
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      const i = (y * 4 + x) * 4;
      data[i] = x < 2 && y < 2 ? 100 : 200;
      data[i + 1] = (x + y) * 20;
      data[i + 2] = 0;
      data[i + 3] = 255;
    }
  }
  const mips = generateBoxMipmaps2D(data, 4, 4, 4, THREE.UnsignedByteType);
  assert.equal(mips.length, 3);
  assert.deepEqual(mips.map((m) => [m.width, m.height]), [[4, 4], [2, 2], [1, 1]]);
  // Top-left 2x2 quad is all R=100; other 3 quads are all R=200
  assert.equal(mips[1].data[0], 100);
  assert.equal(mips[1].data[4], 200);
  assert.equal(mips[1].data[8], 200);
  assert.equal(mips[1].data[12], 200);
  // 1x1 average of (100, 200, 200, 200) = 175
  assert.equal(mips[2].data[0], 175);
  assert.equal(mips[2].data[3], 255);

  // NPOT 5x3 Float32 constant field preserves exact constant
  const npot = new Float32Array(5 * 3 * 4).fill(3.25);
  const npotMips = generateBoxMipmaps2D(npot, 5, 3, 4, THREE.FloatType);
  assert.deepEqual(npotMips.map((m) => [m.width, m.height]), [[5, 3], [2, 1], [1, 1]]);
  for (const m of npotMips) {
    for (const v of m.data) assert.ok(Math.abs(v - 3.25) < 1e-6);
  }
}

// 5. Box-filter 3D mipmaps (8x8x8 RGBA8 -> 4 levels down to 1x1x1)
{
  const N = 8;
  const vol = new Uint8Array(N * N * N * 4);
  for (let z = 0; z < N; z++) {
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const i = ((z * N + y) * N + x) * 4;
        vol[i] = x < 4 ? 40 : 120;
        vol[i + 1] = y < 4 ? 80 : 160;
        vol[i + 2] = z < 4 ? 0 : 200;
        vol[i + 3] = 255;
      }
    }
  }
  const mips3d = generateBoxMipmaps3D(vol, N, N, N, 4, THREE.UnsignedByteType);
  assert.equal(mips3d.length, 4);
  assert.deepEqual(mips3d.map((m) => [m.width, m.height, m.depth]), [[8, 8, 8], [4, 4, 4], [2, 2, 2], [1, 1, 1]]);
  assert.deepEqual([...mips3d[3].data], [80, 120, 100, 255]);
}

// The drive can be interrupted by a pulse or by a change of scene.
// A late async compilation must not replace a live pipeline or resurrect one.
{
  const variants = [];
  let finish;
  const device = {
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    createRenderPipeline(descriptor) { return { descriptor }; },
    createRenderPipelineAsync(descriptor) {
      variants.push(descriptor);
      return new Promise(resolve => { finish = resolve; });
    },
  };
  const make = () => new WgslPass({ backend: { device } }, { code: '', label: 'transit' });
  const format = 'rgba16float';
  const warm = make();
  const ready = warm.prewarmAsync(format);
  const compiled = {};
  finish(compiled);
  await ready;
  assert.equal(warm._getPipeline([format]), compiled);
  await warm.prewarmAsync(format);
  assert.equal(variants.length, 1);
  const pulse = make();
  const pending = pulse.prewarmAsync(format);
  const drawn = pulse._getPipeline([format]);
  assert.deepEqual(variants.at(-1), drawn.descriptor);
  finish({});
  await pending;
  assert.equal(pulse._getPipeline([format]), drawn);
  const gone = make();
  const late = gone.prewarmAsync(format);
  gone.dispose();
  finish({});
  await late;
  assert.equal(gone._pipelines.size, 0);
}

// Pass descriptors are reused. The GPU binding must still change on a
// resized render target, in-place sampler edits, buffer swaps and new layouts.
{
  const device = {
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    createSampler: desc => desc,
    createBindGroup: ({ entries }) => entries.map(e => e.resource.buffer ?? e.resource),
  };
  const page = { texture: { createView: () => ({ width: 10 }) } };
  const backend = { device, has: () => true, get: () => page };
  const tex = new THREE.Texture();
  tex.isRenderTargetTexture = true;
  const stream = { value: {} };
  const pass = new WgslPass({ backend }, {
    code: '', uniforms: { source: { value: tex }, stream },
    textures: { 1: { uniform: 'source', sampler: true }, 3: { kind: 'buffer', uniform: 'stream' } },
  });
  const pipeline = { getBindGroupLayout: () => ({}) };
  const first = pass._getBindGroup(pipeline);
  assert.equal(first, pass._getBindGroup(pipeline));
  tex.wrapS = THREE.RepeatWrapping;
  const repeated = pass._getBindGroup(pipeline);
  assert.equal(repeated[1].addressModeU, 'repeat');
  assert.equal(first[0], repeated[0]);
  assert.notEqual(first[1], repeated[1]);
  page.texture = { createView: () => ({ width: 20 }) };
  const resized = pass._getBindGroup(pipeline);
  assert.equal(resized[0].width, 20);
  assert.equal(resized[1], repeated[1]);
  stream.value = {};
  const rebound = pass._getBindGroup(pipeline);
  assert.equal(rebound[2], stream.value);
  assert.notEqual(rebound, resized);
  assert.equal(rebound, pass._getBindGroup(pipeline));
  assert.notEqual(rebound, pass._getBindGroup({ ...pipeline }));
  pass.dispose();
}

console.log('wgsl-pass-uniformtest: ALL PASSED');
