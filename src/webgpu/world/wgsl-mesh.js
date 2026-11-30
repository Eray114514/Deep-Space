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
//                 @group(0) @binding(0) frame: Frame (prepended, see FRAME_WGSL)
//                 @group(1) @binding(0) object: Object (prepended)
//                 @group(2) @binding(0) U: <material uniforms, from layout>
//                 @group(2) @binding(1..) textures / samplers, see `textures`
//   layout      ordered [name, wgslType] list for U (wgsl-pass.js packing rules)
//   uniforms    the material's { name: { value } } objects (shared with JS code)
//   attributes  [[attributeName, format], ...] in shaderLocation order
//   textures    [{ binding, uniform, kind: '2d', sampler: { binding } }]
//   phase       'background' | 'opaque'
//   state       { depthTest, depthWrite, cullMode: 'none' | 'front' | 'back' }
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

const CULL = { none: 'none', front: 'front', back: 'back' };
const _mv = new THREE.Matrix4();
const _n = new THREE.Matrix3();

function wrap(mode) {
  return mode === THREE.RepeatWrapping ? 'repeat' : mode === THREE.MirroredRepeatWrapping ? 'mirror-repeat' : 'clamp-to-edge';
}

export class WgslWorldRenderer {
  constructor(renderer) {
    this.renderer = renderer;
    this.device = renderer.backend.device;
    this.frameBuffer = this.device.createBuffer({ size: FRAME_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.frameData = new Float32Array(FRAME_BYTES / 4);
    this.materials = new WeakMap();   // material -> compiled state
    this.objects = new WeakMap();     // mesh -> { buffer, bindGroup }
    this.buffers = new WeakMap();     // BufferAttribute -> { buffer, version }
    this.samplers = new Map();
    this.time = 0;
  }

  /* ---- resources */

  gpuBuffer(attribute, usage) {
    const array = attribute.array;
    let entry = this.buffers.get(attribute);
    if (!entry || entry.byteLength !== array.byteLength) {
      entry?.buffer.destroy();
      const size = Math.ceil(array.byteLength / 4) * 4;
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
    const data = this.renderer.backend.get(texture);
    if (!data?.texture) this.renderer.initTexture(texture);
    return this.renderer.backend.get(texture).texture;
  }

  sampler(texture) {
    const key = [texture.wrapS, texture.wrapT, texture.magFilter, texture.minFilter].join('|');
    let s = this.samplers.get(key);
    if (!s) {
      const mipmapped = texture.minFilter === THREE.LinearMipmapLinearFilter || texture.minFilter === THREE.NearestMipmapLinearFilter;
      s = this.device.createSampler({
        addressModeU: wrap(texture.wrapS), addressModeV: wrap(texture.wrapT),
        magFilter: texture.magFilter === THREE.NearestFilter ? 'nearest' : 'linear',
        minFilter: texture.minFilter === THREE.NearestFilter ? 'nearest' : 'linear',
        mipmapFilter: mipmapped ? 'linear' : 'nearest',
      });
      this.samplers.set(key, s);
    }
    return s;
  }

  /* ---- pipelines */

  compiled(material, colorFormat, depthFormat) {
    let state = this.materials.get(material);
    const desc = material.userData.wgslWorld;
    const key = `${colorFormat}|${depthFormat}|${desc.version || 0}`;
    if (state?.key === key) return state;
    const layout = computeUniformLayout(desc.layout || []);
    const module = this.device.createShaderModule({ label: material.name || 'wgsl-world', code: FRAME_WGSL + desc.code });
    module.getCompilationInfo().then((info) => {
      for (const m of info.messages) if (m.type === 'error') console.error(`WGSL world material "${material.name}" ${m.lineNum}:${m.linePos} ${m.message}`);
    });
    const attributes = desc.attributes || [['position', 'float32x3']];
    const st = desc.state || {};
    const pipeline = this.device.createRenderPipeline({
      label: `wgsl-world:${material.name || 'material'}`,
      layout: 'auto',
      vertex: {
        module, entryPoint: 'vs',
        buffers: attributes.map(([, format], location) => ({
          arrayStride: { float32: 4, float32x2: 8, float32x3: 12, float32x4: 16 }[format],
          attributes: [{ shaderLocation: location, offset: 0, format }],
        })),
      },
      fragment: { module, entryPoint: 'fs', targets: [{ format: colorFormat }] },
      primitive: { topology: 'triangle-list', cullMode: CULL[st.cullMode || 'back'], frontFace: 'ccw' },
      depthStencil: {
        format: depthFormat,
        depthWriteEnabled: st.depthWrite !== false,
        // Reversed depth: near is 1, far is 0.
        depthCompare: st.depthTest === false ? 'always' : 'greater-equal',
      },
    });
    const uniformBuffer = layout.byteSize
      ? this.device.createBuffer({ size: layout.byteSize, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
      : null;
    state = { key, pipeline, layout, uniformBuffer, attributes, textures: desc.textures || [], bindGroup: null, bound: [] };
    this.materials.set(material, state);
    return state;
  }

  materialBindGroup(state, desc) {
    const entries = [];
    const bound = [];
    if (state.uniformBuffer) entries.push({ binding: 0, resource: { buffer: state.uniformBuffer } });
    for (const t of state.textures) {
      const texture = desc.uniforms[t.uniform]?.value || null;
      const gpu = this.gpuTexture(texture);
      bound.push(gpu);
      entries.push({ binding: t.binding, resource: gpu.createView({ dimension: t.kind === '3d' ? '3d' : '2d' }) });
      if (t.sampler) entries.push({ binding: t.sampler.binding, resource: this.sampler(texture) });
    }
    // Rebuild only when a bound texture object changed (resize, swap).
    if (!state.bindGroup || bound.some((g, i) => g !== state.bound[i])) {
      state.bindGroup = this.device.createBindGroup({ layout: state.pipeline.getBindGroupLayout(2), entries });
      state.bound = bound;
    }
    return state.bindGroup;
  }

  objectBindGroup(mesh, state) {
    let entry = this.objects.get(mesh);
    if (!entry || entry.pipeline !== state.pipeline) {
      const buffer = entry?.buffer || this.device.createBuffer({ size: OBJECT_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      entry = {
        buffer, pipeline: state.pipeline, data: new Float32Array(OBJECT_BYTES / 4),
        bindGroup: this.device.createBindGroup({ layout: state.pipeline.getBindGroupLayout(1), entries: [{ binding: 0, resource: { buffer } }] }),
      };
      this.objects.set(mesh, entry);
    }
    return entry;
  }

  /* ---- drawing */

  /** Draw every visible world mesh of `phase` into target (colour + depth texture). */
  draw(scene, camera, target, phase) {
    const items = [];
    scene.traverseVisible((object) => {
      if (!object.isMesh || !object.layers.test(camera.layers)) return;
      const desc = object.material?.userData?.wgslWorld;
      if (desc && (desc.phase || 'opaque') === phase) items.push(object);
    });
    if (!items.length) return 0;
    items.sort((a, b) => a.renderOrder - b.renderOrder);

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
    let frameGroup = null;
    for (const mesh of items) {
      const material = mesh.material, desc = material.userData.wgslWorld;
      const state = this.compiled(material, colorTexture.format, depthTexture.format);
      if (state.uniformBuffer) {
        this.device.queue.writeBuffer(state.uniformBuffer, 0, packUniforms(state.layout, desc.uniforms));
      }
      frameGroup ||= this.device.createBindGroup({ layout: state.pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.frameBuffer } }] });
      const object = this.objectBindGroup(mesh, state);
      _mv.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
      _n.getNormalMatrix(_mv);
      object.data.set(mesh.matrixWorld.elements, 0);
      object.data.set(_mv.elements, 16);
      const n = _n.elements;
      object.data.set([n[0], n[1], n[2], 0, n[3], n[4], n[5], 0, n[6], n[7], n[8], 0], 32);
      this.device.queue.writeBuffer(object.buffer, 0, object.data);

      const geometry = mesh.geometry;
      pass.setPipeline(state.pipeline);
      pass.setBindGroup(0, frameGroup);
      pass.setBindGroup(1, object.bindGroup);
      if (state.layout.byteSize || state.textures.length) pass.setBindGroup(2, this.materialBindGroup(state, desc));
      state.attributes.forEach(([name], slot) => pass.setVertexBuffer(slot, this.gpuBuffer(geometry.getAttribute(name), GPUBufferUsage.VERTEX)));
      if (geometry.index) {
        const index = geometry.index;
        pass.setIndexBuffer(this.gpuBuffer(index, GPUBufferUsage.INDEX), index.array instanceof Uint32Array ? 'uint32' : 'uint16');
        pass.drawIndexed(index.count);
      } else pass.draw(geometry.getAttribute('position').count);
    }
    pass.end();
    this.device.queue.submit([encoder.finish()]);
    return items.length;
  }
}
