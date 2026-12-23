// The sprig a card stands for, grown leaf by leaf: a twig with its buds, a
// stalk from every node and a real blade on the end of it.
//
// A sprig is laid out the way its card is drawn: x across, y from the wood
// (0) to the tip (1), z toward the light, all in the length of the card. The
// picture on the card is this same sprig seen straight on, so a card and the
// sprig that takes its place are one plant.
import { makeRng } from '../../rng.js';
import { BLADE_LEVELS, bladeMesh } from './leaf-blade.js';
import { LEAF_FORMS, LEAF_SHAPES } from './leaf-form.js';

const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mix = (a, b, t) => a + (b - a) * t;
const blend = (a, b, t) => a.map((v, i) => mix(v, b[i], t));
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const turn = (v, k, angle) => {
  const c = Math.cos(angle), s = Math.sin(angle), kv = cross(k, v), kd = dot(k, v) * (1 - c);
  return [v[0] * c + kv[0] * s + k[0] * kd, v[1] * c + kv[1] * s + k[1] * kd, v[2] * c + kv[2] * s + k[2] * kd];
};
const LIGHT = [0, 0, 1];

// Lengths in metres on a card `span` metres long. `sound`: the share of its old leaves that nothing has eaten.
export const LEAF_SPRIGS = {
  hazel: {
    span: 0.36, card: { fold: 0.5, twist: 0.16 },
    // leaves in two ranks along a shoot that turns a little at every node
    nodes: [8, 10], gap: [0.028, 0.038], zigzag: 0.24, bow: 0.3, radius: [0.0021, 0.0009],
    blade: [0.045, 0.108], half: 0.42, stalk: [0.009, 0.017], stalkRadius: 0.00075,
    leave: [0.72, 1.12], face: 0.74, roll: 0.36, sag: [0.12, 0.62],
    bend: { fold: [0.05, 0.32], curl: [0.1, 0.75], arch: [0.12, 0.85], ripple: [0.004, 0.02], waves: [1.2, 2.6], twist: [-0.32, 0.32] },
    wood: [1.05, 0.74, 0.5], stalkColour: [1.5, 1.12, 0.8], forks: 0.75,
  },
  oak: {
    span: 0.68, card: { fold: -0.34, twist: 0.16 },
    // short shoots off a crooked twig, each closing in a rosette
    shoots: [7, 9], reach: [0.09, 0.2], angle: [0.55, 1.05], radius: [0.0036, 0.0013],
    rosette: [5, 8], below: [1, 3], gap: [0.007, 0.013],
    blade: [0.084, 0.134], half: 0.3, stalk: [0.003, 0.007], stalkRadius: 0.0009,
    spread: [0.72, 1.35], face: 0.42, roll: 0.34, sag: [0, 0.34],
    bend: { fold: [0.02, 0.38], curl: [0.15, 0.95], arch: [0.05, 0.75], ripple: [0.008, 0.032], waves: [1.4, 2.8], twist: [-0.4, 0.4] },
    wood: [0.72, 0.6, 0.5], stalkColour: [1.35, 1.15, 0.7],
  },
  beech: {
    span: 0.7, card: { fold: -0.24, twist: 0.16 },
    // a flat spray: a shoot that turns at every node, side shoots to both hands of it, all in leaf and laid to the light
    nodes: [15, 17], gap: [0.033, 0.042], zigzag: 0.2, bow: 0.22, radius: [0.0027, 0.0009],
    spray: { shoots: [12, 14], from: 0.02, to: 0.84, leaves: [8, 3], angle: [0.84, 1.14] },
    sound: 0.7, blade: [0.052, 0.1], half: 0.31, stalk: [0.006, 0.011], stalkRadius: 0.0007,
    leave: [0.75, 1.05], face: 0.95, roll: 0.24, sag: [0.02, 0.42],
    bend: { fold: [0.04, 0.3], curl: [0.05, 0.55], arch: [0.08, 0.7], ripple: [0.008, 0.026], waves: [2.4, 4.2], twist: [-0.28, 0.28] },
    wood: [0.78, 0.6, 0.46], stalkColour: [1.4, 1.1, 0.7], forks: 0,
  },
  birch: {
    span: 0.56, card: { fold: -0.3, twist: 0.16 },
    // thin whips with small leaves that hang from long stalks, each its own way
    nodes: [18, 21], gap: [0.022, 0.029], zigzag: 0.12, bow: 0.3, radius: [0.0017, 0.0006],
    spray: { shoots: [13, 15], from: 0.02, to: 0.82, leaves: [10, 4], angle: [0.5, 0.95] },
    sound: 0.7, blade: [0.036, 0.07], half: 0.36, stalk: [0.01, 0.018], stalkRadius: 0.0005,
    leave: [0.55, 1.25], face: 0.45, roll: 0.55, sag: [0.2, 1.0],
    bend: { fold: [0.02, 0.3], curl: [0.1, 0.7], arch: [0.05, 0.65], ripple: [0.004, 0.018], waves: [1.4, 2.6], twist: [-0.4, 0.4] },
    wood: [0.62, 0.42, 0.34], stalkColour: [1.3, 1.1, 0.7], forks: 0,
  },
  hopea: {
    span: 0.7, card: { fold: 0.3, twist: 0.16 },
    // few leaves, far too large for their twigs, hanging a little from two sides of them
    nodes: [13, 15], gap: [0.04, 0.05], zigzag: 0.16, bow: 0.3, radius: [0.0026, 0.0011],
    spray: { shoots: [8, 10], from: 0.02, to: 0.76, leaves: [8, 4], angle: [0.7, 1.1] },
    sound: 0.75, blade: [0.115, 0.19], half: 0.21, stalk: [0.008, 0.014], stalkRadius: 0.0009,
    leave: [0.7, 1.1], face: 0.75, roll: 0.32, sag: [0.15, 0.8],
    bend: { fold: [0.08, 0.4], curl: [0.1, 0.6], arch: [0.15, 0.85], ripple: [0.004, 0.02], waves: [1.6, 3.2], twist: [-0.3, 0.3] },
    wood: [0.66, 0.6, 0.42], stalkColour: [1.2, 1.1, 0.7], forks: 0,
  },
  schefflera: {
    span: 0.98, card: { fold: 0.2, twist: 0.16 },
    // a few stout shoots, a crown of open hands at the end of each, every hand on a stalk as long as itself
    shoots: [4, 5], angle: [0.7, 1.2], reach: [0.2, 0.36], radius: [0.0058, 0.0036],
    rosette: [3, 4], below: [1, 1], gap: [0.02, 0.06], spread: [0.7, 1.3],
    fingers: { count: [7, 8], open: 4.7, least: 0.62 },
    sound: 0.8, blade: [0.16, 0.235], half: 0.14, stalk: [0.12, 0.23], stalkRadius: 0.0017,
    face: 0.95, roll: 0.3, sag: [0.05, 0.5],
    bend: { fold: [0.1, 0.45], curl: [0.05, 0.45], arch: [0.15, 0.85], ripple: [0.003, 0.014], waves: [1.5, 3], twist: [-0.2, 0.2] },
    wood: [0.6, 0.62, 0.46], stalkColour: [1.1, 1.15, 0.6], forks: 0,
  },
};

const memo = new Map();

/** The sprig as it is drawn on card `variant` (0 to 3) of a kind. */
export function growLeafSprig(kind, variant) {
  const key = `${kind}:${variant}`;
  if (memo.has(key)) return memo.get(key);
  const S = LEAF_SPRIGS[kind], rng = makeRng(`leaf-sprig:${key}`), unit = 1 / S.span;
  const between = ([a, b]) => a + rng() * (b - a), swing = (a) => (rng() * 2 - 1) * a;
  const leaves = [], twigs = [];
  let shape = Math.floor(rng() * LEAF_SHAPES);
  const setLeaf = (node, out, size, age, up) => {
    // the stalk leaves the wood along `out` and turns the blade to the light
    const dir = norm(out), stalk = between(S.stalk) * unit * mix(0.75, 1.1, clamp(size)), length = mix(S.blade[0], S.blade[1], size) * unit;
    const lift = norm(add(dir, up, 0.25)), hinge = add(node, lift, stalk);
    let face = norm(add(scale(norm(add(LIGHT, up, 0.35)), S.face), [swing(1), swing(1), swing(0.7)], S.roll));
    const sag = between(S.sag), side = norm(cross(dir, face)), way = turn(dir, side, -sag);
    face = norm(sub(face, scale(way, dot(face, way))));
    // a hand of leaflets: the middle one goes on where the stalk points, the others lie round the end of it
    const hand = S.fingers ? Math.round(between(S.fingers.count)) : 1, along = way, middle = (hand - 1) >> 1;
    for (let f = 0; f < hand; f++) setBlade(node, hinge, stalk, along, face, length, age, f === middle ? 0 : (f - (hand - 1) / 2) / ((hand - 1) / 2), f === middle);
  };
  const setBlade = (node, hinge, stalk, along, face, whole, age, aside, stalked) => {
    const F = S.fingers, length = F ? whole * mix(1, F.least, Math.abs(aside) ** 1.4) * (0.94 + rng() * 0.12) : whole;
    let way = along;
    if (F) {
      way = turn(along, face, aside * F.open / 2 + swing(0.08));
      // (each of them hangs a little from the end of the stalk)
      const side = norm(cross(way, face)), drop = -0.12 - 0.3 * rng(); way = turn(way, side, drop); face = norm(sub(face, scale(way, dot(face, way))));
      if (!stalked) { node = hinge; stalk = 0.004 * unit; hinge = add(node, way, stalk); }
    }
    const B = S.bend, young = 1 - age;
    leaves.push({
      kind, node, hinge, stalk, held: stalked, way, face, length, age, shape: shape % LEAF_SHAPES, seed: rng(),
      // a young leaf is still folded; an old one has opened, arched and rippled
      bend: { fold: between(B.fold) + 0.5 * young ** 2, curl: between(B.curl) * mix(0.5, 1, age), arch: between(B.arch) * mix(0.7, 1, age), sag: 0.12, ripple: between(B.ripple) * mix(0.5, 1, age), waves: between(B.waves), phase: rng() * 6.283, twist: between(B.twist) },
    });
    // the worn individuals are the last of a kind: young leaves stay clear of them
    shape += 1 + Math.floor(rng() * 3);
    if (age < 0.5) leaves.at(-1).shape = Math.floor(rng() * 2);
    else if (S.sound && rng() < S.sound) leaves.at(-1).shape %= 3;
  };

  if (S.nodes) {
    const shoot = (start, dir, count, side0, first) => {
      let at = start, way = dir, side = side0;
      const points = [at], bow = swing(S.bow);
      for (let i = 0; i < count; i++) {
        const u = i / Math.max(1, count - 1), step = between(S.gap) * unit * mix(1.05, 0.62, u ** 2);
        way = norm(turn(turn(way, LIGHT, side * S.zigzag * (0.6 + rng() * 0.5) * (i ? 1 : 0.5) + bow / count), [1, 0, 0], swing(0.1)));
        at = add(at, way, step); points.push(at);
        const size = (first ? 0.8 : 1) * mix(0.42, 1, Math.min(1, u * 2.6)) * mix(1, 0.3, Math.max(0, u - 0.55) / 0.45) * (0.72 + rng() * 0.4), out = turn(way, LIGHT, side * -between(S.leave) * mix(1.05, 0.5, u ** 3));
        const age = i >= count - 2 && first + i > 3 ? mix(0.55, 0.15, i - count + 2) : 0.7 + rng() * 0.3;
        setLeaf(at, add(out, LIGHT, 0.12 + swing(0.3)), clamp(size), age, [0, 0, 0]);
        side = -side;
      }
      twigs.push({ points, r0: S.radius[0] * unit * (first ? 0.7 : 1), r1: S.radius[1] * unit });
      return points;
    };
    const lead = Math.round(between(S.nodes)), side = rng() < 0.5 ? -1 : 1;
    // the first node stands clear of the wood
    const foot = [0, 0, 0], neck = add(foot, norm([swing(0.1), 1, swing(0.1)]), between([0.02, 0.05]) * unit);
    const points = shoot(neck, norm([swing(0.12), 1, 0.05]), lead, side, 0);
    twigs.push({ points: [foot, neck], r0: S.radius[0] * unit * 1.1, r1: S.radius[0] * unit });
    if (rng() < S.forks) {
      const from = points[2], way = norm([-side * 0.75, 0.75, 0.15]);
      shoot(from, way, 3, side, 3);
    }
    if (S.spray) {
      const P = S.spray, count = Math.round(between(P.shoots));
      for (let i = 0; i < count; i++) {
        const u = i / (count - 1), k = mix(P.from, P.to, u) * (points.length - 1), j = Math.min(points.length - 2, Math.floor(k));
        const way = norm(sub(points[j + 1], points[j])), hand = i % 2 ? side : -side;
        shoot(blend(points[j], points[j + 1], k - j), norm(add(turn(way, LIGHT, hand * between(P.angle) * mix(1.05, 0.72, u)), LIGHT, swing(0.2))), Math.max(2, Math.round(mix(P.leaves[0], P.leaves[1], u) + swing(0.8))), hand, 1);
      }
    }
  } else {
    const count = Math.round(between(S.shoots)), points = [[0, 0, 0]];
    let at = points[0], way = norm([swing(0.12), 1, swing(0.1)]);
    const rose = (tip, axis, n, room) => {
      let phi = rng() * 6.283;
      const u = norm(Math.abs(axis[2]) < 0.9 ? cross(axis, LIGHT) : cross(axis, [1, 0, 0])), v = cross(axis, u), up = scale(axis, 0.5);
      const extra = Math.round(between(S.below));
      for (let i = 0; i < n + extra; i++) {
        const k = i / (n + extra - 1), back = (n + extra - 1 - i) * between(S.gap) * unit * (i < extra ? 2.4 : 1);
        const node = add(tip, axis, -Math.min(back, room)), open = mix(between(S.spread) * 1.12, between(S.spread) * 0.8, k);
        const ring = add(scale(u, Math.cos(phi)), v, Math.sin(phi)), out = add(scale(axis, Math.cos(open)), ring, Math.sin(open));
        // the sheltered side of a rosette swings round to the light
        const lit = norm(add(out, LIGHT, 0.32));
        setLeaf(node, lit, clamp(0.25 + 0.75 * rng() * (1 - 0.35 * k)), i > n + extra - 2 && rng() < 0.5 ? 0.35 : 0.72 + rng() * 0.28, up);
        phi += 2.39996 + swing(0.3);
      }
    };
    let side = rng() < 0.5 ? -1 : 1;
    const long = 0.7;
    for (let i = 0; i < count; i++) {
      way = norm(turn(turn(way, LIGHT, side * (0.1 + rng() * 0.2)), [1, 0, 0], swing(0.14)));
      way = norm(blend(way, [0, 1, 0.03], 0.3));
      at = add(at, way, long / count * (0.8 + rng() * 0.4)); points.push(at);
      if (i === count - 1) break;
      const axis = norm(add(turn(way, LIGHT, side * between(S.angle)), LIGHT, 0.06 + swing(0.42))), reach = between(S.reach) * unit * mix(1.1, 0.8, i / count);
      const mid = add(add(at, axis, reach * 0.5), [0, 1, 0], reach * 0.07), tip = add(add(at, axis, reach), [0, 1, 0], reach * 0.16);
      twigs.push({ points: [at, mid, tip], r0: S.radius[0] * unit * 0.62, r1: S.radius[1] * unit });
      rose(tip, norm(sub(tip, mid)), Math.round(between(S.rosette)), reach * 0.7);
      side = -side;
    }
    twigs.push({ points, r0: S.radius[0] * unit, r1: S.radius[1] * unit });
    rose(at, way, Math.round(between(S.rosette)) + 1, 0.12);
  }
  const sprig = { kind, variant, span: S.span, leaves, twigs };
  settle(sprig);
  memo.set(key, sprig);
  return sprig;
}

// Where on a blade its light is worked out: across in half widths, and along.
const ACROSS = [-0.7, 0, 0.7], ALONG = [0.06, 0.5, 0.95];

// Bring the sprig within the bounds of its card, all of it by one scale, and
// work out how much of the sky each part of a leaf sees past the others.
function settle(sprig) {
  let x0 = 0, x1 = 0, y1 = 0;
  for (const leaf of sprig.leaves) for (const p of outlineOf(leaf)) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  const fit = Math.min(1.14, 0.985 / y1, 0.47 / Math.max(x1, -x0));
  for (const leaf of sprig.leaves) { leaf.node = scale(leaf.node, fit); leaf.hinge = scale(leaf.hinge, fit); leaf.length *= fit; leaf.stalk *= fit; }
  for (const twig of sprig.twigs) twig.points = twig.points.map((p) => scale(p, fit));
  sprig.bounds = [x0 * fit, x1 * fit, y1 * fit];
  const half = LEAF_SPRIGS[sprig.kind].half, blades = sprig.leaves.map((leaf) => {
    const across = cross(leaf.way, leaf.face);
    return { centre: add(leaf.hinge, leaf.way, leaf.length * 0.5), face: leaf.face, u: scale(leaf.way, 2 / leaf.length), v: scale(across, 1 / (leaf.length * half)), across, plane: 0 };
  });
  for (const b of blades) b.plane = dot(b.centre, b.face);
  const rays = Array.from({ length: 18 }, (_, i) => { const z = Math.sqrt(1 - (i + 0.5) / 18), r = Math.sqrt(1 - z * z), a = i * 2.39996; return [Math.cos(a) * r, Math.sin(a) * r, z]; });
  sprig.leaves.forEach((leaf, k) => {
    const { across } = blades[k], ways = rays.map(([x, y, z]) => add(add(scale(across, x), leaf.way, y), leaf.face, z));
    // from the upper face, and from under it (the rays are spread by the cosine)
    leaf.open = [1, -1].map((side) => ALONG.flatMap((t) => ACROSS.map((x) => {
      const at = add(add(add(leaf.hinge, leaf.way, leaf.length * t), across, x * leaf.length * half), leaf.face, side * 0.006);
      let seen = 0;
      for (const way of ways) {
        const d = side > 0 ? way : sub(way, scale(leaf.face, 2 * dot(way, leaf.face)));
        let clear = 1;
        for (let j = 0; j < blades.length && clear > 0.02; j++) {
          if (j === k) continue;
          const b = blades[j], dn = dot(d, b.face);
          if (Math.abs(dn) < 1e-3) continue;
          const far = (b.plane - dot(at, b.face)) / dn;
          if (far <= 0) continue;
          const p = sub(add(at, d, far), b.centre), a = dot(p, b.u), c = dot(p, b.v);
          if (a * a + c * c < 1) clear *= 0.12;
        }
        seen += clear;
      }
      return seen / rays.length;
    })));
  });
}
// The share of the sky at a place of the blade, between those worked out.
function openAt(leaf, face, x, t) {
  const g = leaf.open[face], half = LEAF_SPRIGS[leaf.kind].half;
  const u = clamp((x / half - ACROSS[0]) / (ACROSS[1] - ACROSS[0]), 0, 2), i = Math.min(1, Math.floor(u));
  const j = t < ALONG[1] ? 0 : 1, v = clamp((t - ALONG[j]) / (ALONG[j + 1] - ALONG[j]));
  return mix(mix(g[j * 3 + i], g[j * 3 + i + 1], u - i), mix(g[j * 3 + 3 + i], g[j * 3 + 4 + i], u - i), v);
}

const outlineOf = (leaf) => [add(leaf.hinge, leaf.way, leaf.length), ...[-1, 1].map((s) => add(add(leaf.hinge, leaf.way, leaf.length * 0.5), cross(leaf.way, leaf.face), s * leaf.length * 0.42))];

// A card is two wings folded along the twig. Lay the sprig along them: its
// leaves turn with the wing they grow on and keep their own lie to it.
export function wingAngle(x, y, fold, twist) {
  const t = clamp(y);
  return Math.sign(x) * (Math.sign(x) * mix(fold * 1.17, fold * 0.47, t) + twist * mix(-0.5, 1, t));
}
function onWing(p, fold, twist) {
  const soft = clamp(Math.abs(p[0]) / 0.03), a = wingAngle(p[0], p[1], fold, twist) * soft, c = Math.cos(a), s = Math.sin(a), sign = p[0] < 0 ? -1 : 1;
  // x runs along the wing; z stands off it
  return { point: [p[0] * c - p[2] * s * sign, p[1], Math.abs(p[0]) * s * sign * sign + p[2] * c], angle: a * sign };
}

/**
 * A sprig as triangles, ready to stand where a card did. `fold` and `twist`
 * are those of the card. Leaves carry the hinge they swing on.
 *   position, normal (upper face), along (midrib), uv, hinge, and
 *   kind = [shape, or 255 for wood; age; sky seen there from the upper face; from under]
 */
export function sprigMesh(sprig, level, { fold = 0, twist = 0 } = {}) {
  const S = LEAF_SPRIGS[sprig.kind], [fx, fy, fw, fh] = LEAF_FORMS[sprig.kind].frame, out = { position: [], normal: [], along: [], uv: [], hinge: [], kind: [], index: [], leaves: sprig.leaves.length };
  const yaw = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [v[0] * c - v[2] * s, v[1], v[0] * s + v[2] * c]; };
  const put = (p, n, t, uv, hinge, kind) => { out.position.push(...p); out.normal.push(...n); out.along.push(...t); out.uv.push(...uv); out.hinge.push(...hinge); out.kind.push(...kind); return out.position.length / 3 - 1; };
  const tube = (points, r0, r1, sides, kind, seed, hinge) => {
    const base = out.position.length / 3;
    let ref = [0, 0, 1];
    points.forEach((p, i) => {
      const way = norm(sub(points[Math.min(points.length - 1, i + 1)], points[Math.max(0, i - 1)])), r = mix(r0, r1, i / (points.length - 1));
      const u = norm(cross(way, ref)), v = cross(u, way);
      ref = v;
      for (let k = 0; k < sides; k++) { const a = 6.2832 * k / sides, n = add(scale(u, Math.cos(a)), v, Math.sin(a)); put(add(p, n, r), n, way, [k / sides, i / points.length], [...(hinge || p), seed], kind); }
    });
    for (let i = 0; i + 1 < points.length; i++) for (let k = 0; k < sides; k++) {
      const a = base + i * sides + k, b = base + i * sides + (k + 1) % sides;
      out.index.push(a, a + sides, b, b, a + sides, b + sides);
    }
  };
  const sides = [6, 4, 3, 0][level];
  if (sides) for (const twig of sprig.twigs) {
    const points = level > 1 && twig.points.length > 4 ? twig.points.filter((_, i, all) => i % 2 === 0 || i === all.length - 1) : twig.points;
    tube(points.map((p) => onWing(p, fold, twist).point), twig.r0, twig.r1, sides, [255, 0, 200, 200], 0);
  }
  for (const leaf of sprig.leaves) {
    const node = onWing(leaf.node, fold, twist).point, held = onWing(leaf.hinge, fold, twist), hinge = held.point;
    const way = yaw(leaf.way, held.angle), face = yaw(leaf.face, held.angle), across = cross(way, face);
    const age = Math.round(leaf.age * 255), light = (x, t) => [0, 1].map((face) => Math.round(255 * openAt(leaf, face, x, t))), foot = light(0, 0);
    // the stalk runs on into the midrib
    if (level < 3 && leaf.held) tube(level ? [node, hinge] : [node, add(blend(node, hinge, 0.55), face, leaf.stalk * 0.08), hinge], S.stalkRadius / S.span * 1.25, S.stalkRadius / S.span * 0.85, level ? 3 : 5, [254, age, ...foot], leaf.seed, hinge);
    const blade = bladeMesh(sprig.kind, leaf.shape, leaf.bend, level), base = out.position.length / 3;
    const place = (p) => add(add(add(hinge, across, p[0] * leaf.length), way, p[1] * leaf.length), face, p[2] * leaf.length);
    const lay = (v) => add(add(scale(across, v[0]), way, v[1]), face, v[2]);
    blade.points.forEach((p, i) => {
      const [u, v] = blade.uv[i];
      put(place(p), lay(blade.normals[i]), lay(blade.along[i]), [u, v], [...hinge, leaf.seed], [leaf.shape, age, ...light(fx + u * fw, fy + v * fh)]);
    });
    for (const i of blade.index) out.index.push(base + i);
  }
  return out;
}

export const sprigTriangles = (kind, level) => { const { cols, rows } = BLADE_LEVELS[level]; return cols * rows * 4; };
