// Waterfalls. Where a river of the map comes down steeply enough, one of its
// pieces has a step in it: up to there it runs on the floor of its valley, there
// it goes over a wall of rock, and from there on down in a gorge which it has cut
// back this far, the shallower the further down, until at the end of the piece it
// is on the valley's floor again. All of that is one number at any place, by how
// much the ground with its river lies lower, so that nothing else has to know of
// it. In metres, in the frame of one piece (channel.js); falls-wgsl.js is the same
// on the GPU.
import { hash3 } from './lattice.js';

const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// Which pieces have one: rivers no wider than this to either side (as `lay` has
// it), that come down by so much in all and so steeply that they keep straight on,
// and end so high over the sea; and how many of those. It lies so far along its piece, is so many metres high, and takes
// no more than this share of what the river has left to fall.
export const STEP = { wide: 27, falls: 26, steep: 0.034, over: 95, share: 0.45, at: [0.10, 0.42], high: [13, 62], least: 12, takes: 0.84 };
// How far the wall is from the middle of the river, to either side: at the fall so
// many metres, so much for the river's half width and for the height; and how many
// times as far down the gorge, which it is after so many metres
export const GORGE = { wide: [9, 1.15, 0.52], opens: 1.75, after: 190, most: 104 };
// Rise over run of the wall: behind the water, beside it, and far down the gorge
export const WALLS = [5.2, 3.6, 1.15], WORN = [70, 520];
// Beds of hard rock stand out from it as ledges, one every so many metres; and at
// the foot of the wall lies what has come down from it, so much of the height
export const LEDGES = 10.5, RUBBLE = 0.2;
// The pool below: from the height and from the half width, and how much longer than wide
export const POOL = [0.17, 1.5, 1.9];
// The foot of the fall is white, and the foam drifts so many pool widths down the river
export const FOAM = 3.4;
// Before it goes over the brink a river quickens: from so many metres and so many half widths above it, later in the
// middle, where a smooth tongue reaches down into the white. It is so much shallower there, falls so many metres in
// one and is as white as that.
export const RUSH = { from: [14, 2.1], thin: 0.62, fall: 0.14, white: 0.80 };
// Metres of bare rock before the brink, and of what has come down before the foot of the wall
export const RIM = 2.5, SHELF = 3;
export const FALL_SALT = 977;

// The fall of one piece into `F`: how far along, how high, and three numbers of its
// own; `F.high` is zero where there is none. `end` is how far along the piece the
// river goes, `drop` by how much the whole piece falls, `bed` how high it begins.
export function fallOf(F, id, salt, len, end, drop, half, bed, quiet) {
  F.high = 0; if (quiet || half > STEP.wide || half < 2 || drop * end / len < STEP.falls || drop < STEP.steep * len || bed - drop < STEP.over) return F;
  const h = hash3(id, FALL_SALT, salt), g = hash3(id, FALL_SALT + 1, salt); if ((h & 1023) > STEP.share * 1023) return F;
  const at = end * mix(STEP.at[0], STEP.at[1], (h >>> 10 & 1023) / 1023), u = (h >>> 20 & 1023) / 1023, high = Math.min(mix(STEP.high[0], STEP.high[1], u * (0.4 + 0.6 * u)), STEP.takes * drop * (end - at) / len);
  if (high < STEP.least) return F;
  F.at = at; F.end = end; F.high = high; F.a = (g & 1023) / 1023; F.b = (g >>> 10 & 1023) / 1023; F.c = (g >>> 20 & 1023) / 1023;
  return F;
}

// Half the width of the gorge at its head, of the pool, and how far out from the
// brink the wall comes to its foot under the water
export const gorgeOf = (F, half) => Math.min(GORGE.wide[0] + GORGE.wide[1] * half + GORGE.wide[2] * F.high, GORGE.most / GORGE.opens);
export const poolOf = (F, half) => Math.min(POOL[0] * F.high + POOL[1] * half, gorgeOf(F, half) - 5);
export const footOf = (F) => F.high / WALLS[0];

// Around the fall: `down` metres below the brink and `off` from the middle of the
// river; `left` is how much of the way from there to the end of the piece is still
// to come, `half` half the water's width, `e2`, `e3` and `e4` noise over 55, 20 and 8
// metres. Leaves by how much the ground lies lower in `o.cut`, how much of it is a bare
// wall in `o.bare`, how far out from the foot of the wall the place is in `o.out` (on
// the wall below zero, and past the brink no more than that), how far over the river's own
// level it counts as in `o.lift`, half the width of the
// water with the pool in `o.half`, how white it is in `o.white` and how far it has quickened in `o.rush`.
export function gorge(F, down, off, left, half, e2, e3, e4, o) {
  const far = Math.abs(off), W = gorgeOf(F, half), ahead = Math.max(down, 0), wide = W * mix(GORGE.opens, 1, Math.exp(-ahead / GORGE.after)), worn = smooth(WORN[0], WORN[1], ahead);
  const from = down - footOf(F), basin = poolOf(F, half), long = POOL[2] * basin, t0 = clamp(from / long), water = from > -4 && from < long ? Math.max(half, basin * Math.sqrt(1 - t0 * t0)) : half, aside = smooth(0.8 * half, half + 9, far);
  o.cut = o.bare = o.lift = 0; o.out = 99; o.half = half; o.white = o.rush = 0; if (left <= 0) return o;
  const v = clamp(off / half, -1, 1), before = RUSH.from[0] + RUSH.from[1] * half;
  if (down > -before - 20 && down < 8) { const near = down + 0.42 * half * (v * v - 0.6) + 6 * e3 + 3 * e4; o.rush = smooth(-before, 0, near) * (1 - smooth(3, 8, down)); o.white = RUSH.white * smooth(-0.72 * before, 1, near) * (1 - smooth(3, 8, down)); }
  // the brink lies in a bow, furthest back where the water has worn it most
  const head = down - (0.16 + 0.2 * F.a) * W * (off / W) ** 2, side = wide - far, q = 0.4 * W, k = clamp(0.5 + 0.5 * (side - head) / q);
  const d = mix(side, head, k) - q * k * (1 - k) + (7 * e2 + 5 * e3 + 2.2 * e4) * (0.16 + 0.84 * aside); if (d <= -RIM) return o;
  // bare from a little before the brink, where nothing holds soil
  o.bare = smooth(-RIM, -0.6, d) * (1 - 0.6 * worn); if (d <= 0) return o;
  const high = F.high * left, run = Math.max(high / mix(mix(WALLS[0], WALLS[1], aside), WALLS[2], worn), 2.5), t = clamp(d / run), beds = Math.max(1, Math.round(high / LEDGES)), a = Math.PI * 2 * beds, p = 6.2832 * F.b;
  const stepped = t - 0.82 * aside / a * (Math.sin(a * t + p) - Math.sin(p)), dry = far - water, heap = RUBBLE * (0.6 + 0.8 * F.c) * smooth(1, 16, dry);
  o.cut = high * (stepped * (1 - heap) + heap * smooth(0, 1, (d - 0.7 * run) / (1.7 * heap * high + 1)));
  o.bare *= 1 - smooth(1, 1.25, d / run);
  // The water lies at the foot of the wall and not on it (under the fall it begins a little
  // behind where that comes down). Beside the fall its edge keeps
  // SHELF metres off, and is told as steadily as the wall itself, or it would climb it in teeth
  const out = d - run + 1.2 - (1.2 + SHELF) * aside; o.lift = Math.max(0, 0.3 * Math.min(d - 0.4, -out)); o.out = d < 0.4 ? 99 : out; o.half = Math.max(half, Math.min(water, far + 2.4 * out));
  const x = (from - 0.12 * basin) / (0.55 * basin), y = off / (half + 0.35 * basin);
  o.white = Math.max(o.white, 1 - smooth(0.7, 1.5, Math.sqrt(x * x + y * y)), 0.80 * (1 - smooth(0, FOAM * basin, from)) * smooth(-2, 4, from));
  return o;
}
