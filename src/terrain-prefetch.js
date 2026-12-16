// Speculation only. The scheduler still selects and commits every node on
// the main thread in priority order, even when a worker misses its deadline.
const capacity = 128;

// Match the foreground builder's critical path. A tile that used to block a
// split can be quite far behind the ship a few frames later.
export function blocksGround(node) {
  return node.lod.focused && !node.lod.startupPriority
    && node.urgentFrame != null && node.urgentFrame === node.lod._frame;
}
export class TerrainPrefetch {
  constructor({ spawn, threads } = {}) {
    this.spawn = spawn ?? (typeof Worker === 'undefined' ? null : url => new Worker(url, { type: 'module' }));
    this.limit = Math.min(3, Math.floor((threads ?? globalThis.navigator?.hardwareConcurrency ?? 2) / 3));
    this.jobs = new Map();
    this.slots = [];
    this.failed = false;
  }

  cancel(node) {
    this.jobs.delete(node);
  }

  take(node) {
    const values = this.jobs.get(node)?.values;
    this.cancel(node);
    if (values) node.lod.sampleHits++;
    return values;
  }

  pump(queue, current) {
    // A worker can finish several grids during a long presentation interval.
    // Always use the current live queue, never a copy from a previous body.
    if (this.failed || !this.spawn || !this.limit) return;
    this.queue = queue;
    this.current = current;
    if (queue.length < 4) return;
    if (this.timeout) {
      clearTimeout(this.timeout);
      this.timeout = null;
    }
    try {
      for (let i = 0; i < this.limit; i++) {
        let slot = this.slots[i];
        if (slot?.busy) continue;
        // The foreground builder prioritizes land. Let one sampler work
        // ahead on signed water depth even while the land ladder refines.
        let next, score = Infinity;
        for (const node of queue) {
          if (node === current || !node.lod.focused || this.jobs.has(node)) continue;
          const p = node.lod.planet;
          const field = p.depthField || p;
          if (!field.createTerrainSnapshot || !p.gridCellsAtLevel || (p.depthField && !p.bakeDepth)) continue;
          const urgent = blocksGround(node);
          if (!urgent && this.jobs.size >= capacity) continue;
          const sibling = current?.parent && node.parent === current.parent;
          const distance = Math.min(100, node.lod.nodeDistance(node) / node.size);
          const cost = urgent
            ? -1e6 + node.level * 1000 - (sibling ? 400 : 0) + distance
            : Number(!!p.depthField !== (this.limit > 1 && i === 0)) * 1000
              + node.level + distance - (sibling ? 200 : 0);
          if (cost < score) { next = node; score = cost; }
        }
        if (!next) return;
        // A descent can fill the cache with broad horizon samples before
        // the next set of children even exists. Reclaim only a completed,
        // non-blocking result, never a busy worker or a live dependency.
        if (this.jobs.size >= capacity) {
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
            if (!job || this.jobs.get(job.node) !== job) return;
            if (!(data?.heights instanceof Float64Array) || data.heights.length !== job.length
              || (job.lowland && (!(data.lowland instanceof Float32Array) || data.lowland.length !== job.length))
              || (job.extra && (!(data.extra instanceof Float32Array) || data.extra.length !== job.length * 4))) {
              return this.stop(true);
            }
            job.values = data;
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
        const snapshot = slot.field?.deref() === field ? null
          : field.createGridSnapshot?.() ?? field.createTerrainSnapshot();
        slot.field = new WeakRef(field);
        slot.busy = { node: next, length: (cells + 1) ** 2, lowland: !!field.lowlandAmp && !depth,
          extra: !!field.pal && !!field.createGridSnapshot && !depth };
        this.jobs.set(next, slot.busy);
        slot.worker.postMessage({ snapshot, cells, face, u0, v0, u1, v1, depth,
          frequency: depth ? field.fullMaxFreq : p.freqAtLevel(level) });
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
  }
}
