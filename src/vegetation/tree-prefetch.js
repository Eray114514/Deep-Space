import { Vector3 } from '../../vendor/three.core.js';

// The wood round a place nobody has been to yet takes one thread seven seconds,
// and a ship comes down to it in less.
const hands = field => field.wood
  ? Math.min(3, Math.max(1, Math.floor((globalThis.navigator?.hardwareConcurrency || 4) / 6))) : 1;

// Only the foreground consumes the plan and publishes its distance-sorted
// prefix. A late worker can warm the cache, never replace a visible field.
export class TreePrefetch {
  constructor(field, planet, spawn = null, count = spawn ? 1 : hands(field)) {
    this.field = field;
    this.lanes = [];
    if (!spawn && globalThis.navigator?.onLine === false) {
      this.resume = () => this.start(planet, spawn, count);
    } else this.start(planet, spawn, count);
  }

  start(planet, spawn, count) {
    const { field } = this;
    try {
      const url = new URL('./tree-cell-worker.js', import.meta.url);
      url.search = new URL(import.meta.url).search;
      const { kinds, rain, room } = planet.flora?.trees ?? {};
      const snapshot = planet.createGridSnapshot();
      snapshot.material.pal.slopeLo = planet.pal.slopeLo;
      snapshot.material.pal.slopeHi = planet.pal.slopeHi;
      for (let i = 0; i < count; i++) {
        const worker = spawn ? spawn(url) : new Worker(url, { type: 'module' });
        const lane = { worker, batches: [] };
        this.lanes.push(lane);
        worker.onerror = event => { event.preventDefault(); this.stop(); };
        worker.onmessageerror = () => this.stop();
        worker.onmessage = ({ data }) => this.receive(lane, data);
        worker.postMessage({ snapshot, size: field.size, shrub: field.shrub, stride: field.stride, trees: {
          kinds: kinds?.map(kind => kind && { share: kind.share, rain: kind.rain }), rain: !!rain, room,
        } });
      }
    } catch { this.stop(); }
  }

  pump(job, contactReach) {
    if (this.resume && globalThis.navigator?.onLine !== false) {
      this.resume();
      this.resume = null;
    }
    if (!this.lanes.length || !job?.plan || job.settling) return;
    // Bound cache probes on long runs of resident cells during flight.
    const end=Math.min(job.plan.length,Math.max(job.ahead || 0, job.index + 8)+2048);
    // Keep the workers busy while the render thread compiles or draws.
    // Each answers in order. Never wait for its next result.
    while (this.lanes.length) {
      const lane = this.lanes.reduce((a, b) => b.batches.length < a.batches.length ? b : a);
      if (lane.batches.length >= 6 || !this.enqueue(lane, job, contactReach, end)) break;
    }
  }

  enqueue(lane, job, contactReach, end) {
    const field = this.field;
    // Leave the very first cells to the foreground while the worker starts.
    // Small groups near the eye limit the latency of exact root placement.
    const cells = [];
    let i = Math.max(job.ahead || 0, job.index + 8);
    while (i < end && cells.length < 256) {
      const cell = job.plan[i++];
      const cached = field.cache.get(cell.key);
      if (cached === undefined || (cached && !cached.contact && cell.distance <= contactReach)) cells.push(cell);
      if (cells.length >= 48 && cell.distance <= contactReach) break;
    }
    job.ahead = i;
    if (!cells.length) return false;
    lane.batches.push({ job, cells, contactReach });
    try { lane.worker.postMessage({ cells, contactReach, density: field.shrub ? field.shrubDensity : field.rootDensity }); }
    catch { this.stop(); }
    return true;
  }

  receive(lane, results) {
    if (!lane.batches.length) return;
    const { job, cells, contactReach } = lane.batches.shift();
    const field = this.field;
    // (what was asked for from another place in the same wood is as good here)
    if (!field.job || (field.job !== job && !field.wood)) return;
    if (!Array.isArray(results) || results.length !== cells.length) return this.stop();
    for (let i = 0; i < cells.length; i++) {
      const key = cells[i].key;
      const saved = results[i];
      const cached = field.cache.get(key);
      if (cached !== undefined) {
        if (cached && saved?.contact) cached.contact ??= saved.contact;
        continue;
      }
      if (saved) saved.origin = new Vector3().copy(saved.origin);
      field.cache.set(key, saved);
    }
    this.pump(field.job, contactReach);
  }

  stop() {
    this.resume = null;
    for (const lane of this.lanes) lane.worker.terminate();
    this.lanes.length = 0;
  }
}
