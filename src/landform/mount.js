// One great mountain, worked out on a grid of its own before it is ever drawn: ground is raised, water
// and ice take it down again along the ways they find, what is too steep falls, and glaciers fill the
// valleys that hold enough snow. So every ridge runs up to a summit and every valley out to the plain,
// which no sum of noises does. What is finer than the grid is added where it is drawn (giants.js).
import { grain } from './grain.js';
import { clamp } from './shape.js';
import { makeRng } from '../rng.js';

const DX = [1, 1, 0, -1, -1, -1, 0, 1], DY = [0, 1, 1, 1, 0, -1, -1, -1];
const AREA = 0.45;                                // how the wear of a stream grows with the land it drains
export const FOOT = 420;                          // how far below the plain its foot is followed, metres
const FALL = 0.16;                                // and how steeply it goes down there

/**
 * `n` cells to a side of `span` metres. `lift(u, v)` how fast the ground is raised at a place, u and v from
 * -1 to 1, nothing on the plain; or `form(u, v)` metres that a volcano built; `high` metres the summit is to
 * reach; `wear` how far the water has got with a volcano, about 0 to 2; `hold(u, v)` the steepest that the
 * rock stands at. `ice` how thick the glaciers grow, `fans` how steeply what was carried out of the valleys
 * lies before them, both 0 for none.
 * `levels` 1 for no more than its first draft, on a quarter of the cells.
 * Returns heights over the plain, less than nothing beyond the foot, and how far the ice stands over the
 * ground it lies on, less than nothing where there is none.
 */
export function buildMount({ n = 192, span, high, lift = null, form = null, wear = 1, hold, ice = 0, fans = 0, seed, levels = 3 }) {
  const rng = makeRng(seed + ':mount'), key = Math.floor(rng() * 0x7fffffff); let side = n >> 2, h = null, power = 1, g;
  for (let level = 0; level < levels; level++, side *= 2) {
    g = new Grid(side, span / side, key + level); g.h = h = h ? doubled(h, side >> 1) : new Float32Array(side * side); const own = form && new Float32Array(side * side);
    for (let j = 0, i = 0; j < side; j++) for (let k = 0; k < side; k++, i++) {
      const u = 2 * (k + 0.5) / side - 1, v = 2 * (j + 0.5) / side - 1, f = side / 7, rough = grain((u + 1) * f, (v + 1) * f, key + 5 + level) + 0.6 * grain((u + 1) * f * 2.3, (v + 1) * f * 2.3, key + 9 + level);
      g.most[i] = hold(u, v);
      if (form) { own[i] = form(u, v); if (!level) h[i] = own[i]; g.land[i] = own[i] > 0 ? 1 : 0; if (g.land[i]) h[i] = Math.max(1, h[i] + 0.012 * high * rough * Math.min(1, own[i] / (0.15 * high)) * 0.5 ** level); }
      else { g.up[i] = lift(u, v); g.land[i] = g.up[i] > 0.004 ? 1 : 0; if (!g.land[i]) h[i] = 0; else if (!level) h[i] = g.up[i] * high * (0.10 + 0.05 * rough); else h[i] = Math.max(1, h[i] + 0.011 * high * rough * Math.min(1, h[i] / (0.2 * high)) * 0.5 ** (level - 1)); }
    }
    if (form) { // (most rain and snow fall high up)
      for (let i = 0; i < own.length; i++) g.wet[i] = clamp(own[i] / (0.34 * high)) ** 1.3; g.power = 2.6 * wear / [14, 8, 5][level]; for (let k = [14, 8, 5][level]; k > 0; k--) g.step(1); continue;
    }
    // raised as fast as it is worn away; how fast that is, the coarsest grid finds out
    g.power = power; if (!level) for (let r = 0; r < 4; r++) { for (let k = r ? 18 : 40; k > 0; k--) g.step(1e3); power *= clamp(top(h) / high, 0.2, 1e6); g.power = power; }
    for (let k = [24, 24, 9][level]; k > 0; k--) g.step(level ? 3.6 / power : 1e3);
  }
  // (what the rock would not hold, or the water left, falls short of it)
  const more = clamp(high / top(h), 0.85, 1.18); for (let i = 0; i < h.length; i++) h[i] *= more;
  return finish(g, ice, fans);
}

const top = (h) => { let t = 1; for (const v of h) if (v > t) t = v; return t; };

class Grid {
  constructor(n, cell, key) {
    const c = n * n, floats = () => new Float32Array(c), whole = () => new Int32Array(c); this.n = n; this.cell = cell; this.up = floats(); this.most = floats(); this.far = floats(); this.area = floats(); this.wet = floats().fill(1); this.land = new Uint8Array(c); this.to = whole(); this.order = whole(); this.start = whole(); this.kids = whole(); this.count = new Int32Array(c + 1);
    // nodes stand a little out of line, or valleys would run by the compass
    this.x = floats(); this.y = floats(); const rng = makeRng('mount:' + key); for (let i = 0; i < c; i++) { this.x[i] = (rng() - 0.5) * 0.8; this.y[i] = (rng() - 0.5) * 0.8; }
  }

  // Where each place drains to, all of them in order from the plain upwards, and how much land each drains.
  route() {
    const { n, cell, h, to, far, area, land, order, count, start, kids, x, y } = this, c = n * n; count.fill(0);
    for (let j = 0, i = 0; j < n; j++) for (let k = 0; k < n; k++, i++) {
      to[i] = i; far[i] = cell; if (!land[i] || j < 1 || k < 1 || j > n - 2 || k > n - 2) continue; let best = 0;
      for (let d = 0; d < 8; d++) { const q = i + DY[d] * n + DX[d], a = DX[d] + x[q] - x[i], b = DY[d] + y[q] - y[i], l = Math.sqrt(a * a + b * b) * cell, s = (h[i] - h[q]) / l; if (s > best) { best = s; to[i] = q; far[i] = l; } }
    }
    for (let i = 0; i < c; i++) if (to[i] !== i) count[to[i] + 1]++; for (let i = 0; i < c; i++) count[i + 1] += count[i];
    start.set(count.subarray(0, c)); for (let i = 0; i < c; i++) if (to[i] !== i) kids[start[to[i]]++] = i;
    let m = 0; for (let i = 0; i < c; i++) if (to[i] === i) order[m++] = i; for (let r = 0; r < m; r++) { const i = order[r]; for (let k = count[i]; k < count[i + 1]; k++) order[m++] = kids[k]; }
    area.fill(cell * cell); for (let k = c - 1; k >= 0; k--) { const i = order[k]; if (to[i] !== i) area[to[i]] += area[i]; }
  }

  // A hollow fills until it runs over.
  brim(i) { const { n, h } = this, x = i % n, y = i / n | 0; if (x < 1 || y < 1 || x > n - 2 || y > n - 2) return h[i]; let low = Infinity; for (let d = 0; d < 8; d++) low = Math.min(low, h[i + DY[d] * n + DX[d]]); return low + 0.002 * this.cell * this.up[i] / this.power; }

  step(dt) {
    this.route(); const { h, up, to, far, area, order, most, power, land, wet } = this;
    for (let k = 0; k < order.length; k++) { const i = order[k], r = to[i]; if (r === i) { if (land[i]) h[i] = this.brim(i); continue; } const f = power * wet[i] * dt * Math.pow(area[i], AREA) / far[i]; h[i] = Math.min((h[i] + up[i] * dt + f * h[r]) / (1 + f), h[r] + most[i] * far[i]); }
  }
}

function doubled(a, n) {
  const m = 2 * n, o = new Float32Array(m * m);
  for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) { const x = clamp(i / 2 - 0.25, 0, n - 1.001), y = clamp(j / 2 - 0.25, 0, n - 1.001), p = x | 0, q = y | 0, s = x - p, t = y - q, k = q * n + p; o[j * m + i] = (a[k] * (1 - s) + a[k + 1] * s) * (1 - t) + (a[k + n] * (1 - s) + a[k + n + 1] * s) * t; }
  return o;
}

const line = new Float32Array(1024);
function blur(a, n) {
  for (let j = 0; j < n; j++) { line.set(a.subarray(j * n, j * n + n)); for (let i = 1; i < n - 1; i++) a[j * n + i] = 0.25 * (line[i - 1] + 2 * line[i] + line[i + 1]); }
  for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) line[j] = a[j * n + i]; for (let j = 1; j < n - 1; j++) a[j * n + i] = 0.25 * (line[j - 1] + 2 * line[j] + line[j + 1]); }
}

function finish(g, ice, fans) {
  g.route(); const { n, h, to, area, order, land, cell } = g, c = n * n, over = new Float32Array(c).fill(-FOOT);
  const out = Uint8Array.from(land);
  if (fans > 0) { // stones and sand from every valley, in a heap that spreads from its mouth
    for (let i = 0; i < c; i++) if (land[i] && !land[to[i]] && area[i] > 1.5e6) {
      const x = i % n, y = i / n | 0, km = area[i] / 1e7, high = Math.min(900, fans * 2600 * Math.pow(km, 0.36)), slope = fans * Math.pow(km, -0.12), r = Math.ceil(1.4 * high / (slope * cell));
      for (let j = Math.max(1, y - r); j <= Math.min(n - 2, y + r); j++) for (let k = Math.max(1, x - r); k <= Math.min(n - 2, x + r); k++) { const z = 1.4 * high - slope * cell * Math.sqrt((k - x) ** 2 + (j - y) ** 2), q = j * n + k, top = z > 0 ? z * z / (5.6 * high) * clamp(7 * Math.min(k, j, n - 1 - k, n - 1 - j) / n) : 0; if (top > h[q]) { h[q] = top; over[q] = 0; out[q] = 1; } }
    }
  }
  // how far each place beyond it lies from its foot
  const away = new Float32Array(c); for (let i = 0; i < c; i++) away[i] = out[i] ? 0 : 1e6;
  for (let j = 1, i = n + 1; j < n; j++, i += 1) for (let k = 1; k < n; k++, i++) away[i] = Math.min(away[i], away[i - 1] + 1, away[i - n] + 1, away[i - n - 1] + 1.4);
  for (let j = n - 2; j >= 0; j--) for (let k = n - 2; k >= 0; k--) { const i = j * n + k; away[i] = Math.min(away[i], away[i + 1] + 1, away[i + n] + 1, away[i + n + 1] + 1.4); }
  if (ice > 0) { // each place asks how high the ice stands in the valley that it drains to
    const level = new Float32Array(c); for (let k = 0; k < c; k++) { const i = order[k], km = area[i] / 1e6 - 1.2, deep = km > 0 && land[i] && g.wet[i] > 0.15 ? Math.min(720, 62 * ice * Math.sqrt(km)) * g.wet[i] : 0; level[i] = deep > 0 ? h[i] + deep : to[i] === i ? h[i] - 60 : level[to[i]]; }
    for (let r = 0; r < 3; r++) blur(level, n); for (let i = 0; i < c; i++) if (land[i]) { over[i] = Math.max(-FOOT, level[i] - h[i]); if (over[i] > 0) h[i] = level[i]; }
  }
  for (let i = 0; i < c; i++) if (!out[i]) h[i] -= Math.min(FOOT, FALL * away[i] * cell); return { n, cell, h, over };
}
