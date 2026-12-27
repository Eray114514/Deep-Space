// A blade in space: the flat leaf of leaf-form.js folded along its midrib,
// arched toward its tip, curled at the edge, rippled and twisted. The mesh is
// a strip that follows the outline closely; the maps cut the edge itself.
import { LEAF_FORMS, leafLines } from './leaf-form.js';

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (x) => { const t = clamp(x); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

// Columns to a side and rows for each level: what stands before the face,
// within reach, a few steps off, and across a clearing.
export const BLADE_LEVELS = [
  { cols: 3, rows: 8 },
  { cols: 2, rows: 4 },
  { cols: 1, rows: 2 },
  { cols: 1, rows: 1 },
];

const hulls = new Map();
// The width of a leaf at 33 heights, both sides, from the lines it is drawn by.
function hullOf(kind, individual) {
  const key = kind + individual;
  if (hulls.has(key)) return hulls.get(key);
  const lines = leafLines(kind, individual), form = lines.form, [, y0, , h] = form.frame;
  const N = 48, left = new Float32Array(N + 1).fill(0), right = new Float32Array(N + 1).fill(0);
  let low = 1, high = 0;
  const mark = (x, y, r = 0) => {
    low = Math.min(low, y - r); high = Math.max(high, y + r);
    const i0 = clamp(Math.floor((y - r - y0) / h * N), 0, N), i1 = clamp(Math.ceil((y + r - y0) / h * N), 0, N);
    for (let i = i0; i <= i1; i++) {
      const dy = (y0 + i / N * h) - y, reach = r ? Math.sqrt(Math.max(0, r * r - Math.max(0, Math.abs(dy) - h / N) ** 2)) : 0;
      left[i] = Math.min(left[i], x - reach); right[i] = Math.max(right[i], x + reach);
    }
  };
  if (lines.caps) for (const c of lines.caps) for (let k = 0; k <= 12; k++) {
    const t = k / 12, r = mix(c.ra, c.rb, smooth(t)) + form.lobes.blend * 0.26 + form.wander * 0.1;
    mark(mix(c.a[0], c.b[0], t), mix(c.a[1], c.b[1], t), r);
  }
  else for (const edge of lines.edges) for (const p of edge) mark(p[0], p[1]);
  const hull = { left, right, low, high, y0, h, N, rib: lines.rib };
  hulls.set(key, hull);
  return hull;
}

// The widest the leaf gets between two heights.
function reachBetween(side, hull, a, b) {
  const i0 = clamp(Math.floor((a - hull.y0) / hull.h * hull.N), 0, hull.N), i1 = clamp(Math.ceil((b - hull.y0) / hull.h * hull.N), 0, hull.N);
  let r = 0;
  for (let i = i0; i <= i1; i++) r = Math.max(r, Math.abs(side[i]));
  return r;
}

/**
 * Where a point of the flat blade goes. `bend`:
 *   fold    each half raised from flat, radians (negative hangs)
 *   curl    how fast a half turns down again toward its edge
 *   arch    how far the tip has turned down by the end of the midrib
 *   ripple  height of the waves along the edge, and `waves` of them, `phase`
 *   twist   turn of the tip about the midrib
 */
export function bladePoint(x, y, bend, rib = 0) {
  // (a leaf drawn out to a point goes on past the length it is named by, as far as its map does)
  const c = Math.abs(x - rib), s = x < rib ? -1 : 1, t = clamp(y, -0.1, 1.2);
  const lift = bend.fold * (1.12 - 0.4 * t) - bend.curl * c;
  const wave = bend.ripple * smooth(c / 0.34) * Math.sin(6.2832 * bend.waves * t + bend.phase + (s > 0 ? 1.9 : 0));
  // the ears of a heart-shaped base stand up a little round the stalk
  const cup = 0.16 * smooth((0.16 - t) / 0.26) * c;
  let across = s * c * Math.cos(lift) + rib, up = c * Math.sin(lift) + wave + cup;
  const turn = bend.twist * t, ct = Math.cos(turn), st = Math.sin(turn);
  [across, up] = [across * ct - up * st, across * st + up * ct];
  // the midrib turns down more and more along its length
  const steps = 6; let cy = 0, cz = 0;
  const angle = (v) => bend.arch * Math.sign(v) * Math.abs(v) ** 1.5 + bend.sag * v;
  for (let i = 0; i < steps; i++) { const a = angle(t * (i + 0.5) / steps); cy += Math.cos(a) * t / steps; cz -= Math.sin(a) * t / steps; }
  const a = angle(t);
  return [across, cy + Math.sin(a) * up, cz + Math.cos(a) * up];
}

/**
 * A blade some pixels long: two triangles that meet along its midrib, as large as the
 * leaf. Laid out as bladeMesh does it, without a place in the maps.
 */
export function bladeFlake(kind, individual, bend) {
  const hull = hullOf(kind, individual), E = 0.02;
  let left = 0, right = 0, high = 0;
  for (let i = 0; i <= hull.N; i++) { const l = -hull.left[i], r = hull.right[i]; left += l; right += r; high += (l + r) * (hull.y0 + i / hull.N * hull.h); }
  // (each half has the area of its half of the leaf, and is widest where the leaf has its middle)
  const long = hull.high - hull.low, each = 2 * hull.h / hull.N / long, t = high / (left + right);
  // One triangle, as long as the leaf and as large, about the same middle (that of the kite through its
  // two ends and its widest place). Lit at its corners, a flake costs by how many it has.
  const foot = (hull.low + hull.high + t - long) / 3, rib = hull.rib(foot + long / 3);
  const flat = [[rib - left * each, foot], [rib + right * each, foot], [hull.rib(hull.high), foot + long]];
  const points = [], normals = [], along = [];
  for (const [x, far] of flat) {
    // (bladePoint knows no further: past its ends a leaf has no direction)
    const y = clamp(far, -0.1 + E, 1.2 - E);
    const at = (dx, dy) => bladePoint(x + dx, y + dy, bend, hull.rib(y + dy)), dy = sub(at(0, E), at(0, -E));
    points.push(at(0, 0)); normals.push(norm(cross(sub(at(E, 0), at(-E, 0)), dy))); along.push(norm(dy));
  }
  // (a leaf that hangs over its rib has more skin than the triangle that spans it: grown by as much)
  const kite = [[hull.rib(hull.low), hull.low], [-left * each, t], [right * each, t], [hull.rib(hull.high), hull.high]].map(([x, y]) => bladePoint(x, y, bend, hull.rib(y)));
  const skin = (a, b, c) => Math.hypot(...cross(sub(b, a), sub(c, a))), middle = [0, 1, 2].map((k) => (points[0][k] + points[1][k] + points[2][k]) / 3);
  const grow = Math.sqrt((skin(kite[0], kite[3], kite[1]) + skin(kite[0], kite[2], kite[3])) / skin(...points));
  return { points: points.map((p) => p.map((v, k) => middle[k] + (v - middle[k]) * grow)), normals, along, flat, index: [0, 1, 2] };
}

/**
 * The same of a leaf as long as an arm, which is no flake at any distance its veins are not to be seen
 * from: folded, arched, and with an outline of its own, as wide at each of `rows` as the leaf is there.
 */
export function bladePaddle(kind, individual, bend, rows) {
  const hull = hullOf(kind, individual), E = 0.02, points = [], normals = [], along = [], flat = [], index = [];
  const put = (x, y) => {
    const at = (dx, dy) => bladePoint(x + dx, y + dy, bend, hull.rib(y + dy)), dy = sub(at(0, E), at(0, -E));
    points.push(at(0, 0)); normals.push(norm(cross(sub(at(E, 0), at(-E, 0)), dy))); along.push(norm(dy)); flat.push([x, y]);
  };
  const edge = (side, y) => { const i = clamp((y - hull.y0) / hull.h * hull.N, 0, hull.N - 1), k = Math.floor(i); return mix(side[k], side[k + 1], i - k); };
  put(hull.rib(hull.low), hull.low);
  for (const t of rows) { const y = mix(hull.low, hull.high, t); put(edge(hull.left, y), y); put(hull.rib(y), y); put(edge(hull.right, y), y); }
  put(hull.rib(hull.high), hull.high);
  index.push(0, 2, 1, 0, 3, 2);
  for (let j = 0; j + 1 < rows.length; j++) for (const k of [1, 2]) { const a = 3 * j + k; index.push(a, a + 1, a + 4, a, a + 4, a + 3); }
  const last = 3 * rows.length - 2, tip = last + 3;
  index.push(last, last + 1, tip, last + 1, last + 2, tip);
  return { points, normals, along, flat, index };
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** One blade at a level: points, upper-face normals, the way of the midrib, and where in the maps. */
export function bladeMesh(kind, individual, bend, level) {
  const { cols, rows } = BLADE_LEVELS[level], hull = hullOf(kind, individual), [fx, fy, fw, fh] = LEAF_FORMS[kind].frame;
  const points = [], normals = [], along = [], uv = [], index = [], span = 2 * cols + 1;
  const y = Array.from({ length: rows + 1 }, (_, j) => {
    const u = j / rows;
    // rows crowd toward the two ends, where the outline turns quickest
    return mix(hull.low - 0.004, hull.high + 0.004, rows > 2 ? mix(u, 0.5 - 0.5 * Math.cos(Math.PI * u), 0.45) : u === 0.5 ? 0.46 : u);
  });
  const E = 0.004;
  for (let j = 0; j <= rows; j++) {
    const t = y[j], rib = hull.rib(t);
    // Every edge of the strip has to clear the outline between its rows, and no more than that.
    const reach = [hull.left, hull.right].map((side) => {
      const down = j ? mix(y[j - 1], t, rows > 4 ? 0.42 : 0.25) : t, up = j < rows ? mix(t, y[j + 1], rows > 4 ? 0.58 : 0.75) : t;
      const near = reachBetween(side, hull, down, up);
      return near * (rows > 4 ? 1.015 : 1.03) + 0.006;
    });
    for (let i = -cols; i <= cols; i++) {
      const w = i / cols, x = rib + (i < 0 ? w * reach[0] : w * reach[1]) - (i ? rib * Math.abs(w) : 0);
      const p = bladePoint(x, t, bend, rib), dx = sub(bladePoint(x + E, t, bend, rib), bladePoint(x - E, t, bend, rib)), dy = sub(bladePoint(x, t + E, bend, hull.rib(t + E)), bladePoint(x, t - E, bend, hull.rib(t - E)));
      points.push(p); normals.push(norm(cross(dx, dy))); along.push(norm(dy));
      uv.push([clamp((x - fx) / fw), clamp((t - fy) / fh)]);
    }
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i < span - 1; i++) {
    const a = j * span + i, b = a + 1, c = a + span, d = c + 1;
    // diagonals run up and out from the midrib, the way the side veins do
    if (i < cols) index.push(a, b, c, b, d, c); else index.push(a, b, d, a, d, c);
  }
  return { points, normals, along, uv, index };
}
