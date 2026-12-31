// The simulation publishes planet-local vegetation. Bind its original float32
// streams directly, including tree random/reveal and linear scatter colours.
import { VegetationVisibility } from './vegetation-visibility.js';
import { LeafSprigs } from './leaf-sprigs.js';

// Dawn validates indirect draws together when they share an argument buffer.
// Stable slots let bundles survive field growth and changes of view. A copy of
// the draw ranges resets every instance count before the next visibility pass.
const SLOTS = 4096;
class DrawPage {
  constructor(device) {
    const alignment = device.limits.minStorageBufferOffsetAlignment;
    this.stride = Math.ceil(20 / alignment) * alignment;
    const size = SLOTS * this.stride;
    const { STORAGE, INDIRECT, COPY_DST, COPY_SRC } = GPUBufferUsage;
    this.buffer = device.createBuffer({ label: 'plant draws', size, usage: STORAGE | INDIRECT | COPY_DST | COPY_SRC });
    this.ranges = device.createBuffer({ label: 'plant draw ranges', size, usage: COPY_DST | COPY_SRC });
    this.free = [];
    this.end = 0;
  }

  claim() {
    const offset = this.free.pop() ?? this.end++ * this.stride;
    const words = new Uint32Array(5);
    words[0] = 0xffffffff; // A reused slot may still hold another mesh's range.
    return { args: { buffer: this.buffer, offset, size: 20 }, ranges: this.ranges, words };
  }
}

export class VegetationDraws {
  constructor(device) {
    this.device = device;
    this.meshes = new WeakMap();
    this.pages = [];
    this.sources = new WeakSet();
    this.disposals = new Set();
    this.leaves = new LeafSprigs(device);
  }

  register(mesh) {
    if (this.meshes.has(mesh)) return;
    let page = this.pages.find(p => p.free.length || p.end < SLOTS);
    if (!page) this.pages.push(page = new DrawPage(this.device));
    const draw = page.claim();
    for (const attr of [mesh.instanceMatrix, mesh.instanceColor, mesh.geometry.attributes.aRand, mesh.geometry.attributes.aBorn]) {
      if (attr) this.sources.add(attr);
    }
    this.meshes.set(mesh, draw);
    this.leaves.attach(mesh);
    const dispose = () => {
      this.disposals.delete(dispose);
      this.visibility?.release(draw);
      page.free.push(draw.args.offset);
      this.meshes.delete(mesh);
      mesh.removeEventListener('dispose', dispose);
    };
    mesh.addEventListener('dispose', dispose);
    this.disposals.add(dispose);
  }

  // A mesh whose plants are not in view yet, but will be before long.
  reserve(mesh) {
    this.register(mesh);
    this.visibilityPass().reserve(mesh, this.meshes.get(mesh));
  }

  dispose() {
    for (const release of this.disposals) release();
    this.visibility?.dispose();
    for (const page of this.pages) { page.buffer.destroy(); page.ranges.destroy(); }
    this.pages.length = 0;
  }

  visibilityPass() {
    return this.visibility ??= new VegetationVisibility(this.device,
      new URLSearchParams(globalThis.location?.search).get('vegdebug') === '1');
  }

  prewarm() {
    // Compile both the CPU-stream and GPU-placement variants. Actual field
    // buffers, depth pyramids and draw arguments remain lazy.
    this.visibilityPass().placement();
  }

  prepare(world,encoder,items,camera,projection,viewport,depth,temporal,shadow) {
    // real leaves are chosen from the plants this view has just found visible
    const plants = this.leaves.take(items, projection, shadow, this), visibility = this.visibilityPass();
    for (const page of this.pages) {
      if (page.free.length < page.end) encoder.copyBufferToBuffer(page.ranges, 0, page.buffer, 0, page.end * page.stride);
    }
    visibility.prepare(world,encoder,items,camera,projection,viewport,depth,temporal,shadow);
    if (plants?.length) this.leaves.choose(world, encoder, items, plants, camera, projection, viewport,
      depth && camera.reversedDepth ? visibility.depth.view : null, temporal, shadow);
  }

  get counts() { return this.visibility?.counts; }

  // The card writes a new list and indirect count for every view. Only
  // record which buffers to read, never the number or identity of plants.
  // Keep different shadow slices and the camera on independent slots.
  bundle(world, mesh, entry, layout, objects, slot, objectGroup, first, shade, color, depth, formats, shadow) {
    const geometry = mesh.geometry, index = geometry.index;
    if (!first || !index || mesh.count <= 0 || !layout.maxInstances || layout.constants
        || geometry.isInstancedBufferGeometry || geometry.drawRange.count <= 0 || geometry.drawRange.start >= index.count) return null;
    const record = this.meshes.get(mesh.userData.shadeOf ?? mesh);
    if (!record?.matrix) return null;
    // Colour comes from the same visibility compaction as the transforms.
    // A growing field replaces both buffers. Never record the CPU colours.
    const tint = layout.instanceColor ? record.aux : null;
    if (layout.instanceColor && (!tint || !mesh.instanceColor?.count)) return null;
    const type = index.array instanceof Uint32Array ? 'uint32' : 'uint16';
    if (type === 'uint16' && !(index.array instanceof Uint16Array)) return null;
    const frame = shadow ? world.shadowPassFrameGroup : world.frameGroup;
    let cache;
    if (shadow) {
      const byEntry = shadow.plantCommands ??= new WeakMap();
      cache = byEntry.get(entry);
      if (!cache) byEntry.set(entry, cache = { vertices: [] });
    } else cache = entry.plantCommands ??= { vertices: [] };
    const indices = world.gpuBuffer(index, GPUBufferUsage.INDEX);
    const { matrix, args, block } = record, material = entry.materialGroup;
    let changed = cache.first !== first || cache.shade !== shade || cache.frame !== frame ||
      cache.layout !== layout || cache.slot !== slot || cache.objectGroup !== objectGroup ||
      cache.material !== material || cache.indices !== indices || cache.type !== type ||
      cache.matrix !== matrix || cache.block !== block || cache.tint !== tint || cache.args !== args;
    for (const update of layout.updates) update();
    for (let i = 0; i < layout.sources.length; i++) {
      const source = layout.sources[i];
      const vertex = !source ? world.defaultVertexBuffer
        : record.aux && source === geometry.attributes.aRand ? record.aux
        : record.born && source === geometry.attributes.aBorn ? record.born
        : world.gpuBuffer(source, GPUBufferUsage.VERTEX);
      if (vertex !== cache.vertices[i]) {
        cache.vertices[i] = vertex;
        changed = true;
      }
    }
    if (changed) {
      cache.vertices.length = layout.sources.length;
      Object.assign(cache, { layout, first, shade, frame, slot, objectGroup, material,
        indices, type, matrix, tint, args, block, draw: null, late: null });
      return null;
    }
    if (!cache.draw) {
      const count = shade ? 2 : 1;
      if (world.recordingsLeft < count) return null;
      world.recordingsLeft -= count;
      const descriptor = { label: 'wgsl-world.plants', colorFormats: shadow ? [] : [color.format, ...formats],
        depthStencilFormat: depth.format, sampleCount: depth.sampleCount };
      const encode = pipeline => {
        const encoder = this.device.createRenderBundleEncoder(descriptor);
        encoder.setPipeline(pipeline);
        encoder.setBindGroup(0, frame);
        encoder.setBindGroup(1, objectGroup, objects.offsets, slot, 1);
        encoder.setBindGroup(2, material);
        for (let i = 0; i < cache.vertices.length; i++) encoder.setVertexBuffer(i, cache.vertices[i]);
        encoder.setVertexBuffer(layout.instanceSlot, matrix, block?.offset ?? 0, block?.size);
        if (tint) encoder.setVertexBuffer(layout.instanceSlot + 1, tint, record.region?.aux.offset ?? 0, record.region?.aux.size);
        encoder.setIndexBuffer(indices, type);
        encoder.drawIndexedIndirect(args.buffer, args.offset);
        return encoder.finish();
      };
      cache.draw = encode(first);
      if (shade) cache.late = encode(shade);
    }
    return cache;
  }

  draw(pass, mesh) {
    const { args } = this.meshes.get(mesh);
    if (mesh.geometry.index) pass.drawIndexedIndirect(args.buffer, args.offset);
    else pass.drawIndirect(args.buffer, args.offset);
  }
}
