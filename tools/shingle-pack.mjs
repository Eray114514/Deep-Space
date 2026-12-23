// Lays the stones of a shingle bar, one on another, in tiles that fit side by
// side any way round: every tile of large stones has the same along its edges.
// The gravel between them (src/shingle-bed.js) is one tile, which fits itself.
//
// A stone is let fall where it comes to lie lowest among a few places tried,
// tilted as the stones under it lie: the large ones first, and what is small
// finds the gaps between them.
import { SHINGLE_LEAST, SHINGLE_LOW } from '../src/shingle-bed.js';

export const TILE = 2.4;
const GRID = 600, STEP = TILE / GRID;

export function mulberry(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Stones of all sizes by the ground they cover, as counts: widths in metres.
function sizes(random, { median, spread, least, most, cover }) {
  const bins = 60, widths = [], counts = [];
  let total = 0;
  for (let i = 0; i < bins; i++) {
    const w = least * (most / least) ** ((i + 0.5) / bins), area = Math.exp(-0.5 * (Math.log(w / median) / spread) ** 2);
    widths.push(w); counts.push(area); total += area;
  }
  const out = [];
  for (let i = 0; i < bins; i++) {
    const exact = counts[i] / total * cover / (0.25 * Math.PI * widths[i] ** 2 * 1.38), whole = Math.floor(exact) + Number(random() < exact % 1);
    for (let k = 0; k < whole; k++) out.push(widths[i] * (most / least) ** ((random() - 0.5) / bins));
  }
  return out;
}

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

class Bed {
  constructor(from) {
    this.top = from ? from.top.slice() : new Float32Array(GRID * GRID);
    this.whose = from ? from.whose.slice() : new Int32Array(GRID * GRID).fill(-1);
    this.stones = from ? from.stones.slice() : [];
  }

  // How a stone would lie here: how high, and how it leans
  lie(u, v, a, b, c, turn) {
    const { top } = this, reach = Math.ceil(a / STEP), cu = Math.cos(turn), su = Math.sin(turn), iu = Math.floor(u / STEP), iv = Math.floor(v / STEP);
    let n = 0, sh = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxh = 0, syh = 0, sxy = 0;
    for (let j = -reach; j <= reach; j++) for (let i = -reach; i <= reach; i++) {
      const x = (iu + i + 0.5) * STEP - u, y = (iv + j + 0.5) * STEP - v, p = (x * cu + y * su) / a, q = (y * cu - x * su) / b, r = p * p + q * q;
      if (r >= 0.92) continue;
      const h = top[((iv + j + GRID) % GRID) * GRID + (iu + i + GRID) % GRID];
      n++; sh += h; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sxh += x * h; syh += y * h;
    }
    if (n < 3) return { z: top[((iv + GRID) % GRID) * GRID + (iu + GRID) % GRID] + c * 0.5, gx: 0, gy: 0 };
    const vx = sxx - sx * sx / n, vy = syy - sy * sy / n, cxy = sxy - sx * sy / n, cx = sxh - sx * sh / n, cy = syh - sy * sh / n, det = vx * vy - cxy * cxy;
    let gx = det > 1e-18 ? (cx * vy - cy * cxy) / det : 0, gy = det > 1e-18 ? (cy * vx - cx * cxy) / det : 0;
    const lean = Math.hypot(gx, gy), most = 0.42; if (lean > most) { gx *= most / lean; gy *= most / lean; }
    gx *= 0.85; gy *= 0.85;
    let m = 0, mm = 0;
    for (let j = -reach; j <= reach; j++) for (let i = -reach; i <= reach; i++) {
      const x = (iu + i + 0.5) * STEP - u, y = (iv + j + 0.5) * STEP - v, p = (x * cu + y * su) / a, q = (y * cu - x * su) / b, r = p * p + q * q;
      if (r >= 0.92) continue;
      const z = top[((iv + j + GRID) % GRID) * GRID + (iu + i + GRID) % GRID] - gx * x - gy * y + c * Math.sqrt(1 - r);
      m += z; mm += z * z;
    }
    m /= n; const deviation = Math.sqrt(Math.max(0, mm / n - m * m));
    return { z: m + 0.75 * deviation, gx, gy };
  }

  put(u, v, a, b, c, turn, { z, gx, gy }, seed) {
    const { top, whose, stones } = this, reach = Math.ceil(a / STEP), cu = Math.cos(turn), su = Math.sin(turn), iu = Math.floor(u / STEP), iv = Math.floor(v / STEP), id = stones.length;
    let cells = 0;
    for (let j = -reach; j <= reach; j++) for (let i = -reach; i <= reach; i++) {
      const x = (iu + i + 0.5) * STEP - u, y = (iv + j + 0.5) * STEP - v, p = (x * cu + y * su) / a, q = (y * cu - x * su) / b, r = p * p + q * q;
      if (r >= 0.92) continue;
      const at = ((iv + j + GRID) % GRID) * GRID + (iu + i + GRID) % GRID, h = z + gx * x + gy * y + c * Math.sqrt(1 - r); cells++;
      if (h > top[at]) { top[at] = h; whose[at] = id; }
    }
    stones.push({ u, v, z, a, b, c, turn, gx, gy, seed, cells, edge: this.edge });
  }

  fill(random, list, tries, place) {
    for (const width of list) {
      const b = width / 2, a = b * (1.12 + 0.55 * random() ** 1.4), c = b * (0.40 + 0.36 * random()), many = Math.max(2, Math.round(tries * (width < 0.03 ? 1.6 : 1)));
      let best = null;
      for (let t = 0; t < many; t++) {
        const at = place(random, a); if (!at) continue;
        const turn = random() * Math.PI, lie = this.lie(at[0], at[1], a, b, c, turn), low = lie.z + 0.4 * c;
        if (!best || low < best.low) best = { low, at, turn, lie };
      }
      // what is heavy has worked its way down between the others, which lie against it
      if (best) { best.lie.z -= 0.42 * c * smooth(0.03, 0.09, b); this.put(best.at[0], best.at[1], a, b, c, best.turn, best.lie, Math.floor(random() * 16777216)); }
    }
  }
}

// How far in from an edge all tiles have the same stones: a line that winds, so
// that nothing straight is left to see. t: along the edge, side: which of the four.
const DEEPEST = 0.19;
function shared(t, side) {
  const w = 2 * Math.PI * t / TILE;
  return 0.11 + 0.045 * Math.sin(3 * w + 1.7 * side) + 0.03 * Math.sin(7 * w + 2.9 * side + 1);
}
const isShared = (u, v) => u < shared(v, 0) || TILE - u < shared(v, 1) || v < shared(u, 2) || TILE - v < shared(u, 3);

// What the beds are made of: two of mixed stones, one with great ones among them,
// and one of gravel.
const KINDS = [
  { median: 0.080, spread: 0.62, most: 0.26 },
  { median: 0.066, spread: 0.58, most: 0.17 },
  { median: 0.027, spread: 0.46, most: 0.062, least: 0.011, alone: true },
];
const LEAST = 0.013, LAYERS = 2.1, GROUND = -SHINGLE_LOW;

/** The beds, which fit together: the stones of each, the widest first, and how high their tops lie. */
export function packBeds(seed = 38) {
  const random = mulberry(seed), area = TILE * TILE;
  let strip = 0; for (let i = 0; i < GRID * GRID; i++) strip += Number(isShared((i % GRID + 0.5) * STEP, (Math.floor(i / GRID) + 0.5) * STEP)) / (GRID * GRID);
  const inside = (random_, a) => {
    for (let k = 0; k < 9; k++) {
      const u = random_() * TILE, v = random_() * TILE;
      if (Math.min(u, v, TILE - u, TILE - v) > a && !isShared(u, v)) return [u, v];
    }
    return null;
  };
  // (more of them at the very edge: no stone of a single bed comes to lie there)
  const along = (random_) => {
    for (;;) {
      const w = ((random_() - random_()) * DEEPEST + TILE) % TILE, t = random_() * TILE, [u, v] = random_() < 0.5 ? [w, t] : [t, w];
      if (isShared(u, v)) return [u, v];
    }
  };
  const order = (list, jitter, random_) => list.map((w) => [w * Math.exp(jitter * (random_() - 0.5)), w]).sort((p, q) => q[0] - p[0]).map((p) => p[1]);
  const mix = ({ median, spread, most, least: own = LEAST }, cover, limit, least = own) => ({ median: Math.min(median, limit * 0.6), spread, least, most: Math.min(most, limit), cover });
  const base = new Bed(), common = { median: 0.062, spread: 0.6, most: 0.15 }; base.edge = true;
  base.fill(random, order(sizes(random, mix(common, area * strip * 1.5, 0.07, 0.02)), 3, random), 4, along);
  base.fill(random, order(sizes(random, mix(common, area * strip * 1.35, 1)), 0.9, random), 9, along);
  return KINDS.map((kind, k) => {
    const own = mulberry(seed * 7919 + k * 104729 + 1), bed = new Bed(kind.alone ? null : base), rest = kind.alone ? area : area * (1 - strip); bed.edge = false;
    const place = kind.alone ? (random_) => [random_() * TILE, random_() * TILE] : inside;
    bed.fill(own, order(sizes(own, mix(kind, rest * (LAYERS - 1), 0.09, kind.alone ? 0.016 : 0.02)), 3, own), 4, place);
    bed.fill(own, order(sizes(own, mix(kind, rest * 1.2, 1)), 0.8, own), kind.alone ? 6 : 10, place);
    const seen = new Int32Array(bed.stones.length); for (const id of bed.whose) if (id >= 0) seen[id]++;
    bed.stones.forEach((s, i) => { s.shown = seen[i] / Math.max(1, s.cells); });
    // The ground runs where a fifth of them lies lower, for both beds of large ones where their edges do
    const levels = Float32Array.from(bed.top).sort(), at = (q) => levels[Math.floor(q * (levels.length - 1))], ground = kind.alone ? at(0.2) : GROUND;
    return { stones: bed.stones.filter((s) => s.shown > 0.015).sort((p, q) => q.b - p.b).map((s) => ({ ...s, z: s.z - ground })), levels: [0.02, 0.1, 0.25, 0.4, 0.5, 0.75, 0.9, 0.98, 1].map(at), placed: bed.stones.length, top: bed.top };
  });
}

if (process.argv[1]?.endsWith('shingle-pack.mjs')) {
  const started = performance.now(), beds = packBeds();
  for (const { stones, levels, placed } of beds) console.log(placed, 'laid', stones.length, 'seen', stones.filter((s) => s.b > 0.05).length, 'over 10 cm', stones.filter((s) => s.b >= SHINGLE_LEAST).length, 'listed', stones.filter((s) => s.edge).length, 'on the edge; levels cm', levels.map((v) => (v * 100).toFixed(1)).join(' '));
  // how high they lie by how far from the edge: no step may show there
  for (const { top } of beds) {
    const sum = new Float64Array(12), n = new Float64Array(12);
    top.forEach((h, i) => { const x = i % GRID, y = Math.floor(i / GRID), d = Math.min(x, y, GRID - 1 - x, GRID - 1 - y), k = Math.min(11, Math.floor(d * STEP / 0.03)); sum[k] += h; n[k]++; });
    console.log('by 3 cm from the edge, cm:', Array.from(sum, (v, k) => (100 * v / n[k]).toFixed(1)).join(' '));
  }
  console.log((performance.now() - started).toFixed(0), 'ms');
}
