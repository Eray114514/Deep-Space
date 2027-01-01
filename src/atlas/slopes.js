// Where snow lies on a hillside long and even enough to ride down: read off the ground
// itself, by letting something slide from a place and seeing how it goes. Used by the
// maps' own thread (chart-worker.js) and by whoever stands on a hill; no pictures here.
import { smoothstep } from '../noise.js';
import { snowHeld } from '../snow-depth.js';

const STEP = 16, REACH = 11, LONGEST = 3600;       // metres
const SNOW = 0.80, LEVEL = 0.055, STEEP = 0.88;     // how whole the snow lies; rise over run where it hardly slides, and where it is a wall
export const RUN = { long: 320, drop: 62 };         // the least that is called a run
const CLOSED = 0.86;                               // share of the ground under trees past which nobody rides through them

const unit = (v) => { const k = 1 / Math.hypot(v.x, v.y, v.z); v.x *= k; v.y *= k; v.z *= k; return v; };
/** East and north on the ground at a direction. */
export function compassAt(d, e = {}, n = {}) {
  let x = -d.z, z = d.x; const k = Math.hypot(x, z) || 1; x /= k; z /= k; if (Math.hypot(d.x, d.z) < 1e-6) { x = 1; z = 0; }
  e.x = x; e.y = 0; e.z = z; n.x = d.y * -z; n.y = z * d.x - x * d.z; n.z = x * d.y; if (n.y < 0) { n.x = -n.x; n.y = -n.y; n.z = -n.z; } return [e, n];
}
export const step = (d, e, n, east, north, R, out = {}) => { const a = east / R, b = north / R; out.x = d.x + e.x * a + n.x * b; out.y = d.y + e.y * a + n.y * b; out.z = d.z + e.z * a + n.z * b; return unit(out); };

const _e = {}, _n = {}, _p = {};
/** Whether snow lies whole there. `see` as for heights. */
export function snowy(field, dir, h) {
  if (field.bare) return field.bare.spec?.form === 'ice';
  if (field.hasLiquid && h < field.seaLevel + 1.5) return false;
  if (!((field.snowWeightAt?.(dir, h) ?? 0) > SNOW)) return false;
  return true;
}

/**
 * Down from `dir`: { long, drop, mean, steepest, glades, end, path }, or null where it does not begin at all.
 * way: [east, north], the way it is pushed off. path: every few steps, unit directions.
 * glades: how much of it goes between trees that stand apart, 0 to 1.
 */
export function runFrom(field, dir, { way = null, most = LONGEST } = {}) {
  const { R } = field, see = Math.min(field.fullMaxFreq, R / 26), at = unit({ x: dir.x, y: dir.y, z: dir.z }), top = field.height(at, see);
  if (!snowy(field, at, top)) return null;
  let h = top, long = 0, idle = 0, steepest = 0, ve = way?.[0] ?? 0, vn = way?.[1] ?? 0, rough = 0, bumps = 0, whole = 0, low = top, glades = 0, deep = 0; const path = [{ ...at }], end = { ...at };
  while (long < most) {
    compassAt(at, _e, _n);
    const hx = field.height(step(at, _e, _n, REACH, 0, R, _p), see) - field.height(step(at, _e, _n, -REACH, 0, R, _p), see);
    const hy = field.height(step(at, _e, _n, 0, REACH, R, _p), see) - field.height(step(at, _e, _n, 0, -REACH, R, _p), see);
    const ge = hx / (2 * REACH), gn = hy / (2 * REACH), grade = Math.hypot(ge, gn);
    if (grade > STEEP || snowHeld(field, at, grade) < 0.5) break;      // (a wall, or rock that has shed its snow)
    // it goes on the way it went, and is drawn down the hill
    const pull = 0.55 * smoothstep(0, 0.16, grade); ve = ve * (1 - pull) - ge / Math.max(grade, 1e-6) * pull; vn = vn * (1 - pull) - gn / Math.max(grade, 1e-6) * pull;
    const v = Math.hypot(ve, vn); if (!(v > 1e-6)) break; ve /= v; vn /= v;
    const next = step(at, _e, _n, ve * STEP, vn * STEP, R), to = field.height(next, see), fall = (h - to) / STEP;
    if (to > low + 7 || !snowy(field, next, to)) break;
    idle = fall < LEVEL ? idle + 1 : 0; if (idle > 6) break;
    steepest = Math.max(steepest, fall); rough += Math.abs(fall - (path.fall ?? fall)); path.fall = fall;
    at.x = next.x; at.y = next.y; at.z = next.z; h = to; low = Math.min(low, h); long += STEP;
    if (!idle) { Object.assign(end, at); whole = long; }
    if (Math.round(long / STEP) % 3 === 0) {
      path.push({ ...at });
      // (a closed wood ends it, and one that stands open is the best of it)
      if (field.landform && field.woodlandCover) {
        const wood = field.woodlandCover(at, field.landT(h), field.landMoisture(at, see), see);
        deep = wood > CLOSED ? deep + 1 : 0; if (deep > 3) break;
        if (wood > 0.14 && wood <= CLOSED) glades++;
      }
      // (and what throws a board up: how far the snow is from even over a dozen metres)
      const fine = field.fullMaxFreq, p = 6 / STEP, mid = field.height(at, fine);
      bumps += Math.abs(field.height(step(at, _e, _n, ve * STEP * p, vn * STEP * p, R, _p), fine) + field.height(step(at, _e, _n, -ve * STEP * p, -vn * STEP * p, R, _p), fine) - 2 * mid) / 2;
    }
  }
  if (!whole) return null;
  const drop = top - field.height(end, see);
  return { long: whole, drop, mean: drop / whole, steepest, rough: rough / (whole / STEP), bumps: bumps / Math.max(1, path.length - 1), glades: glades / Math.max(1, path.length - 1), dir: path[0], end, path };
}

/** How much of a run it is: 0 is none. The best are long, neither flat nor a wall, and even. */
export function worth(run) {
  if (!run || run.long < RUN.long || run.drop < RUN.drop) return 0;
  return Math.min(run.long, 2600) * smoothstep(0.10, 0.22, run.mean) * (1 - 0.6 * smoothstep(0.42, 0.62, run.mean)) * (1 - 0.5 * smoothstep(0.55, 0.85, run.steepest)) * (1 - 0.6 * smoothstep(0.03, 0.14, run.rough)) * (1 - 0.75 * smoothstep(0.10, 0.34, run.bumps)) * (1 + 0.9 * (run.glades ?? 0));
}
/** 0 easy, 1 middling, 2 steep. */
export const hardness = (run) => (run.mean > 0.36 || run.steepest > 0.70 ? 2 : run.mean > 0.23 || run.steepest > 0.52 ? 1 : 0);

/** The best run that begins within `reach` metres of a direction, or null. */
export function runNear(field, dir, reach = 420) {
  const { R } = field, e = {}, n = {}; compassAt(dir, e, n); let best = null, most = 0;
  for (const [r, k] of [[0, 1], [0.22, 5], [0.55, 8], [1, 11]]) for (let i = 0; i < k; i++) {
    const a = (i + 0.37 * k) * 2 * Math.PI / k, at = step(dir, e, n, Math.cos(a) * r * reach, Math.sin(a) * r * reach, R), run = runFrom(field, at), score = worth(run) * (1 - 0.35 * r);
    if (score > most) { most = score; best = run; }
  }
  return best && Object.assign(best, { score: most });
}
