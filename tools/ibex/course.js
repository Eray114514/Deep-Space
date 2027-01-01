// A mountain to ride down, for tools/ibex-lab.html: some 3 km of it, falling to -Z. In turn a
// start, a trail with walls in its bends, jumps, stones, a climb of 65 degrees, a face of 81,
// six cliffs one under another, a gorge to be flown over, the edge of a narrow ridge, and tight bends
// between rocks down to the meadow.
const { sin, cos, max, min, abs, floor, hypot, sqrt, PI, sign, tan } = Math;
const clamp = (x, a, b) => min(b, max(a, x)), lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const D = PI / 180;

function hash(i, j) { let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; }
function bumps(x, z) {
  const i = floor(x), j = floor(z), u = x - i, v = z - j, a = u * u * u * (u * (u * 6 - 15) + 10), b = v * v * v * (v * (v * 6 - 15) + 10);
  const p = hash(i, j), q = hash(i + 1, j), r = hash(i, j + 1), s = hash(i + 1, j + 1);
  return (p + (q - p) * a + (r - p) * b + (p - q - r + s) * a * b) * 2 - 1;
}

// The line down it, told as so many metres at such a slope, with an arc of so wide a radius into each
const WAY = [
  ['start', 64, -3, 60], ['flow', 600, -8.5, 120], ['jumps', 600, -9.5, 160], ['stones', 210, -13, 160], ['dip', 40, -17, 70],
  ['valley', 34, 0, 60], ['climb', 70, 65, 30], ['saddle', 66, -3, 10], ['face', 84, -81, 13], ['foot', 60, 9, 42], ['cliffs', 330, -4, 300], ['run-in', 90, -16, 70], ['ramp', 9, 19, 46], ['far side', 51, -11, .3], ['landing', 120, -25, 60], ['ridge', 190, -7, 90], ['bends', 330, -14, 90], ['meadow', 300, -6, 160],
];
const CELL = .125, table = [], SECTIONS = {};
{
  // by arc length, then read off at even steps ahead
  let d = 0, y = 0, a = WAY[0][2] * D; const line = [[0, 0]], ds = .05, go = (angle) => { d += cos(angle) * ds; y += sin(angle) * ds; line.push([d, y]); };
  for (const [name, long, slope, wide] of WAY) {
    const to = slope * D, arc = abs(to - a) * wide, from = a; for (let s = 0; s < arc; s += ds) go(lerp(from, to, smooth(0, 1, s / arc))); a = to;
    SECTIONS[name] = { from: d }; for (let s = 0; s < long; s += ds) go(a); SECTIONS[name].to = d;
  }
  let k = 0; for (let at = 0; at < d; at += CELL) { while (line[k + 1][0] < at) k++; const [d0, y0] = line[k], [d1, y1] = line[k + 1]; table.push(y0 + (y1 - y0) * (at - d0) / max(d1 - d0, 1e-9)); }
}
const LONG = (table.length - 1) * CELL;
function profile(d) {
  if (d <= 0) return -d * .05; const u = d / CELL, i = floor(u); if (i + 2 >= table.length) return table[table.length - 1] - (d - LONG) * .12;
  const f = u - i, p = table[max(0, i - 1)], q = table[i], r = table[i + 1], s = table[i + 2]; return q + .5 * f * (r - p + f * (2 * p - 5 * q + 4 * r - s + f * (3 * (q - r) + s - p)));
}

/** The line across it: it winds through the first part, and from the stones on it goes straight. */
const WIND = [SECTIONS.flow.from + 10, SECTIONS.flow.to - 20];
const R = SECTIONS.ridge, TIGHT = SECTIONS.bends, TURNS = { out: 12, long: 18.5 };
export const middle = (z) => { const d = max(0, -z), w = smooth(WIND[0], WIND[0] + 70, d) * (1 - smooth(WIND[1] - 60, WIND[1] + 30, d)), g = smooth(WIND[1], WIND[1] + 120, d) * (1 - smooth(SECTIONS.jumps.to - 90, SECTIONS.jumps.to + 30, d));
  return w * (15.5 * sin((d + 14 * sin(d / 71)) / 18.6) + 3 * sin(d / 47)) + g * 5 * sin((d - WIND[1]) / 58) + smooth(R.from, R.from + 40, d) * (1 - smooth(R.to - 40, R.to, d)) * 2.6 * sin((d - R.from) / 26)
    + smooth(TIGHT.from, TIGHT.from + 26, d) * (1 - smooth(TIGHT.to - 30, TIGHT.to, d)) * TURNS.out * sin((d - TIGHT.from) / TURNS.long) + smooth(SECTIONS.meadow.from - 10, SECTIONS.meadow.from + 90, d) * 15 * sin((d - SECTIONS.meadow.from) / 44); };
const bend = (z) => (middle(z - 3) + middle(z + 3) - 2 * middle(z)) / 9;

// What there is to jump off: how far on, how high, how long the way up, how long it is on top, how long the way down, how wide
const J = SECTIONS.jumps.from;
export const KICKERS = [[22, .7, 7, 5, 10, 4], [76, 1.1, 8, 9, 12, 4], [140, 1.6, 9.5, 13, 14, 4.4], [212, 2.2, 11, 16, 16, 4.8], [290, 1.5, 9, 12, 14, 4.4], [362, 2.8, 12.5, 19, 18, 5.2], [448, 3.4, 14, 22, 20, 5.6], [540, 2.0, 10.5, 14, 16, 4.8]]
  .map(([d, h, long, top, fall, w]) => ({ z: -(J + d), x: middle(-(J + d)), h, long, top, fall, w }));

// The six: how far on each edge is, and how deep it falls
const C = SECTIONS.cliffs.from;
export const CLIFFS = (() => { let d = C + 16; return [[6, 38], [10, 44], [14, 50], [19, 56], [24, 60], [30, 66]].map(([drop, on]) => { const c = { d, z: -d, drop }; d += on; return c; }); })();
/** Where the k-th edge runs, beside the line: broken rock, but whole and square where one rides over it. */
export function edge(k, x) { const c = CLIFFS[k], off = x - middle(c.z), w = smooth(3.5, 16, abs(off)); return c.d + 15 * smooth(8, 27, abs(off)) + w * (4.5 * bumps(x / 23 + k * 9.1, 3.3 * k) + 2.1 * bumps(x / 6.1 + k, 7.7 * k + 2)) + .22 * bumps(x / 1.7, k * 5.3) * smooth(1.5, 5, abs(off)); }
const SHEER = .20;                                // over so far ahead a wall falls

// The gorge: from its near lip to the far one
const G0 = SECTIONS.ramp.to, GORGE = { from: G0 + .4, to: G0 + 50, deep: 62 }; export { GORGE };
export function lip(which, x) { const off = abs(x - middle(-G0)), w = smooth(4, 18, off); return (which ? GORGE.to : GORGE.from) + (which ? 1 : -1) * w * (3 + 4.5 * bumps(x / 19, which * 31 + 5) + 1.6 * bumps(x / 5.3, which * 17)); }

const S = SECTIONS.stones, stoneGrid = 1.35;
/** What stones stand out of the ground where they lie thick: the highest of those about a place. */
function stones(x, z) {
  const d = -z, w = smooth(S.from - 8, S.from + 18, d) * (1 - smooth(S.to - 14, S.to + 6, d)); if (!w) return 0;
  const i = floor(x / stoneGrid), j = floor(z / stoneGrid); let top = 0;
  for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) { const s = stoneAt(i + a, j + b); if (!s) continue; const r = hypot(x - s.x, z - s.z) / s.r; if (r < 1) top = max(top, s.h * (1 - r * r) ** 1.5); }
  return top * w;
}
/** The stone of one square of that ground, or none: where it is, how wide and how high it stands out. */
export function stoneAt(i, j) { const p = hash(i + 911, j - 77); if (p > .52) return null; const r = .30 + .50 * hash(i, j + 400) ** 2; return { x: (i + .2 + .6 * hash(i, j)) * stoneGrid, z: (j + .2 + .6 * hash(j, i + 50)) * stoneGrid, r, h: r * (.16 + .20 * hash(i + 3, j)), turn: hash(j, i) * 6.28 }; }
/** The great stones beside the way, one to a square of 7 metres at the most: the wheels know them too. */
export function boulderAt(i, j) {
  if (hash(i * 3 + 7, j * 5 + 13) > .34) return null; const x = (i + .25 + .5 * hash(i, j + 901)) * ROCKS, z = (j + .25 + .5 * hash(i + 77, j)) * ROCKS, d = -z, off = abs(x - middle(z)); if (off < 5.2 || off > 78 || d < 10 || d > LONG - 10) return null;
  if (CLIFFS.some((c, k) => abs(d - edge(k, x)) < 5) || d > GORGE.from - 8 && d < GORGE.to + 8 || KICKERS.some((k) => abs(d + k.z) < 30 && off < 9)) return null;
  const r = .30 + 1.35 * hash(i + 5, j + 5) ** 2.6; return off < 5.2 + r ? null : { x, z, r, h: r * (.55 + .30 * hash(j, i + 31)), turn: hash(i + 2, j) * 6.28, kind: floor(hash(i, j + 44) * 4) };
}
export const ROCKS = 7;
function boulders(x, z) {
  const i = floor(x / ROCKS), j = floor(z / ROCKS), a = x / ROCKS - i < .5 ? -1 : 1, b = z / ROCKS - j < .5 ? -1 : 1; let top = 0;
  for (const p of [i, i + a]) for (const q of [j, j + b]) { const s = boulderAt(p, q); if (!s) continue; const r = hypot(x - s.x, z - s.z) / (s.r * .96); if (r < 1) top = max(top, s.h * (1 - r ** 4) ** .8); } return top;
}
export const STONES = { grid: stoneGrid, from: S.from - 8, to: S.to + 6 };

// Ribs of rock that stand beside the way: walls to fall along, and to go by. Each is so long and so wide (half of it), turned
// with the way, and its top is told from one end to the other
export const RIBS = [];
const RIBCELL = 24, ribsAt = new Map();
function rib({ d, side, near, long, wide, from, to, base = 0 }) { const z = -d, way = (middle(z - 2) - middle(z + 2)) / 4, n = RIBS.length, x = middle(z) + side * (near + wide); const r = { n, x, z, side, long, wide, from, to, base, c: 1 / hypot(1, way), s: way / hypot(1, way) }; RIBS.push(r); for (let c = floor((d - long - wide - 2) / RIBCELL); c <= floor((d + long + wide + 2) / RIBCELL); c++) (ribsAt.get(c) || ribsAt.set(c, []).get(c)).push(r); }
/** How far out its flank runs, that way round it: 1 is as long and as wide as it is told. */
export const ribOut = (r, a) => 1 + .10 * bumps(cos(a) * 2.1 + r.n * 7.3, sin(a) * 2.1 + 4) + .05 * bumps(cos(a) * 6 + 3, sin(a) * 6 + r.n * 5.1);
export const ribTop = (r, u, v) => { const t = clamp(u / r.long * .5 + .5, 0, 1), k = floor(t * 5 + .35 * bumps(v / 3 + r.n, 5)) / 5, f = lerp(t, k, .7); return lerp(r.from, r.to, f) + .7 * bumps(u / 3.1 + r.n * 3, v / 2.7) - .9 * (abs(v) / r.wide) ** 3; };
function ribs(x, z, y) {
  const list = ribsAt.get(floor(-z / RIBCELL)); if (!list) return y;
  for (const r of list) { const dx = x - r.x, dz = z - r.z, u = -dz * r.c + dx * r.s, v = dx * r.c + dz * r.s, p = abs(u) / r.long, q = abs(v) / r.wide; if (p > 1.2 || q > 1.2) continue; const far = (p ** 4 + q ** 4) ** .25 / ribOut(r, Math.atan2(v / r.wide, u / r.long)); if (far < 1) y = max(y, ribTop(r, u, v)); }
  return y;
}
/** The mountain, with all that stands and lies on it; solid: without the great stones; bare: without the ribs as well. */
export const height = (x, z) => { const y = solid(x, z), off = abs(x - middle(z)); return off > 3.9 && off < 81 ? y + boulders(x, z) : y; };
export const solid = (x, z) => ribs(x, z, bare(x, z));
export function bare(x, z) {
  const d = -z, mid = middle(z), off = x - mid, wide = abs(off);
  // (the great slopes run straight across the line, and wind as any scarp does away from it)
  const winds = wide > 24 && d > SECTIONS.dip.from && d < SECTIONS.cliffs.from ? smooth(24, 110, wide) * smooth(SECTIONS.dip.from, SECTIONS.valley.from, d) * (1 - smooth(SECTIONS.foot.from + 25, SECTIONS.cliffs.from, d)) * (34 * bumps(x / 83 + 4, 1.7) + 9 * bumps(x / 23, 8.3)) : 0; let y = profile(d + winds);
  // it lies in a wide shallow gully, and gets wilder away from the line
  const wild = smooth(6, 34, wide), far = smooth(40, 190, wide), calm = smooth(8, 70, d);
  y += .0030 * wide * wide * (1 - .8 * smooth(40, 160, wide)) + far * 9;
  y += calm * ((bumps(x / 46, z / 41) * 3.1 + bumps(x / 17 + 7, z / 19) * 1.05) * wild + bumps(x / 6.1 + 3, z / 6.7) * (.045 + .30 * wild) + bumps(x / 1.9, z / 2.1) * (.006 + .055 * wild));
  // walls on the outside of the bends
  if (d > WIND[0] - 5 && d < WIND[1] + 35 || d > TIGHT.from && d < TIGHT.to) { const k = bend(z), out = -off * sign(k), much = min(1, abs(k) / .042) * (d > TIGHT.from ? smooth(TIGHT.from, TIGHT.from + 20, d) * (1 - smooth(TIGHT.to - 20, TIGHT.to, d)) : 1); y += much * (1.75 * smooth(-.6, 4.1, out) * (1 - smooth(4.3, 8.5, out)) - .16 * smooth(-4, 0, out) * (1 - smooth(0, 3, out))); }
  // the ridge: a back of rock some paces wide, and nothing on either side of it
  if (d > R.from && d < R.to + 25) { const on = smooth(R.from, R.from + 45, d) * (1 - smooth(R.to - 30, R.to + 25, d)), w = wide + .9 * bumps(z / 7.3, sign(off) * 4 + 2) + .5 * bumps(z / 2.6, sign(off) * 9); y -= on * (21 * smooth(3.1, 16, w) + 1.4 * smooth(2.8, 4.4, w)); }
  // (a worn way: a hand lower than what it runs through)
  y -= .07 * (1 - smooth(1.3, 2.7, wide)) * calm;
  if (d > J - 5 && d < SECTIONS.jumps.to + 40) for (const k of KICKERS) {
    const s = d + k.z; if (s < -k.long || s > k.top + k.fall) continue; const side = 1 - smooth(k.w * .62, k.w * 1.15, abs(x - k.x)); if (!side) continue;
    // up a curve that is steepest at the lip, a little hollow on top, and down again
    y += k.h * side * (s < 0 ? ((s + k.long) / k.long) ** 1.75 : s < k.top ? 1 - .22 * sin(PI * s / k.top) ** 2 : 1 - smooth(0, 1, (s - k.top) / k.fall));
  }
  if (d > STONES.from && d < STONES.to) y += stones(x, z);
  if (d > C - 20) for (let k = 0; k < 6; k++) { const c = CLIFFS[k]; if (d < c.d - 12) break; const e = d > c.d + 27 ? 1 : clamp((d - edge(k, x)) / SHEER, 0, 1); y -= c.drop * e; }
  if (d > GORGE.from - 14 && d < GORGE.to + 14) { const a = lip(0, x), b = lip(1, x), t = clamp((d - a) / .8, 0, 1) * clamp((b - d) / .8, 0, 1); if (t) { const m = (d - a) / (b - a); y -= t * (GORGE.deep - 13 * abs(2 * m - 1) ** 3 + 5 * bumps(x / 11, z / 9)); } }
  return y;
}
/** How loose and stony it is underfoot, 0..1. */
export function rough(x, z) { const d = -z, off = abs(x - middle(z)); return max(smooth(STONES.from, STONES.from + 20, d) * (1 - smooth(STONES.to - 14, STONES.to, d)) * .8, .22 * smooth(2.4, 6, off)); }
/** How much of what lies there is a worn way, how much bare rock; the rest is growing. */
export function cover(x, z, up = null) {
  const d = -z, off = abs(x - middle(z)), e = .4; up ??= 1 / hypot((bare(x + e, z) - bare(x - e, z)) / (2 * e), 1, (bare(x, z + e) - bare(x, z - e)) / (2 * e));
  const rock = max(smooth(.80, .62, up), smooth(S.from - 25, S.from + 15, d) * (1 - smooth(S.to - 5, S.to + 40, d)) * .62, smooth(SECTIONS.climb.from - 30, SECTIONS.climb.from, d) * (1 - smooth(SECTIONS['run-in'].from - 20, SECTIONS['run-in'].from + 40, d)) * .72, smooth(.35, .8, bumps(x / 26 + 5, z / 22)) * .5);
  return { way: (1 - smooth(1.5, 2.9, off + .55 * bumps(x / 1.6, z / 1.9))) * (1 - .9 * smooth(.45, .70, rock)), rock, up };
}
CLIFFS.forEach((c, k) => { const w = [null, [1, 7.4, 9, 4.4], [1, 7.0, 12, 5.2], [-1, 7.6, 13, 5.5], [1, 6.8, 17, 6.5], [1, 6.6, 20, 7]][k]; if (!w) return; const [side, near, long, wide] = w, top = bare(middle(c.z + 1), c.z + 1) + 3.5 + c.drop * .10; rib({ d: c.d + long - 2.5, side, near, long, wide, from: top, to: top - c.drop * .62 }); });
// Pillars that stand up beside the ridge, and rocks on the inside of the bends
for (const [k, side] of [[62, 1], [98, -1]]) { const d = R.from + k, top = bare(middle(-d), -d); rib({ d, side, near: 5.4 + k % 3 * .4, long: 3.6 + k % 5 * .7, wide: 2.4, from: top + 5 + k % 4, to: top + 3 }); }
for (let k = 1; k < 5; k++) { const d = TIGHT.from + TURNS.long * PI * (k + .5), side = k % 2 ? 1 : -1, top = bare(middle(-d), -d); rib({ d, side, near: 5.8, long: 5.5 + k % 3, wide: 2.6 + k % 2 * .8, from: top + 5.5 - k % 3, to: top + 2.5 }); }
export const COURSE = { long: LONG, wide: 230, cliffs: C };
export { hash, bumps, smooth, clamp, lerp, profile, bend, SECTIONS, SHEER, WIND, sqrt, tan };
