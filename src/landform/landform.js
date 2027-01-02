// Height and slope at any direction, from the landform map outwards. Valley
// sides rise from the nearest rivers and meet at divides; tributaries are
// then found on those sides, and gullies and rock cut into what is left.
import { makeRng } from '../rng.js';
import { TerrainSimplex } from '../terrain-noise.js';
import { cellIndex, hash3, JITTER, locate, place, STEP_I, STEP_J } from './lattice.js';
import { NARROWEST, snowLineAt, STEEPEST } from './build.js';
import { outcrop, parting, Stripes } from './relief.js';
import { bankHeight, CLIFF, course, descent, DRIFT, EDGE, EDGES, facing, floorOf, inside, LAKES, LOOP, MARSH, MERGE, nearest, pond, profile, RIM, STEPS, TORRENT, UNSWEPT, whitewater, windings } from './channel.js';
import { swampGround } from './swamp.js';
import { fallOf, gorge, RUSH } from './falls.js';
import { COVER, DRIES, FireHill } from './fire-hill.js';

const TAU = Math.PI * 2;
// how far apart joints lie, in metres, and which way their three families face
// The side of a valley in high mountains is hollow: the share of its slope that it has at
// its foot, how much more it gets towards the crest, over how many metres, and over how
// many in a ravine, which would undercut the face above it if it rose more slowly; that
// one ends within so many metres, before a list of reaches loses sight of it.
// PEAKS: by how much one summit stands steeper than the next, which goes by the two
// waves (BANKS) that river banks have already.
export const FACE = [0.60, 0.64, 700, 150, 450], PEAKS = 0.45, BANKS = [0.17, 0.07];
// TOPS: how far apart summits and the notches between them stand along such a crest, the
// greater and the lesser, and how high over the valley below it they come in. All that is so
// high is lifted (by how much is in the options), not the crest alone, which would then stand
// up as a wall a few paces wide; and the long slopes under it stay as even as they are.
export const TOPS = [1400, 480, 900, 1900];
export const highland = (steep) => smooth(0.2, 0.42, steep);
// RIBS: between two gullies in steep country the ground is worn round and lies under snow, over
// so many metres, but at the most over such a part of a turn; where the side itself is steeper
// than this, and all the more than that, it is bare rock and keeps its edge. Then how far the
// gullies have to agree where one is (Stripes.at). With an edge and an end at full height
// every rib that ends on a snow slope would be a pyramid. All this only from such a part of the
// height of the snow line up to such another: below it the ribs are what bears the crags.
export const RIBS = [30, 1.2, 0.65, 1, 0.8, 0.65, 0.9];
const snowedOver = (h, y, line) => smooth(RIBS[5], RIBS[6], h / snowLineAt(y, line));
// how steeply such a side rises at that height, as a share of its slope at large
const rises = (l, o, t, run, base, more) => { if (!more) return 1; const wet = l[o + 17] > 0, part = FACE[wet ? 2 : 3] / (run + FACE[wet ? 2 : 3]), past = wet || run < FACE[4] ? 0 : run / FACE[4] - 1; return base + more * (1 - part * part + past * (3 * past + 2)); };
const hollowed = (run, wet, alpine) => run * (1 + alpine * (FACE[0] - 1 + FACE[1] * (run / (run + FACE[wet ? 2 : 3]) + (wet ? 0 : Math.max(0, run / FACE[4] - 1) ** 2))));
const summit = (steep, bank, most = 0) => steep * (1 + PEAKS * highland(steep) * clamp((bank - 1) / (BANKS[0] + BANKS[1]) + most, -1, 1));
export const JOINTS = [210, 84, 34, 14, 6], PARTED = [0.3, 0.6, 1, 1, 1], AXES = [[0.8138, 0.4698, 0.3420], [-0.5438, 0.8232, 0.1632], [-0.2049, -0.3188, 0.9254]];
// the four weights of a cubic B-spline between two nodes
const spline = (k, t) => k === 0 ? (1 - t) ** 3 / 6 : k === 1 ? (3 * t * t * t - 6 * t * t + 4) / 6 : k === 2 ? (-3 * t * t * t + 3 * t * t + 3 * t + 1) / 6 : t * t * t / 6;
const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const admit = (f, max) => { if (max <= f) return 0; if (max >= 2 * f) return 1; const t = Math.log2(max / f); return t * t * (3 - 2 * t); };
const ease = (t) => t >= 1 ? 1 : 1 - (1 - t) * (1 - t), round = (t, q) => t >= q ? t - q * 0.5 : t * t / (2 * q);

// Reaches near a block of ground are kept as lists: position, run, one over
// its square, bed and drop, width and widening, fall and its change, width of
// the water and its change, how much steeper than usual its sides stand,
// again with the change, whether another reach goes on from its end, how far
// off its direction the river itself runs at either end, a random number, and
// for the lake at either end half its width and how high it stands: or, below zero,
// half the width of the marsh, and how wide the floor would be without it.
const STRIDE = 29, MOST = 175, SPLIT = 4, SLOTS = 1024, CELLS = 256, LOCAL = 75;
// How far above the lowest reach another still blends in, in units of the
// ridge's rounding.
const CUT = 7, LAST = Math.exp(-CUT);
// How deep a reach may lie. Further out the sea floor is its own surface, and
// must not drag down the land that stands beside it.
export const SHOAL = -24;
// Rivers and divides alike stray from their straight courses, over these
// lengths and by so many metres.
export const WANDER = [[1300, 110], [430, 34]];
// Where the land hardly rises beside it a brook winds far out of its narrow
// floor: as many metres as cost it one of height. ASIDE is how far to look.
export const strays = (steep) => Math.min(150, 0.9 / (steep + 0.002)), WINDS = 1.2, ASIDE = 1.5;
// Everywhere within so many metres of a river it is told how far off that is
export const TOLD = 200;
// Low land by the sea is sand, but for what its rivers keep green, which goes
// by how far off they are. A brook keeps hardly any: lower than this it counts
// as so many times further off, a few metres from its edge.
export const SANDS = [6, 14, 24];
const apart = (edge, half, low) => edge > 8 ? 8 + (edge - 8) * (1 + SANDS[2] * low * (1 - smooth(1.5, 6, half))) : edge;
// The most that DRIFT may carry one off, as a share of the ground it has
export const GIVE = 1.3 * DRIFT.reduce((s, d) => s + d[1], 0);
// Slopes run out into a wide valley more gradually than into a gorge.
const apron = (w) => 0.4 * Math.min(w, 600);
// Half the width of the water in a valley whose floor is half this wide, and
// half that of a brook in a side valley
export const waterWidth = (w) => { const more = Math.max(0, w - 50); return 1.5 + 0.13 * more / (1 + more / 9000); }, BROOK = 1.3;
// Tributaries: grid cells per cell of the map. Ravines: as many again to a
// cell of theirs, on the sides the tributaries leave.
export const FINER = 4, TIERS = 2;
// How far it may run to the river below, in cells of its own: any further and
// the lists of places it passes would not all hold it. The floor of a great
// river is wide, and a brook comes to an end on it long before the middle.
export const RUNS = 1.5;
// Which of them are near enough to be known from both sides of every line of
// their grid: from here on, in cells of their own, one that lies well above
// the lowest counts for less, and in the end for nothing.
export const WANES = [0.72, 1.1];
// How deep a river may lie in ground it has not made itself, and how high
// above it, before it is no river any more
export const GONE = [9, 15, 25, 40];
// Where a river lies over the floor of its valley it comes down to that; but not in the gorge
// below a fall, so many metres deep, or its pool would hang aslant between the walls
export const GORGED = [4, 14];
// A small one comes down to a great one at its mouth: so steeply at the most
export const MOUTH = 0.07;
// Two that meet wind about the lines they are laid along: a brook that ends in
// another is good for so many metres past the place where the two lines cross,
// and for SEEKS if the other one lies further on
export const PAST = 40, SEEKS = 520;
// There its bed comes up by so many metres
export const RISES = 8;
// and to one that is so many metres off it makes no difference that it ended
export const PASSED = [20, 60];
// Where the sea comes in over a river, over so many metres of the way down its
// surface gives way to its bed, and that to the floor of the bay
export const DROWNS = [-0.15, 0.35, 0.6, 3.5];
// A brook never ends in a lake: in the place of one stands DRY for a piece that has
// no water any more, and for its last one with any which river that ends in
// (`confluences`).
export const DRY = 9;
const brook = (a, o) => a[o + 9] === 0 && a[o + 10] === 0, dry = (a, o) => a[o + 26] === DRY && brook(a, o), meets = (a, o) => Math.abs(a[o + 28]) >= 2 && brook(a, o) ? a[o + 28] : 0;
// A piece of a valley bends as it goes, to set out at either end the way the next
// one does: so far to the left of the straight line it runs once it has come so
// far, both as shares of its length.
const bow = (a, o, t) => { const u = 1 - t; return t * u * (a[o + 22] * u - a[o + 23] * t); };
// Where on it a place comes nearest, which lies at (x, y, z) from its start and
// with (X, Y, Z) for up, and how it lies to that: into `_by`. It is one step from
// the foot on the straight line, and a shorter one the further off the place is,
// for from there each of its bends is nearer from two sides.
const _by = { t: 0, x: 0, y: 0, z: 0 };
function beside(a, o, x, y, z, X, Y, Z) {
  const ex = a[o + 3], ey = a[o + 4], ez = a[o + 5], l2 = a[o + 6], k0 = a[o + 22], k1 = a[o + 23], s = (x * ex + y * ey + z * ez) * l2; let t = s < 0 ? 0 : s > 1 ? 1 : s;
  if (k0 || k1) {
    const lx = Y * ez - Z * ey, ly = Z * ex - X * ez, lz = X * ey - Y * ex, u = 1 - t, turn = k0 * u * (1 - 3 * t) - k1 * t * (2 - 3 * t), off = (x * lx + y * ly + z * lz) * l2 - t * u * (k0 * u - k1 * t), far = 11 * off * off;
    t = clamp(t + (s - t + off * turn) / ((1 + turn * turn) * (1 + far * far))); const left = bow(a, o, t); x -= lx * left; y -= ly * left; z -= lz * left;
  }
  _by.t = t; _by.x = x - ex * t; _by.y = y - ey * t; _by.z = z - ez * t; return _by;
}
const NODES = 8192, NODE = 16;
// Within so many nodes of the map from the sea low ground may be a shore, and
// no more from so many on. So steeply the shore rises that decides what the sea
// keeps bare: further from the water ground counts as high as that would be. What
// counts for higher than this is out of its reach.
// The sea has levelled the ground from this far under it to this high over it (all but so
// much): swells left there would be a fringe of islets and pools on every low coast.
export const WASHED = [1.5, 7, 0.12];
export const COAST = [1.2, 2.4], STRAND = 0.04, ASHORE = 16, PACE = 160;
// A valley shows once a grid has this much more than two points to it
export const LATE = 1.69;
// A sample looks up a 5 by 5 neighbourhood. Keep a wider square on each
// face so a lookup spanning two edges cannot evict its own river segments.
const PIECE = 3 * STRIDE, HELD = 6 * 256;
// Lists of all blocks share one ring, the oldest giving way to the newest.
// Their reaches are measured from the middle of the block, which leaves
// single precision fine enough and a thread's copy small.
const RING = 24576;
const table = () => ({ keys: new Float64Array(SLOTS).fill(-1), once: new Float64Array(SLOTS).fill(-1), counts: new Uint8Array(SLOTS), start: new Float64Array(SLOTS), head: 0, reaches: null, centre: new Float64Array(SLOTS * 3), corner: new Float32Array(SLOTS * 4), wet: new Float32Array(SLOTS * 4) });
const holds = (list, slot, key) => list.keys[slot] === key && list.head - list.start[slot] <= RING;
// Where brooks end is of no account to a grid coarser than so many metres
// (GroundPages.lay). Lists made without knowing it are kept apart from the rest, half
// a key and half a table further on: what a place is like must not hang on
// whether someone has looked at it more closely before.
const MEETS = 12;

export const DEFAULTS = { first: 0.62, strength: 0.034, sag: 0.16, climb: 0.75, headwall: 0.26, calm: 0.8, spare: 0.35, tops: 130, side: 1.35, cut: 1.35, cliff: 0, dig: 0.05, joints: 0.8, straight: 1, octaves: 6, onset: 2.6, onset2: 1.6, branch: 0.8, assume: 0.55, ridge: 0.1, crease: 0.2, detail: 1.3, gain: 0.4, rockLo: 0.46, rockHi: 0.80, beds: 0.30, warp: 1, ground: 1, crags: 1, comb: 0.55, chips: 1 };

export class Landform {
  constructor(map, options = {}) {
    const n = this.n = map.n, o = this.options = { ...DEFAULTS, ...options };
    this.map = map; this.R = map.R; this.salt = map.salt; this.snow = map.snow ?? 3700; this.bed = map.bed; this.steep = map.steep; this.flow = map.flow; this.width = map.width;
    this.cell = Math.PI / 2 * this.R / n;
    this.slopes = Float64Array.from({ length: 256 }, (_, i) => STEEPEST * (i / 255) ** 2); this.widths = Float64Array.from({ length: 256 }, (_, i) => this.cell * Math.exp(Math.log(NARROWEST) * (1 - i / 255)));
    this.main = table(); this.shift = Math.log2(n * FINER); this.tiers = [];
    for (let k = 0, m = n; k < TIERS; k++) {
      m *= FINER; this.tiers.push({ n: m, cell: Math.PI / 2 * this.R / m, shift: Math.log2(m), near: table(), nodes: null, grid: new Float64Array(49 * NODE), at: {}, r: {}, v: {},
        keys: new Float64Array(CELLS).fill(-1), counts: new Uint8Array(CELLS), reaches: null });
    }
    this.reachKeys = new Int32Array(HELD).fill(-1); this._reaches = null;
    this._levels = map.averages ?? null;
    this.gullies = [];
    for (let k = 0, length = o.first * this.tiers[TIERS - 1].cell; k < o.octaves; k++, length *= 0.5) this.gullies.push(new Stripes(this.R, length, 0.72, this.salt + 7919 * (k + 1)));
    this.noise = new TerrainSimplex(makeRng('landform:' + this.salt)); this.hill = map.hill ? new FireHill(map.hill, this.R, this.noise) : null;
    this.here = {}; this.at = {}; this.at3 = {}; this.r = {}; this.t = {}; this.u = {};
  }

  // Surface workers only sample fine relief. Orbital workers often never
  // visit a river. Allocate each kind of storage on its first query.
  get levels() {
    if (this._levels) return this._levels;
    const share = typeof SharedArrayBuffer !== 'undefined' && this.bed.buffer instanceof SharedArrayBuffer;
    const Storage = share ? SharedArrayBuffer : ArrayBuffer;
    const levels = [this.meanHeights(Storage)];
    for (let m = this.n; m > 16; m >>= 1) levels.push(this.halve(levels[levels.length - 1], m, Storage));
    // Publish only the finished pyramid. Earlier snapshots can still
    // build their own, and the world cache need not retain these levels.
    if (share) this.map = { ...this.map, averages: levels };
    return this._levels = levels;
  }

  get reachData() {
    return this._reaches ??= new Float64Array(HELD * PIECE);
  }

  spot(index, n, salt, out) {
    const f = Math.floor(index / (n * n)), rest = index - f * n * n, j = Math.floor(rest / n), i = rest - j * n, h = hash3(index, n, salt);
    return place(f, (i + 0.5 + ((h & 65535) / 65536 - 0.5) * 2 * JITTER) / n, (j + 0.5 + ((h >>> 16) / 65536 - 0.5) * 2 * JITTER) / n, out);
  }

  receiver(index) {
    const c = this.flow[index] & 15; if (c > 7) return index;
    const n = this.n, f = Math.floor(index / (n * n)), rest = index - f * n * n, j = Math.floor(rest / n), i = rest - j * n;
    const r = cellIndex(n, f, i + STEP_I[c], j + STEP_J[c]); return r < 0 ? index : r;
  }

  meanHeights(Storage = ArrayBuffer) {
    const { bed, steep, width, slopes, widths, cell } = this, out = new Int16Array(new Storage(2 * bed.length));
    for (let i = 0; i < out.length; i++) out[i] = Math.round(2 * (bed[i] * 0.5 + slopes[steep[i]] * Math.max(0, 0.119 * cell - 0.5 * widths[width[i]])));
    return out;
  }

  halve(a, n, Storage = ArrayBuffer) {
    const m = n >> 1, out = new Int16Array(new Storage(12 * m * m));
    for (let f = 0; f < 6; f++) for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
      const k = (f * n + 2 * j) * n + 2 * i; out[(f * m + j) * m + i] = Math.round((a[k] + a[k + 1] + a[k + n] + a[k + n + 1]) * 0.25);
    }
    return out;
  }

  // cubic B-spline through one level of averages, or through the sea bed
  broad(level, at) {
    const a = level < 0 ? null : this.levels[level], n = this.n >> (level < 0 ? 0 : level), x = at.s * n - 0.5, y = at.t * n - 0.5, i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j;
    const u2 = u * u, u3 = u2 * u, v2 = v * v, v3 = v2 * v;
    _wx[0] = (1 - 3 * u + 3 * u2 - u3) / 6; _wx[1] = (3 * u3 - 6 * u2 + 4) / 6; _wx[2] = (-3 * u3 + 3 * u2 + 3 * u + 1) / 6; _wx[3] = u3 / 6;
    _wy[0] = (1 - 3 * v + 3 * v2 - v3) / 6; _wy[1] = (3 * v3 - 6 * v2 + 4) / 6; _wy[2] = (-3 * v3 + 3 * v2 + 3 * v + 1) / 6; _wy[3] = v3 / 6;
    let sum = 0, all = 0;
    for (let q = 0; q < 4; q++) for (let p = 0; p < 4; p++) { const k = cellIndex(n, at.f, i - 1 + p, j - 1 + q); if (k < 0) continue; const w = _wx[p] * _wy[q]; sum += w * (a ? a[k] * 0.5 : this.flow[k] & 16 ? this.bed[k] * 0.5 : -4); all += w; }
    return sum / all;
  }

  // Side slope and share of sea, averaged over the map cells that meet here.
  steepness(f, s, t) {
    const n = this.n, x = s * n - 0.5, y = t * n - 0.5, gx = Math.floor(x), gy = Math.floor(y), fx = x - gx, fy = y - gy;
    let sum = 0, w = 0, d = 0;
    for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) { const k = cellIndex(n, f, gx + a, gy + b); if (k < 0) continue; const c = (a ? fx : 1 - fx) * (b ? fy : 1 - fy); w += c; if (this.flow[k] & 16) d += c; else sum += c * this.slopes[this.steep[k]]; }
    _pair[0] = w - d > 1e-6 ? sum / (w - d) : 0.004; _pair[1] = d / w;
  }

  // How many nodes of the map it is to the sea, up to seven
  seaward({ f, s, t }) {
    const n = this.n, x = s * n - 0.5, y = t * n - 0.5, gx = Math.floor(x), gy = Math.floor(y), fx = x - gx, fy = y - gy; let sum = 0, w = 0;
    for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) { const k = cellIndex(n, f, gx + a, gy + b); if (k < 0) continue; const c = (a ? fx : 1 - fx) * (b ? fy : 1 - fy); w += c; sum += c * (this.flow[k] >> 5); }
    return sum / w;
  }

  corners(list, slot, f, N, I, J, tier) {
    let least = 9;
    for (let q = 0, k = slot * 4; q < 4; q++, k++) { this.steepness(f, (I + (q & 1)) / N, (J + (q >> 1)) / N); least = Math.min(least, _pair[0]); list.corner[k] = this.sheer(tier, _pair[0]); list.wet[k] = _pair[1]; }
    _pair[2] = smooth(0.12, 0.4, summit(least, 1, -1));
  }

  // How steeply the sides of each kind of valley stand where the country at
  // large is so steep: ravines in high mountains cut down to bare faces.
  sheer(tier, steep) { const o = this.options; return tier < 0 ? steep : tier === 0 ? steep * o.side : steep * (o.cut + o.cliff * smooth(0.12, 0.42, steep)); }

  // How moist the country is at large, from -1 to 1
  moisture(x, y, z) {
    const { m, moist } = this.map, at = locate(x, y, z, this.at3), s = at.s * m - 0.5, t = at.t * m - 0.5, i = Math.floor(s), j = Math.floor(t);
    let sum = 0, all = 0; const u = s - i, v = t - j;
    for (let q = 0; q < 4; q++) for (let p = 0; p < 4; p++) { const k = cellIndex(m, at.f, i - 1 + p, j - 1 + q); if (k < 0) continue; const w = spline(p, u) * spline(q, v); sum += w * moist[k]; all += w; }
    return sum / all / 127;
  }

  // Slope of a river as a vector, from a to b
  fall(a, b, drop) { const x = b.x - a.x, y = b.y - a.y, z = b.z - a.z, k = drop ? drop / ((x * x + y * y + z * z) * this.R) : 0; a.fx = x * k; a.fy = y * k; a.fz = z * k; }

  // One reach as three straight pieces, from `o` on. `a` and `b` are its ends:
  // position, bed, width and the fall there. With `join` it ends in the side
  // of another: which one that is, as `confluences` keeps it.
  lay(_s, o, a, b, h, brook = BROOK, sa = 1, sb = 1, on = 1, mouth = brook, join = null) {
    _s.fill(0, o + 25, o + 3 * STRIDE);
    const ex = b.x - a.x, ey = b.y - a.y, ez = b.z - a.z, nx = a.y * ez - a.z * ey, ny = a.z * ex - a.x * ez, nz = a.x * ey - a.y * ex;
    const k1 = ((h & 1023) / 1023 - 0.5) * 0.42, k2 = ((h >>> 10 & 1023) / 1023 - 0.5) * 0.42, vx = b.fx - a.fx, vy = b.fy - a.fy, vz = b.fz - a.fz;
    const wa = a.w ? waterWidth(a.w) : brook, wb = a.w ? Math.min(waterWidth(b.w), 1.25 * wa) : mouth; let px = a.x, py = a.y, pz = a.z;
    for (let q = 1; q <= 3; q++, o += STRIDE) {
      const t0 = (q - 1) / 3, t = q / 3, k = q === 1 ? k1 : q === 2 ? k2 : 0;
      const X = q === 3 ? b.x : a.x + ex * t + nx * k, Y = q === 3 ? b.y : a.y + ey * t + ny * k, Z = q === 3 ? b.z : a.z + ez * t + nz * k;
      const dx = X - px, dy = Y - py, dz = Z - pz, l2 = dx * dx + dy * dy + dz * dz;
      _s[o] = px; _s[o + 1] = py; _s[o + 2] = pz; _s[o + 3] = dx; _s[o + 4] = dy; _s[o + 5] = dz; _s[o + 6] = l2 > 0 ? 1 / l2 : 0;
      _s[o + 7] = a.h + (b.h - a.h) * t0; _s[o + 8] = (b.h - a.h) / 3; _s[o + 9] = a.w + (b.w - a.w) * t0; _s[o + 10] = (b.w - a.w) / 3;
      _s[o + 11] = a.fx + vx * t0; _s[o + 12] = a.fy + vy * t0; _s[o + 13] = a.fz + vz * t0; _s[o + 14] = vx / 3; _s[o + 15] = vy / 3; _s[o + 16] = vz / 3; _s[o + 17] = wa + (wb - wa) * t0; _s[o + 18] = (wb - wa) / 3; _s[o + 19] = sa + (sb - sa) * t0; _s[o + 20] = (sb - sa) / 3; _s[o + 21] = q < 3 ? 1 : on; _s[o + 24] = (Math.imul(h ^ h >>> 13, 40503 + 2 * q) >>> 16 & 1023) / 1023;
      px = X; py = Y; pz = Z;
    }
    // it takes the corners smoothly: at the ends it runs as the land falls there,
    // whichever way it has come
    const first = o - 3 * STRIDE;
    for (let q = 0; q < 3; q++) {
      const e = first + q * STRIDE, g = Math.sqrt(_s[e + 6]);
      for (let end = 0; end < 2; end++) {
        const c = end ? b : a, inner = end ? q < 2 : q > 0, n = e + (end ? STRIDE : -STRIDE), k = inner ? Math.sqrt(_s[n + 6]) : 0;
        const tx = inner ? _s[e + 3] * g + _s[n + 3] * k : -c.fx, ty = inner ? _s[e + 4] * g + _s[n + 4] * k : -c.fy, tz = inner ? _s[e + 5] * g + _s[n + 5] * k : -c.fz;
        const x = _s[e], y = _s[e + 1], z = _s[e + 2], dx = _s[e + 3] * g, dy = _s[e + 4] * g, dz = _s[e + 5] * g, size = Math.sqrt(tx * tx + ty * ty + tz * tz), ahead = tx * dx + ty * dy + tz * dz, left = tx * (y * dz - z * dy) + ty * (z * dx - x * dz) + tz * (x * dy - y * dx);
        _s[e + 22 + end] = join !== null && end && !inner || size < 1e-9 ? 0 : clamp(left / Math.max(ahead, 0.45 * size), -1.1, 1.1);
      }
    }
    if (join !== null) _s[o - STRIDE + 28] = join;
    return o;
  }

  // The reach that leaves one node of the map, laid once and kept.
  reach(p) {
    const n = this.n, f = Math.floor(p / (n * n)), rest = p - f * n * n, slot = f * 256 + (rest & 15) + (((rest >> (this.shift - 2)) & 15) << 4), o = slot * PIECE;
    if (this.reachKeys[slot] === p) return o;
    const { bed, width, widths, flow } = this, q = this.receiver(p), next = this.receiver(q); this.reachKeys[slot] = p;
    const hp = Math.max(SHOAL, bed[p] * 0.5), hq = Math.max(SHOAL, bed[q] * 0.5), hn = Math.max(SHOAL, bed[next] * 0.5);
    this.spot(p, n, this.salt, _a); this.spot(q, n, this.salt, _e); this.spot(next, n, this.salt, _n); this.fall(_a, _e, hq - hp); this.fall(_e, _n, hn - hq);
    // a river keeps its own width as it enters the sea
    _a.h = hp; _a.w = widths[width[p]]; _e.h = hq; _e.w = widths[width[q]]; if (!(flow[p] & 16) && flow[q] & 16) _e.w = Math.min(_e.w, _a.w * 2 + 300);
    this.lay(this.reachData, o, _a, _e, hash3(p, 77, this.salt));
    const s = this.reachData, last = o + 2 * STRIDE; let m0 = this.marsh(p, _a), m1 = this.marsh(q, _e); this.lake(p, _a, widths[width[p]], o + 25, m0); this.lake(q, _e, widths[width[q]], last + 27, m1);
    if (s[o + 25] > 0) m0 = 0; if (s[last + 27] > 0) m1 = 0; if (!(m0 + m1 > 0)) return o;
    for (let k = 0, e = o; k < 3; k++, e += STRIDE) {
      const from = m0 + (m1 - m0) * k / 3, to = m0 + (m1 - m0) * (k + 1) / 3, w0 = s[e + 9], w1 = w0 + s[e + 10]; s[e + 9] = floorOf(w0, from); s[e + 10] = floorOf(w1, to) - s[e + 9];
      if (from > 0) { s[e + 25] = -from; s[e + 26] = w0; } if (to > 0) { s[e + 27] = -to; s[e + 28] = w1; }
    }
    return o;
  }

  // Half the width of the marsh at a node of the map
  marsh(p, node) {
    const steep = Math.sqrt(node.fx * node.fx + node.fy * node.fy + node.fz * node.fz), M = MARSH, { x, y, z, h } = node, low = this.flow[p] & 16 ? 0 : smooth(M.above[0], M.above[1], h) * (1 - smooth(M.below[0], M.below[1], h)) * (1 - smooth(M.steep[0], M.steep[1], steep)); if (!low) return 0;
    const N = this.noise, a = this.R / M.over[0], b = this.R / M.over[1], wet = N.noise(x * a + 17, y * a, z * a) + 0.45 * N.noise(x * b, y * b + 17, z * b) + 0.7 * Math.min(0.5, this.moisture(x, y, z));
    return M.most * low * smooth(M.wet[0], M.wet[1], wet) * (0.7 + 0.3 * (hash3(p, 79, this.salt) & 1023) / 1023);
  }

  // Half the width of the lake at a node of the map and how high it stands: as the
  // river does where it leaves it.
  lake(p, node, w, o, marsh) {
    const s = this.reachData, steep = Math.sqrt(node.fx * node.fx + node.fy * node.fy + node.fz * node.fz), h = hash3(p, 78, this.salt), a = this.flow[p] & 16 || marsh > 0 && (h & 1023) > MARSH.lakes * LAKES.share * 1023 ? 0 : pond(w, steep, node.h, h);
    s[o] = a; if (!a) return; const k = LAKES.long * a / this.R / (steep + 1e-9), x = node.x - k * node.fx, y = node.y - k * node.fy, z = node.z - k * node.fz, l = 1 / Math.sqrt(x * x + y * y + z * z);
    s[o + 1] = this.ragged(x * l, y * l, z * l, 1e9, node.h - LAKES.long * a * steep - bankHeight(0.8 * waterWidth(w))); if (s[o + 1] < LAKES.least) s[o] = 0;
  }

  // As `over`, for every reach near one cell of the map: slower for each
  // sample, but nothing has to be prepared for it.
  overAll(f, i, j, q, x, y, z, steep, foot, bank) {
    const n = this.n;
    for (let b = j - 2; b <= j + 2; b++) for (let a = i - 2; a <= i + 2; a++) { const p = cellIndex(n, f, a, b); if (p >= 0) q = this.over(this.reachData, this.reach(p), 3, q, x, y, z, steep, foot, bank); }
    return q;
  }

  // Keep the reaches that come near the lowest one anywhere in the block.
  keep(list, slot, f, N, I, J, m, foot, crest, tier) {
    const own = tier < 0 ? 1 : this.sheer(tier, 1), vary = PEAKS * Math.min(1, Math.PI / 2 * this.R / N / 6000);
    list.reaches ??= new Float32Array(RING * STRIDE);
    const k4 = slot * 4, { corner, wet, reaches } = list, R = this.R, size = Math.PI / 2 * R / N;
    this.corners(list, slot, f, N, I, J, tier);
    if (tier >= 0) { foot = this.foot(tier, _pair[2]); crest = this.crest(tier, _pair[2]); }
    // a valley's floor is wider here and narrower there, even across one block
    const hollow = tier >= 0 ? this.foot(0, _pair[2]) : foot, sway = Math.min(0.24, size / 3100);
    for (let q = 0; q < 5; q++) {
      place(f, (I + (q === 4 ? 0.5 : q & 1)) / N, (J + (q === 4 ? 0.5 : q >> 1)) / N, _c);
      const cx = _c.x, cy = _c.y, cz = _c.z, bank = this.bank(cx, cy, cz), plain = (q < 4 ? corner[k4 + q] : (corner[k4] + corner[k4 + 1] + corner[k4 + 2] + corner[k4 + 3]) / 4) / own, here = summit(plain, bank), alpine = smooth(0.12, 0.4, here), give = vary * highland(plain), steep = here * own, sharp = tier < 0 ? this.sheer(0, here) : steep, foot2 = tier < 0 && alpine > 0 ? this.foot(0, alpine) : hollow, full = Math.min(1.24, bank + sway), scant = Math.max(0.76, bank - sway); let least = 1e9, under = 1e9;
      for (let e = 0, o = 0; e < m; e++, o += STRIDE) {
        const by = beside(_s, o, cx - _s[o], cy - _s[o + 1], cz - _s[o + 2], cx, cy, cz), t = by.t, w = _s[o + 9] + _s[o + 10] * t, off = Math.sqrt(by.x * by.x + by.y * by.y + by.z * by.z) * R, d = Math.max(0, off - w * full), wet_ = _s[o + 17] > 0, foot_ = wet_ ? hollow : foot, a = foot_ + apron(w * full), low = _s[o + 7] + _s[o + 8] * t, sides = _s[o + 19] + _s[o + 20] * t; let run = Math.sqrt(d * d + a * a) - a, run2 = run;
        if (tier < 0) { if (alpine) { const a2 = foot2 + apron(w * full); run2 = Math.sqrt(d * d + a2 * a2) - a2; } run2 = hollowed(run2, wet_, alpine); } else run = run2 = hollowed(run, wet_, alpine);
        _at[e * 5 + q] = low + steep * (1 - give) * sides * run; if (tier < 0) _at2[e * 5 + q] = low + sharp * (1 - give) * sides * run2; if (!q || d < _off[e]) _off[e] = d;
        if (w > 0) { const far = Math.max(0, off - w * scant), b = foot_ + apron(w * scant); run = Math.sqrt(far * far + b * b) - b; if (tier < 0) { const b2 = foot2 + apron(w * scant); run2 = hollowed(Math.sqrt(far * far + b2 * b2) - b2, wet_, alpine); } else run = run2 = hollowed(run, wet_, alpine); }
        const z = low + steep * (1 + give) * sides * run, z2 = low + sharp * (1 + give) * sides * run2; if (z < least) least = z; if (z2 < under) under = z2;
      }
      const by = wet[k4 + (q & 3)] > 0 ? 0.12 * this.cell : tier < 0 ? 200 : 0, spare = (tier < 0 ? 1.2 : mix(2.1, 1.7, alpine)) * size + CUT * crest + by;
      // (tributaries are far less rounded at their crests than the rivers of the map)
      _least[q] = least + steep * spare + CUT + 0.02 * size; if (tier < 0) _least2[q] = under + sharp * mix(spare, 1.5 * size + CUT * this.crest(0, alpine) + by, alpine) + CUT + 0.02 * size;
    }
    const at = list.head % RING + MOST > RING ? list.head += RING - list.head % RING : list.head, c3 = slot * 3; let kept = 0;
    // a river that lies too high to shape the block may still be near enough to ask how far off it is
    const shore = tier > 0 ? 0.12 * this.tiers[0].cell + 0.75 * size : 0; list.start[slot] = at; list.centre[c3] = _c.x; list.centre[c3 + 1] = _c.y; list.centre[c3 + 2] = _c.z;
    for (let q = 0; q < m && kept < MOST; q++) {
      const e = q * 5; if (_at[e] > _least[0] && _at[e + 1] > _least[1] && _at[e + 2] > _least[2] && _at[e + 3] > _least[3] && _at[e + 4] > _least[4]
        && !(tier < 0 && (_at2[e] <= _least2[0] || _at2[e + 1] <= _least2[1] || _at2[e + 2] <= _least2[2] || _at2[e + 3] <= _least2[3] || _at2[e + 4] <= _least2[4])) && !(tier > 0 && _s[q * STRIDE + 17] > 0 && _off[q] < shore + (meets(_s, q * STRIDE) ? SEEKS : 0)) && !(_off[q] < 0.5 * size && Math.min(_s[q * STRIDE + 25], _s[q * STRIDE + 27]) < 0)) continue;
      const o = q * STRIDE, w = (at % RING + kept) * STRIDE; for (let k = 3; k < STRIDE; k++) reaches[w + k] = _s[o + k];
      reaches[w] = _s[o] - _c.x; reaches[w + 1] = _s[o + 1] - _c.y; reaches[w + 2] = _s[o + 2] - _c.z; kept++;
    }
    list.counts[slot] = kept; list.head += kept; if (kept === MOST) this.crowded = (this.crowded || 0) + 1;
  }

  // `over` for the kept list of one block.
  overKept(list, slot, q, x, y, z, steep, foot, bank) {
    const c = list.centre, k = slot * 3; return this.over(list.reaches, list.start[slot] % RING * STRIDE, list.counts[slot], q, x - c[k], y - c[k + 1], z - c[k + 2], steep, foot, bank, x, y, z);
  }

  // How high the ground stands over each reach of a list, into scratch. A
  // valley with water in it keeps its own round floor among ravines, so that
  // a face does not move as they are added to it.
  over(a, o, count, q, x, y, z, steep, foot, bank, X = x, Y = y, Z = z) {
    const R = this.R, { foot: hollow, base, more } = _low;
    for (const end = q + count; q < end; q++, o += STRIDE) {
      const by = beside(a, o, x - a[o], y - a[o + 1], z - a[o + 2], X, Y, Z), t = by.t, dx = by.x, dy = by.y, dz = by.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz) * R, w = (a[o + 9] + a[o + 10] * t) * bank, e = d > w ? d - w : 0, wet = a[o + 17] > 0, g = (wet ? hollow : foot) + apron(w), r = Math.sqrt(e * e + g * g), run = r - g;
      const low = a[o + 7] + a[o + 8] * t, sides = steep * (a[o + 19] + a[o + 20] * t), h = low + sides * (more ? run * (base + more * (run / (run + FACE[wet ? 2 : 3]) + (wet || run < FACE[4] ? 0 : (run / FACE[4] - 1) ** 2))) : run); _z[q] = h; _b[q] = low; _d[q] = d - w; _o[q] = o; _t[q] = t;
      _k[q] = run; _g[q] = r; _x[q] = dx; _y[q] = dy; _w[q] = dz;
      // where one reach ends the next begins, at the same height: the next one it is
      if (h < _low.h - 0.01 || h < _low.h + 0.01 && t < _t[_low.q]) _low.q = q;
      if (h < _low.h) _low.h = h;
    }
    return q;
  }

  // Height, fall and surroundings from the reaches in scratch: their average,
  // the lowest counting most. A reach leaves its lower end to the next one,
  // or a place where several meet would count once for each.
  blend(a, split, b, m, x, y, z, steep, wet, foot, crest, bank, cell, out, main = null) {
    _from.a = a; _from.b = b; _from.split = split; _from.m = m;
    const k = crest * steep + 0.3 + 3 * wet, rim = 0.12 * cell, low = _low.h, R = this.R, { base, more } = _low; let sum = 0, rise = 0, gx = 0, gy = 0, gz = 0, tx = 0, ty = 0, tz = 0, near = rim, bx = 0, by = 0, bz = 0, bw = 0, all = 0, beds = 0, lean = 0;
    for (let q = 0; q < m; q++) {
      const e = (_z[q] - low) / k; if (e >= CUT) continue;
      const l = q < split ? a : b, o = _o[q], t = _t[q], rose = rises(l, o, t, _k[q], base, more), tilt = _d[q] > 0 ? steep * (l[o + 19] + l[o + 20] * t) * _d[q] / _g[q] * rose : 0, s = tilt ? tilt / (_d[q] + (l[o + 9] + l[o + 10] * t) * bank) * R : 0, dx = _x[q] * s, dy = _y[q] * s, dz = _w[q] * s, g = t > 0 && t < 1 ? (l[o + 8] + (l[o + 20] ? (_z[q] - _b[q]) * l[o + 20] / (l[o + 19] + l[o + 20] * t) : 0)) * l[o + 6] / R : 0;
      const own_ = l[o + 9] + l[o + 10] * t > 0 ? 0 : this.tiers[l[o + 17] > 0 ? 0 : 1].cell, there = own_ ? 1 - smooth(0.4, 1.4, e) * smooth(WANES[0], WANES[1], _d[q] / own_) : 1; if (!there) continue;
      const x1 = dx + l[o + 11] + l[o + 14] * t, y1 = dy + l[o + 12] + l[o + 15] * t, z1 = dz + l[o + 13] + l[o + 16] * t, w = (Math.exp(-e) - LAST) * there, c = (1 - e / CUT) ** 2 * there;
      const u = 1 - t, v = bow(l, o, t), ex = l[o + 3], ey = l[o + 4], ez = l[o + 5], qx = _x[q] - ex * u + (y * ez - z * ey) * v, qy = _y[q] - ey * u + (z * ex - x * ez) * v, qz = _w[q] - ez * u + (x * ey - y * ex) * v, d1 = Math.sqrt(qx * qx + qy * qy + qz * qz) * R, w1 = (l[o + 9] + l[o + 10]) * bank, e1 = d1 > w1 ? d1 - w1 : 0, wet_ = l[o + 17] > 0, f1 = (wet_ ? _low.foot : foot) + apron(w1), r1 = Math.sqrt(e1 * e1 + f1 * f1), low1 = l[o + 7] + l[o + 8], sides = steep * (l[o + 19] + l[o + 20]), L = FACE[wet_ ? 2 : 3], past = wet_ || r1 - f1 < FACE[4] ? 0 : (r1 - f1) / FACE[4] - 1, h1 = low1 + sides * (r1 - f1) * (base + more * ((r1 - f1) / (r1 - f1 + L) + past * past));
      const on = l[o + 6] ? l[o + 21] : 0;
      if (h1 > _z[q] || !on) {
        const ax = w * (dx + g * ex), ay = w * (dy + g * ey), az = w * (dz + g * ez); sum += w; rise += w * e; gx += ax; gy += ay; gz += az; tx += e * ax; ty += e * ay; tz += e * az; let own = w;
        const last = (h1 - low) / k;
        if (last < CUT && on) { const v = (LAST - Math.exp(-last)) * there, f = d1 > 0 ? v * sides * rises(l, o, t, r1 - f1, base, more) * e1 / r1 / d1 * R : 0; own += v; sum += v; rise += v * last; gx += f * qx; gy += f * qy; gz += f * qz; tx += last * f * qx; ty += last * f * qy; tz += last * f * qz; }
        beds += own * _b[q]; lean += own * tilt;
      }
      near = Math.min(near, Math.max(0, _d[q]) + rim * (e / CUT) ** 2);
      bx += c * x1; by += c * y1; bz += c * z1; bw += c; all += c * Math.sqrt(x1 * x1 + y1 * y1 + z1 * z1);
    }
    // opposed slopes cancel: how far they do tells how far off the divide is
    const same = Math.min(1, Math.sqrt(bx * bx + by * by + bz * bz) / (all + 1e-12)), inv = 1 / Math.max(sum, 1e-3), mean = rise * inv; gx += mean * gx - tx; gy += mean * gy - ty; gz += mean * gz - tz; const dot = (gx * x + gy * y + gz * z) * inv;
    out.h = low + k * mean; out.gx = gx * inv - dot * x; out.gy = gy * inv - dot * y; out.gz = gz * inv - dot * z; out.bed = beds * inv; out.lean = lean * inv;
    // the fall line, averaged widely enough that it turns gradually
    const lift = (bx * x + by * y + bz * z) / bw; out.sx = bx / bw - lift * x; out.sy = by / bw - lift * y; out.sz = bz / bw - lift * z;
    out.dell = Math.max(0, near); out.apart = 1 - Math.sqrt((1 - same) / (1 + same)); out.floor = main ? this.offWater(a, split, b, m, main, bank) : out.dell;
    return out;
  }

  // How far off the floor of a valley with water in it lies, as the tier of
  // the tributaries would tell it, from the reaches in scratch.
  offWater(a, split, b, m, main, bank) {
    const alpine = smooth(0.12, 0.4, main.steep), foot = this.foot(0, alpine), steep = this.sheer(0, main.steep), k = this.crest(0, alpine) * steep + 0.3 + 3 * main.wet, rim = 0.12 * this.tiers[0].cell; let low = 1e9, near = rim;
    for (let q = 0; q < m; q++) { const l = q < split ? a : b; if (!(l[_o[q] + 17] > 0)) { _b[q] = 1e9; continue; } const e = Math.max(0, _d[q]), run = Math.sqrt(e * e + foot * foot) - foot, h = _b[q] + steep * run * (_low.base + _low.more * run / (run + FACE[2])); _b[q] = h; if (h < low) low = h; }
    for (let q = 0; q < m; q++) if (_b[q] < 1e8) { const e = (_b[q] - low) / k; if (e < CUT) near = Math.min(near, Math.max(0, _d[q]) + rim * (e / CUT) ** 2); }
    return Math.max(0, near);
  }

  // The list of rivers for one block of the map, made when first asked for.
  rivers(f, I, J) {
    const n = this.n, N = n * SPLIT, list = this.main, key = (f * N + J) * N + I, slot = (I + J * 37 + f * 131) & (SLOTS - 1); if (holds(list, slot, key)) return slot;
    const i = I >> 2, j = J >> 2; let m = 0; list.keys[slot] = key;
    for (let b = j - 2; b <= j + 2; b++) for (let a = i - 2; a <= i + 2; a++) { const p = cellIndex(n, f, a, b); if (p < 0) continue; const o = this.reach(p); for (let k = 0; k < PIECE; k++) _s[m * STRIDE + k] = this.reachData[o + k]; m += 3; }
    this.keep(list, slot, f, N, I, J, m, 0.13 * this.cell, 0.055 * this.cell, -1);
    return slot;
  }

  // Whether a block has been asked for before: only then is it worth a list.
  again(list, slot, key) { if (list.keys[slot] === key || list.once[slot] === key) return true; list.once[slot] = key; return false; }

  // The rivers of the map and the land between them. Without `whole` only
  // the lie of the land: how steep and how near the sea.
  valleys(x, y, z, at, whole, out) {
    const N = this.n * SPLIT, X = at.s * N, Y = at.t * N, I = Math.min(N - 1, Math.max(0, Math.floor(X))), J = Math.min(N - 1, Math.max(0, Math.floor(Y))), u = X - I, v = Y - J;
    const list = this.main, foot = 0.13 * this.cell, crest = 0.055 * this.cell; let slot = (I + J * 37 + at.f * 131) & (SLOTS - 1); out.bank = this.bank(x, y, z); out.from = null;
    if (!this.again(list, slot, (at.f * N + J) * N + I)) {
      const w = [(1 - v) * (1 - u), (1 - v) * u, v * (1 - u), v * u]; out.steep = out.wet = 0;
      for (let q = 0; q < 4; q++) { this.steepness(at.f, (I + (q & 1)) / N, (J + (q >> 1)) / N); out.steep += w[q] * _pair[0]; out.wet += w[q] * _pair[1]; }
      out.steep = summit(out.steep, out.bank);
      if (!whole) return out;
      _low.h = 1e9; _low.foot = foot; _low.base = 1; _low.more = 0; const m = this.overAll(at.f, I >> 2, J >> 2, 0, x, y, z, out.steep, foot, out.bank); out.reach = _o[_low.q]; out.from = this.reachData; out.ox = out.oy = out.oz = 0;
      return this.blend(this.reachData, m, null, m, x, y, z, out.steep, out.wet, foot, crest, out.bank, this.cell, out);
    }
    slot = this.rivers(at.f, I, J);
    const c = list.corner, e = list.wet, k = slot * 4, w0 = (1 - v) * (1 - u), w1 = (1 - v) * u, w2 = v * (1 - u), w3 = v * u;
    out.steep = summit(w0 * c[k] + w1 * c[k + 1] + w2 * c[k + 2] + w3 * c[k + 3], out.bank); out.wet = w0 * e[k] + w1 * e[k + 1] + w2 * e[k + 2] + w3 * e[k + 3];
    if (!whole) return out;
    _low.h = 1e9; _low.foot = foot; _low.base = 1; _low.more = 0; const m = this.overKept(list, slot, 0, x, y, z, out.steep, foot, out.bank); out.reach = _o[_low.q]; out.from = list.reaches; out.ox = list.centre[slot * 3]; out.oy = list.centre[slot * 3 + 1]; out.oz = list.centre[slot * 3 + 2];
    return this.blend(list.reaches, m, null, m, x, y, z, out.steep, out.wet, foot, crest, out.bank, this.cell, out);
  }

  // Banks and shores wander: how wide the water is here, as a factor
  bank(x, y, z) { const a = this.R / 3300, b = this.R / 1150; return 1 + BANKS[0] * this.noise.noise(x * a, y * a, z * a) + BANKS[1] * this.noise.noise(x * b, y * b, z * b); }

  // A point where a tributary may run, or on their sides a ravine. A
  // tributary's bed keeps to part of the height above the main river, so the
  // two meet at one level; a ravine is cut a little into the side it is on.
  spring(k, index) {
    const T = this.tiers[k], o = ((index & 63) | (index >> T.shift & 127) << 6) * NODE, c = T.nodes;
    if (c[o] !== index) {
      const { sag, climb, headwall, dig, calm, spare } = this.options, cell = T.cell; this.spot(index, T.n, this.salt + 31 + 58 * k, _p); const { x, y, z } = _p, at = locate(x, y, z, T.at), v = this.valleys(x, y, z, at, k === 0, T.v), r = k ? this.sides(k - 1, x, y, z, at, v, true, false, T.r) : v;
      // a tributary climbs gently at first and steeply to its head; ravines are
      // deep on some faces and hardly there on others, and one deeper than the
      // next, which draws in those beside it: evenly deep they would be a comb
      const low = r.bed, high = r.h, up = mix(sag, climb, clamp((high - low) / (headwall * this.cell * v.steep + 1)) ** 3) + (k ? 0 : (1 - climb) * smooth(1 - spare, 1.15 - spare, (hash3(index, 53, this.salt) >>> 16) / 65536)), f = this.R / 5200, deep = k ? (calm ? 1 - calm * smooth(-0.15, 0.4, this.noise.noise(x * f + 61, y * f, z * f)) : 1) * (0.3 + 1.6 * ((hash3(index, 53, this.salt) >>> 16) / 65536) ** 2) : 1;
      const cut = k ? Math.max(low + (high - low) * 0.3, high - dig * deep * cell * this.sheer(k, v.steep)) : mix(low, high, up), share = high - low > 1 ? clamp((cut - low) / (high - low)) : 1, lean = k ? 1 : up;
      c[o] = index; c[o + 1] = x; c[o + 2] = y; c[o + 3] = z; c[o + 4] = low + (high - low) * share; c[o + 5] = r.sx * lean; c[o + 6] = r.sy * lean; c[o + 7] = r.sz * lean;
      // where it would join the river below, a little downstream
      const a = r.from, e = r.reach, qx = a[e] + r.ox, qy = a[e + 1] + r.oy, qz = a[e + 2] + r.oz, ex = a[e + 3], ey = a[e + 4], ez = a[e + 5], lx = y * ez - z * ey, ly = z * ex - x * ez, lz = x * ey - y * ex, { t: t0, x: px, y: py, z: pz } = beside(a, e, x - qx, y - qy, z - qz, x, y, z);
      const d = Math.sqrt(px * px + py * py + pz * pz), t = clamp(t0 + 0.45 * d * Math.sqrt(a[e + 6])), left = bow(a, e, t);
      const jx = qx + ex * t + lx * left - x, jy = qy + ey * t + ly * left - y, jz = qz + ez * t + lz * left - z, part = Math.min(1, RUNS * cell / (Math.sqrt(jx * jx + jy * jy + jz * jz) * this.R + 1e-9));
      c[o + 8] = d * this.R - (a[e + 9] + a[e + 10] * t0) * v.bank; c[o + 9] = x + jx * part; c[o + 10] = y + jy * part; c[o + 11] = z + jz * part; c[o + 12] = a[e + 7] + a[e + 8] * (t0 + (t - t0) * part); c[o + 13] = v.wet;
      // which river that is and on which side of it this one comes down, or nothing where it ends short of it
      c[o + 15] = k || part < 1 ? 0 : (lx * px + ly * py + lz * pz > 0 ? 1 : -1) * (1002 + (Math.round(a[e + 24] * 1023) + 0.5) / 1024);
      // how steep the sides of a ravine stand here, next to its fellows: always
      // steeper than the face, or it would undercut all of that above it
      const wall = smooth(0.12, 0.4, v.steep); c[o + 14] = k ? 1.1 + (0.6 - 0.25 * wall) * (hash3(index, 131, this.salt) >>> 24) / 255 : 1;
    }
    return o;
  }

  // Every tributary, or ravine, around one cell of their grid. They fall to
  // the lowest neighbour, or into the river below. `meets`: and where they end.
  tributaries(k, f, i, j, meets) {
    const T = this.tiers[k], n = T.n, blind = k || meets ? 0 : 1, key = (f * n + j) * n + i + 0.5 * blind, slot = (i + j * 17 + f * 67 & CELLS - 1) ^ CELLS / 2 * blind; if (T.keys[slot] === key) return slot;
    T.nodes ??= new Float64Array(NODES * NODE).fill(-1);
    T.reaches ??= new Float64Array(CELLS * LOCAL * STRIDE);
    const c = T.nodes, g = T.grid, cell = T.cell; T.keys[slot] = key;
    for (let b = 0, q = 0; b < 7; b++) for (let a = 0; a < 7; a++, q++) {
      const p = cellIndex(n, f, i - 3 + a, j - 3 + b); g[q * NODE] = -1; if (p < 0) continue;
      const o = this.spring(k, p); for (let e = 0; e < NODE; e++) g[q * NODE + e] = c[o + e];
    }
    let m = 0;
    for (let b = 1; b < 6; b++) for (let a = 1; a < 6; a++) {
      const o = (b * 7 + a) * NODE; if (g[o] < 0 || g[o + 8] < 0.02 * cell || g[o + 13] > 0.98) continue;
      _a.x = g[o + 1]; _a.y = g[o + 2]; _a.z = g[o + 3]; _a.h = g[o + 4]; _a.fx = g[o + 5]; _a.fy = g[o + 6]; _a.fz = g[o + 7]; _a.w = 0; _e.w = 0;
      let best = 0, to = -1;
      if (g[o + 8] >= 0.8 * cell) for (let q = 0; q < 8; q++) { const e = ((b + STEP_J[q]) * 7 + a + STEP_I[q]) * NODE; if (g[e] < 0) continue; const s = (_a.h - g[e + 4]) / Math.sqrt((g[e + 1] - _a.x) ** 2 + (g[e + 2] - _a.y) ** 2 + (g[e + 3] - _a.z) ** 2) * (0.7 + 0.6 * (hash3(g[o], q, 211) & 255) / 255); if (s > best) { best = s; to = e; } }
      // every one of them runs on into something, or the land would have a hole where it ends
      if (to < 0) { _e.x = g[o + 9]; _e.y = g[o + 10]; _e.z = g[o + 11]; _e.h = Math.min(g[o + 12], _a.h); _e.fx = _a.fx * 0.3; _e.fy = _a.fy * 0.3; _e.fz = _a.fz * 0.3; }
      else { _e.x = g[to + 1]; _e.y = g[to + 2]; _e.z = g[to + 3]; _e.h = g[to + 4]; _e.fx = g[to + 5]; _e.fy = g[to + 6]; _e.fz = g[to + 7]; }
      // the sides of two that meet have to agree, and a river's are as they are
      // but the next one may lie beyond what this list holds
      const on = to >= 0 && g[to + 8] >= 0.02 * cell && g[to + 13] <= 0.98, col = to / NODE % 7, row = Math.floor(to / NODE / 7), held = on && col > 0 && col < 6 && row > 0 && row < 6;
      this.lay(_l, m * STRIDE, _a, _e, hash3(g[o], 77, this.salt), k ? 0 : BROOK, g[o + 14], on ? g[to + 14] : 1, held ? 1 : 0, k || to < 0 && !g[o + 15] ? 0 : BROOK, to < 0 ? g[o + 15] : null); m += 3;
    }
    T.counts[slot] = m; T.reaches.set(_l.subarray(0, m * STRIDE), slot * LOCAL * STRIDE);
    if (meets && !k) this.confluences(slot);
    return slot;
  }

  // Where a brook would run on across a river, or across another brook whose
  // bed lies lower there, it ends in it, and the rest of its valley is a dry
  // one. Kept is how far along it that is, which river it meets, and from
  // which side of that it comes.
  confluences(slot) {
    // only those are compared whose balls touch: each is about where the second of its three pieces begins
    const T = this.tiers[0], s = T.reaches, from = slot * LOCAL * STRIDE, m = T.counts[slot], n = this.n, all = this.reachData, span = (r, e) => r[e + 6] > 0 ? 1.2 / Math.sqrt(r[e + 6]) : 0, ball = (r, e) => Math.max(span(r, e), span(r, e + STRIDE) + span(r, e + 2 * STRIDE)); let cells = 0;
    for (let b = 0; b < m; b += 3) _ball[b / 3] = ball(s, from + b * STRIDE);
    for (let first = 0; first < m; first += 3) {
      const o1 = from + first * STRIDE, X = s[o1 + STRIDE], Y = s[o1 + STRIDE + 1], Z = s[o1 + STRIDE + 2], reach = _ball[first / 3]; if (!(s[o1 + 17] > 0) || !(s[o1 + 6] > 0)) continue;
      const near = (r, e, l) => (r[e + STRIDE] - X) ** 2 + (r[e + STRIDE + 1] - Y) ** 2 + (r[e + STRIDE + 2] - Z) ** 2 <= (l + reach) ** 2; let brooks = 0, rivers = 0;
      for (let b = 0, e = from; b < m; b += 3, e += PIECE) if (b !== first && near(s, e, _ball[b / 3])) _brooks[brooks++] = e;
      // the rivers about one cell of the map, found once for all brooks that begin in it
      const p = locate(s[o1], s[o1 + 1], s[o1 + 2], this.at3), i = Math.floor(p.s * n), j = Math.floor(p.t * n), key = cellIndex(n, p.f, i, j); let c = 0; while (c < cells && _cells[c] !== key) c++;
      if (c === cells) { let k = c * 10; _cells[cells++] = key; for (let v = -1; v < 2; v++) for (let u = -1; u < 2; u++) { const q = cellIndex(n, p.f, i + u, j + v); if (q >= 0 && !(this.flow[q] & 16)) _about[++k] = this.reach(q); } _about[c * 10] = k - c * 10; }
      for (let k = 1; k <= _about[c * 10]; k++) { const e = _about[c * 10 + k]; if (near(all, e, ball(all, e))) _rivers[rivers++] = e; }
      if (brooks + rivers) for (let a = 0, o = o1; a < 3; a++, o += STRIDE) {
        if (!(s[o + 17] > 0) || !(s[o + 6] > 0)) break;
        _meet.at = 2;
        for (let k = 0; k < brooks; k++) for (let b = 0, e = _brooks[k]; b < 3; b++, e += STRIDE) meeting(s, o, s, e, false);
        for (let k = 0; k < rivers; k++) for (let b = 0, e = _rivers[k]; b < 3; b++, e += STRIDE) meeting(s, o, all, e, true);
        if (_meet.at > 1) continue;
        s[o + 28] = _meet.side * (2 + Math.round(_meet.at * 1000) + (Math.round(_meet.seed * 1023) + 0.5) / 1024);
        for (let e = a + 1; e < 3; e++) s[o1 + e * STRIDE + 26] = DRY;
        break;
      }
    }
  }

  // How far a valley's floor and its divides are rounded, in metres
  foot(k, alpine) { return (k ? mix(0.09, 0.06, alpine) : mix(0.16, 0.07, alpine)) * this.tiers[k].cell; }
  crest(k, alpine) { return (k ? mix(0.10, 0.02, alpine) : mix(0.10, 0.035, alpine)) * this.tiers[k].cell; }

  // The rivers that matter to one block of a tier, all together: its own
  // tributaries with what the tier above keeps for the same place.
  nearby(k, f, I, J, meets) {
    const T = this.tiers[k], N = T.n * SPLIT, list = T.near, blind = meets ? 0 : 1, key = (f * N + J) * N + I + 0.5 * blind, slot = (I + J * 37 + f * 131 & SLOTS - 1) ^ SLOTS / 2 * blind; if (holds(list, slot, key)) return slot;
    // finding tributaries reads other blocks, so the rivers here come after
    const i = I >> 2, j = J >> 2, l = this.tributaries(k, f, i, j, meets), above = k ? this.nearby(k - 1, f, i, j, meets) : this.rivers(f, i, j), from = (k ? this.tiers[k - 1].near : this.main), start = from.start[above] % RING * STRIDE, count = from.counts[above], o = l * LOCAL * STRIDE, m = T.counts[l], c = from.centre, e3 = above * 3;
    list.keys[slot] = key; _s.set(T.reaches.subarray(o, o + m * STRIDE), 0); _s.set(from.reaches.subarray(start, start + count * STRIDE), m * STRIDE);
    for (let q = 0, e = m * STRIDE; q < count; q++, e += STRIDE) { _s[e] += c[e3]; _s[e + 1] += c[e3 + 1]; _s[e + 2] += c[e3 + 2]; }
    this.keep(list, slot, f, N, I, J, m + count, 0, 0, k);
    return slot;
  }

  // The land between the rivers with the valleys of one tier in it. `close`
  // when many samples will fall in one block, so that a short list of its own
  // pays; `meets` when it has to be known where the brooks end.
  sides(k, x, y, z, at, main, close, meets, out) {
    const T = this.tiers[k], N = T.n * SPLIT, alpine = smooth(0.12, 0.4, main.steep), foot = this.foot(k, alpine), crest = this.crest(k, alpine), steep = this.sheer(k, main.steep), cell = T.cell;
    const I = Math.min(N - 1, Math.max(0, Math.floor(at.s * N))), J = Math.min(N - 1, Math.max(0, Math.floor(at.t * N))), list = T.near, blind = meets ? 0 : 1, slot = (I + J * 37 + at.f * 131 & SLOTS - 1) ^ SLOTS / 2 * blind, key = (at.f * N + J) * N + I + 0.5 * blind; let split, m, b, base = 0;
    if (holds(list, slot, key) || close && this.again(list, slot, key)) {
      this.nearby(k, at.f, I, J, meets); _low.h = 1e9; _low.foot = this.foot(0, alpine); _low.base = 1 + alpine * (FACE[0] - 1); _low.more = alpine * FACE[1]; split = m = this.overKept(list, slot, 0, x, y, z, steep, foot, main.bank); b = list.reaches; base = 1;
      out.from = list.reaches; out.ox = list.centre[slot * 3]; out.oy = list.centre[slot * 3 + 1]; out.oz = list.centre[slot * 3 + 2];
    } else {
      const i = I >> 2, j = J >> 2, l = this.tributaries(k, at.f, i, j, meets); let from = null, above = 0;
      if (k) { above = this.nearby(k - 1, at.f, i, j, meets); from = this.tiers[k - 1].near; }
      else if (this.main.keys[(i + j * 37 + at.f * 131) & (SLOTS - 1)] === (at.f * this.n * SPLIT + j) * this.n * SPLIT + i) { above = this.rivers(at.f, i, j); from = this.main; }
      _low.h = 1e9; _low.foot = this.foot(0, alpine); _low.base = 1 + alpine * (FACE[0] - 1); _low.more = alpine * FACE[1]; split = this.over(T.reaches, l * LOCAL * STRIDE, T.counts[l], 0, x, y, z, steep, foot, main.bank);
      m = from ? this.overKept(from, above, split, x, y, z, steep, foot, main.bank) : this.overAll(at.f, i >> 2, j >> 2, split, x, y, z, steep, foot, main.bank); b = from ? from.reaches : this.reachData;
      const own = _low.q < split; out.from = own ? T.reaches : b; out.ox = !own && from ? from.centre[above * 3] : 0; out.oy = !own && from ? from.centre[above * 3 + 1] : 0; out.oz = !own && from ? from.centre[above * 3 + 2] : 0;
    }
    out.reach = _o[_low.q];
    return this.blend(base ? b : T.reaches, split, b, m, x, y, z, steep, main.wet, foot, crest, main.bank, cell, out, k > 0 ? main : null);
  }

  // Everything together. `see` is the finest angular frequency wanted.
  sample(x, y, z, see, out) { this.plain(x, y, z, see, out); return this.hill ? this.heaped(x, y, z, see, out) : out.h; }
  plain(x, y, z, see, out) {
    const o = this.options, R = this.R, here = locate(x, y, z, this.here), wide = 0.30 * this.n, use = admit(wide, see); let h = 0;
    if (use < 1) {
      const want = clamp(Math.log2(wide / Math.max(see, 1)), 0, this.levels.length - 1.001), l = Math.floor(want), t = want - l;
      h = this.broad(l, here); if (t > 0.01 && l + 1 < this.levels.length) h += (this.broad(l + 1, here) - h) * t;
    }
    out.crease = 0; out.steep = 0; out.floor = 1e3; out.rock = out.fell = 0; out.wet = 0; out.river = 1e5; out.half = 0; out.gx = out.gy = out.gz = 0; out.rel = 1e3; out.marsh = out.carr = 0; out.level = -1e9; out.fall = out.white = 0; out.fx = out.fy = out.fz = 0;
    _raw.x = x; _raw.y = y; _raw.z = z; _raw.see = see; _raw.known = false;
    if (!use) { this.ashore(out, here, h, h); return out.h; }
    // rivers and divides wander a little off their straight courses
    const N = this.noise, bend = o.warp * use, ways = o.wander || WANDER; let X = x, Y = y, Z = z, a = R / 6100, k = bend * 260 / R;
    X += k * N.noise(x * a, y * a, z * a); Y += k * N.noise(x * a + 37, y * a, z * a); Z += k * N.noise(x * a, y * a + 53, z * a);
    for (let i = 0; i < ways.length; i++) { a = R / ways[i][0]; if (see <= a * 0.5) break; k = bend * ways[i][1] / R; X += k * N.noise(x * a, y * a, z * a + 11); Y += k * N.noise(x * a + 71, y * a, z * a); Z += k * N.noise(x * a, y * a + 23, z * a); }
    k = 1 / Math.sqrt(X * X + Y * Y + Z * Z); X *= k; Y *= k; Z *= k;
    const at = locate(X, Y, Z, this.at), fine = admit(wide * FINER * LATE, see), main = this.valleys(X, Y, Z, at, fine < 1, this.r), sunk = smooth(0.6, 1, main.wet);
    let near = 0, lean = 0, gx = 0, gy = 0, gz = 0, r = main, crease = 0, above = 0, cut = 0, laid = 0;
    if (sunk < 1) {
      if (fine < 1) { near = main.h; gx = main.gx; gy = main.gy; gz = main.gz; }
      if (fine) {
        const finest = admit(wide * FINER * FINER * LATE, see), last = finest === 1, meets = see * MEETS > 0.4 * R;
        if (!last) { r = this.sides(0, X, Y, Z, at, main, see > R / 375, meets, this.t); near = mix(near, r.h, fine); lean = r.lean; gx = mix(gx, r.gx, fine); gy = mix(gy, r.gy, fine); gz = mix(gz, r.gz, fine); }
        const cell = this.tiers[0].cell, small = this.tiers[TIERS - 1].cell;
        if (finest) { const u = this.sides(1, X, Y, Z, at, main, see > R / 94, meets, this.u); if (!last) u.floor = mix(r.floor, u.floor, finest); r = u; near = mix(near, u.h, finest); lean = mix(lean, u.lean, finest); gx = mix(gx, u.gx, finest); gy = mix(gy, u.gy, finest); gz = mix(gz, u.gz, finest); }
        let sx = r.sx, sy = r.sy, sz = r.sz, sum = 0; const slope = Math.sqrt(sx * sx + sy * sy + sz * sz) + 1e-9;
        let mask = ease(round(slope * o.onset, 0.1)) * (1 - sunk), high = highland(main.steep), amp = o.strength * o.first * small * Math.min(1, 2.6 * (slope + high * Math.max(0, lean - slope))) * (0.2 + 0.8 * smooth(-10, 220, r.h));
        // (on a crest the fall line comes to nothing, however steep both sides are: by that alone the
        // ribs beside it would be lifted and the crest not, and stand over it as towers)
        // (in high mountains they run out into the valleys from far up, or each brook would
        // lie in a slot between their ends, and some of them cut through the crest)
        const out_ = 1 + 2.4 * high; amp *= 1 + 1.2 * high;
        let target = (1 - smooth(0, 0.8, r.apart)) * (1 - 0.6 * high) - (1 - smooth(0, 0.08 * small * out_, r.dell));
        const keen = smooth(0.15, 0.4, main.steep), worn = keen * (1 - smooth(RIBS[2], RIBS[3], lean)) * snowedOver(r.h, y, this.snow); k = 0.35 + 0.65 * o.assume / slope; sx *= k; sy *= k; sz *= k; let cw = 1, thin = 1; const g0 = gx, g1 = gy, g2 = gz; let ribs = 0;
        for (let i = 0; i < o.octaves; i++) {
          const g = this.gullies[i], lod = admit(g.f, see); if (!lod) { sum += amp * (1 + target) * (1 - mask); break; }
          const q = 1 / Math.sqrt(sx * sx + sy * sy + sz * sz + 1e-18); // contour direction: up x slope
          const tx = (y * sz - z * sy) * q, ty = (z * sx - x * sz) * q, tz = (x * sy - y * sx) * q; let m = mask * lod * smooth(0, 0.11 * g.length * out_, r.dell) * (1 - (i < 2 ? 1 - 0.45 * high : 1) * (1 - smooth(0, 0.8 * g.length / this.gullies[0].length, r.apart)));
          let s = 0, v = target;
          if (i > 1 && m > 1e-3 && o.comb) { if (i === 2) { a = R / 330; thin = 1 - o.comb * (1 - (0.35 + 0.65 * smooth(0.5, 0.95, lean)) * smooth(-0.3, 0.3, N.noise(x * a + 5, y * a, z * a - 9))); } m *= thin; }
          if (m > 1e-3) {
            g.at(x, y, z, here, tx, ty, tz, RIBS[4] * worn); const c = g.c, d = -g.s * TAU / g.length * amp; s = g.s;
            // straight sides and sharp ribs on steep ground, rounded elsewhere
            const wave = c + (1 - 2 * Math.acos(c * Math.cos(Math.min(RIBS[1], worn * RIBS[0] * TAU / g.length))) / Math.PI - c) * (0.15 + 0.75 * keen); v = wave * m + target * (1 - m); gx += d * tx * m; gy += d * ty * m; gz += d * tz * m;
            sx += d * tx * o.branch; sy += d * ty * o.branch; sz += d * tz * o.branch; mask = Math.pow(mask, o.detail) * ease(round(Math.abs(s) * o.onset2, c > 0 ? o.ridge : o.crease)) * lod;
          } else mask = 0;
          sum += amp * (1 + v); crease += cw * v; cw *= 0.6; target = v; if (i === 1) ribs = (gx - g0) ** 2 + (gy - g1) ** 2 + (gz - g2) ** 2;
          amp *= i === 1 ? o.gain / (1 + 0.8 * high) : o.gain;
        }
        near += sum * fine;
        const tall = high && high * smooth(TOPS[2], TOPS[3], r.h - r.bed) * (1 - sunk) * o.tops;
        if (tall > 0.5 && see > R / TOPS[0]) { a = R / TOPS[0]; const b = R / TOPS[1]; const less = admit(b, see); near += tall * (admit(a, see) * N.noise(x * a + 71, y * a, z * a) + (less && 0.35 * less * N.noise(x * b, y * b + 19, z * b))); }
        if (see > R / 680) near += this.rock(x, y, z, see, near, Math.sqrt(lean * lean + ribs), r, main.steep, cell, sunk, out);
        // rivers have laid their floors flat
        const firm = near; if (see > R / 260) near += this.ground(x, y, z, see) * this.washed(firm) * (1 - sunk) * (0.25 + 0.75 * smooth(0, 0.12 * cell, r.floor));
        const stray = strays(main.steep);
        // (it is for the beaches that one has to know from so far off)
        if (r.floor < Math.max(0.02 * cell + ASIDE * stray, near < 40 ? TOLD : FAR) && sunk < 0.5) {
          if (this.river(X, Y, Z, see, stray, main.bank, 1 - smooth(SANDS[0], SANDS[1], near))) {
            const was = near, much = admit(R / 1800, see); near = this.channel(near, r, much, out); above = near - _flow.level;
            // (the gorge below a fall is cut into the river and the ground about it alike)
            if (_flow.bare > 0 || _flow.cut > 0) { near -= much * _flow.cut; out.rock = Math.max(out.rock, _flow.bare); out.fell = _flow.bare; } cut = was - near;
          } else out.river = _flow.far;
        }
        laid = near - firm;
      }
    }
    if (sunk > 0) near += (this.broad(-1, here) - near) * sunk;
    out.gx = gx * use; out.gy = gy * use; out.gz = gz * use; const land = h * (1 - use) + near * use;
    this.ashore(out, here, land, land - laid * (1 - sunk) * use);
    if (out.rel < 1e3) {
      const part = (1 - sunk) * use, deep = above * part - out.h; out.level = -deep;
      // (filled, it lies as the ground beside it does, which the coast has lifted less than so deep a bed)
      if (deep > DROWNS[0]) { const bed = out.h + Math.min(out.rel, 0) * smooth(DROWNS[0], DROWNS[1], deep); out.h = mix(bed, this.coastal(land + cut * part, here), smooth(DROWNS[2], DROWNS[3], deep)); }
    }
    out.wet = main.wet; out.crease = crease; out.steep = main.steep; out.floor = 1e3 + ((sunk < 1 ? r.floor : 0) - 1e3) * use;   // (out at sea nobody asked for its sides)
    return out.h;
  }

  // A volcano stands on all that was there: the plain gives way under it, and its rivers end at its foot.
  heaped(x, y, z, see, out) {
    const H = this.hill, rise = H.at(x, y, z, see); if (rise <= 0) return out.h;
    const cover = smooth(COVER[0], COVER[1], rise), dry = smooth(DRIES[0], DRIES[1], rise), more = (H.w[4] - out.h) * cover + rise;
    out.h += more; out.shore += more; out.level += more; out.crease = mix(out.crease, H.rib, cover); out.rock = mix(out.rock, H.bare, cover); out.fell *= 1 - cover; out.floor = mix(out.floor, 1e3, cover);
    out.gx = mix(out.gx, H.ex * H.gu + H.nx * H.gv, cover); out.gy = mix(out.gy, H.ny * H.gv, cover); out.gz = mix(out.gz, H.ez * H.gu + H.nz * H.gv, cover);
    out.river += 90 * dry; out.rel = mix(out.rel, Math.max(out.rel, 1), dry); out.marsh *= 1 - dry; out.carr *= 1 - dry; out.fall *= 1 - dry; out.white *= 1 - dry; if (dry >= 1) { out.rel = 1e3; out.level = -1e9; out.half = 0; out.fx = out.fy = out.fz = 0; }
    return out.h;
  }

  // The water and its banks as the reaches last blended have them, into
  // `_flow`: metres from the water's edge, below zero on the water; half its
  // width; how high the water stands, and the bed or the bank over it; which
  // way it runs and how steeply it falls. Returns whether there is any near.
  // `_flow.near` is the metres from the edge as they count for what grows (SANDS).
  // `_flow.far` is how far off one is for all who only want to know that: true
  // up to FAR metres and from there on too little, but nowhere with a break.
  river(x, y, z, see, stray, bank, low) {
    const N = this.noise, R = this.R, { a, b, split, m } = _from, n = _drift, F = _flow; let known = false, close = false, rain = 1, count = 0, far = 1e5, pool = 0, pools = 0, lx = 0, ly = 0, lz = 0; F.bog = -RIM;
    for (let q = 0; q < m; q++) {
      const l = q < split ? a : b, o = _o[q], t0 = _t[q], floor = l[o + 9] + l[o + 10] * t0; if (!(l[o + 17] > 0) || !(l[o + 6] > 0) || dry(l, o)) continue;
      const code = meets(l, o), met = code !== 0, from = l[o + 25] < 0 ? l[o + 26] : l[o + 9], to = l[o + 27] < 0 ? l[o + 28] : l[o + 9] + l[o + 10], belt = mix(from, to, t0), wide = 14 + belt + WINDS * stray, bogs = Math.max(-l[o + 25], -l[o + 27], 0), reach = FAR + 3 * l[o + 17] + 1.4 * Math.max(l[o + 25], l[o + 27], 0), more = bogs && Math.max(0, 1.55 * bogs + Math.min(1.33 * RIM, bogs) - reach), told = apart(FAR + 2 * l[o + 17], l[o + 17], low), away = _d[q] + floor * bank - reach, give = GIVE * wide, most = give + 1.9 * Math.max(1, LOOP[2] * (belt * bank + WINDS * stray)) + (met ? SEEKS : 0); if (away > most + more) { far = Math.min(far, told + away); continue; }
      // into the frame of this piece: along it, and to its left
      const one = Math.sqrt(l[o + 6]), len = R / one, stop = met ? (Math.floor(Math.abs(code)) - 2) / 1000 * len : len, last = Math.min(len, stop + PAST), ux = l[o + 3] * one, uy = l[o + 4] * one, uz = l[o + 5] * one, ax = y * uz - z * uy, ay = z * ux - x * uz, az = x * uy - y * ux;
      const fall = (t) => { const fx = l[o + 11] + l[o + 14] * t, fy = l[o + 12] + l[o + 15] * t, fz = l[o + 13] + l[o + 16] * t; _down.x = fx; _down.y = fy; _down.z = fz; return fx * fx + fy * fy + fz * fz; }, all = smooth(TORRENT[0], TORRENT[1], Math.sqrt(fall(0.5)));
      const C = windings(_wind, len, (l[o + 17] + 0.5 * l[o + 18]) * (1 - 0.4 * all), 0.5 * (from + to) * bank + WINDS * stray, all, l[o + 22], l[o + 23], l[o + 24]), swing = C.amp + 0.15 * (Math.abs(C.k0) + Math.abs(C.k1)) * len, share_ = smooth(0.75, 1, away / most); if (met) C.end = stop + SEEKS;
      const beyond = (along, side, end) => { const e = Math.max(0, -along, along - end), f = Math.max(0, Math.abs(side) - swing); return Math.sqrt(e * e + f * f) - reach; };
      const left = bow(l, o, t0) / one; let px = _x[q] + l[o + 3] * t0 + ax * left, py = _y[q] + l[o + 4] * t0 + ay * left, pz = _w[q] + l[o + 5] * t0 + az * left;
      const s0 = (px * ux + py * uy + pz * uz) * R, y0 = (px * ax + py * ay + pz * az) * R, off = beyond(s0, y0, last); if (beyond(s0, y0, C.end) > give + more) { far = Math.min(far, told + mix(off, away, share_)); continue; }
      if (!known) {
        known = true;
        for (let i = 0, k = 0; i < DRIFT.length; i++) { const f = R / DRIFT[i][0], u = admit(f, see) / R; for (let c = 0; c < 3; c++, k++) n[k] = u && u * N.noise(x * f + (c === 0 ? 5 : 0), y * f + (c === 1 ? 5 : 0), z * f + (c === 2 ? 5 : 0)); const lift = n[k - 3] * x + n[k - 2] * y + n[k - 1] * z; n[k - 3] -= lift * x; n[k - 2] -= lift * y; n[k - 1] -= lift * z; }
      }
      const f2 = fall(t0), { x: fx, y: fy, z: fz } = _down; let wild = smooth(TORRENT[0], TORRENT[1], Math.sqrt(f2)); const on = wild / (f2 + 1e-12);
      for (let i = 0, k = 0; i < DRIFT.length; i++, k += 3) { const u = Math.min(DRIFT[i][1] * wide, DRIFT[i][2] * DRIFT[i][0]) * (1 - 0.6 * wild), s = on * (n[k] * fx + n[k + 1] * fy + n[k + 2] * fz); px += u * (n[k] - s * fx); py += u * (n[k + 1] - s * fy); pz += u * (n[k + 2] - s * fz); }
      const along = (px * ux + py * uy + pz * uz) * R, side = (px * ax + py * ay + pz * az) * R, out = beyond(along, side, C.end);
      if (bogs) {
        const u = clamp(along / len), marsh = mix(Math.max(0, -l[o + 25]), Math.max(0, -l[o + 27]), u) * bank, off = Math.sqrt((side - bow(l, o, u) * len) ** 2 + Math.max(0, -along, along - len) ** 2), vary = 1 + R * (MARSH.varies[0] * n[3] + MARSH.varies[1] * n[6]); let bog = inside(marsh, vary, off);
        if (bog > -RIM) {
          const bed = l[o + 7] + l[o + 8] * u, level = this.steady(bed - Math.min(bankHeight(l[o + 17] + l[o + 18] * u), Math.max(0.3, 0.5 * bed))); bog -= _raw.given * (1.6 * marsh + RIM);
          // the nearest counts by far the most for how high the water stands
          if (bog > -RIM) { const w = smooth(-RIM, 0, bog) * (100 / (off + 30)) ** 6; F.bog = Math.max(F.bog, bog); pool += w * level; pools += w; lx += w * ux; ly += w * uy; lz += w * uz; }
        }
      }
      if (out > 0) { far = Math.min(far, told + mix(mix(beyond(along, side, last), off, smooth(0.75, 1, off / give)), away, share_)); continue; }
      if (!close) {
        close = true; rain = 0.35 + 0.65 * smooth(-0.6, 0.1, this.moisture(x, y, z));
        for (let i = 0; i < EDGES.length; i++) { const f = R / EDGES[i], u = admit(f, see); _edge[i] = u && u * N.noise(x * f, y * f + 7, z * f + 3 * i); }
      }
      const F1 = fallOf(_fall, Math.round(l[o + 24] * 1023), this.salt, len, met ? stop : len, -l[o + 8], l[o + 17] + 0.5 * l[o + 18], l[o + 7], l[o + 25] !== 0 || l[o + 27] !== 0 || see <= R / 1800); if (F1.high) course(C, F1.at, _brink);
      if (count < NEAR) for (let lap = 0, at = nearest(C, along, side); lap < 2 && at >= 0 && count < NEAR; lap++, at = C.next) {
      const c = facing(C, at, along, side, _here), t = Math.min(1, c.s / len); let down = 0, aside = 0; wild = smooth(TORRENT[0], TORRENT[1], Math.sqrt(fall(t)));
      let pool = mix(0.5, c.sn * c.sn, c.w), half = (l[o + 17] + l[o + 18] * t) * rain * (1 - 0.4 * wild) * (1.08 - 0.16 * pool), edge = 0, still = 0, calm = 0, stands = 0; const own = half;
      // the lake at either end of it: as wide as an ellipse, with bays
      for (let e = 0; e < 2; e++) {
        const a = l[o + 25 + 2 * e] * smooth(0.45, 0.8, rain); if (!(a > 1)) continue; const long = Math.min(LAKES.long * a, len / 1.5), at_ = (e ? len - c.s : c.s) / long; if (at_ * long >= len) continue;
        half = Math.max(half, a * Math.sqrt(Math.max(0, 1 - at_ * at_)) * clamp(1 + 0.42 * R * n[6] + 0.30 * _edge[0] + 0.14 * _edge[1], 0.4, 1.4)); still = 1 - smooth(1, len / long, at_); calm = 1 - smooth(1, 1.5, at_); stands = this.smoothed(l[o + 26 + 2 * e]);
      }
      if (F1.high) {
        // close by it lies square to the river at its brink, and further on along it
        const bx = _brink.dx, by = _brink.dy, b = 1 / Math.sqrt(bx * bx + by * by), ex = along - _brink.x, ey = side - _brink.y, away = smooth(60, 160, Math.sqrt(ex * ex + ey * ey)); down = mix((ex * bx + ey * by) * b, c.s - F1.at, away); aside = mix((ey * bx - ex * by) * b, c.off, away);
        const wide = R / (0.2 * C.lam), u = descent(C, _brink, wild, admit(wide, see)), v = descent(C, course(C, F1.end, _last), wild, admit(wide, see)), w = descent(C, c, wild, admit(wide, see));
        half = gorge(F1, down, aside, lap ? 0 : clamp((v - w) / (v - u)), own, _edge[2], _edge[3], _edge[4], _cut).half;
      }
      wild *= 1 - calm; pool = mix(pool, 0.5, calm); for (let i = 0; i < EDGES.length; i++) edge += Math.min(EDGE[0] * EDGES[i], EDGE[1] * half + EDGE[2]) * _edge[i];
      const steps = admit(R / (0.2 * C.lam), see), share = descent(C, c, wild, steps), bed = l[o + 7] + l[o + 8] * share, room = mix(from, to, t), slope = Math.max(0, -l[o + 8] / len), r = _reach[count++];
      r.edge = Math.abs(c.off) - half - edge; r.half = half; r.own = own; r.still = still; r.calm = calm; r.level = mix(bed - Math.min(bankHeight(own), Math.max(0.3, 0.5 * bed)), stands, still); r.rel = profile(c.off, c.side, half, clamp(5 * c.turn * half, -1, 1) * (1 - calm), pool, smooth(1.5, 5, room / half) * (1 - wild) * clamp(0.85 + 1.2 * _edge[0], 0.2, 1.6), edge, wild * clamp(0.7 + c.side * (0.9 * _edge[1] + 0.9 * _edge[2]), 0.1, 1.6));
      r.fall = slope * c.fast * (1 - calm); r.white = (1 - calm) * whitewater(C, c, wild, steps, slope, half, clamp(c.off / half, -1, 1), Math.min(14, 0.9 * half) * _edge[2] + Math.min(8, half) * _edge[3] + Math.min(3, 0.5 * half) * _edge[4]); r.x = c.tx * ux + c.ty * ax; r.y = c.tx * uy + c.ty * ay; r.z = c.tx * uz + c.ty * az;
      r.cut = r.bare = 0; if (F1.high && !lap) {
        r.cut = _cut.cut; r.bare = _cut.bare; r.white = Math.max(r.white, _cut.white); r.fall = Math.max(r.fall, RUSH.fall * _cut.rush); if (r.rel < 0) r.rel *= 1 - RUSH.thin * _cut.rush; const wall = -_cut.out;
        // on the wall there is no river, only the rock behind the fall; what is too coarse to show that has a white line instead
        if (wall > -6) { const fine = admit(R / 20, see), dry = wall > 0 ? 1 : 0; r.edge = Math.max(r.edge, mix(r.edge, wall, fine)); r.rel = Math.max(r.rel, mix(r.rel, _cut.lift, fine * dry)); r.fall = Math.max(r.fall, dry); r.white = Math.max(r.white, dry); }
      }
      r.side = c.side; r.seed = Math.round(l[o + 24] * 1023); r.meets = met ? Math.round(Math.abs(code) % 1 * 1024 - 0.5) : -1; r.from = Math.sign(code); r.ends = met ? smooth(stop + PAST - 25, stop + PAST, c.s) : 0; r.far = told; r.out = smooth(0.5, 1, 1 + out / reach);
      // the other arm of a bend counts for the less the further off it is
      if (lap) { const less = Math.min(1, C.more ** 2 + 4 * (1 - Math.abs(c.side))); r.rel += RISES * less; r.edge += MERGE * less; r.seed = -2; }
      }
    }
    // one that has come to the other side of the river it ends in is no more,
    // and it goes on for long only where that is still ahead of it
    for (let i = 0; i < count; i++) {
      const r = _reach[i]; if (r.meets < 0) continue; let over = 0;
      for (let k = 0; k < count; k++) { const q = _reach[k]; if (q.seed !== r.meets) continue; r.ends = Math.min(r.ends, q.out); over = Math.max(over, smooth(0, 0.7, -q.side * r.from)); }
      r.ends = Math.max(r.ends, over);
    }
    for (let i = 0; i < count; i++) { const r = _reach[i], e = r.ends; if (e < 1) far = Math.min(far, r.far); if (e > 0) { r.ends = e * (1 - smooth(PASSED[0], PASSED[1], r.edge)); r.edge = e < 1 ? r.edge + 2.2 * e * (r.half + 3) : 1e5; r.rel = e < 1 ? r.rel + RISES * e : 1e3; } }
    F.far = far; F.pool = pools > 0 ? pool / pools : 0; if (pools > 0) { const l = 1 / Math.sqrt(lx * lx + ly * ly + lz * lz + 1e-20); F.lx = lx * l; F.ly = ly * l; F.lz = lz * l; } const stands = pools > 0 ? smooth(-RIM, 0, F.bog) : 0;
    if (!count) { if (!stands) return false; F.edge = F.near = far; F.level = F.pool; F.rel = 1e3; F.still = F.calm = F.half = F.fall = F.white = F.x = F.y = F.z = F.ends = F.cut = F.bare = 0; return true; }
    let own = 0; for (let i = 1; i < count; i++) if (_reach[i].edge < _reach[own].edge) own = i;
    const best = _reach[own], down = (r) => { let h = r.level; for (let i = 0; i < count; i++) if (_reach[i].half > 1.4 * r.half || _reach[i].seed === r.meets) h = Math.min(h, _reach[i].level + MOUTH * Math.max(0, _reach[i].edge)); return stands ? mix(h, F.pool, stands) : h; };
    F.edge = best.edge; F.near = 1e5; F.still = F.calm = F.half = F.level = F.fall = F.white = F.x = F.y = F.z = F.ends = 0; let all = 0, rel = 1e4;
    for (let i = 0; i < count; i++) {
      const r = _reach[i], h = down(r), u = 1 - (r.edge - best.edge) / MERGE, w = u > 0 ? u * u : 0; rel = Math.min(rel, r.rel + h); F.near = Math.min(F.near, apart(r.edge, r.half, low)); all += w;
      F.half += w * r.own; F.still += w * r.still; F.calm += w * r.calm; F.level += w * h; F.fall += w * r.fall; F.white += w * r.white; F.x += w * r.x; F.y += w * r.y; F.z += w * r.z; F.ends += w * r.ends;
    }
    if (all !== 1) { all = 1 / all; F.half *= all; F.still *= all; F.calm *= all; F.level *= all; F.fall *= all; F.white *= all; F.ends *= all; const l = 1 / Math.sqrt(F.x * F.x + F.y * F.y + F.z * F.z + 1e-12); F.x *= l; F.y *= l; F.z *= l; }
    F.rel = rel - F.level; F.cut = F.bare = 0; for (let i = 0; i < count; i++) { const r = _reach[i], w = 1 - r.ends; F.cut = Math.max(F.cut, r.cut * w); F.bare = Math.max(F.bare, r.bare * w); }
    return true;
  }

  // The ground with that river in it. On the water its surface is the ground,
  // and level from bank to bank; how deep it is there is kept in `out.rel`, and
  // beside it how high the bank stands that the river itself has made (the
  // floor of the valley may lie lower).
  channel(near, lie, much, out) {
    const F = _flow, high = bankHeight(F.half);
    // where it comes out onto the floor of a lower valley it runs down that
    const bog = smooth(-0.6 * RIM, 0, F.bog), over = (F.level + 0.8 * high - lie.h) * (1 - F.still) * (1 - bog) * (1 - smooth(GORGED[0], GORGED[1], F.cut)); if (over > 0) F.level -= over;
    const gone = Math.min(1, smooth(GONE[0], GONE[1], (near - F.level) * (1 - bog)) + smooth(GONE[2], GONE[3], over) + F.ends * (1 - smooth(-RIM, -0.6 * RIM, F.bog)) + F.calm * smooth(42, 58, lie.floor)), rise = Math.max(near - F.level - CLIFF, 0.12 * (lie.floor - 35)), bluff = F.calm && F.calm * smooth(-3, 1, rise); let edge = F.edge + 2.2 * gone * (F.half + 3); if (bluff > 0) edge = mix(edge, Math.max(edge, 2 * rise), bluff);
    if (over > 0) { F.fall = Math.max(F.fall, -(lie.gx * F.x + lie.gy * F.y + lie.gz * F.z) * smooth(0, 0.5, over) * (1 - F.calm)); }
    let rel = bluff > 0 ? mix(F.rel, Math.max(F.rel, 0.5 * rise), bluff) : F.rel, to = F.level; if (gone > 0) rel = mix(rel, Math.max(rel, 1), gone); if (edge > 0) rel = Math.max(rel, 0.02);
    // the floor of a marsh lies as low as the water, and higher only by its hummocks
    let river = edge + F.near - F.edge; out.marsh = out.carr = 0;
    if (F.bog > -RIM && gone < 1) {
      const was = F.level, up = this.hummocks(F, edge), dry = near - F.level, carve = 0.05 * Math.max(0, -F.bog) + 22 * smooth(0.4 * RIM, RIM, -F.bog), lies = Math.min(up + carve, Math.max(up, dry)); out.marsh = smooth(-60, 90, F.bog) * (1 - gone); out.carr = F.carr * smooth(-RIM, -0.6 * RIM, F.bog); rel += was - F.level;
      if (lies < rel) { rel = mix(lies, Math.min(rel, lies + RISES), gone); river = Math.min(river, BOGGY * rel); if (rel < 0) { const runs = 1 - smooth(0, 6, edge); F.fall *= runs; F.white *= runs; F.x *= runs; F.y *= runs; F.z *= runs; } }
      to = F.level;
    }
    if (rel > 0) { to = Math.min(near, F.level + rel); to = Math.max(to, F.level + Math.min(rel, 0.35) - 0.12 * Math.max(0, edge - 3)); if (bog > 0) to = mix(to, F.level + rel, bog * (1 - gone)); }
    out.river = Math.min(river, F.far); out.half = F.half; out.rel = rel > 0 ? rel * (1 + UNSWEPT[0] * (1 - bog) * (1 - F.still) * (1 - smooth(UNSWEPT[1], UNSWEPT[2], F.half))) : rel; out.fall = F.fall; out.white = F.white; out.fx = F.x; out.fy = F.y; out.fz = F.z;
    return mix(near, to, much * (1 - gone));
  }

  // How high the ground of a marsh stands over its water, so many metres from the edge
  // of its river, and how high that water does: into `F.level`, which was its river's
  hummocks(F, edge) {
    const { x, y, z, see } = _raw, N = this.noise, R = this.R, S = STEPS, wave = (w, i, a, b) => { const f = R / w, lod = admit(f, see); return lod && lod * N.noise(x * f + a, y * f + 13 * i, z * f + b); };
    // the pool it lies in
    this.fathom(); const high = F.level + _raw.sum * (1 - smooth(RAGGED_TO[0], RAGGED_TO[1], Math.abs(F.level))); let at = high; for (let i = 0; i < S.winds.length; i++) at += S.winds[i][1] * wave(S.winds[i][0], i, 7, 3);
    const k = Math.floor(at / S.step), f = at / S.step - k, off = smooth(3, 60, edge), dam = Math.max(smooth(S.from, S.over, f), 1 - smooth(0, S.to, f)) * off * smooth(MARSH.least, MARSH.least + 0.5, high), to = Math.max(Math.min(high, MARSH.least), S.step * (k + smooth(S.over, 1, f) - 0.46));
    F.level = mix(F.level, this.smoothed(to), off * smooth(-RIM, 0, F.bog));
    return swampGround(N, this.salt, R, x, y, z, see, F.bog, RIM, edge, F.lx, F.ly, F.lz, S.dam * dam, F);
  }

  // Bare rock on steep upper slopes: benches and cliffs where beds crop
  // out, blocks where joints part the face.
  rock(x, y, z, see, h, lean, r, steep, cell, sunk, out) {
    const o = this.options, R = this.R, N = this.noise, top = 1 - smooth(0, 1.3, r.apart);
    const bare = clamp(smooth(o.rockLo, o.rockHi, lean) + 0.45 * top * smooth(0.14, 0.36, steep)) * smooth(0, 0.06 * cell, r.floor) * (1 - sunk);
    out.rock = bare; if (bare < 0.002) return 0;
    // beds lie nearly flat where the rock is layered, and break up where it is not;
    // only a steep face shows them, on a gentle one they would read as contours
    const face = smooth(0.46, 0.86, lean), kind = face && smooth(0.0, 0.42, N.noise(x * R / 23000, y * R / 23000, z * R / 23000)), wall = face && 0.25 + 0.75 * smooth(-0.25, 0.4, N.noise(x * R / 7500, y * R / 7500 + 21, z * R / 7500));
    const high = highland(steep); let torn = 1, dip = face && 900 * (1 + 2.4 * high) * N.noise(x * R / 31000 + 5, y * R / 31000, z * R / 31000) + 60 * N.noise(x * R / 2600, y * R / 2600 + 9, z * R / 2600), add = 0;
    if (face && kind < 1) dip += (1 - kind) * (230 * N.noise(x * R / 1500, y * R / 1500, z * R / 1500 + 7) + 80 * N.noise(x * R / 520 + 3, y * R / 520, z * R / 520));
    // joints run through a whole range as planes in space, in three families, so
    // that every face breaks along the same few directions
    const own = _own, chip = o.chips ? smooth(0.62, 1.05, lean) : 1; let parts = false;
    if (o.joints && chip) for (let q = 0; q < 3; q++) { own[q] = chip * smooth(-0.15, 0.5, N.noise(x * R / 1500 + 17 * q, y * R / 1500, z * R / 1500 - 29 * q)); if (own[q] > 0.01 && o.chips) own[q] *= smooth(-0.12, 0.42, N.noise(x * R / 210 + 11 * q, y * R / 210 + 5, z * R / 210 - 13 * q)); parts ||= own[q] > 0.01; }
    if (parts) {
      const l = 1 / Math.sqrt(r.sx * r.sx + r.sy * r.sy + r.sz * r.sz + 0.012), fx = r.sx * l * lean, fy = r.sy * l * lean, fz = r.sz * l * lean;
      const w = o.straight, stray = 22 * (1 + high), qx = x * R + w * (240 * N.noise(x * R / 5200, y * R / 5200 + 3, z * R / 5200) + stray * N.noise(x * R / 340 + 9, y * R / 340, z * R / 340)), qy = y * R + w * (240 * N.noise(x * R / 5200 + 40, y * R / 5200, z * R / 5200) + stray * N.noise(x * R / 340, y * R / 340 + 31, z * R / 340)), qz = z * R + w * (240 * N.noise(x * R / 5200, y * R / 5200, z * R / 5200 + 80) + stray * N.noise(x * R / 340, y * R / 340, z * R / 340 + 57));
      // (in high mountains the great ones show less and the others do not run far, or they would rule whole faces, and the snow on them, with straight lines)
      let on = 1; if (high) { const f = R / 58, seen = admit(f, see); on = 1 - high * (1 - mix(0.35, 0.7 * smooth(-0.05, 0.25, seen ? N.noise(x * f - 7, y * f, z * f + 19) : 0), seen)); }
      for (let i = 0; i < JOINTS.length; i++) {
        const L = JOINTS[i], lod = (i < 2 ? 1 - 0.75 * high : on) * PARTED[i] * admit(R / L * 0.7, see), blur = 0.5 * R / see / L; if (!lod) break;
        for (let q = 0; q < 3; q++) { const a = AXES[q], along = fx * a[0] + fy * a[1] + fz * a[2]; if (own[q] > 0.01) add += o.joints * own[q] * lod * along * L * parting((qx * a[0] + qy * a[1] + qz * a[2]) / L, this.salt + 40 * i + q + 9, blur); }
      }
    }
    // and everywhere it is broken, more in one place than the next
    if (o.crags) {
      let sound = 0.25 + 0.95 * smooth(-0.35, 0.35, N.noise(x * R / 620, y * R / 620 + 3, z * R / 620)), rough = 0; torn = 1 - 0.8 * high * (1.2 - sound);
      for (let i = 0; i < CRAGS.length; i++) { const L = CRAGS[i][0], f = R / L, lod = admit(f, see); if (!lod) break; const n = 0.34 - Math.abs(N.noise(x * f + 23 * i, y * f + 3, z * f - 7 * i)); rough += sound * lod * L * CRAGS[i][1] * n; sound *= clamp(0.62 + 1.5 * n, 0.2, 1.15); }
      add += o.crags * rough * (0.45 + 0.55 * smooth(0.55, 1.0, lean));
    }
    for (let i = 0; i < 3; i++) { const thick = BEDS[i], lod = admit(R / thick, see); if (!lod || !face) break; add += o.beds * face * (0.06 + 0.94 * kind) * lod * torn * (i ? 0.7 : 0.8 * wall) * thick * outcrop((h + add + dip) / thick, this.salt + i); }
    return add * bare;
  }

  // A low coast is ragged, with bays, spits, lagoons and islands that the map
  // is too coarse to hold. The land hardly rises there, so that a few metres
  // move the sea for miles; a steep coast stays where it is.
  ragged(x, y, z, see, h) {
    const low = 1 - smooth(RAGGED_TO[0], RAGGED_TO[1], Math.abs(h)); return low ? h + low * this.rags(x, y, z, see) : h;
  }

  // That for the ground itself; and how high over the sea its shore counts it, into
  // `out.shore`: `flat` is as high as it lies without its swells and its rivers.
  ashore(out, here, land, flat) {
    const reach = (h) => 1 - smooth(RAGGED_TO[0], RAGGED_TO[1], Math.abs(h)), low = reach(land); if (low) this.fathom(); let h = out.h = low ? land + low * _raw.sum : land; out.shore = Math.max(h, 0); if (h >= ASHORE) return;
    const { x, y, z, see } = _raw, far = smooth(COAST[0], COAST[1], this.seaward(here)); if (far) { h = out.h = mix(h, landlocked(h), far); out.shore = Math.max(h, 0) + ASHORE * far; } if (h <= 0 || far >= 1) return;
    const by = reach(flat), over = flat + by * _raw.sum; if (over <= 0) return;
    const q = 1 / Math.sqrt(x * x + z * z + 1e-12), e = PACE / this.R, east = by * (this.rags(x - z * q * e, y, z + x * q * e, see) - _raw.sum) / PACE + (z * out.gx - x * out.gz) * -q, south = by * (this.rags(x + x * y * q * e, y - e / q, z + y * z * q * e, see) - _raw.sum) / PACE + (x * y * out.gx + y * z * out.gz) * q - out.gy / q;
    out.shore = Math.max(h, STRAND * over / (Math.sqrt(east * east + south * south) + 0.0015)) + ASHORE * far;
  }

  // The height alone of ground laid at `land`, as ashore() leaves it
  coastal(land, here) {
    const low = 1 - smooth(RAGGED_TO[0], RAGGED_TO[1], Math.abs(land)); if (low) this.fathom(); const h = low ? land + low * _raw.sum : land;
    return h >= ASHORE ? h : mix(h, landlocked(h), smooth(COAST[0], COAST[1], this.seaward(here)));
  }

  rags(x, y, z, see, from = 0, to = RAGGED.length) {
    const N = this.noise; let sum = 0;
    for (let i = from; i < to; i++) { const w = RAGGED[i], f = this.R / w[0], lod = admit(f, see); if (!lod) break; sum += lod * w[1] * N.noise(x * f + i * 17, y * f - 9, z * f + 31); }
    return sum;
  }

  // A lake is level all the same: how high to lay its water at the place kept in
  // _raw for that to make it stand so many metres high.
  smoothed(to) {
    if (Math.abs(to) > RAGGED_TO[1] + 40) return to; this.fathom(); return unragged(to, _raw.sum);
  }
  fathom() { if (!_raw.known) { _raw.known = true; _raw.bays = this.rags(_raw.x, _raw.y, _raw.z, _raw.see, 0, BAYS); _raw.sum = _raw.bays + this.rags(_raw.x, _raw.y, _raw.z, _raw.see, BAYS); } }

  // How high the water of a marsh stands whose river would stand at `h`: only the widest
  // of all bays go with it, since the others would tilt it on such flat land
  steady(h) {
    this.fathom(); const to = h + _raw.bays * (1 - smooth(RAGGED_TO[0], RAGGED_TO[1], Math.abs(h))); _raw.given = smooth(MARSH.gives[0], MARSH.gives[1], -to); return this.smoothed(mix(Math.max(to, MARSH.least), to, _raw.given));
  }

  washed(h) {
    const low = 1 - smooth(RAGGED_TO[0], RAGGED_TO[1], Math.abs(h)); if (low) this.fathom();
    return mix(WASHED[2], 1, smooth(WASHED[0], WASHED[1], Math.abs(low ? h + low * _raw.sum : h)));
  }

  // Uneven ground: swells and hummocks no slope accounts for.
  ground(x, y, z, see) {
    const N = this.noise; let sum = 0;
    for (let i = 0; i < SWELLS.length; i++) { const w = SWELLS[i], f = this.R / w[0], lod = admit(f, see); if (!lod) break; sum += lod * w[1] * N.noise(x * f + i * 13, y * f, z * f); }
    return sum * this.options.ground;
  }
}

export const CRAGS = [[118, 0.17], [53, 0.19], [24, 0.20], [11, 0.17], [5, 0.13]];
export const BEDS = [270, 78, 21], SWELLS = [[260, 3.2], [97, 1.3], [36, 0.5], [13, 0.17], [4.6, 0.06]];
// Lengths, and how far the ground rises and falls over them, up to these heights
export const RAGGED = [[86000, 19], [37000, 13], [16000, 8.5], [7000, 5.2], [3100, 3], [1400, 1.5]], RAGGED_TO = [10, 80], BAYS = 3;
const PIECES = LOCAL + MOST, scratch = () => new Float64Array(PIECES);
const _a = {}, _c = {}, _e = {}, _n = {}, _p = {}, _low = { h: 0, q: 0, foot: 0, base: 1, more: 0 }, _pair = [0, 0, 0], _wx = [0, 0, 0, 0], _wy = [0, 0, 0, 0], _l = new Float64Array(LOCAL * STRIDE), _s = new Float64Array(PIECES * STRIDE), _at = new Float64Array(PIECES * 5), _at2 = new Float64Array(PIECES * 5), _off = new Float64Array(PIECES), _least = new Float64Array(5), _least2 = new Float64Array(5);
// How high a hollow far from the sea lies: that has no way in, and fills none of them.
// (seen from high up the sea is painted over whatever its swash would reach, 0.85 m)
const landlocked = (h) => 0.5 * (h + 1.2 + Math.sqrt((h - 1.2) * (h - 1.2) + 0.64));
// The height that RAGGED, being `sum` there, lifts to `to`: ragged() backwards
function unragged(to, sum) {
  let h = to; const wide = RAGGED_TO[1] - RAGGED_TO[0];
  for (let i = 0; i < 4; i++) { const t = clamp((Math.abs(h) - RAGGED_TO[0]) / wide); h -= (h + sum * (1 - t * t * (3 - 2 * t)) - to) / Math.max(0.3, 1 - Math.sign(h) * sum * 6 * t * (1 - t) / wide); }
  return h;
}
const _raw = { x: 0, y: 0, z: 0, see: 0, sum: 0, known: false };
const _from = { a: null, b: null, split: 0, m: 0 }, _down = { x: 0, y: 0, z: 0 }, _drift = new Float64Array(3 * DRIFT.length), _fall = { high: 0 }, _brink = {}, _last = {}, _cut = {}, _edge = new Float64Array(EDGES.length), _wind = {}, _here = {}, _own = [0, 0, 0];
// so many pieces of rivers may meet in one place, and beyond so many metres nobody asks how far it is to a hair
export const NEAR = 8, FAR = 60;
// A metre more or less of a marsh's ground over the water is as much to what grows
// there as so many metres from the water's edge
export const BOGGY = 3;
const flow = () => ({ edge: 0, near: 0, half: 0, own: 0, still: 0, calm: 0, bog: 0, carr: 0, pool: 0, lx: 1, ly: 0, lz: 0, level: 0, rel: 0, fall: 0, white: 0, x: 0, y: 0, z: 0, side: 0, seed: 0, meets: -1, from: 0, ends: 0, far: 0, out: 0 }), _flow = flow(), _reach = Array.from({ length: NEAR }, flow), _meet = { at: 2, side: 0, seed: 0 }, _ball = new Float64Array(LOCAL / 3), _brooks = new Int32Array(LOCAL / 3), _rivers = new Int32Array(9), _cells = new Int32Array(LOCAL / 3), _about = new Int32Array(LOCAL / 3 * 10);
// Whether one piece of a brook crosses a piece of another, or of a river
// (`sure`): the first of them along it is kept. Looked for in so many parts of
// that, as no two cross twice within one.
export const CUTS = 3;
// (where one brook ends another begins, at one height: by less than STEP it does not lie lower, or
// the last digit would tell whether the next one is dry from there on, which the card, in single
// precision, and who stands there seldom agreed on: metres of ground)
export const STEP = 0.05;
function meeting(s, o, r, e, sure) {
  const X = s[o], Y = s[o + 1], Z = s[o + 2], dx = s[o + 3], dy = s[o + 4], dz = s[o + 5], l2 = s[o + 6], lx = Y * dz - Z * dy, ly = Z * dx - X * dz, lz = X * dy - Y * dx, px = r[e] - X, py = r[e + 1] - Y, pz = r[e + 2] - Z, ex = r[e + 3], ey = r[e + 4], ez = r[e + 5];
  // the straight line of the other as this one sees it: along its own, and to the left
  const a0 = (px * dx + py * dy + pz * dz) * l2, b0 = (px * lx + py * ly + pz * lz) * l2, a1 = (ex * dx + ey * dy + ez * dz) * l2, b1 = (ex * lx + ey * ly + ez * lz) * l2;
  const most = 0.15 * (Math.abs(s[o + 22]) + Math.abs(s[o + 23]) + (Math.abs(r[e + 22]) + Math.abs(r[e + 23])) * (Math.abs(a1) + Math.abs(b1)));
  if (Math.min(b0, b0 + b1) > most || Math.max(b0, b0 + b1) < -most || Math.min(a0, a0 + a1) > 1 + most || Math.max(a0, a0 + a1) < -most) return;
  // how far to the left of this one it is, once it has come to t: where that changes sign they cross
  const along = (t) => a0 + a1 * t - b1 * bow(r, e, t), off = (t) => b0 + b1 * t + a1 * bow(r, e, t) - bow(s, o, clamp(along(t)));
  for (let q = 0, f0 = off(0); q < CUTS; q++) {
    let t0 = q / CUTS, t1 = (q + 1) / CUTS, f1 = off(t1); const next = f1, side = f1 > f0 ? 1 : -1;
    if (f0 * f1 < 0 || f1 === 0) {
      let t = t1; for (let k = 0; k < 3 && f1 !== f0; k++) { t = t0 + (t1 - t0) * f0 / (f0 - f1); const f = off(t); if (f * f0 > 0) { t0 = t; f0 = f; } else { t1 = t; f1 = f; } }
      const at = along(t); if (at >= 0 && at < Math.min(1, _meet.at) && (sure || s[o + 7] + s[o + 8] * at > r[e + 7] + r[e + 8] * t + STEP)) { _meet.at = at; _meet.side = side; _meet.seed = r[e + 24]; }
    }
    f0 = next;
  }
}
const _z = scratch(), _b = scratch(), _t = scratch(), _d = scratch(), _g = scratch(), _k = scratch(), _x = scratch(), _y = scratch(), _w = scratch(), _o = new Int32Array(PIECES);
