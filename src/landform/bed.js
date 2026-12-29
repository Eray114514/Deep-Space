// Things strewn over a globe on a welded lattice, a few to a cell, and found
// again from any point they touch. All that reaches into a block, a part of a
// cell, is kept as one short list, which neighbouring samples share.
import { cellIndex, hash3, position } from './lattice.js';

const QUARTER = Math.PI / 2, SLOTS = 64, _c = {}, _p = {}, _n = {};    // (a thing being made may ask what lies near it, so each kind of search has a place of its own)
export const REACH = 0.70;                        // cells a thing may reach and still be found in the ring round its own

export class Bed {
  // `make(data, w, p, h, h2, h3)` writes the record of a thing at p from data[w]
  // on and returns how far it reaches in radians, or 0 if there is none. The
  // low half of h and the high half of h3 are spent on the position. `touches(
  // data, w, c, far)` may turn down one that misses the disc round c after all. Many
  // thin things want more blocks to a cell edge (`split`).
  constructor({ n, per, stride, most, salt, make, touches = null, split = 2 }) {
    this.n = n; this.per = per; this.stride = stride; this.most = most; this.salt = salt; this.make = make; this.touches = touches; this.split = split;
    this.cell = QUARTER / n; this.from = 0; this.count = 0;
    this.keys = new Float64Array(SLOTS).fill(-1); this.counts = new Uint8Array(SLOTS); this.data = null;
  }

  // Leaves `count` records in `data` from `from` on.
  find(at) {
    const N = this.n * this.split, I = Math.min(N - 1, Math.max(0, Math.floor(at.s * N))), J = Math.min(N - 1, Math.max(0, Math.floor(at.t * N)));
    const key = (at.f * N + J) * N + I, slot = (I + J * 17 + at.f * 131) & (SLOTS - 1);
    if (this.keys[slot] !== key) { this.keys[slot] = key; this.load(slot, at.f, I, J); }
    this.from = slot * this.most * this.stride; this.count = this.counts[slot];
  }

  load(slot, f, I, J) {
    // Orbit sees only the coarsest beds. Keep the finer tables unallocated
    // until a sample actually visits their scale.
    this.data ??= new Float64Array(SLOTS * this.most * this.stride);
    const { n, per, stride, most, salt, data, split } = this, i = Math.floor(I / split), j = Math.floor(J / split), c = position(f, (I + 0.5) / (n * split), (J + 0.5) / (n * split), _c);
    const half = 0.72 * this.cell / split, widest = (REACH * this.cell + half) ** 2; let m = 0, w = slot * most * stride;
    for (let y = j - 1; y <= j + 1; y++) for (let x = i - 1; x <= i + 1; x++) {
      const cell = cellIndex(n, f, x, y); if (cell < 0) continue;
      const g = Math.floor(cell / (n * n)), rest = cell - g * n * n, b = Math.floor(rest / n), a = rest - b * n;
      for (let q = 0; q < per && m < most; q++) {
        const h = hash3(cell, n * 8 + q, salt), h2 = hash3(cell, h, salt + 31 + q), h3 = hash3(h2, cell, salt - 17);
        position(g, (a + (h & 65535) / 65536) / n, (b + (h3 >>> 16) / 65536) / n, _p);
        const dx = _p.x - c.x, dy = _p.y - c.y, dz = _p.z - c.z, d2 = dx * dx + dy * dy + dz * dz; if (d2 >= widest) continue;
        const reach = this.make(data, w, _p, h, h2, h3); if (!(reach > 0)) continue;
        if (d2 < (reach + half) ** 2 && (!this.touches || this.touches(data, w, c, half))) { w += stride; m++; }
      }
    }
    this.counts[slot] = m;
  }
}

// The same for a list of things too large for any lattice: which of them come
// near each block of a grid of n cells to a cube edge.
export class Nearby {
  constructor({ n, count, touches }) {
    this.n = n; this.total = count; this.touches = touches; this.from = 0; this.count = 0;
    this.keys = new Float64Array(SLOTS).fill(-1); this.counts = new Uint16Array(SLOTS); this.list = new Uint16Array(SLOTS * count);
  }

  // Leaves `count` positions of things in `list` from `from` on.
  find(at) {
    const N = this.n, I = Math.min(N - 1, Math.max(0, Math.floor(at.s * N))), J = Math.min(N - 1, Math.max(0, Math.floor(at.t * N)));
    const key = (at.f * N + J) * N + I, slot = (I + J * 17 + at.f * 131) & (SLOTS - 1), from = slot * this.total;
    if (this.keys[slot] !== key) {
      const c = position(at.f, (I + 0.5) / N, (J + 0.5) / N, _n); let m = 0; this.keys[slot] = key;
      for (let i = 0; i < this.total; i++) if (this.touches(i, c, 0.84 * QUARTER / N)) this.list[from + m++] = i;
      this.counts[slot] = m;
    }
    this.from = from; this.count = this.counts[slot];
  }
}

// Writes a tangent frame at p, turned by `turn` of a circle: along from
// data[w], across from data[w + 3].
export function turned(data, w, p, turn) {
  const flat = Math.abs(p.y) < 0.8; let ax = flat ? p.z : 0, ay = flat ? 0 : -p.z, az = flat ? -p.x : p.y; const q = 1 / Math.sqrt(ax * ax + ay * ay + az * az); ax *= q; ay *= q; az *= q;
  const bx = p.y * az - p.z * ay, by = p.z * ax - p.x * az, bz = p.x * ay - p.y * ax, c = Math.cos(turn * Math.PI * 2), s = Math.sin(turn * Math.PI * 2);
  data[w] = ax * c + bx * s; data[w + 1] = ay * c + by * s; data[w + 2] = az * c + bz * s;
  data[w + 3] = bx * c - ax * s; data[w + 4] = by * c - ay * s; data[w + 5] = bz * c - az * s;
}
