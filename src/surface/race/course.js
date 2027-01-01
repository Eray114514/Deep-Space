// A race read off a hill: the way down that is long and even enough, bent so that there is
// something to do on it, past the stones, with gates to ride through and ramps where the
// hill itself throws nobody up. Those made of light ride it beforehand, and what they need
// for it is what the medals are given for. The same hill always gives the same race.
import { makeRng } from '../../rng.js';
import { buildRockCell } from '../../rock-placement.js';
import { snowHeld } from '../../snow-depth.js';
import { direction } from '../../vegetation/cell-grid.js';
import { hardness, runFrom, snowy, worth } from '../../atlas/slopes.js';
import { cellsAround } from './cells.js';
import { Chart } from './chart.js';
import { Dummy } from './dummy.js';
import { Line, wrap } from './line.js';
import { steepAtLip } from './ramps.js';
import { Vector3 } from '../../../vendor/three.core.js';

const { abs, ceil, cos, floor, hypot, max, min, round, sin, PI } = Math;
const clamp = (x, a, b) => min(b, max(a, x));

export const LAND = 1;                             // of the ground courses were read from: another ground, other courses
const LASTS = { best: 80, least: 42 };              // seconds that somebody middling takes: what is wanted, and what will do
const LONGEST = 3000, ROW = 10, COL = 4, WIDE = 9;   // metres; the net that the line is looked for on, WIDE columns to each side
const CLEAR = 2.6;                                 // metres of snow between the line and whatever stands beside it
const BENDS = [.0165, .0115, .0075];              // how sharply it may bend, 1 / metres: the steeper the hill, the faster one comes
const GATE = { every: 150, first: 95, half: [10, 9.5, 9], last: 12 };
/** What is dared for gold, for silver, for bronze. */
export const MEDALS = [['gold', .78], ['silver', .5], ['bronze', .24]];

/** Where a race begins on a planet, in few letters: the same place gives the same ones. */
export const courseId = (dir) => { const q = (v) => (round(v * 20000) + 20000).toString(36).padStart(4, '0'); return q(dir.x) + q(dir.y) + q(dir.z); };

/**
 * The runs within reach of a place that a race might go down, the likeliest first. They are looked for from the same
 * places whoever asks, so that who comes back to a hill finds the race again that they rode there.
 */
export function likely(field, dir, reach = 1200, most = 4) {
  const found = [], up = new Vector3().copy(dir).normalize(), size = max(90, reach / 8);
  for (const cell of cellsAround(up, field, size, reach)) {
    const at = direction(cell.face, cell.x + .5, cell.y + .5, cell.n, new Vector3()), run = runFrom(field, at, { most: LONGEST }), score = min(worth(run), 1500) * (1 - .3 * cell.distance / reach); if (score > 0) found.push({ run, score, at });
  }
  found.sort((a, b) => b.score - a.score); const out = []; for (const f of found) { if (out.length >= most) break; if (out.every((o) => o.at.distanceTo(f.at) * field.R > 140)) out.push(f); } return out.map(({ run }) => run);
}

/**
 * The race to be had from where one stands: { course (null: none), far (metres to its start) }. First one that was ridden
 * before, then what begins near by, then the hills that are known, the nearest first, no farther than the hoist goes.
 * ridden, known: directions. exact: it was agreed on, and begins at `dir` itself wherever there is one from there.
 */
export function findCourse(field, dir, { rocks = null, trees = [], ridden = [], known = [], exact = false, reach = 1200, farthest = 11000, make } = {}) {
  const away = (d) => Math.acos(clamp(d.x * dir.x + d.y * dir.y + d.z * dir.z, -1, 1)) * field.R, plan = (run) => { const course = planCourse(field, run, { rocks, trees, make }); return course && { course, far: away(course.dir) }; };
  const nearest = (list, far) => list.map((d) => [away(d), d]).filter(([f]) => f < far).sort((a, b) => a[0] - b[0]).map(([, d]) => d);
  if (exact) { const made = plan(runFrom(field, dir, { most: LONGEST })); if (made) return made; }
  for (const d of nearest(ridden, reach * .7).slice(0, 2)) { const made = plan(runFrom(field, d, { most: LONGEST })); if (made) return made; }
  for (const run of likely(field, dir, reach)) { const made = plan(run); if (made) return made; }
  for (const d of nearest(known, farthest).slice(0, 4)) for (const run of likely(field, d, 360, 2)) { const made = plan(run); if (made) return made; }
  for (const run of likely(field, dir, 3200, 5)) { const made = plan(run); if (made) return made; }
  return { course: null, far: Infinity };
}

/** Everything as high as a knee within reach of a line: { x, z, r, high, s, off }. */
export function stonesBy(field, rocks, chart, line, wide = 26) {
  const found = [], up = new Vector3(), at = new Vector3(), seen = new Set(); if (!rocks?.roles) return found; const { roles, tiers } = rocks;
  for (const tier of tiers.filter((t) => !t.litter)) for (let s = 0; s <= line.long; s += tier.cell * .8) {
    const p = line.at(s); chart.toDir(p.x, p.z, up);
    for (const cell of cellsAround(up, field, tier.cell, wide + tier.cell * .5)) {
      const key = `${tier.salt}/${tier.least || 0}/${cell.key}`; if (seen.has(key)) continue; seen.add(key);
      for (const rock of buildRockCell(field, roles, tier, cell, () => null)) if (!rock.asset.flat) stand(rock.root, rock.footprint, rock.reach);
    }
  }
  function stand(root, r, reach) {
    chart.fromLocal(root, at); const i = line.near(at.x, at.z), off = line.across(at.x, at.z, i); if (abs(off) > wide) return; const high = at.y + reach * .8 - chart.snow(at.x, at.z); if (high < .3) return; found.push({ x: at.x, z: at.z, r: max(.25, r * .92), high, s: line.along(at.x, at.z, i), off });
  }
  return found.sort((a, b) => a.s - b.s);
}
/** Trees, as the woods tell of them: [{ root, radius }]. */
export function treesBy(trees, chart, line, wide = 26) { const at = new Vector3(), out = []; for (const { root, radius } of trees) { chart.fromLocal(root, at); const i = line.near(at.x, at.z), off = line.across(at.x, at.z, i); if (abs(off) < wide) out.push({ x: at.x, z: at.z, r: radius + .2, high: 6, tree: true, s: line.along(at.x, at.z, i), off }); } return out; }
/** The way without so much of its top that whoever waits there, and the eye behind them, are clear of every crown; or as clear as it gets. */
export function clearTop(way, stones, { room = 6.5, most = 120 } = {}) {
  const line = new Line(way), trees = stones.filter((o) => o.tree), last = min(most, line.long * .16); let best = 4, much = -1;
  for (let s = 4; s <= last; s += 4) {
    const p = line.at(s), sn = sin(p.yaw), cs = cos(p.yaw); let least = Infinity; for (const back of [-7, -3, 1, 5, 9]) for (const o of trees) least = min(least, hypot(p.x + back * sn - o.x, p.z + back * cs - o.z));
    if (least > much + .5) { much = least; best = s; } if (least >= room) break;
  }
  if (best === 4) return way; const from = best / 4 - 1; return Array.from({ length: line.n - from }, (_, i) => ({ x: line.x[from + i], z: line.z[from + i] }));
}

/** The way it would slide by itself, as points in the chart. */
const slideOf = (chart, run) => { const p = new Vector3(); return run.path.map((d) => { chart.fromLocal(p.set(d.x, d.y, d.z), p); return { x: p.x, z: p.z }; }); };
const even = (list, times) => { for (; times > 0; times--) for (let i = 1; i + 1 < list.length; i++) list[i] = .25 * list[i - 1] + .5 * list[i] + .25 * list[i + 1]; return list; };

/** No sharper anywhere than a board at speed can go round: what is, is drawn straighter till it is not. */
function rounded(list, most) {
  for (let pass = 0; pass < 220; pass++) {
    let sharp = 0; const pull = list.map((p, i) => { if (i < 1 || i + 1 >= list.length) return 0; const a = list[i - 1], b = list[i + 1], ux = p.x - a.x, uz = p.z - a.z, vx = b.x - p.x, vz = b.z - p.z, k = abs(wrap(Math.atan2(vx, vz) - Math.atan2(ux, uz))) / ((hypot(ux, uz) + hypot(vx, vz)) / 2); if (k > most) sharp++; return clamp(k / most - .7, 0, 1); });
    if (!sharp) break; const near = pull.map((_, i) => max(...pull.slice(max(0, i - 4), i + 5))); list = list.map((p, i) => { if (i < 1 || i + 1 >= list.length) return p; const a = list[i - 1], b = list[i + 1], w = .5 * near[i]; return { x: p.x + ((a.x + b.x) / 2 - p.x) * w, z: p.z + ((a.z + b.z) / 2 - p.z) * w }; });
  }
  return list;
}

/** The line, on a net along the way it would slide: bent this way and that, clear of stones, never flat and never a wall. */
function bends(field, chart, slide, blocks, hard, rng) {
  const rows = floor(slide.long / ROW), cols = 2 * WIDE + 1, high = new Float64Array(rows * cols), px = new Float64Array(rows * cols), pz = new Float64Array(rows * cols), p = {}, dir = new Vector3();
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) { const k = i * cols + j; slide.beside(i * ROW, (j - WIDE) * COL, p); px[k] = p.x; pz[k] = p.z; high[k] = chart.snow(p.x, p.z); }
  const swing = [11, 12, 12][hard], long = [190, 220, 250][hard], turn = rng() * 2 * PI, second = rng() * 2 * PI, aim = (i) => { const s = i * ROW; return (swing * sin(2 * PI * s / long + turn) + .28 * swing * sin(2 * PI * s / (long * .61) + second)) * clamp((s - 60) / 90, 0, 1); };
  const own = new Float64Array(rows * cols);
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
    const k = i * cols + j, o = (j - WIDE) * COL; let cost = .022 * (o - aim(i)) ** 2;
    const side = (high[i * cols + min(cols - 1, j + 1)] - high[i * cols + max(0, j - 1)]) / ((min(cols - 1, j + 1) - max(0, j - 1)) * COL); cost += 9 * max(0, abs(side) - .32);
    if (!(j & 1) && !(i & 1)) { chart.toDir(px[k], pz[k], dir); if (!snowy(field, dir, high[k] + chart.base - field.R)) cost += 60; const down = i + 1 < rows ? (high[k] - high[k + cols]) / ROW : 0; if (snowHeld(field, dir, hypot(side, down)) < .5) cost += 40; }
    own[k] = cost;
  }
  for (const b of blocks) for (let i = max(0, floor((b.s - 14) / ROW)); i <= min(rows - 1, ceil((b.s + 14) / ROW)); i++) for (let j = 0; j < cols; j++) { const k = i * cols + j, d = hypot(px[k] - b.x, pz[k] - b.z) - b.r; if (d < 5) own[k] += 13 * (1 - max(0, d) / 5); }
  let last = new Float64Array(cols).fill(1e9); last[WIDE] = 0; const came = new Int8Array(rows * cols);
  for (let i = 1; i < rows; i++) {
    const next = new Float64Array(cols).fill(1e9);
    for (let j = 0; j < cols; j++) for (let d = -1; d <= 1; d++) {
      const f = j + d; if (f < 0 || f >= cols || last[f] >= 1e9) continue; const a = (i - 1) * cols + f, b = i * cols + j, far = hypot(px[b] - px[a], pz[b] - pz[a]) || 1, fall = (high[a] - high[b]) / far;
      const cost = last[f] + own[b] + 1.1 * abs(d) + 130 * max(0, .09 - fall) + 60 * max(0, fall - .62); if (cost < next[j]) { next[j] = cost; came[b] = d; }
    }
    last = next;
  }
  let j = 0; for (let k = 1; k < cols; k++) if (last[k] < last[j]) j = k; const offs = []; for (let i = rows - 1; i >= 0; i--) { offs[i] = (j - WIDE) * COL; j += came[i * cols + j]; }
  even(offs, 4); return rounded(offs.map((o, i) => { const q = slide.beside(i * ROW, o); return { x: q.x, z: q.z }; }), BENDS[hard]);
}

/** One of them down it, and what became of it: by the second where it was, and how fast. */
function goes(course, about, most = 240) {
  const one = course.make(course, about), way = []; for (let t = 0; t < most && one.finished === null && one.s < course.line.long - 8; t += .25) { one.run(.25); way.push({ t: one.t, s: one.s, v: one.ride.speed, air: !one.ride.grounded }); }
  return { one, way };
}
/** From where to where they flew for longer than that. */
function flights(way, least) { const out = []; let from = null; for (const w of way) { if (w.air) from ??= w; else if (from) { if (w.t - from.t > least) out.push([from.s, w.s]); from = null; } } return out; }
function straightened(line, flown, most) {
  const list = []; for (let s = 0; s <= line.long; s += ROW) list.push(line.at(s));
  for (const [a, b] of flown) { const i = max(1, floor((a - 8) / ROW)), j = min(list.length - 2, ceil((b + 12) / ROW)), p = list[i], q = list[j]; for (let k = i + 1; k < j; k++) { const u = (k - i) / (j - i); list[k] = { x: p.x + (q.x - p.x) * u, z: p.z + (q.z - p.z) * u }; } }
  return rounded(list, most);
}
/** Where each stone lies, told along the line. */
const beside = (line, stones) => stones.map((o) => { const i = line.near(o.x, o.z); return { ...o, s: line.along(o.x, o.z, i), off: line.across(o.x, o.z, i) }; });
/** The line led round what stands on it: who follows it and nothing else runs into nothing. */
function around(way, stones, most) {
  let line = new Line(way); for (let pass = 0; pass < 6; pass++) {
    const met = beside(line, stones).filter((o) => o.s > 0 && o.s < line.long && abs(o.off) < o.r + CLEAR); if (!met.length) break;
    const list = []; for (let s = 0; s <= line.long; s += ROW) { let left = 0, right = 0; for (const o of met) { const w = cos(clamp((s - o.s) / 44, -1, 1) * PI / 2) ** 2, by = (o.r + CLEAR + .8 - abs(o.off)) * w; if (o.off > 0) left = max(left, by); else right = max(right, by); } list.push(line.beside(s, right - left)); }
    line = new Line(way = rounded(list, most));
  }
  return way;
}
const calm = (risk, seed) => ({ risk, flair: .5, steady: 1, sure: true, seed });

function gatesOn(line, end, hard, stones, way) {
  const gates = [], n = max(3, round((end - GATE.first) / GATE.every)), pace = (end - GATE.first) / n;
  for (let i = 0; i < n; i++) {
    // where it turns most, so that a gate stands in the turn
    let s = GATE.first + pace * i, most = -1; const from = s; for (let d = -pace * .28; d <= pace * .28; d += 8) { let near = 0; for (const q of stones) if (abs(q.off) < 8.5) { const before = from + d - q.s; if (abs(before) < 7) near++; else if (before > 0 && before < 30) near += .5; } let up = 0, all = 0; for (const w of way) if (w.s > from + d - 42 && w.s < from + d + 4) { all++; if (w.air) up++; } const good = line.bend(from + d) * 60 - abs(d) * .004 - near * .7 - 1.6 * up / max(1, all); if (good > most) { most = good; s = from + d; } }
    gates.push({ s, half: GATE.half[hard], ...line.at(s) });
  }
  gates.push({ s: end, half: GATE.last, last: true, ...line.at(end) }); return gates;
}

/** Ramps where for long nothing throws one up: straight enough, fast enough, and with a hill to come down on. */
function rampsOn(course, way, end, gates, stones) {
  const { line, chart, g } = course, ramps = [], flown = flights(way, 1.2).map(([s]) => s);
  const fast = (s) => { let v = 0; for (const w of way) { if (w.s > s) break; v = w.v; } return v; };
  for (let s = 130; s < end - 90; s += 8) {
    if (flown.some((f) => abs(f - s) < 70) || ramps.some((r) => abs(r.s - s) < 190) || gates.some((q) => s - q.s > -26 && s - q.s < 22)) continue;
    const v = fast(s - 20); if (v < 10) continue; const long = 12, bends = max(line.bend(s - 12), line.bend(s), line.bend(s + 24), line.bend(s + 44), line.bend(s + 62)); if (bends > .0075) continue;
    const air = 1.75, steep = clamp(air * g * .92 / (2 * v), .10, .36), high = clamp(steep * long / 1.75, .6, 2.6), p = line.at(s), r = { x: p.x, z: p.z, yaw: line.at(s - 6).yaw, long, half: 3.1, high, s, off: 0 }, lands = air * v * 1.05;
    // the foot of it even, and what one comes down on falling away as the rest does
    const h = (d, o = 0) => chart.snow(r.x - sin(r.yaw) * d + cos(r.yaw) * o, r.z - cos(r.yaw) * d - sin(r.yaw) * o), here = h(0), foot = (h(-long) - here) / long, down = (here - h(lands)) / lands, late = (h(lands * .8) - h(lands * 1.5)) / (lands * .7);
    if (foot < .07 || foot > .5 || down < .12 || late < .13 || abs(h(-6, 2.5) - h(-6, -2.5)) > 1.5 || abs(h(-6) - (here + h(-long)) / 2) > .55) continue;
    if (stones.some((q) => q.s > s - long - 14 && q.s < s + lands * 1.5 && abs(q.off) < q.r + (q.s < s ? 5 : 3.5))) continue;
    r.steep = steepAtLip(high, long); ramps.push(r);
  }
  return ramps;
}

/**
 * The race that begins with a run (slopes.js), or null where there is none in it. rocks: { roles, tiers } of the
 * RockField; trees: [{ root, radius }]; make: who goes down it to see how long it takes, as a Dummy of whatever is ridden. What it gives can be sent from thread to thread: planned(), revive().
 */
export function planCourse(field, run, { rocks = null, trees = [], make = (course, about) => new Dummy(course, about) } = {}) {
  if (!run || !worth(run)) return null; const { dir } = run, id = courseId(dir), hard = hardness(run), rng = makeRng(`race:${field.intSeed ?? field.seed ?? 0}:${id}`), g = field.gravity || 9.81;
  const at = new Vector3(dir.x, dir.y, dir.z), k = min(run.path.length - 1, 2), fall = new Vector3(run.path[k].x, run.path[k].y, run.path[k].z).sub(at), chart = new Chart(field, at, fall), slide = new Line(slideOf(chart, run));
  let stones = [...stonesBy(field, rocks, chart, slide, 46), ...treesBy(trees, chart, slide, 46)]; let way = bends(field, chart, slide, stones, hard, rng), line = new Line(way); if (line.long < 420) return null;
  const course = { id, chart, line, stones, gates: [], g, hard, make, start: { ...line.at(4), s: 4 } };
  // Where the hill throws the bold ones up they cannot turn: it goes straight there
  for (let k = 0; k < 2; k++) { way = straightened(line, flights(goes(course, calm(.8, `${id}:scout`)).way, .75), BENDS[hard]); course.line = line = new Line(way); course.start = { ...line.at(4), s: 4 }; }
  way = clearTop(around(way, stones, BENDS[hard]), stones); course.line = line = new Line(way); course.start = { ...line.at(4), s: 4 };
  stones = course.stones = beside(line, stones).filter((o) => abs(o.off) < 24).sort((a, b) => a.s - b.s);
  const first = goes(course, calm(.55, `${id}:first`)), stop = first.way.find((w) => w.t > LASTS.best) ?? first.way.at(-1), end = min(stop.s, line.long - 60); { const took = first.way.find((w) => w.s >= end)?.t ?? 0; if (end < 380 || took < LASTS.least) return null; }
  course.gates = gatesOn(line, end, hard, stones, first.way); chart.ramps = rampsOn(course, first.way, end, course.gates, stones);
  // The gates to where they do come by, the careful and the bold
  { const past = [.45, .8].map((risk) => goes(course, calm(risk, `${id}:gates`)).one.offs); course.gates.forEach((q, i) => { const [a, b] = past.map((p) => p[i] ?? 0); if (max(abs(a), abs(b)) > q.half * .45) Object.assign(q, line.beside(q.s, clamp((a + b) / 2, -8, 8))); }); }
  // The better of two goes each, with nothing gone wrong; whoever dares more is not always faster, but the fastest is gold
  const pars = MEDALS.map(([, risk]) => [1, 2].map((k) => goes(course, calm(risk, `${id}:par${k}`)).one).sort((a, b) => (a.finished ?? 1e9) - (b.finished ?? 1e9))[0]).sort((a, b) => (a.finished ?? 1e9) - (b.finished ?? 1e9)); if (pars.some((one) => one.finished === null)) return null;
  course.par = pars.map((one, i) => ({ name: MEDALS[i][0], risk: MEDALS[i][1], time: one.finished, splits: one.splits, airs: one.airs, score: one.score, fell: one.fell, missed: one.missed })); course.medals = Object.fromEntries(course.par.map(({ name, time }) => [name, ceil(time * 10) / 10]));
  const last = new Vector3(), e = course.gates.at(-1); chart.toDir(e.x, e.z, last); course.way = way; course.fall = fall; course.top = at; course.long = end - course.start.s; course.drop = chart.snow(course.start.x, course.start.z) - chart.snow(e.x, e.z); course.end = last; course.dir = chart.toDir(course.start.x, course.start.z);
  return course;
}

/** A course as it goes from thread to thread, and into a drawer: nothing in it but numbers and words. */
export function planned({ id, top, fall, way, stones, gates, chart, medals, par, long, drop, hard, g }) { return structuredClone({ id, land: LAND, top: { x: top.x, y: top.y, z: top.z }, fall: { x: fall.x, y: fall.y, z: fall.z }, way: way.map(({ x, z }) => ({ x, z })), stones, gates, ramps: chart.ramps, medals, par, long, drop, hard, g }); }
/** And as it stands on the planet again. */
export function revive(field, plain) {
  const { way, ramps, ...rest } = plain, chart = new Chart(field, plain.top, new Vector3().copy(plain.fall)), line = new Line(way); chart.ramps = ramps; const start = { ...line.at(4), s: 4 }, last = rest.gates.at(-1);
  return { ...rest, way, chart, line, start, dir: chart.toDir(start.x, start.z), end: chart.toDir(last.x, last.z) };
}
