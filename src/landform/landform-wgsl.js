// The landform of landform.js on the GPU, evaluated a page of ground at a time.
// Every constant and hash is the same, so a page lies on the valleys the mesh
// and the collision were built from. Single precision is enough because all of
// it is measured from the middle of the page.
import { JITTER, seams, STEP_I, STEP_J } from './lattice.js';
import { CHANNEL_WGSL } from './channel-wgsl.js';
import { SWAMP_WGSL } from './swamp.js';
import { FALLS_WGSL } from './falls-wgsl.js';
import { RUSH } from './falls.js';
import { COVER, DRIES, WORDS } from './fire-hill.js';
import { FIRE_HILL_WGSL } from './fire-hill-wgsl.js';
import { CLIFF, DRIFT, EDGE, EDGES, LAKES, LOOP, MARSH, MERGE, RIM, STEPS, TORRENT, UNSWEPT } from './channel.js';
import { ASHORE, ASIDE, AXES, BAYS, BEDS, BOGGY, BROOK, COAST, BANKS, CRAGS, DEFAULTS, DROWNS, DRY, FACE, FAR, FINER, GIVE, GONE, GORGED, JOINTS, LATE, MOUTH, NEAR, PACE, PARTED, PASSED, PAST, PEAKS, RIBS, RAGGED, RAGGED_TO, RISES, SANDS, SEEKS, STRAND, SWELLS, TOLD, TOPS, WANDER, WANES, WASHED, WINDS } from './landform.js';

const f = (x) => { const s = String(+x); return /[.e]/.test(s) ? s : s + '.0'; };
const packed = seams.map((s) => (s.face | s.alongT << 3 | s.far << 4 | s.flip << 5) + 'u');
// Gullies; vectors to a reach, which is three straight pieces, and to a node
export const GULLIES = DEFAULTS.octaves, PIECE = 7, REACH = 3 * PIECE, NODE = 4;
// Cells to the side of a page, of the map or of either kind of valley on it
export const MOST = 96;
// Texels to the side of a tile that shares one list of reaches, and the words
// that list takes
export const TILE = 8, LIST = 96;

// What a page is and where it lies. `grid` holds the cells it needs of the map,
// of tributaries and of ravines: the first, and how many. `lattice` holds, for
// each size of gully, how many cells it has and where the page begins among them,
// `joint` how far along the joints of each length and family its middle lies.
export const PAGE_STRUCT = /* wgsl */`
struct Page {
  centre: vec4f,                 // middle of the page on the unit sphere; w the length it was scaled by
  along: vec4f, across: vec4f,   // the face's two axes; w the tangent of the middle there
  out_: vec4f,                   // the face's normal; w metres to a texel
  face: i32, tier: i32, first: vec2i,       // the finest valleys it shows; first texel
  size: f32, see: f32, start: f32, marks: i32,   // texels to a face, finest frequency, angle of the first texel from the middle, points of all lattices
  slot: vec2u, listed: i32,                 // whether tiles have lists
  grid: array<vec4i, 3>,
  lattice: array<vec4f, ${GULLIES}>,         // cells to a face, first cell, fraction, cells to a texel, for s
  latticeT: array<vec4f, ${GULLIES}>,
  block: array<vec4i, ${GULLIES}>,           // where a lattice's points are kept: start, cells to a row, first cell
  joint: array<vec4f, ${JOINTS.length}>, jointAt: array<vec4i, ${JOINTS.length}>,
  hill: vec4f,                   // the page's middle from that of the volcano, on the unit sphere; w 1 if it is near
}
struct World {
  R: f32, cell: f32, n: i32, salt: u32,
  m: i32, levels: i32, sea: f32, landform: f32,
  climate: vec4f, cover: vec4f, zone: vec4f,
  hillAt: vec4f, hill: array<vec4f, ${WORDS / 4}>,   // the one volcano, if it has one (fire-hill.js)
}`;

export const LANDFORM_WGSL = /* wgsl */`
const HALF_PI: f32 = 1.5707963267948966;
const TAU: f32 = 6.283185307179586;
const CUT: f32 = 7.0;
const LAST: f32 = 0.0009118819655545162;
const BROOK: f32 = ${f(BROOK)};
const FINER: i32 = ${FINER};
const HELD: i32 = ${MOST * MOST};
const SEAMS = array<u32, 24>(${packed.join(', ')});
const STEP_I = array<i32, 8>(${STEP_I.join(', ')});
const STEP_J = array<i32, 8>(${STEP_J.join(', ')});

// The device's own tangent and its inverse may be metres off on this scale.
fn tangent(x: vec2f) -> vec2f { let z = x * x; return x + x * z * (((((9.38540185543e-3 * z + 3.11992232697e-3) * z + 2.44301354525e-2) * z + 5.34112807005e-2) * z + 1.33387994085e-1) * z + 3.33331568548e-1); }
fn turned(x: vec2f) -> vec2f {
  let a = abs(x); let high = a > vec2f(0.4142135623730950); let y = select(a, (a - 1.0) / (a + 1.0), high); let z = y * y;
  return sign(x) * (select(vec2f(0.0), vec2f(0.7853981633974483), high) + y + y * z * (((8.05374449538e-2 * z - 1.38776856032e-1) * z + 1.99777106478e-1) * z - 3.33329491539e-1));
}
fn admit(at: f32, most: f32) -> f32 {
  if (most <= at) { return 0.0; }
  if (most >= 2.0 * at) { return 1.0; }
  let t = log2(most / at); return t * t * (3.0 - 2.0 * t);
}
fn ease(t: f32) -> f32 { return select(1.0 - (1.0 - t) * (1.0 - t), 1.0, t >= 1.0); }
fn rounded(t: f32, q: f32) -> f32 { return select(t * t / (2.0 * q), t - q * 0.5, t >= q); }

fn hash3(a: u32, b: u32, c: u32) -> u32 {
  var h = (a * 0x27d4eb2du) ^ (b * 0x165667b1u) ^ (c * 0x9e3779b1u);
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  h = (h ^ (h >> 12u)) * 0x297a2d39u;
  return h ^ (h >> 15u);
}
fn hashOf(n: i32, c: vec3i, salt: u32) -> u32 { return hash3((u32(c.x) * u32(n) + u32(c.z)) * u32(n) + u32(c.y), u32(n), salt); }

// Face, column and row of a cell that may lie past one rim; x < 0 past two.
fn wrapCell(n: i32, face: i32, i: i32, j: i32) -> vec3i {
  let outI = i < 0 || i >= n; let outJ = j < 0 || j >= n;
  if (!outI && !outJ) { return vec3i(face, i, j); }
  if (outI && outJ) { return vec3i(-1, 0, 0); }
  let seam = SEAMS[face * 4 + select(select(3, 2, j < 0), select(1, 0, i < 0), outI)];
  let past = select(j, i, outI); var depth = select(past - n, -1 - past, past < 0); var run = select(i, j, outI);
  if ((seam & 16u) != 0u) { depth = n - 1 - depth; }
  if ((seam & 32u) != 0u) { run = n - 1 - run; }
  return select(vec3i(i32(seam & 7u), run, depth), vec3i(i32(seam & 7u), depth, run), (seam & 8u) != 0u);
}

fn onFace(face: i32, u: f32, v: f32) -> vec3f {
  switch (face) {
    case 0: { return vec3f(1.0, v, -u); }
    case 1: { return vec3f(-1.0, v, u); }
    case 2: { return vec3f(u, 1.0, -v); }
    case 3: { return vec3f(u, -1.0, v); }
    case 4: { return vec3f(u, v, 1.0); }
    default: { return vec3f(-u, v, -1.0); }
  }
}
fn place(face: i32, s: f32, t: f32) -> vec3f { let q = tangent((vec2f(s, t) - 0.5) * HALF_PI); return normalize(onFace(face, q.x, q.y)); }
fn spot(n: i32, c: vec3i, salt: u32, jitter: f32) -> vec3f {
  let h = hashOf(n, c, salt);
  return place(c.x, (f32(c.y) + 0.5 + (f32(h & 65535u) / 65536.0 - 0.5) * jitter) / f32(n),
    (f32(c.z) + 0.5 + (f32(h >> 16u) / 65536.0 - 0.5) * jitter) / f32(n));
}
// Where a direction lies on the page's own face, which it may just have left.
fn across(d: vec3f) -> vec2f {
  let q = vec2f(dot(d, page.along.xyz), dot(d, page.across.xyz)) / dot(d, page.out_.xyz);
  return turned(q) / HALF_PI + 0.5;
}

// ---- the simplex noise of terrain-noise.js, one table of 256 bytes a field
fn perm(field: u32, i: i32) -> i32 { let k = u32(i & 255); return i32((perms[field * 64u + (k >> 2u)] >> ((k & 3u) * 8u)) & 255u); }
fn lean(h: i32, d: vec3f) -> f32 {
  let g = h % 12; let k = g >> 2u; let a = 1.0 - 2.0 * f32(g & 1); let b = 1.0 - f32(g & 2);
  return a * select(d.x, d.y, k == 2) + b * select(d.z, d.y, k == 0);
}
const SITES = array<vec3i, 14>(vec3i(-1,0,0), vec3i(0,-1,0), vec3i(0,0,-1), vec3i(0,0,0), vec3i(0,0,1), vec3i(0,1,0), vec3i(0,1,1),
  vec3i(1,0,0), vec3i(1,0,1), vec3i(1,1,0), vec3i(1,1,1), vec3i(1,1,2), vec3i(1,2,1), vec3i(2,1,1));
fn noise(field: u32, p: vec3f) -> f32 {
  let c = floor(p + (p.x + p.y + p.z) / 3.0); let q = p - c + (c.x + c.y + c.z) / 6.0; let i = vec3i(c); var sum = 0.0;
  for (var k = 0; k < 14; k++) {
    let o = SITES[k]; let w = vec3f(o); let d = q - w + (w.x + w.y + w.z) / 6.0; var a = 0.6 - dot(d, d);
    if (a > 0.0) { a *= a; sum += a * a * lean(perm(field, i.x + o.x + perm(field, i.y + o.y + perm(field, i.z + o.z))), d); }
  }
  return 32.0 * sum;
}
fn fbm(field: u32, p: vec3f, first: f32, octaves: i32, gain: f32, wider: f32, most: f32) -> f32 {
  var sum = 0.0; var amp = 1.0; var norm = 0.0; var at = first;
  for (var o = 0; o < octaves; o++) {
    let k = select(admit(at, most), 1.0, o == 0);
    if (k > 0.0) { sum += amp * k * noise(field, p * at + vec3f(0.0, f32(o) * 19.19, 0.0)); }
    norm += amp; amp *= gain; at *= wider;
  }
  return sum / norm;
}

// ---- the map
struct Site { bed: f32, slope: f32, width: f32, code: u32 }
fn site(c: vec3i) -> Site {
  let a = textureLoad(ground, vec2i(c.y, c.z), c.x, 0).r; let code = textureLoad(flows, vec2i(c.y, c.z), c.x, 0).r;
  let k = f32((a >> 16u) & 255u) / 255.0;
  return Site(f32(i32(a << 16u) >> 16u) * 0.5, 0.5 * k * k, world.cell * exp(log(0.004) * (1.0 - f32(a >> 24u) / 255.0)), code);
}
fn receiver(c: vec3i, code: u32) -> vec3i {
  let k = code & 15u; if (k > 7u) { return c; }
  let r = wrapCell(world.n, c.x, c.y + STEP_I[k], c.z + STEP_J[k]); return select(r, c, r.x < 0);
}
// Side slope, and share of sea
fn steepness(st: vec2f) -> vec2f {
  let q = st * f32(world.n) - 0.5; let g = floor(q); let w = q - g; var sum = 0.0; var all = 0.0; var wet = 0.0;
  for (var k = 0; k < 4; k++) {
    let c = wrapCell(world.n, page.face, i32(g.x) + (k & 1), i32(g.y) + (k >> 1u)); if (c.x < 0) { continue; }
    let e = select(1.0 - w.x, w.x, (k & 1) == 1) * select(1.0 - w.y, w.y, k > 1); let s = site(c); all += e;
    if ((s.code & 16u) != 0u) { wet += e; } else { sum += e * s.slope; }
  }
  return vec2f(select(0.004, sum / (all - wet), all - wet > 1e-6), wet / all);
}
// How many of its nodes it is to the sea, up to seven
fn seaward(st: vec2f) -> f32 {
  let q = st * f32(world.n) - 0.5; let g = floor(q); let w = q - g; var sum = 0.0; var all = 0.0;
  for (var k = 0; k < 4; k++) {
    let c = wrapCell(world.n, page.face, i32(g.x) + (k & 1), i32(g.y) + (k >> 1u)); if (c.x < 0) { continue; }
    let e = select(1.0 - w.x, w.x, (k & 1) == 1) * select(1.0 - w.y, w.y, k > 1); all += e; sum += e * f32(textureLoad(flows, vec2i(c.y, c.z), c.x, 0).r >> 5u);
  }
  return sum / all;
}
fn spline(t: f32) -> vec4f { let a = 1.0 - t; let t2 = t * t; let t3 = t2 * t; return vec4f(a * a * a, 3.0 * t3 - 6.0 * t2 + 4.0, -3.0 * t3 + 3.0 * t2 + 3.0 * t + 1.0, t3) / 6.0; }
fn broad(level: i32, st: vec2f) -> f32 {
  let n = world.n >> u32(max(level, 0)); let q = st * f32(n) - 0.5; let g = floor(q); let wx = spline(q.x - g.x); let wy = spline(q.y - g.y); var sum = 0.0; var all = 0.0;
  for (var k = 0; k < 16; k++) {
    let c = wrapCell(n, page.face, i32(g.x) - 1 + (k & 3), i32(g.y) - 1 + (k >> 2u)); if (c.x < 0) { continue; }
    let w = wx[k & 3] * wy[k >> 2u]; all += w;
    if (level < 0) { let s = site(c); sum += w * select(-4.0, s.bed, (s.code & 16u) != 0u); }
    else { sum += w * f32(textureLoad(means, vec2i(c.y, c.z), c.x, level).r) * 0.5; }
  }
  return sum / all;
}
fn climateAt(st: vec2f) -> f32 {
  let q = st * f32(world.m) - 0.5; let g = floor(q); let wx = spline(q.x - g.x); let wy = spline(q.y - g.y); var sum = 0.0; var all = 0.0;
  for (var k = 0; k < 16; k++) {
    let c = wrapCell(world.m, page.face, i32(g.x) - 1 + (k & 3), i32(g.y) - 1 + (k >> 2u)); if (c.x < 0) { continue; }
    let w = wx[k & 3] * wy[k >> 2u]; all += w; sum += w * textureLoad(climate, vec2i(c.y, c.z), c.x, 0).r;
  }
  return sum / all;
}
fn bankAt(d: vec3f) -> f32 { return 1.0 + ${f(BANKS[0])} * noise(0u, d * (world.R / 3300.0)) + ${f(BANKS[1])} * noise(0u, d * (world.R / 1150.0)); }

// ---- the three kinds of valley: rivers of the map (-1), tributaries (0) and
// ravines (1), how far their floors and divides are rounded and how steeply
// their sides stand
fn cellsOf(tier: i32) -> i32 { return world.n << u32(2 * tier + 2); }
fn cellOfTier(tier: i32) -> f32 { return world.cell / f32(1 << u32(2 * tier + 2)); }
fn footOf(tier: i32, alpine: f32) -> f32 { return cellOfTier(tier) * select(mix(0.09, 0.06, alpine), select(mix(0.16, 0.07, alpine), 0.13, tier < 0), tier < 1); }
fn crestOf(tier: i32, alpine: f32) -> f32 { return cellOfTier(tier) * select(mix(0.10, 0.02, alpine), select(mix(0.10, 0.035, alpine), 0.055, tier < 0), tier < 1); }
fn sheer(tier: i32, steep: f32) -> f32 { return steep * select(${f(DEFAULTS.cut)} + ${f(DEFAULTS.cliff)} * smoothstep(0.12, 0.42, steep), select(${f(DEFAULTS.side)}, 1.0, tier < 0), tier < 1); }
fn alpineOf(steep: f32) -> f32 { return smoothstep(0.12, 0.4, steep); }
// how hollow those sides are, and how much steeper one summit stands than the next (FACE and PEAKS in landform.js)
fn hollowOf(tier: i32, alpine: f32) -> vec2f { return select(vec2f(1.0 - ${f(1 - FACE[0])} * alpine, ${f(FACE[1])} * alpine), vec2f(1.0, 0.0), tier < 0); }
// how high a side stands so many metres out, and how steeply, as a share of the slope that it has at large
fn climbOf(run: f32, wet: bool, hollow: vec2f) -> vec2f {
  let L = select(${f(FACE[3])}, ${f(FACE[2])}, wet); let part = L / (run + L); let past = select(max(0.0, run * ${f(1 / FACE[4])} - 1.0), 0.0, wet);
  return vec2f(run * (hollow.x + hollow.y * (1.0 - part + past * past)), hollow.x + hollow.y * (1.0 - part * part + past * (3.0 * past + 2.0)));
}
fn highland(steep: f32) -> f32 { return smoothstep(0.2, 0.42, steep); }
fn summit(steep: f32, bank: f32, most: f32) -> f32 { return steep * (1.0 + ${f(PEAKS)} * highland(steep) * clamp((bank - 1.0) * ${f(1 / (BANKS[0] + BANKS[1]))} + most, -1.0, 1.0)); }
fn apron(w: f32) -> f32 { return 0.4 * min(w, 600.0); }

// ---- reaches: three straight pieces to a cell, ${PIECE} vectors to a piece:
// start, one over the square of the run | run, bed | drop, half the width and
// its change, 1 or if another goes on from its end 2, and a random number up
// to 0.4 | fall, half the water | change of both | how much steeper than usual
// its sides stand, change of that, how far off its direction it sets out at
// either end | half the width of the lake at either end, and how high that stands,
// or for a brook if it is a dry one, and where it ends in another (DRY in landform.js);
// for the marsh there, below zero, half its width and how wide the floor would be without it
fn fallOf(a: vec3f, b: vec3f, drop: f32) -> vec3f { let d = b - a; return select(d * (drop / (max(dot(d, d), 1e-20) * world.R)), vec3f(0.0), drop == 0.0); }
fn waterWidth(w: f32) -> f32 { let more = max(0.0, w - 50.0); return 1.5 + 0.13 * more / (1.0 + more / 9000.0); }
fn unit(d: vec3f) -> vec3f { let l = length(d); return select(vec3f(0.0), d / l, l > 0.0); }
// how far to the left of a piece the river runs there, as a slope
fn leanTo(way: vec3f, along: vec3f, left: vec3f) -> f32 { let l = length(way); if (l < 1e-9) { return 0.0; } return clamp(dot(way, left) / max(dot(way, along), 0.45 * l), -1.1, 1.1); }
fn lay(at: u32, a: vec3f, b: vec3f, high: vec2f, wide: vec2f, fa: vec3f, fb: vec3f, h: u32, brook: vec2f, sides: vec2f, on: bool, join: bool, meets: f32, lakes: vec4f, bogs: vec2f) {
  let e = b - a; let side = cross(a + page.centre.xyz, e); let bend = vec2f(f32(h & 1023u), f32((h >> 10u) & 1023u)) / 1023.0 * 0.42 - 0.21; let v = fb - fa; let hash = h ^ (h >> 13u);
  let wa = select(brook.x, waterWidth(wide.x), wide.x > 0.0); let wb = select(brook.y, min(waterWidth(wide.y), 1.25 * wa), wide.x > 0.0);
  var ends = array<vec3f, 4>(a, a + e / 3.0 + side * bend.x, a + e * (2.0 / 3.0) + side * bend.y, b); var ways = array<vec3f, 3>(unit(ends[1] - ends[0]), unit(ends[2] - ends[1]), unit(ends[3] - ends[2]));
  for (var q = 0u; q < 3u; q++) {
    let t0 = f32(q) / 3.0; let d = ends[q + 1u] - ends[q]; let l2 = dot(d, d); let o = at + q * ${PIECE}u; let way = ways[q]; let left = cross(ends[q] + page.centre.xyz, way);
    var first = -fa; if (q > 0u) { first = way + ways[q - 1u]; } var last = select(-fb, vec3f(0.0), join); if (q < 2u) { last = way + ways[q + 1u]; }
    let odd = f32(((hash * (40505u + 2u * q)) >> 16u) & 1023u) / 1023.0;
    reaches[o] = vec4f(ends[q], select(0.0, 1.0 / l2, l2 > 0.0)); reaches[o + 1u] = vec4f(d, high.x + (high.y - high.x) * t0);
    let w0 = wide.x + (wide.y - wide.x) * t0; let w1 = w0 + (wide.y - wide.x) / 3.0; let from_ = mix(bogs.x, bogs.y, t0); let to = mix(bogs.x, bogs.y, f32(q + 1u) / 3.0); let floor_ = floorOf(w0, from_);
    reaches[o + 2u] = vec4f((high.y - high.x) / 3.0, floor_, floorOf(w1, to) - floor_, select(1.0, 2.0, (q < 2u || on) && l2 > 0.0) + 0.4 * odd);
    reaches[o + 3u] = vec4f(fa + v * t0, wa + (wb - wa) * t0); reaches[o + 4u] = vec4f(v / 3.0, (wb - wa) / 3.0);
    reaches[o + 5u] = vec4f(sides.x + (sides.y - sides.x) * t0, (sides.y - sides.x) / 3.0, leanTo(first, way, left), leanTo(last, way, left));
    reaches[o + 6u] = vec4f(select(select(vec2f(0.0), lakes.xy, q == 0u), vec2f(-from_, w0), from_ > 0.0), select(select(vec2f(0.0), select(lakes.zw, vec2f(0.0, meets), join), q == 2u), vec2f(-to, w1), to > 0.0));
  }
}
fn noReach(at: u32) { for (var q = 0u; q < 3u; q++) { reaches[at + q * ${PIECE}u + 2u] = vec4f(0.0); } }

const NONE: u32 = 0xffffffffu;
fn listOf(texel: vec2f) -> u32 { if (page.listed == 0) { return NONE; } let t = vec2u(texel + LEAD) / ${TILE}u; return (t.y * TILES + t.x) * ${LIST}u; }
struct Valley { h: f32, bed: f32, tilt: f32, dell: f32, grad: vec3f, apart: f32, lie: vec3f, floor_: f32, reach: u32 }
struct Rise { h: f32, low: f32, d: f32, t: f32, away: vec3f, side: f32, rest: vec3f }
fn isBrook(o: u32) -> bool { let c = reaches[o + 2u]; return c.y == 0.0 && c.z == 0.0; }
fn isDry(o: u32) -> bool { return reaches[o + 6u].y == ${DRY}.0 && isBrook(o); }
fn meetsAt(o: u32) -> f32 { let code = reaches[o + 6u].w; return select(0.0, code, abs(code) >= 2.0 && isBrook(o)); }
// How a piece of a valley bends, and where on it a place comes nearest, which
// lies at q from its start: how far along, and how it lies to that (bow and
// beside in landform.js)
fn bow(k: vec2f, t: f32) -> f32 { let u = 1.0 - t; return t * u * (k.x * u - k.y * t); }
struct Beside { t: f32, away: vec3f, left: vec3f, bend: f32 }
fn beside(o: u32, q: vec3f, up: vec3f) -> Beside {
  let l2 = reaches[o].w; let b = reaches[o + 1u].xyz; let k = reaches[o + 5u].zw; let left = cross(up, b); let s = dot(q, b) * l2; var t = saturate(s); let u = 1.0 - t;
  let turn = k.x * u * (1.0 - 3.0 * t) - k.y * t * (2.0 - 3.0 * t); let off = dot(q, left) * l2 - bow(k, t); let far = 11.0 * off * off;
  t = saturate(t + (s - t + off * turn) / ((1.0 + turn * turn) * (1.0 + far * far))); let bend = bow(k, t);
  return Beside(t, q - b * t - left * bend, left, bend);
}
// The first foot is for a ravine, the second for a valley with water in it,
// which keeps its own round floor among ravines
fn riseOver(o: u32, p: vec3f, up: vec3f, steep: f32, foot: vec2f, hollow: vec2f, bank: f32) -> Rise {
  let c = reaches[o + 2u]; if (c.w == 0.0) { return Rise(1e9, 0.0, 1e9, 1.0, vec3f(0.0), 0.0, vec3f(0.0)); }
  let b = reaches[o + 1u]; let s = reaches[o + 5u].xy; let by = beside(o, p - reaches[o].xyz, up); let t = by.t; let away = by.away; let d = length(away) * world.R; let w = (c.y + c.z * t) * bank;
  let wet = reaches[o + 3u].w > 0.0; let e = max(d - w, 0.0); let g = select(foot.x, foot.y, wet) + apron(w); let r = sqrt(e * e + g * g); let low = b.w + c.x * t; let k = steep * (s.x + s.y * t);
  let side = climbOf(r - g, wet, hollow);
  return Rise(low + k * side.x, low, d - w, t, away, k * e / r * side.y, b.xyz * (1.0 - t) - by.left * by.bend);
}
// The reaches of 5 x 5 cells around a place, of the map and of every kind of
// valley up to a tier; or, where a tile has a list, those that matter in it.
struct Near { a: vec2i, b: vec2i, c: vec2i, list: u32, count: i32, mixed: bool }
fn around(at: vec2f, g: i32) -> vec2i { return clamp(vec2i(floor(at * f32(cellsOf(g - 1)))) - page.grid[g].xy, vec2i(2), page.grid[g].zw - 3); }
fn nearby(at: vec2f, tier: i32, list: u32) -> Near {
  var n = Near(around(at, 0), vec2i(0), vec2i(0), 0u, 75 * (tier + 2), false); if (tier >= 0) { n.b = around(at, 1); } if (tier >= 1) { n.c = around(at, 2); }
  if (list != NONE) { let told = tiles[list]; let count = told & 0xffffu; if (count < ${LIST}u) { n.list = list + 1u; n.count = i32(count); n.mixed = told > count; } }
  return n;
}
// Whether a reach is one of those 5 x 5 cells hold. A tile that lies across a line
// of their grid lists what matters on both sides of it, and the processor, which
// goes by the cell a place is in, would not have heard of the half of it.
fn heard(n: Near, o: u32) -> bool {
  let r = i32(o / ${REACH}u); let g = r / HELD; let k = r % HELD; let wide = page.grid[g].z; let c = select(select(n.c, n.b, g == 1), n.a, g == 0);
  return all(abs(vec2i(k % wide, k / wide) - c) <= vec2i(2));
}
fn piece(n: Near, i: i32) -> u32 {
  if (n.list > 0u) { return tiles[n.list + u32(i)]; }
  let g = i / 75; let k = (i % 75) / 3; let c = select(select(n.c, n.b, g == 1), n.a, g == 0) + vec2i(k % 5 - 2, k / 5 - 2);
  return u32(g * HELD + c.y * page.grid[g].z + c.x) * ${REACH}u + u32(i % 3) * ${PIECE}u;
}
// Their average, the lowest counting most. A reach leaves its lower end to the
// next one, or a place where several meet would count once for each.
fn valley(tier: i32, p: vec3f, up: vec3f, n: Near, ls: vec2f, bank: f32) -> Valley {
  let alpine = alpineOf(ls.x); let foot = vec2f(footOf(tier, alpine), footOf(min(tier, 0), alpine)); let steep = sheer(tier, ls.x); let k_ = crestOf(tier, alpine) * steep + 0.3 + 3.0 * ls.y; let rim = 0.12 * cellOfTier(tier); let hollow = hollowOf(tier, alpine);
  // how far off the floor of a valley with water in it is, tributaries tell
  let foot0 = footOf(0, alpine); let steep0 = sheer(0, ls.x); let k0 = crestOf(0, alpine) * steep0 + 0.3 + 3.0 * ls.y; let rim0 = 0.12 * cellOfTier(0);
  var low = 1e9; var low0 = 1e9; var first = 2.0; var nearest = 0u;
  for (var i = 0; i < n.count; i++) {
    let o = piece(n, i); if (n.mixed && !heard(n, o)) { continue; } let r = riseOver(o, p, up, steep, foot, hollow, bank); if (r.h > 1e8) { continue; }
    if (r.h < low - 0.01 || (r.h < low + 0.01 && r.t < first)) { nearest = o; first = r.t; } low = min(low, r.h);
    if (tier > 0 && reaches[o + 3u].w > 0.0) { let e = max(r.d, 0.0); low0 = min(low0, r.low + steep0 * climbOf(sqrt(e * e + foot0 * foot0) - foot0, true, hollow).x); }
  }
  var sum = 0.0; var rise = 0.0; var grad = vec3f(0.0); var turn = vec3f(0.0); var lie = vec3f(0.0); var share = 0.0; var all = 0.0; var beds = 0.0; var tilt = 0.0; var near = rim; var near0 = rim0;
  for (var i = 0; i < n.count; i++) {
    let o = piece(n, i); if (n.mixed && !heard(n, o)) { continue; } let r = riseOver(o, p, up, steep, foot, hollow, bank); if (r.h > 1e8) { continue; } let fall = reaches[o + 3u];
    if (tier > 0 && fall.w > 0.0) { let d = max(r.d, 0.0); let e = (r.low + steep0 * climbOf(sqrt(d * d + foot0 * foot0) - foot0, true, hollow).x - low0) / (k0 * CUT); if (e < 1.0) { near0 = min(near0, d + rim0 * e * e); } }
    let e = (r.h - low) / k_; if (e >= CUT) { continue; }
    // one that lies well above the lowest and far off is let go before a page, or the list of a tile, loses sight of it
    let c = reaches[o + 2u]; let there = select(1.0 - smoothstep(0.4, 1.4, e) * smoothstep(${f(WANES[0])}, ${f(WANES[1])}, r.d / cellOfTier(select(1, 0, fall.w > 0.0))), 1.0, c.y + c.z * r.t > 0.0); if (there <= 0.0) { continue; }
    let a = reaches[o]; let b = reaches[o + 1u]; let s = reaches[o + 5u].xy; let d = length(r.away) * world.R; let away = r.away * select(0.0, r.side / d * world.R, d > 0.0);
    let run = select(0.0, (c.x + (r.h - r.low) * s.y / (s.x + s.y * r.t)) * a.w / world.R, r.t > 0.0 && r.t < 1.0); let x1 = away + fall.xyz + reaches[o + 4u].xyz * r.t; let w = (exp(-e) - LAST) * there; let c1 = (1.0 - e / CUT) * (1.0 - e / CUT) * there;
    let u = r.away - r.rest; let d1 = length(u) * world.R; let w1 = (c.y + c.z) * bank; let e1 = max(d1 - w1, 0.0); let f1 = select(foot.x, foot.y, fall.w > 0.0) + apron(w1); let r1 = sqrt(e1 * e1 + f1 * f1); let sides = steep * (s.x + s.y); let side1 = climbOf(r1 - f1, fall.w > 0.0, hollow); let h1 = b.w + c.x + sides * side1.x; let on = c.w > 1.5;
    if (h1 > r.h || !on) {
      let x = w * (away + run * b.xyz); sum += w; rise += w * e; grad += x; turn += e * x; var own = w; let last = (h1 - low) / k_;
      if (last < CUT && on) { let v = (LAST - exp(-last)) * there; let y = v * select(0.0, sides * side1.y * e1 / r1 / d1 * world.R, d1 > 0.0) * u; own += v; sum += v; rise += v * last; grad += y; turn += last * y; }
      beds += own * r.low; tilt += own * r.side;
    }
    near = min(near, max(r.d, 0.0) + rim * (e / CUT) * (e / CUT)); lie += c1 * x1; share += c1; all += c1 * length(x1);
  }
  // opposed slopes cancel: how far they do tells how far off the divide is
  var v: Valley; let same = min(1.0, length(lie) / (all + 1e-12)); let all_ = max(sum, 1e-3); let mean = rise / all_; let g = ((1.0 + mean) * grad - turn) / all_; let s = lie / share;
  v.h = low + k_ * mean; v.grad = g - dot(g, up) * up; v.lie = s - dot(s, up) * up; v.bed = beds / all_; v.tilt = tilt / all_; v.dell = max(0.0, near); v.apart = 1.0 - sqrt((1.0 - same) / (1.0 + same)); v.floor_ = select(v.dell, max(0.0, near0), tier > 0); v.reach = nearest;
  return v;
}

// ---- rivers: metres from the water's edge, below zero on the water; half its
// width; how high the water stands, and the bed or the bank over it; how
// steeply it falls and which way it runs. Where a texel is far wider than a
// river it is drawn wider.
${CHANNEL_WGSL}
${FALLS_WGSL}
${FIRE_HILL_WGSL}
fn strays(steep: f32) -> f32 { return min(150.0, 0.9 / (steep + 0.002)); }
fn wildness(fall: vec3f) -> f32 { return smoothstep(${f(TORRENT[0])}, ${f(TORRENT[1])}, length(fall)); }
struct Water { edge: f32, half_: f32, level: f32, rel: f32, fall: f32, white: f32, way: vec3f, off: f32, side: f32, seed: f32, meets: f32, from_: f32, ends: f32, far: f32, out_: f32, near_: f32, own: f32, still: f32, calm: f32, bog: f32, rag: f32, lay: vec3f, cut: f32, bare: f32 }
fn beyond(s: vec2f, end: f32, swing: f32) -> f32 { return length(max(vec2f(max(-s.x, s.x - end), abs(s.y) - swing), vec2f(0.0))); }
fn apart(edge: f32, half_: f32, low: f32) -> f32 { return min(edge, 8.0) + max(0.0, edge - 8.0) * (1.0 + ${f(SANDS[2])} * low * (1.0 - smoothstep(1.5, 6.0, half_))); }
// (all of it, and of the widest bays alone)
fn rags(d: vec3f, see: f32) -> vec2f {
  var sum = vec2f(0.0); for (var i = 0; i < ${RAGGED.length}; i++) { let w = RAGGED[i]; let e = world.R / w.x; let lod = admit(e, see); if (lod == 0.0) { break; } let more = lod * w.y * noise(0u, d * e + vec3f(f32(i) * 17.0, -9.0, 31.0)); sum += vec2f(more, select(0.0, more, i < ${BAYS})); }
  return sum;
}
fn lowly(h: f32) -> f32 { return 1.0 - smoothstep(${f(RAGGED_TO[0])}, ${f(RAGGED_TO[1])}, abs(h)); }
fn unragged(to: f32, sum: f32) -> f32 {
  var h = to; const WIDE = ${f(RAGGED_TO[1] - RAGGED_TO[0])};
  for (var i = 0; i < 4; i++) { let t = saturate((abs(h) - ${f(RAGGED_TO[0])}) / WIDE); h -= (h + sum * (1.0 - t * t * (3.0 - 2.0 * t)) - to) / max(0.3, 1.0 - sign(h) * sum * 6.0 * t * (1.0 - t) / WIDE); }
  return h;
}
fn smoothed(to: f32, sum: f32) -> f32 { return select(unragged(to, sum), to, abs(to) > ${f(RAGGED_TO[1] + 40)}); }
// How high the water of a marsh stands whose river would stand at h, and how much of
// it the sea has
fn steady(h: f32, rag: vec2f) -> vec2f {
  let to = h + rag.y * lowly(h); let given = smoothstep(${f(MARSH.gives[0])}, ${f(MARSH.gives[1])}, -to); return vec2f(smoothed(mix(max(to, ${f(MARSH.least)}), to, given), rag.x), given);
}
${SWAMP_WGSL}
// How high its ground stands over the water, so many metres inside of it and so many
// from the edge of its river, how high that water does, which would be at level, and
// how much of a wood it is: hummocks in landform.js
const DAMS = array<vec2f, ${STEPS.winds.length}>(${STEPS.winds.map((w) => `vec2f(${f(w[0])}, ${f(w[1])})`).join(', ')});
fn hummocks(d: vec3f, level: f32, bog: f32, edge: f32, sum: f32, way: vec3f) -> vec3f {
  let R = world.R; let see = page.see; let high = level + sum * lowly(level); var at = high;
  for (var i = 0; i < ${STEPS.winds.length}; i++) { let e = R / DAMS[i].x; let lod = admit(e, see); if (lod > 0.0) { at += DAMS[i].y * lod * noise(0u, d * e + vec3f(7.0, 13.0 * f32(i), 3.0)); } }
  let k = floor(at / ${f(STEPS.step)}); let t = at / ${f(STEPS.step)} - k; let off = smoothstep(3.0, 60.0, edge); let dam = max(smoothstep(${f(STEPS.from)}, ${f(STEPS.over)}, t), 1.0 - smoothstep(0.0, ${f(STEPS.to)}, t)) * off * smoothstep(${f(MARSH.least)}, ${f(MARSH.least + 0.5)}, high);
  let to = max(min(high, ${f(MARSH.least)}), ${f(STEPS.step)} * (k + smoothstep(${f(STEPS.over)}, 1.0, t) - 0.46)); let stands = mix(level, smoothed(to, sum), off * smoothstep(-RIM, 0.0, bog));
  let lies = swampGround(d, bog, RIM, edge, way, ${f(STEPS.dam)} * dam, see); return vec3f(lies.x, stands, lies.y);
}
// (raw is the place itself, before it strays: a lake is level however ragged the land)
fn riverAt(n: Near, raw: vec3f, p: vec3f, up: vec3f, at: vec2f, bank: f32, stray: f32, low: f32) -> Water {
  const DRIFT = array<vec3f, ${DRIFT.length}>(${DRIFT.map((b) => `vec3f(${b.map(f).join(', ')})`).join(', ')});
  const EDGES = array<f32, ${EDGES.length}>(${EDGES.map(f).join(', ')});
  let R = world.R; let wide = page.out_.w; var found: array<Water, ${NEAR}>; var count = 0; var own = 0; var known = false; var rain = 1.0; var drift: array<vec3f, ${DRIFT.length}>; var edges: array<f32, ${EDGES.length}>; var far = 1e5; var close = false; var sounded = false; var rag = vec2f(0.0); var deepest = -RIM; var pool = 0.0; var pools = 0.0; var lay = vec3f(0.0);
  for (var i = 0; i < n.count; i++) {
    let o = piece(n, i); if (n.mixed && !heard(n, o)) { continue; } let c = reaches[o + 2u]; let water = reaches[o + 3u].w; if (c.w == 0.0 || !(water > 0.0) || isDry(o)) { continue; } let a = reaches[o]; if (!(a.w > 0.0)) { continue; }
    let b = reaches[o + 1u]; var q = p - a.xyz; let by = beside(o, q, up); let t0 = by.t; let floor_ = c.y + c.z * t0; let lakes = reaches[o + 6u]; let reach_ = ${f(FAR)} + 3.0 * water + 1.4 * max(max(lakes.x, lakes.z), 0.0); let bogs = max(max(-lakes.x, -lakes.z), 0.0); let more = select(0.0, max(0.0, 1.55 * bogs + min(1.33 * RIM, bogs) - reach_), bogs > 0.0); let told = apart(${f(FAR)} + 2.0 * water, water, low); let away = length(by.away) * R - reach_;
    let from_ = select(c.y, lakes.y, lakes.x < 0.0); let to = select(c.y + c.z, lakes.w, lakes.z < 0.0); let belt = mix(from_, to, t0); let w = 14.0 + belt + ${f(WINDS)} * stray; let give = ${f(GIVE)} * w;
    let code = meetsAt(o); let met = code != 0.0; let most = give + 1.9 * max(1.0, ${f(LOOP[2])} * (belt * bank + ${f(WINDS)} * stray)) + select(0.0, ${f(SEEKS)}, met); if (away > most + more) { far = min(far, told + away); continue; }
    // into the frame of this piece: along it, and to its left
    let fall0 = reaches[o + 3u].xyz; let fall1 = reaches[o + 4u].xyz;
    let len = R / sqrt(a.w); let along = b.xyz * sqrt(a.w); let left = cross(up, along); let all = wildness(fall0 + 0.5 * fall1); let change = reaches[o + 4u].w;
    let stop = select(len, (floor(abs(code)) - 2.0) / 1000.0 * len, met); let last = min(len, stop + ${f(PAST)});
    var W = windings(len, (water + 0.5 * change) * (1.0 - 0.4 * all), 0.5 * (from_ + to) * bank + ${f(WINDS)} * stray, all, reaches[o + 5u].zw, fract(c.w) / 0.4); let swing = W.amp + 0.15 * (abs(W.k0) + abs(W.k1)) * len; if (met) { W.end = stop + ${f(SEEKS)}; }
    let blend = smoothstep(0.75, 1.0, away / most); let s0 = vec2f(dot(q, along), dot(q, left)) * R; let off0 = beyond(s0, last, swing) - reach_; if (beyond(s0, W.end, swing) > reach_ + give + more) { far = min(far, told + mix(off0, away, blend)); continue; }
    if (!known) {
      known = true;
      for (var k = 0; k < ${DRIFT.length}; k++) { let e = R / DRIFT[k].x; let u = admit(e, page.see) / R; if (u > 0.0) { let v = u * vec3f(noise(0u, up * e + vec3f(5.0, 0.0, 0.0)), noise(0u, up * e + vec3f(0.0, 5.0, 0.0)), noise(0u, up * e + vec3f(0.0, 0.0, 5.0))); drift[k] = v - dot(v, up) * up; } }
    }
    let fall = fall0 + fall1 * t0; let fall2 = dot(fall, fall); let wild0 = wildness(fall); let on = wild0 / (fall2 + 1e-12);
    for (var k = 0; k < ${DRIFT.length}; k++) { q += min(DRIFT[k].y * w, DRIFT[k].z * DRIFT[k].x) * (1.0 - 0.6 * wild0) * (drift[k] - on * dot(drift[k], fall) * fall); }
    let s = vec2f(dot(q, along), dot(q, left)) * R; let out_ = beyond(s, W.end, swing);
    if (bogs > 0.0) {
      let u = saturate(s.x / len); let marsh = mix(max(0.0, -lakes.x), max(0.0, -lakes.z), u) * bank; let off = length(vec2f(s.y - bow(reaches[o + 5u].zw, u) * len, max(0.0, max(-s.x, s.x - len)))); var bog = inside(marsh, 1.0 + R * (${f(MARSH.varies[0])} * drift[1].x + ${f(MARSH.varies[1])} * drift[2].x), off);
      if (bog > -RIM) {
        if (!sounded) { sounded = true; rag = rags(raw, page.see); } let bed = b.w + c.x * u; let level = steady(bed - min(bankHeight(water + change * u), max(0.3, 0.5 * bed)), rag); bog -= level.y * (1.6 * marsh + RIM);
        // the nearest counts by far the most for how high the water stands
        if (bog > -RIM) { let near = 100.0 / (off + 30.0); let v = near * near * near; let x = smoothstep(-RIM, 0.0, bog) * v * v; deepest = max(deepest, bog); pool += x * level.x; pools += x; lay += x * along; }
      }
    }
    if (out_ > reach_) { far = min(far, told + mix(mix(beyond(s, last, swing) - reach_, off0, smoothstep(0.75, 1.0, off0 / give)), away, blend)); continue; }
    if (!close) {
      close = true; rain = 0.35 + 0.65 * smoothstep(-0.6, 0.1, climateAt(at));
      for (var k = 0; k < ${EDGES.length}; k++) { let e = R / EDGES[k]; let u = admit(e, page.see); if (u > 0.0) { edges[k] = u * noise(0u, up * e + vec3f(0.0, 7.0, 3.0 * f32(k))); } }
    }
    if (count >= ${NEAR}) { continue; } let ways = nearest(W, s);
    let F = fallFrom(u32(round(fract(c.w) / 0.4 * 1023.0)), len, select(len, stop, met), -c.x, water + 0.5 * change, b.w, lakes.x != 0.0 || lakes.z != 0.0 || page.see <= R / 1800.0); var brink: Course; if (F.high > 0.0) { brink = course(W, F.at); }
    for (var lap = 0; lap < 2 && count < ${NEAR}; lap++) {
    let at_ = select(ways.x, ways.y, lap == 1); if (at_ < 0.0) { break; }
    var e = course(W, at_); let tangent_ = normalize(e.d); let gap = s - e.at; let left_ = tangent_.x * gap.y - tangent_.y * gap.x; let off = length(gap) * select(1.0, -1.0, left_ < 0.0); let side = clamp(1.1 * left_ / (abs(off) + 1e-6), -1.0, 1.0);
    // near the middle of a tight bend it counts how far along the piece one is
    let turn = (tangent_.x * e.dd.y - tangent_.y * e.dd.x) / dot(e.d, e.d); let sure = smoothstep(0.05, 0.6, 1.0 - turn * off); if (sure < 1.0) { e = course(W, mix(clamp(s.x, 0.0, W.end), at_, sure)); }
    let t = min(1.0, e.s / len); var wild = wildness(fall0 + fall1 * t); var pool = mix(0.5, e.sn * e.sn, e.w); var half_ = (water + change * t) * rain * (1.0 - 0.4 * wild) * (1.08 - 0.16 * pool); if (wide <= 6.0 && half_ > 0.12 * wide) { half_ = max(half_, 0.3 * wide); }
    let own_ = half_; var still = 0.0; var calm = 0.0; var stands = 0.0;
    for (var k = 0; k < 2; k++) {
      let l = select(lakes.zw, lakes.xy, k == 0); let a_ = l.x * smoothstep(0.45, 0.8, rain); if (!(a_ > 1.0)) { continue; } let long = min(${f(LAKES.long)} * a_, len / 1.5); let at1 = select(len - e.s, e.s, k == 0) / long; if (at1 * long >= len) { continue; }
      half_ = max(half_, a_ * sqrt(max(0.0, 1.0 - at1 * at1)) * clamp(1.0 + 0.42 * R * drift[2].x + 0.30 * edges[0] + 0.14 * edges[1], 0.4, 1.4)); still = 1.0 - smoothstep(1.0, len / long, at1); calm = 1.0 - smoothstep(1.0, 1.5, at1); if (!sounded) { sounded = true; rag = rags(raw, page.see); } stands = unragged(l.y, rag.x);
    }
    var fell: Gorge;
    if (F.high > 0.0) {
      let way = normalize(brink.d); let to_ = s - brink.at; let away_ = smoothstep(60.0, 160.0, length(to_)); let down_ = mix(dot(to_, way), e.s - F.at, away_); let aside = mix(way.x * to_.y - way.y * to_.x, off, away_);
      let much = admit(R / (0.2 * W.lam), page.see); let u = descent(W, brink, wild, much).x; let v = descent(W, course(W, F.end), wild, much).x; let x = descent(W, e, wild, much).x;
      fell = gorge(F, down_, aside, select(saturate((v - x) / (v - u)), 0.0, lap == 1), own_, vec3f(edges[2], edges[3], edges[4])); half_ = fell.half_;
    }
    wild *= 1.0 - calm; pool = mix(pool, 0.5, calm);
    var edge = 0.0; for (var k = 0; k < ${EDGES.length}; k++) { edge += min(${f(EDGE[0])} * EDGES[k], ${f(EDGE[1])} * half_ + ${f(EDGE[2])}) * edges[k]; }
    let steps = admit(R / (0.2 * W.lam), page.see); let slope = max(0.0, -c.x / len); let down = descent(W, e, wild, steps); let bed = b.w + c.x * down.x;
    let bar = smoothstep(1.5, 5.0, mix(from_, to, t) / half_) * (1.0 - wild) * clamp(0.85 + 1.2 * edges[0], 0.2, 1.6);
    found[count] = Water(abs(off) - half_ - edge, half_, mix(bed - min(bankHeight(own_), max(0.3, 0.5 * bed)), stands, still), profile(off, side, half_, clamp(5.0 * turn * half_, -1.0, 1.0) * (1.0 - calm), pool, bar, edge, wild * clamp(0.7 + side * (0.9 * edges[1] + 0.9 * edges[2]), 0.1, 1.6)), slope * down.y * (1.0 - calm),
      (1.0 - calm) * whitewater(W, e, wild, steps, slope, half_, clamp(off / half_, -1.0, 1.0), min(14.0, 0.9 * half_) * edges[2] + min(8.0, half_) * edges[3] + min(3.0, 0.5 * half_) * edges[4]), along * tangent_.x + left * tangent_.y, off, side, round(fract(c.w) / 0.4 * 1023.0), select(-1.0, round(fract(abs(code)) * 1024.0 - 0.5), met), sign(code), select(0.0, smoothstep(stop + ${f(PAST - 25)}, stop + ${f(PAST)}, e.s), met), told, smoothstep(0.5, 1.0, out_ / reach_), 0.0, own_, still, calm, 0.0, 0.0, vec3f(0.0), 0.0, 0.0);
    if (F.high > 0.0 && lap == 0) {
      found[count].cut = fell.cut; found[count].bare = fell.bare; found[count].white = max(found[count].white, fell.white); found[count].fall = max(found[count].fall, ${f(RUSH.fall)} * fell.rush); if (found[count].rel < 0.0) { found[count].rel *= 1.0 - ${f(RUSH.thin)} * fell.rush; } let wall = -fell.out_;
      if (wall > -6.0) { let fine = admit(R / 20.0, page.see); let dry = select(0.0, 1.0, wall > 0.0); found[count].edge = max(found[count].edge, mix(found[count].edge, wall, fine)); found[count].rel = max(found[count].rel, mix(found[count].rel, fell.lift, fine * dry)); found[count].fall = max(found[count].fall, dry); found[count].white = max(found[count].white, dry); }
    }
    // the other arm of a bend counts for the less the further off it is
    if (lap == 1) { let less = min(1.0, ways.z * ways.z + 4.0 * (1.0 - abs(side))); found[count].rel += ${f(RISES)} * less; found[count].edge += ${f(MERGE)} * less; found[count].seed = -2.0; }
    count++;
    }
  }
  // one that has come to the other side of the river it ends in is no more,
  // and it goes on for long only where that is still ahead of it
  for (var i = 0; i < count; i++) {
    let r = found[i]; if (r.meets < 0.0) { continue; } var ends = r.ends; var over = 0.0;
    for (var k = 0; k < count; k++) { if (found[k].seed != r.meets) { continue; } ends = min(ends, found[k].out_); over = max(over, smoothstep(0.0, 0.7, -found[k].side * r.from_)); }
    found[i].ends = max(ends, over);
  }
  for (var i = 0; i < count; i++) {
    let e = found[i].ends; if (e < 1.0) { far = min(far, found[i].far); } if (e <= 0.0) { continue; }
    found[i].ends = e * (1.0 - smoothstep(${f(PASSED[0])}, ${f(PASSED[1])}, found[i].edge)); found[i].edge = select(1e5, found[i].edge + 2.2 * e * (found[i].half_ + 3.0), e < 1.0); found[i].rel = select(1e3, found[i].rel + ${f(RISES)} * e, e < 1.0);
  }
  let stands_ = select(0.0, smoothstep(-RIM, 0.0, deepest), pools > 0.0); let level_ = pool / max(pools, 1e-30); lay = select(vec3f(0.0), lay / max(length(lay), 1e-30), pools > 0.0);
  if (count == 0) { return Water(far, 0.0, level_, 1e3, 0.0, 0.0, vec3f(0.0), 1e5, 0.0, 0.0, -1.0, 0.0, 0.0, far, 1.0, far, 0.0, 0.0, 0.0, select(-RIM, deepest, stands_ > 0.0), rag.x, lay, 0.0, 0.0); }
  for (var i = 1; i < count; i++) { if (found[i].edge < found[own].edge) { own = i; } }
  // a small one comes down to a great one at its mouth
  var best = found[own]; best.half_ = 0.0; best.still = 0.0; best.calm = 0.0; best.level = 0.0; best.rel = 1e4; best.fall = 0.0; best.white = 0.0; best.way = vec3f(0.0); best.ends = 0.0; best.cut = 0.0; best.bare = 0.0; best.far = far; best.near_ = 1e5; var all_ = 0.0;
  for (var i = 0; i < count; i++) {
    let r = found[i]; var h = r.level; for (var k = 0; k < count; k++) { if (found[k].half_ > 1.4 * r.half_ || found[k].seed == r.meets) { h = min(h, found[k].level + ${f(MOUTH)} * max(0.0, found[k].edge)); } } h = mix(h, level_, stands_);
    let u = max(0.0, 1.0 - (r.edge - best.edge) / ${f(MERGE)}); let w = u * u; all_ += w; best.rel = min(best.rel, r.rel + h); best.near_ = min(best.near_, apart(r.edge, r.half_, low));
    best.half_ += w * r.own; best.still += w * r.still; best.calm += w * r.calm; best.level += w * h; best.fall += w * r.fall; best.white += w * r.white; best.way += w * r.way; best.ends += w * r.ends; best.cut = max(best.cut, r.cut * (1.0 - r.ends)); best.bare = max(best.bare, r.bare * (1.0 - r.ends));
  }
  all_ = 1.0 / all_; best.half_ *= all_; best.still *= all_; best.calm *= all_; best.level *= all_; best.fall *= all_; best.white *= all_; best.way = best.way / sqrt(dot(best.way, best.way) + 1e-12); best.ends *= all_; best.rel -= best.level; best.bog = deepest; best.rag = rag.x; best.lay = lay;
  return best;
}
// Texels wider than a stream would miss it here and there, and leave of it a row
// of dashes. The distance kept is then the one from which gStream (terrain-
// wgsl.js), with 0.6 to 1.2 texels to its pixel, reads everywhere along it as
// much water as there is. (Fine texels, which are also seen from nearer than
// they are meant for until finer ones are made, keep a whole line at any size.)
// Its bed is only so much wider that it does not break off between two texels:
// or there would be a road of stones with a trickle down the middle.
fn thinly(r: Water, edge: f32, rel: f32) -> vec2f {
  let wide = page.out_.w; let gone = edge - r.edge; if (wide < 0.7 || r.half_ >= 0.8 * wide || gone > 0.5 * r.half_ || r.half_ <= 0.0) { return vec2f(edge, rel); }
  let away = abs(r.off) / wide; let part = r.half_ / wide; var line = 0.0; var bed = 0.0;
  if (wide < 5.0) { let m = 0.48 + 0.15 * part; line = 1.4 * wide * (select(away - 0.5, 0.5 * away * away, away < 1.0) - 0.5 * m * m);
    let lies = 0.75 - 0.13 * smoothstep(2.0, 3.5, wide); let over = away * away / (lies * lies) - 1.0; bed = 0.8 * depthOf(r.half_) * over * select(1.0, 4.0, over > 0.0); }
  else { let t = min(away / 1.3, 1.0); line = wide * (2.4 * max(0.0, away - 1.3) - 0.88 * sin(asin(2.0 * min(1.6 * part * (1.0 - t * t), 1.0) - 1.0) / 3.0)); bed = 0.3 * line; }
  return vec2f(min(edge, line + gone), select(rel, min(rel, bed), away < 1.0));
}

// ---- gullies, joints and beds
fn wave(t: f32) -> f32 { var a = 2.0 * (t - round(t)); a = 4.0 * a * (1.0 - abs(a)); return 0.225 * (a * abs(a) - a) + a; }
fn cellsAt(k: i32, texel: vec2f) -> vec2i {
  let s = page.lattice[k]; let t = page.latticeT[k]; return vec2i(i32(s.y) + i32(round(s.z + texel.x * s.w)) - 2, i32(t.y) + i32(round(t.z + texel.y * t.w)) - 2);
}
// where the point of cell q of the 4 x 4 around a texel is kept
fn markOf(b: vec4i, from_: vec2i, q: i32) -> u32 { return u32(b.x + (from_.y - b.w + (q >> 2u)) * b.y + from_.x - b.z + (q & 3)); }
fn stripes(k: i32, p: vec3f, texel: vec2f, dir: vec3f, agree: f32) -> vec2f {
  let from_ = cellsAt(k, texel); let b = page.block[k]; let turns = page.latticeT[k].x; let wide = page.lattice[k].x / (1.6 * HALF_PI); let inv = wide * wide; var cs = 0.0; var sn = 0.0; var all_ = 0.0;
  for (var q = 0; q < 16; q++) {
    let d = p - marks[markOf(b, from_, q)].xyz; var w = 1.0 - dot(d, d) * inv; if (w <= 0.0) { continue; }
    w *= w * w; all_ += w; let a = dot(d, dir) * turns + 0.25; cs += w * wave(a + 0.25); sn += w * wave(a);
  }
  let size = sqrt(cs * cs + sn * sn); var m = 1.0 / max(0.3, size); if (size < agree * all_) { let less = 1.0 - size / (agree * all_); m *= 1.0 - less * less; }
  return vec2f(clamp(cs * m, -1.0, 1.0), sn * m);
}
// Rock that parts along planes: flat between them, a drop at each, no narrower
// than a page can show.
fn parting(i: i32, u: f32, seed: u32, blur: f32) -> f32 {
  let h = hash3(u32(i), seed, 97u); let centre = 0.25 + 0.5 * f32(h & 255u) / 255.0; let width = min(0.24, max(blur, 0.04 + 0.10 * f32((h >> 8u) & 255u) / 255.0));
  let own = f32((h >> 16u) & 255u) / 255.0; return (0.08 + 1.12 * own * own * own) * (saturate((u - centre + width) / (2.0 * width)) - u);
}
fn outcrop(t: f32, seed: u32) -> f32 {
  let i = floor(t); let u = t - i; let h = hash3(u32(i32(i)), seed, 71u); let centre = 0.32 + 0.36 * f32(h & 255u) / 255.0; let width = 0.10 + 0.20 * f32((h >> 8u) & 255u) / 255.0; let own = f32((h >> 16u) & 255u) / 255.0; let hard = 0.06 + 1.14 * own * own * own;
  let s = saturate((u - centre + width) / (2.0 * width)); return hard * (s * s * (3.0 - 2.0 * s) - u);
}
const CRAGS = array<vec2f, ${CRAGS.length}>(${CRAGS.map((c) => `vec2f(${c.map(f).join(', ')})`).join(', ')});
const JOINTS = array<f32, ${JOINTS.length}>(${JOINTS.map(f).join(', ')});
const PARTED = array<f32, ${JOINTS.length}>(${PARTED.map(f).join(', ')});
const AXES = array<vec3f, 3>(${AXES.map((a) => `vec3f(${a.map(f).join(', ')})`).join(', ')});
fn rock(d: vec3f, p: vec3f, see: f32, h: f32, tilt: f32, v: Valley, steep: f32, cell: f32, sunk: f32) -> vec2f {
  let R = world.R; let top = 1.0 - smoothstep(0.0, 1.3, v.apart);
  let bare = saturate(smoothstep(${f(DEFAULTS.rockLo)}, ${f(DEFAULTS.rockHi)}, tilt) + 0.45 * top * smoothstep(0.14, 0.36, steep)) * smoothstep(0.0, 0.06 * cell, v.floor_) * (1.0 - sunk); if (bare < 0.002) { return vec2f(0.0, bare); }
  let kind = smoothstep(0.0, 0.42, noise(0u, d * (R / 23000.0))); let wall = 0.25 + 0.75 * smoothstep(-0.25, 0.4, noise(0u, d * (R / 7500.0) + vec3f(0.0, 21.0, 0.0)));
  let high = highland(steep); var dip = 900.0 * (1.0 + 2.4 * high) * noise(0u, d * (R / 31000.0) + vec3f(5.0, 0.0, 0.0)) + 60.0 * noise(0u, d * (R / 2600.0) + vec3f(0.0, 9.0, 0.0)); var add = 0.0;
  if (kind < 1.0) { dip += (1.0 - kind) * (230.0 * noise(0u, d * (R / 1500.0) + vec3f(0.0, 0.0, 7.0)) + 80.0 * noise(0u, d * (R / 520.0) + vec3f(3.0, 0.0, 0.0))); }
  // joints run through a whole range as planes in space, in three families
  if (see > 0.7 * R / JOINTS[0]) {
    let F = v.lie * (tilt / sqrt(dot(v.lie, v.lie) + 0.012)); let a = d * (R / 5200.0); let b = d * (R / 340.0); let c = d * (R / 1500.0);
    let off = p * R + ${f(DEFAULTS.straight)} * (240.0 * vec3f(noise(0u, a + vec3f(0.0, 3.0, 0.0)), noise(0u, a + vec3f(40.0, 0.0, 0.0)), noise(0u, a + vec3f(0.0, 0.0, 80.0))) + 22.0 * (1.0 + high) * vec3f(noise(0u, b + vec3f(9.0, 0.0, 0.0)), noise(0u, b + vec3f(0.0, 31.0, 0.0)), noise(0u, b + vec3f(0.0, 0.0, 57.0))));
    let e = d * (R / 210.0) + vec3f(0.0, 5.0, 0.0); let patches = smoothstep(vec3f(-0.12), vec3f(0.42), vec3f(noise(0u, e), noise(0u, e + vec3f(11.0, 0.0, -13.0)), noise(0u, e + vec3f(22.0, 0.0, -26.0))));
    let own = smoothstep(0.62, 1.05, tilt) * patches * smoothstep(vec3f(-0.15), vec3f(0.5), vec3f(noise(0u, c), noise(0u, c + vec3f(17.0, 0.0, -29.0)), noise(0u, c + vec3f(34.0, 0.0, -58.0))));
    // (in high mountains the great ones show less and the others do not run far, or they would rule whole faces, and the snow on them, with straight lines)
    var on = 1.0; if (high > 0.0) { let f = R / 58.0; let seen = admit(f, see); on = 1.0 - high * (1.0 - mix(0.35, 0.7 * smoothstep(-0.05, 0.25, noise(0u, d * f + vec3f(-7.0, 0.0, 19.0))), seen)); }
    for (var i = 0; i < ${JOINTS.length}; i++) {
      let L = JOINTS[i]; let lod = select(on, 1.0 - 0.75 * high, i < 2) * PARTED[i] * admit(0.7 * R / L, see); if (lod == 0.0) { break; } let blur = 0.5 * R / see / L;
      for (var q = 0; q < 3; q++) { if (own[q] <= 0.01) { continue; } let t = page.joint[i][q] + dot(off, AXES[q]) / L; let e = floor(t); add += ${f(DEFAULTS.joints)} * own[q] * lod * dot(F, AXES[q]) * L * parting(page.jointAt[i][q] + i32(e), t - e, world.salt + u32(40 * i + q + 9), blur); }
    }
  }
  // and everywhere it is broken, more in one place than the next
  var sound = 0.25 + 0.95 * smoothstep(-0.35, 0.35, noise(0u, d * (R / 620.0) + vec3f(0.0, 3.0, 0.0))); var rough = 0.0; let torn = 1.0 - 0.8 * high * (1.2 - sound);
  for (var i = 0; i < ${CRAGS.length}; i++) {
    let c = CRAGS[i]; let e = R / c.x; let lod = admit(e, see); if (lod == 0.0) { break; } let n = 0.34 - abs(noise(0u, d * e + vec3f(23.0 * f32(i), 3.0, -7.0 * f32(i))));
    rough += sound * lod * c.x * c.y * n; sound *= clamp(0.62 + 1.5 * n, 0.2, 1.15);
  }
  add += ${f(DEFAULTS.crags)} * rough * (0.45 + 0.55 * smoothstep(0.55, 1.0, tilt));
  let face = smoothstep(0.46, 0.86, tilt);
  const BEDS = array<f32, 3>(${BEDS.map(f).join(', ')});
  for (var i = 0; i < 3; i++) { let thick = BEDS[i]; let lod = admit(R / thick, see); if (lod == 0.0 || face == 0.0) { break; } add += ${f(DEFAULTS.beds)} * face * (0.06 + 0.94 * kind) * lod * torn * select(0.7, 0.8 * wall, i == 0) * thick * outcrop((h + add + dip) / thick, world.salt + u32(i)); }
  return vec2f(add * bare, bare);
}

// rel is how high the ground stands over the water of a river beside it, or
// how deep that is; way is where it runs
struct Ground { h: f32, crease: f32, steep: f32, floor_: f32, rock: f32, wet: f32, river: f32, rel: f32, way: vec3f, fall: f32, white: f32, grad: vec3f, land: f32, marsh: f32, carr: f32, shore: f32, open: f32, fell: f32 }
fn blank() -> Ground { return Ground(0.0, 0.0, 0.0, 1e3, 0.0, 0.0, 1e5, 1e3, vec3f(0.0), 0.0, 0.0, vec3f(0.0), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); }

// Rivers and divides wander a little off their straight courses: where on
// them a place is found, from the middle of the page.
fn strayed(d: vec3f, p: vec3f, use_: f32) -> vec3f {
  let R = world.R; var off = p; let a = R / 6100.0; off += use_ * 260.0 / R * vec3f(noise(0u, d * a), noise(0u, d * a + vec3f(37.0, 0.0, 0.0)), noise(0u, d * a + vec3f(0.0, 53.0, 0.0)));
  const WANDER = array<vec2f, ${WANDER.length}>(${WANDER.map((w) => `vec2f(${f(w[0])}, ${f(w[1])})`).join(', ')});
  for (var i = 0; i < ${WANDER.length}; i++) { let b = R / WANDER[i].x; if (page.see <= b * 0.5) { break; } off += use_ * WANDER[i].y / R * vec3f(noise(0u, d * b + vec3f(0.0, 0.0, 11.0)), noise(0u, d * b + vec3f(71.0, 0.0, 0.0)), noise(0u, d * b + vec3f(0.0, 23.0, 0.0))); }
  // back onto the sphere, without losing what is left after the page's middle
  let c = page.centre.xyz; let over = 2.0 * dot(c, off) + dot(off, off); let l = sqrt(1.0 + over); return off - (c + off) * (over / (l * (1.0 + l)));
}

// Bays, spits and islands of a low coast.
const RAGGED = array<vec2f, ${RAGGED.length}>(${RAGGED.map((w) => `vec2f(${f(w[0])}, ${f(w[1])})`).join(', ')});
fn ragged(d: vec3f, see: f32, h: f32) -> f32 {
  let low = lowly(h); if (low == 0.0) { return h; } return h + low * rags(d, see).x;
}
// And with that how high the ground lies, and how high over the sea its shore counts
// it: ashore in landform.js. plain is the land without its swells and its rivers.
fn ashore(d: vec3f, st: vec2f, land: f32, plain: f32, grad: vec3f) -> vec2f {
  let see = page.see; let low = lowly(land); var sum = 0.0; if (low > 0.0) { sum = rags(d, see).x; } var h = land + low * sum; if (h >= ${f(ASHORE)}) { return vec2f(h); }
  // (a hollow far from the sea is not filled by it: landlocked in landform.js)
  let far = smoothstep(${f(COAST[0])}, ${f(COAST[1])}, seaward(st)); h = mix(h, 0.5 * (h + 1.2 + sqrt((h - 1.2) * (h - 1.2) + 0.64)), far); let least = max(h, 0.0); let by = lowly(plain); let over = plain + by * sum; if (h <= 0.0 || far >= 1.0 || over <= 0.0) { return vec2f(h, least + ${f(ASHORE)} * far); }
  let q = 1.0 / sqrt(d.x * d.x + d.z * d.z + 1e-12); let e = ${f(PACE)} / world.R; let east = vec3f(-d.z * q, 0.0, d.x * q); let south = vec3f(d.x * d.y * q, -1.0 / q, d.y * d.z * q);
  let rise = by * (vec2f(rags(d + e * east, see).x, rags(d + e * south, see).x) - sum) / ${f(PACE)} + vec2f(dot(grad, east), dot(grad, south));
  return vec2f(h, max(h, ${f(STRAND)} * over / (length(rise) + 0.0015)) + ${f(ASHORE)} * far);
}

// The height alone of ground laid at \`land\`, as ashore() leaves it
fn coastal(d: vec3f, st: vec2f, land: f32) -> f32 {
  let low = lowly(land); var h = land; if (low > 0.0) { h += low * rags(d, page.see).x; } if (h >= ${f(ASHORE)}) { return h; }
  return mix(h, 0.5 * (h + 1.2 + sqrt((h - 1.2) * (h - 1.2) + 0.64)), smoothstep(${f(COAST[0])}, ${f(COAST[1])}, seaward(st)));
}

// A volcano stands on all that was there: the plain gives way under it, and its rivers end at its foot.
fn heaped(g: Ground, p: vec3f) -> Ground {
  var out = g; if (page.hill.w < 0.5) { return out; }
  let c = world.hillAt.xyz; let east = vec3f(-c.z, 0.0, c.x) / sqrt(c.x * c.x + c.z * c.z); let north = cross(east, c); let q = p + page.hill.xyz;
  let at = vec2f(dot(q, east), dot(q, north)) * world.R; let H = heapAt(at, page.see); if (H.rise <= 0.0) { return out; }
  let cover = smoothstep(${f(COVER[0])}, ${f(COVER[1])}, H.rise); let dry = smoothstep(${f(DRIES[0])}, ${f(DRIES[1])}, H.rise); let more = (world.hill[1].x - g.h) * cover + H.rise;
  out.h += more; out.land += more; out.shore += more; out.open += more; out.crease = mix(g.crease, H.rib, cover); out.rock = mix(g.rock, H.bare, cover); out.fell = g.fell * (1.0 - cover); out.floor_ = mix(g.floor_, 1e3, cover); out.grad = mix(g.grad, east * H.climb.x + north * H.climb.y, cover);
  out.river = g.river + 90.0 * dry; out.rel = mix(g.rel, max(g.rel, 1.0), dry); out.marsh = g.marsh * (1.0 - dry); out.carr = g.carr * (1.0 - dry); out.fall = g.fall * (1.0 - dry); out.white = g.white * (1.0 - dry); if (dry >= 1.0) { out.way = vec3f(0.0); out.rel = 1e3; }
  return out;
}

// All of it at one texel: \`d\` the direction, \`p\` the same from the middle of
// the page.
fn sampleGround(d: vec3f, p: vec3f, texel: vec2f, st: vec2f) -> Ground { return heaped(plainGround(d, p, texel, st), p); }
fn plainGround(d: vec3f, p: vec3f, texel: vec2f, st: vec2f) -> Ground {
  var out = blank(); let R = world.R; let see = page.see; let wide = 0.30 * f32(world.n); let use_ = admit(wide, see); var h = 0.0;
  if (use_ < 1.0) {
    let want = clamp(log2(wide / max(see, 1.0)), 0.0, f32(world.levels) - 1.001); let l = i32(floor(want)); let t = want - f32(l);
    h = broad(l, st); if (t > 0.01 && l + 1 < world.levels) { h = mix(h, broad(l + 1, st), t); }
  }
  if (use_ == 0.0) { out.land = h; let e = ashore(d, st, h, h, vec3f(0.0)); out.h = e.x; out.shore = e.y; out.open = out.h; return out; }
  let P = strayed(d, p, use_); let X = page.centre.xyz + P;
  let at = across(X); var ls = steepness(at); let bank = bankAt(X); ls.x = summit(ls.x, bank, 0.0); let sunk = smoothstep(0.6, 1.0, ls.y); let fine = admit(wide * ${f(FINER * LATE)}, see); let finest = admit(wide * ${f(FINER * FINER * LATE)}, see);
  out.wet = ls.y; out.steep = ls.x; var near = 0.0; var above = 0.0; var cut = 0.0; var laid = 0.0; var bed = 0.0; var grad = vec3f(0.0); var tilt = 0.0; var v: Valley;
  if (sunk < 1.0) {
    let list = listOf(texel);
    if (fine < 1.0) { v = valley(-1, P, X, nearby(at, -1, select(NONE, list, page.tier < 0)), ls, bank); near = v.h; grad = v.grad; }
    if (fine > 0.0) {
      let cell = cellOfTier(0); let small = cellOfTier(1);
      if (finest < 1.0) { v = valley(0, P, X, nearby(at, 0, select(list, NONE, finest > 0.0)), ls, bank); near = mix(near, v.h, fine); tilt = v.tilt; grad = mix(grad, v.grad, fine); }
      if (finest > 0.0) { var u = valley(1, P, X, nearby(at, 1, list), ls, bank); if (finest < 1.0) { u.floor_ = mix(v.floor_, u.floor_, finest); } v = u; near = mix(near, u.h, finest); tilt = mix(tilt, u.tilt, finest); grad = mix(grad, u.grad, finest); }
      var s = v.lie; let slope = length(s) + 1e-9; var mask = ease(rounded(slope * ${f(DEFAULTS.onset)}, 0.1)) * (1.0 - sunk); var amp = ${f(DEFAULTS.strength * DEFAULTS.first)} * small * min(1.0, 2.6 * (slope + highland(ls.x) * max(0.0, tilt - slope))) * (0.2 + 0.8 * smoothstep(-10.0, 220.0, v.h));
      // (in high mountains they run out into the valleys from far up, or each brook would
      // lie in a slot between their ends, and some of them cut through the crest)
      let high = highland(ls.x); let out_ = 1.0 + 2.4 * high; amp *= 1.0 + 1.2 * high;
      var target_ = (1.0 - smoothstep(0.0, 0.8, v.apart)) * (1.0 - 0.6 * high) - (1.0 - smoothstep(0.0, 0.08 * small * out_, v.dell)); let keen = smoothstep(0.15, 0.4, ls.x); let worn = keen * (1.0 - smoothstep(${f(RIBS[2])}, ${f(RIBS[3])}, tilt)) * smoothstep(${f(RIBS[5])}, ${f(RIBS[6])}, v.h / (world.cover.z * (1.0 - 0.65 * smoothstep(0.45, 0.95, abs(d.y)) - 0.33 * smoothstep(0.88, 0.99, abs(d.y))))); let whole = ${f(DEFAULTS.first)} * small;
      s *= 0.35 + 0.65 * ${f(DEFAULTS.assume)} / slope; var cw = 1.0; var thin = 1.0; let smooth_ = grad; var ribs = 0.0; var sum = 0.0; var length_ = whole;
      for (var i = 0; i < ${GULLIES}; i++) {
        let lod = admit(R / length_, see); if (lod == 0.0) { sum += amp * (1.0 + target_) * (1.0 - mask); break; }
        let dir = cross(d, s) / sqrt(dot(s, s) + 1e-18); var m = mask * lod * smoothstep(0.0, 0.11 * length_ * out_, v.dell) * (1.0 - (1.0 - select(0.0, 0.45, i < 2) * high) * (1.0 - smoothstep(0.0, 0.8 * length_ / whole, v.apart))); var val = target_;
        if (i > 1 && m > 1e-3) { if (i == 2) { thin = 1.0 - ${f(DEFAULTS.comb)} * (1.0 - (0.35 + 0.65 * smoothstep(0.5, 0.95, tilt)) * smoothstep(-0.3, 0.3, noise(0u, d * (R / 330.0) + vec3f(5.0, 0.0, -9.0)))); } m *= thin; }
        if (m > 1e-3) {
          let w = stripes(i, p, texel, dir, ${f(RIBS[4])} * worn); let fall = -w.y * TAU / length_ * amp; val = (w.x + (1.0 - 2.0 * acos(w.x * cos(min(${f(RIBS[1])}, worn * ${f(RIBS[0])} * TAU / length_))) / 3.141592653589793 - w.x) * (0.15 + 0.75 * keen)) * m + target_ * (1.0 - m);
          grad += fall * m * dir; s += fall * ${f(DEFAULTS.branch)} * dir; mask = pow(mask, ${f(DEFAULTS.detail)}) * ease(rounded(abs(w.y) * ${f(DEFAULTS.onset2)}, select(${f(DEFAULTS.crease)}, ${f(DEFAULTS.ridge)}, w.x > 0.0))) * lod;
        } else { mask = 0.0; }
        sum += amp * (1.0 + val); out.crease += cw * val; cw *= 0.6; target_ = val; if (i == 1) { let e = grad - smooth_; ribs = dot(e, e); } amp *= ${f(DEFAULTS.gain)} / select(1.0, 1.0 + 0.8 * high, i == 1); length_ *= 0.5;
      }
      near += sum * fine;
      let tall = high * smoothstep(${f(TOPS[2])}, ${f(TOPS[3])}, v.h - v.bed) * (1.0 - sunk) * ${f(DEFAULTS.tops)};
      if (tall > 0.5 && see > R / ${f(TOPS[0])}) { let a = R / ${f(TOPS[0])}; let b = R / ${f(TOPS[1])}; near += tall * (admit(a, see) * noise(0u, d * a + vec3f(71.0, 0.0, 0.0)) + 0.35 * admit(b, see) * noise(0u, d * b + vec3f(0.0, 19.0, 0.0))); }
      if (see > R / 680.0) { let r = rock(d, p, see, near, sqrt(tilt * tilt + ribs), v, ls.x, cell, sunk); near += r.x; out.rock = r.y; }
      let firm = near; if (see > R / 260.0) {
        var swell = 0.0; const SWELLS = array<vec2f, ${SWELLS.length}>(${SWELLS.map((w) => `vec2f(${f(w[0])}, ${f(w[1])})`).join(', ')});
        for (var i = 0; i < ${SWELLS.length}; i++) { let w = SWELLS[i]; let e = R / w.x; let lod = admit(e, see); if (lod == 0.0) { break; } swell += lod * w.y * noise(0u, d * e + vec3f(f32(i) * 13.0, 0.0, 0.0)); }
        near += swell * mix(${f(WASHED[2])}, 1.0, smoothstep(${f(WASHED[0])}, ${f(WASHED[1])}, abs(ragged(d, see, firm)))) * (1.0 - sunk) * (0.25 + 0.75 * smoothstep(0.0, 0.12 * cell, v.floor_));
      }
      let stray = strays(ls.x);
      if (v.floor_ < max(0.02 * cell + ${f(ASIDE)} * stray, ${f(TOLD)}) && sunk < 0.5) {
        let low = 1.0 - smoothstep(${f(SANDS[0])}, ${f(SANDS[1])}, near); var r = riverAt(nearby(at, page.tier, list), d, P, X, at, bank, stray, low);
        if (r.half_ > 0.0 || r.bog > -RIM) {
          let bog = smoothstep(-0.6 * RIM, 0.0, r.bog);
          // where it comes out onto the floor of a lower valley it runs down that
          let over = (r.level + 0.8 * bankHeight(r.half_) - v.h) * (1.0 - r.still) * (1.0 - bog) * (1.0 - smoothstep(${f(GORGED[0])}, ${f(GORGED[1])}, r.cut)); if (over > 0.0) { r.level -= over; } let gone = min(1.0, smoothstep(${f(GONE[0])}, ${f(GONE[1])}, (near - r.level) * (1.0 - bog)) + smoothstep(${f(GONE[2])}, ${f(GONE[3])}, over) + r.ends * (1.0 - smoothstep(-RIM, -0.6 * RIM, r.bog)) + r.calm * smoothstep(42.0, 58.0, v.floor_)); let rise = max(near - r.level - ${f(CLIFF)}, 0.12 * (v.floor_ - 35.0)); let bluff = r.calm * smoothstep(-3.0, 1.0, rise); var edge = r.edge + 2.2 * gone * (r.half_ + 3.0); edge = mix(edge, max(edge, 2.0 * rise), bluff);
          if (over > 0.0) { r.fall = max(r.fall, -dot(v.grad, r.way) * smoothstep(0.0, 0.5, over) * (1.0 - r.calm)); }
          var rel = mix(r.rel, max(r.rel, 0.5 * rise), bluff); var to = r.level; if (gone > 0.0) { rel = mix(rel, max(rel, 1.0), gone); } if (edge > 0.0) { rel = max(rel, 0.02); }
          var seen = thinly(r, edge, rel * select(1.0, 1.0 + ${f(UNSWEPT[0])} * (1.0 - bog) * (1.0 - r.still) * (1.0 - smoothstep(${f(UNSWEPT[1])}, ${f(UNSWEPT[2])}, r.half_)), rel > 0.0)); seen.x += r.near_ - r.edge;
          // the floor of a marsh lies as low as the water, and higher only by its hummocks
          if (r.bog > -RIM && gone < 1.0) {
            let hum = hummocks(d, r.level, r.bog, edge, r.rag, r.lay); rel += r.level - hum.y; seen.y += r.level - hum.y; r.level = hum.y; let dry = near - r.level; let carve = 0.05 * max(0.0, -r.bog) + 22.0 * smoothstep(0.4 * RIM, RIM, -r.bog); let lies = min(hum.x + carve, max(hum.x, dry));
            out.marsh = smoothstep(-60.0, 90.0, r.bog) * (1.0 - gone); out.carr = hum.z * smoothstep(-RIM, -0.6 * RIM, r.bog); if (lies < rel) { rel = mix(lies, min(rel, lies + ${f(RISES)}), gone); seen = vec2f(min(seen.x, ${f(BOGGY)} * rel), min(seen.y, rel)); if (rel < 0.0) { let runs = 1.0 - smoothstep(0.0, 6.0, edge); r.fall *= runs; r.white *= runs; r.way *= runs; } } to = r.level;
          }
          if (rel > 0.0) { to = max(min(near, r.level + rel), r.level + min(rel, 0.35) - 0.12 * max(0.0, edge - 3.0)); to = mix(to, r.level + rel, bog * (1.0 - gone)); }
          out.river = min(seen.x, r.far); out.rel = seen.y; out.way = r.way; out.fall = r.fall; out.white = r.white;
          let was = near; near = mix(near, to, admit(R / 1800.0, see) * (1.0 - gone)); above = near - r.level; if (r.cut + r.bare > 0.0) { near -= admit(R / 1800.0, see) * r.cut; out.rock = max(out.rock, r.bare); out.fell = r.bare; } cut = was - near; bed = min(rel, 0.0);
        } else { out.river = r.far; }
      }
      laid = near - firm;
    }
    out.floor_ = mix(1e3, v.floor_, use_);
  }
  if (sunk > 0.0) { near += (broad(-1, st) - near) * sunk; }
  out.land = mix(h, near, use_); out.grad = grad * use_; let e = ashore(d, st, out.land, out.land - laid * (1.0 - sunk) * use_, out.grad); out.h = e.x; out.shore = e.y; out.open = out.h;
  // where the sea comes in over a river its bed is the sea's, and a little
  // further out there is no more of it
  if (out.rel < 1e3) {
    let part = (1.0 - sunk) * use_; let deep = above * part - out.h;
    // (open: how high it would lie here without a bed)
    if (deep > ${f(DROWNS[0])} || out.h < 0.0) { out.open = coastal(d, st, out.land + cut * part); }
    if (deep > ${f(DROWNS[0])}) { out.h = mix(out.h + bed * smoothstep(${f(DROWNS[0])}, ${f(DROWNS[1])}, deep), out.open, smoothstep(${f(DROWNS[2])}, ${f(DROWNS[3])}, deep)); }
  }
  return out;
}
`;
