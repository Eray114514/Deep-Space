import { streamDistance } from './surface-motion.js';
import { vertexRequest } from './terrain-vertices.js';

// Speculation only. The scheduler still selects and commits every node on
// the main thread in priority order, even when a worker misses its deadline.
const capacity = 48;
const reuseBytes = 48 * 1024 * 1024;

// Grids are immutable after sampling. Cache just these arrays across a
// reversal, never parent-relative morphs, meshes or a reference to the tree.
function gridKey(node) {
  const { face, level, u0, v0 } = node;
  const p = node.lod.planet;
  return [face, level, u0, v0, p.gridCellsAtLevel(level),
    p.depthField ? p.depthField.fullMaxFreq : p.freqAtLevel(level)].join('/');
}

// Match the foreground builder's critical path. A tile that used to block a
// split can be quite far behind the ship a few frames later.
export function blocksGround(node) {
  return node.lod.focused && !node.lod.startupPriority
    && node.urgentFrame != null && node.urgentFrame === node.lod._frame;
}
export class TerrainPrefetch {
  constructor({ spawn, threads } = {}) {
    this.spawn = spawn ?? (typeof Worker === 'undefined' ? null : url => new Worker(url, { type: 'module' }));
    const cores = threads ?? globalThis.navigator?.hardwareConcurrency ?? 2;
    this.limit = Math.min(cores < 16 ? 3 : 8, Math.floor(cores / 3));
    this.snapshots = new WeakMap();
    this.recent = new Set();
    this.bytes = 0;
    this.jobs = new Map();
    this.slots = [];
    this.failed = false;
  }

  restore(node) {
    const cache = node.lod.recentGrids;
    if (!cache?.size) return;
    const entry = cache.get(gridKey(node));
    if (!entry) return;
    this.evict(entry);
    this.jobs.set(node, { values: entry.values, reused: true });
  }

  evict(entry) {
    this.recent.delete(entry);
    entry.cache.delete(entry.key);
    this.bytes -= entry.bytes;
  }

  forget(lod) {
    if (lod.recentGrids) for (const entry of lod.recentGrids.values()) this.evict(entry);
  }

  remember(node, values) {
    if (node.face == null || !node.lod.focused || node.lod.startupPriority) return;
    // Parent-relative deltas and GPU buffers are not cacheable grid data.
    if (values.vertices) {
      const { heights, lowland, extra, rim } = values;
      values = { heights, lowland, extra, rim };
    }
    const cache = node.lod.recentGrids ??= new Map();
    const key = gridKey(node);
    if (cache.has(key)) this.evict(cache.get(key));
    let bytes = 0;
    for (const array of Object.values(values)) bytes += array?.byteLength ?? 0;
    const entry = { cache, key, values, bytes };
    cache.set(key, entry);
    this.recent.add(entry);
    this.bytes += bytes;
    while (this.bytes > reuseBytes) this.evict(this.recent.keys().next().value);
  }

  cancel(node) {
    this.jobs.delete(node);
  }

  take(node) {
    const job = this.jobs.get(node);
    const values = job?.values;
    this.cancel(node);
    if (values) {
      node.lod.sampleHits++;
      if (job.reused) node.lod.sampleReuses++;
      this.remember(node, values);
    }
    return values;
  }

  delivering(lod, now) {
    // Defer only while this exact body is receiving work. A silent
    // worker or a pool occupied by water must not starve the CPU path.
    return now - lod.lastGridDelivery < 110 && this.slots.some(slot => slot.busy?.node.lod === lod);
  }

  pump(queue, current) {
    // A worker can finish several grids during a long presentation interval.
    // Always use the current live queue, never a copy from a previous body.
    if (this.failed || !this.spawn || !this.limit) return;
    this.queue = queue;
    this.current = current;
    if (queue.length < 4 && !this.slots.length) return;
    const lanes = queue.length >= 12 ? this.limit : Math.min(this.limit, 3);
    if (this.timeout) {
      clearTimeout(this.timeout);
      this.timeout = null;
    }
    try {
      for (let i = 0; i < lanes; i++) {
        let slot = this.slots[i];
        if (slot?.busy) continue;
        // The foreground builder prioritizes land. Let one sampler work
        // ahead on signed water depth even while the land ladder refines.
        let next, score = Infinity;
        for (const node of queue) {
          // A yielded foreground job still owns its node, including
          // when a worker callback pumps between two animation frames.
          if (node === current || node.building || !node.lod.focused) continue;
          const cached = this.jobs.get(node);
          // On reversal the samples are already here. Let a worker build
          // only the new parent's morph deltas and mesh, without sampling
          // noise again or retaining any geometry from a prior traversal.
          if (cached && (cached.started != null || !cached.reused || !cached.values || cached.values.vertices
            || !node.parent?.mesh || !node.parent.gridCells)) continue;
          const p = node.lod.planet;
          const field = p.depthField || p;
          if (!field.createTerrainSnapshot || !p.gridCellsAtLevel || (p.depthField && !p.bakeDepth)) continue;
          const urgent = blocksGround(node);
          // Land is published before its water shell. Ready depth grids
          // can otherwise occupy every slot and leave the foreground
          // building land synchronously while all the workers sit idle.
          // Keep two waves of land work free, even on a water-only pass
          // just before a new set of terrain children enters the queue.
          const limit = p.depthField ? capacity - 2 * this.limit : capacity;
          if (!cached && !urgent && this.jobs.size >= limit) continue;
          const sibling = current?.parent && node.parent === current.parent;
          const distance = Math.min(100, streamDistance(node));
          const cost = urgent
            ? -1e6 + node.level * 1000 - (sibling ? 400 : 0) + distance
            : Number(!!p.depthField !== (this.limit > 1 && i === 0)) * 1000
              + node.level + distance - (sibling ? 200 : 0) - (cached ? 8 : 0);
          if (cost < score) { next = node; score = cost; }
        }
        if (!next) return;
        // A descent can fill the cache with broad horizon samples before
        // the next set of children even exists. Reclaim only a completed,
        // non-blocking result, never a busy worker or a live dependency.
        const samples = this.jobs.get(next)?.values;
        if (!samples && this.jobs.size >= capacity) {
          for (const [node, job] of this.jobs) {
            if (job.values && !blocksGround(node)) {
              this.jobs.delete(node);
              break;
            }
          }
          if (this.jobs.size >= capacity) return;
        }
        if (!slot) {
          const url = new URL('./terrain-grid-worker.js', import.meta.url);
          url.search = new URL(import.meta.url).search;
          const worker = this.spawn(url);
          slot = { worker };
          this.slots.push(slot);
          worker.onerror = event => { event.preventDefault(); this.stop(true); };
          worker.onmessageerror = () => this.stop(true);
          worker.onmessage = ({ data }) => {
            const job = slot.busy;
            slot.busy = null;
            if (!job || this.jobs.get(job.node) !== job) {
              if (this.queue?.length >= 24) this.pump(this.queue, this.current);
              return;
            }
            if (!(data?.heights instanceof Float64Array) || data.heights.length !== job.length
              || (job.rim && (!(data.rim instanceof Float64Array) || data.rim.length !== job.rim))
              || (job.lowland && (!(data.lowland instanceof Float32Array) || data.lowland.length !== job.length))
              || (job.extra && (!(data.extra instanceof Float32Array) || data.extra.length !== job.length * 4))) {
              return this.stop(true);
            }
            job.values = data;
            job.node.lod.lastGridDelivery = performance.now();
            if (this.queue?.length >= 24 && this.jobs.size < capacity) {
              this.pump(this.queue, this.current);
            }
          };
        }
        const { lod, level, face, u0, v0, u1, v1 } = next;
        const p = lod.planet;
        const field = p.depthField || p;
        const cells = p.gridCellsAtLevel(level);
        const depth = !!p.depthField;
        // Each worker owns its copy. Serialize immutable world inputs once
        // per field instead of cloning drainage and uplift for every lane.
        let snapshot = null;
        if (slot.field?.deref() !== field) {
          snapshot = this.snapshots.get(field);
          if (!snapshot) {
            snapshot = field.createGridSnapshot?.() ?? field.createTerrainSnapshot();
            this.snapshots.set(field, snapshot);
          }
        }
        slot.field = new WeakRef(field);
        slot.busy = { node: next, started: performance.now(), reused: !!samples,
          rim: !depth && (field.pal || field.hAmp > 2) ? cells * 12 : 0, length: (cells + 1) ** 2, lowland: !!field.lowlandAmp && !depth,
          extra: !!field.pal && !!field.createGridSnapshot && !depth };
        this.jobs.set(next, slot.busy);
        const vertices = vertexRequest(next);
        const transfer = vertices ? [vertices.parent.packed.buffer] : [];
        if (samples) for (const array of Object.values(samples)) if (array) transfer.push(array.buffer);
        slot.worker.postMessage({ snapshot, level, samples, vertices, cells, face, u0, v0, u1, v1, depth,
          frequency: depth ? field.fullMaxFreq : p.freqAtLevel(level) }, transfer);
      }
    } catch { this.stop(true); }
  }

  idle() {
    this.queue = this.current = null;
    if (this.slots.length && !this.timeout) this.timeout = setTimeout(() => this.stop(), 15000);
  }

  stop(failed = false) {
    this.queue = this.current = null;
    clearTimeout(this.timeout);
    this.timeout = null;
    this.failed ||= failed;
    for (const slot of this.slots) slot.worker.terminate();
    this.slots.length = 0;
    this.jobs.clear();
    this.snapshots = new WeakMap();
  }
}
