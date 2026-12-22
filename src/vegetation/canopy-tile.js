// Closed woods seen from straight overhead, for ground too far off to plant:
// what "the roof of a wood" in webgpu/world/materials/terrain-wgsl.js wears.
//
// Each wood is a square that repeats, planted with the planet's own trees (the
// meshes the tree field draws last, sized and spaced as it plants them), so
// its crowns have their shapes, sizes and colours. Two layers of texels each:
//
//   0  rgb the colour over the mean colour of such a wood (0..2, linear),
//      a   the share of the sky this point sees between its neighbours
//   1  rg  how the crown leans here (the level part of its normal, signed),
//      b   height above the ground, a share of CANOPY.tall
//      a   the crown's rank: it stands where the wood is closed further than this
//
// Down the mips the texels are plain averages, so a wood keeps its colour at
// any distance. The light it loses to its own shade does not average: the
// ground shader knows what is left of that.
//
// Runs in a worker (tree-picture-worker.js): nothing here needs the renderer.
import { makeRng } from '../rng.js';
import { treeTone } from './stand-tone.js';
import { GROVE_SPREAD, RAIN_KIND, STAGE_SHARE } from './tree-lanes.js';
import { treeForm } from './tree-form.js';

export const CANOPY = { size: 512, metres: 768, tall: 56 };
export const WOODS = ['lowland', 'upland', 'rain'];   // the mixtures, in the order of their layers
const SPACING = 96 / 7;                // metres between the places a tree may stand (surface-cells.js, TREE_LANES)
const CLOSED = 0.94;                   // of which so many are taken in the heart of a wood
const FINE = 0.375;                    // metres a texel of one crown's own picture
const TURNS = 3;                       // each individual is pictured facing so many ways
const LEAFY = 0.2;                     // a block of the leaf atlas with this much leaf covers
const FLOOR = [0.030, 0.024, 0.014];   // what shows where no crown stands

// One tree from above: colour, lean and height on a small square of texels.
function pictureFromAbove({ position, normal, uv, color, index }, small, turn) {
  const c = Math.cos(turn), s = Math.sin(turn), count = position.length / 3;
  const px = new Float32Array(count), pz = new Float32Array(count);
  let reach = 0;
  for (let i = 0; i < count; i++) {
    const x = position[i * 3], z = position[i * 3 + 2];
    px[i] = x * c - z * s; pz[i] = x * s + z * c;
    reach = Math.max(reach, Math.abs(px[i]), Math.abs(pz[i]));
  }
  const half = Math.ceil(reach / FINE) + 1, n = half * 2;
  const tall = new Float32Array(n * n).fill(-1), data = new Float32Array(n * n * 5);
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], d = index[t + 2];
    const ax = px[a] / FINE + half, ay = pz[a] / FINE + half, bx = px[b] / FINE + half, by = pz[b] / FINE + half, dx = px[d] / FINE + half, dy = pz[d] / FINE + half;
    const area = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
    if (Math.abs(area) < 1e-5) continue;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, dx))), x1 = Math.min(n - 1, Math.ceil(Math.max(ax, bx, dx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, dy))), y1 = Math.min(n - 1, Math.ceil(Math.max(ay, by, dy)));
    const leaf = uv[a * 2] >= 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const wa = ((bx - x - 0.5) * (dy - y - 0.5) - (by - y - 0.5) * (dx - x - 0.5)) / area;
      const wb = ((dx - x - 0.5) * (ay - y - 0.5) - (dy - y - 0.5) * (ax - x - 0.5)) / area, wd = 1 - wa - wb;
      if (wa < 0 || wb < 0 || wd < 0) continue;
      const k = y * n + x, high = wa * position[a * 3 + 1] + wb * position[b * 3 + 1] + wd * position[d * 3 + 1];
      if (high <= tall[k]) continue;
      let gain = [0.8, 0.8, 0.8];
      if (leaf) {
        const u = wa * uv[a * 2] + wb * uv[b * 2] + wd * uv[d * 2], v = wa * uv[a * 2 + 1] + wb * uv[b * 2 + 1] + wd * uv[d * 2 + 1];
        const o = (Math.min(small.n - 1, Math.max(0, Math.floor(v * small.n))) * small.n + Math.min(small.n - 1, Math.max(0, Math.floor(u * small.n)))) * 4;
        if (small.data[o + 3] < LEAFY) continue;
        gain = [small.data[o], small.data[o + 1], small.data[o + 2]];
      }
      tall[k] = high;
      for (let q = 0; q < 3; q++) data[k * 5 + q] = gain[q] * (wa * color[a * 3 + q] + wb * color[b * 3 + q] + wd * color[d * 3 + q]);
      const nx = wa * normal[a * 3] + wb * normal[b * 3] + wd * normal[d * 3], ny = wa * normal[a * 3 + 1] + wb * normal[b * 3 + 1] + wd * normal[d * 3 + 1];
      const nz = wa * normal[a * 3 + 2] + wb * normal[b * 3 + 2] + wd * normal[d * 3 + 2], inv = 1 / Math.max(1e-6, Math.hypot(nx, ny, nz));
      data[k * 5 + 3] = (nx * c - nz * s) * inv; data[k * 5 + 4] = (nx * s + nz * c) * inv;
    }
  }
  return { half, n, tall, data };
}

// How often each tree of the roster stands in a wood: `share` picks the column
// of its species' shares.
function lots(entries, kinds, rain, column) {
  const out = []; let total = 0;
  entries.forEach((entry, i) => {
    if ((entry.kind >= RAIN_KIND) !== rain) return;
    const life = STAGE_SHARE.wood.reduce((sum, w, bit) => sum + (entry.stages >> bit & 1 ? w : 0), 0);
    const weight = (kinds[entry.kind].share[column] || 0) * life / entry.variants;
    if (weight > 0) { total += weight; out.push([total, i]); }
  });
  return { list: out.map(([to, i]) => [to / total, i]), total };
}

function plantWood(entries, pictures, pick, seed) {
  const size = CANOPY.size * 2, texel = CANOPY.metres / size, places = Math.round(CANOPY.metres / SPACING), step = size / places;
  const rng = makeRng(seed), high = new Float32Array(size * size), data = new Float32Array(size * size * 6);
  for (let k = 0; k < size * size; k++) for (let q = 0; q < 3; q++) data[k * 6 + q] = FLOOR[q] * (0.7 + 0.6 * rng());
  data.forEach((_, k) => { if (k % 6 === 5) data[k] = -1; });
  for (let row = 0; row < places; row++) for (let column = 0; column < places; column++) {
    const there = rng(), x = (column + rng()) * step, y = (row + rng()) * step, which = rng(), size_ = rng(), stretch = rng(), rank = rng(), turn = Math.floor(rng() * TURNS), tone = treeTone(rng), breadth = rng();
    if (there > CLOSED) continue;
    const i = pick.find(([to]) => which <= to)[1], { half, n, tall, data: from } = pictures[i][turn];
    const form = treeForm(entries[i].kind, 1, (k) => (k === 3 ? size_ : k === 5 ? stretch : breadth)), wide = form.width * (1 + GROVE_SPREAD), up = form.height;
    const reach = half * FINE * wide / texel, inverse = texel / (FINE * wide);
    for (let ty = Math.floor(y - reach); ty <= y + reach; ty++) for (let tx = Math.floor(x - reach); tx <= x + reach; tx++) {
      const sx = Math.floor((tx + 0.5 - x) * inverse + half), sy = Math.floor((ty + 0.5 - y) * inverse + half);
      if (sx < 0 || sy < 0 || sx >= n || sy >= n) continue;
      const s = sy * n + sx, h = tall[s] * up;
      if (tall[s] < 0) continue;
      const k = ((ty % size + size) % size) * size + (tx % size + size) % size;
      if (h <= high[k]) continue;
      high[k] = h;
      const o = k * 6, a = s * 5;
      for (let q = 0; q < 3; q++) data[o + q] = from[a + q] * tone[q];
      data[o + 3] = from[a + 3]; data[o + 4] = from[a + 4]; data[o + 5] = rank;
    }
  }
  return { size, high, data };
}

// The gaps between crowns go with the trees that make them.
function spreadRanks(rank, n) {
  for (let pass = 0, left = 1; left && pass < 24; pass++) {
    const from = rank.slice(); left = 0;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      if (from[y * n + x] >= 0) continue;
      let best = -1;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) best = Math.max(best, from[((y + dy + n) % n) * n + (x + dx + n) % n]);
      if (best >= 0) rank[y * n + x] = best; else left++;
    }
  }
}

// The sky over each point, from how high its neighbours stand round it.
function skyOver(high, n, texel) {
  const sky = new Float32Array(n * n), ways = [];
  for (let k = 0; k < 8; k++) {
    const a = k * Math.PI / 4;
    ways.push([1.6, 3.4, 6.2, 10.5].map((m) => { const x = Math.round(Math.cos(a) * m / texel), y = Math.round(Math.sin(a) * m / texel); return [x, y, 1 / (Math.hypot(x, y) * texel)]; }));
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const here = high[y * n + x]; let open = 0;
    for (const way of ways) {
      let rise = 0;
      for (const [dx, dy, inv] of way) rise = Math.max(rise, (high[((y + dy + n) % n) * n + (x + dx + n) % n] - here) * inv);
      open += 1 / (1 + rise * rise);
    }
    sky[y * n + x] = open / ways.length;
  }
  return sky;
}

const byte = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));

// One wood as its two layers of texels at full size.
function layersOf(wood, mean) {
  const n = CANOPY.size, two = wood.size, texels = n * n;
  const sum = new Float32Array(texels * 6), high = new Float32Array(texels), rank = new Float32Array(texels);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const o = y * n + x; let ranks = 0;
    for (let k = 0; k < 4; k++) {
      const s = (y * 2 + (k >> 1)) * two + x * 2 + (k & 1);
      for (let q = 0; q < 5; q++) sum[o * 6 + q] += wood.data[s * 6 + q] / 4;
      high[o] += wood.high[s] / 4;
      if (wood.data[s * 6 + 5] >= 0) { rank[o] += wood.data[s * 6 + 5]; ranks++; }
    }
    rank[o] = ranks ? rank[o] / ranks : -1;
  }
  spreadRanks(rank, n);
  const sky = skyOver(high, n, CANOPY.metres / n), a = new Uint8Array(texels * 4), b = new Uint8Array(texels * 4);
  for (let k = 0; k < texels; k++) {
    for (let q = 0; q < 3; q++) a[k * 4 + q] = byte(sum[k * 6 + q] / mean[q] / 2);
    a[k * 4 + 3] = byte(sky[k]);
    b[k * 4] = byte(sum[k * 6 + 3] * 0.5 + 0.5); b[k * 4 + 1] = byte(sum[k * 6 + 4] * 0.5 + 0.5);
    b[k * 4 + 2] = byte(high[k] / CANOPY.tall); b[k * 4 + 3] = byte(Math.max(0, rank[k]));
  }
  return [a, b];
}

// The layers of every wood a planet has, one after another. `entries` carry
// { kind, stages, variants, mesh }, `means` the mean colour of the temperate
// and of the rain canopy.
export function bakeCanopy({ entries, kinds, small, means, seed }) {
  const pictures = entries.map(({ mesh }) => Array.from({ length: TURNS }, (_, k) => pictureFromAbove(mesh, small, k * 2.4)));
  const layers = WOODS.flatMap((name, k) => {
    const rain = name === 'rain', { list, total } = lots(entries, kinds, rain, name === 'upland' ? 2 : 0);
    // a world without rainforest wears its lowland wood there
    const pick = total ? list : lots(entries, kinds, false, 0).list;
    return layersOf(plantWood(entries, pictures, pick, `${seed}:canopy:${name}`), means[rain && total ? 1 : 0]);
  });
  const all = new Uint8Array(layers[0].length * layers.length);
  layers.forEach((layer, k) => all.set(layer, k * layer.length));
  return all;
}
