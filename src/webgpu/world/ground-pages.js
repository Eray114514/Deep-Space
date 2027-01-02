// Ground seen from a distance, to the pixel. A mesh fine enough to carry every
// gully and the edge of every wood out to the horizon would be thousands of
// times too large, so the landform is evaluated again on the GPU: in square
// pages of slope, bare rock, trees, moisture and shoreline, each as fine as
// the pixels that show it, for as much of the world as is in view.
import { LinearFilter, LinearMipmapLinearFilter, ClampToEdgeWrapping, Vector4 } from 'three';
import { position } from '../../landform/lattice.js';
import { AXES, FINER, JOINTS, LATE } from '../../landform/landform.js';
import { FOOT, WORDS } from '../../landform/fire-hill.js';
import { GULLIES, LIST, MOST, NODE, REACH } from '../../landform/landform-wgsl.js';
import { FIELD, GROUND_PASSES, JET, MARKS, PAGE, RIM, RING, SLOT, TILES } from './ground-pages-wgsl.js';

const HALF_PI = Math.PI / 2;
export const PAGE_BYTES = 1024, BATCH = 24;
const PASSES = ['rivers', 'springs', 'tributaries', 'confluences', 'heads', 'ravines', 'points', 'gather', 'lands', 'mouths', 'plumes', 'finish'];
// Mesh corners call sampleGround directly. They only need the drainage
// network and point lists. Plants sample the field, but only scrub reads
// the flow in field[2].xyz that estuary plumes alter.
const NETWORK = PASSES.slice(0, PASSES.indexOf('lands'));
const SOIL = [...NETWORK, 'lands'];
const FLOW = [...SOIL, 'mouths', 'plumes'];
// Pixels to a texel at which a level gives way to the next coarser one
const HANDOVER = 2 ** 0.3;
export const axes = [
  [[0, 0, -1], [0, 1, 0], [1, 0, 0]], [[0, 0, 1], [0, 1, 0], [-1, 0, 0]], [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
  [[1, 0, 0], [0, 0, 1], [0, -1, 0]], [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
];
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const keyOf = (level, face, x, y) => (((level * 6 + face) * 65536) + y) * 65536 + x;

// The renderer's own view of the last frame: pixels to a radian, and how many pages the
// world the camera is at still waits for. `most`: how many of them a frame makes.
export const groundView = { focal: 0, missing: 0, most: 6 };

// Three layers of pages shared by every world of a device, the page seen
// longest ago giving way to the next.
class GroundAtlas {
  constructor(device, size) {
    this.device = device; this.across = Math.floor(size / SLOT); this.size = size;
    this.capacity = Math.min(4095, this.across * this.across);
    this.texture = device.createTexture({ label: 'ground pages', size: [size, size, 3], format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST });
    this.map = { isCloudVolume: true, texture: this.texture, magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter,
      wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping, wrapR: ClampToEdgeWrapping, anisotropy: 6 };
    this.slots = Array.from({ length: this.capacity }, () => ({ owner: null, key: -1, used: -1 }));
    const buffer = (label, size, usage) => device.createBuffer({ label, size, usage });
    this.reaches = buffer('ground reaches', 3 * MOST * MOST * REACH * 16, GPUBufferUsage.STORAGE);
    this.nodes = buffer('ground springs', (MOST + 2) ** 2 * NODE * 16, GPUBufferUsage.STORAGE);
    this.field = buffer('ground heights', FIELD * FIELD * 3 * 16, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
    this.marks = buffer('ground points', MARKS * 16, GPUBufferUsage.STORAGE); this.tiles = buffer('ground tiles', TILES * TILES * LIST * 4, GPUBufferUsage.STORAGE);
    this.pages = buffer('ground page', BATCH * PAGE_BYTES, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    this.view = this.texture.createView({ dimension: '2d-array' });
    const visibility = GPUShaderStage.COMPUTE, storage = { type: 'storage' }, map = (sampleType) => ({ sampleType, viewDimension: '2d-array' });
    this.layout = device.createBindGroupLayout({ label: 'ground pages', entries: [
      { binding: 0, visibility, buffer: {} }, { binding: 1, visibility, buffer: { hasDynamicOffset: true, minBindingSize: PAGE_BYTES } },
      { binding: 2, visibility, texture: map('uint') }, { binding: 3, visibility, texture: map('uint') },
      { binding: 4, visibility, texture: map('sint') }, { binding: 5, visibility, texture: map('float') },
      { binding: 6, visibility, buffer: { type: 'read-only-storage' } }, { binding: 7, visibility, buffer: storage },
      { binding: 8, visibility, buffer: storage }, { binding: 9, visibility, buffer: storage },
      { binding: 10, visibility, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d-array' } },
      { binding: 11, visibility, buffer: storage }, { binding: 12, visibility, buffer: storage },
    ] });
    const module = device.createShaderModule({ label: 'ground pages', code: GROUND_PASSES }), layout = device.createPipelineLayout({ bindGroupLayouts: [this.layout] });
    module.getCompilationInfo().then((info) => { for (const m of info.messages) if (m.type === 'error') console.error(`ground pages ${m.lineNum}:${m.linePos} ${m.message}`); });
    this.pipelines = {};
    this.ready = Promise.all(PASSES.map(async (entryPoint) => { this.pipelines[entryPoint] = await device.createComputePipelineAsync({ label: 'ground ' + entryPoint, layout, compute: { module, entryPoint } }); }))
      .then(() => { this.open = true; }, (error) => console.error('ground pages:', error.message));
    this.scratch = new ArrayBuffer(BATCH * PAGE_BYTES); this.floats = new Float32Array(this.scratch); this.ints = new Int32Array(this.scratch);
  }

  // The slot whose page has gone unseen the longest, or none if every page
  // was wanted when its world was last looked at
  claim(owner, key, now) {
    let best = -1, oldest = Infinity;
    for (let i = 0; i < this.capacity; i++) { const s = this.slots[i]; if (s.used < oldest && (!s.owner || s.used < s.owner.selected)) { oldest = s.used; best = i; if (oldest < 0) break; } }
    if (best < 0) return -1;
    const s = this.slots[best]; s.owner?.forget(s.key); s.owner = owner; s.key = key; s.used = now; return best;
  }
}

// A turn can cycle through more pages than the atlas holds. Keep a second
// copy of returning pages in otherwise empty slots of the bare worlds'
// colour atlas. Bare pages have first claim and invalidate the copy on use.
// No other world is kept alive by the shelf, or charged for another texture.
const spareSpace = new WeakMap();
export function lendGroundSpace(device, atlas, size, layers) {
  if (size === SLOT && layers === 3) spareSpace.set(device, atlas);
}

function tile(texture, across, slot) {
  return { texture, origin: [slot % across * SLOT, Math.floor(slot / across) * SLOT] };
}

const atlases = new WeakMap();
export function groundAtlas(device, size = groundView.atlasSize ?? 4096) {
  let atlas = atlases.get(device);
  if (!atlas) atlases.set(device, atlas = new GroundAtlas(device, Math.min(size, device.limits.maxTextureDimension2D)));
  return atlas;
}

export class GroundPages {
  constructor(planet) {
    this.planet = planet; this.land = planet.landform; this.R = planet.R;
    // the coarsest level is one page to a face, the finest just under two metres to a texel
    this.levels = 1 + Math.ceil(Math.log2(HALF_PI * this.R / (PAGE * 2)));
    this.entries = new Map(); this.wanted = []; this.params = new Vector4(0, 0, 0, 0); this.born = performance.now();
    this.copyId = Symbol(); this.made = 0; this.frame = 0; this.sharpness = 1; this.selected = 0; this.missing = [];
    this.table = new Uint32Array(6 * RING * this.levels * RING * 2); this.dirty = new Set();
  }

  attach(device) {
    if (this.device) return;
    this.device = device; this.atlas = groundAtlas(device);
    const { land } = this, { n, map } = land, usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST, faces = (label, size, format, mipLevelCount = 1) => device.createTexture({ label, size: [size, size, 6], format, mipLevelCount, usage });
    const write = (texture, data, size, bytes, mipLevel = 0) => device.queue.writeTexture({ texture, mipLevel }, data, { bytesPerRow: size * bytes, rowsPerImage: size }, [size, size, 6]);
    const packed = new Uint32Array(map.bed.length); for (let i = 0; i < packed.length; i++) packed[i] = (map.bed[i] & 65535) | map.steep[i] << 16 | map.width[i] << 24;
    const ground = faces('landform map', n, 'r32uint'), flows = faces('landform flow', n, 'r8uint'), means = faces('landform means', n, 'r16sint', land.levels.length), climate = faces('landform climate', map.m, 'r8snorm');
    write(ground, packed, n, 4); write(flows, map.flow, n, 1); land.levels.forEach((a, l) => write(means, a, n >> l, 2, l)); write(climate, map.moist, map.m, 1);
    const perms = new Uint8Array(768); [land.noise, this.planet.nC, this.planet.nD].forEach((f, i) => perms.set(f.perm.subarray(0, 256), i * 256));
    const store = (label, data, usage) => { const b = device.createBuffer({ label, size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(b, 0, data); return b; };
    const hill = land.hill, w = new ArrayBuffer(96 + 4 * WORDS), F = new Float32Array(w), I = new Int32Array(w);
    F[0] = this.R; F[1] = land.cell; I[2] = n; I[3] = land.salt; I[4] = map.m; I[5] = land.levels.length; F[6] = 0; F[7] = 1; F[12] = this.planet.pal?.snowLine ?? 4000; F[13] = this.planet.pal?.capLat || 9; F[14] = land.snow; F.set(this.planet.belts, 16); F[15] = 0.1 * this.planet.hAmp; if (hill) { F.set([hill.x, hill.y, hill.z, 1], 20); F.set(hill.w, 24); }
    this.textures = [ground, flows, means, climate]; this.buffers = [store('landform noise', perms, GPUBufferUsage.STORAGE), store('landform world', w, GPUBufferUsage.UNIFORM)];
    this.tableTexture = device.createTexture({ label: 'ground page table', size: [6 * RING, this.levels * RING], format: 'rg32uint', usage });
    this.tableMap = { isCloudVolume: true, texture: this.tableTexture };
    const view = (t) => t.createView({ dimension: '2d-array' }), a = this.atlas;
    this.group = device.createBindGroup({ label: 'ground pages', layout: a.layout, entries: [
      { binding: 0, resource: { buffer: this.buffers[1] } }, { binding: 1, resource: { buffer: a.pages, size: PAGE_BYTES } }, { binding: 2, resource: view(ground) }, { binding: 3, resource: view(flows) },
      { binding: 4, resource: view(means) }, { binding: 5, resource: view(climate) }, { binding: 6, resource: { buffer: this.buffers[0] } }, { binding: 7, resource: { buffer: a.reaches } },
      { binding: 8, resource: { buffer: a.nodes } }, { binding: 9, resource: { buffer: a.field } }, { binding: 10, resource: a.view },
      { binding: 11, resource: { buffer: a.marks } }, { binding: 12, resource: { buffer: a.tiles } },
    ] });
    for (let l = 0; l < this.levels; l++) this.dirty.add(l);
    this.params.set(this.levels, this.R, 0, 0);
  }

  // An evicted page leaves the table before its texels are written over.
  forget(key) {
    const e = this.entries.get(key); if (!e) return; this.entries.delete(key);
    const at = this.cellOf(e); if (this.table[at + 1] === e.born && this.table[at] === e.tag) { this.table[at] = 0; this.dirty.add(e.level); }
  }

  cellOf({ level, face, x, y }) { return ((level * RING + (y & RING - 1)) * 6 * RING + face * RING + (x & RING - 1)) * 2; }

  // Pages the eye needs, coarse ones first.
  select(eye, lod, focused) {
    const { R, land } = this, out = [], r = eye.length(), up = [eye.x / r, eye.y / r, eye.z / r], alt = Math.max(2, r - R), focal = (groundView.focal || lod.focalPx || 1100) * this.sharpness;
    const horizon = Math.acos(Math.min(1, R / Math.max(R, r))) + Math.acos(R / (R + 6500)), forward = focused && lod.viewCone > 0 ? lod.viewForward : null, cone = forward ? Math.acos(clamp(lod.viewCone, -1, 1)) + 0.12 : 4;
    const texel0 = HALF_PI * R / PAGE, c = {};
    const visit = (level, face, x, y) => {
      const n = 2 ** level; position(face, (x + 0.5) / n, (y + 0.5) / n, c);
      const reach = 0.75 * HALF_PI / n, across = Math.acos(clamp(c.x * up[0] + c.y * up[1] + c.z * up[2], -1, 1)); if (across - reach > horizon) return;
      const k = clamp(Math.log2(land.n / n), 0, land.levels.length - 1) | 0, m = land.n >> k, h = Math.max(0, land.levels[k][(face * m + Math.min(m - 1, Math.floor((y + 0.5) / n * m))) * m + Math.min(m - 1, Math.floor((x + 0.5) / n * m))] * 0.5);
      const X = c.x * (R + h) - eye.x, Y = c.y * (R + h) - eye.y, Z = c.z * (R + h) - eye.z, d = Math.hypot(X, Y, Z), size = reach * R + Math.min(2500, 0.4 * reach * R), near = Math.max(d - size, Math.min(alt * 0.6, d), 1);
      const texel = texel0 / n, seen = !forward || d <= size || Math.acos(clamp((X * forward.x + Y * forward.y + Z * forward.z) / d, -1, 1)) < cone + Math.asin(size / d);
      if (!seen && level > 4) return;
      out.push({ level, face, x, y, key: keyOf(level, face, x, y), rank: texel / near * (seen ? 1 : 0.02) });
      if (seen && level + 1 < this.levels && near / focal < HANDOVER * texel / 2) for (let q = 0; q < 4; q++) visit(level + 1, face, 2 * x + (q & 1), 2 * y + (q >> 1));
    };
    for (let face = 0; face < 6; face++) visit(0, face, 0, 0);
    // One table cell holds one page: where two would share it the nearer stays.
    out.sort((a, b) => b.rank - a.rank); return out;
  }

  // `eye` from the middle of this world in its own frame
  update(eye, lod, focused, budget = groundView.most) {
    if (!this.device || !this.atlas.open || !eye) return;
    const now = ++this.frame, atlas = this.atlas, stamp = performance.now();
    this.params.z = (stamp - this.born) / 1000; this.params.w = 1;
    if (now % 3 === 1 || !this.last || this.last.distanceToSquared(eye) > (0.02 * Math.max(50, eye.length() - this.R)) ** 2) {
      (this.last ??= eye.clone()).copy(eye); this.wanted = this.select(eye, lod, focused); this.selected = stamp;
      // more than fits: everything a little softer instead of holes
      const share = this.wanted.length / atlas.capacity; this.sharpness = clamp(this.sharpness * (share > 0.86 ? 0.9 : share < 0.6 ? 1.04 : 1), 0.25, 1);
      const cells = new Set(); this.missing = [];
      for (const p of this.wanted) {
        const e = this.entries.get(p.key), cell = this.cellOf(p); if (cells.has(cell)) continue; cells.add(cell);
        if (e) { atlas.slots[e.slot].used = stamp; if (this.table[cell] !== e.tag) { this.table[cell] = e.tag; this.table[cell + 1] = e.born; this.dirty.add(p.level); } } else this.missing.push(p);
      }
    }
    if (this.missing.length) this.make(this.missing.splice(0, Math.min(budget, BATCH, groundView.frameLimit ?? Infinity)), stamp, focused && !lod.startupPriority);
    if (focused) groundView.missing = this.missing.length;
    this.upload();
  }

  // A wider page gathers tributaries from more cells. Save those first,
  // across the whole turn. A page not asked for in several atlas loads
  // gives up its place even to a cheaper one.
  reserve(shelf, p, start) {
    let save = -1, finest = p.level;
    for (let i = 0; i < shelf.capacity; i++) {
      const s = shelf.slots[i]; if (s.owner) continue;
      const copy = s.spare;
      const own = copy?.id === this.copyId;
      if (own && copy.key === p.key) { copy.used = this.made; return { read: i }; }
      if (own && copy.used >= start) continue;
      const priority = own && this.made - copy.used <= 3 * this.atlas.capacity ? copy.level : Infinity;
      if (priority > finest) { save = i; finest = priority; }
    }
    if (save < 0) return null;
    shelf.slots[save].spare = { id: this.copyId, key: p.key, level: p.level, used: this.made };
    return { write: save };
  }

  make(pages, stamp, recycle = true) {
    const { atlas, device } = this, jobs = [], copies = [], start = this.made;
    const shelf = recycle && start >= atlas.capacity ? spareSpace.get(device) : null;
    const encoder = device.createCommandEncoder({ label: 'ground pages' });
    atlas.ints.fill(0);
    for (const p of pages) {
      const slot = atlas.claim(this, p.key, stamp); if (slot < 0) break;
      const born = Math.max(1, Math.round(stamp - this.born)) >>> 0, tag = (1 | slot << 1 | (p.x >> 5) << 13 | (p.y >> 5) << 22) >>> 0;
      // A restored page takes exactly the same slot, budget and fade as
      // a fresh one. Finish all reads before saving this batch's misses.
      const copy = shelf && this.reserve(shelf, p, start);
      if (copy?.read !== undefined) {
        encoder.copyTextureToTexture(tile(shelf.tone.texture, shelf.across, copy.read), tile(atlas.texture, atlas.across, slot), [SLOT, SLOT, 3]);
      } else {
        jobs.push(this.lay(p, slot, jobs.length));
        if (copy) copies.push([slot, copy.write]);
      }
      this.entries.set(p.key, { ...p, slot, born, tag });
      const cell = this.cellOf(p); this.table[cell] = tag; this.table[cell + 1] = born; this.dirty.add(p.level); this.made++;
    }
    if (jobs.length) {
      device.queue.writeBuffer(atlas.pages, 0, atlas.scratch, 0, jobs.length * PAGE_BYTES);
      const pass = encoder.beginComputePass({ label: 'ground pages' });
      jobs.forEach((job, i) => {
        pass.setBindGroup(0, this.group, [i * PAGE_BYTES]);
        for (const name of PASSES) if (job[name]) { pass.setPipeline(atlas.pipelines[name]); pass.dispatchWorkgroups(...job[name]); }
      });
      pass.end();
      for (const [slot, i] of copies) encoder.copyTextureToTexture(tile(atlas.texture, atlas.across, slot), tile(shelf.tone.texture, shelf.across, i), [SLOT, SLOT, 3]);
    }
    device.queue.submit([encoder.finish()]);
  }

  // Pages that are not to be shown but read, `n` of them to a side of a face, which
  // need be no whole number. With no n the mesh samples its own corners.
  // Leave the pass to be sent off by the reader.
  survey(pages, n, read, flow = true) {
    const passes = !n ? NETWORK : flow ? FLOW : SOIL;
    const { atlas, device } = this; atlas.ints.fill(0);
    const jobs = pages.map((p, i) => this.lay(n ? { ...p, n } : p, 0, i));
    device.queue.writeBuffer(atlas.pages, 0, atlas.scratch, 0, jobs.length * PAGE_BYTES);
    const label = n ? 'plant ground survey' : 'terrain mesh survey';
    const encoder = device.createCommandEncoder({ label }), pass = encoder.beginComputePass({ label });
    jobs.forEach((job, i) => {
      pass.setBindGroup(0, this.group, [i * PAGE_BYTES]);
      for (const name of passes) if (job[name]) { pass.setPipeline(atlas.pipelines[name]); pass.dispatchWorkgroups(...job[name]); }
      read(pass, i);
    });
    pass.end(); return encoder;
  }

  // Everything one page needs to know, and how much work each pass has. With `told`
  // it shows nothing finer than that, at points and not over the width of a texel:
  // so the corners of a mesh are taken (ground-tiles.js). None if that is so much
  // finer than its texels that the tables have no room for what they gather from.
  lay({ level, face, x, y, n = 2 ** level, told = 0 }, slot, index) {
    const { atlas, land, R } = this, F = atlas.floats, I = atlas.ints, o = index * PAGE_BYTES / 4, size = PAGE * n, step = HALF_PI / size, s = (x + 0.5) / n, t = (y + 0.5) / n;
    const T = Math.tan((s - 0.5) * HALF_PI), U = Math.tan((t - 0.5) * HALF_PI), L = Math.sqrt(1 + T * T + U * U), [a, b, c] = axes[face], metres = HALF_PI * R / size, see = told || 0.4 * R / metres;
    for (let k = 0; k < 3; k++) { F[o + k] = (c[k] + T * a[k] + U * b[k]) / L; F[o + 4 + k] = a[k]; F[o + 8 + k] = b[k]; F[o + 12 + k] = c[k]; }
    F[o + 3] = L; F[o + 7] = T; F[o + 11] = U; F[o + 15] = told ? 0 : metres;
    // The cells that a texel may gather from, of the finest valleys it shows, and
    // the cells of the coarser ones that those in turn spring from.
    const wide = 0.30 * land.n, tier = see > wide * FINER * FINER * LATE ? 1 : see > wide * FINER * LATE ? 0 : see > wide ? -1 : -2, listed = see > 4 * wide, stray = 340 / (HALF_PI * R), grid = [null, null, null];
    const lo = (v, m) => Math.floor(((v * PAGE - RIM - 1) / size - stray) * m) - 2, hi = (v, m) => Math.floor((((v + 1) * PAGE + RIM + 1) / size + stray) * m) + 3;
    // (and by the sea those whose water is carried to it from a mouth miles off)
    const off = !told && metres < 1500 ? Math.min(9, Math.ceil(1.6 * JET / (HALF_PI * R / land.n)) + 1) : 0;
    for (let k = tier; k >= -1; k--) {
      const m = land.n * FINER ** (k + 1), finer = grid[k + 2], wider = k < 0 ? off : 0, span = (v, q) => { let a = lo(v, m) - wider, b = hi(v, m) + wider; if (finer) { a = Math.min(a, Math.floor((finer[q] - 2) / FINER) - 2); b = Math.max(b, Math.floor((finer[q] + finer[q + 2] + 1) / FINER) + 3); } return [a, Math.min(MOST, b - a)]; };
      const [a, w] = span(x, 0), [b, h] = span(y, 1); grid[k + 1] = [a, b, w, h];
    }
    I[o + 16] = face; I[o + 17] = Math.max(-1, tier); I[o + 18] = x * PAGE; I[o + 19] = y * PAGE; F[o + 20] = size; F[o + 21] = see; F[o + 22] = -(PAGE / 2 - 0.5) * step;
    I[o + 24] = slot % atlas.across * SLOT; I[o + 25] = Math.floor(slot / atlas.across) * SLOT; I[o + 26] = listed ? 1 : 0;
    grid.forEach((g, k) => g?.forEach((v, q) => { I[o + 28 + 4 * k + q] = v; }));
    // Lattices of gullies: whole cells and the rest kept apart, so that nothing
    // is lost however far round the world the page lies; and so for the joints.
    let points = 0;
    for (let k = 0; k < GULLIES; k++) {
      const g = land.gullies[k], q = o + 40 + k * 4, w = q + GULLIES * 4, e = w + GULLIES * 4, per = g.cells / size, i = (x * PAGE + 0.5) * per, j = (y * PAGE + 0.5) * per;
      F[q] = g.cells; F[q + 1] = Math.floor(i); F[q + 2] = i - Math.floor(i); F[q + 3] = per; F[w] = g.f; F[w + 1] = Math.floor(j); F[w + 2] = j - Math.floor(j); F[w + 3] = per;
      // the points its texels gather from, if any of it shows at this level
      const first = (v) => Math.round(v - (RIM + 1) * per) - 2, last = (v) => Math.round(v + (PAGE + RIM) * per) + 2, i0 = first(i), j0 = first(j), row = last(i) - i0 + 1, shown = tier >= 0 && see > g.f;
      I[e] = points; I[e + 1] = row; I[e + 2] = i0; I[e + 3] = j0; if (shown) points += row * (last(j) - j0 + 1);
    }
    JOINTS.forEach((length, i) => AXES.forEach((family, k) => {
      const at = (c[0] + T * a[0] + U * b[0]) / L * family[0] + (c[1] + T * a[1] + U * b[1]) / L * family[1] + (c[2] + T * a[2] + U * b[2]) / L * family[2], t = at * R / length, q = o + 40 + 12 * GULLIES + 4 * i + k;
      F[q] = t - Math.floor(t); I[q + 4 * JOINTS.length] = Math.floor(t);
    }));
    // (how far off the volcano is, told from here: a place on the unit sphere is good to a third of a metre only)
    const h = land.hill, e = o + 40 + 12 * GULLIES + 8 * JOINTS.length, near = h && [h.x, h.y, h.z].map((v, k) => (c[k] + T * a[k] + U * b[k]) / L - v); F[e + 3] = near && Math.hypot(...near) < FOOT / R + step * PAGE ? 1 : 0; if (near) F.set(near, e);
    I[o + 23] = points; if (told && (points > MARKS || grid.some((g) => g && Math.max(g[2], g[3]) >= MOST))) return null;
    if (points > MARKS) throw Error('ground points ' + points);
    const lines = (count) => [Math.ceil(count / 64)], square = (count) => [Math.ceil(count / 8), Math.ceil(count / 8)];
    const nodes = (k) => tier >= k && lines((grid[k + 1][2] + 2) * (grid[k + 1][3] + 2)), cells = (k) => tier >= k && lines(grid[k + 1][2] * grid[k + 1][3]);
    return { rivers: cells(-1), springs: nodes(0), tributaries: cells(0), confluences: step * R < 12 && cells(0), heads: nodes(1), ravines: cells(1), points: points > 0 && lines(points), gather: listed && [Math.ceil(TILES / 4), Math.ceil(TILES / 4)], lands: square(FIELD), mouths: step * R < 1500 && [1], plumes: step * R < 1500 && square(FIELD), finish: square(SLOT) };
  }

  upload() {
    const row = 6 * RING * 2;
    for (const level of this.dirty) this.device.queue.writeTexture({ texture: this.tableTexture, origin: [0, level * RING] }, this.table, { offset: level * RING * row * 4, bytesPerRow: row * 4 }, [6 * RING, RING]);
    this.dirty.clear();
  }

  dispose() {
    for (const e of this.entries.values()) { const s = this.atlas.slots[e.slot]; if (s.owner === this) { s.owner = null; s.key = -1; s.used = -1; } }
    this.entries.clear(); for (const t of this.textures ?? []) t.destroy(); for (const b of this.buffers ?? []) b.destroy(); this.tableTexture?.destroy(); this.device = null; this.params.set(0, 0, 0, 0);
  }
}
