import { ResourceOwners } from './resource-owners.js';

// Quadtree tiles own their vertex streams exclusively. A surface and its
// underlay share the same geometry, and the grid index has a longer lifetime.
// Retire the streams when the geometry is evicted, including temporal copies.
// Submissions and rewrites are ordered on the same GPUQueue. A reused buffer
// must always get a full upload before its first draw for the next tile.
export class StreamBuffers {
  constructor(device, vertices, histories, layouts, budget = 16 * 1024 * 1024) {
    this.device = device;
    this.vertices = vertices;
    this.histories = histories;
    this.layouts = layouts;
    this.budget = budget;
    this.free = new Map();
    this.tiles = new WeakMap();
    this.geometries = new ResourceOwners(geometry => this.retire(geometry));
    this.onCold = event => {
      this.coldTiles++;
      this.geometries.remove(event.target);
    };
    this.coldTiles = 0;
    this.retiredBytes = 0;
    this.owners = new WeakMap();
    this.bytes = 0;
    this.reused = 0;
  }

  watch(geometry) {
    if (this.tiles.has(geometry)) return;
    const tile = { attributes: new Set(), snapshots: new Set() };
    for (const attr of Object.values(geometry.attributes)) {
      const source = attr.data || attr;
      tile.attributes.add(source);
      this.owners.set(source, tile);
    }
    // A ridge tile owns its diagonal choices. The regular grid index
    // remains shared between tiles and must outlive a single eviction.
    if (geometry.ridgeDiagonals && geometry.index && !geometry.index.gridTopology) {
      tile.attributes.add(geometry.index);
      this.owners.set(geometry.index, tile);
    }
    this.tiles.set(geometry, tile);
    this.geometries.watch(geometry);
    geometry.addEventListener('grid-cold', this.onCold);
  }

  groundSurface(geometry, source) {
    // The start compiles from a copy of a tile, which nothing else has made known here.
    this.watch(geometry);
    const tile = this.tiles.get(geometry);
    if (!tile.ground) {
      tile.ground = { landSource: source, version: 0 };
      tile.attributes.add(tile.ground);
      this.owners.set(tile.ground, tile);
    }
    return tile.ground;
  }

  allocate(source, descriptor, snapshot = false) {
    const tile = this.owners.get(source);
    if (!tile) return this.device.createBuffer(descriptor);
    const key = descriptor.size + '/' + descriptor.usage;
    let buffer = this.free.get(key)?.pop();
    if (buffer) {
      this.bytes -= buffer.size;
      this.reused++;
    } else {
      buffer = this.device.createBuffer(descriptor);
    }
    if (snapshot) tile.snapshots.add(buffer);
    return buffer;
  }

  discardSnapshot(source, buffer) {
    this.owners.get(source)?.snapshots.delete(buffer);
    buffer.destroy();
  }

  recycle(buffer) {
    this.retiredBytes += buffer.size;
    if (this.bytes + buffer.size > this.budget) {
      buffer.destroy();
      return;
    }
    const key = buffer.size + '/' + buffer.usage;
    let bucket = this.free.get(key);
    if (!bucket) this.free.set(key, bucket = []);
    bucket.push(buffer);
    this.bytes += buffer.size;
  }

  retire(geometry) {
    const tile = this.tiles.get(geometry);
    if (!tile) return;
    geometry.removeEventListener('grid-cold', this.onCold);
    this.tiles.delete(geometry);
    this.layouts.delete(geometry);
    for (const attr of tile.attributes) {
      const entry = this.vertices.get(attr);
      if (entry) {
        this.recycle(entry.buffer);
        entry.buffer = null;
      }
      this.vertices.delete(attr);
      this.histories.delete(attr);
      this.owners.delete(attr);
    }
    for (const snapshot of tile.snapshots) this.recycle(snapshot);
  }

  dispose() {
    this.budget = 0;
    this.geometries.dispose();
    for (const bucket of this.free.values()) for (const buffer of bucket) buffer.destroy();
    this.free.clear();
    this.bytes = 0;
  }
}
