// Native WGSL world renderer (migration milestone C2, docs/engine-webgpu.md).
//
// World surfaces with heavy custom shading (terrain, water, cloud shells,
// stars, the space backdrop ...) are drawn by our own WebGPU pipelines while
// three.js keeps the scene graph: the mesh, its geometry and its transform
// stay ordinary three objects. A material opts in by carrying
// `material.userData.wgslWorld`; three's own render skips it (see the guard
// in ../frame.js) and WgslWorldRenderer draws it into the shared frame target.
//
// Material description (material.userData.wgslWorld):
//   code        WGSL with `vs` / `fs` entry points. Bindings:
//                 @group(0) @binding(0) frame: Frame   (prepended, FRAME_WGSL)
//                 @group(1) @binding(0) object: Object (prepended)
//                 @group(2) @binding(0) U: <material uniforms, from layout>
//                 @group(2) @binding(1..) textures / samplers, see `textures`
//   layout      ordered [name, wgslType] list for U (wgsl-pass.js packing rules)
//   uniforms    the material's { name: { value } } objects (shared with JS code)
//   attributes  [[attributeName, format], ...] in @location order. An
//               InstancedMesh also gets its instanceMatrix as four vec4f at
//               the next four locations (step mode instance).
//   textures    [{ binding, uniform, kind: '2d' | '3d' | 'cube', sampler: { binding } }]
//   phase       'background' (before everything) | 'opaque' (before three's
//               scene) | 'transparent' (after it, sorted back to front)
//   state       { depthTest, depthWrite, cullMode: 'none' | 'front' | 'back',
//                 blend: 'none' | 'alpha' | 'additive' | 'premultiplied' | GPUBlendState,
//                 topology: 'triangle-list' | 'line-list' | 'point-list' }
//   version     bump to rebuild the pipeline after changing code/state
//
// Per draw, the renderer calls object.onBeforeRender and
// material.onBeforeRender exactly like three does, then packs the material
// uniforms into a buffer owned by that mesh, so meshes sharing a material may
// still carry different values.
import * as THREE from 'three/webgpu';
import { computeUniformLayout, packUniforms } from '../post/wgsl-pass.js';

export const FRAME_WGSL = /* wgsl */`
struct Frame {
  projectionMatrix: mat4x4f,
  viewMatrix: mat4x4f,
  cameraPosition: vec3f,
  time: f32,
}
struct Object {
  modelMatrix: mat4x4f,
  modelViewMatrix: mat4x4f,
  normalMatrix: mat3x3f,
}
@group(0) @binding(0) var<uniform> frame: Frame;
@group(1) @binding(0) var<uniform> object: Object;
`;

const FRAME_BYTES = 64 * 2 + 16;
const OBJECT_BYTES = 64 * 2 + 48;
const STRIDE = { float32: 4, float32x2: 8, float32x3: 12, float32x4: 16, uint32: 4, sint32: 4 };
const BLEND = {
  alpha: { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } },
  additive: { color: { srcFactor: 'src-alpha', dstFactor: 'one' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } },
  premultiplied: { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } },
};

const _mv = new THREE.Matrix4();
const _n = new THREE.Matrix3();
const _projView = new THREE.Matrix4();
const _frustum = new THREE.Frustum();
const _sphere = new THREE.Sphere();
const _v = new THREE.Vector3();

function wrap(mode) {
  return mode === THREE.RepeatWrapping ? 'repeat' : mode === THREE.MirroredRepeatWrapping ? 'mirror-repeat' : 'clamp-to-edge';
}

export class WgslWorldRenderer {
  constructor(renderer) {
    this.renderer = renderer;
    this.device = renderer.backend.device;
    this.frameBuffer = this.device.createBuffer({ size: FRAME_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.frameData = new Float32Array(FRAME_BYTES / 4);
    this.materials = new WeakMap();   // material -> compiled pipelines by variant
    this.draws = new WeakMap();       // mesh -> per-mesh buffers and bind groups
    this.buffers = new WeakMap();     // BufferAttribute -> { buffer, version }
    this.samplers = new Map();
    this.time = 0;
    this.stats = { drawn: 0, culled: 0 };
  }

  /* ---- resources */

  gpuBuffer(attribute, usage) {
    const array = attribute.array;
    let entry = this.buffers.get(attribute);
    if (!entry || entry.byteLength !== array.byteLength) {
      entry?.buffer.destroy();
      const size = Math.max(4, Math.ceil(array.byteLength / 4) * 4);
      entry = { buffer: this.device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST }), version: -1, byteLength: array.byteLength };
      this.buffers.set(attribute, entry);
    }
    if (entry.version !== attribute.version) {
      const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
      if (bytes.byteLength % 4 === 0) this.device.queue.writeBuffer(entry.buffer, 0, bytes);
      else {
        const padded = new Uint8Array(Math.ceil(bytes.byteLength / 4) * 4);
        padded.set(bytes);
        this.device.queue.writeBuffer(entry.buffer, 0, padded);
      }
      entry.version = attribute.version;
    }
    return entry.buffer;
  }

  gpuTexture(texture) {
    if (!texture) return null;
    if (!this.renderer.backend.get(texture)?.texture) this.renderer.initTexture(texture);
    return this.renderer.backend.get(texture).texture;
  }

  sampler(texture) {
    const key = [texture.wrapS, texture.wrapT, texture.wrapR, texture.magFilter, texture.minFilter].join('|');
    let s = this.samplers.get(key);
    if (!s) {
      const mipmapped = texture.minFilter === THREE.LinearMipmapLinearFilter || texture.minFilter === THREE.NearestMipmapLinearFilter;
      s = this.device.createSampler({
        addressModeU: wrap(texture.wrapS), addressModeV: wrap(texture.wrapT), addressModeW: wrap(texture.wrapR),
        magFilter: texture.magFilter === THREE.NearestFilter ? 'nearest' : 'linear',
        minFilter: texture.minFilter === THREE.NearestFilter || texture.minFilter === THREE.NearestMipmapNearestFilter ? 'nearest' : 'linear',
        mipmapFilter: mipmapped ? 'linear' : 'nearest',
      });
      this.samplers.set(key, s);
    }
    return s;
  }

  /* ---- pipelines */

  compiled(material, colorFormat, depthFormat, instanced) {
    const desc = material.userData.wgslWorld;
    let variants = this.materials.get(material);
    if (!variants || variants.version !== (desc.version || 0)) {
      variants = { version: desc.version || 0, map: new Map(), layout: computeUniformLayout(desc.layout || []), module: null };
      variants.module = this.device.createShaderModule({ label: material.name || 'wgsl-world', code: FRAME_WGSL + desc.code });
      variants.module.getCompilationInfo().then((info) => {
        for (const m of info.messages) if (m.type === 'error') console.error(`WGSL world material "${material.name}" ${m.lineNum}:${m.linePos} ${m.message}`);
      });
      this.materials.set(material, variants);
    }
    const key = `${colorFormat}|${depthFormat}|${instanced ? 1 : 0}`;
    let state = variants.map.get(key);
    if (state) return state;
    const attributes = desc.attributes || [['position', 'float32x3']];
    const st = desc.state || {};
    const buffers = attributes.map(([, format], location) => ({
      arrayStride: STRIDE[format],
      attributes: [{ shaderLocation: location, offset: 0, format }],
    }));
    if (instanced) {
      buffers.push({
        arrayStride: 64, stepMode: 'instance',
        attributes: [0, 1, 2, 3].map((c) => ({ shaderLocation: attributes.length + c, offset: c * 16, format: 'float32x4' })),
      });
    }
    const blend = typeof st.blend === 'object' ? st.blend : BLEND[st.blend] || undefined;
    const pipeline = this.device.createRenderPipeline({
      label: `wgsl-world:${material.name || 'material'}`,
      layout: 'auto',
      vertex: { module: variants.module, entryPoint: 'vs', buffers },
      fragment: { module: variants.module, entryPoint: 'fs', targets: [{ format: colorFormat, blend }] },
      primitive: { topology: st.topology || 'triangle-list', cullMode: st.cullMode || 'back', frontFace: 'ccw' },
      depthStencil: {
        format: depthFormat,
        depthWriteEnabled: st.depthWrite !== false,
        // Reversed depth: near is 1, far is 0.
        depthCompare: st.depthTest === false ? 'always' : 'greater-equal',
      },
    });
    state = {
      pipeline, layout: variants.layout, attributes, textures: desc.textures || [],
      frameGroup: this.device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.frameBuffer } }] }),
    };
    variants.map.set(key, state);
    return state;
  }

  // Per mesh: its object matrices and its own copy of the material uniforms.
  drawState(mesh, state, desc) {
    let entry = this.draws.get(mesh);
    if (!entry || entry.pipeline !== state.pipeline) {
      const objectBuffer = entry?.objectBuffer || this.device.createBuffer({ size: OBJECT_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const uniformBuffer = state.layout.byteSize
        ? this.device.createBuffer({ size: state.layout.byteSize, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
        : null;
      entry?.uniformBuffer?.destroy();
      entry = {
        pipeline: state.pipeline, objectBuffer, uniformBuffer, objectData: new Float32Array(OBJECT_BYTES / 4),
        objectGroup: this.device.createBindGroup({ layout: state.pipeline.getBindGroupLayout(1), entries: [{ binding: 0, resource: { buffer: objectBuffer } }] }),
        materialGroup: null, bound: [],
      };
      this.draws.set(mesh, entry);
    }
    if (state.layout.byteSize || state.textures.length) {
      const entries = [];
      const bound = [];
      if (entry.uniformBuffer) entries.push({ binding: 0, resource: { buffer: entry.uniformBuffer } });
      for (const t of state.textures) {
        const texture = desc.uniforms[t.uniform]?.value || null;
        const gpu = this.gpuTexture(texture);
        bound.push(gpu);
        entries.push({ binding: t.binding, resource: gpu.createView({ dimension: t.kind === '3d' ? '3d' : t.kind === 'cube' ? 'cube' : '2d' }) });
        if (t.sampler) entries.push({ binding: t.sampler.binding, resource: this.sampler(texture) });
      }
      // Rebuild only when a bound texture object changed (resize, swap).
      if (!entry.materialGroup || bound.some((g, i) => g !== entry.bound[i])) {
        entry.materialGroup = this.device.createBindGroup({ layout: state.pipeline.getBindGroupLayout(2), entries });
        entry.bound = bound;
      }
    }
    return entry;
  }

  /* ---- drawing */

  /** Draw every visible world mesh of `phase` into target (colour + depth texture). */
  draw(scene, camera, target, phase) {
    _projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_projView, THREE.WebGPUCoordinateSystem, camera.reversedDepth);
    const items = [];
    scene.traverseVisible((object) => {
      if (!object.isMesh || !object.layers.test(camera.layers)) return;
      const desc = object.material?.userData?.wgslWorld;
      if (!desc || (desc.phase || 'opaque') !== phase) return;
      if (object.frustumCulled && object.geometry) {
        if (!object.geometry.boundingSphere) object.geometry.computeBoundingSphere();
        _sphere.copy(object.geometry.boundingSphere).applyMatrix4(object.matrixWorld);
        if (!_frustum.intersectsSphere(_sphere)) { this.stats.culled++; return; }
      }
      items.push(object);
    });
    if (!items.length) return 0;
    if (phase === 'transparent') {
      for (const o of items) o.__wgslDepth = _v.setFromMatrixPosition(o.matrixWorld).applyMatrix4(camera.matrixWorldInverse).z;
      items.sort((a, b) => (a.renderOrder - b.renderOrder) || (a.__wgslDepth - b.__wgslDepth));
    } else items.sort((a, b) => a.renderOrder - b.renderOrder);

    const colorTexture = this.gpuTexture(target.texture);
    const depthTexture = this.gpuTexture(target.depthTexture);
    const f = this.frameData;
    f.set(camera.projectionMatrix.elements, 0);
    f.set(camera.matrixWorldInverse.elements, 16);
    f[32] = camera.matrixWorld.elements[12]; f[33] = camera.matrixWorld.elements[13]; f[34] = camera.matrixWorld.elements[14];
    f[35] = this.time;
    this.device.queue.writeBuffer(this.frameBuffer, 0, f);

    const encoder = this.device.createCommandEncoder({ label: `wgsl-world:${phase}` });
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: colorTexture.createView(), loadOp: 'load', storeOp: 'store' }],
      depthStencilAttachment: { view: depthTexture.createView(), depthLoadOp: 'load', depthStoreOp: 'store' },
    });
    for (const mesh of items) {
      const material = mesh.material, desc = material.userData.wgslWorld, geometry = mesh.geometry;
      // three's per-draw hooks keep driving the uniforms, as on WebGL.
      mesh.onBeforeRender?.(this.renderer, scene, camera, geometry, material, null);
      material.onBeforeRender?.(this.renderer, scene, camera, geometry, mesh, null);
      const instanced = Boolean(mesh.isInstancedMesh);
      const state = this.compiled(material, colorTexture.format, depthTexture.format, instanced);
      const entry = this.drawState(mesh, state, desc);
      if (entry.uniformBuffer) this.device.queue.writeBuffer(entry.uniformBuffer, 0, packUniforms(state.layout, desc.uniforms));
      _mv.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
      _n.getNormalMatrix(_mv);
      entry.objectData.set(mesh.matrixWorld.elements, 0);
      entry.objectData.set(_mv.elements, 16);
      const n = _n.elements;
      entry.objectData.set([n[0], n[1], n[2], 0, n[3], n[4], n[5], 0, n[6], n[7], n[8], 0], 32);
      this.device.queue.writeBuffer(entry.objectBuffer, 0, entry.objectData);

      pass.setPipeline(state.pipeline);
      pass.setBindGroup(0, state.frameGroup);
      pass.setBindGroup(1, entry.objectGroup);
      if (entry.materialGroup) pass.setBindGroup(2, entry.materialGroup);
      state.attributes.forEach(([name], slot) => pass.setVertexBuffer(slot, this.gpuBuffer(geometry.getAttribute(name), GPUBufferUsage.VERTEX)));
      const instances = instanced ? mesh.count : 1;
      if (instanced) pass.setVertexBuffer(state.attributes.length, this.gpuBuffer(mesh.instanceMatrix, GPUBufferUsage.VERTEX));
      const range = geometry.drawRange;
      if (geometry.index) {
        const index = geometry.index;
        pass.setIndexBuffer(this.gpuBuffer(index, GPUBufferUsage.INDEX), index.array instanceof Uint32Array ? 'uint32' : 'uint16');
        const count = Math.min(index.count - range.start, range.count);
        pass.drawIndexed(count, instances, range.start);
      } else {
        const total = geometry.getAttribute('position').count;
        pass.draw(Math.min(total - range.start, range.count), instances, range.start);
      }
      this.stats.drawn++;
    }
    pass.end();
    this.device.queue.submit([encoder.finish()]);
    return items.length;
  }
}
