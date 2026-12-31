// Plants as voxels: from two hundred metres out a leaf is smaller than a pixel,
// and a tree is drawn from cells of its own mesh (voxel-bake.js), each about a
// pixel wide and as large as the leaves in it cover. What a wood costs goes by the
// pixels it takes and no longer by its trees, and the shadow it casts by the
// texels of the map.
//
// A frame, for one eye:
//   claim   the instances that placement left, a dispatch a species, become plants
//           with a size of voxel, and their batches of sixty-four
//   splat   a batch: a square of the screen for every voxel, the nearest stays
//   sift    of an eye's batches those that nothing drawn so far hides, for a second splat
// and in the caller's own passes
//   a whole-screen draw whose material reads its pixel's voxel (voxelReadWGSL)
//   and writes its depth; or, of the sun, `cast`, into a shadow map.
// Whoever draws a view has to do so before the next one is encoded: they share
// the lists that the claim makes.
//
// Wants the feature atomic-vec2u-min-max, asked for with the device. Without
// it the voxels are drawn twice over.
import { ACROSS, FEATURE, KIND_BYTES, LEVELS, LEVEL_BATCHES, LOOK_BYTES, PACK_BYTES, PACKS, PLANTS, STANDS, TREE_BYTES, castWGSL, claimWGSL, siftWGSL, splatWGSL, tilesWGSL } from './voxel-trees-wgsl.js';
import { BATCH } from './voxel-bake.js';
export { FEATURE, voxelReadWGSL } from './voxel-trees-wgsl.js';

const BATCH_BYTES = BATCH * 16, ARGS_BYTES = 48, TURNS_AT = 32;      // struct Args, and where the workgroups of the sift are in it
// Whoever is still putting a frame together may hold a buffer that another has just outgrown
const retire = (...buffers) => { const old = buffers.filter(Boolean); if (old.length) setTimeout(() => { for (const b of old) b.destroy(); }, 500); };

// What all worlds of a device share: `own`: { wgsl, layout } of what else the claim does with a plant (claimWGSL), `samples`: 1 or 2 of them to a pixel
export class VoxelKit {
  constructor(device, { samples = 1, own = null, shadowFormat = 'depth32float' } = {}) {
    const C = GPUShaderStage.COMPUTE, F = GPUShaderStage.FRAGMENT;
    this.device = device; this.samples = samples; this.wide = device.features.has(FEATURE); this.reads = this.wide ? 6 : 7;   // buffers a material reads a view with
    // how each of the lists below is bound: 'u' uniform, 'r' read, 'w' written; 'd' a picture of depths
    const layout = (visibility, kinds) => device.createBindGroupLayout({ entries: [...kinds].map((k, binding) => ({ binding, visibility, ...(k === 'd' ? { texture: { sampleType: 'depth' } } : { buffer: { type: { u: 'uniform', r: 'read-only-storage', w: 'storage' }[k] } }) })) });
    this.layouts = { frame: layout(C, 'urwww'), kind: layout(C, 'urr'), splat: layout(C, 'urrrrrw'), named: layout(C, 'urrrrrww'), tiles: layout(C, 'urwd'), sift: layout(C, 'urwrwrr'), cast: layout(F, 'ur'), read: layout(F, 'r'.repeat(this.reads)), own: own?.layout };
    const module = (label, code) => { const m = device.createShaderModule({ label: 'voxel trees: ' + label, code }); m.getCompilationInfo().then((info) => { for (const x of info.messages) if (x.type === 'error') console.error(`voxel trees: ${label} ${x.lineNum}:${x.linePos} ${x.message}`); }); return m; };
    const of = (...names) => device.createPipelineLayout({ bindGroupLayouts: names.map((n) => this.layouts[n]) }), claim = module('claim', claimWGSL(own?.wgsl)), cast = module('cast', castWGSL);
    const compute = (label, code, entryPoint, layout) => device.createComputePipelineAsync({ label: 'voxel trees: ' + label, layout, compute: { module: typeof code === 'string' ? module(label, code) : code, entryPoint } });
    this.ready = Promise.all([
      compute('claim', claim, 'claim', own ? of('frame', 'kind', 'own') : of('frame', 'kind')), compute('order', claim, 'order', of('frame')), compute('sun', splatWGSL('sun'), 'splat', of('splat')),
      compute('rest', claim, 'rest', of('frame')), compute('tiles', tilesWGSL(this.wide, samples), 'tile', of('tiles')), compute('sift', siftWGSL, 'sift', of('sift')),
      ...(this.wide ? [compute('splat', splatWGSL('wide', samples), 'splat', of('splat'))] : [compute('depths', splatWGSL('near', samples), 'splat', of('splat')), compute('names', splatWGSL('name', samples), 'splat', of('named'))]),
      device.createRenderPipelineAsync({ label: 'voxel trees: cast', layout: of('cast'), vertex: { module: cast, entryPoint: 'vs' }, fragment: { module: cast, entryPoint: 'fs', targets: [] }, depthStencil: { format: shadowFormat, depthWriteEnabled: true, depthCompare: 'less-equal' } }),
    ]).then((made) => { [this.claim, this.order, this.sun, this.rest, this.tiles, this.sift] = made; this.steps = made.slice(6, -1); this.casting = made.at(-1); this.compiled = true; return this; });
    this.ready.catch(() => { this.failed = true; });
    this.open = device.createTexture({ label: 'voxel trees: no ground', size: [1, 1], format: 'depth32float', usage: GPUTextureUsage.TEXTURE_BINDING });
  }
}

export class VoxelTrees {
  // `room`: plants and batches there is room for at first; `store`: bytes of voxels
  constructor(kit, { room = [1 << 15, 1 << 18], store = 1 << 24 } = {}) {
    this.kit = kit; this.device = kit.device; this.version = 0;
    this.table = new ArrayBuffer(PACK_BYTES * PACKS); this.packs = this.#buffer('packs', this.table.byteLength, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    this.views = new Set(); this.lists = null; this.wanted = [0, 0]; this.notes = []; this.reading = new Set(); this.#makeRoom(room); this.filled = 0; this.#store(store);
  }
  #buffer(label, size, usage) { return this.device.createBuffer({ label: 'voxel trees: ' + label, size, usage }); }

  // The voxels of plant `i` (bakeVoxels). Plants come as they are baked; false if there is no more room for one.
  put(i, { origin, box, size, height, levels, records, bounds }, look = {}) {
    if (this.filled + records.byteLength > this.device.limits.maxStorageBufferBindingSize) return false;
    const from = this.filled / BATCH_BYTES, at = PACK_BYTES * i, u = new Uint32Array(this.table, at + 64, 2 * LEVELS); this.#store(this.filled + records.byteLength);
    this.device.queue.writeBuffer(this.records, this.filled, records); this.device.queue.writeBuffer(this.bounds, 4 * from, bounds); this.filled += records.byteLength;
    new Float32Array(this.table, at, 8).set([...origin, height, ...box, size]); u.fill(0); levels.slice(0, LEVELS).forEach((l, k) => u.set([from + l.first, l.batches > LEVEL_BATCHES ? 0 : l.batches], 2 * k));
    this.dress(i, look); return true;
  }
  // What is its own of plant `i` (struct Pack)
  dress(i, { paint = [1, 1, 1], open = 1, storey = 1, bend = 0, scrub = false } = {}) {
    const at = PACK_BYTES * i; new Float32Array(this.table, at + 32, 8).set([...paint, open, storey, bend, Number(scrub), 0]); this.device.queue.writeBuffer(this.packs, at, this.table, at, PACK_BYTES);
  }
  #store(bytes) {
    const { records: old, bounds } = this, most = this.device.limits.maxStorageBufferBindingSize, share = BATCH_BYTES / 4; if (old && old.size >= bytes) return; let size = old?.size || 1 << 20; while (size < bytes) size = Math.min(most, 2 * size, size + (1 << 25));
    const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC; this.records = this.#buffer('records', size, usage); this.bounds = this.#buffer('bounds', size / share, usage); this.version++;
    if (this.filled) { const e = this.device.createCommandEncoder(); e.copyBufferToBuffer(old, 0, this.records, 0, this.filled); e.copyBufferToBuffer(bounds, 0, this.bounds, 0, this.filled / share); this.device.queue.submit([e.finish()]); } retire(old, bounds);
  }

  // A species as the claim finds it: `matrices` and `drawn`, the instances that placement left for it, at most `most`, and their draw arguments.
  // write: `stages`, how many of its plants are grown, half grown and young; `stands`, of each of those in turn { pack, wide, tall }, its width
  // and height over those the matrices give (treeImpostors in tree-impostor.js); `begins`, for `own`; `shift`, from their frame to that of the clip matrix
  species({ matrices, range, drawn, drawOffset = 0, most }) {
    const { device } = this, data = new Float32Array(KIND_BYTES / 4), words = new Uint32Array(data.buffer), uniform = this.#buffer('species', KIND_BYTES, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    const group = device.createBindGroup({ layout: this.kit.layouts.kind, entries: [
      { binding: 0, resource: { buffer: uniform } }, { binding: 1, resource: range ?? { buffer: matrices } },
      { binding: 2, resource: { buffer: drawn, offset: drawOffset } },
    ] });
    return { most, group, matrices, dispose: () => uniform.destroy(), write({ stages, stands, begins = 0, shift = [0, 0, 0] }) {
      if (stands.length > STANDS) throw new Error(`voxel trees: ${stands.length} plants to a species`);
      words.set([...stages, most], 0); data.set(shift, 4); data[7] = begins; stands.forEach((s, i) => data.set([s.pack, s.wide, s.tall], 8 + 4 * i)); device.queue.writeBuffer(uniform, 0, data);
    } };
  }

  // The lists of a frame's plants and batches; those of all views, one after the other
  #makeRoom(room) {
    const { STORAGE, INDIRECT, COPY_DST, COPY_SRC } = GPUBufferUsage, old = this.lists; this.version++;
    this.lists = { room, args: this.#buffer('args', ARGS_BYTES, STORAGE | INDIRECT | COPY_DST | COPY_SRC), turns: this.#buffer('turns', 12, INDIRECT | COPY_DST), trees: this.#buffer('trees', room[0] * TREE_BYTES, STORAGE), batches: this.#buffer('batches', room[1] * 4, STORAGE) }; retire(old?.args, old?.turns, old?.trees, old?.batches);
  }
  // A temporary view can request larger lists than gameplay. Isolate its
  // delayed readbacks so they cannot grow the restored lists a frame later.
  saveCapacity() {
    const { wanted, lists: { room } } = this;
    this.wanted = wanted.slice();
    return () => {
      this.wanted = wanted;
      if (this.lists.room !== room) this.#makeRoom(room);
    };
  }
  // As much room as the last views wanted, and some over. What they wanted is known some frames late:
  // `ahead`, what this view may want at most, keeps a wood that comes into sight all at once from being cut short till then.
  #settle(ahead) {
    ahead?.forEach((n, k) => { this.wanted[k] = Math.max(this.wanted[k], n / 1.15); });
    const { lists } = this, { limits } = this.device, grown = lists.room.map((r, k) => { let to = r; const most = k ? Math.floor(limits.maxStorageBufferBindingSize / 4) : Math.min(PLANTS, Math.floor(limits.maxStorageBufferBindingSize / TREE_BYTES)); while (to < this.wanted[k] * 1.15 && to < most) to = Math.min(most, to * 2); return to; });
    if (grown.some((r, k) => r > lists.room[k])) this.#makeRoom(grown);
  }
  // The most that any view has wanted (read once the frame that is being put together has been handed in; a few of its views at a time)
  #note(encoder) {
    const held = this.notes.find((b) => !this.reading.has(b)) ?? (this.notes.length < 6 && this.#buffer('counts', ARGS_BYTES, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST)); if (!held) return;
    if (!this.notes.includes(held)) this.notes.push(held); this.reading.add(held); encoder.copyBufferToBuffer(this.lists.args, 0, held, 0, ARGS_BYTES);
    const wanted = this.wanted;
    setTimeout(() => held.mapAsync(GPUMapMode.READ).then(() => {
      const n = new Uint32Array(held.getMappedRange());
      wanted[0] = Math.max(wanted[0], n[4]);
      wanted[1] = Math.max(wanted[1], n[11]);
      held.unmap();
    }).catch(() => {}).finally(() => this.reading.delete(held)), 0);
  }

  // What one eye, or the sun, keeps from its claim to its draw
  view({ sun = false } = {}) {
    const view = { sun, width: 0, height: 0, version: -1, ground: null, look: this.#buffer('look', LOOK_BYTES, GPUBufferUsage.UNIFORM | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST), cells: null, names: null, tiles: null };
    view.dispose = () => { retire(view.look, view.cells, view.names, view.tiles); this.views.delete(view); }; this.views.add(view); return view;
  }
  #group(layout, resources) { return this.device.createBindGroup({ layout: this.kit.layouts[layout], entries: resources.map((r, binding) => ({ binding, resource: r instanceof GPUBuffer ? { buffer: r } : r })) }); }
  #size(view, width, height, ground) {
    const { lists } = this; if (view.width === width && view.height === height && view.version === this.version && view.ground === ground) return;
    if (view.width !== width || view.height !== height) {
      retire(view.cells, view.names, view.tiles); view.names = null; view.width = width; view.height = height; view.tiles = view.sun ? null : this.#buffer('tiles', 4 * Math.ceil(width / 8) * Math.ceil(height / 8), GPUBufferUsage.STORAGE); const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, pixels = width * height * (view.sun ? 1 : this.kit.samples), wide = this.kit.wide && !view.sun;
      view.cells = this.#buffer('cells', pixels * (wide ? 8 : 4), usage); if (!wide && !view.sun) view.names = this.#buffer('names', pixels * 4, usage);
    }
    view.version = this.version; view.ground = ground; view.claims = this.#group('frame', [view.look, this.packs, lists.args, lists.trees, lists.batches]);
    const drawn = [view.look, this.packs, this.records, lists.args, lists.trees, lists.batches, view.cells]; view.splats = [this.#group('splat', drawn), view.names && this.#group('named', [...drawn, view.names])];
    if (view.sun) view.cast = this.#group('cast', [view.look, view.cells]); else {
      view.covers = this.#group('tiles', [view.look, view.cells, view.tiles, (ground ?? this.kit.open).createView()]); view.sifts = this.#group('sift', [view.look, this.packs, lists.args, lists.trees, lists.batches, view.tiles, this.bounds]); view.buffers = [view.look, this.packs, this.records, lists.trees, lists.batches, view.cells, view.names].filter(Boolean); view.read = this.#group('read', view.buffers);
    }
  }
  // whether a picture of that size fits what a shader can be given
  fits(width, height) { return width * height * this.kit.samples * (this.kit.wide ? 8 : 4) <= Math.min(this.device.limits.maxStorageBufferBindingSize, this.device.limits.maxBufferSize); }

  // The compute passes of a view. `clip`: from the frame the plants are placed in, near at 1 for an eye and at 0 for the sun; `eye`: where it is, or the
  // way toward the sun; `scale`: pixels to a metre one metre away, or of the map; `fine`: how many pixels a voxel is to be wide; `gaps`: above which value
  // of a noise the sun gets through a crown (1: nowhere); `cover`: how much of what a voxel covers is drawn; `first`: how far off the plants are that are drawn
  // before the others are sifted (of an eye only); `ground`: the depths of what already hides plants, a picture of that size; `ahead`: plants and batches
  // there may be at most, where that is known. `group`: what `own` binds.
  encode(encoder, view, { clip, eye, scale, width, height, fine = 1, gaps = 1, cover = 1, first = Infinity, ground = null, ahead = null }, species, { group = null, timestampWrites } = {}) {
    const sifted = !view.sun && first < Infinity; this.#settle(ahead); this.#size(view, width, height, ground); const { kit } = this, { args, turns, room } = this.lists, data = new Float32Array(LOOK_BYTES / 4);
    data.set(clip); data.set([...eye, scale, width, height, fine, Number(view.sun)], 16); new Uint32Array(data.buffer).set(room, 24); data.set([gaps, cover, sifted ? first : 1e30], 28); this.device.queue.writeBuffer(view.look, 0, data);
    encoder.clearBuffer(args); encoder.clearBuffer(view.cells); if (view.names) encoder.clearBuffer(view.names);
    const who = view.sun ? 'voxel trees: sun ' : 'voxel trees: '; let pass = encoder.beginComputePass({ label: who + 'claim', timestampWrites: timestampWrites?.('claim') }); pass.setBindGroup(0, view.claims); pass.setPipeline(kit.claim); if (group) pass.setBindGroup(2, group);
    for (const s of species) { const groups = Math.ceil(s.most / 64); pass.setBindGroup(1, s.group); pass.dispatchWorkgroups(Math.min(groups, ACROSS), Math.ceil(groups / ACROSS)); }
    pass.setPipeline(kit.order); pass.dispatchWorkgroups(1); pass.end();
    const splat = () => { pass = encoder.beginComputePass({ label: who + 'splat', timestampWrites: timestampWrites?.('splat') }); (view.sun ? [kit.sun] : kit.steps).forEach((step, i) => { pass.setPipeline(step); pass.setBindGroup(0, view.splats[i]); pass.dispatchWorkgroupsIndirect(args, 0); }); pass.end(); };
    splat(); if (sifted) {
      encoder.copyBufferToBuffer(args, TURNS_AT, turns, 0, 12); pass = encoder.beginComputePass({ label: who + 'sift', timestampWrites: timestampWrites?.('sift') }); pass.setPipeline(kit.tiles); pass.setBindGroup(0, view.covers); pass.dispatchWorkgroups(Math.ceil(width / 64), Math.ceil(height / 64));
      pass.setPipeline(kit.sift); pass.setBindGroup(0, view.sifts); pass.dispatchWorkgroupsIndirect(turns, 0); pass.setPipeline(kit.rest); pass.setBindGroup(0, view.claims); pass.dispatchWorkgroups(1); pass.end(); splat();
    }
    this.#note(encoder);
  }

  // The sun's depths, into the map that `pass` draws.
  cast(pass, view) { pass.setPipeline(this.kit.casting); pass.setBindGroup(0, view.cast); pass.draw(3); }

  dispose() { for (const view of [...this.views]) view.dispose(); retire(this.packs, this.records, this.bounds, this.lists.args, this.lists.turns, this.lists.trees, this.lists.batches, ...this.notes); }
}
