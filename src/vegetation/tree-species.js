// Tree species for one planet. Each species is grown once from its habit
// (./procgen/species.js) by ./procgen/tree-grower.js, then meshed at four
// silhouette-locked levels of detail that share that exact skeleton and
// deterministic per-card colours, so a tree never morphs, changes silhouette,
// or shifts tint as you approach:
//
//   near      trunk, limbs and shoots as tubes; every sprig card, folded
//   mid       trunk, limbs and the thickest shoots; a spatially stratified
//             33% of the cards, each 1.62x the size
//   far       trunk and limbs; a nested 11% of the cards, each 2.6x the size
//   horizon   crossed dome-lit silhouettes and an overhead crown projection
//
// Every level is one indexed geometry (bark u<0.5 and foliage u>=0.5 merged,
// vertex colours for species tint) so the tree field instances it in one draw.
//
// A set is two species. The planet's own set is its mature trees; the tree
// field's second set (./field-species.js) is the same two species at the
// younger stages, so a wood has three storeys.

import * as THREE from 'three';
import { makeRng } from '../rng.js';
import {
  BARK_TILE_ALONG, BARK_TILE_AROUND, CELL_IMPOSTOR_0, CELL_SPRIG_0,
  barkRect, buildTreeAtlas, cellRect, crownTopRect,
} from './tree-atlas.js';
import { speciesByName } from './procgen/species.js';
import { growPlant, layoutCards, MeshBuilder, meshCards, meshWood } from './procgen/tree-grower.js';

// which two tree species a world of each type grows
const TYPE_TREES = {
  // a lush world's main tree is broad-crowned, so its forests close overhead
  lush: [['oak', 'ash'], ['pine', 'aspen', 'ash']],
  ocean: [['ash', 'aspen', 'willow'], ['willow', 'oak', 'pine']],
  toxic: [['frond', 'aspen'], ['frond', 'ash']],
  exotic: [['frond', 'aspen'], ['pine', 'frond']],
};
const DEFAULT_TREES = [['oak', 'aspen'], ['pine', 'ash']];

// Bark tint relative to the palette trunk colour: reflectance target and how
// far toward pale grey the style pulls it (birch and aspen are nearly white).
const BARK_TONE = {
  oak: [0.11, 0], willow: [0.13, 0.25], pine: [0.11, 0], birch: [0.30, 0.8], beech: [0.13, 0.45],
  fir: [0.12, 0.4], ringed: [0.12, 0.2],
};

// Solstice's leaf colour variants (linear albedo), deep green to the first
// autumn yellow, used here as multipliers about their weighted mean so the
// planet palette stays the anchor.
const BROAD = [[0.040, 0.085, 0.016], [0.060, 0.110, 0.020], [0.095, 0.135, 0.025], [0.200, 0.150, 0.030]];
const ROUND = [[0.070, 0.120, 0.020], [0.095, 0.145, 0.022], [0.120, 0.160, 0.030], [0.300, 0.220, 0.030]];
const VARIANTS = {
  broadleaf: BROAD, ash: BROAD, oak: BROAD, round: ROUND, aspen: ROUND,
  needle: [[0.022, 0.050, 0.020], [0.030, 0.062, 0.030], [0.040, 0.075, 0.045], [0.060, 0.085, 0.030]],
  frond: [[0.062, 0.115, 0.024], [0.085, 0.140, 0.028], [0.115, 0.165, 0.036], [0.230, 0.205, 0.045]],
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
    sides: (r, trunk) => Math.max(trunk ? 10 : 3, Math.min(16, Math.round(2 * Math.PI * r / 0.085))),
    step: (r, trunk) => trunk ? Math.min(1.2, Math.max(0.7, r * 3.5)) : Math.min(0.8, Math.max(0.3, r * 8)),
    rootStep: 0.28, minRadius: 0, wood: 0.42, lumps: true, keep: 1, grow: 1, folded: true,
  },
  mid: {
    sides: (r, trunk) => Math.max(trunk ? 7 : 3, Math.min(8, Math.round(2 * Math.PI * r / 0.2))),
    step: (r) => Math.min(2.5, Math.max(0.6, r * 16)),
    rootStep: 0.9, minRadius: 0.012, wood: 0.36, lumps: false, keep: 0.33, grow: 1.62, folded: false, grid: 10, upright: 0.3,
  },
  far: {
    sides: (r, trunk) => Math.max(trunk ? 5 : 3, Math.min(5, Math.round(2 * Math.PI * r / 0.4))),
    step: (r) => Math.min(5, Math.max(1.5, r * 30)),
    minRadius: 0.05, wood: 0.25, lumps: false, keep: 0.11, grow: 2.6, folded: false, grid: 7, upright: 0.55,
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

// The WebGPU tree material lifts bark x3.4 (E7); the shrub's scatter material
// does not, so its bark is tinted brighter instead.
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

function horizonCard(width, height, cell, leafColor, crownHeight, footprint) {
  const rect = cellRect(cell);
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
  const top = crownTopRect(cell - CELL_IMPOSTOR_0);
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

function growSpecies(name, stage, rng, colors, slot) {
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
  const rect = cellRect(CELL_SPRIG_0 + slot);
  const bark = barkRect(slot === 1 ? 1 : 0);

  // crown bounds from the cards
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const c of cards) for (let k = 0; k < 3; k++) {
    lo[k] = Math.min(lo[k], c.centre[k] - c.length * 0.5); hi[k] = Math.max(hi[k], c.centre[k] + c.length * 0.5);
  }
  const crownCenter = { x: (lo[0] + hi[0]) / 2, y: (lo[1] + hi[1]) / 2, z: (lo[2] + hi[2]) / 2 };
  crownCenter.radius = Math.max(0.5, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 0.5);
  const centreArr = [crownCenter.x, crownCenter.y, crownCenter.z];
  const leafSpanY = Math.max(0.5, hi[1] - lo[1]);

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
  for (const c of cards) {
    const cloud = clouds.get(c.limb);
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
    c.light = 0.34 + 0.24 * Math.pow(outer, 1.2) + 0.2 * top + 0.12 * Math.pow(radial, 0.8) + 0.14 * heightK;
    lightSum += c.light;
  }
  // the mean stays where the leaf reflectance was calibrated, whatever the habit
  const lightGain = 0.79 * cards.length / Math.max(1e-6, lightSum);

  // bark colour: palette hue, species tone
  const [target, pale] = BARK_TONE[habit.bark] || BARK_TONE.oak;
  const barkBase = colors.bark.clone().lerp(new THREE.Color(0.62, 0.6, 0.56), pale);
  const lum = Math.max(1e-3, 0.2126 * barkBase.r + 0.7152 * barkBase.g + 0.0722 * barkBase.b);
  // a bush's stems sit in their own shade: the baked gain stops short of the trees'
  const barkColor = barkBase.multiplyScalar(target / lum * (bush ? SHRUB_BARK_GAIN * 0.6 : 1));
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
    const hue = (leafHash(seed, ci, 37) - 0.5) * 0.12;
    return [leafColor.r * m[0] * k * (1 + hue), leafColor.g * m[1] * k, leafColor.b * m[2] * k * (1 - hue)];
  };
  const cardColor = (card, ci, along) => {
    // the sprig's base is deeper in than its tip
    const k = along < 0.5 ? 0.84 : 1.02;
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
      sides: lod.sides, step: lod.step, rootStep: lod.rootStep, minRadius: lod.minRadius, lumps: lod.lumps,
      budget: woodBudget(lod, keepSubset.length),
      barkRect: bark, tileAround: BARK_TILE_AROUND, tileAlong: BARK_TILE_ALONG, color: woodColor,
    }, seed);
    meshCards(b, cards, {
      rect, folded: lod.folded, grow: lod.grow * nearGrow, normals: habit.leaves.normals, color: cardColor,
      upright: lod.upright || 0,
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

  // Project the mid-level cards into both side views and overhead so horizon
  // impostors match far crowns.
  const impostorGrow = (bush ? LOD.bushFar.grow : LOD.mid.grow) * nearGrow;
  const clumps = midSubset.map((ci) => {
    const c = cards[ci];
    const [x, y, z] = c.centre;
    return {
      x: 0.5 + x / width,
      y: Math.min(0.96, Math.max(0.04, y / height)),
      z,
      r: Math.min(0.11, (c.length * impostorGrow * 0.42) / width),
      light: Math.min(1, Math.max(0, 0.45 + 0.5 * (y / height) + z / width)),
    };
  });
  const minX = Math.min(...clumps.map(c => c.x - c.r * 1.22));
  const maxX = Math.max(...clumps.map(c => c.x + c.r * 1.22));
  const minZ = Math.min(...clumps.map(c => c.z / width - c.r * 1.22));
  const maxZ = Math.max(...clumps.map(c => c.z / width + c.r * 1.22));
  const footprint = { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2, span: Math.max(maxX - minX, maxZ - minZ, 0.1) * 1.16 };
  const impostor = {
    clumps, footprint,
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
  geometries.horizon = horizonCard(width, height, CELL_IMPOSTOR_0 + slot,
    leafColor.clone().multiplyScalar(0.66), wideN ? wideY / wideN : crownCenter.y, footprint);

  return {
    name, stage, slot, height, width, geometries, card: kind, bark: habit.bark, impostor, leafColor, cards: nearCount,
    trunkRadius: habit.trunk.radius,
    crown: measureCrown(cards, nearSubset, nearGrow, cardTone, lo[1], height),
  };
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

// Everything is a pure function of the planet seed.
// `companion` is a set already built for this planet: the result is then the
// same two species at the younger stages, the storeys under its canopy.
// `names` and `stages` override the choice (tools).
export function buildTreeSpecies(planet, palette, { companion = null, names: wanted = null, stages: wantedStages = null } = {}) {
  const rng = makeRng(planet.seed + ':trees-v2');
  const options = TYPE_TREES[planet.type] || DEFAULT_TREES;
  const pick = (list) => list[Math.floor(rng() * list.length)];
  let names = [pick(options[0]), pick(options[1])];
  if (names[1] === names[0]) names[1] = options[1].find((name) => name !== names[0]) || names[1];
  if (companion) names = companion.species.map((s) => s.name);
  if (wanted) names = wanted;
  const stages = wantedStages || (companion ? ['mid', 'young'] : ['tall', 'tall']);
  const leafColors = [lift(palette.canopy, LEAF_LIFT[0]), lift(palette.canopy2, LEAF_LIFT[1])];
  const bark = palette.trunk.clone();
  const species = names.map((name, slot) => growSpecies(name, stages[slot], rng, { bark, leaf: leafColors[slot] }, slot));
  const shrub = growSpecies('bush', 'tall', rng, {
    bark, leaf: lift(palette.canopy.clone().lerp(palette.canopy2, 0.35), 0.16),
  }, 2);
  const atlas = buildTreeAtlas(planet.intSeed | 0, rng, [...species, shrub]);
  for (const entry of [...species, shrub]) {
    const mean = atlas.userData.cellMean[entry.slot];
    entry.crown.color = entry.crown.tint.map((v, k) => +(v * mean[k]).toFixed(4));
  }
  return { species, shrub, atlas };
}

export function disposeTreeSpecies(trees) {
  if (!trees) return;
  const seen = new Set();
  for (const entry of [...trees.species, trees.shrub]) {
    for (const geometry of Object.values(entry.geometries)) {
      if (seen.has(geometry)) continue;
      seen.add(geometry);
      geometry.dispose();
    }
  }
  trees.atlas.dispose();
}
