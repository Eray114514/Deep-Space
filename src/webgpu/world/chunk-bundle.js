import { temporalFormats } from './temporal-material.js';

// Reuse the recorded vertex/index bindings of an indexed terrain or water
// chunk. Its LOD morph can still upload into the same buffer on every frame.
// The caller stages object uniforms before executing the bundles in draw order.
export function chunkBundle(world, entry, geometry, layout, objects, first, second, color, depth, temporal = false, objectGroup = objects.group) {
  const index = geometry.index;
  if (!index || !first || layout.constants || layout.updates.length || layout.sources.includes(null)) return null;
  const format = index.array instanceof Uint32Array ? 'uint32' : 'uint16';
  if (format === 'uint16' && !(index.array instanceof Uint16Array)) return null;
  const start = Math.max(0, geometry.drawRange.start);
  const end = Math.min(index.count, geometry.drawRange.start + geometry.drawRange.count);
  if (end <= start) return null;

  const slot = objects.count;
  const indexBuffer = world.gpuBuffer(index, GPUBufferUsage.INDEX);
  const cache = entry.chunkCommands ??= { vertices: [] };
  let changed = cache.layout !== layout || cache.slot !== slot || cache.first !== first || cache.second !== second
    || cache.frame !== world.frameGroup || cache.objects !== objectGroup || cache.material !== entry.materialGroup
    || cache.index !== indexBuffer || cache.format !== format || cache.start !== start || cache.end !== end;
  for (let i = 0; i < layout.sources.length; i++) {
    const vertex = world.gpuBuffer(layout.sources[i], GPUBufferUsage.VERTEX);
    if (cache.vertices[i] !== vertex) {
      cache.vertices[i] = vertex;
      changed = true;
    }
  }
  if (changed) {
    // Streaming often moves a chunk to a new slot on every draw. Only record
    // commands after the same bindings have survived a second draw.
    cache.vertices.length = layout.sources.length;
    Object.assign(cache, { layout, slot, first, second, frame: world.frameGroup, objects: objectGroup,
      material: entry.materialGroup, index: indexBuffer, format, start, end, bundle: null });
    return null;
  }
  if (!cache.bundle) {
    const encoder = world.device.createRenderBundleEncoder({ label: 'wgsl-world.chunk',
      colorFormats: temporal ? [color.format, ...temporalFormats] : [color.format], depthStencilFormat: depth.format, sampleCount: depth.sampleCount });
    encoder.setBindGroup(0, world.frameGroup);
    encoder.setBindGroup(1, objectGroup, objects.offsets, slot, 1);
    encoder.setBindGroup(2, entry.materialGroup);
    for (let i = 0; i < cache.vertices.length; i++) encoder.setVertexBuffer(i, cache.vertices[i]);
    encoder.setIndexBuffer(indexBuffer, format);
    encoder.setPipeline(first);
    encoder.drawIndexed(end - start, 1, start);
    if (second) {
      encoder.setPipeline(second);
      encoder.drawIndexed(end - start, 1, start);
    }
    cache.bundle = encoder.finish();
  }
  return cache.bundle;
}
