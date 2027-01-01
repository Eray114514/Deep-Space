// The ground of a world without rivers, to the pixel. Its mesh stops at a few
// pixels to a cell and would show every ridge as a facet; the slopes, the make
// of the ground and the horizon round each point come from square pages that
// threads work out (src/landform/bare-page.js), as fine as the pixels that show
// them. Found by way of a table like the pages of river worlds (ground-pages.js).
import { ClampToEdgeWrapping, LinearFilter, LinearMipmapLinearFilter, Vector3, Vector4 } from 'three';
import { FACES, LAYERS, PAGE, SLOT } from '../../landform/bare-page.js';
import { learn } from '../../landform/giants.js';
import { locate, position } from '../../landform/lattice.js';
import { RING } from './bare-lookup-wgsl.js';
import { groundView, lendGroundSpace } from './ground-pages.js';

const HALF_PI = Math.PI / 2, FINEST = 1.4;                             // metres to a texel, at most
const KEEN = 0.55, LEAST = -2.6, LEAD = 2.5;                 // levels finer than a texel to a pixel, where there is room for it, and how soft it may get; seconds ahead that pages are made
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const keyOf = (level, face, x, y) => (((level * 6 + face) * 65536) + y) * 65536 + x;

// Pages of every such world, the one unseen for longest giving way to the next.
class BareAtlas {
  constructor(device, across) {
    this.device = device; this.across = across; this.capacity = across * across; const size = across * SLOT, usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST;
    const map = (texture) => ({ isCloudVolume: true, texture, magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping, wrapR: ClampToEdgeWrapping, anisotropy: 4 });
    this.slope = map(device.createTexture({ label: 'bare slopes', size: [size, size], format: 'rg16float', usage }));
    this.tone = map(device.createTexture({ label: 'bare tones', size: [size, size, LAYERS], format: 'rgba8unorm', usage: usage | GPUTextureUsage.COPY_SRC }));
    this.slots = Array.from({ length: this.capacity }, () => ({ owner: null, key: -1, used: -1 }));
    lendGroundSpace(device, this, SLOT, LAYERS);
  }

  // The slot unseen for longest, or -1 when every page is wanted.
  claim(owner, key, now) {
    let best = -1, oldest = Infinity;
    for (let i = 0; i < this.capacity; i++) { const s = this.slots[i]; if (s.used < oldest && (!s.owner || s.used < s.owner.selected)) { oldest = s.used; best = i; if (oldest < 0) break; } }
    if (best < 0) return -1;
    const s = this.slots[best]; s.owner?.forget(s.key); s.spare = null; s.owner = owner; s.key = key; s.used = now; return best;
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
      worker.onmessage = ({ data }) => { const job = this.jobs.get(data.id); this.jobs.delete(data.id); job.thread.busy--; learn(data.mounts); job.done(data); };
      worker.onerror = (event) => {
        event.preventDefault?.(); console.error('bare ground:', event.message); this.threads.splice(this.threads.indexOf(thread), 1); worker.terminate();
        for (const [id, job] of this.jobs) if (job.thread === thread) { this.jobs.delete(id); job.done(null); }
      };
    }
    thread ??= this.threads.reduce((a, b) => b.busy < a.busy ? b : a);
    const id = this.next++; thread.busy++; this.jobs.set(id, { thread, done }); thread.worker.postMessage({ id, ...message });
  },
};

// Whether a ball comes into the picture, or so near its edge that a turn of the head would bring it in.
function inSight({ x, y, right, up, forward }, X, Y, Z, size) {
  const z = X * forward.x + Y * forward.y + Z * forward.z; if (z < -size) return false;
  return (Math.abs(X * right.x + Y * right.y + Z * right.z) - z * x) < size * Math.hypot(1, x) && (Math.abs(X * up.x + Y * up.y + Z * up.z) - z * y) < size * Math.hypot(1, y);
}

export class BarePages {
  constructor(planet) {
    this.planet = planet;
    this.spec = planet.bare.spec; this.R = planet.R;
    this.levels = 1 + Math.ceil(Math.log2(HALF_PI * this.R / (PAGE * FINEST)));
    this.entries = new Map(); this.making = new Set(); this.missing = []; this.arrived = []; this.selected = 0; this.frame = 0; this.made = 0;
    // The whole view is drawn at one softness, in levels short of a texel to a pixel. It changes slower than the
    // ground comes nearer, so that nothing once seen is ever lost again on the way down.
    this.keen = -1.5; this.closing = 0; this.moved = { x: 0, y: 0, z: 0 }; this.seenAt = null; this.wait = 400; this.share = 0;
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

  // Pages asked for that are not on the card yet, or one while the picture is still clearing.
  get waiting() { return this.missing.length + this.making.size + this.arrived.length || (this.clearing ? 1 : 0); }

  // The picture's edges about the way the eye looks, a little further out than they are.
  lensOf({ viewForward, viewCone }) {
    const l = this.lens ??= { forward: null, right: new Vector3(), up: new Vector3(), x: 1, y: 1 }, { camera } = groundView; l.forward = viewForward;
    if (camera) { const m = camera.projectionMatrix.elements; l.x = 1.12 / m[0] + 0.05; l.y = 1.12 / m[5] + 0.05; this.planet.worldOffsetToLocal(l.up.set(0, 1, 0).applyQuaternion(camera.quaternion), l.up); }
    else { l.x = l.y = Math.tan(Math.min(1.5, Math.acos(clamp(viewCone, -1, 1)) + 0.1)); l.up.set(viewForward.y, viewForward.z, viewForward.x); }
    l.right.crossVectors(viewForward, l.up).normalize(); l.up.crossVectors(l.right, viewForward); return l;
  }

  // Pages the eye needs, coarse ones first.
  select(eye, lod, focused) {
    const { R } = this, out = [], r = eye.length(), up = [eye.x / r, eye.y / r, eye.z / r], alt = Math.max(1.5, r - R), focal = (groundView.focal || lod.focalPx || 1100) * 2 ** this.keen;
    const horizon = Math.acos(Math.min(1, R / Math.max(R, r))) + Math.acos(R / (R + 5000)), texel0 = HALF_PI * R / PAGE, c = {}, lens = focused && lod.viewCone > 0 ? this.lensOf(lod) : null;
    const visit = (level, face, x, y, h) => {
      const n = 2 ** level, texel = texel0 / n; position(face, (x + 0.5) / n, (y + 0.5) / n, c);
      const reach = 0.72 * HALF_PI / n, across = Math.acos(clamp(c.x * up[0] + c.y * up[1] + c.z * up[2], -1, 1)); if (across - reach > horizon) return;
      const key = keyOf(level, face, x, y); h = this.entries.get(key)?.mean ?? h;
      const X = c.x * (R + h) - eye.x, Y = c.y * (R + h) - eye.y, Z = c.z * (R + h) - eye.z, d = Math.hypot(X, Y, Z), size = reach * R + Math.min(1500, 0.3 * reach * R), near = Math.max(d - size, Math.min(alt, d), 1.5);
      if (level && near / focal >= texel) return;      // (its parent is as fine as this place can show)
      const seen = !lens || d <= size || inSight(lens, X, Y, Z, size); if (!seen && level > 3) return;
      out.push({ level, face, x, y, key, rank: texel / near * (seen ? 1 : 0.02) });
      if (seen && level + 1 < this.levels) for (let q = 0; q < 4; q++) visit(level + 1, face, 2 * x + (q & 1), 2 * y + (q >> 1), h);
    };
    for (let face = 0; face < 6; face++) visit(0, face, 0, 0, 0);
    // one table cell holds one page: where two would share it the nearer stays
    out.sort((a, b) => b.rank - a.rank); return out;
  }

  // How fast the eye comes down, in halvings of its height a second, and how soft the ground may be drawn for it.
  follow(eye, stamp) {
    const was = this.seenAt, dt = was ? (stamp - was.stamp) / 1000 : 0; this.seenAt = { x: eye.x, y: eye.y, z: eye.z, stamp }; if (!(dt > 0)) return;
    const m = this.moved, r = eye.length(), alt = Math.max(1.5, r - this.R), before = Math.max(1.5, Math.hypot(was.x, was.y, was.z) - this.R), fast = Math.hypot(eye.x - was.x, eye.y - was.y, eye.z - was.z);
    if (dt > 0.5 || fast > 0.5 * alt) { m.x = m.y = m.z = this.closing = 0; if (fast > 0.5 * alt) this.keen = Math.min(this.keen, -1.2); return; }     // it was set down somewhere else
    const k = 1 - Math.exp(-dt * 5); for (const q of ['x', 'y', 'z']) m[q] += ((eye[q] - was[q]) / dt - m[q]) * k;
    this.closing += (Math.log2(before / alt) / dt - this.closing) * k;
    // Too many to hold, or more than the threads can make by the time they are wanted: the ground stays as fine as it
    // is while the eye comes nearer. Else it clears by and by.
    const behind = (this.missing.length + this.making.size) * this.wait / bakers.most / 2, tight = this.share > 0.97, late = this.late > 0.03 && behind > 700;
    const rate = tight ? -Math.max(0.2, 0.9 * this.closing) : late ? -clamp(0.9 * this.closing, 0, 1.2) : this.share < 0.90 && !(this.late > 0.03) ? (this.closing > 0.05 ? 0.12 : 0.4) : 0;
    this.keen = clamp(this.keen + clamp(rate, -1.2, 1) * dt, LEAST, KEEN); this.clearing = rate > 0 && this.keen < KEEN;
  }

  // Where the eye will be once pages asked for now have been made.
  ahead(eye, alt) {
    const m = this.moved, speed = Math.hypot(m.x, m.y, m.z); if (speed < 0.02 * alt) return null;
    const far = Math.min(LEAD, 0.4 * alt / speed); return this.next_ = (this.next_ ?? eye.clone()).set(eye.x + m.x * far, eye.y + m.y * far, eye.z + m.z * far);
  }

  // `eye` from the middle of this world in its own frame.
  update(eye, lod, focused, budget = 8) {
    if (!this.device || !eye || this.lost) return;
    const now = ++this.frame, atlas = this.atlas, stamp = performance.now(), r = eye.length(), focal = groundView.focal || lod.focalPx || 1100;
    this.params.z = (stamp - this.born) / 1000; this.follow(eye, stamp);
    // threads often finish together: laid all at once their pages would hold up the frame
    while (this.arrived.length && performance.now() - stamp < 2) { const [p, made] = this.arrived.shift(); this.making.delete(p.key); if (made) this.lay(p, made); }
    if (this.R / r * focal < 5) { this.missing.length = 0; this.selected = stamp; return; }     // a dot needs none
    const alt = Math.max(1.5, r - this.R); this.params.w = 2 ** this.keen;
    if (now % 4 === 1 || !this.last || this.last.distanceToSquared(eye) > (0.02 * Math.max(40, r - this.R)) ** 2) {
      (this.last ??= eye.clone()).copy(eye); const wanted = this.select(eye, lod, focused); this.selected = stamp;
      // and those it will need by the time they could be here
      const ahead = this.ahead(eye, alt), here = wanted.length, known = ahead && new Set(wanted.map((p) => p.key));
      if (ahead) for (const p of this.select(ahead, lod, focused)) if (!known.has(p.key)) wanted.push(p);
      const cells = new Set(); let late = 0; this.missing.length = 0; this.share = wanted.length / atlas.roomFor(this);
      for (let i = 0; i < wanted.length; i++) {
        const p = wanted[i], e = this.entries.get(p.key), cell = this.cellOf(p); if (cells.has(cell)) continue; cells.add(cell);
        if (e) { atlas.slots[e.slot].used = stamp; if (this.table[cell] !== e.tag) { this.table[cell] = e.tag; this.table[cell + 1] = e.born; this.dirty.add(p.level); } }
        else { this.missing.push(p); if (i < here) late++; }
      }
      this.late = late / Math.max(1, here);
    }
    // a page builds on what its parent knows of the land beyond, so that comes first
    for (let i = 0; i < this.missing.length && bakers.free(budget > 8 ? 3 : 2); i++) {
      const p = this.missing[i]; if (this.making.has(p.key) || this.entries.has(p.key)) { this.missing.splice(i--, 1); continue; }     // (it may have come since the last look)
      const parent = p.level ? this.entries.get(keyOf(p.level - 1, p.face, p.x >> 1, p.y >> 1)) : null; if (p.level && !parent) continue;
      this.missing.splice(i--, 1); this.making.add(p.key);
      bakers.run({ spec: this.spec, page: { level: p.level, face: p.face, x: p.x, y: p.y }, above: parent?.far ?? null }, (made) => { this.wait += 0.05 * (performance.now() - stamp - this.wait); this.arrived.push([p, made]); });
    }
    this.upload();
  }

  lay(p, made) {
    if (!this.device || this.entries.has(p.key)) return;
    const stamp = performance.now(), slot = this.atlas.claim(this, p.key, stamp); if (slot < 0) return;
    const born = Math.max(1, Math.round(stamp - this.born)) >>> 0, tag = (1 | slot << 1 | (p.x >> 5) << 13 | (p.y >> 5) << 22) >>> 0, cell = this.cellOf(p);
    this.atlas.write(slot, made); this.entries.set(p.key, { ...p, slot, born, tag, far: made.far, mean: made.mean });
    this.table[cell] = tag; this.table[cell + 1] = born; this.dirty.add(p.level); this.made++;
  }

  // Where the lens stands that draws the ground, which may be metres from whoever is
  // travelling: it is told by the material, for each view (syncFloor in bare-ground-wgsl.js).
  // In texels of the finest level, whole ones and the rest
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
