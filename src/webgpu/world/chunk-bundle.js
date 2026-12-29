import { drawGround } from '../../ground-visible.js';

// Draw order changes with depth and visibility. Keep surviving chunks
// in the same dynamic uniform slots without changing that draw order.
// Scratch belongs to the leased batch so nested cameras cannot overwrite it.
export function chunkSlots(owner, batch, items, plants = false) {
  const count = items.length;
  if (!count) return null;
  const previous = owner.chunkSlots ??= new WeakMap();
  if (!batch.slots || batch.slots.length < count) {
    batch.slots = new Int32Array(batch.capacity);
    batch.taken = new Uint8Array(batch.capacity);
  }
  const { slots, taken } = batch;
  taken.fill(0, 0, count);
  for (let i = 0; i < count; i++) {
    const slot = previous.get(items[i]);
    if (slot < count && !taken[slot]) {
      slots[i] = slot;
      taken[slot] = 1;
    } else slots[i] = -1;
  }
  for (let i = 0, next = 0; i < count; i++) {
    if (slots[i] >= 0) continue;
    while (taken[next]) next++;
    slots[i] = next++;
    if (items[i].geometry?.isStreamedGrid || (plants && items[i].userData?.vegetationKind)) previous.set(items[i], slots[i]);
  }
  return slots;
}

// Reuse the recorded vertex/index bindings of an indexed terrain or water
// chunk. Its LOD morph can still upload into the same buffer on every frame.
// The caller stages object uniforms before executing the bundles in draw order.
export function chunkBundle(world, entry, geometry, layout, objects, first, second, color, depth, formats = null, objectGroup = objects.group, slot = objects.count, shadow = null, ahead = false, mask = 0) {
  const index = geometry.index;
  if (!index || !first || layout.constants || layout.updates.length || layout.sources.includes(null)) return null;
  const format = index.array instanceof Uint32Array ? 'uint32' : 'uint16';
  if (format === 'uint16' && !(index.array instanceof Uint16Array)) return null;
  const start = Math.max(0, geometry.drawRange.start);
  const end = Math.min(index.count, geometry.drawRange.start + geometry.drawRange.count);
  if (end <= start) return null;

  const frame = shadow ? world.shadowPassFrameGroup : world.frameGroup;
  const grid = geometry.isStreamedGrid;
  const indexBuffer = grid && index === layout.index
    ? world.gridBuffer(layout, layout.sources.length, index, GPUBufferUsage.INDEX)
    : world.gpuBuffer(index, GPUBufferUsage.INDEX);
  let cache;
  if (shadow) {
    const commands = shadow.chunkCommands ??= new WeakMap();
    cache = commands.get(entry);
    if (!cache) commands.set(entry, cache = { vertices: [] });
  } else if (formats) {
    // The main temporal pass and auxiliary views use different pipelines
    // and object buffers. A reflection must not evict the main recording,
    // nor must the depth that is laid ahead of the colours.
    cache = entry[ahead ? 'aheadChunkCommands' : 'temporalChunkCommands'] ??= { vertices: [] };
  } else cache = entry.chunkCommands ??= { vertices: [] };
  let changed = cache.mask !== mask || cache.layout !== layout || cache.slot !== slot || cache.first !== first || cache.second !== second
    || cache.frame !== frame || cache.objects !== objectGroup || cache.material !== entry.materialGroup
    || cache.index !== indexBuffer || cache.format !== format || cache.start !== start || cache.end !== end;
  for (let i = 0; i < layout.sources.length; i++) {
    const vertex = grid ? world.gridBuffer(layout, i, layout.sources[i], GPUBufferUsage.VERTEX)
      : world.gpuBuffer(layout.sources[i], GPUBufferUsage.VERTEX);
    if (cache.vertices[i] !== vertex) {
      cache.vertices[i] = vertex;
      changed = true;
    }
  }
  if (changed) {
    // Streaming often moves a chunk to a new slot on every draw. Only record
    // commands after the same bindings have survived a second draw.
    cache.vertices.length = layout.sources.length;
    Object.assign(cache, { mask, layout, slot, first, second, frame, objects: objectGroup,
      material: entry.materialGroup, index: indexBuffer, format, start, end, bundle: null, shade: null });
    return null;
  }
  return cache.bundle ??= record(world, cache, objects, first, second, color, depth, formats, shadow);
}

// Called only after this tile's depth bundle has passed every residency,
// slot and range check. The late colour pass leases those exact bindings.
export function groundShade(world, entry, objects, pipeline, color, depth, formats) {
  const cache = entry.aheadChunkCommands;
  if (cache.shadePipeline !== pipeline) {
    cache.shade = null;
    cache.shadePipeline = pipeline;
  }
  return cache.shade ??= record(world, cache, objects, pipeline, null, color, depth, formats, false);
}

function record(world, cache, objects, first, second, color, depth, formats, shadow) {
  // On a cache miss the ordinary indexed draw renders the same tile.
  // Spread recording bursts across frames, never defer visible work.
  if (world.recordingsLeft === 0) return null;
  if (world.recordingsLeft > 0) world.recordingsLeft--;
  const encoder = world.device.createRenderBundleEncoder({ label: 'wgsl-world.chunk',
    colorFormats: shadow ? [] : formats ? [color.format, ...formats] : [color.format], depthStencilFormat: depth.format, sampleCount: depth.sampleCount });
  encoder.setBindGroup(0, cache.frame);
  encoder.setBindGroup(1, cache.objects, objects.offsets, cache.slot, 1);
  encoder.setBindGroup(2, cache.material);
  for (let i = 0; i < cache.vertices.length; i++) encoder.setVertexBuffer(i, cache.vertices[i]);
  encoder.setIndexBuffer(cache.index, cache.format);
  encoder.setPipeline(first);
  if (cache.mask) drawGround(encoder, cache.mask, cache.end);
  else encoder.drawIndexed(cache.end - cache.start, 1, cache.start);
  if (second) {
    encoder.setPipeline(second);
    encoder.drawIndexed(cache.end - cache.start, 1, cache.start);
  }
  return encoder.finish();
}
