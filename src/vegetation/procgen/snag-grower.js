// Dead trees that still stand. What is left of one goes by how it died and how long
// ago, and no two of a wood are at the same point of it:
//
//   spar     a conifer's bole, its top gone, the pegs of its branches still on it
//   antlers  a broadleaf's fork: a few great limbs, crooked and broken off short
//   stump    snapped low, a thick splintered column with a limb or two
//   frame    dead a year or two: every bough and most of its twigs, and no leaf
//   prongs   a leaning one, its top split in two
//
// It is all wood. A few withered sprigs and rags of lichen at the ends of it stand in for
// leaves, so that a snag is an entry like every other (../tree-species.js).
import { growTrunk } from './crown-grower.js';
import { Stem } from './stem.js';
import { BLEACHED } from './spire-grower.js';
import { GOLDEN_ANGLE, UP, across, add, madd, norm, perpendicular, scale } from './vec3.js';

const FORMS = {
  spar: { tall: [0.9, 1.05], thick: 1.06, end: 0.3, lean: 0.4 },
  antlers: { tall: [0.44, 0.54], thick: 1.15, end: 0.62, lean: 1 },
  stump: { tall: [0.34, 0.46], thick: 1.3, end: 0.8, lean: 0.5 },
  frame: { tall: [0.5, 0.6], thick: 1, end: 0.6, lean: 0.8 },
  prongs: { tall: [0.62, 0.72], thick: 0.95, end: 0.55, lean: 3.4 },
};
const NAMES = Object.keys(FORMS);

export function growSnag(habit, rng, { sink = 0.45, variant } = {}) {
  const range = (a, b) => a + (b - a) * rng(), signed = () => rng() * 2 - 1;
  const form = NAMES[(variant ?? Math.floor(rng() * NAMES.length)) % NAMES.length], F = FORMS[form], leaves = habit.leaves;
  const stems = [], tips = [], H = habit.height, r0 = habit.trunk.radius * F.thick;
  const push = (points, order, parent, parentArc) => {
    const stem = new Stem(points, order, parent, parentArc);
    stems.push(stem);
    if (parent >= 0) stems[parent].children.push(stems.length - 1);
    return stem;
  };

  // ---- the bole ----
  const top = H * range(...F.tall), trunk = push(growTrunk({ trunk: { ...habit.trunk, lean: habit.trunk.lean * F.lean } }, rng, sink, top, []), 0, -1, 0);
  trunk.radii = trunk.arc.map((arc) => { const t = Math.max(0, arc - sink) / top; return r0 * (1 - (1 - F.end) * t ** 0.85) * (1 + (habit.trunk.taper ?? 0.22) * (1 - Math.min(1, 3 * t)) ** 1.5); });
  trunk.snapped = true;

  // ---- what it still carries ----
  // a piece of wood that wanders, and those that leave it, `depth` times over
  const bough = (parent, arc, direction, length, radius, { depth = 0, per = 1.1, crook = 0.3, rise = 0.04, broken = false } = {}) => {
    const host = stems[parent], joint = host.arc.findLast((a) => a <= arc), from = host.at(joint / host.length);
    radius = Math.min(radius, from.radius * 0.94);
    const pieces = Math.max(2, Math.min(8, Math.round(length / 0.45))), points = [from.point], end = broken ? 0.62 : 0.14;
    let d = norm(direction), p = from.point;
    for (let i = 1; i <= pieces; i++) {
      d = norm([d[0] + signed() * crook, d[1] + signed() * crook * 0.8 + rise, d[2] + signed() * crook]);
      p = madd(p, d, length / pieces * range(0.8, 1.2));
      points.push(p);
    }
    const stem = push(points, host.order + 1, parent, joint), index = stems.length - 1;
    Object.assign(stem, { radii: points.map((_, i) => radius * (1 - (1 - end) * i / pieces)), snapped: broken && radius > 0.03, tone: BLEACHED });
    if (!broken) tips.push({ index, t: 1 });
    let spin = rng() * 7;
    for (let k = 0, n = depth ? Math.round(length * per * range(0.7, 1.3)) : 0; k < n; k++) {
      const t = 0.28 + 0.7 * (k + rng()) / n, here = stem.at(t); spin += GOLDEN_ANGLE;
      const off = range(34, 68) * Math.PI / 180, out = perpendicular(here.direction, spin);
      bough(index, t * stem.length, add(scale(here.direction, Math.cos(off)), scale(out, Math.sin(off))), length * (1 - 0.55 * t) * range(0.3, 0.6), here.radius * range(0.45, 0.7), { depth: depth - 1, per: per * 1.5, crook, rise, broken: rng() < 0.3 });
    }
    return index;
  };
  // from the bole at `y`, `lean` degrees off it
  const limb = (y, at, lean, length, radius, more) => {
    const arc = (Math.min(y, top) + sink) / (top + sink) * trunk.length, here = trunk.at(arc / trunk.length), a = lean * Math.PI / 180;
    return bough(0, arc, add(scale(here.direction, Math.cos(a)), scale(across([Math.cos(at), 0, Math.sin(at)], here.direction), Math.sin(a))), length, radius, more);
  };
  const turn = rng() * 7;
  if (form === 'spar') {
    // its branches went from the outside in: pegs, and here and there a whole one hanging
    for (let i = 0, n = Math.round(range(40, 54)); i < n; i++) {
      const k = i / n, y = top * (0.2 + 0.78 * k), whole = rng() < 0.36;
      limb(y, turn + i * GOLDEN_ANGLE + signed() * 0.5, range(78, 108) - 26 * k, (whole ? range(1, 2.6) : range(0.25, 1.1)) * (1 - 0.5 * k), range(0.024, 0.054), { broken: !whole, crook: 0.16, rise: whole ? -0.05 : 0, depth: whole ? 1 : 0, per: 1.3 });
    }
  } else if (form === 'antlers' || form === 'frame') {
    const whole = form === 'frame', n = whole ? 6 : 4;
    for (let i = 0; i < n; i++) {
      const k = i / (n - 1), length = H * (whole ? range(0.3, 0.44) : range(0.2, 0.44)) * (1 - 0.15 * k);
      limb(top * (0.6 + 0.4 * k), turn + i * GOLDEN_ANGLE + signed() * 0.35, range(44, 62) - 34 * k, length, r0 * range(0.34, 0.52), { depth: whole ? 3 : 1, per: whole ? 0.95 : 0.7, crook: 0.3, rise: 0.09, broken: !whole && rng() < 0.75 });
    }
    // (what the shade had killed long before)
    for (let i = 0; i < 4; i++) limb(top * range(0.3, 0.7), rng() * 7, range(70, 95), range(0.2, 0.8), r0 * range(0.1, 0.2), { broken: true });
  } else if (form === 'stump') {
    limb(top * range(0.5, 0.75), turn, range(50, 72), H * range(0.12, 0.22), r0 * range(0.3, 0.42), { broken: true, depth: 1, per: 0.6 });
    for (let i = 0; i < 5; i++) limb(top * range(0.3, 0.95), rng() * 7, range(60, 95), range(0.2, 0.9), r0 * range(0.08, 0.2), { broken: rng() < 0.7 });
  } else {
    limb(top, turn, 16, H * range(0.2, 0.28), r0 * 0.46, { broken: true, depth: 1, per: 0.8, crook: 0.14, rise: 0.1 });
    limb(top * 0.98, turn + Math.PI, 34, H * range(0.12, 0.18), r0 * 0.38, { broken: true, crook: 0.18, rise: 0.1 });
    for (let i = 0, n = Math.round(range(8, 13)); i < n; i++) limb(top * (0.3 + 0.66 * i / n), turn + i * GOLDEN_ANGLE, range(60, 100), range(0.3, 1.7), r0 * range(0.09, 0.2), { broken: rng() < 0.6, depth: 1, per: 0.9 });
  }

  // ---- what hangs on at the ends ----
  const cards = [], total = leaves.variants.reduce((a, b) => a + b, 0);
  const tone = () => { let pick = rng() * total, v = 0; while (v < leaves.variants.length - 1 && pick >= leaves.variants[v]) { pick -= leaves.variants[v]; v++; } return v; };
  if (tips.length < 8) stems.forEach((_, index) => { if (index) tips.push({ index, t: range(0.6, 0.95) }); });
  // (every end has one before any has two, those that reach out furthest first)
  const reach = ({ index, t }) => { const [x, , z] = stems[index].at(t).point; return Math.hypot(x, z); };
  tips.sort((a, b) => reach(b) - reach(a) || a.index - b.index);
  for (let i = 0, n = Math.min(habit.cards, Math.max(24, tips.length * 2)); i < n; i++) {
    const { index, t } = tips[i % tips.length], here = stems[index].at(t - Math.min(1, Math.floor(i / tips.length)) * 0.3 * rng()), axis = norm([here.direction[0] * 0.5 + signed() * 0.4, here.direction[1] * 0.4 - 0.8, here.direction[2] * 0.5 + signed() * 0.4]);
    const length = leaves.size * range(0.6, 1.3), centre = madd(here.point, axis, length * 0.45);
    cards.push({
      base: madd(centre, axis, -length * 0.5), axis, face: across([signed(), 0.4, signed()], axis, UP), length, width: length * leaves.width, fold: leaves.fold,
      variant: tone(), cell: Math.floor(rng() * 4), flip: rng() < 0.5, centre, limb: 0, stem: index, ...(rng() < 0.75 ? { dry: range(0.7, 1) } : {}),
    });
  }
  return { stems, cards, limbs: 1 };
}
