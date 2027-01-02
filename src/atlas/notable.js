// What is worth a mark on the map. `notable` says what kind of place a direction is, if it
// is any; `survey` looks a whole world over once and hands back a few of the best, far apart
// and each of another kind. Everything is read off the ground itself, so what is marked is there.
import { smoothstep } from '../noise.js';
import { fallsOfNode, nodesAbout } from '../landform/fall-places.js';
import { faceDirection } from './chart-tiles.js';
import { hasFalls, siteOf } from './falls.js';
import { runFrom, snowy, worth } from './slopes.js';

export const KINDS = ['falls', 'peak', 'rainforest', 'marsh', 'flowers', 'dunes', 'icecap', 'basin', 'canyon', 'cliff', 'river'];
const TRIED = 240, GOOD = 10;           // falls that are looked at for the best of a world, and how many true ones will do
const RUNS = 2, RUN_LOOKS = 420;       // how many runs down the snow a world begins with, beside the rest, and how often one is tried for

const about = (d, metres, turn, R, out) => {
  // a step of so many metres over the ground, that way
  let ex = -d.z, ez = d.x; const k = Math.hypot(ex, ez) || 1; ex /= k; ez /= k;
  const nx = d.y * -ez, ny = ez * d.x - ex * d.z, nz = ex * d.y, a = metres / R, c = Math.cos(turn) * a, s = Math.sin(turn) * a;
  const x = d.x + ex * c + nx * s, y = d.y + ny * s, z = d.z + ez * c + nz * s, m = 1 / Math.sqrt(x * x + y * y + z * z);
  out.x = x * m; out.y = y * m; out.z = z * m; return out;
};
const _q = { x: 0, y: 0, z: 0 };

function rise(field, dir, h, metres, see) {
  let low = 0;
  for (let i = 0; i < 6; i++) low += h - field.height(about(dir, metres, i * Math.PI / 3, field.R, _q), see);
  return low / 6;
}

// Low ground with walls to the left and the right and none ahead is no basin.
function cloven(field, dir, h, see) {
  for (const far of [9000, 18000, 34000, 56000]) {
    let walls = 0, open = Infinity;
    for (let i = 0; i < 12; i++) {
      const a = field.height(about(dir, far, i * Math.PI / 12, field.R, _q), see) - h, b = field.height(about(dir, far, i * Math.PI / 12 + Math.PI, field.R, _q), see) - h;
      walls = Math.max(walls, Math.min(a, b)); open = Math.min(open, Math.max(Math.abs(a), Math.abs(b)));
    }
    if (walls > 700 && open < 0.4 * walls) return true;
  }
  return false;
}

/** { kind, figure?, score } of the place, or null where it is like any other. */
export function notable(field, dir, see = field.R / 90) {
  const place = placeAt(field, dir, see); if (place?.kind === 'basin' && cloven(field, dir, field.height(dir, see), see)) place.kind = 'canyon'; return place;
}
function placeAt(field, dir, see) {
  const h = field.height(dir, see), live = !!field.landform;
  if (live && field.hasLiquid && h < field.seaLevel + 0.5) return null;
  if (live && field.type !== 'toxic') {
    const moist = field.landMoisture(dir, see), low = h - field.seaLevel;
    // (a marsh is told only from near: ask for it where one could be)
    const marsh = low < 260 && moist > 0.1 ? field.groundAt(dir, Math.max(see, field.R / 60)).marsh || 0 : 0;
    if (marsh > 0.5) return { kind: 'marsh', score: marsh + moist };
    const rain = field.rainforestAt(dir, h, moist);
    if (rain > 0.7) { const wood = field.woodlandCover(dir, field.landT(h), moist, see); if (wood > 0.5) return { kind: 'rainforest', score: rain * wood }; }
    if (field.snowWeightAt(dir, h) > 0.9 && Math.abs(dir.y) > 0.9 && h < 900) return { kind: 'icecap', score: Math.abs(dir.y) };
    if (moist < -0.7 && h < 900) return { kind: 'dunes', score: -moist };
  }
  const over = rise(field, dir, h, 9000, see);
  // A height over the sea where there is one, and over the country round it where there is none
  if (over > (live ? 480 : 600)) return { kind: 'peak', figure: field.hasLiquid ? h : over, score: over + (live ? 0.4 * h : 0) };
  if (!live && over < -900) return { kind: 'basin', figure: -over, score: -over };
  return null;
}

/** The steps in the rivers near a direction, highest first, as { dir, high }: whether water comes down one is asked of falls.js. */
export function fallsNear(field, dir, cells = 1) {
  if (!field.landform || field.type === 'toxic') return [];
  const found = [];
  for (const node of nodesAbout(field.landform, dir.x, dir.y, dir.z, cells)) fallsOfNode(field.landform, node, found);
  return found.sort((a, b) => b.high - a.high);
}

const apart = (a, b) => Math.acos(Math.min(1, Math.max(-1, a.x * b.x + a.y * b.y + a.z * b.z)));

/**
 * A few places to begin with, and a run or two down the snow where there are any. `keep` are directions already marked, `most` how many are wanted.
 * Returns [{ kind, figure, dir: [x, y, z] }]. `rest()` is called now and then, and may say stop.
 */
export function* survey(field, { keep = [], most = 5 } = {}) {
  const best = new Map(), steps = new Map(), n = 96, d = { x: 0, y: 0, z: 0 }, live = field.landform && field.type !== 'toxic', see = 0.4 * field.R / 9000, close = field.R / 60; let looks = 0;
  const offer = (kind, score, figure, dir) => {
    if (Math.abs(dir.y) > 0.86 && kind !== 'icecap') score *= 0.4;
    const list = best.get(kind) ?? best.set(kind, []).get(kind);
    list.push({ kind, score, figure, dir: { ...dir } }); list.sort((a, b) => b.score - a.score); if (list.length > 6) list.pop();
  };
  for (let face = 0; face < 6; face++) for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      // (the lattice is shaken, so that no kind falls between its rows)
      const shake = Math.sin((face * n + j) * 12.9898 + i * 78.233) * 43758.5453, u = shake - Math.floor(shake), v = shake * 7.13 - Math.floor(shake * 7.13);
      faceDirection(face, (i + u) / n * 2 - 1, (j + v) / n * 2 - 1, d);
      const found = placeAt(field, d, see); if (found) offer(found.kind, found.score, found.figure, d);
      if (live && (i + 2 * j) % 5 === 0 && Math.abs(d.y) < 0.86 && field.height(d, 60) > 60 && field.landMoisture(d, 60) > 0) {
        // (the highest about there, and the one with the most water)
        const near = hasFalls(field) ? fallsNear(field, d, 1) : []; if (near.length) for (const fall of [near[0], near.reduce((a, b) => (b.half * Math.min(b.high, 45) > a.half * Math.min(a.high, 45) ? b : a))]) steps.set(fall.id, fall);
      }
      if (looks < RUN_LOOKS && (i + 3 * j + 2 * face) % 7 === 0 && Math.abs(d.y) < 0.988) {
        const h = field.height(d, close); if (!snowy(field, d, h)) continue;
        const tilt = Math.hypot(h - field.height(about(d, 60, 0, field.R, _q), close), h - field.height(about(d, 60, Math.PI / 2, field.R, _q), close)) / 60;
        if (tilt > 0.15 && tilt < 0.6) { looks++; const run = runFrom(field, d), score = worth(run); if (score > 0) offer('slope', score, run.long, d); }
      }
    }
    yield;
  }
  // (the great mountains of a frozen world are few, and hardly one look in thousands falls on them: their flanks are tried for themselves)
  let tried = 0; if (field.bare?.spec?.form === 'ice') for (const p of field.bare.form?.giants?.flanks(96) ?? []) { const run = runFrom(field, p), score = worth(run); if (score > 0) offer('slope', score, run.long, p); if (++tried % 12 === 0) yield; }
  // Of the steps in the rivers, the best that have water and a place to see it from
  const wide = [...steps.values()].sort((a, b) => b.half * Math.min(b.high, 45) - a.half * Math.min(a.high, 45)).slice(0, TRIED);
  for (let i = 0, good = 0; i < wide.length && good < GOOD; i++) { const site = siteOf(field, wide[i]); if (site) { good++; offer('falls', site.score, site.high, site.dir); } yield; }
  // a summit is walked up to, from wherever on the mountain the lattice met it
  for (const kind of ['peak', 'basin']) for (const p of best.get(kind) ?? []) {
    const way = kind === 'peak' ? 1 : -1; let h = field.height(p.dir, field.R / 200) * way;
    for (let step = 6000; step > 40; step *= 0.62) for (let i = 0; i < 8; i++) {
      const at = about(p.dir, step, i * Math.PI / 4, field.R, _q), up = field.height(at, field.R / Math.max(120, step * 0.6)) * way;
      if (up > h) { h = up; p.dir = { ...at }; }
    }
    if (kind === 'peak') p.figure = field.hasLiquid ? field.height(p.dir, field.R / 60) : rise(field, p.dir, field.height(p.dir, field.R / 60), 9000, field.R / 60);
    else if (cloven(field, p.dir, -h, field.R / 200)) p.kind = 'canyon';
    yield;
  }
  const low = best.get('basin'); if (low) { best.set('canyon', low.filter((p) => p.kind === 'canyon')); best.set('basin', low.filter((p) => p.kind === 'basin')); }
  const chosen = [], taken = keep.map(([x, y, z]) => ({ x, y, z }));
  // (the one great volcano of a world is told of beside them, and where a climb of it ends: on its rim)
  const hill = live ? field.landform.hill : null, rim = hill && [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ ...about(hill, 1.05 * hill.w[2], i * Math.PI / 4, field.R, _q) })).sort((p, q) => field.height(q, field.R / 30) - field.height(p, field.R / 30))[0];
  for (let round = 0; round < 3 && chosen.length < most; round++) for (const kind of KINDS) {
    if (chosen.length >= most) break;
    const pick = (best.get(kind) ?? []).find((p) => !p.used && taken.every((t) => apart(t, p.dir) > 0.16) && !(hill && apart(hill, p.dir) < 0.012));
    if (pick) { pick.used = true; taken.push(pick.dir); chosen.push({ kind, figure: pick.figure, dir: [pick.dir.x, pick.dir.y, pick.dir.z] }); }
  }
  for (const pick of best.get('slope') ?? []) if (chosen.filter(({ kind }) => kind === 'slope').length < RUNS && taken.every((t) => apart(t, pick.dir) > 0.02)) {
    taken.push(pick.dir); chosen.push({ kind: 'slope', figure: pick.figure, dir: [pick.dir.x, pick.dir.y, pick.dir.z] });
  }
  if (rim && !keep.some(([x, y, z]) => apart({ x, y, z }, rim) < 0.006)) chosen.push({ kind: 'peak', figure: field.height(rim, field.R / 30), dir: [rim.x, rim.y, rim.z] });
  return chosen;
}

/** Whether a slope or a valley here is in flower: the rule of hill_lupin, without its patches. */
export const inFlower = (country) => smoothstep(0.5, 0.56, country);
