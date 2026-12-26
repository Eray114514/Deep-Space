import { SILK } from '../../vegetation/procgen/plume-grass.js';
import { COVER_WAVES } from '../../terrain-detail-frame.js';

const vec = (v) => `vec3f(${v.map((x) => x.toFixed(4)).join(', ')})`;
// what grows in green meadow beside its grass, over the colour of that
const HERBS = { straw: [1.20, 1.06, 1.14], clover: [0.82, 0.91, 0.90], all: [0.99, 1.00, 1.20] };
// What comes through a blade over what comes off it: of a dead one less, and not gold; of a live
// one more, and yellower, if not so much as through the leaf of a tree.
export const BLADE_THROUGH = 'mix(vec3f(0.72, 0.66, 0.44), vec3f(1.30, 1.32, 0.50), live)';

// The sward from a dozen metres off to where the ground alone carries it: upright
// strips that face the eye, broader than they stand apart, so that each row hides the
// foot of the next and no soil shows between. What a strip shows is cut out of it here,
// from how large a pixel is on it: blades close by, then wisps, then tufts, then only
// the rise and fall of the sward. Nothing in it is ever narrower than a pixel.
// The strips themselves: vegetation/procgen/sward-band.js.
// (the share of its tufts that a strip leaves out where the sward is at its thinnest)
export const BAND_THIN = 0.62;
export const SWARD_BAND_WGSL = /* wgsl */`
fn bandHash(n: i32, seed: u32) -> vec2f {
  var h = bitcast<u32>(n) * 0x9e3779b9u + seed;
  h = (h ^ (h >> 16u)) * 0x7feb352du; h = (h ^ (h >> 15u)) * 0x846ca68bu;
  return vec2f(vec2u(h >> 16u, h & 0xffffu)) / 65536.0;
}
// a smooth run of lots along a strip, and its slope
fn bandRise(x: f32, seed: u32) -> vec2f {
  let i = floor(x); let f = x - i; let a = bandHash(i32(i), seed).x; let b = bandHash(i32(i) + 1, seed).x;
  return vec2f(mix(a, b, f * f * (3.0 - 2.0 * f)), 6.0 * f * (1.0 - f) * (b - a));
}
// how a sort of grass grows, as far as a strip can show it
struct BandHabit {
  blade: f32,   // metres from one blade to the next
  gap: f32,     // how far apart its tufts stand, 0 for a closed turf
  stiff: f32,   // 1 upright, 0 all over the place
  top: f32,     // how far up its leaves end: over them it carries heads
}
struct BandSeen {
  cover: f32,   // whether there is any of it
  v: f32,       // how far up the blade
  shade: f32,   // the light that gets there
  tone: f32,    // this blade beside the others
  pale: f32,    // how much paler and drier than they, -0.5 to 0.5
  tilt: f32,    // which side of its tuft it is on, along the strip
  head: f32,    // 0 a leaf, else how far along a head of silk
}
// A head of silver grass over the leaves: a spindle of silk on a stem, each as high and as far
// over as it likes, and as many in one as a pixel is wide. share: of the stems that have one.
// Along the ground they top the strip; from above (over: 1) one sees them all the way down it,
// for those of the plants before and behind. Returned is how far along it one is, 0 for none;
// how pale this one is beside the others; and how far out in its hairs, where one half sees through it.
fn bandHead(u: f32, y: f32, tall: f32, seed: u32, pixel: vec2f, grain: f32, share: f32, over: f32) -> vec3f {
  let level = max(0.0, log2(1.6 * pixel.x / 0.16)); let one = 1.0 - saturate(0.5 * level);
  for (var row = 0; row < 3; row++) {
    let back = f32(row); let many = exp2(floor(level + fract(grain * 5.17 + 0.37 * back))); let apart = 0.16 * many;
    let way = bandHash(row, seed ^ 0x71c3u) - 0.5; let x = (u - 0.55 * way.x * y * tall) / apart + 0.37 * back + way.y; let at = floor(x); let r = bandHash(i32(at), seed + 104729u * u32(row + 1));
    if (r.x >= share) { continue; }
    let t = (y - mix(0.62, 0.02, over) - mix(0.17, 0.76, over) * r.y) * tall / 0.31; if (t <= 0.0 || t >= 1.0) { continue; }
    let half_ = mix(0.034, 0.025, one) * many * 2.6 * sqrt(t) * (1.0 - t); let nod = (fract(r.x * 41.7) - 0.5 + 0.9 * way.x) * 0.30 * t * t * sqrt(many); let off = abs((x - at - 0.5 + (0.5 - fract(r.x * 17.3)) * 0.5) * apart - nod); let wide = 0.5 * max(pixel.x, 1e-3);
    let rim = saturate(off / max(half_, 1e-4));
    if ((min(half_, off + wide) - max(-half_, off - wide)) / (2.0 * wide) * (1.0 - 0.62 * one * smoothstep(0.25, 1.0, rim)) > grain) { return vec3f(max(t, 0.01), 0.78 + 0.44 * fract(r.x * 91.3), rim * one); }
  }
  return vec3f(0.0);
}
// u: metres along the strip; end: 0 at its middle, 1 where it stops; y: how far up it, 1 the
// top; tall: metres it stands; pixel: metres of it in one, along and up; grain: a number of the
// pixel's own, 0 to 1; thin: how far its tufts stand alone on open ground, not in a row; live: how green it is
fn bandSeen(u: f32, end: f32, y: f32, tall: f32, seed: u32, pixel: vec2f, grain: f32, habit: BandHabit, heads: f32, over: f32, thin: f32, live: f32) -> BandSeen {
  if (heads > 0.0 && end < 0.92 - 0.3 * y) {
    let head = bandHead(u, y, tall, seed, pixel, grain, heads, over); if (head.x > 0.0) { return BandSeen(1.0, 1.0, 1.0, head.y, head.z, 0.0, head.x); }
  }
  let apart = 0.12 + 0.50 * tall; let broad = bandRise(u / (4.6 * apart), seed ^ 0x5bd1u).x; let tuft = bandRise(u / apart, seed ^ 0x1b87u);
  let seeTuft = 1.0 - smoothstep(0.25, 0.80, pixel.x / apart); let t = mix(0.5, tuft.x, seeTuft);
  var alone = 1.0;
  if (thin > 0.0) {
    let f = fract(u / apart); if (bandHash(i32(floor(u / apart)), seed ^ 0x2e5du).x < ${BAND_THIN} * thin) { return BandSeen(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }
    alone = mix(1.0, smoothstep(0.0, 0.30, f) * smoothstep(1.0, 0.70, f), thin * seeTuft);
  }
  let crown = alone * habit.top * (0.52 + 0.30 * t + 0.18 * broad) * mix(1.0, smoothstep(0.16, 0.60, t), habit.gap * seeTuft) * (1.0 - smoothstep(0.66, 1.0, end)); // (in green grass one tells the tufts apart by their light too, the broad ones from further off)
  let lit = mix(1.0, 0.76 + 0.44 * t, seeTuft) * mix(1.0, 0.76 + 0.48 * broad, live * (1.0 - smoothstep(0.25, 0.80, pixel.x / (4.6 * apart))));
  // single leaves, and as many together as a pixel is wide once they are finer than that
  let level = max(0.0, log2(1.15 * pixel.x / habit.blade)); let wisp = habit.blade * exp2(floor(level + fract(grain * 7.31))); let plain = 1.0 / (1.0 + 0.24 * level);
  let loose = max(pixel.x / wisp, 1e-3); let high = y / max(crown, 1e-3); let bump = tuft.y * seeTuft;
  let foot = mix(1.0, mix(0.80, 1.10, smoothstep(0.12, 0.92, high)), live * over * (1.0 - smoothstep(0.12, 0.45, pixel.y / tall)));
  // (each tuft falls its own way, and its leaves across one another)
  let fall = (bandHash(i32(floor(u / apart + 0.5)), seed ^ 0x3c6eu).y - 0.5) * tall; let cross = (0.30 + 0.62 * t) * (1.4 - habit.stiff) * tall;
  // a stalk that has run up over the leaves, here and there one
  if (heads <= 0.0 && plain > 0.35) {
    let x = (u - fall * y) / 0.42; let r = bandHash(i32(floor(x)), seed ^ 0x2f6bu); let off = abs(fract(x) - 0.2 - 0.6 * r.y - 0.16 * (r.x - 0.2) * y / max(crown, 0.1)) * 0.42;
    let reach = crown * (1.12 + 1.1 * r.y); let thick = 0.0032 + 0.0045 * smoothstep(0.72, 0.80, y / reach);
    if (r.x < 0.40 && y < reach && min(1.0, thick / max(0.5 * pixel.x, 1e-4)) * step(off, max(thick, 0.5 * pixel.x)) > grain) { return BandSeen(1.0, 1.0, 1.05, 1.28, 0.45, bump, 0.0); }
  }
  // four ranks of them, the lowest in front, so that no leaf shows all its length
  for (var row = 0; row < 4; row++) {
    let back = f32(row); let way = select(-1.0, 1.0, (row & 1) == 0); let reach = crown * (0.36 + 0.21 * back);
    let x = (u - (fall + way * cross) * y * (0.4 + 0.6 * high)) / wisp + 0.29 * back; let at = i32(floor(x - 0.5));
    for (var k = 0; k <= 1; k++) {
      let r = bandHash(at + k, seed + 7919u * u32(row + 1)); let v = y / max(reach * (0.62 + 0.64 * r.y), 1e-3);
      if (v >= 1.0) { continue; }
      let off = abs(x - (f32(at + k) + 0.5 + 0.7 * (r.x - 0.5))) - 0.62 * (1.0 - v * v);
      if (0.5 - off / loose > grain) {
        return BandSeen(1.0, high, lit * foot * (0.68 + 0.24 * smoothstep(0.0, 0.9, high)) * mix(1.0, 0.70 + 0.48 * v, plain), 1.0 + plain * 0.76 * (r.x - 0.5), plain * (fract(r.x * 7.13) - 0.5), bump, 0.0);
      }
    }
  }
  // (behind them there is always more of it)
  return BandSeen(step(high + 0.24 * grain, 0.80), high, lit * foot * (0.54 + 0.24 * high), 1.0, 0.0, bump, 0.0);
}
`;

// ---- what the strips and the ground past them both go by ----
// (needs GROUND_COVER_WGSL)
// Its tilt as the light has it. A low sun comes through the leaves as much as it falls on them,
// so that what leans away from it is far from black. (toSun: of the ground's own normal)
const SLANT = `fn swardSlant(toSun: f32) -> f32 { return mix(0.30, 1.0, smoothstep(0.10, 0.65, toSun)); }
// On a slope turned from the sun there is only the light of the sky, which gets down between
// the leaves where the sun does not, and more of that comes back. (from some way off)
fn swardShady(n: vec3f, up: vec3f, sun: vec3f, metres: f32) -> f32 {
  let high = dot(up, sun);
  return 1.0 + 0.45 * smoothstep(20.0, 80.0, metres) * smoothstep(0.02, 0.12, high) * (1.0 - smoothstep(0.10, 0.80, dot(n, sun) / max(high, 0.05)));
}`;
// Tussocks stand on lattices over the waves of the meadow: which sums of its waves count the
// cells, how many there are to a turn of each, and the turning of that back into metres.
const lattice = (sums, size) => {
  const [a, b, c] = sums.map((sum, k) => [0, 1, 2].map((axis) => sum.reduce((v, n, m) => v + n * COVER_WAVES[m][axis], 0) * size[k] / (128 * Math.PI)));
  const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], over = cross(b, c), whole = a[0] * over[0] + a[1] * over[1] + a[2] * over[2];
  return `vec3u(${size.map((n) => n + 'u').join(', ')}), mat3x3f(${[over, cross(c, a), cross(a, b)].map((column) => vec(column.map((v) => v / whole))).join(', ')})`;
};
const WAVES = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0]];
// (the tufts are on a lattice that lies askew to the others, or one would see their rows)
const TUFTS = [[1, -1, 1, 1], [1, 1, -2, 1], [2, -2, -1, 0]];
export const SWARD_GROUND_WGSL = /* wgsl */`
${SLANT}
// How it lies: swells some ten metres long, hummocks of a pace or three, and patches that wind
// and rain have left leaning one way. A strip asks at its foot and the ground at every pixel,
// so that a rise begun in the one goes on in the other.
struct SwardLie {
  rise: f32,     // how high it stands beside the rest, about -0.5 to 0.5
  tilt: vec3f,   // of its top off the ground's normal
  tone: vec3f,   // how light it is for that, as hollows lie in the shade of what stands round
                 // them, and what else than grass has the better of it there
  spot: vec4f,   // where it has its colour from
}
// Green meadow stands in tussocks, three to a square metre, of tufts a span or two across, and
// gathers in clumps of a pace and a half, all of them drawn out the way it leans. Leaves, strips
// and the ground under both go by the same ones.
struct Tussock {
  high: f32,     // how much of it stands there, none in the gaps to about 1
  out: vec3f,    // how steeply it falls off there, and which way
  own: f32,      // a number of those around, 0 to 1
  mid: vec3f,    // metres from the middle of the one that this belongs to
  which: u32,    // and the number of that
}
// size, back: a lattice; big: how large its tussocks are, about a metre across at 1
fn tussockAt(p: vec3f, size: vec3u, back: mat3x3f, big: f32, lean: vec3f) -> Tussock {
  let x = fract(p) * vec3f(size) - 0.5; let low = floor(x); let f = x - low; let first = vec3u(vec3i(low) + vec3i(size));
  var it = Tussock(0.0, vec3f(0.0), 0.0, vec3f(0.0), 0u); var most = 0.0;
  for (var i = 0u; i < 8u; i++) {
    let o = vec3u(i & 1u, (i >> 1u) & 1u, i >> 2u); let c = (first + o) & (size - 1u);
    var h = c.x + 512u * c.y + 262144u * c.z; h = (h ^ (h >> 16u)) * 0x7feb352du; h = (h ^ (h >> 15u)) * 0x846ca68bu; h = h ^ (h >> 16u);
    let r = unpack4x8unorm(h); let d = back * (f - vec3f(o) - 0.55 * (r.xyz - 0.5)); let e = d - lean * (0.32 * dot(d, lean));
    let wide = big * mix(0.31, 0.50, r.w); let b = 1.0 - dot(e, e) / (wide * wide); if (b <= 0.0) { continue; }
    let peak = mix(0.5, 1.0, fract(13.7 * r.x + 3.1 * r.y));
    let high = b * b * peak; it.high += high; it.own += high * r.z; it.out += e * (b * peak * big / (wide * wide));
    if (high > most) { most = high; it.mid = d; it.which = h; }
  }
  it.own = select(0.5, it.own / max(it.high, 1e-4), most > 0.0);
  return it;
}
fn along(q: vec4f, metres: vec3f) -> vec4f { return q + vec4f(dot(COVER_TURN[0], metres), dot(COVER_TURN[1], metres), dot(COVER_TURN[2], metres), dot(COVER_TURN[3], metres)); }
const LIE_TURN = array<vec3f, 3>(2.0 * COVER_TURN[0] + 2.0 * COVER_TURN[1] + COVER_TURN[2] - COVER_TURN[3], COVER_TURN[0] + COVER_TURN[1] - COVER_TURN[3], COVER_TURN[0] - COVER_TURN[1]);
fn swardTone(rise: f32) -> f32 { return clamp(1.0 + 0.66 * rise, 0.74, 1.28); }
// How far a country is green meadow, by how dry, wet and high it is.
fn swardLush(c: vec3f) -> f32 { return 1.0 - smoothstep(0.25, 0.55, max(c.x, c.z)); }
// How far one looks at it from a height, from which no leaf shows any more and not yet the
// tufts alone: by metres that the eye is above it.
fn swardOver(metres: f32) -> f32 { return smoothstep(5.0, 16.0, metres); }
// q: the place, as meadowCoords has it; n: the ground's normal; wide: metres of it in a pixel
fn swardLie(q: vec4f, n: vec3f, wide: f32, lush: f32, over: f32) -> SwardLie {
  let turn = 0.9 + 9.0 * meadowNoise(q.xzw + 0.83, vec3u(8, 4, 2)); let a = normalize(cross(vec3f(0.31, 0.91, 0.27), n)); let lean = a * cos(turn) + cross(n, a) * sin(turn);
  var it = SwardLie(0.0, vec3f(0.0), vec3f(1.0), q); var slope = vec3f(0.0); var patchy = 0.0; var lot = 0.0; let clumps = lush * (1.0 - smoothstep(0.7, 2.0, wide));
  if (clumps > 0.0) {
    var one = tussockAt(q.xyz + 0.37, ${lattice(WAVES, [128, 64, 64])}, 2.0, lean); let high = one.high / (one.high + 0.30) - 0.26;
    slope += one.out * (0.16 * clumps); it.rise += 0.20 * clumps * high; it.tone *= 1.0 + 0.36 * clumps * high;
    let near = lush * (1.0 - smoothstep(0.26, 0.70, wide)); let calm = near * (1.0 - 0.62 * over * (1.0 - smoothstep(0.10, 0.25, wide))); let herb = unpack4x8unorm(one.which * 0x9e3779b1u);
    if (near > 0.0) {
      // (the clumps push them together and apart)
      let its = tussockAt(along(q, one.out * 0.28).xyz, ${lattice(WAVES, [256, 128, 128])}, 1.0, lean); var tufts = 0.55; slope += its.out * (0.46 * calm);
      let fine = near * (1.0 - smoothstep(0.12, 0.27, wide));
      if (fine > 0.0) {
        let tuft = tussockAt(vec3f(${TUFTS.map((sum) => `dot(q, vec4f(${sum.map((n) => n.toFixed(1)).join(', ')}))`).join(', ')}), ${lattice(TUFTS, [128, 64, 128])}, 0.5, lean);
        slope += tuft.out * (0.34 * fine * calm); tufts = mix(tufts, tuft.high / (tuft.high + 0.12), fine);
      }
      // (where the tufts are too small to see, the tussocks have to look like grass by themselves)
      let crown = mix(its.high / (its.high + 0.12), tufts, 0.40) - 0.465;
      it.rise += 0.42 * near * crown; it.tone *= max(0.35, 1.0 + calm * (mix(1.55, 1.35, fine) * mix(0.6, 1.4, one.own) * crown + 0.24 * (its.own - 0.5)));
      patchy = over * near * (1.0 - smoothstep(0.16, 0.26, wide)); lot = herb.x - 0.5; it.tone *= 1.0 + 0.22 * patchy * (herb.y - 0.5);
      if (wide < 0.5) { one = its; }
    }
    // it is of one colour, and takes that from somewhere near: so one colour runs into the next
    it.spot = along(q, (unpack4x8unorm(one.which).zxy - 0.5) * (5.0 * clumps) - one.mid);
  }
  // the swells go by the tussock too
  let s = it.spot; let r = vec3f(dot(s, vec4f(2.0, 2.0, 1.0, -1.0)), s.x + s.y - s.w, s.x - s.y);
  var wave = vec4f(0.0); if (wide < 14.0) { wave = meadowSlope(r + 0.43, vec3u(16, 8, 8)); }
  let swell = wave * (mix(1.0, 0.42, lush) * (1.0 - smoothstep(4.0, 14.0, wide)));
  if (patchy > 0.0) {
    // some clumps have run to straw, the more of them where it is high, and clover is dark in
    // the hollows; and among so many leaves some are always dead, which takes the edge off the green
    lot += 1.5 * wave.w; it.tone *= mix(vec3f(1.0), ${vec(HERBS.all)}, patchy) * mix(vec3f(1.0), ${vec(HERBS.straw)}, patchy * smoothstep(0.26, 0.40, lot)) * mix(vec3f(1.0), ${vec(HERBS.clover)}, patchy * (1.0 - smoothstep(-0.40, -0.26, lot)));
  }
  var rise = swell.w; var up = 2.7 * coverSlope(swell.xyz, LIE_TURN[0], LIE_TURN[1], LIE_TURN[2]);
  if (lush < 1.0 && wide < 4.0) {
    let hump = meadowSlope(q.xyz + 0.29, vec3u(64, 32, 32)) * ((1.0 - lush) * (1.0 - smoothstep(1.0, 4.0, wide)));
    rise += 0.7 * hump.w; up += 0.6 * coverSlope(hump.xyz, COVER_TURN[0], COVER_TURN[1], COVER_TURN[2]);
  }
  up += lean * (0.12 * (1.0 - smoothstep(10.0, 40.0, wide))) - slope;
  it.rise += rise; it.tone *= swardTone(rise); it.tilt = n * dot(up, n) - up;
  return it;
}
// (the patches of a green meadow differ less than those of dry country)
fn swardHue(tint: vec3f, lush: f32) -> vec3f { return pow(tint, vec3f(mix(1.0, 0.5, lush))); }
// (and from some way off its green is a little greyer: one sees stalks and shade with the leaves)
fn swardPale(lush: f32) -> vec3f { return mix(vec3f(1.0), vec3f(1.04, 0.98, 1.30), lush); }
// Silver grass has no line it ends at. It runs into the grass beside it over some twenty metres,
// in bays and then tussock by tussock, and has some of that grass inside it. This is what makes
// it do so, added to the depth of the sward that plumeShare goes by.
fn plumeRim(q: vec4f, wide: f32, depth: f32) -> f32 {
  var rim = 0.40 * meadowNoise(q.xyz + 0.13, vec3u(8, 4, 4));
  // (the finer ones cannot make up for more than 0.26 of depth)
  if (abs(depth + rim - 0.68) < 0.33) {
    if (wide < 20.0) { rim += 0.30 * meadowNoise(q.xyz + 0.41, vec3u(16, 8, 8)) * (1.0 - smoothstep(6.0, 20.0, wide)); }
    if (wide < 4.0) { rim += 0.22 * meadowNoise(q.xyz + 0.57, vec3u(64, 32, 32)) * (1.0 - smoothstep(1.0, 4.0, wide)); }
  }
  return rim;
}
// what strips of the sward come to, beside the colour it is planted with
const SWARD_SEEN = 0.70;
// how much of the light in it the sward sends back to an eye that looks down on it so steeply
// (0 along the ground, 1 straight down on it: into the dark between the tufts)
fn swardDepth(down: f32) -> f32 { return mix(0.86, 0.60, smoothstep(0.04, 0.80, down)); }
// What comes through the leaves, over the sunlight there (fs in scatter-wgsl.js has the same
// of each leaf). toward: how nearly one looks into the sun, as a cosine
fn swardGlow(leaf: vec3f, toward: f32) -> vec3f {
  let live = smoothstep(0.90, 1.32, leaf.g / max(leaf.r, 1e-4));
  return leaf * ${BLADE_THROUGH} * (1.14 * (0.17 + 1.38 * pow(saturate(toward), 2.4)));
}
`;

// ---- in the plants' shader (materials/scatter-wgsl.js) ----
// The same names as its own grass has, so that all that follows is shared.
// (blade, gap, stiff, top) of each of SWARDS (procgen/meadow.js), then of silver grass
const HABITS = [[0.012, 0.30, 0.45, 1], [0.008, 0.62, 0.40, 1], [0.009, 1.0, 0.75, 1], [0.018, 0.45, 0.80, 1], [0.008, 0.55, 0.80, 1], [0.014, 0.80, 0.95, 1], [0.010, 0.25, 0.30, 0.80]];
const SILVER = HABITS.length - 1;
// What an instance brings beside its place, packed where the matrix and the fade have room
// (written by main in vegetation-cull-wgsl.js): the roof of the wood over it, in 63rds; and
// how the top of the sward tilts there (swardLie), along its own two level axes.
export const GRASS_LIE_WGSL = /* wgsl */`
${SLANT}
fn grassRoof(packed: f32) -> f32 { return f32(u32(packed) & 63u) / 63.0; }
fn grassLie(packed: f32, placed: mat4x4f) -> vec3f {
  let code = u32(packed) >> 6u; let t = (vec2f(f32(code & 31u), f32(code >> 5u)) - 16.0) * 0.0375;
  return normalize(placed[0].xyz) * t.x + normalize(placed[2].xyz) * t.y;
}
`;
// (tilt: metres it rises to the metre along those two axes)
export const packLie = (tilt) => `dot(floor(clamp(${tilt}/0.0375+16.5,vec2f(0.0),vec2f(31.0))),vec2f(64.0,2048.0))`;
export const BAND_VARYINGS_WGSL = /* wgsl */`
  // metres along the strip, its two ends, how far up it, and that in the metres of its patch
  @location(10) vBand: vec4f,
  @location(11) @interpolate(flat) vBandSide: vec4f,   // which way it runs, and how high it stands
  @location(12) @interpolate(flat) vBandId: vec2u,     // its number, and its sort
  @location(13) @interpolate(flat) vBandHead: vec3f,   // the share of its stems in head, the light on those (or, without, how thin it stands), and whether one looks down on it`;
export const BAND_VERTEX_WGSL = /* wgsl */`
const BAND_HABITS = array<BandHabit, ${HABITS.length}>(${HABITS.map((h) => `BandHabit(${h.map((v) => v.toFixed(3)).join(', ')})`).join(', ')});
fn scatterVertex(position: vec3f, normal: vec3f, color: vec3f, placed: mat4x4f, instanceColor: vec3f, fade: f32) -> VOut {
  var out: VOut;
  let up = normalize(placed[1].xyz); let ground = normalize(cross(placed[2].xyz, placed[0].xyz)); let broad = length(placed[0].xyz);
  let foot = placed[3].xyz + placed[0].xyz * position.x + placed[2].xyz * position.z;
  let tall = length(placed[1].xyz) * normal.z; let h = position.y * normal.z;
  // it faces the eye, but for an angle of its own
  let away = normalize(foot - U.uScatterCam); let level = away - ground * dot(away, ground); let ahead = level / max(length(level), 1e-3);
  let side = cross(ground, ahead); let fromAbove = smoothstep(0.05, 0.30, -dot(away, ground)); let turned = normal.y * (1.0 + 0.8 * fromAbove) + clamp(1.8 * dot(grassLie(fade, placed), side), -0.6, 0.6) * fromAbove;
  let along = side * cos(turned) + ahead * sin(turned); let reach = normal.x * broad;
  // the wind, the blast of a ship and its feet, as on every other leaf (windSway)
  let mine = fract((dot(foot, vec3f(0.61, 0.53, 0.47)) + U.uWindPhase.x) * 0.159154943); let ship = shipWash(foot, mine);
  let blow = U.uWindAxis - up * dot(U.uWindAxis, up); let gust = vec2f(placed[2].w, placed[3].w);
  let flex = U.uSway * h * (U.uWind.z * (1.0 - 0.9 * max(ship.press, ship.shake))) * (0.27 + 1.14 * smoothstep(0.0, 0.37, h));
  let bent = min(ship.lean * (0.5 + 0.5 * smoothstep(0.0, 0.45, h)) + 0.08 * ship.shake * sin(U.uTime * 23.0 + mine * 40.0), 1.5);
  // seen from above it leans back a little, and hides what a tuft would
  let stands = tall * position.y; var clear = cos(bent) * stands;
  if (ship.under > 0.5) { clear = washRoom(clear, shipRoom(foot)); }
  var rise = up * (clear * (1.0 - 0.9 * ship.press)) + (ship.way * sin(bent) + ahead * (0.55 * saturate(-dot(away, ground)))) * stands;
  rise += (blow * gust.x + cross(blow, up) * gust.y) * (flex * broad);
  let place = foot + along * reach + rise - ground * (0.02 * tall);
  out.vScatterKeep = vec3f(1.0, 1.0, fract(fade));
  // its sort; of silver grass how many of its stems are in head, and how much a gust lights those
  // up; of any other how thin it stands, and how far that is in green meadow
  let habit = u32(placed[1].w); let sort = habit & 7u; let facing = normalize(ground + select(grassLie(fade, placed) * swardSlant(dot(ground, U.uFoliageSunDir)), -1.1 * (up - ground), sort == ${SILVER}u));
  let own = f32(habit >> 3u) / 15.0;
  out.vBandHead = vec3f(select(vec2f(0.0, own), vec2f(own, 4.0 * fract(placed[1].w) * fibreLight(up, U.uFoliageSunDir)), sort == ${SILVER}u), smoothstep(0.05, 0.30, -dot(away, ground)));
  // From a height the tufts of green grass show one by one, and what is between them is as light
  let live = select(fract(placed[1].w), 0.0, sort == ${SILVER}u); let metres = distance(foot, U.uScatterCam);
  if (live > 0.0) { out.vBandHead.y = mix(own, max(own, 0.6), live * fromAbove * (1.0 - smoothstep(110.0, 190.0, metres))); }
  out.vColor = vec4f(instanceColor * (color.y * mix(1.0, swardShady(ground, up, U.uFoliageSunDir, metres), live)), 1.0);
  out.vBand = vec4f(reach + color.x, sign(normal.x), position.y, h);
  out.vBandId = vec2u((u32(placed[0].w * 16777216.0) * 0x9e3779b1u) ^ (u32(color.z + 0.5) * 0xc2b2ae3du), sort);
  out.vNormal = normalize(object.normalMatrix * facing);
  out.vBandSide = vec4f(object.normalMatrix * along, tall);
  let upView = normalize(object.normalMatrix * up);
  out.vWood = vec2f(grassRoof(fade), leafGlowToward(dot(out.vNormal, upView), dot(upView, lights.directionalLights[0].direction), dot(out.vNormal, lights.directionalLights[0].direction)));
  out.vFoliageTip = 0.0;
  let mvPosition = object.modelViewMatrix * vec4f(place, 1.0);
  // (as the leaves are, ahead of the wide triangles of far ground)
  out.position = frame.projectionMatrix * vec4f(mvPosition.xyz * (1.0 - 0.02 * smoothstep(70.0, 220.0, -mvPosition.z)), 1.0);
  out.vFoliageViewDir = inverseTransformDirection(normalize(-mvPosition.xyz), frame.viewMatrix);
  out.vViewPosition = -mvPosition.xyz;
  if (lights.numDirectionalShadows > 0u) {
    let shadowWorldNormal = transformNormalByInverseViewMatrix(out.vNormal, frame.viewMatrix);
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0] * (object.modelMatrix * vec4f(place, 1.0) + vec4f(shadowWorldNormal * lights.directionalLightShadows[0].shadowNormalBias, 0.0));
  }
  out.vFogDepth = -mvPosition.z;
  return out;
}
`;
// (the grain moves with the jitter of the frames where they are summed, and stands still where they are not)
export const BAND_FRAGMENT_WGSL = /* wgsl */`
  let bandPixel = vec2f(length(vec2f(dpdx(in.vBand.x), dpdy(in.vBand.x))), length(vec2f(dpdx(in.vBand.z), dpdy(in.vBand.z))) * in.vBandSide.w);
  let bandGrain = fract(scatterGrain(floor(in.position.xy)) + 0.5 * dot(frame.projectionMatrix[2].xy * frame.viewport.zw, vec2f(1.0, 0.618)));
  let bandThin = select(in.vBandHead.y, 0.0, in.vBandId.y == ${SILVER}u);
  let bandLive = smoothstep(1.02, 1.30, in.vColor.g / max(in.vColor.r, 1e-4));
  let seen = bandSeen(in.vBand.x, abs(in.vBand.y), in.vBand.z, in.vBandSide.w, in.vBandId.x, bandPixel, bandGrain, BAND_HABITS[min(in.vBandId.y, ${SILVER}u)], in.vBandHead.x, in.vBandHead.z, bandThin, bandLive);
  // (from above, its foot would be a straight dark line on the ground wherever the light is from
  // behind; there it runs out into that instead)
  if (seen.cover < 0.5 || in.vBand.z < 0.45 * in.vBandHead.z * bandLive * fract(bandGrain * 3.7 + 0.2)) { discard; }
  let bandTip = mix(clamp(in.vBand.w * 2.2, 0.0, 1.0), smoothstep(0.012, 0.15, in.vBand.w), 0.43);`;
export const BAND_COLOUR_WGSL = /* wgsl */`
  let bandSilk = seen.head > 0.0;
  if (bandSilk) { diffuseColor = vec4f(mix(${vec(SILK[0])}, ${vec(SILK[1])}, saturate(0.10 + 0.50 * seen.head + 0.6 * (seen.tone - 1.0))) * (seen.tone * mix(0.70, 1.12, seen.head) * mix(0.90, 1.16, seen.pale)), 1.0); }
  else { diffuseColor = vec4f(diffuseColor.rgb * mix(mix(0.86, 1.04, seen.v) * seen.tone * seen.shade, 1.0, select((0.20 + 0.45 * in.vBandHead.z) * bandThin, 0.30 + 0.35 * in.vBandHead.z, in.vBandId.y == ${SILVER}u)) * (1.0 + seen.pale * vec3f(0.46, 0.16, -0.06)), diffuseColor.a); }`;
