// The ground of a world without rivers, to the pixel. Its mesh stops at a few
// pixels to a cell and would show every ridge as a facet; the slopes, the make
// of the ground and the horizon round each point come from square pages that
// threads work out (src/landform/bare-page.js), as fine as the pixels that show
// them. Found by way of a table like the pages of river worlds (ground-pages.js).
import { ClampToEdgeWrapping, LinearFilter, LinearMipmapLinearFilter, Vector4 } from 'three';
import { FACES, LAYERS, PAGE, SLOT } from '../../landform/bare-page.js';
import { locate, position } from '../../landform/lattice.js';
import { RING } from './bare-lookup-wgsl.js';
import { groundView } from './ground-pages.js';

const HALF_PI = Math.PI / 2, HANDOVER = 2 ** 0.3, FINEST = 1.4;       // metres to a texel, at most
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const keyOf = (level, face, x, y) => (((level * 6 + face) * 65536) + y) * 65536 + x;

// Pages of every such world, the one unseen for longest giving way to the next.
class BareAtlas {
  constructor(device, across) {
    this.device = device; this.across = across; this.capacity = across * across; const size = across * SLOT, usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST;
    const map = (texture) => ({ isCloudVolume: true, texture, magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping, wrapR: ClampToEdgeWrapping, anisotropy: 4 });
    this.slope = map(device.createTexture({ label: 'bare slopes', size: [size, size], format: 'rg16float', usage }));
    this.tone = map(device.createTexture({ label: 'bare tones', size: [size, size, LAYERS], format: 'rgba8unorm', usage }));
    this.slots = Array.from({ length: this.capacity }, () => ({ owner: null, key: -1, used: -1 }));
  }

  // The slot unseen for longest, or -1 when every page is wanted.
  claim(owner, key, now) {
    let best = -1, oldest = Infinity;
    for (let i = 0; i < this.capacity; i++) { const s = this.slots[i]; if (s.used < oldest && (!s.owner || s.used < s.owner.selected)) { oldest = s.used; best = i; if (oldest < 0) break; } }
    if (best < 0) return -1;
    const s = this.slots[best]; s.owner?.forget(s.key); s.owner = owner; s.key = key; s.used = now; return best;
  }

  // How many are left for one world beside what the others show.
  roomFor(owner) { let n = 0; for (const s of this.slots) if (!s.owner || s.owner === owner || s.used < s.owner.selected) n++; return n; }

  write(slot, { slope, tone }) {
    const origin = [slot % this.across * SLOT, Math.floor(slot / this.across) * SLOT, 0], layout = { bytesPerRow: SLOT * 4, rowsPerImage: SLOT }, { queue } = this.device;
    queue.writeTexture({ texture: this.slope.texture, origin }, slope, layout, [SLOT, SLOT, 1]);
    queue.writeTexture({ texture: this.tone.texture, origin }, tone, layout, [SLOT, SLOT, LAYERS]);
  }
}

const atlases = new WeakMap();
export function bareAtlas(device, across = groundView.bareAcross ?? 18) {
  let atlas = atlases.get(device); if (!atlas) atlases.set(device, atlas = new BareAtlas(device, across));
  return atlas;
}

// The threads, shared by all worlds and started when the first page is wanted.
const bakers = {
  threads: [], jobs: new Map(), next: 1,
  get most() { return clamp((globalThis.navigator?.hardwareConcurrency ?? 4) - 3, 1, 5); },
  // Whether a job can start now; `ahead` jobs may wait on each thread.
  free(ahead) { return typeof Worker !== 'undefined' && (this.threads.length < this.most || this.threads.some((t) => t.busy < ahead)); },
  run(message, done) {
    let thread = this.threads.find((t) => !t.busy);
    if (!thread && this.threads.length < this.most) {
      const worker = new Worker(new URL('../../landform/bare-worker.js', import.meta.url), { type: 'module' }); thread = { worker, busy: 0 }; this.threads.push(thread);
      worker.onmessage = ({ data }) => { const job = this.jobs.get(data.id); this.jobs.delete(data.id); job.thread.busy--; job.done(data); };
      worker.onerror = (event) => {
        event.preventDefault?.(); console.error('bare ground:', event.message); this.threads.splice(this.threads.indexOf(thread), 1); worker.terminate();
        for (const [id, job] of this.jobs) if (job.thread === thread) { this.jobs.delete(id); job.done(null); }
      };
    }
    thread ??= this.threads.reduce((a, b) => b.busy < a.busy ? b : a);
    const id = this.next++; thread.busy++; this.jobs.set(id, { thread, done }); thread.worker.postMessage({ id, ...message });
  },
};

export class BarePages {
  constructor(planet) {
    this.spec = planet.bare.spec; this.R = planet.R;
    this.levels = 1 + Math.ceil(Math.log2(HALF_PI * this.R / (PAGE * FINEST)));
    this.entries = new Map(); this.making = new Set(); this.missing = []; this.arrived = []; this.selected = 0; this.frame = 0; this.sharpness = 1; this.made = 0;
    this.born = performance.now(); this.params = new Vector4(0, 0, 0, 0); this.eye = new Vector4(-1, 0, 0, 0); this.eyeCell = new Vector4(); this.lost = false;
    this.table = new Uint32Array(6 * RING * this.levels * RING * 2); this.dirty = new Set();
  }

  // Pages the last look asked for that are not there yet.
  get pending() { return this.missing.length + this.making.size; }

  attach(device) {
    if (this.device) return;
    this.device = device; this.atlas = bareAtlas(device);
    this.tableTexture = device.createTexture({ label: 'bare page table', size: [6 * RING, this.levels * RING], format: 'rg32uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.tableMap = { isCloudVolume: true, texture: this.tableTexture };
    for (let l = 0; l < this.levels; l++) this.dirty.add(l);
    this.params.set(this.levels, this.R, 0, 0);
  }

  // An evicted page leaves the table before its texels are written over.
  forget(key) {
    const e = this.entries.get(key); if (!e) return; this.entries.delete(key);
    const at = this.cellOf(e); if (this.table[at + 1] === e.born && this.table[at] === e.tag) { this.table[at] = 0; this.dirty.add(e.level); }
  }

  cellOf({ level, face, x, y }) { return ((level * RING + (y & RING - 1)) * 6 * RING + face * RING + (x & RING - 1)) * 2; }

  // Pages asked for that are not on the card yet.
  get waiting() { return this.missing.length + this.making.size + this.arrived.length; }

  // Pages the eye needs, coarse ones first.
  select(eye, lod, focused) {
    const { R } = this, out = [], r = eye.length(), up = [eye.x / r, eye.y / r, eye.z / r], alt = Math.max(1.5, r - R);
    // close over the ground there is far more of it in sight than from orbit
    const close = 1 - clamp((alt / R - 0.01) / 0.2, 0, 1), focal = (groundView.focal || lod.focalPx || 1100) * this.sharpness * (1 - 0.42 * close);
    const horizon = Math.acos(Math.min(1, R / Math.max(R, r))) + Math.acos(R / (R + 5000)), forward = focused && lod.viewCone > 0 ? lod.viewForward : null, cone = forward ? Math.acos(clamp(lod.viewCone, -1, 1)) + 0.1 : 0, texel0 = HALF_PI * R / PAGE, c = {};
    const visit = (level, face, x, y, h) => {
      const n = 2 ** level; position(face, (x + 0.5) / n, (y + 0.5) / n, c);
      const reach = 0.75 * HALF_PI / n, across = Math.acos(clamp(c.x * up[0] + c.y * up[1] + c.z * up[2], -1, 1)); if (across - reach > horizon) return;
      const key = keyOf(level, face, x, y); h = this.entries.get(key)?.mean ?? h;
      const X = c.x * (R + h) - eye.x, Y = c.y * (R + h) - eye.y, Z = c.z * (R + h) - eye.z, d = Math.hypot(X, Y, Z), size = reach * R + Math.min(1500, 0.3 * reach * R), near = Math.max(d - size, Math.min(alt, d), 1.5), texel = texel0 / n;
      const seen = !forward || d <= size || Math.acos(clamp((X * forward.x + Y * forward.y + Z * forward.z) / d, -1, 1)) < cone + Math.asin(size / d); if (!seen && level > 3) return;
      out.push({ level, face, x, y, key, rank: texel / near * (seen ? 1 : 0.02) });
      if (seen && level + 1 < this.levels && near / focal < HANDOVER * texel / 2) for (let q = 0; q < 4; q++) visit(level + 1, face, 2 * x + (q & 1), 2 * y + (q >> 1), h);
    };
    for (let face = 0; face < 6; face++) visit(0, face, 0, 0, 0);
    // one table cell holds one page: where two would share it the nearer stays
    out.sort((a, b) => b.rank - a.rank); return out;
  }

  // `eye` from the middle of this world in its own frame.
  update(eye, lod, focused, budget = 8) {
    if (!this.device || !eye || this.lost) return;
    const now = ++this.frame, atlas = this.atlas, stamp = performance.now(), r = eye.length(), focal = groundView.focal || lod.focalPx || 1100;
    this.params.z = (stamp - this.born) / 1000; this.params.w = 1; this.look(eye);
    // threads often finish together: laid all at once their pages would hold up the frame
    while (this.arrived.length && performance.now() - stamp < 2) { const [p, made] = this.arrived.shift(); this.making.delete(p.key); if (made) this.lay(p, made); }
    if (this.R / r * focal < 5) { this.missing.length = 0; this.selected = stamp; return; }     // a dot needs none
    if (now % 4 === 1 || !this.last || this.last.distanceToSquared(eye) > (0.02 * Math.max(40, r - this.R)) ** 2) {
      (this.last ??= eye.clone()).copy(eye); const wanted = this.select(eye, lod, focused); this.selected = stamp;
      // more than fits: everything a little softer instead of holes
      const share = wanted.length / atlas.roomFor(this); this.sharpness = clamp(this.sharpness * (share > 0.86 ? 0.9 : share < 0.6 ? 1.04 : 1), 0.2, 1);
      const cells = new Set(); this.missing.length = 0;
      for (const p of wanted) {
        const e = this.entries.get(p.key), cell = this.cellOf(p); if (cells.has(cell)) continue; cells.add(cell);
        if (e) { atlas.slots[e.slot].used = stamp; if (this.table[cell] !== e.tag) { this.table[cell] = e.tag; this.table[cell + 1] = e.born; this.dirty.add(p.level); } } else this.missing.push(p);
      }
    }
    // a page builds on what its parent knows of the land beyond, so that comes first
    for (let i = 0; i < this.missing.length && bakers.free(budget > 8 ? 3 : 2); i++) {
      const p = this.missing[i]; if (this.making.has(p.key)) { this.missing.splice(i--, 1); continue; }
      const parent = p.level ? this.entries.get(keyOf(p.level - 1, p.face, p.x >> 1, p.y >> 1)) : null; if (p.level && !parent) continue;
      this.missing.splice(i--, 1); this.making.add(p.key);
      bakers.run({ spec: this.spec, page: { level: p.level, face: p.face, x: p.x, y: p.y }, above: parent?.far ?? null }, (made) => this.arrived.push([p, made]));
    }
    this.upload();
  }

  lay(p, made) {
    if (!this.device) return;
    const stamp = performance.now(), slot = this.atlas.claim(this, p.key, stamp); if (slot < 0) { this.sharpness *= 0.92; return; }
    const born = Math.max(1, Math.round(stamp - this.born)) >>> 0, tag = (1 | slot << 1 | (p.x >> 5) << 13 | (p.y >> 5) << 22) >>> 0, cell = this.cellOf(p);
    this.atlas.write(slot, made); this.entries.set(p.key, { ...p, slot, born, tag, far: made.far, mean: made.mean });
    this.table[cell] = tag; this.table[cell + 1] = born; this.dirty.add(p.level); this.made++;
  }

  // Where the eye stands, in texels of the finest level, whole ones and the rest
  // kept apart: a float alone would place the ground underfoot to half a hand.
  look(eye) {
    const at = locate(eye.x, eye.y, eye.z, this.at ??= {}), size = PAGE * 2 ** (this.levels - 1), [a, b, c] = FACES[at.f], s = at.s * size, t = at.t * size, out = eye.x * c[0] + eye.y * c[1] + eye.z * c[2];
    this.eye.set(at.f, (eye.x * a[0] + eye.y * a[1] + eye.z * a[2]) / out, (eye.x * b[0] + eye.y * b[1] + eye.z * b[2]) / out, out);
    this.eyeCell.set(Math.floor(s), Math.floor(t), s - Math.floor(s), t - Math.floor(t));
  }

  upload() {
    const row = 6 * RING * 2;
    for (const level of this.dirty) this.device.queue.writeTexture({ texture: this.tableTexture, origin: [0, level * RING] }, this.table, { offset: level * RING * row * 4, bytesPerRow: row * 4 }, [6 * RING, RING]);
    this.dirty.clear();
  }

  dispose() {
    for (const e of this.entries.values()) { const s = this.atlas.slots[e.slot]; if (s.owner === this) { s.owner = null; s.key = -1; s.used = -1; } }
    this.entries.clear(); this.missing.length = this.arrived.length = 0; this.tableTexture?.destroy(); this.device = null; this.lost = true; this.params.set(0, 0, 0, 0);
  }
}
