// A clump of canes, as bamboo grows: they come up close together out of one stock,
// lean away from each other, and arch over under their leaves until the tips hang.
// From overhead it is a sheaf of plumes that fall outwards.
//
// `crown.canes` of a habit:
//   count   canes
//   lean    degrees from upright at the foot, of the innermost and the outermost
//   arch    how much further over the tip goes, degrees, of the same two
//   bare    share of a cane below its leaves
//   hang    how far its sprays hang
import { makeRng } from '../../rng.js';
import { fateOf } from './fate.js';
import { Stem, pipeRadii, taperBole } from './stem.js';
import { GOLDEN_ANGLE, across, add, madd, norm, perpendicular, scale } from './vec3.js';

// What a cane is coloured beside its leaves: green in its first years, olive, then yellow; and one that died
// stands on among the others, bleached.
const AGES = [[0.4, [0.95, 0.98, 1.05]], [0.76, [1.22, 1.06, 1.25]], [0.9, [1.7, 1.26, 1.75]], [0.96, [2.5, 1.55, 2.3]], [1, [2.7, 1.72, 3.1]]];
// Its number rides in whole turns of its strip, so many to a cane (webgpu/world/materials/cane-wgsl.js).
export const CANE_TURNS = 64;
/** Flat sides that the near mesh of a cane has. */
export const CANE_SIDES = 9;

export function growCanes(habit, rng, { sink = 0.45, seed = 0, variant } = {}) {
  const range = (a, b) => a + (b - a) * rng(), signed = () => rng() * 2 - 1;
  const { canes } = habit.crown, leaves = habit.leaves, H = habit.height, younger = { mid: 0.75, young: 0.55 }[habit.stage] ?? 1;
  const fate = fateOf(makeRng('tree-life:' + seed), variant), stems = [];
  const years = makeRng('cane-years:' + seed);
  const push = (points, order, parent, parentArc, limb) => {
    const stem = new Stem(points, order, parent, parentArc);
    stem.limb = limb;
    stems.push(stem);
    if (parent >= 0) stems[parent].children.push(stems.length - 1);
    return stems.length - 1;
  };
  // the stock: what shows of it is a low mound among the canes
  push([[0, -sink, 0], [0, -0.3, 0], [0, -0.15, 0], [0, 0, 0], [0, 0.22, 0]], 0, -1, 0, -1);
  const n = Math.max(5, Math.round(range(canes.count[0], canes.count[1]) * younger)), grown = [];
  for (let i = 0; i < n; i++) {
    const at = i * GOLDEN_ANGLE + signed() * 0.5, out = Math.sqrt((i + 0.4) / n);
    if (fate.lost(at) && out > 0.4) continue;
    const foot = out * habit.trunk.radius * 2.6 * range(0.8, 1.2), length = H * range(0.86, 1.18) * (1.06 - 0.12 * out) * (fate.life === 'broken' && rng() < 0.3 ? 0.62 : 1);
    const lean = (canes.lean[0] + (canes.lean[1] - canes.lean[0]) * out + signed() * 3) * Math.PI / 180, arch = (canes.arch[0] + (canes.arch[1] - canes.arch[0]) * out) * range(0.7, 1.2) * fate.reach(at) * Math.PI / 180;
    const parts = Math.max(8, Math.round(length / 0.62)), step = length / parts, from = i % 2 ? 1 : 2;
    const points = [stems[0].points[from], [Math.cos(at) * foot, -0.06, Math.sin(at) * foot]];
    let p = points[1], heading = at;
    for (let k = 1; k <= parts; k++) {
      const t = k / parts, over = lean + arch * t ** 3;
      heading += signed() * 0.05;
      p = madd(p, [Math.cos(heading) * Math.sin(over), Math.cos(over), Math.sin(heading) * Math.sin(over)], step);
      points.push(p);
    }
    grown.push(push(points, 1, 0, stems[0].arc[from], grown.length));
    const old = years(), shade = 0.86 + 0.28 * years();
    Object.assign(stems[grown.at(-1)], { mark: CANE_TURNS * (i + 1), apart: true, live: true, round: CANE_SIDES, tone: AGES.find(([to]) => old <= to)[1].map((v) => v * shade) });
  }

  // ---- sprays: two or three at a joint, from a third of the way up ----
  const cards = [], total = leaves.variants.reduce((a, b) => a + b, 0), all = grown.reduce((sum, c) => sum + stems[c].length, 0);
  const tone = () => { let pick = rng() * total, v = 0; while (v < leaves.variants.length - 1 && pick >= leaves.variants[v]) { pick -= leaves.variants[v]; v++; } return v; };
  for (const index of grown) {
    const stem = stems[index], count = Math.max(4, Math.round(habit.cards * stem.length / all)), flush = tone(), bare = canes.bare * range(0.7, 1.35);
    stem.pipesOwn = count;
    stem.ownFrom = Math.max(1, stem.arc.findIndex((a) => a > bare * stem.length) - 1);
    let spin = rng() * 7;
    for (let j = 0; j < count; j++) {
      // the plume is fullest past its middle and runs out to a point
      const t = j === count - 1 ? 1 : bare + (1 - bare) * (1 - (1 - (j + rng()) / count) ** 0.8), here = stem.at(t), full = Math.min(1, (t - bare) / 0.25 + 0.55) * (1.1 - 0.42 * t);
      spin += GOLDEN_ANGLE;
      const side = perpendicular(here.direction, spin), axis = norm(add(add(scale(here.direction, t > 0.97 ? 1 : 0.42), scale(side, t > 0.97 ? 0.1 : 0.9)), [0, -canes.hang * range(0.4, 1.3), 0]));
      const length = leaves.size * range(0.8, 1.18) * full, centre = madd(here.point, axis, length * 0.48);
      cards.push({
        base: madd(centre, axis, -length * 0.5), axis, face: across([here.direction[0] * 0.5 + signed() * leaves.roll * 0.7, 1, here.direction[2] * 0.5 + signed() * leaves.roll * 0.7], axis), length, width: length * leaves.width, fold: leaves.fold,
        variant: rng() < 0.6 ? flush : tone(), cell: Math.floor(rng() * 4), flip: rng() < 0.5, centre, limb: stem.limb, stem: index,
      });
    }
  }
  pipeRadii(stems, habit);
  taperBole(stems[0], habit, 0.5);
  // a cane keeps its girth nearly to where it arches over
  for (const index of grown) {
    const { radii, arc, length } = stems[index], girth = radii[0];
    for (let i = 0; i < radii.length; i++) radii[i] = Math.max(0.005, girth * (1 - 0.86 * (arc[i] / length) ** 1.7));
  }
  return { stems, cards, limbs: grown.length };
}
