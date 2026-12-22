// The landform of landform.js on the GPU, evaluated a page of ground at a time.
// Every constant and hash is the same, so a page lies on the valleys the mesh
// and the collision were built from. Single precision is enough because all of
// it is measured from the middle of the page.
import { JITTER, seams, STEP_I, STEP_J } from './lattice.js';
import { ASIDE, AXES, BANK, BEDS, BENDS, BROOK, CHANNEL, CRAGS, CROWN, DEFAULTS, FINER, JOINTS, LATE, PARTED, POOL, RAGGED, RAGGED_TO, SWELLS, TORRENT, WANDER, WANES, WINDS } from './landform.js';

const f = (x) => { const s = String(+x); return /[.e]/.test(s) ? s : s + '.0'; };
const packed = seams.map((s) => (s.face | s.alongT << 3 | s.far << 4 | s.flip << 5) + 'u');
// Gullies; vectors to a reach, which is three straight pieces, and to a node
export const GULLIES = DEFAULTS.octaves, PIECE = 6, REACH = 3 * PIECE, NODE = 4;
// Cells to the side of a page, of the map or of either kind of valley on it
export const MOST = 80;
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
}
struct World {
  R: f32, cell: f32, n: i32, salt: u32,
  m: i32, levels: i32, sea: f32, landform: f32,
  climate: vec4f, cover: vec4f, zone: vec4f,
}`;

export const LANDFORM_WGSL = /* wgsl */`
const HALF_PI: f32 = 1.5707963267948966;
const TAU: f32 = 6.283185307179586;
const CUT: f32 = 7.0;
const LAST: f32 = 0.0009118819655545162;
const BROOK: f32 = ${f(BROOK)};
const BANK: f32 = ${f(BANK)};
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
fn bankAt(d: vec3f) -> f32 { return 1.0 + 0.17 * noise(0u, d * (world.R / 3300.0)) + 0.07 * noise(0u, d * (world.R / 1150.0)); }

// ---- the three kinds of valley: rivers of the map (-1), tributaries (0) and
// ravines (1), how far their floors and divides are rounded and how steeply
// their sides stand
fn cellsOf(tier: i32) -> i32 { return world.n << u32(2 * tier + 2); }
fn cellOfTier(tier: i32) -> f32 { return world.cell / f32(1 << u32(2 * tier + 2)); }
fn footOf(tier: i32, alpine: f32) -> f32 { return cellOfTier(tier) * select(mix(0.09, 0.02, alpine), select(mix(0.16, 0.05, alpine), 0.13, tier < 0), tier < 1); }
fn crestOf(tier: i32, alpine: f32) -> f32 { return cellOfTier(tier) * select(mix(0.10, 0.02, alpine), select(mix(0.10, 0.035, alpine), 0.055, tier < 0), tier < 1); }
fn sheer(tier: i32, steep: f32) -> f32 { return steep * select(${f(DEFAULTS.cut)} + ${f(DEFAULTS.cliff)} * smoothstep(0.12, 0.42, steep), select(${f(DEFAULTS.side)}, 1.0, tier < 0), tier < 1); }
fn alpineOf(steep: f32) -> f32 { return smoothstep(0.12, 0.4, steep); }
fn apron(w: f32) -> f32 { return 0.4 * min(w, 600.0); }

// ---- reaches: three straight pieces to a cell, ${PIECE} vectors to a piece:
// start, one over the square of the run | run, bed | drop, half the width and
// its change, 1 or if another goes on from its end 2 | fall, half the water |
// change of both | how much steeper than usual its sides stand, change of that
fn fallOf(a: vec3f, b: vec3f, drop: f32) -> vec3f { let d = b - a; return select(d * (drop / (max(dot(d, d), 1e-20) * world.R)), vec3f(0.0), drop == 0.0); }
fn lay(at: u32, a: vec3f, b: vec3f, high: vec2f, wide: vec2f, fa: vec3f, fb: vec3f, h: u32, brook: vec2f, sides: vec2f, on: bool) {
  let e = b - a; let side = cross(a + page.centre.xyz, e); let bend = vec2f(f32(h & 1023u), f32((h >> 10u) & 1023u)) / 1023.0 * 0.42 - 0.21; let v = fb - fa; var from_ = a;
  let wa = select(brook.x, 1.5 + 0.09 * max(0.0, wide.x - 50.0), wide.x > 0.0); let wb = select(brook.y, min(1.5 + 0.09 * max(0.0, wide.y - 50.0), 1.25 * wa), wide.x > 0.0);
  for (var q = 0u; q < 3u; q++) {
    let t0 = f32(q) / 3.0; var to = b; if (q < 2u) { to = a + e * (f32(q + 1u) / 3.0) + side * bend[q]; }
    let d = to - from_; let l2 = dot(d, d); let o = at + q * ${PIECE}u;
    reaches[o] = vec4f(from_, select(0.0, 1.0 / l2, l2 > 0.0)); reaches[o + 1u] = vec4f(d, high.x + (high.y - high.x) * t0);
    reaches[o + 2u] = vec4f((high.y - high.x) / 3.0, wide.x + (wide.y - wide.x) * t0, (wide.y - wide.x) / 3.0, select(1.0, 2.0, (q < 2u || on) && l2 > 0.0));
    reaches[o + 3u] = vec4f(fa + v * t0, wa + (wb - wa) * t0); reaches[o + 4u] = vec4f(v / 3.0, (wb - wa) / 3.0);
    reaches[o + 5u] = vec4f(sides.x + (sides.y - sides.x) * t0, (sides.y - sides.x) / 3.0, 0.0, 0.0); from_ = to;
  }
}
fn noReach(at: u32) { for (var q = 0u; q < 3u; q++) { reaches[at + q * ${PIECE}u + 2u] = vec4f(0.0); } }

const NONE: u32 = 0xffffffffu;
fn listOf(texel: vec2f) -> u32 { if (page.listed == 0) { return NONE; } let t = vec2u(texel + LEAD) / ${TILE}u; return (t.y * TILES + t.x) * ${LIST}u; }
struct Valley { h: f32, bed: f32, tilt: f32, dell: f32, grad: vec3f, apart: f32, lie: vec3f, floor_: f32, reach: u32 }
struct Rise { h: f32, low: f32, d: f32, t: f32, away: vec3f, side: f32 }
// The first foot is for a ravine, the second for a valley with water in it,
// which keeps its own round floor among ravines
fn riseOver(o: u32, p: vec3f, steep: f32, foot: vec2f, bank: f32) -> Rise {
  let c = reaches[o + 2u]; if (c.w == 0.0) { return Rise(1e9, 0.0, 1e9, 1.0, vec3f(0.0), 0.0); }
  let a = reaches[o]; let b = reaches[o + 1u]; let s = reaches[o + 5u].xy; let q = p - a.xyz; let t = saturate(dot(q, b.xyz) * a.w); let away = q - b.xyz * t; let d = length(away) * world.R; let w = (c.y + c.z * t) * bank;
  let e = max(d - w, 0.0); let g = select(foot.x, foot.y, reaches[o + 3u].w > 0.0) + apron(w); let r = sqrt(e * e + g * g); let low = b.w + c.x * t; let k = steep * (s.x + s.y * t);
  return Rise(low + k * (r - g), low, d - w, t, away, k * e / r);
}
// The reaches of 5 x 5 cells around a place, of the map and of every kind of
// valley up to a tier; or, where a tile has a list, those that matter in it.
struct Near { a: vec2i, b: vec2i, c: vec2i, list: u32, count: i32 }
fn around(at: vec2f, g: i32) -> vec2i { return clamp(vec2i(floor(at * f32(cellsOf(g - 1)))) - page.grid[g].xy, vec2i(2), page.grid[g].zw - 3); }
fn nearby(at: vec2f, tier: i32, list: u32) -> Near {
  var n = Near(around(at, 0), vec2i(0), vec2i(0), 0u, 75 * (tier + 2)); if (tier >= 0) { n.b = around(at, 1); } if (tier >= 1) { n.c = around(at, 2); }
  if (list != NONE && tiles[list] < ${LIST}u) { n.list = list + 1u; n.count = i32(tiles[list]); }
  return n;
}
fn piece(n: Near, i: i32) -> u32 {
  if (n.list > 0u) { return tiles[n.list + u32(i)]; }
  let g = i / 75; let k = (i % 75) / 3; let c = select(select(n.c, n.b, g == 1), n.a, g == 0) + vec2i(k % 5 - 2, k / 5 - 2);
  return u32(g * HELD + c.y * page.grid[g].z + c.x) * ${REACH}u + u32(i % 3) * ${PIECE}u;
}
// Their average, the lowest counting most. A reach leaves its lower end to the
// next one, or a place where several meet would count once for each.
fn valley(tier: i32, p: vec3f, up: vec3f, n: Near, ls: vec2f, bank: f32) -> Valley {
  let alpine = alpineOf(ls.x); let foot = vec2f(footOf(tier, alpine), footOf(min(tier, 0), alpine)); let steep = sheer(tier, ls.x); let k_ = crestOf(tier, alpine) * steep + 0.3 + 3.0 * ls.y; let rim = 0.12 * cellOfTier(tier);
  // how far off the floor of a valley with water in it is, tributaries tell
  let foot0 = footOf(0, alpine); let steep0 = sheer(0, ls.x); let k0 = crestOf(0, alpine) * steep0 + 0.3 + 3.0 * ls.y; let rim0 = 0.12 * cellOfTier(0);
  var low = 1e9; var low0 = 1e9; var first = 2.0; var nearest = 0u;
  for (var i = 0; i < n.count; i++) {
    let o = piece(n, i); let r = riseOver(o, p, steep, foot, bank); if (r.h > 1e8) { continue; }
    if (r.h < low - 0.01 || (r.h < low + 0.01 && r.t < first)) { nearest = o; first = r.t; } low = min(low, r.h);
    if (tier > 0 && reaches[o + 3u].w > 0.0) { let e = max(r.d, 0.0); low0 = min(low0, r.low + steep0 * (sqrt(e * e + foot0 * foot0) - foot0)); }
  }
  var sum = 0.0; var rise = 0.0; var grad = vec3f(0.0); var turn = vec3f(0.0); var lie = vec3f(0.0); var share = 0.0; var all = 0.0; var beds = 0.0; var tilt = 0.0; var near = rim; var near0 = rim0;
  for (var i = 0; i < n.count; i++) {
    let o = piece(n, i); let r = riseOver(o, p, steep, foot, bank); if (r.h > 1e8) { continue; } let fall = reaches[o + 3u];
    if (tier > 0 && fall.w > 0.0) { let d = max(r.d, 0.0); let e = (r.low + steep0 * (sqrt(d * d + foot0 * foot0) - foot0) - low0) / (k0 * CUT); if (e < 1.0) { near0 = min(near0, r.d + rim0 * e * e); } }
    let e = (r.h - low) / k_; if (e >= CUT) { continue; }
    // one that lies well above the lowest and far off is let go before a page, or the list of a tile, loses sight of it
    let c = reaches[o + 2u]; let there = select(1.0 - smoothstep(0.4, 1.4, e) * smoothstep(${f(WANES[0])}, ${f(WANES[1])}, r.d / cellOfTier(select(1, 0, fall.w > 0.0))), 1.0, c.y + c.z * r.t > 0.0); if (there <= 0.0) { continue; }
    let a = reaches[o]; let b = reaches[o + 1u]; let s = reaches[o + 5u].xy; let d = length(r.away) * world.R; let away = r.away * select(0.0, r.side / d * world.R, d > 0.0);
    let run = select(0.0, (c.x + (r.h - r.low) * s.y / (s.x + s.y * r.t)) * a.w / world.R, r.t > 0.0 && r.t < 1.0); let x1 = away + fall.xyz + reaches[o + 4u].xyz * r.t; let w = (exp(-e) - LAST) * there; let c1 = (1.0 - e / CUT) * (1.0 - e / CUT) * there;
    let u = r.away - b.xyz * (1.0 - r.t); let d1 = length(u) * world.R; let w1 = (c.y + c.z) * bank; let e1 = max(d1 - w1, 0.0); let f1 = select(foot.x, foot.y, fall.w > 0.0) + apron(w1); let r1 = sqrt(e1 * e1 + f1 * f1); let sides = steep * (s.x + s.y); let h1 = b.w + c.x + sides * (r1 - f1); let on = c.w > 1.5;
    if (h1 > r.h || !on) {
      let x = w * (away + run * b.xyz); sum += w; rise += w * e; grad += x; turn += e * x; var own = w; let last = (h1 - low) / k_;
      if (last < CUT && on) { let v = (LAST - exp(-last)) * there; let y = v * select(0.0, sides * e1 / r1 / d1 * world.R, d1 > 0.0) * u; own += v; sum += v; rise += v * last; grad += y; turn += last * y; }
      beds += own * r.low; tilt += own * r.side;
    }
    near = min(near, r.d + rim * (e / CUT) * (e / CUT)); lie += c1 * x1; share += c1; all += c1 * length(x1);
  }
  // opposed slopes cancel: how far they do tells how far off the divide is
  var v: Valley; let same = min(1.0, length(lie) / (all + 1e-12)); let all_ = max(sum, 1e-3); let mean = rise / all_; let g = ((1.0 + mean) * grad - turn) / all_; let s = lie / share;
  v.h = low + k_ * mean; v.grad = g - dot(g, up) * up; v.lie = s - dot(s, up) * up; v.bed = beds / all_; v.tilt = tilt / all_; v.dell = max(0.0, near); v.apart = 1.0 - sqrt((1.0 - same) / (1.0 + same)); v.floor_ = select(v.dell, max(0.0, near0), tier > 0); v.reach = nearest;
  return v;
}

// ---- rivers: metres from the water's edge, the bed beside it, and half the
// width. Where a texel is far wider than a river it is drawn wider.
fn strays(steep: f32) -> f32 { return min(150.0, 0.9 / (steep + 0.002)); }
fn spacing(drop: f32, length_: f32, half_: f32) -> f32 { return half_ * mix(${f(POOL[0])}, ${f(POOL[1])}, smoothstep(${f(TORRENT[0])}, ${f(TORRENT[1])}, -drop / length_)) + ${f(POOL[2])}; }
fn pools(high: f32, drop: f32, length_: f32, t: f32, apart: f32, lod: f32) -> f32 {
  let n = max(1.0, floor(length_ / apart + 0.5)); let x = t * n + 1.6 * t * (1.0 - t) * sin(${f(Math.PI * 2)} * fract(0.27 * t * n + 0.207 * high)); let i = floor(x);
  return high + drop * mix(t, (i + smoothstep(0.0, ${f(POOL[3])}, x - i)) / n, lod);
}
fn riverAt(n: Near, p: vec3f, up: vec3f, at: vec2f, bank: f32, stray: f32) -> vec3f {
  const BENDS = array<vec3f, ${BENDS.length}>(${BENDS.map((b) => `vec3f(${b.map(f).join(', ')})`).join(', ')});
  let R = world.R; var best = vec3f(1e5, 0.0, 0.0); var from_ = 0u; var way = 0.0; var narrow = 0.0; var known = false; var rain = 1.0; var bends: array<vec3f, ${BENDS.length}>; let wide = page.out_.w;
  for (var i = 0; i < n.count; i++) {
    let o = piece(n, i); let c = reaches[o + 2u]; if (c.w == 0.0 || !(reaches[o + 3u].w > 0.0)) { continue; }
    let a = reaches[o]; let b = reaches[o + 1u].xyz; var q = p - a.xyz; var t = saturate(dot(q, b) * a.w); let floor_ = c.y + c.z * t; let w = 14.0 + floor_ + ${f(WINDS)} * stray; if (length(q - b * t) * R - floor_ * bank > 0.3 * (14.0 + floor_) + ${f(ASIDE)} * stray) { continue; }
    if (!known) {
      known = true; rain = 0.35 + 0.65 * smoothstep(-0.6, 0.1, climateAt(at));
      for (var k = 0; k < ${BENDS.length}; k++) { let e = R / BENDS[k].x; let u = admit(e, page.see) / R; if (u > 0.0) { let v = u * vec3f(noise(0u, up * e + vec3f(5.0, 0.0, 0.0)), noise(0u, up * e + vec3f(0.0, 5.0, 0.0)), noise(0u, up * e + vec3f(0.0, 0.0, 5.0))); bends[k] = v - dot(v, up) * up; } }
    }
    let fall = reaches[o + 3u].xyz + reaches[o + 4u].xyz * t; let fall2 = dot(fall, fall); let wild = smoothstep(${f(TORRENT[0])}, ${f(TORRENT[1])}, sqrt(fall2)); let on = wild / (fall2 + 1e-12);
    for (var k = 0; k < ${BENDS.length}; k++) { q += min(BENDS[k].y * w, BENDS[k].z * BENDS[k].x) * (1.0 - 0.6 * wild) * (bends[k] - on * dot(bends[k], fall) * fall); }
    t = saturate(dot(q, b) * a.w); let real = (reaches[o + 3u].w + reaches[o + 4u].w * t) * rain * (1.0 - 0.4 * wild); var half_ = real; if (wide <= 6.0 && half_ > 0.12 * wide) { half_ = max(half_, 0.3 * wide); }
    let d = length(q - b * t) * R - half_; if (d < best.x) { best = vec3f(d, 0.0, half_); from_ = o; way = t; narrow = real; }
  }
  if (best.x < 1e4) {
    let length_ = R / sqrt(reaches[from_].w); let drop = reaches[from_ + 2u].x; let apart = spacing(drop, length_, narrow);
    best.y = pools(reaches[from_ + 1u].w, drop, length_, way, apart, admit(R / (${f(POOL[3])} * apart), page.see));
  }
  // Where a texel is wider than the stream, the distance kept is the one from
  // which gStream (terrain-wgsl.js) reads how much of the texel is water.
  if (wide > 6.0 && best.z < 0.5 * wide && best.x < 1e4) {
    let off = (best.x + best.z) / wide; let share = 2.0 * best.z / wide * saturate(1.0 - off);
    best.x = wide * (3.0 * max(0.0, off - 1.0) - 1.1 * sin(asin(2.0 * share - 1.0) / 3.0));
  }
  return best;
}

// ---- gullies, joints and beds
fn wave(t: f32) -> f32 { var a = 2.0 * (t - round(t)); a = 4.0 * a * (1.0 - abs(a)); return 0.225 * (a * abs(a) - a) + a; }
fn cellsAt(k: i32, texel: vec2f) -> vec2i {
  let s = page.lattice[k]; let t = page.latticeT[k]; return vec2i(i32(s.y) + i32(round(s.z + texel.x * s.w)) - 2, i32(t.y) + i32(round(t.z + texel.y * t.w)) - 2);
}
// where the point of cell q of the 4 x 4 around a texel is kept
fn markOf(b: vec4i, from_: vec2i, q: i32) -> u32 { return u32(b.x + (from_.y - b.w + (q >> 2u)) * b.y + from_.x - b.z + (q & 3)); }
fn stripes(k: i32, p: vec3f, texel: vec2f, dir: vec3f) -> vec2f {
  let from_ = cellsAt(k, texel); let b = page.block[k]; let turns = page.latticeT[k].x; let wide = page.lattice[k].x / (1.6 * HALF_PI); let inv = wide * wide; var cs = 0.0; var sn = 0.0;
  for (var q = 0; q < 16; q++) {
    let d = p - marks[markOf(b, from_, q)].xyz; var w = 1.0 - dot(d, d) * inv; if (w <= 0.0) { continue; }
    w *= w * w; let a = dot(d, dir) * turns + 0.25; cs += w * wave(a + 0.25); sn += w * wave(a);
  }
  let m = 1.0 / max(0.3, sqrt(cs * cs + sn * sn)); return vec2f(clamp(cs * m, -1.0, 1.0), sn * m);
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
  var dip = 900.0 * noise(0u, d * (R / 31000.0) + vec3f(5.0, 0.0, 0.0)) + 60.0 * noise(0u, d * (R / 2600.0) + vec3f(0.0, 9.0, 0.0)); var add = 0.0;
  if (kind < 1.0) { dip += (1.0 - kind) * (230.0 * noise(0u, d * (R / 1500.0) + vec3f(0.0, 0.0, 7.0)) + 80.0 * noise(0u, d * (R / 520.0) + vec3f(3.0, 0.0, 0.0))); }
  // joints run through a whole range as planes in space, in three families
  if (see > 0.7 * R / JOINTS[0]) {
    let F = v.lie * (tilt / sqrt(dot(v.lie, v.lie) + 0.012)); let a = d * (R / 5200.0); let b = d * (R / 340.0); let c = d * (R / 1500.0);
    let off = p * R + ${f(DEFAULTS.straight)} * (240.0 * vec3f(noise(0u, a + vec3f(0.0, 3.0, 0.0)), noise(0u, a + vec3f(40.0, 0.0, 0.0)), noise(0u, a + vec3f(0.0, 0.0, 80.0))) + 22.0 * vec3f(noise(0u, b + vec3f(9.0, 0.0, 0.0)), noise(0u, b + vec3f(0.0, 31.0, 0.0)), noise(0u, b + vec3f(0.0, 0.0, 57.0))));
    let e = d * (R / 210.0) + vec3f(0.0, 5.0, 0.0); let patches = smoothstep(vec3f(-0.12), vec3f(0.42), vec3f(noise(0u, e), noise(0u, e + vec3f(11.0, 0.0, -13.0)), noise(0u, e + vec3f(22.0, 0.0, -26.0))));
    let own = smoothstep(0.62, 1.05, tilt) * patches * smoothstep(vec3f(-0.15), vec3f(0.5), vec3f(noise(0u, c), noise(0u, c + vec3f(17.0, 0.0, -29.0)), noise(0u, c + vec3f(34.0, 0.0, -58.0))));
    for (var i = 0; i < ${JOINTS.length}; i++) {
      let L = JOINTS[i]; let lod = PARTED[i] * admit(0.7 * R / L, see); if (lod == 0.0) { break; } let blur = 0.5 * R / see / L;
      for (var q = 0; q < 3; q++) { if (own[q] <= 0.01) { continue; } let t = page.joint[i][q] + dot(off, AXES[q]) / L; let e = floor(t); add += ${f(DEFAULTS.joints)} * own[q] * lod * dot(F, AXES[q]) * L * parting(page.jointAt[i][q] + i32(e), t - e, world.salt + u32(40 * i + q + 9), blur); }
    }
  }
  // and everywhere it is broken, more in one place than the next
  var sound = 0.25 + 0.95 * smoothstep(-0.35, 0.35, noise(0u, d * (R / 620.0) + vec3f(0.0, 3.0, 0.0))); var rough = 0.0;
  for (var i = 0; i < ${CRAGS.length}; i++) {
    let c = CRAGS[i]; let e = R / c.x; let lod = admit(e, see); if (lod == 0.0) { break; } let n = 0.34 - abs(noise(0u, d * e + vec3f(23.0 * f32(i), 3.0, -7.0 * f32(i))));
    rough += sound * lod * c.x * c.y * n; sound *= clamp(0.62 + 1.5 * n, 0.2, 1.15);
  }
  add += ${f(DEFAULTS.crags)} * rough * (0.45 + 0.55 * smoothstep(0.55, 1.0, tilt));
  let face = smoothstep(0.46, 0.86, tilt);
  const BEDS = array<f32, 3>(${BEDS.map(f).join(', ')});
  for (var i = 0; i < 3; i++) { let thick = BEDS[i]; let lod = admit(R / thick, see); if (lod == 0.0 || face == 0.0) { break; } add += ${f(DEFAULTS.beds)} * face * (0.06 + 0.94 * kind) * lod * select(0.7, 0.8 * wall, i == 0) * thick * outcrop((h + add + dip) / thick, world.salt + u32(i)); }
  return vec2f(add * bare, bare);
}

struct Ground { h: f32, crease: f32, steep: f32, floor_: f32, rock: f32, wet: f32, river: f32, grad: vec3f }
fn blank() -> Ground { return Ground(0.0, 0.0, 0.0, 1e3, 0.0, 0.0, 1e5, vec3f(0.0)); }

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
  let low = 1.0 - smoothstep(${f(RAGGED_TO[0])}, ${f(RAGGED_TO[1])}, abs(h)); if (low == 0.0) { return h; } var sum = 0.0;
  for (var i = 0; i < ${RAGGED.length}; i++) { let w = RAGGED[i]; let e = world.R / w.x; let lod = admit(e, see); if (lod == 0.0) { break; } sum += lod * w.y * noise(0u, d * e + vec3f(f32(i) * 17.0, -9.0, 31.0)); }
  return h + low * sum;
}

// All of it at one texel: \`d\` the direction, \`p\` the same from the middle of
// the page.
fn sampleGround(d: vec3f, p: vec3f, texel: vec2f, st: vec2f) -> Ground {
  var out = blank(); let R = world.R; let see = page.see; let wide = 0.30 * f32(world.n); let use_ = admit(wide, see); var h = 0.0;
  if (use_ < 1.0) {
    let want = clamp(log2(wide / max(see, 1.0)), 0.0, f32(world.levels) - 1.001); let l = i32(floor(want)); let t = want - f32(l);
    h = broad(l, st); if (t > 0.01 && l + 1 < world.levels) { h = mix(h, broad(l + 1, st), t); }
  }
  if (use_ == 0.0) { out.h = ragged(d, see, h); return out; }
  let P = strayed(d, p, use_); let X = page.centre.xyz + P;
  let at = across(X); let ls = steepness(at); let bank = bankAt(X); let sunk = smoothstep(0.6, 1.0, ls.y); let fine = admit(wide * ${f(FINER * LATE)}, see); let finest = admit(wide * ${f(FINER * FINER * LATE)}, see);
  out.wet = ls.y; out.steep = ls.x; var near = 0.0; var grad = vec3f(0.0); var tilt = 0.0; var v: Valley;
  if (sunk < 1.0) {
    let list = listOf(texel);
    if (fine < 1.0) { v = valley(-1, P, X, nearby(at, -1, select(NONE, list, page.tier < 0)), ls, bank); near = v.h; grad = v.grad; }
    if (fine > 0.0) {
      let cell = cellOfTier(0); let small = cellOfTier(1);
      if (finest < 1.0) { v = valley(0, P, X, nearby(at, 0, select(list, NONE, finest > 0.0)), ls, bank); near = mix(near, v.h, fine); tilt = v.tilt; grad = mix(grad, v.grad, fine); }
      if (finest > 0.0) { var u = valley(1, P, X, nearby(at, 1, list), ls, bank); if (finest < 1.0) { u.floor_ = mix(v.floor_, u.floor_, finest); } v = u; near = mix(near, u.h, finest); tilt = mix(tilt, u.tilt, finest); grad = mix(grad, u.grad, finest); }
      var s = v.lie; let slope = length(s) + 1e-9; var mask = ease(rounded(slope * ${f(DEFAULTS.onset)}, 0.1)) * (1.0 - sunk); var amp = ${f(DEFAULTS.strength * DEFAULTS.first)} * small * min(1.0, slope * 2.6) * (0.2 + 0.8 * smoothstep(-10.0, 220.0, v.h));
      var target_ = (1.0 - smoothstep(0.0, 0.8, v.apart)) - (1.0 - smoothstep(0.0, 0.08 * small, v.dell)); let keen = 0.15 + 0.75 * smoothstep(0.15, 0.4, ls.x); let whole = ${f(DEFAULTS.first)} * small;
      s *= 0.35 + 0.65 * ${f(DEFAULTS.assume)} / slope; var cw = 1.0; var thin = 1.0; let smooth_ = grad; var ribs = 0.0; var sum = 0.0; var length_ = whole;
      for (var i = 0; i < ${GULLIES}; i++) {
        let lod = admit(R / length_, see); if (lod == 0.0) { sum += amp * (1.0 + target_) * (1.0 - mask); break; }
        let dir = cross(d, s) / sqrt(dot(s, s) + 1e-18); var m = mask * lod * smoothstep(0.0, 0.11 * length_, v.dell) * smoothstep(0.0, 0.8 * length_ / whole, v.apart); var val = target_;
        if (i > 1 && m > 1e-3) { if (i == 2) { thin = 1.0 - ${f(DEFAULTS.comb)} * (1.0 - (0.35 + 0.65 * smoothstep(0.5, 0.95, tilt)) * smoothstep(-0.3, 0.3, noise(0u, d * (R / 330.0) + vec3f(5.0, 0.0, -9.0)))); } m *= thin; }
        if (m > 1e-3) {
          let w = stripes(i, p, texel, dir); let fall = -w.y * TAU / length_ * amp; val = (w.x + (1.0 - 2.0 * acos(w.x) / 3.141592653589793 - w.x) * keen) * m + target_ * (1.0 - m);
          grad += fall * m * dir; s += fall * ${f(DEFAULTS.branch)} * dir; mask = pow(mask, ${f(DEFAULTS.detail)}) * ease(rounded(abs(w.y) * ${f(DEFAULTS.onset2)}, select(${f(DEFAULTS.crease)}, ${f(DEFAULTS.ridge)}, w.x > 0.0))) * lod;
        } else { mask = 0.0; }
        sum += amp * (1.0 + val); out.crease += cw * val; cw *= 0.6; target_ = val; if (i == 1) { let e = grad - smooth_; ribs = dot(e, e); } amp *= ${f(DEFAULTS.gain)}; length_ *= 0.5;
      }
      near += sum * fine;
      // the crest of a high range is torn into peaks and notches
      let crown = ${f(DEFAULTS.torn)} * smoothstep(0.3, 0.48, ls.x) * (1.0 - smoothstep(0.0, 0.6, v.apart)) * smoothstep(0.02 * cell, 0.12 * cell, v.floor_) * (1.0 - sunk);
      if (crown > 0.5 && see > R / ${f(CROWN[0])}) { let a = R / ${f(CROWN[0])}; let b = R / ${f(CROWN[1])}; near += crown * (admit(a, see) * noise(0u, d * a + vec3f(3.0, 0.0, 0.0)) + 0.6 * admit(b, see) * noise(0u, d * b + vec3f(0.0, 7.0, 0.0))); }
      if (see > R / 680.0) { let r = rock(d, p, see, near, sqrt(tilt * tilt + ribs), v, ls.x, cell, sunk); near += r.x; out.rock = r.y; }
      if (see > R / 260.0) {
        var swell = 0.0; const SWELLS = array<vec2f, ${SWELLS.length}>(${SWELLS.map((w) => `vec2f(${f(w[0])}, ${f(w[1])})`).join(', ')});
        for (var i = 0; i < ${SWELLS.length}; i++) { let w = SWELLS[i]; let e = R / w.x; let lod = admit(e, see); if (lod == 0.0) { break; } swell += lod * w.y * noise(0u, d * e + vec3f(f32(i) * 13.0, 0.0, 0.0)); }
        near += swell * (1.0 - sunk) * (0.25 + 0.75 * smoothstep(0.0, 0.12 * cell, v.floor_));
      }
      let stray = strays(ls.x);
      if (v.floor_ < 0.02 * cell + ${f(ASIDE)} * stray && sunk < 0.5) {
        let r = riverAt(nearby(at, page.tier, list), P, X, at, bank, stray); let side = 5.0 + 0.3 * r.z; let off = r.y - near; out.river = r.x + 2.0 * max(0.0, abs(off) - 12.0);
        if (r.x < side && see > R / 900.0) { near += clamp(off - BANK, ${f(CHANNEL[0])}, ${f(CHANNEL[1])}) * (1.0 - smoothstep(0.0, side, out.river)); }
      }
    }
    out.floor_ = mix(1e3, v.floor_, use_);
  }
  if (sunk > 0.0) { near += (broad(-1, st) - near) * sunk; }
  out.h = ragged(d, see, mix(h, near, use_)); out.grad = grad * use_; return out;
}
`;
