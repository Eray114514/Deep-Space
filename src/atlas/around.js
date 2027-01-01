// What there is to go and see in the country round a place: not the best of a whole world
// (notable.js), but the best of these forty kilometres, however modest. `around` looks over a
// disc for the map, `ahead` over the ground before a ship under way. Read off the ground itself,
// in steps, so that it can give way to other work.
import { smoothstep } from '../noise.js';
import { fallsOfNode, nodesAbout } from '../landform/fall-places.js';
import { FALLS, hasFalls, siteOf } from './falls.js';
import { runNear, snowy, worth, compassAt, step } from './slopes.js';

export const AROUND = { reach: 40000, near: 1600, most: 7 };
const RINGS = 15;                      // how many rings of places are looked at
const HIGH = 650;                      // metres of a summit before it is called a peak
const TWICE = new Set(['falls', 'peak']);
// (in the order they are worth the way, where two are equally good of their kind)
const WORTH = { falls: 1.25, gorge: 1.1, cliff: 1.05, peak: 1, flowers: 1.1, slope: .95, rainforest: .9, marsh: .85, dunes: .9, icecap: .7, basin: 1, canyon: 1.15, lake: .95, river: .85, coast: .8, forest: .6, crag: .9, rise: .75, meadow: .6 };
const COMMON = .42;                    // more of the country than this is of one kind: that is what it is like, and no sight in it

const _e = {}, _n = {}, _a = {}, _b = {}, _p = {};
const apart = (a, b, R) => R * Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** The lie of the ground about a direction: how far it stands over what is round it at `far` metres, and the span of heights there. */
function lie(field, d, h, far, see, looks = 8) {
  compassAt(d, _e, _n); let low = Infinity, high = -Infinity, sum = 0, sea = 0;
  for (let i = 0; i < looks; i++) {
    const a = i * 2 * Math.PI / looks, at = field.height(step(d, _e, _n, Math.cos(a) * far, Math.sin(a) * far, field.R, _p), see);
    low = Math.min(low, at); high = Math.max(high, at); sum += at; if (field.hasLiquid && at < field.seaLevel - 1) sea++;
  }
  return { over: h - sum / looks, low, high, sea: sea / looks };
}

/** What a place is, for its own country: offers each kind it could be of, with a score near 1 for a good one. */
function weigh(field, d, offer) {
  const { R } = field, see = R / 180, h = field.height(d, see), living = !!field.landform, sea = field.hasLiquid ? field.seaLevel : -Infinity;
  if (h < sea + .5) return;
  const wide = lie(field, d, h, 3600, see);
  if (wide.over > 140) offer('peak', wide.over / 520, d); else if (wide.over > 34) offer('rise', wide.over / 150, d);
  if (living && field.type !== 'toxic') {
    const moist = field.landMoisture(d, see), g = field.groundAt(d, Math.max(see, R / 60)), { marsh, river, half } = g, low = h - sea;
    if (marsh > .45) offer('marsh', .5 + .6 * marsh, d);
    if (half > 24 && river < 260) offer('river', smoothstep(20, 120, half), d);
    const wood = field.woodlandCover(d, field.landT(h), moist, see), rain = field.rainforestAt(d, h, moist);
    if (rain > .6 && wood > .5) offer('rainforest', rain * wood, d);
    else if (wood > .6) offer('forest', wood, d);
    else if (wood < .16 && moist > -.1 && low > 6 && g.rock < .2 && field.snowWeightAt(d, h) < .2) offer('meadow', .75, d);
    if (moist < -.6 && h < 1400) offer('dunes', -moist, d);
    if (Math.abs(d.y) > .88 && field.snowWeightAt(d, h) > .9 && h < 1200) offer('icecap', Math.abs(d.y), d);
    if (wide.sea > .12 && wide.sea < .75 && low < 900) offer(low > 70 && lie(field, d, h, 700, R / 60).sea > 0 ? 'cliff' : 'coast', low > 70 ? smoothstep(50, 220, low) : .7, d);
  } else if (wide.over < -170) offer('basin', -wide.over / 700, d);
  // Walls: how much the ground rises and falls within a walk
  const close = lie(field, d, h, 620, R / 60);
  if (close.high - close.low > 260) {
    const deep = (close.high - close.low) / 620;
    offer(close.over < -40 ? (living ? 'gorge' : 'canyon') : 'crag', deep, d);
  }
  if (snowy(field, d, h) && close.high - close.low > 120 && close.high - close.low < 720) offer('slope', .5, d);
}

// A summit is walked up to, a low place down to.
function climb(field, from, way, see) {
  const d = { ...from }; let h = field.height(d, see) * way;
  for (let far = 1500; far > 18; far *= .6) for (let i = 0; i < 8; i++) {
    compassAt(d, _e, _n); const a = i * Math.PI / 4, at = step(d, _e, _n, Math.cos(a) * far, Math.sin(a) * far, field.R, _p), up = field.height(at, field.R / Math.max(40, far * .4)) * way;
    if (up > h) { h = up; Object.assign(d, { x: at.x, y: at.y, z: at.z }); }
  }
  return d;
}

function settled(field, { kind, dir, score, fall }) {
  const { R } = field, fine = R / 30, round = (dir) => ({ kind, score, figure: null, dir });
  if (kind === 'falls') { const site = siteOf(field, fall); return site && { ...round(site.dir), figure: site.high, site }; }
  if (kind === 'peak') { const top = climb(field, dir, 1, fine), h = field.height(top, fine); const figure = h - (field.hasLiquid ? field.seaLevel : h - lie(field, top, h, 3600, R / 180).over); return { ...round(top), kind: figure < HIGH ? 'rise' : kind, figure }; }
  if (kind === 'gorge' || kind === 'canyon' || kind === 'basin') { const low = climb(field, dir, -1, fine), h = field.height(low, fine), { high: top } = lie(field, low, h, kind === 'basin' ? 3600 : 620, fine); return h > (field.hasLiquid ? field.seaLevel + .5 : -Infinity) && top - h > (kind === 'basin' ? 240 : 130) ? { ...round(low), figure: top - h } : null; }
  if (kind === 'slope') { const run = runNear(field, dir, 900); return run && worth(run) > 0 ? { ...round(run.dir), figure: run.long, score: score + run.long / 3000 } : null; }
  return round(dir);
}

function* choose(field, best, { most, taken, between, seen = null, takes = () => true }) {
  const plain = (kind) => seen && seen[kind] > COMMON * seen.all && !['peak', 'falls', 'slope', 'gorge', 'canyon'].includes(kind);
  const { R } = field, list = [...best].flatMap(([kind, all]) => (plain(kind) ? [] : all)).sort((a, b) => b.score * (WORTH[b.kind] ?? 1) - a.score * (WORTH[a.kind] ?? 1)), out = [], count = {};
  for (let round = 0; round < 2; round++) for (const one of list) {
    if (out.length >= most) return out;
    if (one.used || (count[one.kind] ?? 0) > round || round && !TWICE.has(one.kind) || taken.some((t) => apart(t, one.dir, R) < between)) continue;
    one.used = true; const mark = settled(field, one); yield;
    if (!mark || !takes(mark) || mark.kind !== one.kind && count[mark.kind] || taken.some((t) => apart(t, mark.dir, R) < between)) continue;
    count[mark.kind] = (count[mark.kind] ?? 0) + 1; taken.push(mark.dir); out.push(mark);
  }
  return out;
}

function gather() {
  const best = new Map(), seen = { all: 0 };
  return { best, seen, offer(kind, score, d, fall = null) {
    seen[kind] = (seen[kind] ?? 0) + 1;
    const list = best.get(kind) ?? best.set(kind, []).get(kind); if (list.length > 7 && list.at(-1).score >= score) return;
    list.push({ kind, score: Math.min(1.4, score), dir: { x: d.x, y: d.y, z: d.z }, fall }); list.sort((a, b) => b.score - a.score); if (list.length > 8) list.pop();
  } };
}

function fallsAt(field, d, cells, within, offer, met) {
  if (!hasFalls(field)) return;
  for (const node of nodesAbout(field.landform, d.x, d.y, d.z, cells)) {
    if (met.has(node)) continue; met.add(node);
    for (const fall of fallsOfNode(field.landform, node)) { const dir = { x: fall.dir[0], y: fall.dir[1], z: fall.dir[2] }; if (fall.high >= FALLS.high && within(dir) && field.snowWeightAt(dir, field.height(dir, field.R / 30)) < .3) offer('falls', .45 + fall.high / 110, dir, fall); }
  }
}

/**
 * The best of the country within `reach` metres of `dir`, one or two of a kind and none on top of another:
 * [{ kind, figure, dir, score }]. A generator: it stops for breath after every ring.
 */
export function* around(field, dir, { reach = AROUND.reach, most = AROUND.most, keep = [], near = AROUND.near } = {}) {
  const { R } = field, { best, seen, offer } = gather(), met = new Set(), here = { ...dir }, within = (d) => { const far = apart(d, here, R); return far > near && far < reach; };
  for (let ring = 1; ring <= RINGS; ring++) {
    const far = near + (reach - near) * (ring / RINGS) ** 1.25, k = Math.ceil(8 + 4.2 * ring);
    for (let i = 0; i < k; i++) {
      compassAt(here, _a, _b); const a = (i + .37 * ring) * 2 * Math.PI / k, d = { ...step(here, _a, _b, Math.cos(a) * far, Math.sin(a) * far, R) };
      seen.all++; weigh(field, d, (kind, score, at) => offer(kind, score * (1 - .3 * far / reach), at));
      fallsAt(field, d, 0, within, (kind, score, at, fall) => offer(kind, score * (1 - .3 * apart(at, here, R) / reach), at, fall), met);
      if (i % 6 === 5) yield;
    }
    yield;
  }
  return yield* choose(field, best, { most, taken: [here, ...keep], between: Math.min(3200, reach / 8), seen });
}

/**
 * The one thing most worth turning aside for in the ground before a ship: `way` is the direction she flies, a unit
 * vector along the ground; from and to are metres ahead, wide the half angle. Kinds in `not` have been told of lately.
 */
export function* ahead(field, dir, way, { from, to, wide = .42, not = [], keep = [] }) {
  const { R } = field, { best, offer } = gather(), met = new Set(), here = { ...dir }, side = { x: here.y * way.z - here.z * way.y, y: here.z * way.x - here.x * way.z, z: here.x * way.y - here.y * way.x };
  const at = (far, turn) => step(here, way, side, Math.cos(turn) * far, Math.sin(turn) * far, R);
  const within = (d) => { const far = apart(d, here, R), on = (d.x * way.x + d.y * way.y + d.z * way.z) * R; return far > from && far < to && on > Math.cos(wide) * far * .96; };
  for (let row = 0; row < 7; row++) {
    const far = from + (to - from) * (row + .5) / 7;
    for (let k = -3; k <= 3; k++) { const d = { ...at(far, wide * k / 3) }; weigh(field, d, offer); fallsAt(field, d, 0, within, offer, met); if (k === 0) yield; }
    yield;
  }
  for (const kind of [...best.keys()]) if (not.includes(kind) || ['forest', 'coast', 'crag', 'river', 'rise', 'meadow'].includes(kind)) best.delete(kind);
  for (const [kind, list] of best) best.set(kind, list.filter((one) => one.score > .62));
  return (yield* choose(field, best, { most: 1, taken: [...keep], between: 5000, takes: ({ kind, figure }) => kind !== 'rise' && (kind !== 'peak' || figure > 1000) }))[0] ?? null;
}
