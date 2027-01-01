// A waterfall worth the way: one whose water is there to be seen, and the place to see it from.
// The map of the rivers only says where a fall could be (landform/fall-places.js). Whether the river
// runs there, whether the step is left in the ground and whether it all lies under snow is asked of
// the ground itself, here, by everybody who is going to call a place a waterfall or fly to one.
// Nothing of it is written down: a mark made on older ground is found out the next time it is used.
import { fallsOfNode, nodesAbout } from '../landform/fall-places.js';
import { fallShape } from '../waterfalls/shape.js';

// Least height and width of the water, metres, and how much of the step has to be left; the most snow about it;
// metres from a mark within which a fall is the one that was meant; how far off another is looked for, and from how far one is come upon
export const FALLS = { high: 18, wide: 6, whole: .7, snow: .12, same: 1500, other: 60000, met: 3200 };
// Where the ship hangs for it: how far from its foot, how far round from straight before it, how high over the
// ground; how steep the ground may be under her, and how far she keeps from the river and the walls
const VIEW = { far: [135, 160, 185, 205, 220, 240, 265, 300, 345, 400], round: [0, -14, 14, -28, 28, -42, 42, -56, 56], high: [62, 76, 90, 110, 140, 180, 230], level: .2, bank: 16, clear: 34 };
const FEW = 9, FINE = .13;             // how many are looked at where another is wanted, and how good a one will do at once
const FITS = .21, STEP = 18, EYE = 1.7; // how large it is best seen, height over distance; metres between two looks along a line; of the eye
// Trees: how much cover has to be looked over, and how much is a wood to come down in; metres they are high, and up where she hangs over them; nearer the foot than this the spray and the banks have it, metres
const TREES = { cover: .1, dense: .22, high: 34, over: 76, foot: 40 };

const _d = { x: 0, y: 0, z: 0 }, known = new WeakMap();
const V = (x, y, z) => ({ x, y, z }), away = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** Whether a world has any: rivers, and water in them. */
export const hasFalls = (field) => !!field?.landform && field.liquid === 'water' && !(field.atmoDensity <= .02);

// Places about one fall, in metres: x to the left as one looks down the river, z down the river.
function frameOf(field, fall) {
  const [ux, uy, uz] = fall.dir, [wx, wy, wz] = fall.way, lx = uy * wz - uz * wy, ly = uz * wx - ux * wz, lz = ux * wy - uy * wx, { R } = field;
  const base = field.height(V(ux, uy, uz), field.fullMaxFreq), r = R + base;
  const at = (x, z, out = _d) => { const X = ux * r + lx * x + wx * z, Y = uy * r + ly * x + wy * z, Z = uz * r + lz * x + wz * z, k = 1 / Math.hypot(X, Y, Z); out.x = X * k; out.y = Y * k; out.z = Z * k; return out; };
  return { base, r, at, point: (x, y, z) => V(ux * (r + y) + lx * x + wx * z, uy * (r + y) + ly * x + wy * z, uz * (r + y) + lz * x + wz * z) };
}

const wooded = (field, d, h, cover = TREES.cover) => field.woodlandCover(d, field.landT(h), field.landMoisture(d, field.fullMaxFreq), field.fullMaxFreq) > cover;
const white = (field, d) => field.snowWeightAt(d, field.height(d, field.fullMaxFreq));

// Snow on the brink or round it: then the river is ice, or cannot be told from the slopes
function snowed(field, { at }) {
  if (white(field, at(0, 0)) > FALLS.snow) return true; let n = 0;
  for (const [x, z] of [[90, 0], [-90, 0], [0, 120], [0, -120], [170, 260], [-170, 260]]) if (white(field, at(x, z)) > .3) n++;
  return n > 1;
}

// The water itself, as it is drawn (waterfalls/shape.js); null where none is
function* waterOf(field, fall, { base, at }) {
  const S = yield* fallShape(fall, (x, z, o) => { const g = field.groundAt(at(x, z), field.fullMaxFreq); o.h = g.h - base; o.river = g.river; }); return S && S.high >= FALLS.whole * fall.high ? S : null;
}

const keep = (field) => { let kept = known.get(field.landform); if (!kept) known.set(field.landform, kept = { water: new Map(), sites: new Map() }); return kept; };
const put = (map, id, value) => { if (map.size > 600) map.clear(); map.set(id, value); return value; };

/** Whether there is water coming down at a fall of the map, however small. In steps, for whoever has little time. */
export function* flowing(field, fall) {
  if (!hasFalls(field)) return false; const { water } = keep(field); if (water.has(fall.id)) return !!water.get(fall.id);
  const frame = frameOf(field, fall); return !!put(water, fall.id, snowed(field, frame) ? null : yield* waterOf(field, fall, frame));
}
export function flows(field, fall) { const work = flowing(field, fall); let step; do step = work.next(); while (!step.done); return step.value; }

/**
 * Where to look at it from: over ground the ship can be set down on, with the water in plain view.
 * Along each line out from its foot the ground is read once, and every place on that line judged by it.
 */
function viewOf(field, S, frame) {
  const { at, base } = frame, { high, middle, foot, level, pool } = S, full = field.fullMaxFreq, last = VIEW.far.at(-1), count = Math.ceil(last / STEP) + 2; let best = null;
  // (the top of the water and the middle of it have to be seen over the trees, whatever else is)
  const spots = [.1, .5, .8].map((share) => level + pool * share), line = new Float32Array(count), bare = new Float32Array(count);
  for (const round of VIEW.round) {
    const a = round * Math.PI / 180, sx = Math.sin(a), sz = Math.cos(a);
    for (let i = 0; i < count; i++) {
      const d = at(middle + sx * i * STEP, foot + sz * i * STEP), h = field.height(d, full); bare[i] = h - base;
      line[i] = bare[i] + (i * STEP > TREES.foot && wooded(field, d, h) ? TREES.high : 0);
    }
    const clear = (far, y, to, over) => { for (let i = 1; i * STEP < far - 12; i++) if (over[i] > to + (y - to) * (i * STEP / far) - 1.5) return false; return true; };
    for (const far of VIEW.far) {
      const x = middle + sx * far, z = foot + sz * far, seat = seatAt(field, frame, x, z); if (!seat) continue;
      for (const up of VIEW.high) {
        if (seat.wood && up < TREES.over) continue;
        const y = seat.h + up; if (!clear(far, y, spots[1], line) || !clear(far, y, spots[0], line)) continue; const whole = clear(far, y, spots[2], line);
        const mid = level + .5 * pool, steep = Math.atan2(y - mid, far), long = Math.hypot(far, y - mid); if (steep > .62 || steep < -.25) continue;
        const walked = spots.some((to) => clear(far, seat.h + EYE, to, bare));
        const size = high / long, fits = size < FITS ? size : FITS - .8 * (size - FITS);
        const score = fits * Math.cos(a * .8) * (whole ? 1 : .8) * (1 - .5 * Math.max(0, steep)) * (walked ? 1 : .75) * (1 - 1.1 * seat.tilt) * (seat.wood ? .6 : 1);
        if (!best || score > best.score) best = { score, x, z, h: seat.h, up, far: long, walked, wood: seat.wood };
      }
    }
  }
  return best;
}

// Ground to set her down on: level, dry, and nothing standing over it that a wing could touch
function seatAt(field, { at, base }, x, z) {
  const full = field.fullMaxFreq, g = field.groundAt(at(x, z), full), h = g.h; if (g.river < VIEW.bank || g.marsh > .3 || field.hasLiquid && h < field.seaLevel + 3) return null;
  let tilt = 0; for (const [a, b] of [[11, 0], [0, 11], [8, 8], [8, -8]]) tilt = Math.max(tilt, Math.abs(field.height(at(x + a, z + b), full) - field.height(at(x - a, z - b), full)) / (2 * Math.hypot(a, b)));
  if (tilt > VIEW.level) return null;
  for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3, d = at(x + Math.cos(a) * VIEW.clear, z + Math.sin(a) * VIEW.clear); if (field.height(d, full) - h > 16) return null; }
  return { h: h - base, tilt, wood: wooded(field, at(x, z), h, TREES.dense) };
}

/**
 * What there is at a fall of the map, or null where it is not one to send anybody to:
 * { id, dir, high, wide, water, stand, over, score }. dir: the middle of its brink; water: the middle of what is seen of it, metres
 * in the world's own frame; stand: the direction of the place to see it from, over: how high over R a ship is to hang there.
 */
export function siteOf(field, fall) {
  if (!hasFalls(field) || fall.high < FALLS.high) return null;
  const { water, sites } = keep(field); if (sites.has(fall.id)) return sites.get(fall.id); if (!flows(field, fall)) return put(sites, fall.id, null);
  const S = water.get(fall.id), frame = frameOf(field, fall), view = S.high >= FALLS.high && S.wide >= FALLS.wide ? viewOf(field, S, frame) : null; if (!view) return put(sites, fall.id, null);
  const { at, base, point } = frame;
  return put(sites, fall.id, { id: fall.id, dir: { ...at(S.middle, 0) }, high: S.high, wide: S.wide, water: point(S.middle, S.level + .5 * S.pool, .6 * S.foot), stand: { ...at(view.x, view.z) }, over: base + view.h + view.up,
    up: view.up, far: view.far, walked: view.walked, wood: view.wood, score: view.score * Math.min(1, .55 + S.wide / 60) * Math.min(1, .5 + S.high / 90) });
}

/** One that was worked out elsewhere, by a thread of the maps. */
export const remember = (field, site) => { if (site && hasFalls(field)) put(keep(field).sites, site.id, site); };

/** The falls worth going to about a direction, nearest first, no further off than so many metres. Worked out as they are asked for. */
export function* sitesAbout(field, dir, reach) {
  if (!hasFalls(field)) return; const { R, landform: L } = field, k = 1 / Math.hypot(dir.x, dir.y, dir.z), d = V(dir.x * k, dir.y * k, dir.z * k), cell = Math.PI / 2 * R / L.n, most = Math.ceil(reach / (.7 * cell)) + 1;
  let waiting = []; const asked = new Set();
  for (let cells = 1; ; cells = Math.min(most, cells * 2)) {
    for (const node of nodesAbout(L, d.x, d.y, d.z, cells)) if (!asked.has(node)) { asked.add(node); for (const fall of fallsOfNode(L, node)) { const far = R * away(d, V(...fall.dir)); if (far <= reach) waiting.push({ fall, far }); } }
    waiting.sort((a, b) => a.far - b.far); const sure = cells >= most ? Infinity : (cells - .5) * .7 * cell;
    while (waiting.length && waiting[0].far < sure) { const site = siteOf(field, waiting.shift().fall); if (site) yield site; }
    if (cells >= most) return;
  }
}

/** The one nearest a direction, no further off than so many metres; or null. */
export const fallAt = (field, dir, reach = FALLS.same) => sitesAbout(field, dir, reach).next().value ?? null;

/** One in the country about a direction, where there is none at it: of the nearest few the one most worth the way; or null. */
export function fallAbout(field, dir) {
  let best = null, most = 0, n = 0;
  for (const site of sitesAbout(field, dir, FALLS.other)) {
    const worth = site.score * (1 - .7 * field.R * away(site.dir, dir) / FALLS.other); if (worth > most) { most = worth; best = site; } if (++n >= FEW || most > FINE) break;
  }
  return best;
}

/**
 * Where to go for a mark that says there is a fall. It may be an old one, made on ground that has changed since, or before it was asked
 * whether the river runs: { site, moved } with the fall it means, or with the nearest true one; `others` are the directions of more
 * marks of the kind, for where there is none for a long way about. Null where the world has none to show.
 */
export function trueFall(field, dir, others = []) {
  let site = fallAt(field, dir); if (site) return { site, moved: false };
  site = fallAbout(field, dir); for (const other of others) site ||= fallAt(field, other); return site ? { site, moved: true } : null;
}
