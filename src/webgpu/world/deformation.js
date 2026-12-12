import { deformationChunks } from './three-chunks-wgsl.js';
import { previousValues } from './temporal-inputs.js';
import { shaderInput } from './vertex-formats.js';
import { ResourceOwners } from './resource-owners.js';

// RGB(A) texels follow WebGLMorphtargets: one array layer per target,
// position/normal/color at offsets 0/1/2, even if an earlier slot is absent.
function morphAtlas(device, geometry) {
  const { position, normal, color } = geometry.morphAttributes;
  const stride = color ? 3 : normal ? 2 : 1;
  const layers = (position || normal).length;
  const vertices = geometry.attributes.position.count;
  const width = Math.min(vertices * stride, device.limits.maxTextureDimension2D);
  const height = Math.ceil(vertices * stride / width);
  const size = [width, height, layers];
  const texture = device.createTexture({ label: 'wgsl-world.morphs', size,
    format: 'rgba32float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  const fields = [position, normal, color];
  const sources = fields.flatMap((list) => list || []);
  const versions = sources.map((a) => (a.data || a).version);
  const data = new Float32Array(width * height * 4);
  for (let layer = 0; layer < layers; layer++) {
    for (let offset = 0; offset < stride; offset++) {
      const field = fields[offset]?.[layer];
      if (!field) continue;
      for (let v = 0; v < vertices; v++) {
        const i = (v * stride + offset) * 4;
        data[i] = field.getX(v);
        data[i + 1] = field.getY(v);
        data[i + 2] = field.getZ(v);
        data[i + 3] = offset === 2 ? (field.itemSize === 4 ? field.getW(v) : 1) : 0;
      }
    }
    device.queue.writeTexture({ texture, origin: [0, 0, layer] }, data,
      { bytesPerRow: width * 16 }, [width, height, 1]);
  }
  return { texture, view: texture.createView({ dimension: '2d-array' }), stride, layers, sources, versions };
}

export class WorldDeformation {
  constructor(device, shaderModule) {
    this.shaderModule = shaderModule;
    this.device = device;
    this.atlases = new WeakMap();
    this.owners = new ResourceOwners(geometry => {
      this.atlases.get(geometry)?.texture.destroy();
      this.atlases.delete(geometry);
    });
    this.palettes = new WeakMap();
    this.layouts = new Map();
  }

  variant(base, mesh, frameLayout, objectLayout, frameCode, programs) {
    const { position, normal } = mesh.geometry.morphAttributes;
    const skin = !!mesh.isSkinnedMesh;
    const key = Number(skin) + (position?.length ? 2 : 0) + (normal?.length ? 4 : 0);
    if (!key) return base;
    base.variants ||= new Map();
    if (base.variants.has(key)) return base.variants.get(key);
    const morph = !!(key & 6);
    let layout = this.layouts.get(key);
    if (!layout) {
      const storage = (binding) => ({ binding, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } });
      const entries = [storage(0), storage(3)];
      if (skin) entries.push(storage(1), storage(4));
      if (morph) entries.push({ binding: 2, visibility: GPUShaderStage.VERTEX,
        texture: { sampleType: 'unfilterable-float', viewDimension: '2d-array' } });
      layout = this.device.createBindGroupLayout({ entries });
      this.layouts.set(key, layout);
    }
    const chunks = deformationChunks({ skin, position: key & 2, normal: key & 4 }, base.attributes.length);
    const code = base.descriptor.code.replace('@vertex fn vs(', '@vertex fn vs(' + chunks.inputs)
      .replace('/* world_deform_vertex */', chunks.body)
      .replace('/* world_skin_vertex */', skin ? (base.descriptor.skinVertex || '') : '');
    const module = this.shaderModule(frameCode + chunks.declarations + code, 'wgsl-world.deformed');
    const attributes = skin ? [...base.attributes, ['skinIndex', 'vec4f'], ['skinWeight', 'vec4f']] : base.attributes;
    const variant = { ...base, module, temporalModules: null, temporalShared: null, pairLayout: null, streamLayout: null,
      attributes, inputs: attributes.map(([, type]) => shaderInput(type)),
      pipelines: programs.variants(module, base.signature + key), deformationLayout: layout, morph, skin,
      pipelineLayout: this.device.createPipelineLayout({ bindGroupLayouts: [frameLayout, objectLayout, base.materialLayout, layout] }) };
    base.variants.set(key, variant);
    return variant;
  }

  atlas(geometry) {
    let entry = this.atlases.get(geometry);
    const morph = geometry.morphAttributes;
    let i = 0;
    let valid = !!entry;
    for (const fields of [morph.position, morph.normal, morph.color]) {
      for (const a of fields || []) {
        if (entry?.sources[i] !== a || entry.versions[i] !== (a.data || a).version) valid = false;
        i++;
      }
    }
    if (!valid || i !== entry.sources.length) {
      if (!entry) this.owners.watch(geometry);
      entry?.texture.destroy();
      entry = morphAtlas(this.device, geometry);
      this.atlases.set(geometry, entry);
    }
    return entry;
  }

  buffer(size, label) {
    return this.device.createBuffer({ label, size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  }

  palette(skeleton, passId) {
    let entry = this.palettes.get(skeleton);
    const size = Math.max(64, skeleton.bones.length * 64);
    if (!entry || entry.buffer.size !== size) {
      entry?.buffer.destroy();
      entry = { buffer: this.buffer(size, 'wgsl-world.bones'), passId: -1 };
      this.palettes.set(skeleton, entry);
    }
    if (entry.passId !== passId) {
      skeleton.update();
      if (skeleton.bones.length) this.device.queue.writeBuffer(entry.buffer, 0, skeleton.boneMatrices, 0, skeleton.bones.length * 16);
      entry.passId = passId;
    }
    return entry.buffer;
  }

  bind(pass, state, mesh, draw, passId, temporal, camera) {
    const atlas = state.morph ? this.atlas(mesh.geometry) : null;
    const bones = state.skin ? this.palette(mesh.skeleton, passId) : null;
    const count = atlas?.layers || 0;
    const size = Math.ceil((34 + Math.max(1, count)) / 4) * 16;
    let entry = draw.pose;
    if (!entry || entry.buffer.size !== size) {
      entry?.buffer.destroy();
      const values = new Float32Array(size / 4);
      entry = { buffer: this.buffer(size, 'wgsl-world.pose'), values, words: new Uint32Array(values.buffer) };
      draw.pose = entry;
    }
    if (bones) {
      entry.values.set(mesh.bindMatrix.elements, 0);
      entry.values.set(mesh.bindMatrixInverse.elements, 16);
    }
    let sum = 0;
    for (let i = 0; i < count; i++) {
      const influence = mesh.morphTargetInfluences[i] || 0;
      entry.values[34 + i] = influence;
      sum += influence;
    }
    entry.values[32] = mesh.geometry.morphTargetsRelative ? 1 : 1 - sum;
    entry.words[33] = atlas?.stride || 0;
    this.device.queue.writeBuffer(entry.buffer, 0, entry.values);
    let priorPose = entry.buffer, priorBones = bones;
    if (temporal) {
      priorPose = entry.priorPose ??= this.buffer(size, 'wgsl-world.previous-pose');
      this.device.queue.writeBuffer(priorPose, 0, previousValues(entry, camera, temporal.frame, entry.words));
      if (bones) {
        const palette = this.palettes.get(mesh.skeleton);
        priorBones = palette.previous ??= this.buffer(bones.size, 'wgsl-world.previous-bones');
        if (palette.camera !== camera || palette.frame !== temporal.frame.id) {
          this.device.queue.writeBuffer(priorBones, 0, previousValues(palette, camera, temporal.frame,
            mesh.skeleton.boneMatrices.subarray(0, mesh.skeleton.bones.length * 16)));
          palette.camera = camera;
          palette.frame = temporal.frame.id;
        }
      }
    }
    // The shadow draw and jittered colour draw use different history buffers.
    // Keep both groups so alternating passes do not rebuild them each frame.
    const key = temporal ? 'temporalBinding' : 'regularBinding';
    let binding = entry[key];
    if (!binding || binding.pose !== priorPose || binding.priorBones !== priorBones ||
        binding.layout !== state.deformationLayout || binding.atlas !== atlas || binding.bones !== bones) {
      const entries = [{ binding: 0, resource: { buffer: entry.buffer } }, { binding: 3, resource: { buffer: priorPose } }];
      if (bones) entries.push({ binding: 4, resource: { buffer: priorBones } });
      if (bones) entries.push({ binding: 1, resource: { buffer: bones } });
      if (atlas) entries.push({ binding: 2, resource: atlas.view });
      const layout = state.deformationLayout;
      binding = entry[key] = { layout, atlas, bones, priorBones, pose: priorPose,
        group: this.device.createBindGroup({ layout, entries }) };
    }
    pass.setBindGroup(3, binding.group);
  }
}
