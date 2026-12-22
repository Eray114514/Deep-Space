// Plants that keep their leaves in tufts at the ends of bare wood: a dragon tree or a
// Joshua tree, which divides each time it has flowered, and a screw pine or a palm,
// several of them from one foot, which hardly do. A tuft dies from below. Its youngest
// leaves stand up, the older lie out level, the last of them hang, and the dead stay
// on the wood under it as a brown skirt.
//
// `crown.tuft` of a habit:
//   stems   stems from one foot, the least and the most, and `splay` how far they lean apart, degrees
//   first   arms at the first division, the least and the most
//   forks   how many more times each of those divides
//   angle   degrees an arm leaves its parent's line at, at the first division and at the last
//   run     metres from the first division to the second, and what each further one is of the one before
//   rise    how strongly the arms turn up again
//   taper   what an arm is as thick as, over the wood it leaves
//   leaves  to a tuft, the least and the most
//   lean    degrees off the line of the wood that the youngest stands, and the oldest
//   depth   metres of the wood that they leave from
//   arch    how far a leaf bends down on its way, `joints` the cards it is made of
//   skirt   dead leaves under a tuft, for every live one, and `hang` the metres of wood they cover
import { makeRng } from '../../rng.js';
import { growTrunk } from './crown-grower.js';
import { fateOf } from './fate.js';
import { BLEACHED, deadBranch } from './spire-grower.js';
import { Stem } from './stem.js';
import { GOLDEN_ANGLE, UP, across, add, madd, norm, perpendicular, rotate, scale } from './vec3.js';

const DEG = Math.PI / 180;

export function growTufts(habit, rng, { sink = 0.45, seed = 0, variant } = {}) {
  const range = (a, b) => a + (b - a) * rng(), signed = () => rng() * 2 - 1, mix = (a, b, t) => a + (b - a) * t;
  const T = habit.crown.tuft, leaves = habit.leaves, H = habit.height, R = habit.width / 2, young = habit.stage === 'young';
  const fate = fateOf(makeRng('tree-life:' + seed), variant), life = young ? 'whole' : fate.life;
  const stems = [], tufts = [], bones = [];
  const push = (points, order, parent, parentArc, limb) => {
    const stem = new Stem(points, order, parent, parentArc);
    stem.limb = limb;
    stems.push(stem);
    if (parent >= 0) stems[parent].children.push(stems.length - 1);
    return stem;
  };

  // ---- what stands up from the ground ----
  const count = Math.max(1, Math.round(range(T.stems[0], T.stems[1]))), turn = rng() * Math.PI * 2, feet = [];
  const tall = H * (young && T.first ? 0.66 : habit.bole) * fate.tall * (life === 'broken' ? 0.8 : 1);
  for (let i = 0; i < count; i++) {
    // (the first is the oldest and the tallest)
    const top = i ? tall * range(0.42, 0.9) : tall, thick = habit.trunk.radius * (i ? range(0.62, 0.92) : young && T.first ? 1.1 : 1);
    if (!i) {
      const trunk = push(growTrunk({ trunk: { ...habit.trunk, lean: habit.trunk.lean * (life === 'leaning' ? 2.6 : 1) } }, rng, sink, top, []), 0, -1, 0, -1);
      trunk.radii = trunk.arc.map((arc) => { const t = Math.max(0, arc - sink) / top; return thick * (1 - 0.3 * t) * (1 + (habit.trunk.taper ?? 0.3) * (1 - Math.min(1, 2.6 * t)) ** 1.5); });
    } else {
      const at = turn + i * GOLDEN_ANGLE + signed() * 0.4, lean = T.splay * DEG * range(0.6, 1.3), root = range(sink * 0.6, sink + top * 0.09), from = stems[0].at(root / stems[0].length), points = [from.point];
      let d = [Math.cos(at) * Math.sin(lean), Math.cos(lean), Math.sin(at) * Math.sin(lean)], p = from.point;
      for (let k = 0, n = Math.max(5, Math.round(top / 0.5)); k < n; k++) { d = norm([d[0] + signed() * 0.06, d[1] + 0.045, d[2] + signed() * 0.06]); p = madd(p, d, top / n); points.push(p); }
      const stem = push(points, 1, 0, root, -1);
      stem.radii = stem.arc.map((arc) => thick * (1 - 0.3 * arc / stem.length) * (1 + 0.3 * (1 - Math.min(1, 3 * arc / stem.length)) ** 1.5));
    }
    feet.push(stems.length - 1);
  }

  // ---- how it divides ----
  // `arm` carries a stem on from its tip by one run, or ends it in a tuft
  const levels = Math.max(0, Math.round(range(T.forks[0], T.forks[1])) - (habit.stage === 'mid' ? 1 : 0));
  const divide = (index, level, vigour) => {
    const stem = stems[index], end = stem.at(1), last = level > levels;
    if (last || (level > 1 && rng() < 0.13)) {
      // (one in a dozen has died back)
      if (stems.length > 6 && rng() < 0.07) { stem.snapped = true; stem.tone = BLEACHED; return; }
      tufts.push({ index, full: vigour * (last ? 1 : 1.2) });
      return;
    }
    const parts = level === 0 ? Math.max(2, Math.round(range(T.first[0], T.first[1]))) : rng() < 0.42 ? 3 : 2, spin = rng() * Math.PI * 2, radius = stem.radii[stem.radii.length - 1];
    for (let j = 0; j < parts; j++) {
      const at = spin + (j + signed() * 0.24) / parts * Math.PI * 2, side = perpendicular(end.direction, at), k = level / Math.max(1, levels);
      const heading = Math.atan2(side[2], side[0]), lean = mix(T.angle[0], T.angle[1], k) * (life === 'spread' ? 1.16 : 1) * range(0.7, 1.25) * DEG;
      const lost = level === 0 && fate.lost(heading), own = vigour * range(0.78, 1.2) * (level ? 1 : fate.reach(heading));
      const length = T.run[0] * T.run[1] ** level * own, pieces = Math.max(2, Math.min(6, Math.round(length / 0.4))), points = [end.point];
      let d = norm(add(scale(end.direction, Math.cos(lean)), scale(side, Math.sin(lean)))), p = end.point;
      for (let i = 0; i < pieces; i++) {
        // (what has room beside it goes on outwards, what has reached the rim turns up)
        const rim = Math.min(1.6, (Math.hypot(p[0], p[2]) / R) ** 3), up = T.rise * (0.5 + rim) / pieces * 2;
        d = norm([d[0] + signed() * 0.09, d[1] + up * (1 - Math.max(0, d[1])) + signed() * 0.07, d[2] + signed() * 0.09]);
        p = madd(p, d, length / pieces);
        points.push(p);
      }
      const thick = radius * T.taper * (parts > 2 ? 0.92 : 1) * range(0.88, 1.08), arm = push(points, Math.min(3, level + 1), index, stem.length, -1);
      // (a joint swells a little where it divided)
      arm.radii = arm.arc.map((arc) => thick * (1 - 0.16 * arc / arm.length) * (1 + 0.14 * (1 - Math.min(1, arc / (3 * thick)))));
      if (lost) { bones.push(stems.length - 1); arm.snapped = true; arm.tone = BLEACHED; continue; }
      divide(stems.length - 1, level + 1, 0.5 + 0.5 * own);
    }
  };
  for (const foot of feet) {
    // (until it has flowered it is one stem with one great tuft)
    if (T.first && !young && (foot === 0 || rng() < 0.5)) divide(foot, 0, 1);
    else tufts.push({ index: foot, full: young && T.first ? 2.2 : range(0.85, 1.1) });
  }
  if (life === 'broken') stems[0].snapped = !T.first;
  for (const index of bones) {
    const stem = stems[index], end = stem.at(0.9);
    for (let j = 0; j < 2; j++) deadBranch(push, rng, index, stem.length * 0.9, end.point, norm(add(end.direction, scale(perpendicular(end.direction, j * 2.6 + rng()), 0.7))), range(0.4, 1.1), end.radius * 0.6);
  }

  // ---- the tufts ----
  const cards = [], total = leaves.variants.reduce((a, b) => a + b, 0);
  const tone = () => { let pick = rng() * total, v = 0; while (v < leaves.variants.length - 1 && pick >= leaves.variants[v]) { pick -= leaves.variants[v]; v++; } return v; };
  const joints = T.joints ?? 1;
  // one leaf, from `from` out along `d`: a chain of cards that bends to the ground
  const leaf = (from, d, length, arch, limb, stem, dry) => {
    const long = length / joints; let p = from;
    for (let i = 0; i < joints; i++) {
      const size = long * (joints > 1 ? 1.16 : 1), broad = leaves.width * (joints > 1 ? length * 0.36 * Math.sin(Math.PI * (0.24 + 0.6 * (i + 0.5) / joints)) : size);
      const sky = across([d[0] * 0.3 + signed() * leaves.roll, 1, d[2] * 0.3 + signed() * leaves.roll], d);
      cards.push({
        base: p, axis: d, face: sky, length: size, width: broad, fold: leaves.fold * (dry ? 1.7 : 1), variant: tone(), cell: Math.floor(rng() * 4), flip: rng() < 0.5,
        centre: madd(p, d, size * 0.5), limb, stem, ...(dry ? { dry } : {}),
      });
      p = madd(p, d, long);
      d = norm([d[0], d[1] - arch * (0.7 + 0.6 * (i + 1) / joints), d[2]]);
    }
  };
  const each = habit.cards / joints / tufts.reduce((sum, { full }) => sum + full * (1 + (T.skirt ?? 0)), 0);
  tufts.forEach(({ index, full }, limb) => {
    const stem = stems[index], tip = stem.at(1), n = Math.max(5, Math.round(Math.min(T.leaves[1], Math.max(T.leaves[0], each)) * full)), spin = rng() * 7, back = Math.min(stem.length * 0.8, T.depth);
    stem.limb = limb; stem.pipesOwn = n;
    // (a young plant has leaves as long as an old one's, and one tuft to bear them)
    const sag = range(0.7, 1.3), size = leaves.size * range(0.86, 1.14) * (0.7 + 0.3 * full) * (young && T.first ? 1.75 : 1);
    for (let j = 0; j < n; j++) {
      const u = (j + 0.5) / n, off = mix(T.lean[0], T.lean[1], u ** 0.85) * DEG * range(0.86, 1.14), side = perpendicular(tip.direction, spin + j * GOLDEN_ANGLE + signed() * 0.3);
      const axis = norm(add(add(scale(tip.direction, Math.cos(off)), scale(side, Math.sin(off))), [0, -0.12 * u * sag, 0]));
      // (one or two of the oldest have turned)
      leaf(stem.at(1 - back * u / stem.length).point, axis, size * range(0.84, 1.12) * (0.72 + 0.28 * Math.sin(Math.PI * Math.min(1, u + 0.25))), T.arch * sag * (0.5 + u), limb, index, u > 0.86 && rng() < 0.4 ? range(0.4, 0.8) : 0);
    }
    const dead = Math.round(n * (T.skirt ?? 0) * range(0.3, 1.7) * (young ? 0.4 : 1)), cover = Math.min(stem.length * 0.9, T.hang ?? 0.5);
    for (let j = 0; j < dead; j++) {
      const u = rng(), here = stem.at(1 - (back * 0.8 + (cover - back * 0.8) * u) / stem.length), side = perpendicular(UP, spin + j * GOLDEN_ANGLE + signed() * 0.4);
      leaf(madd(here.point, side, here.radius * 0.7), norm([side[0] * range(0.2, 0.62), -1, side[2] * range(0.2, 0.62)]), size * range(0.6, 0.98), T.arch * 0.3, limb, index, range(0.75, 1));
    }
  });
  for (const stem of stems) stem.radii = stem.radii.map((r) => Math.max(0.012, r));
  return { stems, cards, limbs: tufts.length };
}
