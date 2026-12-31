// The kinds of undergrowth, written as those of ./species.js are and merged into
// them: what the wind, the sun, the cold and the shade of a rainforest each leave
// room for. Only numbers: nothing is imported here. Hazel, the shrub of a mild wet
// wood edge, is `bush` in ./species.js.
//
// `shrub` marks a plant that is drawn in two levels and by the material of the
// undergrowth; `levels` is what those keep of it, over what ../tree-species.js says
// for all of them. Each kind is grown as two or three `individuals`, numbers that
// take the place of its own: put side by side they are different plants.
// `leaves.sprig` names the real leaves it wears close by (./leaf-sprig.js), `leaves.wants` what those
// should be once somebody has grown them; without either it is pictures up to the eye.
const ANY = { shrub: true, bark: 'beech', bole: 0, trunkTop: 1, profile: [1], limbs: { count: [1, 1], angle: [40, 20] } };
const STILL = { clumps: 1, crook: 1, flat: 1 };   // (what ../tree-species.js varies in a crown made of clumps)

export const SHRUBS = {
  // Dry hillsides: lentisk, phillyrea, spurge. Several clumps of small hard leaves
  // from one foot, of all heights, with gaps between them where the stems show.
  maquis: {
    ...ANY, height: 1.2, width: 2.3, cards: 768,
    trunk: { radius: 0.04, flare: 0, gnarl: 0, lean: 0 },
    crown: { ...STILL, form: 'cushion', cushion: { domes: [8, 10], first: 0.44, size: [0.22, 0.4], tall: [0.35, 1], steep: 0.8, ragged: 0.5, bumpy: 0.34, per: 7, open: [6, 74], rise: 0.7, fill: 22, patch: 1.9, rods: 20, creep: 0.05, dry: [0.03, 0.3, 0.7], dead: [1, 3] } },
    leaves: { card: 'fig', sprig: 'lentisk', size: 0.24, width: 0.94, fold: 0.42, normals: 0.6, roll: 0.4, deep: 0.34, variants: [0.34, 0.36, 0.22, 0.08] },
    levels: { near: { wood: 0.42 }, far: { keep: 0.178, grow: 2.15, wood: 0.05 } },
    individuals: [
      {},
      { height: 1.75, width: 2.3, crown: { cushion: { domes: [7, 8], first: 0.46, size: [0.24, 0.4], tall: [0.4, 0.95] } } },
      { height: 0.95, width: 2.9, leaves: { size: 0.25 }, crown: { cushion: { domes: [10, 12], first: 0.36, size: [0.2, 0.36], tall: [0.45, 1.05], dead: [3, 6], dry: [0.1, 0.3, 0.8] } } },
    ],
  },

  // Deserts: creosote bush, blackbrush, young mesquite. A handful of thin crooked
  // stems and hardly a leaf on them; the ground shows through all of it.
  thorn: {
    ...ANY, height: 1.6, width: 2.2, cards: 330,
    trunk: { radius: 0.038, flare: 0, gnarl: 0, lean: 0 },
    crown: { ...STILL, form: 'sparse', sparse: { stems: [10, 13], lean: [8, 62], node: 0.17, zig: 17, rise: 0.35, fork: [0.62, 0.55], angle: [28, 58], bare: 0.24, dead: 0.1, tone: [0.86, 1, 1.16] } },
    leaves: { card: 'ash', sprig: 'creosote', size: 0.17, width: 0.96, fold: 0.4, normals: 0.4, roll: 0.9, deep: 0.5, variants: [0.2, 0.34, 0.3, 0.16] },
    levels: { near: { wood: 0.68 }, far: { keep: 0.3, grow: 1.7, wood: 0.5, minRadius: 0.004, upright: 0 } },
    individuals: [
      {},
      // nearly bare: grey sticks with a few leaves
      { height: 1.1, width: 2.1, cards: 130, crown: { sparse: { stems: [13, 16], lean: [16, 74], node: 0.13, zig: 24, fork: [0.74, 0.62], dead: 0.6, tone: [0.95, 1.24, 1.6] } }, levels: { near: { wood: 0.82 }, far: { keep: 0.34, wood: 0.68 } } },
      { height: 2, width: 2.4, crown: { sparse: { stems: [6, 8], lean: [4, 44], node: 0.2, fork: [0.66, 0.6], bare: 0.38 } } },
    ],
  },

  // Strange worlds: a desert rose. It keeps its water in a foot as fat as a barrel, out of
  // which come a few short arms, each with a tuft of leaves and, if it blooms, roses on it.
  rose: {
    ...ANY, height: 1.9, width: 1.6, bark: 'skin', cards: 170, bole: 0.44, pipe: 1.25,
    trunk: { radius: 0.27, flare: 0.1, gnarl: 0.1, lean: 0.12, sway: 0.1, taper: 0.2, roots: { reach: 0 }, upper: { from: -1, to: -0.9, tone: [0.80, 0.90, 1.04] } },
    crown: { ...STILL, form: 'umbrella', umbrella: { tips: 20, arms: [3, 5], wood: 0.27, girth: [1.6, 1.5, 1.12, 0.78, 0.62], rim: 0.3, round: 2, uneven: 0.3, even: 0.42, out: 0.5, knots: 0.05, twig: 0.024, bend: 0.12, leaves: [6, 9], lean: [16, 84], depth: 0.05, patch: 6, bloom: { share: 0.6, many: [3, 6], size: 0.07, hue: [0.5, 0.075, 0.19] } } },
    leaves: { card: 'groundsel', sprig: 'groundsel', size: 0.17, width: 0.9, fold: 0.4, normals: 0.5, roll: 0.3, deep: 0.2, variants: [0.34, 0.36, 0.22, 0.08] },
    levels: { near: { wood: 0.85, fine: true, stout: 11 }, far: { keep: 0.4, grow: 1.5, wood: 0.5, minRadius: 0.01, upright: 0, stout: 7 } },
    individuals: [
      {},
      // low and broad, and not in flower
      { height: 1.35, width: 1.5, bole: 0.4, trunk: { radius: 0.34 }, crown: { umbrella: { girth: [1.5, 1.46, 1.16, 0.74, 0.5], tips: 15, bloom: { share: 0 } } } },
    ],
  },

  // High ground and the cold: prostrate juniper, heather. Mats a hand or a knee high
  // that hug the stones, dark, with brown in them.
  heath: {
    ...ANY, height: 0.46, width: 2.6, cards: 780,
    trunk: { radius: 0.03, flare: 0, gnarl: 0, lean: 0 },
    crown: { ...STILL, form: 'cushion', cushion: { domes: [4, 5], first: 0.7, size: [0.42, 0.58], tall: [0.55, 0.9], steep: 0.7, ragged: 0.34, bumpy: 0.36, per: 6, open: [24, 84], rise: 0.4, comb: 0.8, fill: 20, patch: 1.7, rods: 11, creep: 0.85, dry: [0.2, 0.15, 0.5], dead: [1, 3] } },
    leaves: { card: 'spruce', sprig: 'juniper', size: 0.27, width: 1.05, fold: 0.3, normals: 0.55, roll: 0.5, deep: 0.2, variants: [0.36, 0.34, 0.2, 0.1] },
    levels: { near: { wood: 0.3 }, far: { keep: 0.176, grow: 2, wood: 0.02 } },
    individuals: [
      {},
      // heather: many small tufts, half of them gone over
      { height: 0.4, width: 2.1, crown: { cushion: { domes: [6, 8], first: 0.5, size: [0.3, 0.44], tall: [0.65, 1], bumpy: 0.5, open: [8, 62], rise: 0.9, comb: 0.2, dry: [0.6, 0.2, 0.62], creep: 0.4 } }, leaves: { size: 0.22 } },
      { height: 0.72, width: 2.4, crown: { cushion: { domes: [3, 4], first: 0.72, size: [0.44, 0.6], tall: [0.45, 0.8], dead: [3, 5] } } },
    ],
  },

  // Behind a beach: sea grape, tree heliotrope, sea buckthorn. The wind comes from
  // -x, shears it to one smooth slope and kills what stands up; it is tallest at the
  // back, and hangs over there.
  dune: {
    ...ANY, height: 1.15, width: 3.3, cards: 768,
    trunk: { radius: 0.045, flare: 0, gnarl: 0, lean: 0 },
    crown: { ...STILL, form: 'cushion', cushion: { domes: [5, 6], first: 0.7, size: [0.42, 0.6], tall: [0.75, 1], steep: 0.66, ragged: 0.26, bumpy: 0.16, per: 6, open: [16, 84], rise: 0.2, fill: 22, patch: 1.9, rods: 16, creep: 0.5, dry: [0.04, 0.3, 0.7], dead: [3, 5], wind: { low: 0.16, crest: 0.62, lee: 0.35, comb: 0.42 } } },
    leaves: { card: 'fig', sprig: 'seagrape', size: 0.33, width: 0.94, fold: 0.4, normals: 0.66, roll: 0.3, deep: 0.18, variants: [0.28, 0.36, 0.26, 0.1] },
    levels: { near: { wood: 0.42 }, far: { keep: 0.178, grow: 2.15, wood: 0.05 } },
    individuals: [
      {},
      { height: 0.7, width: 3, crown: { cushion: { domes: [6, 8], first: 0.6, size: [0.32, 0.5], tall: [0.65, 1], creep: 0.8, wind: { low: 0.3, crest: 0.4, lee: 0.2 } } } },
      { height: 1.5, width: 3, crown: { cushion: { domes: [3, 4], first: 0.76, size: [0.5, 0.62], dead: [5, 8], wind: { low: 0.1, crest: 0.75, lee: 0.5 } } } },
    ],
  },

  // The shade of a rainforest: its own trees, waiting, a gap's worth of them together.
  // Poles as thick as a thumb with storeys of leaves far too large for them, from
  // the ground up: what hides the feet of the trees behind.
  sapling: {
    ...ANY, height: 5.4, width: 3, cards: 560, sink: 0.45,
    trunk: { radius: 0.036, flare: 0, gnarl: 0, lean: 0 },
    crown: {
      ...STILL, form: 'sapling', sapling: {
        stems: [9, 9], apart: [0.7, 2.1], tall: [0.26, 0.74], splay: 9, lean: 5, sway: 0.16, hang: 0.55,
        storeys: [{ at: 0.24, limbs: [2, 3], reach: 0.9, rise: 12, sag: 0.4, sprigs: 7 }, { at: 0.42, limbs: [3, 3], reach: 1, rise: 18, sag: 0.4, sprigs: 7 }, { at: 0.6, limbs: [3, 4], reach: 1, rise: 26, sag: 0.4, sprigs: 7 }, { at: 0.78, limbs: [3, 4], reach: 0.84, rise: 34, sag: 0.36, sprigs: 6 }, { at: 0.92, limbs: [2, 3], reach: 0.54, rise: 42, sag: 0.3, sprigs: 5 }, { at: 1, whorl: 5 }],
      },
    },
    leaves: { card: 'hopea', sprig: 'hopea', size: 0.7, width: 0.96, fold: 0.3, normals: 0.3, roll: 0.6, deep: 0.4, variants: [0.3, 0.38, 0.24, 0.08] },
    levels: { near: { wood: 0.2 }, far: { keep: 0.228, grow: 1.94, wood: 0.1, minRadius: 0.018, upright: 0.3 } },
    individuals: [
      {},
      // poles never branched, each with parasols of hands on it
      {
        height: 4.4, width: 2.2, leaves: { card: 'schefflera', sprig: 'schefflera', size: 0.98, fold: 0.2 }, cards: 330,
        crown: { sapling: { stems: [12, 12], apart: [0.4, 2.1], tall: [0.26, 0.9], splay: 12, lean: 6, sway: 0.1, hang: 0.7, storeys: [{ at: 0.32, whorl: 7 }, { at: 0.66, whorl: 9 }, { at: 1, whorl: 13 }] } },
        levels: { far: { keep: 0.34, grow: 1.55 } },
      },
      // leaning out to a gap, with long feathers
      {
        height: 4.9, width: 3.2, leaves: { card: 'ash', wants: 'legume', sprig: 'ash', size: 0.84, fold: 0.16 }, cards: 480,
        crown: { sapling: { stems: [8, 8], apart: [0.6, 2.1], tall: [0.3, 0.84], splay: 20, lean: 14, sway: 0.3, hang: 0.7, storeys: [{ at: 0.26, limbs: [3, 3], reach: 0.8, rise: 8, sag: 0.5, sprigs: 7 }, { at: 0.46, limbs: [3, 3], reach: 0.9, rise: 14, sag: 0.5, sprigs: 7 }, { at: 0.66, limbs: [3, 3], reach: 0.85, rise: 20, sag: 0.5, sprigs: 7 }, { at: 0.86, limbs: [3, 3], reach: 0.8, rise: 28, sag: 0.5, sprigs: 7 }, { at: 1, whorl: 6 }] } },
        levels: { far: { keep: 0.268, grow: 1.9 } },
      },
    ],
  },

  // The floor of a rainforest and the banks of its rivers: leaves as long as a man
  // and longer, straight out of the ground.
  broadleaf: {
    ...ANY, height: 4.1, width: 4.4, cards: 66, sink: 0.45,
    // wild bananas: stems of leaf bases, and leaves torn to the rib
    trunk: { radius: 0.1, flare: 0, gnarl: 0, lean: 0 },
    crown: {
      ...STILL, form: 'blades', blades: {
        shape: 'strap', shoots: [6, 6], apart: 1.15, splay: 20, lesser: [0.36, 0.84], tall: [0.42, 0.5], shoot: 0.095, leaves: [11, 12], stalk: [0.2, 0.36], stand: [10, 80], nod: [2, 12], arch: [28, 100],
        gutter: 24, curl: 0.62, torn: [0, 2.4], withered: [1, 2], tone: [1.50, 1.32, 1.10],
      },
    },
    leaves: { card: 'fig', wants: 'banana', size: 2.3, width: 0.3, fold: 0, normals: 0.2, roll: 0.34, deep: 0.5, variants: [0.3, 0.42, 0.26, 0.02] },
    levels: { near: { wood: 0.3, budget: 260 }, far: { keep: 0.76, grow: 1.28, budget: 40, minRadius: 0.02, upright: 0 } },
    individuals: [
      {},
      // giant taros: arrowheads as large as a table, each on a stalk of its own
      {
        height: 3.1, width: 4, cards: 42, trunk: { radius: 0.06 },
        crown: { blades: { shape: 'heart', shoots: [6, 6], apart: 1.3, splay: 16, lesser: [0.5, 0.92], tall: [0.1, 0.18], shoot: 0.07, leaves: [7, 8], stalk: [1.4, 2.2], stand: [7, 46], nod: [50, 78], arch: [14, 44], gutter: 20, curl: 0.5, torn: [0, 1], withered: [0, 1], tone: [1.60, 1.60, 1.30] } },
        leaves: { wants: 'taro', size: 1.2, width: 0.76 },
        levels: { far: { keep: 0.88, grow: 1.16 } },
      },
      // torch gingers: a sheaf of canes with their leaves in two rows
      {
        height: 3.9, width: 4, cards: 320, trunk: { radius: 0.13 },
        crown: { blades: { shape: 'ginger', shoots: [18, 18], apart: 1.25, splay: 34, lesser: [0.55, 1.06], tall: [1, 1], shoot: 0.014, leaves: [18, 20], ranks: true, stalk: [0, 0.02], stand: [44, 74], nod: [0, 8], arch: [24, 74], gutter: 16, curl: 0.4, torn: [0, 0], withered: [0, 0], tone: [1.70, 1.80, 1.40] } },
        leaves: { wants: 'ginger', size: 0.86, width: 0.25 },
        levels: { near: { budget: 620 }, far: { keep: 0.42, grow: 1.9, budget: 110, minRadius: 0.005 } },
      },
    ],
  },

  // The edge of still or slow water: common reed. Dozens of canes to a clump, their
  // feet drowned, all their leaves blown to one side and a nodding head on each.
  // The wind comes from -x, as for the dune. Where it stands: reedChance in ../reed-bed.js.
  reed: {
    ...ANY, height: 2.7, width: 2.4, cards: 600, sink: 0.6,
    trunk: { radius: 0.05, flare: 0, gnarl: 0, lean: 0 },
    crown: {
      ...STILL, form: 'reeds', reeds: {
        count: [78, 84], apart: 1.05, tall: [0.62, 0.92], lean: 5, splay: 9, nod: 15, girth: 0.0105, leaves: [5, 7], bare: 0.2, swing: 58, stand: [24, 52], arch: [34, 92], flower: 0.62, head: [0.26, 0.38], straw: 0.12,
        cane: [1.35, 1.15, 0.92], dryCane: [2.5, 1.62, 1.15], silk: [[0.190, 0.157, 0.122], [0.455, 0.420, 0.345]],
      },
    },
    leaves: { card: 'spruce', wants: 'reed', size: 0.6, width: 0.08, fold: 0, normals: 0.25, roll: 0.5, deep: 0.45, variants: [0.24, 0.42, 0.28, 0.06] },
    levels: { near: { budget: 1530 }, far: { keep: 0.285, grow: 1.76, budget: 0, upright: 0 } },
    individuals: [
      {},
      // the rim of a bed: young and low, few in flower, leaning out over the water
      { height: 2.1, width: 2.6, crown: { reeds: { count: [66, 72], apart: 1.2, tall: [0.5, 0.94], lean: 9, splay: 17, leaves: [6, 8], flower: 0.26, straw: 0.04 } } },
      // the heart of it: old and tall, last year's straw among the green, and all of it in head
      { height: 3.1, width: 2.4, crown: { reeds: { count: [78, 84], tall: [0.7, 0.94], leaves: [4, 6], bare: 0.3, flower: 0.86, head: [0.3, 0.42], straw: 0.34 } } },
    ],
  },
};

const merged = (a, b) => (b && typeof b === 'object' && !Array.isArray(b) && a && typeof a === 'object' ? Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, k in b ? merged(a[k], b[k]) : a[k]])) : b);
/** The habit `h`, with the numbers of the individual `variant` of its kind in it. */
export const individualOf = (h, variant) => (h.individuals ? merged(h, h.individuals[(variant ?? 0) % h.individuals.length]) : h);
