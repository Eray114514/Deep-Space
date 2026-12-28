// What grows on trees and on stones, never on the ground: the great
// bird's nest, a funnel of straps with the brown ones of other years hanging
// under it, polypody, whose fronds come one by one out of the moss, and two climbers,
// ivy and the shingle plant, which lays its leaves flat to the bark like tiles.
// A climber is grown a span at a time, its stem along z and the bark under it;
// one span is set at the end of another up the tree.
//
// They are grown with their foot some way up from nothing, for there is as much
// below it as above: `drop` is how far, in the plant's own metres, and
// src/vegetation/epiphytes.js sinks each by that when it sets it on its bark.
import { LEAF_FORMS } from '../../src/vegetation/procgen/leaf-form.js';
import { blade } from './leaves.js';
import { flatOut, leafSheet, norm, range } from './leaf-kinds.js';
import { madd, rotate, Shape } from './shape.js';

const mix = (a, b, t) => a + (b - a) * t;

Object.assign(LEAF_FORMS, {
  // a strap, whole and shining, on a rib that is nearly black toward its foot; its veins run straight out, close as the teeth of a comb
  nest: { frame: [-0.11, -0.03, 0.22, 1.08], wander: 0.05, lit: 0.10, rough: 0.3,
    outline: [[0, 0.004], [0.014, 0.004], [0.026, 0.06], [0.045, 0.16], [0.066, 0.3], [0.08, 0.46], [0.084, 0.6], [0.076, 0.74], [0.056, 0.86], [0.031, 0.945], [0.011, 0.995], [0, 1.03]],
    teeth: { depth: 0.0016, minor: 1, lean: 0.1, share: 0.4 }, veins: { pairs: 44, first: 0.05, last: 0.95, rise: 0.012, arc: 0.004, forks: 0 },
    ladder: { step: 0.2, bow: 0, even: 0.2, wave: 0 }, net: 0.03, width: { rib: 0.0085, side: 0.0009, rung: 0.0002 },
    swell: { side: 0.0010, sideOver: 0.006, rung: 0, rungOver: 0.003, net: 0, groove: 0.0022 } },
  // cut to the rib into blunt fingers, all of a width, the lowest as long as any: polypody
  polypod: { frame: [-0.2, -0.05, 0.4, 1.1], wander: 0.05, lit: 0.28, rough: 0.5,
    lobes: { pairs: 13, first: 0.13, last: 0.93, reach: [0.125, 0.15, 0.158, 0.16, 0.158, 0.152, 0.143, 0.13, 0.115, 0.097, 0.077, 0.056, 0.035], rise: [0.0, 0.008, 0.014, 0.018, 0.022, 0.025, 0.027, 0.029, 0.03, 0.03, 0.028, 0.025, 0.02],
      round: [0.019, 0.02, 0.0205, 0.0205, 0.0205, 0.02, 0.0195, 0.019, 0.018, 0.0165, 0.015, 0.013, 0.01], neck: 0.0245, blend: 0.010, crown: 0.013, point: 0.55, body: [0.006, 0.010, 0.013, 0.014, 0.013, 0.010, 0.006], ear: 0.0 },
    veins: { pairs: 13, minor: false, arc: 0.008 }, ladder: { step: 0.05, bow: 0.012, even: 0.2, wave: 0.003 }, net: 0.017, width: { rib: 0.0125, side: 0.0045, rung: 0.0012 },
    swell: { side: 0.0046, sideOver: 0.018, rung: 0.0006, rungOver: 0.008, net: 0.0002, groove: 0.0016 } },
});

Object.assign(LEAF_FORMS, {
  // five fingers from one place, drawn out to blunt points, on pale veins: ivy
  ivy: { frame: [-0.56, -0.2, 1.12, 1.26], wander: 0.05, lit: 1.25, rough: 0.32,
    outline: [[0, 0.02], [0.06, -0.07], [0.17, -0.13], [0.31, -0.12], [0.41, -0.035], [0.385, 0.07], [0.345, 0.15], [0.40, 0.25], [0.485, 0.40], [0.40, 0.425], [0.27, 0.42], [0.205, 0.50], [0.165, 0.66], [0.095, 0.84], [0.032, 0.97], [0, 1.04]],
    teeth: { depth: 0.004, minor: 1, lean: 0.1, share: 0.4 }, veins: { pairs: 3, first: 0.012, last: 0.36, rise: 0.27, arc: 0.03, forks: 1 },
    ladder: { step: 0.07, bow: 0.02, even: 0.1, wave: 0.006 }, net: 0.026, width: { rib: 0.019, side: 0.0135, rung: 0.0032 },
    swell: { side: 0.0062, sideOver: 0.05, rung: 0.0012, rungOver: 0.014, net: 0.0004, groove: 0.0022 } },
  // an egg cut slantwise at the foot, thick, dull above, its few veins sunk: the shingle plant
  shingle: { frame: [-0.43, -0.12, 0.86, 1.2], wander: 0.05, lit: 0.3, rough: 0.5,
    outline: [[0, 0.03], [0.05, -0.03], [0.16, -0.08], [0.275, -0.045], [0.355, 0.08], [0.385, 0.25], [0.37, 0.44], [0.31, 0.63], [0.215, 0.8], [0.11, 0.925], [0.04, 0.99], [0, 1.04]],
    teeth: { depth: 0.002, minor: 1, lean: 0.1, share: 0.4 }, veins: { pairs: 6, first: 0.03, last: 0.8, rise: 0.24, arc: 0.075, forks: 0 },
    ladder: { step: 0.05, bow: 0.012, even: 0.2, wave: 0.003 }, net: 0.019, width: { rib: 0.012, side: 0.0052, rung: 0.0014 },
    swell: { side: 0.0085, sideOver: 0.05, rung: 0.0007, rungOver: 0.012, net: 0.0002, groove: 0.0034 } },
});

const NEST = [0.0330, 0.0700, 0.0062], NEST_YOUNG = [0.058, 0.108, 0.0105], POD = [0.0270, 0.0600, 0.0056], RUST = [0.064, 0.0365, 0.0140], IVY = [0.0178, 0.0385, 0.0088], TILE = [0.0205, 0.0520, 0.0088], HEART = [0.0240, 0.0560, 0.0092];

// Straps from one crown, the young ones upright within and the oldest level or hanging; under them the dead, a skirt of
// brown ribbon, about a ball of roots.
function nest(art, rng, fine, G) {
  const shape = new Shape(), between = range(rng), turned = between(0, 6.283), { drop } = G, n = G.leaves;
  const leafAt = (list, foot, azimuth, rise, length, how) => {
    const out = flatOut(azimuth), dir = norm([out[0] * Math.cos(rise), Math.sin(rise), out[2] * Math.cos(rise)]), up = norm([-out[0] * Math.sin(rise), Math.cos(rise), -out[2] * Math.sin(rise)]);
    blade(shape, list[Math.floor(rng() * list.length)], foot, dir, rotate(up, dir, how.roll), length, how);
  };
  for (let i = 0; i < n; i++) {
    const rank = i / (n - 1), azimuth = turned + i * 2.399963 + between(-0.2, 0.2), out = flatOut(azimuth), length = G.blade * mix(0.42, 1, Math.min(1, rank * 2.1) ** 0.8) * between(0.84, 1.1);
    // (its back, -z, is against the tree: there it stands up along the bark)
    const back = Math.max(0, -out[2]) ** 1.4, rise = mix(mix(1.42, 0.42, rank ** 1.25), 1.5, 0.92 * back) + between(-0.08, 0.08), v = mix(1.10, 0.80, rank) * between(0.86, 1.14), warm = between(0.94, 1.1), old = rank > 0.86 && rng() < G.old;
    leafAt(old ? art.old : rank < 0.16 ? art.young : art.leaf, [out[0] * mix(0.012, 0.055, rank), drop + mix(0.05, 0.0, rank), out[2] * mix(0.012, 0.055, rank)], azimuth, rise, length,
      { arch: G.arch * mix(0.4, 1.2, rank) * (1 - 0.95 * back) * between(0.75, 1.3), fold: mix(-0.62, -0.18, Math.min(1, rank * 1.6)) * between(0.8, 1.2), wave: fine ? G.wave * between(0.5, 1.5) : 0, waves: between(3.0, 4.6), phase: between(0, 6), twist: between(-0.34, 0.34), roll: between(-0.24, 0.24),
        rows: fine ? 22 : 5, columns: 2, tint: [v * warm, v, v] });
  }
  for (let i = 0; i < G.dead; i++) {
    const azimuth = 1.5708 + mix(-1.75, 1.75, (i * 0.618034 + turned) % 1) + between(-0.1, 0.1), out = flatOut(azimuth), v = between(0.6, 1.25);
    leafAt(art.dead, [out[0] * 0.07, drop - between(0.0, 0.05), out[2] * 0.07], azimuth, between(-0.75, 0.05), drop * between(0.75, 1.05), { arch: between(0.9, 1.7), fold: between(0.5, 0.95), wave: fine ? 0.34 : 0, waves: 3.2, phase: between(0, 6), twist: between(-1.3, 1.3), roll: between(-0.5, 0.5), rows: fine ? 9 : 3, columns: 2, tint: [v, v, v] });
  }
  // the ball of roots and of what has rotted in it
  const ball = 0.45 + 0.6 * G.blade;
  shape.stem([[0, drop - 0.17 * ball, 0], [0.004, drop - 0.13 * ball, 0], [0, drop - 0.05 * ball, 0.004], [0, drop + 0.012, 0], [0, drop + 0.03, 0]], (t) => ball * (0.02 + 0.075 * Math.sin(Math.PI * Math.min(1, 0.12 + 0.82 * t)) ** 0.7), 0, art.wool, [0.8, 0.8, 0.8], fine ? 9 : 5);
  if (fine) for (let i = 0; i < 26; i++) {
    const a = between(-0.3, 3.44), out = flatOut(a), r = ball * between(0.055, 0.092), y = drop - ball * between(0.02, 0.12), long = ball * between(0.05, 0.17), b = out.map((c) => c * r);
    shape.stem([[b[0], y, b[2]], [b[0] * 1.22, y - long * 0.4, b[2] * 1.22], [b[0] * between(0.9, 1.3), y - long, b[2] * between(0.9, 1.3)]], 0.0028, 0.0008, art.wool, [0.8, 0.75, 0.7], 3);
  }
  return shape;
}

// Fronds out of a creeping stem, each by itself on a wiry stalk, their tips hanging
function polypody(art, rng, fine, G) {
  const shape = new Shape(), between = range(rng), turned = between(0, 6.283), { drop } = G, n = G.leaves, runner = [];
  let heading = turned, at = [-Math.cos(heading) * G.run * n / 2, drop, -Math.sin(heading) * G.run * n / 2];
  for (let i = 0; i < n; i++) {
    heading += between(-0.5, 0.5); at = madd(at, flatOut(heading), G.run * between(0.7, 1.3)); at = [at[0], drop + 0.004 + 0.006 * rng(), at[2]]; runner.push(at);
    const azimuth = heading + (i % 2 ? 1 : -1) * between(0.3, 1.5), out = flatOut(azimuth), length = G.blade * between(0.62, 1.12), stalk = length * between(0.24, 0.42), rise = between(...G.rise), kind = rng();
    const mid = madd(at, [out[0] * Math.cos(rise + 0.35), Math.sin(rise + 0.35), out[2] * Math.cos(rise + 0.35)], stalk * 0.55), dir = norm([out[0] * Math.cos(rise), Math.sin(rise), out[2] * Math.cos(rise)]), end = madd(mid, dir, stalk * 0.5);
    const up = norm([-out[0] * Math.sin(rise), Math.cos(rise), -out[2] * Math.sin(rise)]), list = kind < G.dead ? art.dead : kind < G.dead + G.old ? art.old : kind > 0.9 ? art.young : art.leaf, gone = list === art.dead, v = between(0.74, 1.16), warm = between(0.94, 1.12);
    blade(shape, list[Math.floor(rng() * list.length)], end, dir, rotate(up, dir, between(-0.35, 0.35)), length, { arch: G.arch * between(0.6, 1.5) * (gone ? 1.5 : 1), fold: (gone ? 0.6 : -0.16) * between(0.7, 1.3), wave: fine ? (gone ? 0.3 : 0.09) : 0, waves: 4, phase: between(0, 6), twist: between(-0.4, 0.4) * (gone ? 2.5 : 1),
      rows: fine ? 8 : 3, columns: 2, tint: [v * warm, v, v] });
    if (fine) shape.stem([at, mid, end, madd(end, dir, length * 0.05)], 0.0017, 0.0011, art.stalk, [1, 1, 1], 3); else shape.stem([at, end], 0.0019, 0.0013, art.stalk, [1, 1, 1], 2);
  }
  shape.stem(runner, 0.0042, 0.0034, art.wool, [0.9, 0.8, 0.7], fine ? 5 : 2);
  return shape;
}

// One span of a climber: `span` metres of stem along z, and shoots off it to either side. Its leaves face
// away from the bark, y; their tips look down it as they hang, or up it and out where they are laid like tiles.
function climber(art, rng, fine, G) {
  const shape = new Shape(), between = range(rng), half = G.span / 2;
  const stemOf = (from, to, bow, joints, thick, rank0) => {
    const points = [], n = joints, side = norm([to[2] - from[2], 0, from[0] - to[0]]);
    for (let i = 0; i <= n; i++) { const t = i / n, ends = Math.sin(Math.PI * t); points.push([0, 1, 2].map((q) => mix(from[q], to[q], t) + side[q] * ends * bow + (q === 1 ? ends * between(0, 0.004) : ends * between(-0.004, 0.004)))); }
    if (fine) shape.stem(points, thick, thick * (rank0 ? 0.34 : 1), rank0 ? art.stalk : art.runner, [1, 1, 1], 4); else shape.stem([points[0], points[n >> 1], points[n]], thick, thick, art.runner, [1, 1, 1], 2);
    return points;
  };
  // (hand 0: the youngest leaf, that a shoot ends in)
  const leafOn = (at, way, hand, small) => {
    const kind = rng(), list = kind < G.dead ? art.dead : kind < G.dead + G.old ? art.old : kind > 1 - G.young ? art.young : art.leaf, wear = list[Math.floor(rng() * list.length)], gone = list === art.dead;
    const length = between(...G.blade) * small * (list === art.young ? 0.72 : 1), v = between(0.72, 1.18), warm = between(0.94, 1.12), across = [way[2] * hand, 0, -way[0] * hand];
    let foot, dir, up;
    if (G.tiles) {
      // flat to the bark, one over the foot of the next
      dir = norm([way[0] * between(0.35, 0.8) + across[0], between(-0.05, 0.03), way[2] * between(0.35, 0.8) + across[2]]); foot = madd(at, [0, 1, 0], between(0.006, 0.02)); up = rotate([0, 1, 0], dir, between(-0.14, 0.14));
    } else {
      const stalk = length * between(0.5, 1.15) * (hand ? 1 : 0.35), out = norm([across[0] * between(0.5, 1) + way[0] * (hand ? between(-0.5, 0.7) : 1), between(0.35, 1.1) * (hand ? 1 : 0.3), across[2] * between(0.5, 1) + way[2] * (hand ? between(-0.5, 0.7) : 1)]); foot = madd(at, out, stalk);
      dir = norm([across[0] * between(-0.15, 0.9), between(-0.5, 0.06), across[2] * 0.3 - between(0.35, 1.0)]); if (!hand) dir = norm([way[0] + 0.3 * dir[0], 0.12, way[2] + 0.3 * dir[2]]); const face = [between(-0.35, 0.35), 1, between(0.0, 0.55)], d = face[0] * dir[0] + face[1] * dir[1] + face[2] * dir[2]; up = norm([face[0] - dir[0] * d, face[1] - dir[1] * d, face[2] - dir[2] * d]);
      if (fine) shape.stem([at, madd(madd(at, out, stalk * 0.5), [0, 1, 0], stalk * 0.12), foot], 0.0013, 0.0009, art.stalk, [1, 1, 1], 3); else if (length > 0.07) shape.stem([at, foot], 0.0014, 0.0011, art.stalk, [1, 1, 1], 2);
    }
    blade(shape, wear, foot, dir, up, length, { arch: (gone ? 1.1 : G.arch) * between(0.4, 1.5), fold: (gone ? 0.5 : G.fold) * between(0.5, 1.4), wave: fine ? G.wave * between(0.5, 1.6) : 0, waves: 1.6, phase: between(0, 6), twist: between(-0.25, 0.25) * (gone ? 3 : 1), rows: fine ? 5 : 2, columns: fine ? 2 : 1, tint: [v * warm, v, v] });
  };
  const main = stemOf([0, 0.004, -half], [0, 0.004, half], between(-0.018, 0.018), 8, G.stem, 0), step = 1 / G.leaves;
  const along = (points, t) => { const x = Math.min(0.9999, Math.max(0, t)) * (points.length - 1), k = Math.floor(x), a = points[k], b = points[k + 1]; return [madd(a, [b[0] - a[0], b[1] - a[1], b[2] - a[2]], x - k), norm([b[0] - a[0], 0, b[2] - a[2]])]; };
  for (let i = 0; i < G.leaves; i++) { const [at, way] = along(main, (i + between(0.2, 0.8)) * step); leafOn(at, way, i % 2 ? 1 : -1, 1); }
  for (let s = 0; s < G.shoots; s++) {
    const t = (s + between(0.1, 0.7)) / G.shoots, [at, way] = along(main, t), hand = s % 2 ? 1 : -1, a = between(0.5, 1.2), long = G.span * between(0.4, 0.75), to = [at[0] + (way[2] * hand * Math.sin(a) + way[0] * Math.cos(a)) * long, 0.004, at[2] + (-way[0] * hand * Math.sin(a) + way[2] * Math.cos(a)) * long];
    const shoot = stemOf(at, to, between(-0.02, 0.02), 5, G.stem * 0.62, 1); for (let i = 0; i < G.each; i++) { const last = i === G.each - 1, [p, w] = along(shoot, last ? 1 : (i + 0.75) / G.each); leafOn(p, w, last ? 0 : i % 2 ? 1 : -1, mix(0.95, 0.62, i / G.each)); }
  }
  // rootlets, that hold it
  if (fine) for (let i = 0; i < 14; i++) { const [at] = along(main, rng()), a = between(0, 6.283), long = between(0.008, 0.022); shape.stem([at, [at[0] + Math.cos(a) * long * 0.6, 0.003, at[2] + Math.sin(a) * long * 0.6], [at[0] + Math.cos(a) * long, 0.0, at[2] + Math.sin(a) * long]], 0.0009, 0.0005, art.runner, [1.1, 1, 0.9], 3); }
  // bent about a stem of no great girth, so that what stands to the side lies on it too
  for (let k = 0; k < shape.p.length; k += 3) shape.p[k + 1] -= shape.p[k] ** 2 / (2 * G.about);
  return shape;
}

// A line of points with more of them wherever it bends, so that it bends in a curve. `s` of each: where it was in the old line.
function eased(points, times = 2) {
  let line = points.map((p, s) => Object.assign([...p], { s }));
  for (; times > 0; times--) {
    const turn = (i) => { if (i <= 0 || i >= line.length - 1) return 0; const a = norm([0, 1, 2].map((q) => line[i][q] - line[i - 1][q])), b = norm([0, 1, 2].map((q) => line[i + 1][q] - line[i][q])); return Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])); }, next = [line[0]];
    for (let i = 0; i + 1 < line.length; i++) {
      const b = line[i], c = line[i + 1], a = line[i - 1] ?? b, d = line[i + 2] ?? c;
      if (Math.max(turn(i), turn(i + 1)) > 0.26) next.push(Object.assign([0, 1, 2].map((q) => (9 * (b[q] + c[q]) - a[q] - d[q]) / 16), { s: (b.s + c.s) / 2 }));
      next.push(c);
    }
    line = next;
  }
  return line;
}

// A hank of roots let down through the air from a limb or from under a nest, a few leaves of some climber on
// them, and dead ones that were caught as they fell. It is grown upward from its foot as any plant is, and hung
// head down: so the wind has most of it at the tips.
function hank(art, rng, fine, G) {
  const shape = new Shape(), between = range(rng), n = G.strands;
  for (let i = 0; i < n; i++) {
    const long = G.long * (i ? mix(0.22, 1, rng() ** 0.8) : 1), thick = i < G.stout ? between(0.0042, 0.0072) : between(0.0014, 0.0034), v = between(0.68, 1.3), warm = between(0.95, 1.14), points = [];
    let x = between(-1, 1) * G.wide, z = between(-0.35, 1) * G.deep, dx = between(-0.10, 0.10), dz = between(-0.04, 0.08);
    // (one in a while is a loop: it was let down, and has taken hold again)
    const loop = i > 1 && rng() < G.loops, joints = loop ? 15 : Math.max(6, Math.round(long * 15)), across = between(0.10, 0.26) * (rng() < 0.5 ? -1 : 1), x0 = x, z0 = z;
    for (let k = 0; k <= joints; k++) {
      const t = k / joints; if (loop) { points.push([x0 + across * t + between(-0.004, 0.004), long * 0.62 * Math.sin(Math.PI * t) ** 0.8, z0 + 0.03 * Math.sin(3 * t)]); continue; }
      points.push([x, long * t, z]); dx = 0.66 * dx + between(-0.13, 0.13) - 0.25 * (x - x0); dz = 0.66 * dz + between(-0.10, 0.10) - 0.25 * (z - z0); x += dx * long / joints; z += dz * long / joints;
    }
    // (all of them come out of one clump at the top)
    for (const p of points) { const far = Math.min(1, Math.max(0, p[1]) / 0.16), s = 0.2 + 0.8 * far * (2 - far); p[0] *= s; p[2] *= s; if (p[1] < 1e-6) p[1] = -0.02; }
    const line = fine ? eased(points) : points.map((p, s) => Object.assign(p, { s })), few = fine ? line : points.filter((_, k) => k % 4 === 0 || k === 1 || k === joints);
    shape.stem(few, thick, loop ? thick : thick * 0.4, art.root, [v * warm, v, v], fine ? (thick > 0.004 ? 6 : 4) : 2, [v * warm * 1.1, v * 1.02, v * 0.94]);
    const at = (t) => { const s = Math.min(0.9999, t) * joints, k = line.findIndex((p) => p.s > s) - 1, a = line[k], b = line[k + 1]; return [0, 1, 2].map((q) => mix(a[q], b[q], (s - a.s) / (b.s - a.s))); };
    if (fine && !loop) {
      // where it ends it branches, and hairs stand off it on the way
      const end = points[joints]; for (let k = 0, many = Math.floor(between(1, 5)); k < many; k++) { const a = between(0, 6.283), l = between(0.02, 0.17) * Math.min(1, long), p = k ? at(between(0.8, 1)) : end, w = between(0.1, 0.5), b = a + between(-1.6, 1.6); shape.stem(eased([p, [p[0] + Math.cos(a) * l * w * 0.6, p[1] + l * 0.4, p[2] + Math.sin(a) * l * w * 0.6], [p[0] + Math.cos(b) * l * w, p[1] + l, p[2] + Math.sin(b) * l * w]], 1), thick * between(0.25, 0.4), 0.0005, art.root, [v * 1.15, v, v * 0.85], 3); }
      for (let k = 0; k < long * 5; k++) { const p = at(between(0.15, 0.95)), a = between(0, 6.283), l = between(0.015, 0.06); shape.stem([p, [p[0] + Math.cos(a) * l * 0.6, p[1] + l * 0.6, p[2] + Math.sin(a) * l * 0.6], [p[0] + Math.cos(a) * l * 0.7, p[1] + l * 1.5, p[2] + Math.sin(a) * l * 0.7]], 0.0009, 0.0004, art.root, [v, v * 0.9, v * 0.8], 3); }
    }
    if (i < G.leafy) for (let k = 0, many = Math.round(long * between(5, 8)); k < many; k++) {
      const p = at((k + between(0.2, 0.9)) / many), a = k * 2.4 + between(-0.6, 0.6), out = flatOut(a), length = between(...G.blade), stalk = length * between(0.25, 0.6), foot = [p[0] + out[0] * stalk * 0.8, p[1] - stalk * between(0.1, 0.5), p[2] + out[2] * stalk * 0.8];
      const dir = norm([out[0] * between(0.1, 0.7), 1, out[2] * between(0.1, 0.7)]), d = out[0] * dir[0] + out[2] * dir[2], up = norm([out[0] - dir[0] * d, -dir[1] * d, out[2] - dir[2] * d]), kind = rng(), list = kind < 0.10 ? art.old : kind > 0.82 ? art.young : art.leaf, s = between(0.76, 1.16);
      if (fine) shape.stem([p, [mix(p[0], foot[0], 0.6), p[1] - stalk * 0.5, mix(p[2], foot[2], 0.6)], foot], 0.0013, 0.0010, art.stalk, [1, 1, 1], 3);
      blade(shape, list[Math.floor(rng() * list.length)], foot, dir, rotate(up, dir, between(-0.5, 0.5)), length * (list === art.young ? 0.7 : 1), { arch: between(-0.2, 0.5), fold: between(-0.3, -0.08), wave: fine ? 0.08 : 0, waves: 2, phase: between(0, 6), twist: between(-0.3, 0.3), rows: fine ? 6 : 2, columns: 2, tint: [s * between(0.94, 1.1), s, s] });
    }
  }
  for (let i = 0; i < G.dead; i++) {
    const out = flatOut(between(0, 6.283)), foot = [between(-0.9, 0.9) * G.wide, G.long * between(0.05, 0.72), between(-0.2, 1) * G.deep], dir = norm([out[0] * 0.5, between(0.5, 1.2), out[2] * 0.5]), d = out[0] * dir[0] + out[2] * dir[2], up = norm([out[0] - dir[0] * d, -dir[1] * d, out[2] - dir[2] * d]), s = between(0.6, 1.35);
    blade(shape, art.dead[Math.floor(rng() * art.dead.length)], foot, dir, rotate(up, dir, between(-1, 1)), between(...G.blade) * between(1.2, 2.2), { arch: between(0.6, 2.0), fold: between(0.4, 1.0), wave: fine ? 0.3 : 0, waves: 2.4, phase: between(0, 6), twist: between(-1.6, 1.6), roll: 0, rows: fine ? 8 : 3, columns: 2, tint: [s, s, s] });
  }
  return shape;
}

const cells = (kind, of) => of.map(([name, i, look]) => [name, kind, i, look]);
export const EPIPHYTES = {
  air_roots: {
    name: 'air roots', grow: hank, lean: 0, floor: 0.6,
    sheet: (rng) => leafSheet([1024, 704], [254, 220], cells('pothos', [
      ['leaf', 0, { leaf: HEART, drawn: 512 }], ['leaf', 1, { leaf: HEART.map((v) => v * 1.2), drawn: 512 }], ['leaf', 3, { leaf: HEART.map((v) => v * 0.82), yellow: 0.03, drawn: 512 }], ['young', 5, { leaf: [0.052, 0.1, 0.014], drawn: 512 }],
      ['old', 2, { leaf: HEART, yellow: 0.4, brown: 0.2, drawn: 512 }], ['dead', 1, { leaf: HEART, brown: 1.3, dead: RUST, relief: 1.4, drawn: 512 }], ['dead', 3, { leaf: HEART, brown: 1.3, dead: RUST.map((v) => v * 0.65), relief: 1.4, drawn: 512 }], ['dead', 5, { leaf: HEART, brown: 1.3, dead: RUST.map((v) => v * 1.4), relief: 1.4, drawn: 512 }],
    ]), [['stalk', [0.05, 0.05, 0.02], [0.05, 0.07, 0.02]], ['root', [0.066, 0.040, 0.021], [0.110, 0.070, 0.038], [0.034, 0.020, 0.011]]], rng),
    grown: [
      { green: [1, 1, 1], strands: 11, stout: 2, wide: 0.20, deep: 0.08, long: 0.72, loops: 0.18, leafy: 1, dead: 3, blade: [0.06, 0.10] },
      { green: [1.05, 1, 0.94], strands: 14, stout: 3, wide: 0.24, deep: 0.09, long: 1.15, loops: 0.16, leafy: 2, dead: 5, blade: [0.07, 0.12] },
      { green: [0.92, 0.94, 0.94], strands: 9, stout: 2, wide: 0.17, deep: 0.08, long: 1.6, loops: 0.1, leafy: 0, dead: 2, blade: [0.07, 0.12] },
      { green: [1.02, 1, 0.95], strands: 13, stout: 4, wide: 0.27, deep: 0.10, long: 1.76, loops: 0.12, leafy: 2, dead: 4, blade: [0.08, 0.14] },
    ],
  },
  nest_fern: {
    name: "bird's nest fern", grow: nest, lean: 0.16,
    sheet: (rng) => leafSheet([2048, 1408], [1022, 214], cells('nest', [
      ['leaf', 0, { leaf: NEST, drawn: 1024 }], ['leaf', 1, { leaf: NEST.map((v) => v * 1.14), drawn: 1024 }], ['leaf', 2, { leaf: NEST, yellow: 0.05, brown: 0.045, drawn: 1024 }], ['leaf', 3, { leaf: NEST.map((v) => v * 0.86), drawn: 1024 }],
      ['young', 0, { leaf: NEST_YOUNG, drawn: 1024 }], ['young', 3, { leaf: NEST_YOUNG.map((v) => v * 0.9), drawn: 1024 }],
      ['old', 5, { leaf: NEST, yellow: 0.6, brown: 0.14, drawn: 1024 }], ['old', 2, { leaf: NEST, yellow: 0.3, brown: 0.3, drawn: 1024 }],
      ['dead', 1, { leaf: NEST, brown: 1.3, dead: RUST, relief: 1.6, drawn: 1024 }], ['dead', 3, { leaf: NEST, brown: 1.3, dead: RUST.map((v) => v * 0.7), relief: 1.6, drawn: 1024 }], ['dead', 5, { leaf: NEST, brown: 1.3, dead: RUST.map((v) => v * 1.35), relief: 1.6, drawn: 1024 }],
    ]), [['stalk', [0.03, 0.02, 0.012], [0.05, 0.05, 0.018]], ['wool', [0.030, 0.019, 0.0095], [0.044, 0.029, 0.014], [0.02, 0.012, 0.006]]], rng),
    farSize: [512, 512],
    grown: [
      { green: [1, 1, 1], drop: 0.62, leaves: 32, blade: 0.92, arch: 0.8, wave: 0.16, dead: 15, old: 0.6 },
      { green: [1.14, 1.08, 0.9], drop: 0.5, leaves: 24, blade: 0.68, arch: 0.65, wave: 0.2, dead: 9, old: 0.4 },
      { green: [0.84, 0.88, 0.86], drop: 0.7, leaves: 36, blade: 1.12, arch: 1.05, wave: 0.13, dead: 19, old: 0.7 },
      { green: [1.24, 1.16, 0.9], drop: 0.34, leaves: 15, blade: 0.42, arch: 0.6, wave: 0.18, dead: 4, old: 0.3 },
    ],
  },
  polypody: {
    name: 'polypody', grow: polypody, lean: 0.22,
    sheet: (rng) => leafSheet([2048, 1408], [682, 254], cells('polypod', [
      ['leaf', 0, { leaf: POD, drawn: 1024 }], ['leaf', 1, { leaf: POD.map((v) => v * 1.15), drawn: 1024 }], ['leaf', 1, { leaf: POD.map((v) => v * 0.93), yellow: 0.04, drawn: 1024 }], ['leaf', 4, { leaf: POD.map((v) => v * 0.86), drawn: 1024 }],
      ['young', 0, { leaf: [0.05, 0.1, 0.0095], drawn: 1024 }], ['young', 3, { leaf: [0.043, 0.088, 0.0085], drawn: 1024 }],
      ['old', 5, { leaf: POD, yellow: 0.62, brown: 0.2, drawn: 1024 }], ['old', 3, { leaf: POD, yellow: 0.35, brown: 0.45, drawn: 1024 }],
      ['dead', 1, { leaf: POD, brown: 1.3, dead: RUST, relief: 1.4, drawn: 1024 }], ['dead', 5, { leaf: POD, brown: 1.3, dead: RUST.map((v) => v * 0.75), relief: 1.4, drawn: 1024 }],
    ]), [['stalk', [0.05, 0.042, 0.016], [0.045, 0.062, 0.016]], ['wool', [0.040, 0.024, 0.011], [0.058, 0.036, 0.016], [0.025, 0.014, 0.007]]], rng),
    grown: [
      { green: [1, 1, 1], drop: 0.2, leaves: 21, blade: 0.27, run: 0.016, rise: [-0.3, 0.95], arch: 1.0, dead: 0.05, old: 0.05 },
      { green: [0.84, 0.88, 0.88], drop: 0.24, leaves: 27, blade: 0.33, run: 0.014, rise: [-0.55, 0.8], arch: 1.3, dead: 0.06, old: 0.05 },
      { green: [1.2, 1.12, 0.9], drop: 0.14, leaves: 14, blade: 0.18, run: 0.015, rise: [-0.1, 1.05], arch: 0.8, dead: 0.03, old: 0.04 },
      { green: [1.08, 1.0, 0.88], drop: 0.2, leaves: 32, blade: 0.22, run: 0.018, rise: [-0.4, 1.0], arch: 1.1, dead: 0.06, old: 0.06 },
    ],
  },
  ivy: {
    name: 'ivy', grow: climber, lean: 0.12,
    sheet: (rng) => leafSheet([2048, 1408], [510, 466], cells('ivy', [
      ['leaf', 0, { leaf: IVY, relief: 0.8, drawn: 512 }], ['leaf', 1, { leaf: IVY.map((v) => v * 1.2), relief: 0.8, drawn: 512 }], ['leaf', 2, { leaf: IVY.map((v) => v * 0.82), relief: 0.8, drawn: 512 }], ['leaf', 3, { leaf: IVY.map((v) => v * 1.05), yellow: 0.03, relief: 0.8, drawn: 512 }],
      ['young', 3, { leaf: [0.042, 0.078, 0.0115], drawn: 512 }], ['young', 5, { leaf: [0.056, 0.092, 0.0135], drawn: 512 }], ['old', 2, { leaf: IVY, yellow: 0.3, brown: 0.18, drawn: 512 }], ['old', 0, { leaf: [0.036, 0.034, 0.012], brown: 0.2, drawn: 512 }], ['dead', 1, { leaf: IVY, brown: 1.3, dead: RUST, relief: 1.3, drawn: 512 }],
    ]), [['stalk', [0.06, 0.036, 0.018], [0.05, 0.06, 0.02]], ['runner', [0.050, 0.036, 0.023], [0.070, 0.053, 0.034], [0.03, 0.02, 0.013]]], rng),
    grown: [
      { green: [1, 1, 1], span: 0.3, about: 0.42, leaves: 16, shoots: 4, each: 6, blade: [0.045, 0.082], stem: 0.0042, arch: 0.4, fold: -0.16, wave: 0.12, old: 0.05, dead: 0.03, young: 0.07 },
      { green: [0.9, 0.94, 0.92], span: 0.3, about: 0.42, leaves: 18, shoots: 6, each: 7, blade: [0.05, 0.092], stem: 0.0055, arch: 0.45, fold: -0.14, wave: 0.12, old: 0.05, dead: 0.03, young: 0.04 },
      { green: [1.12, 1.06, 0.9], span: 0.3, about: 0.42, leaves: 12, shoots: 3, each: 5, blade: [0.034, 0.058], stem: 0.0032, arch: 0.3, fold: -0.18, wave: 0.1, old: 0.03, dead: 0.02, young: 0.2 },
      { green: [0.95, 0.98, 0.9], span: 0.3, about: 0.42, leaves: 16, shoots: 7, each: 6, blade: [0.042, 0.082], stem: 0.0062, arch: 0.5, fold: -0.12, wave: 0.14, old: 0.08, dead: 0.05, young: 0.03 },
    ],
  },
  shingle_plant: {
    name: 'shingle plant', grow: climber, lean: 0.06,
    sheet: (rng) => leafSheet([2048, 1408], [510, 372], cells('shingle', [
      ['leaf', 0, { leaf: TILE, drawn: 512 }], ['leaf', 1, { leaf: TILE.map((v) => v * 1.18), drawn: 512 }], ['leaf', 2, { leaf: TILE.map((v) => v * 0.8), drawn: 512 }], ['leaf', 3, { leaf: TILE.map((v) => v * 1.06), yellow: 0.03, drawn: 512 }],
      ['young', 3, { leaf: [0.05, 0.095, 0.014], drawn: 512 }], ['young', 5, { leaf: [0.036, 0.078, 0.012], drawn: 512 }], ['old', 2, { leaf: TILE, yellow: 0.27, brown: 0.16, drawn: 512 }], ['dead', 1, { leaf: TILE, brown: 1.3, dead: RUST, relief: 1.3, drawn: 512 }],
    ]), [['stalk', [0.05, 0.05, 0.02], [0.05, 0.07, 0.02]], ['runner', [0.040, 0.032, 0.018], [0.058, 0.046, 0.026], [0.024, 0.017, 0.01]]], rng),
    grown: [
      { green: [1, 1, 1], tiles: true, span: 0.3, about: 0.42, leaves: 12, shoots: 2, each: 5, blade: [0.066, 0.092], stem: 0.0042, arch: 0.16, fold: -0.08, wave: 0.05, old: 0.04, dead: 0.03, young: 0.06 },
      { green: [0.88, 0.94, 0.95], tiles: true, span: 0.3, about: 0.42, leaves: 10, shoots: 3, each: 4, blade: [0.085, 0.125], stem: 0.0052, arch: 0.2, fold: -0.08, wave: 0.06, old: 0.05, dead: 0.03, young: 0.04 },
      { green: [1.15, 1.08, 0.9], tiles: true, span: 0.3, about: 0.42, leaves: 15, shoots: 1, each: 5, blade: [0.042, 0.062], stem: 0.0034, arch: 0.12, fold: -0.06, wave: 0.04, old: 0.03, dead: 0.02, young: 0.2 },
      { green: [0.96, 0.98, 0.9], tiles: true, span: 0.3, about: 0.42, leaves: 11, shoots: 4, each: 4, blade: [0.07, 0.105], stem: 0.0055, arch: 0.22, fold: -0.1, wave: 0.06, old: 0.07, dead: 0.05, young: 0.03 },
    ],
  },
};
