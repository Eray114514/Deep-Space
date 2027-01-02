// The landform map of one world: a drained network of valley floors on six
// welded grids, plus what the country between them needs to know.
import { TerrainSimplex } from '../terrain-noise.js';
import { makeRng } from '../rng.js';
import { cellIndex, hash3, STEP_I, STEP_J } from './lattice.js';
import { carve } from './carve.js';
import { createCrustMap } from './crust-map.js';
import { solveClimate } from './climate.js';
import { layGreen } from '../climate-belts.js';
import { heap, levelAbout, roomFor } from './fire-hill.js';

const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

export function gridFor(R) {
  // valleys five to ten kilometres apart, whatever the size of the world
  const n = 2 ** Math.round(Math.log2(Math.PI / 2 * R / 7000));
  return clamp(n, 64, 512);
}

// Where snow begins at a height of `line` on the equator: y is the sine of the latitude
export const snowLineAt = (y, line) => { y = Math.abs(y); return line * (1 - 0.65 * smooth(0.45, 0.95, y) - 0.33 * smooth(0.88, 0.99, y)); };

export function buildLandform({ seed, R, land = 0.36, shelf = 0.09, relief = 1, activity = 0.6, water = true, islands = 0.5, rain = 0.5, snow = 3700, size = gridFor(R), depth = 4200, lone = 0, hill = null, where = null, cold = null }) {
  const nz = new TerrainSimplex(makeRng(seed + ':landform:N'));
  const map = createCrustMap({ seed, land, shelf, relief, activity, water, islands, lone, R });
  const salt = Math.floor(makeRng(seed + ':landform:jitter')() * 0x7fffffff);
  const net = carve({ R, seed: salt, size, fieldsAt: map.fieldsAt, noise: (x, y, z) => nz.noise(x * 0.5, y * 0.5, z * 0.5) });
  const { n, P, h, sea, u, crust, extra, rec, area } = net, count = h.length, cell = Math.PI / 2 * R / n;
  // The rivers were cut to a lower sea. Flood them, so valleys end in inlets.
  let datum = 0;
  if (water) {
    const step = Math.max(1, Math.floor(count / 200000)), dry = [];
    for (let i = 0; i < count; i += step) if (!sea[i]) dry.push(h[i]);
    dry.sort((a, b) => b - a);
    datum = dry[Math.min(dry.length - 1, Math.floor(count / step * land))] ?? 0;
  }
  // How far the river runs before it meets the sea.
  const run = new Float32Array(count), H = new Float32Array(count), S = new Float32Array(count), W = new Float32Array(count);
  for (let k = 0; k < net.top; k++) { const i = net.order[k], r = rec[i]; run[i] = net.len[i] + (r === i || sea[r] ? 0 : run[r]); }
  for (let i = 0; i < count; i++) {
    if (sea[i]) {
      const d = -crust[i];
      // shoals along the coast, then the shelf, then the deep
      H[i] = -7 - 14 * smooth(0, 0.012, d) - 45 * smooth(0, 0.05, d) - 60 * smooth(0.02, 0.09, d) - depth * smooth(0.03, 0.20, d) * (0.8 + 0.2 * smooth(0.15, 0.5, d));
      S[i] = 0.004; W[i] = cell * (0.52 + 0.2 * (hash3(i, 9, salt) & 255) / 255);
    } else {
      // On sinking coasts the sea reaches up the valleys; elsewhere, and above
      // the tide, rivers have silted them up.
      const k = 3 * i, x = run[i] / (R * 0.010), sunk = smooth(0.0, 0.5, nz.noise(P[k] * 5, P[k + 1] * 5 + 60, P[k + 2] * 5));
      const silt = (1 - 19 * sunk) * Math.exp(-x) + 10 * (1 - Math.exp(-0.7 * x)) + run[i] * 4e-5, a = h[i] - datum, g = 5;
      H[i] = water ? Math.max(a, silt) + g * Math.log(1 + Math.exp(-Math.abs(a - silt) / g)) : a;
      // away from the mountains some country is hilly and some all but flat
      const m = smooth(0.08, 0.25, u[i]), roll = smooth(-0.35, 0.45, nz.noise(P[k] * 9, P[k + 1] * 9, P[k + 2] * 9 + 40));
      const lean = 0.004 + u[i] * mix(0.35 + 1.5 * roll, 0.95, m);
      // soil and roots hold a slope only so steep; frost, higher up, leaves bare faces
      const frost = smooth(0.50, 0.92, (H[i] + 0.35 * cell * Math.min(lean, 0.46)) / snowLineAt(P[k + 1], snow));
      S[i] = lean / (1 + (lean / mix(0.40, 0.62, frost)) ** 3) ** (1 / 3);
      W[i] = Math.min(3400, 60 + 21 * Math.sqrt(area[i])) * (1 - 0.5 * smooth(0.1, 0.45, u[i]));
    }
  }
  // Submerged reaches run on down the shelf.
  const code = new Uint8Array(count).fill(8);
  for (let f = 0, i = 0; f < 6; f++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++, i++) {
    let best = 0;
    for (let q = 0; q < 8; q++) {
      const j = cellIndex(n, f, x + STEP_I[q], y + STEP_J[q]); if (j < 0) continue;
      if (!sea[i]) { if (j === rec[i]) { code[i] = q; break; } continue; }
      const g = H[i] - H[j]; if (g > best) { best = g; code[i] = q; }
    }
  }
  const mean = new Float32Array(count); for (let i = 0; i < count; i++) mean[i] = H[i] + S[i] * Math.max(0, 0.119 * cell - 0.5 * W[i]);
  const { m, moist } = solveClimate({ n, height: mean, sea, area, rain, noise: (x, y, z) => nz.noise(x, y + 80, z) });
  if (where) layGreen({ n, R, P, height: mean, sea, area, run, moist, noise: (x, y, z) => nz.noise(x + 31, y, z - 17), where, cold });
  const shared = globalThis.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined';
  const packed = packMap({ n, R, salt, snow, H, S, W, code, sea }, shared ? SharedArrayBuffer : ArrayBuffer);
  if (hill) {
    const at = hill.dir ? hill : roomFor({ n, P, H, sea, code, cell, R, seed });
    if (at) {
      // (high enough to have snow on its top, where that can be)
      const base = levelAbout({ P, H, sea, R }, at.dir), line = snowLineAt(at.dir[1], snow) - base;
      packed.hill = heap({ seed, dir: at.dir, high: hill.high ?? Math.round(Math.max(at.high, Math.min(1.35 * line, 4600))), base, snow: line + base });
    }
  }
  if (!shared) return { ...packed, m, moist };
  const humidity = new Int8Array(new SharedArrayBuffer(moist.byteLength));
  humidity.set(moist);
  return { ...packed, m, moist: humidity };
}

// Five bytes a node: bed to half a metre, slope finest where it is gentle,
// width as a share of the grid, and the way the water leaves with a flag for
// the sea and, up to seven, how many nodes off that is. The solver is the
// only writer. Once published, terrain, water and plant workers can read
// the same arrays in an isolated page. Their mutable caches stay private.
export const STEEPEST = 0.5, NARROWEST = 0.004;
function packMap({ n, R, salt, snow, H, S, W, code, sea }, Storage) {
  const count = H.length, cell = Math.PI / 2 * R / n;
  const bed = new Int16Array(new Storage(2 * count)), steep = new Uint8Array(new Storage(count));
  const width = new Uint8Array(new Storage(count)), flow = new Uint8Array(new Storage(count));
  const off = new Uint8Array(count).fill(7), queue = new Int32Array(count); let to = 0;
  for (let i = 0; i < count; i++) if (sea[i]) { off[i] = 0; queue[to++] = i; }
  for (let from = 0; from < to && off[queue[from]] < 6; from++) {
    const i = queue[from], f = Math.floor(i / (n * n)), rest = i - f * n * n, y = Math.floor(rest / n), x = rest - y * n;
    for (let q = 0; q < 8; q++) { const j = cellIndex(n, f, x + STEP_I[q], y + STEP_J[q]); if (j >= 0 && off[j] === 7) { off[j] = off[i] + 1; queue[to++] = j; } }
  }
  for (let i = 0; i < count; i++) {
    bed[i] = clamp(Math.round(H[i] * 2), -32767, 32767);
    steep[i] = Math.round(255 * Math.sqrt(clamp(S[i] / STEEPEST)));
    width[i] = Math.round(255 * clamp(1 - Math.log(W[i] / cell) / Math.log(NARROWEST)));
    flow[i] = code[i] | (sea[i] ? 16 : 0) | off[i] << 5;
  }
  return { version: 1, n, R, salt, snow, bed, steep, width, flow };
}
