// Woods beyond the reach of the trees that the processor plants. Every tree out
// to where the last is two pixels tall is sown on the GPU, by the page of ground,
// and drawn as its picture (vegetation/tree-impostor.js): distant-trees-wgsl.js
// says why they are the very trees that a traveller will come to.
//
// A page is TILE cells of the trees' own lattice to a side, some 960 metres. Near
// ones keep all their trees and those further out the share that is still to be
// seen from there. All of them round about stay on the card, so that turning
// the head asks for nothing, and one comes in at the rim, where none of its
// trees shows yet.
import * as THREE from 'three';
import { BATCH, PAGE_BYTES, axes } from './ground-pages.js';
import { PAGE } from './ground-pages-wgsl.js';
import { DISTANT, HOLD, KINDS, PARTS, ROW, RUN, SHOW_PASS, SOW_BYTES, SOW_PASSES, SOW_STEPS, TILE, WORDS } from './distant-trees-wgsl.js';
import { RAIN_KIND } from '../../vegetation/tree-lanes.js';

const HALF_PI = Math.PI / 2, TAU = 2 * Math.PI, CELL = 96, GROUPS = KINDS * PARTS;
// Pages with all their trees reach so many times as far as the trees stand
// unthinned; the share that is kept of the others, and how far beyond that
// distance a page is asked for, to be there in time.
const NEAR = 2, SHARE = 0.24, LEAD = 700;
const WHOLE = 384, THIN = 1008, THIN_HOLD = Math.ceil(HOLD * SHARE * 1.1 / 64) * 64;
// From the middle of a page to its corner, and what its trees rise above their roots
const CORNER = 690, CROWNS = 45;
const COME = 700;   // milliseconds in which a page that nothing stood for comes in
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

// What every world of a device shares
const kits = new WeakMap();
function kitOf(device) {
  let kit = kits.get(device); if (kit) return kit;
  kits.set(device, kit = { ready: false });
  const visibility = GPUShaderStage.COMPUTE, storage = { type: 'storage' };
  kit.land = device.createBindGroupLayout({ label: 'land under trees', entries: [{ binding: 0, visibility, buffer: {} },
    { binding: 1, visibility, buffer: { hasDynamicOffset: true, minBindingSize: PAGE_BYTES } }, { binding: 6, visibility, buffer: { type: 'read-only-storage' } }, { binding: 9, visibility, buffer: storage }] });
  kit.seed = device.createBindGroupLayout({ label: 'trees sown', entries: [{ binding: 0, visibility, buffer: { hasDynamicOffset: true, minBindingSize: SOW_BYTES } },
    ...[1, 2, 3, 4].map((binding) => ({ binding, visibility, buffer: storage }))] });
  const compile = (label, code) => { const module = device.createShaderModule({ label, code }); module.getCompilationInfo().then((info) => { for (const m of info.messages) if (m.type === 'error') console.error(`${label} ${m.lineNum}:${m.linePos} ${m.message}`); }); return module; };
  const sown = compile('distant trees', SOW_PASSES), shown = compile('distant trees shown', SHOW_PASS), layout = device.createPipelineLayout({ bindGroupLayouts: [kit.land, kit.seed] });
  Promise.all([...SOW_STEPS.map(async (entryPoint) => { kit[entryPoint] = await device.createComputePipelineAsync({ label: 'distant trees ' + entryPoint, layout, compute: { module: sown, entryPoint } }); }),
    device.createComputePipelineAsync({ label: 'distant trees shown', layout: 'auto', compute: { module: shown, entryPoint: 'main' } }).then((pipeline) => { kit.show = pipeline; })])
    .then(() => { kit.ready = true; }, (error) => console.error('distant trees:', error.message));
  return kit;
}

export class DistantTrees {
  static suits(planet) { return Boolean(planet?.landform) && (planet.type === 'lush' || planet.type === 'ocean'); }

  constructor(planet, { density = 1, scale = 1 } = {}) {
    this.planet = planet; this.density = density;
    this.lattice = Math.ceil(planet.R * Math.PI / (2 * CELL)); this.across = this.lattice / TILE;
    this.full = DISTANT.full * scale; this.end = DISTANT.end; this.near = NEAR * this.full; this.power = DISTANT.power; this.fade = DISTANT.fade * this.end; this.cut = 0;
    this.pages = new Map(); this.missing = []; this.shown = []; this.flights = 0; this.stamp = 0;
    this.standing = 0; this.sown = 0; this.revision = 0;
    this.slots = Array.from({ length: WHOLE + THIN }, (_, i) => ({ index: i, whole: i < WHOLE, start: i < WHOLE ? i * HOLD : WHOLE * HOLD + (i - WHOLE) * THIN_HOLD, page: null, used: -1, ready: false, turn: 0, parts: new Uint32Array(GROUPS + 1) }));
    this.places = new Float32Array(4 * this.slots.length); this.runs = new Uint32Array(4 * 4096);
  }

  // whether there is still something to come in where the eye is now
  get pending() { return this.missing.length > 0 || this.flights > 0; }

  // Buffers of this world, once its ground can be asked
  open(ground) {
    if (this.device) return true;
    if (!ground?.device || !ground.atlas.open) return false;
    const { device, atlas } = ground, kit = kitOf(device); if (!kit.ready) return false;
    this.device = device; this.ground = ground; this.kit = kit;
    const { STORAGE, UNIFORM, COPY_DST, COPY_SRC } = GPUBufferUsage, make = (label, size, usage) => device.createBuffer({ label, size, usage });
    this.pool = make('distant trees', (WHOLE * HOLD + THIN * THIN_HOLD) * WORDS * 4, STORAGE | COPY_SRC);
    this.rows = make('distant trees by kind', this.slots.length * ROW * 4, STORAGE | COPY_SRC);
    this.found = make('distant trees found', HOLD * WORDS * 4, STORAGE); this.tally = make('distant trees counted', 256, STORAGE);
    this.orders = make('distant trees to sow', BATCH * SOW_BYTES, UNIFORM | COPY_DST);
    this.placed = make('distant trees placed', this.places.byteLength, STORAGE | COPY_DST);
    const buffer = (binding, buffer, size) => ({ binding, resource: size ? { buffer, size } : { buffer } });
    this.land = device.createBindGroup({ label: 'land under trees', layout: kit.land, entries: [buffer(0, ground.buffers[1]), buffer(1, atlas.pages, PAGE_BYTES), buffer(6, ground.buffers[0]), buffer(9, atlas.field)] });
    this.seed = device.createBindGroup({ label: 'trees sown', layout: kit.seed, entries: [buffer(0, this.orders, SOW_BYTES), buffer(1, this.found), buffer(2, this.tally), buffer(3, this.pool), buffer(4, this.rows)] });
    this.scratch = new ArrayBuffer(BATCH * SOW_BYTES); this.F = new Float32Array(this.scratch); this.I = new Int32Array(this.scratch); this.U = new Uint32Array(this.scratch);
    return true;
  }

  // The pages about the eye, and what each of them still wants
  look(eye) {
    const { across: N } = this, { R, landform: land } = this.planet, r = eye.length(), X = eye.x / r, Y = eye.y / r, Z = eye.z / r, stamp = ++this.stamp, reach = (this.end + 1.5 * CORNER) / R;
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
          const flat = Math.hypot(ux - X, uy - Y, uz - Z) * R - CORNER; if (flat > this.end) continue;
          const key = (face * 65536 + y) * 65536 + x; let page = this.pages.get(key);
          if (!page) {
            const n = land.n, h = land.levels[0][(face * n + Math.min(n - 1, Math.floor((y + 0.5) / N * n))) * n + Math.min(n - 1, Math.floor((x + 0.5) / N * n))] * 0.5;
            page = { key, face, x, y, ux, uy, uz, high: R + Math.max(h, 0), radius: CORNER + CROWNS, whole: null, thin: null, born: 0 };
          }
          const nearest = Math.max(0, Math.hypot(ux * page.high - eye.x, uy * page.high - eye.y, uz * page.high - eye.z) - page.radius); if (nearest > this.end) continue;
          this.pages.set(key, page); page.nearest = nearest; page.seen = stamp; this.wanted.push(page);
          // all of its trees, or as many as can be told apart from here; whichever it has does for the other
          const full = nearest < this.near + (page.whole ? LEAD * 1.8 : LEAD), has = page.whole?.ready || page.thin?.ready;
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
    let best = null; const from = whole ? 0 : WHOLE, to = whole ? WHOLE : this.slots.length;
    for (let i = from; i < to; i++) { const s = this.slots[i]; if (s.used >= this.stamp) continue; if (!s.page) return s; if (!best || s.used < best.used) best = s; }
    return best;
  }

  update(ground, eye, budget = 0) {
    if (!this.open(ground)) return;
    const now = performance.now(), moved = this.last ? this.last.distanceTo(eye) : Infinity;
    if (moved > 90 || (moved > 0 && this.missing.length === 0 && moved > 45) || !this.last) this.look(eye);
    // from nothing the woods come all at once, and one page at a time after that
    const batch = [], most = budget || (this.missing.length > 160 ? 16 : this.missing.length > 40 ? 8 : 3);
    if (this.flights < 3) while (this.missing.length && batch.length < Math.min(most, BATCH)) {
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
    const { F, I, U, device, kit, planet } = this, { pal } = planet, trees = planet.flora.trees, n = this.lattice, s = planet.intSeed & 511;
    const t0 = planet.palU ? planet.palU.t0 : planet.hasLiquid ? planet.seaLevel : -planet.contAmp * 0.85, texel = PAGE / TILE;
    batch.forEach((slot, i) => {
      const o = i * SOW_BYTES / 4, { page } = slot, axis = page.face >> 1, u = (axis + 1) % 3, v = (axis + 2) % 3, [a, b] = axes[page.face];
      // The page runs along the axes of the ground's chart and its cells along their
      // own, which are the same two, the one or the other way round and to and fro.
      const from = [0, 0], many = [0, 0];
      for (const [side, at] of [[a, page.x], [b, page.y]]) { const k = side[u] ? 0 : 1, sign = side[k ? v : u], first = sign > 0 ? at * TILE : n - (at + 1) * TILE; from[k] = Math.max(0, first); many[k] = Math.min(n, first + TILE) - from[k]; }
      const size = PAGE * this.across, on = (side, at) => size * (0.5 + (from[0] / n - 0.5) * side[u] + (from[1] / n - 0.5) * side[v]) - PAGE * at - 0.5;
      F[o] = on(a, page.x); F[o + 1] = on(b, page.y); F[o + 2] = texel * a[u]; F[o + 3] = texel * b[u]; F[o + 4] = texel * a[v]; F[o + 5] = texel * b[v];
      F[o + 6] = slot.whole ? 1 : SHARE; F[o + 7] = this.density; I[o + 8] = from[0]; I[o + 9] = from[1]; I[o + 10] = many[0]; I[o + 11] = many[1];
      I[o + 12] = page.face; U[o + 13] = planet.intSeed >>> 0; U[o + 14] = slot.start; U[o + 15] = slot.index;
      F[o + 16] = t0; F[o + 17] = planet.hAmp * 1.15 - t0; F[o + 18] = planet.landTCurve; F[o + 19] = planet.seaLevel;
      F[o + 20] = pal.slopeLo * 0.85; F[o + 21] = pal.slopeHi * 0.95; F[o + 22] = trees.rain ? 1 : 0; F[o + 23] = CELL;
      [[0.075, 0.11, -0.063, 0], [0, -0.094, 0.12, 0], [0.093, 0.051, -0.037, s], [0.029, -0.067, 0.11, -s], [0.21, 0.33, 0.24, 0]].forEach(([x, y, z, w], k) => {
        const q = o + 24 + 4 * k, turn = (x * page.ux + y * page.uy + z * page.uz) * planet.R + w; F[q] = x; F[q + 1] = y; F[q + 2] = z; F[q + 3] = turn - TAU * Math.floor(turn / TAU);
      });
      for (let k = 0; k < RAIN_KIND; k++) { const kind = trees.kinds[k], q = o + 44 + 4 * k; F[q] = kind?.share[0] ?? 0; F[q + 1] = kind?.share[1] ?? 0; F[q + 2] = kind?.share[2] ?? 0; F[q + 3] = kind ? 1 : 0; }
      U[o + 60] = slot.whole ? HOLD : THIN_HOLD;
      I[o + 63] = many[0] * many[1];
    });
    device.queue.writeBuffer(this.orders, 0, this.scratch, 0, batch.length * SOW_BYTES);
    const encoder = this.ground.survey(batch.map((slot) => slot.page), this.across, (pass, i) => {
      pass.setBindGroup(0, this.land, [i * PAGE_BYTES]); pass.setBindGroup(1, this.seed, [i * SOW_BYTES]);
      const hold = batch[i].whole ? HOLD : THIN_HOLD, groups = { fresh: 1, plant: Math.ceil(I[i * SOW_BYTES / 4 + 63] / 16), order: 1, sort: Math.ceil(hold / 64) };
      for (const step of SOW_STEPS) { pass.setPipeline(kit[step]); pass.dispatchWorkgroups(groups[step]); }
    });
    const bytes = ROW * 4, staging = device.createBuffer({ label: 'distant trees read', size: batch.length * bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    batch.forEach((slot, i) => encoder.copyBufferToBuffer(this.rows, slot.index * bytes, staging, i * bytes, bytes));
    device.queue.submit([encoder.finish()]); this.flights++; this.sown += batch.length;
    const turns = batch.map((slot) => slot.turn);
    staging.mapAsync(GPUMapMode.READ).then(() => {
      if (this.device) { const read = new Uint32Array(staging.getMappedRange()); batch.forEach((slot, i) => { if (slot.turn === turns[i]) this.settle(slot, read.subarray(i * ROW, (i + 1) * ROW)); }); }
      staging.destroy(); this.flights--;
    }, () => { this.flights--; });
  }

  // What the card has told of a page
  settle(slot, row) {
    const { page, parts } = slot, { R } = this.planet; let sum = 0;
    for (let g = 0; g < GROUPS; g++) { parts[g] = sum; sum += row[g]; } parts[GROUPS] = sum; slot.ready = true;
    if (sum) { const low = row[GROUPS] / 4 - 20000, high = row[GROUPS + 1] / 4 - 20000; page.high = R + (low + high) / 2; page.radius = Math.hypot(CORNER, (high - low) / 2) + CROWNS; }
    // one that something stood for already is taken over by it unseen
    const other = slot.whole ? page.thin : page.whole; if (!other?.ready) page.born = performance.now();
    if (this.last) { let clear = this.end; for (const p of this.wanted) if (!p.whole?.ready && !p.thin?.ready && p.nearest < clear) clear = p.nearest; this.clear = clear; }
    this.revision++;
  }

  // The runs of trees of each kind that a camera may see, the nearest first.
  // `clip` and `wide` are the camera's, from \`origin\`; \`cut\` where the trees begin.
  gather(clip, wide, origin, eye, cut) {
    const now = performance.now(), { places, shown } = this, band = 1 + DISTANT.band; let count = 0; shown.length = 0;
    const [ox, oy, oz] = origin, at = [0, 0, 0];
    for (const page of this.wanted ?? []) {
      const slot = page.whole?.ready && (page.full || !page.thin?.ready) ? page.whole : page.thin?.ready ? page.thin : null; if (!slot || !slot.parts[GROUPS]) continue;
      const x = page.ux * page.high - ox, y = page.uy * page.high - oy, z = page.uz * page.high - oz, r = page.radius, away = Math.hypot(x - eye[0], y - eye[1], z - eye[2]);
      if (away + r < 0.94 * cut || away - r > this.end) continue;
      const cw = clip[3] * x + clip[7] * y + clip[11] * z + clip[15] + wide[3] * r;
      if (Math.abs(clip[0] * x + clip[4] * y + clip[8] * z + clip[12]) > cw + wide[0] * r || Math.abs(clip[1] * x + clip[5] * y + clip[9] * z + clip[13]) > cw + wide[1] * r) continue;
      if (clip[2] * x + clip[6] * y + clip[10] * z + clip[14] < -wide[2] * r) continue;
      const come = clamp((now - page.born) / COME, 0, 1), near = Math.max(0, away - r), most = slot.whole ? 1 : SHARE;
      const share = Math.min(1, (this.full / Math.max(this.full, near)) ** DISTANT.power * band / most); slot.away = away; slot.need = Math.ceil(share * PARTS);
      const o = 4 * slot.index; at[0] = page.ux * this.planet.R - ox; at[1] = page.uy * this.planet.R - oy; at[2] = page.uz * this.planet.R - oz;
      places[o] = at[0]; places[o + 1] = at[1]; places[o + 2] = at[2]; places[o + 3] = (slot.whole ? 1 : SHARE / band) + 2 * Math.max(1, Math.round(come * 64)); shown.push(slot);
    }
    shown.sort((a, b) => a.away - b.away);
    const spans = this.spans ??= Array.from({ length: KINDS }, () => ({ first: 0, runs: 0, trees: 0 }));
    for (let kind = 0; kind < KINDS; kind++) {
      const span = spans[kind]; span.first = count; span.trees = 0;
      for (const slot of shown) {
        const from = slot.parts[kind * PARTS], to = slot.parts[kind * PARTS + slot.need]; span.trees += to - from;
        for (let i = from; i < to; i += RUN) {
          if (4 * count === this.runs.length) { const more = new Uint32Array(2 * this.runs.length); more.set(this.runs); this.runs = more; }
          this.runs[4 * count] = slot.start + i; this.runs[4 * count + 1] = Math.min(RUN, to - i); this.runs[4 * count + 2] = slot.index; count++;
        }
      }
      span.runs = count - span.first;
    }
    if (count) {
      if (!this.listed || this.listed.size < this.runs.byteLength) { this.listed?.destroy(); this.listed = this.device.createBuffer({ label: 'distant trees in view', size: this.runs.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); }
      this.device.queue.writeBuffer(this.listed, 0, this.runs, 0, 4 * count); this.device.queue.writeBuffer(this.placed, 0, places);
    }
    return spans;
  }

  dispose() {
    for (const key of ['pool', 'rows', 'found', 'tally', 'orders', 'placed', 'listed']) { this[key]?.destroy(); this[key] = null; }
    this.device = null; this.standing = 0; this.pages.clear(); this.wanted = []; this.missing.length = 0;
  }
}
