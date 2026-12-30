// What becomes of a long steep slope, drawn in the slope's own frame: here and there a piece of it has
// slumped and left a bow in its brink and a heap at its foot; chutes gather towards each other on the way
// down, crowded in some places and wanting in others, and each has thrown down a cone of what it carried.
// Lengths are in lengths of the slope, so one rule serves the side of a crack and the wall of a rift.
import { grain } from './grain.js';
import { hash3 } from './lattice.js';
import { admit, mix, smooth, unit } from './shape.js';

export const F = { rise: 0, bare: 0 };
const FIRST = 0.66, RATIO = 0.46, SIZES = 5, BOW = 3.1, SLID = 0.40;
// A row of cells along the slope; round a ring it closes, and `n` is how many it has.
const cell = (i, n) => n ? ((i % n) + n) % n : i;
// Noise along the slope at f cells a length, that meets itself on a ring.
function across(run, f, loop, off, v, key) { if (!loop) return grain(run * f + off, v, key); const n = 2 ** Math.max(2, Math.min(8, Math.round(Math.log2(loop * f)))); return grain(run / loop * n + off, v, key, n - 1); }

// What lies in a cell is asked for by every point about it, so the last few thousand are kept.
const KEPT = 2048, WIDE = 8, tagJ = new Int32Array(KEPT).fill(-0x7fffffff), tagK = new Int32Array(KEPT), kept = new Float64Array(KEPT * WIDE);
const IS = 0, AT = 1, SIZE = 2, TOP = 3, LONG = 4, SEED = 5;
const slotOf = (j, k, key) => (Math.imul(j, 0x9e3b) ^ Math.imul(key + k * 977, 0x5bd1)) >>> 5 & KEPT - 1;
// A chute of size k: whether there is one, where its middle runs, how wide it is, where it heads and how long it is.
function chute(j, k, key, l) {
  const slot = slotOf(j, k, key), w = slot * WIDE, tag = (key << 3) + k | 0; if (tagJ[slot] === j && tagK[slot] === tag && kept[w + 6] === l) return w; tagJ[slot] = j; tagK[slot] = tag; kept[w + 6] = l;
  // (how closely they stand: nought over whole stretches, all of them elsewhere)
  const at = j * l, h = hash3(j, key, 419 + k), near = smooth(-0.30, 0.55, grain(at * 0.31, 0.5, key + 61) + 0.55 * grain(at * 1.3 / (1 + k), k * 0.83 + 0.5, key + 67)); if (unit(h) >= near) { kept[w] = 0; return w; }
  const h2 = hash3(h, j, 433), size = 0.35 + 0.65 * unit(h, 14), top = 1.06 - (k ? 0.62 : 0.34) * unit(h, 5) ** (k ? 1.6 : 1);
  kept[w] = 1; kept[w + AT] = 0.5 + 0.6 * (unit(h, 22) - 0.5); kept[w + SIZE] = size; kept[w + TOP] = top; kept[w + LONG] = Math.min(top - 0.10, l * size * (2.0 + 6 * unit(h2) ** 2)); kept[w + SEED] = (h2 >>> 12 & 1023) + 0.5; return w;
}
// Those about the last point asked for, size by size: the next one asks for the same nearly every time.
const rowAt = new Int32Array(SIZES).fill(-0x7fffffff), rowKey = new Int32Array(SIZES), rowLong = new Float64Array(SIZES), rowOf = new Int32Array(SIZES), rows = new Float64Array(SIZES * 3 * WIDE);
function row(i, n, k, key, l) {
  rowAt[k] = i; rowKey[k] = key; rowLong[k] = l; let w = k * 3 * WIDE, m = 0;
  for (let c = i - 1; c <= i + 1; c++) { const o = chute(cell(c, n), k, key, l); if (!kept[o]) continue; rows[w + AT] = c + kept[o + AT]; rows[w + SIZE] = kept[o + SIZE]; rows[w + TOP] = kept[o + TOP]; rows[w + LONG] = kept[o + LONG]; rows[w + SEED] = kept[o + SEED]; w += WIDE; m++; }
  rowOf[k] = m;
}
// A slump likewise: half its width, in cells, and a number of its own.
function slump(j, key) {
  const slot = slotOf(j, 7, key), w = slot * WIDE, tag = (key << 3) + 7 | 0; if (tagJ[slot] === j && tagK[slot] === tag) return w; tagJ[slot] = j; tagK[slot] = tag;
  const h = hash3(j, key, 401); kept[w] = unit(h) > SLID ? 0 : 1; kept[w + AT] = 0.5 + 0.5 * (unit(h, 20) - 0.5); kept[w + SIZE] = 0.09 + 0.33 * unit(h, 10) ** 2; kept[w + TOP] = 0.6 + 0.4 * unit(h, 3); kept[w + SEED] = h & 63; return w;
}

// The brink is the same for every point up and down the slope from it, so it is worked out at marks along the
// slope, about as far apart as the points that ask, and read off between them.
const MARKS = 4096, markAt = new Float64Array(MARKS).fill(NaN), markKey = new Int32Array(MARKS), markSee = new Float64Array(MARKS), markLoop = new Float64Array(MARKS), marks = new Float64Array(MARKS);
let lastSee = 0, lastStep = 1;
const pairAt = new Float64Array(16).fill(NaN), pairKey = new Int32Array(16), pairStep = new Float64Array(16), pairs = new Float64Array(32); // (the two last read for each slope)
function mark(i, step, key, see, loop) {
  const m = (Math.imul(i, 0x9e3b) ^ Math.imul(key, 0x5bd1)) >>> 3 & MARKS - 1; if (markAt[m] === i && markKey[m] === key && markSee[m] === see && markLoop[m] === loop) return marks[m];
  markAt[m] = i; markKey[m] = key; markSee[m] = see; markLoop[m] = loop; return marks[m] = bite(i * step, key, see, loop);
}

/** How far the brink has gone back at `run` along the slope. `loop` is the length of a slope that closes on itself, else 0. */
export function bitten(run, key, see, loop = 0) {
  if (see !== lastSee) { lastSee = see; lastStep = 2 ** Math.round(Math.log2(0.8 / Math.min(see, 330))); }
  const step = loop ? loop / Math.ceil(loop / lastStep) : lastStep, u = run / step, i = Math.floor(u), p = key & 15;
  if (pairAt[p] !== i || pairKey[p] !== key || pairStep[p] !== step + see) { pairAt[p] = i; pairKey[p] = key; pairStep[p] = step + see; pairs[2 * p] = mark(i, step, key, see, loop); pairs[2 * p + 1] = mark(i + 1, step, key, see, loop); }
  const a = pairs[2 * p]; return a + (pairs[2 * p + 1] - a) * (u - i);
}
function bite(run, key, see, loop) {
  let back = 0, n = loop ? Math.max(3, Math.round(loop / BOW)) : 0, s = n ? loop / n : BOW, u = run / s, i = Math.floor(u);
  for (let c = i - 1; c <= i + 1; c++) {
    const q = slump(cell(c, n), key); if (!kept[q]) continue;
    const w = kept[q + SIZE], a = (u - c - kept[q + AT]) / w; if (a < 1 && a > -1) { const e = 1 - a * a; back += 0.40 * w * s * e * Math.sqrt(e) * (1 + 0.35 * grain((u - c) * 5, kept[q + SEED] + 0.5, key + 63)); }
  }
  s = FIRST; for (let k = 0; k < 3; k++, s *= RATIO) {
    const on = admit(3 / s, see); if (!on) break; n = loop ? Math.max(5, Math.round(loop / s)) : 0; const l = n ? loop / n : s; u = run / l; i = Math.floor(u);
    for (let c = i - 1; c <= i + 1; c++) {
      const q = chute(cell(c, n), k, key, l), top = kept[q + TOP]; if (!kept[q] || top <= 0.96) continue;
      const size = kept[q + SIZE], a = (u - c - kept[q + AT] + 0.18 * grain(2.3, kept[q + SEED], key + k)) / (0.42 * size); if (a < 1 && a > -1) back += on * (top - 0.96) * 2.4 * l * size * (1 - a * a);
    }
  }
  // elsewhere it is worn into bays and points, in some stretches more than in others
  if (loop) return back; for (let k = 0, f = 1.3, m = 0.13; k < 5; k++, f *= 2.7, m *= 0.40) { const on = admit(2.4 * f, see); if (!on) break; back += on * m * (0.25 + 1.2 * smooth(-0.25, 0.40, grain(run * f * 0.17, k + 0.5, key + 87))) * grain(run * f, k + 0.5, key + 89); }
  return back;
}

/** Leaves in F.rise how much higher the slope is for it, t from 0 at its foot to 1 at the brink, and in F.bare how fresh its face is. `crag` is how broken the face is between the chutes. */
export function flank(run, t, key, see, loop = 0, crag = 1) {
  F.rise = F.bare = 0; if (t <= 0 || t >= 1) return; let rise = 0, bare = 0, x = run;
  const open = smooth(0, 0.10, t) * (1 - smooth(0.88, 1, t)); let n = loop ? Math.max(3, Math.round(loop / BOW)) : 0, s = n ? loop / n : BOW, u = run / s, i = Math.floor(u);
  for (let c = i - 1; c <= i + 1; c++) {
    const q = slump(cell(c, n), key); if (!kept[q]) continue; const w = kept[q + SIZE], own = kept[q + SEED], m = u - c; if (Math.abs(m - kept[q + AT]) > 1.05 * w + 0.05) continue;
    // hollow above; below, a tongue heaped in rolls, that spreads towards its end
    const a = (m - kept[q + AT] + 0.05 * grain(t * 3, m * 4 + own, key + 69)) / w, b = a / mix(1.05, 0.72, smooth(0, 0.5, t)); if (a >= 1.05 || a <= -1.05) continue;
    const e = Math.max(0, 1 - a * a), f = Math.max(0, 1 - b * b), deep = Math.min(0.20, 0.40 * w * s) * kept[q + TOP], head = 0.90 - 0.32 * a * a + 0.10 * grain(m * 7, own + 1.5, key + 70);
    if (t < 0.5) rise += deep * 0.75 * f * Math.min(1, 3 * f) * smooth(0, 0.10, t) * (1 - smooth(0.18, 0.50, t)) * (1 + 0.9 * grain(t * 11 + 2.2 * a * a, a * 2.4 + 0.5, key + 71) + 0.5 * admit(20, see) * grain(t * 23, m * 14 + own, key + 72));
    rise -= deep * e * smooth(0.25, 0.62, t) * (1 - smooth(head - 0.12, head, t)); bare = Math.max(bare, e * smooth(0.50, 0.72, t));
  }
  s = FIRST; for (let k = 0, high = 0.27; k < SIZES; k++, s *= RATIO, high *= 0.86) {
    const on = admit(3 / s, see); if (!on) break; n = loop ? Math.max(5, Math.round(loop / s)) : 0; const l = n ? loop / n : s; u = x / l; i = Math.floor(u); let pull = 0; if (rowAt[k] !== i || rowKey[k] !== key || rowLong[k] !== l) row(i, n, k, key, l);
    for (let o = k * 3 * WIDE, end = o + rowOf[k] * WIDE; o < end; o += WIDE) {
      const m = u - rows[o + AT]; if (m > 1.1 || m < -1.1) continue;
      const top = rows[o + TOP], long = rows[o + LONG], mouth = top - long, reach = 0.55 * long, p = (t - mouth) / long; if (p > 1 || t < mouth - reach) continue;
      const size = rows[o + SIZE]; if ((p <= 0 || k === SIZES - 1) && Math.abs(m) > 0.65 * size + 0.3) continue; // (too far for what follows, however it winds)
      const own = rows[o + SEED]; let d = m + 0.18 * grain(t * 2.3, own, key + k); if (k < 2) d += 0.09 * grain(t * 1.3 / l, own + 0.4, key + k + 9); const q = Math.abs(d); if (q >= 0.8) continue; const amp = on * high * l * size;
      if (p > 0) { // an alcove under the brink, drawn out below it to a throat
        const w = size * mix(0.12, 0.42, smooth(0.35, 0.88, p)), a = q / w; if (a < 1) { const v = (1 - a) * (1 + 0.6 * a); rise -= amp * v * smooth(0, 0.30, p) * (1 - smooth(0.86, 1.0, p)); bare = Math.max(bare, on * v * smooth(0.45, 0.8, p)); }
        if (k < SIZES - 1) { const e = 1 - q * q / 0.64; pull += size * d * e * e * smooth(0, 0.3, p) * (1 - p) * 1.9; }
      }
      if (p < 0.16) { // what came down it
        const f = (mouth + 0.16 * long - t) / (reach + 0.16 * long), w = size * (0.10 + 0.55 * f), a = q / w; if (f < 1 && a < 1) rise += 0.5 * amp * (1 - a * a) * smooth(0, 0.3, f) * (1 - smooth(0.55, 1, f));
      }
    }
    x += on * pull * l; // the lesser ones run together into it
  }
  // what stands between them is rough where it is bare, and smooth where stones have come to rest
  if (crag > 0 && t > 0.22 && see > 2.4 * 2.9) {
    const patch = (0.25 + 0.95 * smooth(-0.15, 0.35, across(run, 1.1, loop, 0, t * 1.7, key + 73))) * smooth(0.22, 0.62, t);
    for (let k = 0, f = 2.9, m = 0.052, bend = 0; k < 4; k++, f *= 2.6, m *= 0.40) { const on = admit(2.4 * f, see); if (!on) break; bend = across(run, f, loop, 0.7 * bend, t * f * 0.62 + 0.5 * bend, key + 79 + k); rise += on * crag * patch * m * bend; }
  }
  F.rise = open * rise; F.bare = open * bare;
}
