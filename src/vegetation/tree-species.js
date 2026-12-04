// Tree species for one planet. Each species is grown once from a short text
// description (./procgen/species.js) by a port of Solstice's growth model
// (./procgen/tree-grower.js), then meshed at four silhouette-locked levels of
// detail that share that exact skeleton and deterministic per-card colours,
// so a tree never morphs, changes silhouette, or shifts tint as you approach:
//
//   near      trunk, limbs and boughs as tubes; every sprig card, folded
//   mid       trunk and limbs; a spatially stratified ~30% of the cards (1.5x)
//   far       trunk and main limbs; a nested ~13% of the cards (2.3x)
//   horizon   crossed dome-lit silhouettes and an overhead crown projection
//
// Every level is one indexed geometry (bark u<0.5 and foliage u>=0.5 merged,
// vertex colours for species tint) so the tree field instances it in one draw.

import * as THREE from 'three';
import { makeRng } from '../rng.js';
import {
  BARK_TILE_ALONG, BARK_TILE_AROUND, CELL_BROADLEAF, CELL_BUSH, CELL_FROND, CELL_IMPOSTOR_0, CELL_NEEDLE,
  barkRect, buildTreeAtlas, cellRect, crownTopRect,
} from './tree-atlas.js';
import { crownEnvelope, speciesByName } from './procgen/species.js';
import { growPlant, layoutCards, MeshBuilder, meshCards, meshWood } from './procgen/tree-grower.js';

const CARD_CELL = { broadleaf: CELL_BROADLEAF, needle: CELL_NEEDLE, round: CELL_BUSH, frond: CELL_FROND };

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
const VARIANTS = {
  broadleaf: [[0.040, 0.085, 0.016], [0.060, 0.110, 0.020], [0.095, 0.135, 0.025], [0.200, 0.150, 0.030]],
  round: [[0.070, 0.120, 0.020], [0.095, 0.145, 0.022], [0.120, 0.160, 0.030], [0.300, 0.220, 0.030]],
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

const LOD = {
  near: {
    sides: (r, trunk) => Math.max(trunk ? 12 : 3, Math.min(18, Math.round(2 * Math.PI * r / 0.07))),
    step: (r, trunk) => trunk ? 0.3 : Math.min(1.1, Math.max(0.4, r * 12)),
    minFrac: 0, lumps: true, keep: 1, grow: 1, folded: true,
  },
  mid: {
    sides: (r, trunk) => Math.max(trunk ? 7 : 3, Math.min(9, Math.round(2 * Math.PI * r / 0.1))),
    step: (r) => Math.min(2.5, Math.max(0.5, r * 16)),
    minFrac: 0.14, lumps: false, keep: 0.36, grow: 1.55, folded: false, grid: 10, upright: 0.3,
  },
  far: {
    sides: (r, trunk) => Math.max(trunk ? 5 : 3, Math.min(6, Math.round(2 * Math.PI * r / 0.22))),
    step: (r) => Math.min(4, Math.max(1, r * 30)),
    minFrac: 0.32, lumps: false, keep: 0.16, grow: 2.4, folded: false, grid: 7, upright: 0.55,
  },
  bush: {
    sides: (r) => Math.max(3, Math.min(5, Math.round(2 * Math.PI * r / 0.04))),
    step: (r) => Math.min(0.8, Math.max(0.25, r * 10)),
    minFrac: 0, lumps: false, keep: 1, grow: 1, folded: true,
  },
  bushFar: {
    sides: () => 3,
    step: (r) => Math.min(1.5, Math.max(0.6, r * 20)),
    minFrac: 0.5, lumps: false, keep: 0.28, grow: 1.75, folded: false, grid: 6, upright: 0.4,
  },
};
// near-level card budget; a species that grows more keeps an even subset, enlarged
const CARD_CAP = { tree: 2400, bush: 1250 };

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
function varySpecies(sp, rng) {
  const vary = (v, amount) => v * (1 + (rng() - 0.5) * amount);
  sp.height = vary(sp.height, 0.3);
  sp.trunkRadius = vary(sp.trunkRadius, 0.25);
  for (const l of sp.levels) {
    l.length = vary(l.length, 0.22);
    l.angle = l.angle.map((a) => vary(a, 0.16));
    l.perMetre = vary(l.perMetre, 0.2);
    l.gnarl = Math.max(0, l.gnarl + (rng() - 0.5) * 0.1);
    l.droop = Math.max(0, vary(l.droop, 0.4));
  }
  sp.leaves.size = vary(sp.leaves.size, 0.16);
  return sp;
}

function growSpecies(name, rng, colors, slot) {
  const bush = name === 'bush';
  const sp = varySpecies(speciesByName(name), rng);
  const seed = Math.floor(rng() * 1e9);
  const growRng = makeRng('tree-grow:' + name + ':' + seed);
  const plant = growPlant(sp, growRng, { sink: bush ? 0.14 : 0.45, envelope: (x) => crownEnvelope(sp.crown, x) });
  const cards = layoutCards(plant, sp, growRng);
  const kind = sp.leaves.card;
  const cell = CARD_CELL[kind] ?? CELL_BROADLEAF;
  const rect = cellRect(cell);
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

  // bark colour: palette hue, species tone
  const [target, pale] = BARK_TONE[sp.bark] || BARK_TONE.oak;
  const barkBase = colors.bark.clone().lerp(new THREE.Color(0.62, 0.6, 0.56), pale);
  const lum = Math.max(1e-3, 0.2126 * barkBase.r + 0.7152 * barkBase.g + 0.0722 * barkBase.b);
  // a bush's stems sit in their own shade: the baked gain stops short of the trees'
  const barkColor = barkBase.multiplyScalar(target / lum * (bush ? SHRUB_BARK_GAIN * 0.6 : 1));
  const woodColor = (p, stem) => {
    const ground = 0.56 + 0.44 * Math.min(1, Math.max(0, (p[1] + 0.35) / 2.8));
    const inner = stem.depth >= 2 ? 0.86 : stem.depth === 1 ? 0.93 : 1;
    const k = ground * inner;
    return [barkColor.r * k, barkColor.g * k, barkColor.b * k];
  };

  const mults = variantMultipliers(kind, sp.leaves.variants);
  const leafColor = colors.leaf;
  const cardColor = (card, ci, along, across) => {
    const m = mults[card.variant];
    const tint = 0.86 + leafHash(seed, ci, 13) * 0.26;
    const hue = (leafHash(seed, ci, 37) - 0.5) * 0.12;
    const c = card.centre;
    const radial = Math.min(1, Math.hypot(c[0] - crownCenter.x, (c[1] - crownCenter.y) * 1.1, c[2] - crownCenter.z) / crownCenter.radius);
    const heightK = Math.min(1, Math.max(0, (c[1] - lo[1]) / leafSpanY));
    // inner, low cards sit in the crown's shade; the sprig's base is deeper in than its tip
    const ao = (0.5 + 0.36 * Math.pow(radial, 0.8) + 0.16 * heightK) * (along < 0.5 ? 0.84 : 1.02);
    const k = tint * ao;
    return [leafColor.r * m[0] * k * (1 + hue), leafColor.g * m[1] * k, leafColor.b * m[2] * k * (1 - hue)];
  };

  // card subsets per level, nested
  const order = stratifiedOrder(cards, bush ? 8 : 10, centreArr, seed);
  const cap = bush ? CARD_CAP.bush : CARD_CAP.tree;
  const nearCount = Math.min(cards.length, cap);
  const nearGrow = Math.sqrt(cards.length / nearCount);
  const subset = (keep) => order.slice(0, Math.max(8, Math.round(nearCount * keep))).sort((a, b) => a - b);

  const build = (lod, keepSubset) => {
    const b = new MeshBuilder();
    meshWood(b, plant, sp, {
      sides: lod.sides, step: lod.step, minRadius: sp.trunkRadius * lod.minFrac, lumps: lod.lumps,
      barkRect: bark, tileAround: BARK_TILE_AROUND, tileAlong: BARK_TILE_ALONG, color: woodColor,
    }, seed);
    meshCards(b, cards, {
      rect, folded: lod.folded, grow: lod.grow * nearGrow, normals: sp.leaves.normals, color: cardColor,
      upright: lod.upright || 0,
    }, keepSubset);
    return toGeometry(b);
  };

  const geometries = {};
  let midSubset;
  if (bush) {
    geometries.near = build(LOD.bush, subset(1));
    geometries.mid = geometries.near;
    midSubset = subset(LOD.bushFar.keep);
    geometries.far = build(LOD.bushFar, midSubset);
  } else {
    geometries.near = build(LOD.near, subset(1));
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
      halfWidth: Math.max(0.006, sp.trunkRadius / width * 0.6),
    },
  };
  // Dome-lit crossed cards shade darker than flat up-lit cards; 0.66 matches far crowns.
  geometries.horizon = horizonCard(width, height, CELL_IMPOSTOR_0 + slot,
    leafColor.clone().multiplyScalar(0.66), crownCenter.y, footprint);

  return { name, height, width, geometries, card: kind, bark: sp.bark, impostor, leafColor, cards: nearCount };
}

// Everything is a pure function of the planet seed.
export function buildTreeSpecies(planet, palette) {
  const rng = makeRng(planet.seed + ':trees-v2');
  const options = TYPE_TREES[planet.type] || DEFAULT_TREES;
  const pick = (list) => list[Math.floor(rng() * list.length)];
  const names = [pick(options[0]), pick(options[1])];
  if (names[1] === names[0]) names[1] = options[1].find((name) => name !== names[0]) || names[1];
  // Palette colours are authored for ground seen from orbit and are far too
  // dark for a sunlit leaf. Keep the hue and bring the reflectance to that of
  // real foliage (about 0.17 in the green) and bark (about 0.11).
  const lift = (color, target) => {
    const lum = Math.max(1e-3, 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b);
    return color.clone().multiplyScalar(target / lum);
  };
  const leafColors = [lift(palette.canopy, 0.17), lift(palette.canopy2, 0.15)];
  const bark = palette.trunk.clone();
  const species = names.map((name, slot) => growSpecies(name, rng, { bark, leaf: leafColors[slot] }, slot));
  const shrub = growSpecies('bush', rng, {
    bark, leaf: lift(palette.canopy.clone().lerp(palette.canopy2, 0.35), 0.16),
  }, 2);
  const atlas = buildTreeAtlas(planet.intSeed | 0, rng, [...species, shrub]);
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
