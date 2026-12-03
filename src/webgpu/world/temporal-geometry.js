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
  const hasMorph = mutableFloatAttribute(aLodMorph) && aLodMorph.itemSize === 1;
  return Number(hasPositions) | (Number(hasInstances) << 1) | (Number(hasMorph) << 2);
}

export class TemporalGeometry {
  constructor(device, objectBytes) {
    this.device = device;
    this.objectBytes = objectBytes;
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
      record?.buffers.forEach(buffer => buffer.destroy());
      const buffers = Array.from({ length: 2 }, () => this.device.createBuffer({
        label: 'previous vertex stream', size: Math.max(64, attribute.array.byteLength),
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      }));
      record = { length: attribute.array.length, current: 0, buffers };
      cameras.set(camera, record);
    }
    if (record.frame !== frame.id) {
      const current = record.current;
      if (record.version !== attribute.version) {
        record.current = 1 - current;
        this.device.queue.writeBuffer(record.buffers[record.current], 0, attribute.array);
        record.version = attribute.version;
      }
      record.previous = record.frame === frame.previousId ? current : record.current;
      record.frame = frame.id;
    }
    return record.buffers[record.previous];
  }

  objectGroup(batch, mesh, entry, camera, frame, flags) {
    const { position, aLodMorph } = mesh.geometry.attributes;
    const buffers = [
      batch.buffer,
      this.previous(flags & 1 ? position : null, camera, frame),
      this.previous(flags & 2 ? mesh.instanceMatrix : null, camera, frame),
      this.previous(flags & 4 ? aLodMorph : null, camera, frame),
    ];
    if (!entry.streamGroup || buffers.some((buffer, i) => buffer !== entry.streamBuffers[i])) {
      entry.streamBuffers = buffers;
      entry.streamGroup = this.device.createBindGroup({ layout: this.layout,
        entries: buffers.map((buffer, binding) => ({ binding,
          resource: binding === 0 ? { buffer, size: this.objectBytes } : { buffer } })),
      });
    }
    return entry.streamGroup;
  }
}
