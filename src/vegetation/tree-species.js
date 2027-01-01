// The trees of one planet (./procgen/species.js has their habits). A temperate
// world has a kind for every sort of country in it (./tree-country.js), and more
// for the storeys of its rainforest; a stranger one has two. Each is grown
// at three stages of its life, and the mature stage several times over from
// different seeds, so a wood is not one tree repeated. Every tree so grown is
// an `entry`, meshed at four silhouette-locked levels of detail that share
// its exact skeleton and deterministic per-card colours, so it never morphs,
// changes silhouette, or shifts tint as you approach:
//
//   near      trunk, limbs and shoots as tubes; every sprig card, folded
//   mid       trunk, limbs and the thickest shoots; a spatially stratified
//             quarter of the cards, each twice the size and wearing the
//             picture of a whole bough, so its leaves stay the size they were
//   far       trunk and limbs; a nested thirteenth of them, larger again
//   horizon   crossed dome-lit silhouettes and an overhead crown projection
//             (one for all the trees of a species; the WebGL renderer's
//             furthest level. The GPU-planted field draws pictures of the
//             far mesh instead: ./tree-impostor.js)
//
// Every level is one indexed geometry (wood has u < 0 and wears the tiling
// bark of ./bark-library.js, foliage has its uv in the atlas; vertex colours
// carry the species tint) so the tree field instances it in one draw.
//
// buildTreeSpecies grows what every renderer needs at once: the first mature
// tree of the two commonest species, and the shrub. treeEntries grows the
// rest for the tree field, when it is asked for, and shrubEntries the other
// kinds of undergrowth.

import * as THREE from '../../vendor/three.core.js';
import { makeRng } from '../rng.js';
import {
  BARK_RECT, BARK_TILE_ALONG, BARK_TILE_AROUND, IMPOSTORS, SLOT_SHRUB,
  boughCells, createTreeAtlas, crownTopRect, impostorRect, paintImpostors, releaseTreeAtlas, sprigCells,
} from './tree-atlas.js';
import { barkOf } from './bark-catalog.js';
import { LEAVES, LEAF_SPRIGS } from './leaf-catalog.js';
import { strangeRoom, strangeWoods } from './strange-woods.js';
import { disposeTreeImpostors } from './tree-impostor.js';
import { disposeCanopy } from './canopy-texture.js';
import { CROWN_DEPTH, LEVEL_LIGHT } from './stand-tone.js';
import { SPECIES, speciesByName } from './procgen/species.js';
import { crownExposure } from './procgen/crown-light.js';
import { growPlant } from './procgen/tree-grower.js';
import { MeshBuilder, cardOutward, meshCards, meshWood } from './procgen/tree-mesh.js';
import { leafTable } from './procgen/leaf-table.js';
import { rootSprigs } from './procgen/sprig-feet.js';
import { meshDress } from './procgen/trunk-dress.js';

// What the woods of a world are made of: how much of the trees each kind is in the
// heart of a wood, at its edge and in open country, and high up. Of a temperate
// world these are only the shares where it is neither hot nor dry nor by the
// water: what stands in any one place goes by its climate (./tree-country.js).
const TYPE_TREES = {
  toxic: { veil: [.92, .37, .16], frond: [.08, .63, .84] },
  // (an exotic one has a wood of its own: ./strange-woods.js)
};
// What grows under and between them beside hazel (./procgen/shrubs.js), and in the shade of a rainforest
const UNDERGROWTH = ['maquis', 'thorn', 'heath', 'dune', 'reed'], RAIN_UNDERGROWTH = ['sapling', 'broadleaf'];
// and under those of a strange world: cushions of hard leaves, desert roses, and thorn that is all but dead.
// The first stands in for hazel, which wants a mild wet wood.
const STRANGE_UNDERGROWTH = [['maquis', 0], ['rose', 0], ['rose', 1], ['thorn', 1]];
// what climbs its trees wears the leaf of its commonest
const CLIMBER = 'fig';
const DEFAULT_TREES = { oak: [0.6, 0.5, 0.3], spruce: [0.4, 0.5, 0.7] };
const ALIEN = new Set(['toxic', 'exotic']);
const ordinary = { river: 1e4, sea: 1e4 };
const ORDINARY = [{ ...ordinary, cold: 0.27, wet: 0.6, inside: 1 }, { ...ordinary, cold: 0.27, wet: 0.5, inside: 0 }, { ...ordinary, cold: 0.8, wet: 0.55, inside: 1 }, { ...ordinary, cold: 0.8, wet: 0.5, inside: 0, winter: 1 }];
// (what cannot be grown yet, and what is written down under another name)
const HABITS = {}, grown = (name) => Boolean(SPECIES[HABITS[name] ?? name]);
function temperateShares() {
  const names = KINDS.slice(0, SNAG_KIND).filter(grown), all = ORDINARY.map((place) => names.map((name) => countryOf(KINDS.indexOf(name), place)));
  const sums = all.map((shares) => shares.reduce((a, b) => a + b, 0));
  return Object.fromEntries(names.map((name, k) => [name, all.map((shares, column) => shares[k] / sums[column])]));
}
function rainShares() {
  return Object.fromEntries(STOREYS.flatMap(({ share, kinds }) => {
    const names = Object.keys(kinds).filter(grown), sum = names.reduce((all, name) => all + kinds[name], 0);
    return names.map((name) => [name, [share[0] * kinds[name] / sum, share[1] * kinds[name] / sum, 0]]);
  }));
}

import { STAGE_SHARE, entryFor } from './tree-lanes.js';
import { WATERLINE } from './river-bank.js';
import { SNAG, SNAGS, STILT, KINDS, RAIN_KIND, SNAG_KIND, STOREY, STOREYS, countryOf } from './tree-country.js';
export { RAIN_KIND, STAGE_SHARE, entryFor };
// The individuals of a rainforest species differ a little in the green of
// their leaves (hue, saturation, lightness for each after the first): its
// canopy is one species nearly everywhere, and is still not one colour.
const RAIN_VARIANT_TONE = [[-0.014, -0.05, 0.012], [0.004, 0, -0.01]];

// Whether a temperate world has rainforest enough to grow its trees for: a
// spread of places along the warm belt, counted where they are wooded lowland
// in the wet.
function hasRainforest(planet) {
  if (!planet.rainforestAt || !planet.woodlandCover || (planet.type !== 'lush' && planet.type !== 'ocean')) return false;
  const dir = new THREE.Vector3();
  let found = 0;
  for (let i = 0; i < 480 && found < 4; i++) {
    const y = ((i * 0.6180339887) % 1 * 2 - 1) * 0.3, a = i * 2.399963, r = Math.sqrt(1 - y * y);
    dir.set(Math.cos(a) * r, y, Math.sin(a) * r);
    const h = planet.height(dir, planet.fullMaxFreq);
    if (planet.hasLiquid && h < planet.seaLevel + 0.6) continue;
    const moisture = planet.landMoisture(dir);
    if (planet.rainforestAt(dir, h, moisture) < 0.6) continue;
    if (planet.woodlandCover(dir, planet.landT(h), moisture, planet.fullMaxFreq) > 0.4) found++;
  }
  return found >= 4;
}

// Stage bits, and which trees of each species are grown: [habit stage, the
// stages of life it stands for, how many individuals]. What woods are made of
// gets the most. `lean` is the short list of a low-end machine.
export const STAGES = ['tall', 'mid', 'young'];
const ROSTER = {
  full: {
    common: [['tall', 1, 2], ['mid', 2, 1], ['young', 4, 1]],
    // (a list in place of a number: the lives, by their numbers in procgen/fate.js, that are grown of a kind;
    // 3 is the one that stood in the open. It begins with 0, and a world grows some eighty trees in all)
    oak: [['tall', 1, [0, 1, 3]], ['mid', 2, 1], ['young', 4, 1]], beech: [['tall', 1, [0, 3]], ['mid', 6, [0, 3]]], ash: [['tall', 1, [0, 3]], ['mid', 6, [0, 3]]],
    birch: [['tall', 1, [0, 3]], ['mid', 6, [0, 3]]], aspen: [['tall', 1, [0, 3]], ['mid', 6, 1]], willow: [['tall', 1, [0, 3]], ['mid', 6, 1]],
    lime: [['tall', 1, [0, 3]], ['mid', 6, 1]], poplar: [['tall', 1, 1], ['mid', 6, 1]], cypress: [['tall', 1, 1], ['mid', 6, 1]],
    spruce: [['tall', 1, [0, 2, 3]], ['mid', 2, 1], ['young', 4, 1]], scots: [['tall', 1, [0, 3]], ['mid', 6, 1]], larch: [['tall', 1, [0, 2]], ['mid', 6, 1]],
    acacia: [['tall', 1, [0, 3]], ['mid', 6, 1]], holm: [['tall', 1, [0, 3]], ['mid', 6, 1]], stonepine: [['tall', 1, [0, 3]], ['mid', 6, 1]],
    winter: [['tall', 1, [0, 3]], ['mid', 6, 1]], snag: [['tall', 7, [0, 1, 3, 4]]], bones: [['tall', 7, 4]],
    // (a swamp has one tree more than all others together, and it is walked through under their roots)
    stilt: [['tall', 1, [0, 1, 2, 3]], ['mid', 6, 1]],
    // (a strange world has two or three kinds and no more, and can have all their lives)
    veil: [['tall', 1, 5], ['mid', 2, 1], ['young', 4, 1]], chalice: [['tall', 1, 5], ['mid', 2, 1], ['young', 4, 1]],
    dragon: [['tall', 1, 5], ['mid', 2, 1], ['young', 4, 1]], bottle: [['tall', 1, 5], ['mid', 2, 1], ['young', 4, 1]], quiver: [['tall', 1, 5], ['mid', 2, 1], ['young', 4, 1]], groundsel: [['tall', 1, 5], ['mid', 2, 1], ['young', 4, 1]],
    // (what stands over a rainforest is seen from all round, one by one; and its canopy is most of what is seen from the air)
    // (and the last of each, or the last two, fill the rim of every clearing: ./tree-lanes.js)
    kapok: [['tall', 1, [0, 1, 3]], ['mid', 6, 1]], hopea: [['tall', 1, [0, 1, 3]], ['mid', 6, 1]],
    fig: [['tall', 1, [0, 1, 2, 3, 8]], ['mid', 2, [0, 3]], ['young', 4, 1]], lobed: [['tall', 1, [0, 1, 2, 3, 8]], ['mid', 2, [0, 3]], ['young', 4, 1]], tier: [['tall', 1, [0, 1, 3]], ['mid', 2, 1], ['young', 4, 1]],
    treefern: [['tall', 3, 2], ['young', 4, 1]], bamboo: [['tall', 1, 2], ['mid', 6, 1]],
  },
  lean: {
    common: [['tall', 7, 1]],
    oak: [['tall', 1, 1], ['mid', 6, 1]],
    birch: [['tall', 3, 1], ['young', 4, 1]],
    fig: [['tall', 1, 1], ['mid', 6, 1]],
    stilt: [['tall', 1, 2], ['mid', 6, 1]],
  },
};
// Mean reflectance of each bark style, and how far it takes the planet's own
// trunk colour (a birch stays pale whatever the rock it grows on).
const BARK_TONE = {
  oak: [0.118, 1], ash: [0.12, 1], willow: [0.125, 1], pine: [0.108, 1], birch: [0.25, 0.35], beech: [0.148, 0.8],
  fir: [0.125, 0.8], ringed: [0.15, 1], palm: [0.19, 0.7],
  // a kapok's bole is pale grey whatever it stands on (but no paler than this: in the
  // shade of a wood the feet of a whole stand of them looked sawn off under the leaves)
  smooth: [0.152, 0.4], kapok: [0.152, 0.4], fig: [0.135, 0.75], furrows: [0.108, 0.9], scales: [0.138, 0.95], cracks: [0.118, 1],
  // (pale whatever they stand on as well: silver, rose grey and gold)
  hide: [0.185, 0.35], skin: [0.175, 0.45], flake: [0.225, 0.2],
};
// What the old painted atlas and its gain made of a bark tint: the shrub's
// stems still go that way (BARK_TONE above is for bark in the bark arrays).
const SHRUB_TONE = 0.13;

// The leaves of each species beside the planet's two canopy colours: how far
// toward the second, a turn of hue (toward yellow is negative on a green
// world), a change of saturation, and the reflectance of a lit leaf.
//
// The planet's canopy colour is also the anchor of its grass, which it suits:
// the saturation taken off here is the leaves' own. A crown is a darker and a
// greyer thing than the meadow beside it (about half as bright on the screen;
// the rest of that is CROWN_DEPTH in stand-tone.js).
const LEAF_TONE = {
  oak: [0, 0.004, -0.30, 0.104], ash: [1, -0.030, -0.20, 0.150], beech: [0.35, -0.012, -0.14, 0.126],
  birch: [0.8, -0.046, -0.26, 0.172], winter: [0.8, -0.046, -0.26, 0.120], aspen: [1, -0.014, -0.38, 0.172], spruce: [0.2, 0.022, -0.3, 0.070],
  // (needles from near black to the light green of a larch, the greys and olives of
  // dry country, the yellow greens of limes and poplars; what hangs on a snag is lichen)
  larch: [0.8, -0.050, -0.16, 0.156], scots: [0.4, 0.034, -0.36, 0.098], cypress: [0.2, 0.020, -0.28, 0.062], stonepine: [0.6, -0.010, -0.28, 0.104],
  acacia: [0.6, -0.036, -0.34, 0.128], holm: [0.2, 0.016, -0.46, 0.088], lime: [0.5, -0.044, -0.12, 0.160], poplar: [0.9, -0.028, -0.24, 0.158], snag: [0, -0.150, -0.56, 0.070], bones: [0, -0.150, -0.56, 0.070],
  // (what stands in a swamp is a dark olive under a grey light)
  stilt: [0.35, -0.022, -0.30, 0.100],
  willow: [0.7, -0.004, -0.50, 0.170], frond: [0, 0, 0, 0.144], veil: [0, 0, 0, 0.16], chalice: [0, 0, 0, 0.16],
  dragon: [0, 0, 0, 0.128], bottle: [0, 0, 0, 0.14], quiver: [0, 0, 0, 0.15], groundsel: [0, 0, 0, 0.115],
  // A rainforest is a deeper, more saturated green than a temperate wood, and
  // no two of its kinds are the same: figs near black, dipterocarps toward blue,
  // the storeyed ones and what stands under them a light yellow green.
  kapok: [0.4, -0.014, -0.22, 0.150], hopea: [0.3, 0.016, -0.30, 0.122], fig: [0.15, 0.000, -0.22, 0.090],
  tier: [0.5, -0.022, -0.20, 0.158], lobed: [0.4, -0.004, -0.32, 0.112],
  palm: [0.5, -0.030, -0.20, 0.155], treefern: [0.5, -0.030, -0.20, 0.165], bamboo: [0.7, -0.040, -0.16, 0.178],
  // The undergrowth: grey olive on dry hills, yellower in a desert, near black with
  // brown in it on a mountain, silver by the sea; in a rainforest's shade a full green.
  maquis: [0.5, -0.034, -0.54, 0.112], rose: [0.4, -0.02, -0.34, 0.110], thorn: [0.7, -0.060, -0.42, 0.126], heath: [0.4, -0.040, -0.44, 0.072], dune: [0.3, 0.006, -0.56, 0.146],
  sapling: [0.5, -0.012, -0.12, 0.120], broadleaf: [0.4, 0.014, -0.16, 0.112], climber: [0.4, 0.004, -0.14, 0.104],
  reed: [0.6, -0.022, -0.34, 0.150],
};

// Leaf colour variants (linear albedo) after Solstice's, from the deep green of
// the shade to the yellow green of young growth, used here as multipliers about their weighted mean so the
// planet palette stays the anchor.
const BROAD = [[0.040, 0.085, 0.016], [0.056, 0.106, 0.020], [0.080, 0.130, 0.024], [0.122, 0.158, 0.029]];
const ROUND = [[0.070, 0.120, 0.020], [0.091, 0.142, 0.022], [0.116, 0.162, 0.028], [0.172, 0.200, 0.030]];
const LANCE = [[0.062, 0.115, 0.024], [0.083, 0.138, 0.028], [0.110, 0.164, 0.034], [0.158, 0.194, 0.042]];
const VARIANTS = {
  beech: BROAD, ash: BROAD, oak: BROAD, robur: BROAD, fagus: BROAD, hazel: BROAD, aspen: ROUND, birch: ROUND, betula: ROUND, willow: LANCE, palm: LANCE, dracaena: LANCE, aloe: LANCE, groundsel: LANCE,
  spruce: [[0.022, 0.050, 0.020], [0.030, 0.062, 0.030], [0.040, 0.075, 0.045], [0.060, 0.085, 0.030]],
  // evergreen: deep greens and the paler green of a new flush, no autumn in it
  fig: [[0.034, 0.080, 0.018], [0.048, 0.100, 0.021], [0.066, 0.122, 0.025], [0.110, 0.160, 0.034]],
  hopea: [[0.034, 0.080, 0.018], [0.048, 0.100, 0.021], [0.066, 0.122, 0.025], [0.110, 0.160, 0.034]],
  kapok: [[0.045, 0.092, 0.019], [0.062, 0.114, 0.022], [0.084, 0.136, 0.027], [0.130, 0.170, 0.036]],
  schefflera: [[0.045, 0.092, 0.019], [0.062, 0.114, 0.022], [0.084, 0.136, 0.027], [0.130, 0.170, 0.036]],
};
function variantMultipliers(kind, weights) {
  const set = VARIANTS[kind] ?? BROAD;
  const total = weights.reduce((a, b) => a + b, 0);
  const mean = [0, 1, 2].map((c) => set.reduce((s, v, i) => s + v[c] * weights[i], 0) / total);
  // keep two thirds of the spread: a palette should vary, not turn to autumn
  return set.map((v) => v.map((x, c) => 1 + (x / mean[c] - 1) * 0.66));
}

// Wood is budgeted against the cards a level draws: `wood` is its share of
// that level's triangles, spent on the thickest stems first (the near level's
// bole comes on top). Stems thinner than `minRadius` are left to the cards.
const LOD = {
  near: {
    sides: (r, trunk) => Math.max(trunk ? 12 : 3, Math.min(trunk ? 24 : 13, Math.round(2 * Math.PI * r / 0.07))),
    step: (r, trunk) => trunk ? Math.min(1.2, Math.max(0.7, r * 3.5)) : r < 0.03 ? 0.75 : 0.6,
    minRadius: 0.004, fine: true, folded: true,
  },
  mid: {
    sides: (r, trunk) => Math.max(trunk ? 8 : 3, Math.min(trunk ? 12 : 8, Math.round(2 * Math.PI * r / 0.2))),
    step: (r) => Math.min(2.5, Math.max(0.6, r * 16)),
    rootStep: 0.6, minRadius: 0.012, collar: true, wood: 0.36, folded: false, upright: 0.3,
  },
  far: {
    sides: (r, trunk) => Math.max(trunk ? 5 : 3, Math.min(5, Math.round(2 * Math.PI * r / 0.4))),
    step: (r) => Math.min(5, Math.max(1.5, r * 30)),
    minRadius: 0.05, wood: 0.25, folded: false, upright: 0.55, flare: 0.3,
  },
  bush: {
    sides: (r) => Math.max(3, Math.min(5, Math.round(2 * Math.PI * r / 0.04))),
    step: (r) => Math.min(0.8, Math.max(0.25, r * 10)),
    minRadius: 0, wood: 0.28, keep: 1, grow: 1, folded: true,
  },
  bushFar: {
    sides: () => 3,
    step: (r) => Math.min(1.5, Math.max(0.6, r * 20)),
    minRadius: 0.012, wood: 0.14, keep: 0.21, grow: 2, folded: false, upright: 0.4,
  },
};
// Undergrowth is rods, for which three to five sides do. One that is all foot has up to `stout`
// of them, and as many rings as that takes.
const stoutness = (level) => level?.stout ? { sides: (r) => Math.max(3, Math.min(level.stout, Math.round(2 * Math.PI * r / 0.055))), step: (r) => Math.min(0.6, Math.max(level.fine ? 0.1 : 0.2, r * (level.fine ? 1.6 : 2.6))) } : null;
// What each level keeps of a crown and how much larger it draws it (keep *
// grow² stays close to the leaf there was), by how the habit thins out
// (`thin`): a crown closed by leaves, the small one of a younger tree, withes
// and fronds, which are too thin to be grown far past the rim, and sprays at
// the ends of open forks, where wood is most of what there is to see.
const THINNING = {
  crown: { near: { wood: 0.45 }, mid: { keep: 0.232, grow: 2.05 }, far: { keep: 0.077, grow: 3.1 } },
  small: { near: { wood: 0.265 }, mid: { keep: 0.19, grow: 2.2 }, far: { keep: 0.063, grow: 3.6 } },
  withes: { near: { wood: 0.5 }, mid: { keep: 0.32, grow: 1.7 }, far: { keep: 0.11, grow: 2.6 } },
  filaments: { near: { wood: 0.52 }, mid: { keep: 0.46, grow: 1.6 }, far: { keep: 0.165, grow: 2.75, upright: 0.3 } },
  // (sprays on one leader hang every way already: turned outwards they were a comb at its edges)
  spire: { near: { wood: 0.45 }, mid: { keep: 0.32, grow: 1.72, upright: 0, wood: 0.32 }, far: { keep: 0.115, grow: 2.6, upright: 0, wood: 0.16 } },
  // heads with sky between them, and storeys: drawn much larger their leaves would close over it
  heads: { near: { wood: 0.45 }, mid: { keep: 0.3, grow: 1.8 }, far: { keep: 0.1, grow: 2.6 } },
  // a few whole fronds or canes: there is nothing to save on them
  fronds: { near: { wood: 0.5 }, mid: { keep: 1, grow: 1.05 }, far: { keep: 0.75, grow: 1.2 } },
  // branches swept up close beside the bole: larger ones would stand out of it
  column: { near: { wood: 0.4 }, mid: { keep: 0.34, grow: 1.7, upright: 0, wood: 0.26 }, far: { keep: 0.13, grow: 2.45, upright: 0, wood: 0.12 } },
  // one level sheet, mostly seen from over it: it has to stay closed
  sheet: { near: { wood: 0.45 }, mid: { keep: 0.33, grow: 1.95, upright: 0.42 }, far: { keep: 0.115, grow: 2.78, upright: 0.5, wood: 0.2 } },
  // stiff tufts on bare wood: the wood is half of what there is to see
  tufts: { near: { wood: 0.5 }, mid: { keep: 0.39, grow: 1.52, upright: 0, wood: 0.42 }, far: { keep: 0.136, grow: 2.3, upright: 0, wood: 0.32 } },
  // an umbrella: a thin sheet of them on bare ribs, and closed when seen from over it
  umbrella: { near: { wood: 0.67 }, mid: { keep: 0.46, grow: 1.46, upright: 0, wood: 0.42 }, far: { keep: 0.153, grow: 2.12, upright: 0.34, wood: 0.15 } },
  rosette: { near: { wood: 0.5 }, mid: { keep: 1, grow: 0.86 }, far: { keep: 0.75, grow: 1.1, upright: 0 } },
  // some great heads, each of them a thing to see by itself
  cabbage: { near: { wood: 0.5 }, mid: { keep: 0.6, grow: 1.22, upright: 0, wood: 0.36 }, far: { keep: 0.34, grow: 1.6, upright: 0, wood: 0.24 } },
  // a few small heads on a great bole, or on arms as stout: the wood is nearly all there is. (And it is
  // walked under: cut short of its twigs it had arms that ended in the air like horns, and heads on nothing)
  bottle: { near: { wood: 0.88 }, mid: { keep: 0.5, grow: 1.4, upright: 0, wood: 0.5 }, far: { keep: 0.29, grow: 1.95, upright: 0, wood: 0.3 } },
  // dead: all of it is wood
  winter: { near: { wood: 0.98 }, mid: { keep: 1, grow: 1, wood: 0.96, minRadius: 0.006 }, far: { keep: 0.5, grow: 1, wood: 0.9, minRadius: 0.02 } },
  bare: { near: { wood: 0.97 }, mid: { keep: 1, grow: 1, wood: 0.94, minRadius: 0.008 }, far: { keep: 0.7, grow: 1.2, wood: 0.85, minRadius: 0.03 } },
  forks: { near: { wood: 0.46 }, mid: { keep: 0.36, grow: 1.58, wood: 0.48 }, far: { keep: 0.2, grow: 1.95, wood: 0.32 } },
};
// From 85 to 160 m a sprig is ten pixels across: a bough in the place of four of them is a ball of
// leaves by itself, whichever way it is drawn. So the middle level has the sprigs of the near one, laid
// flat, as many of them as it can pay for. (What the boughs would have been is in the silhouettes still.)
const SPRIGS = 0.6, COVER = 1.08;
const sprigged = (mid) => { const keep = Math.max(mid.keep, SPRIGS); return { ...mid, keep, grow: Math.max(1, mid.grow * Math.sqrt(COVER * mid.keep / keep)), sprigs: true }; };
const woodBudget = (lod, cards) => Math.round(cards * (lod.folded ? 4 : 2) * lod.wood / (1 - lod.wood));

// The shrub's scatter material does not lift bark as the old tree material
// did (x3.4, E7), so its bark is tinted brighter instead.
const SHRUB_BARK_GAIN = 3.4;
// The great leaves of the forest floor (procgen/blade-grower.js) wear that strip of
// bark, whose fine grain runs across them as their veins do: metres to its whole
// length, and what brings its brightness to that of a sprig's picture.
const BLADE = { rect: BARK_RECT, along: 17, tone: [0.85, 0.89, 0.53] };

function leafHash(seed, index, salt = 0) {
  let h = (Math.imul(index | 0, 374761393) ^ Math.imul((seed | 0) + (salt | 0), 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Select a spatially uniform, silhouette-preserving subset of cards. Every
// occupied 3D crown voxel first contributes its outermost card (locking the
// crown's lobes and branch tips across all LODs); the remaining quota is filled
// uniformly across voxels so no branch is ever skipped periodically. A smaller
// ratio is a prefix of a larger one's order, so levels nest.
function stratifiedOrder(cards, gridRes, center, seed) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const c of cards) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], c.centre[k]); max[k] = Math.max(max[k], c.centre[k]); }
  const buckets = new Map();
  // a spire is cut into more storeys than it is wide, or a short prefix leaves some of them bare
  const storeys = Math.min(8, Math.max(3, Math.round(6 * (max[1] - min[1]) / Math.max(1e-3, max[0] - min[0] + max[2] - min[2]))));
  const cell = (c, k, n) => Math.min(n - 1, Math.max(0, Math.floor((c.centre[k] - min[k]) / Math.max(1e-3, max[k] - min[k]) * n)));
  cards.forEach((c, i) => {
    const key = (cell(c, 0, gridRes) * gridRes + cell(c, 1, gridRes)) * gridRes + cell(c, 2, gridRes);
    const coarse = (cell(c, 1, storeys) * 3 + cell(c, 0, 3)) * 3 + cell(c, 2, 3);
    if (!buckets.has(key)) buckets.set(key, []);
    const d = (c.centre[0] - center[0]) ** 2 + ((c.centre[1] - center[1]) * 0.85) ** 2 + (c.centre[2] - center[2]) ** 2;
    buckets.get(key).push({ i, d, h: leafHash(seed, i, 71), coarse });
  });
  // the first pick of every fine bucket is spread over the coarse grid, outer
  // ones first inside each coarse cell, so a short prefix still spans the whole crown
  const spread = (list) => {
    const groups = new Map();
    for (const e of list) {
      if (!groups.has(e.coarse)) groups.set(e.coarse, []);
      groups.get(e.coarse).push(e);
    }
    const gs = [...groups.values()].map((l) => l.sort((a, b) => (b.d - a.d) || (a.h - b.h)));
    gs.sort((a, b) => a[0].h - b[0].h);
    const out = [];
    for (let k = 0; out.length < list.length; k++) for (const l of gs) if (k < l.length) out.push(l[k]);
    return out;
  };
  const lists = [...buckets.entries()].sort((a, b) => a[0] - b[0]).map(([, l]) => l.sort((a, b) => (b.d - a.d) || (a.h - b.h)));
  const order = [];
  for (let round = 0; ; round++) {
    const roundList = [];
    for (const l of lists) if (round < l.length) roundList.push(l[round]);
    if (!roundList.length) break;
    const ordered = round === 0 ? spread(roundList) : roundList.sort((a, b) => a.h - b.h);
    for (const e of ordered) order.push(e.i);
  }
  return order;
}

function toGeometry(b) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(b.take('pos'), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(b.take('nrm'), 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(b.take('uv'), 2));
  geometry.setAttribute('color', new THREE.BufferAttribute(b.take('col'), 3));
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(b.idx), 1));
  geometry.computeBoundingSphere();
  return geometry;
}

function horizonCard(width, height, impostor, leafColor, crownHeight, footprint) {
  const rect = impostorRect(impostor);
  const position = [], normal = [], uv = [], color = [], index = [];
  for (let k = 0; k < 2; k++) {
    const ax = k === 0 ? 1 : 0, az = k === 0 ? 0 : 1;
    const base = position.length / 3;
    for (const [sx, sy] of [[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]]) {
      position.push(sx * width * ax, sy * height, sx * width * az);
      // Outward-tilted rounded dome normals match the volumetric shading of far
      // crowns across all sun altitudes instead of flashing flat under low light.
      const nx = sx * ax * 0.75, ny = sy > 0.5 ? 0.92 : 0.72, nz = sx * az * 0.75;
      const inv = 1 / Math.hypot(nx, ny, nz);
      normal.push(nx * inv, ny * inv, nz * inv);
      const half = (rect.u1 - rect.u0) * 0.5;
      uv.push(rect.u0 + k * half + (sx + 0.5) * half, rect.v0 + sy * (rect.v1 - rect.v0));
      const vShade = sy > 0.5 ? 1.06 : 0.84;
      color.push(leafColor.r * vShade, leafColor.g * vShade, leafColor.b * vShade);
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const top = crownTopRect(impostor);
  const base = position.length / 3;
  for (const [x, z] of [[-0.5, -0.5], [-0.5, 0.5], [0.5, 0.5], [0.5, -0.5]]) {
    position.push((footprint.x - 0.5 + x * footprint.span) * width, crownHeight,
      (footprint.z + z * footprint.span) * width);
    const inv = 1 / Math.hypot(x * 0.55, 0.95, z * 0.55);
    normal.push(x * 0.55 * inv, 0.95 * inv, z * 0.55 * inv);
    uv.push(top.u0 + (x + 0.5) * (top.u1 - top.u0), top.v0 + (z + 0.5) * (top.v1 - top.v0));
    color.push(leafColor.r * 0.98, leafColor.g * 0.98, leafColor.b * 0.98);
  }
  index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  return geometry;
}

// Each planet bends a species a little: its own trees, not clones.
function varyHabit(h, rng) {
  const vary = (v, amount) => v * (1 + (rng() - 0.5) * amount);
  h.height = vary(h.height, 0.24);
  h.width = vary(h.width, 0.22);
  h.trunk.radius = vary(h.trunk.radius, 0.34);
  const exposure = rng() - 0.5;
  h.bole = Math.max(0, h.bole + exposure * 0.18 * Math.min(1, h.bole * 5));
  if (h.trunk.lean) h.trunk.lean *= 1.28 - 1.72*exposure;
  if (h.trunkTop < .89) h.trunkTop = Math.max(h.bole, h.trunkTop + exposure*.11);
  h.limbs.angle = h.limbs.angle.map((a) => vary(a, 0.14));
  h.limbs.gnarl = Math.max(0, h.limbs.gnarl + (rng() - 0.5) * 0.08);
  h.limbs.upturn = Math.max(0, vary(h.limbs.upturn, 0.4));
  for (const s of h.shoots) {
    s.rest = vary(s.rest, 0.16);
    s.angle = s.angle.map((a) => vary(a, 0.14));
    s.gnarl = Math.max(0, s.gnarl + (rng() - 0.5) * 0.1);
    s.droop = Math.max(0, vary(s.droop, 0.4));
  }
  if (h.crown) {
    h.crown.clumps = vary(h.crown.clumps, 0.2);
    h.crown.crook = vary(h.crown.crook, 0.4);
    h.crown.flat = Math.min(1, vary(h.crown.flat, 0.16));
  }
  h.leaves.size = vary(h.leaves.size, 0.14);
  return h;
}

// What the crown is from straight overhead, for whoever paints woodland on the
// ground or far away: how wide, how much of its disc is leaf, and how much of
// each card the sky can see (`seen`, by card).
function measureCrown(cards, subset, grow, base) {
  const CELL_M = 0.25, COVER = 0.5;
  let reach = 0;
  for (const ci of subset) reach = Math.max(reach, Math.hypot(cards[ci].centre[0], cards[ci].centre[2]) + cards[ci].length * 0.5 * grow);
  const n = Math.max(4, Math.ceil(reach * 2 / CELL_M));
  const cells = Array.from({ length: n * n }, () => []);
  for (const ci of subset) {
    const c = cards[ci], half = Math.max(c.length, c.width) * 0.5 * grow;
    const x0 = Math.max(0, Math.floor((c.centre[0] - half + reach) / CELL_M)), x1 = Math.min(n - 1, Math.floor((c.centre[0] + half + reach) / CELL_M));
    const z0 = Math.max(0, Math.floor((c.centre[2] - half + reach) / CELL_M)), z1 = Math.min(n - 1, Math.floor((c.centre[2] + half + reach) / CELL_M));
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) cells[z * n + x].push(ci);
  }
  const seen = new Float64Array(cards.length);
  let covered = 0;
  const rim = new Float64Array(16);
  cells.forEach((list, k) => {
    if (!list.length) return;
    list.sort((a, b) => cards[b].centre[1] - cards[a].centre[1]);
    let through = 1;
    for (const ci of list) {
      seen[ci] += through * COVER;
      through *= 1 - COVER;
      if (through < 0.02) break;
    }
    const x = (k % n + 0.5) * CELL_M - reach, z = (Math.floor(k / n) + 0.5) * CELL_M - reach;
    covered += 1 - through;
    const sector = Math.floor((Math.atan2(z, x) / (2 * Math.PI) + 0.5) * 16) % 16;
    rim[sector] = Math.max(rim[sector], Math.hypot(x, z));
  });
  const radius = rim.reduce((a, b) => a + b, 0) / 16;
  return {
    base: +base.toFixed(2),
    // mean reach of the leaves over sixteen compass sectors, and the furthest leaf
    radius: +radius.toFixed(2), reach: +reach.toFixed(2),
    // share of the disc of that radius that is leaf from above
    cover: +Math.min(1, covered * CELL_M * CELL_M / Math.max(1e-6, Math.PI * radius * radius)).toFixed(3),
    seen,
  };
}

// Mean of `value(card index)` over the leaves the sky can see.
function overheadMean(seen, value) {
  let sum = 0, total = 0;
  for (let i = 0; i < seen.length; i++) if (seen[i]) { sum += seen[i] * value(i); total += seen[i]; }
  return sum / Math.max(1e-6, total);
}
// The mean light of those leaves, where the leaf reflectances were calibrated:
// a crown keeps its brightness from the air however dark it is inside.
const OVERHEAD_LIGHT = 1.575;
// What a bare leaf sends back of the light that falls on it, beside its colour
// on a card, which stands for a thicket of leaves with their shade on each other.
const BARE_LEAF = 0.6;
// The light of a card that has the whole sky over it.
const FULL_SKY = 1.7;

// Grow one tree. `slot` is its leaves' row in the atlas; `impostor` its slot
// among the whole-tree impostors, or -1 for an individual that shares the
// horizon level of another.
// `climber` is the leaf of what climbs it: { slot, card, leaf (its colour) }.
function growSpecies(name, stage, rng, colors, slot, impostor = -1, variant = undefined, climber = null) {
  const habit = varyHabit(speciesByName(HABITS[name] ?? name, stage, variant), rng), bush = Boolean(habit.shrub);
  const seed = Math.floor(rng() * 1e9);
  // Grown twice from the same seed: once at the habit's written spacing to
  // count the cards that makes, then with the spacing that meets its budget.
  // The trunk and limbs are drawn before any shoot, so both passes share them.
  const grow = (density) => {
    const growRng = makeRng('tree-grow-v3:' + name + ':' + stage + ':' + seed);
    return growPlant(habit, growRng, { sink: habit.sink ?? (bush ? 0.14 : 0.45), density, seed, variant });
  };
  let grown = grow(1);
  if (habit.shoots.length) {
    const ratio = habit.cards / Math.max(1, grown.cards.filter((c) => !c.bough).length);
    if (ratio < 0.93 || ratio > 1.07) {
      const whorled = habit.limbs.whorl > 0 && habit.shoots.length === 1;
      grown = grow(Math.min(3.5, Math.max(0.3, Math.pow(ratio, whorled ? 1 : 1 / Math.min(2, habit.shoots.length)))));
    }
  }
  // (shed: what still hangs there is dead)
  if (habit.leaves.kept) { grown.cards = grown.cards.filter((_, i) => leafHash(seed, i, 97) < habit.leaves.kept); for (const c of grown.cards) c.dry = 1; }
  const plant = grown, { cards } = grown;
  const kind = habit.leaves.card;
  const skin = barkOf(habit.bark), { layer } = skin;

  // crown bounds from the cards
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const c of cards) for (let k = 0; k < 3; k++) {
    lo[k] = Math.min(lo[k], c.centre[k] - c.length * 0.5); hi[k] = Math.max(hi[k], c.centre[k] + c.length * 0.5);
  }
  const crownCenter = { x: (lo[0] + hi[0]) / 2, y: (lo[1] + hi[1]) / 2, z: (lo[2] + hi[2]) / 2 };
  crownCenter.radius = Math.max(0.5, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 0.5);
  const centreArr = [crownCenter.x, crownCenter.y, crownCenter.z];
  const exposure = crownExposure(cards, lo, hi);

  // Leaves stand in clouds, one to a clump or a limb. A card is shaded by the
  // leaf between it and the sky (exposure) and by where it sits in its cloud:
  // the outside and the top are lit, the underside and the middle of the crown
  // are dark. Its normal leans out of both.
  const clouds = new Map(), cloudOf = (card) => card.head ?? card.limb;
  for (const c of cards) {
    const cloud = clouds.get(cloudOf(c)) || { sum: [0, 0, 0], n: 0, r2: 0 };
    for (let k = 0; k < 3; k++) cloud.sum[k] += c.centre[k];
    cloud.n++;
    clouds.set(cloudOf(c), cloud);
  }
  for (const cloud of clouds.values()) cloud.centre = cloud.sum.map((v) => v / cloud.n);
  for (const c of cards) {
    const cloud = clouds.get(cloudOf(c));
    cloud.r2 += (c.centre[0] - cloud.centre[0]) ** 2 + (c.centre[1] - cloud.centre[1]) ** 2 + (c.centre[2] - cloud.centre[2]) ** 2;
    cloud.y2 = (cloud.y2 || 0) + (c.centre[1] - cloud.centre[1]) ** 2;
  }
  const deep = habit.leaves.deep ?? 0.24, open = habit.leaves.open ?? deep;
  for (const [i, c] of cards.entries()) {
    const cloud = clouds.get(cloudOf(c));
    // a cloud of a few cards (a palm frond) is shaded as part of the crown
    const own = cloud.n >= 6;
    const centre = own ? cloud.centre : centreArr;
    const radius = own ? Math.max(0.4, Math.sqrt(cloud.r2 / cloud.n) * 1.6) : crownCenter.radius;
    // (the clouds of a flat crown are flat themselves: the way out of one is that of
    // an ellipsoid, or the top of an umbrella would be lit as the side of a ball)
    const wide = own ? Math.min(2.6, Math.max(1, Math.sqrt((cloud.r2 - cloud.y2) / 2 / Math.max(1e-6, cloud.y2)))) : 1;
    // (and one that bears leaves on its upper side alone has its middle below them all)
    const sunk = own ? (habit.leaves.dome ?? 0) * Math.sqrt(cloud.y2 / cloud.n) : 0;
    const d = [c.centre[0] - centre[0], (c.centre[1] - centre[1] + sunk) * wide, c.centre[2] - centre[2]], far = Math.hypot(d[0], d[1], d[2]);
    const outer = Math.min(1, far / radius);
    const top = Math.min(1, Math.max(0, 0.5 + 0.5 * d[1] / radius));
    const turn = far / Math.max(1e-6, Math.hypot(d[0], d[1] * wide, d[2]));
    c.shade = { centre: wide > 1 ? [c.centre[0] - d[0] * turn, c.centre[1] - d[1] * wide * turn, c.centre[2] - d[2] * turn] : centre, crown: centreArr };
    const out = 0.56 + 0.22 * outer * outer + 0.22 * top;
    c.light = (deep + (1 - deep) * exposure[i]) * out;
    c.sky = (open + (1 - open) * exposure[i]) * out;
    cloud.light = (cloud.light || 0) + c.light / cloud.n; cloud.sky = (cloud.sky || 0) + c.sky / cloud.n;
  }
  // A bough that fills a cloud of leaves is seen between the sprigs of that cloud. As
  // dark as the middle of the crown it hung there as a black board among lit leaves:
  // it is the shaded side of its own cloud instead.
  for (const c of cards) if (c.bough && c.head != null) for (const [k, share] of [['light', 0.62], ['sky', 0.62]]) c[k] = Math.max(c[k], c[k] + (0.8 * clouds.get(cloudOf(c))[k] - c[k]) * share);

  // Bark colour. The bark arrays hold each bark at a luminance of one and in
  // its own hue: the vertex colour is the reflectance of the species, turned
  // toward the planet's trunk colour as far as `colors.barkTint` says.
  const [target, take] = BARK_TONE[habit.bark] || BARK_TONE.oak;
  const lum = Math.max(1e-3, 0.2126 * colors.bark.r + 0.7152 * colors.bark.g + 0.0722 * colors.bark.b);
  const barkColor = bush
    // a bush's stems sit in their own shade: the baked gain stops short of the trees'
    ? colors.bark.clone().multiplyScalar(SHRUB_TONE / lum * SHRUB_BARK_GAIN * 0.6)
    : new THREE.Color(1, 1, 1).lerp(colors.bark.clone().multiplyScalar(1 / lum), colors.barkTint * take).multiplyScalar(target).multiply(new THREE.Color(...skin.dye));
  const woodColor = (p, stem) => {
    const ground = 0.56 + 0.44 * Math.min(1, Math.max(0, (p[1] + 0.35) / 2.8));
    // Wood inside the crown stands in the shade of the leaves over it, and so
    // does the bole below, the more the nearer it comes to them: pale right up
    // to the first leaves it looked sawn off there.
    const reach = Math.max(1, (hi[0] - lo[0]) * 0.5), above = THREE.MathUtils.smoothstep(p[1], lo[1] - 0.6 * reach, lo[1] + 0.18 * (hi[1] - lo[1]));
    const out = Math.min(1, Math.hypot(p[0] - crownCenter.x, p[2] - crownCenter.z) / reach);
    const k = ground * (habit.bare ? 1 : 1 - above * (0.62 - 0.36 * out)) * (stem.order >= 2 ? 0.9 : 1);
    // a pine is orange above where its old bark ends; dead wood has no bark at all
    const { upper } = habit.trunk, high = upper ? THREE.MathUtils.smoothstep(p[1] / habit.height, upper.from, upper.to) : 0;
    const [r, g, b] = stem.tone ?? (high ? upper.tone.map((v) => 1 + (v - 1) * high) : [1, 1, 1]);
    const own = stem.live ? leafColor : barkColor;
    return [own.r * k * r, own.g * k * g, own.b * k * b];
  };

  // card subsets per level, nested; a habit that grew past its budget keeps an
  // even subset, enlarged
  const sprigs = [], boughs = [];
  cards.forEach((c, i) => (c.bough ? boughs : sprigs).push(i));
  const order = stratifiedOrder(sprigs.map((i) => cards[i]), bush ? 8 : 10, centreArr, seed).map((k) => sprigs[k]);
  const nearCount = Math.min(sprigs.length, Math.round(habit.cards * 1.05));
  const nearGrow = Math.sqrt(sprigs.length / nearCount);
  // Drawn from the outside of the crown inwards: the leaves in front of an
  // inner card are then mostly down before it, and the depth test spares its
  // hidden texels the lighting.
  const depthIn = (ci) => {
    const c = cards[ci].centre;
    return (c[0] - crownCenter.x) ** 2 + ((c[1] - crownCenter.y) * 1.1) ** 2 + (c[2] - crownCenter.z) ** 2;
  };
  const inward = (list) => list.sort((a, b) => depthIn(b) - depthIn(a) || a - b);
  const subset = (keep) => inward(order.slice(0, Math.max(8, Math.round(nearCount * keep))));
  // the boughs in the shade are for the near level: from further away the
  // outer leaves, each a whole bough by then, close over them
  const nearSubset = inward([...order.slice(0, nearCount), ...boughs]);

  const { seen, ...crown } = measureCrown(cards, nearSubset, nearGrow, lo[1]);
  const lightGain = OVERHEAD_LIGHT / overheadMean(seen, (ci) => cards[ci].light);
  const mults = variantMultipliers(kind, habit.leaves.variants);
  const leafColor = colors.leaf;
  // A card of a distant level stands for the `grow` squared of them it took the
  // place of, and is as far from the mean of its cloud as the mean of those: at
  // the full spread its crown was cut out of paper in a dozen greens.
  const usual = mults.reduce((sum, m, i) => sum.map((v, k) => v + m[k] * habit.leaves.variants[i]), [0, 0, 0])
    .map((v) => v / habit.leaves.variants.reduce((a, b) => a + b, 0));
  const cardTone = (card, ci, grow = 1) => {
    const own = 1 / grow, m = mults[card.variant].map((v, k) => usual[k] + (v - usual[k]) * own);
    const cloud = clouds.get(cloudOf(card)), light = cloud.light + (card.light - cloud.light) * (0.4 + 0.6 * own);
    const k = (0.99 + (leafHash(seed, ci, 13) - 0.5) * 0.26 * own) * light * lightGain;
    // New growth reads in coherent sprays, even on the reduced silhouettes.
    const hue = (leafHash(seed, ci, 37) - 0.5) * 0.09 * own + (leafHash(seed, cloudOf(card), 59) - 0.5) * 0.24
      + (exposure[ci] - 0.5) * 0.18;
    if (card.hue) return card.hue.map((v) => v * k);   // (what is no leaf has a colour of its own: the head of a reed)
    const [r, g, b] = card.dry ? [leafColor.r, leafColor.g, leafColor.b].map((v, i) => v + (DRY_LEAF[i] - v) * card.dry) : [leafColor.r, leafColor.g, leafColor.b];
    return [r * m[0] * k * (1 + hue), g * m[1] * k, b * m[2] * k * (1 - hue)];
  };
  const tones = cards.map((card, ci) => (seen[ci] ? cardTone(card, ci) : null));
  crown.tint = [0, 1, 2].map((k) => overheadMean(seen, (ci) => tones[ci]?.[k] ?? 0));
  const cardColor = (light, grow) => {
    // (a card is asked for vertex by vertex, and its tone is one)
    let last = -1, c;
    return (card, ci, along) => {
      if (ci !== last) { c = cardTone(card, ci, grow); last = ci; }
      // the sprig's base is deeper in than its tip
      const k = light * (0.78 + 0.26 * along);
      return [c[0] * k, c[1] * k, c[2] * k];
    };
  };

  let collar;
  // what a tree brings up with it when it is blown over: a mesh of its own, for
  // the few that are (a younger or a slighter one bends flat under the ship)
  const plate = !bush && habit.trunk.radius > 0.14 && hi[1] > 8 ? new MeshBuilder() : null;
  // (the bark of a shrub is drawn for rods: round a foot as thick as a barrel it was knitted)
  const build = (lod, keepSubset, light = 1) => {
    const b = new MeshBuilder();
    meshWood(b, plant, habit, {
      sides: lod.sides, step: lod.step, rootStep: lod.rootStep, minRadius: lod.minRadius, fine: lod.fine, collar: lod.collar, flare: lod.flare,
      plate: lod.fine ? plate : null,
      budget: lod.budget ?? woodBudget(lod, keepSubset.length), color: woodColor,
      ...(bush ? { barkRect: BARK_RECT, tileAround: BARK_TILE_AROUND * (lod.stout ? 3.2 : 1), tileAlong: BARK_TILE_ALONG * (lod.stout ? 2.2 : 1) }
        : { bark: skin, skin: plant.dress?.skin }),
    }, seed);
    if (lod.fine) collar = b.collar;
    const cardsFrom = b.count;
    meshCards(b, cards, {
      cells: lod.folded || lod.sprigs ? sprigCells(slot, kind) : boughCells(slot, kind), boughs: boughCells(slot, kind), folded: lod.folded, grow: lod.grow * nearGrow,
      normals: 1 - (1 - habit.leaves.normals) / lod.grow, lift: habit.leaves.lift, color: cardColor(light, lod.grow), upright: lod.upright || 0, blade: BLADE, wood: woodColor,
    }, keepSubset);
    const cardVertices = b.count - cardsFrom;
    if (plant.dress && climber) meshDress(b, plant.dress, { level: lod.level, sprigs: sprigCells(climber.slot, climber.card), boughs: boughCells(climber.slot, climber.card), leaf: climber.leaf.map((v) => v * light), blade: BLADE, wood: woodColor, bark: skin });
    const geometry = toGeometry(b);
    geometry.userData.cardsFrom = cardsFrom;
    geometry.userData.cards = cardVertices;
    return geometry;
  };

  const thin = THINNING[habit.thin ?? (stage === 'tall' ? 'crown' : 'small')];
  const near = { ...LOD.near, ...thin.near, grow: 1, level: 0 }, mid = { ...LOD.mid, ...sprigged(thin.mid), level: 1 }, distant = { ...LOD.far, ...thin.far, level: 2 };
  const geometries = {};
  let midSubset;
  if (bush) {
    geometries.near = build({ ...LOD.bush, ...habit.levels?.near, ...stoutness(habit.levels?.near) }, nearSubset);
    geometries.mid = geometries.near;
    const coarse = { ...LOD.bushFar, ...habit.levels?.far, ...stoutness(habit.levels?.far) };
    midSubset = subset(coarse.keep);
    geometries.far = build(coarse, midSubset);
  } else {
    geometries.near = build(near, nearSubset, LEVEL_LIGHT.near);
    midSubset = subset(mid.keep);
    geometries.mid = build(mid, midSubset, LEVEL_LIGHT.mid);
    geometries.far = build(distant, subset(distant.keep), LEVEL_LIGHT.far);
  }

  if (plate?.count) geometries.plate = toGeometry(plate);
  // Close by, real leaves stand for the cards of the near level, and for those of
  // the middle one, where a small tree has that so soon. A card wears the shade it
  // stands in; a leaf has its colour bare, and how much of the sky reaches it beside that.
  if (habit.leaves.sprig) {
    const { cells } = LEAVES[kind], skyGain = OVERHEAD_LIGHT / overheadMean(seen, (ci) => cards[ci].sky);
    const tableOf = (geometry, list, grow) => leafTable(habit.leaves.sprig, geometry.userData.cardsFrom, geometry === geometries.near ? 6 : 4, cards, list, grow, (card, ci) => {
      const { mean } = cells[card.cell % LEAF_SPRIGS], bare = BARE_LEAF / (card.light * lightGain * (0.2126 * mean[0] + 0.7152 * mean[1] + 0.0722 * mean[2]));
      return { tone: cardTone(card, ci).map((v, k) => v * mean[k] * bare), open: Math.min(1, card.sky * skyGain / FULL_SKY), out: cardOutward(card), lot: leafHash(seed, ci, 71) };
    });
    geometries.near.userData.sprigs = tableOf(geometries.near, nearSubset, nearGrow);
    rootSprigs(geometries.near.userData.sprigs, geometries.near.attributes.position.array, geometries.near.index.array);
    // (where canes stand among them they cannot be told by number)
    if (!bush && geometries.mid.userData.cards === 4 * midSubset.length) geometries.mid.userData.sprigs = tableOf(geometries.mid, midSubset, mid.grow * nearGrow);
  }

  geometries.near.computeBoundingBox();
  const box = geometries.near.boundingBox;
  const height = box.max.y;
  crown.height = +height.toFixed(2);
  const width = 2.2 * Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z);

  const entry = {
    name, stage, slot, height, width, geometries, card: kind, bark: habit.bark, barkLayer: layer, barkColor, leafColor, cards: nearCount,
    trunkRadius: habit.trunk.radius, foot: habit.trunk.roots?.thick ? habit.trunk.roots.height : 0, canes: habit.crown?.form === 'canes', collar, waterline: name === STILT ? WATERLINE - 0.25 : 0,
    leafOpen: 1 / (lightGain * (0.2126 * leafColor.r + 0.7152 * leafColor.g + 0.0722 * leafColor.b)),
    crown, ...(habit.crown?.umbrella ? { solid: true } : {}),   // (its bole and arms are bare, and thick: fillWalls in ./tree-voxels.js)
  };
  if (impostor < 0) return entry;

  // Project a spread of the cards into both side views and overhead so the
  // horizon impostors match far crowns.
  const far = bush ? LOD.bushFar : distant;
  const impostorGrow = (bush ? LOD.bushFar.grow : thin.mid.grow) * nearGrow * 1.5;
  const clumps = subset(Math.max(far.keep, thin.mid.keep * 0.42)).map((ci) => {
    const c = cards[ci];
    const [x, y, z] = c.centre;
    return {
      x: 0.5 + x / width,
      y: Math.min(0.96, Math.max(0.04, y / height)),
      z,
      r: Math.min(0.14, (c.length * impostorGrow * 0.42) / width),
      light: Math.min(1, Math.max(0, 0.45 + 0.5 * (y / height) + z / width)),
    };
  });
  const minX = Math.min(...clumps.map(c => c.x - c.r * 1.22));
  const maxX = Math.max(...clumps.map(c => c.x + c.r * 1.22));
  const minZ = Math.min(...clumps.map(c => c.z / width - c.r * 1.22));
  const maxZ = Math.max(...clumps.map(c => c.z / width + c.r * 1.22));
  const footprint = { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2, span: Math.max(maxX - minX, maxZ - minZ, 0.1) * 1.16 };
  entry.impostor = {
    index: impostor, clumps, footprint,
    trunk: {
      top: Math.min(0.9, lo[1] / height + 0.25),
      halfWidth: Math.max(0.006, habit.trunk.radius / width * 0.6),
    },
  };
  // The overhead projection lies where the crown is widest, so the crossed
  // silhouettes hide its edge from the side (a spire is widest at its foot).
  let widest = 0, wideY = 0, wideN = 0;
  for (const ci of midSubset) widest = Math.max(widest, Math.hypot(cards[ci].centre[0], cards[ci].centre[2]));
  for (const ci of midSubset) {
    const c = cards[ci].centre;
    if (Math.hypot(c[0], c[2]) > widest * 0.7) { wideY += c[1]; wideN++; }
  }
  // Dome-lit crossed cards shade darker than flat up-lit cards; 0.66 matches far crowns.
  geometries.horizon = horizonCard(width, height, impostor,
    leafColor.clone().multiplyScalar(0.66 * (bush ? 1 : LEVEL_LIGHT.far)), wideN ? wideY / wideN : crownCenter.y, footprint);
  return entry;
}

// Palette colours are authored for ground seen from orbit and are far too
// dark for a sunlit leaf. Keep the hue and bring the reflectance to that of
// real foliage (about 0.17 in the green) and bark (about 0.11).
const lift = (color, target) => {
  const lum = Math.max(1e-3, 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b);
  return color.clone().multiplyScalar(target / lum);
};
const LEAF_LIFT = [0.13, 0.13];
// A dead leaf that still hangs: straw, whatever colour the live ones of a world are.
const DRY_LEAF = [0.132, 0.092, 0.05];
// What is left of a leaf's colour in a crown seen from overhead, after the
// sprig's own picture and the shade inside the crown (measureCrown over the
// species of a dozen worlds; they agree to a tenth).
const CROWN_OF_LEAF = [0.45, 0.46, 0.24].map((v) => v * CROWN_DEPTH * LEVEL_LIGHT.far);

// The colour of a wood from above before its trees are grown, for the ground
// that is painted as canopy where trees are too far to draw. buildFlora
// replaces it with the measured colour once the trees exist.
export function estimateCanopyColor(palette) {
  const a = lift(palette.canopy, LEAF_LIFT[0]), b = lift(palette.canopy2, LEAF_LIFT[1]);
  return new THREE.Color((a.r + b.r) * 0.5 * CROWN_OF_LEAF[0], (a.g + b.g) * 0.5 * CROWN_OF_LEAF[1],
    (a.b + b.b) * 0.5 * CROWN_OF_LEAF[2]);
}

const RAIN_CROWN_OF_LEAF = CROWN_OF_LEAF;

// The same for a rainforest, which is its canopy tree and a few emergents.
// treeEntries replaces it with the measured colour when it grows them.
export function estimateRainCanopyColor(palette) {
  const a = leafColorOf('fig', 0, palette, false), b = leafColorOf('kapok', 0, palette, false);
  return new THREE.Color(...[a.r * 0.87 + b.r * 0.13, a.g * 0.87 + b.g * 0.13, a.b * 0.87 + b.b * 0.13]
    .map((v, k) => v * RAIN_CROWN_OF_LEAF[k]));
}

// What a planet grows, before any of it is grown: its kinds, by their number in
// tree-country.js, the pictures of leaves they need, and an order for each tree.
export function planTrees(planet, palette, { names: wanted = null, detail = null } = {}) {
  const alien = ALIEN.has(planet.type), temperate = planet.type === 'lush' || planet.type === 'ocean';
  // the rainforest's own only where the world has one (a tool that chooses the species gets none)
  const rain = Boolean(!wanted && palette.crownRain && hasRainforest(planet));
  const shares = wanted ? Object.fromEntries(wanted.map((name) => [name, [1, 1, 1].map((v) => v / wanted.length)]))
    : temperate ? { ...temperateShares(), [SNAG]: [SNAGS, SNAGS, SNAGS], ...(rain ? rainShares() : {}), ...(planet.landform ? { [STILT]: [0, 0, 0] } : {}) } : planet.type === 'exotic' ? strangeWoods(planet).shares : TYPE_TREES[planet.type] || DEFAULT_TREES;
  const kinds = [], styles = [], weights = [];
  Object.entries(shares).forEach(([name, share], nth) => {
    const index = KINDS.indexOf(name), jungle = index >= RAIN_KIND, own = alien && name === SNAG ? 'bones' : name, card = speciesByName(HABITS[own] ?? own).leaves.card;
    // kinds with the same sort of leaf have it from the same pictures
    let slot = styles.indexOf(card); if (slot < 0) { slot = styles.length; styles.push(card); weights.push(0); }
    if (slot >= SLOT_SHRUB) throw new Error('more kinds of leaf than the atlas holds');
    weights[slot] += Math.max(...share, 0.02) * (jungle ? 0.4 : 1);
    kinds[index] = { index, nth, name, form: own, share, slot, rain: jungle, storey: STOREY[name] || 1,
      colors: { bark: palette.trunk.clone(), barkTint: alien ? 0.85 : 0.3, leaf: leafColorOf(own, nth, palette, alien) } };
  });
  styles[SLOT_SHRUB] = speciesByName('bush').leaves.card;
  // (every world has shrubs, and theirs is one small sheet)
  weights[SLOT_SHRUB] = 1;
  const slotFor = (card) => { let slot = styles.indexOf(card); if (slot < 0) { slot = styles.findIndex((style) => !style); if (slot < 0) slot = styles.length; styles[slot] = card; } weights[slot] = Math.max(weights[slot] ?? 0, 0.2); return slot; };
  // (the other kinds wear what the trees wear, or have one of the sheets that are left)
  const strange = alien && !wanted ? STRANGE_UNDERGROWTH.map(([name, variant], k) => ({ key: k ? `${name}:${variant}` : 'bush', name, stage: 'tall', variant, seed: `${planet.seed}:tree-v3:${name}:${variant}`,
    slot: slotFor(speciesByName(name, 'tall', variant).leaves.card), impostor: -1, bark: palette.trunk.toArray(), barkTint: 1, leaf: leafColorOf(name, k, palette, true).toArray() })) : null;
  const brush = strange ? strange.slice(1) : !temperate || wanted ? [] : [...UNDERGROWTH, ...(rain ? RAIN_UNDERGROWTH : [])].flatMap((name) => SPECIES[name].individuals.map((_, variant) => {
    const { card } = speciesByName(name, 'tall', variant).leaves;
    let slot = styles.indexOf(card); if (slot < 0) { slot = styles.findIndex((style) => !style); if (slot < 0) throw new Error('more kinds of leaf than the atlas holds'); styles[slot] = card; weights[slot] = 0; }
    weights[slot] = Math.max(weights[slot], 0.2);
    return { key: `${name}:${variant}`, name, stage: 'tall', variant, seed: `${planet.seed}:tree-v3:${name}${variant ? ':' + variant : ''}`, slot, impostor: -1, bark: palette.trunk.toArray(), barkTint: 1, leaf: leafColorOf(name, 0, palette, alien).toArray() };
  }));
  // the two commonest of its woods, for whoever draws no more than that
  const first = kinds.filter((kind) => kind && !kind.rain).sort((a, b) => b.share[0] - a.share[0]).slice(0, 2);
  const plan = { seed: planet.seed, kinds, styles, weights, first, brush, rain: rain ? { canopy: palette.crownRain } : null,
    climber: rain ? { slot: styles.indexOf(CLIMBER), card: CLIMBER, leaf: leafColorOf('climber', 0, palette, alien).toArray() } : null };
  const shrub = strange ? strange[0] : { key: 'bush', name: 'bush', stage: 'tall', seed: planet.seed + ':tree-v3:bush', slot: SLOT_SHRUB, impostor: -1, bark: palette.trunk.toArray(), barkTint: 1,
    leaf: lift(palette.canopy.clone().lerp(palette.canopy2, 0.45).offsetHSL(-0.01, -0.05, 0), 0.125).toArray() };
  const orders = [shrub, ...first.map((kind) => orderOf(plan, kind, 0, 'tall', 0))];
  if (detail === 'full' || detail === 'lean') for (const kind of kinds) if (kind) for (const { group, stage, life } of rosterOf(kind, detail)) orders.push(orderOf(plan, kind, group, stage, life));
  if (detail === 'full' || detail === 'lean') orders.push(...brushOf(plan, detail));
  plan.orders = [...new Map(orders.map((order) => [order.key, order])).values()];
  return plan;
}

export function rosterOf(kind, detail) {
  const plan = ROSTER[detail] || ROSTER.full, trees = [];
  (plan[kind.form ?? kind.name] || plan.common).forEach(([stage, stages, which], group) => {
    const lives = Array.isArray(which) ? which : Array.from({ length: which }, (_, k) => k);
    lives.forEach((life, variant) => trees.push({ group, stage, stages, count: lives.length, variant, life }));
  });
  return trees;
}

// (a low-end machine has one of each kind of undergrowth)
const brushOf = ({ brush }, detail) => brush.filter(({ variant }) => !variant || detail !== 'lean');
// All that it takes to grow one tree, as plain data
function orderOf(plan, kind, group, stage, variant) {
  let { leaf } = kind.colors;
  // a young tree stands in the shade of the wood: thin leaves of a deeper green
  if (stage === 'young') leaf = leaf.clone().offsetHSL(0.008, 0, 0).multiplyScalar(0.86);
  if (kind.rain && variant > 0) leaf = leaf.clone().offsetHSL(...RAIN_VARIANT_TONE[(variant - 1) % RAIN_VARIANT_TONE.length]);
  return { key: `${kind.index}:${stage}:${variant}`, name: kind.form, stage, variant, seed: `${plan.seed}:tree-v3:${kind.form}:${stage}:${variant}`, slot: kind.slot,
    // one horizon level a species, drawn for every tree of it (treeEntries)
    impostor: variant === 0 && group === 0 ? kind.nth : -1, bark: kind.colors.bark.toArray(), barkTint: kind.colors.barkTint, leaf: leaf.toArray(), climber: kind.rain || kind.form === 'stilt' ? plan.climber : null };
}
export const growOrder = ({ name, stage, variant, seed, slot, impostor, bark, barkTint, leaf, climber }) =>
  growSpecies(name, stage, makeRng(seed), { bark: new THREE.Color(...bark), barkTint, leaf: new THREE.Color(...leaf) }, slot, impostor, variant, climber);

// A tree as plain data, to be sent from the thread that grew it; and back.
export function packTree(entry) {
  const packed = new Map(), buffers = [];
  const pack = (geometry) => {
    if (!packed.has(geometry)) {
      const attributes = Object.fromEntries(Object.entries(geometry.attributes).map(([name, a]) => { buffers.push(a.array.buffer); return [name, { array: a.array, itemSize: a.itemSize }]; }));
      buffers.push(geometry.index.array.buffer);
      const { boundingSphere: ball, boundingBox: box, userData: { sprigs } } = geometry;
      // (the table of its real leaves is a texture, which does not travel: its numbers do)
      const leaves = sprigs && { ...sprigs, texture: null, table: { data: sprigs.texture.image.data, width: sprigs.texture.image.width, height: sprigs.texture.image.height } };
      if (leaves) buffers.push(leaves.table.data.buffer, leaves.places.buffer);
      packed.set(geometry, { attributes, index: geometry.index.array, ball: [...ball.center.toArray(), ball.radius], box: box && [box.min.toArray(), box.max.toArray()], leaves });
    }
    return packed.get(geometry);
  };
  return { buffers, tree: { ...entry, barkColor: entry.barkColor.toArray(), leafColor: entry.leafColor.toArray(),
    geometries: Object.fromEntries(Object.entries(entry.geometries).map(([level, geometry]) => [level, pack(geometry)])) } };
}
export function unpackTree(tree) {
  const known = new Map();
  const unpack = (packed) => {
    if (!known.has(packed)) {
      const geometry = new THREE.BufferGeometry();
      for (const [name, { array, itemSize }] of Object.entries(packed.attributes)) geometry.setAttribute(name, new THREE.BufferAttribute(array, itemSize));
      geometry.setIndex(new THREE.BufferAttribute(packed.index, 1));
      geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(...packed.ball), packed.ball[3]);
      if (packed.box) geometry.boundingBox = new THREE.Box3(new THREE.Vector3(...packed.box[0]), new THREE.Vector3(...packed.box[1]));
      if (packed.leaves) {
        const { table: { data, width, height }, ...sprigs } = packed.leaves;
        geometry.userData.sprigs = { ...sprigs, texture: Object.assign(new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType), { name: `leaf table ${sprigs.kind}`, needsUpdate: true }) };
      }
      known.set(packed, geometry);
    }
    return known.get(packed);
  };
  return { ...tree, barkColor: new THREE.Color(...tree.barkColor), leafColor: new THREE.Color(...tree.leafColor),
    geometries: Object.fromEntries(Object.entries(tree.geometries).map(([level, packed]) => [level, unpack(packed)])) };
}

// The colour of one species' lit leaves on this planet.
function leafColorOf(name, index, palette, alien) {
  const [second, turn, saturation, reflectance] = LEAF_TONE[name] || LEAF_TONE.oak;
  // an alien world's two canopy colours are far apart: its commonest kind has the one, and the
  // next goes only half the way to the other, or it looks brought there from elsewhere
  const base = alien ? palette.canopy.clone().lerp(palette.canopy2, index % 2 ? 0.5 : 0)
    : palette.canopy.clone().lerp(palette.canopy2, second).offsetHSL(turn, saturation, 0);
  return lift(base, reflectance);
}

function entryOf(trees, kind, group, stage, variant) {
  const order = orderOf(trees, kind, group, stage, variant), { key } = order;
  if (!trees.grown.has(key)) {
    const entry = trees.raised?.get(key) || growOrder(order);
    Object.assign(entry, { kind: kind.index, variant, atlas: trees.atlas });
    const mean = trees.atlas.userData.cellMean[entry.slot];
    entry.crown.color = entry.crown.tint.map((v, k) => +(v * mean[k] * CROWN_DEPTH * LEVEL_LIGHT.far).toFixed(4));
    if (entry.impostor && entry.impostor.index < IMPOSTORS) paintImpostors(trees.atlas, entry.impostor.index, entry);
    trees.grown.set(key, entry);
  }
  return trees.grown.get(key);
}

// Everything is a pure function of the planet seed.
// `names` overrides the choice of species (tools): they grow by share alone.
// `nursery` is what threads have grown of them already (./tree-nursery.js).
export function buildTreeSpecies(planet, palette, { names = null, nursery = null } = {}) {
  const plan = nursery?.plan ?? planTrees(planet, palette, { names }), { kinds, styles, weights, rain } = plan;
  const atlas = createTreeAtlas(planet.intSeed | 0, styles, weights);
  const trees = { seed: planet.seed, kinds, atlas, brush: plan.brush, climber: plan.climber, grown: new Map(), raised: nursery?.grown ?? null, entries: null,
    // the colour of the rainforest from above, for the ground painted as its canopy
    rain, room: strangeRoom(planet) };
  trees.species = plan.first.map((kind) => entryOf(trees, kind, 0, 'tall', 0));
  trees.shrub = trees.raised?.get('bush') || growOrder(plan.orders[0]);
  shadeShrub(trees, trees.shrub);
  return trees;
}
function shadeShrub(trees, entry) {
  const mean = trees.atlas.userData.cellMean[entry.slot];
  entry.crown.color = entry.crown.tint.map((v, k) => +(v * mean[k]).toFixed(4));
  return entry;
}

// The undergrowth of the planet: hazel first, then every individual of every other
// kind it has, `name` and `variant` (of `variants`) saying which. All of one format:
// levels near and far, and near again as `mid`, what pictures are taken of.
export function shrubEntries(trees, detail = trees.detail ?? 'full') {
  return trees.shrubs ??= [trees.shrub, ...brushOf(trees, detail).map((order) => Object.assign(shadeShrub(trees, trees.raised?.get(order.key) || growOrder(order)),
    { variant: order.variant, variants: detail === 'lean' ? 1 : SPECIES[order.name].individuals.length, atlas: trees.atlas }))];
}

// Every tree of the planet's roster, grown on the first call: what the tree
// field draws. `detail` is 'full' or 'lean' (fewer individuals, for a low-end
// machine). Each entry says which trees it stands for: `kind` (species),
// `stages` (bits of STAGES) and `variant` of `variants` individuals; `share`
// is the most of a wood's trees it can be, which sizes the field's buffers.
// The individuals of one stage change level of detail as one tree would, by
// `lodWidth`. The first entry of a species also has the horizon level, which
// stands for all its stages: `stageScale` is the width then the height of the
// half grown and the young tree beside its own.
export function treeEntries(trees, detail = 'full') {
  if (!trees.entries || trees.detail !== detail) {
    const started = globalThis.performance?.now() ?? 0;
    trees.detail = detail;
    trees.entries = [];
    for (const kind of trees.kinds) {
      if (!kind) continue;
      for (const { group, stage, stages, count, variant, life } of rosterOf(kind, detail)) {
        const span = STAGES.reduce((sum, _, bit) => sum + (stages >> bit & 1 ? Math.max(STAGE_SHARE.open[bit], STAGE_SHARE.wood[bit]) : 0), 0);
        const entry = entryOf(trees, kind, group, stage, life);
        Object.assign(entry, {
          group, stages, variant, variants: count, kindShare: Math.min(1, Math.max(...kind.share) * 1.6),
          share: Math.min(1, Math.max(...kind.share) * 1.6) * Math.min(1, span),
          lodWidth: entryOf(trees, kind, group, stage, 0).width,
        });
        trees.entries.push(entry);
      }
    }
    for (const entry of trees.entries) {
      if (!entry.geometries.horizon) continue;
      const at = (bit) => trees.entries[entryFor(trees, entry.kind, bit, 0)];
      entry.stageScale = [at(1).lodWidth / entry.lodWidth, at(2).lodWidth / entry.lodWidth,
        at(1).height / entry.height, at(2).height / entry.height];
    }
    if (trees.rain) {
      // the far canopy of the rainforest takes the colour of the trees that were grown
      const sum = [0, 0, 0];
      let weight = 0;
      for (const entry of trees.entries) {
        if (!trees.kinds[entry.kind].rain || !entry.geometries.horizon) continue;
        // (what stands under the others is hardly seen from there)
        const w = trees.kinds[entry.kind].share[0] * entry.crown.radius ** 2 * (trees.kinds[entry.kind].storey > 1 ? 0.05 : 1);
        for (let k = 0; k < 3; k++) sum[k] += entry.crown.color[k] * w;
        weight += w;
      }
      if (weight > 0) trees.rain.canopy.setRGB(sum[0] / weight, sum[1] / weight, sum[2] / weight);
    }
    shrubEntries(trees);
    trees.raised = null;
    trees.buildMs = (globalThis.performance?.now() ?? 0) - started;
  }
  return trees.entries;
}

export function disposeTreeSpecies(trees) {
  if (!trees) return;
  const seen = new Set();
  for (const entry of [...trees.grown.values(), trees.shrub, ...trees.shrubs ?? []]) {
    for (const geometry of Object.values(entry.geometries)) {
      if (seen.has(geometry)) continue;
      seen.add(geometry);
      geometry.userData.sprigs?.texture.dispose();
      geometry.dispose();
    }
  }
  disposeTreeImpostors(trees);
  disposeCanopy(trees);
  releaseTreeAtlas(trees.atlas);
}

// (trees3 lab only: not part of any change that is handed over)
export { growSpecies, leafColorOf, LEAF_TONE, BARK_TONE, VARIANTS };
