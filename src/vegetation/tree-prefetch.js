import { Vector3 } from '../../vendor/three.core.js';

// Only the foreground consumes the plan and publishes its distance-sorted
// prefix. A late worker can warm the cache, never replace a visible field.
export class TreePrefetch {
  constructor(field, planet, spawn = url => new Worker(url, { type: 'module' })) {
    this.field = field;
    this.batches = [];
    try {
      const url = new URL('./tree-cell-worker.js', import.meta.url);
      url.search = new URL(import.meta.url).search;
      const worker = this.worker = spawn(url);
      worker.onerror = event => { event.preventDefault(); this.stop(); };
      worker.onmessageerror = () => this.stop();
      worker.onmessage = ({ data }) => this.receive(data);
      const { kinds, rain } = planet.flora?.trees ?? {};
      const snapshot = planet.createGridSnapshot();
      snapshot.material.pal.slopeLo = planet.pal.slopeLo;
      snapshot.material.pal.slopeHi = planet.pal.slopeHi;
      worker.postMessage({ snapshot, size: field.size, shrub: field.shrub, stride: field.stride, trees: {
        kinds: kinds?.map(kind => kind && { share: kind.share }), rain: !!rain,
      } });
    } catch { this.stop(); }
  }

  pump(job, contactReach) {
    if (!this.worker || !job?.plan || job.settling) return;
    // Bound cache probes on long runs of resident cells during flight.
    const end=Math.min(job.plan.length,Math.max(job.ahead || 0, job.index + 8)+2048);
    // Keep the worker busy while the render thread compiles or draws.
    // A single worker answers in order. Never wait for its next result.
    while (this.worker && this.batches.length < 6) {
      if (!this.enqueue(job, contactReach, end)) break;
    }
  }

  enqueue(job, contactReach, end) {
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
    this.batches.push({ job, cells, contactReach });
    try { this.worker.postMessage({ cells, contactReach, density: field.shrub ? field.shrubDensity : field.rootDensity }); }
    catch { this.stop(); }
    return true;
  }

  receive(results) {
    if (!this.batches.length) return;
    const { job, cells, contactReach } = this.batches.shift();
    const field = this.field;
    if (field.job !== job) return;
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
    this.pump(job, contactReach);
  }

  stop() {
    this.worker?.terminate();
    this.worker = null;
    this.batches.length = 0;
  }
}
