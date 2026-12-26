// Silver grass: long leaves that arch over and hang, to the waist or the chest,
// and above them loose feathered heads on stiff stems. It takes the place of the
// meadow where the sward is deepest (plumeShare in
// ../../webgpu/world/ground-cover-wgsl.js) and is planted, reduced and drawn as
// that is (./meadow.js), one patch to a step of its lattice.
//
// A head is silk, not leaf: it keeps a colour of its own whatever the ground is,
// and lets the sun through. Its vertices say so by a colour below zero, which the
// shader takes the sign off (scatterVertex in scatter-wgsl.js).
import { makeRng } from '../../rng.js';
import { handPatch } from './hand-blades.js';
import { Builder, calmMeadow, matchMeadowColor, reducePatch, shelterPatch, upish } from './meadow.js';

const Y = [0, 1, 0], TURN = 2 * Math.PI;
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-8 ? scale(a, 1 / l) : Y; };
const flat = (angle) => [Math.cos(angle), 0, Math.sin(angle)];
const lerp = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t);

// Metres of the grown patch, before its instance makes it smaller or larger; the
// leaves top out near TOP and the heads a third of a metre over that.
const TOP = 1.12;
// what a leaf is over the colour of the sward: green, ripened, dead
const LEAF = [[0.92, 0.98, 0.98], [1.20, 1.05, 0.86], [1.72, 1.28, 1.02]];
// silk (linear albedo), fresh and tawny to old and silver
export const SILK = [[0.236, 0.190, 0.134], [0.440, 0.404, 0.330]];

const LEVELS = {
  near: { spread: 0.50, tufts: 7, leaves: [9, 12], width: [0.008, 0.013], under: 26, heads: 4 },
  // (as `wide` and `crest` in ./meadow.js: a patch for metres of it, seen from far)
  wide: { spread: 1.8, tufts: 9, width: [0.24, 0.38], silk: [0.13, 0.22] },
  crest: { spread: 3.3, tufts: 8, width: [0.62, 1.15], silk: [0.34, 0.60] },
};

// The way a stem runs that leaves its foot `from` radians off the upright and
// ends at `to`, giving more the thinner it gets: its place at any share of it.
function bough(root, way, length, from, to, ease = 1.7) {
  const N = 12, at = [root], step = length / N;
  for (let i = 0; i < N; i++) {
    const a = from + (to - from) * ((i + 0.5) / N) ** ease, p = at[i];
    at.push([p[0] + way[0] * Math.sin(a) * step, p[1] + Math.cos(a) * step, p[2] + way[2] * Math.sin(a) * step]);
  }
  return (t) => { const x = Math.min(N - 1e-6, Math.max(0, t * N)), i = Math.floor(x); return lerp(at[i], at[i + 1], x - i); };
}

// The same way and a share `more` of it straight on
const onward = (along, more) => {
  const end = along(1), back = along(0.95), go = [0, 1, 2].map((k) => (end[k] - back[k]) / 0.05);
  return (t) => { const s = t * (1 + more); return s <= 1 ? along(s) : add(end, scale(go, s - 1)); };
};

const ahead = (along, t) => { const p = along(Math.max(0, t - 0.03)), q = along(Math.min(1, t + 0.03)); return norm([q[0] - p[0], q[1] - p[1], q[2] - p[2]]); };
// the way across a ribbon along it that turns about itself as it goes
const breadth = (go, a) => { const across = norm(cross(Math.abs(go[1]) > 0.97 ? [1, 0, 0.2] : Y, go)); return norm(add(scale(across, Math.cos(a)), scale(cross(go, across), Math.sin(a)))); };
// A ribbon along it; `shape(t)` is its half width and `tone(t, p)` its colour.
function ribbon(b, along, rows, shape, tone, { roll = 0, keep = 0, silk = 0, lift = 0.5, face = null } = {}) {
  const first = b.count;
  for (const t of rows) {
    const c = along(t), go = ahead(along, t), edge = face ?? breadth(go, roll * (0.4 + t)), over = norm(cross(go, edge)), n = over[1] < 0 ? scale(over, -1) : over, w = shape(t), k = tone(t, c);
    b.vertex(add(c, scale(edge, -w)), upish(norm(add(n, scale(edge, -0.5))), lift), k, silk);
    b.vertex(add(c, scale(edge, w)), upish(norm(add(n, scale(edge, 0.5))), lift), k, silk);
  }
  const c = along(1), go = ahead(along, 1), n = norm(cross(go, norm(cross([0.1, 1, 0.05], go))));
  b.vertex(c, upish(n[1] < 0 ? scale(n, -1) : n, lift), tone(1, c), silk);
  b.strip(first, keep);
}

/**
 * Build one patch of it.
 * @param {() => number} rng seeded generator (src/rng.js)
 * @param {string} levelName near (all three walking levels) | wide | crest
 * @param {number[]} target  the mean colour its leaves are graded to
 */
export function buildPlumePatch(rng, levelName, target) {
  const level = LEVELS[levelName], near = levelName === 'near', b = new Builder();
  const range = (r) => r[0] + (r[1] - r[0]) * rng(), turn = () => rng() * TURN;
  // dark at the foot and bright over the sward, half by the leaf's own length
  const light = (t, y) => near ? 0.12 + 1.22 * Math.min(1, 0.42 * t + 0.58 * Math.max(0, y) / TOP) ** 1.05 : 0.36 + 0.62 * t;
  const leafTone = () => { const r = rng(), m = LEAF[r < 0.5 ? 0 : r < 0.86 ? 1 : 2], s = 0.78 + 0.44 * rng(); return scale(m, s); };
  // (its strips once more, for the leaves within reach: hand-blades.js)
  const strokes = [], stroke = (kind, along, roll, more) => ({ first: b.count, kind, ...more, point: along, at: (t) => {
    const go = ahead(along, t), edge = breadth(go, roll * (0.4 + t)), face = norm(cross(edge, go)), down = face[1] < 0 ? -1 : 1;
    return { c: along(t), along: go, face: scale(face, down), edge: scale(edge, down) };
  } });
  const blade = (root, way, length, width, from, to, rows, keep, kind = 'arch', heart = null) => {
    const tone = leafTone(), along = bough(root, way, length, from, to), roll = (rng() - 0.5) * 1.5;
    if (near) strokes.push(stroke(kind, along, roll, { rows, tone, heart, half: 0.5 * width, flip: norm(cross(breadth(ahead(along, 0.5), roll * 0.9), ahead(along, 0.5)))[1] < 0, another: (lot) => {
      const turn = 1.2 * (lot() - 0.5), out = [way[0] * Math.cos(turn) - way[2] * Math.sin(turn), 0, way[0] * Math.sin(turn) + way[2] * Math.cos(turn)];
      return stroke(kind, bough(add(root, [0.024 * (lot() - 0.5), 0, 0.024 * (lot() - 0.5)]), out, length * (0.45 + 0.6 * lot()), from * (0.6 + 0.8 * lot()), to * (0.6 + 0.8 * lot())), (lot() - 0.5) * 1.5, {});
    } }));
    ribbon(b, along, rows, (t) => 0.5 * width * Math.min(1, 0.5 + 2.4 * t) * (1 - t ** 2.4), (t, c) => scale(tone, light(t, c[1])), { roll, keep });
  };
  const feet = [], stems = [];
  for (let i = 0; i < level.tufts; i++) {
    const r = Math.sqrt((i + 0.2 + 0.6 * rng()) / level.tufts) * level.spread * 0.9, a = i * 2.39996323 + (rng() - 0.5) * 0.7;
    feet.push([Math.cos(a) * r, 0, Math.sin(a) * r]);
  }
  if (near) {
    feet.forEach((foot, i) => {
      const own = 0.86 + 0.24 * ((i * 0.618 + 0.3) % 1), width = range(level.width), count = Math.round(range(level.leaves));
      for (let k = 0; k < count; k++) {
        // the young ones stand up in the middle, the old hang outside them
        const age = (k + rng()) / count, angle = k * 2.39996323 + rng() * 0.9, way = flat(angle);
        const root = add(foot, add(scale(way, 0.012 + 0.045 * age), [0, -0.03, 0])), keep = k === 0 || k === 1 && i % 2 === 0 ? 2 : k < 4 ? 1 : 0;
        const length = TOP * own * (keep === 2 ? 1.04 : 0.86 + 0.42 * rng()), from = 0.05 + 0.34 * age, to = keep === 2 ? 0.5 + 0.4 * rng() : 0.7 + 1.75 * age * (0.7 + 0.5 * rng());
        blade(root, way, length, width * (0.8 + 0.4 * rng()), from, to, to > 1.2 ? [0, 0.34, 0.6, 0.82] : [0, 0.42, 0.76], keep, 'arch', foot);
      }
      // last year's leaves hang round the foot
      for (let k = 0; k < 3; k++) { const way = flat(turn()); blade(add(foot, [0, -0.01, 0]), way, 0.3 + 0.25 * rng(), width * 1.3, 0.5, 2.0, [0, 0.45], 0, 'dead', foot); }
      if (i < level.heads) stems.push([foot, 0.97 + 0.2 * rng()]);
    });
    for (let i = 0; i < level.under; i++) {
      const r = Math.sqrt(rng()) * level.spread, a = turn();
      blade([Math.cos(a) * r, -0.02, Math.sin(a) * r], flat(turn()), 0.3 + 0.5 * rng(), range(level.width), 0.05 + 0.3 * rng(), 0.5 + 0.9 * rng(), [0, 0.5], i < 8 ? 1 : 0);
    }
    // the stems: they are leaf and not silk, dry as straw, and run on into the head: a
    // strip comes to a point, and one that did so where the head begins let it float
    for (const [foot, tall] of stems) {
      const way = flat(turn()), lean = 0.05 + 0.10 * rng(), length = TOP * tall, along = bough(add(foot, [0, -0.02, 0]), way, length, 0.02, lean, 1.2);
      const whole = onward(along, 0.14), rows = [0, 0.45, 0.86], straw = [1.95, 1.50, 1.05];
      strokes.push(stroke('stem', whole, 0, { rows, tone: straw, half: 0.0028 }));
      ribbon(b, whole, rows, (t) => 0.0028 - 0.0008 * t, (t, c) => scale(straw, light(t, c[1])), { keep: 1 });
      foot.head = { from: along(1), way, lean };
    }
    shelterPatch(b);
  } else {
    // one broad fan of leaves to a tuft, and the heads of its stems over it
    feet.forEach((foot, i) => {
      const tall = TOP * (0.80 + 0.26 * ((i * 0.618 + 0.2) % 1)), face = flat(turn()), sunk = levelName === 'crest' ? 0.24 : 0.02;
      const along = bough(add(foot, [0, -sunk, 0]), flat(turn()), tall + sunk, 0.02, 0.3), tone = leafTone(), wide = range(level.width);
      ribbon(b, along, [0], () => 0.5 * wide, (t) => scale(tone, light(t, 0)), { face, lift: 0 });
    });
  }
  const bladeEnd = b.idx.length; b.bladeEnd = bladeEnd;

  // ---- the heads ----
  const silkTone = (r) => lerp(SILK[0], SILK[1], r), heads = [];
  if (near) stems.forEach(([foot], i) => {
    // Every strand is a strip of fringe (silkHair in ../../webgpu/world/plume-sward-wgsl.js):
    // hairs to both sides of a thread. A fan of them leaves the end of the stem one over
    // the other and nods to one side; one head in three is a close spindle of three.
    const { from, way, lean } = foot.head, spindle = i % 3 === 1, span = spindle ? 0.17 + 0.06 * rng() : 0.25 + 0.08 * rng(), age = rng(), nod = 0.30 + 0.60 * rng(), side = Math.atan2(way[2], way[0]);
    const axis = bough(from, way, span, lean, lean + 0.55 * nod, 1.4), own = silkTone(spindle ? 0.15 * age : 0.25 + 0.75 * age), shade = (k) => (t) => scale(own, k * (0.62 + 0.50 * t));
    // (and again for those who stand by it, hand-blades.js: many thin branches, that rise side by side and go over
    // together like a fountain; the first of them are what one sees from a few paces)
    const strands = [];
    heads.push({ strands, branches: (lot, k, many) => {
      if (spindle) { const up = 0.30 * k / many, out = flat(side + (lot() - 0.5) * 5); return { along: bough(axis(up), out, span * (0.98 - 0.75 * up) * (0.80 + 0.2 * lot()), lean + 0.03 + 0.10 * lot(), lean + 0.16 + 0.35 * nod * (0.6 + 0.8 * lot()), 1.4), half: 0.0052 }; }
      const up = (k * 0.618034) % 1, out = flat(side + (lot() - 0.5) * (2.5 - 1.3 * up));
      return { along: bough(axis(0.02 + 0.52 * up), out, span * (1.02 - 0.42 * up) * (0.80 + 0.34 * lot()), lean + 0.03 + 0.26 * (1 - up) * lot(), lean + 0.55 + nod * (1.1 + 1.3 * lot()), 1.45), half: 0.0068 };
    } });
    const strand = (along, wide, k, keep, roll) => {
      const first = b.count, rows = [0, 0.38, 0.76];
      strands.push({ first, rows });
      ribbon(b, along, rows, (t) => 0.5 * wide * (t < 0.1 ? 0.5 : t < 0.5 ? 1 : 0.7), shade(k), { roll, keep, silk: 1, lift: 0.8 });
      rows.forEach((t, r) => { for (const u of [0, 254]) b.leafUV[first + 2 * r + (u ? 1 : 0)] = (200 + Math.round(50 * t)) * 256 + u; }); b.leafUV[b.count - 1] = 250 * 256 + 127;
    };
    if (spindle) { strand(axis, 0.021, 0.95, 2, 0.2); strand(axis, 0.021, 1.05, 1, 1.9); strand(axis, 0.017, 1, 0, 3.4); return; }
    strand(axis, 0.017, 0.94, 2, rng() * 3);
    for (let k = 0; k < 11; k++) {
      const up = k / 11, out = flat(side + ((k * 2.39996323) % TURN - Math.PI) * (0.66 - 0.34 * up));
      strand(bough(axis(0.02 + 0.60 * up), out, span * (0.84 - 0.44 * up) * (0.82 + 0.36 * rng()), lean + 0.06 + 0.34 * (1 - up) * rng(), lean + 0.34 + nod * (0.7 + 0.8 * rng()), 1.3), 0.012 + 0.006 * rng(), 0.88 + 0.26 * rng(), k % 3 === 1 ? 1 : 0, rng() * 3);
    }
  });
  else feet.forEach((foot, i) => {
    const n = 2;
    for (let k = 0; k < n; k++) {
      const a = turn(), r = level.spread * 0.2 * Math.sqrt(rng()), tall = TOP * (0.80 + 0.26 * ((i * 0.618 + 0.2) % 1)) + 0.02 + 0.13 * rng(), way = flat(turn()), own = scale(silkTone(0.2 + 0.7 * rng()), 0.92 + 0.2 * rng()), w = range(level.silk);
      const along = bough([foot[0] + Math.cos(a) * r, tall - 0.10, foot[2] + Math.sin(a) * r], way, 0.42 + 0.1 * rng(), 0.05, 0.75);
      ribbon(b, along, [0, 0.42], (t) => 0.5 * w * (t ? 1 : 0.5), (t) => scale(own, 0.66 + 0.40 * t), { face: flat(turn()), silk: 1, lift: 0.1 });
    }
  });

  const grass = b.geometry(bladeEnd);
  if (target) matchMeadowColor(grass, target);
  const patches = [[grass, b]];
  if (near) {
    const mid = reducePatch(b, grass, 1), far = reducePatch(mid.builder, mid.geometry, 2);
    patches.push([mid.geometry, mid.builder], [far.geometry, far.builder]);
  } else calmMeadow(grass, 0.5);
  for (const [geometry, from] of patches) dressSilk(geometry, from, b);
  if (!near) return grass;
  return { grass, grassMid: patches[1][0], grassFar: patches[2][0], hand: handPatch(b, grass, strokes, makeRng('hand:silver:' + feet[1][0]), light, bladeEnd, heads) };
}

// Put the heads back in their own colour, which the grading of the leaves took
// off them, and say below zero that they are silk; in both ends of a reduction.
function dressSilk(geometry, from) {
  const { color, lodColor } = geometry.attributes;
  for (let i = 0; i < from.count; i++) if (from.silk[i]) for (let k = 0; k < 3; k++) {
    color.array[3 * i + k] = -from.col[3 * i + k];
    if (lodColor) lodColor.array[3 * i + k] = -from.col[3 * i + k];
  }
}
