import * as THREE from 'three';

function mutableFloatAttribute(attribute) {
  return attribute?.usage === THREE.DynamicDrawUsage && attribute.array instanceof Float32Array;
}

// Immutable attributes feed both vertex evaluations directly.
export function temporalStreams(mesh) {
  const { position, aLodMorph } = mesh.geometry.attributes;
  const hasPositions = mutableFloatAttribute(position) && position.itemSize === 3
    && !position.isInterleavedBufferAttribute && !(mesh.isPoints && mesh.geometry.index);
  const hasInstances = mutableFloatAttribute(mesh.instanceMatrix);
  const hasMorph = !mesh.geometry.gridMorph && mutableFloatAttribute(aLodMorph) && aLodMorph.itemSize === 1;
  return Number(hasPositions) | (Number(hasInstances) << 1) | (Number(hasMorph) << 2);
}

export class TemporalGeometry {
  constructor(device, objectBytes, vertexBuffer) {
    this.device = device;
    this.objectBytes = objectBytes;
    this.vertexBuffer = vertexBuffer;
    this.layout = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: objectBytes } },
      ...[1, 2, 3].map(binding => ({ binding, visibility: GPUShaderStage.VERTEX,
        buffer: { type: 'read-only-storage' } })),
    ] });
    this.empty = device.createBuffer({ size: 64, usage: GPUBufferUsage.STORAGE });
    this.attributes = new WeakMap();
  }

  previous(attribute, camera, frame) {
    if (!attribute) return this.empty;
    let cameras = this.attributes.get(attribute);
    if (!cameras) {
      cameras = new WeakMap();
      this.attributes.set(attribute, cameras);
    }
    let record = cameras.get(camera);
    if (!record || record.length !== attribute.array.length) {
      record?.buffers.forEach(buffer => this.streamBuffers
        ? this.streamBuffers.discardSnapshot(attribute, buffer) : buffer.destroy());
      const descriptor = {
        label: 'previous vertex stream', size: Math.max(64, attribute.array.byteLength),
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      };
      const buffers = Array.from({ length: 2 }, () => this.streamBuffers
        ? this.streamBuffers.allocate(attribute, descriptor, true) : this.device.createBuffer(descriptor));
      record = { length: attribute.array.length, current: 0, buffers };
      cameras.set(camera, record);
    }
    if (record.frame !== frame.id) {
      const current = record.current;
      if (record.version !== attribute.version) {
        record.current = 1 - current;
        // The vertex buffer already contains the updated stream (including
        // partial uploads). Snapshot it on the GPU before this colour pass.
        if (attribute.array.byteLength) {
          this.copies ??= this.device.createCommandEncoder({ label: 'previous vertex streams' });
          this.copies.copyBufferToBuffer(this.vertexBuffer(attribute), 0,
            record.buffers[record.current], 0, attribute.array.byteLength);
        }
        record.version = attribute.version;
      }
      record.previous = record.frame === frame.previousId ? current : record.current;
      record.frame = frame.id;
    }
    return record.buffers[record.previous];
  }

  finishCopies() {
    const commands = this.copies?.finish();
    this.copies = null;
    return commands;
  }

  objectGroup(batch, mesh, entry, camera, frame, flags, compactedPrior) {
    const { position, aLodMorph } = mesh.geometry.attributes;
    const positions = flags & 1 ? this.previous(position, camera, frame) : this.empty;
    const instances = flags & 2 ? compactedPrior || this.previous(mesh.instanceMatrix, camera, frame) : this.empty;
    const morphs = flags & 4 ? this.previous(aLodMorph, camera, frame) : this.empty;
    const groups = entry.streamGroups ??= [];
    for (const binding of groups) {
      if (binding.objects === batch.buffer && binding.positions === positions &&
          binding.instances === instances && binding.morphs === morphs) return binding.group;
    }
    const group = this.device.createBindGroup({ layout: this.layout,
      entries: [batch.buffer, positions, instances, morphs].map((buffer, binding) => ({ binding,
        resource: binding === 0 ? { buffer, size: this.objectBytes } : binding === 2 && buffer.buffer ? buffer : { buffer } })),
    });
    if (groups.length === 2) groups.shift();
    groups.push({ objects: batch.buffer, positions, instances, morphs, group });
    return group;
  }
}
