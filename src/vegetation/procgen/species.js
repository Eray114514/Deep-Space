// Tree and bush habits: how each species is built, in the numbers the grower
// (./tree-grower.js) reads.
//
// The habit model follows the beech of akella's codevember 2026 #24
// (https://akella.github.io/codevember-2026/24/notes.html): a trunk runs to a
// fork, a handful of limbs leave the top of the bole in a spiral and each
// forks once, then orders of side shoots alternate left and right, each about
// half as long as what is left of its parent beyond it and lying flatter. The
// inner part of every limb is bare, so a crown is several clouds of leaves at
// the limb ends with dark wood between them. Radii are not written here: they
// come from the pipe model in the grower. Every other species is that habit
// with different numbers (or, for the conifer, the palm and the bush, with a
// leader, a rosette or many stems instead of a fork).
//
//   height        metres to the top of a mature tree
//   width         crown diameter of a mature tree, metres
//   trunk         radius at breast height, root flare, wander, lean, taper
//                 (how much thicker the foot of the bole is than its top)
//   bole          height of the lowest limb, as a fraction of the height
//   trunkTop      where the trunk ends: below 0.9 it forks into its limbs,
//                 1 is a leader that runs to the top
//   profile       crown radius from the lowest limb to the top, as fractions
//                 of width / 2; limbs grow until they reach it
//   limbs         count, angle from the trunk (lowest..highest, degrees),
//                 bare (inner fraction without side shoots), fork {at, angle},
//                 whorl (limbs per ring, conifers), length (metres; replaces
//                 the profile), plus the bending every order has
//   shoots        orders of side shoots, the last one being the leafy twigs:
//                 every (metres between shoots), rest (length as a fraction
//                 of what is left of the parent), min/max (metres), angle,
//                 plane (1 alternates left and right in a flat spray, 0 spirals),
//                 flat (how far the shoot is pressed toward level), bare,
//                 crown (stop at the crown profile, like a limb)
//   bending       upturn (toward the light), droop (sag, growing to the tip),
//                 gnarl (wander), reach (hang to this height above the ground)
//   clump         smooth noise that removes whole sprays: scale in metres and
//                 the share removed
//   leaves        the sprig card: leaf style painted in the atlas, size in
//                 metres, width, fold, how much of a twig is covered, colour
//                 variant weights; `limbTips` puts cards on the outer part of
//                 the order before the twigs as well
//   cards         how many cards a mature tree aims for at the near level

const BEND = { upturn: 0, droop: 0, gnarl: 0.25, reach: 0 };
const DEFAULT_LEAVES = {
  card: 'broadleaf', size: 0.55, width: 0.8, fold: 0.45, cover: 1, normals: 0.5, limbTips: 0, roll: 0.6,
  variants: [0.4, 0.3, 0.2, 0.1],
};

export const SPECIES = {
  // The tall forest tree, on the beech habit: a clean grey bole, seven or
  // eight limbs climbing from its top, flat sprays at their ends.
  ash: {
    height: 26, width: 17.5, bark: 'ash', cards: 3000,
    trunk: { radius: 0.4, flare: 0.5, gnarl: 0.03, lean: 0.035 },
    bole: 0.4, trunkTop: 0.6,
    profile: [0.8, 0.98, 1, 0.95, 0.82, 0.6, 0.34],
    limbs: { count: [8, 9], angle: [68, 12], bare: 0.36, fork: { at: [0.34, 0.5], angle: 36 }, upturn: 0.11, droop: 0.02, gnarl: 0.16 },
    shoots: [
      { every: 0.85, rest: 0.5, min: 0.9, max: 3.6, angle: [70, 50], plane: 0.55, flat: 0.5, bare: 0.2, upturn: 0.08, droop: 0.06, gnarl: 0.28, crown: true },
      { every: 0.32, rest: 0.5, min: 0.45, max: 1.6, angle: [62, 46], plane: 0.8, flat: 0.45, bare: 0.12, upturn: 0.06, droop: 0.14, gnarl: 0.35 },
      { every: 0.2, rest: 0.55, min: 0.3, max: 0.8, angle: [58, 46], plane: 0.85, flat: 0.35, bare: 0.05, upturn: 0.05, droop: 0.3, gnarl: 0.4 },
    ],
    clump: { scale: 1.6, cut: 0.2 },
    leaves: { card: 'ash', size: 1.05, width: 0.9, fold: 0.42, variants: [0.35, 0.35, 0.22, 0.08] },
  },
  // An oak grown with room: a short thick bole, a few heavy crooked limbs
  // reaching out, a dense flat-domed crown as broad as it is tall.
  oak: {
    height: 18.5, width: 19, bark: 'oak', cards: 3000,
    trunk: { radius: 0.56, flare: 0.7, gnarl: 0.06, lean: 0.03 },
    bole: 0.17, trunkTop: 0.38,
    profile: [0.86, 1, 1, 0.96, 0.86, 0.66, 0.4],
    limbs: { count: [5, 6], angle: [70, 18], bare: 0.3, fork: { at: [0.25, 0.4], angle: 46 }, upturn: 0.15, droop: 0.02, gnarl: 0.3 },
    shoots: [
      { every: 0.8, rest: 0.5, min: 1, max: 4, angle: [72, 52], plane: 0.4, flat: 0.3, bare: 0.16, upturn: 0.14, droop: 0.05, gnarl: 0.5, crown: true },
      { every: 0.34, rest: 0.5, min: 0.45, max: 1.7, angle: [66, 50], plane: 0.45, flat: 0.25, bare: 0.1, upturn: 0.16, droop: 0.1, gnarl: 0.6 },
      { every: 0.2, rest: 0.55, min: 0.28, max: 0.8, angle: [60, 48], plane: 0.5, flat: 0.25, bare: 0.05, upturn: 0.15, droop: 0.2, gnarl: 0.7 },
    ],
    clump: { scale: 1.9, cut: 0.2 },
    leaves: { card: 'oak', size: 1.05, width: 0.9, fold: 0.5, variants: [0.4, 0.3, 0.2, 0.1] },
  },
  // A beech of the high forest: a smooth grey column of a bole carried far up,
  // limbs leaving it steeply and levelling out, their fine twigs in flat
  // layered sprays; the densest shade of any of them.
  beech: {
    height: 30, width: 19, bark: 'beech', cards: 3300,
    trunk: { radius: 0.46, flare: 0.62, gnarl: 0.02, lean: 0.025, taper: 0.16 },
    bole: 0.36, trunkTop: 0.68,
    profile: [0.62, 0.9, 1, 0.98, 0.86, 0.64, 0.36],
    limbs: { count: [9, 11], angle: [58, 14], bare: 0.3, fork: { at: [0.3, 0.46], angle: 32 }, upturn: 0.05, droop: 0.05, gnarl: 0.14 },
    shoots: [
      { every: 0.8, rest: 0.5, min: 0.9, max: 3.4, angle: [72, 54], plane: 0.8, flat: 0.62, bare: 0.18, upturn: 0.04, droop: 0.07, gnarl: 0.24, crown: true },
      { every: 0.3, rest: 0.5, min: 0.45, max: 1.5, angle: [64, 48], plane: 0.9, flat: 0.55, bare: 0.1, upturn: 0.03, droop: 0.12, gnarl: 0.3 },
      { every: 0.19, rest: 0.55, min: 0.3, max: 0.75, angle: [58, 46], plane: 0.9, flat: 0.45, bare: 0.05, upturn: 0.02, droop: 0.22, gnarl: 0.34 },
    ],
    clump: { scale: 1.7, cut: 0.16 },
    leaves: { card: 'broadleaf', size: 1.0, width: 0.92, fold: 0.36, roll: 0.4, variants: [0.3, 0.38, 0.24, 0.08] },
  },
  // A birch: a thin white stem, often leaning, that keeps its leader; a light
  // open crown of climbing limbs whose long twigs hang.
  birch: {
    height: 20, width: 10.5, bark: 'birch', cards: 1900,
    trunk: { radius: 0.17, flare: 0.28, gnarl: 0.1, lean: 0.09, taper: 0.55 },
    bole: 0.34, trunkTop: 1,
    profile: [0.5, 0.86, 1, 0.94, 0.78, 0.54, 0.24],
    limbs: { count: [13, 16], angle: [52, 24], bare: 0.26, fork: { at: [0.4, 0.6], angle: 28, chance: 0.4 }, upturn: 0.3, droop: 0.1, gnarl: 0.3 },
    shoots: [
      { every: 0.32, rest: 0.5, min: 0.45, max: 1.9, angle: [54, 42], plane: 0.3, flat: 0.1, bare: 0.1, upturn: 0, droop: 0.7, gnarl: 0.4 },
      { every: 0.18, rest: 0.7, min: 0.3, max: 1.1, angle: [40, 32], plane: 0.3, flat: 0, bare: 0.05, upturn: 0, droop: 1.6, gnarl: 0.4 },
    ],
    clump: { scale: 1.1, cut: 0.42 },
    leaves: { card: 'birch', size: 0.8, width: 0.84, fold: 0.38, roll: 1.0, variants: [0.3, 0.36, 0.24, 0.1] },
  },
  // Aspen: a slender white stem that keeps its leader, short limbs climbing
  // steeply, fine twigs that hang; a narrow crown high off the ground.
  aspen: {
    height: 23, width: 9.5, bark: 'birch', cards: 1900,
    trunk: { radius: 0.2, flare: 0.3, gnarl: 0.08, lean: 0.06, taper: 0.5 },
    bole: 0.46, trunkTop: 1,
    profile: [0.6, 0.92, 1, 0.92, 0.74, 0.5, 0.22],
    limbs: { count: [15, 18], angle: [62, 26], bare: 0.3, fork: { at: [0.4, 0.6], angle: 30, chance: 0.5 }, upturn: 0.28, droop: 0.04, gnarl: 0.26 },
    shoots: [
      { every: 0.3, rest: 0.5, min: 0.4, max: 1.6, angle: [56, 44], plane: 0.3, flat: 0.15, bare: 0.1, upturn: 0, droop: 0.45, gnarl: 0.4 },
      { every: 0.18, rest: 0.6, min: 0.26, max: 0.7, angle: [44, 36], plane: 0.3, flat: 0, bare: 0.05, upturn: 0, droop: 0.9, gnarl: 0.5 },
    ],
    clump: { scale: 1.2, cut: 0.36 },
    leaves: { card: 'aspen', size: 0.85, width: 0.86, fold: 0.4, roll: 0.9, variants: [0.35, 0.35, 0.22, 0.08] },
  },
  // A fir: one straight leader, whorls of branches that sag under their own
  // weight and lift at the ends, flat needled sprays, a narrow spire.
  pine: {
    height: 30, width: 12, bark: 'pine', cards: 2300,
    trunk: { radius: 0.36, flare: 0.4, gnarl: 0.012, lean: 0.02 },
    bole: 0.26, trunkTop: 1,
    profile: [1, 0.9, 0.76, 0.6, 0.44, 0.27, 0.08],
    limbs: { count: [100, 112], whorl: 5, angle: [102, 56], bare: 0.26, upturn: 0.16, droop: 0.14, gnarl: 0.1 },
    shoots: [
      { every: 0.5, rest: 0.55, min: 0.4, max: 1.8, angle: [58, 44], plane: 1, flat: 0.2, bare: 0.1, upturn: 0.03, droop: 0.16, gnarl: 0.18 },
      { every: 0.3, rest: 0.6, min: 0.3, max: 0.8, angle: [52, 40], plane: 1, flat: 0.1, bare: 0.05, upturn: 0, droop: 0.25, gnarl: 0.2 },
    ],
    clump: { scale: 1.3, cut: 0.12 },
    leaves: { card: 'needle', size: 1.05, width: 0.95, fold: 0.6, normals: 0.45, limbTips: 0.5, variants: [0.35, 0.3, 0.25, 0.1] },
  },
  // A weeping willow: a short stout bole, limbs that rise and arch over, and
  // curtains of withes let down to just above the grass.
  willow: {
    height: 13.5, width: 15, bark: 'willow', cards: 2240,
    trunk: { radius: 0.46, flare: 0.65, gnarl: 0.1, lean: 0.07 },
    bole: 0.2, trunkTop: 0.42,
    profile: [0.7, 0.95, 1, 0.95, 0.82, 0.62, 0.36],
    limbs: { count: [5, 6], angle: [68, 16], bare: 0.36, fork: { at: [0.32, 0.46], angle: 42 }, upturn: 0.18, droop: 0.16, gnarl: 0.26 },
    shoots: [
      { every: 0.5, rest: 0.5, min: 0.6, max: 2.6, angle: [62, 44], plane: 0.4, flat: 0.3, bare: 0.1, upturn: 0.06, droop: 0.3, gnarl: 0.3 },
      { every: 0.3, rest: 9, min: 1.2, max: 9, angle: [66, 58], plane: 0.2, flat: 0.5, bare: 0.1, upturn: 0, droop: 3.2, gnarl: 0.05, reach: 1.1 },
    ],
    clump: { scale: 1.6, cut: 0.2 },
    leaves: { card: 'frond', size: 1.0, width: 0.55, fold: 0.3, normals: 0.4, roll: 1.3, variants: [0.3, 0.35, 0.27, 0.08] },
  },
  // Brine flats. A buttressed trunk above the flood fringe carries a high
  // spreading filter crown. Narrow hanging filaments fringe its outer edge.
  veil: {
    height: 15.8, width: 14.2, bark: 'smooth', cards: 1520,
    trunk: { radius: .54, flare: 1.8, gnarl: .105, lean: .13, taper: .28,
      roots: { height: 3.8, swell: .19, sharp: 2.4 } },
    bole: .66, trunkTop: .81,
    profile: [.54, .93, 1, .84, .34],
    limbs: { count: [8, 11], angle: [86, 38], bare: .42, fork: { at: [.48,.65], angle: 34 },
      upturn: .31, droop: .12, gnarl: .18 },
    shoots: [
      { every: .51, rest: .5, min: 1, max: 2.8, angle: [74, 56], plane: .75, flat: .7, upturn: .18, gnarl: .31 },
      { every: .34, rest: 6, min: 1.5, max: 5.3, angle: [87, 47], plane: .28, flat: .25,
        bare: .06, upturn: .05, droop: 2.35, gnarl: .1, reach: .52 },
    ],
    clump: { scale: 2.4, cut: .23 },
    leaves: { card: 'frond', size: 1.32, width: .42, fold: .54, normals: .42, roll: .8, variants: [.42,.33,.2,.05] },
  },
  // Mineral uplands. A squat, many-armed candelabrum; stiff sprays face
  // upwards at the very ends of the branch forks, exposing the pale wood.
  chalice: {
    height: 9.2, width: 8.7, bark: 'ringed', cards: 760,
    trunk: { radius: .41, flare: .63, gnarl: .14, lean: .15, taper: .37 },
    bole: .15, trunkTop: .41,
    profile: [.43, .69, .94, 1, .86],
    limbs: { count: [6, 9], angle: [73, 24], bare: .67, fork: { at: [.35,.58], angle: 48 },
      upturn: .84, droop: .025, gnarl: .18 },
    shoots: [
      { every: .46, rest: .32, min: .84, max: 2.32, angle: [64, 39], plane: .39, flat: .1,
        bare: .52, upturn: .73, droop: .012, gnarl: .17 },
      { every: .24, rest: .3, min: .42, max: 1.25, angle: [48, 23], plane: .5, flat: .05,
        bare: .11, upturn: .42, droop: .02, gnarl: .14 },
    ],
    clump: { scale: 1.3, cut: .14 },
    leaves: { card: 'palmate', size: .95, width: .68, fold: .83, roll: .36, variants: [.3,.46,.17,.07] },
  },
  // An alien palm: a slim ringed stem, a crown of long arching fronds, the
  // oldest hanging.
  frond: {
    height: 12, width: 7.5, bark: 'ringed', cards: 150,
    trunk: { radius: 0.2, flare: 0.35, gnarl: 0.1, lean: 0.1 },
    bole: 0.975, trunkTop: 1,
    profile: [1],
    limbs: { count: [22, 25], angle: [128, 12], bare: 0, length: 4.2, upturn: 0.22, droop: 0.9, gnarl: 0.05 },
    shoots: [],
    leaves: { card: 'frond', size: 1.1, width: 1.45, fold: 0.42, cover: 0.97, normals: 0.4, roll: 0.25, variants: [0.35, 0.3, 0.25, 0.1] },
  },
  // The emergent of a rainforest (a kapok): a pale column of a bole, clear of
  // limbs to above the canopy round it and standing on buttresses taller than
  // a man, and at its top a wide shallow umbrella of a few great level limbs.
  kapok: {
    height: 35, width: 30, bark: 'smooth', cards: 3800,
    trunk: { radius: 0.78, flare: 2.3, gnarl: 0.012, lean: 0.015, taper: 0.1, roots: { height: 5.5, swell: 0.07, sharp: 2.6, sides: 36 } },
    bole: 0.66, trunkTop: 0.76,
    profile: [0.84, 1, 1, 0.93, 0.78, 0.54, 0.28],
    limbs: { count: [7, 8], angle: [86, 36], bare: 0.34, fork: { at: [0.3, 0.46], angle: 40 }, upturn: 0.09, droop: 0.02, gnarl: 0.2 },
    shoots: [
      { every: 1.3, rest: 0.5, min: 1.4, max: 5.6, angle: [72, 52], plane: 0.6, flat: 0.5, bare: 0.2, upturn: 0.1, droop: 0.05, gnarl: 0.3, crown: true },
      { every: 0.5, rest: 0.5, min: 0.7, max: 2.4, angle: [64, 48], plane: 0.7, flat: 0.45, bare: 0.12, upturn: 0.08, droop: 0.12, gnarl: 0.36 },
      { every: 0.3, rest: 0.55, min: 0.45, max: 1.2, angle: [58, 46], plane: 0.75, flat: 0.35, bare: 0.05, upturn: 0.06, droop: 0.26, gnarl: 0.4 },
    ],
    clump: { scale: 2.6, cut: 0.22 },
    leaves: { card: 'palmate', size: 1.55, width: 0.92, fold: 0.4, roll: 0.5, variants: [0.3, 0.4, 0.24, 0.06] },
  },
  // The tree that makes a rainforest's canopy (a fig): a smooth fluted bole,
  // limbs leaving it high, and a deep round crown of big dark leaves so dense
  // that little light comes through it.
  fig: {
    height: 22, width: 19.5, bark: 'beech', cards: 3300,
    trunk: { radius: 0.5, flare: 1.15, gnarl: 0.04, lean: 0.03, taper: 0.2, roots: { height: 2.8, swell: 0.12, sharp: 1.7 } },
    bole: 0.42, trunkTop: 0.6,
    profile: [0.72, 0.96, 1, 0.97, 0.88, 0.7, 0.42],
    limbs: { count: [7, 9], angle: [66, 14], bare: 0.3, fork: { at: [0.3, 0.46], angle: 38 }, upturn: 0.12, droop: 0.03, gnarl: 0.22 },
    shoots: [
      { every: 0.85, rest: 0.5, min: 1, max: 3.8, angle: [70, 52], plane: 0.5, flat: 0.4, bare: 0.16, upturn: 0.1, droop: 0.06, gnarl: 0.36, crown: true },
      { every: 0.34, rest: 0.5, min: 0.5, max: 1.7, angle: [64, 48], plane: 0.6, flat: 0.35, bare: 0.1, upturn: 0.1, droop: 0.12, gnarl: 0.45 },
      { every: 0.22, rest: 0.55, min: 0.32, max: 0.85, angle: [58, 46], plane: 0.6, flat: 0.3, bare: 0.05, upturn: 0.08, droop: 0.24, gnarl: 0.5 },
    ],
    clump: { scale: 1.9, cut: 0.1 },
    leaves: { card: 'tropical', size: 1.2, width: 0.95, fold: 0.38, roll: 0.5, variants: [0.4, 0.34, 0.2, 0.06] },
  },
  // The palm of a rainforest's gaps and edges, and of the shade under its
  // canopy: the alien palm's habit, a little taller and fuller.
  palm: {
    height: 11.5, width: 8.4, bark: 'ringed', cards: 170,
    trunk: { radius: 0.19, flare: 0.4, gnarl: 0.09, lean: 0.12 },
    bole: 0.975, trunkTop: 1,
    profile: [1],
    limbs: { count: [25, 29], angle: [130, 10], bare: 0, length: 4.7, upturn: 0.22, droop: 0.95, gnarl: 0.05 },
    shoots: [],
    leaves: { card: 'frond', size: 1.15, width: 1.45, fold: 0.42, cover: 0.97, normals: 0.4, roll: 0.25, variants: [0.4, 0.32, 0.22, 0.06] },
  },
  // A dense bush of many stems from the ground.
  bush: {
    height: 1.45, width: 3.5, bark: 'beech', cards: 620,
    trunk: { radius: 0.05, flare: 0.2, gnarl: 0.1, lean: 0 },
    bole: 0, trunkTop: 0.12,
    profile: [0.8, 1, 0.95, 0.8, 0.55],
    limbs: { count: [14, 18], angle: [76, 12], bare: 0.3, fork: { at: [0.3, 0.5], angle: 34 }, upturn: 0.32, droop: 0.2, gnarl: 0.6 },
    shoots: [
      { every: 0.16, rest: 0.5, min: 0.25, max: 0.9, angle: [52, 42], plane: 0.2, flat: 0.1, bare: 0.1, upturn: 0.35, droop: 0.15, gnarl: 0.7 },
      { every: 0.14, rest: 0.6, min: 0.2, max: 0.5, angle: [46, 40], plane: 0.2, flat: 0, bare: 0.05, upturn: 0.4, droop: 0.2, gnarl: 0.8 },
    ],
    clump: { scale: 0.7, cut: 0.12 },
    leaves: { card: 'round', size: 0.4, width: 1, fold: 0.4, normals: 0.7, variants: [0.3, 0.4, 0.25, 0.05] },
  },
};

// A wood has three storeys. `tall` is the species as written. `mid` is a
// pole-stage tree drawn up in the shade: a small crown carried high on a thin
// stem. `young` is a sapling: a leader with a few climbing branches.
export const STAGES = {
  tall: { height: 1, width: 1, radius: 1, bole: 0, limbs: 1, steeper: 1, cards: 1, leader: 0, leaf: 1 },
  mid: { height: 0.64, width: 0.74, radius: 0.5, bole: 0.06, limbs: 0.8, steeper: 0.9, cards: 0.5, leader: 0.3, leaf: 0.84 },
  young: { height: 0.33, width: 0.42, radius: 0.2, bole: -0.12, limbs: 0.62, steeper: 0.78, cards: 0.2, leader: 1, leaf: 0.7 },
};

function complete(habit) {
  const h = structuredClone(habit);
  h.limbs = { ...BEND, bare: 0.3, whorl: 0, spread: 0, ...h.limbs };
  h.shoots = h.shoots.map((s) => ({ ...BEND, bare: 0.1, plane: 0.5, flat: 0, min: 0.25, max: 3, ...s }));
  h.leaves = { ...DEFAULT_LEAVES, ...h.leaves };
  h.clump = h.clump || { scale: 1, cut: 0 };
  return h;
}

// The habit of a species at a stage of its life.
export function speciesByName(name, stage = 'tall') {
  const h = complete(SPECIES[name]);
  const s = STAGES[stage] || STAGES.tall;
  h.name = name; h.stage = stage;
  if (s === STAGES.tall || name === 'bush') return h;
  const palm = !h.shoots.length;
  h.height *= s.height;
  h.trunk.radius *= palm ? Math.sqrt(s.radius) : s.radius;
  h.trunk.flare *= 0.5 + 0.5 * s.radius;
  h.cards = Math.round(h.cards * (palm ? Math.sqrt(s.cards) : s.cards));
  if (palm) {
    // a young palm is its crown on a short stem
    h.limbs.length *= 0.6 + 0.4 * s.height;
    h.limbs.count = h.limbs.count.map((n) => Math.round(n * (0.5 + 0.5 * s.limbs)));
    h.width *= 0.6 + 0.4 * s.height;
    return h;
  }
  h.width *= s.width;
  // a smaller crown is seen from closer: its sprigs are smaller
  h.leaves.size *= s.leaf;
  h.bole = Math.min(0.7, Math.max(0.12, h.bole + s.bole));
  // a young tree still has its leader: the fork comes with age
  h.trunkTop = h.trunkTop + (1 - h.trunkTop) * s.leader;
  h.limbs.angle = h.limbs.angle.map((a) => a * s.steeper);
  if (!h.limbs.whorl) {
    // a tree that forks when grown has few limbs; as a sapling its leader carries more, smaller ones
    const sapling = h.trunkTop > 0.9 && SPECIES[name].trunkTop < 0.9 ? 1.9 : 1;
    h.limbs.count = h.limbs.count.map((n) => Math.max(3, Math.round(n * s.limbs * sapling)));
  } else {
    h.limbs.count = h.limbs.count.map((n) => Math.max(h.limbs.whorl * 4, Math.round(n * (0.3 + 0.7 * s.height))));
  }
  if (h.limbs.fork) h.limbs.fork.chance = (h.limbs.fork.chance ?? 1) * (1 - 0.6 * s.leader);
  // a small tree has no room for the order of boughs between limb and spray
  if (h.shoots.length > 2 && s.height < 0.5) h.shoots.shift();
  for (const sh of h.shoots) {
    if (sh.reach) sh.reach *= 0.6 + 0.4 * s.height;
    sh.max *= 0.5 + 0.5 * s.height;
    sh.min *= 0.6 + 0.4 * s.leaf;
  }
  return h;
}

// Crown radius at x (0 at the lowest limb, 1 at the top) as a fraction of width / 2.
export function crownProfile(profile, x) {
  const n = profile.length;
  if (n === 1) return profile[0];
  const f = Math.min(1, Math.max(0, x)) * (n - 1), i = Math.min(n - 2, Math.floor(f));
  return profile[i] + (profile[i + 1] - profile[i]) * (f - i);
}
