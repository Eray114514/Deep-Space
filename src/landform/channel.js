// A river in its valley: the course it winds along, the pools and riffles on
// the way, and the bed and banks across it. Everything is in metres, in the
// frame of one straight piece of the valley: `s` runs along it with the
// current, `y` to the left. channel-wgsl.js is the same on the GPU.
const TAU = Math.PI * 2;
const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// A river does not fall evenly, but in riffles from pool to pool: far apart
// where it hardly falls, close together where it falls fast. There it is
// narrower too, and keeps straight on: TORRENT is from which fall to which.
export const TORRENT = [0.012, 0.05];
// Water that carries soil: how much of red, green and blue is lost to a metre
// of it, and its own colour where one sees no further. So it is by the sea, and
// palest where a river runs out into it with all it has gathered, and thicker by
// so much there than further up.
export const SILTY = { thick: 1.6, dims: [0.80, 0.74, 1.10], shows: [0.054, 0.052, 0.027], mouth: [0.134, 0.132, 0.068] };
// From riffle to riffle, in half widths, slow and fast, and metres on top. A
// bend has a riffle at either end of it and its pool in the middle.
export const RIFFLE = [11, 5.5, 8];
// How far bends reach to the side, as a share of their length, slow and fast;
// how much of the valley floor they may take; how far the loops hang over.
export const LOOP = [0.27, 0.07, 0.52, 0.8];
// No two bends are alike: their length and reach change over so many of them.
export const VARIED = [1.6, 4.3, 0.42, 2.7];
// Deepest point of the bed, from the half width; pools and riffles of that
export const DEEP = [0.29, 0.7], POOLS = [0.5, 1.5];
// Height of the banks above the water, from the half width
export const BANKS = [0.35, 0.33];
// How steeply they rise: along a straight, on the outside of a bend, and on
// the inside, where the river lays down a bar as wide as so many half widths,
// but takes no more than so many metres to rise by one.
export const SLOPES = [0.34, 1.15, 2.3, 40];
// Along a torrent it takes so many metres to rise by one
export const MARGIN = 10;
// The water's edge wanders: over these lengths, by this share of them, but no
// more than this share of the half width and so many metres.
export const EDGES = [420, 150, 55, 20, 8], EDGE = [0.07, 0.17, 0.2];
// The noise that moves a whole river about on the floor of its valley
export const DRIFT = [[7000, 0.32, 0.20], [2400, 0.32, 0.20], [760, 0.16, 0.20]];

// Where two arms of it, or two rivers, are about as near, the ground between goes
// over from the one into the other across so many metres.
export const MERGE = 12;

// Here and there the water stands on the floor of a valley, where its rivers
// meet: a lake. `floor` is how much of the floor it takes to either side, `long`
// how many times as far it reaches up and down the valley, `most` metres at
// the most, and no further than its river falls by `drop`. `share` of the places
// have one, none where its river lies lower than `above` or it would itself stand
// lower than `least`. A slope that stands CLIFF over the
// water is its shore.
export const LAKES = { floor: 0.95, long: 1.9, most: 680, drop: 0.9, share: 0.3, above: 9, least: 4 }, CLIFF = 7.5;
// Half the width of the one at a node of the map: its valley's floor is `w` wide to
// either side, its river leaves it falling so steeply; `h` is a random number.
export function pond(w, steep, bed, h) {
  if (!(bed > LAKES.above) || (h & 1023) > LAKES.share * 1023) return 0;
  const a = Math.min(LAKES.floor * w, LAKES.drop / (steep + 1e-5), LAKES.most) * (0.55 + 0.45 * (h >>> 10 & 1023) / 1023);
  return a > 36 ? a : 0;
}

// Low, flat and rainy country has regions that never drain, over so many metres
// (`over`): there the floor of every valley is a marsh, up to `most` metres to either
// side of its river and level with it. `wet` is from where to where the noise of those
// lengths and the moisture add up to one; it lies `above` the sea and `below` so many
// metres, where rivers fall no more than `steep`. How wide it is changes by `varies`,
// as DRIFT has it. Lakes are few there: only `lakes` of them. Its water stands `least`
// over the sea, and where all the country lies lower than that by `gives` metres the
// sea has it. RIM metres from its edge there is nothing left of it.
export const MARSH = { over: [260000, 71000], most: 2300, wet: [0.42, 0.72], above: [2.5, 6], below: [70, 140], steep: [0.0010, 0.0026], varies: [0.30, 0.26], lakes: 0.2, least: 0.45, gives: [0.5, 4] }, RIM = 300;
const whole = (marsh) => smooth(0, 2 * RIM, marsh);
// Half as wide as this is the floor of the valley then, whatever the banks do to it
export const floorOf = (w, marsh) => Math.max(w, 1.25 * marsh + 1.33 * RIM * whole(marsh));
// How far inside of it a place is, so many metres from its middle; `vary` is how much
// wider or narrower it is there
export const inside = (marsh, vary, off) => marsh * clamp(vary, 0.45, 1.25) - RIM * (1 - whole(marsh)) - off;
// The water of a marsh stands in flat pools, one a STEP higher than the next, with a
// low dam between that winds as noise of those lengths has it: over the last share of
// a step it goes over into the next, and the dam is as high as that.
export const STEPS = { step: 0.8, over: 0.92, dam: 0.62, from: 0.83, to: 0.05, winds: [[330, 0.24], [95, 0.12]] };
// How high its ground stands over the water: waves of so many metres, so high. Then
// leads that the water has kept open, which are where such a wave goes through zero:
// so wide, as a share of its length, and so deep. A top is flat and so is the floor
// of a pool: past `soft` metres each comes to an end, at `high` and at `deep`.
export const HUMMOCKS = { over: -0.02, waves: [[840, 0.46], [310, 0.44], [112, 0.32], [41, 0.24], [15, 0.15], [5.5, 0.09]], leads: [[1250, 0.030, 1.15], [430, 0.042, 0.75]], soft: [0.45, 0.42], high: 0.55, deep: 0.95 };
export const bankHeight = (half) => BANKS[0] + BANKS[1] * Math.sqrt(half);
export const depthOf = (half) => DEEP[0] * Math.pow(half, DEEP[1]);

// The bends of one piece. `half` is half the water's width, `room` half that
// of the ground it may wander over, `k0` and `k1` how far the river's own
// direction is off the piece's at its two ends, `seed` from 0 to 1.
export function windings(C, len, half, room, wild, k0, k1, seed) {
  const lam = 2 * (half * mix(RIFFLE[0], RIFFLE[1], wild) + RIFFLE[2]), belt = Math.max(1, LOOP[2] * room);
  const amp = Math.min(mix(LOOP[0], LOOP[1], wild) * lam, belt) * smooth(0.5, 1.2, len / lam) * (0.7 + 0.3 * Math.cos(TAU * seed));
  C.len = C.end = len; C.lam = lam; C.k = TAU / lam; C.amp = amp; C.back = LOOP[3] * smooth(0.08, 0.22, amp / lam) * lam / (2 * TAU); C.taper = Math.min(0.5 * len, 0.8 * lam);
  C.k0 = k0; C.k1 = k1;
  C.merge = Math.min(MERGE, 1 + 2 * half); C.p1 = TAU * seed; C.p2 = TAU * 7 * seed; C.p3 = TAU * 13 * seed;
  return C;
}

// Where the middle of the river is once it has come `s` along the piece, and
// which way it runs there.
export function course(C, s, o) {
  const a = C.k * s, u = a / VARIED[1] + C.p2, v = a / VARIED[3] + C.p3, phase = a + C.p1 + VARIED[0] * Math.sin(u), rate = C.k * (1 + VARIED[0] / VARIED[1] * Math.cos(u));
  const left = C.len - s, a0 = clamp(s / C.taper), a1 = clamp(left / C.taper), w0 = a0 * a0 * (3 - 2 * a0), w1 = a1 * a1 * (3 - 2 * a1), w = w0 * w1, dw = 6 * (a0 * (1 - a0) * w1 - a1 * (1 - a1) * w0) / C.taper;
  const env = 1 - VARIED[2] + VARIED[2] * Math.sin(v), amp = C.amp * w * env, damp = C.amp * (dw * env + w * VARIED[2] * Math.cos(v) * C.k / VARIED[3]);
  const sn = Math.sin(phase), cs = Math.cos(phase), sn2 = 2 * sn * cs, cs2 = cs * cs - sn * sn, back = C.back * w;
  // the way the valley itself bends (`bow` in landform.js), and past its end straight on
  const t = s / C.len, e = Math.max(0, 1 - t), g = Math.min(1, t), on = t < 1 ? 1 : 0;
  o.x = s - back * sn2; o.y = C.k0 * s * e * e - C.k1 * left * g * g + amp * sn;
  o.dx = 1 - C.back * dw * sn2 - 2 * back * rate * cs2; o.dy = C.k0 * e * (1 - 3 * g) - C.k1 * g * (3 * e - 1) + damp * sn + amp * rate * cs;
  o.ddx = 4 * back * rate * rate * sn2; o.ddy = on * (C.k0 * (6 * g - 4) + C.k1 * (6 * g - 2)) / C.len - amp * rate * rate * sn;
  o.s = s; o.w = w; o.phase = phase; o.rate = rate; o.sn = sn;
  return o;
}

// How far along its course the river comes nearest to (x, y). It runs as far
// as `C.end`: past the end of its piece, straight on. Between two arms of a
// bend that are about as near, `C.next` is the place on the other one, and
// `C.more` goes from 0 to 1 as that counts for less; else `C.next` is below zero.
const _try = {}, _ways = [0, 0, 0], _places = [0, 0, 0], _left = [0, 0, 0];
export function nearest(C, x, y) {
  let own = 0; const starts = C.amp > 0.1 * C.lam && Math.abs(y) < C.amp + 40 ? 3 : 1; C.next = -1;
  for (let k = 0; k < starts; k++) {
    let s = clamp(x + (k === 1 ? 0.22 : k === 2 ? -0.22 : 0) * C.lam, 0, C.end), best = 1e18;
    for (let i = 0; i < 4; i++) {
      course(C, s, _try); const { dx, dy } = _try, ex = x - _try.x, ey = y - _try.y, d = ex * ex + ey * ey, v = dx * dx + dy * dy + 1e-3; if (d < best) { best = d; _places[k] = s; }
      // (a step along it is the shorter the further off on the outside of a bend one is)
      const bent = clamp(1 - (dx * _try.ddy - dy * _try.ddx) * (dx * ey - dy * ex) / (v * v), 0.7, 3), most = 0.12 * C.lam, was = s; s = clamp(s + clamp((ex * dx + ey * dy) / (v * bent), -most, most), 0, C.end); _left[k] = Math.abs(s - was); if (_left[k] < 0.004) break;
    }
    _ways[k] = Math.sqrt(best); if (_ways[k] < _ways[own]) own = k;
  }
  C.more = 1; for (let k = 0; k < starts; k++) { const more = (_ways[k] - _ways[own]) / C.merge + 50 * _left[k] / C.lam; if (more < C.more && Math.abs(_places[k] - _places[own]) > 0.01 * C.lam) { C.more = more; C.next = _places[k]; } }
  return _places[own];
}

// The river there, as `course` tells it, and how it lies to (x, y): how far off,
// below zero to the right, and in `o.side` from 1 to -1 on which side: past
// the ends the one goes over into the other.
export function facing(C, s, x, y, o) {
  course(C, s, o); const l = 1 / Math.sqrt(o.dx * o.dx + o.dy * o.dy + 1e-12), tx = o.dx * l, ty = o.dy * l;
  o.tx = tx; o.ty = ty; const far = Math.sqrt((x - o.x) ** 2 + (y - o.y) ** 2), left = tx * (y - o.y) - ty * (x - o.x); o.off = left < 0 ? -far : far; o.side = clamp(1.1 * left / (far + 1e-6), -1, 1); o.turn = (tx * o.ddy - ty * o.ddx) * l * l;
  // near the middle of a tight bend every place on it is about as near: there it
  // counts how far along the piece one is, not which of them it happens to be
  const sure = smooth(0.05, 0.6, 1 - o.turn * o.off);
  if (sure < 1) { course(C, mix(clamp(x, 0, C.end), s, sure), _try); o.s = _try.s; o.w = _try.w; o.phase = _try.phase; o.rate = _try.rate; o.sn = _try.sn; }
  return o;
}

// How far the water has come down on the way, as a share of the piece's whole
// fall: little by little in the pools, most of it over the riffles between.
// `steps` is how much of that shows. Leaves how many times steeper than on
// average it is there in `o.fast`.
export function descent(C, o, wild, steps) {
  const x = o.phase / Math.PI + 0.5, i = Math.floor(x), f = x - i, r = mix(0.21, 0.14, wild), t = clamp((f - 0.5 + r) / (2 * r)), own = 0.76 * steps * o.w;
  o.fast = Math.max(0.05, 1 + own * ((t > 0 && t < 1 ? 3 * t * (1 - t) / r : 0) - 1) * o.rate / C.k);
  return clamp((o.s + own * (t * t * (3 - 2 * t) - f) * 0.5 * C.lam) / C.len);
}

// How white the water is there, 0 to 1. It breaks as it comes over the brink of
// a riffle, first along its sides and last in the middle, where a smooth
// tongue reaches down into it, and as often as not on one side sooner than on
// the other. Below, the foam drifts out into the pool and is
// the sooner gone the less the water has fallen. `slope` is how steeply the
// piece falls, `v` how far to the left the place is, in half widths, and `stir`
// how far along the river all of that is moved, in metres: less from one place
// to the next than they are apart, or the brink would lie in folds. No two
// riffles are equally rough.
// Where all of the valley is steep the river goes down it as down a stair: over a
// step every so many half widths, with a dark pool behind each.
export const BREAKS = [0.022, 0.09], DROPS = [0.08, 0.5], CASCADE = [0.05, 0.16], STAIR = 5;
export function whitewater(C, o, wild, steps, slope, half, v, stir) {
  const lead = stir - half * ((0.7 + 0.5 * Math.sin(0.61 * o.phase + C.p2)) * (1 - v * v) - 0.8 * v * Math.sin(0.43 * o.phase + 1.9 * C.p2));
  const own = 0.76 * steps * o.w, r = mix(0.21, 0.14, wild), apart = Math.PI / o.rate, x = (o.phase + o.rate * lead) / Math.PI + 0.8 * r, i = Math.floor(x), since = x - i, drop = own * slope * apart * (0.62 + 0.38 * Math.sin(2.4 * i + C.p2)), steepest = slope * (1 + own * (0.75 / r - 1) * o.rate / C.k);
  const past = Math.max(0, since - r * (1.2 + 0.6 * Math.sin(3.7 * i + 2.3 * C.p2))) * apart / (4 + 1.8 * half * Math.min(drop, 1.6));
  const gap = STAIR * half + 3, q = (o.s + lead) / gap + 0.35 * Math.sin(o.s / (2.7 * gap) + C.p2), j = Math.floor(q), g = q - j;
  const stair = smooth(0, 0.16, g) * Math.exp(-(4.4 + 1.8 * Math.sin(3.3 * j + 2.9 * C.p2)) * Math.max(0, g - 0.16)) * (0.52 + 0.48 * Math.sin(5.1 * j + 1.7 * C.p2));
  return Math.max(smooth(BREAKS[0], BREAKS[1], steepest) * smooth(DROPS[0], DROPS[1], drop) * smooth(0, 0.8 * r, since) * Math.exp(-1.5 * past), stair * smooth(CASCADE[0], CASCADE[1], slope * (1 - own)));
}

// So many metres over the water a river's floods keep the ground bare, the more
// the further from it: that is a beach of stones on the inside of a bend, and
// under a steep bank not a step.
export const FLOOD = [0.30, 0.018, 45];
// A brook in a torrent's hollow has not the water to sweep one: beside it the
// ground counts as so many times higher over the water than it is, less so the
// wider the brook is to either side, and not at all from the second of these on.
export const UNSWEPT = [1.5, 0.6, 2.5];
export const floodLine = (river) => FLOOD[0] + FLOOD[1] * Math.min(Math.max(river, 0), FLOOD[2]);

// Height of the bed or the bank over the water, `off` metres from the middle of
// a river `half` as wide to either side, on its left where `side` is 1 and on
// its right where it is -1. `bend` is above zero
// where it turns left, `pool` from riffle to pool, `bar` how much room there is
// for bars, `edge` how far out the water's edge has wandered. A `wild` one
// has swept itself a margin of boulders.
export function profile(off, side, half, bend, pool, bar, edge, wild) {
  const e = Math.abs(off) - half - edge, inner = bend * side;
  if (e < 0) { const v = Math.min(1, -e / (half + edge)); return -depthOf(half) * mix(POOLS[0], POOLS[1], pool) * v * (2 - v) * Math.max(0.07, 1 - 0.93 * inner * (1 - v)); }
  // widths, not slopes, go over into each other; past the top of the bank the
  // land is its own again
  const high = bankHeight(half), rise = mix(1 / SLOPES[0], MARGIN, wild), wide = inner > 0 ? mix(rise, Math.min(SLOPES[3], SLOPES[2] * half * bar / high) + rise, inner) : mix(rise, 1 / SLOPES[1], -inner), rel = e / wide;
  return rel + Math.max(0, rel - 1.2 * high) * Math.max(0, 0.8 * wide - 1);
}
