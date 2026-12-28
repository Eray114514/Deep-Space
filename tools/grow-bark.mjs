// Grows the smooth barks of the rainforest's giants, which no scan at hand is of, into the bundles
// that src/vegetation/bark-library.js loads beside the scans:
//
//   node tools/grow-bark.mjs [id ...] [--out assets/surfaces/bark-grown] [--look <dir>]
//
// The height comes first, in millimetres, as such a bark comes about: a skin that is stretched
// round a growing stem folds, splits along it and sheds its oldest flakes. What it looks like
// follows from that: the slope and the shade are the height's own, and its colour goes by how
// old a surface is and how deep it lies. (Scales are another matter: those drawn by a rule look
// like cobbles, and a scan has them.) Everything repeats at the edge of the picture.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';

const N = 1024, MM = 1200 / N;                 // texels, and the millimetres one covers: 1.2 m a side
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), mix = (a, b, t) => a + (b - a) * t;
const step = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const bits = (x, y, s) => { let h = Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(s, 0xcb1ab31f); h = Math.imul(h ^ (h >>> 13), 0x5bd1e995); h = Math.imul(h ^ (h >>> 15), 0x27d4eb2f); return (h ^ (h >>> 14)) >>> 0; };
const roll = (x, y, s) => bits(x, y, s) / 4294967296;
const wrap = (i, n) => ((i % n) + n) % n;

// Gradient noise, -1 to 1, of `fx` by `fy` cells to the picture; x and y run 0 to 1 over it.
function noise(x, y, fx, fy, seed) {
  const X = x * fx, Y = y * fy, i = Math.floor(X), j = Math.floor(Y), u = X - i, v = Y - j;
  const at = (a, b) => { const t = roll(wrap(i + a, fx), wrap(j + b, fy), seed) * 6.2831853; return Math.cos(t) * (u - a) + Math.sin(t) * (v - b); };
  const su = u * u * u * (u * (u * 6 - 15) + 10), sv = v * v * v * (v * (v * 6 - 15) + 10);
  return 1.55 * mix(mix(at(0, 0), at(1, 0), su), mix(at(0, 1), at(1, 1), su), sv);
}
const fbm = (x, y, fx, fy, seed, octaves = 4, gain = 0.5) => { let sum = 0, a = 1, all = 0; for (let o = 0; o < octaves; o++) { sum += a * noise(x, y, fx << o, fy << o, seed + o * 17); all += a; a *= gain; } return sum / all * 1.35; };

// How deep a split is, 0 to 1, along the lines where a noise passes through nothing
const split = (n, wide) => 1 - step(0, wide, Math.abs(n));

function splits(x, y, across, along, wide, share, seed) {
  let deep = 0; const X = x * across, col = Math.floor(X);
  for (let c = col - 1; c <= col + 1; c++) { const lane = wrap(c, across), Y = y * along + roll(lane, 1, seed), row = Math.floor(Y), k = wrap(row, along); if (roll(lane, k, seed + 1) > share) continue;
    const reach = 0.55 + 0.42 * roll(lane, k, seed + 2), v = (Y - row - 0.5) / (0.5 * reach); if (Math.abs(v) >= 1) continue;
    const bow = 0.16 * noise(0.5 / across * (lane + 0.5), y, 3, along * 5, seed + 3 + lane) + 0.05 * noise(x, y, across * 3, along * 26, seed + 4), off = Math.abs(X - c - 0.25 - 0.5 * roll(lane, k, seed + 5) - bow) / across * 1200;
    const open = wide * (0.35 + 0.65 * roll(lane, k, seed + 6)) * Math.sqrt(1 - v * v); deep = Math.max(deep, (1 - step(0.25, 1, off / Math.max(0.6, open))) * step(0, 0.3, 1 - Math.abs(v)) * clamp(0.35 + open / wide)); }
  return deep;
}
const rgb = (hex) => [16, 8, 0].map((s) => { const v = (hex >> s & 255) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
const blend = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

// height(x, y) gives { h (mm), and what the colour needs }; colour(it, low, shade, x, y) linear rgb,
// `low` 0 on what stands out to 1 at the bottom and `shade` how open to the sky it is.
const BARKS = {
  // Pale grey and tight: rows of raised pores across it, thin splits along it that show green, and a
  // few worn stubs of the thorns it had when it was young.
  kapok: {
    height(x, y) {
      const wx = x + 0.010 * noise(x, y, 5, 4, 111) + 0.003 * noise(x, y, 24, 18, 112), wy = y + 0.010 * noise(x, y, 4, 7, 113) + 0.0022 * noise(x, y, 30, 20, 114);
      const crack = Math.max(splits(wx, wy, 13, 4, 5.5, 0.62, 121), 0.6 * splits(wx + 0.03, wy, 31, 9, 2.4, 0.5, 131), 0.45 * splits(wx, wy, 67, 23, 1.6, 0.34, 141));
      const band = step(-0.05, 0.5, noise(x, wy, 2, 27, 131)), pore = step(0.12, 0.42, noise(wx, wy, 26, 150, 132)) * band;
      const slit = step(0.45, 0.62, noise(wx, wy, 26, 150, 132)) * band;
      const fold = 1 - Math.abs(noise(wx, wy, 3, 34, 141)), folds = step(0.86, 1, fold) * step(-0.1, 0.5, noise(x, y, 4, 5, 142));
      let thorn = 0, ring = 0; { const X = x * 5, Y = y * 5, i = Math.floor(X), j = Math.floor(Y); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const p = wrap(i + a, 5), q = wrap(j + b, 5); if (roll(p, q, 151) > 0.42) continue;
        const r = Math.hypot(X - i - a - 0.2 - 0.6 * roll(p, q, 152), Y - j - b - 0.2 - 0.6 * roll(p, q, 153)) * 240 * (1 + 0.16 * noise(x, y, 40, 40, 154)), size = 9 + 11 * roll(p, q, 155); thorn = Math.max(thorn, clamp(1 - r / size) ** 0.8 * (0.45 + 0.55 * roll(p, q, 156))); ring = Math.max(ring, 1 - step(0, 6, Math.abs(r - size - 2))); } }
      const grain = fbm(x, y, 120, 150, 161, 3), rough = fbm(x, y, 40, 34, 162, 4), swell = fbm(x, y, 4, 2, 163, 3);
      return { h: 6 + 2.6 * swell + 0.5 * rough + 0.22 * grain - 5.2 * crack + 1.1 * pore - 1.4 * slit + 1.3 * folds + 8.5 * thorn - 0.7 * ring, crack, pore, slit, folds, thorn, ring, rough, grain, swell };
    },
    colour(it, low, shade, x, y) {
      let c = blend(rgb(0x857f72), rgb(0x9d988a), clamp(0.5 + 0.55 * it.rough + 0.3 * it.swell));
      const film = step(-0.15, 0.55, noise(x, y, 3, 2, 171) * 0.6 + noise(x, y, 14, 8, 172) * 0.45);
      c = blend(c, rgb(0x6c7058), 0.55 * film);
      c = blend(c, rgb(0xb3b4a2), 0.60 * step(0.24, 0.40, noise(x, y, 6, 6, 173) * 0.5 + noise(x, y, 25, 25, 174) * 0.42 + 0.34 * noise(x, y, 90, 90, 175)));
      c = blend(c, rgb(0x5e5140), 0.5 * it.pore + 0.45 * it.folds); c = blend(c, rgb(0x2f2a22), 0.7 * it.slit);
      c = blend(c, rgb(0x4a4a30), clamp(0.9 * it.crack)); c = blend(c, rgb(0x6a5c4a), clamp(it.thorn * 1.5) * 0.7 + 0.3 * it.ring);
      return c.map((v) => v * (0.93 + 0.2 * it.grain + 0.12 * it.rough));
    },
    relief: 0.022, rough: 0.9,
  },
  // Grey-brown and drawn tight over sinews: wrinkles across it like those at a knuckle, rows of
  // pores, and here and there a scab where it has flaked.
  fig: {
    height(x, y) {
      const wx = x + 0.016 * noise(x, y, 4, 5, 211) + 0.004 * noise(x, y, 19, 21, 212), wy = y + 0.020 * noise(x, y, 5, 4, 213) + 0.005 * noise(x, y, 17, 14, 214) + 0.0015 * noise(x, y, 70, 50, 215);
      const where = step(-0.25, 0.45, noise(x, y, 4, 3, 221)), w1 = 1 - Math.abs(noise(wx, wy, 4, 30, 222)), w2 = 1 - Math.abs(noise(wx + 0.37, wy, 9, 72, 223));
      const crease = step(0.90, 1, w1) * where + 0.45 * step(0.88, 1, w2) * step(-0.3, 0.3, noise(x, y, 7, 6, 224)), roll_ = where * noise(wx, wy, 4, 30, 225);
      const row = step(0.1, 0.55, noise(x, wy, 3, 38, 231)), pore = step(0.30, 0.55, noise(wx, wy, 64, 110, 232)) * row;
      const patch = 0.8 * noise(x, y, 6, 7, 241) + 0.42 * noise(wx, wy, 21, 25, 242) + 0.2 * noise(x, y, 66, 72, 243), scab = step(0.50, 0.53, patch), rim = step(0.41, 0.50, patch) * (1 - scab), young = step(0.66, 0.68, patch);
      const sinew = fbm(wx, wy, 7, 1, 251, 2), grain = fbm(x, y, 130, 170, 261, 3), rough = fbm(x, y, 44, 52, 262, 4), seam = Math.max(splits(wx, wy, 7, 3, 4.5, 0.42, 271), 0.5 * splits(wx, wy, 29, 9, 2.0, 0.3, 281));
      return { h: 6 + 3.4 * sinew + 1.0 * roll_ - 2.5 * crease + 0.9 * pore + 0.45 * rough + 0.2 * grain + 0.7 * rim - 1.3 * scab - 0.9 * young - 4.0 * seam, crease, pore, scab, young, seam, rough, grain, sinew };
    },
    colour(it, low, shade, x, y) {
      let c = blend(rgb(0x7d7060), rgb(0x968c7c), clamp(0.5 + 0.6 * it.rough + 0.35 * it.sinew));
      c = blend(c, rgb(0x5d5a45), 0.5 * step(-0.1, 0.6, noise(x, y, 3, 2, 281) * 0.6 + noise(x, y, 13, 9, 282) * 0.45));
      c = blend(c, rgb(0xb0ae9b), 0.62 * step(0.22, 0.39, noise(x, y, 7, 6, 283) * 0.5 + noise(x, y, 28, 27, 284) * 0.42 + 0.34 * noise(x, y, 100, 95, 285)));
      c = blend(c, blend(rgb(0x6e5a48), rgb(0x86684f), it.young), 0.38 * it.scab); c = blend(c, rgb(0x30251c), clamp(0.66 * it.crease + 0.85 * it.seam));
      c = blend(c, rgb(0x5c4c3a), 0.55 * it.pore);
      return c.map((v) => v * (0.93 + 0.2 * it.grain + 0.12 * it.rough));
    },
    relief: 0.020, rough: 0.92,
  },
  // The hide of a dragon tree: smooth and silver, drawn round it in fine broken rings where each year's
  // leaves sat, with a graze here and there that has healed over raised lips and bled a little.
  hide: {
    height(x, y) {
      const wx = x + 0.018 * noise(x, y, 4, 4, 311) + 0.005 * noise(x, y, 15, 13, 312), wy = y + 0.012 * noise(x, y, 5, 3, 313) + 0.0042 * noise(x, y, 13, 11, 314) + 0.0012 * noise(x, y, 48, 40, 315);
      // scars of leaves: rows of short arcs, each row set over the gaps of the one below
      const rows = 58, Y = wy * rows, row = Math.floor(Y), v = Y - row, lane = 11, X = wx * lane + 0.5 * (wrap(row, rows) % 2) + 0.7 * roll(wrap(row, rows), 0, 321), col = Math.floor(X), u = X - col;
      const own = roll(wrap(col, lane), wrap(row, rows), 322), arc = v - 0.5 - 0.34 * (4 * u * (1 - u) - 0.6) - 0.3 * (own - 0.5), here = step(0, 0.16, u) * step(0, 0.16, 1 - u);
      const kept = step(-0.25, 0.4, noise(x, y, 3, 4, 323) + 0.35 * noise(x, y, 11, 13, 324)) * (0.35 + 0.65 * own), ring = here * kept * (1 - step(0.02, 0.2, Math.abs(arc))), lip = here * kept * step(0.0, 0.12, arc) * (1 - step(0.12, 0.55, arc));
      const fold = 1 - Math.abs(noise(wx, wy, 3, 19, 331)), folds = step(0.82, 1, fold) * step(-0.05, 0.5, noise(x, y, 4, 3, 332));
      const torn = 0.74 * noise(x, y, 5, 4, 341) + 0.42 * noise(wx, wy, 17, 15, 342) + 0.16 * noise(x, y, 60, 60, 343), graze = step(0.54, 0.60, torn), rim = step(0.42, 0.53, torn) * (1 - graze);
      const seam = Math.max(splits(wx, wy, 9, 5, 2.6, 0.34, 351), 0.55 * splits(wx + 0.4, wy, 37, 15, 1.3, 0.3, 361)), pit = step(0.50, 0.66, noise(wx, wy, 78, 92, 371)) * step(0, 0.5, noise(x, y, 6, 5, 372));
      const swell = fbm(x, y, 3, 2, 381, 3), rough = fbm(x, y, 36, 44, 382, 4), grain = fbm(x, y, 140, 180, 383, 3);
      return { h: 6 + 2.4 * swell + 0.34 * rough + 0.15 * grain - 1.0 * ring + 0.55 * lip - 1.9 * folds + 0.9 * rim - 1.5 * graze - 2.8 * seam - 0.6 * pit, ring, folds, graze, rim, seam, pit, swell, rough, grain };
    },
    colour(it, low, shade, x, y) {
      let c = blend(rgb(0x9c9282), rgb(0xb9b09f), clamp(0.5 + 0.42 * it.rough + 0.4 * it.swell));
      c = blend(c, rgb(0x857a68), 0.55 * step(-0.1, 0.6, noise(x, y, 3, 3, 391) * 0.62 + noise(x, y, 12, 10, 392) * 0.45));
      c = blend(c, rgb(0xcac4b6), 0.5 * step(0.2, 0.42, noise(x, y, 7, 5, 393) * 0.5 + noise(x, y, 26, 24, 394) * 0.42 + 0.3 * noise(x, y, 95, 90, 395)));
      c = blend(c, rgb(0x6d5f4e), clamp(0.62 * it.ring + 0.6 * it.folds + 0.5 * it.pit)); c = blend(c, blend(rgb(0x8a7258), rgb(0xa58d70), clamp(0.5 + it.rough)), 0.6 * it.graze);
      c = blend(c, rgb(0x3a2a20), clamp(0.9 * it.seam)); c = blend(c, rgb(0x6b2f22), 0.4 * it.graze * step(0.25, 0.6, noise(x, y, 11, 8, 396)));
      return c.map((v) => v * (0.95 + 0.14 * it.grain + 0.09 * it.rough));
    },
    relief: 0.014, rough: 0.8,
  },
  // A tree aloe's: sheet over sheet as thin as card, each split into plates with edges like knives, that
  // curl and drop, so that every age of it is to be seen at once, from old grey through gold to cream.
  flake: {
    height(x, y) {
      const wx = x + 0.020 * noise(x, y, 4, 4, 411) + 0.0035 * noise(x, y, 30, 26, 412), wy = y + 0.026 * noise(x, y, 4, 3, 413) + 0.004 * noise(x, y, 26, 30, 414);
      let h = 0, age = 0, edge = 0, lift = 0;
      // A sheet is scattered patches of it that hold on, run together where they meet: only its outer rim is an edge.
      for (let s = 0; s < 4; s++) {
        const nx = [6, 5, 7, 9][s], ny = [3, 3, 4, 5][s], bend = 0.012 * noise(x, y, 11, 6, 416 + s) + 0.004 * noise(x, y, 46, 21, 456 + s), X = (wx + 0.37 * s + bend) * nx, Y = (wy + 0.61 * s) * ny, i = Math.floor(X), j = Math.floor(Y); let held = 9, shed = 9, who = 0;
        for (let q = -2; q <= 2; q++) for (let p = -2; p <= 2; p++) { const I = wrap(i + p, nx), J = wrap(j + q, ny), d = Math.max(Math.abs(X - i - p - 0.15 - 0.7 * roll(I, J, 421 + s)) * 1.05, Math.abs(Y - j - q - 0.15 - 0.7 * roll(I, J, 431 + s)) * 0.8) * 0.7 + 0.3 * Math.hypot(X - i - p - 0.15 - 0.7 * roll(I, J, 421 + s), Y - j - q - 0.15 - 0.7 * roll(I, J, 431 + s)), own = roll(I, J, 441 + s);
          if (own < [0.1, 0.42, 0.56, 0.7][s]) shed = Math.min(shed, d); else if (d < held) { held = d; who = own; } }
        const in_ = (shed - held) / nx * 1200, there = step(0, 1.4, in_);
        // (the rim has come away and stands up a little; what lies just below it is in its shade)
        const rim = there * (1 - step(1, 20, in_)); h += there * (1.3 + 0.4 * s) + rim * (0.3 + 1.1 * roll(Math.round(who * 997), s, 455));
        if (there > 0.5) { age = (s + 1) / 4; lift = roll(Math.round(who * 997), s, 456); edge = 0; } edge = Math.max(edge, (1 - there) * (1 - step(0, 5, -in_)));
      }
      const crack = Math.max(splits(wx, wy, 13, 5, 1.8, 0.3, 461), 0.6 * splits(wx + 0.2, wy, 43, 19, 1.0, 0.3, 471)), rough = fbm(x, y, 34, 26, 481, 4), grain = fbm(x, y, 130, 100, 482, 3), swell = fbm(x, y, 3, 2, 483, 3);
      return { h: 4 + 1.6 * swell + h + 0.26 * rough + 0.12 * grain - 1.8 * crack, age, lift, edge, crack, rough, grain, swell };
    },
    colour(it, low, shade, x, y) {
      const n = noise(x, y, 9, 7, 491) * 0.5 + noise(x, y, 31, 27, 492) * 0.35;
      let c = it.age < 0.2 ? rgb(0xdccba2) : it.age < 0.45 ? blend(rgb(0xd0b17a), rgb(0xdccba6), it.lift) : it.age < 0.7 ? blend(rgb(0xbe9656), rgb(0xcdab70), it.lift) : it.age < 0.9 ? blend(rgb(0xae854c), rgb(0xbf9f6a), it.lift) : blend(rgb(0x9f845b), rgb(0xb09c78), it.lift);
      c = blend(c, rgb(0x94866c), clamp(0.42 * it.age * step(-0.1, 0.5, n) + 0.2 * step(0.1, 0.5, it.swell))); c = blend(c, rgb(0xefe4c8), 0.35 * step(0.2, 0.5, -n) * (1 - it.age));
      c = blend(c, rgb(0x5a3b1f), clamp(0.4 * it.edge + 0.7 * it.crack));
      return c.map((v) => v * (0.94 + 0.16 * it.grain + 0.12 * it.rough) * (0.8 + 0.2 * shade));
    },
    relief: 0.016, rough: 0.72,
  },
};

// the mean over a box of `r` texels to each side, round the edge; twice over it is soft enough
function blur(src, r) {
  const pass = (from, dx, dy) => { const to = new Float32Array(N * N), n = 2 * r + 1; for (let l = 0; l < N; l++) { const at = (k) => dx ? l * N + wrap(k, N) : wrap(k, N) * N + l; let sum = 0; for (let k = -r; k <= r; k++) sum += from[at(k)]; for (let k = 0; k < N; k++) { to[at(k)] = sum / n; sum += from[at(k + r + 1)] - from[at(k - r)]; } } return to; };
  let out = src; for (let k = 0; k < 2; k++) out = pass(pass(out, 1, 0), 0, 1); return out;
}
const toSrgb = (v) => Math.round(255 * clamp(v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));

// A split is no wider than a texel or two, and taken at a point of each it would run in steps when
// seen from close by: every texel is the mean over what lies about it, less of what is further off.
const ABOUT = []; for (const dy of [-0.75, -0.25, 0.25, 0.75]) for (const dx of [-0.75, -0.25, 0.25, 0.75]) ABOUT.push([dx / N, dy / N, (1 - Math.abs(dx)) * (1 - Math.abs(dy)) / 4]);
function meanOf(height, x, y) {
  let all = null; for (const [dx, dy, much] of ABOUT) { const it = height(x + dx, y + dy); if (!all) { all = {}; for (const key in it) all[key] = 0; } for (const key in it) all[key] += it[key] * much; } return all;
}

export function growBark(id) {
  const bark = BARKS[id], facts = new Array(N * N), h = new Float32Array(N * N);
  for (let j = 0, o = 0; j < N; j++) for (let i = 0; i < N; i++, o++) { const it = facts[o] = meanOf(bark.height, (i + 0.5) / N, 1 - (j + 0.5) / N); h[o] = it.h; }
  // how much of the sky a place sees: what stands over it, near by and further off
  const shade = new Float32Array(N * N).fill(1);
  for (const [r, much] of [[2, 0.9], [5, 1.0], [12, 0.8], [28, 0.45]]) { const soft = blur(h, r), reach = r * MM * 1.6; for (let o = 0; o < shade.length; o++) shade[o] *= 1 / (1 + much * Math.max(0, soft[o] - h[o]) * 2.2 / reach); }
  const order = Float32Array.from(h).sort(), top = order[Math.floor(order.length * 0.995)], floor = Math.max(order[Math.floor(order.length * 0.004)], top - bark.relief * 1000), span = top - floor;
  const color = Buffer.alloc(N * N * 3), normal = Buffer.alloc(N * N * 3), relief = Buffer.alloc(N * N * 3), mean = [0, 0, 0];
  for (let j = 0, o = 0; j < N; j++) for (let i = 0; i < N; i++, o++) {
    const x = (i + 0.5) / N, y = 1 - (j + 0.5) / N, low = clamp((top - h[o]) / span), c = bark.colour(facts[o], low, shade[o], x, y).map((v) => Math.max(0.004, v));
    const dx = (h[j * N + wrap(i + 1, N)] - h[j * N + wrap(i - 1, N)]) / (2 * MM), dy = (h[wrap(j - 1, N) * N + i] - h[wrap(j + 1, N) * N + i]) / (2 * MM), l = 1 / Math.hypot(dx, dy, 1);
    for (let k = 0; k < 3; k++) { color[o * 3 + k] = toSrgb(c[k]); mean[k] += c[k] / (N * N); }
    normal[o * 3] = Math.round(127.5 - 127.5 * dx * l); normal[o * 3 + 1] = Math.round(127.5 - 127.5 * dy * l);
    normal[o * 3 + 2] = Math.round(255 * clamp(bark.rough + 0.05 * (1 - low) * 0 + 0.04 * (shade[o] - 0.8)));
    relief[o * 3] = Math.round(255 * (1 - low)); relief[o * 3 + 1] = Math.round(255 * clamp(shade[o])); relief[o * 3 + 2] = 0;
  }
  return { color, normal, relief, mean, span: span / 1000 };
}

const args = process.argv.slice(2), opt = (name) => { const i = args.indexOf(`--${name}`); return i < 0 ? null : args.splice(i, 2)[1]; };
const out = opt('out') ?? 'assets/surfaces/bark-grown', look = opt('look'), ids = args.length ? args : Object.keys(BARKS);
if (process.argv[1]?.endsWith('grow-bark.mjs')) for (const id of ids) {
  const from = performance.now(), { color, normal, relief, mean, span } = growBark(id), raw = { raw: { width: N, height: N, channels: 3 } };
  if (look) {
    mkdirSync(look, { recursive: true });
    // (lit from the upper left, as a flat board)
    const lit = Buffer.alloc(N * N * 3); for (let o = 0; o < N * N; o++) { const nx = normal[o * 3] / 127.5 - 1, ny = normal[o * 3 + 1] / 127.5 - 1, nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)), ao = relief[o * 3 + 1] / 255, light = 2.3 * Math.max(0, -0.62 * nx + 0.42 * ny + 0.66 * nz) * (0.35 + 0.65 * ao) + 0.8 * ao; for (let k = 0; k < 3; k++) { const v = (color[o * 3 + k] / 255) ** 2.2 * light; lit[o * 3 + k] = Math.round(255 * clamp(v / (v * 0.35 + 1)) ** (1 / 2.2)); } }
    await sharp(lit, raw).png().toFile(`${look}/${id}-lit.png`); await sharp(color, raw).png().toFile(`${look}/${id}-c.png`); const g = Buffer.alloc(N * N); for (let o = 0; o < g.length; o++) g[o] = relief[o * 3]; await sharp(g, { raw: { width: N, height: N, channels: 1 } }).png().toFile(`${look}/${id}-h.png`);
  }
  if (!look || args.includes('--write')) {
    const parts = await Promise.all([sharp(color, raw).webp({ quality: 88, smartSubsample: true }).toBuffer(), sharp(normal, raw).webp({ quality: 90, smartSubsample: true }).toBuffer(), sharp(relief, raw).webp({ quality: 92, smartSubsample: true }).toBuffer()]);
    const head = Buffer.alloc(16); head.write('DSB1', 0, 'latin1'); parts.forEach((p, i) => head.writeUInt32LE(p.length, 4 + i * 4));
    const bundle = Buffer.concat([head, ...parts]), file = `${id}.${createHash('sha256').update(bundle).digest('hex').slice(0, 8)}.bark`; mkdirSync(out, { recursive: true }); writeFileSync(`${out}/${file}`, bundle);
    const list = `${out}/manifest.json`, manifest = existsSync(list) ? JSON.parse(readFileSync(list, 'utf8')) : { barks: {} };
    manifest.barks[id] = { file, mean: mean.map((v) => +v.toFixed(4)), grown: 'tools/grow-bark.mjs' }; writeFileSync(list, JSON.stringify(manifest, null, 2) + '\n'); console.log(file, (bundle.length / 1048576).toFixed(2), 'MB');
  }
  console.log(id, `relief ${(span * 1000).toFixed(1)} mm`, 'mean', mean.map((v) => v.toFixed(3)).join(' '), `${((performance.now() - from) / 1000).toFixed(1)} s`);
}
