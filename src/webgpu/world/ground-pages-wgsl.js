// The compute passes that fill one page of ground (ground-pages.js), and the
// lookup that the terrain and the sea read it back with.
import { LAKES, MARSH } from '../../landform/channel.js';
import { WADES } from '../../vegetation/river-bank.js';
import { BELTS_WGSL } from '../../climate-belts.js';
import { TREE_LINE_WGSL } from '../../vegetation/tree-line.js';
import { OPENED, OPENINGS } from '../../vegetation/woodland-pattern.js';
import { ASHORE, CUTS, DEFAULTS, DRY, RUNS, SEEKS, SHOAL, STEP } from '../../landform/landform.js';
import { JITTER } from '../../landform/lattice.js';
import { GULLIES, LANDFORM_WGSL, LIST, NODE, PAGE_STRUCT, PIECE, REACH, TILE } from '../../landform/landform-wgsl.js';

// Texels of a page that are shown, the rim around them that filtering needs,
// and one more ring of heights for the slopes at the very edge.
export const PAGE = 128, RIM = 4, SLOT = PAGE + 2 * RIM, FIELD = SLOT + 2;
export const RING = 32;
// Points of all lattices a page can meet, and tiles to its side
export const MARKS = 16384, TILES = Math.ceil(FIELD / TILE);
// Slopes are kept up to this, and heights near the sea within so many metres
export const STEEP = 2.2, SHORE = 60;
// Metres from the water's edge are kept finest near it
export const BANKS = 12;
// So is what lies over or under the water of a river. (Both run straight through
// zero, so that what is read between two texels is a shore as steep as it is.)
// And the steepest one is told to fall
export const DEPTHS = 2.5, FALLS = 0.25;
// Ground lower than this over the sea has the water of rivers told apart from
// the sea's instead
export const LOWS = 3;
// No river's water is told from the sea's further off its mouth than this
export const JET = 14000;

export const GROUND_PASSES = /* wgsl */`
${PAGE_STRUCT}
@group(0) @binding(0) var<uniform> world: World;
@group(0) @binding(1) var<uniform> page: Page;
@group(0) @binding(2) var ground: texture_2d_array<u32>;
@group(0) @binding(3) var flows: texture_2d_array<u32>;
@group(0) @binding(4) var means: texture_2d_array<i32>;
@group(0) @binding(5) var climate: texture_2d_array<f32>;
@group(0) @binding(6) var<storage, read> perms: array<u32>;
@group(0) @binding(7) var<storage, read_write> reaches: array<vec4f>;
@group(0) @binding(8) var<storage, read_write> nodes: array<vec4f>;
@group(0) @binding(9) var<storage, read_write> field: array<vec4f>;
@group(0) @binding(10) var atlas: texture_storage_2d_array<rgba8unorm, write>;
@group(0) @binding(11) var<storage, read_write> marks: array<vec4f>;
@group(0) @binding(12) var<storage, read_write> tiles: array<u32>;
const TILES: u32 = ${TILES}u;
const LEAD: f32 = ${RIM + 1}.0;
const SPREAD: f32 = ${2 * JITTER};
const SHOAL: f32 = ${SHOAL}.0;
${LANDFORM_WGSL}

fn cellOf(k: i32, size: vec2i) -> vec2i { return vec2i(k % size.x, k / size.x); }
fn indexOf(n: i32, c: vec3i) -> u32 { return (u32(c.x) * u32(n) + u32(c.z)) * u32(n) + u32(c.y); }

// Rivers of the map
@compute @workgroup_size(64) fn rivers(@builtin(global_invocation_id) id: vec3u) {
  let k = i32(id.x); let size = page.grid[0].zw; if (k >= size.x * size.y) { return; }
  let i = page.grid[0].xy + cellOf(k, size); let at = u32(k) * ${REACH}u; let c = wrapCell(world.n, page.face, i.x, i.y);
  if (c.x < 0) { noReach(at); return; }
  var A = site(c); let r = receiver(c, A.code); var B = site(r); let s = receiver(r, B.code); var C = site(s); let mid = page.centre.xyz;
  A.bed = max(A.bed, SHOAL); B.bed = max(B.bed, SHOAL); C.bed = max(C.bed, SHOAL);
  let a = spot(world.n, c, world.salt, SPREAD) - mid; let b = spot(world.n, r, world.salt, SPREAD) - mid; let e = spot(world.n, s, world.salt, SPREAD) - mid;
  var wide = B.width; if ((A.code & 16u) == 0u && (B.code & 16u) != 0u) { wide = min(wide, A.width * 2.0 + 300.0); }
  let fa = fallOf(a, b, B.bed - A.bed); let fb = fallOf(b, e, C.bed - B.bed);
  var bogs = vec2f(marshAt(c, A, fa, a + mid), marshAt(r, B, fb, b + mid)); let lakes = vec4f(lakeAt(c, A, fa, a + mid, bogs.x), lakeAt(r, B, fb, b + mid, bogs.y)); bogs = select(bogs, vec2f(0.0), lakes.xz > vec2f(0.0));
  lay(at, a, b, vec2f(A.bed, B.bed), vec2f(A.width, wide), fa, fb, hash3(indexOf(world.n, c), 77u, world.salt), vec2f(BROOK), vec2f(1.0), true, false, 0.0, lakes, bogs);
}
// Half the width of the marsh at a node of the map
fn marshAt(c: vec3i, s: Site, fall: vec3f, at: vec3f) -> f32 {
  let low = boggy(s.bed, length(fall)); if (low <= 0.0 || (s.code & 16u) != 0u) { return 0.0; }
  let wet = noise(0u, at * (world.R / ${MARSH.over[0]}.0) + vec3f(17.0, 0.0, 0.0)) + 0.45 * noise(0u, at * (world.R / ${MARSH.over[1]}.0) + vec3f(0.0, 17.0, 0.0)) + 0.7 * min(0.5, climateAt(across(at)));
  return ${MARSH.most}.0 * low * smoothstep(${MARSH.wet[0]}, ${MARSH.wet[1]}, wet) * (0.7 + 0.3 * f32(hash3(indexOf(world.n, c), 79u, world.salt) & 1023u) / 1023.0);
}
// Half the width of the lake at a node of the map, and how high it stands: as the
// river does where it leaves it
fn lakeAt(c: vec3i, s: Site, fall: vec3f, at: vec3f, marsh: f32) -> vec2f {
  let steep = length(fall); let h = hash3(indexOf(world.n, c), 78u, world.salt);
  let a = select(pond(s.width, steep, s.bed, h), 0.0, (s.code & 16u) != 0u || (marsh > 0.0 && f32(h & 1023u) > ${(MARSH.lakes * LAKES.share * 1023).toFixed(4)}));
  let stands = ragged(normalize(at - fall * (${LAKES.long} * a / world.R / (steep + 1e-9))), 1e9, s.bed - ${LAKES.long} * a * steep - bankHeight(0.8 * waterWidth(s.width)));
  return vec2f(select(a, 0.0, stands < ${LAKES.least}.0), stands);
}

// Points where a tributary may run, or on their sides a ravine, with a ring
// around those that are used. A tributary's bed keeps to part of the height
// above the main river, so the two meet at one level; a ravine is cut a little
// into the side it is on.
fn spring(tier: i32, k: i32) {
  let size = page.grid[tier + 1].zw + 2; if (k >= size.x * size.y) { return; }
  let i = page.grid[tier + 1].xy - 1 + cellOf(k, size); let o = u32(k) * ${NODE}u; let n = cellsOf(tier); let c = wrapCell(n, page.face, i.x, i.y);
  if (c.x < 0) { nodes[o + 3u] = vec4f(0.0); return; }
  let X = spot(n, c, world.salt + 31u + 58u * u32(tier), SPREAD); let p = X - page.centre.xyz; let at = across(X); var ls = steepness(at);
  let bank = bankAt(X); ls.x = summit(ls.x, bank, 0.0); let v = valley(tier - 1, p, X, nearby(at, tier - 1, NONE), ls, bank); let rise = v.h - v.bed;
  // a tributary climbs gently at first and steeply to its head, and some places
  // have none; ravines are deep on some faces and hardly there on others
  let index = indexOf(n, c); let steepen = saturate(rise / (${DEFAULTS.headwall} * world.cell * ls.x + 1.0));
  let up = mix(${DEFAULTS.sag}, ${DEFAULTS.climb}, steepen * steepen * steepen) + ${1 - DEFAULTS.climb} * smoothstep(${1 - DEFAULTS.spare}, ${1.15 - DEFAULTS.spare}, f32(hash3(index, 53u, world.salt) >> 16u) / 65536.0);
  let odd = f32(hash3(index, 53u, world.salt) >> 16u) / 65536.0; let deep = (1.0 - ${DEFAULTS.calm} * smoothstep(-0.15, 0.4, noise(0u, X * (world.R / 5200.0) + vec3f(61.0, 0.0, 0.0)))) * (0.3 + 1.6 * odd * odd);
  let bed = select(mix(v.bed, v.h, up), max(v.bed + rise * 0.3, v.h - ${DEFAULTS.dig} * deep * cellOfTier(tier) * sheer(tier, ls.x)), tier > 0); let share = select(1.0, saturate((bed - v.bed) / rise), rise > 1.0);
  let a = reaches[v.reach]; let b = reaches[v.reach + 1u]; let w = reaches[v.reach + 2u]; let by = beside(v.reach, p - a.xyz, X); let t0 = by.t; let d = length(by.away); let t = saturate(t0 + 0.45 * d * sqrt(a.w));
  nodes[o] = vec4f(p, v.bed + rise * share); nodes[o + 1u] = vec4f(v.lie * select(up, 1.0, tier > 0), d * world.R - (w.y + w.z * t0) * bank);
  // where it would join the river below, a little downstream, or come to an end
  // on the floor of a great one short of that; how steep the
  // sides of a ravine stand here, next to its fellows: always steeper than the
  // face, or it would undercut all of that above it; and which river it is that
  // it joins, from which side (as confluences keeps it), or nothing if none
  let join = a.xyz + b.xyz * t + by.left * bow(reaches[v.reach + 5u].zw, t) - p; let part = min(1.0, ${RUNS.toFixed(1)} * cellOfTier(tier) / (length(join) * world.R + 1e-3));
  nodes[o + 2u] = vec4f(p + join * part, b.w + w.x * mix(t0, t, part)); nodes[o + 3u] = vec4f(ls.y, 1.0, select(1.0, 1.1 + (0.6 - 0.25 * alpineOf(ls.x)) * f32(hash3(index, 131u, world.salt) >> 24u) / 255.0, tier > 0),
    select(select(-1.0, 1.0, dot(by.left, by.away) > 0.0) * (1002.0 + (round(fract(w.w) / 0.4 * 1023.0) + 0.5) / 1024.0), 0.0, tier > 0 || part < 1.0));
}
@compute @workgroup_size(64) fn springs(@builtin(global_invocation_id) id: vec3u) { spring(0, i32(id.x)); }
@compute @workgroup_size(64) fn heads(@builtin(global_invocation_id) id: vec3u) { spring(1, i32(id.x)); }

// They fall to the lowest neighbour, or into the river below.
fn runOff(tier: i32, k: i32) {
  let G = page.grid[tier + 1]; let size = G.zw; if (k >= size.x * size.y) { return; }
  let ij = cellOf(k, size); let at = u32((tier + 1) * HELD + k) * ${REACH}u; let row = size.x + 2; let n = cellsOf(tier); let cell = cellOfTier(tier);
  let o = u32((ij.y + 1) * row + ij.x + 1) * ${NODE}u; let a = nodes[o]; let f = nodes[o + 1u]; let g = nodes[o + 3u];
  if (g.y < 0.5 || f.w < 0.02 * cell || g.x > 0.98) { noReach(at); return; }
  let index = indexOf(n, wrapCell(n, page.face, G.x + ij.x, G.y + ij.y)); var e = nodes[o + 2u]; var fe = f.xyz * 0.3; e.w = min(e.w, a.w); var sides = 1.0; var on = false; var joins = true; var mouth = select(BROOK, 0.0, g.w == 0.0);
  if (f.w >= 0.8 * cell) {
    var best = 0.0; var to = o;
    for (var q = 0; q < 8; q++) {
      let r = u32((ij.y + 1 + STEP_J[q]) * row + ij.x + 1 + STEP_I[q]) * ${NODE}u; if (nodes[r + 3u].y < 0.5) { continue; }
      let b = nodes[r]; let s = (a.w - b.w) / distance(a.xyz, b.xyz) * (0.7 + 0.6 * f32(hash3(index, u32(q), 211u) & 255u) / 255.0); if (s > best) { best = s; to = r; }
    }
    // the sides of two that meet have to agree, and a river's are as they are
    if (to != o) { joins = false; mouth = BROOK; e = nodes[to]; let m = nodes[to + 1u]; fe = m.xyz; on = m.w >= 0.02 * cell && nodes[to + 3u].x <= 0.98; if (on) { sides = nodes[to + 3u].z; } }
  }
  lay(at, a.xyz, e.xyz, vec2f(a.w, e.w), vec2f(0.0), f.xyz, fe, hash3(index, 77u, world.salt), select(vec2f(BROOK, mouth), vec2f(0.0), tier > 0), vec2f(g.z, sides), on, joins, g.w, vec4f(0.0), vec2f(0.0));
}
@compute @workgroup_size(64) fn tributaries(@builtin(global_invocation_id) id: vec3u) { runOff(0, i32(id.x)); }
// Where a brook would run on across a river, or across another brook whose bed
// lies lower there, it ends in it (confluence in landform.js).
struct Meeting { at: f32, side: f32, seed: f32 }
struct Pair { a: vec2f, b: vec2f, own: vec2f, other: vec2f }
fn alongAt(p: Pair, t: f32) -> f32 { return p.a.x + p.a.y * t - p.b.y * bow(p.other, t); }
fn offAt(p: Pair, t: f32) -> f32 { return p.b.x + p.b.y * t + p.a.y * bow(p.other, t) - bow(p.own, saturate(alongAt(p, t))); }
fn meeting(o: u32, e: u32, sure: bool, first: Meeting) -> Meeting {
  if (!(reaches[e + 2u].w > 0.0)) { return first; }
  let p = reaches[o]; let d = reaches[o + 1u]; let q = reaches[e].xyz - p.xyz; let r = reaches[e + 1u]; let left = cross(p.xyz + page.centre.xyz, d.xyz); var found = first;
  let pair = Pair(vec2f(dot(q, d.xyz), dot(r.xyz, d.xyz)) * p.w, vec2f(dot(q, left), dot(r.xyz, left)) * p.w, reaches[o + 5u].zw, reaches[e + 5u].zw); let A = vec2f(pair.a.x, pair.a.x + pair.a.y); let B = vec2f(pair.b.x, pair.b.x + pair.b.y);
  let most = 0.15 * (abs(pair.own.x) + abs(pair.own.y) + (abs(pair.other.x) + abs(pair.other.y)) * (abs(pair.a.y) + abs(pair.b.y)));
  if (min(B.x, B.y) > most || max(B.x, B.y) < -most || min(A.x, A.y) > 1.0 + most || max(A.x, A.y) < -most) { return first; }
  var f0 = offAt(pair, 0.0);
  for (var k = 0; k < ${CUTS}; k++) {
    var t0 = f32(k) / ${CUTS}.0; var t1 = f32(k + 1) / ${CUTS}.0; var f1 = offAt(pair, t1); let next = f1; let side = select(-1.0, 1.0, f1 > f0);
    if (f0 * f1 < 0.0 || f1 == 0.0) {
      var t = t1; for (var i = 0; i < 3 && f1 != f0; i++) { t = t0 + (t1 - t0) * f0 / (f0 - f1); let f = offAt(pair, t); if (f * f0 > 0.0) { t0 = t; f0 = f; } else { t1 = t; f1 = f; } }
      let at = alongAt(pair, t); if (at >= 0.0 && at < min(1.0, found.at) && (sure || d.w + reaches[o + 2u].x * at > r.w + reaches[e + 2u].x * t + ${STEP})) { found = Meeting(at, side, fract(reaches[e + 2u].w) / 0.4); }
    }
    f0 = next;
  }
  return found;
}
// whether all three pieces from the one at q on may come as near to p as that
fn comesNear(p: vec3f, own: f32, q: vec4f) -> bool { let d = q.xyz - p; let far = 1.2 * own + 4.2 / sqrt(max(q.w, 1e-20)); return dot(d, d) < far * far; }
@compute @workgroup_size(64) fn confluences(@builtin(global_invocation_id) id: vec3u) {
  let G = page.grid[1]; let B = page.grid[0]; let k = i32(id.x); if (k >= G.z * G.w) { return; }
  let ij = cellOf(k, G.zw); let at = u32(HELD + k) * ${REACH}u; let up_ = vec2i(floor(vec2f(G.xy + ij) / f32(FINER)));
  for (var q = 0u; q < 3u; q++) {
    let o = at + q * ${REACH / 3}u; if (!(reaches[o + 2u].w > 0.0 && reaches[o + 3u].w > 0.0 && reaches[o].w > 0.0)) { return; }
    var m = Meeting(2.0, 0.0, 0.0); let p = reaches[o]; let own = 1.0 / sqrt(p.w);
    for (var n = 0; n < 25; n++) {
      let c = ij + vec2i(n % 5, n / 5) - 2; if (n == 12 || any(c < vec2i(0)) || any(c >= G.zw)) { continue; }
      let e = u32(HELD + c.y * G.z + c.x) * ${REACH}u; if (!comesNear(p.xyz, own, reaches[e])) { continue; } for (var b = 0u; b < 3u; b++) { m = meeting(o, e + b * ${REACH / 3}u, false, m); }
    }
    for (var n = 0; n < 9; n++) {
      let i = up_ + vec2i(n % 3, n / 3) - 1; let c = i - B.xy; if (any(c < vec2i(0)) || any(c >= B.zw)) { continue; }
      let e = u32(c.y * B.z + c.x) * ${REACH}u; if (!comesNear(p.xyz, own, reaches[e])) { continue; }
      let w = wrapCell(world.n, page.face, i.x, i.y); if (w.x < 0 || (site(w).code & 16u) != 0u) { continue; } for (var b = 0u; b < 3u; b++) { m = meeting(o, e + b * ${REACH / 3}u, true, m); }
    }
    if (m.at > 1.0) { continue; }
    reaches[o + 6u].w = m.side * (2.0 + round(m.at * 1000.0) + (round(m.seed * 1023.0) + 0.5) / 1024.0);
    for (var r = q + 1u; r < 3u; r++) { reaches[at + r * ${REACH / 3}u + 6u].y = ${DRY}.0; }
    return;
  }
}
@compute @workgroup_size(64) fn ravines(@builtin(global_invocation_id) id: vec3u) { runOff(1, i32(id.x)); }

// A texel, counted from the page's first: its place from the middle of the
// page, exact however small the page is.
fn placeOf(texel: vec2f) -> vec3f {
  let t = tangent(page.start + texel * (HALF_PI / page.size)); let T = vec2f(page.along.w, page.across.w); let d = t * (1.0 + T * T) / (1.0 - T * t);
  let D = d.x * page.along.xyz + d.y * page.across.xyz; let L0 = page.centre.w; let e = 2.0 * L0 * dot(page.centre.xyz, D) + dot(D, D); let L = sqrt(L0 * L0 + e);
  return D / L - page.centre.xyz * (e / (L * (L0 + L)));
}

// The points that gullies are laid out from
@compute @workgroup_size(64) fn points(@builtin(global_invocation_id) id: vec3u) {
  let q = i32(id.x); if (q >= page.marks) { return; }
  var k = 0; while (k < ${GULLIES - 1} && q >= page.block[k + 1].x) { k++; }
  let b = page.block[k]; let N = i32(page.lattice[k].x); let c = wrapCell(N, page.face, b.z + (q - b.x) % b.y, b.w + (q - b.x) / b.y);
  if (c.x < 0) { marks[id.x] = vec4f(9.0, 9.0, 9.0, 0.0); return; }
  marks[id.x] = vec4f(spot(N, c, world.salt + 7919u * u32(k + 1), 0.7) - page.centre.xyz, 0.0);
}

// The reaches that can matter anywhere in a tile of texels
@compute @workgroup_size(4, 4) fn gather(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(TILES))) { return; }
  let list = (id.y * TILES + id.x) * ${LIST}u; let p0 = placeOf(vec2f(id.xy * ${TILE}u) + ${(TILE - 1) / 2} - LEAD); let p = strayed(page.centre.xyz + p0, p0, 1.0); let at = across(page.centre.xyz + p);
  // how far from its middle the tile may reach, once its texels have strayed
  let half_ = ${(TILE - 1) / 2} * 1.4143 * 1.75 * HALF_PI * world.R / page.size; let hu = half_ / world.R; let span = hu / HALF_PI * 1.42; var lo = 9.0; var hi = 0.0; var wet = 0.0; var mixed = 0u;
  for (var q = 0; q < 5; q++) { let s = steepness(at + select(vec2f(f32(q & 1), f32(q >> 1u)) * 2.0 - 1.0, vec2f(0.0), q == 4) * span); lo = min(lo, s.x); hi = max(hi, s.x); wet = max(wet, s.y); }
  let bank = bankAt(page.centre.xyz + p); let vary = min(1.0, 7e-4 * half_); lo = min(lo, summit(lo, bank, -vary)); hi = max(hi, summit(hi, bank, vary)); let hollow = array<vec2f, 2>(hollowOf(page.tier, alpineOf(lo)), hollowOf(page.tier, alpineOf(hi)));
  let tier = page.tier; let base = min(tier, 0); let least = vec2f(footOf(tier, alpineOf(hi)), footOf(base, alpineOf(hi))); let most = vec2f(footOf(tier, alpineOf(lo)), footOf(base, alpineOf(lo))); let low_ = sheer(tier, lo); let high_ = sheer(tier, hi); let round_ = crestOf(tier, alpineOf(lo)); let shore = 0.12 * cellOfTier(0); var top = 1e9; var count = 0u;
  for (var pass_ = 0; pass_ < 2; pass_++) {
    for (var g = 0; g < tier + 2; g++) {
      let G = page.grid[g]; let m = f32(cellsOf(g - 1)); let from_ = max(vec2i(floor((at - span) * m)) - 2, G.xy); let size = min(vec2i(floor((at + span) * m)) + 2, G.xy + G.zw - 1) - from_ + 1; let all = size.x * size.y; if (all > 25) { mixed = 0x10000u; }
      for (var k = 0; k < all; k++) {
        let ij = from_ - G.xy + cellOf(k, size); var o = u32(g * HELD + ij.y * G.z + ij.x) * ${REACH}u;
        for (var e = 0; e < 3; e++) {
          let c = reaches[o + 2u];
          if (c.w > 0.0) {
            let a = reaches[o]; let b = reaches[o + 1u]; let s = reaches[o + 5u].xy; let by = beside(o, p - a.xyz, page.centre.xyz + p); let t = by.t; let d = length(by.away) * world.R; let bent = abs(reaches[o + 5u].z) + abs(reaches[o + 5u].w); let reach_ = half_ * (1.0 + 0.4 * min(bent, 1.5)); let slack = min(1.0, hu * sqrt(a.w) * (1.0 + 0.8 * bent));
            let low = b.w + c.x * t; let give = abs(c.x) * slack; let sides = s.x + s.y * t; let vary_ = abs(s.y) * slack; let thin = 0.76 * min(c.y, c.y + c.z); let wide = 1.24 * max(c.y, c.y + c.z);
            if (pass_ == 0) { let far = max(0.0, d + reach_ - thin); let r = select(least.x, least.y, reaches[o + 3u].w > 0.0) + apron(thin); let run = sqrt(far * far + r * r) - r; let wet_ = reaches[o + 3u].w > 0.0; top = min(top, low + give + high_ * (sides + vary_) * max(climbOf(run, wet_, hollow[0]).x, climbOf(run, wet_, hollow[1]).x)); }
            else {
              let near = max(0.0, d - reach_ - wide); let r = select(most.x, most.y, reaches[o + 3u].w > 0.0) + apron(wide);
              // a river that lies too high to shape the tile may still be near enough to ask how far off it is
              let run = sqrt(near * near + r * r) - r; let wet_ = reaches[o + 3u].w > 0.0; if (low - give + low_ * (sides - vary_) * min(climbOf(run, wet_, hollow[0]).x, climbOf(run, wet_, hollow[1]).x) < top || (tier > 0 && reaches[o + 3u].w > 0.0 && near < shore + select(0.0, ${SEEKS}.0, meetsAt(o) != 0.0)) || (near <= 0.0 && min(reaches[o + 6u].x, reaches[o + 6u].z) < 0.0)) { if (count < ${LIST - 1}u) { tiles[list + 1u + count] = o; } count++; }
            }
          }
          o += ${PIECE}u;
        }
      }
    }
    top += CUT * (round_ * high_ + 0.3 + 3.0 * wet);
  }
  tiles[list] = select(count | mixed, ${LIST}u, count >= ${LIST}u);
}

// How moist the ground is: the climate, and where water gathers.
fn moistureOf(d: vec3f, st: vec2f, g: Ground) -> f32 {
  let y = d.y; let c = climateAt(st) + 0.46 * fbm(1u, d + vec3f(11.3, -4.1, 7.7), world.R / 150000.0, 7, 0.72, 2.15, page.see);
  let shade = clamp(-g.grad.y * sign(y) * sqrt(max(0.0, 1.0 - y * y)) * smoothstep(0.1, 0.5, abs(y)), -0.6, 0.6);
  // a quarter of any country lies low enough to be damp: from too far off to tell which, all of it is a little
  let told = admit(world.R / 6000.0, page.see);
  return c + 0.22 * shade + (0.34 * mix(0.25, 1.0 - smoothstep(20.0, 200.0, g.floor_), told) - 0.05 * told * clamp(g.crease, -1.0, 1.0)) * (1.0 - g.wet) * (1.0 - c);
}

${BELTS_WGSL}${TREE_LINE_WGSL}
// The share of the ground under trees: the field they are planted by.
fn coverOf(d: vec3f, g: Ground, moist: f32) -> f32 {
  if (world.cover.x > 1e8) { return 0.0; }   // (no snow line, no trees: a world of minerals)
  let R = world.R; let see = page.see; let lat = beltAt(world.zone, d); let snow = world.cover.x * (1.0 - 0.65 * smoothstep(0.45, 0.95, lat) - 0.33 * smoothstep(0.88, 0.99, lat));
  let told = admit(R / 6000.0, see);   // whether a valley, a bank or a beach can be told from the land beside it
  let last = lastTrees(snow, woodCap(world.zone, world.cover.y), lat, moist); let margin = min(min(mix(1.0, (g.shore - 6.0) / 9.0, told), (last - g.h) / treeBand(world.cover.x) - 0.5), (moist - 0.09) / 0.24);
  let large = R / 3600.0; let wide = R / 1300.0; let fine = R / 240.0; let wideK = admit(wide, see); let fineK = admit(fine, see); let largeK = admit(large, see); var drift = 0.0;
  if (largeK > 0.0) { drift = largeK * noise(1u, d.yzx * large + vec3f(3.0, -11.0, 47.0)); }
  var patch_ = drift * 0.34; var small = 0.0;
  if (wideK > 0.0) { patch_ += 0.56 * wideK * noise(2u, d * wide + vec3f(17.0 + drift * 1.4, -drift * 1.1, drift * 0.9)); }
  if (fineK > 0.0) { small = fineK * noise(1u, d.zxy * fine + vec3f(0.0, -29.0, 0.0)); patch_ += 0.18 * small; }
  let region = R / 24000.0; let belt = R / 7200.0; let mid = R / 2100.0;
  let district = 0.45 * admit(region, 0.25 * see) * noise(1u, d.zxy * region + vec3f(13.0, -7.0, 29.0)) + 0.45 * admit(belt, 0.25 * see) * noise(2u, d.yzx * belt + vec3f(-5.0, 34.4, 0.0)) + 0.2 * admit(mid, see) * noise(1u, d * mid + vec3f(9.0, 0.0, -23.0));
  let clumps = R / 85.0; let trees = R / 36.0; let clumpsK = admit(clumps, see); let treesK = admit(trees, see); var clump = 0.0; var tuft = 0.0;
  if (clumpsK > 0.0) { clump = clumpsK * noise(2u, d.yzx * clumps + vec3f(7.0, 0.0, -3.0)); }
  if (treesK > 0.0) { tuft = treesK * noise(1u, d * trees + vec3f(0.0, 15.0, 0.0)); }
  let fray = 0.36 * clump + 0.20 * tuft;
  let unseen = 1.0 - 0.5 * (admit(region, 0.25 * see) + admit(belt, 0.25 * see)); let forest = smoothstep(-0.30 - 0.8 * unseen, 0.22 + 0.8 * unseen, margin + district * 2.4 + patch_ * 0.8 + fray); let gather = smoothstep(-0.18, 0.30, district) * (0.45 + 0.55 * smoothstep(-0.60, 0.0, moist));
  let edge = mix(0.66, 0.02, gather); let grove = smoothstep(edge, edge + 0.16, patch_ + 0.45 * fray); let outliers = 0.05 * smoothstep(edge - 0.10, edge, patch_);
  let strewn = 0.085 * smoothstep(-0.70, -0.42, moist) * (1.0 - smoothstep(0.0, 0.26, moist)) * smoothstep(-0.30, 0.45, patch_ + district * 0.6);
  let stands = mix(1.0 / (1.0 + exp((edge + 0.08) / 0.16)), max(grove, outliers), wideK); let meadow = (0.004 + max(strewn, 0.76 * stands)) * smoothstep(-0.85, -0.45, moist);
  var cover = mix(meadow, 0.77 + 0.23 * smoothstep(-0.16, 0.40, patch_), forest);
  // (the openings that fallen trees have left in it: woodlandCover in terrain-height-field.js)
  cover *= 1.0 - ${OPENED} * forest * smoothstep(${OPENINGS[0].toFixed(4)}, ${OPENINGS[1].toFixed(4)}, 0.56 * clump + 0.24 * tuft + 0.52 * small);
  let bank = smoothstep(18.0, 60.0, g.floor_) * (1.0 - smoothstep(90.0, 200.0, g.floor_ + 90.0 * fray)) * smoothstep(-0.02, 0.29, patch_ + district * 0.22 + 0.45 * fray);
  // (such belts cover a twentieth of the land, which is all of them a coarse page can carry)
  cover = mix(cover, max(cover, 0.76 * mix(1.0, bank, told) * smoothstep(-0.62, -0.2, moist)), mix(0.055, 1.0, told));
  // In a marsh they stand in the water: a wood where it is one, here and there one
  // elsewhere, and none where it is too deep.
  let swamp = told * smoothstep(0.3, 0.7, g.marsh); cover = mix(cover, mix(0.18, 0.96, smoothstep(0.35, 0.65, g.carr)), swamp);
  // Roots hold wet ground to half a right angle; towards the last trees frost
  // and slides take the steep and the rocky from them sooner.
  let upper = smoothstep(0.34, 0.62, g.h / snow); let holds = mix(0.98, 0.72, upper); let over = (g.h - last) / treeBand(world.cover.x) - district;
  // (the last of them stand in clumps with open ground between)
  cover *= gladesAt(over, 0.50 * clump + 0.30 * tuft + 0.45 * small, clumpsK) * (1.0 - told * slidesAt(over, g.crease, length(g.grad)));
  // They stand at the very edge of a high bank and not on what a river floods
  // (treesBeside in river-bank.js); a wide texel is thinned by its share of water.
  // (a marsh rises by inches and sweeps nothing away: the woods about it come down to its water)
  let wide_ = page.out_.w; let dry_ = mix(smoothstep(0.7, 1.4, g.rel), smoothstep(0.0, 0.3, g.rel), told * smoothstep(0.1, 0.6, g.carr));
  let beside = select(smoothstep(0.3, 1.3, g.river) * dry_, smoothstep(-0.55, 0.55, g.river / wide_) * select(dry_, 1.0, g.rel < 0.0), wide_ > 6.0);
  return cover * mix(smoothstep(-20.0, 14.0, g.h), mix(smoothstep(3.0, 14.0, g.shore) * smoothstep(0.1, 0.9, g.h) * beside, smoothstep(${-WADES[0]}, ${-WADES[1]}, g.rel), swamp), told) * (1.0 - smoothstep(0.42, 0.7, g.fell)) * (1.0 - upper * smoothstep(0.45, 0.95, g.rock)) * (1.0 - smoothstep(holds - 0.10, holds + 0.34, length(g.grad)))
    * (1.0 - smoothstep(-0.4, 0.4, over));
}

@compute @workgroup_size(8, 8) fn lands(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(${FIELD}u))) { return; }
  var texel = vec2f(id.xy) - ${RIM + 1}.0; var st = (vec2f(page.first) + texel + 0.5) / page.size;
  // past two rims at once there is no ground: stay at the corner
  let far = clamp(st, vec2f(0.0), vec2f(1.0)); if (all(st != far)) { texel += (far - st) * page.size; st = far; }
  let p = placeOf(texel); let d = page.centre.xyz + p;
  let g = sampleGround(d, p, texel, st); let moist = moistureOf(d, st, g); let o = (id.y * ${FIELD}u + id.x) * 3u;
  // from too far away for crags to show, mountains still wear their share of rock
  let blind = 1.0 - admit(world.R / 680.0, page.see); var crags = 0.0; if (blind > 0.0) { let s = steepness(st); crags = blind * (1.0 - s.y) * (0.12 * smoothstep(0.16, 0.34, s.x) + 0.56 * smoothstep(0.35, 0.52, s.x)); }
  // Down at the sea it is told how much of the water there is not a river's, for
  // there no river falls to speak of. What lies in hollows of the land is mostly
  // theirs where it rains and things grow, of the open sea nothing is until plumes has been
  // (nor of a bay behind its spits: its channels would show brown in clear water).
  // (what runs at all runs by one step at least: only a lake lies still)
  let steps = 255.0 * sqrt(clamp(g.fall / ${FALLS}, 0.0, 1.0)); var told = max(floor(steps), ceil(min(steps, 1.0))); let runs = dot(g.way, g.way) > 0.25;
  // (of still water shut off from the sea a good half. All that lies in a bed is a
  // river's, while the land beside it stands over the sea; past that its middle
  // the longest)
  if (g.h < ${LOWS}.0) { told = floor(255.0 * (1.0 - select(1.0, 0.0, world.cover.x > 1e8) * max(0.62 * max(smoothstep(3.0, 20.0, g.land), smoothstep(14.0, 16.0, g.shore - max(g.h, 0.0))) * smoothstep(0.02, 0.2, moist), smoothstep(0.0, 3.0 + 110.0 * max(-g.open, 0.0), -g.river) * (1.0 - smoothstep(0.2, 2.5, -g.open))))); } else if (!runs) { told = select(255.0, 0.0, g.marsh > 0.0); }
  // (its way is short where it runs out into a marsh, and what is short by a part would pass for white)
  let onward = g.way / max(length(g.way), 1e-3);
  let bare = max(g.rock, crags);
  // (a bed that runs on where all about it is the sea is no river any more, however high the water in it is held to stand)
  let river = mix(g.river, max(abs(g.river), 4000.0), smoothstep(0.4, 2.0, -g.open) * smoothstep(0.0, 1.0, -g.h));
  field[o] = vec4f(g.h, g.crease, select(bare, -g.marsh, g.marsh > bare), river); field[o + 1u] = vec4f(moist, coverOf(d, g, moist) * (1.0 - crags), g.steep, g.shore); field[o + 2u] = vec4f(select(d, onward, runs) * (1.0 + told + 0.98 * g.white), g.rel);
}

// The mouths of the rivers about a page, three vectors to one behind their
// number: where the land beside the river gives out (so high over the sea, with the
// bays and spits of a low coast, which may shift it by miles), and half its width |
// which way it runs out, and how far it gets | how much it counts for, and to which
// side it is carried off
const LEVEL: f32 = -0.6;
fn floorAlong(o0: u32, at: f32) -> f32 {
  let e = min(u32(at), 2u); let t = at - f32(e); let o = o0 + e * ${PIECE}u; let b = reaches[o + 1u];
  return ragged(normalize(page.centre.xyz + reaches[o].xyz + b.xyz * t), 1e9, b.w + reaches[o + 2u].x * t);
}
var<workgroup> opened: atomic<u32>;
@compute @workgroup_size(256) fn mouths(@builtin(local_invocation_index) from_: u32) {
  let all = u32(page.grid[0].z * page.grid[0].w);
  for (var k = from_; k < all; k += 256u) {
    let o0 = k * ${REACH}u; let start = reaches[o0 + 1u].w; let drop = reaches[o0 + 2u].x; if (reaches[o0 + 2u].w == 0.0 || start < -24.0 || start + 3.0 * drop > 24.0 || max(reaches[o0 + 3u].w, reaches[o0 + ${2 * PIECE + 3}u].w + reaches[o0 + ${2 * PIECE + 4}u].w) < 1.5) { continue; }
    var at = 0.0; var last_ = floorAlong(o0, 0.0); if (last_ <= LEVEL) { continue; }
    // (a shoal far out at sea has no mouth on it: some land has to come before)
    var high = last_;
    for (var i = 1; i <= 21; i++) { let s = f32(i) / 7.0; let h = floorAlong(o0, s); if (h <= LEVEL) { at = s - (LEVEL - h) / max(last_ - h, 1e-3) / 7.0; break; } last_ = h; high = max(high, h); }
    if (at <= 0.0 || high <= 0.0) { continue; }
    let e = min(u32(at), 2u); let t = at - f32(e); let o = o0 + e * ${PIECE}u; let last = o0 + ${2 * PIECE}u;
    let half_ = reaches[o + 3u].w + reaches[o + 4u].w * t; let far = min(200.0 + 70.0 * half_, ${JET}.0); let counts = smoothstep(0.0, 0.4, high) * smoothstep(1.5, 4.0, half_) * (1.0 - smoothstep(0.25, 0.8, page.out_.w / far)); if (counts <= 0.0) { continue; }
    let m = reaches[o].xyz + reaches[o + 1u].xyz * t + cross(page.centre.xyz + reaches[o].xyz, reaches[o + 1u].xyz) * bow(reaches[o + 5u].zw, t); let on = (reaches[last].xyz + reaches[last + 1u].xyz - m) * world.R + 0.3 * far * normalize(reaches[o + 1u].xyz);
    if (length(m) * world.R > 1.6 * far + ${FIELD}.0 * page.out_.w) { continue; }
    let to = atomicAdd(&opened, 1u); if (to >= 64u) { break; }
    nodes[1u + 3u * to] = vec4f(m, half_); nodes[2u + 3u * to] = vec4f(normalize(on), far); nodes[3u + 3u * to] = vec4f(counts, fract(reaches[o + 2u].w) / 0.2 - 1.0, 0.0, 0.0);
  }
  workgroupBarrier(); if (from_ == 0u) { nodes[0] = vec4f(f32(min(atomicLoad(&opened), 64u)), 0.0, 0.0, 0.0); }
}
// How much of the water off a mouth is still the river's: a jet that widens as
// it runs out over the sea and is carried off along the shore. The sea thins it
// little by little, and the deeper the more. The flow draws it out into threads,
// as wide as it is itself at that place, so it ends like a feather: close on the
// side the current comes from, and in long loose tongues on the other. Upstream
// it is all the river's.
@compute @workgroup_size(8, 8) fn plumes(@builtin(global_invocation_id) id: vec3u) {
  let count = u32(nodes[0].x); if (count == 0u || any(id.xy >= vec2u(${FIELD}u))) { return; }
  let o = (id.y * ${FIELD}u + id.x) * 3u; let h = field[o].x; if (h >= ${LOWS}.0 || h < -60.0) { return; }
  let p = placeOf(vec2f(id.xy) - LEAD); let d = page.centre.xyz + p; let P = strayed(d, p, 1.0); let river = max(field[o].w, 0.0); var fresh = 0.0;
  var near = false; for (var i = 0u; i < count && !near; i++) { near = length(P - nodes[1u + 3u * i].xyz) * world.R < 1.6 * nodes[2u + 3u * i].w; } if (!near) { return; }
  let f1 = admit(world.R / 1500.0, page.see) * noise(1u, d * (world.R / 1500.0)); let f2 = admit(world.R / 470.0, page.see) * noise(1u, d * (world.R / 470.0) + vec3f(0.0, 23.0, 5.0));
  let g1 = admit(world.R / 900.0, page.see) * noise(1u, d * (world.R / 900.0) + vec3f(31.0, 0.0, 5.0));
  for (var i = 0u; i < count; i++) {
    let m = nodes[1u + 3u * i]; let on = nodes[2u + 3u * i]; let more = nodes[3u + 3u * i]; let q = (P - m.xyz) * world.R; let r = length(q); if (r > 1.6 * on.w) { continue; }
    let x0 = dot(q, on.xyz); let out_ = smoothstep(0.0, 4.0 * m.w + 40.0, x0); let stir = clamp(x0, 0.0, on.w) * out_; let past = max(x0 + stir * 0.16 * g1, 0.0);
    // (near the mouth, and inland of it, it is known how far off the river is, whose bed winds)
    let line = dot(q, cross(d, on.xyz)) - more.y * 0.45 * past * past / on.w + stir * (0.20 * f1 + 0.10 * f2); let wide = 1.2 * m.w + 0.46 * past; let lee = out_ * (0.5 + 0.5 * clamp(line * sign(more.y) / wide, -1.0, 1.0));
    let t = log2(past + 3.0 * m.w); let s = line / wide; let own = dot(page.centre.xyz + m.xyz, vec3f(977.0, 1301.0, 733.0)); let fine = page.out_.w / wide;
    let h1 = noise(1u, vec3f(t * 1.3, s * 1.9, own)); let h2 = (1.0 - smoothstep(0.03, 0.10, fine)) * noise(1u, vec3f(t * 2.8, s * 5.0 + 0.8 * h1, own + 5.0)); let h3_ = (1.0 - smoothstep(0.012, 0.04, fine)) * noise(1u, vec3f(t * 5.7, s * 12.0 + 1.5 * h1 + 0.7 * h2, own + 9.0));
    // (inland what lies under the sea is the bed of some other river, which brings
    // nothing, and any bed may wind on for miles under the sea, its own as well)
    let under = field[o + 2u].w - h; let away = smoothstep(1.5 * m.w + 20.0, 6.0 * m.w + 150.0, r);
    let drowned = max(max(smoothstep(0.6, 1.6, under) * smoothstep(0.0, 4.0 * m.w + 40.0, -x0), smoothstep(1.0, 3.0, under) * away), smoothstep(2.0 * m.w + 40.0, 9.0 * m.w + 200.0, past));
    let alive = (1.0 - smoothstep(0.0, m.w + 20.0, river)) * (1.0 - smoothstep(1.5, 3.5, under)); let deep = max(-1.5 - h, 0.0) * (1.0 - alive);
    let off = min(abs(line) - m.w * (1.0 - smoothstep(0.0, 9.0 * m.w, past)) - 4.0 * min(x0, 0.0), river + 2e3 * drowned + 0.9 * past + 2e3 * smoothstep(0.3, 0.9, river / (60.0 + 3.0 * m.w)));
    let e = off / (wide * mix(0.8, 1.9, lee) + 12.0); let torn = out_ * (0.32 * h1 + 0.28 * h2 + 0.17 * h3_);
    let thin = (1.0 - smoothstep(0.25 * on.w, on.w, past)) / (1.0 + past / (26.0 * m.w + 200.0)) * pow(5.0 / (5.0 + deep), 2.0); let edge = 1.0 - smoothstep(-0.2 * out_, 1.0, e + torn * smoothstep(-0.25, 0.3, e));
    fresh = max(fresh, more.x * thin * edge * mix(1.0, 0.86 + 0.30 * h2 + 0.22 * h3_, smoothstep(0.0, 8.0 * m.w, past)) * (1.0 - smoothstep(1.2 * on.w, 1.6 * on.w, r)));
  }
  // (dry land keeps its own word of how near the shore is)
  fresh = saturate(fresh * (1.0 - smoothstep(0.6, 1.4, h) * smoothstep(-1.0, 2.0, field[o].w))); if (fresh <= 0.0) { return; } let c = field[o + 2u]; let told = length(c.xyz);
  let least = 1.0 - floor(told - 0.999) / 255.0;
  field[o + 2u] = vec4f(c.xyz / told * (1.0 + floor(255.0 * (1.0 - max(fresh, least))) + fract(told)), c.w);
}

fn grain(id: vec2u, salt: u32) -> vec4f {
  let h = hash3(id.x + page.slot.x, id.y + page.slot.y, salt); return (vec4f(f32(h & 255u), f32((h >> 8u) & 255u), f32((h >> 16u) & 255u), f32(h >> 24u)) / 255.0 - 0.5) / 255.0;
}
@compute @workgroup_size(8, 8) fn finish(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(${SLOT}u))) { return; }
  let texel = vec2f(id.xy) - ${RIM}.0; let k = ((id.y + 1u) * ${FIELD}u + id.x + 1u) * 3u; let up = normalize(page.centre.xyz + placeOf(texel));
  let e = (placeOf(texel + vec2f(1.0, 0.0)) - placeOf(texel - vec2f(1.0, 0.0))) * world.R; let f = (placeOf(texel + vec2f(0.0, 1.0)) - placeOf(texel - vec2f(0.0, 1.0))) * world.R;
  let b1 = normalize(page.along.xyz - up * dot(up, page.along.xyz)); let b2 = cross(up, b1); let A = vec2f(dot(e, b1), dot(e, b2)); let B = vec2f(dot(f, b1), dot(f, b2));
  let rise = vec2f(field[k + 3u].x - field[k - 3u].x, field[k + ${3 * FIELD}u].x - field[k - ${3 * FIELD}u].x); let slope = vec2f(rise.x * B.y - rise.y * A.y, rise.y * A.x - rise.x * B.x) / (A.x * B.y - A.y * B.x);
  let a = field[k]; let b = field[k + 1u]; let near = clamp(a.x / ${SHORE}.0, -1.0, 1.0); let at = page.slot + id.xy;
  textureStore(atlas, at, 0, vec4f(0.5 + clamp(slope / ${2 * STEEP}, vec2f(-0.5), vec2f(0.5)), select(0.1 + 0.9 * a.z, 0.1 + 0.1 * a.z, a.z < 0.0), 0.5 + 0.5 * sign(near) * sqrt(abs(near))) + grain(id.xy, 3u));
  textureStore(atlas, at, 1, vec4f(0.5 + 0.25 * a.y, b.y, 0.5 + 0.5 * b.x, 0.5 + 0.5 * a.w / (abs(a.w) + ${BANKS}.0)) + grain(id.xy, 4u));
  // (with no river near for the ground to be over, the place of that tells of the shore)
  let c = field[k + 2u]; let told = length(c.xyz) + 1e-4; let over = select(0.5 + 0.5 * c.w / (abs(c.w) + ${DEPTHS}), 1.0 - 0.25 * saturate(b.w / ${ASHORE}.0), a.w > 60.0); let white = saturate(fract(told) / 0.98); let way = c.xyz / told * (0.5 + 0.5 * white);
  textureStore(atlas, at, 2, vec4f(0.5 + 0.5 * vec2f(dot(way, b1), dot(way, b2)), over, max(0.0, floor(told) - 1.0) / 255.0) + grain(id.xy, 5u) * vec4f(1.0, 1.0, 1.0, 0.0));
}
`;

// Reading the pages back. The caller declares uGround (the three layers),
// uGroundSampler, uGroundTable and, in U, uGroundPage: levels, radius,
// seconds on the pages' clock and whether there are any.
export const GROUND_LOOKUP = /* wgsl */`
struct GroundSample {
  mouth: f32,      // of a river's water, how much it is that of its mouth
  slope: vec3f,      // rise a metre, along the ground
  rock: f32, height: f32,   // height only near the sea
  crease: f32, trees: f32, moist: f32, river: f32,   // metres from the nearest river
  // near one: how high the ground stands over its water, or how deep that is
  // below zero; which way it runs, the metres it falls in one, and how white
  rel: f32, way: vec3f, fall: f32, white: f32,
  marsh: f32,   // how far one is in a marsh, 0 to 1
  shore: f32,   // how high over the sea its shore counts low ground (ashore in landform.js)
  weight: f32,
}
struct GroundTexels { a: vec4f, b: vec4f, age: f32, uv: vec2f, k: f32 }

fn groundTurn(x: vec2f) -> vec2f {
  let a = abs(x); let high = a > vec2f(0.4142135623730950); let y = select(a, (a - 1.0) / (a + 1.0), high); let z = y * y;
  return sign(x) * (select(vec2f(0.0), vec2f(0.7853981633974483), high) + y + y * z * (((8.05374449538e-2 * z - 1.38776856032e-1) * z + 1.99777106478e-1) * z - 3.33329491539e-1));
}

// Where the page of one level keeps a point of a face, or age < 0. (chart is a
// round number where there is a rest to it, so that nothing of either is lost.)
struct GroundSlot { uv: vec2f, k: f32, age: f32 }
fn groundSlot(level: i32, face: i32, chart: vec2f, rest: vec2f) -> GroundSlot {
  let n = f32(1 << u32(level)); let q = chart * n; let r = rest * n; let c = clamp(vec2i(floor(q + r)), vec2i(0), vec2i(i32(n) - 1));
  let t = textureLoad(uGroundTable, vec2i(face * ${RING} + (c.x & ${RING - 1}), level * ${RING} + (c.y & ${RING - 1})), 0).rg;
  if ((t.x & 1u) == 0u || (t.x >> 13u) != u32((c.x >> 5u) | ((c.y >> 5u) << 9u))) { return GroundSlot(vec2f(0.0), 0.0, -1.0); }
  let slot = i32((t.x >> 1u) & 4095u); let size = f32(textureDimensions(uGround).x); let across_ = i32(size) / ${SLOT};
  let uv = (vec2f(vec2i(slot % across_, slot / across_) * ${SLOT}) + ${RIM}.0 + clamp((q - vec2f(c)) + r, vec2f(0.0), vec2f(1.0)) * ${PAGE}.0) / size;
  return GroundSlot(uv, n * ${PAGE}.0 / size, clamp((U.uGroundPage.z - f32(t.y) / 1000.0) / 0.3, 0.0, 1.0));
}
fn groundTexels(level: i32, at: GroundPlace) -> GroundTexels {
  let s = groundSlot(level, at.face, at.chart, at.rest); let dx = at.dx; let dy = at.dy; if (s.age < 0.0) { return GroundTexels(vec4f(0.0), vec4f(0.0), -1.0, vec2f(0.0), 0.0); }
  return GroundTexels(textureSampleGrad(uGround, uGroundSampler, s.uv, 0, dx * s.k, dy * s.k), textureSampleGrad(uGround, uGroundSampler, s.uv, 1, dx * s.k, dy * s.k), s.age, s.uv, s.k);
}

// d the direction from the middle of the world; px and py how far, in
// metres, the ground moves from this pixel to the next ones.
struct GroundPlace { face: i32, chart: vec2f, rest: vec2f, dx: vec2f, dy: vec2f, want: f32, along: vec3f, over: vec3f, out_: vec3f }
fn groundPlace(d: vec3f, px: vec3f, py: vec3f) -> GroundPlace {
  let a = abs(d); var face = 0; var along: vec3f; var over: vec3f; var out_: vec3f;
  if (a.x >= a.y && a.x >= a.z) { face = select(1, 0, d.x > 0.0); let s = sign(d.x); out_ = vec3f(s, 0.0, 0.0); along = vec3f(0.0, 0.0, -s); over = vec3f(0.0, 1.0, 0.0); }
  else if (a.y >= a.z) { face = select(3, 2, d.y > 0.0); let s = sign(d.y); out_ = vec3f(0.0, s, 0.0); along = vec3f(1.0, 0.0, 0.0); over = vec3f(0.0, 0.0, -s); }
  else { face = select(5, 4, d.z > 0.0); let s = sign(d.z); out_ = vec3f(0.0, 0.0, s); along = vec3f(s, 0.0, 0.0); over = vec3f(0.0, 1.0, 0.0); }
  let w = dot(d, out_); let q = vec2f(dot(d, along), dot(d, over)) / w; let chart = groundTurn(q) * 0.6366197723675814 + 0.5;
  // the pixel's footprint on the chart
  let k = 0.6366197723675814 / ((1.0 + q * q) * w * U.uGroundPage.y);
  let dx = (vec2f(dot(px, along), dot(px, over)) - q * dot(px, out_)) * k; let dy = (vec2f(dot(py, along), dot(py, over)) - q * dot(py, out_)) * k;
  let A = dot(dx, dx); let B = dot(dy, dy); let C = dot(dx, dy); let mean = 0.5 * (A + B); let spread = sqrt(max(0.0, mean * mean - A * B + C * C));
  let wide = sqrt(mean + spread); let fine = max(sqrt(max(mean - spread, 0.0)), wide / 6.0);
  return GroundPlace(face, chart, vec2f(0.0), dx, dy, clamp(log2(1.0 / (${PAGE}.0 * max(fine, 1e-12))) + 0.3, 0.0, U.uGroundPage.x - 1.0), along, over, out_);
}
// The same for a place p metres from the eye, and good to a hair there. A
// direction from the middle of the world is not to a hand, in 32 bits: that
// frays the edge of a pool and lays a weave over its bed. The eye is at far +
// near, and home is where far lies on the chart (groundHome in
// terrain-detail-frame.js).
fn groundNear(p: vec3f, px: vec3f, py: vec3f, far: vec3f, near: vec3f, home: vec4f) -> GroundPlace {
  let e = near + p; var at = groundPlace(normalize(far + e), px, py); let face = floor((home.x + 1.0) * 0.25); if (at.face != i32(face)) { return at; }
  let deep = dot(far, at.out_); let q = vec2f(dot(far, at.along), dot(far, at.over)) / deep; let out_ = dot(e, at.out_);
  let step_ = (vec2f(dot(e, at.along), dot(e, at.over)) - q * out_) / (deep + out_);
  at.chart = vec2f(home.x - 4.0 * face, home.y); at.rest = home.zw + groundTurn(step_ / (1.0 + q * (q + step_))) * 0.6366197723675814; return at;
}
// The third layer, which tells where the water ends. Where a texel of it is many
// pixels wide it is evened out here: a sampler does that in 256 steps, and one
// would see them along the edge.
fn groundBrook(uv: vec2f, dx: vec2f, dy: vec2f) -> vec4f {
  let size = f32(textureDimensions(uGround).x); if (max(dot(dx, dx), dot(dy, dy)) * size * size > 0.0025) { return textureSampleGrad(uGround, uGroundSampler, uv, 2, dx, dy); }
  let q = uv * size - 0.5; let c = floor(q); let f = q - c; let i = vec2i(c); let e = vec2i(1, 0);
  return mix(mix(textureLoad(uGround, i, 2, 0), textureLoad(uGround, i + e.xy, 2, 0), f.x), mix(textureLoad(uGround, i + e.yx, 2, 0), textureLoad(uGround, i + e.xx, 2, 0), f.x), f.y);
}
// How far the ground of a marsh lies above its water here and below it there, within
// a pixel so many metres wide
fn marshRough(metres: f32) -> f32 { return 0.002 + min(0.25 * metres, 0.045 + 0.086 * log2(1.0 + 0.22 * metres)); }
fn groundOver(e: f32) -> f32 { let r = e * 2.0 - 1.0; return ${DEPTHS} * r / max(1.0 - abs(r), 0.004); }
fn groundHeight(e: f32) -> f32 { return sign(e) * e * e * ${SHORE}.0; }
fn groundAt(at: GroundPlace, d: vec3f) -> GroundSample {
  var out: GroundSample; out.weight = 0.0; out.river = 1e5; out.rel = 1e3; out.shore = 1e3; if (U.uGroundPage.w < 0.5) { return out; }
  let along = at.along; var level = i32(floor(at.want)); var t = groundTexels(level, at); while (t.age < 0.0 && level > 0) { level--; t = groundTexels(level, at); }
  if (t.age < 0.0) { return out; }
  let ripe = t.age * select(1.0, smoothstep(0.0, 0.35, fract(at.want)), level == i32(floor(at.want))); var A0 = t.a; var B0 = t.b; var u: GroundTexels; u.age = -1.0;
  if (ripe < 0.999 && level > 0) { u = groundTexels(level - 1, at); if (u.age >= 0.0) { A0 = mix(u.a, A0, ripe); B0 = mix(u.b, B0, ripe); } }
  let up = normalize(d); let b1 = normalize(along - up * dot(up, along)); let b2 = cross(up, b1); let s = (A0.xy - 0.5) * ${2 * STEEP}; let e = A0.w * 2.0 - 1.0;
  out.slope = b1 * s.x + b2 * s.y; out.rock = saturate((A0.z - 0.1) / 0.9); out.marsh = saturate(1.04 - 11.0 * A0.z); out.height = groundHeight(e); out.crease = (B0.x - 0.5) * 4.0; out.trees = B0.y; out.moist = B0.z * 2.0 - 1.0; let r = B0.w * 2.0 - 1.0; out.river = ${BANKS}.0 * r / max(1.0 - abs(r), 0.004); out.weight = 1.0;
  let beside = B0.w < ${(0.5 + 0.5 * 60 / (60 + 12)).toFixed(4)}; if (beside || abs(out.height - 1.0) < 8.0) {
    var C0 = groundBrook(t.uv, at.dx * t.k, at.dy * t.k); if (u.age >= 0.0) { C0 = mix(groundBrook(u.uv, at.dx * u.k, at.dy * u.k), C0, ripe); }
    // (beside a river it is only known how much the water is the sea's)
    // (nor is any land as low as the sea but at the sea, whatever water there is off it)
    out.shore = select(4.0 * ${ASHORE}.0 * (1.0 - C0.z), max(out.height, 0.0) + ${ASHORE}.0 * (1.0 - smoothstep(0.45, 0.75, C0.w)) * max(smoothstep(0.5, 1.2, out.height), 1.0 - smoothstep(-2.0, 1.0, out.river)), beside); if (!beside) { return out; }
    out.mouth = (1.0 - smoothstep(0.0, 0.095, C0.w)) * (1.0 - smoothstep(0.8, ${LOWS - 0.2}, out.height));
    let way = C0.xy * 2.0 - 1.0; out.rel = groundOver(C0.z); out.way = b1 * way.x + b2 * way.y; out.fall = select(C0.w * C0.w * ${FALLS}, 0.0004, out.height < ${LOWS + 0.05}); out.white = saturate(2.0 * length(way) - 1.0);
  }
  return out;
}
// The height, good to ${SHORE} metres above the sea or below it, and
// whether it is known: what tells water from land; and how much of the water is
// a river's. A river counts for as much more as it is deep: the sea keeps off it
// as long as it stands any higher, and once the sea is over it lies as deep
// there as its bed.
fn groundShore(d: vec3f, px: vec3f, py: vec3f) -> vec3f {
  if (U.uGroundPage.w < 0.5) { return vec3f(0.0); }
  let at = groundPlace(d, px, py); let want = i32(floor(at.want)); var level = want; var s = groundSlot(level, at.face, at.chart, at.rest);
  while (s.age < 0.0 && level > 0) { level--; s = groundSlot(level, at.face, at.chart, at.rest); }
  if (s.age < 0.0) { return vec3f(0.0); }
  var e = textureSampleGrad(uGround, uGroundSampler, s.uv, 0, at.dx * s.k, at.dy * s.k).a; let ripe = s.age * select(1.0, smoothstep(0.0, 0.35, fract(at.want)), level == want);
  if (ripe < 0.999 && level > 0) { let u = groundSlot(level - 1, at.face, at.chart, at.rest); if (u.age >= 0.0) { e = mix(textureSampleGrad(uGround, uGroundSampler, u.uv, 0, at.dx * u.k, at.dy * u.k).a, e, ripe); } }
  var high = groundHeight(e * 2.0 - 1.0);
  let over = textureSampleGrad(uGround, uGroundSampler, s.uv, 2, at.dx * s.k, at.dy * s.k); let fresh = (1.0 - over.w) * (1.0 - smoothstep(1.5, 3.0, high));
  if (abs(high) < 5.0) {
    let rel = groundOver(over.z);
    if (rel < 0.0) { high = select(min(high, rel * smoothstep(0.0, 0.2, -high)), high + min(-4.0 * rel, 3.0) * smoothstep(0.0, 0.12, high), high > 0.0); }
  }
  return vec3f(high, 1.0, fresh);
}
`;
