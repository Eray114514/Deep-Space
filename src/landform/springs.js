// Hot springs of the mineral worlds. Where steam comes up a floor of white sinter
// has grown, a few kilometres across, with pools in it: one or two as wide as a
// lake, blue where they are deep, and swarms of small ones. Every pool lies in a
// cell of its own on the lattice of its cube face, so that a pixel has to look at
// no other. materials/springs-wgsl.js draws the same, number by number.
import { clamp, smoothstep } from '../noise.js';
import { cellIndex, locate, position } from './lattice.js';

export const CELL = 420, REGION = 16, SPLIT = 8;     // metres to a cell, about; cells to a basin's region; small cells to a cell
const HALF_PI = Math.PI / 2, at = { f: 0, s: 0, t: 0 }, u32 = new Uint32Array(4);

// bareHash of bare-lookup-wgsl.js, as four numbers from 0 to 1.
export function springHash(x, y, key, out) {
  const v = u32; v[0] = Math.imul(x, 1664525) + 1013904223; v[1] = Math.imul(y, 1664525) + 1013904223; v[2] = Math.imul(key, 1664525) + 1013904223; v[3] = Math.imul(77, 1664525) + 1013904223;
  const stir = () => { v[0] += Math.imul(v[1], v[3]); v[1] += Math.imul(v[2], v[0]); v[2] += Math.imul(v[0], v[1]); v[3] += Math.imul(v[1], v[2]); };
  stir(); for (let i = 0; i < 4; i++) v[i] ^= v[i] >>> 16; stir();
  for (let i = 0; i < 4; i++) out[i] = (v[i] >>> 16) / 65536; return out;
}

const region = [0, 0, 0, 0], own = [0, 0, 0, 0], small = [0, 0, 0, 0];
/** Cells along the edge of a cube face, and metres to one of them. */
export const springCells = (R) => 2 ** Math.round(Math.log2(HALF_PI * R / CELL));

/**
 * What of a basin lies at a place: `floor` how far one is in on the sinter, 0 to
 * 1; `clear` the metres to the edge of the nearest pool, below zero in it;
 * `radius` of that pool; `pool` its key, 0 for none.
 */
export function springAt(field, dir, out) {
  out.floor = 0; out.clear = 1e4; out.radius = 0; out.pool = 0;
  locate(dir.x, dir.y, dir.z, at); const n = springCells(field.R), edge = HALF_PI * field.R / n, s = at.s * n, t = at.t * n, x = clamp(Math.floor(s), 0, n - 1), y = clamp(Math.floor(t), 0, n - 1);
  const X = Math.floor(x / REGION), Y = Math.floor(y / REGION); springHash(X, Y, at.f * 8 + 1, region); if (region[0] > 0.34) return out;
  const cx = (region[1] - 0.5) * 4 + REGION / 2, cy = (region[2] - 0.5) * 4 + REGION / 2, wide = 3 + 2.6 * region[3], px = s - X * REGION, py = t - Y * REGION;
  const uneven = field.fieldAt(px * 0.9 + 3.1, py * 0.9 + 7.7, region[3] * 40) - 0.5, fine = field.fieldAt(px * 4.3 + 1.7, py * 4.3 + 9.1, region[3] * 40 + 5) - 0.5;
  out.floor = smoothstep(0.02, 0.30, 1 - Math.hypot(px - cx, py - cy) / wide + 0.9 * uneven + 0.40 * fine); const far = Math.hypot(px - cx, py - cy) / wide; if (far > 1.4) return out;
  const inside = (q) => 1 - q / wide; springHash(x, y, at.f * 8 + 2, own);
  let bx = 0, by = 0, br = 0; const a = s - x, b = t - y;
  if (own[0] < 0.62 * smoothstep(0, 0.45, inside(Math.hypot(x + 0.5 - X * REGION - cx, y + 0.5 - Y * REGION - cy)))) {
    br = 0.030 + 0.125 * own[1] ** 2.2; const free = 0.49 - 2.3 * br; bx = 0.5 + (own[2] * 2 - 1) * free; by = 0.5 + (own[3] * 2 - 1) * free;
    const vx = (a - bx) * edge, vy = (b - by) * edge, r = br * edge; out.clear = Math.hypot(vx, vy) - springEdge(field, vx, vy, r, own[1] * 91); out.radius = r; out.pool = 1 + own[2];
  }
  const i = Math.min(SPLIT - 1, Math.floor(a * SPLIT)), j = Math.min(SPLIT - 1, Math.floor(b * SPLIT)); springHash(x * SPLIT + i, y * SPLIT + j, at.f * 8 + 3, small);
  if (small[0] < 0.36 * smoothstep(0.05, 0.5, inside(Math.hypot(x + (i + 0.5) / SPLIT - X * REGION - cx, y + (j + 0.5) / SPLIT - Y * REGION - cy))) && (!br || Math.hypot((i + 0.5) / SPLIT - bx, (j + 0.5) / SPLIT - by) > 1.75 * br + 0.09)) {
    const sr = 0.028 + 0.12 * small[1] ** 2.4, free = 0.49 - 2.3 * sr, vx = (a * SPLIT - i - 0.5 - (small[2] * 2 - 1) * free) * edge / SPLIT, vy = (b * SPLIT - j - 0.5 - (small[3] * 2 - 1) * free) * edge / SPLIT, r = sr * edge / SPLIT;
    const clear = Math.hypot(vx, vy) - springEdge(field, vx, vy, r, small[1] * 91); if (clear < out.clear) { out.clear = clear; out.radius = r; out.pool = 1 + small[2]; }
  }
  return out;
}

const place = { x: 0, y: 0, z: 0 };
/** The wide pool in cell x, y of a face: its middle as a direction and its radius in metres, or null. */
export function springPool(R, f, x, y, out = {}) {
  const n = springCells(R), X = Math.floor(x / REGION), Y = Math.floor(y / REGION); if (x < 0 || y < 0 || x >= n || y >= n || springHash(X, Y, f * 8 + 1, region)[0] > 0.34) return null;
  const cx = (region[1] - 0.5) * 4 + REGION / 2, cy = (region[2] - 0.5) * 4 + REGION / 2, wide = 3 + 2.6 * region[3]; springHash(x, y, f * 8 + 2, own);
  if (own[0] >= 0.62 * smoothstep(0, 0.45, 1 - Math.hypot(x + 0.5 - X * REGION - cx, y + 0.5 - Y * REGION - cy) / wide)) return null;
  const r = 0.030 + 0.125 * own[1] ** 2.2, free = 0.49 - 2.3 * r; position(f, (x + 0.5 + (own[2] * 2 - 1) * free) / n, (y + 0.5 + (own[3] * 2 - 1) * free) / n, place);
  out.x = place.x; out.y = place.y; out.z = place.z; out.radius = r * HALF_PI * R / n; out.own = own[2]; return out;
}

/** The wide pools no more than `reach` cells from a direction, as [{ x, y, z, radius, own }]. */
export function springsAbout(R, dir, reach) {
  const n = springCells(R), a = locate(dir.x, dir.y, dir.z, {}), i0 = Math.floor(a.s * n), j0 = Math.floor(a.t * n), found = [];
  for (let j = -reach; j <= reach; j++) for (let i = -reach; i <= reach; i++) {
    if (i * i + j * j > reach * reach) continue; const c = cellIndex(n, a.f, i0 + i, j0 + j); if (c < 0) continue;
    const f = Math.floor(c / (n * n)), rest = c - f * n * n, pool = springPool(R, f, rest % n, Math.floor(rest / n)); if (pool) found.push(pool);
  }
  return found;
}

// How far from its middle the edge of a pool lies, toward (vx, vy).
export function springEdge(field, vx, vy, r, key) {
  const l = Math.max(Math.hypot(vx, vy), 1e-3), x = vx / l, y = vy / l;
  return r * (1 + 0.55 * (field.fieldAt(x * 0.9 + 3, y * 0.9 + 3, key) - 0.5) + 0.30 * (field.fieldAt(x * 2.7 + 9, y * 2.7 + 9, key) - 0.5) + 0.14 * (field.fieldAt(vx / r * 5.1, vy / r * 5.1, key) - 0.5));
}
