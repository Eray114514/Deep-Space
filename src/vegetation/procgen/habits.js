// More kinds of tree, written as those of ./species.js are (what the fields mean
// is said there) and merged into them. Only numbers: nothing is imported here.
//
// Each is meant to be told from the others at a glance out of the air, by its
// outline and by what shows between its leaves, not by its colour alone.
// `leaves.wants` names the sprig it should wear once there is one; until then
// `card` is the nearest there is.
// (what the stages of ./species.js scale in a crown made of clumps, for those that are not)
const NO_CLUMPS = { clumps: 1, size: [1, 1], flat: 1 };

export const HABITS = {
  // ---- the rainforest: what stands over its canopy ----
  // A kapok: a pale column on buttresses as tall as a house, and at its top five to
  // eight limbs as thick as trees that go out level, each to a flat cloud of its own.
  kapok: {
    height: 35, width: 25.5, bark: 'smooth', cards: 3800, dead: 1, thin: 'heads',
    trunk: { radius: 0.82, flare: 2.3, gnarl: 0.012, lean: 0.015, taper: 0.1, roots: { height: 6, swell: 0.07, sharp: 2.6, sides: 36 } },
    bole: 0.68, trunkTop: 0.84,
    profile: [1],
    limbs: { count: [6, 8], angle: [82, 34], upturn: 0.1 },
    crown: {
      heads: { count: [8, 10], size: [0.17, 0.42], rare: 1.3, flat: 0.36, gap: 1.5, drop: 6.5, stagger: 2.2, under: 0, loose: 0.2 },
      clumps: 92, size: [0.75, 2.3], flat: 0.55, tufts: 6, crook: 0.5, rise: 0.05, acute: 0.7, lift: 0.1, along: 2.6, fill: 1.2,
    },
    leaves: { card: 'kapok', size: 0.99, width: 0.96, fold: -0.3, normals: 0.78, roll: 0.36, variants: [0.3, 0.4, 0.24, 0.06] },
  },
  // A dipterocarp: a mast without a branch to two thirds of its height, and on it a
  // small crown broken into round heads that climb over each other.
  hopea: {
    height: 38, width: 16, bark: 'beech', cards: 3600, dead: 2, thin: 'heads',
    trunk: { radius: 0.56, flare: 1.5, gnarl: 0.012, lean: 0.02, sway: 0.1, taper: 0.12, roots: { height: 3.4, swell: 0.09, sharp: 2.2 } },
    bole: 0.66, trunkTop: 0.86,
    profile: [1],
    limbs: { count: [7, 9], angle: [58, 18], upturn: 0.3 },
    crown: {
      heads: { count: [17, 22], size: [0.15, 0.34], rare: 1.2, flat: 0.8, gap: 0.3, nest: 1.1, drop: 9.5, stagger: 1.5, under: 0.3, loose: 0.07 },
      clumps: 104, size: [0.55, 1.7], flat: 0.8, tufts: 6, crook: 0.34, rise: 0.2, acute: 0.85, lift: 0.04, along: 3, fill: 1.4,
    },
    leaves: { card: 'beech', wants: 'hopea', size: 0.78, width: 0.94, fold: -0.3, normals: 0.7, roll: 0.5, deep: 0.3, variants: [0.42, 0.34, 0.18, 0.06] },
  },

  // ---- its canopy ----
  // The fig that makes most of it: a smooth fluted bole, limbs leaving it high, and a
  // deep round crown of big dark leaves so dense that little light comes through.
  fig: {
    height: 22, width: 17.6, bark: 'beech', cards: 3700,
    trunk: { radius: 0.5, flare: 1.15, gnarl: 0.04, lean: 0.09, sway: 0.4, taper: 0.2, roots: { height: 2.8, swell: 0.12, sharp: 1.7 } },
    bole: 0.4, trunkTop: 0.6,
    profile: [0.72, 0.96, 1, 0.97, 0.88, 0.7, 0.42],
    limbs: { count: [7, 9], angle: [68, 28], upturn: 0.2 },
    crown: { clumps: 112, size: [0.7, 2.9], rare: 1.8, inner: 0.24, flat: 0.8, tufts: 6, crook: 0.42, rise: 0.14, acute: 0.8, lift: 0.02, along: 1.2 },
    leaves: { card: 'fig', size: 0.98, width: 0.96, fold: -0.32, normals: 0.64, roll: 0.6, deep: 0.34, variants: [0.4, 0.34, 0.2, 0.06] },
  },
  // Storeys of level limbs with the leaves laid out on them like feathers (a
  // terminalia, an albizia): a star from overhead, a pagoda from the side.
  tier: {
    height: 26, width: 21, bark: 'ash', cards: 2900, dead: 1, thin: 'heads',
    trunk: { radius: 0.38, flare: 1.1, gnarl: 0.02, lean: 0.04, sway: 0.12, taper: 0.2, roots: { height: 2.2, swell: 0.12, sharp: 1.7 } },
    bole: 0.46, trunkTop: 0.96,
    profile: [0.7, 0.94, 1, 0.94, 0.78, 0.52],
    limbs: { count: [20, 26], angle: [72, 34], upturn: 0.16, droop: 0.05 },
    crown: { form: 'tiers', tiers: { count: [6, 7], limbs: [4, 5], bare: 0.24, every: 1, wide: 0.28, lift: 0.22 }, crook: 0.3, fill: 0.8, ...NO_CLUMPS },
    leaves: { card: 'ash', wants: 'terminalia', size: 0.98, width: 0.94, fold: 0.2, normals: 0.3, roll: 0.5, deep: 0.3, variants: [0.24, 0.36, 0.3, 0.1] },
  },
  // Three to five great billows, one of them twice the others, with clefts between
  // them that go down to the fork (a mango, many a laurel).
  lobed: {
    height: 28, width: 19, bark: 'beech', cards: 3700, dead: 2, thin: 'heads',
    trunk: { radius: 0.5, flare: 1, gnarl: 0.04, lean: 0.08, sway: 0.3, taper: 0.2, roots: { height: 2.4, swell: 0.12, sharp: 1.7 } },
    bole: 0.34, trunkTop: 0.5,
    profile: [1],
    limbs: { count: [3, 5], angle: [52, 16], upturn: 0.3 },
    crown: {
      heads: { count: [5, 6], size: [0.28, 0.5], rare: 1.1, flat: 0.92, gap: 1.1, nest: 0.45, aside: 0.4, drop: 8, stagger: 2.8, under: 0.55, loose: 0.06 },
      clumps: 128, size: [0.6, 1.9], flat: 0.86, tufts: 6, crook: 0.4, rise: 0.2, acute: 0.8, lift: 0, along: 2.4, fill: 1.5,
    },
    leaves: { card: 'fig', wants: 'laurel', size: 0.68, width: 0.96, fold: -0.32, normals: 0.8, roll: 0.42, deep: 0.36, variants: [0.34, 0.36, 0.22, 0.08] },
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
    leaves: { card: 'palm', size: 1.45, width: 1.2, fold: 0.42, cover: 0.97, normals: 0.4, roll: 0.22, variants: [0.4, 0.32, 0.22, 0.06] },
  },
  // A tree fern: a green star on a dark fibrous post.
  treefern: {
    height: 3.8, width: 5.4, bark: 'palm', cards: 240, thin: 'fronds',
    trunk: { radius: 0.12, flare: 0.5, gnarl: 0.05, lean: 0.1 },
    bole: 0.97, trunkTop: 1,
    profile: [1],
    limbs: { count: [28, 34], angle: [108, 26], bare: 0, length: 3.1, upturn: 0.3, droop: 0.72, gnarl: 0.04 },
    shoots: [],
    leaves: { card: 'palm', wants: 'treefern', size: 0.74, width: 1.5, fold: 0.24, cover: 1.08, normals: 0.35, roll: 0.14, variants: [0.24, 0.36, 0.3, 0.1] },
  },
  // A clump of bamboo: a sheaf of plumes falling outwards.
  bamboo: {
    height: 15, width: 8.5, bark: 'ringed', cards: 2100, thin: 'withes', dead: 0,
    trunk: { radius: 0.34, flare: 0.3, gnarl: 0, lean: 0, taper: 0.1, roots: { height: 0.5, swell: 0.1, sharp: 1 } },
    bole: 0.03, trunkTop: 0.05,
    profile: [1],
    limbs: { count: [24, 32], angle: [10, 10] },
    crown: { form: 'canes', canes: { count: [30, 38], lean: [1, 8], arch: [30, 92], bare: 0.33, hang: 0.5 }, ...NO_CLUMPS },
    leaves: { card: 'willow', wants: 'bamboo', size: 1.25, width: 0.95, fold: 0.3, normals: 0.45, roll: 0.5, deep: 0.34, variants: [0.2, 0.34, 0.32, 0.14] },
  },
};
