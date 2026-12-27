// The same signed field is evaluated at fixed positions by the volume
// builder, distant ray marcher, shadow map and listener. Filtering removes
// unresolved frequencies, never changes the placement or age of a thermal.
import { wgslStructFromLayout, fullscreenVsWGSL } from '../common/depth-wgsl.js';
import { deckWeatherWGSL, makeFarDeckWGSL } from './far-deck-wgsl.js';
import { cloudFieldBindingsWGSL, cloudFieldTextures, cloudWeatherWGSL } from './cloud-field-wgsl.js';
import { reliefLookupWGSL, reliefTextures } from './cloud-relief-wgsl.js';

export const thermalLayout = [
  ['uForecastWindow', 'vec4f'],
  ['uParcelShift', 'vec3f'],
  ['uIsolated', 'f32'],
  ['uStudyAxis', 'vec3f'],
  ['uReference', 'f32'],
  ['uInspect', 'i32'],
];

// A forecast is shared by terrain, air, shadow and distant rays. Bake
// only meteorology and mesoscale organisation in the wind frame. No
// projected, view-specific coverage is used to decide where towers grow.
export const thermalForecastWGSL = /* wgsl */`
${cloudWeatherWGSL}

struct Column {
  bounds: vec4f, // condensation level, vertical stretch, moisture, coverage (past one: depth beyond a closed sky)
  drift: vec4f,  // horizontal warp, scale regime (past one: pavedShare())
  layers: vec4f, // low bank, ice supply, middle layer, height of lifting surface
  carried: vec3f, // metres that the winds have carried the air, in the frame of cloudRotate1()
  storm: f32,     // Storm.level
  stormy: f32,    // how far a storm has the air to itself, known only while the forecast is made
  core: vec4f,    // stormed()
  seat: vec4f,
}

// Under a strong lid the air turns over in shallow cells that touch, and all they carry up
// spreads there: a deck without a gap over hundreds of miles. It is a weather of its own and
// not many clouds side by side. How far a place has it, 0 to 1.
fn pavedShare(w: Column) -> f32 { return max(0.0, w.drift.w - 1.0); }
// What is left of all other cloud there.
fn pavedOver(paved: f32) -> f32 { return 1.0 - smoothstep(0.1, 0.7, paved); }
struct Paving {
  margin: f32, // how surely it closes the sky there, below nothing it is open
  rise: f32,   // metres from its base to its face
  hidden: f32, // variance of the margin that is too fine to be seen at this width
  full: f32,   // how deep it is there, against its deepest
  crest: f32,  // above nothing on the back of a heap, below in the clefts between them
  deep: f32,   // optical depth from top to bottom
  carve: f32,  // how much its face is broken into heaps: most of it is a smooth blanket
  far: vec4f,
  rows: vec4f,
}
fn paveNoise(q: vec3f, period: f32, width: f32) -> vec4f {
  return (textureSampleLevel(uDetailNoise, sDetailNoise, q / period, log2(max(1.0, width * 96.0 / period)))
    - vec4f(0.5, 0.496, 0.493, 0.494)) / vec4f(0.173, 0.196, 0.2, 0.199);
}
fn paveKept(period: f32, width: f32) -> vec4f {
  return 1.0 / (1.0 + pow(width * vec4f(5.0, 6.0, 12.0, 24.0) / (0.62 * period), vec4f(2.6)));
}
fn paveCells(at: vec3f, far: vec4f, width: f32) -> vec4f { return paveNoise(cloudRotate1(at) + 1500.0 * far.gba, 46000.0, width); }
fn paveHeaps(at: vec3f, cells: vec4f, width: f32) -> vec4f { return paveNoise(cloudRotate2(at) + 380.0 * cells.bga, 13400.0, width); }
fn paveRise(full: f32, carve: f32, far: vec4f, cells: vec4f, rows: vec4f, heaps: vec4f) -> f32 {
  let rise = full * (450.0 + dot(far, vec4f(50.0, 70.0, 24.0, 10.0)) + (0.3 + 0.7 * carve) * dot(cells, vec4f(20.0, 70.0, 36.0, 12.0))
    + dot(rows, vec4f(36.0, 44.0, 20.0, 0.0)) + carve * dot(heaps, vec4f(26.0, 130.0, 60.0, 24.0)));
  return max(40.0, rise - 0.3 * max(0.0, rise - 620.0));
}
// The same from the ground to orbit: heaps a mile across, side by side, on cells of some
// miles, in rows with the wind. Towards its border it thins, then its rows part, then they
// break up.
fn pavingAt(q: vec3f, paved: f32, width: f32) -> Paving {
  let at = normalize(q) * U.uShellBase;
  let far = paveNoise(cloudRotate2(at), 139000.0, width);
  let cells = paveCells(at, far, width);
  let rows = paveNoise(cloudRotate1((at + 4200.0 * far.brg) * vec3f(0.24, 1.0, 0.24)) + 700.0 * cells.gba, 33000.0, width);
  let heaps = paveHeaps(at, cells, width);
  var made: Paving;
  made.carve = mix(0.24, 1.0, smoothstep(-0.2, 1.4, 0.85 * far.r + 0.35 * rows.r));
  let torn = 1.0 + 1.1 * (1.0 - paved);
  made.margin = 3.3 * paved - 1.0 - 2.3 * (1.0 - smoothstep(0.0, 0.35, paved))
    + torn * (dot(far, vec4f(0.26, 0.5, 0.2, 0.08)) + dot(cells, vec4f(0.12, 0.2, 0.1, 0.03)) + dot(rows, vec4f(0.3, 0.32, 0.14, 0.0)) + made.carve * dot(heaps, vec4f(0.04, 0.2, 0.12, 0.05)));
  made.hidden = torn * torn * (dot(vec4f(0.015, 0.04, 0.01, 0.001), 1.0 - paveKept(46000.0, width)) + made.carve * made.carve * dot(vec4f(0.002, 0.04, 0.014, 0.003), 1.0 - paveKept(13400.0, width)));
  made.full = 0.2 + 0.8 * smoothstep(-0.4, 1.7, made.margin);
  made.rise = paveRise(made.full, made.carve, far, cells, rows, heaps);
  made.crest = made.carve * dot(heaps, vec4f(0.1, 0.6, 0.35, 0.2)) + 0.3 * cells.g;
  // It turns over in cells and rolls of ten miles and more: deep and white in their middles,
  // thin and grey where they meet.
  made.deep = exp(clamp(2.2 + dot(far, vec4f(0.36, 0.85, 0.24, 0.1)) + dot(rows, vec4f(0.3, 0.5, 0.18, 0.0)) + dot(cells, vec4f(0.18, 0.2, 0.12, 0.0)) + 0.5 * made.crest, 0.6, 4.2)) * (0.1 + 0.9 * made.full);
  made.far = far;
  made.rows = rows;
  return made;
}
// Metres to its face a few hundred metres from there.
fn pavingBeside(q: vec3f, made: Paving, width: f32) -> f32 {
  let at = normalize(q) * U.uShellBase;
  let cells = paveCells(at, made.far, width);
  return paveRise(made.full, made.carve, made.far, cells, made.rows, paveHeaps(at, cells, width));
}
const PAVED_TOP: f32 = 1250.0;
// Metres to the nearest gap, below nothing inside one.
// (it goes out in a veil some miles wide before it ends)
fn pavedSide(made: Paving) -> f32 { return select(340.0 * made.margin, 80.0 * made.margin + 300.0 * max(0.0, made.margin - 0.9), made.margin > 0.0); }

// Where moist air rises over a wide area its updrafts draw together into a few great
// storms, each with one deep core. The ice that it throws up spreads in a shield: close
// to the core and hard at the edge against the wind aloft, drawn out and thin down the
// wind. Between the storms the air sinks and clears.
// Share of the sky that is left to small clouds under the shields and between them.
const CLEARING: f32 = 0.27;
// Metres from where clouds begin to the shield of a storm.
const STORM_LEVEL: f32 = 8000.0;
const NO_STORM: vec4f = vec4f(0.0);
// There may be one in each cell of a lattice, and all about it follows from its cell. The
// forecast only names the two that matter in a place: a chart of the storms themselves
// would blur the small ones and what lies between two of them.
fn stormPitch() -> f32 { return max(132000.0, U.uShellBase / 30.0); }
struct Storm {
  level: f32,  // its vigour in the core, nothing at the rim of its shield, down to minus one in the clear
  vigour: f32, // an old one, or one in poor air, has a thin shield and no towers
  kind: f32,   // a number of its own
  at: vec2f,   // metres from its first updraught, down the wind and across
  seat: vec4f, // metres to the nearest updraught, to the rim, how far down the wind that is, half the length of the shield
}
struct StormSeat { heart: vec3f, dice: vec3f }
fn stormSeat(cell: vec3f) -> StormSeat {
  var state = vec3u(vec3i(cell)) * 1103515245u + 2531011u;
  state += state.yzx * state.zxy;
  state ^= state >> vec3u(16u);
  state += state.yzx * state.zxy;
  return StormSeat(cell + 0.1 + 0.8 * (vec3f(state >> vec3u(8u)) / 16777216.0), vec3f(state & vec3u(255u)) / 255.0);
}
// Some hundreds of miles of a closed deck here and there, wherever the lid holds. It heeds
// the weather of the wider country, not the banks and streets that the cover has here.
// How seldom there is one: in a fifth of all places.
const PAVED_FROM: f32 = 0.35;
fn pavedBed(place: vec3f, country: vec3f) -> f32 {
  // (the air drags its borders about)
  let bend = paveNoise(cloudRotate1(place) + vec3f(338100.0, 174300.0, 401900.0), 410000.0, 9000.0);
  let at = place + 42000.0 * bend.gbr;
  let bed = paveNoise(cloudRotate2(at) + vec3f(2733000.0, 5190000.0, -1830000.0), 2700000.0, 9000.0);
  let hem = paveNoise(cloudRotate1(at) + vec3f(930000.0, 510000.0, 1590000.0), 837000.0, 9000.0);
  return smoothstep(0.0, 0.9, bed.r + 0.25 * bed.g + 0.35 * hem.r + 0.2 * hem.g + 0.2 * hem.b + 1.2 * (country.r - 0.5) + 0.8 * (country.b - 0.75)
    - 0.6 * smoothstep(0.3, 0.7, country.g) - PAVED_FROM);
}
// How much there is for a storm to grow on where it stands. Its shield is blown far out
// over clear air all the same.
fn stormForce(heart: vec3f) -> f32 {
  let low = weatherAtlasSampleUV(uCloudTex, weatherAtlasUV(heart));
  let synoptic = U.uSynoptic > 0.5;
  let ascent = smoothstep(0.16, 0.67, select(0.35, low.g, synoptic));
  let inversion = sat(0.7 * low.b + 0.40 * U.uClimate.x + 0.35 * U.uClimate.y) * (1.0 - ascent);
  // (the lid over a closed deck lets none through)
  let lid = pavedBed(normalize(heart) * U.uShellBase, select(vec3f(0.5, 0.35, 0.75), low.rgb, synoptic));
  return smoothstep(0.55, 0.86, select(low.r, synopticCoverage(low.r, COVERAGE_RAMP), synoptic)) * (1.0 - 0.85 * smoothstep(0.3, 0.8, inversion))
    * (1.0 - smoothstep(0.2, 0.8, lid));
}
// The shield of one updraught: an ellipse blown out from it, which stands near the end
// against the wind. at: metres from there. x: nothing in it, one on the rim. y: how much
// that grows with a metre. z: metres to the updraught, against the reach of its heads.
// w: how far down the wind, from nothing to one at the tail.
fn stormCore(at: vec2f, long: f32, slim: f32, ahead: f32, heads: f32) -> vec4f {
  let x = at * vec2f(1.0, slim) / long;
  let k = 1.0 - ahead * ahead;
  let g = vec2f(x.x, x.y * sqrt(k));
  let r = max(length(g), 0.0001);
  return vec4f((r - ahead * x.x) / k, length(vec2f(g.x / r - ahead, slim * sqrt(k) * g.y / r)) / (k * long),
    length(at) / heads, smoothstep(0.4, 0.95, 0.5 * (x.x + 1.0 - ahead)));
}
// p: the place, in cells.
fn stormOf(p: vec3f, seat: StormSeat, force: f32) -> Storm {
  let heart = normalize(seat.heart);
  let dice = seat.dice;
  let east = normalize(vec3f(-heart.z, 0.0001, heart.x));
  let turn = 0.7 * sin(dot(heart, vec3f(9.0, 13.0, 7.0))) + 0.5 * sin(dot(heart, vec3f(-17.0, 5.0, 11.0)) + 2.0) + 0.7 * dice.z
    + 1.1 * fract(dice.x * 53.0 + dice.z * 29.0);
  let aloft = east * cos(turn) + cross(heart, east) * sin(turn);
  let away = (p - heart * length(p)) * stormPitch();
  let at = vec2f(dot(away, aloft), dot(away, cross(heart, aloft)));
  // A young one stands round and small over its tower. Later its shield is long and has
  // left the tower behind. In the end only a thin veil of it drifts on. No storm reaches
  // farther than the next cell.
  let more = fract(dice * vec3f(37.0, 91.0, 53.0) + 0.21);
  let less = fract(dice.yzx * vec3f(71.0, 43.0, 97.0) + 0.13);
  let grown = smoothstep(0.02, 0.32, dice.z);
  let long = mix(15000.0, mix(21000.0, 84000.0, dice.y * sqrt(dice.y)), grown) * mix(0.62, 1.0, force);
  let heads = mix(0.3 * long, 1800.0 + 0.065 * long, grown);
  let slim = mix(mix(1.15, 2.1, more.x), mix(1.5, 3.3, more.x), grown);
  let ahead = mix(0.2, 0.74, grown);
  var best = vec4f(0.0);
  // Others grew beside it, in a line across the wind. Their shields run together.
  let course = mix(0.95, 1.7, more.z);
  let line = vec2f(cos(course), select(-1.0, 1.0, less.x > 0.5) * sin(course));
  let many = select(0, select(1, 2, more.y > 0.7), more.y > 0.35 && dice.z < 0.75);
  for (var i = -1; i < many; i++) {
    let size = select(mix(0.34, 0.95, select(less.y, less.z, i == 1)), 1.0, i < 0);
    let apart = min(62000.0, mix(3.1, 1.3, grown) * (0.55 + 0.45 * size) * long / slim) * select(select(1.0, -1.0, i == 1), 0.0, i < 0);
    let next = stormCore(at - line * apart, long * size, slim, ahead, heads * size);
    if (i < 0) { best = next; continue; }
    let link = max(0.0, 0.3 - abs(next.x - best.x));
    let turn = smoothstep(-0.15, 0.15, best.x - next.x);
    best = vec4f(min(best.x, next.x) - link * link / 1.2, mix(best.y, next.y, turn), min(best.z, next.z), mix(best.w, next.w, turn));
  }
  let vigour = smoothstep(0.0, 0.2, force) * mix(0.7, 1.0, force) * mix(1.0, 0.18, smoothstep(0.5, 0.88, dice.z));
  let inside = 1.0 - best.x;
  return Storm(max(-1.0, min(inside, 1.0) * select(1.0, vigour, inside > 0.0)), vigour, 0.37 * dice.x + 0.71 * dice.y, at,
    vec4f(best.z, inside / best.y, best.w, long));
}
// Its cell and its force in two numbers. (All zero is no storm: that is the middle of
// the world.)
fn stormName(cell: vec3f, force: f32) -> vec2f { return vec2f(64.0 * cell.x + cell.y, cell.z + 0.45 * force); }
fn stormNamed(p: vec3f, name: vec2f) -> Storm {
  let x = floor((name.x + 32.0) / 64.0);
  let z = round(name.y);
  return stormOf(p, stormSeat(vec3f(x, name.x - 64.0 * x, z)), (name.y - z) / 0.45);
}
// The two that have most say in a place.
fn stormsNear(place: vec3f) -> vec4f {
  let p = place / stormPitch();
  let r = length(p);
  let base = floor(p);
  var names = vec4f(0.0);
  var first = -1.0;
  var second = -1.0;
  for (var i = 0; i < 27; i++) {
    let cell = base + vec3f(f32(i % 3), f32((i / 3) % 3), f32(i / 9)) - 1.0;
    let seat = stormSeat(cell);
    // One layer of the lattice lies on the globe.
    if (seat.dice.x > 0.55 || abs(length(seat.heart) - r) > 0.5) { continue; }
    if (stormOf(p, seat, 1.0).level <= -1.0) { continue; }
    let force = stormForce(seat.heart);
    if (force <= 0.0) { continue; }
    let level = stormOf(p, seat, force).level;
    if (level > first) {
      names = vec4f(stormName(cell, force), names.xy);
      second = first;
      first = level;
    } else if (level > second) {
      names = vec4f(names.xy, stormName(cell, force));
      second = level;
    }
  }
  return names;
}
// The one of them that has more.
fn stormAt(place: vec3f, names: vec4f) -> Storm {
  let p = place / stormPitch();
  var best = Storm(-1.0, 0.0, 0.0, vec2f(0.0), vec4f(9.0, -9000.0, 0.0, 9000.0));
  // (A call is written out wherever it stands, and a loop of a known length is written
  // out as well. This one is asked for in so many places that it is felt at the start.)
  let both = i32(min(2.0, U.uShellBase));
  for (var k = 0; k < both; k++) {
    let name = select(names.zw, names.xy, k == 0);
    if (all(name == vec2f(0.0))) { continue; }
    let other = stormNamed(p, name);
    if (k == 0) { best = other; continue; }
    // (where two shields meet they pass into each other, and keep the heads of both)
    let turn = smoothstep(-0.15, 0.15, other.level - best.level);
    let seat = mix(best.seat, other.seat, turn);
    let vigour = mix(best.vigour, other.vigour, turn);
    let near = min(seat.x, min(best.seat.x, other.seat.x) + 3.0 * (1.0 - smoothstep(0.0, 0.2, min(best.level, other.level))));
    if (other.level > best.level) { best = other; }
    best.vigour = vigour;
    best.seat = vec4f(near, seat.yzw);
  }
  return best;
}
// A column with the storm over it. core: where that is, a number of its own, its vigour.
// seat: as in the storm.
fn stormed(column: Column, place: vec3f, names: vec4f) -> Column {
  var w = column;
  let storm = stormAt(normalize(place) * U.uShellBase, names);
  w.storm = storm.level;
  w.core = vec4f(storm.at, storm.kind, storm.vigour);
  w.seat = storm.seat;
  return w;
}

// The shield of a great storm, for all who draw it.
// Share of its depth that it hides things with. Ice sends most of the light on nearly
// straight ahead: one sees through far more of a thin one than its shadow tells.
fn shieldSheer(tau: f32) -> f32 { return 0.15 + 0.13 * tau / (tau + 6.0); }
// The light it sends back, for all that it hides, against a deep cloud. below: what comes
// up from there. view, star: cosines to the zenith.
fn shieldGlow(tau: f32, view: f32, star: f32, below: f32) -> f32 {
  let own = 0.15 * tau / (clamp(view + star, 0.35, 2.0) + 0.15 * tau);
  let hides = max(1.0 - exp(-shieldSheer(tau) * tau / view), max(own, 0.0001));
  return (own + (hides - own) * below) / (0.72 * hides);
}
struct Shield {
  rim: f32,    // metres inside its rim
  tau: f32,    // optical depth straight down
  crest: f32,  // metres that its top stands over its level
  half: f32,   // half its depth, metres
  boil: f32,   // how much of it are the heads of towers
}
fn shieldNoise(at: vec3f, width: f32, tile: f32) -> vec4f {
  return (textureSampleLevel(uDetailNoise, sDetailNoise, at, log2(max(1.0, width * 96.0 / tile))) - vec4f(0.5, 0.496, 0.493, 0.494)) * 5.0;
}
// How far it has filled so many metres inside its rim, and how deep it is there: solid
// round the updraught, a few octaves less all about it, and thin for a long way where the
// wind draws it out.
fn shieldFill(w: Column, rim: f32) -> vec2f {
  let m = clamp(rim / mix(2600.0 + 0.2 * w.seat.w, 0.85 * w.seat.w, w.seat.z), 0.0, 1.0);
  let vigour = clamp(w.core.w, 0.08, 1.0);
  return vec2f(m, (mix(3.0, 11.0, vigour) + 30.0 * vigour * exp(-0.5 * w.seat.x)) * pow(m, mix(1.6, 0.7, vigour) + 1.1 * w.seat.z));
}
// Metres inside the rim, before the strands of the wind and all smaller folds.
fn shieldEdge(w: Column) -> f32 { return w.seat.y - (700.0 + (0.05 + 0.15 * w.seat.z) * w.seat.w); }
fn shieldAt(q: vec3f, w: Column, width: f32) -> Shield {
  let vigour = clamp(w.core.w, 0.08, 1.0);
  let near = w.seat.x;
  let lee = w.seat.z;
  let long = w.seat.w;
  // (the same at all heights)
  let at = normalize(q) * (U.uShellBase + STORM_LEVEL);
  let broad = shieldNoise(cloudRotate1(at) / 88000.0 + 0.31, width, 88000.0);
  let fine = shieldNoise((cloudRotate2(at) + 600.0 * broad.gba) / 19000.0 + 0.53, width, 19000.0);
  // Its ice is drawn out along the way of the air: from the updraught to all sides, and
  // round with the wind. (each side of that line has strands of its own)
  let run = length(w.core.xy) + 1.0;
  let lane = abs(w.core.y) + 0.22 * long * acos(clamp(w.core.x / run, -1.0, 1.0));
  // (what is stretched so far would show the grid of its table, were the way not bent)
  let strands = shieldNoise(vec3f(run / 118000.0 + 0.016 * fine.r + 0.01 * fine.g, lane / 20500.0 + 0.03 * broad.r + 0.012 * fine.b, w.core.z + 0.12 * smoothstep(-3000.0, 3000.0, w.core.y)), width, 20500.0);
  // (the face is nearly smooth, only the rim frays into the finest of them)
  let away = smoothstep(0.5, 1.4, near);
  let comb = away * dot(strands, vec4f(0.62, 0.36, 0.16, 0.06));
  var frays = away * dot(strands, vec4f(0.36, 0.46, 0.5, 0.24));
  var hairs = 0.0;
  // From near by each of them is a bundle of finer ones.
  if (width < 420.0 && away > 0.0) {
    let threads = shieldNoise(vec3f(run / 33000.0 + 0.02 * fine.g + 0.02 * strands.g, lane / 4700.0 + 0.09 * fine.r, w.core.z + 0.4), width, 4700.0);
    hairs = away * (1.0 - smoothstep(200.0, 420.0, width)) * dot(threads, vec4f(0.68, 0.58, 0.28, 0.06));
    frays += 0.45 * hairs;
  }
  let mass = dot(broad, vec4f(0.6, 0.5, 0.3, 0.12));
  var form: Shield;
  // (a young one is no more than its towers: they bulge out wherever they stand)
  let young = 1.0 - smoothstep(15000.0, 34000.0, long);
  // (against the wind its rim is firm. Down the wind it goes out in tongues and wisps, some
  // of them far ahead of the rest)
  form.rim = shieldEdge(w) + (150.0 + 0.055 * lee * long) * frays + (0.045 + 0.05 * lee + 0.115 * young) * long * mass
    + mix(0.013, 0.1, young) * long * (fine.r + 0.7 * fine.g)
    + 380.0 * dot(fine, vec4f(0.5, 0.5, 0.4, 0.3));
  let fill = shieldFill(w, form.rim);
  let m = fill.x;
  // Between the updraught and the calm outer part the air sinks in many small places.
  // Elsewhere it is covered with fine ripples, a mile from one to the next.
  let ripples = smoothstep(1.0, 2.0, near) * smoothstep(-0.3, 1.2, broad.g + 0.4 * broad.b);
  let flecks = smoothstep(0.9, 1.5, near) * (1.0 - smoothstep(3.0, 6.0, near)) * smoothstep(0.7, 2.0, 0.75 * fine.b + 0.55 * fine.r - 0.35 * broad.g);
  form.tau = fill.y * (1.0 - 0.4 * flecks) * exp(1.3 * lee * (1.0 - m) * frays + 0.8 * mass + 0.45 * comb + 0.3 * hairs + 0.2 * (0.6 * fine.r + fine.g + 0.7 * fine.b)
    + ripples * (0.4 * fine.b + 0.3 * fine.a));
  // The heads of its towers break through over the updraught. Waves run outward from there.
  form.boil = smoothstep(0.3, 0.6, vigour) * (1.0 - 0.45 * young) * m * (1.0 - smoothstep(0.42, 0.78, near - 0.6 * young + 0.13 * fine.r + 0.1 * fine.g));
  // (from high up one sees its rim go out over some miles, not end)
  form.tau *= 1.0 - 0.85 * smoothstep(200.0, 600.0, width) * (1.0 - smoothstep(0.0, 2500.0 + (0.05 + 0.13 * lee) * long, form.rim - 1500.0 * frays));
  let waves = cos(7.5 * near + 1.5 * broad.r) * smoothstep(1.0, 1.5, near) * (1.0 - smoothstep(2.4, 5.5, near))
    * (1.0 - smoothstep(400.0, 1200.0, width));
  // (round heads a mile or so across, with creases between them)
  let dome = sat(0.24 + 0.3 * dot(fine, vec4f(0.35, 0.9, 0.55, 0.2)));
  // It lies like a wide low dome over an even base, and both close round its rim.
  let out = 1.0 - clamp(w.storm / max(w.core.w, 0.001), 0.0, 1.0);
  let high = 100.0 + vigour * (min(550.0, 0.02 * long) * (1.0 - out * out) + min(350.0, 0.012 * long) * (1.0 - smoothstep(0.2, 2.4, near)))
    + m * (dot(broad, vec4f(330.0, 280.0, 110.0, 30.0)) + dot(fine, vec4f(30.0, 22.0, 10.0, 4.0)) + ripples * (40.0 * fine.b + 14.0 * fine.a) + 80.0 * comb + 70.0 * vigour * waves)
    + form.boil * 850.0 * dome * (2.0 - dome);
  // The troposphere ends not far above. What would rise through that is flattened, not cut off.
  // (and the folds of its heads have to end below the roof of the shell as well)
  let lofty = max(0.0, high - (9250.0 - w.layers.w));
  let top = high - lofty + 800.0 * (1.0 - exp(-lofty / 800.0));
  let base = -500.0 - 350.0 * vigour * (1.0 - out) + 90.0 * m * broad.g;
  form.half = 40.0 + 0.5 * (top - base) * sqrt(m * (2.0 - m)) * mix(0.45, 1.0, vigour);
  form.crest = 0.5 * (top + base) + form.half;
  return form;
}

// Project a three-dimensional network of neighbouring convective cells
// onto the condensation layer. The nearest two centres define a shared
// lifting wall. Only the producer evaluates the neighbourhood.
fn convectiveWalls(p: vec3f) -> f32 {
  let base = floor(p);
  let frac = p - base;
  var first = 8.0;
  var second = 8.0;
  for (var i = 0; i < 27; i++) {
    let n = vec3i(i % 3, (i / 3) % 3, i / 9) - 1;
    var state = vec3u(vec3i(base) + n) * 1664525u + 1013904223u;
    state += state.yzx * state.zxy;
    state ^= state >> vec3u(16u);
    state += state.yzx * state.zxy;
    let centre = 0.14 + 0.72 * (vec3f(state) / 4294967296.0);
    let delta = vec3f(n) + centre - frac;
    let d = dot(delta, delta);
    second = min(second, max(first, d));
    first = min(first, d);
  }
  return 1.0 - smoothstep(0.027, 0.31, sqrt(second) - sqrt(first));
}

// Where a normal distribution has this share below it, in spreads.
fn coverLevel(share: f32) -> f32 {
  let s = clamp(share, 0.0015, 0.9985);
  return 4.91 * (pow(s, 0.14) - pow(1.0 - s, 0.14));
}
// Metres that thermalShape() takes off broken cloud.
fn coverDeficit(cover: f32) -> f32 { return 510.0 * (1.0 - smoothstep(0.25, 0.93, cover)); }

// The cover decides how much cloud there is, the kind of weather in which form:
// a sheet under a lid or along a front, or separate rising towers. In metres above
// condensation that fill that share of the sky, given the spread of the texture
// here and of the cells in thermalShape(). Without cover there is no cloud.
struct Supply {
  calm: f32,   // how much the air favours a sheet
  ascent: f32,
  bank: f32,   // what the place adds to the sheet, and to the towers
  tower: f32,
  outbreak: f32,
}
var<private> gSupply: Supply;
// The levels of the sheet and of the towers.
fn supplied(c: f32, air: Supply) -> vec2f {
  let calm = smoothstep(0.1, 0.6, air.calm + 0.45 * smoothstep(0.5, 0.9, c) * (1.0 - air.ascent));
  // Towers never stand shoulder to shoulder. What closes the sky between them is
  // the sheet that they leave behind.
  let sheet = max(calm, smoothstep(0.5, 0.92, c));
  let some = smoothstep(0.02, 0.2, c);
  let level = coverLevel(c);
  let deficit = coverDeficit(c);
  return vec2f(470.0 + deficit + 660.0 * level - 900.0 * (1.0 - sheet) + some * air.bank,
    // Few updrafts break through a calm sheet: single heads over the sea of cloud.
    200.0 + deficit + 690.0 * min(level, 0.0) - 1000.0 * calm * (1.0 - air.ascent) + some * air.tower + air.outbreak);
}

var<private> gStorms: vec4f;
fn forecastAt(place: vec3f) -> Column {
  let w = weatherSampleAt(transpose(U.uCloudMat) * place);
  // The mesoscale lies along the flow of the lows, as far as its cells last.
  let column = mix(place, flowAt(place), 0.4);
  let humid = smoothstep(0.25, 0.93, w.cov);
  let ascent = smoothstep(0.16, 0.67, w.conv);
  let inversion = sat(0.7 * w.strat + 0.40 * U.uClimate.x + 0.35 * U.uClimate.y) * (1.0 - ascent);
  let front = w.rainband * humid;
  let weatherBend = textureSampleLevel(uNoise, sNoise, cloudRotate1(column) / 127000.0, 0.0);
  let region = textureSampleLevel(uNoise, sNoise, cloudRotate2(column) / 354000.0 + 0.23, 0.0);
  let surge = textureSampleLevel(uDetailNoise, sDetailNoise,
    cloudRotate1(column) / 545000.0 + region.abr * 0.075, 2.0);
  let stream = textureSampleLevel(uNoise, sNoise,
    cloudRotate1(column) / 284000.0 + 0.145 * (surge.rbb - 0.5), 1.0);
  let pressure = smoothstep(0.35, 0.76, stream.b * 0.55 + surge.r * 0.45);
  let air = textureSampleLevel(uDetailNoise, sDetailNoise,
    cloudRotate2(column + 3700.0 * (weatherBend.bgr - 0.5)) / 167000.0, 1.0);
  let plume = smoothstep(0.34, 0.70, 0.58 * air.r + 0.27 * air.g + 0.15 * region.g);
  let depthGain = 0.77 + 0.33 * ascent + 0.20 * pressure + 0.89 * plume;
  // A moist boundary layer can break through a weak inversion as
  // a group. Keep shallow stratocumulus beneath a strong cap.
  let outbreak = smoothstep(0.52, 0.96, w.cov) * smoothstep(0.09, 0.52, ascent + 0.56 * (1.0 - inversion))
    * (1.0 - 0.75 * inversion) * humid * (1.0 - 0.79 * U.uClimate.y) * (1.0 - 0.55 * U.uClimate.x);
  let zScale = depthGain * mix(0.61, 1.15, ascent) * (1.0 - 0.49 * inversion)
    * (0.63 + 0.37 * humid) * (0.54 + 0.56 * weatherBend.r + 0.28 * pressure) + 0.24 * front
    + outbreak * (0.615 - 0.40 * plume) * (1.0 - smoothstep(0.29, 0.65, ascent));
  let continental = U.uClimate.z * (1.0 - front);
  let wave = 0.57 * (region.r - 0.5) + 0.43 * (region.b - 0.49);
  let variation = (weatherBend.b - 0.49) * 420.0 + wave * 780.0 + (pressure - 0.51) * 390.0;
  // Open cells alternate with bands aligned with the low-level shear.
  // The shallow bank links adjacent roots but leaves dry corridors.
  let scale = clamp(U.uShellBase / 1160000.0, 0.53, 1.08);
  let swell = textureSampleLevel(uDetailNoise, sDetailNoise,
    cloudRotate1(column) / (639000.0 * scale) + 0.34, 1.0);
  let roll = cloudRotate2(column) / scale + 26200.0 * (swell.gbr - 0.5)
    + 11600.0 * (stream.bra - 0.5) + 10100.0 * (weatherBend.bgr - 0.5);
  let bands = textureSampleLevel(uDetailNoise, sDetailNoise, roll / vec3f(306000.0, 47200.0, 255000.0), 0.0);
  let lines = smoothstep(0.28, 0.67, bands.r * 0.48 + bands.g * 0.52);
  // The wall between two cells is a plane. Eddies of a few kilometres wear it.
  let worn = textureSampleLevel(uDetailNoise, sDetailNoise, cloudRotate1(roll) / 61000.0 + 0.71, 0.0);
  let walls = convectiveWalls((roll + 9000.0 * (worn.gba - 0.495)) / 21800.0);
  let closed = smoothstep(0.36, 0.60, swell.r + 0.26 * (w.cov - 0.85));
  let convection = mix(walls, 1.0 - smoothstep(0.42, 0.96, walls), closed);
  let streets = smoothstep(0.40, 0.66, region.a + 0.28 * U.uClimate.y - 0.084 * U.uClimate.x);
  let lane = mix(convection, lines, streets);
  // Supporting air is shared over tens of kilometres. A temperature
  // inversion favours a spreading marine deck, while the shear zone
  // ahead of a front lifts a separate, higher band of condensate.
  let lid = smoothstep(0.14, 0.79, 0.63 * inversion + 0.31 * (1.0 - ascent)
    + 0.22 * front + 0.55 * (surge.g - 0.43) + 0.44 * (region.g - 0.48));
  let stable = max(inversion, 0.76 * lid) * (1.0 - 0.68 * front);
  let lift = (lane - 0.60) * (525.0 + 1220.0 * stable);
  // Dry downdrafts between organised cells. Advect with the column,
  // never with the eye. Saturated fronts retain their full water supply.
  let dry = smoothstep(0.52,0.73,0.55 * air.g + 0.45 * weatherBend.a + 0.19 * (1.0 - lane))
    * (1.0 - smoothstep(0.16,0.68,front + ascent * 0.45)) * (1.0 - 0.78 * stable);
  gSupply = Supply(inversion + 0.85 * front + 0.3 * lid * (1.0 - ascent), ascent,
    0.91 * lift - 300.0 * dry + variation + 520.0 * (swell.g - 0.55),
    0.5 * variation - 200.0 * dry + 0.29 * stable * lift
      // Cold outflow gathers the towers of unstable air into lines and arcs.
      + (lane - 0.55) * 1000.0 * (1.0 - stable) * (1.0 - front),
    175.0 * outbreak * (plume - 0.57) * (1.0 - smoothstep(0.2, 0.62, ascent)));
  // Here and there the heaps of some tens of miles run together. The others are the smaller.
  let herds = paveNoise(cloudRotate1(place) + vec3f(316000.0, -88000.0, 144000.0), 330000.0, 9000.0);
  let herd = dot(herds.rgb, vec3f(0.55, 0.6, 0.45));
  gSupply.bank += 950.0 * smoothstep(0.6, 1.5, herd) - 260.0 * (1.0 - smoothstep(-1.0, -0.1, herd));
  // Such a storm draws in the water of the whole country round it. Beside its towers and
  // its shield only small clouds are left there, in arcs and lines.
  let unstable = 1.0 - 0.85 * smoothstep(0.3, 0.8, inversion);
  var stormy = smoothstep(0.5, 0.86, w.cov) * unstable;
  // The air sinks over a wider country than the storms stand in. If it cleared only
  // there, a white line of cloud would be left all round the clear.
  let round = smoothstep(0.3, 0.6, w.cov) * unstable;
  gStorms = stormsNear(place);
  let storm = stormAt(place, gStorms);
  let under = min(1.0, 2.5 * storm.vigour) * smoothstep(-0.1, 0.12, storm.level);
  let spent = max(mix(round, stormy, smoothstep(-0.4, 0.03, storm.level)), under);
  stormy = max(stormy, under);
  let cover = mix(w.cov, min(w.cov, CLEARING), spent);
  let supply = supplied(cover, gSupply);
  let cluster = smoothstep(0.35, 0.65, (region.r * 0.32 + stream.a * 0.28 + surge.g * 0.4));
  let mid = 0.46 * w.highCov - 0.077 + 0.22 * inversion + 0.15 * lid + 0.26 * front
    + 0.12 * humid + 0.07 * (1.0 - ascent);
  let plumeOutflow = smoothstep(0.68, 0.94, w.highCov) * ascent;
  let country = select(vec3f(0.5, 0.35, 0.75), weatherAtlasSampleUV(uCloudTex, weatherAtlasUV(place)).rgb, U.uSynoptic > 0.5);
  let paved = (1.0 - smoothstep(-0.35, 0.05, storm.level) * min(1.0, 2.5 * storm.vigour)) * pavedBed(place, country);
  // Along the sloping frontal surface the condensing air rises and
  // fans out. Resolve the height here, in the same frame as the deck.
  let crest = textureSampleLevel(uDetailNoise, sDetailNoise,
    cloudRotate1((column + 19800.0 * (surge.bra - 0.5)) / vec3f(220000.0, 78100.0, 220000.0)), 1.0);
  let elevation = clamp(6520.0 + 2670.0 * (stream.a - 0.53) + 1680.0 * (region.g - 0.52)
    + 610.0 * (pressure - 0.68) + 1690.0 * (crest.r - 0.47) + 630.0 * (front - 0.4), 4650.0, 7990.0);
  let middle = (mid - 0.801) * 2550.0 + 0.34 * variation - 265.0 * U.uClimate.y - 102.0 * U.uClimate.x - 287.0 * plumeOutflow - 196.0 * (1.0 - smoothstep(0.47, 0.85, w.highCov))
    + 670.0 * (stream.r - 0.5) + 500.0 * (surge.b - 0.47) - continental * 450.0
    + 1300.0 * (0.74 * crest.g + 0.26 * crest.a - 0.47);
  return stormed(Column(vec4f(w.lift + w.lclShift, mix(zScale, min(0.68 * zScale, 0.8), spent), supply.y, cover + w.rich * (1.0 - spent)),
    vec4f(11200.0 * (weatherBend.bra - 0.5) + 37200.0 * (stream.bra - 0.5) + 29400.0 * (surge.rgb - 0.5), mix(cluster, 1.0, smoothstep(0.0, 0.1, paved)) + paved),
    vec4f(supply.x, w.highCov, mix(middle, min(middle, -1000.0), spent), elevation), vec3f(0.0), 0.0, stormy, NO_STORM, NO_STORM), place, gStorms);
}
`;

// The forecast as the clouds close by follow it. They gather where the far deck has
// its banks and leave the lanes between them clear, or the same place would show
// other clouds from afar. The highest towers stand in the heart of a gathering.
export const gatheredForecastWGSL = /* wgsl */`
${thermalForecastWGSL}
${makeFarDeckWGSL([9000])}
fn deckWeather(q: vec3f) -> Column { return forecastAt(q); }
fn deckStorm(q: vec3f, w: Column) -> Column { return stormed(w, q, gStorms); }

fn gathered(place: vec3f, whole: Column) -> Column {
  // (these kilometres are the pitch of the chart, not a view from afar)
  var air = deckPlace(place, whole, 5000.0);
  air.afar = 0.0;
  deckTurn(place, &air, 5000.0);
  let level = coverLevel(min(whole.bounds.w, 1.0)) * air.spread + 1.4 * air.body;
  let here = 1.0 / (1.0 + exp(-1.7 * level / sqrt(air.hidden + 0.22)));
  let supply = supplied(here, gSupply);
  let thick = max(0.0, level + 0.4 * sqrt(air.hidden));
  let rich = air.rich;
  var column = whole;
  column.carried = air.at - cloudRotate1(place);
  column.bounds = vec4f(whole.bounds.x, whole.bounds.y * (0.52 + 0.35 * min(thick, 2.2)), supply.y, here + rich);
  column.layers.x = supply.x;
  // What has risen in the heart of a gathering has to go somewhere. It spreads out in
  // a wide shield: over deep towers where they end, else along a front. From region to
  // region it is whole, torn or missing. A lid over all of it would hide the towers.
  // Where cloud closes the sky the updrafts draw together into a few cores, some tens
  // of kilometres apart. Between them there is only the sheet that they feed, and over
  // them hangs the shield, deep in the middle and thin towards its edge.
  let closed = smoothstep(0.7, 1.9, thick + 0.7 * rich) * (1.0 - whole.stormy);
  let updraft = 0.7 * air.wide.g + 0.75 * air.bands.g + 0.35 * air.bands.r;
  let core = smoothstep(0.0, 1.1, updraft);
  column.bounds.z -= 1000.0 * closed * (1.0 - core);
  let heart = closed * smoothstep(-0.7, 1.3, updraft);
  let crown = heart * air.deep;
  let moist = 500.0 + 420.0 * crown + 640.0 * air.wide.b + 380.0 * air.wide.a + 280.0 * air.bands.b;
  column.layers.z = max(column.layers.z, mix(column.layers.z, moist, heart));
  column.layers.w = mix(whole.layers.w, max(whole.layers.w, clamp(7900.0 * column.bounds.y, 5200.0, 10000.0)), smoothstep(0.0, 0.4, heart));
  // Nothing breaks through a strong lid, and what lies under it is one deck.
  let paved = pavedShare(whole);
  if (paved > 0.0) {
    let gone = 1.0 - pavedOver(paved);
    column.bounds = mix(column.bounds, vec4f(column.bounds.x, 0.55, -6000.0, 0.97), vec4f(gone));
    column.layers = vec4f(mix(column.layers.x, -3000.0, gone), column.layers.y, mix(column.layers.z, min(column.layers.z, -1000.0), gone), column.layers.w);
  }
  // A great storm has all of its towers in the core and one shield over all of it.
  if (whole.stormy > 0.0) {
    let deepest = min(1.0, 2.5 * whole.core.w) * (1.0 - smoothstep(0.6, 1.4, whole.seat.x));
    // (its towers end in the shield. Only its own heads stand out over that: towers would
    // be cut off level there, under the roof of the world.)
    column.bounds.y = min(mix(column.bounds.y, max(column.bounds.y, 1.05), deepest), mix(3.0, 1.1, smoothstep(0.0, 0.3, whole.stormy)));
    column.bounds.z = mix(column.bounds.z, max(column.bounds.z, 700.0), deepest);
    column.bounds.w = max(column.bounds.w, deepest);
    column.layers.z = mix(column.layers.z, min(column.layers.z, -1000.0), whole.stormy);
    column.layers.w = mix(column.layers.w, STORM_LEVEL + 400.0 * air.wide.g, smoothstep(0.0, 0.5, whole.stormy));
  }
  return column;
}
`;

// Full-size forecasts never move. Keep the extra address calculation
// out of the density loop on tiers that always hold the entire atlas.
export const makeThermalFieldWGSL = windowed => /* wgsl */`
${thermalForecastWGSL}

fn chartUV(chart: vec2f) -> vec2f {
  ${windowed ? /* wgsl */`let window = U.uForecastWindow;
  if (window.z > 0.0) {
    // Inside the window even the interpolation weights agree with the
    // full forecast. Outside it only every third column is resident.
    let size = vec2f(textureDimensions(tForecast, 0));
    let place = chart * vec2f(window.z, window.z * 0.5 - 1.0) - vec2f(0.5, 0.0);
    var delta = place - window.xy;
    delta.x -= floor(delta.x / window.z) * window.z;
    let whole = clamp(delta, vec2f(0.0), window.w * vec2f(1.0, 0.5));
    return (whole + (delta - whole + vec2f(0.0, window.y)) / 3.0 + 0.5) / size;
  }` : ''}
  let rows = f32(textureDimensions(tForecast, 0).y);
  return vec2f(chart.x, (chart.y * (rows - 1.0) + 0.5) / rows);
}
fn forecastUV(q: vec3f) -> vec2f { return chartUV(weatherAtlasUV(q)); }
// The same column with the storms of another place not far from it.
fn stormedAt(column: Column, q: vec3f, uv: vec2f, near: f32) -> Column {
  var w = column;
  w.storm = -1.0;
  w.core = NO_STORM;
  if (near <= 0.0) { return w; }
  let size = vec2i(textureDimensions(tForecast, 0));
  let texel = vec2i(floor(uv * vec2f(size)));
  w = stormed(w, q, textureLoad(tForecast, vec2i(((texel.x % size.x) + size.x) % size.x, clamp(texel.y, 0, size.y - 1)), 6, 0));
  // (there is a layer aloft, though nothing but the shield is in it)
  if (w.storm > 0.0) { w.layers.z = max(w.layers.z, RAISED_LEAST + 10.0); }
  return w;
}
fn forecastAtUV(uv: vec2f, q: vec3f) -> Column {
  if (U.uIsolated > 0.0) {
    return Column(vec4f(0.0, 1.0, 0.0, 0.0), vec4f(0.0), vec4f(-1500.0, 145.0, -3000.0, 0.0), vec3f(0.0), -1.0, 0.0, NO_STORM, NO_STORM);
  }
  // Between two texels, which lie miles apart, a sampler knows 256 places and no more.
  // The clouds would stand in steps of thirty metres, and their faces be striped.
  let size = vec2i(textureDimensions(tForecast, 0));
  let place = uv * vec2f(size) - 0.5;
  let corner = vec2i(floor(place));
  let f = place - floor(place);
  let x = ((vec2i(corner.x, corner.x + 1) % size.x) + size.x) % size.x;
  let y = clamp(vec2i(corner.y, corner.y + 1), vec2i(0), vec2i(size.y - 1));
  let part = vec4f((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y);
  var made: array<vec4f, 4>;
  for (var k = 0; k < 4; k++) {
    let layer = select(k, 5, k == 3);
    made[k] = part.x * textureLoad(tForecast, vec2i(x.x, y.x), layer, 0) + part.y * textureLoad(tForecast, vec2i(x.y, y.x), layer, 0)
      + part.z * textureLoad(tForecast, vec2i(x.x, y.y), layer, 0) + part.w * textureLoad(tForecast, vec2i(x.y, y.y), layer, 0);
  }
  return stormedAt(Column(made[0], made[1], made[2], 64.0 * made[3].xyz, -1.0, 0.0, NO_STORM, NO_STORM), q, uv, made[3].w);
}
fn thermalWeather(q: vec3f) -> Column { return forecastAtUV(forecastUV(q), q); }

fn thermalLod(width: f32, period: f32) -> f32 {
  // Match the finest erosion octave to the footprint of a ray bundle.
  // Distorted flow can pull several noise texels through one pixel.
  let texels = mix(66.0, 42.0, smoothstep(1180.0, 3900.0, period));
  return log2(max(1.0, width * (texels / period)));
}

fn churn(v: vec4f) -> f32 {
  return dot(v.gba - 0.495, vec3f(0.62, 0.26, 0.12));
}

fn parcel(xy: vec2f, z: f32, width: f32) -> f32 {
  let lod = clamp(log2(max(1.0, width * (0.65 / 128.0))), 0.0, 3.0);
  // Tile horizontally but clamp the vertical coordinate separately
  // at each mip. Rounding the guard up can shift the top of a column
  // by hundreds of metres as the viewer crosses a mip boundary.
  let edge = exp2(floor(lod)) * (0.5 / 64.0);
  let h = z / 8192.0;
  let ratio = 64.0 / f32(textureDimensions(uCells, 0).z);
  let uv = vec3f(xy, ratio * clamp(h, edge, 1.0 - edge));
  var d = textureSampleLevel(uCells, sNoise, uv, lod).x;
  if (fract(lod) > 0.0 && min(h, 1.0 - h) < 2.0 * edge) {
    let v = vec3f(xy, ratio * clamp(h, edge * 2.0, 1.0 - edge * 2.0));
    d = mix(textureSampleLevel(uCells, sNoise, uv, floor(lod)).x,
      textureSampleLevel(uCells, sNoise, v, ceil(lod)).x, fract(lod));
  }
  return (d - 0.5) * 2400.0;
}

// A latitude chart with an integral number of repeats along longitude.
// Switch to a tangent chart near each pole before parallels converge.
// The population can be drawn at a smaller size, with all its distances.
// kind: a number that drifts by some units from region to region. Each whole one has
// its own part of the tile, or the rows of the tile would show from above. Between
// two of them the clouds of one sink as those of the other grow.
fn planetParcels(q: vec3f, z: f32, footprint: f32, regime: f32, size: f32, kind: f32) -> f32 {
  let n = normalize(q);
  let uv = weatherAtlasUV(n);
  let next = smoothstep(0.3, 0.7, fract(kind));
  var d = -10000.0;
  // Sunk by all their height they need not be looked for.
  if (next < 0.8) { d = regionParcels(n, uv, z, footprint, regime, size, floor(kind)) - 2400.0 * pow(next / 0.8, 4.2); }
  if (next > 0.2) {
    d = max(d, regionParcels(n, uv, z, footprint, regime, size, floor(kind) + 1.0) - 2400.0 * pow((1.0 - next) / 0.8, 4.2));
  }
  return d;
}
fn regionParcels(n: vec3f, uv: vec2f, height: f32, footprint: f32, regime: f32, mean: f32, kind: f32) -> f32 {
  let part = fract(kind * vec2f(0.7548777, 0.5698403));
  // The clouds of one region are up to twice as wide as those of another. Small ones
  // of a fair sky are not as tall, either.
  let factor = exp2(1.15 * fract(kind * 0.6180340 + 0.35) - select(0.5, 0.8, mean < 1.0));
  let size = mean * factor;
  let z = height / select(1.0, min(1.0, sqrt(factor)), mean < 1.0);
  let scale = U.uShellBase / (40960.0 * size);
  let width = footprint / size;
  let pole = smoothstep(0.69, 0.89, abs(n.y));
  var d = 0.0;
  if (pole < 1.0) {
    let xy = uv * vec2f(round(scale * 5.85), scale * 3.14159265);
    if (regime < 1.0) { d = parcel(xy + U.uParcelShift.xy + part, z, width); }
    if (regime > 0.0) {
      let broad = uv * vec2f(round(scale * 3.2), scale * 2.45);
      let band = parcel(broad + U.uParcelShift.yz + part, z, width * 0.78);
      d = mix(d, band, regime);
    }
  }
  if (pole > 0.0) {
    let polar = parcel(n.xz * scale + U.uParcelShift.zx + part, z, width);
    d = mix(d, polar, pole);
  }
  return d * size;
}

// Broken cloud without deep towers makes a fair sky. Its clouds are separate small
// heaps, not the patches that a thinning sheet would leave. 0 to 1.
const FAIR_SIZE: f32 = 0.6667;
fn fairShare(w: Column) -> f32 {
  if (U.uIsolated > 0.0) { return 0.0; }
  return (1.0 - smoothstep(0.42, 0.68, w.bounds.w)) * (1.0 - smoothstep(0.8, 1.2, w.bounds.y));
}
// Metres that lift or lower them so that they cover as much as the sheet did.
fn fairFeed(bank: f32) -> f32 { return 0.367 * bank - 170.0 - max(0.0, -500.0 - bank); }
// How the air of a few miles does, against what its country has: the clouds of a kind
// are not all of a size, and between their herds the sky is clear.
fn thriving(q: vec3f, w: Column, width: f32) -> vec4f {
  return textureSampleLevel(uDetailNoise, sDetailNoise,
    (cloudRotate1(q) + 0.5 * w.drift.xyz) / 104000.0 + 0.41, thermalLod(width, 20000.0));
}
// They stand in arcs and rings round the air that sinks between them.
fn fairLace(turn: vec4f) -> f32 {
  let line = 1.0 - smoothstep(0.0, 0.12, abs(turn.r + 0.35 * (turn.g - 0.496) - 0.5));
  return FAIR_LACE * (line - 0.4);
}
const FAIR_LACE: f32 = 600.0;
// Most clouds are small: scraps a few hundred metres wide lie in patches and rows about
// every gathering, the fewer the farther off, by the hundred for each great one. They
// come and go within minutes. Two sizes of them: scale of the population, metres that
// they rise for each of its own.
const SCRAPS: vec4f = vec4f(0.36, 0.14, 0.16, 0.065);
const SCRAP_TOP: f32 = 750.0;
const SCRAP_LEAST: f32 = -330.0;
fn scrapFeed(w: Column) -> f32 {
  let feed = -46.0 - 260.0 * max(0.0, -0.9 - coverLevel(clamp(w.bounds.w, 0.0015, 0.5))) - 500.0 * smoothstep(0.7, 1.0, w.bounds.w)
    - 300.0 * (1.0 - fairShare(w));
  return feed - 2.5 * max(0.0, -200.0 - feed);
}
fn fairRise(w: Column) -> f32 { return FAIR_SIZE * fairStretch(w); }
fn fairStretch(w: Column) -> f32 { return min(1.1, 0.37 + 0.72 * w.bounds.y); }
fn fairTop(w: Column) -> f32 {
  let short = (-553.0 - 0.6 * FAIR_LACE - fairFeed(w.layers.x - coverDeficit(w.bounds.w))) / FAIR_SIZE;
  return max(select(0.0, min(6565.0 - 1.2 * short, 6875.0 - 2.1 * short) * fairRise(w), short < 1200.0),
    select(0.0, SCRAP_TOP, scrapFeed(w) > SCRAP_LEAST));
}

fn bankTop(bank: f32) -> f32 { return 2163.0 + 0.48 * clamp(bank, -620.0, 2100.0); }

// Height that no cloud of this column passes, before the troposphere is scaled.
// A sheet stays under its lid. How far a tower gets is a matter of its moisture:
// the plumes of the population are at their widest up to 4300 m and end at 8200.
fn columnTop(w: Column) -> f32 {
  let deficit = coverDeficit(w.bounds.w);
  let fair = fairShare(w);
  let bank = w.layers.x - deficit - 166.0 - 1900.0 * fair * fair;
  let sheet = select(0.0, bankTop(bank), bank > -1150.0);
  let moisture = w.bounds.z - 460.0 * (1.0 - smoothstep(-605.0, 135.0, w.bounds.z)) * (1.0 - smoothstep(0.53, 1.18, w.bounds.y));
  let short = deficit - 553.0 - min(65.0, moisture) - 0.28 * max(0.0, moisture - 65.0);
  let tower = select(0.0, (min(6565.0 - 1.2 * short, 6875.0 - 2.1 * short)) * w.bounds.y, short < 1200.0);
  return min(10700.0, max(max(sheet, tower), max(select(0.0, PAVED_TOP, w.drift.w > 1.0), select(0.0, fairTop(w), fair > 0.0))));
}

// How much of the cloud at a height belongs to the raised middle sheet, 0 to 1.
// Above the reach of the towers there is no other, however weak it may be, if there is one.
fn sheetShare(above: f32, w: Column) -> f32 {
  let alone = smoothstep(-100.0, 300.0, above - columnTop(w)) * smoothstep(RAISED_LEAST, RAISED_LEAST + 150.0, w.layers.z);
  let off = above - w.layers.w;
  return (1.0 - smoothstep(855.0, 1870.0, max(off - stormShare(w) * (1000.0 + 1900.0 * smoothstep(0.3, 0.5, w.storm)), -off)))
    * max(max(alone, stormShare(w)), smoothstep(-940.0, -640.0, w.layers.z)
      * max(1.0 - smoothstep(0.9, 1.4, w.bounds.y), smoothstep(150.0, 500.0, w.layers.z)));
}

// Whether it is a shield, which spreads out evenly. A thinner sheet breaks into tufts.
fn shieldShare(w: Column) -> f32 { return max(smoothstep(250.0, 1050.0, w.layers.z), stormShare(w)); }
// And whether it is that of a great storm.
fn stormShare(w: Column) -> f32 { return step(0.0001, w.storm); }
// A shield scatters the light on more than it holds it back: below one the day is
// grey, not dark. Share of the water that counts on the way of the light.
fn lightLoss(above: f32, w: Column) -> f32 { return 1.0 - 0.35 * sheetShare(above, w) * shieldShare(w); }

// Signed vertical clearance to the nearest moist layer, in metres.
// The middle sheet does not fill the space between it and a lower lid.
fn layerGap(alt: f32, w: Column) -> f32 {
  let tropo = U.uShellDepth / 11000.0;
  let low = max(-alt, alt - columnTop(w) * tropo);
  if (w.layers.z < RAISED_LEAST) { return low; }
  let above = alt - w.layers.w * tropo;
  let reach = raisedReach(w) * tropo;
  return min(low, max(-above - reach.x, above - reach.y));
}

// How far a ray that climbs at this rate stays clear of cloud, judging by how
// high and how low there is any within 1, 4 and 13 patches. ThermalVolume keeps
// that in the last layer, one patch to two by two columns.
fn clearRun(q: vec3f, climb: f32) -> f32 {
  if (U.uIsolated > 0.0) { return 0.0; }
  let size = vec2f(textureDimensions(tForecast, 0));
  let chart = weatherAtlasUV(q);
  ${windowed ? /* wgsl */`let at = vec2i(0.5 * chartUV(chart) * size);
  let columns = max(size.x, U.uForecastWindow.z);` : /* wgsl */`let at = vec2i(0.5 * vec2f(chart.x * size.x, chart.y * (size.y - 1.0) + 0.5));
  let columns = size.x;`}
  let near = textureLoad(tForecast, min(at, vec2i(size) / 2 - 1), 3, 0);
  let r = length(q);
  let height = r - U.uShellBase;
  // Meridians draw together towards the poles.
  let angle = vec3f(1.0, 4.0, 13.0) * (12.56637061 / columns);
  let reach = U.uShellBase * angle * max(vec3f(0.0), length(q.xz) / r - angle);
  let over = height - near.xyz - 485.0;
  let bend = climb * climb - 2.0 * over / r;
  let fall = select(reach, 2.0 * over / max(vec3f(0.00001), sqrt(max(bend, vec3f(0.0))) - climb),
    (bend > vec3f(0.0)) & vec3<bool>(climb < 0.0));
  let above = select(vec3f(0.0), min(reach, fall), over > vec3f(0.0));
  let under = max(0.0, near.w - height - 10.0);
  let below = min(reach.y, 2.0 * under / max(0.00001, climb + sqrt(climb * climb + 2.0 * under / r)));
  return max(below, max(above.x, max(above.y, above.z)));
}

// The last sixteen slices are identical and mip aligned. Sample
// half way between them so even the widest footprint stays in this
// layer. The longitude chart meets a planar cap at each pole.
fn overturning(front: vec3f, width: f32) -> vec2f {
  let n = normalize(front);
  let edge = smoothstep(0.61, 0.88, abs(n.y));
  let scale = U.uShellBase / 138000.0;
  let lod = clamp(log2(max(1.0, width * (1.22 * 320.0 / 138000.0))), 0.0, 3.8);
  var cell = vec2f(0.0);
  if (edge < 1.0) {
    let xy = weatherAtlasUV(n) * vec2f(round(scale * 5.84), scale * 3.14159265);
    cell = textureSampleLevel(uCells, sNoise, vec3f(xy + U.uParcelShift.zy, 0.9), lod).rg;
  }
  if (edge > 0.0) {
    let xy = n.xz * scale + U.uParcelShift.yx;
    cell = mix(cell, textureSampleLevel(uCells, sNoise, vec3f(xy, 0.9), lod).rg, edge);
  }
  return cell;
}

// A shield is nowhere even. The winds draw it out into thick banks and thin veils that
// show what lies below, and tear it. x: how much of it there is, in spreads about its
// mean. y: 0 where it is combed smooth, 1 where it has broken up into tufts.
fn shieldVeil(q: vec3f, w: Column, width: f32) -> vec2f {
  let broad = textureSampleLevel(uDetailNoise, sDetailNoise,
    (cloudRotate1(q) + w.carried) / vec3f(131000.0, 52000.0, 116000.0) + 0.17, thermalLod(width, 26000.0));
  let fine = textureSampleLevel(uDetailNoise, sDetailNoise,
    (cloudRotate2(q) + 7400.0 * (broad.gbr - 0.5)) / vec3f(27000.0, 11500.0, 24000.0) + 0.53, thermalLod(width, 5700.0));
  var hairs = 0.0;
  if (width < 160.0) {
    let hair = textureSampleLevel(uDetailNoise, sDetailNoise,
      (cloudRotate1(q) + 1500.0 * (fine.gbr - 0.5)) / vec3f(13000.0, 3100.0, 11000.0) + 0.29, thermalLod(width, 1500.0));
    hairs = (1.0 - smoothstep(70.0, 160.0, width)) * (1.3 * (hair.r - 0.5) + 1.1 * (hair.g - 0.496) + 0.8 * (hair.b - 0.493));
  }
  return vec2f(4.4 * (broad.r - 0.5) + 2.3 * (broad.g - 0.496) + 2.5 * (fine.r - 0.5) + 1.6 * (fine.g - 0.496) + 1.5 * hairs,
    smoothstep(0.32, 0.58, broad.b + 0.3 * (fine.b - 0.493)));
}
// The heads of tufts are full cloud. A pixel that holds a whole one and the thin air
// round it as well sees no more water there than elsewhere.
fn tuftsSeen(width: f32) -> f32 { return 1.0 - smoothstep(40.0, 170.0, width); }
fn shieldWater(veil: vec2f, seen: f32) -> f32 { return min(1.9, 0.36 * exp2(1.7 * veil.x) * (1.0 + 2.4 * veil.y * seen)); }

// The raised sheet as a column meets it: how moist the air is there, in metres, the
// level of its middle, half its depth, what its lumps add, and how far its top rises
// there or sinks between two heads.
struct Raised { air: f32, middle: f32, half: f32, lump: f32, head: f32 }
// In drier air than this nothing of it condenses.
const RAISED_LEAST: f32 = -700.0;
// How far below and above its level there may be some of it, at most.
fn raisedReach(w: Column) -> vec2f { return vec2f(1150.0, 1350.0) + vec2f(250.0, 850.0) * shieldShare(w) + stormShare(w) * vec2f(200.0, 500.0 + 1900.0 * smoothstep(0.3, 0.5, w.storm)); }
fn raisedAt(q: vec3f, height: f32, w: Column, warp: vec3f, billow: f32, width: f32) -> Raised {
  let storm = stormShare(w);
  if (storm > 0.0) { shieldHere(q, w, width); }
  if (storm < 1.0) { return raisedLayer(q, height, w, warp, billow, width, storm); }
  gTufts = gShield.boil;
  return stormLayer(w);
}
fn stormLayer(w: Column) -> Raised {
  // (the field falls off by a metre on a metre and a half of the way out)
  return Raised(min(1500.0, 0.8 * gShield.rim), w.layers.w + gShield.crest - 1.22 * gShield.half, gShield.half, 0.0, 0.0);
}
fn raisedLayer(q: vec3f, height: f32, w: Column, warp: vec3f, billow: f32, width: f32, storm: f32) -> Raised {
  let up = normalize(q);
  let shelf = q - up * (0.60 * height) + safeZonal(up) * (0.63 * height) + warp * 0.75;
  let grain = textureSampleLevel(uDetailNoise, sDetailNoise,
    cloudRotate2(shelf) / 20400.0, thermalLod(width, 14200.0));
  // Advect the raised cloud street with its parent weather system.
  // Broad moist air behind the crest feeds a connected deck. Ahead
  // of it a crosswind opens channels between the thinner bands.
  // The winds round a low draw it out along their way.
  let drift = cloudRotate1(shelf + 2620.0 * (grain.brg - 0.5)) + w.carried;
  let longWave = textureSampleLevel(uDetailNoise, sDetailNoise,
    drift / vec3f(176000.0, 71000.0, 160000.0), thermalLod(width, 36000.0));
  let shield = smoothstep(250.0, 1050.0, w.layers.z);
  let rough = 1.0 - 0.3 * shield;
  let swell = (0.68 * longWave.r + 0.21 * longWave.g + 0.11 * billow - 0.49)
    * smoothstep(-930.0, -180.0, w.layers.z);
  // The ice of a shield falls out in long fibres. They comb its edge, and through the
  // thinner ones shows what lies below.
  var fibre = 0.0;
  var torn = 0.0;
  var head = 0.0;
  gTufts = 0.0;
  if (shield > 0.0) {
    let comb = textureSampleLevel(uDetailNoise, sDetailNoise,
      drift / vec3f(97000.0, 14500.0, 83000.0), thermalLod(width, 7200.0));
    fibre = shield * (0.62 * comb.r + 0.38 * comb.g - 0.48);
    let veil = shieldVeil(q, w, width);
    torn = shield * (560.0 * veil.x - 330.0);
    gTufts = shield * veil.y;
    // Where it has broken up each part of it rises by itself, into a round head a mile
    // or so across, and clear air sinks between them. (Under the lid of the troposphere
    // they are flat.)
    if (gTufts > 0.0) {
      let bed = textureSampleLevel(uDetailNoise, sDetailNoise,
        (cloudRotate1(shelf) + 1500.0 * (grain.gbr - 0.5)) / 10400.0 + 0.23, thermalLod(width, 5200.0));
      head = gTufts * mix(0.6, 1.0, tuftsSeen(width)) * (1.0 - smoothstep(9700.0, 10800.0, height))
        * dot(bed.gba - vec3f(0.496, 0.493, 0.494), vec3f(1000.0, 700.0, 330.0));
    }
  }
  let air = min(475.0, 0.66 * w.layers.z) + 1.3 * max(0.0, w.layers.z - 720.0) + mix(2910.0, 1700.0, shield) * swell
    + (grain.r + grain.g - 0.99) * 470.0 * rough + 1500.0 * fibre + torn - 288.0;
  let middle = w.layers.w + clamp(((grain.b - 0.5) * 450.0 + 0.51 * dot(warp, up)) * rough + 1210.0 * swell + 420.0 * fibre, -625.0, 615.0);
  let half = mix(136.0, 60.0, shield) + 0.32 * clamp(air, -640.0, 890.0 + 800.0 * shield);
  let layer = Raised(air, middle, half * exp2(2.4 * fibre), (grain.g - 0.5) * (232.0 + 260.0 * shield) * rough, head);
  if (storm <= 0.0) { return layer; }
  let other = stormLayer(w);
  gTufts = mix(gTufts, gShield.boil, storm);
  return Raised(mix(layer.air, other.air, storm), mix(layer.middle, other.middle, storm), mix(layer.half, other.half, storm),
    mix(layer.lump, other.lump, storm), mix(layer.head, other.head, storm));
}
// How dense it is so many metres inside, compared with a tower. It thins out towards
// its edge, a shield only close to it. Where that breaks up, what is left are heads of
// full cloud. The outermost miles of a shield are hardly more than a haze of ice.
fn raisedWater(margin: f32, w: Column, tufts: f32) -> f32 {
  let storm = stormShare(w);
  if (storm >= 1.0) { return stormWater(margin); }
  return mix(layerWater(margin, w, tufts), stormWater(margin), storm);
}
fn stormWater(margin: f32) -> f32 { return 0.02 + 0.98 * smoothstep(-40.0, 60.0 + 0.5 * gShield.half, margin); }
// What the water of the shield has to be there for its depth, against that of a tower.
fn shieldDensity(form: Shield) -> f32 { return form.tau * 24.0 / form.half; }
fn layerWater(margin: f32, w: Column, tufts: f32) -> f32 {
  let whole = smoothstep(-640.0, 127.0, w.layers.z);
  let shield = shieldShare(w);
  let combed = 0.6 * (0.1 + 0.9 * smoothstep(300.0, 1800.0, w.layers.z));
  let heads = 0.52 + 0.78 * smoothstep(300.0, 1500.0, w.layers.z);
  let skin = mix(420.0 + 140.0 * whole + 300.0 * shield, 170.0, tufts);
  return mix(mix(0.3, 0.135, whole), mix(combed, heads, tufts), shield)
    * (mix(0.06 + 0.04 * whole, 0.012, shield) + 0.9 * smoothstep(-40.0, skin, margin));
}
// How much dense cloud it is worth over a place, in metres straight down.
fn raisedDepth(q: vec3f, w: Column, width: f32) -> f32 {
  let storm = stormShare(w);
  var depth = 0.0;
  if (storm > 0.0) { depth = 15.9 * shieldAt(q, w, width).tau * pow(U.uShellDepth / 11000.0, 0.55); }
  if (storm < 1.0) { depth = mix(layerDepth(q, w, width), depth, storm); }
  return depth;
}
fn layerDepth(q: vec3f, w: Column, width: f32) -> f32 {
  let sheet = raisedAt(q, w.layers.w, w, vec3f(0.0), 0.5, width);
  let most = 1.45 * min(sheet.air, 1.36 * sheet.half);
  if (most <= 0.0) { return 0.0; }
  // (between the heads there is a third less)
  let seen = tuftsSeen(width);
  let tufts = gTufts * seen;
  var water = (raisedWater(0.17 * most, w, tufts) + raisedWater(0.5 * most, w, tufts)
    + raisedWater(0.83 * most, w, tufts)) * (1.0 - 0.35 * tufts);
  let shield = shieldShare(w);
  if (shield > 0.0) { water *= mix(1.0, shieldWater(shieldVeil(q, w, width), seen), shield); }
  let ice = smoothstep(4235.0, 6710.0, w.layers.w);
  return 0.25 * water * (1.0 - 0.45 * ice) * 1.9 * sheet.half * (U.uShellDepth / 11000.0);
}
// What it sends back of the light, compared with a deep cloud: little where it is
// thin, unless there is cloud below that does so. lower: how much of that there is right
// below, w tells of the country round it. slant: the cosines to the zenith of the view
// and of the way to the star, taken together. Along a thin sheet one sees far more of
// it than from straight above.
fn raisedGlow(optical: f32, w: Column, lower: f32, slant: f32) -> f32 {
  let own = 0.15 * optical / (clamp(slant, 0.35, 2.0) + 0.15 * optical);
  let below = 0.08 + 0.52 * mix(smoothstep(0.2, 0.95, w.bounds.w), lower, 0.6);
  return (own + (1.0 - own) * (1.0 - own) * below / (1.0 - own * below)) / 0.72;
}

// The field of the last thermalShape() before dry air cut into it. That one falls
// off slowly to all sides, so it tells how far away the next cloud is at least.
var<private> gParent: f32 = 0.0;
// And how many metres it is to the raised sheet at least, which is not in that field.
var<private> gRaised: f32 = 0.0;
// How much of the cloud there is of that sheet, not of what rises from below. 0 to 1.
var<private> gAfloat: f32 = 0.0;
// How far the shield at the last raisedAt() has broken up into tufts.
var<private> gTufts: f32 = 0.0;
// The shield of a great storm at the last raisedAt(). A sample asks for it twice.
var<private> gShield: Shield;
var<private> gShieldAt: vec4f = vec4f(0.0);
fn shieldHere(q: vec3f, w: Column, width: f32) {
  let place = vec4f(q, width);
  if (all(gShieldAt == place)) { return; }
  gShieldAt = place;
  gShield = shieldAt(q, w, width);
}
// How far the last vapourInColumn() was in the smooth part of one, 0 to 1.
var<private> gSmooth: f32 = 0.0;
// Share of the water at the last vapourInColumn() that hides what is behind it.
var<private> gSheer: f32 = 1.0;
// How deep the last place of vapourInColumn() lay in the folded cloud, in metres.
var<private> gBody: f32 = 0.0;
// How much the clouds here are a wide sheet, not towers that stand by themselves.
fn deckShare(w: Column) -> f32 { return (1.0 - fairShare(w)) * smoothstep(600.0, 1300.0, w.layers.x - w.bounds.z); }
// And how much of a sheet without any towers: only that has flat parts.
fn flatShare(w: Column) -> f32 { return (1.0 - fairShare(w)) * smoothstep(1500.0, 2200.0, w.layers.x - w.bounds.z); }

// Signed metres to the shared, warped updraft (positive inside).
fn thermalShape(q: vec3f, w: Column, width: f32) -> f32 {
  let tropo = U.uShellDepth / 11000.0;
  let height = (length(q) - U.uShellBase - w.bounds.x) / tropo;
  let deficit = select(coverDeficit(w.bounds.w), 0.0, U.uIsolated > 0.0);
  let paved = pavedShare(w);
  if (height < 0.0 || height > 10950.0 || (w.bounds.z - deficit < -1410.0 && paved <= 0.0 &&
      w.layers.x - deficit < -1150.0 && w.layers.z < RAISED_LEAST)) {
    gParent = -1200.0;
    gAfloat = 0.0;
    gRaised = 1.0e6;
    return -1200.0;
  }
  var deck = -4200.0;
  if (paved > 0.0) {
    let made = pavingAt(q, paved, width);
    let foot = 184.0 + 225.0 * w.bounds.y;
    let over = 0.95 * (foot + made.rise - height);
    let side = pavedSide(made);
    let join = max(0.0, 160.0 - abs(over - side));
    deck = min(over, side) - join * join / 640.0;
    if (paved >= 0.7) {
      gParent = deck + 60.0;
      gAfloat = 0.0;
      gRaised = 1.0e6;
      return min(deck, 4.0 * (height - foot));
    }
    deck = min(deck, 4.0 * (height - foot));
  }
  let fair = fairShare(w);
  let up = normalize(q);
  let east = safeZonal(up);
  let n0 = cloudRotate1(q);
  let n1 = cloudRotate2(q);
  // Stretch the convective column above the mixed layer. Little
  // cumuli stay under its lid while the stronger plumes accelerate
  // through it and spread out beneath the tropopause.
  let cap = smoothstep(6550.0, 10800.0, height);
  let speed = min(w.bounds.y, 1.0) + max(0.0, w.bounds.y - 1.0) * smoothstep(0.0, 3600.0, height);
  let z = height / speed + cap * 2460.0;
  let billow = textureSampleLevel(uDetailNoise, sDetailNoise, n1 / 16800.0, thermalLod(width, 8400.0));
  let roll = textureSampleLevel(uNoise, sNoise, n0 / 6150.0 + 0.082 * (billow.arg - 0.5), thermalLod(width, 6150.0));
  let warp = (billow.rgb - 0.5) * 640.0 + (roll.arg - 0.5) * 330.0;
  let v = z + dot(warp, up);
  var d: f32;
  var root: f32;
  var layer = -4200.0;
  var parent = -4200.0;
  var lifted = -4200.0;
  var scraps = -4200.0;
  var apart = -4200.0; // from them, at least
  gRaised = 1.0e6;
  if (U.uIsolated > 0.0) {
    let delta = q - U.uStudyAxis * U.uShellBase;
    let ax = normalize(safeZonal(U.uStudyAxis));
    let ay = cross(U.uStudyAxis, ax);
    let xy = vec2f(dot(delta + warp, ax), dot(delta + warp, ay));
    d = min(parcel(xy / 14336.0 + 0.5, v, width), 6100.0 - length(xy)) - 45.0;
    root = 145.0;
  } else {
    root = 184.0 + 225.0 * w.bounds.y;
    var base = -1200.0;
    let lid = 1.0 - smoothstep(0.39, 1.16, w.bounds.y);
    let bank = w.layers.x - deficit - 166.0 - 1900.0 * fair * fair;
    let bankPossible = bank > -1150.0 && height < 3750.0;
    // Above a short plume only the elevated layer can contribute.
    // Avoid the second spherical projection in those columns.
    d = -1200.0;
    // Nor is there anything else over the highest heads. It is as far down to them.
    let over = height - columnTop(w);
    let heads = over < 250.0;
    if (!heads) { d = -420.0 - over; }
    let spread = smoothstep(1.13, 1.71, w.bounds.y) * smoothstep(2780.0, 7810.0, height);
    // Carried much farther than this, neighbouring air would part so fast that
    // the towers were drawn out into straight walls.
    let kind = dot(w.drift.xyz, vec3f(0.62, 0.55, 0.56)) / 6500.0;
    let anchor = q + warp + east * ((0.29 - 0.15 * w.bounds.y) * height - 714.0 * spread) + 0.33 * w.drift.xyz;
    var herd = vec4f(0.0);
    var poor = 0.0;
    var gone = 0.0;
    var lace = 0.0;
    if (heads && (fair > 0.0 || (w.bounds.y < 1.3 && w.bounds.w < 0.95))) {
      let turn = thriving(q, w, width);
      lace = fairLace(turn);
      herd = (turn - vec4f(0.5, 0.496, 0.493, 0.494)) * 5.0;
      let luck = 0.35 * herd.g + 0.65 * herd.b + 0.4 * herd.a;
      poor = 430.0 * (1.0 - smoothstep(-0.7, 1.0, luck)) * (1.0 - smoothstep(0.95, 1.3, w.bounds.y)) * (1.0 - smoothstep(0.7, 0.95, w.bounds.w));
      // (the scraps reach out some way from there, and end)
      gone = 560.0 * (1.0 - smoothstep(-0.75, 0.15, luck));
    }
    if (heads && fair > 0.0) {
      let z = height / fairRise(w) + 0.6 * dot(warp, up);
      d = planetParcels(anchor, max(z, 640.0), width, 0.0, FAIR_SIZE, kind)
        + fairFeed(w.layers.x - deficit) + lace + deficit - 300.0 * (1.0 - fair) - poor;
      let feed = scrapFeed(w);
      if (feed > SCRAP_LEAST && height < SCRAP_TOP && gone < 540.0 && d < deficit + 150.0) {
        let rise = height - root + 60.0;
        let dip = 0.5 * dot(warp, up);
        scraps = planetParcels(anchor, max(640.0 + (rise + 0.4 * dip) / SCRAPS.y, 640.0), width, 0.0, SCRAPS.x, 1.7 * kind + 0.4)
          + feed + 95.0 * (0.9 * herd.b + 0.5 * herd.g + 0.7 * herd.a) - 60.0;
        // (the smallest keep to the larger ones)
        if (rise < 355.0 && scraps > -300.0) {
          scraps = max(scraps, planetParcels(anchor, max(640.0 + (rise + 0.2 * dip) / SCRAPS.w, 640.0), width, 0.0, SCRAPS.z, 2.3 * kind + 0.9)
            + feed + 90.0 * (0.8 * herd.b + 0.6 * herd.a - 0.5 * herd.g) - 65.0 - 2.0 * max(0.0, -230.0 - scraps));
        }
        let closing = 1.5 * max(0.0, height - 530.0) + gone;
        // (higher up it is known how far below the smallest end)
        apart = max(scraps, 85.0 - rise) - closing;
        scraps -= closing;
      }
    }
    if (heads && fair < 1.0 && (v < 8530.0 || bankPossible)) {
      let head = smoothstep(2480.0, 5510.0, v);
      // Below their widest part the clouds go straight down to where the rising
      // air condenses. That level is the same for all and cuts them off flat.
      base = planetParcels(anchor, max(v, 640.0) + 679.0 * head, width, min(w.drift.w, 1.0), 1.0, kind);
      let moisture = w.bounds.z - 460.0 * (1.0 - smoothstep(-605.0, 135.0, w.bounds.z)) * (1.0 - smoothstep(0.53, 1.18, w.bounds.y));
      let feed = mix(moisture, min(65.0, moisture) + 0.28 * max(0.0, moisture - 65.0),
        smoothstep(1220.0, 3530.0, v));
      // Dry air wears a tower down from its head. Its foot, where the moist air rises, is
      // the last to go, or it would be left hanging in the sky in lumps.
      let short = max(0.0, deficit - moisture);
      let tower = base + feed - poor + short * (0.4 - 0.7 * smoothstep(700.0, 3800.0, v)) - 24.0 + 625.0 * w.drift.w * max(0.0, 1.0 - w.drift.w)
        + 190.0 * spread + 211.0 * head - lid * 155.0
        // (what feeds a sheet is seldom seen below it)
        - 330.0 * smoothstep(-300.0, 900.0, w.layers.x - w.bounds.z) * (1.0 - smoothstep(500.0, 1300.0, height));
      d = max(d, min(tower, min((7460.0 - v) * 0.86, 10020.0 - height + 1.3 * dot(warp, up))));
    }
    // The undulating top and base of the deck bracket the moist air.
    // Large closed cells meet each other below it. A weaker bank
    // separates into open rings with clear sky visible between them.
    if (heads && bankPossible) {
      let floor = q - up * (0.53 * height) + 0.80 * warp;
      let eddies = textureSampleLevel(uDetailNoise, sDetailNoise,
        cloudRotate2(floor) / 42500.0, thermalLod(width, 12160.0));
      // A wide cone no longer resolves the narrow downdrafts between
      // cells. Attenuate the subpixel rolls and retain the condensed
      // column of the parent bank, without relocating cell centres.
      let broad = smoothstep(500.0, 1600.0, width);
      let cellCore = mix(eddies.g, eddies.r, 0.68 - 0.21 * broad);
      // A moist mixed layer overturns in patches. Wide rising cells
      // lean into the dry return flow at the seams. Stretch and bunch
      // nearby cells together under the same temperature inversion.
      let sheet = textureSampleLevel(uDetailNoise, sDetailNoise,
        cloudRotate1(floor + 4600.0 * (eddies.rag - 0.5)) / vec3f(162000.0, 74000.0, 136000.0), thermalLod(width, 63000.0));
      let mixCell = 0.63 * cellCore + 0.23 * sheet.r + 0.14 * sheet.g;
      let plume = smoothstep(0.25, 0.77, mixCell);
      let seam = 1.0 - smoothstep(0.24, 0.47, mixCell);
      let pocket = 2100.0 * (plume - 0.49) - 700.0 * seam;
      // The clefts lean with the shear and wander on their way up. Left upright
      // they are walls, and one seen edge on cuts the sky along a ruler.
      let flow = floor + 0.15 * w.drift.xyz + 5530.0 * (sheet.rba - 0.5) + 1880.0 * (eddies.rag - 0.5)
        + 1.7 * warp + east * (0.3 * height);
      var cell = overturning(flow, width);
      // (the wall between two of them is a plane. The eddies fray it, or it stands there
      // like a folded sheet of paper)
      cell.x = max(0.0, cell.x + (1.0 - broad) * (0.5 * (roll.b - 0.5) + 0.4 * (roll.a - 0.48)));
      let boundary = 1.0 - smoothstep(0.0, 0.33, cell.x);
      let core = 0.62 * cell.y + 0.38 * cell.x;
      let closed = (core - 0.55) * 1120.0 - boundary * 790.0;
      let openCell = (boundary - 0.52) * 570.0 + (0.50 - core) * 830.0;
      let regime = smoothstep(-30.0, 695.0, bank + 0.36 * pocket);
      let circulation = (1.0 - 0.90 * broad) * mix(openCell, closed, regime);
      // In some parts the layer stays flat under its lid: a low deck of closed cells.
      let level = flatShare(w) * smoothstep(350.0, 1000.0, bank) * (1.0 - smoothstep(0.44, 0.57, sheet.r));
      let ridge = 0.95 * pocket + 1.6 * circulation;
      // Its top is a crowd of round heaps, each a kilometre or so across.
      // (where it is deep they boil up in one place and lie low in the next, some miles
      // on. A small bank would turn into a bunch of balls)
      let deep = smoothstep(300.0, 1300.0, bank);
      let boil = mix(1.0, mix(0.5, 1.7, smoothstep(0.40, 0.60, 0.6 * sheet.b + 0.4 * eddies.b)), deep);
      // (and on the crown of a cell they stand high, on its flanks they are small)
      let heaps = boil * mix(1.0, mix(0.35, 1.45, smoothstep(0.3, 0.75, core)), 1.0 - broad) * (950.0 * (billow.b - 0.493) + 420.0 * (billow.a - 0.494));
      var ceiling = 750.0 + 0.48 * clamp(bank, -620.0, 2100.0) + lid * 277.0
        + ridge + 351.0 * (billow.r - 0.5) + heaps;
      // (none reaches past the height that columnTop() reckons for its bank. Cut off there,
      // the tallest would end in tables)
      let open = bankTop(bank) - 870.0;
      ceiling = min(ceiling, open) + 800.0 * (1.0 - exp(-max(ceiling - open, 0.0) / 800.0));
      // (and its edge is made of them, not drawn with one line)
      // (it closes in one place and breaks up in the next)
      let spare = level * min(200.0, 2300.0 * (0.45 * sheet.b + 0.55 * eddies.b - 0.5) - 120.0);
      // (its lid cuts off what is high. It does not fill the gaps)
      ceiling = mix(ceiling, min(ceiling, 880.0 + 0.12 * clamp(bank, -620.0, 2100.0) + 0.25 * heaps + 0.04 * ridge - 170.0 * boundary), level);
      let clearance = bank + spare + pocket + 0.06 * base + (1.0 - 0.5 * level) * circulation
        + (1.0 - broad) * deep * (0.9 * heaps + 420.0 * (roll.g - 0.51));
      // The moist layer tapers away from the rising centre towards a
      // drier periphery, leaving a broad cap and a flatter ragged base.
      let foot = 204.0 - 0.20 * ridge + 0.3 * clamp(650.0 - clearance, 0.0, 1100.0);
      let radius = (ceiling - foot) * 0.5;
      let offset = height - (foot + radius);
      // (rounded towards its top. Down from there it stands on its base, or one would look
      // in under it from above)
      let side = clearance - 39.0 - 0.64 * offset * offset / max(200.0, radius) * select(0.12, 1.0, offset > 0.0);
      let top = radius - abs(offset);
      let shoulder = max(0.0, 510.0 - abs(side - top));
      layer = (0.98 + 0.64 * broad) * (min(side, top) - shoulder * shoulder / 2040.0)
         + (1.0 - broad) * (215.0 * (roll.g - 0.51) + 166.0 * (billow.a - 0.5)
           // (thin at its edge, it is torn there)
           + (1.0 - smoothstep(150.0, 900.0, clearance)) * (420.0 * (roll.b - 0.5) + 380.0 * (roll.a - 0.48)))
         + 42.0 * broad;
    }
    parent = max(parent, layer + 55.0);
    if (w.layers.z > RAISED_LEAST) {
      let above = height - w.layers.w;
      if (above > -2310.0 && above < max(2310.0, raisedReach(w).y)) {
        let sheet = raisedAt(q, height, w, warp, billow.r, width);
        let band = min(1.44 * (0.68 * sheet.half + height - sheet.middle),
          1.42 * (1.22 * sheet.half + sheet.head - height + sheet.middle));
        lifted = 1.45 * min(sheet.air, band) + sheet.lump;
        // It needs both its level and moist air, and that changes slowly on the way.
        // (but the next head may be taller than this one)
        gRaised = max(0.0, max(mix(3.0, 0.6, smoothstep(0.0, 0.02, w.storm)) * (-290.0 - 0.7 * max(sheet.lump, 0.0) - sheet.air), -0.56 * band - 160.0 - 0.8 * (853.0 * gTufts - sheet.head)));
      } else {
        let reach = raisedReach(w);
        gRaised = max(0.0, max(-above - reach.x, above - reach.y));
      }
    }
  }

  // (the scraps are narrow, but as far from here as their own field tells)
  gParent = max(max(d - deficit + 120.0, parent), -425.0 - 1.6 * max(0.0, -150.0 - apart));
  d = max(d, scraps - max(0.0, -90.0 - scraps) + deficit);
  // Descending clear air winds between plumes as they rise. Stretch
  // its coordinate along gravity and shear it downwind independently of
  // the heads. A wide cut can reach the roots, a weak one just dimples
  // the outer wall. Preserve the sign through the soft intersection.
  if (d - deficit > -545.0) {
    let sink = q - up * (0.53 * height) + east * (0.21 * height) - 0.73 * warp;
    let trough = textureSampleLevel(uDetailNoise, sDetailNoise,
      cloudRotate1(sink) / 12400.0, thermalLod(width, 8192.0));
    let dry = 0.77 * trough.r + 0.23 * (1.0 - trough.g) + 0.23 * (billow.a - 0.5);
    let cleft = 3290.0 * (0.644 - dry) + 330.0 * (roll.b - 0.5);
    let join = max(0.0, 248.0 - abs(d - cleft));
    d = min(d, cleft) - join * join / 992.0;
  }
  d += 250.0 * (roll.a - 0.48);
  d = min(d, 1.6 * (height - root) + (roll.a - 0.46) * 70.0);
  let water = d - deficit;
  gAfloat = smoothstep(-160.0, 160.0, lifted - max(layer, water));
  let stratus = max(layer, lifted) + 101.0 * (roll.a - 0.46);
  let link = max(0.0, 193.0 - abs(water - stratus));
  d = max(water, stratus) + link * link / 772.0;
  // Nothing condenses this far outside a free cloud. Fall off faster from there on,
  // so that a ray sees sooner how much clear air lies around it.
  d -= fair * max(0.0, -245.0 - d);
  if (paved > 0.0) {
    gParent = max(gParent, deck + 60.0);
    d = max(d, deck);
  }
  return min(d, height - 65.0);
}

fn encodeParcel(metres: f32) -> f32 {
  return sat(0.5 + metres / 1344.0);
}

// Keep the condensed interior intact. Smaller folds are evaluated at
// their actual world position, even on the short ray towards the star.
fn vapourInColumn(q: vec3f, field: f32, width: f32, column: Column) -> f32 {
  var d = (field - 0.5) * 1344.0;
  gSheer = 1.0;
  gSmooth = 0.0;
  let unfolded = d;
  gBody = d;
  // Eddies carry a calm sheet farther than free clouds, which they only fold.
  let sheeted = 1.0 - fairShare(column);
  let calm = sheeted * smoothstep(-300.0, 900.0, column.layers.x - column.bounds.z);
  if (d < mix(-245.0, -413.0, smoothstep(0.0, 0.1, calm))) { return 0.0; }
  let deck = deckShare(column);
  // Under a lid no dry air gets into it from above. It is worn only where it is thin.
  let closed = smoothstep(0.0, 0.4, pavedShare(column));
  // From afar the skin of a sheet is even. Close by it is as finely folded as any cloud.
  let evened = calm * smoothstep(8.0, 30.0, width);
  let n0 = cloudRotate1(q);
  let n1 = cloudRotate2(q);
  let height = (length(q) - U.uShellBase) / U.uShellDepth;
  // Eddy size is limited by the distance to the condensation level.
  // Evaporation can eat into the exposed sides but only a deep slot in
  // the primary field can pierce an entire layer of saturated air.
  // In a calm sheet they are weak, in the free clouds of a fair day as strong as
  // in any tower.
  let shallow = (1.0 - smoothstep(0.155, 0.32, height)) * mix(0.1, 1.0, calm);
  let canopy = shallow * smoothstep(0.05, 0.155, height);
  // A cold sheet of suspended condensate has lower optical depth
  // and weaker overturning than an active updraft at the same height.
  var shelf = 0.0;
  if (height > 0.24 && U.uIsolated <= 0.0) {
    shelf = sheetShare(11000.0 * (height - column.bounds.x / U.uShellDepth), column);
  }
  // A shield holds its water evenly. What is thick or thin there spans many kilometres.
  // The folds of its skin are too faint to be seen from afar.
  let even = shelf * shieldShare(column);
  // A sheet lies smooth under its lid, and the condensation level cuts every
  // cloud off flat. In between its rim is as ragged as any.
  let above = (height * U.uShellDepth - column.bounds.x) * 11000.0 / U.uShellDepth;
  let still = sheeted * smoothstep(400.0, 1800.0, column.layers.x - column.bounds.z) * smoothstep(300.0, 1000.0, above);
  let root = 204.0 + 225.0 * column.bounds.y;
  // (a small cloud of a fair day is worn from its foot up)
  let free = 1.0 - sheeted;
  let rise = smoothstep(mix(root - 60.0 * free, 100.0, calm), mix(root + 260.0 - 170.0 * free, 480.0, calm), above);
  // The eddies fold a sheet less than a tower. But a shield is so much steeper there, as
  // the field goes, that they have to push harder, or it lies there like plaster.
  var veil = vec2f(1.0, 0.0);
  let storm = stormShare(column);
  if (even > 0.0) {
    var there = vec2f(0.0);
    if (storm < 1.0) { let layer = shieldVeil(q, column, width); there = vec2f(shieldWater(layer, tuftsSeen(width)), layer.y); }
    if (storm > 0.0) {
      shieldHere(q, column, width);
      there = mix(there, vec2f(shieldDensity(gShield), gShield.boil), storm);
      gSmooth = even * storm * (1.0 - gShield.boil);
      gSheer = mix(1.0, shieldSheer(gShield.tau), gSmooth);
    }
    veil = mix(veil, there, even);
  }
  // The outer part of a great shield is an even haze of ice at any distance.
  let hazy = storm * even > 0.95 && veil.y < 0.02;
  let plain = hazy || (even > 0.95 && width > 150.0);
  let turnover = (1.0 - 0.42 * shelf + even * mix(0.2 - 0.5 * storm, 2.4 - 0.9 * storm, veil.y)) * (1.0 - 0.51 * shallow - 0.205 * canopy) * (1.0 - 0.45 * still);
  var fold = vec4f(0.5);
  var head = 0.0;
  if (width < 920.0) {
    // A cached grid carries only the updraft. Roll the skin at the
    // actual query point even when the light travels on a coarser grid.
    fold = textureSampleLevel(uDetailNoise, sDetailNoise,
      n1 / 4230.0, thermalLod(width, 3020.0));
    // The actively condensing flank tends to roll as a whole. Fine
    // scud collects in the cooler gaps and in decaying lower air.
    let loft = smoothstep(0.04, 0.42, height);
    head = smoothstep(0.23, 0.91, loft * 0.71 + 0.97 * (fold.r - 0.31) + 0.29 * (fold.a - 0.5));
    if (veil.y > 0.0 && width < 400.0) {
      // The heads of a tufted sheet are made of puffs, with clefts between them.
      let cleft = veil.y * (1.0 - smoothstep(0.2, 0.42, fold.g)) * (1.0 - smoothstep(130.0, 400.0, width));
      d -= 200.0 * cleft;
    }
    // Lumps grow on a cloud. In the clear air beside it they would be crumbs.
    let lump = 500.0 * churn(fold) + 180.0 * (fold.r - 0.5) + 84.0 * (fold.a - 0.46);
    // (they are small in the flat parts of a sheet)
    let flat = flatShare(column);
    d += lump * (1.0 - 0.7 * flat * (1.0 - smoothstep(700.0, 1500.0, above))) * select(1.0, mix(smoothstep(-330.0, -60.0, d), 1.0, calm), lump > 0.0)
      * (1.0 - smoothstep(325.0, 920.0, width)) * (1.0 - 0.24 * head) * turnover * mix(0.16 + 0.14 * calm, 1.0, rise);
  }
  gBody = d;
  // The heads of a sheet are crowds of round knobs with sharp clefts between them.
  // Smoothed over, they would look like melting snow. In the clear air none grow.
  let knobs = deck * (1.0 - smoothstep(40.0, 110.0, width)) * (1.0 - shelf) * smoothstep(500.0, 1400.0, above)
    // (where the sky is half open their heads are fewer, and large and round)
    * mix(0.3, 1.0, smoothstep(0.6, 1.0, column.bounds.w));
  if (d < -max(select(256.0 - 92.0 * head, 131.0, knobs > 0.999), min(362.0, width * 1.15))) { return 0.0; }
  // Young updrafts have a narrow, wet edge. In the lower, mixing air
  // a broader range of partial condensation leaves a dilute trail.
  let age = sat(0.33 + 0.57 * smoothstep(0.065, 0.40, height)
    + 0.59 * (fold.r - 0.5) + 0.21 * (fold.g - 0.5));
  var wet = smoothstep(0.25, 0.73, 0.65 * fold.r + 0.35 * fold.g);
  let vertical = normalize(q);
  if (abs(d) < 510.0 && width < 360.0 && !plain) {
    // Diverging air at the head rolls its smaller plumes outwards.
    // Carry part of each turn to the next scale. Don't distribute the
    // smallest bubbles uniformly over the entire visible surface.
    let eddy = cross(vertical, fold.rbg - 0.5);
    let shear = eddy * 184.0 + vertical * (fold.g - 0.5) * 157.0;
    var small = textureSampleLevel(uDetailNoise, sDetailNoise,
      (n0 + cloudRotate1(shear)) / 1980.0, thermalLod(width, 1180.0));
    let deflect = cross(vertical, small.rbg - 0.5);
    var turn = textureSampleLevel(uDetailNoise, sDetailNoise,
      (n1 + cloudRotate2(0.52 * shear - deflect * 99.0)) / 875.0, thermalLod(width, 522.0));
    let curled = smoothstep(0.24, 0.80, 0.72 * small.r + 0.28 * turn.g);
    wet = mix(wet, curled, 0.66 * (1.0 - smoothstep(280.0, 510.0, abs(d))));
    let relief = turnover * (1.0 - 0.35 * evened) * (1.0 - 0.5 * still) * mix(0.25 + 0.45 * calm, 1.0, rise) * mix(1.06, 0.91, age) * (1.0 - 0.43 * head) * (1.0 - smoothstep(165.0, 360.0, width));
    small.g = mix(small.g, small.g * (2.0 - small.g) - 0.23, deck);
    turn.g = mix(turn.g, turn.g * (2.0 - turn.g) - 0.23, deck);
    let bead = 386.0 * churn(small) + 145.0 * (small.r - 0.5)
      + mix(1.27, 0.61, curled) * (175.0 * churn(turn) + 66.0 * (turn.r - 0.5)) - 120.0 * knobs;
    // (they grow on the cloud and leave the clear air beside it as it is)
    d += mix(relief, 1.8, knobs) * bead * select(1.0, mix(smoothstep(-230.0 + 100.0 * knobs, -30.0 + 50.0 * knobs, d), 1.0, calm * (1.0 - knobs)), bead > 0.0);
    gBody = d;
  }
  let blur = min(475.0, (0.92 + 0.23 * smoothstep(18.0, 133.0, width)) * width);
  if (d < -max(117.0 - 36.0 * head, blur)) { return 0.0; }
  // Partially evaporated fingers of downdraught wrap around the wet
  // core. Their boundaries and their optical depth are fixed in the
  // same wind frame. A camera entering the core sees real extinction.
  var water = 1.0;
  if (width < 400.0 && (!plain || (hazy && width < 150.0))) {
    let ribbon = n0 + cloudRotate1(vertical * (215.0 * (fold.g - 0.5))
      - 205.0 * cross(vertical, fold.rag - 0.5));
    let slot = textureSampleLevel(uDetailNoise, sDetailNoise,
      ribbon / 2970.0, thermalLod(width, 1830.0));
    let evaporation = 0.67 * slot.r + 0.26 * slot.g + 0.07 * slot.a
      + 0.245 * (0.50 - wet) + 0.20 * (0.62 - age) - 0.105 * head - 0.085 * canopy + 0.023 * shallow;
    let resolve = 1.0 - smoothstep(128.0, 400.0, width);
    let dry = smoothstep(0.39, 0.70, evaporation) * (1.0 - 0.47 * canopy * smoothstep(40.0, 340.0, d)) * (1.0 - 0.5 * even)
      * (1.0 - 0.8 * closed * smoothstep(0.0, 180.0, d));
    water = mix(1.0, 0.011 + 0.989 * (1.0 - dry) * (1.0 - dry), resolve);
    let breach = 1770.0 * (0.648 - evaporation + 0.225 * canopy) + 217.0 * (fold.r - 0.5) + 600.0 * closed + (560.0 + 500.0 * storm * (1.0 - veil.y)) * even;
    let join = max(0.0, 95.0 - abs(d - breach));
    d = mix(d, min(d, breach) - join * join / 380.0, resolve);
  }
  // At altitude, colder filaments reach the mixed-phase layer
  // with less liquid water. Let light enter the shelf more deeply.
  let ice = smoothstep(0.385, 0.61, height) * select(1.0, 0.0, U.uIsolated > 0.0);
  // (the rim of a sheet is sharp in one place and goes out in a haze in the next. Close
  // by it is made of wisps that one can tell apart, and an even haze would be fog)
  let soft = deck * smoothstep(1.5, 5.0, width) * (1.0 - smoothstep(35.0, 95.0, width));
  let limit = mix(112.0 + (95.0 + 76.0 * smoothstep(12.0, 25.0, width)) * soft * max(flatShare(column), smoothstep(500.0, 1400.0, above)), 19.0, sat(0.55 * age + 0.58 * wet)) + 63.0 * ice;
  if (d < -max(114.0 - 33.0 * head, blur)) { return 0.0; }
  // A dissolving parcel leaves dilute condensate in its wake. Sample
  // the broader envelope before curling the fine boundary, so that the
  // last few metres of a tendril cannot extinguish the entire sky at once.
  let margin = d;
  gBody = d;
  let amount = water;
  if (width < 95.0 && d < limit + 140.0 && !hazy) {
    let swirl = textureSampleLevel(uDetailNoise, sDetailNoise,
      n1 / 1160.0, thermalLod(width, 1160.0));
    let stream = cross(vertical, swirl.rbg - 0.5) * 54.0;
    let lift = vertical * (swirl.g - 0.5) * 68.0;
    let a = textureSampleLevel(uDetailNoise, sDetailNoise,
      (n0 + cloudRotate1(stream + lift)) / 389.0, thermalLod(width, 389.0));
    let b = textureSampleLevel(uDetailNoise, sDetailNoise,
      (n1 + cloudRotate2(0.53 * stream - 21.0 * cross(vertical, a.rgb - 0.5))) / 159.0,
      thermalLod(width, 159.0));
    let fineSkin = 1.0 - smoothstep(38.0, 95.0, width);
    let mixing = (1.0 - 0.4 * evened) * (1.0 - 0.26 * shallow) * (1.0 - 0.28 * head) * (0.79 + 0.43 * (1.0 - wet) + 0.47 * (swirl.r - 0.50)) * mix(1.1, 0.84, age);
    d += (1.0 + 0.3 * soft) * fineSkin * (131.0 * churn(a) + 63.0 * (a.r - 0.5) + 78.0 * churn(b) + 31.0 * (b.r - 0.5))
      * mixing;
    // Water content follows the filaments winding round each little
    // thermal. Only entrained air dries out at this scale. Deeper water
    // stays continuous even when seen from metres away.
    let exterior = 1.0 - smoothstep(limit + 15.0, limit + 134.0, d);
    let pockets = 0.41 * (a.g - 0.49) + 0.36 * (a.r - 0.50) + 0.29 * (b.g - 0.50)
       + 0.17 * (b.r - 0.50) + 0.24 * (wet - 0.5);
    let fog = smoothstep(-0.109, 0.116, pockets);
    water *= mix(1.0, 0.045 + 1.39 * fog, fineSkin * exterior * (1.0 - 0.29 * head));
    if (width < 12.0) {
      let c = textureSampleLevel(uDetailNoise, sDetailNoise,
        q / 63.0 + (b.brg - 0.5) * 0.093, thermalLod(width, 63.0));
      d += (churn(c) * 62.0 + (c.r - 0.5) * 26.0) * (1.0 - smoothstep(3.0, 12.0, width)) * mixing;
      water *= 1.0 + 1.09 * (c.r + 0.55 * c.g - 0.775) * (1.0 - smoothstep(3.0, 12.0, width)) * exterior;
    }
  } else if (width < 2.6) {
    // Deep inside and close to the eye. Thicker and thinner billows drift by,
    // or the way through a cloud would be one even grey.
    let a = textureSampleLevel(uDetailNoise, sDetailNoise, n0 / 389.0, 0.0);
    let b = textureSampleLevel(uDetailNoise, sDetailNoise, n1 / 159.0 + 0.1 * a.gbr, 0.0);
    let pockets = 0.55 * (a.r - 0.5) + 0.4 * (a.g - 0.49) + 0.35 * (b.g - 0.5) + 0.2 * (b.r - 0.5);
    let reach = (1.0 - smoothstep(1.9, 2.6, width)) * smoothstep(limit + 140.0, limit + 260.0, d);
    water *= mix(1.0, 0.05 + 1.3 * smoothstep(-0.1, 0.14, pockets), reach);
  }
  // A cone touching the outside of an opaque bank should not gain a
  // fully opaque pixel just because its chord is hundreds of metres long.
  let bias = blur * 0.27 * smoothstep(19.0, 160.0, width);
  let drying = 1.0 - smoothstep(0.11, 0.79, head);
  let edge = drying * (0.117 + 0.883 * (1.0 - smoothstep(0.15, 0.275, height)))
    * (1.0 - smoothstep(3.0, 27.0, width));
  let core = smoothstep(-blur + bias, limit + blur + bias + 29.0 * edge, d);
  let outer = smoothstep(-63.0 - blur + bias, limit + blur + bias + 99.0, margin);
  water = mix(water, amount, 0.36 * edge);
  let cloudy = mix(core, outer, 0.32 * edge);
  // Where a shield gives out it is a haze with lumps in it. They would else be cut from
  // full cloud, like holes in paper.
  let tufts = veil.y * tuftsSeen(width);
  let depth = mix(margin, min(margin, unfolded + mix(130.0, 420.0, tufts)), even);
  // Air condenses more water the higher it has risen: a small cloud is faint at its foot
  // and dense in its crown, and the smallest are hardly more than mist. (of a tower the
  // eye sees that only from afar)
  let slight = max(0.75 * free, smoothstep(14.0, 40.0, width) * (1.0 - smoothstep(1500.0, 4000.0, column.bounds.z + 900.0 * column.bounds.y)));
  water *= mix(1.0, 0.14 + 0.86 * smoothstep(root - 60.0, root + 850.0, above), (1.0 - shelf) * (1.0 - calm) * slight);
  // The flat parts of a sheet are thin, and so is one that is about to dissolve: from
  // above the ground shows through.
  // (not a closed deck: that one has its full depth from end to end)
  let settled = flatShare(column) * (1.0 - shelf) * (1.0 - closed);
  if (settled > 0.0) {
    let bank = column.layers.x - coverDeficit(column.bounds.w) - 166.0;
    let fray = 1.0 - smoothstep(700.0, 1700.0, bank);
    let thin = max(1.0 - smoothstep(500.0, 1150.0, above), fray * (1.0 - 0.8 * smoothstep(60.0, 420.0, d)));
    water *= 1.0 - settled * 0.7 * thin * smoothstep(1.5, 14.0, width);
  }
  // From high up its rims let the ground through, or they are cut out like paper.
  water *= 1.0 - 0.6 * (1.0 - deck) * (1.0 - shelf) * smoothstep(13.0, 24.0, width) * smoothstep(0.38, 0.6, fold.r) * (1.0 - smoothstep(0.0, 230.0, d));
  water *= 1.0 - 0.75 * deck * (1.0 - shelf) * smoothstep(13.0, 24.0, width) * (1.0 - smoothstep(0.0, mix(300.0, 130.0, closed), d));
  let body = min(1.0, water) * (1.0 - 0.45 * ice)
    * mix(1.0, raisedWater(depth, column, even * tufts) * veil.x, shelf);
  // The water of a calm sheet is thin low down and at its rims, and densest under its lid.
  let laid = evened * (1.0 - shelf) * (1.0 - closed);
  let depth2 = mix(1.0, 0.2 + 0.7 * smoothstep(150.0, 1000.0, above) * smoothstep(-60.0, 420.0, d), laid);
  return body * cloudy * depth2 * mix(mix(0.38, 1.04, 0.50 * wet + 0.50 * age), 0.75, 0.85 * even);
}

`;

export const thermalFieldWGSL = makeThermalFieldWGSL(true);

// The per-column forecast replaces both input atlases in the field
// evaluator. Only the producer and precipitation sample the raw pair.
export const thermalFieldTextures = {
  1: cloudFieldTextures[1],
  5: cloudFieldTextures[5],
  7: cloudFieldTextures[7],
  8: { uniform: 'tForecast', kind: '2d' },
};

export const thermalShadowTextures = {
  ...thermalFieldTextures, 27: reliefTextures[27], 29: reliefTextures[29], 30: reliefTextures[30],
};

// Project the same condensate along the primary sun. Store integrated
// transmittance, cloud entry/exit and the first unit of optical depth.
export function thermalShadow(layout, listener = false) {
  return /* wgsl */`
${wgslStructFromLayout('ThermalShadowUniforms', layout)}
@group(0) @binding(0) var<uniform> U: ThermalShadowUniforms;
${cloudFieldBindingsWGSL}
@group(0) @binding(8) var tForecast: texture_2d_array<f32>;
${fullscreenVsWGSL}
${thermalFieldWGSL}

${makeFarDeckWGSL([9000])}
${deckWeatherWGSL}
${listener ? '' : reliefLookupWGSL(26)}
fn water(p: vec3f, w: Column, width: f32) -> f32 {
  let q = U.uCloudMat * p;
  return vapourInColumn(q, encodeParcel(thermalShape(q, w, width)), width, w);
}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  ${listener ? /* wgsl */`
  let d = water(U.uCameraLocal, thermalWeather(U.uCloudMat * U.uCameraLocal), 2.0);
  return vec4f(d, 0.0, 0.0, 1.0);` : /* wgsl */`
  let xy = U.uShadowCenter + (in.vUv * 2.0 - 1.0) * U.uShadowExtent;
  let sun = normalize(U.uSunDirection0);
  let origin = U.uShadowX * xy.x + U.uShadowY * xy.y;
  let top = shellHits(origin, sun, U.uShellTop);
  if (top.y <= top.x) { return vec4f(1.0); }
  let base = shellHits(origin, sun, U.uShellBase);
  let end = select(top.x, base.y, base.y > base.x);
  let span = top.y - end;
  let start = origin + top.y * sun;
  let count = clamp(ceil(span / 435.0), 22.0, 46.0);
  let step = span / count;
  let width = max(step * 0.38, U.uShadowExtent / 640.0);
  // From orbit a texel holds whole towers: go over to the charts the clouds are
  // drawn from up there. They know how high the shadows stand over every place.
  let texel = U.uShadowExtent / 512.0;
  let wide = smoothstep(350.0, 1000.0, texel);
  var columns = vec4f(1.0, 1.0, 1.0, 1.0);
  var spot = ReliefSpot(-1, 0.0, vec2f(0.0));
  if (wide > 0.0 && base.y > base.x) { spot = reliefSpot(normalize(U.uCloudMat * (origin + base.y * sun)), texel); }
  if (spot.ring >= 0) {
    let line = reliefTexel(tReliefSun, spot.ring, spot.cells).x;
    let soft = 0.35 * reliefCharts[spot.ring].cell;
    let high = 0.6 * U.uShellDepth;
    let above = normalize(U.uCloudMat * (origin + shellHits(origin, sun, U.uShellBase + high).y * sun));
    var thin = 0.0;
    let place = reliefSpot(above, texel);
    if (place.ring >= 0) {
      let veil = reliefTexel(tReliefVeil, place.ring, place.cells);
      thin = (0.45 * veil.x + 0.4 * veil.z) / max(dot(above, U.uCloudMat * sun), 0.15);
    }
    let deep = sat(line / U.uShellDepth);
    columns = vec4f((1.0 - 0.97 * smoothstep(-soft, soft, line)) * exp(-thin), 1.0 - 0.7 * deep, 1.0, 1.0 - 0.45 * deep);
    if (wide >= 1.0) { return columns; }
  } else if (wide > 0.0) {
    // Beyond the charts whole columns stand in. A low sun crosses many of them.
    let cells = 8.0;
    let piece = span / cells;
    for (var i = 0.0; i < cells; i += 1.0) {
      let p = start - sun * (piece * (i + 0.5));
      let q = U.uCloudMat * p;
      let deck = deckAt(q, deckWeather(q), max(texel, 0.12 * piece));
      let height = length(p) - U.uShellBase;
      let edge = max(0.5 * piece * abs(dot(sun, normalize(p))), 350.0);
      let inside = smoothstep(-edge, edge, deck.top - height) * smoothstep(-edge, edge, height - deck.base);
      let before = columns.x;
      columns.x *= pow(1.0 - 0.98 * deck.cover * (1.0 - exp(-DECK_LOSS * deck.tau)), inside * clamp(piece / 9000.0, 0.5, 6.0));
      if (before - columns.x > 0.004) {
        if (before > 0.99) { columns.y = i / cells; }
        columns.z = (i + 1.0) / cells;
        if (before > 0.6 && columns.x <= 0.6) { columns.w = (i + 0.5) / cells; }
      }
    }
    if (wide >= 1.0) { return columns; }
  }
  var depth = 0.0;
  var front = 1.0;
  var back = 1.0;
  var block = 1.0;
  var w: Column;
  for (var i = 0; i < i32(count); i++) {
    let v = f32(i) + 0.5;
    let p = start - sun * (step * v);
    if (i % 7 == 0) { w = thermalWeather(U.uCloudMat * (p - sun * (step * min(3.0, count - v)))); }
    let mass = water(p, w, width) * U.uExtinction * step;
    if (mass > 0.001) {
      front = min(front, (v - 0.5) / count);
      back = (v + 0.5) / count;
      if (depth < 1.0 && depth + mass >= 1.0) {
        block = (v - 0.5 + (1.0 - depth) / mass) / count;
      }
      depth += mass;
    }
  }
  return mix(vec4f(exp(-depth), front, back, block), columns, wide);`}
}
`;
}
