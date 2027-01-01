// Tree and bush habits: how each species is built, in the numbers the growers
// read. A broad crown (`crown`) is grown by ./crown-grower.js: its limbs reach
// for rounded clumps of leaves set out in the crown profile. Everything else, a
// conifer in whorls, a candelabrum of open forks, a palm, a bush, is grown by
// ./tree-grower.js in orders of side shoots. Radii are not written here past
// that of the bole: they come from the pipe model (./stem.js).
//
//   height        metres to the top of a mature tree
//   width         crown diameter of a mature tree, metres
//   trunk         radius at breast height, root flare, wander (gnarl), lean,
//                 sway (how far the leader bends in long curves), taper (how
//                 much thicker the foot of the bole is than its top), roots
//                 (buttresses: ./tree-mesh.js)
//   bark          its layer in the bark arrays, and how deep it is cut
//   bole          height of the lowest limb, as a fraction of the height
//   trunkTop      where the trunk ends: below 0.9 it parts into its limbs,
//                 1 is a leader that runs to the top
//   profile       crown radius from the lowest limb to the top, as fractions
//                 of width / 2
//   limbs         count, angle from the trunk (lowest..highest, degrees) and
//                 upturn, the pull of the light. Of shoots only: bare (inner
//                 fraction without side shoots), fork {at, angle}, whorl
//                 (limbs per ring, conifers), boughs (whole sprays laid on the
//                 inner part of each), length (metres; replaces the profile)
//   crown         a broad crown: see ./crown-grower.js
//   dead          stubs of shed branches on the bole of a broad crown
//   shoots        orders of side shoots, the last one being the leafy twigs:
//                 every (metres between shoots), rest (length as a fraction
//                 of what is left of the parent), min/max (metres), angle,
//                 plane (1 alternates left and right in a flat spray, 0 spirals),
//                 flat (how far the shoot is pressed toward level), bare,
//                 crown (stop at the crown profile, like a limb)
//   bending       of limbs and shoots: upturn (toward the light), droop (sag,
//                 growing to the tip), gnarl (wander)
//   clump         smooth noise that removes whole sprays: scale in metres and
//                 the share removed
//   leaves        the sprig card: leaf style (../leaf-catalog.js), size in
//                 metres, width, fold (negative cups the sprig toward the
//                 light), how much of a twig is covered, roll (how far sprigs
//                 turn at random), out (how far they face out of the crown
//                 instead of up), normals (how far they are lit as one mass),
//                 how light it still is where no sky gets in (deep; open for
//                 its real leaves close by), how far its cards are lit as
//                 leaves that face up (lift), colour variant weights;
//                 `limbTips` puts cards on the outer part of the order before
//                 the twigs as well
//   cards         how many cards a mature tree aims for at the near level
//   thin          how the distant levels thin it out (../tree-species.js)
//
// The shoots follow the beech of akella's codevember 2026 #24
// (https://akella.github.io/codevember-2026/24/notes.html).

import { grownOpen } from './fate.js';
import { HABITS, openGrown } from './habits.js';
import { SHRUBS, individualOf } from './shrubs.js';

const BEND = { upturn: 0, droop: 0, gnarl: 0.25 };
const DEFAULT_LEAVES = {
  card: 'beech', size: 0.55, width: 0.94, fold: 0.45, cover: 1, normals: 0.5, limbTips: 0, roll: 0.6,
  variants: [0.4, 0.3, 0.2, 0.1],
};

export const SPECIES = {
  // The tall forest tree, on the beech habit: a clean grey bole, seven or
  // eight limbs climbing from its top, flat sprays at their ends.
  ash: {
    height: 26, width: 17.5, bark: 'ash', cards: 4300,
    trunk: { radius: 0.4, flare: 0.5, gnarl: 0.03, lean: 0.07, sway: 0.32 },
    bole: 0.4, trunkTop: 0.6,
    profile: [0.8, 0.98, 1, 0.95, 0.82, 0.6, 0.34],
    limbs: { count: [8, 10], angle: [62, 28], upturn: 0.3 },
    crown: { clumps: 122, size: [0.85, 1.5], inner: 0.2, flat: 0.86, tufts: 6, crook: 0.34, rise: 0.22, acute: 0.9, lift: 0.05 },
    leaves: { card: 'ash', sprig: 'ash', size: 0.7, width: 0.94, fold: -0.34, normals: 0.68, variants: [0.35, 0.35, 0.22, 0.08] },
  },
  // An oak grown with room: a short thick bole, a few heavy crooked limbs
  // reaching out, a dense flat-domed crown as broad as it is tall.
  oak: {
    height: 18.5, width: 17.2, bark: 'oak', cards: 4400,
    trunk: { radius: 0.56, flare: 0.7, gnarl: 0.06, lean: 0.05, sway: 0.44 },
    bole: 0.17, trunkTop: 0.38,
    profile: [0.86, 1, 1, 0.96, 0.86, 0.66, 0.4],
    limbs: { count: [6, 8], angle: [80, 34], upturn: 0.15 },
    crown: { clumps: 118, size: [0.8, 1.6], inner: 0.22, flat: 0.8, tufts: 6, crook: 0.62, rise: 0.1, acute: 0.7, lift: 0.02, top: 0.5 },
    leaves: { card: 'robur', sprig: 'oak', size: 0.68, width: 0.94, fold: -0.34, normals: 0.68, variants: [0.4, 0.3, 0.2, 0.1] },
  },
  // A beech of the high forest: a smooth grey column of a bole carried far up,
  // limbs leaving it steeply and levelling out, their fine twigs in flat
  // layered sprays; the densest shade of any of them.
  beech: {
    height: 30, width: 19.5, bark: 'beech', cards: 4700,
    trunk: { radius: 0.46, flare: 0.62, gnarl: 0.02, lean: 0.06, sway: 0.28, taper: 0.16 },
    bole: 0.36, trunkTop: 0.68,
    profile: [0.62, 0.9, 1, 0.98, 0.86, 0.64, 0.36],
    limbs: { count: [10, 13], angle: [60, 28], upturn: 0.2 },
    crown: { clumps: 148, size: [0.85, 1.6], inner: 0.22, flat: 0.64, tufts: 6, crook: 0.24, rise: 0.18, acute: 0.95, lift: 0.04 },
    leaves: { card: 'fagus', sprig: 'beech', size: 0.7, width: 0.94, fold: -0.24, normals: 0.68, roll: 0.45, variants: [0.3, 0.38, 0.24, 0.08] },
  },
  // A birch: a thin white stem, often leaning, that keeps its leader; a light
  // open crown of climbing limbs whose long twigs hang.
  birch: {
    height: 20, width: 9.9, bark: 'birch', cards: 2900,
    trunk: { radius: 0.17, flare: 0.28, gnarl: 0.06, lean: 0.16, sway: 0.4, taper: 0.32 },
    bole: 0.34, trunkTop: 1,
    profile: [0.5, 0.86, 1, 0.94, 0.78, 0.54, 0.24],
    limbs: { count: [20, 25], angle: [58, 30], upturn: 0.4 },
    crown: { clumps: 104, size: [0.5, 0.95], inner: 0.3, flat: 1.1, tufts: 5, crook: 0.34, rise: 0.22, acute: 1.1, lift: 0.04, hang: 0.62, fill: 1.7, along: 0.7 },
    leaves: { card: 'betula', sprig: 'birch', size: 0.56, width: 0.9, fold: -0.3, normals: 0.68, roll: 0.9, variants: [0.3, 0.36, 0.24, 0.1] },
  },
  // What every tree that sheds its leaves comes to in the snow: a birch to its last
  // twig, a few withered sprays still on it (`kept` of its leaves, tree-species.js).
  winter: {
    height: 17, width: 10.4, bark: 'birch', cards: 5200, thin: 'winter',
    trunk: { radius: 0.18, flare: 0.28, gnarl: 0.07, lean: 0.14, sway: 0.45, taper: 0.32 },
    bole: 0.24, trunkTop: 0.96,
    profile: [0.6, 0.92, 1, 0.94, 0.78, 0.54, 0.26],
    limbs: { count: [22, 28], angle: [60, 30], upturn: 0.42 },
    crown: { clumps: 210, size: [0.6, 1.15], inner: 0.3, flat: 1.1, tufts: 8, crook: 0.36, rise: 0.22, acute: 1.1, lift: 0.04, hang: 0.5, fill: 1.7, along: 0.7 },
    leaves: { card: 'betula', sprig: 'birch', size: 0.4, width: 0.9, fold: -0.3, normals: 0.5, roll: 0.9, kept: 0.016, variants: [0.3, 0.36, 0.24, 0.1] },
  },
  // Aspen: a slender white stem that keeps its leader, short limbs climbing
  // steeply, fine twigs that hang; a narrow crown high off the ground.
  aspen: {
    height: 23, width: 9.5, bark: 'birch', cards: 2900,
    trunk: { radius: 0.2, flare: 0.3, gnarl: 0.05, lean: 0.09, sway: 0.3, taper: 0.32 },
    bole: 0.46, trunkTop: 1,
    profile: [0.6, 0.92, 1, 0.92, 0.74, 0.5, 0.22],
    limbs: { count: [18, 22], angle: [66, 34], upturn: 0.4 },
    crown: { clumps: 96, size: [0.52, 1], inner: 0.28, flat: 0.95, tufts: 5, crook: 0.32, rise: 0.22, acute: 1.05, lift: 0.05, hang: 0.22, fill: 1.7, along: 0.7 },
    leaves: { card: 'aspen', sprig: 'aspen', size: 0.56, width: 0.92, fold: -0.3, normals: 0.68, roll: 0.9, variants: [0.35, 0.35, 0.22, 0.08] },
  },
  // A fir: one straight leader, whorls of branches that sag under their own
  // weight and lift at the ends, flat needled sprays, a narrow spire.
  pine: {
    height: 30, width: 12, bark: 'pine', cards: 3500,
    trunk: { radius: 0.36, flare: 0.4, gnarl: 0.012, lean: 0.02 },
    bole: 0.26, trunkTop: 1,
    profile: [1, 0.9, 0.76, 0.6, 0.44, 0.27, 0.08],
    limbs: { count: [100, 112], whorl: 5, angle: [102, 56], bare: 0.26, boughs: 2.4, upturn: 0.16, droop: 0.14, gnarl: 0.1 },
    shoots: [
      { every: 0.5, rest: 0.55, min: 0.4, max: 1.8, angle: [58, 44], plane: 1, flat: 0.2, bare: 0.1, upturn: 0.03, droop: 0.16, gnarl: 0.18 },
      { every: 0.3, rest: 0.6, min: 0.3, max: 0.8, angle: [52, 40], plane: 1, flat: 0.1, bare: 0.05, upturn: 0, droop: 0.25, gnarl: 0.2 },
    ],
    clump: { scale: 1.3, cut: 0.12 },
    leaves: { card: 'spruce', size: 0.8, width: 0.92, fold: 0.4, normals: 0.5, limbTips: 0.5, out: 0.7, variants: [0.35, 0.3, 0.25, 0.1] },
  },
  // A weeping willow: a short stout bole, limbs that rise and arch over, and
  // curtains of withes let down to just above the grass.
  willow: {
    height: 13.6, width: 9.8, bark: 'willow', cards: 2240, thin: 'withes',
    trunk: { radius: 0.46, flare: 0.65, gnarl: 0.07, lean: 0.1, sway: 0.38 },
    bole: 0.24, trunkTop: 0.42,
    profile: [0.8, 0.98, 1, 0.94, 0.82, 0.6, 0.32],
    limbs: { count: [6, 8], angle: [64, 26], upturn: 0.3 },
    crown: { clumps: 50, size: [0.65, 1.2], inner: 0.2, flat: 0.7, tufts: 5, crook: 0.5, rise: 0.3, acute: 0.8, lift: 0.32, hang: 0.9, fill: 0.8, along: 1.4, weep: { reach: 1.1, max: 7.5 } },
    leaves: { card: 'willow', sprig: 'willow', size: 1.0, width: 0.55, fold: 0.3, normals: 0.6, roll: 1.3, variants: [0.3, 0.35, 0.27, 0.08] },
  },
  // Brine flats. A buttressed trunk above the flood fringe carries a high
  // spreading filter crown. Narrow hanging filaments fringe its outer edge.
  veil: {
    height: 16.4, width: 10.8, bark: 'smooth', cards: 1520, thin: 'filaments',
    trunk: { radius: .54, flare: 1.8, gnarl: .06, lean: .13, sway: .22, taper: .28,
      roots: { height: 3.8, swell: .19, sharp: 2.4 } },
    bole: .58, trunkTop: .74,
    profile: [.6, .95, 1, .84, .5],
    limbs: { count: [8, 11], angle: [84, 44], upturn: .16 },
    crown: { clumps: 42, size: [.7, 1.3], inner: .14, flat: .5, tufts: 5, crook: .6, rise: .04, acute: .7, lift: .24, hang: .8, fill: .8, along: 1.5, weep: { reach: 2.4, max: 5.2 } },
    leaves: { card: 'willow', size: 1.32, width: .42, fold: .54, normals: .56, roll: .9, variants: [.42,.33,.2,.05] },
  },
  // Mineral uplands. A squat, many-armed candelabrum; stiff sprays face
  // upwards at the very ends of the branch forks, exposing the pale wood.
  chalice: {
    height: 9.2, width: 8.7, bark: 'ringed', cards: 760, thin: 'forks',
    trunk: { radius: .41, flare: .63, gnarl: .14, lean: .15, taper: .37 },
    bole: .34, trunkTop: .41,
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
    leaves: { card: 'kapok', size: .95, width: .68, fold: .83, roll: .36, variants: [.3,.46,.17,.07] },
  },
  // An alien palm: a slim ringed stem, a crown of long arching fronds, the
  // oldest hanging.
  frond: {
    height: 12, width: 7.5, bark: 'palm', cards: 150, thin: 'withes',
    trunk: { radius: 0.2, flare: 0.35, gnarl: 0.1, lean: 0.1 },
    bole: 0.975, trunkTop: 1,
    profile: [1],
    limbs: { count: [22, 25], angle: [128, 12], bare: 0, length: 4.2, upturn: 0.22, droop: 0.9, gnarl: 0.05 },
    shoots: [],
    leaves: { card: 'palm', size: 1.1, width: 1.3, fold: 0.42, cover: 0.97, normals: 0.4, roll: 0.25, variants: [0.35, 0.3, 0.25, 0.1] },
  },
  // the rainforest, the cold and the dry country, and stranger ones
  ...HABITS,
  // and what grows under all of them
  ...SHRUBS,
  // A hazel, the shrub under the trees: a sheaf of rods from the ground, open
  // at the foot, leaf on leaf above.
  bush: {
    shrub: true,
    height: 1.45, width: 3.5, bark: 'beech', cards: 880,
    trunk: { radius: 0.05, flare: 0.2, gnarl: 0.1, lean: 0 },
    bole: 0, trunkTop: 0.12,
    profile: [0.8, 1, 0.95, 0.8, 0.55],
    limbs: { count: [15, 19], angle: [58, 14], bare: 0.42, fork: { at: [0.3, 0.55], angle: 38 }, upturn: 0.25, droop: 0.42, gnarl: 0.8 },
    shoots: [
      { every: 0.16, rest: 0.5, min: 0.25, max: 0.9, angle: [52, 42], plane: 0.2, flat: 0.1, bare: 0.1, upturn: 0.35, droop: 0.15, gnarl: 0.7 },
      { every: 0.14, rest: 0.6, min: 0.2, max: 0.5, angle: [46, 40], plane: 0.2, flat: 0, bare: 0.05, upturn: 0.4, droop: 0.2, gnarl: 0.8 },
    ],
    clump: { scale: 0.7, cut: 0.12 },
    leaves: { card: 'hazel', sprig: 'hazel', size: 0.36, width: 0.94, fold: 0.5, normals: 0.62, roll: 0.9, deep: 0.7, open: 0.42, lift: 0.6, variants: [0.32, 0.4, 0.24, 0.04] },
  },
};

// A wood has three storeys. `tall` is the species as written. `mid` is a
// pole-stage tree drawn up in the shade: a small crown carried high on a thin
// stem. `young` is a sapling: a leader with a few climbing branches.
export const STAGES = {
  tall: { height: 1, width: 1, radius: 1, bole: 0, limbs: 1, steeper: 1, cards: 1, leader: 0, leaf: 1 },
  mid: { height: 0.64, width: 0.74, radius: 0.5, bole: 0.06, limbs: 0.8, steeper: 0.9, cards: 0.5, leader: 0.3, leaf: 0.84, clumps: { n: 0.56, wide: 0.87, top: 0.6 } },
  young: { height: 0.33, width: 0.42, radius: 0.2, bole: -0.12, limbs: 0.62, steeper: 0.78, cards: 0.2, leader: 1, leaf: 0.7, clumps: { n: 0.32, wide: 0.94, top: 0.8 } },
};

// (half grown and never drawn up by neighbours: broader, and in leaf from low down)
const HALF_OPEN = { ...STAGES.mid, height: 0.6, width: 0.7, bole: 0, limbs: 0.95, steeper: 1 };

function complete(habit) {
  const h = structuredClone(habit);
  h.limbs = { ...BEND, bare: 0.3, whorl: 0, ...h.limbs };
  h.shoots = (h.shoots || []).map((s) => ({ ...BEND, bare: 0.1, plane: 0.5, flat: 0, min: 0.25, max: 3, ...s }));
  h.leaves = { ...DEFAULT_LEAVES, ...h.leaves };
  h.clump = h.clump || { scale: 1, cut: 0 };
  return h;
}

// The habit of a species at a stage of its life; `variant` is which of the individuals
// a world grows of it (./fate.js): some have stood in the open.
export function speciesByName(name, stage = 'tall', variant = undefined) {
  const alone = stage !== 'young' && grownOpen(variant), h = complete(individualOf(openGrown(name, SPECIES[name], alone, variant >= 5), variant));
  const s = (stage === 'mid' && alone ? HALF_OPEN : STAGES[stage]) || STAGES.tall;
  h.name = name; h.stage = stage;
  if (s === STAGES.tall || h.shrub) return h;
  const palm = !h.shoots.length && !h.crown;
  h.height *= s.height;
  h.trunk.radius *= palm ? Math.sqrt(s.radius) : s.radius;
  h.trunk.flare *= 0.5 + 0.5 * s.radius;
  // (nor are its buttresses those of a grown one)
  if (h.trunk.roots?.thick) { h.trunk.roots.height *= 0.25 + 0.75 * s.radius; h.trunk.roots.thick *= 0.4 + 0.6 * s.radius; }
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
  h.bole = Math.min(0.7, Math.max(alone ? 0.07 : 0.12, h.bole + s.bole));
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
  if (h.crown) {
    // fewer and smaller clumps, until a sapling is one loose mass of leaves on a leader
    h.crown.clumps *= s.clumps.n;
    if (!h.crown.weep) h.width *= s.clumps.wide;
    h.crown.top = (h.crown.top ?? 0) + s.clumps.top;
    h.crown.size = h.crown.size.map((r) => r * s.leaf * (0.7 + 0.3 * s.leaf));
    if (h.crown.weep) h.crown.weep = { reach: h.crown.weep.reach * (0.4 + 0.6 * s.height), max: h.crown.weep.max * (0.3 + 0.7 * s.height) };
    if (h.crown.tuft?.first) {
      // its arms are as long as it is tall; and a young one is one tuft on one stem, with nothing to save on it
      h.crown.tuft.run[0] *= s.height;
      if (stage === 'young') h.thin = 'fronds';
    }
    if (h.crown.umbrella) {
      // half grown it has divided half as often, and is rounder for that
      h.crown.umbrella.tips = Math.round(h.crown.umbrella.tips * s.cards); h.crown.umbrella.rim = Math.max(h.crown.umbrella.rim, Math.min(0.4, h.crown.umbrella.rim * 1.6)); if (h.crown.umbrella.wood) h.crown.umbrella.wood *= s.radius;
      if (stage === 'young') h.thin = h.crown.umbrella.along ? 'bottle' : 'rosette';
    }
    return h;
  }
  if (h.limbs.fork) h.limbs.fork.chance = (h.limbs.fork.chance ?? 1) * (1 - 0.6 * s.leader);
  // a small tree has no room for the order of boughs between limb and spray
  if (h.shoots.length > 2 && s.height < 0.5) h.shoots.shift();
  for (const sh of h.shoots) {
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
