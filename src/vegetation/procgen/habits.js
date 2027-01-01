// More kinds of tree, written as those of ./species.js are (what the fields mean
// is said there) and merged into them. Only numbers: nothing is imported here.
//
// Each is meant to be told from the others at a glance out of the air, by its
// outline and by what shows between its leaves, not by its colour alone.
// `leaves.wants` names the sprig it should wear once there is one; until then
// `card` is the nearest there is.
// (what the stages of ./species.js scale in a crown made of clumps, for those that are not)
const NO_CLUMPS = { clumps: 1, size: [1, 1], flat: 1 };
// What grows on the trees of a rainforest (./trunk-dress.js). `tone` is how much of its
// bark's brightness a bole keeps, `pale` those that stay light, by the number of the
// individual, `climbed` those a climber has got up (one in three; numbers, or a stage),
// `leafy` its leaves to a metre of vine, `moss` how high the moss goes, in metres, `lichen`,
// `ropes`, their `garland` of leaves, `ferns` and `beards` how many there are, of a grown tree.
// `hue` is that of its bark beside what the scan has of its own.
const BROWN = [1.03, 0.99, 0.94];
const DAMP = { lichen: 0.55, moss: 5, leafy: 5.5, garland: 5, ropes: null, ferns: [3, 6] };

export const HABITS = {
  // ---- the rainforest: what stands over its canopy ----
  // A kapok: a pale column on buttresses as tall as a house, and at its top five to
  // eight limbs as thick as trees that go out level, each to a flat cloud of its own.
  kapok: {
    height: 35, width: 25.5, bark: 'kapok', cards: 3800, dead: 1, thin: 'heads',
    trunk: { radius: 0.82, flare: 2.5, gnarl: 0.012, lean: 0.015, taper: 0.1, roots: { height: 7.2, swell: 0.07, thick: 0.17, bend: 2.1 } },
    dress: { ...DAMP, lichen: 0.95, tone: [0.64, 0.84], pale: { 0: 1.12 }, climbed: [1], ropes: [3, 5], ferns: [5, 8] },
    bole: 0.68, trunkTop: 0.84,
    profile: [1],
    limbs: { count: [6, 8], angle: [82, 34], upturn: 0.1 },
    crown: {
      heads: { count: [9, 13], size: [0.13, 0.42], rare: 1.3, flat: 0.4, gap: 1, drop: 7.5, stagger: 2.8, under: 0.1, loose: 0.2, ragged: 0.8 },
      clad: [1, 2.6],
      clumps: 92, size: [0.7, 2.3], flat: 0.55, tufts: 6, crook: 0.62, rise: 0.05, acute: 0.7, lift: 0.1, along: 2.6, fill: 1.2,
    },
    leaves: { card: 'kapok', sprig: 'kapok', size: 0.99, width: 0.96, fold: -0.3, normals: 0.78, roll: 0.36, variants: [0.3, 0.4, 0.24, 0.06] },
  },
  // A dipterocarp: a mast without a branch to two thirds of its height, and on it a
  // small crown broken into round heads that climb over each other.
  hopea: {
    height: 38, width: 16, bark: 'furrows', cards: 3600, dead: 2, thin: 'heads',
    trunk: { radius: 0.56, flare: 1.9, gnarl: 0.012, lean: 0.02, sway: 0.1, taper: 0.12, roots: { height: 4.6, swell: 0.09, thick: 0.14, bend: 1.5 } },
    dress: { ...DAMP, hue: BROWN, tone: [0.76, 1], climbed: [2], ropes: [2, 4] },
    bole: 0.66, trunkTop: 0.86,
    profile: [1],
    limbs: { count: [7, 9], angle: [58, 18], upturn: 0.3 },
    crown: {
      heads: { count: [15, 22], size: [0.14, 0.4], rare: 1.3, flat: 0.72, gap: 0.3, nest: 1.1, drop: 12.5, stagger: 2.6, under: 0.35, loose: 0.1, ragged: 0.8 },
      clad: [1, 2],
      clumps: 104, size: [0.55, 1.7], flat: 0.8, tufts: 6, crook: 0.34, rise: 0.2, acute: 0.85, lift: 0.04, along: 3, fill: 1.4,
    },
    leaves: { card: 'beech', wants: 'hopea', sprig: 'dipterocarp', size: 0.78, width: 0.94, fold: -0.3, normals: 0.7, roll: 0.5, deep: 0.3, variants: [0.42, 0.34, 0.18, 0.06] },
  },

  // ---- its canopy ----
  // The fig that makes most of it: a smooth fluted bole, limbs leaving it high, and a
  // deep round crown of big dark leaves so dense that little light comes through.
  fig: {
    height: 22, width: 17.6, bark: 'fig', cards: 3700,
    trunk: { radius: 0.5, flare: 1.4, gnarl: 0.04, lean: 0.09, sway: 0.4, taper: 0.2, roots: { height: 3.6, swell: 0.12, thick: 0.19, bend: 1.9 } },
    dress: { ...DAMP, lichen: 0.95, tone: [0.7, 0.92], climbed: [1], ropes: [3, 5], ferns: [4, 8] },
    bole: 0.4, trunkTop: 0.6,
    profile: [0.72, 0.96, 1, 0.97, 0.88, 0.7, 0.42],
    limbs: { count: [7, 9], angle: [68, 28], upturn: 0.2 },
    crown: { clumps: 112, size: [0.7, 2.9], rare: 1.8, inner: 0.24, flat: 0.8, tufts: 6, crook: 0.42, rise: 0.14, acute: 0.8, lift: 0.02, along: 1.2, shoots: [[1, 3], 0.4] },
    leaves: { card: 'fig', sprig: 'fig', size: 0.98, width: 0.96, fold: -0.32, normals: 0.64, roll: 0.6, deep: 0.34, variants: [0.4, 0.34, 0.2, 0.06] },
  },
  // Storeys of level limbs with the leaves laid out on them like feathers (a
  // terminalia, an albizia): a star from overhead, a pagoda from the side.
  tier: {
    height: 26, width: 19.5, bark: 'cracks', cards: 3700, dead: 3, thin: 'heads',
    trunk: { radius: 0.38, flare: 1.8, gnarl: 0.03, lean: 0.07, sway: 0.24, taper: 0.2, roots: { height: 3.6, swell: 0.1, thick: 0.11, bend: 1.5 } },
    dress: { ...DAMP, tone: [0.86, 1.1], climbed: [0] },
    bole: 0.42, trunkTop: 0.96,
    profile: [0.66, 0.96, 1, 0.9, 0.74, 0.56],
    limbs: { count: [20, 26], angle: [66, 30], upturn: 0.2, droop: 0.05 },
    crown: { form: 'tiers', tiers: { count: [4, 8], limbs: [3, 6], bare: 0.2, every: 0.95, wide: 0.32, lift: 0.34, arch: [0.42, 0.62], uneven: 0.6, between: 1.6 }, crook: 0.55, fill: 0.7, ...NO_CLUMPS },
    leaves: { card: 'ash', wants: 'terminalia', sprig: 'terminalia', size: 0.98, width: 0.94, fold: 0.2, normals: 0.3, roll: 0.5, deep: 0.3, variants: [0.24, 0.36, 0.3, 0.1] },
  },
  // Great ragged billows, one of them twice the others, with clefts between them
  // that go down to the fork, and leaves on the limbs on the way out (a mango, many a laurel).
  lobed: {
    height: 28, width: 19, bark: 'scales', cards: 3700, dead: 2, thin: 'heads',
    trunk: { radius: 0.5, flare: 1.15, gnarl: 0.04, lean: 0.08, sway: 0.3, taper: 0.2, roots: { height: 2.9, swell: 0.14, thick: 0.22, bend: 1.5 } },
    dress: { ...DAMP, hue: BROWN, tone: [0.72, 0.98], pale: { 2: 1.4 }, climbed: [0, 'mid'], ropes: [2, 5] },
    bole: 0.27, trunkTop: 0.52,
    profile: [1],
    limbs: { count: [3, 5], angle: [62, 16], upturn: 0.3 },
    crown: {
      heads: { count: [7, 10], size: [0.17, 0.52], rare: 1.2, flat: 0.78, gap: 0.3, nest: 0.9, aside: 0.35, drop: 11.5, stagger: 3.6, under: 0.6, loose: 0.12, ragged: 0.9, arms: [4, 6] },
      clad: [1.5, 3.5], shoots: [[1, 4], 0.35],
      clumps: 128, size: [0.55, 1.9], flat: 0.8, tufts: 6, crook: 0.4, rise: 0.2, acute: 0.8, lift: 0, along: 2.4, fill: 1.5,
    },
    leaves: { card: 'fig', wants: 'laurel', sprig: 'laurel', size: 0.68, width: 0.96, fold: -0.32, normals: 0.8, roll: 0.42, deep: 0.36, variants: [0.34, 0.36, 0.22, 0.08] },
  },

  // ---- under it, and in its gaps ----
  // Its palm: a slim post up to the canopy and a star of long fronds on it, the one
  // crown in all of that which nobody takes for another. Half of them never get there.
  palm: {
    height: 22, width: 11, bark: 'palm', cards: 190, thin: 'fronds',
    trunk: { radius: 0.23, flare: 0.5, gnarl: 0.05, lean: 0.09 },
    bole: 0.975, trunkTop: 1,
    profile: [1],
    limbs: { count: [23, 28], angle: [124, 12], bare: 0, length: 6.6, upturn: 0.2, droop: 0.66, gnarl: 0.04 },
    shoots: [],
    leaves: { card: 'palm', sprig: 'palm', size: 1.45, width: 1.2, fold: 0.42, cover: 0.97, normals: 0.4, roll: 0.22, variants: [0.4, 0.32, 0.22, 0.06] },
  },
  // A tree fern: a green star on a dark fibrous post.
  treefern: {
    height: 3.8, width: 5.4, bark: 'palm', cards: 240, thin: 'fronds',
    trunk: { radius: 0.12, flare: 0.5, gnarl: 0.05, lean: 0.1 },
    bole: 0.97, trunkTop: 1,
    profile: [1],
    limbs: { count: [28, 34], angle: [108, 26], bare: 0, length: 3.1, upturn: 0.3, droop: 0.72, gnarl: 0.04 },
    shoots: [],
    leaves: { card: 'palm', wants: 'treefern', sprig: 'treefern', size: 0.74, width: 1.5, fold: 0.24, cover: 1.08, normals: 0.35, roll: 0.14, variants: [0.24, 0.36, 0.3, 0.1] },
  },
  // A clump of bamboo: a sheaf of plumes falling outwards.
  bamboo: {
    height: 15, width: 8.5, bark: 'ringed', cards: 2100, thin: 'withes', dead: 0,
    trunk: { radius: 0.34, flare: 0.3, gnarl: 0, lean: 0, taper: 0.1, roots: { height: 0.5, swell: 0.1, sharp: 1 } },
    bole: 0.03, trunkTop: 0.05,
    profile: [1],
    limbs: { count: [24, 32], angle: [10, 10] },
    crown: { form: 'canes', canes: { count: [30, 38], lean: [1, 8], arch: [30, 92], bare: 0.33, hang: 0.5 }, ...NO_CLUMPS },
    leaves: { card: 'willow', wants: 'bamboo', sprig: 'bamboo', size: 1.25, width: 0.95, fold: 0.3, normals: 0.45, roll: 0.5, deep: 0.34, variants: [0.2, 0.34, 0.32, 0.14] },
  },

  // ---- the cold country ----
  // A spruce: one leader, and on it branches that sink under their own weight and
  // turn up at the end, their side shoots hanging from them like washing. No two of
  // a year are of a length; under the crown the dead ones stay on for decades.
  spruce: {
    height: 30, width: 10.4, bark: 'pine', cards: 3500, thin: 'spire',
    trunk: { radius: 0.36, flare: 0.8, gnarl: 0.012, lean: 0.02, sway: 0.03, taper: 0.2 },
    bole: 0.17, trunkTop: 0.98,
    profile: [0.78, 0.98, 1, 0.9, 0.76, 0.6, 0.43, 0.26, 0.1],
    limbs: { count: [90, 110], angle: [100, 42], upturn: 0 },
    crown: {
      form: 'spire', crook: 0.2, fill: 1.3, ...NO_CLUMPS,
      spire: { every: 0.86, per: [4, 6], sag: 18, tip: [84, 40], uneven: 0.5, bare: 0.09, side: { every: 0.42, wide: 0.52, angle: 54 }, flat: 1, hang: 0.8, dead: [10, 22] },
    },
    leaves: { card: 'spruce', size: 0.8, width: 0.82, fold: 0.34, normals: 0.5, roll: 0.5, deep: 0.16, variants: [0.32, 0.42, 0.22, 0.04] },
  },
  // A larch: the same build in a lighter hand. Its branches come out level and lift at
  // the ends, its twigs hang from them in threads, and one sees through it.
  larch: {
    height: 28, width: 10, bark: 'pine', cards: 2700, thin: 'spire',
    trunk: { radius: 0.32, flare: 0.6, gnarl: 0.016, lean: 0.03, sway: 0.08, taper: 0.2 },
    bole: 0.2, trunkTop: 0.98,
    profile: [0.8, 1, 0.98, 0.88, 0.74, 0.58, 0.4, 0.24, 0.1],
    limbs: { count: [70, 90], angle: [94, 52], upturn: 0 },
    crown: {
      form: 'spire', crook: 0.34, fill: 0, ...NO_CLUMPS,
      spire: { every: 0.92, per: [3, 5], sag: 10, tip: [66, 36], uneven: 0.6, bare: 0.2, side: { every: 0.55, wide: 0.42, angle: 60 }, flat: 0.7, hang: 1.1, dead: [6, 14] },
    },
    leaves: { card: 'spruce', wants: 'larch', size: 0.66, width: 0.62, fold: 0.3, normals: 0.5, roll: 0.5, deep: 0.3, variants: [0.24, 0.4, 0.28, 0.08] },
  },
  // A Scots pine: a bare bole that turns orange half way up, crooked limbs from the top
  // of it, and on them a few flat clouds of needles with sky between.
  scots: {
    height: 24, width: 11.5, bark: 'pine', cards: 3300, dead: 7, thin: 'heads',
    trunk: { radius: 0.32, flare: 0.5, gnarl: 0.03, lean: 0.07, sway: 0.24, taper: 0.2, upper: { from: 0.24, to: 0.5, tone: [1.66, 1.12, 0.6] } },
    bole: 0.5, trunkTop: 0.85,
    profile: [1],
    limbs: { count: [6, 9], angle: [88, 34], upturn: 0.12 },
    crown: {
      heads: { count: [10, 14], size: [0.22, 0.46], rare: 1.1, flat: 0.5, gap: 0.2, nest: 1.35, drop: 6.6, stagger: 2.9, roof: 0.3, under: 0.16, loose: 0.02 },
      clumps: 100, size: [0.4, 1.2], flat: 0.7, tufts: 5, crook: 0.7, rise: 0.1, acute: 0.6, lift: 0, along: 3, fill: 0.9,
    },
    leaves: { card: 'spruce', wants: 'pine', size: 0.64, width: 0.96, fold: -0.3, normals: 0.74, roll: 0.6, deep: 0.26, dome: 2.6, variants: [0.34, 0.4, 0.2, 0.06] },
  },

  // ---- dry country, and warm coasts ----
  // An umbrella thorn: arms fanning out from low down, and on them one thin level sheet
  // of leaves, broken here and there, twice as wide as the tree is high.
  acacia: {
    height: 9, width: 14.5, bark: 'oak', cards: 3300, dead: 1, thin: 'sheet',
    trunk: { radius: 0.3, flare: 0.5, gnarl: 0.08, lean: 0.16, sway: 0.4, taper: 0.2 },
    bole: 0.2, trunkTop: 0.36,
    profile: [1],
    limbs: { count: [4, 5], angle: [58, 24], upturn: 0.05 },
    crown: {
      heads: { count: [10, 13], size: [0.22, 0.4], rare: 1.1, flat: 0.2, gap: 0, nest: 1.1, aside: 0.3, drop: 0.9, stagger: 0.55, under: 0, loose: 0.05, arms: [3, 5] },
      clumps: 118, size: [0.35, 0.95], flat: 0.5, tufts: 6, crook: 0.6, rise: 0.02, acute: 0.6, lift: 0, along: 99, fill: 0.5,
    },
    leaves: { card: 'ash', wants: 'acacia', sprig: 'acacia', size: 0.5, width: 0.95, fold: 0.2, normals: 0.5, roll: 0.5, deep: 0.3, dome: 3.4, variants: [0.3, 0.38, 0.24, 0.08] },
  },
  // A holm oak: several short boles in the dark under a dense round crown that comes
  // down to the grass, wider than it is high.
  holm: {
    height: 7.6, width: 9.8, bark: 'oak', cards: 3900, dead: 1,
    trunk: { radius: 0.3, flare: 0.6, gnarl: 0.07, lean: 0.1, sway: 0.4, taper: 0.2 },
    bole: 0.06, trunkTop: 0.34,
    profile: [0.9, 1, 1, 0.97, 0.9, 0.78, 0.6],
    limbs: { count: [5, 7], angle: [62, 22], upturn: 0.25 },
    crown: { clumps: 150, size: [0.4, 1.05], rare: 1.3, inner: 0.16, flat: 0.86, tufts: 5, crook: 0.5, rise: 0.14, acute: 0.8, lift: -0.02 },
    leaves: { card: 'oak', wants: 'holm', sprig: 'holm', size: 0.46, width: 0.94, fold: -0.32, normals: 0.72, roll: 0.6, deep: 0.2, variants: [0.42, 0.36, 0.18, 0.04] },
  },
  // A cypress: every branch swept up against the bole, a flame of near black green.
  cypress: {
    height: 16, width: 2.9, bark: 'fir', cards: 2500, thin: 'column',
    trunk: { radius: 0.2, flare: 0.5, gnarl: 0.01, lean: 0.02, sway: 0.03, taper: 0.2 },
    bole: 0.03, trunkTop: 0.98,
    profile: [0.8, 0.96, 1, 0.97, 0.9, 0.78, 0.6, 0.36, 0.06],
    limbs: { count: [90, 110], angle: [34, 14], upturn: 0 },
    crown: {
      form: 'spire', crook: 0.12, fill: 0.2, ...NO_CLUMPS,
      spire: { every: 0.46, per: [4, 6], sag: -10, tip: [5, 3], uneven: 0.34, bare: 0.04, side: { every: 0.36, wide: 0.2, angle: 26 }, flat: 0, hang: -0.5, dead: [0, 0] },
    },
    leaves: { card: 'spruce', wants: 'cypress', size: 0.52, width: 0.74, fold: 0.3, normals: 0.72, roll: 0.5, deep: 0.3, variants: [0.42, 0.4, 0.16, 0.02] },
  },
  // A stone pine: a tall bare bole, limbs fanning up from its top like the ribs of an
  // umbrella, and one thick closed roof on them.
  stonepine: {
    height: 17, width: 14.5, bark: 'pine', cards: 3450, dead: 2, thin: 'sheet',
    trunk: { radius: 0.36, flare: 0.5, gnarl: 0.03, lean: 0.1, sway: 0.26, taper: 0.16, upper: { from: 0.2, to: 0.55, tone: [1.7, 1.12, 0.84] } },
    bole: 0.52, trunkTop: 0.64,
    profile: [1],
    limbs: { count: [5, 7], angle: [58, 26], upturn: 0.2 },
    crown: {
      heads: { count: [14, 17], size: [0.26, 0.38], rare: 1.2, flat: 0.6, gap: -0.9, nest: 0.2, drop: 2.6, stagger: 0.35, under: 0, loose: 0.03, arms: [5, 7] },
      clumps: 128, size: [0.45, 1.2], flat: 0.74, tufts: 5, crook: 0.36, rise: 0.1, acute: 0.8, lift: 0, along: 99, fill: 0.8,
    },
    leaves: { card: 'spruce', wants: 'pine', size: 0.7, width: 0.98, fold: -0.3, normals: 0.76, roll: 0.5, deep: 0.2, dome: 3.2, variants: [0.3, 0.42, 0.24, 0.04] },
  },

  // ---- more of the temperate woods ----
  // A lime: a great close egg of a crown, pointed at the top and full to low down.
  lime: {
    height: 26, width: 15, bark: 'ash', cards: 4800,
    trunk: { radius: 0.44, flare: 0.7, gnarl: 0.02, lean: 0.04, sway: 0.14, taper: 0.2 },
    bole: 0.13, trunkTop: 0.93,
    profile: [0.82, 0.98, 1, 0.98, 0.92, 0.81, 0.65, 0.45, 0.2],
    limbs: { count: [18, 23], angle: [72, 20], upturn: 0.25 },
    crown: { clumps: 150, size: [0.8, 2.1], rare: 1.3, inner: 0.24, flat: 0.95, tufts: 6, crook: 0.24, rise: 0.2, acute: 0.95, lift: -0.02 },
    leaves: { card: 'aspen', wants: 'lime', sprig: 'lime', size: 0.74, width: 0.95, fold: -0.3, normals: 0.7, roll: 0.5, deep: 0.22, variants: [0.32, 0.38, 0.22, 0.08] },
  },
  // A Lombardy poplar: a column twice the height of a house, all its branches climbing
  // beside the bole, ragged where some have died back.
  poplar: {
    height: 30, width: 5, bark: 'ash', cards: 3500, thin: 'column',
    trunk: { radius: 0.38, flare: 0.9, gnarl: 0.02, lean: 0.03, sway: 0.08, taper: 0.24 },
    bole: 0.035, trunkTop: 0.98,
    profile: [0.6, 0.86, 1, 1, 0.98, 0.92, 0.8, 0.56, 0.16],
    limbs: { count: [90, 110], angle: [30, 16], upturn: 0 },
    crown: {
      form: 'spire', crook: 0.16, fill: 0.3, ...NO_CLUMPS,
      spire: { every: 0.86, per: [3, 5], sag: -10, tip: [7, 4], uneven: 0.5, bare: 0.1, side: { every: 0.5, wide: 0.24, angle: 34 }, flat: 0, hang: -0.25, dead: [1, 4] },
    },
    leaves: { card: 'aspen', wants: 'poplar', sprig: 'aspen', size: 0.6, width: 0.92, fold: -0.28, normals: 0.62, roll: 0.7, deep: 0.26, variants: [0.32, 0.38, 0.22, 0.08] },
  },

  // ---- shallow water ----
  // What stands in a swamp: a short thick bole held up out of the flood by a few great legs
  // that arch into the water, bare crooked arms fanning out of it, and on them one flat dark
  // roof or two. No two stand alike: perched upright; leaning far out with a hoop let down
  // before it; parted low into two or three boles; broad and low, with an arm all but in the water.
  stilt: {
    height: 12.5, width: 14.5, bark: 'willow', cards: 4600, dead: 4, thin: 'heads',
    dress: { hue: [1.02, 0.95, 0.80], tone: [0.42, 0.60], lichen: 0.5, moss: 2.6, ropes: null, ferns: [2, 5], fern: [0.62, 0.58], beards: [9, 14] },
    trunk: {
      radius: 0.46, flare: 0.3, gnarl: 0.07, lean: 0.12, sway: 0.3, taper: 0, roots: { height: 1.5, swell: 0.25, sharp: 1.2 },
      props: {
        perch: 0.55, legs: { count: [4, 5], girth: [0.42, 0.68], from: [1.2, 2.3], reach: [1.5, 2.9], lift: 0.16, toes: [0, 2] },
        thin: { count: [8, 12], radius: [0.03, 0.085], from: [1.1, 3.1], reach: [1.5, 3.9], lift: 0.2, toes: [0, 1] }, drops: [2, 5],
      },
    },
    bole: 0.34, trunkTop: 0.46,
    profile: [1],
    limbs: { count: [4, 6], angle: [66, 28], upturn: 0.16 },
    crown: {
      heads: { count: [10, 13], size: [0.2, 0.42], rare: 1.2, flat: 0.34, gap: 0.2, nest: 1.1, aside: 0.2, drop: 3.0, stagger: 1.1, under: 0.04, loose: 0.06, arms: [4, 6] },
      clumps: 112, size: [0.4, 1.15], flat: 0.56, tufts: 6, crook: 0.66, rise: 0.06, acute: 0.65, lift: 0, along: 4, fill: 0.9, supple: 40,
    },
    leaves: { card: 'hopea', sprig: 'hopea', size: 0.46, width: 0.96, fold: 0.3, normals: 0.72, roll: 0.5, deep: 0.26, dome: 2.4, variants: [0.42, 0.34, 0.18, 0.06] },
    individuals: [
      {},
      { height: 10.5, trunk: { lean: 0.42, sway: 0.55, props: { hoops: { count: [1, 2], girth: [0.36, 0.52], from: [3.2, 4.2], reach: [4.6, 6.6], lift: 0.2 } } } },
      { height: 13.5, bole: 0.2, trunkTop: 0.3, trunk: { radius: 0.56, props: { legs: { count: [3, 4], girth: [0.62, 0.8], from: [1.0, 1.7], reach: [1.7, 3.1] } } }, limbs: { count: [2, 3], angle: [38, 22] }, crown: { heads: { arms: [2, 3], drop: 3.8 } } },
      { height: 9.5, width: 16.5, bole: 0.24, trunkTop: 0.36, limbs: { angle: [84, 34] }, crown: { heads: { count: [12, 15], drop: 3.6, stagger: 1.5 } } },
    ],
  },

  // ---- stranger worlds ----
  // Brine flats. It stands in the flood on a fluted foot; its limbs are crooked and
  // bare, and long rags of it hang down under each cloud of leaves, a third of them
  // dry, here to the ground and there not at all.
  veil: {
    height: 17, width: 14.5, bark: 'oak', cards: 2300, dead: 5, thin: 'filaments',
    trunk: { radius: 0.5, flare: 1.7, gnarl: 0.1, lean: 0.16, sway: 0.42, taper: 0.4, roots: { height: 3.4, swell: 0.2, sharp: 2.3 } },
    bole: 0.36, trunkTop: 0.7,
    profile: [1],
    limbs: { count: [6, 8], angle: [82, 34], upturn: 0.14 },
    crown: {
      heads: { count: [8, 11], size: [0.18, 0.4], rare: 1, flat: 0.55, gap: 0.5, nest: 1.3, drop: 5.4, stagger: 2.6, under: 0.2, loose: 0.1, arms: [4, 6] },
      clumps: 74, size: [0.5, 1.2], flat: 0.6, tufts: 5, crook: 0.9, rise: 0.06, acute: 0.6, lift: 0.1, hang: 0.8, along: 3, fill: 0.15,
      weep: { reach: 1.6, max: 6.2, uneven: 0.86, dry: 0.3 },
    },
    leaves: { card: 'willow', sprig: 'willow', size: 1.04, width: 0.5, fold: 0.5, normals: 0.6, roll: 1.1, deep: 0.2, variants: [0.36, 0.34, 0.24, 0.06] },
  },
  // Mineral uplands. It divides every few years and never drops an arm: thick bare
  // wood fanning up to a broken dome of stiff tufts, the dead leaves hanging under each.
  chalice: {
    height: 9.5, width: 11, bark: 'pine', cards: 2500, thin: 'tufts',
    trunk: { radius: 0.42, flare: 0.8, gnarl: 0.07, lean: 0.12, sway: 0.2, taper: 0.34 },
    bole: 0.3, trunkTop: 0.4,
    profile: [1],
    limbs: { count: [3, 5], angle: [44, 30], upturn: 0.3 },
    crown: {
      form: 'tufts', ...NO_CLUMPS,
      tuft: { stems: [1, 1], first: [3, 5], forks: [4, 4], angle: [52, 36], run: [2.3, 0.74], rise: 0.3, taper: 0.77, leaves: [14, 34], lean: [6, 104], depth: 0.34, arch: 0, skirt: 0.32, hang: 0.9 },
    },
    leaves: { card: 'palm', wants: 'dracaena', size: 0.74, width: 0.5, fold: 0.5, normals: 0.62, roll: 0.35, deep: 0.24, dome: 0.6, variants: [0.34, 0.36, 0.22, 0.08] },
  },
  // Screw pines on the shore: three to six crooked stems from one foot, each of its own
  // height, with a head of arching fronds over a thick brown skirt.
  frond: {
    height: 10.5, width: 9, bark: 'palm', cards: 500, thin: 'fronds',
    trunk: { radius: 0.2, flare: 0.8, gnarl: 0.12, lean: 0.24, sway: 0.4, taper: 0.4 },
    bole: 0.82, trunkTop: 1,
    profile: [1],
    limbs: { count: [3, 5], angle: [44, 30], upturn: 0.3 },
    crown: {
      form: 'tufts', ...NO_CLUMPS,
      tuft: { stems: [3, 6], splay: 24, forks: [0, 0], angle: [40, 30], run: [2, 0.8], rise: 0.4, taper: 0.8, leaves: [18, 28], lean: [16, 112], depth: 0.7, arch: 0.6, joints: 3, skirt: 0.5, hang: 1.8 },
    },
    leaves: { card: 'palm', size: 2.9, width: 1.05, fold: -0.62, normals: 0.4, roll: 0.42, deep: 0.3, variants: [0.35, 0.3, 0.25, 0.1] },
  },

  // Dry uplands, one by one or in open stands: a dragon tree. Pale stout wood that has
  // forked and forked again up to one low dome, closed above and bare to its ribs below.
  dragon: {
    height: 9.4, width: 12.2, bark: 'hide', cards: 2800, thin: 'umbrella',
    trunk: { radius: 0.56, flare: 0.2, gnarl: 0.05, lean: 0.1, sway: 0.16, taper: 0.3, roots: { reach: 0 } },
    bole: 0.37, trunkTop: 0.44,
    profile: [1],
    limbs: { count: [3, 5], angle: [44, 30], upturn: 0.3 },
    crown: {
      form: 'umbrella', ...NO_CLUMPS,
      umbrella: { tips: 390, arms: [2, 3], rim: 0.22, round: 2.2, uneven: 0.24, even: 0.54, out: 0.88, knots: 0.2, twig: 0.025, leaves: [6, 10], lean: [10, 90], depth: 0.1, low: 0.42, patch: 15 },
    },
    leaves: { card: 'dracaena', sprig: 'dracaena', size: 0.74, width: 0.96, fold: 0.34, normals: 0.6, roll: 0.5, deep: 0.2, dome: 0.8, variants: [0.34, 0.36, 0.22, 0.08] },
  },

  // Dry plains: a bottle of a tree. All it is goes into the bole, a smooth grey tower as thick
  // as a room, and out of its shoulders come a few short arms with a handful of leaves each.
  bottle: {
    height: 17, width: 11.5, bark: 'skin', cards: 1150, thin: 'bottle',
    trunk: { radius: 1.55, flare: 0.1, gnarl: 0.02, lean: 0.04, sway: 0.08, taper: 0.2, lumps: 0.38, roots: { reach: 0 } },
    bole: 0.8, trunkTop: 0.82,
    profile: [1],
    limbs: { count: [3, 5], angle: [44, 30], upturn: 0.3 },
    crown: {
      form: 'umbrella', ...NO_CLUMPS,
      umbrella: { tips: 150, arms: [7, 10], wood: 0.8, along: [0.86, 0.965], girth: [1.12, 1, 0.98, 1, 1, 0.97, 0.93, 0.86, 0.66], rim: 0.08, round: 2, uneven: 0.75, even: 0.42, out: 0.66, knots: 0.12, twig: 0.024, leaves: [5, 9], lean: [16, 96], depth: 0.3, low: 0.8, patch: 9 },
    },
    leaves: { card: 'kapok', sprig: 'kapok', size: 0.8, width: 0.96, fold: -0.3, normals: 0.62, roll: 0.7, deep: 0.3, dome: 0.5, variants: [0.34, 0.36, 0.22, 0.08] },
    // (no two are of one shape: a column, a bottle with a neck, a squat old barrel, a skittle)
    individuals: [
      {},
      { height: 14, trunk: { radius: 1.45 }, crown: { umbrella: { girth: [0.98, 1.06, 1.24, 1.3, 1.16, 0.88, 0.64, 0.52, 0.42] } } },
      { height: 19.5, trunk: { radius: 1.3 }, crown: { umbrella: { girth: [1.24, 1.04, 0.96, 0.95, 0.98, 0.97, 0.9, 0.8, 0.56] } } },
      { height: 12.5, width: 13, bole: 0.7, trunk: { radius: 1.62 }, crown: { umbrella: { arms: [8, 11], wood: 0.84, along: [0.74, 0.93], girth: [1.04, 1.04, 1.08, 1.12, 1.1, 1.03, 0.94, 0.84, 0.7] } } },
      { height: 15.5, trunk: { radius: 1.4 }, crown: { umbrella: { girth: [1.18, 1.1, 1.02, 0.94, 0.86, 0.8, 0.76, 0.7, 0.52] } } },
    ],
  },
  // Stony slopes: a tree aloe. A cone of a bole in peeling gold, white arms that fork in two and
  // in two again to a round head, and at the end of each a rosette of thick leaves.
  quiver: {
    height: 7.6, width: 6.6, bark: 'flake', cards: 820, thin: 'bottle',
    trunk: { radius: 0.46, flare: 0.3, gnarl: 0.03, lean: 0.07, sway: 0.1, taper: 0.4, lumps: 0.8, roots: { reach: 0 }, upper: { from: 0.36, to: 0.7, tone: [0.94, 1.06, 1.55] } },
    bole: 0.42, trunkTop: 0.45,
    profile: [1],
    limbs: { count: [3, 5], angle: [44, 30], upturn: 0.3 },
    crown: {
      form: 'umbrella', ...NO_CLUMPS,
      umbrella: { tips: 128, arms: [2, 3], wood: 0.42, girth: [1.18, 1.03, 0.9, 0.8, 0.72], rim: 0.36, round: 2.1, uneven: 0.12, even: 0.5, out: 0.9, knots: 0.1, twig: 0.034, blunt: 1.1, flank: 0.84, leaves: [6, 8], lean: [12, 82], depth: 0.09, low: 0.5, patch: 6 },
    },
    leaves: { card: 'aloe', sprig: 'aloe', size: 0.5, width: 0.96, fold: 0.4, normals: 0.6, roll: 0.3, deep: 0.24, dome: 0.6, variants: [0.34, 0.36, 0.22, 0.08] },
  },
  // What is left of a tree of a strange world when its water went: all its wood, scorched
  // nearly black by the sun, down to the twigs, and not a leaf on it for some hundred years.
  bones: {
    height: 7.4, width: 8.6, bark: 'oak', cards: 60, bare: true, thin: 'bare', pipe: 1.7,
    trunk: { radius: 0.3, flare: 0.5, gnarl: 0.16, lean: 0.24, sway: 0.4, taper: 0.4, roots: { reach: 0.6 }, upper: { from: -1, to: -0.9, tone: [0.35, 0.33, 0.345] } },
    bole: 0.3, trunkTop: 0.3,
    profile: [1],
    limbs: { count: [2, 4], angle: [50, 30], upturn: 0.3 },
    crown: {
      form: 'umbrella', ...NO_CLUMPS,
      umbrella: { tips: 34, arms: [2, 3], wood: 0.27, rim: 0.42, round: 1.7, uneven: 1.5, even: 0.52, out: 0.72, knots: 0.1, twig: 0.028, bend: 0.24, crook: 0.09, leaves: [1, 2], lean: [10, 60], depth: 0.1, low: 0.6, patch: 4, withered: { twigs: 3, long: [0.5, 1.3], hue: [0.075, 0.058, 0.05] } },
    },
    leaves: { card: 'willow', size: 0.15, width: 0.8, fold: 0.2, normals: 0.4, roll: 0.6, deep: 0.2, variants: [0.4, 0.4, 0.2, 0] },
  },

  // Cold heights: a groundsel grown to a tree. A few arms as thick as a leg, held up like those
  // of a candlestick, each in a sleeve of its own dead leaves with one great cabbage on its end.
  groundsel: {
    height: 5.6, width: 3.8, bark: 'cracks', cards: 620, thin: 'cabbage',
    trunk: { radius: 0.21, flare: 0.3, gnarl: 0.08, lean: 0.1, sway: 0.16, taper: 0.3, roots: { reach: 0 } },
    bole: 0.36, trunkTop: 0.4,
    profile: [1],
    limbs: { count: [3, 5], angle: [44, 30], upturn: 0.3 },
    crown: {
      form: 'umbrella', ...NO_CLUMPS,
      umbrella: { tips: 15, arms: [3, 4], wood: 0.3, rim: 0.14, round: 2, uneven: 0.7, even: 0.5, out: 0.4, knots: 0.06, twig: 0.066, blunt: 0.95, leaves: [16, 20], lean: [4, 98], depth: 0.1, low: 0.6, patch: 1, bend: 0.13, sleeve: { long: [0.7, 1.3], leaves: 17 } },
    },
    leaves: { card: 'groundsel', sprig: 'groundsel', size: 0.62, width: 0.96, fold: 0.36, normals: 0.6, roll: 0.3, deep: 0.2, dome: 0.5, variants: [0.34, 0.36, 0.22, 0.08] },
  },

  // ---- dead, and still standing ----
  snag: {
    height: 14, width: 6, bark: 'oak', cards: 60, bare: true, thin: 'bare',
    trunk: { radius: 0.3, flare: 0.5, gnarl: 0.03, lean: 0.05, sway: 0.16, taper: 0.24, upper: { from: 0.08, to: 0.4, tone: [1.47, 1.42, 1.33] } },
    bole: 0.5, trunkTop: 1,
    profile: [1],
    limbs: { count: [4, 6], angle: [60, 30] },
    crown: { form: 'snag', ...NO_CLUMPS },
    leaves: { card: 'willow', wants: 'lichen', size: 0.44, width: 0.8, fold: 0.2, normals: 0.4, variants: [0.4, 0.4, 0.2, 0] },
  },
};

// The same kinds grown with room on every side, as they stand alone in a meadow: a
// short thick bole, limbs from low down as heavy as trees, and a crown wider than it
// is high. A tree of the wood that has lived so (`spread` in ./fate.js) has these
// numbers in place of its own.
export const OPEN_GROWN = {
  oak: {
    height: 16.5, width: 19.5, bole: 0.12, trunkTop: 0.3, cards: 4900, thin: 'crown', profile: [1],
    trunk: { radius: 0.84, flare: 0.9, taper: 0.26 }, limbs: { count: [7, 9], angle: [84, 26], upturn: 0.12 },
    crown: { heads: { count: [12, 15], size: [0.24, 0.42], rare: 1.1, flat: 0.84, gap: 0, nest: 1.3, drop: 7.6, stagger: 2.2, under: 0.62, loose: 0.05, arms: [7, 9] }, clumps: 146, size: [0.7, 1.9], crook: 0.75, along: 2.6 },
  },
  beech: {
    height: 24, width: 23, bole: 0.1, trunkTop: 0.36, cards: 4900, profile: [0.56, 0.93, 1, 0.95, 0.83, 0.62, 0.36],
    trunk: { radius: 0.8, flare: 0.8, taper: 0.22 }, limbs: { count: [11, 14], angle: [86, 24], upturn: 0.12 },
    crown: { clumps: 160, size: [0.9, 2.1], rare: 1.4, lift: 0.02, crook: 0.34 },
  },
  scots: {
    height: 17.5, width: 15, bole: 0.2, trunkTop: 0.62, cards: 4000, thin: 'crown',
    trunk: { radius: 0.42, flare: 0.6, lean: 0.12, sway: 0.4 }, limbs: { count: [8, 11], angle: [92, 34], upturn: 0.1 },
    crown: { heads: { count: [15, 19], size: [0.2, 0.4], rare: 1.1, flat: 0.55, gap: 0, nest: 1.3, drop: 9.4, stagger: 3, roof: 0.3, under: 0.22, loose: 0.03, arms: [7, 9] }, clumps: 124, crook: 0.85 },
  },
  stonepine: {
    height: 12.5, width: 17, bole: 0.3, trunkTop: 0.5, cards: 4100, thin: 'crown',
    trunk: { radius: 0.44, lean: 0.14, sway: 0.4 }, limbs: { count: [7, 9], angle: [74, 28], upturn: 0.2 },
    crown: { heads: { count: [16, 20], size: [0.2, 0.36], rare: 1.2, flat: 0.62, gap: -0.6, nest: 0.4, drop: 4.4, stagger: 0.9, under: 0.1, loose: 0.03, arms: [7, 9] }, clumps: 140 },
  },
  lime: {
    height: 21, width: 19, bole: 0.07, trunkTop: 0.6, cards: 4900, profile: [0.86, 1, 1, 0.95, 0.85, 0.7, 0.5, 0.28],
    trunk: { radius: 0.62, lean: 0.06, sway: 0.24 }, limbs: { count: [14, 18], angle: [88, 22], upturn: 0.2 },
    crown: { clumps: 160, size: [0.8, 2.3], crook: 0.36, shoots: [[2, 5], 0.1] },
  },
  birch: {
    height: 16, width: 10.5, bole: 0.17, trunkTop: 0.94, cards: 3400, profile: [0.56, 0.86, 1, 0.94, 0.78, 0.54, 0.24],
    trunk: { radius: 0.21, lean: 0.12 }, limbs: { count: [22, 27], angle: [70, 30], upturn: 0.32 }, crown: { clumps: 122, size: [0.5, 1.05] },
  },
  // (of all that shed: broad and low as often as not)
  winter: {
    height: 14, width: 12.4, bole: 0.16, trunkTop: 0.72, cards: 5200, profile: [0.7, 0.96, 1, 0.92, 0.74, 0.5, 0.24],
    trunk: { radius: 0.27, gnarl: 0.1 }, limbs: { count: [14, 18], angle: [68, 30], upturn: 0.34 }, crown: { clumps: 200, size: [0.6, 1.15] },
  },
  aspen: {
    height: 17, width: 11.5, bole: 0.14, trunkTop: 0.92, cards: 3500, profile: [0.74, 0.98, 1, 0.9, 0.72, 0.5, 0.24],
    trunk: { radius: 0.24 }, limbs: { count: [20, 25], angle: [74, 32], upturn: 0.34 }, crown: { clumps: 116, size: [0.55, 1.1] },
  },
  // A rainforest's by itself or at the rim of a clearing: half as high, twice as broad for that,
  // and in leaf nearly down to the grass on every side.
  fig: {
    height: 21.5, width: 22.5, bole: 0.08, trunkTop: 0.4, cards: 4700, profile: [0.8, 1, 0.98, 0.9, 0.76, 0.56, 0.3], dress: { curtain: [4, 7], climbed: [3] },
    trunk: { radius: 0.8, lean: 0.12, sway: 0.5 }, limbs: { count: [9, 12], angle: [90, 26], upturn: 0.14 },
    crown: { clumps: 146, size: [0.75, 2.8], crook: 0.6, lift: -0.04, shoots: [[2, 4], 0.3] },
    again: {
      height: 26, width: 18.5, bole: 0.17, trunkTop: 0.62, profile: [0.62, 0.86, 0.7, 1, 0.94, 0.78, 0.44], dress: { curtain: [2, 4], climbed: [] },
      trunk: { radius: 0.7, lean: 0.2, sway: 0.75 }, limbs: { count: [7, 9], angle: [76, 22], upturn: 0.24 }, crown: { clumps: 128, crook: 0.8 },
    },
  },
  lobed: {
    height: 20.5, width: 21.5, bole: 0.1, trunkTop: 0.36, cards: 4700, thin: 'crown', dress: { curtain: [5, 8], climbed: [3] },
    trunk: { radius: 0.74, lean: 0.12, sway: 0.44 }, limbs: { count: [6, 8], angle: [84, 24], upturn: 0.16 },
    crown: { heads: { count: [11, 15], size: [0.17, 0.44], rare: 1.2, flat: 0.8, gap: 0, nest: 1.3, aside: 0.25, drop: 10, stagger: 2.8, under: 0.75, loose: 0.1, ragged: 0.8, arms: [6, 8] }, clumps: 146, size: [0.6, 1.9], crook: 0.62, clad: [2, 4], shoots: [[3, 6], 0.25] },
    again: {
      height: 25, width: 18, bole: 0.13, trunkTop: 0.6, cards: 4900, dress: { curtain: [3, 5], climbed: [] },
      trunk: { radius: 0.66, lean: 0.16, sway: 0.5 }, limbs: { count: [7, 9], angle: [78, 20], upturn: 0.26 },
      crown: { heads: { count: [15, 19], size: [0.18, 0.42], rare: 1.3, flat: 0.88, gap: 0.1, nest: 1.3, aside: 0.3, drop: 16, stagger: 3.4, under: 0.6, loose: 0.1, ragged: 0.9, arms: [7, 9] }, clumps: 152, crook: 0.7 },
    },
  },
  kapok: {
    height: 34, width: 31, bole: 0.27, trunkTop: 0.64, cards: 4600, dress: { curtain: [5, 9], climbed: [3] },
    trunk: { radius: 0.95, lean: 0.05, sway: 0.16 }, limbs: { count: [7, 9], angle: [88, 38], upturn: 0.08 },
    crown: { heads: { count: [15, 19], size: [0.12, 0.34], rare: 1.3, flat: 0.5, gap: 0.5, nest: 1, drop: 13, stagger: 3.4, under: 0.2, loose: 0.16, ragged: 0.9, arms: [7, 9] }, clumps: 128, size: [0.7, 2.2], crook: 0.7, clad: [2, 4.5], shoots: [[1, 3], 0.4] },
  },
  hopea: {
    height: 31, width: 18, bole: 0.15, trunkTop: 0.84, cards: 4600, thin: 'crown', dress: { curtain: [4, 7], climbed: [3] },
    trunk: { radius: 0.6, lean: 0.06, sway: 0.2 }, limbs: { count: [9, 12], angle: [82, 24], upturn: 0.22 },
    crown: { heads: { count: [22, 28], size: [0.17, 0.36], rare: 1.2, flat: 0.76, gap: 0, nest: 1.3, drop: 19, stagger: 3.4, under: 0.5, loose: 0.1, ragged: 0.8 }, clumps: 140, size: [0.55, 1.6], crook: 0.46, clad: [1, 2.5], shoots: [[2, 5], 0.2] },
  },
  tier: {
    height: 20, width: 22, bole: 0.1, cards: 4700, thin: 'crown', profile: [0.94, 1, 0.94, 0.82, 0.68, 0.54, 0.4], dress: { curtain: [3, 5], climbed: [3] },
    trunk: { radius: 0.56, lean: 0.1, sway: 0.3 }, limbs: { angle: [74, 32] },
    crown: { tiers: { count: [6, 8], limbs: [5, 7], bare: 0.16, every: 0.95, wide: 0.34, lift: 0.36, arch: [0.36, 0.7], uneven: 0.6, between: 2.2 } },
  },
  ash: {
    height: 20, width: 20.5, bole: 0.16, trunkTop: 0.32, cards: 3800, thin: 'heads', profile: [1],
    trunk: { radius: 0.64, flare: 0.6 }, limbs: { count: [6, 8], angle: [70, 24], upturn: 0.3 },
    crown: { heads: { count: [13, 17], size: [0.18, 0.36], rare: 1.1, flat: 1, gap: 0.3, nest: 1.3, drop: 8.6, stagger: 3, under: 0.7, loose: 0.03, arms: [6, 8] }, clumps: 138, size: [0.6, 1.5], crook: 0.4, along: 3 },
  },
};

const over = (h, more) => ({ ...h, ...more, trunk: { ...h.trunk, ...more.trunk }, limbs: { ...h.limbs, ...more.limbs }, crown: { ...h.crown, ...more.crown }, ...(h.dress ? { dress: { ...h.dress, ...more.dress } } : {}) });
/** The habit `h`, or what it is in the open if that is how it has lived; `second`: the other form (`again`) of a kind that has two. */
export function openGrown(name, h, spread, second = false) {
  const open = spread && OPEN_GROWN[name];
  if (!open) return h;
  const { again, ...form } = open;
  return second && again ? over(over(h, form), again) : over(h, form);
}
