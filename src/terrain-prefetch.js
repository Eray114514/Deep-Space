import { rimOffset } from './terrain-grid.js';
import { rapidApproach, streamDistance } from './surface-motion.js';
import { vertexRequest } from './terrain-vertices.js';

// Speculation only. The scheduler still selects and commits every node on
// the main thread in priority order, even when a worker misses its deadline.
const capacity = 48;
const reuseBytes = 48 * 1024 * 1024;

// Grids are immutable after sampling. Cache just these arrays across a
// reversal, never parent-relative morphs, meshes or a reference to the tree.
function gridKey(node, u0 = node.u0, v0 = node.v0) {
  const { face, level } = node;
  const p = node.lod.planet;
  return [face, level, u0, v0, p.gridCellsAtLevel(level),
    p.depthField ? p.depthField.fullMaxFreq : p.freqAtLevel(level)].join('/');
}

// Same-face neighbours at the same frequency share all boundary
// queries, including the four height probes per intrinsic normal.
// Transfer only the facing rows. The cached arrays remain owned here.
export function gridEdges(node, n, jobs = null) {
  const cache = node.lod.recentGrids;
  if (!cache?.size && !jobs?.size) return null;
  const water = !!node.lod.planet.depthField;
  const { u0, v0, u1, v1 } = node;
  const sides = cache?.size
    ? [cache.get(gridKey(node, u0, v0 - (v1-v0))), cache.get(gridKey(node, u0, v1)),
      cache.get(gridKey(node, u0 - (u1-u0), v0)), cache.get(gridKey(node, u1, v0))]
    : [null, null, null, null];
  // A worker can finish well before its sibling group is published. Borrow
  // rows immediately, without transferring ownership or waiting for the
  // main thread to move that tile to the reversal cache.
  if (jobs) for (const [peer, job] of jobs) {
    if (!job.values || peer.lod !== node.lod || peer.level !== node.level || peer.face !== node.face) continue;
    if (peer.u0 === u0) {
      if (peer.v1 === v0) sides[0] = job;
      if (peer.v0 === v1) sides[1] = job;
    } else if (peer.v0 === v0) {
      if (peer.u1 === u0) sides[2] = job;
      if (peer.u0 === u1) sides[3] = job;
    }
  }
  let edges = null;
  for (let side = 0; side < 4; side++) {
    const data = sides[side]?.values;
    if (data?.heights?.length !== (n+1)**2 || (!water && data.rim?.length !== n*12)) continue;
    edges ??= [];
    const row = edges[side] = new Float64Array((water ? 1 : 9)*(n+1));
    for (let k = 0; k <= n; k++) {
      const i = side < 2 ? k : side === 2 ? n : 0;
      const j = side >= 2 ? k : side === 0 ? n : 0;
      const at = j*(n+1)+i;
      if (water) { row[k] = data.heights[at]; continue; }
      const r = rimOffset(i,j,n), base = k*9;
      row[base] = data.heights[at];
      row[base+1] = data.lowland?.[at] ?? 0;
      if (data.extra) for (let c = 0; c < 4; c++) row[base+2+c] = data.extra[4*at+c];
      for (let c = 0; c < 3; c++) row[base+6+c] = data.rim[r+c];
    }
  }
  return edges;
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
    // Reserve capacity for rendering and the independent surface workers.
    // Only borrow additional lanes while flight is outrunning the pool.
    this.flightLimit = cores >= 24 ? 10 : this.limit;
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
    // A timed-out worker may still beat the sliced foreground fallback.
    // Keep ownership until we actually take a result or release the node.
    if (values) {
      this.cancel(node);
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
    let lanes = queue.length >= 12 ? this.limit : Math.min(this.limit, 3);
    if (this.flightLimit > lanes && queue.length >= 48 && this.jobs.size < capacity - this.flightLimit
      && queue.some(({ lod }) => lod.focused && !lod.startupPriority && !lod.planet.depthField && rapidApproach(lod.motion))) {
      lanes = this.flightLimit;
    }
    // A departing camera reveals both horizons at once. Let the water
    // shell borrow a minority of lanes while both queues are long.
    // Ground blockers still win every lane and retain the result reserve.
    const waterLanes = lanes >= 6 && queue.length >= 96 && queue.some(({ lod }) =>
      lod.focused && !lod.startupPriority && lod.planet.depthField && lod.pendingBuilds >= 80
        && rapidApproach(lod.motion)) ? Math.floor(lanes / 3) : Number(lanes > 1);
    if (this.timeout) {
      clearTimeout(this.timeout);
      this.timeout = null;
    }
    try {
      // Worker results can wait a full frame for the main thread. During
      // fast flight keep one successor in the FIFO of each land lane,
      // leaving lane zero free to pivot to urgent splits or water.
      const ahead = queue.length >= 24 && lanes >= 4 && this.jobs.size < capacity - lanes;
      for (let k = 0; k < (ahead ? 2*lanes-1 : lanes); k++) {
        const second = k >= lanes;
        const i = second ? k-lanes+1 : k;
        let slot = this.slots[i];
        if (second) {
          const lod = slot?.busy?.node.lod;
          if (!lod || slot.next || slot.slow || lod.startupPriority || lod.planet.depthField
            || !rapidApproach(lod.motion) || this.jobs.size >= capacity-lanes) continue;
        } else if (slot?.busy) continue;
        // The foreground builder prioritizes land. Let reserved lanes work
        // ahead on signed water depth even while the land ladder refines.
        let next, score = Infinity;
        for (const node of queue) {
          // A yielded foreground job still owns its node, including
          // when a worker callback pumps between two animation frames.
          if (node === current || node.building || !node.lod.focused) continue;
          if (second && node.lod !== slot.busy.node.lod) continue;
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
          const limit = p.depthField ? capacity - 2 * Math.max(this.limit, lanes) : capacity;
          if (!cached && !urgent && this.jobs.size >= limit) continue;
          const sibling = current?.parent && node.parent === current.parent;
          // All lanes (including completion callbacks) share the same
          // camera and split priorities until the next traversal. Only
          // cache that part: sibling, capacity and job state change live.
          const frame = node.lod._frame;
          if (frame == null || node.rankFrame !== frame || node.rankUrgent !== urgent) {
            node.rankFrame = frame;
            node.rankUrgent = urgent;
            node.rankDistance = Math.min(100, streamDistance(node, urgent));
          }
          const distance = node.rankDistance;
          const cost = urgent
            ? -1e6 + node.level * 1000 - (sibling ? 400 : 0) + distance
            : Number(!!p.depthField !== (i < waterLanes)) * 1000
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
            // A second queued tile can't be overtaken by an urgent ground
            // split. Keep all workers busy, but stop speculating one job
            // ahead on lanes slower than the foreground fallback window.
            // Exclude the predecessor's service and never cancel a sent job.
            const now = performance.now();
            const service = now - slot.headSince;
            if (service >= 120) slot.slow = true;
            else if (service < 60) slot.slow = false;
            slot.headSince = now;
            slot.busy = slot.next ?? null;
            slot.next = null;
            // Keep measurement metadata out of the reusable typed arrays.
            if (job && data?.computeMs != null) {
              const elapsed = now - job.started;
              job.node.lod.gridProfile?.push({ elapsed, compute: data.computeMs,
                previousMs: Math.max(0, elapsed - service), slow: !!slot.slow,
                edges: job.edges, reused: job.reused, accepted: this.jobs.get(job.node) === job });
              delete data.computeMs;
            }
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
        const job = { node: next, started: performance.now(), reused: !!samples,
          rim: !depth && (field.pal || field.hAmp > 2) ? cells * 12 : 0, length: (cells + 1) ** 2, lowland: !!field.lowlandAmp && !depth,
          extra: !!field.pal && !!field.createGridSnapshot && !depth };
        if (second) slot.next = job;
        else {
          slot.busy = job;
          slot.headSince = job.started;
        }
        this.jobs.set(next, job);
        const vertices = vertexRequest(next);
        const transfer = vertices ? [vertices.parent.packed.buffer] : [];
        if (samples) for (const array of Object.values(samples)) if (array) transfer.push(array.buffer);
        const edges = samples ? null : gridEdges(next, cells, this.jobs);
        if (edges) for (const edge of edges) if (edge) transfer.push(edge.buffer);
        const measure = !!lod.gridProfile;
        if (measure) job.edges = edges?.filter(Boolean).length ?? 0;
        slot.worker.postMessage({ snapshot, level, samples, edges, measure, vertices, cells, face, u0, v0, u1, v1, depth,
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
