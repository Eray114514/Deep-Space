// Deterministic understory placement shared by the streaming worker and
// the synchronous path. No meshes, renderer or live scene state here.
import { Vector3 } from '../vendor/three.core.js';
import { direction, mixBits } from './vegetation/cell-grid.js';
import { riverBank } from './vegetation/river-bank.js';
import { TerrainHeightField } from './terrain-height-field.js';

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// What grows, and where. One plant may grow by several rules: the lady fern
// of a temperate wood is knee high and keeps to its drifts, the one on a
// rainforest floor is half as big again and nearly everywhere.
//   plant            which of the drawn plants
//   size             it is laid between these many times its scanned size
//   peak             plants to the square metre in the middle of a drift
//   drift            the drifts: their size in metres, and between which values of
//                    the field a drift's edge thickens to its middle
//   fine             clumps inside a drift, the same three numbers
//   stray            share of that density found anywhere the ground suits
//   valley           whole countries of it, two kilometres across, and none between them: the
//                    values of that field between which it comes in
//   vary             how far one plant's green may lean from the next one's, toward
//                    the yellow of a new leaf or the blue of an old one
//   keep             share of its plants still drawn as pictures in the distance.
//                    The small ones of a rainforest floor stand so thick that the
//                    rest are not missed: those shrink away where their meshes end
//   light            share of its plants that go from the near mesh straight to
//                    their picture: among as many again with a mesh across the
//                    clearing, a picture there is not told from one
//   suit(e)          how well the ground suits, 0 and up (past 1: thicker than its
//                    peak). e: wood (cover of the trees above), moist (-0.5 dry ..
//                    0.5 wet), t (height of the land, 0 shore .. 1 summit), slope
//                    (rise over run), snow, hem (snow, and where its lowest drifts lie), rain (0 temperate .. 1 rainforest),
//                    bank (1 at the water's edge, 0 a few metres above it),
//                    bar (1 on the gravel a river has laid)
// (The graphics card sows the plants beyond the processor's by these very rules, which are read
// off the functions themselves (webgpu/world/distant-ground-plants-wgsl.js): sums, products,
// Math.max of two and smooth of what is in `e`, and nothing else.)
const open = (e) => 1 - smooth(0.03, 0.14, e.wood);
// The belt's edge: the temperate plants thin out as the rainforest's thicken.
const jungle = (e) => smooth(0.12, 0.8, e.rain);
const temperate = (e) => 1 - smooth(0.1, 0.7, e.rain);
// green things are under the snow as soon as it lies, and only straw stands out of it
const clear = (e) => 1 - smooth(0.04, 0.34, e.hem);
const mild = (e) => temperate(e) * clear(e);
const parched = (e) => temperate(e) * (1 - smooth(-0.3, -0.06, e.moist));
// Under the canopy the floor is full; where the trees stand apart it thins, and
// where one has fallen the light brings up everything tall.
const under = (e) => 0.3 + 0.7 * smooth(0.08, 0.5, e.wood);
const gap = (e) => smooth(0.04, 0.2, e.wood) * (1 - smooth(0.55, 0.9, e.wood));
export const COUNTRY = { open, jungle, temperate, clear, mild, parched, under, gap };
// `rich`: how many times its peak the best of its ground may bear
const GROWN = [
  { plant: 'lady_fern', size: [0.75, 1.25], peak: 0.4, drift: [17, 0.44, 0.62], stray: 0.05,
    suit: (e) => mild(e) * smooth(0.28, 0.6, e.wood) * smooth(0.02, 0.26, e.moist) * (1 - smooth(0.42, 0.52, e.t)) },
  { plant: 'bracken_fern', size: [0.85, 1.4], peak: 0.45, drift: [36, 0.47, 0.6], stray: 0.015,
    suit: (e) => mild(e) * smooth(0.05, 0.22, e.wood) * (1 - smooth(0.6, 0.9, e.wood)) * smooth(-0.05, 0.18, e.moist) * (1 - smooth(0.42, 0.52, e.t)) },
  { plant: 'leather_fern', size: [0.9, 1.5], peak: 0.5, drift: [9, 0.5, 0.66], stray: 0.02,
    suit: (e) => mild(e) * smooth(0.45, 0.78, e.wood) * smooth(0.12, 0.34, e.moist) * (1 - smooth(0.36, 0.46, e.t)) },
  { plant: 'leafy_weeds', size: [0.8, 1.5], peak: 0.9, drift: [6.5, 0.5, 0.68], stray: 0.03,
    suit: (e) => mild(e) * (0.22 + 0.78 * smooth(0.1, 0.4, e.wood)) * smooth(-0.3, -0.05, e.moist) * (1 - smooth(0.44, 0.54, e.t)) },
  { plant: 'grass_clumps', size: [0.9, 1.7], peak: 0.6, drift: [23, 0.47, 0.62], stray: 0.04,
    suit: (e) => (1 - 0.7 * jungle(e)) * (1 - smooth(0.25, 0.55, e.wood)) * (1 - smooth(0.5, 0.6, e.t)) * (0.5 + 0.5 * smooth(0.06, 0.2, e.slope)) * (1 - parched(e)) * clear(e) },
  { plant: 'tundra_grass', size: [0.9, 1.6], peak: 0.9, drift: [13, 0.4, 0.58], stray: 0.1,
    // (and in dry country, where those above would be the one dark green thing)
    suit: (e) => temperate(e) * Math.max(Math.max(smooth(0.47, 0.58, e.t), smooth(0.10, 0.60, e.hem)), 0.62 * parched(e) * (1 - smooth(0.25, 0.55, e.wood)))
      * (1 - smooth(0.34, 0.6, e.snow)) },
  { plant: 'field_poppy', size: [0.8, 1.2], peak: 1.2, drift: [64, 0.6, 0.72], fine: [8, 0.3, 0.62], stray: 0.004,
    suit: (e) => mild(e) * open(e) * smooth(-0.34, -0.12, e.moist) * (1 - smooth(0.16, 0.34, e.moist)) * smooth(0.03, 0.07, e.t)
      * (1 - smooth(0.34, 0.44, e.t)) * (1 - smooth(0.1, 0.22, e.slope)) },
  { plant: 'white_windflower', size: [0.5, 0.8], peak: 1.5, drift: [26, 0.53, 0.66], fine: [5, 0.25, 0.6], stray: 0.006,
    suit: (e) => mild(e) * Math.max(smooth(0.03, 0.12, e.wood) * (1 - smooth(0.42, 0.7, e.wood)), 0.5 * smooth(0.12, 0.3, e.moist))
      * smooth(-0.02, 0.16, e.moist) * (1 - smooth(0.4, 0.5, e.t)) },

  // Along a temperate river: broad leaves in the damp behind the gravel, tall
  // clumps leaning over the water, and higher up the coarse grass of the fells.
  { name: 'bank:weeds', plant: 'leafy_weeds', size: [1.0, 1.8], peak: 1.5, drift: [7, 0.36, 0.56], stray: 0.08, vary: 0.3,
    suit: (e) => mild(e) * smooth(0.25, 0.7, e.bank) * (1 - e.bar) * (1 - smooth(0.36, 0.5, e.t)) },
  { name: 'bank:clumps', plant: 'grass_clumps', size: [1.2, 2.3], peak: 0.7, drift: [11, 0.42, 0.6], stray: 0.06, vary: 0.3,
    suit: (e) => mild(e) * smooth(0.3, 0.8, e.bank) * (1 - 0.9 * e.bar) * (1 - smooth(0.4, 0.56, e.t)) },
  { name: 'bank:tundra', plant: 'tundra_grass', size: [1.0, 1.9], peak: 1.1, drift: [9, 0.4, 0.58], stray: 0.1,
    suit: (e) => temperate(e) * smooth(0.25, 0.7, e.bank) * (1 - 0.9 * e.bar) * smooth(0.26, 0.42, e.t) * (1 - smooth(0.3, 0.6, e.snow)) },

  // The rainforest floor, from the ankle up.
  // a carpet of heart-shaped leaves, and broad weeds through it
  { name: 'rain:carpet', plant: 'money_plant', size: [1.0, 1.9], peak: 3, drift: [9, 0.3, 0.5], stray: 0.25, vary: 0.5, keep: 0.6,
    suit: (e) => jungle(e) * under(e) },
  { name: 'rain:weeds', plant: 'leafy_weeds', size: [1.1, 2.1], peak: 1.2, drift: [5.5, 0.36, 0.56], stray: 0.2, vary: 0.5, keep: 0.6,
    suit: (e) => jungle(e) * (0.45 + 0.55 * under(e)) },
  { name: 'rain:low_fern', plant: 'leather_fern', size: [1.1, 1.9], peak: 0.65, drift: [8, 0.34, 0.54], stray: 0.12, vary: 0.4, keep: 0.8, light: 0.5,
    suit: (e) => jungle(e) * (0.25 + 0.75 * smooth(0.3, 0.75, e.wood)) },
  // to the knee and the waist
  { name: 'rain:fern', plant: 'lady_fern', size: [1.0, 1.9], peak: 0.7, drift: [14, 0.32, 0.52], stray: 0.15, vary: 0.4, light: 0.5,
    suit: (e) => jungle(e) * under(e) },
  { name: 'rain:philodendron', plant: 'xanadu', size: [1.3, 2.6], peak: 0.34, rich: 1.5, drift: [11, 0.32, 0.52], stray: 0.12, vary: 0.5, light: 0.4,
    suit: (e) => jungle(e) * under(e) * (1 + 0.5 * e.bank) },
  // to the chest, in the gaps: what stands over the head there are saplings and
  // big-leaved herbs (vegetation/scrub-country.js)
  { name: 'rain:frond', plant: 'bracken_fern', size: [1.0, 1.65], peak: 0.22, drift: [26, 0.38, 0.56], stray: 0.06, vary: 0.4,
    suit: (e) => jungle(e) * (0.45 + 0.55 * gap(e)) },

  // Hillsides in flower. (A rule's place in this list is its seed: new ones come last.)
  // Lupins on the open, damp floors and lower slopes of some valleys, thick as a crop
  { plant: 'hill_lupin', size: [1.0, 1.4], peak: 3.7, valley: [0.46, 0.56], drift: [256, 0.4, 0.55], fine: [14, 0.16, 0.5], stray: 0.004, vary: 0.12,
    suit: (e) => mild(e) * (1 - smooth(0.05, 0.3, e.wood)) * smooth(-0.26, -0.04, e.moist) * (1 - smooth(0.48, 0.6, e.t)) * (1 - smooth(0.4, 0.55, e.slope)) },
  // willowherb where a wood thins out, up its slopes and about its clearings
  { plant: 'rosebay', size: [0.85, 1.25], peak: 3.2, valley: [0.45, 0.55], drift: [128, 0.4, 0.55], fine: [9, 0.16, 0.48], stray: 0.004, vary: 0.12,
    suit: (e) => mild(e) * (0.5 + 0.5 * smooth(0.02, 0.08, e.wood)) * (1 - smooth(0.2, 0.5, e.wood)) * smooth(-0.24, -0.04, e.moist) * (1 - smooth(0.46, 0.58, e.t)) },
];
export const SETS = { lush: GROWN, ocean: GROWN };

export const CELL = 16;             // metres across a cell of plants
export const GRID = 4;       // the ground under a cell is sampled on a grid this many squares across
const RECORD = 14;

// Keep the same posture at every level, including the cached distant cards.
// The two lateral scales are reciprocal, preserving the crown's footprint.
export function plantAxes(out, at, east, north, up, yaw, size, height, spread, lean) {
  const c = Math.cos(yaw), s = Math.sin(yaw), ct = Math.cos(lean), st = Math.sin(lean);
  for (let k = 0; k < 3; k++) {
    const e = east.getComponent(k), n = north.getComponent(k), u = up.getComponent(k);
    const side = e * c + n * s;
    out[at + k] = (side * ct - u * st) * (size * spread);
    out[at + 3 + k] = (u * ct + side * st) * (size * height);
    out[at + 6 + k] = (n * c - e * s) * (size / spread);
  }
}

const _v = new Vector3(), _up = new Vector3();
const _east = new Vector3(), _north = new Vector3();
const _nodes = new Float64Array((GRID + 1) * (GRID + 1) * 4);
const _climate = new Float64Array((GRID + 1) * (GRID + 1) * 9);
const _river = new Float64Array((GRID + 1) * (GRID + 1)), _above = new Float64Array((GRID + 1) * (GRID + 1));
const _thick = new Float64Array((GRID + 1) * (GRID + 1));
const _corner = new Float64Array(20), _plain = new Float64Array((GRID + 1) * (GRID + 1) * 3);
const unit = (seed, k) => (mixBits((seed + Math.imul(k, 0x9e3779b9)) >>> 0) >>> 8) / 16777216;

// Smooth noise over metres, the same wherever it is asked.
function lattice(x, y, z, salt) {
  return (mixBits((Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f) ^ salt) >>> 0) >>> 8) / 16777216;
}
function noise(x, y, z, salt) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
  const at = (a, b, c) => lattice(ix + a, iy + b, iz + c, salt);
  const mix = (a, b, t) => a + (b - a) * t;
  return mix(mix(mix(at(0, 0, 0), at(1, 0, 0), ux), mix(at(0, 1, 0), at(1, 1, 0), ux), uy),
    mix(mix(at(0, 0, 1), at(1, 0, 1), ux), mix(at(0, 1, 1), at(1, 1, 1), ux), uy), uz);
}
// The lattices of these fields go into 256 metres a whole number of times. From the middle of a world
// a graphics card can say no better than to a hand's breadth where a place is; so it is told its
// metres apart from the rest, and finds the same square of the lattice and the same place in it.
export const steps = (metres) => Math.round(256 / metres);
// A drift has a ragged edge: a second, finer field frays the first.
const field = (x, y, z, many, salt) => noise(x * many / 256, y * many / 256, z * many / 256, salt);
const drifted = (x, y, z, scale, salt) => 0.68 * field(x, y, z, steps(scale), salt) + 0.32 * field(x, y, z, steps(scale * 0.29), salt ^ 0x5bd1e995);

export const VALLEY = 2048;
// What is green thins out under the snow and is gone where its lowest drifts lie,
// which is lower than snowWeightAt knows: in heights of the band over which it closes
export const HEM = [-0.45, -0.27];
const hemOf = (p, dir, h) => (p.pal.snow && p.pal.snowLine < 1e8 ? smooth(...HEM, (h - p.snowLineAt(Math.abs(dir.y))) / (0.1 * p.hAmp)) : 0);

// How thick a plant stands at a place for the drifts of its rule alone, 0..1:
// thick in the middle of one, a stray plant or none between them. The place is
// that at the level of the world's radius, whatever stands there.
export function thickness(rule, x, y, z) {
  const country = rule.valley ? smooth(rule.valley[0], rule.valley[1], noise(x / VALLEY, y / VALLEY, z / VALLEY, rule.salt ^ 0x6a09e667)) : 1;
  if (country <= 0) return 0;
  let thick = smooth(rule.drift[1], rule.drift[2], drifted(x, y, z, rule.drift[0], rule.salt));
  if (rule.fine && thick > 0) thick *= smooth(rule.fine[1], rule.fine[2], field(x, y, z, steps(rule.fine[0]), rule.salt ^ 0x2545f491));
  return Math.min(1, thick + rule.stray) * country;
}

export const cellSeedOf = (face, x, y, seed) => mixBits((Math.imul(face + 1, 0x9e3779b1) ^ Math.imul(x, 0x85ebca77) ^ Math.imul(y, 0xc2b2ae3d) ^ seed) >>> 0);

export function plantRules(planet, kinds) {
  const rules = [];
  SETS[planet.type].forEach((rule, index) => {
    const kind = kinds.find(each => each.id === rule.plant);
    if (kind) rules.push({ ...rule, kind, name: rule.name ?? rule.plant,
      salt: mixBits((planet.intSeed ^ Math.imul(index + 1, 0x3c6ef372)) >>> 0) });
  });
  return rules;
}

// How far a place lies on the sand behind a beach, 0 to 1: the grass's own rule
// (countryAt in vegetation/cell-sampling.js), which is dry and yellow there.
function strandAt(p, dir, shore, river) {
  if (!p.hasLiquid || !p.landform || shore >= 8) return 0;
  const x = dir.x * p.R, y = dir.y * p.R, z = dir.z * p.R, sway = p.fieldAt(x * 0.013 + 3.7, y * 0.013 + 3.7, z * 0.013 + 3.7) - 0.5;
  return (1 - smooth(1.8, 6, shore + 4 * sway)) * Math.max(smooth(30, 190, river * (1 + 1.1 * sway)), 1 - smooth(0, 0.9, shore));
}

// Places to the side of a cell for the plants of a rule, each for one plant at most.
export const lanesOf = (rule, area) => Math.max(1, Math.ceil(Math.sqrt(rule.peak * (rule.rich ?? 1) * area)));

// Every plant of one cell. The ground is sampled on a grid across the cell:
// how thick each rule's plant stands is worked out at the grid's nodes, and a plant
// stands on the plane between the nodes about it. One that the walker comes
// close to is set on the ground under its own root.
export function buildPlantCell(p, rules, cell, exclusions) {
  const full = p.fullMaxFreq, G = GRID, W = G + 1;
  const nodes = _nodes;       // x, y, z, height
  let wet = 0;
  for (let j = 0; j <= G; j++) {
    for (let i = 0; i <= G; i++) {
      direction(cell.face, cell.x + i / G, cell.y + j / G, cell.n, _v);
      const h = p.height(_v, full), o = (j * W + i) * 4;
      _plain[o / 4 * 3] = _v.x * p.R; _plain[o / 4 * 3 + 1] = _v.y * p.R; _plain[o / 4 * 3 + 2] = _v.z * p.R;
      nodes[o] = _v.x * (p.R + h); nodes[o + 1] = _v.y * (p.R + h); nodes[o + 2] = _v.z * (p.R + h); nodes[o + 3] = h;
      // metres to running water, below zero in it
      const at = p.landform ? p.groundAt(_v, full) : null, river = _river[j * W + i] = at ? at.river : 1e3; _above[j * W + i] = at ? at.rel : 1e3;
      if ((p.hasLiquid && h < p.seaLevel + 1.2) || river < -3) wet++;
    }
  }
  // every cell knows where it is, the empty ones too: one still about the eye is not made twice
  const middle = ((G / 2) * W + G / 2) * 4;
  const plants = { count: 0, born: 0, centre: new Vector3(nodes[middle], nodes[middle + 1], nodes[middle + 2]) };
  if (wet === W * W) return plants;
  // the climate of the cell, at its corners
  for (let k = 0; k < 4; k++) {
    const i = (k & 1) * G, j = (k >> 1) * G, h = nodes[(j * W + i) * 4 + 3];
    direction(cell.face, cell.x + (k & 1), cell.y + (k >> 1), cell.n, _v);
    const moist = p.landMoisture(_v), snow = p.snowWeightAt(_v, h);
    _corner[k] = p.treeCoverAt(_v, h, p.landT(h), moist, snow, full);
    _corner[4 + k] = moist; _corner[8 + k] = snow;
    _corner[12 + k] = p.rainforestAt?.(_v, h, moist) ?? 0;
    _corner[16 + k] = Math.max(snow, hemOf(p, _v, h));
  }
  const side = Math.hypot(_plain[G * 3] - _plain[0], _plain[G * 3 + 1] - _plain[1], _plain[G * 3 + 2] - _plain[2]);
  const step = side / G, area = side * side;
  // and at every node: cover, wet, snow, rainforest, height of the land, slope, the water's edge, its gravel
  for (let j = 0; j <= G; j++) {
    for (let i = 0; i <= G; i++) {
      const n = j * W + i, s = i / G, t = j / G;
      for (let f = 0; f < 4; f++) {
        _climate[f * W * W + n] = (_corner[f * 4] * (1 - s) + _corner[f * 4 + 1] * s) * (1 - t) + (_corner[f * 4 + 2] * (1 - s) + _corner[f * 4 + 3] * s) * t;
      }
      const i0 = Math.max(0, i - 1), i1 = Math.min(G, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(G, j + 1);
      _climate[8 * W * W + n] = (_corner[16] * (1 - s) + _corner[17] * s) * (1 - t) + (_corner[18] * (1 - s) + _corner[19] * s) * t;
      _climate[4 * W * W + n] = p.landT(nodes[n * 4 + 3]);
      _climate[5 * W * W + n] = Math.hypot((nodes[(j * W + i1) * 4 + 3] - nodes[(j * W + i0) * 4 + 3]) / ((i1 - i0) * step),
        (nodes[(j1 * W + i) * 4 + 3] - nodes[(j0 * W + i) * 4 + 3]) / ((j1 - j0) * step));
      direction(cell.face, cell.x + s, cell.y + t, cell.n, _v);
      const beside = riverBank(_river[n], _above[n]);
      // (low ground by the sea is as lush as a river's bank only where it is rainforest)
      const tide = smooth(0.12, 0.8, _climate[3 * W * W + n]) * (1 - smooth(2.5, 9, nodes[n * 4 + 3] - p.seaLevel));
      _climate[6 * W * W + n] = p.hasLiquid ? Math.max(tide, beside.bank) : 0;
      _climate[7 * W * W + n] = beside.bar;
      // Whatever rain falls on it, sand holds none: behind a beach stand no wood's
      // floor and no ferns, but the tufts of dry country.
      const sand = strandAt(p, _v, nodes[n * 4 + 3] - p.seaLevel, _river[n]);
      if (sand > 0) {
        _climate[n] *= 1 - sand; _climate[3 * W * W + n] *= 1 - sand;
        _climate[W * W + n] += (-0.45 - _climate[W * W + n]) * sand;
      }
    }
  }
  direction(cell.face, cell.x + 0.5, cell.y + 0.5, cell.n, _up);
  const up = _up.clone();
  _east.set(-up.y, up.x, 0);
  if (_east.lengthSq() < 1e-6) _east.set(1, 0, 0);
  _east.addScaledVector(up, -_east.dot(up)).normalize();
  _north.crossVectors(up, _east);
  // camps, pads and buildings keep their ground clear
  const blocked = exclusions?.(plants.centre);
  const cellSeed = cellSeedOf(cell.face, cell.x, cell.y, p.intSeed);
  const env = { wood: 0, moist: 0, snow: 0, hem: 0, rain: 0, t: 0, slope: 0, bank: 0, bar: 0 };
  const list = [], spans = [];
  for (const rule of rules) {
    const kind = rule.kind;
    // how thick it stands at each node: nothing of it grows in a cell where that is nowhere
    let most = 0;
    for (let n = 0; n < W * W; n++) {
      env.wood = _climate[n]; env.moist = _climate[W * W + n]; env.snow = _climate[2 * W * W + n]; env.hem = _climate[8 * W * W + n]; env.rain = _climate[3 * W * W + n];
      env.t = _climate[4 * W * W + n]; env.slope = _climate[5 * W * W + n]; env.bank = _climate[6 * W * W + n]; env.bar = _climate[7 * W * W + n];
      const suited = rule.suit(env) * (1 - 0.94 * env.bar);
      _thick[n] = suited > 0.01 ? suited * thickness(rule, _plain[n * 3], _plain[n * 3 + 1], _plain[n * 3 + 2]) : 0;
      if (_thick[n] > most) most = _thick[n];
    }
    if (most < 0.003) continue;
    const lanes = lanesOf(rule, area);
    const each = rule.peak * area / (lanes * lanes);          // chance of a lane in the middle of a drift on perfect ground
    const kindSeed = mixBits((cellSeed ^ rule.salt) >>> 0), from = list.length / RECORD;
    const fern = kind.id.endsWith('_fern');
    for (let lane = 0; lane < lanes * lanes; lane++) {
      const seed = mixBits((kindSeed ^ Math.imul(lane + 1, 0x165667b1)) >>> 0);
      const roll = unit(seed, 0);
      if (roll >= each * most) continue;
      const s = (lane % lanes + unit(seed, 1)) / lanes, t = (Math.floor(lane / lanes) + unit(seed, 2)) / lanes;
      // the square of the grid it stands in
      const gx = Math.min(G - 1, Math.floor(s * G)), gy = Math.min(G - 1, Math.floor(t * G)), a = s * G - gx, b = t * G - gy;
      const c00 = gy * W + gx, c01 = c00 + W;
      if (roll >= each * ((_thick[c00] * (1 - a) + _thick[c00 + 1] * a) * (1 - b) + (_thick[c01] * (1 - a) + _thick[c01 + 1] * a) * b)) continue;
      const n00 = c00 * 4, n10 = n00 + 4, n01 = c01 * 4, n11 = n01 + 4;
      const h = (nodes[n00 + 3] * (1 - a) + nodes[n10 + 3] * a) * (1 - b) + (nodes[n01 + 3] * (1 - a) + nodes[n11 + 3] * a) * b;
      if (p.hasLiquid && h < p.seaLevel + 1.6) continue;
      const river = (_river[c00] * (1 - a) + _river[c00 + 1] * a) * (1 - b) + (_river[c01] * (1 - a) + _river[c01 + 1] * a) * b;
      if (river < 0.6) continue;
      // no plant of these holds to a face
      if (Math.hypot((nodes[n10 + 3] - nodes[n00 + 3]) * (1 - b) + (nodes[n11 + 3] - nodes[n01 + 3]) * b,
        (nodes[n01 + 3] - nodes[n00 + 3]) * (1 - a) + (nodes[n11 + 3] - nodes[n10 + 3]) * a) / step > 0.55) continue;
      const mixed = (k) => (nodes[n00 + k] * (1 - a) + nodes[n10 + k] * a) * (1 - b) + (nodes[n01 + k] * (1 - a) + nodes[n11 + k] * a) * b;
      const x = mixed(0), y = mixed(1), z = mixed(2);
      if (blocked?.(x, y, z)) continue;
      // (a bank winds between the nodes: near one ask on the spot, and let nothing stand in the water)
      if (river < 2 * step + 3 && p.landform) { const at = p.groundAt(_v.set(x, y, z).normalize(), full); if (at.river < 1 && at.rel < -0.03) continue; }
      const u = unit(seed, 3), lean = rule.vary ? (unit(seed, 7) - 0.5) * rule.vary : 0;
      const local = (k) => (_climate[k * W * W + c00] * (1 - a) + _climate[k * W * W + c00 + 1] * a) * (1 - b)
        + (_climate[k * W * W + c01] * (1 - a) + _climate[k * W * W + c01 + 1] * a) * b;
      let shade = 0.86 + 0.26 * unit(seed, 6);
      if (kind.roofLoss) shade *= 1 - kind.roofLoss * smooth(0.1, 0.6, local(0));
      // Fronds stand upright in damp pockets. Older, spreading crowns
      // acquire olive and rust tones, shared with their distant pictures.
      const moist = fern ? smooth(-0.15, 0.45, local(1)) : 0;
      const age = fern ? unit(seed, 10) : 0;
      const dry = fern ? smooth(0.59, 0.98, age) * (1 - 0.58 * moist) : 0;
      // the coarse grass of dry and of high ground is bleached, as the sward about it is
      const bleached = kind.id.includes('grass') ? Math.max(1 - smooth(-0.32, 0.04, local(1)), 0.85 * smooth(0.36, 0.52, local(4))) : 0;
      // A newly unfurled vase, a mature fan and a low, weathered crown.
      // Growth form is independent of the chosen scanned specimen.
      const young = fern ? 1 - smooth(0.08, 0.46, age) : 0;
      const height = fern ? 0.68 + 0.36 * unit(seed, 11) + 0.18 * moist + 0.36 * young - 0.22 * dry : 1;
      const spread = fern ? 1 + (0.12 + 0.27 * age) * unit(seed, 12) : 1;
      const tilt = fern ? (unit(seed, 13) - 0.5) * (0.55 - 0.24 * young - 0.14 * dry) : 0;
      list.push(x, y, z, unit(seed, 4) * Math.PI * 2, rule.size[0] + (rule.size[1] - rule.size[0]) * u * u,
        kind.index, Math.floor(unit(seed, 5) * kind.variants.length) % kind.variants.length,
        shade * (1 + lean + dry * 0.85 - moist * 0.27 - bleached * 0.22),
        shade * (1 + lean * 0.25 - dry * 0.28 - bleached * 0.30),
        shade * (1 - lean * 0.6 + moist * 0.26 + bleached * 0.30),
        (rule.keep === undefined || unit(seed, 8) < rule.keep ? 1 : 0) | (rule.light && unit(seed, 9) < rule.light ? 2 : 0),
        height, spread, tilt);
    }
    // nearer than its zone some plant of the rule may want more than its picture, or to be set on its own ground
    if (list.length / RECORD > from) spans.push({ kind, from, to: list.length / RECORD, zone: Math.max(kind.close, kind.exact) + side * 0.75, batches: null });
  }
  const count = list.length / RECORD;
  if (!count) return plants;
  plants.count = count;
  plants.spans = spans;
  plants.root = new Float64Array(count * 3);
  plants.axes = new Float32Array(count * 9);
  plants.scale = new Float32Array(count);
  plants.shade = new Float32Array(count * 3);       // what its leaves are multiplied by
  plants.kind = new Uint8Array(count);
  plants.variant = new Uint8Array(count);
  plants.exact = new Uint8Array(count);
  plants.far = new Uint8Array(count);               // 1: still drawn where only its picture would be. 2: it has no mesh between
  plants.reach = side * 0.75;
  for (let i = 0; i < count; i++) {
    const k = i * RECORD;
    plantAxes(plants.axes, 9 * i, _east, _north, up, list[k + 3], list[k + 4], list[k + 11], list[k + 12], list[k + 13]);
    // a finger's depth into the ground: a root on the plane between samples must not show under it
    plants.root[i * 3] = list[k] - up.x * 0.03; plants.root[i * 3 + 1] = list[k + 1] - up.y * 0.03; plants.root[i * 3 + 2] = list[k + 2] - up.z * 0.03;
    plants.scale[i] = list[k + 4]; plants.kind[i] = list[k + 5]; plants.variant[i] = list[k + 6];
    plants.shade[i * 3] = list[k + 7]; plants.shade[i * 3 + 1] = list[k + 8]; plants.shade[i * 3 + 2] = list[k + 9];
    plants.far[i] = list[k + 10];
  }
  return plants;
}

export function plantSnapshot(planet, kinds) {
  const { snow, snowLine, capLat, forest } = planet.pal;
  return {
    terrain: planet.createTerrainSnapshot(),
    climate: { type: planet.type, landTCurve: planet.landTCurve, palU: { t0: planet.palU.t0 },
      pal: { snow: !!snow, snowLine, capLat, forest: !!forest } },
    kinds: kinds.map(({ id, index, variants, close, exact, roofLoss }) =>
      ({ id, index, variants: { length: variants.length }, close, exact, roofLoss })),
  };
}

export function createPlantProducer({ terrain, climate, kinds }) {
  const p = Object.assign(TerrainHeightField.fromSnapshot(terrain), climate);
  const rules = plantRules(p, kinds);
  return cells => cells.map(cell => {
    const plants = buildPlantCell(p, rules, cell);
    for (const span of plants.spans ?? []) span.kind = span.kind.index;
    return { key: cell.key, plants };
  });
}
