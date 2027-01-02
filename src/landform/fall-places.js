// Where the waterfalls are: found from the map, without looking at the ground.
// falls.js says which pieces of rivers have one and how far along; here is worked
// out which place on the planet that is, which takes the way from a place to its
// river (`sample` and `river` in landform.js) backwards, a few steps at a time.
import { cellIndex, locate } from './lattice.js';
import { course, DRIFT, TORRENT, windings } from './channel.js';
import { strays, WANDER, WINDS } from './landform.js';
import { fallOf } from './falls.js';
import { DRIES } from './fire-hill.js';

const STRIDE = 29, clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const _at = {}, _lie = {}, _spot = {}, _f = {}, _brink = {}, _wind = {}, _p = [0, 0, 0];

// Rivers and divides stray: where the land at a place is taken from
function wandered(L, x, y, z, out) {
  const N = L.noise, R = L.R, bend = L.options.warp; let a = R / 6100, k = bend * 260 / R, X = x + k * N.noise(x * a, y * a, z * a), Y = y + k * N.noise(x * a + 37, y * a, z * a), Z = z + k * N.noise(x * a, y * a + 53, z * a);
  for (const [long, by] of L.options.wander || WANDER) { a = R / long; k = bend * by / R; X += k * N.noise(x * a, y * a, z * a + 11); Y += k * N.noise(x * a + 71, y * a, z * a); Z += k * N.noise(x * a, y * a + 23, z * a); }
  k = 1 / Math.sqrt(X * X + Y * Y + Z * Z); out[0] = X * k; out[1] = Y * k; out[2] = Z * k; return out;
}

// The brink of fall `F` on the piece at `o` of `l`, a direction; and which way the river
// runs there. Nothing where that cannot be found.
function placeOf(L, l, o, F) {
  const R = L.R, N = L.noise, one = Math.sqrt(l[o + 6]), len = R / one, ux = l[o + 3] * one, uy = l[o + 4] * one, uz = l[o + 5] * one;
  let x = l[o] + ux * F.at / R, y = l[o + 1] + uy * F.at / R, z = l[o + 2] + uz * F.at / R, half = 0, off = 1e9, tx = 0, ty = 0, tz = 0;
  for (let step = 0; step < 14; step++) {
    let k = 1 / Math.sqrt(x * x + y * y + z * z); x *= k; y *= k; z *= k; const [X, Y, Z] = wandered(L, x, y, z, _p), at = locate(X, Y, Z, _at), lie = L.valleys(X, Y, Z, at, false, _lie), stray = strays(lie.steep), bank = lie.bank;
    const ax = Y * uz - Z * uy, ay = Z * ux - X * uz, az = X * uy - Y * ux; let px = X - l[o], py = Y - l[o + 1], pz = Z - l[o + 2]; const t0 = clamp((px * ux + py * uy + pz * uz) * one);
    const from = l[o + 9], to = from + l[o + 10], fx = l[o + 11] + l[o + 14] * t0, fy = l[o + 12] + l[o + 15] * t0, fz = l[o + 13] + l[o + 16] * t0, f2 = fx * fx + fy * fy + fz * fz, wild = smooth(TORRENT[0], TORRENT[1], Math.sqrt(f2)), on = wild / (f2 + 1e-12), wide = 14 + from + (to - from) * t0 + WINDS * stray;
    for (const [long, share, most] of DRIFT) {
      const f = R / long; let n0 = N.noise(X * f + 5, Y * f, Z * f) / R, n1 = N.noise(X * f, Y * f + 5, Z * f) / R, n2 = N.noise(X * f, Y * f, Z * f + 5) / R; const lift = n0 * X + n1 * Y + n2 * Z; n0 -= lift * X; n1 -= lift * Y; n2 -= lift * Z;
      const u = Math.min(share * wide, most * long) * (1 - 0.6 * wild), s = on * (n0 * fx + n1 * fy + n2 * fz); px += u * (n0 - s * fx); py += u * (n1 - s * fy); pz += u * (n2 - s * fz);
    }
    const mx = l[o + 11] + 0.5 * l[o + 14], my = l[o + 12] + 0.5 * l[o + 15], mz = l[o + 13] + 0.5 * l[o + 16], all = smooth(TORRENT[0], TORRENT[1], Math.sqrt(mx * mx + my * my + mz * mz));
    const C = windings(_wind, len, (l[o + 17] + 0.5 * l[o + 18]) * (1 - 0.4 * all), 0.5 * (from + to) * bank + WINDS * stray, all, l[o + 22], l[o + 23], l[o + 24]), b = course(C, F.at, _brink);
    const along = (px * ux + py * uy + pz * uz) * R - b.x, side = (px * ax + py * ay + pz * az) * R - b.y; off = Math.sqrt(along * along + side * side);
    k = 1 / Math.sqrt(b.dx * b.dx + b.dy * b.dy); tx = k * (b.dx * ux + b.dy * ax); ty = k * (b.dx * uy + b.dy * ay); tz = k * (b.dx * uz + b.dy * az); half = l[o + 17] + l[o + 18] * F.at / len; half *= 1 - 0.4 * wild;
    if (off < 0.05) break; k = -(step > 8 ? 0.6 : 0.95) / R; x += k * (along * ux + side * ax); y += k * (along * uy + side * ay); z += k * (along * uz + side * az);
  }
  if (off > 1.5) return null; const k = 1 / Math.sqrt(x * x + y * y + z * z); x *= k; y *= k; z *= k; const lift = tx * x + ty * y + tz * z; tx -= lift * x; ty -= lift * y; tz -= lift * z; const l1 = 1 / Math.sqrt(tx * tx + ty * ty + tz * tz);
  return { dir: [x, y, z], way: [tx * l1, ty * l1, tz * l1], high: F.high, half, at: F.at, end: F.end, a: F.a, b: F.b, c: F.c };
}

// The falls of the river that leaves one node of the map
export function fallsOfNode(L, node, out = []) {
  if (L.flow[node] & 16) return out; const o0 = L.reach(node), l = L.reachData;
  for (let q = 0, o = o0; q < 3; q++, o += STRIDE) {
    if (!(l[o + 6] > 0)) continue; const len = L.R / Math.sqrt(l[o + 6]);
    if (!fallOf(_f, Math.round(l[o + 24] * 1023), L.salt, len, len, -l[o + 8], l[o + 17] + 0.5 * l[o + 18], l[o + 7], l[o + 25] !== 0 || l[o + 27] !== 0).high) continue;
    const place = placeOf(L, l, o, _f); if (place && !(L.hill?.at(...place.dir, 1e9) > DRIES[0])) { place.id = node * 3 + q; out.push(place); }
  }
  return out;
}

// The nodes of the map within so many of its cells of a direction
export function nodesAbout(L, x, y, z, cells) {
  const at = locate(x, y, z, _spot), i = Math.floor(at.s * L.n), j = Math.floor(at.t * L.n), list = [];
  for (let b = -cells; b <= cells; b++) for (let a = -cells; a <= cells; a++) { const k = cellIndex(L.n, at.f, i + a, j + b); if (k >= 0) list.push(k); }
  return list;
}
