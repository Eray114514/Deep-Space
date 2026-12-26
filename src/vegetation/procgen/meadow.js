// Meadow patches: tufts of curved, tapering blades fanning out from a crown,
// short undergrowth between them, and low weeds (rosettes, clover) with the
// odd flower. One patch is instanced many times per square metre by the
// scatter / GPU field, which tints each instance with the ground colour.
//
// It began as a port of Solstice
// (https://github.com/SamG-Coder/solstice, crates/solstice-procgen/src/foliage/
// grass.rs, weed.rs and grass/*.grass), MIT License, Copyright (c) Sam G.
// Kept from it: the numbers of the first four breeds, the flower colours and the
// way a tuft fans out. Changed since: how a blade curves and twists, the other
// breeds, the leaves close by (hand-blades.js, hand-weeds.js), the levels of
// detail; blades are untextured strips (two vertices a row, the fold carried by
// the normals), colours are vertex multipliers about the instance tint, and the
// patch is a small disc so it can be instanced.

import * as THREE from 'three';
import { handPatch } from './hand-blades.js';
import { FLAT, LOBE, STRAW, STALK, HEAD } from './hand-weeds.js';
import { makeRng } from '../../rng.js';

const Y = [0, 1, 0];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a, f = Y) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-8 ? scale(a, 1 / l) : f; };

// Breeds after Solstice's grass files. Heights in metres; `variants` weight the
// lush / fresh / blue-green colour sets; `dry` is the share of dead blades.
// Colours are Solstice's linear mid-blade albedos, used here only as ratios.
const BREEDS = {
  // an unmown summer meadow: tufts to half a metre, fanning out and arcing over
  meadow: {
    height: [0.22, 0.55], lean: [0.12, 0.82], under: [0.05, 0.16], dry: 0.05,
    variants: [0.45, 0.3, 0.25],
    colors: [[0.05, 0.105, 0.018], [0.085, 0.13, 0.022], [0.042, 0.09, 0.034], [0.23, 0.18, 0.08]],
    rosette: { leaves: [6, 9], length: [0.08, 0.16], width: 0.28, leaf: [0.045, 0.095, 0.02] },
    clover: { length: [0.011, 0.016], stalk: [0.03, 0.07], leaf: [0.035, 0.08, 0.03] },
  },
  // a verge: shorter, patchier, thick with weeds
  verge: {
    height: [0.14, 0.38], lean: [0.15, 0.85], under: [0.04, 0.12], dry: 0.12,
    variants: [0.4, 0.35, 0.25],
    colors: [[0.05, 0.1, 0.02], [0.08, 0.125, 0.022], [0.045, 0.09, 0.032], [0.22, 0.17, 0.08]],
    rosette: { leaves: [6, 10], length: [0.08, 0.18], width: 0.32, leaf: [0.045, 0.095, 0.02] },
    clover: { length: [0.012, 0.018], stalk: [0.04, 0.09], leaf: [0.035, 0.08, 0.03] },
  },
  // the end of a dry summer: straw-coloured, half dead, loose leaning tufts
  dry: {
    height: [0.26, 0.6], lean: [0.2, 0.9], under: [0.04, 0.12], dry: 0.5,
    variants: [0.4, 0.35, 0.25],
    colors: [[0.11, 0.12, 0.035], [0.16, 0.14, 0.05], [0.09, 0.1, 0.04], [0.32, 0.25, 0.12]],
    rosette: { leaves: [4, 7], length: [0.07, 0.14], width: 0.55, leaf: [0.05, 0.09, 0.025] },
    clover: null,
  },
  // broad alien sward, taller and arching, after Solstice's tall grass (kept below eye level)
  tall: {
    height: [0.4, 0.8], lean: [0.2, 0.85], under: [0.08, 0.22], dry: 0.1,
    variants: [0.35, 0.25, 0.4],
    colors: [[0.045, 0.1, 0.02], [0.07, 0.12, 0.025], [0.035, 0.085, 0.04], [0.24, 0.19, 0.09]],
    rosette: { leaves: [5, 8], length: [0.1, 0.22], width: 0.4, leaf: [0.04, 0.09, 0.03] },
    clover: null,
  },
};

// The other sorts of grass of a temperate world. One mesh of each; a cell says
// how much of whose country it is (packCountry in cell-sampling.js), and the
// placement shader shares its plants out. `tone` is the sort's colour and
// `rise` its height beside the first, which is the planet's own breed: what a
// broad patch in the distance, standing for all of them, takes the mean of.
// `needs` is the country it keeps to: 1 dry, 2 wet, 4 high.
Object.assign(BREEDS, {
  // (Where the tint is brown itself a dead leaf is only paler, not redder.)
  // fine-leaved fescue on thin soil: soft hassocks, last year's leaves still in them
  fescue: {
    height: [0.11, 0.28], lean: [0.3, 0.96], under: [0.03, 0.1], dry: 0.3, slim: 0.6, blades: [9, 11], thatch: 1, straw: [1.95, 1.52, 1.3], sun: 0.90,
    variants: [0.35, 0.35, 0.3],
    colors: [[0.07, 0.1, 0.034], [0.1, 0.12, 0.042], [0.06, 0.092, 0.05], [0.2, 0.18, 0.088]],
    rosette: { leaves: [5, 8], length: [0.04, 0.09], width: 0.4, leaf: [0.06, 0.09, 0.034] },
    clover: null,
  },
  // bunchgrass of dry country: stiff fans of straw standing apart
  bunch: {
    height: [0.24, 0.64], lean: [0.06, 0.7], under: [0.03, 0.09], dry: 0.74, slim: 0.66, blades: [8, 11], thatch: 2, crown: 0.7, straw: [1.42, 1.32, 1.24],
    variants: [0.3, 0.45, 0.25],
    colors: [[0.12, 0.12, 0.05], [0.16, 0.145, 0.062], [0.1, 0.105, 0.05], [0.25, 0.222, 0.112]],
    rosette: null, clover: null,
  },
  // sedge in the wet: broad keeled leaves, stiff and dark
  sedge: {
    height: [0.3, 0.7], lean: [0.04, 0.62], under: [0.06, 0.2], dry: 0.12, slim: 1.1, thatch: 1, crown: 0.8, straw: [1.9, 1.4, 1.2],
    variants: [0.45, 0.15, 0.4],
    colors: [[0.04, 0.085, 0.022], [0.062, 0.1, 0.022], [0.034, 0.074, 0.032], [0.2, 0.15, 0.075]],
    rosette: { leaves: [5, 8], length: [0.09, 0.18], width: 0.34, leaf: [0.036, 0.08, 0.024] },
    clover: null,
  },
  // matgrass on poor high ground: wiry, bleached, half of it dead
  moor: {
    height: [0.14, 0.34], lean: [0.08, 0.80], under: [0.04, 0.11], dry: 0.45, slim: 0.62, blades: [10, 13], thatch: 2, straw: [1.38, 1.28, 1.26], sun: 0.92,
    variants: [0.4, 0.4, 0.2],
    colors: [[0.075, 0.08, 0.034], [0.1, 0.1, 0.042], [0.062, 0.072, 0.036], [0.18, 0.166, 0.085]],
    rosette: null, clover: null,
  },
  // heather: bristling upright sprigs on dark wood, some of them in flower
  heather: {
    height: [0.20, 0.44], lean: [0.05, 0.62], under: [0.05, 0.12], dry: 0.16, slim: 0.6, blades: [9, 11], sprigs: 6, thatch: 1, crown: 1.8, straw: [1.15, 1.05, 1.1],
    variants: [0.5, 0.3, 0.2],
    colors: [[0.05, 0.055, 0.026], [0.066, 0.06, 0.03], [0.046, 0.05, 0.03], [0.1, 0.088, 0.05]],
    bloom: [1.55, 1.0, 2.4],
    rosette: null, clover: null,
  },
});
export const SWARDS = [
  { breed: null, tone: [1, 1, 1], rise: 1 },
  { breed: 'fescue', tone: [1.06, 1.0, 1.04], rise: 0.52 },
  { breed: 'bunch', tone: [1.18, 1.07, 0.94], rise: 1.12, needs: 1 },
  { breed: 'sedge', tone: [0.80, 0.90, 0.82], rise: 1.28, needs: 2 },
  { breed: 'moor', tone: [1.0, 1.04, 1.16], rise: 0.62, needs: 4 },
  { breed: 'heather', tone: [0.76, 0.70, 0.92], rise: 0.8, needs: 4 },
];

// Flowers (linear albedo of petals and centre), from Solstice's meadow, verge and lawn.
const FLOWERS = {
  dandelion: { petals: [0.6, 0.42, 0.01], centre: [0.55, 0.32, 0.0], size: 0.016, height: [0.12, 0.3], dome: 0.25 },
  daisy: { petals: [0.7, 0.7, 0.65], centre: [0.6, 0.42, 0.02], size: 0.012, height: [0.06, 0.16], dome: 0.2 },
  clover: { petals: [0.55, 0.5, 0.48], centre: [0.5, 0.42, 0.42], size: 0.009, height: [0.07, 0.14], dome: 0.9 },
};

// The three walking meshes are reductions of a single patch. Distant
// crowns have their own layouts.
// rows: heights along a blade that carry a pair of vertices (then one tip vertex);
// arched blades (lean above `arch`) get the extra row so the arc stays smooth.
const LEVELS = {
  near: { tufts: 13, blades: [6, 8], rows: [0, 0.54], archRows: [0, 0.39, 0.73], arch: 0.62, width: [0.008, 0.014],
    under: 52, underRows: [0], rosette: 2, clover: true, flower: true },
  // the sward past the planted ring, seen from a ship: one patch stands for
  // three metres of meadow, a few dozen blades as broad as a hand
  wide: { tufts: 19, blades: [2, 2], rows: [0], archRows: [0], arch: 1, width: [0.14, 0.22], spread: 1.78,
    under: 0, underRows: [0], rosette: 0, clover: false, flower: false },
  // Only the tips resolve against a distant ridge. Each triangle stands
  // for a fan of stems and extends below the interpolated soil.
  crest: { tufts: 10, blades: [1, 1], rows: [0], archRows: [0], arch: 1, width: [0.54, 1.08], spread: 3.25,
    under: 0, underRows: [0], rosette: 0, clover: false, flower: false },
};

export function meadowBreed(planet) {
  if (planet.type === 'desert' || planet.type === 'barren') return 'dry';
  if (planet.type === 'ocean') return 'verge';
  if (planet.type === 'toxic' || planet.type === 'exotic') return 'tall';
  return 'meadow';
}

export class Builder {
  constructor() {
    this.pos = []; this.nrm = []; this.col = []; this.idx = [];
    this.blades = [];
    this.details = [];
    this.leafUV = [];
    this.weeds = [];  // what the broad leaves stand for, to be grown for one who is near (hand-weeds.js)
    this.silk = [];   // 1 at a vertex of a plume (plume-grass.js)
  }
  get count() { return this.pos.length / 3; }
  vertex(p, n, c, silk = 0) {
    this.pos.push(p[0], p[1], p[2]); this.nrm.push(n[0], n[1], n[2]); this.col.push(c[0], c[1], c[2]);
    this.silk.push(silk);
    return this.count - 1;
  }
  strip(first, keep) {
    // Paired edges, then a single tip. keep = last level using this blade.
    const tip = this.count - 1;
    this.blades.push({ first, tip, keep });
    for (let l = first; l < tip - 2; l += 2) {
      this.idx.push(l, l + 1, l + 3, l, l + 3, l + 2);
    }
    this.idx.push(tip - 2, tip - 1, tip);
  }
  geometry(end = this.idx.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(this.idx), 1));
    g.computeBoundingSphere();
    g.userData.meadowColor = meanColor(this, end);
    return g;
  }
}

// Each surviving edge widens around its own centreline. Redundant rows meet
// the tip, leaving exactly the triangles of the next mesh. Removed blades
// close edge to edge, so even in tall grass their tips never slide sideways.
export function reducePatch(src, geometry, level) {
  const dst = new Builder();
  const target = new Int32Array(src.count).fill(-1);
  const positions = geometry.attributes.position.array.slice();
  const xyz = (array, i) => array.slice(3 * i, 3 * i + 3);
  for (const { first, tip, keep } of src.blades) {
    if (keep < level) {
      for (let i = first; i < tip; i += 2) {
        const centre = scale(add(xyz(src.pos, i), xyz(src.pos, i + 1)), 0.5);
        positions.set(centre, 3 * i);
        positions.set(centre, 3 * (i + 1));
      }
      continue;
    }
    const start = dst.count, silk = src.silk[first];
    // (the head of a plumed grass stays the spindle it is, a little fuller for those that went;
    // of the middle level the shader cuts it soft at its edges, and knows it by a row 100 higher)
    const rows = level === 1 && keep === 2 || silk && tip - first > 3 ? 2 : 1;
    // A single triangle has less area than a curved strip of the same width.
    const width = silk ? (level === 1 ? 1.5 : 1.6) : level === 2 ? 1.95 : rows === 2 ? 1.95 : 2.85;
    if (silk) dst.bladeEnd ??= dst.idx.length;
    for (let i = first; i < first + rows * 2; i += 2) {
      const centre = scale(add(xyz(src.pos, i), xyz(src.pos, i + 1)), 0.5);
      for (const j of [i, i + 1]) {
        const p = add(centre, scale(sub(xyz(src.pos, j), centre), width));
        target[j] = dst.vertex(p, xyz(src.nrm, j), xyz(src.col, j), silk);
        if (silk && level === 1) dst.leafUV[target[j]] = src.leafUV[j] + 100 * 256;
      }
    }
    const end = dst.vertex(xyz(src.pos, tip), xyz(src.nrm, tip), xyz(src.col, tip), silk);
    if (silk && level === 1) dst.leafUV[end] = src.leafUV[tip] + 100 * 256;
    target.fill(end, first + rows * 2, tip + 1);
    dst.strip(start, keep);
  }
  for (const { start, end, root } of src.details) {
    for (let i = start; i < end; i++) positions.set(root, i * 3);
  }
  const next = matchMeadowColor(dst.geometry(dst.bladeEnd), geometry.userData.meadowColor);
  if (level === 2) calmMeadow(next, 0.45);
  // Use the final, colour-matched attributes as endpoints (including normals
  // on rows folded into the tip). Wind and footsteps act after interpolation.
  for (const [name, attr] of [['position', 'lodPosition'], ['normal', 'lodNormal'], ['color', 'lodColor']]) {
    const values = name === 'position' ? positions : geometry.attributes[name].array.slice();
    const source = next.attributes[name].array;
    for (let i = 0; i < target.length; i++) {
      const j = target[i] * 3;
      if (j >= 0) values.set(source.subarray(j, j + 3), i * 3);
    }
    if (name === 'position') {
      // w is zero for the blades. A signed threshold controls the spread
      // of runners (+) and litter (-). Rosettes (2) keep growing everywhere.
      const endpoints = new Float32Array(src.count * 4);
      for (let i = 0; i < src.count; i++) endpoints.set(values.subarray(i * 3, i * 3 + 3), i * 4);
      for (const { start, end, cover } of src.details) {
        if (cover) for (let i = start; i < end; i++) endpoints[i * 4 + 3] = cover;
      }
      geometry.setAttribute(attr, new THREE.BufferAttribute(endpoints, 4));
    } else if (name === 'normal') {
      // Both morph levels share a layout. One packed scalar supplies blade-
      // local coordinates without another vertex stream. Zero is unmarked.
      const endpoints = new Float32Array(src.count * 4);
      for (let i = 0; i < src.count; i++) {
        endpoints.set(values.subarray(i * 3, i * 3 + 3), i * 4);
        endpoints[i * 4 + 3] = src.leafUV[i] ?? 0;
      }
      geometry.setAttribute(attr, new THREE.BufferAttribute(endpoints, 4));
    } else geometry.setAttribute(attr, new THREE.BufferAttribute(values, 3));
  }
  return { builder: dst, geometry: next };
}

// Normals lean far towards straight up so the sward shades with the field,
// keeping a little of each surface's own facing for depth (as before).
export const upish = (n, keep = 0.32) => norm([n[0] * keep, Math.abs(n[1]) * keep + 1, n[2] * keep]);

// Bake the sky occluded by neighbouring blades once, on the full patch.
// Each strip casts onto the vertices underneath it. Push the lighting normal
// towards the open side, so light from a gap also reaches the shorter shoots.
// Carry this same field through the reductions, including the morph targets.
export function shelterPatch(b) {
  const samples = [];
  for (const { first, tip } of b.blades) {
    const root = 3 * first;
    for (let i = first + 2; i <= tip; i += 2) {
      const a = i * 3, z = i === tip ? a : a + 3;
      const area = 0.5 * (b.pos[a + 1] + b.pos[z + 1]) - b.pos[root + 1];
      samples.push(first, (b.pos[a] + b.pos[z]) * 0.5, (b.pos[a + 1] + b.pos[z + 1]) * 0.5,
        (b.pos[a + 2] + b.pos[z + 2]) * 0.5, Math.min(1, area * 5) * (i === tip ? 0.52 : 1));
    }
  }
  let strip = 0;
  for (let i = 0; i < b.count; i++) {
    while (strip < b.blades.length && b.blades[strip].tip < i) strip++;
    const own = b.blades[strip]?.first;
    const p = i * 3;
    let depth = 0, x = 0, z = 0;
    for (let j = 0; j < samples.length; j += 5) {
      const dy = samples[j + 2] - b.pos[p + 1];
      if (dy < 0.015 || samples[j] === own) continue;
      const dx = b.pos[p] - samples[j + 1], dz = b.pos[p + 2] - samples[j + 3];
      const radius = 0.043 + 0.26 * dy;
      const w = 1 - (dx * dx + dz * dz) / (radius * radius);
      if (w <= 0) continue;
      const weight = w * w * samples[j + 4];
      depth += weight;
      x += dx * weight / radius;
      z += dz * weight / radius;
    }
    const shade = depth / (depth + 3.2);
    const bend = 0.78 / (1 + depth);
    const n = norm([b.nrm[p] + x * bend, b.nrm[p + 1], b.nrm[p + 2] + z * bend]);
    for (let k = 0; k < 3; k++) {
      b.nrm[p + k] = n[k];
      b.col[p + k] *= 1.055 - shade * (k === 0 ? 0.51 : k === 1 ? 0.43 : 0.32);
    }
  }
}

// Low, folded ribbons. A dark midrib and two differently lit shoulders keep
// the little leaves legible even when the light is directly overhead.
function floorLeaf(b, base, angle, length, width, lift, tone, sort) {
  const axis = [Math.cos(angle), 0, Math.sin(angle)];
  const side = cross(axis, Y);
  const curl = Math.sin(angle * 3 + length * 101);
  const first = b.count;
  b.weeds.push({ first, end: first + 9, sort, flat: FLAT, base, angle, length, width, lift, curl, tone });
  const leaf = (u, t, light) => {
    const h = Math.sin(t * (2.47 - 0.44 * curl)) * lift;
    const fold = (Math.abs(u) * 0.12 + u * curl * t * 0.16) * width;
    const center = add(add(base, scale(axis, length * t)), scale(Y, h + fold));
    const pos = add(center, scale(side, (u * 0.5 + curl * t * t * 0.21) * width));
    const normal = norm(add(scale(side, -u * 0.53 - curl * 0.14), add(Y, scale(axis, 0.72 * t - 0.44))));
    const i = b.vertex(pos, normal, scale(tone, light));
    b.leafUV[i] = (1 + Math.round(127 * t)) * 256 + Math.round(127 * (u + 1));
  };
  leaf(0, 0, 0.39);
  leaf(0.65 + 0.14 * curl, 0.26, 0.85);
  leaf(-0.65, 0.24, 0.71);
  leaf(1, 0.58, 1.09);
  leaf(0, 0.55, 0.75);
  leaf(-0.96, 0.52, 0.89);
  leaf(0.68, 0.84 + 0.07 * curl, 1.17);
  leaf(-0.61, 0.82, 0.98);
  leaf(0, 1, 1.22);
  b.idx.push(first, first + 1, first + 2, first + 1, first + 4, first + 2,
    first + 1, first + 3, first + 4, first + 2, first + 4, first + 5,
    first + 3, first + 6, first + 4, first + 4, first + 7, first + 5,
    first + 4, first + 6, first + 7, first + 6, first + 8, first + 7);
}

function meadowFloor(b, rng, breed, spread) {
  const turn = () => rng() * 2 * Math.PI;
  const point = () => {
    const r = spread * Math.sqrt(rng()), a = turn();
    return [Math.cos(a) * r, 0.012, Math.sin(a) * r];
  };
  // A drift has a grain. A few stems lie across it, their ends tucked
  // into the ground. Keep each fragment attached as its LOD closes up.
  const grain = turn();
  for (let i = 0; i < 16; i++) {
    const start = b.count, root = point();
    const a = i % 4 ? grain + (rng() - 0.5) * 1.6 : turn();
    const axis = [Math.cos(a), 0, Math.sin(a)];
    const edge = scale(cross(axis, Y), 0.0014 + rng() * 0.0022);
    const tone = scale(breed.straw || [3.2, 1.68, 1.44], 0.47 + rng() * 0.68);
    const middle = add(root, [0, 0.012 + rng() * 0.035, 0]);
    const end = add(root, scale(axis, 0.055 + rng() * 0.086));
    const base = sub(root, scale(axis, 0.038 + rng() * 0.043));
    base[1] = -0.006;
    b.weeds.push({ first: start, end: start + 4, sort: 'straw', flat: STRAW, points: [base, middle, end], edge: norm(edge), half: Math.hypot(...edge) * 0.8, curl: 0, tone });
    b.vertex(base, Y, scale(tone, 0.38));
    b.vertex(sub(middle, edge), Y, tone);
    b.vertex(add(middle, edge), Y, scale(tone, 0.72));
    b.vertex(end, Y, scale(tone, 0.67));
    b.idx.push(start, start + 1, start + 2, start + 2, start + 1, start + 3);
    b.details.push({ start, end: b.count, root, cover: -(0.10 + 0.42 * rng()) });
  }
  // Leaves off the trees: the sorts of open country have none among them.
  for (let i = 0; i < (breed.straw ? 0 : 4); i++) {
    const start = b.count, root = point();
    const size = 0.071 + rng() * 0.091;
    floorLeaf(b, root, turn(), size, size * (0.27 + rng() * 0.25), 0.018 + rng() * 0.032,
      scale(i % 2 ? [3.69, 1.69, 1.56] : [2.48, 0.97, 0.72], 0.69 + rng() * 0.66), 'litter');
    b.details.push({ start, end: b.count, root, cover: -(0.18 + 0.078 * i) });
  }
  // Paired leaves track a winding runner. A second colony grows in two
  // small fans, with new leaves emerging upright between flatter old ones.
  if (!breed.clover) return;
  for (let i = 0; i < 2; i++) {
    const start = b.count, root = point();
    const a = turn(), axis = [Math.cos(a), 0, Math.sin(a)];
    for (let j = 0; j < 4; j++) {
      const step = i ? (j < 2 ? -0.049 : 0.049) : (j - 1.5) * 0.043;
      const node = add(add(root, scale(axis, step)), scale(cross(axis, Y), Math.sin(a + j * 2.2) * 0.014));
      for (const sign of [-1, 1]) {
        const young = i && j % 2;
        const size = (0.046 + rng() * 0.049) * (young ? 0.74 : 1);
        const tone = scale(young ? [1.32, 1.70, 1.16] : i ? [0.92, 1.30, 1.30] : [1.12, 1.32, 1.04],
          0.86 + rng() * 0.49);
        const angle = a + (i ? j * 1.62 : Math.sin(j * 2.2) * 0.34) + sign * (1.1 + rng() * 0.75);
        floorLeaf(b, node, angle, size, size * (i ? 0.78 : 0.46),
          (young ? 0.06 : 0.023) + rng() * 0.044, tone, i ? 'trefoil' : 'sprig');
      }
    }
    b.details.push({ start, end: b.count, root, cover: 0.26 + i * 0.29 });
  }
}

/**
 * Build one meadow patch geometry.
 * @param {() => number} rng seeded generator (src/rng.js)
 * @param {string} breedName key of BREEDS
 * @param {string} levelName near (all walking levels) | wide (aerial field) | crest (skyline)
 * @param {{ flower: string | null, accent: THREE.Color | null, tint: number[] }} look
 *   flower kind for this planet, an alien flower colour, and the estimated
 *   instance tint the flower colours are divided by
 * @param {number[]} [target] mean blade colour the patch is graded to
 */
export function buildMeadowPatch(rng, breedName, levelName, look, target) {
  const breed = BREEDS[breedName] || BREEDS.meadow;
  const level = LEVELS[levelName];
  const range = (r) => r[0] + (r[1] - r[0]) * rng();
  const b = new Builder();
  const spread = level.spread || 0.42;
  const meanTop = (breed.height[0] + breed.height[1]) * 0.5;

  // colour sets as multipliers about their weighted mean (the instance tint is
  // the mean); living sets at 60% strength, dead blades at 40%
  const w = breed.variants, wsum = w[0] + w[1] + w[2];
  const mean = [0, 1, 2].map((k) => (breed.colors[0][k] * w[0] + breed.colors[1][k] * w[1] + breed.colors[2][k] * w[2]) / wsum);
  const mult = breed.colors.map((c, i) => c.map((v, k) => 1 + (v / mean[k] - 1) * (i === 3 ? 0.4 : 0.6)));
  const pickVariant = () => {
    let p = rng() * wsum, v = 0;
    while (v < 2 && p >= w[v]) { p -= w[v]; v++; }
    return v;
  };

  // brightness from the shaded crown to the lit tips, half by the blade's own
  // length and half by height in the sward (short shoots stay in its shade)
  // Wide blades represent many overlapping stems. A deep black base on
  // each one would turn the distant crowns into rows of dark speckles.
  const ramp = (t, y) => levelName !== 'near' ? 0.41 + 0.51 * t :
    0.135 + 1.235 * Math.pow(Math.min(1, 0.5 * t + 0.5 * Math.max(0, y) / meanTop), 0.94);

  // The crown holds the base upright. The longer outside blades yield under
  // their own weight, twisting as they bend over their shorter neighbours.
  const curve = (root, bend, length, lean, rows) => {
    const side = norm(cross(Y, bend), [1, 0, 0]);
    const flex = rows.length > 1 ? lean * lean : 0;
    const twist = flex * Math.sin(root[0] * 71 + root[2] * 83 + length * 21);
    const reach = 0.97 * Math.sqrt(1 - lean * lean);
    const point = t => {
      const rise = t * (reach + (1 - t) * (0.19 + flex * (0.45 + 0.61 * t)));
      const arc = add(scale(bend, lean * t * (0.18 + 0.82 * t)), scale(Y, rise));
      return add(root, scale(add(arc, scale(side, 0.13 * twist * t * t)), length));
    };
    const direction = t => norm(sub(point(t + 0.01), point(t - 0.01)));
    // its place, the way it runs there, the way its face looks and the way across it
    const at = t => {
      const c = point(t), along = direction(t);
      const face = norm(cross(add(side, scale(bend, twist * t * 1.65)), along));
      return { c, along, face, edge: norm(cross(along, face)) };
    };
    return { side, at, point };
  };
  const strokes = []; let heart = null;   // the blades again and the tuft each is of, for the leaves within reach (hand-blades.js)
  const blade = (root, bend, length, width, lean, rows, tone, keep, kind = 'leaf') => {
    const { side, at, point } = curve(root, bend, length, lean, rows);
    const { c: tip, along: end } = at(1);
    const first = b.count;
    if (levelName === 'near') strokes.push({ first, rows, tone, kind, at, point, heart: kind === 'sprig' ? null : heart, half: width * 0.5, another: (lot) => {
      const turn = 1.3 * (lot() - 0.5), way = [bend[0] * Math.cos(turn) - bend[2] * Math.sin(turn), 0, bend[0] * Math.sin(turn) + bend[2] * Math.cos(turn)];
      const foot = add(root, [0.022 * (lot() - 0.5), 0, 0.022 * (lot() - 0.5)]);
      return curve(foot, way, length * (0.55 + 0.55 * lot()), Math.min(0.92, Math.max(0.04, lean * (0.6 + 0.8 * lot()))), [0, 1]);
    } });
    for (const t of rows) {
      const { c, face, edge } = at(t);
      const half = width * 0.5 * (1 - Math.pow(t, 1.85));
      const k = ramp(t, c[1]);
      const color = [tone[0] * k, tone[1] * k, tone[2] * k];
      b.vertex(sub(c, scale(edge, half)), upish(norm(add(face, scale(edge, 0.53))), 0.53), color);
      b.vertex(add(c, scale(edge, half)), upish(norm(sub(face, scale(edge, 0.53))), 0.53), color);
    }
    const kt = ramp(1, tip[1]);
    b.vertex(tip, upish(norm(cross(side, end))), [tone[0] * kt, tone[1] * kt, tone[2] * kt]);
    b.strip(first, keep);
  };

  const bladeTone = (variant) => {
    const dead = rng() < breed.dry;
    const m = mult[dead ? 3 : variant];
    const shade = 0.77 + rng() * 0.46;
    return [m[0] * shade, m[1] * shade, m[2] * shade];
  };

  // tufts: blades rise from a crown a few centimetres across and fan outward,
  // the outer ones leaning furthest
  // tuft heights are stratified over the breed's range, so every level of
  // detail has the same mean height (a lone far tuft stands at the middle)
  const order = Array.from({ length: level.tufts }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  // The crowns are drawn first, so that every sort grown from one seed stands
  // on the same feet: the soil's shade is stamped once for all of them.
  const crowns = [], blooms = [];
  for (let ti = 0; ti < level.tufts; ti++) {
    const r = level.tufts === 1 ? 0.04 * rng() : Math.sqrt((ti + rng()) / level.tufts) * spread * 0.8;
    // Stratify the broad field in angle as well as radius. Each patch
    // still receives its own continuous rotation at placement.
    const a = levelName !== 'near' ? ti * 2.39996323 + (rng() - 0.5) * 0.48 : rng() * Math.PI * 2;
    crowns.push(Math.cos(a) * r, Math.sin(a) * r);
  }
  for (let ti = 0; ti < level.tufts; ti++) {
    const centre = [crowns[ti * 2], 0, crowns[ti * 2 + 1]];
    const q = (order[ti] + 0.5 + (rng() - 0.5) * 0.3) / level.tufts;
    const height = breed.height[0] + (breed.height[1] - breed.height[0]) * q;
    const width = range(level.width) * (levelName === 'near' ? breed.slim || 1 : 1);
    const variant = pickVariant();
    const count = Math.round(range(levelName === 'near' && breed.blades || level.blades));
    const flowering = breed.bloom && rng() < 0.45; heart = centre;
    for (let i = 0; i < count; i++) {
      const angle = rng() * Math.PI * 2;
      const reach = Math.sqrt(rng());
      const out = [Math.cos(angle), 0, Math.sin(angle)];
      const root = add(add(centre, scale(out, reach * 0.06 * (breed.crown || 1) * spread / 0.42)), [0, -0.02, 0]);
      const swing = (rng() * 2 - 1) * 0.7;
      const bend = [Math.cos(angle + swing), 0, Math.sin(angle + swing)];
      const lean = Math.min(0.9, breed.lean[0] + (breed.lean[1] - breed.lean[0]) * (reach * 0.6 + rng() * 0.4));
      // Keep at least one stem of every crown all the way to the horizon.
      const keep = i === 0 || (i === 1 && ti % 2 === 0) ? 2 : i < 3 ? 1 : 0;
      const length = height * (0.65 + rng() * 0.5);
      if (levelName === 'crest') root[1] -= 0.22;
      const tone = bladeTone(variant);
      blade(root, bend, levelName === 'crest' ? length * 1.25 + 0.22 : length, width * (0.8 + rng() * 0.4), lean,
        lean > level.arch ? level.archRows : level.rows, tone, keep);
      // a woody stem carries short sprigs all the way up, the top ones in flower
      if (levelName === 'near' && breed.sprigs && i < 5) for (let s = 0; s < breed.sprigs; s++) {
        const t = 0.3 + 0.62 * (s + rng() * 0.6) / breed.sprigs, way = angle + s * 2.4 + rng();
        const at = add(root, scale(add(scale(bend, lean * t * (0.18 + 0.82 * t)), scale(Y, t * (0.97 * Math.sqrt(1 - lean * lean) + (1 - t) * 0.19))), length));
        const bloom = flowering && t > 0.58 && rng() < 0.75, colour = bloom ? scale([1, 1, 1], 0.7 + rng() * 0.5) : bladeTone(variant);
        if (bloom) blooms.push(b.count);
        blade(at, [Math.cos(way), 0, Math.sin(way)], length * (0.18 + 0.14 * rng()), 0.008 + rng() * 0.005, 0.45 + rng() * 0.35, level.rows, colour, 0, 'sprig');
      }
    }
    // Last year's leaves hang round the foot of a tuft and hide the soil there.
    if (levelName === 'near') for (let i = 0; i < (breed.thatch || 0) * 2; i++) {
      const angle = rng() * Math.PI * 2, out = [Math.cos(angle), 0, Math.sin(angle)];
      blade(add(add(centre, scale(out, 0.02)), [0, -0.004, 0]), out, height * (0.42 + rng() * 0.4), width * 1.2, 0.9 + rng() * 0.07,
        level.rows, scale(mult[3], 0.62 + rng() * 0.4), 0, 'dead');
    }
  }
  heart = null;
  // short shoots and thatch between the tufts, reaching past them so the edge frays
  for (let i = 0; i < level.under; i++) {
    const r = Math.sqrt(rng()) * spread, a = rng() * Math.PI * 2;
    const angle = rng() * Math.PI * 2;
    const root = [Math.cos(a) * r, -0.012, Math.sin(a) * r];
    blade(root, [Math.cos(angle), 0, Math.sin(angle)], range(breed.under), range(level.width) * 0.78,
      0.1 + rng() * 0.78, level.underRows, bladeTone(Math.floor(rng() * 3)), i < 12 ? 1 : 0, 'shoot');
  }

  const bladeEnd = b.idx.length;

  const leafTone = (albedo, m = 1) => [0, 1, 2].map((k) => albedo[k] / mean[k] * m);
  const stalk = (base, top, halfWidth, tone) => {
    const along = norm(sub(top, base));
    const side = scale(norm(cross(along, [1, 0, 0]), [0, 0, 1]), halfWidth);
    const n = upish(norm(cross(side, along)), 0.4);
    const first = b.count;
    b.weeds.push({ first, end: first + 4, sort: 'stem', flat: STALK, base, top, half: halfWidth, curl: 0, tone });
    b.vertex(sub(base, side), n, scale(tone, 0.6)); b.vertex(add(base, side), n, scale(tone, 0.6));
    b.vertex(sub(top, side), n, tone); b.vertex(add(top, side), n, tone);
    b.idx.push(first, first + 1, first + 3, first, first + 3, first + 2);
  };
  const flowerHead = (kind, centre, facing, radius, dome, petals, middle, segments) => {
    const helper = Math.abs(facing[1]) < 0.9 ? Y : [1, 0, 0];
    const u = norm(cross(facing, helper)), v = cross(u, facing);
    const stem = b.weeds.at(-1); stem.sort = 'none';   // (it grows with its flower)
    b.weeds.push({ first: b.count, end: b.count + 1 + segments, sort: 'flower', kind, flat: HEAD, base: stem.base, centre, facing, across: [u, v], radius, dome, petals, stem: stem.tone, curl: segments, tone: middle });
    const first = b.vertex(add(centre, scale(facing, radius * dome)), facing, middle);
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const out = add(scale(u, Math.cos(a)), scale(v, Math.sin(a)));
      // petals droop a little at their tips
      b.vertex(sub(add(centre, scale(out, radius)), scale(facing, radius * 0.15)), norm(add(facing, scale(out, dome))), petals);
    }
    for (let i = 0; i < segments; i++) b.idx.push(first, first + 1 + ((i + 1) % segments), first + 1 + i);
  };

  const rosettes = breed.rosette ? level.rosette : 0;
  let flowered = false;
  for (let k = 0; k < rosettes; k++) {
    const start = b.count;
    const R = breed.rosette;
    const r = Math.sqrt(rng()) * spread * 0.85, a = rng() * Math.PI * 2;
    const root = [Math.cos(a) * r, 0.005, Math.sin(a) * r];
    const count = levelName === 'near' ? Math.round(range(R.leaves)) : 4;
    const turn = rng() * Math.PI * 2;
    const tone = leafTone(R.leaf, 0.91 + rng() * 0.37);
    for (let i = 0; i < count; i++) {
      // Younger leaves at the centre curl up over the older, longer ones.
      // Subtend the golden angle instead of stamping a regular star.
      const age = i / (count - 1);
      const angle = turn + i * 2.399963 + (rng() - 0.5) * 0.58;
      const curl = 0.22 + 0.43 * age + 0.17 * rng();
      const length = range(R.length) * (k ? 1.09 : 0.93);
      floorLeaf(b, root, angle, length * (1.13 - 0.52 * age), length * R.width * (k ? 1.42 : 1.18),
        length * curl, scale(tone, 0.92 + age * 0.58), (look.flower === 'dandelion') === !k ? 'dandelion' : 'plantain');
    }
    // the first rosette of the near patch may carry this planet's flower
    if (level.flower && look.flower && !flowered && FLOWERS[look.flower] && look.flower !== 'clover') {
      flowered = true;
      const F = FLOWERS[look.flower];
      const height = range(F.height);
      const lean = [(rng() * 2 - 1) * height * 0.2, 0, (rng() * 2 - 1) * height * 0.2];
      const top = add(add(root, scale(Y, height)), lean);
      stalk(root, top, 0.0015, leafTone(R.leaf, 1.1));
      const [petals, middle] = flowerColours(F, look);
      flowerHead(look.flower, top, norm(add(Y, scale(norm(lean), 0.4))), F.size, F.dome, petals, middle, 6);
    }
    b.details.push({ start, end: b.count, root, cover: 2 });
  }
  if (level.clover && breed.clover) {
    const start = b.count;
    const C = breed.clover;
    const r = Math.sqrt(rng()) * spread * 0.85, a = rng() * Math.PI * 2;
    const root = [Math.cos(a) * r, 0, Math.sin(a) * r];
    const tone = leafTone(C.leaf, 0.7 + rng() * 0.12);
    for (let s = 0; s < 2; s++) {
      const angle = rng() * Math.PI * 2;
      const out = [Math.cos(angle), 0, Math.sin(angle)];
      const height = range(C.stalk);
      const top = add(add(root, scale(Y, height)), scale(out, height * (0.1 + rng() * 0.3)));
      stalk(root, top, 0.0012, scale(tone, 1.1));
      const length = range(C.length) * 2.35;
      for (let l = 0; l < 3; l++) {
        const la = angle + (l / 3) * Math.PI * 2;
        const dir = [Math.cos(la), 0, Math.sin(la)], side = cross(dir, Y);
        const first = b.count;
        b.weeds.push({ first, end: first + 6, sort: 'trefoil', lobe: true, flat: LOBE, top, angle: la, length, curl: 0, tone });
        // A folded blade with a pale chevron below a notched lip.
        const lobe = (t, u, lift, value) => {
          const pos = add(add(top, scale(dir, t * length)), scale(side, u * length));
          pos[1] += lift * length;
          b.vertex(pos, norm(add(Y, scale(side, -u * 0.9))), scale(tone, value));
        };
        lobe(0, 0, 0, 0.52);
        lobe(0.54, -0.46, 0.25, 0.89);
        lobe(0.54, 0.46, 0.25, 1.04);
        lobe(0.97, -0.28, 0.28, 1.16);
        lobe(0.85, 0, 0.15, 1.43);
        lobe(0.97, 0.28, 0.28, 1.29);
        b.idx.push(first, first + 2, first + 1, first + 1, first + 2, first + 4,
          first + 1, first + 4, first + 3, first + 2, first + 5, first + 4);
      }
    }
    if (look.flower === 'clover' && level.flower) {
      const F = FLOWERS.clover;
      const height = range(F.height);
      const top = add(root, [0.01, height, -0.008]);
      stalk(root, top, 0.0012, scale(tone, 1.1));
      const [petals, middle] = flowerColours(F, look);
      flowerHead('clover', top, Y, F.size, F.dome, petals, middle, 6);
    }
    b.details.push({ start, end: b.count, root });
  }
  if (levelName === 'near') {
    meadowFloor(b, rng, breed, spread);
    shelterPatch(b);
  }
  const grass = b.geometry(bladeEnd);
  if (target) {
    const own = grass.userData.meadowColor;
    matchMeadowColor(grass, target);
    // flowers keep a colour of their own, over the tint their country has
    for (const first of blooms) for (let i = first; i <= first + 2 * level.rows.length; i++) for (let k = 0; k < 3; k++) {
      grass.attributes.color.array[i * 3 + k] *= breed.bloom[k] * own[k] / target[k];
    }
    // (what is too far off to show a flower still has its colour)
    if (blooms.length) grass.userData.meadowColor = meanColor({ pos: b.pos, col: grass.attributes.color.array, idx: b.idx }, bladeEnd);
  }
  if (levelName !== 'near') return calmMeadow(grass, 0.6);
  grass.userData.crowns = crowns;
  const mid = reducePatch(b, grass, 1);
  const far = reducePatch(mid.builder, mid.geometry, 2);
  // the leaves within reach are left to grow by whoever has them to show; out of numbers of
  // their own, so that no other mesh depends on how
  return { grass, grassMid: mid.geometry, grassFar: far.geometry, hand: handPatch(b, grass, strokes, makeRng('hand:' + breedName + ':' + crowns[0]), ramp, bladeEnd, null, breed.sun) };
}

// Area-weighted mean vertex colour of the blades (the first `end` indices):
// what a patch adds up to once it is a few pixels across.
function meanColor(b, end) {
  const acc = [0, 0, 0];
  let total = 0;
  const P = b.pos, C = b.col, I = b.idx;
  for (let i = 0; i < end; i += 3) {
    const a = I[i] * 3, c = I[i + 1] * 3, d = I[i + 2] * 3;
    const ux = P[c] - P[a], uy = P[c + 1] - P[a + 1], uz = P[c + 2] - P[a + 2];
    const vx = P[d] - P[a], vy = P[d + 1] - P[a + 1], vz = P[d + 2] - P[a + 2];
    const area = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    for (let k = 0; k < 3; k++) acc[k] += area * (C[a + k] + C[c + k] + C[d + k]) / 3;
    total += area;
  }
  return acc.map((v) => v / Math.max(total, 1e-9));
}

// Seen from so far that a blade is a pixel or less, light and dark ones side by
// side are dots strewn on the ground: draw them in toward the colour they add up to.
export function calmMeadow(geometry, share) {
  const { array } = geometry.attributes.color, mean = geometry.userData.meadowColor;
  for (let i = 0; i < array.length; i++) array[i] += (mean[i % 3] - array[i]) * share;
  return geometry;
}

// Scale a coarser level's blade colours so its mean matches the near level's:
// at the switch distance a patch is a few pixels and only its sum shows.
export function matchMeadowColor(geometry, target) {
  const own = geometry.userData.meadowColor;
  const color = geometry.attributes.color;
  const gain = own.map((v, k) => target[k] / Math.max(v, 1e-6));
  for (let i = 0; i < color.count; i++) {
    color.setXYZ(i, color.getX(i) * gain[0], color.getY(i) * gain[1], color.getZ(i) * gain[2]);
  }
  color.needsUpdate = true;
  geometry.userData.meadowColor = target.slice();
  return geometry;
}

// A flower's vertex colours: its albedo divided by the instance tint the
// scatter multiplies every vertex by. Alien worlds use the palette accent.
function flowerColours(F, look) {
  let petals = F.petals, middle = F.centre;
  if (look.accent) {
    const a = look.accent;
    const peak = Math.max(a.r, a.g, a.b, 1e-3);
    petals = [a.r / peak * 0.55, a.g / peak * 0.55, a.b / peak * 0.55];
    middle = [0.55, 0.4, 0.05];
  }
  const t = look.tint;
  return [petals.map((v, k) => Math.min(12, v / t[k])), middle.map((v, k) => Math.min(12, v / t[k]))];
}

// The tint the scatter gives a grass instance is about the ground colour pulled
// 44% towards grassTint; the ground is unknown here, so use grassTint with a
// floor on its weak channels (overcompensating a near-zero channel would make
// a flower glow wherever the soil is a little warmer).
export function estimateMeadowTint(grassTint) {
  const c = [grassTint.r, grassTint.g, grassTint.b];
  const peak = Math.max(...c);
  return c.map((v) => Math.max(v * 1.1, peak * 0.35, 0.02));
}

// which flower a planet grows (one kind per world keeps a meadow coherent)
export function meadowFlower(planet, breed, rng) {
  const alien = planet.type === 'toxic' || planet.type === 'exotic';
  if (breed === 'dry') return { flower: rng() < 0.5 ? 'daisy' : null, alien };
  const roll = rng();
  return { flower: roll < 0.45 ? 'daisy' : roll < 0.8 ? 'dandelion' : 'clover', alien };
}
