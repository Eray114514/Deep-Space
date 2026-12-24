// The grass within arm's reach. Every strip that meadow.js and plume-grass.js bend
// into a blade is grown here once more as a leaf: out of the same crown and much along
// the same curve, but round where that has corners, folded along its midrib and half as
// broad, with thinner leaves beside it for the width it lost. Past a few paces it closes
// up into that strip again: one end of its morph is the near mesh, exactly.
//
// What a leaf looks like is worked out for each pixel (../../webgpu/world/hand-blades-wgsl.js)
// from where on it that is; no picture is used.
import * as THREE from 'three';
import { growWeeds } from './hand-weeds.js';

const TURN = 2 * Math.PI;
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a, f = [0, 1, 0]) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : f; };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// The shader knows a leaf by the row its code begins at; under it are the leaves of the
// floor and the strands of a plume, which are drawn as they are in the near mesh.
export const HAND_ROW = 400, HAND_ROWS = 200;
// how broad a leaf is beside its strip, and those that stand by it
const OWN = [0.50, 0.36];
// The leaves are grown at two levels: what the feet stand in, and the paces round that,
// where a pixel is wider than the finest of them. There a curve may stand so many times as
// far off its rows, one leaf at the most stands by another and one of short grass by none;
// they are the broader for it.
const PALM = { loose: 1, most: 9, share: (own) => own };
const HAND = { loose: 4, most: 1, share: ([own, beside], many) => (many < 1 ? [own + many * beside, 0] : [own * 1.2, beside * 1.3]) };
// how deep its gutter is, over half its width
const GUTTER = 0.42;

// What a kind of leaf does with its weight. rows: the fewest and the most it is made of;
// fine: millimetres that its curve may stand off them, which says how many it gets;
// beside: how many more stand by it; droop: how far it gives, radians; stray: how far it
// leaves its way; sway: how far to and fro; roll: how far it turns about itself; broken: how many have snapped;
// crowd: how near its foot is drawn to the middle of its tuft.
const KINDS = {
  leaf: { rows: [5, 18], fine: 0.45, sides: 2, beside: 1.7, droop: 0.75, stray: 0.35, roll: 1.1, broken: 0.05, crowd: 0.55 },
  shoot: { rows: [3, 8], fine: 0.7, sides: 2, beside: 0.8, droop: 0.5, stray: 0.5, roll: 0.8, broken: 0, crowd: 0 },
  dead: { rows: [4, 12], fine: 0.8, sides: 2, beside: 0.6, droop: 0.6, stray: 0.9, roll: 2.2, broken: 0.3, crowd: 0.3 },
  // (those of silver grass, ./plume-grass.js, are strips no broader than they grow)
  arch: { rows: [5, 24], fine: 0.26, sides: 2, beside: 0.8, droop: 0.42, stray: 0.34, roll: 1.5, sway: 0.11, broken: 0.04, crowd: 0.2, own: [0.80, 0.50] },
  stem: { rows: [4, 6], fine: 0.5, sides: 2, beside: 0, droop: 0, stray: 0, roll: 0, broken: 0, crowd: 0 },
  sprig: { rows: [3, 5], fine: 0.8, sides: 2, beside: 0, droop: 0.2, stray: 0.2, roll: 0, broken: 0, crowd: 0 },
};

// The curve of a strip with the weight of the leaf on it, in STEPS straight parts: it gives
// more the thinner it gets and goes the way its whole tuft has been combed. `at(t)` is its
// place and frame at any share t of it, `along` its parts, one after the other.
const STEPS = 24;
function hang(shape, rng, habit, tuft) {
  const both = () => 2 * rng() - 1, fall = habit.droop * (0.35 + 1.1 * rng()), drift = habit.stray * both(), turn = habit.roll * both(), first = 0.28 * both();
  const snap = rng() < habit.broken ? 0.42 + 0.36 * rng() : 2, over = 1.1 + 0.8 * rng(), wave = 0.05 * both(), phase = rng() * TURN, sway = habit.sway ?? 0, comb = tuft ? tuft.comb * (0.5 + rng()) : 0;
  const place = new Float64Array(3 * STEPS + 3), along = new Float64Array(3 * STEPS), long = new Float64Array(STEPS), foot = shape.point(0), tip = shape.point(1);
  // it bends about the level line across the way it leans
  const run = Math.hypot(tip[0] - foot[0], tip[2] - foot[2]), ax = run > 1e-9 ? (tip[2] - foot[2]) / run : 0, az = run > 1e-9 ? (foot[0] - tip[0]) / run : -1;
  const turned = (x, y, z, t) => {
    const a = fall * t ** 2.3 + wave * Math.sin(9 * t + phase) + over * clamp((t - snap) / 0.05, 0, 1), c = Math.cos(a), s = Math.sin(a), d = (x * ax + z * az) * (1 - c);
    const u = x * c - az * y * s + ax * d, v = y * c + (az * x - ax * z) * s, w = z * c + ax * y * s + az * d, b = drift * t * t + sway * Math.sin(5.5 * t + 2 * phase), p = Math.cos(b), q = Math.sin(b), k = comb * t ** 1.3;
    return tuft ? norm([u * p + w * q + tuft.way[0] * k, v, w * p - u * q + tuft.way[2] * k]) : [u * p + w * q, v, w * p - u * q];
  };
  const pull = tuft ? habit.crowd : 0; let from = foot;
  place[0] = foot[0] + (tuft ? (tuft.heart[0] - foot[0]) * pull : 0); place[1] = foot[1]; place[2] = foot[2] + (tuft ? (tuft.heart[2] - foot[2]) * pull : 0);
  for (let i = 0; i < STEPS; i++) {
    const to = shape.point((i + 1) / STEPS), x = to[0] - from[0], y = to[1] - from[1], z = to[2] - from[2], l = Math.hypot(x, y, z), way = turned(x / l, y / l, z / l, (i + 0.5) / STEPS); from = to; long[i] = l;
    for (let k = 0; k < 3; k++) { along[3 * i + k] = way[k]; place[3 * i + 3 + k] = place[3 * i + k] + way[k] * l; }
  }
  const at = (t) => {
    const x = Math.min(STEPS - 1e-6, Math.max(0, t * STEPS)), i = Math.floor(x), f = x - i, j = Math.round(x), p = 3 * Math.max(0, j - 1), q = 3 * Math.min(STEPS - 1, j), g = clamp(x - j + 0.5, 0, 1);
    const go = norm([along[p] + (along[q] - along[p]) * g, along[p + 1] + (along[q + 1] - along[p + 1]) * g, along[p + 2] + (along[q + 2] - along[p + 2]) * g]);
    const face = shape.at(t).face, flat = turned(face[0], face[1], face[2], t), out = flat[0] * go[0] + flat[1] * go[1] + flat[2] * go[2];
    const up = norm([flat[0] - go[0] * out, flat[1] - go[1] * out, flat[2] - go[2] * out]), side = norm(cross(go, up), [1, 0, 0]), a = first + turn * t, c = Math.cos(a), s = Math.sin(a), o = 3 * i;
    return { c: [place[o] + (place[o + 3] - place[o]) * f, place[o + 1] + (place[o + 4] - place[o + 1]) * f, place[o + 2] + (place[o + 5] - place[o + 2]) * f],
      face: [up[0] * c - side[0] * s, up[1] * c - side[1] * s, up[2] * c - side[2] * s], edge: [side[0] * c + up[0] * s, side[1] * c + up[1] * s, side[2] * c + up[2] * s] };
  };
  return { at, along, long };
}
// Rows along a curve so that no part of it stands off them by more than another: shares t
// of it, the tip left out.
function rowsOf({ along, long }, [few, most], fine) {
  const sum = new Float64Array(STEPS + 1); let before = 0, whole = 0;
  for (let i = 0; i < STEPS; i++) {
    const p = 3 * i, q = 3 * Math.min(STEPS - 1, i + 1), bend = Math.acos(clamp(along[p] * along[q] + along[p + 1] * along[q + 1] + along[p + 2] * along[q + 2], -1, 1));
    sum[i + 1] = sum[i] + Math.sqrt(0.5 * (before + bend) * STEPS + 0.35) / STEPS; before = bend; whole += long[i];
  }
  const n = clamp(Math.round(sum[STEPS] * Math.sqrt(whole * 125 / fine)), few, most), rows = [0];
  for (let k = 1, i = 0; k < n; k++) { const want = sum[STEPS] * k / n; while (sum[i + 1] < want) i++; rows.push((i + (want - sum[i]) / (sum[i + 1] - sum[i])) / STEPS); }
  return { rows, share: (t) => { const x = Math.min(STEPS - 1e-6, t * STEPS), i = Math.floor(x); return (sum[i] + (sum[i + 1] - sum[i]) * (x - i)) / sum[STEPS]; } };
}
// The outline of a leaf: drawn in at the sheath, broad to past the middle, then a long point.
const outline = (t) => Math.min(1, 0.52 + 2.6 * t) * Math.sqrt(Math.max(0, 1 - t ** 2.6)) * (1 - 0.18 * t);

/**
 * @param {Builder} b what the near mesh was built from
 * @param {THREE.BufferGeometry} near that mesh, graded and with its own reduction
 * @param {object[]} strokes its strips, as a leaf goes by them: `first` of its vertices in
 *   the near mesh, the `rows` it has there, its `tone` and `kind`, `at(t)` its place and
 *   frame and `point(t)` its place alone, `half` its greatest half width, `another(rng)` the same of a leaf that might
 *   stand by it, and `heart`, the middle of the tuft it belongs to
 * @param {() => number} rng seeded generator of its own
 * @param {(t: number, y: number) => number} light how much of it gets to a height
 * @param {number} floorFrom the first index of the near mesh that is no blade
 * @param {object[]} [heads] the feathered heads of silver grass: the `strands` each has in the near mesh and
 *   `branches(rng, k, many)`, one of those it really has. They get a mesh of their own, `userData.plumes` of each level.
 * @param {number} [sun] how much of the light of the near mesh its leaves are given: those of a thin sward stand more
 *   open to it than that mesh knows
 * @returns {Generator<undefined, THREE.BufferGeometry[]>} both levels, the nearest first; a
 *   step to a blade: all of it is some thirty milliseconds, which no frame has to spare
 */
export function handPatch(b, near, strokes, rng, light, floorFrom, heads = null, sun = 1) {
  const own = Object.fromEntries(Object.entries(near.attributes).map(([name, { array }]) => [name, array]));   // (they may be let go of once they are on the card)
  own.index = near.index.array; own.meadowColor = near.userData.meadowColor;
  const lots = strokes.map(() => Math.floor(4294967296 * rng())), first = Math.floor(4294967296 * rng());
  return (function* () { return [yield* grow(b, own, strokes, lots, first, light, floorFrom, PALM, heads, sun), yield* grow(b, own, strokes, lots, first, light, floorFrom, HAND, heads, sun)]; })();
}
// the numbers of one leaf: the same at both levels
function leafRng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// The heads of silver grass. Each branch is a thread with a pair of spikelets to every few
// millimetres of it, drawn by the shader (silkSpikes) on a strip along it, and close by on a
// second one across that; at the end of its morph it lies on a strand of the near mesh.
export const PLUME_ROW = 800;
function* plumes(near, heads, first, level) {
  const { position: P, normal: N, color: C } = near, out = { position: [], normal: [], color: [], lodPosition: [], lodNormal: [], lodColor: [], bladeSide: [] }, index = []; let count = 0;
  const cross2 = level === PALM ? [[0, [0, 0.19, 0.38, 0.57, 0.76, 0.88]], [1.57, [0, 0.38, 0.66, 0.85]]] : [[0, [0, 0.38, 0.76]]];
  for (const [which, { strands, branches }] of heads.entries()) {
    const rng = leafRng(first + 7919 * which), fan = strands.length > 4, many = fan ? 20 : 9, shown = level === PALM ? many : fan ? 15 : 7;
    for (let k = 0; k < shown; k++) {
      const lot = leafRng(Math.floor(4294967296 * rng())), { along, half } = branches(lot, k, many), own = lot(), roll = 6.283 * lot(), { first: at, rows: old } = strands[k % strands.length];
      for (const [turn, rows] of cross2) {
        const start = count;
        for (const t of [...rows, 1]) {
          const c = along(t), a = along(Math.max(0, t - 0.03)), z = along(Math.min(1, t + 0.03)), go = norm([z[0] - a[0], z[1] - a[1], z[2] - a[2]]), side = norm(cross(Math.abs(go[1]) > 0.97 ? [1, 0, 0.2] : [0, 1, 0], go)), up = cross(go, side), q = roll + turn + 0.9 * t, e = side.map((v, i) => v * Math.cos(q) + up[i] * Math.sin(q)), n = norm(cross(go, e));
          let i = 0; while (i < old.length - 1 && t > old[i + 1]) i++;
          const tip = i + 1 === old.length, f = (t - old[i]) / ((tip ? 1 : old[i + 1]) - old[i]), low = 3 * (at + 2 * i);
          const mix2 = (A, u) => [0, 1, 2].map((q) => (1 - f) * ((1 - u) * A[low + q] + u * A[low + 3 + q]) + f * (tip ? A[low + 6 + q] : (1 - u) * A[low + 6 + q] + u * A[low + 9 + q]));
          for (const u of t === 1 ? [0.5] : [0, 1]) {
            const w = (2 * u - 1) * half * (level === PALM ? 1 : 1.18) * (t < 0.1 ? 0.7 : 1 - 0.25 * t);
            out.position.push(c[0] + e[0] * w, c[1] + e[1] * w, c[2] + e[2] * w); out.normal.push(...n); out.color.push(...mix2(C, u), 1);
            out.lodPosition.push(...mix2(P, u), 0); out.lodNormal.push(...norm(mix2(N, u)), (PLUME_ROW + Math.round(200 * t)) * 256 + Math.round(254 * u)); out.lodColor.push(...mix2(C, u)); out.bladeSide.push(...e, own); count++;
          }
        }
        for (let r = 0; r < rows.length; r++) { const o = start + 2 * r; if (r === rows.length - 1) index.push(o, o + 1, o + 2); else index.push(o, o + 1, o + 3, o, o + 3, o + 2); }
      }
      yield;
    }
  }
  const g = new THREE.BufferGeometry();
  for (const [name, values] of Object.entries(out)) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(values), values.length / count));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(index), 1)); g.computeBoundingSphere();
  g.userData.meadowColor = near.meadowColor; g.userData.heads = true;
  return g;
}
function* grow(b, near, strokes, lots, first, light, floorFrom, level, heads, sun) {
  const { position: P, normal: N, color: C } = near, tufts = new Map();
  const position = [], normal = [], color = [], lodPosition = [], lodNormal = [], lodColor = [], bladeSide = [], index = []; let count = 0;
  // the near mesh at a share t of a strip, from its left edge (0) to its right (1)
  const here = new Float64Array(9);
  const strip = ({ first, rows }, t, u) => {
    let i = 0; while (i < rows.length - 1 && t > rows[i + 1]) i++;
    const last = i + 1 === rows.length, end = last ? 1 : rows[i + 1], f = clamp((t - rows[i]) / (end - rows[i]), 0, 1), low = 3 * (first + 2 * i), high = low + 6, k0 = (1 - f) * (1 - u), k1 = (1 - f) * u, k2 = last ? f : f * (1 - u), k3 = last ? 0 : f * u;
    for (let k = 0; k < 3; k++) {
      here[k] = P[low + k] * k0 + P[low + 3 + k] * k1 + P[high + k] * k2 + (k3 && P[high + 3 + k] * k3);
      here[3 + k] = N[low + k] * k0 + N[low + 3 + k] * k1 + N[high + k] * k2 + (k3 && N[high + 3 + k] * k3);
      here[6 + k] = C[low + k] * k0 + C[low + 3 + k] * k1 + C[high + k] * k2 + (k3 && C[high + 3 + k] * k3);
    }
  };
  // how much light there is at a share of a strip: that of the leaf's own height, times
  // what shade the near mesh baked over the light of its height
  const openAt = (s, t, on, y) => { strip(s, on, 0.5); return light(t, y) * here[7] / Math.max(1e-6, s.tone[1] * s.gain[1] * light(on, here[1])); };
  // half: its half width; sides: 3 with a gutter, 2 flat; beside: it is not the strip's own
  const leaf = (s, curve, half, sizes, fine, sides, beside, lot) => {
    const { rows, share } = rowsOf(curve, sizes, fine), n = rows.length, first = count, [red, green, blue] = s.tone.map((v, k) => v * s.gain[k]), own = s.rows.length;
    const put = (x, y, z, face, open, edge, code, wide = 1e-4) => {   // (the way across it is as long as half of it is wide)
      position.push(x, y, z); normal.push(face[0], face[1], face[2]); color.push(red, green, blue, open); bladeSide.push(edge[0] * wide, edge[1] * wide, edge[2] * wide, lot); lodNormal.push(here[3], here[4], here[5], code); count++;
      // (a leaf beside another shuts on its own middle, and is gone)
      if (beside) lodColor.push(red * open, green * open, blue * open); else { lodPosition.push(here[0], here[1], here[2], 0); lodColor.push(here[6], here[7], here[8]); }
    };
    // where each row goes on the strip: the strip's own rows are hit, the rest lie between
    let q0 = 0, t0 = 0, q1 = 0, t1 = 0, next = 1;
    for (let r = 0; r < n; r++) {
      if (r >= q1) { q0 = q1; t0 = t1; t1 = next < own ? s.rows[next] : 1; q1 = next < own ? clamp(Math.round(share(t1) * n), next, n - own + next) : n; next++; }
      const t = rows[r], on = t0 + (t1 - t0) * (r - q0) / (q1 - q0), { c, face, edge } = curve.at(t), w = half * outline(t) * (s.heart ? 1 : Math.min(1, 0.38 + 3.4 * t)), open = openAt(s, t, on, c[1]), under = r ? 0 : 0.032;   // (its foot is in the soil, or one sees that it is cut off)
      for (let k = 0; k < sides; k++) {
        const u = sides === 3 ? k - 1 : 2 * k - 1, fold = sides === 3 ? (1 - Math.abs(u)) * GUTTER * w * (1 - 0.6 * t) : 0;
        if (beside) lodPosition.push(c[0], c[1], c[2], 0); else strip(s, on, 0.5 + (s.flip ? -0.5 : 0.5) * u);
        put(c[0] + edge[0] * u * w - face[0] * fold, c[1] + edge[1] * u * w - face[1] * fold - under, c[2] + edge[2] * u * w - face[2] * fold, face, open, edge, (HAND_ROW + Math.round(HAND_ROWS * t)) * 256 + 127 + 127 * u, Math.max(1e-4, w));
      }
    }
    const { c, face, edge } = curve.at(1), open = openAt(s, 1, 1, c[1]), tip = count;
    if (beside) lodPosition.push(c[0], c[1], c[2], 0);
    put(c[0], c[1], c[2], face, open, edge, (HAND_ROW + HAND_ROWS) * 256 + 127);
    for (let r = 0; r < n; r++) for (let k = 0; k < sides - 1; k++) {
      const a = first + r * sides + k; if (r === n - 1) index.push(a, a + 1, tip); else index.push(a, a + 1, a + sides + 1, a, a + sides + 1, a + sides);
    }
  };
  const combs = leafRng(first);
  for (let i = 0; i < strokes.length; i++) {
    const s = strokes[i], rng = leafRng(lots[i]);
    s.gain = [0, 1, 2].map((k) => C[3 * s.first + k] / b.col[3 * s.first + k]);   // (what it was graded by)
    if (s.heart && !tufts.has(s.heart)) { const a = combs() * TURN; tufts.set(s.heart, { heart: s.heart, stroke: s, way: [Math.cos(a), 0, Math.sin(a)], comb: 0.12 + 0.50 * combs() }); }
    const habit = KINDS[s.kind], tuft = tufts.get(s.heart), [own, beside] = level.share(habit.own ?? OWN, habit.beside), rows = level === PALM ? habit.rows : [Math.max(2, s.rows.length, habit.rows[0] >> 1), habit.rows[1] >> 1], fine = habit.fine * level.loose;
    const sort = s.kind === 'arch' ? 1 : 0;
    leaf(s, hang(s, rng, habit, tuft), s.half * own, rows, fine, habit.sides, false, sort + rng());
    for (let k = beside ? Math.min(level.most, Math.floor(habit.beside + rng())) : 0; k > 0; k--) leaf(s, hang(s.another(rng), rng, habit, tuft), s.half * beside * (0.8 + 0.4 * rng()), rows, 2 * fine, 2, true, sort + rng());
    yield;
  }
  // The foot of each tuft: the short sheaths its leaves come out of, close against one another, and
  // last year's leaves fallen over on the soil round it. (They shut on themselves, as what stands beside a leaf does.)
  for (const { heart, stroke } of tufts.values()) {
    const rng = leafRng(Math.floor(4294967296 * combs())), [red, green, blue] = stroke.tone.map((v, k) => v * stroke.gain[k]), glow = 0.25 * red + 0.68 * green + 0.07 * blue;
    const bit = ([x, y, z], [mx, my, mz], face, edge, open, code, tone, lot) => {
      position.push(x, y, z); normal.push(...face); color.push(...tone, open); bladeSide.push(...edge.map((v) => v * 0.004), lot); lodPosition.push(mx, my, mz, 0); lodNormal.push(0, 1, 0, code); lodColor.push(tone[0] * open, tone[1] * open, tone[2] * open); return count++;
    };
    for (let k = level === PALM ? 13 : 6; k > 0; k--) {
      const a = rng() * TURN, r = 0.030 * Math.sqrt(rng()), lean = 0.10 + 14 * r * rng(), tall = 0.035 + 0.075 * rng(), half = 0.0032 + 0.0030 * rng(), c = Math.cos(a), d = Math.sin(a), lot = rng(), way = a + 1.2 * (rng() - 0.5), e = [-Math.sin(way), 0, Math.cos(way)];
      const foot = [heart[0] + c * r, -0.008, heart[2] + d * r], top = [foot[0] + Math.cos(way) * Math.sin(lean) * tall, foot[1] + Math.cos(lean) * tall, foot[2] + Math.sin(way) * Math.sin(lean) * tall], face = norm([Math.cos(way) * Math.cos(lean), Math.sin(lean) + 0.2, Math.sin(way) * Math.cos(lean)]), tone = [red, green, blue].map((v, q) => 0.86 * v + 0.42 * glow * [1.28, 1.04, 0.50][q]);
      const p = bit([foot[0] - e[0] * half, foot[1], foot[2] - e[2] * half], foot, face, e, light(0, 0), HAND_ROW * 256, tone, lot), q = bit([foot[0] + e[0] * half, foot[1], foot[2] + e[2] * half], foot, face, e, light(0, 0), HAND_ROW * 256 + 254, tone, lot), o = bit(top, foot, face, e, light(0.3, top[1]), (HAND_ROW + 40) * 256 + 127, tone, lot);
      index.push(p, q, o);
    }
    for (let k = level === PALM ? 5 : 2; k > 0; k--) {
      const a = rng() * TURN, long = 0.07 + 0.11 * rng(), half = 0.0016 + 0.0014 * rng(), high = 0.012 + 0.022 * rng(), turn = 2.2 * (rng() - 0.5), lot = rng(), roll = 1.6 * (rng() - 0.5), rows = level === PALM ? 5 : 3, shade = 0.55 + 0.55 * rng(), tone = [1.46, 1.12, 0.52].map((v) => v * glow * shade), first = count;
      const on = (t) => { const w = a + turn * t * 0.5; return [heart[0] + Math.cos(w) * (0.012 + long * t), 0.003 + high * Math.sin(Math.PI * Math.min(1, 0.22 + 1.05 * t)) * (1 - 0.5 * t), heart[2] + Math.sin(w) * (0.012 + long * t)]; }, middle = on(0.4);
      for (let r = 0; r <= rows; r++) {
        const t = r / rows, c = on(t), w = a + turn * t, tilt = roll * t, e = [-Math.sin(w) * Math.cos(tilt), Math.sin(tilt), Math.cos(w) * Math.cos(tilt)], face = norm([Math.sin(w) * Math.sin(tilt), Math.cos(tilt), -Math.cos(w) * Math.sin(tilt)]), h = half * outline(t) * (r ? 1 : 0.25), open = light(0.25 + 0.2 * t, c[1]) * (0.75 + 0.5 * t), code = (HAND_ROW + 40 + Math.round(110 * t)) * 256;
        if (r === rows) { bit(c, middle, face, e, open, code + 127, tone, lot); break; }
        for (const u of [-1, 1]) bit([c[0] + e[0] * h * u, c[1] + e[1] * h * u, c[2] + e[2] * h * u], middle, face, e, open, code + 127 + 127 * u, tone, lot);
      }
      for (let r = 0; r < rows; r++) { const o = first + 2 * r; if (r === rows - 1) index.push(o, o + 1, o + 2); else index.push(o, o + 1, o + 3, o, o + 3, o + 2); }
    }
    yield;
  }
  // The broad leaves among them.
  yield* growWeeds(b, near, leafRng, first, level === PALM, (v) => {
    position.push(...v.position); normal.push(...v.normal); color.push(...v.colour, v.open); bladeSide.push(...v.edge, v.lot); lodPosition.push(...v.lodPosition, v.where); lodNormal.push(...v.lodNormal, v.code); lodColor.push(...v.lodColor); return count++;
  }, index);
  // what else grows and lies on the floor, as it is
  const held = new Int32Array(P.length / 3).fill(-1); for (const { first: from, end } of b.weeds) held.fill(-2, from, end);
  const code = near.lodNormal, end = near.lodPosition;
  for (const i of near.index.subarray(floorFrom)) {
    if (heads && C[3 * i] < 0) continue;   // (its heads are a mesh of their own)
    if (held[i] === -2) continue;
    if (held[i] < 0) {
      const p = 3 * i, q = 4 * i; held[i] = count++;
      position.push(P[p], P[p + 1], P[p + 2]); normal.push(N[p], N[p + 1], N[p + 2]); color.push(C[p], C[p + 1], C[p + 2], 1); bladeSide.push(1, 0, 0, 0);
      lodPosition.push(end[q], end[q + 1], end[q + 2], end[q + 3]); lodNormal.push(N[p], N[p + 1], N[p + 2], code[q + 3]); lodColor.push(C[p], C[p + 1], C[p + 2]);
    }
    index.push(held[i]);
  }
  if (sun !== 1) for (let i = 3; i < color.length; i += 4) color[i] *= sun;
  const g = new THREE.BufferGeometry();
  for (const [name, values] of Object.entries({ position, normal, color, lodPosition, lodNormal, lodColor, bladeSide })) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(values), values.length / count));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(index), 1)); g.computeBoundingSphere();
  g.userData.meadowColor = near.meadowColor; g.userData.strips = floorFrom; g.userData.heads = !heads && C.some((v) => v < 0);
  if (heads) g.userData.plumes = yield* plumes(near, heads, first, level);
  return g;
}
