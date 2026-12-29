// Plants beyond the reach of those that the processor plants: trees
// (distant-trees.js) and scrub (distant-scrub.js). Every one of them out to where
// the last is a pixel or two tall is sown on the GPU, by the page of ground, and
// drawn as its picture (vegetation/tree-impostor.js). The rule that each is sown by
// is the processor's own, so they are the very plants that a traveller will come to.
//
// A page is `tile` cells of the plants' own lattice to a side. Near ones keep all
// they hold and those further out the share that is still to be seen from there.
// All of them round about stay on the card, so that turning the head asks for
// nothing, and one comes in at the rim, where none of its plants shows yet.
import * as THREE from 'three';
import { BATCH, PAGE_BYTES, axes, groundView } from './ground-pages.js';
import { PAGE } from './ground-pages-wgsl.js';
import { RUN, SOW_BYTES, SOW_HEAD_WORDS, SOW_STEPS, WORDS, rowOf, tallyOf } from './distant-plants-wgsl.js';

const HALF_PI = Math.PI / 2;
const COME = 700;   // milliseconds in which a page that nothing stood for comes in
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

// What every world of a device shares, for each recipe
const kits = new WeakMap();
function kitOf(device, recipe) {
  let known = kits.get(device); if (!known) kits.set(device, known = new Map());
  let kit = known.get(recipe); if (kit) return kit;
  known.set(recipe, kit = { ready: false }); const { name } = recipe;
  const visibility = GPUShaderStage.COMPUTE, storage = { type: 'storage' };
  kit.land = device.createBindGroupLayout({ label: 'land under ' + name, entries: [{ binding: 0, visibility, buffer: {} },
    { binding: 1, visibility, buffer: { hasDynamicOffset: true, minBindingSize: PAGE_BYTES } }, { binding: 6, visibility, buffer: { type: 'read-only-storage' } }, { binding: 9, visibility, buffer: storage }] });
  kit.seed = device.createBindGroupLayout({ label: name + ' sown', entries: [{ binding: 0, visibility, buffer: { hasDynamicOffset: true, minBindingSize: SOW_BYTES } },
    ...[1, 2, 3, 4].map((binding) => ({ binding, visibility, buffer: storage }))] });
  const compile = (label, code) => { const module = device.createShaderModule({ label, code }); module.getCompilationInfo().then((info) => { for (const m of info.messages) if (m.type === 'error') console.error(`${label} ${m.lineNum}:${m.linePos} ${m.message}`); }); return module; };
  const sown = compile(name, recipe.passes), shown = compile(name + ' shown', recipe.show), layout = device.createPipelineLayout({ bindGroupLayouts: [kit.land, kit.seed] });
  Promise.all([...SOW_STEPS.map(async (entryPoint) => { kit[entryPoint] = await device.createComputePipelineAsync({ label: name + ' ' + entryPoint, layout, compute: { module: sown, entryPoint } }); }),
    device.createComputePipelineAsync({ label: name + ' shown', layout: 'auto', compute: { module: shown, entryPoint: 'main' } }).then((pipeline) => { kit.show = pipeline; })])
    .then(() => { kit.ready = true; }, (error) => console.error(name + ':', error.message));
  return kit;
}

/**
 * A recipe says what grows and how it is held:
 *   name            of its buffers
 *   passes, show    the shaders (distant-plants-wgsl.js); kinds, parts of what they sort
 *   cell, tile      metres to a cell of the lattice, cells to a side of a page
 *   hold            the most plants a page can have
 *   full, end, power, fade, band   how they thin out: all of them stand out to `full` metres,
 *                   and none is left at `end`
 *   near            pages with all their plants reach so many times as far as `full`
 *   share           what is kept of the others
 *   lead            how far beyond that distance a page is asked for, to be there in time
 *   whole, thin     how many pages of either sort there is room for
 *   crowns          what the plants rise above their roots, metres
 *   rush            how many missing pages it takes to sow sixteen or eight at a time
 *   work            how many calls of `plant` there are to a cell, where it is more than one
 *   fulls, ends     `full` and `end` of each kind by itself, where they differ
 *   tell(planet, page, F, o)   writes the rule's own words of a page from F[o] on
 */
export class DistantPlants {
  static suits(planet) { return Boolean(planet?.landform) && (planet.type === 'lush' || planet.type === 'ocean'); }

  constructor(planet, recipe, { density = 1, scale = 1 } = {}) {
    this.planet = planet; this.recipe = recipe; this.density = density;
    this.lattice = Math.ceil(planet.R * Math.PI / (2 * recipe.cell)); this.across = this.lattice / recipe.tile;
    this.full = recipe.full * scale; this.end = recipe.end; this.near = recipe.near * this.full; this.power = recipe.power; this.fade = recipe.fade * this.end; this.cut = 0;
    // from the middle of a page to its corner, and how far one goes before asking again what it needs
    const size = recipe.cell * recipe.tile; this.corner = 0.719 * size; this.pace = 0.094 * size;
    this.pages = new Map(); this.missing = []; this.shown = []; this.flights = 0; this.stamp = 0;
    this.standing = 0; this.sown = 0; this.revision = 0;
    const { whole, thin, hold } = recipe, groups = this.groups = recipe.kinds * recipe.parts; this.row = rowOf(groups); this.thinHold = Math.ceil(hold * recipe.share * 1.1 / 64) * 64;
    this.slots = Array.from({ length: whole + thin }, (_, i) => ({ index: i, whole: i < whole, start: i < whole ? i * hold : whole * hold + (i - whole) * this.thinHold, page: null, used: -1, ready: false, turn: 0, parts: new Uint32Array(groups + 1) }));
    this.places = new Float32Array(4 * this.slots.length); this.runs = new Uint32Array(4 * 4096);
  }

  // whether there is still something to come in where the eye is now
  get pending() { return this.missing.length > 0 || this.flights > 0; }

  // Buffers of this world, once its ground can be asked
  open(ground) {
    if (this.device) return true;
    if (!ground?.device || !ground.atlas.open) return false;
    const { device, atlas } = ground, kit = kitOf(device, this.recipe); if (!kit.ready) return false;
    this.device = device; this.ground = ground; this.kit = kit;
    const { STORAGE, UNIFORM, COPY_DST, COPY_SRC } = GPUBufferUsage, make = (label, size, usage) => device.createBuffer({ label, size, usage });
    const { name, whole, thin, hold } = this.recipe; this.pool = make(name, (whole * hold + thin * this.thinHold) * WORDS * 4, STORAGE | COPY_SRC);
    this.rows = make(name + ' by kind', this.slots.length * this.row * 4, STORAGE | COPY_SRC);
    this.found = make(name + ' found', hold * WORDS * 4, STORAGE); this.tally = make(name + ' counted', 4 * tallyOf(this.groups), STORAGE);
    this.orders = make(name + ' to sow', BATCH * SOW_BYTES, UNIFORM | COPY_DST);
    this.placed = make(name + ' placed', this.places.byteLength, STORAGE | COPY_DST);
    const buffer = (binding, buffer, size) => ({ binding, resource: size ? { buffer, size } : { buffer } });
    this.land = device.createBindGroup({ label: 'land under ' + name, layout: kit.land, entries: [buffer(0, ground.buffers[1]), buffer(1, atlas.pages, PAGE_BYTES), buffer(6, ground.buffers[0]), buffer(9, atlas.field)] });
    this.seed = device.createBindGroup({ label: name + ' sown', layout: kit.seed, entries: [buffer(0, this.orders, SOW_BYTES), buffer(1, this.found), buffer(2, this.tally), buffer(3, this.pool), buffer(4, this.rows)] });
    this.scratch = new ArrayBuffer(BATCH * SOW_BYTES); this.F = new Float32Array(this.scratch); this.I = new Int32Array(this.scratch); this.U = new Uint32Array(this.scratch);
    return true;
  }

  // The pages about the eye, and what each of them still wants
  look(eye) {
    const { across: N, corner } = this, { crowns, lead } = this.recipe, { R, landform: land } = this.planet, r = eye.length(), X = eye.x / r, Y = eye.y / r, Z = eye.z / r, stamp = ++this.stamp, reach = (this.end + 1.5 * corner) / R;
    this.missing.length = 0; this.wanted = []; let clear = this.end;
    for (let face = 0; face < 6; face++) {
      const [a, b, c] = axes[face], w = X * c[0] + Y * c[1] + Z * c[2]; if (w <= 0 || w < 0.577 - reach) continue;
      const cx = (Math.atan((X * a[0] + Y * a[1] + Z * a[2]) / w) / HALF_PI + 0.5) * N, cy = (Math.atan((X * b[0] + Y * b[1] + Z * b[2]) / w) / HALF_PI + 0.5) * N;
      const span = Math.ceil(reach * N / (HALF_PI * Math.max(0.15, w - reach))) + 1, x0 = Math.max(0, Math.floor(cx) - span), x1 = Math.min(Math.ceil(N) - 1, Math.floor(cx) + span), y1 = Math.min(Math.ceil(N) - 1, Math.floor(cy) + span);
      const columns = []; for (let x = x0; x <= x1; x++) columns.push(Math.tan(((x + 0.5) / N - 0.5) * HALF_PI));
      for (let y = Math.max(0, Math.floor(cy) - span); y <= y1; y++) {
        const q = Math.tan(((y + 0.5) / N - 0.5) * HALF_PI);
        for (let x = x0; x <= x1; x++) {
          const p = columns[x - x0], L = 1 / Math.sqrt(1 + p * p + q * q), ux = (c[0] + p * a[0] + q * b[0]) * L, uy = (c[1] + p * a[1] + q * b[1]) * L, uz = (c[2] + p * a[2] + q * b[2]) * L;
          const flat = Math.hypot(ux - X, uy - Y, uz - Z) * R - corner; if (flat > this.end) continue;
          const key = (face * 65536 + y) * 65536 + x; let page = this.pages.get(key);
          if (!page) {
            const n = land.n, h = land.levels[0][(face * n + Math.min(n - 1, Math.floor((y + 0.5) / N * n))) * n + Math.min(n - 1, Math.floor((x + 0.5) / N * n))] * 0.5;
            // (what is seen no further than a hill is wide goes by the ground under the eye, until its own is known)
            page = { key, face, x, y, ux, uy, uz, high: this.floor ?? R + Math.max(h, 0), radius: corner + crowns + (this.floor ? 0.35 * this.end : 0), whole: null, thin: null, born: 0 };
          }
          const nearest = Math.max(0, Math.hypot(ux * page.high - eye.x, uy * page.high - eye.y, uz * page.high - eye.z) - page.radius); if (nearest > this.end) continue;
          this.pages.set(key, page); page.nearest = nearest; page.seen = stamp; this.wanted.push(page);
          // all of its plants, or as many as can be told apart from here; whichever it has does for the other
          const full = nearest < this.near + (page.whole ? lead * 1.8 : lead), has = page.whole?.ready || page.thin?.ready;
          if (page.whole && (full || !page.thin?.ready)) page.whole.used = stamp; if (page.thin && (!full || !page.whole?.ready)) page.thin.used = stamp;
          if (full ? !page.whole : !page.thin) this.missing.push(page);
          page.full = full; if (!has) clear = Math.min(clear, nearest);
        }
      }
    }
    for (const page of this.pages.values()) if (page.seen !== stamp && !page.whole && !page.thin) this.pages.delete(page.key);
    this.clear = clear; this.missing.sort((a, b) => a.nearest - b.nearest); (this.last ??= new THREE.Vector3()).copy(eye);
  }

  claim(whole) {
    let best = null; const from = whole ? 0 : this.recipe.whole, to = whole ? this.recipe.whole : this.slots.length;
    for (let i = from; i < to; i++) { const s = this.slots[i]; if (s.used >= this.stamp) continue; if (!s.page) return s; if (!best || s.used < best.used) best = s; }
    return best;
  }

  update(ground, eye, budget = 0) {
    if (!this.open(ground)) return;
    const now = performance.now(), moved = this.last ? this.last.distanceTo(eye) : Infinity, { pace } = this, [rush, hurry] = this.recipe.rush;
    if (moved > pace || (moved > 0.5 * pace && this.missing.length === 0) || !this.last) this.look(eye);
    // from nothing they come all at once, and one page at a time after that
    const batch = [], most = budget || (this.missing.length > rush ? 16 : this.missing.length > hurry ? 8 : 3);
    const limit = groundView.frameLimit ?? Infinity;
    if (this.flights < Math.min(3, limit)) while (this.missing.length && batch.length < Math.min(most, BATCH, limit)) {
      const page = this.missing.shift(), whole = page.full; if (whole ? page.whole : page.thin) continue;
      const slot = this.claim(whole); if (!slot) break;
      if (slot.page) { slot.page[slot.whole ? 'whole' : 'thin'] = null; if (!slot.page.whole && !slot.page.thin && slot.page.seen !== this.stamp) this.pages.delete(slot.page.key); }
      slot.page = page; slot.used = this.stamp; slot.ready = false; slot.turn++; page[whole ? 'whole' : 'thin'] = slot; batch.push(slot);
    }
    if (batch.length) this.sow(batch);
    // as far as every page stands by now, growing no faster than the eye can follow
    const step = 12 * Math.min(100, now - (this.seen ?? now)); this.seen = now;
    const clear = Math.max(0, (this.clear ?? 0) - moved); this.standing = clear < this.standing ? Math.max(clear, this.standing - 4 * step) : Math.min(clear, this.standing + step);
  }

  sow(batch) {
    const { F, I, U, device, kit, planet, recipe, thinHold } = this, { tile: TILE, hold: HOLD, share, name } = recipe, n = this.lattice, texel = PAGE / TILE;
    batch.forEach((slot, i) => {
      const o = i * SOW_BYTES / 4, { page } = slot, axis = page.face >> 1, u = (axis + 1) % 3, v = (axis + 2) % 3, [a, b] = axes[page.face];
      // The page runs along the axes of the ground's chart and its cells along their
      // own, which are the same two, the one or the other way round and to and fro.
      const from = [0, 0], many = [0, 0];
      for (const [side, at] of [[a, page.x], [b, page.y]]) { const k = side[u] ? 0 : 1, sign = side[k ? v : u], first = sign > 0 ? at * TILE : n - (at + 1) * TILE; from[k] = Math.max(0, first); many[k] = Math.min(n, first + TILE) - from[k]; }
      const size = PAGE * this.across, on = (side, at) => size * (0.5 + (from[0] / n - 0.5) * side[u] + (from[1] / n - 0.5) * side[v]) - PAGE * at - 0.5;
      F[o] = on(a, page.x); F[o + 1] = on(b, page.y); F[o + 2] = texel * a[u]; F[o + 3] = texel * b[u]; F[o + 4] = texel * a[v]; F[o + 5] = texel * b[v];
      F[o + 6] = slot.whole ? 1 : share; F[o + 7] = this.density; I[o + 8] = from[0]; I[o + 9] = from[1]; I[o + 10] = many[0]; I[o + 11] = many[1];
      I[o + 12] = page.face; U[o + 13] = planet.intSeed >>> 0; U[o + 14] = slot.start; U[o + 15] = slot.index;
      U[o + 16] = slot.whole ? HOLD : thinHold; I[o + 19] = many[0] * many[1];
      recipe.tell(planet, page, F, o + SOW_HEAD_WORDS);
    });
    device.queue.writeBuffer(this.orders, 0, this.scratch, 0, batch.length * SOW_BYTES);
    const encoder = this.ground.survey(batch.map((slot) => slot.page), this.across, (pass, i) => {
      pass.setBindGroup(0, this.land, [i * PAGE_BYTES]); pass.setBindGroup(1, this.seed, [i * SOW_BYTES]);
      const hold = batch[i].whole ? HOLD : thinHold, groups = { fresh: Math.ceil(tallyOf(this.groups) / 64), plant: Math.ceil(I[i * SOW_BYTES / 4 + 19] * (recipe.work ?? 1) / 16), order: 1, sort: Math.ceil(hold / 64) };
      for (const step of SOW_STEPS) { pass.setPipeline(kit[step]); pass.dispatchWorkgroups(groups[step]); }
    }, !!recipe.flow);
    const { row } = this, bytes = row * 4, staging = device.createBuffer({ label: name + ' read', size: batch.length * bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    batch.forEach((slot, i) => encoder.copyBufferToBuffer(this.rows, slot.index * bytes, staging, i * bytes, bytes));
    device.queue.submit([encoder.finish()]); this.flights++; this.sown += batch.length;
    const turns = batch.map((slot) => slot.turn);
    staging.mapAsync(GPUMapMode.READ).then(() => {
      if (this.device) { const read = new Uint32Array(staging.getMappedRange()); batch.forEach((slot, i) => { if (slot.turn === turns[i]) this.settle(slot, read.subarray(i * row, (i + 1) * row)); }); }
      staging.destroy(); this.flights--;
    }, () => { this.flights--; });
  }

  // What the card has told of a page
  settle(slot, row) {
    const { page, parts } = slot, { groups } = this, { R } = this.planet; let sum = 0;
    for (let g = 0; g < groups; g++) { parts[g] = sum; sum += row[g]; } parts[groups] = sum; slot.ready = true;
    if (slot.kinds) slot.kinds.length = 0;
    if (sum) { const low = row[groups] / 4 - 20000, high = row[groups + 1] / 4 - 20000; page.high = R + (low + high) / 2; page.radius = Math.hypot(this.corner, (high - low) / 2) + this.recipe.crowns; }
    // one that something stood for already is taken over by it unseen
    const other = slot.whole ? page.thin : page.whole; if (!other?.ready) page.born = performance.now();
    if (this.last) { let clear = this.end; for (const p of this.wanted) if (!p.whole?.ready && !p.thin?.ready && p.nearest < clear) clear = p.nearest; this.clear = clear; }
    this.revision++;
  }

  // The runs of plants of each kind that a camera may see, the nearest first.
  // `clip` and `wide` are the camera's, from `origin`; `cut` where they begin.
  gather(clip, wide, origin, eye, cut, indexed = true) {
    const now = performance.now(), { places, shown, groups } = this, { kinds, parts: PARTS, share: SHARE, power } = this.recipe, band = 1 + this.recipe.band; let count = 0; shown.length = 0;
    const [ox, oy, oz] = origin, at = [0, 0, 0];
    for (const page of this.wanted ?? []) {
      const slot = page.whole?.ready && (page.full || !page.thin?.ready) ? page.whole : page.thin?.ready ? page.thin : null; if (!slot || !slot.parts[groups]) continue;
      const x = page.ux * page.high - ox, y = page.uy * page.high - oy, z = page.uz * page.high - oz, r = page.radius;
      let away;
      if (!indexed) {
        away = Math.hypot(x - eye[0], y - eye[1], z - eye[2]);
        if (away + r < 0.94 * cut || away - r > this.end) continue;
      }
      const cw = clip[3] * x + clip[7] * y + clip[11] * z + clip[15] + wide[3] * r;
      if (Math.abs(clip[0] * x + clip[4] * y + clip[8] * z + clip[12]) > cw + wide[0] * r || Math.abs(clip[1] * x + clip[5] * y + clip[9] * z + clip[13]) > cw + wide[1] * r) continue;
      if (clip[2] * x + clip[6] * y + clip[10] * z + clip[14] < -wide[2] * r) continue;
      if (indexed) {
        away = Math.hypot(x - eye[0], y - eye[1], z - eye[2]);
        if (away + r < 0.94 * cut || away - r > this.end) continue;
      }
      const come = clamp((now - page.born) / COME, 0, 1), near = Math.max(0, away - r), most = slot.whole ? 1 : SHARE;
      const share = Math.min(1, (this.full / Math.max(this.full, near)) ** power * band / most); slot.away = away; slot.close = near; slot.need = Math.ceil(share * PARTS);
      const o = 4 * slot.index; at[0] = page.ux * this.planet.R - ox; at[1] = page.uy * this.planet.R - oy; at[2] = page.uz * this.planet.R - oz;
      places[o] = at[0]; places[o + 1] = at[1]; places[o + 2] = at[2]; places[o + 3] = (slot.whole ? 1 : SHARE / band) + 2 * Math.max(1, Math.round(come * 64)); shown.push(slot);
    }
    shown.sort((a, b) => a.away - b.away);
    // Few of a world's tree species normally grow together on a page.
    // Index the occupied ranges once when the slot changes. Appending them
    // after sorting preserves both species order and nearest-first ties.
    const lists = indexed && kinds >= 8 && shown.length >= 16
      ? this.byKind ??= Array.from({ length: kinds }, () => ({ slots: [], count: 0 })) : null;
    if (lists) {
      for (const list of lists) list.count = 0;
      for (const slot of shown) {
        const present = slot.kinds ??= [];
        if (!present.length) for (let k = 0; k < kinds; k++) {
          if (slot.parts[k * PARTS] < slot.parts[(k + 1) * PARTS]) present.push(k);
        }
        for (let i = 0; i < present.length; i++) {
          const list = lists[present[i]];
          list.slots[list.count++] = slot;
        }
      }
    }
    const spans = this.spans ??= Array.from({ length: kinds }, () => ({ first: 0, runs: 0, trees: 0 }));
    const { fulls, ends } = this.recipe, scale = this.full / this.recipe.full;
    for (let kind = 0; kind < kinds; kind++) {
      const span = spans[kind]; span.first = count; span.trees = 0;
      const slots = lists ? lists[kind].slots : shown, length = lists ? lists[kind].count : shown.length;
      for (let i = 0; i < length; i++) {
        const slot = slots[i];
        let { need } = slot;
        if (fulls) { const full = fulls[kind] * scale; if (slot.close > ends[kind] * scale) continue; need = Math.ceil(Math.min(1, (full / Math.max(full, slot.close)) ** power * band / (slot.whole ? 1 : SHARE)) * PARTS); }
        const from = slot.parts[kind * PARTS], to = slot.parts[kind * PARTS + need]; span.trees += to - from;
        for (let i = from; i < to; i += RUN) {
          if (4 * count === this.runs.length) { const more = new Uint32Array(2 * this.runs.length); more.set(this.runs); this.runs = more; }
          this.runs[4 * count] = slot.start + i; this.runs[4 * count + 1] = Math.min(RUN, to - i); this.runs[4 * count + 2] = slot.index; count++;
        }
      }
      span.runs = count - span.first;
    }
    if (count) {
      if (!this.listed || this.listed.size < this.runs.byteLength) { this.listed?.destroy(); this.listed = this.device.createBuffer({ label: this.recipe.name + ' in view', size: this.runs.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); }
      this.device.queue.writeBuffer(this.listed, 0, this.runs, 0, 4 * count); this.device.queue.writeBuffer(this.placed, 0, places);
    }
    return spans;
  }

  dispose() {
    for (const key of ['pool', 'rows', 'found', 'tally', 'orders', 'placed', 'listed']) { this[key]?.destroy(); this[key] = null; }
    this.device = null; this.standing = 0; this.pages.clear(); this.wanted = []; this.missing.length = 0;
  }
}
