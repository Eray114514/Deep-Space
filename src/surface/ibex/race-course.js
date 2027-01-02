// A race for a bicycle, read off the country: a way down that has something to it, be that a
// canyon, a ridge, a wood or a row of cliffs, on whatever world and whatever ground. The board
// needs a snowfield, this needs a place worth riding. Those made of light ride it beforehand,
// and what they need for it is what the medals are given for. The same place always gives the
// same race. Loaded by threads and by Node: nothing here asks for a page, or for three by name.
import { Vector3 } from '../../../vendor/three.core.js';
import { compassAt, step } from '../../atlas/slopes.js';
import { smoothstep } from '../../noise.js';
import { makeRng } from '../../rng.js';
import { direction } from '../../vegetation/cell-grid.js';
import { cellsAround } from '../race/cells.js';
import { Chart } from '../race/chart.js';
import { clearTop, courseId, stonesBy, treesBy } from '../race/course.js';
import { Line, wrap } from '../race/line.js';
import { steepAtLip } from '../race/ramps.js';
import { BikeDummy, gripAt } from './race-dummy.js';

const { abs, acos, atan2, ceil, cos, floor, hypot, max, min, round, sin, sqrt, PI } = Math;
const clamp = (x, a, b) => min(b, max(a, x));

export const LAND = 1;                             // of the ground courses were read from: another ground, other courses
const LASTS = { best: 78, least: 38 };              // seconds that somebody middling takes: what is wanted, and what will do
const PACES = 16, REACH = 11, LONGEST = 2600;        // metres: a step of the first look, how far to each side it feels, how long a way may be
const ROW = 8, COL = 3, WIDE = 9;                  // the net that the line is looked for on, WIDE columns to each side
const CLEAR = 1.7;                                 // metres between the line and whatever stands beside it
const GATE = { every: 135, first: 85, half: [8.5, 8, 7.5], last: 11 };
/** What is dared for gold, for silver, for bronze. */
export const MEDALS = [['gold', .8], ['silver', .5], ['bronze', .22]];

// What a tyre has of each kind of ground: its hold, and how far it goes in (ground.js has it finer, for one who is there)
const LIES = { snow: [.58, .35], ice: [.32, .02], sand: [.70, .34], shore: [.75, .25], regolith: [.80, .16], ash: [.78, .16], weird: [.9, .1], grass: [.94, .03], dryland: [.96, .02], forest: [.90, .04], rock: [1, 0] };
const kindAt = (field, dir, h) => (field.bare?.spec?.form === 'ice' ? 'ice' : (field.snowWeightAt?.(dir, h) ?? 0) > .5 ? 'snow' : field.biomeAt?.(dir, h) ?? 'rock');
/** Nothing rides there: open water, a stream too wide for it, or fire. */
export function shut(field, dir, h) {
  if (field.hasLiquid && h < field.seaLevel + .2) return true; if (field.liquid === 'lava' && field.activeMelt?.(dir, h)) return true;
  if (field.hasLiquid && field.landform && field.groundAt) { const g = field.groundAt(dir, field.fullMaxFreq); if (g.rel < -.3 && g.h > field.seaLevel) return true; } return false;
}

const _e = {}, _n = {}, _p = {};
/**
 * The way somebody would go who starts there and goes where it leads: { long, drop, mean, dir, end, path, and of what it
 * is: lips (metres of cliff), walls 0..1 (a canyon), airy 0..1 (a ridge), wood 0..1, turns }, or null.
 */
export function trailFrom(field, dir, way = null, { most = LONGEST } = {}) {
  const { R } = field, see = min(field.fullMaxFreq, R / 26), g = field.gravity || 9.81, at = new Vector3().copy(dir).normalize(), start = at.clone(), H = (d) => field.height(d, see); let h = H(at); if (shut(field, at, h)) return null;
  const top = h, path = [{ x: at.x, y: at.y, z: at.z }], high = [h], tallest = 26 * sqrt(9.8 / g); let ve = way?.[0] ?? 0, vn = way?.[1] ?? 0, long = 0, low = h, idle = 0, whole = 0, end = at.clone(), lips = 0, walls = 0, airy = 0, wood = 0, turns = 0, n = 0, was = 0, drop = 0;
  while (long < most) {
    compassAt(at, _e, _n); const hx = H(step(at, _e, _n, REACH, 0, R, _p)) - H(step(at, _e, _n, -REACH, 0, R, _p)), hy = H(step(at, _e, _n, 0, REACH, R, _p)) - H(step(at, _e, _n, 0, -REACH, R, _p)), ge = hx / (2 * REACH), gn = hy / (2 * REACH), grade = hypot(ge, gn);
    // it goes on the way it went, and the hill draws it down: less so where it is steep and it is quick
    const pull = .42 * smoothstep(0, .20, grade) * (1 - .45 * smoothstep(.5, 1.1, grade)), oe = ve, on = vn; ve = ve * (1 - pull) - ge / max(grade, 1e-6) * pull; vn = vn * (1 - pull) - gn / max(grade, 1e-6) * pull; const v = hypot(ve, vn); if (!(v > 1e-6)) break; ve /= v; vn /= v;
    const next = step(at, _e, _n, ve * PACES, vn * PACES, R), to = H(next), fall = (h - to) / PACES; if (to > low + 9 || fall < -.55 || shut(field, next, to)) break;
    // a cliff is what it came for, but there is an end to what one lives through
    drop = fall > .75 ? drop + h - to : 0; if (drop > tallest) break; if (fall > was + .35 && fall > .5) lips += min(h - to, 14); was = fall; idle = fall < .012 ? idle + 1 : 0; if (idle > 9) break;
    if (oe || on) turns += abs(wrap(atan2(ve, vn) - atan2(oe, on)));
    at.set(next.x, next.y, next.z).normalize(); h = to; low = min(low, h); long += PACES; high.push(h); if (!idle) { end.copy(at); whole = long; }
    if (round(long / PACES) % 3 === 0) {
      path.push({ x: at.x, y: at.y, z: at.z }); const left = H(step(at, _e, _n, -vn * 24, ve * 24, R, _p)) - h, right = H(step(at, _e, _n, vn * 24, -ve * 24, R, _p)) - h; n++; walls += smoothstep(2, 11, min(left, right)); airy += smoothstep(1.5, 8, min(-left, -right));
      if (field.treeCoverAt && field.pal?.forest) wood += smoothstep(.08, .4, field.treeCoverAt(at, h, field.landT(h), field.landMoisture(at, see), field.snowWeightAt?.(at, h) ?? 0, see));
    }
  }
  if (!whole) return null; const fell = top - H(end); let bends = 0; for (let k = 2; k < high.length; k++) bends += abs(high[k] - 2 * high[k - 1] + high[k - 2]) / PACES; n = max(1, n);
  return { dir: start, end, path, long: whole, drop: fell, mean: fell / whole, lips, walls: walls / n, airy: airy / n, wood: wood / n, turns, rolls: bends / max(1, high.length - 2) };
}
/** What a way is worth to who rides for the fun of it; 0 is none. */
export function worth(run) {
  if (!run || run.long < 420 || run.drop < 24) return 0;
  return min(run.long, 1500) * smoothstep(.03, .13, run.mean) * (1 - .6 * smoothstep(.42, .7, run.mean)) * (1 + 1.1 * smoothstep(4, 46, run.lips) + 1.0 * run.walls + .8 * run.airy + .35 * run.wood + .5 * smoothstep(.03, .14, run.rolls) + .2 * smoothstep(1, 5, run.turns));
}
/** What it is, in a word: 'cliffs', 'canyon', 'ridge', 'forest', or 'hill'. */
export function kindOf(run) { const of = [['cliffs', run.lips / 34], ['canyon', run.walls * 1.7], ['ridge', run.airy * 1.8], ['forest', run.wood * 1.1]].sort((a, b) => b[1] - a[1])[0]; return of[1] > .5 ? of[0] : 'hill'; }
const hardness = (run) => (run.mean > .30 || run.lips > 40 ? 2 : run.mean > .16 || run.lips > 14 ? 1 : 0);

/**
 * The ways within reach that a race might take, the best first. Looked for from the same places whoever asks. First the
 * country is felt at a coarse pace, for where there is something to come down from; only from there a way is followed.
 */
export function likely(field, dir, reach = 1200, most = 5) {
  const up = new Vector3().copy(dir).normalize(), size = max(80, reach / 9), see = min(field.fullMaxFreq, field.R / 26), e = {}, n = {}, starts = [];
  for (const cell of cellsAround(up, field, size, reach)) {
    const at = direction(cell.face, cell.x + .5, cell.y + .5, cell.n, new Vector3()), h = field.height(at, see); if (shut(field, at, h)) continue; compassAt(at, e, n); let least = h, way = null;
    for (let k = 0; k < 8; k++) { const a = k * PI / 4; for (const far of [130, 380]) { const low = field.height(step(at, e, n, cos(a) * far, sin(a) * far, field.R), see) * 1 + (far < 200 ? 6 : 0); if (low < least) { least = low; way = [cos(a), sin(a)]; } } }
    if (way && h - least > 14) starts.push({ at, way, much: (h - least) * (1 - .3 * cell.distance / reach), cell });
  }
  starts.sort((a, b) => b.much - a.much); const found = [];
  for (const { at, way, cell } of starts.slice(0, 26)) for (const push of [way, null]) { const run = trailFrom(field, at, push), score = worth(run) * (1 - .3 * cell.distance / reach); if (score > 0) found.push({ run, score }); }
  found.sort((a, b) => b.score - a.score); const out = []; for (const f of found) { if (out.length >= most) break; if (out.every((o) => o.run.dir.distanceTo(f.run.dir) * field.R > 160 && o.run.end.distanceTo(f.run.end) * field.R > 90)) out.push(f); } return out.map(({ run, score }) => Object.assign(run, { score }));
}

/**
 * The race to be had from where one stands: { course (null: none), far (metres to its start) }; asked as ../race/course.js
 * is. A course tells its long and its drop, in metres, and its kind (kindOf).
 */
export function findCourse(field, dir, { rocks = null, trees = [], ridden = [], known = [], exact = false, reach = 1200, farthest = 11000 } = {}) {
  const away = (d) => acos(clamp(d.x * dir.x + d.y * dir.y + d.z * dir.z, -1, 1)) * field.R, plan = (run) => { const course = planCourse(field, run, { rocks, trees }); return course && { course, far: away(course.dir) }; }, nearest = (list, far) => list.map((d) => [away(d), d]).filter(([f]) => f < far).sort((a, b) => a[0] - b[0]).map(([, d]) => d);
  if (exact) { const made = plan(trailFrom(field, dir)); if (made) return made; }
  for (const d of nearest(ridden, reach * .7).slice(0, 2)) for (const run of likely(field, d, 200, 2)) { const made = plan(run); if (made) return made; }
  for (const run of likely(field, dir, reach)) { const made = plan(run); if (made) return made; }
  for (const d of nearest(known, farthest).slice(0, 4)) for (const run of likely(field, d, 420, 2)) { const made = plan(run); if (made) return made; }
  for (const run of likely(field, dir, 3000, 6)) { const made = plan(run); if (made) return made; }
  return { course: null, far: Infinity };
}

const slideOf = (chart, run) => { const p = new Vector3(); return run.path.map((d) => { chart.fromLocal(p.set(d.x, d.y, d.z), p); return { x: p.x, z: p.z }; }); };
const even = (list, times) => { for (; times > 0; times--) for (let i = 1; i + 1 < list.length; i++) list[i] = .25 * list[i - 1] + .5 * list[i] + .25 * list[i + 1]; return list; };
/** No sharper anywhere than it can be ridden: what is, is drawn straighter till it is not. */
function rounded(list, most) {
  for (let pass = 0; pass < 260; pass++) {
    let sharp = 0; const pull = list.map((p, i) => { if (i < 1 || i + 1 >= list.length) return 0; const a = list[i - 1], b = list[i + 1], ux = p.x - a.x, uz = p.z - a.z, vx = b.x - p.x, vz = b.z - p.z, k = abs(wrap(atan2(vx, vz) - atan2(ux, uz))) / ((hypot(ux, uz) + hypot(vx, vz)) / 2); if (k > most) sharp++; return clamp(k / most - .7, 0, 1); });
    if (!sharp) break; const near = pull.map((_, i) => max(...pull.slice(max(0, i - 3), i + 4))); list = list.map((p, i) => { if (i < 1 || i + 1 >= list.length) return p; const a = list[i - 1], b = list[i + 1], w = .5 * near[i]; return { x: p.x + ((a.x + b.x) / 2 - p.x) * w, z: p.z + ((a.z + b.z) / 2 - p.z) * w }; });
  }
  return list;
}

/** The line, on a net along that way: swung to and fro, clear of what stands there, over the edges that can be flown from and not up the ones that cannot. */
function bends(field, chart, slide, blocks, sharp, rng) {
  const rows = floor(slide.long / ROW), cols = 2 * WIDE + 1, all = rows * cols, high = new Float64Array(all), px = new Float64Array(all), pz = new Float64Array(all), own = new Float64Array(all), p = {}, dir = new Vector3(), tallest = 26 * sqrt(9.8 / (field.gravity || 9.8));
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) { const k = i * cols + j; slide.beside(i * ROW, (j - WIDE) * COL, p); px[k] = p.x; pz[k] = p.z; high[k] = chart.snow(p.x, p.z); }
  // (as wide as it can be swung and still be ridden at speed)
  const long = clamp(5.2 / sqrt(sharp), 24, 60) * 3.2, swing = min(13, .55 * sharp * (long / (2 * PI)) ** 2), turn = rng() * 2 * PI, second = rng() * 2 * PI, aim = (i) => { const s = i * ROW; return (swing * sin(2 * PI * s / long + turn) + .3 * swing * sin(2 * PI * s / (long * .61) + second)) * clamp((s - 45) / 60, 0, 1); };
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
    const k = i * cols + j, a = i * cols + max(0, j - 1), b = i * cols + min(cols - 1, j + 1), side = (high[b] - high[a]) / (hypot(px[b] - px[a], pz[b] - pz[a]) || 1); let cost = .016 * ((j - WIDE) * COL - aim(i)) ** 2 + 7 * max(0, abs(side) - .45);
    if (!(j & 1) && !(i & 1) && shut(field, chart.toDir(px[k], pz[k], dir), high[k] + chart.base - field.R)) { cost += 90; if (j) own[k - 1] += 45; } own[k] += cost;
  }
  for (const b of blocks) for (let i = max(0, floor((b.s - 10) / ROW)); i <= min(rows - 1, ceil((b.s + 10) / ROW)); i++) for (let j = 0; j < cols; j++) { const k = i * cols + j, d = hypot(px[k] - b.x, pz[k] - b.z) - b.r; if (d < 4) own[k] += 13 * (1 - max(0, d) / 4); }
  let last = new Float64Array(cols).fill(1e9); last[WIDE] = 0; const came = new Int8Array(all);
  for (let i = 1; i < rows; i++) {
    const next = new Float64Array(cols).fill(1e9);
    for (let j = 0; j < cols; j++) for (let d = -1; d <= 1; d++) {
      const f = j + d; if (f < 0 || f >= cols || last[f] >= 1e9) continue; const a = (i - 1) * cols + f, b = i * cols + j, far = hypot(px[b] - px[a], pz[b] - pz[a]) || 1, fall = (high[a] - high[b]) / far, then = i + 1 < rows ? (high[b] - high[(i + 1) * cols + j]) / ROW : fall;
      // an edge draws it on; what it lands on should fall away too, or it is a hole
      const edge = clamp(fall - .7, 0, 1.6), cost = last[f] + own[b] + 1.1 * abs(d) + 40 * max(0, -.02 - fall) + 160 * max(0, -.28 - fall) + 5 * max(0, .04 - fall) - 5 * min(edge, .9) * smoothstep(.02, .22, then) + 9 * edge * (1 - smoothstep(-.05, .10, then)) + 60 * max(0, high[a] - high[b] - tallest * .8); if (cost < next[j]) { next[j] = cost; came[b] = d; }
    }
    last = next;
  }
  let j = 0; for (let k = 1; k < cols; k++) if (last[k] < last[j]) j = k; const offs = []; for (let i = rows - 1; i >= 0; i--) { offs[i] = (j - WIDE) * COL; j += came[i * cols + j]; } even(offs, 3);
  return rounded(offs.map((o, i) => { const q = slide.beside(i * ROW, o); return { x: q.x, z: q.z }; }), sharp);
}

/** One of them down it, and what became of it: by the quarter second where it was, and how fast. */
function goes(course, about, most = 220) { const one = new BikeDummy(course, about), way = []; for (let t = 0; t < most && one.finished === null && one.s < course.line.long - 8 && one.unstuck < 4; t += .25) { one.run(.25); way.push({ t: one.t, s: one.s, v: one.ride.speed, air: !one.ride.grounded }); } return { one, way }; }
function flights(way, least) { const out = []; let from = null; for (const w of way) { if (w.air) from ??= w; else if (from) { if (w.t - from.t > least) out.push([from.s, w.s]); from = null; } } return out; }
/** Where the ground throws them up they cannot turn: it goes straight there. */
function straightened(line, flown, most) {
  const list = []; for (let s = 0; s <= line.long; s += ROW) list.push(line.at(s));
  for (const [a, b] of flown) { const i = max(1, floor((a - 7) / ROW)), j = min(list.length - 2, ceil((b + 9) / ROW)), p = list[i], q = list[j]; for (let k = i + 1; k < j; k++) { const u = (k - i) / (j - i); list[k] = { x: p.x + (q.x - p.x) * u, z: p.z + (q.z - p.z) * u }; } } return rounded(list, most);
}
const beside = (line, stones) => stones.map((o) => { const i = line.near(o.x, o.z); return { ...o, s: line.along(o.x, o.z, i), off: line.across(o.x, o.z, i) }; });
/** The line led round what stands on it. */
function around(way, stones, most) {
  let line = new Line(way); for (let pass = 0; pass < 7; pass++) {
    const met = beside(line, stones).filter((o) => o.s > 0 && o.s < line.long && abs(o.off) < o.r + CLEAR); if (!met.length) break; const list = [];
    for (let s = 0; s <= line.long; s += ROW) { let left = 0, right = 0; for (const o of met) { const w = cos(clamp((s - o.s) / 32, -1, 1) * PI / 2) ** 2, by = (o.r + CLEAR + .8 - abs(o.off)) * w; if (o.off > 0) left = max(left, by); else right = max(right, by); } list.push(line.beside(s, right - left)); } line = new Line(way = rounded(list, most));
  }
  return way;
}
/** Where little pulls, who leaves the ground comes down far from where the next one does: wider gates there, and not so many asked for. */
const roomy = (g) => clamp(.7 * sqrt(9.8 / g), 1, 1.8), LIGHT = 5;
const calm = (risk, seed) => ({ risk, flair: .5, steady: 1, sure: true, seed });

function gatesOn(line, end, hard, stones, way, wide) {
  const gates = [], n = max(3, round((end - GATE.first) / GATE.every)), pace = (end - GATE.first) / n;
  for (let i = 0; i < n; i++) {
    // where it turns most and they are on the ground, so that a gate stands in the turn
    const from = GATE.first + pace * i; let s = from, most = -1e9; for (let d = -pace * .3; d <= pace * .3; d += 6) { let near = 0, up = 0, all = 0; for (const q of stones) if (abs(q.off) < 7 && abs(from + d - q.s) < 6) near++; for (const w of way) if (w.s > from + d - 30 && w.s < from + d + 4) { all++; if (w.air) up++; } const good = line.bend(from + d) * 40 - abs(d) * .005 - near * .7 - 1.8 * up / max(1, all); if (good > most) { most = good; s = from + d; } } gates.push({ s, half: GATE.half[hard] * wide, ...line.at(s) });
  }
  gates.push({ s: end, half: GATE.last * wide, last: true, ...line.at(end) }); return gates;
}

/** Ramps of light where for long nothing throws one up: straight enough, fast enough, and with ground to come down on. */
function rampsOn(course, way, end, gates, stones) {
  const { line, chart, g } = course, ramps = [], flown = flights(way, .9).map(([s]) => s), fast = (s) => { let v = 0; for (const w of way) { if (w.s > s) break; v = w.v; } return v; };
  for (let s = 110; s < end - 80; s += 8) {
    if (flown.some((f) => abs(f - s) < 60) || ramps.some((r) => abs(r.s - s) < 210) || gates.some((q) => s - q.s > -24 && s - q.s < 20)) continue;
    const v = fast(s - 18); if (v < 9) continue; const long = 8, air = clamp(1.6 * sqrt(9.8 / g), 1.4, 2.6), steep = clamp(air * g * .92 / (2 * v), .10, .52), high = clamp(steep * long / 1.75, .5, 2.4), lands = air * v; if (max(line.bend(s - 10), line.bend(s), line.bend(s + lands * .5), line.bend(s + lands)) > .010) continue;
    const p = line.at(s), r = { x: p.x, z: p.z, yaw: line.at(s - 5).yaw, long, half: 2.4, high, s, off: 0 }, h = (d, o = 0) => chart.snow(r.x - sin(r.yaw) * d + cos(r.yaw) * o, r.z - cos(r.yaw) * d - sin(r.yaw) * o), here = h(0), foot = (h(-long) - here) / long, late = (h(lands * .8) - h(lands * 1.4)) / (lands * .6);
    if (foot < -.06 || foot > .45 || late < -.02 || late > .6 || abs(h(-4, 2) - h(-4, -2)) > 1.1 || abs(h(-4) - (here + h(-long)) / 2) > .45) continue; if (stones.some((q) => q.s > s - long - 10 && q.s < s + lands * 1.5 && abs(q.off) < q.r + 3)) continue; r.steep = steepAtLip(high, long); ramps.push(r);
  }
  return ramps;
}

/** What a tyre finds at a place of a chart. */
const liesOn = (field, chart) => { const dir = new Vector3(), known = new Map(); return (x, z) => { const i = round(x / 9), j = round(z / 9), key = i * 65536 + j; let had = known.get(key); if (!had) { chart.toDir(i * 9, j * 9, dir); const kind = kindAt(field, dir, field.height(dir, field.fullMaxFreq)), [hold, sunk] = LIES[kind] ?? LIES.rock; known.set(key, had = { kind, hold, sunk }); } return had; }; };

/** The race that goes down a way (trailFrom), or null where there is none in it. It goes between threads as planned() and comes back by revive(). */
export function planCourse(field, run, about) {
  if (!run || !worth(run)) return null; for (const bent of [1, .78, 1.28]) { const course = ridable(field, run, bent, about); if (course) return course; } return null;
}
/** bent: how sharply it bends. What nobody can ride one way, all of them may another way down the same hill. */
function ridable(field, run, bent, { rocks = null, trees = [] } = {}) {
  const { dir } = run, id = `b${courseId(dir)}`, hard = hardness(run), rng = makeRng(`bike:${field.intSeed ?? field.seed ?? 0}:${id}${bent === 1 ? '' : bent}`), g = field.gravity || 9.81;
  const at = new Vector3(dir.x, dir.y, dir.z), k = min(run.path.length - 1, 1), fall = new Vector3(run.path[k].x, run.path[k].y, run.path[k].z).sub(at), chart = new Chart(field, at, fall), slide = new Line(slideOf(chart, run)), lies = liesOn(field, chart);
  // how sharply it may bend: by what holds a tyre there, at the pace such a way is ridden
  let hold = 0; for (let s = 0; s < slide.long; s += 60) { const p = slide.at(s); hold += lies(p.x, p.z).hold; } hold /= ceil(slide.long / 60); const sharp = clamp(.62 * bent * gripAt(g, hold) / [11, 13, 15][hard] ** 2, .006, .036);
  let stones = [...stonesBy(field, rocks, chart, slide, 40), ...treesBy(trees, chart, slide, 40)], way = bends(field, chart, slide, stones, sharp, rng), line = new Line(way); if (line.long < 380) return null;
  const course = { id, sport: 'bike', kind: kindOf(run), chart, line, lies, stones, gates: [], g, hard, start: { ...line.at(4), s: 4 } }, lay = (list) => { way = list; course.line = line = new Line(way); course.start = { ...line.at(4), s: 4 }; };
  for (let n = 0; n < 2; n++) lay(straightened(line, flights(goes(course, calm(.75, `${id}:scout`)).way, .7), sharp));
  lay(clearTop(around(way, stones, sharp), stones)); stones = course.stones = beside(line, stones).filter((o) => abs(o.off) < 20).sort((a, b) => a.s - b.s);
  const first = goes(course, calm(.5, `${id}:first`)), stop = first.way.find((w) => w.t > LASTS.best) ?? first.way.at(-1), end = min(stop.s, line.long - 40); if (first.one.unstuck > 1 || first.one.fell > 2 || end < 340 || (first.way.find((w) => w.s >= end)?.t ?? 0) < LASTS.least * (g < LIGHT ? .75 : 1)) return null;
  course.gates = gatesOn(line, end, hard, stones, first.way, roomy(g)); chart.ramps = rampsOn(course, first.way, end, course.gates, stones);
  // The gates to where they do come by, the careful and the bold; and none where no two of them do
  for (let n = 0; n < 3; n++) {
    const past = MEDALS.map(([, risk]) => goes(course, calm(risk, `${id}:gates`)).one.offs); let moved = false;
    course.gates = course.gates.filter((q, i) => { if (q.last) return true; const at = past.map((p) => p[i] ?? 0), wide = max(...at) - min(...at), mid = (max(...at) + min(...at)) / 2; if (wide > q.half * 1.5) { moved = true; return course.gates.length < 5; } if (max(...at.map(abs)) > q.half * .55) { moved = true; Object.assign(q, line.beside(q.s, clamp((q.off || 0) + mid, -9, 9)), { off: clamp((q.off || 0) + mid, -9, 9) }); } return true; }); if (!moved) break;
  }
  // (a gate is gone by where its plane is crossed: from the one before it the way must not have been behind it already)
  { let from = 0; course.gates = course.gates.filter((q) => { for (let s = from + 6; s < q.s - 10; s += 6) { const p = line.at(s); if ((p.x - q.x) * sin(q.yaw) + (p.z - q.z) * cos(q.yaw) < 2) return false; } from = q.s; return true; }); if (!course.gates.at(-1)?.last || course.gates.length < (g < LIGHT ? 3 : 4)) return null; }
  // The better of two goes each, with nothing gone wrong; whoever dares more is not always faster, but the fastest is gold
  const slow = (one) => (one.finished ?? 1e9) + (one.unstuck ? 1e6 : 0), pars = MEDALS.map(([, risk]) => [1, 2].map((n) => goes(course, calm(risk, `${id}:par${n}`)).one).sort((a, b) => slow(a) - slow(b))[0]).sort((a, b) => slow(a) - slow(b)); if (pars.some((one) => slow(one) > 1e5 || one.missed > (g < LIGHT ? 2 : 1) || one.fell > 1)) return null;
  course.par = pars.map((one, i) => ({ name: MEDALS[i][0], risk: MEDALS[i][1], time: one.finished, splits: one.splits, airs: one.airs, longest: one.best, score: one.score, fell: one.fell, missed: one.missed })); course.medals = Object.fromEntries(course.par.map(({ name, time }) => [name, ceil(time * 10) / 10]));
  // (each a little harder than the one before it, whatever they rode)
  course.medals.silver = max(course.medals.silver, round(course.medals.gold * 10.4) / 10); course.medals.bronze = max(course.medals.bronze, round(course.medals.silver * 10.7) / 10);
  const last = new Vector3(), e = course.gates.at(-1); chart.toDir(e.x, e.z, last); course.way = way; course.fall = fall; course.top = at; course.long = end - course.start.s; course.drop = chart.snow(course.start.x, course.start.z) - chart.snow(e.x, e.z); course.end = last; course.dir = chart.toDir(course.start.x, course.start.z); return course;
}

/** A course as it goes from thread to thread, and into a drawer: nothing in it but numbers and words. */
export function planned({ id, sport, kind, top, fall, way, stones, gates, chart, medals, par, long, drop, hard, g }) { return structuredClone({ id, sport, kind, land: LAND, top: { x: top.x, y: top.y, z: top.z }, fall: { x: fall.x, y: fall.y, z: fall.z }, way: way.map(({ x, z }) => ({ x, z })), stones, gates, ramps: chart.ramps, medals, par, long, drop, hard, g }); }
/** And as it lies on the planet again. */
export function revive(field, plain) {
  const { way, ramps, ...rest } = plain, chart = new Chart(field, plain.top, new Vector3().copy(plain.fall)), line = new Line(way); chart.ramps = ramps; const start = { ...line.at(4), s: 4 }, last = rest.gates.at(-1);
  return { ...rest, way, chart, line, lies: liesOn(field, chart), start, dir: chart.toDir(start.x, start.z), end: chart.toDir(last.x, last.z) };
}
