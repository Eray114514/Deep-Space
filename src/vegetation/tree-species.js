// The trees of one planet. A world grows a handful of species (./procgen/species.js
// has their habits): two broad-crowned ones that make its woods, a pioneer
// that takes the edges and a conifer that takes the heights. Each is grown
// at three stages of its life, and the mature stage several times over from
// different seeds, so a wood is not one tree repeated. Every tree so grown is
// an `entry`, meshed at four silhouette-locked levels of detail that share
// its exact skeleton and deterministic per-card colours, so it never morphs,
// changes silhouette, or shifts tint as you approach:
//
//   near      trunk, limbs and shoots as tubes; every sprig card, folded
//   mid       trunk, limbs and the thickest shoots; a spatially stratified
//             33% of the cards, each 1.62x the size
//   far       trunk and limbs; a nested 11% of the cards, each 2.6x the size
//   horizon   crossed dome-lit silhouettes and an overhead crown projection
//             (one for all the trees of a species; the WebGL renderer's
//             furthest level. The GPU-planted field draws pictures of the
//             far mesh instead: ./tree-impostor.js)
//
// Every level is one indexed geometry (wood has u < 0 and wears the tiling
// bark of ./bark-library.js, foliage has u >= 0.5 in the atlas; vertex colours
// carry the species tint) so the tree field instances it in one draw.
//
// buildTreeSpecies grows what every renderer needs at once: the first mature
// tree of the two commonest species, and the shrub. treeEntries grows the
// rest for the tree field, when it is asked for.
//
// A temperate world with a rainforest (planet.rainforestAt) grows three more
// species for it, after the four of its temperate woods: RAIN_TREES.

import * as THREE from 'three';
import { makeRng } from '../rng.js';
import {
  BARK_TILE_ALONG, BARK_TILE_AROUND, CELL_SHRUB, IMPOSTORS,
  barkRect, cellRect, createTreeAtlas, crownTopRect, impostorRect, paintImpostors, paintSprig, sprigWings,
} from './tree-atlas.js';
import { BARKS, barkLayer } from './bark-catalog.js';
import { disposeTreeImpostors } from './tree-impostor.js';
import { speciesByName } from './procgen/species.js';
import { crownExposure } from './procgen/crown-light.js';
import { growPlant, layoutCards, MeshBuilder, meshCards, meshWood } from './procgen/tree-grower.js';

// The species a world of each type grows, commonest first: the first of
// `pick` not already taken. `share` is how much of the trees it is in the
// heart of a wood, at its edge and in open country, and high up.
const TYPE_TREES = {
  lush: [
    { pick: ['oak', 'beech', 'ash'], share: [0.46, 0.26, 0.16] },
    { pick: ['beech', 'ash', 'oak'], share: [0.30, 0.14, 0.14] },
    { pick: ['birch', 'aspen'], share: [0.12, 0.44, 0.20] },
    { pick: ['pine'], share: [0.12, 0.16, 0.50] },
  ],
  ocean: [
    { pick: ['ash', 'willow', 'oak'], share: [0.44, 0.28, 0.2] },
    { pick: ['willow', 'oak', 'beech'], share: [0.30, 0.22, 0.1] },
    { pick: ['aspen', 'birch'], share: [0.14, 0.36, 0.2] },
    { pick: ['pine'], share: [0.12, 0.14, 0.5] },
  ],
  toxic: [
    { pick: ['frond'], share: [0.6, 0.5, 0.4] },
    { pick: ['aspen', 'ash'], share: [0.4, 0.5, 0.6] },
  ],
  exotic: [
    { pick: ['frond'], share: [0.6, 0.6, 0.3] },
    { pick: ['pine', 'aspen'], share: [0.4, 0.4, 0.7] },
  ],
};
const DEFAULT_TREES = [
  { pick: ['oak', 'ash'], share: [0.6, 0.5, 0.3] },
  { pick: ['pine', 'aspen'], share: [0.4, 0.5, 0.7] },
];
const ALIEN = new Set(['toxic', 'exotic']);

// The trees of a rainforest, in the order of their species index from
// RAIN_KIND up: the emergent that stands a storey over everything else, the
// broadleaf that makes the canopy, and the palm of the gaps, the edges and the
// shade. `share` is of the rainforest's trees inside a wood and outside one;
// `sort` are the same as thresholds on a tree's roll, which the tree field
// (vegetation-placement-wgsl.js) and surface-cells.js both sort by.
export const RAIN_KIND = 4;
const RAIN_SHARE = { kapok: [0.055, 0], fig: [0.785, 0.4], palm: [0.16, 0.6] };
export const RAIN_TREES = {
  names: Object.keys(RAIN_SHARE),
  sort: [0, 1].map((where) => {
    const [first, second] = Object.values(RAIN_SHARE).map((share) => share[where]);
    return [first, first + second];
  }),
  // A rainforest tree varies less in size than a temperate one: the canopy is
  // one storey and the emergents another, not every height between.
  scale: [0.86, 1.14],
  // How far up each the canopy round it stands, as a share of its own height:
  // an emergent's crown is clear of it in the sun, a palm is wholly under it.
  storey: { kapok: 0.6, palm: 2.2 },
};
// The individuals of a rainforest species differ a little in the green of
// their leaves (hue, saturation, lightness for each after the first): its
// canopy is one species nearly everywhere, and is still not one colour.
const RAIN_VARIANT_TONE = [[-0.014, -0.05, 0.012], [0.01, 0.03, -0.01]];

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
// stages of life it stands for, how many individuals]. A world's commonest
// tree gets the most individuals. `lean` is the short list of a low-end machine.
export const STAGES = ['tall', 'mid', 'young'];
const ROSTER = {
  full: [
    [['tall', 1, 3], ['mid', 2, 2], ['young', 4, 1]],
    [['tall', 1, 2], ['mid', 2, 1], ['young', 4, 1]],
    [['tall', 1, 2], ['mid', 2, 1], ['young', 4, 1]],
    [['tall', 1, 2], ['mid', 2, 1], ['young', 4, 1]],
    // the rainforest's: emergent, canopy, palm
    [['tall', 1, 2], ['mid', 6, 1]],
    [['tall', 1, 2], ['mid', 2, 1], ['young', 4, 1]],
    [['tall', 3, 1], ['young', 4, 1]],
  ],
  lean: [
    [['tall', 1, 1], ['mid', 6, 1]],
    [['tall', 7, 1]],
    [['tall', 3, 1], ['young', 4, 1]],
    [['tall', 7, 1]],
    [['tall', 7, 1]],
    [['tall', 1, 1], ['mid', 6, 1]],
    [['tall', 7, 1]],
  ],
};
// The share of trees at each stage of life: in open country, and in a closed
// wood. vegetation-placement-wgsl.js and surface-cells.js draw from the same.
export const STAGE_SHARE = { open: [0.66, 0.2, 0.14], wood: [0.74, 0.16, 0.10] };

// Mean reflectance of each bark style, and how far it takes the planet's own
// trunk colour (a birch stays pale whatever the rock it grows on).
const BARK_TONE = {
  oak: [0.105, 1], ash: [0.11, 1], willow: [0.12, 1], pine: [0.095, 1], birch: [0.26, 0.35], beech: [0.165, 0.7],
  fir: [0.105, 0.8], ringed: [0.15, 1],
  // a kapok's bole is pale grey whatever it stands on
  smooth: [0.2, 0.4],
};
// What the old painted atlas and its gain made of a bark tint: the shrub's
// stems still go that way (BARK_TONE above is for bark in the bark arrays).
const SHRUB_TONE = 0.13;

// The leaves of each species beside the planet's two canopy colours: how far
// toward the second, a turn of hue (toward yellow is negative on a green
// world), a change of saturation, and the reflectance of a lit leaf.
const LEAF_TONE = {
  oak: [0, 0, 0, 0.16], ash: [1, 0, 0, 0.165], beech: [0.35, -0.014, 0.05, 0.185],
  birch: [0.8, -0.034, 0.02, 0.2], aspen: [1, -0.02, 0, 0.19], pine: [0.2, 0.03, -0.08, 0.125],
  willow: [0.7, -0.024, -0.02, 0.18], frond: [0, 0, 0, 0.17],
  // A rainforest is a deeper, more saturated green than a temperate wood, and
  // darker: its canopy most of all, the emergents over it a little lighter,
  // its palms a yellower green.
  kapok: [0.5, -0.012, 0.08, 0.172], fig: [0.15, 0.016, 0.14, 0.128], palm: [0.5, -0.02, 0.12, 0.165],
};

// Solstice's leaf colour variants (linear albedo), deep green to the first
// autumn yellow, used here as multipliers about their weighted mean so the
// planet palette stays the anchor.
const BROAD = [[0.040, 0.085, 0.016], [0.060, 0.110, 0.020], [0.095, 0.135, 0.025], [0.200, 0.150, 0.030]];
const ROUND = [[0.070, 0.120, 0.020], [0.095, 0.145, 0.022], [0.120, 0.160, 0.030], [0.300, 0.220, 0.030]];
const VARIANTS = {
  broadleaf: BROAD, ash: BROAD, oak: BROAD, round: ROUND, aspen: ROUND, birch: ROUND,
  needle: [[0.022, 0.050, 0.020], [0.030, 0.062, 0.030], [0.040, 0.075, 0.045], [0.060, 0.085, 0.030]],
  frond: [[0.062, 0.115, 0.024], [0.085, 0.140, 0.028], [0.115, 0.165, 0.036], [0.230, 0.205, 0.045]],
  // evergreen: deep greens and the paler green of a new flush, no autumn in it
  tropical: [[0.034, 0.080, 0.018], [0.048, 0.100, 0.021], [0.066, 0.122, 0.025], [0.110, 0.160, 0.034]],
  palmate: [[0.045, 0.092, 0.019], [0.062, 0.114, 0.022], [0.084, 0.136, 0.027], [0.130, 0.170, 0.036]],
};
function variantMultipliers(kind, weights) {
  const set = VARIANTS[kind] || VARIANTS.broadleaf;
  const total = weights.reduce((a, b) => a + b, 0);
  const mean = [0, 1, 2].map((c) => set.reduce((s, v, i) => s + v[c] * weights[i], 0) / total);
  // keep 80% of the spread: an alien palette should vary, not turn to autumn
  return set.map((v) => v.map((x, c) => 1 + (x / mean[c] - 1) * 0.8));
}

// Wood is budgeted against the cards a level draws: `wood` is its share of
// that level's triangles, spent on the thickest stems first. Stems thinner
// than `minRadius` are left to the cards.
const LOD = {
  near: {
    sides: (r, trunk) => Math.max(trunk ? 12 : 3, Math.min(trunk ? 24 : 12, Math.round(2 * Math.PI * r / 0.085))),
    step: (r, trunk) => trunk ? Math.min(1.2, Math.max(0.7, r * 3.5)) : Math.min(0.8, Math.max(0.3, r * 8)),
    rootStep: 0.2, minRadius: 0, wood: 0.42, lumps: true, keep: 1, grow: 1, folded: true,
  },
  mid: {
    sides: (r, trunk) => Math.max(trunk ? 8 : 3, Math.min(trunk ? 12 : 8, Math.round(2 * Math.PI * r / 0.2))),
    step: (r) => Math.min(2.5, Math.max(0.6, r * 16)),
    rootStep: 0.6, minRadius: 0.012, wood: 0.36, lumps: false, keep: 0.33, grow: 1.62, folded: false, grid: 10, upright: 0.3,
  },
  far: {
    sides: (r, trunk) => Math.max(trunk ? 5 : 3, Math.min(5, Math.round(2 * Math.PI * r / 0.4))),
    step: (r) => Math.min(5, Math.max(1.5, r * 30)),
    minRadius: 0.05, wood: 0.25, lumps: false, keep: 0.11, grow: 2.6, folded: false, grid: 7, upright: 0.55, flare: 0.3,
  },
  bush: {
    sides: (r) => Math.max(3, Math.min(5, Math.round(2 * Math.PI * r / 0.04))),
    step: (r) => Math.min(0.8, Math.max(0.25, r * 10)),
    minRadius: 0, wood: 0.28, lumps: false, keep: 1, grow: 1, folded: true,
  },
  bushFar: {
    sides: () => 3,
    step: (r) => Math.min(1.5, Math.max(0.6, r * 20)),
    minRadius: 0.012, wood: 0.14, lumps: false, keep: 0.21, grow: 2, folded: false, grid: 6, upright: 0.4,
  },
};
const woodBudget = (lod, cards) => Math.round(cards * (lod.folded ? 4 : 2) * lod.wood / (1 - lod.wood));

// The shrub's scatter material does not lift bark as the old tree material
// did (x3.4, E7), so its bark is tinted brighter instead.
const SHRUB_BARK_GAIN = 3.4;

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
  cards.forEach((c, i) => {
    const g = [0, 1, 2].map((k) => Math.min(gridRes - 1, Math.max(0,
      Math.floor(((c.centre[k] - min[k]) / Math.max(1e-3, max[k] - min[k])) * gridRes))));
    const key = (g[0] * gridRes + g[1]) * gridRes + g[2];
    const coarse = g.reduce((k, v) => k * 3 + Math.floor(v * 3 / gridRes), 0);
    if (!buckets.has(key)) buckets.set(key, []);
    const d = (c.centre[0] - center[0]) ** 2 + ((c.centre[1] - center[1]) * 0.85) ** 2 + (c.centre[2] - center[2]) ** 2;
    buckets.get(key).push({ i, d, h: leafHash(seed, i, 71), coarse });
  });
  // the first pick of every fine bucket is spread over the coarse 3x3x3 grid, outer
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
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(b.nrm, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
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
  h.trunk.radius = vary(h.trunk.radius, 0.2);
  h.bole = Math.max(0, h.bole + (rng() - 0.5) * 0.06 * Math.min(1, h.bole * 5));
  h.limbs.angle = h.limbs.angle.map((a) => vary(a, 0.14));
  h.limbs.gnarl = Math.max(0, h.limbs.gnarl + (rng() - 0.5) * 0.08);
  h.limbs.upturn = Math.max(0, vary(h.limbs.upturn, 0.4));
  for (const s of h.shoots) {
    s.rest = vary(s.rest, 0.16);
    s.angle = s.angle.map((a) => vary(a, 0.14));
    s.gnarl = Math.max(0, s.gnarl + (rng() - 0.5) * 0.1);
    s.droop = Math.max(0, vary(s.droop, 0.4));
  }
  h.leaves.size = vary(h.leaves.size, 0.14);
  return h;
}

// What the crown is from straight overhead, for whoever paints woodland on the
// ground or far away: how wide, how much of its disc is leaf, and the mean
// vertex tint of the leaves the sky can see. buildTreeSpecies multiplies the
// tint by the sprig cell's own mean colour and stores the albedo as `color`.
function measureCrown(cards, subset, grow, tone, base, height) {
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
  const sum = [0, 0, 0];
  let seen = 0, covered = 0;
  const rim = new Float64Array(16);
  cells.forEach((list, k) => {
    if (!list.length) return;
    list.sort((a, b) => cards[b].centre[1] - cards[a].centre[1]);
    let through = 1;
    for (const ci of list) {
      const w = through * COVER, t = tone(cards[ci], ci);
      sum[0] += t[0] * w; sum[1] += t[1] * w; sum[2] += t[2] * w; seen += w;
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
    height: +height.toFixed(2), base: +base.toFixed(2),
    // mean reach of the leaves over sixteen compass sectors, and the furthest leaf
    radius: +radius.toFixed(2), reach: +reach.toFixed(2),
    // share of the disc of that radius that is leaf from above
    cover: +Math.min(1, covered * CELL_M * CELL_M / Math.max(1e-6, Math.PI * radius * radius)).toFixed(3),
    tint: sum.map((v) => v / Math.max(1e-6, seen)),
  };
}

// Grow one tree. `cell` is its sprig's cell in the atlas; `impostor` its slot
// among the whole-tree impostors, or -1 for an individual that shares the
// horizon level of another.
function growSpecies(name, stage, rng, colors, cell, impostor = -1) {
  const bush = name === 'bush';
  const habit = varyHabit(speciesByName(name, stage), rng);
  const seed = Math.floor(rng() * 1e9);
  // Grown twice from the same seed: once at the habit's written spacing to
  // count the cards that makes, then with the spacing that meets its budget.
  // The trunk and limbs are drawn before any shoot, so both passes share them.
  const grow = (density) => {
    const growRng = makeRng('tree-grow-v3:' + name + ':' + stage + ':' + seed);
    const plant = growPlant(habit, growRng, { sink: bush ? 0.14 : 0.45, density, seed });
    return { plant, cards: layoutCards(plant, habit, growRng) };
  };
  let grown = grow(1);
  if (habit.shoots.length) {
    const ratio = habit.cards / Math.max(1, grown.cards.length);
    if (ratio < 0.93 || ratio > 1.07) {
      const whorled = habit.limbs.whorl > 0 && habit.shoots.length === 1;
      grown = grow(Math.min(3.5, Math.max(0.3, Math.pow(ratio, whorled ? 1 : 1 / Math.min(2, habit.shoots.length)))));
    }
  }
  const { plant, cards } = grown;
  const kind = habit.leaves.card;
  const rect = cellRect(cell);
  const wings = sprigWings(kind);
  const layer = barkLayer(habit.bark);

  // crown bounds from the cards
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const c of cards) for (let k = 0; k < 3; k++) {
    lo[k] = Math.min(lo[k], c.centre[k] - c.length * 0.5); hi[k] = Math.max(hi[k], c.centre[k] + c.length * 0.5);
  }
  const crownCenter = { x: (lo[0] + hi[0]) / 2, y: (lo[1] + hi[1]) / 2, z: (lo[2] + hi[2]) / 2 };
  crownCenter.radius = Math.max(0.5, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 0.5);
  const centreArr = [crownCenter.x, crownCenter.y, crownCenter.z];
  const leafSpanY = Math.max(0.5, hi[1] - lo[1]);
  const exposure = crownExposure(cards, lo, hi);

  // Every limb ends in its own cloud of leaves. A card is shaded by where it
  // sits in its cloud (the outside and the top are in the light) and where the
  // cloud sits in the crown, and its normal leans out of both.
  const clouds = new Map();
  for (const c of cards) {
    const cloud = clouds.get(c.limb) || { sum: [0, 0, 0], n: 0, r2: 0 };
    for (let k = 0; k < 3; k++) cloud.sum[k] += c.centre[k];
    cloud.n++;
    clouds.set(c.limb, cloud);
  }
  for (const cloud of clouds.values()) cloud.centre = cloud.sum.map((v) => v / cloud.n);
  for (const c of cards) {
    const cloud = clouds.get(c.limb);
    cloud.r2 += (c.centre[0] - cloud.centre[0]) ** 2 + (c.centre[1] - cloud.centre[1]) ** 2 + (c.centre[2] - cloud.centre[2]) ** 2;
  }
  let lightSum = 0;
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i], cloud = clouds.get(c.limb);
    // a cloud of a few cards (a palm frond) is shaded as part of the crown
    const own = cloud.n >= 6;
    const centre = own ? cloud.centre : centreArr;
    const radius = own ? Math.max(0.4, Math.sqrt(cloud.r2 / cloud.n) * 1.6) : crownCenter.radius;
    const d = [c.centre[0] - centre[0], c.centre[1] - centre[1], c.centre[2] - centre[2]];
    const outer = Math.min(1, Math.hypot(d[0], d[1], d[2]) / radius);
    const top = Math.min(1, Math.max(0, 0.5 + 0.5 * d[1] / radius));
    const radial = Math.min(1, Math.hypot(c.centre[0] - crownCenter.x, (c.centre[1] - crownCenter.y) * 1.1, c.centre[2] - crownCenter.z) / crownCenter.radius);
    const heightK = Math.min(1, Math.max(0, (c.centre[1] - lo[1]) / leafSpanY));
    c.shade = { centre, crown: centreArr };
    const form = 0.34 + 0.24 * Math.pow(outer, 1.2) + 0.2 * top + 0.12 * Math.pow(radial, 0.8) + 0.14 * heightK;
    c.light = form * (0.66 + 0.48 * exposure[i]);
    lightSum += c.light;
  }
  // the mean stays where the leaf reflectance was calibrated, whatever the habit
  const lightGain = 0.79 * cards.length / Math.max(1e-6, lightSum);

  // Bark colour. The bark arrays hold each bark at a luminance of one and in
  // its own hue: the vertex colour is the reflectance of the species, turned
  // toward the planet's trunk colour as far as `colors.barkTint` says.
  const [target, take] = BARK_TONE[habit.bark] || BARK_TONE.oak;
  const lum = Math.max(1e-3, 0.2126 * colors.bark.r + 0.7152 * colors.bark.g + 0.0722 * colors.bark.b);
  const barkColor = bush
    // a bush's stems sit in their own shade: the baked gain stops short of the trees'
    ? colors.bark.clone().multiplyScalar(SHRUB_TONE / lum * SHRUB_BARK_GAIN * 0.6)
    : new THREE.Color(1, 1, 1).lerp(colors.bark.clone().multiplyScalar(1 / lum), colors.barkTint * take).multiplyScalar(target);
  const shadeFrom = lo[1], shadeSpan = Math.max(1, leafSpanY * 0.35);
  const woodColor = (p, stem) => {
    const ground = 0.56 + 0.44 * Math.min(1, Math.max(0, (p[1] + 0.35) / 2.8));
    // wood inside the crown stands in the shade of the leaves over it
    const under = stem.order === 0 ? 0 : Math.min(1, Math.max(0, (p[1] - shadeFrom) / shadeSpan));
    const k = ground * (1 - 0.3 * under) * (stem.order >= 2 ? 0.9 : 1);
    return [barkColor.r * k, barkColor.g * k, barkColor.b * k];
  };

  const mults = variantMultipliers(kind, habit.leaves.variants);
  const leafColor = colors.leaf;
  const cardTone = (card, ci) => {
    const m = mults[card.variant];
    const k = (0.86 + leafHash(seed, ci, 13) * 0.26) * card.light * lightGain;
    // New growth reads in coherent sprays, even on the reduced silhouettes.
    const hue = (leafHash(seed, ci, 37) - 0.5) * 0.09 + (leafHash(seed, card.limb, 59) - 0.5) * 0.24
      + (exposure[ci] - 0.5) * 0.18;
    return [leafColor.r * m[0] * k * (1 + hue), leafColor.g * m[1] * k, leafColor.b * m[2] * k * (1 - hue)];
  };
  const cardColor = (card, ci, along) => {
    // the sprig's base is deeper in than its tip
    const k = 0.84 + 0.18 * along;
    const c = cardTone(card, ci);
    return [c[0] * k, c[1] * k, c[2] * k];
  };

  // card subsets per level, nested; a habit that grew past its budget keeps an
  // even subset, enlarged
  const order = stratifiedOrder(cards, bush ? 8 : 10, centreArr, seed);
  const nearCount = Math.min(cards.length, Math.round(habit.cards * 1.05));
  const nearGrow = Math.sqrt(cards.length / nearCount);
  // Drawn from the outside of the crown inwards: the leaves in front of an
  // inner card are then mostly down before it, and the depth test spares its
  // hidden texels the lighting.
  const depthIn = (ci) => {
    const c = cards[ci].centre;
    return (c[0] - crownCenter.x) ** 2 + ((c[1] - crownCenter.y) * 1.1) ** 2 + (c[2] - crownCenter.z) ** 2;
  };
  const subset = (keep) => order.slice(0, Math.max(8, Math.round(nearCount * keep))).sort((a, b) => depthIn(b) - depthIn(a) || a - b);

  const build = (lod, keepSubset) => {
    const b = new MeshBuilder();
    meshWood(b, plant, habit, {
      sides: lod.sides, step: lod.step, rootStep: lod.rootStep, minRadius: lod.minRadius, lumps: lod.lumps, flare: lod.flare,
      budget: woodBudget(lod, keepSubset.length), color: woodColor,
      ...(bush ? { barkRect: barkRect(), tileAround: BARK_TILE_AROUND, tileAlong: BARK_TILE_ALONG }
        : { bark: BARKS[layer] }),
    }, seed);
    meshCards(b, cards, {
      rect, folded: lod.folded, grow: lod.grow * nearGrow, normals: habit.leaves.normals, color: cardColor,
      upright: lod.upright || 0, wings,
    }, keepSubset);
    return toGeometry(b);
  };

  const geometries = {};
  let midSubset;
  const nearSubset = subset(1);
  if (bush) {
    geometries.near = build(LOD.bush, nearSubset);
    geometries.mid = geometries.near;
    midSubset = subset(LOD.bushFar.keep);
    geometries.far = build(LOD.bushFar, midSubset);
  } else {
    geometries.near = build(LOD.near, nearSubset);
    midSubset = subset(LOD.mid.keep);
    geometries.mid = build(LOD.mid, midSubset);
    geometries.far = build(LOD.far, subset(LOD.far.keep));
  }

  geometries.near.computeBoundingBox();
  const box = geometries.near.boundingBox;
  const height = box.max.y;
  const width = 2.2 * Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z);

  const entry = {
    name, stage, cell, height, width, geometries, card: kind, bark: habit.bark, barkLayer: layer, leafColor, cards: nearCount,
    trunkRadius: habit.trunk.radius,
    crown: measureCrown(cards, nearSubset, nearGrow, cardTone, lo[1], height),
  };
  if (impostor < 0) return entry;

  // Project a spread of the cards into both side views and overhead so the
  // horizon impostors match far crowns.
  const far = bush ? LOD.bushFar : LOD.far;
  const impostorGrow = (bush ? LOD.bushFar.grow : LOD.mid.grow) * nearGrow * 1.5;
  const clumps = subset(Math.max(far.keep, LOD.mid.keep * 0.42)).map((ci) => {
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
    leafColor.clone().multiplyScalar(0.66), wideN ? wideY / wideN : crownCenter.y, footprint);
  return entry;
}

// Palette colours are authored for ground seen from orbit and are far too
// dark for a sunlit leaf. Keep the hue and bring the reflectance to that of
// real foliage (about 0.17 in the green) and bark (about 0.11).
const lift = (color, target) => {
  const lum = Math.max(1e-3, 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b);
  return color.clone().multiplyScalar(target / lum);
};
const LEAF_LIFT = [0.17, 0.15];
// What is left of a leaf's colour in a crown seen from overhead, after the
// sprig's own picture and the shade inside the crown (measureCrown over the
// species of a dozen worlds; they agree to a tenth).
const CROWN_OF_LEAF = [0.45, 0.46, 0.24];

// The colour of a wood from above before its trees are grown, for the ground
// that is painted as canopy where trees are too far to draw. buildFlora
// replaces it with the measured colour once the trees exist.
export function estimateCanopyColor(palette) {
  const a = lift(palette.canopy, LEAF_LIFT[0]), b = lift(palette.canopy2, LEAF_LIFT[1]);
  return new THREE.Color((a.r + b.r) * 0.5 * CROWN_OF_LEAF[0], (a.g + b.g) * 0.5 * CROWN_OF_LEAF[1],
    (a.b + b.b) * 0.5 * CROWN_OF_LEAF[2]);
}

// What a rainforest tree's crown seen from overhead weighs in the colour of
// the whole: its share of the trees times the ground its crown covers (the
// palms stand under the others).
const RAIN_CANOPY_WEIGHT = { kapok: 0.055 * 2.1, fig: 0.785, palm: 0.16 * 0.05 };
const RAIN_CROWN_OF_LEAF = [0.45, 0.46, 0.24];

// The same for a rainforest, which is its canopy tree and a few emergents.
// treeEntries replaces it with the measured colour when it grows them.
export function estimateRainCanopyColor(palette) {
  const a = leafColorOf('fig', 0, palette, false), b = leafColorOf('kapok', 0, palette, false);
  return new THREE.Color(...[a.r * 0.87 + b.r * 0.13, a.g * 0.87 + b.g * 0.13, a.b * 0.87 + b.b * 0.13]
    .map((v, k) => v * RAIN_CROWN_OF_LEAF[k]));
}

// The colour of one species' lit leaves on this planet.
function leafColorOf(name, index, palette, alien) {
  const [second, turn, saturation, reflectance] = LEAF_TONE[name] || LEAF_TONE.oak;
  // an alien world's two canopy colours are far apart: its species take one or the other
  const base = alien ? (index % 2 ? palette.canopy2 : palette.canopy).clone()
    : palette.canopy.clone().lerp(palette.canopy2, second).offsetHSL(turn, saturation, 0);
  return lift(base, reflectance);
}

function entryOf(trees, kind, group, stage, variant) {
  const key = `${kind.index}:${stage}:${variant}`;
  if (!trees.grown.has(key)) {
    const rng = makeRng(`${trees.seed}:tree-v3:${kind.name}:${stage}:${variant}`);
    // one horizon level a species, drawn for every tree of it (treeEntries)
    const impostor = variant === 0 && group === 0 ? kind.index * 3 : -1;
    let colors = kind.colors;
    if (kind.rain && variant > 0) {
      const tone = RAIN_VARIANT_TONE[(variant - 1) % RAIN_VARIANT_TONE.length];
      colors = { ...colors, leaf: colors.leaf.clone().offsetHSL(...tone) };
    }
    const entry = growSpecies(kind.name, stage, rng, colors, kind.index, impostor);
    Object.assign(entry, { kind: kind.index, variant, atlas: trees.atlas });
    const mean = trees.atlas.userData.cellMean[entry.cell];
    entry.crown.color = entry.crown.tint.map((v, k) => +(v * mean[k]).toFixed(4));
    if (entry.impostor && entry.impostor.index < IMPOSTORS) paintImpostors(trees.atlas, entry.impostor.index, entry);
    trees.grown.set(key, entry);
  }
  return trees.grown.get(key);
}

// Everything is a pure function of the planet seed.
// `names` overrides the choice of species (tools).
export function buildTreeSpecies(planet, palette, { names: wanted = null } = {}) {
  const rng = makeRng(planet.seed + ':trees-v3');
  const alien = ALIEN.has(planet.type);
  const options = TYPE_TREES[planet.type] || DEFAULT_TREES;
  const taken = new Set();
  const kinds = options.map((option, index) => {
    const free = option.pick.filter((name) => !taken.has(name));
    const name = wanted?.[index] || free[Math.floor(rng() * free.length)] || option.pick[0];
    taken.add(name);
    return {
      index, name, share: option.share,
      colors: { bark: palette.trunk.clone(), barkTint: alien ? 0.85 : 0.3, leaf: leafColorOf(name, index, palette, alien) },
    };
  });
  // the rainforest's own, where the world has one (a tool that chooses the species gets none)
  const rain = !wanted && palette.crownRain && hasRainforest(planet);
  if (rain) RAIN_TREES.names.forEach((name, k) => {
    kinds[RAIN_KIND + k] = {
      index: RAIN_KIND + k, name, share: RAIN_SHARE[name], rain: true, storey: RAIN_TREES.storey[name] || 1,
      colors: { bark: palette.trunk.clone(), barkTint: 0.3, leaf: leafColorOf(name, k, palette, false) },
    };
  });
  const atlas = createTreeAtlas(planet.intSeed | 0);
  for (const kind of kinds) if (kind) paintSprig(atlas, kind.index, speciesByName(kind.name).leaves.card);
  paintSprig(atlas, CELL_SHRUB, speciesByName('bush').leaves.card);
  const trees = { seed: planet.seed, kinds, atlas, grown: new Map(), entries: null,
    // the colour of the rainforest from above, for the ground painted as its canopy
    rain: rain ? { canopy: palette.crownRain } : null };
  // the first mature tree of the two commonest species
  trees.species = kinds.slice(0, 2).map((kind) => entryOf(trees, kind, 0, 'tall', 0));
  trees.shrub = growSpecies('bush', 'tall', makeRng(planet.seed + ':tree-v3:bush'), {
    bark: palette.trunk.clone(), barkTint: 1, leaf: lift(palette.canopy.clone().lerp(palette.canopy2, 0.35), 0.16),
  }, CELL_SHRUB);
  const mean = atlas.userData.cellMean[CELL_SHRUB];
  trees.shrub.crown.color = trees.shrub.crown.tint.map((v, k) => +(v * mean[k]).toFixed(4));
  return trees;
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
    const plan = ROSTER[detail] || ROSTER.full;
    trees.detail = detail;
    trees.entries = [];
    for (const kind of trees.kinds) {
      if (!kind) continue;
      (plan[kind.index] || [['tall', 7, 1]]).forEach(([stage, stages, count], group) => {
        const life = STAGES.reduce((sum, _, bit) => sum + (stages >> bit & 1 ? Math.max(STAGE_SHARE.open[bit], STAGE_SHARE.wood[bit]) : 0), 0);
        for (let variant = 0; variant < count; variant++) {
          const entry = entryOf(trees, kind, group, stage, variant);
          Object.assign(entry, {
            group, stages, variants: count, kindShare: Math.min(1, Math.max(...kind.share) * 1.6),
            share: Math.min(1, Math.max(...kind.share) * 1.6) * Math.min(1, life),
            lodWidth: entryOf(trees, kind, group, stage, 0).width,
          });
          trees.entries.push(entry);
        }
      });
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
        const w = RAIN_CANOPY_WEIGHT[entry.name] || 0;
        for (let k = 0; k < 3; k++) sum[k] += entry.crown.color[k] * w;
        weight += w;
      }
      if (weight > 0) trees.rain.canopy.setRGB(sum[0] / weight, sum[1] / weight, sum[2] / weight);
    }
    trees.buildMs = (globalThis.performance?.now() ?? 0) - started;
  }
  return trees.entries;
}

// Which entry stands for a tree of species `kind` at `stage` (0 tall, 1 mid,
// 2 young), `roll` in 0..1 choosing among its individuals: its index in
// trees.entries, which treeEntries must have filled.
export function entryFor(trees, kind, stage, roll) {
  const entries = trees?.entries || [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.kind !== kind || !(e.stages >> stage & 1)) continue;
    return i + Math.min(e.variants - 1, Math.floor(roll * e.variants));
  }
  return 0;
}

export function disposeTreeSpecies(trees) {
  if (!trees) return;
  const seen = new Set();
  for (const entry of [...trees.grown.values(), trees.shrub]) {
    for (const geometry of Object.values(entry.geometries)) {
      if (seen.has(geometry)) continue;
      seen.add(geometry);
      geometry.dispose();
    }
  }
  disposeTreeImpostors(trees);
  trees.atlas.dispose();
}
