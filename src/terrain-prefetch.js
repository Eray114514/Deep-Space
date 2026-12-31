import { rimOffset } from './terrain-grid.js';
import { rapidApproach, streamDistance } from './surface-motion.js';
import { vertexRequest } from './terrain-vertices.js';
import { scriptBack, scriptLost } from './worker-loss.js';

// What the workers are timed by. Where the page's clock is made to stand, as for a
// film that is drawn frame by frame, theirs has to go on: they seem to have died else.
export const workerClock = { now: () => performance.now() };
// And how many may sample at once while nothing but the ground is waited for. None says
// so in a game, which has frames to draw meanwhile; a film takes most of the machine.
export const wholeMachine = { lanes: 0 };

// Speculation only. The scheduler still selects and commits every node on
// the main thread in priority order, even when a worker misses its deadline.
const capacity = 48;
// Tiles that the card may have told of, or been asked for, and that are still to be built
const foretold = 480;
// Meshes in a row that one worker is given of what the card has told, some three
// milliseconds each, in one letter: a letter may lie for a frame before it is opened
const row = 16;
const reuseBytes = 48 * 1024 * 1024;

// Grids are immutable after sampling. Cache just these arrays across a
// reversal, never parent-relative morphs, meshes or a reference to the tree.
function gridKey(node, u0 = node.u0, v0 = node.v0) {
  const { face, level } = node;
  const p = node.lod.planet;
  return [face, level, u0, v0, p.gridCellsAtLevel(level),
    p.depthField ? p.depthFreqAtLevel(level) : p.freqAtLevel(level)].join('/');
}

// Fix the anchor before either builder can subtract it from the vertices.
// A cancelled survey or an odd grid still uses the original point sample.
function settleCenter(node, samples) {
  if (!node.waitingForCenter) return;
  const p = node.lod.planet, n = p.gridCellsAtLevel(node.level);
  const height = samples && n % 2 === 0 ? samples.heights[n / 2 * (n + 2)]
    : p.height(node.centerDir, p.freqAtLevel(node.level));
  node.centerPos.copy(node.centerDir).multiplyScalar(p.R + height);
  node.waitingForCenter = false;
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

// The card tells the samples of a world's ground, and of the bed under its sea,
// by the square of four tiles that a coarser one is broken up into: a hundredth
// of the time that a worker takes over them (ground-tiles.js, WebGPU alone).
const cardOf = ({ depthField, terrainMaterial }) =>
  (depthField ? depthField.terrainMaterial : terrainMaterial)?.userData?.wgslWorld?.tiles;
// Cells to a tile's side, and the finest that is sampled
const sampling = ({ level, lod: { planet } }) => [planet.gridCellsAtLevel(level),
  planet.depthField ? planet.depthFreqAtLevel(level) : planet.freqAtLevel(level)];
// It has no room for the bed of a sea as finely as the coarser levels ask of it
const takes = (card, node) =>
  (node.lod.cardTakes ??= [])[node.level] ??= card.takes(node.level, ...sampling(node));
// Rows of heights along the four sides of the tiles that came last. The card's squares
// come out a centimetre or two apart where they meet, and as far from what the workers
// and the frame sample: whichever is later takes over the row, or the sky shows between.
const joined = 3200;

// Match the foreground builder's critical path. A tile that used to block a
// split can be quite far behind the ship a few frames later.
export function blocksGround(node) {
  return node.lod.focused && !node.lod.startupPriority
    && node.urgentFrame != null && node.urgentFrame === node.lod._frame;
}

// All lanes (including completion callbacks) share the same camera and split
// priorities until the next traversal. Only cache that part: sibling, capacity
// and job state change live.
function rank(node, urgent) {
  const frame = node.lod._frame;
  if (frame == null || node.rankFrame !== frame || node.rankUrgent !== urgent) {
    node.rankFrame = frame;
    node.rankUrgent = urgent;
    node.rankDistance = Math.min(100, streamDistance(node, urgent));
  }
  return node.rankDistance;
}

export class TerrainPrefetch {
  constructor({ spawn, threads, back = scriptBack } = {}) {
    this.back = back;
    this.losses = 0;
    this.short = false;  // a worker did not come down, and none is hired till it can be had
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
    this.behind = false; // the ground is far coarser than it should be under the eye
  }

  // Whether the workers are getting anywhere: while they are, a mesh that is theirs
  // to make is sooner here from them than from the main thread
  get working() {
    const now = workerClock.now();
    return this.slots.some(slot => slot.busy && now - slot.headSince < 500);
  }

  restore(node) {
    const cache = node.lod.recentGrids;
    if (!cache?.size) return;
    const entry = cache.get(gridKey(node));
    if (!entry) return;
    this.evict(entry);
    const { planet } = node.lod;
    if (cardOf(planet) && !planet.depthField) this.join(node, entry.values.heights, planet.gridCellsAtLevel(node.level));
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
      const { heights, lowland, extra, rim, middles = null } = values;
      values = { heights, lowland, extra, rim, middles };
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

  // Tiles that the workers sample or have sampled. What the card has told lies in
  // store until its parent is built, and takes nobody's place.
  get held() {
    let n = 0;
    for (const job of this.jobs.values()) if (!job.square && !job.told) n++;
    return n;
  }

  // Whether the card samples this tile, so that nobody else need
  told(node) {
    const card = node.parent && node.lod.focused && cardOf(node.lod.planet);
    return !!card?.ready && takes(card, node);
  }

  // Whether it samples the four parts of this one, which it can before the tile is built
  foretells({ level, lod }) {
    const card = lod.focused && cardOf(lod.planet);
    return !!card?.ready && takes(card, { level: level + 1, lod });
  }

  // Something to build the tile from at once. What the card has told still wants its
  // mesh, made from its parent's. That is a worker's work as long as one is at hand.
  ready(node) {
    const job = this.jobs.get(node);
    if (!job?.values) return false;
    if (!job.told || job.values.vertices) return true;
    if (node.parent && !node.parent.mesh) return false;
    if (!this.slots.length) return true;
    job.due ??= workerClock.now();
    return workerClock.now() - job.due > 160 && !this.working;
  }

  // Tiles underway may be waited for this long before the frame samples them itself
  waiting(node, urgent) {
    const job = this.jobs.get(node);
    if (!job) return false;
    if (job.square) return workerClock.now() - job.square.sent < 900;
    if (job.told && this.working) return true;
    return workerClock.now() - (job.started ?? job.due ?? job.told ?? -Infinity) < (urgent ? 120 : 650);
  }

  // Once a frame: have the card sample the most pressing of the tiles that wait,
  // no more than `squares` of them at a time.
  survey(queue, squares) {
    let card = null, held = 0;
    const best = [];
    for (const job of this.jobs.values()) if (job.square || job.told) held++;
    for (const node of queue) {
      const { lod, parent } = node;
      if (!parent || !lod.focused || node.building || this.jobs.has(node)) continue;
      const own = cardOf(lod.planet);
      if (!own?.open || (card && own !== card) || !takes(own, node)) continue;
      card = own;
      const urgent = blocksGround(node);
      if (held > foretold && !urgent) continue;
      const cost = (urgent ? -1e6 + node.level * 1000 : node.level + (lod.planet.depthField ? 4 : 0)) + rank(node, urgent);
      const twin = best.find(entry => entry.parent === parent);
      if (twin) { twin.cost = Math.min(twin.cost, cost); continue; }
      if (best.length < Math.min(squares, own.squareLimit ?? squares)) best.push({ parent, cost });
      else {
        let worst = 0;
        for (let i = 1; i < best.length; i++) if (best[i].cost > best[worst].cost) worst = i;
        if (cost < best[worst].cost) best[worst] = { parent, cost };
      }
    }
    if (!best.length) return;
    best.sort((a, b) => a.cost - b.cost);
    const sent = workerClock.now();
    card.ask(best.map(({ parent }) => {
      const { face, u0, v0, u1, v1, children } = parent, [cells, frequency] = sampling(children[0]);
      const square = { face, u0, v0, u1, v1, cells, frequency, bed: children[0].lod.planet.depthField?.seaLevel ?? null,
        nodes: children.slice(), sent };
      for (const node of square.nodes) if (!node.mesh && !node.building && !this.jobs.has(node)) this.jobs.set(node, { node, square });
      return square;
    }), (square, tiles) => this.hear(square, tiles));
  }

  hear(square, tiles) {
    const told = workerClock.now();
    square.nodes.forEach((node, q) => {
      const job = this.jobs.get(node), wanted = job?.square === square;
      // The card has gone. The workers take over.
      if (!tiles) { if (wanted) this.jobs.delete(node); return; }
      const values = tiles[q];
      // (told too late: the ground there has been sampled by the frame meanwhile, and stands)
      if (node.mesh) { if (wanted) this.jobs.delete(node); return; }
      this.join(node, values.heights, square.cells);
      if (wanted) {
        this.jobs.set(node, { node, values, told, reused: true });
        node.lod.lastGridDelivery = told;
      } else this.remember(node, values);
    });
    if (this.queue) this.pump(this.queue, this.current);
  }

  // What is kept of the sides of a tile, and which places in what is kept of those
  // around it are the same corners of the ground
  beside({ lod, face, level, u0, v0, u1, v1 }, n) {
    const rows = lod.toldRows ??= new Map(), w = u1 - u0, h = v1 - v0, m = n + 1;
    const key = (x, y) => [face, level, n, u0 + x * w, v0 + y * h].join('/'), of = (x, y) => rows.get(key(x, y));
    const sides = [of(0, -1), of(0, 1), of(-1, 0), of(1, 0)], corners = [of(-1, -1), of(1, -1), of(-1, 1), of(1, 1)];
    return { rows, key: key(0, 0), own: of(0, 0), each: (side, k, tell) => {
      if (sides[side]) tell(sides[side], (side ^ 1) * m + k);
      if (k !== 0 && k !== n) return;
      const x = side < 2 ? Number(k === n) : side - 2, y = side < 2 ? side : Number(k === n), round = sides[side < 2 ? 2 + x : y], far = corners[2 * y + x];
      if (round) tell(round, side < 2 ? (3 - x) * m + (y ? n : 0) : (1 - y) * m + (x ? n : 0));
      if (far) tell(far, (1 - y) * m + (x ? 0 : n));
    } };
  }

  keep(rows, key, own) {
    rows.delete(key); rows.set(key, own);
    if (rows.size > joined) rows.delete(rows.keys().next().value);
  }

  // Heights that are to become a tile take over what stands along its sides. Says
  // whether that was anywhere else than they had it themselves.
  join(node, heights, n) {
    const { rows, key, own: before, each } = this.beside(node, n), own = new Float64Array(4 * (n + 1));
    const at = (side, k) => side === 0 ? k : side === 1 ? n * (n + 1) + k : k * (n + 1) + (side === 2 ? 0 : n);
    // (the frame may be sampling this very tile too, and either may be done first)
    const under = before?.sampling ? before : null; let other = false;
    for (let side = 0; side < 4; side++) for (let k = 0; k <= n; k++) {
      let h = under ? under[side * (n + 1) + k] : NaN;
      each(side, k, (theirs, i) => { if (Number.isNaN(h)) h = theirs[i]; });
      if (Number.isNaN(h)) continue;
      // (a tenth of a millimetre is only the rounding of the same place come to from two sides)
      if (Math.abs(h - heights[at(side, k)]) > 1e-4) other = true;
      heights[at(side, k)] = h;
    }
    for (let side = 0; side < 4; side++) for (let k = 0; k <= n; k++) {
      const h = own[side * (n + 1) + k] = heights[at(side, k)];
      if (under) under[side * (n + 1) + k] = h;
      each(side, k, (theirs, i) => { if (Number.isNaN(theirs[i])) theirs[i] = h; });
    }
    if (under) this.keep(rows, key, under); else this.keep(rows, key, own);
    return other;
  }

  // The same for a tile that the frame samples itself, a corner at a time over some
  // frames: what stands already, with the rest left open for it to fill in
  rims(node, n) {
    if (!cardOf(node.lod.planet) || node.lod.planet.depthField) return null;
    const { rows, key, each } = this.beside(node, n), own = new Float64Array(4 * (n + 1)).fill(NaN);
    for (let side = 0; side < 4; side++) for (let k = 0; k <= n; k++) each(side, k, (theirs, i) => { if (Number.isNaN(own[side * (n + 1) + k])) own[side * (n + 1) + k] = theirs[i]; });
    own.sampling = true; this.keep(rows, key, own); return own;
  }

  take(node) {
    const job = this.jobs.get(node);
    const values = job?.values;
    settleCenter(node, values);
    // A timed-out worker may still beat the sliced foreground fallback.
    // Keep ownership until we actually take a result or release the node.
    if (values) {
      this.cancel(node);
      node.lod.sampleHits++;
      if (job.told) node.lod.sampleTold = (node.lod.sampleTold ?? 0) + 1;
      else if (job.reused) node.lod.sampleReuses++;
      this.remember(node, values);
    }
    return values;
  }

  delivering(lod, now = workerClock.now()) {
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
    if (queue.length < 4 && !this.slots.length && !this.jobs.size) return;
    let held = this.held;
    const all = this.opening ? wholeMachine.lanes : 0, room = all ? 6 * all : capacity;
    let lanes = queue.length >= 12 ? all || this.limit : Math.min(this.limit, 3);
    if (this.flightLimit > lanes && queue.length >= 48 && held < room - this.flightLimit
      && queue.some(({ lod }) => lod.focused && !lod.startupPriority && !lod.planet.depthField && rapidApproach(lod.motion))) {
      lanes = this.flightLimit;
    }
    // A departing camera reveals both horizons at once. Let the water
    // shell borrow a minority of lanes while both queues are long.
    // Ground blockers still win every lane and retain the result reserve.
    const waterLanes = lanes >= 6 && queue.length >= 96 && queue.some(({ lod }) =>
      lod.focused && !lod.startupPriority && lod.planet.depthField && lod.pendingBuilds >= 80
        && rapidApproach(lod.motion)) ? Math.floor(lanes / 3) : Number(lanes > 1);
    if (this.short) lanes = Math.min(lanes, this.slots.length);
    if (!lanes) return;
    if (this.timeout) {
      clearTimeout(this.timeout);
      this.timeout = null;
    }
    this.lanes = lanes;
    this.mesh(lanes);
    // What the workers sample themselves takes ten times a mesh. It keeps to one lane
    // while the ground waits for those.
    const samplers = !this.opening && this.behind && [...this.jobs.values()].some(job => job.told || job.square) ? 1 : lanes;
    try {
      // Worker results can wait a full frame for the main thread. While the
      // queue is long keep one successor in the FIFO of each land lane,
      // leaving lane zero free to pivot to urgent splits or water.
      const ahead = queue.length >= 24 && lanes >= 4 && held < room - lanes;
      for (let k = 0; k < (ahead ? 2*lanes-1 : lanes); k++) {
        const second = k >= lanes;
        const i = second ? k-lanes+1 : k;
        if (i >= samplers) continue;
        let slot = this.slots[i];
        if (second) {
          const lod = slot?.busy?.node.lod;
          if (!lod || slot.next || slot.slow || lod.startupPriority || lod.planet.depthField
            || held >= room-lanes) continue;
        } else if (slot?.busy) continue;
        // The foreground builder prioritizes land. Let reserved lanes work
        // ahead on signed water depth even while the land ladder refines.
        let next, score = Infinity;
        for (const node of queue) {
          // A yielded foreground job still owns its node, including
          // when a worker callback pumps between two animation frames.
          if (node === current || node.building || (!node.lod.focused && !this.opening)) continue;
          // A forecast child has no parent vertices to morph from yet.
          if (this.opening && node.parent && !node.parent.mesh) continue;
          if (second && node.lod !== slot.busy.node.lod) continue;
          const cached = this.jobs.get(node);
          // The card's, told already or about to be asked of it
          if (cached ? cached.square || cached.told : this.told(node)) continue;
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
          const limit = p.depthField ? room - 2 * Math.max(this.limit, lanes) : room;
          if (!cached && !urgent && held >= limit) continue;
          const sibling = current?.parent && node.parent === current.parent;
          const distance = rank(node, urgent);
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
        if (!samples && held >= room) {
          for (const [node, job] of this.jobs) {
            if (job.values && !job.told && !blocksGround(node)) {
              this.jobs.delete(node);
              held--;
              break;
            }
          }
          if (held >= room) return;
        }
        if (!samples) held++;
        this.send(slot ?? this.enlist(), next, samples);
      }
    } catch { this.stop(true); }
  }

  // The meshes of what the card has told of, whose parents stand
  mesh(lanes) {
    let due = null;
    for (const [node, job] of this.jobs) {
      if (!job.told || job.started != null || job.values.vertices || node.building || !node.parent?.mesh || !node.parent.gridCells) continue;
      const urgent = blocksGround(node);
      (due ??= []).push({ node, job, urgent, cost: (urgent ? -1e6 + node.level * 1000 : node.level) + rank(node, urgent) });
    }
    if (!due) return;
    due.sort((a, b) => a.cost - b.cost);
    try {
      // One lane is left to what the workers still sample themselves
      const least = Number(lanes > 1), letters = new Map();
      while (this.slots.length <= least) this.enlist();
      for (const { node, job, urgent } of due) {
        // Nothing that the ground under the eye waits for is to stand in line behind the rest
        let best = null, waits = urgent || !this.behind ? row : row / 4;
        for (let i = least; i < lanes; i++) {
          const slot = this.slots[i] ?? this.enlist();
          const n = slot.busy ? 1 + (slot.next ? 1 : 0) + slot.line.length : 0;
          if (n < waits && (!n || slot.busy.told)) { best = slot; waits = n; }
          if (!n) break;
        }
        if (!best) {
          if (urgent) continue;
          break;
        }
        if (!letters.has(best)) letters.set(best, { tiles: [], transfer: [] });
        this.send(best, node, job.values, letters.get(best));
      }
      for (const [slot, { tiles, transfer }] of letters) slot.worker.postMessage(tiles.length > 1 ? tiles : tiles[0], transfer);
    } catch { this.stop(true); }
  }

  enlist() {
    const url = new URL('./terrain-grid-worker.js', import.meta.url);
    url.search = new URL(import.meta.url).search;
    const worker = this.spawn(url), slot = { worker, line: [] };
    this.slots.push(slot);
    worker.onerror = event => {
      event.preventDefault();
      if (slot.heard || !scriptLost(event)) this.stop(true);
      else this.miss(slot, url);
    };
    worker.onmessageerror = () => this.stop(true);
    worker.onmessage = ({ data }) => {
      if (!slot.heard) { slot.heard = true; this.losses = 0; }
      const now = workerClock.now(), told = Array.isArray(data) ? data : [data];
      // A second queued tile can't be overtaken by an urgent ground
      // split. Keep all workers busy, but stop speculating one job
      // ahead on lanes slower than the foreground fallback window.
      // Exclude the predecessor's service and never cancel a sent job.
      const service = (now - slot.headSince) / told.length;
      if (service >= 120) slot.slow = true;
      else if (service < 60) slot.slow = false;
      let sampled = false, meshed = false, kept = false;
      for (const values of told) {
        const job = slot.busy;
        slot.headSince = now;
        slot.busy = slot.next ?? null;
        slot.next = slot.line.shift() ?? null;
        // Keep measurement metadata out of the reusable typed arrays.
        if (job && values?.computeMs != null) {
          const elapsed = now - job.started;
          job.node.lod.gridProfile?.push({ elapsed, compute: values.computeMs,
            previousMs: Math.max(0, elapsed - service), slow: !!slot.slow,
            edges: job.edges, reused: job.reused, accepted: this.jobs.get(job.node) === job });
          delete values.computeMs;
        }
        if (job?.told) meshed = true;
        else sampled = true;
        if (!job || this.jobs.get(job.node) !== job) continue;
        if (!(values?.heights instanceof Float64Array) || values.heights.length !== job.length
          || (job.rim && (!(values.rim instanceof Float64Array) || values.rim.length !== job.rim))
          || (job.lowland && (!(values.lowland instanceof Float32Array) || values.lowland.length !== job.length))
          || (job.extra && (!(values.extra instanceof Float32Array) || values.extra.length !== job.length * 4))) {
          return this.stop(true);
        }
        // A mesh is made again if what it was made of has to give way along a side
        if (!job.reused && !job.node.lod.planet.depthField && cardOf(job.node.lod.planet)
          && this.join(job.node, values.heights, job.node.lod.planet.gridCellsAtLevel(job.node.level))) {
          values.vertices = null; job.reused = true; job.started = null;
        }
        job.values = values;
        job.node.lod.lastGridDelivery = now;
        kept = true;
      }
      if (meshed && this.queue && slot.line.length < row / 2) this.mesh(this.lanes);
      if (sampled && this.queue?.length >= 24 && (!kept || this.held < capacity)) this.pump(this.queue, this.current);
    };
    return slot;
  }

  // Give a worker a tile to sample and to mesh, or only to mesh what is sampled,
  // at once or in a letter with others
  send(slot, node, samples, letter = null) {
    const { lod, level, face, u0, v0, u1, v1 } = node;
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
    const job = { node, started: workerClock.now(), reused: !!samples, told: this.jobs.get(node)?.told,
      rim: !depth && (field.pal || field.hAmp > 2) ? cells * 12 : 0, length: (cells + 1) ** 2, lowland: !!field.lowlandAmp && !depth,
      extra: !!field.pal && !!field.createGridSnapshot && !depth };
    if (!slot.busy) {
      slot.busy = job;
      slot.headSince = job.started;
    } else if (!slot.next) slot.next = job;
    else slot.line.push(job);
    this.jobs.set(node, job);
    settleCenter(node, samples);
    const vertices = vertexRequest(node);
    const transfer = letter?.transfer ?? [];
    if (vertices) transfer.push(vertices.parent.packed.buffer);
    if (samples) for (const array of Object.values(samples)) if (array) transfer.push(array.buffer);
    const edges = samples ? null : gridEdges(node, cells, this.jobs);
    if (edges) for (const edge of edges) if (edge) transfer.push(edge.buffer);
    const measure = !!lod.gridProfile;
    if (measure) job.edges = edges?.filter(Boolean).length ?? 0;
    const tile = { snapshot, level, samples, edges, measure, vertices, cells, face, u0, v0, u1, v1, depth,
      frequency: depth ? p.depthFreqAtLevel(level) : p.freqAtLevel(level) };
    if (letter) letter.tiles.push(tile);
    else slot.worker.postMessage(tile, transfer);
  }

  // The script of this worker did not come down. What it was given goes back to the queue, the others work on, and
  // the page builds the ground by itself only until another can be hired.
  miss(slot, url) {
    const at = this.slots.indexOf(slot);
    if (at < 0) return;
    this.slots.splice(at, 1);
    slot.worker.terminate();
    for (const job of [slot.busy, slot.next, ...slot.line]) if (job && this.jobs.get(job.node) === job) this.jobs.delete(job.node);
    this.lanes = Math.min(this.lanes ?? 0, this.slots.length);
    if (this.short) return;
    this.short = true;
    this.back(url, this.losses++).then(() => {
      this.short = false;
      if (this.queue) this.pump(this.queue, this.current);
    }, () => { this.short = false; this.stop(true); });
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
