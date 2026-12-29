// Bare rock, broken the way rock breaks: along beds and two sets of joints across them,
// great blocks first, lesser ones out of those, chips at their edges. A block stands
// where it does in the body of the rock, whichever way the face of the hill cuts it, so
// there is no way of laying it on and no seam. What the eye meets is looked for along
// its line of sight: a block hides what is behind it, and shades it from the sun.
//
// Laid out on the chart of the scans (terrain-detail-frame.js), counted in whole tiles and the rest.
export const CRAG_WGSL = /* wgsl */`
const CRAG_TILE = 2.4;
// the share of the beds with no joints across them the one way, and of what is left the other
const CRAG_WHOLE = vec2f(0.42, 0.40);
// The beds and the joints across them, in counts to a tile. The beds run on through the whole wall; how it has
// parted across them is each great block's own affair, or it would look laid by a mason.
struct CragWay { x: vec3i, y: vec3i, z: vec3i }
const CRAG_GREAT = CragWay(vec3i(1, -1, 3), vec3i(3, 1, 1), vec3i(-1, 3, 0));
// (metres along each, for a step on the chart: one over how long they are, by the tile)
const CRAG_PER = array<vec3f, 4>(CRAG_TILE * vec3f(0.301511, 0.301511, 0.316228), CRAG_TILE * vec3f(0.301511, 0.277350, 0.267261), CRAG_TILE * vec3f(0.301511, 0.267261, 0.301511), CRAG_TILE * vec3f(0.301511, 0.316228, 0.316228));
const CRAG_LIES = array<CragWay, 4>(CRAG_GREAT, CragWay(vec3i(1, -1, 3), vec3i(3, 2, 0), vec3i(-2, 3, 1)), CragWay(vec3i(1, -1, 3), vec3i(2, 3, 1), vec3i(-3, 1, 1)), CragWay(vec3i(1, -1, 3), vec3i(3, 0, -1), vec3i(0, 3, 1)));
struct CragSpot { at: vec3f, tile: vec3i, normal: vec3f, eye: vec3f, sun: vec3f, seen: f32, away: f32 }
// tilt is how the rock lies against the hill, sink how far along that the eye sees past this place, in metres
struct CragFace { tilt: vec3f, sun: f32, sky: f32, sink: vec3f, p: vec3f, solid: vec3f, hit: CragRelief, steep: f32, stands: f32 }
struct CragPaint { colour: vec3f, rough: f32 }
struct CragJoint { n: i32, low: f32, top: f32, wide: f32 }
// lie is which of the ways its joints run, and one; low and top the metres from p to the joints on either side, n their numbers
struct CragBlock { own: vec4f, more: vec4f, low: vec3f, lie: i32, top: vec3f, p: vec3f, n: vec3i }
// The blocks of each size that were asked for last. Most of what is asked lies in the same ones again, and a
// step within a block needs no dice.
var<private> gCragGreat: CragBlock; var<private> gCragBlock: CragBlock; var<private> gCragLesser: CragBlock; var<private> gCragParts: i32;
fn cragDice(a: vec3i, salt: u32) -> vec4f {
  var v = vec4u(vec3u(a), salt) * 1664525u + 1013904223u; v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z; v ^= v >> vec4u(16u); v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  return vec4f(v >> vec4u(8u)) * (1.0 / 16777216.0);
}
fn cragOne(n: i32, salt: u32) -> f32 { var v = (u32(n) + salt * 7919u) * 747796405u + 2891336453u; v = ((v >> ((v >> 28u) + 4u)) ^ v) * 277803737u; return f32(((v >> 22u) ^ v) >> 8u) * (1.0 / 16777216.0); }
fn cragOf(a: vec3i, salt: u32) -> f32 { let u = vec3u(a); var v = (u.x * 1597334677u) ^ (u.y * 3812015801u) ^ (u.z * 2798796415u) ^ (salt * 2654435769u); v = (v ^ (v >> 15u)) * 2246822519u; v = (v ^ (v >> 13u)) * 3266489917u; return f32((v ^ (v >> 16u)) >> 8u) * (1.0 / 16777216.0); }
// Which of the slabs between two joints of a set this is, and the metres to either of them. They are 2^shift counts apart, more or less.
fn cragJoint(p: vec3f, tile: vec3i, set_: vec3i, shift: u32, slide: f32, salt: u32) -> CragJoint {
  let size = f32(1u << shift); let v = dot(p, vec3f(set_)) + slide * size; let w = floor(v); let whole = dot(tile, set_) + i32(w); let round_ = (1024 >> shift) - 1;
  var n = whole >> shift; var f = (f32(whole & ((1 << shift) - 1)) + v - w) / size;
  var low = 0.62 * (cragOne(n & round_, salt) - 0.5); var top = 1.0 + 0.62 * (cragOne((n + 1) & round_, salt) - 0.5);
  if (f < low) { n -= 1; f += 1.0; top = low + 1.0; low = 0.62 * (cragOne(n & round_, salt) - 0.5); }
  else if (f >= top) { n += 1; f -= 1.0; low = top - 1.0; top = 1.0 + 0.62 * (cragOne((n + 1) & round_, salt) - 0.5); }
  let wide = CRAG_TILE * size / length(vec3f(set_)); return CragJoint(n & round_, (f - low) * wide, (top - f) * wide, wide);
}
fn cragBlock(held: ptr<private, CragBlock>, p: vec3f, tile: vec3i, lie: i32, shift: u32, salt: u32) {
  var lies = CRAG_LIES; var per = CRAG_PER; let way = lies[lie]; let d = p - (*held).p; let along = vec3f(dot(d, vec3f(way.x)), dot(d, vec3f(way.y)), dot(d, vec3f(way.z))) * per[lie];
  var low = (*held).low + along; var top = (*held).top - along;
  if ((*held).lie != lie + 1 || any(min(low, top) < vec3f(0.0))) {
    // (a bed that nothing has parted one way or the other lies there as ribs or as slabs, and one that nothing has parted at all as a ledge)
    let bed = cragJoint(p, tile, way.x, shift, 0.0, salt); var head = CragJoint(0, 1e4, 1e4, 0.0); var side = head;
    if (cragOne(bed.n + 3000, salt) > CRAG_WHOLE.x) { head = cragJoint(p, tile, way.y, shift, cragOne(bed.n + 5000, salt), salt + 1u); }
    if (cragOne(bed.n * 1031 + head.n + 4000, salt) > CRAG_WHOLE.y) { side = cragJoint(p, tile, way.z, shift, cragOne(bed.n * 1031 + head.n + 9000, salt), salt + 2u); }
    let own = cragDice(vec3i(bed.n, head.n, side.n), salt + 3u); (*held).own = own; (*held).more = fract(own.wzyx * 61.0 + own.zxwy * 23.0); (*held).n = vec3i(bed.n, head.n, side.n);
    (*held).lie = lie + 1; low = vec3f(bed.low, head.low, side.low); top = vec3f(bed.top, head.top, side.top);
  }
  (*held).low = low; (*held).top = top; (*held).p = p;
}
fn cragCorners(a: vec3i, b: vec3i, salt: u32) -> array<vec4f, 2> {
  return array<vec4f, 2>(vec4f(cragOf(a, salt), cragOf(vec3i(a.x, b.y, a.z), salt), cragOf(vec3i(a.xy, b.z), salt), cragOf(vec3i(a.x, b.yz), salt)), vec4f(cragOf(vec3i(b.x, a.yz), salt), cragOf(vec3i(b.xy, a.z), salt), cragOf(vec3i(b.x, a.y, b.z), salt), cragOf(b, salt)));
}
// a field of lumps, 2^shift tiles to one, or 2^fine to a tile
fn cragLump(p: vec3f, tile: vec3i, shift: u32, fine: u32, salt: u32) -> f32 {
  let k = f32(1u << fine); let v = p * k; let w = floor(v); let whole = tile * i32(1u << fine) + vec3i(w); let size = f32(1u << shift); let round_ = vec3i(i32((1024u << fine) >> shift) - 1);
  let c = whole >> vec3u(shift); let f0 = (vec3f(whole & vec3i((1 << shift) - 1)) + v - w) / size; let f = f0 * f0 * (3.0 - 2.0 * f0);
  let c0 = c & round_; let c1 = (c + 1) & round_; let e = cragCorners(c0, c1, salt);
  let a = mix(e[0], e[1], f.x);
  let b = mix(a.xz, a.yw, f.y); return mix(b.x, b.y, f.z);
}
// How far below the face of the hill the rock begins here, in metres. Most joints are shut and
// most blocks stand level with the next: it is those that have gone that give a wall its look.
fn cragSet(held: ptr<private, CragBlock>, size: f32, salt: u32, deep: f32, lean: f32, joint: f32, seen: f32, clean: f32, gape: f32) -> vec3f {
  let rim = max(joint, 1.5 * seen); let faint = joint / rim;
  let own = (*held).own; let more = (*held).more; let low = (*held).low; let top = (*held).top; let e = min(low, top); let edge = min(e.x, min(e.y, e.z)); let at = (low - top) * (0.5 / size);
  let gone = smoothstep(0.40, 1.0, own.x); var down = deep * gone * gone + dot(at, more.xyz - 0.5) * lean;
  // a corner of it has come off, along a plane of its own
  let way = normalize(own.wyz - vec3f(0.5, 0.5, 0.499)); let off = max(0.0, dot(at, way) - mix(-0.02, 0.42, more.w)); down += min(off * 2.2, 0.60) * deep * 1.5;
  var open = 0.0;
  if (edge < rim) {
    // (a joint is open or shut as a whole, on either side of it)
    let n = (*held).n + select(vec3i(0), vec3i(1), top < low); let bed = (*held).n.x;
    let which = select(select(vec3i(n.z, bed, 3), vec3i(n.y, bed, 2), e.y < e.z), vec3i(n.x, 0, 1), e.x < min(e.y, e.z));
    let ajar = smoothstep(0.78, 0.98, cragOf(which, salt)) * gape; let groove = (1.0 - smoothstep(0.0, rim * (0.12 + 0.88 * gape), edge)) * clean; open = ajar * groove * faint; down += open * joint * 1.6 + (1.0 - ajar) * groove * groove * joint * 0.06 * faint;
  }
  return vec3f(down, open, saturate(off * 6.0));
}
struct CragRelief { down: f32, own: vec4f, more: vec4f, lesser: vec4f, open: f32, fresh: f32 }
struct CragBend { broad: vec3f, near_: vec3f, stands: f32, gape: f32 }
fn cragBend(p: vec3f, tile: vec3i, seen: f32, stands: f32) -> CragBend {
  // (nor does any edge run dead straight)
  var chipped = vec3f(0.0); if (seen < 0.03) { chipped = (1.0 - smoothstep(0.012, 0.03, seen)) * (0.0085 * cragSwell(p, tile, CRAG_TURNED, 1u, 737u, 0.0) + 0.0036 * cragSwell(p, tile, CRAG_TURNED, 3u, 738u, 0.0)); }
  let broad = (vec3f(cragFacet(p, tile, vec3u(3u), 734u).high, cragFacet(p, tile, vec3u(3u), 735u).high, cragFacet(p, tile, vec3u(3u), 736u).high) - 0.5) * 1.9;
  let m1 = cragFacet(p, tile, vec3u(1u), 781u).high - 0.5; let m2 = cragFacet(p, tile, vec3u(1u), 782u).high - 0.5; let mid = vec3f(m1, m2, 0.7 * (m2 - m1));
  return CragBend(broad + 0.72 * mid, (vec3f(cragLump(p, tile, 0u, 0u, 731u), cragLump(p, tile, 0u, 0u, 732u), cragLump(p, tile, 0u, 0u, 733u)) - 0.5) * 0.10 + chipped, stands, smoothstep(-0.10, 0.24, m1 + broad.x * 0.2));
}
// (all: with the smallest of them. What comes back is the depth, how open the joint is here and how fresh the break)
fn cragDown(p0: vec3f, tile: vec3i, bend: CragBend, seen: f32, all: f32) -> vec3f {
  let p = p0 + bend.broad; cragBlock(&gCragGreat, p, tile, 0, 4u, 691u); gCragParts = 0;
  let a = cragSet(&gCragGreat, CRAG_TILE * 4.824182, 691u, 1.1 * bend.stands, 3.0 * bend.stands, 0.22, seen, bend.stands, bend.gape); var o = vec3f(0.02 + (1.0 - smoothstep(1.0, 3.2, seen)) * max(0.0, 0.75 * bend.stands + a.x), a.y, 0.0);
  let lie = i32(gCragGreat.own.w * 3.999); let whole = smoothstep(0.62, 0.30, gCragGreat.own.z); let k1 = (1.0 - smoothstep(0.10, 0.55, seen)) * mix(0.22, 1.0, whole); if (k1 <= 0.0) { return o; }
  let clean = 0.3 + 0.7 * bend.stands; cragBlock(&gCragBlock, p + bend.near_, tile, lie, 2u, 701u); gCragParts = 1; let b = cragSet(&gCragBlock, CRAG_TILE * 1.206045, 701u, 0.42 * bend.stands, 0.62 * bend.stands, 0.05, seen, clean, bend.gape);
  o = vec3f(o.x + k1 * max(0.0, 0.14 * bend.stands + b.x), max(o.y, k1 * b.y), k1 * b.z);
  let k2 = all * (1.0 - smoothstep(0.07, 0.24, seen)) * smoothstep(0.30, 0.75, gCragBlock.more.w) * mix(0.35, 1.0, whole); if (k2 <= 0.0) { return o; }
  cragBlock(&gCragLesser, p + bend.near_ * 1.6, tile, lie, 0u, 711u); gCragParts = 2; let c = cragSet(&gCragLesser, CRAG_TILE * 0.301511, 711u, 0.13 * bend.stands, 0.20 * bend.stands, 0.016, seen, clean, 1.0);
  return vec3f(o.x + k2 * max(0.0, 0.03 * bend.stands + c.x), max(o.y, k2 * c.y), o.z);
}
// What is too small to stand in the way: it breaks in shells, hollow, with an edge where two of them meet; and
// under them grain. All of it as the way it goes down, metres in one.
fn cragShell(p: vec3f, tile: vec3i, fine: u32, salt: u32) -> vec3f {
  let k = f32(1u << fine); let v = p * k; let w = floor(v); let f = v - w; let whole = tile * i32(1u << fine) + vec3i(w); let round_ = vec3i(i32(1024u << fine) - 1); var best = 9.0; var way = vec3f(0.0); let c = select(vec3i(0), vec3i(-1), f < vec3f(0.5));
  for (var i = 0; i < 8; i++) { let o = c + vec3i(i & 1, (i >> 1u) & 1, i >> 2u); let h = cragDice((whole + o) & round_, salt); let d = f - vec3f(o) - 0.5 - (h.xyz - 0.5) * 0.9; let bowl = 0.55 + 0.5 * h.w; let lean = (h.yzw - 0.5) * 0.9; let l = dot(d, d) * bowl + dot(d, lean) + 0.30 * h.x; if (l < best) { best = l; way = 2.0 * bowl * d + lean; } }
  return -way;
}
fn cragGrain(p: vec3f, tile: vec3i, fine: u32, salt: u32) -> vec3f {
  let k = f32(1u << fine); let v = p * k; let w = floor(v); let f0 = v - w; let c = tile * i32(1u << fine) + vec3i(w); let round_ = vec3i(i32(1024u << fine) - 1); let e = cragCorners(c & round_, (c + 1) & round_, salt); let f = f0 * f0 * (3.0 - 2.0 * f0);
  let a = mix(e[0], e[1], f.x); let b = mix(a.xz, a.yw, f.y); let gx = e[1] - e[0]; let hx = mix(gx.xz, gx.yw, f.y); let gy = mix(a.y - a.x, a.w - a.z, f.z); return vec3f(mix(hx.x, hx.y, f.z), gy, b.y - b.x) * 6.0 * f0 * (1.0 - f0) * k / CRAG_TILE;
}
// Swells on a lattice turned askew, or drawn out along the beds; the more sharp, the more they come to an edge.
const CRAG_TURNED = CragWay(vec3i(1, 2, 2), vec3i(2, 1, -2), vec3i(2, -2, 1)); const CRAG_BEDDED = CragWay(vec3i(4, -4, 12), vec3i(3, 1, 1), vec3i(-1, 3, 0));
fn cragSwell(p: vec3f, tile: vec3i, way: CragWay, fine: u32, salt: u32, sharp: f32) -> vec3f {
  let k = f32(1u << fine); let v = vec3f(dot(p, vec3f(way.x)), dot(p, vec3f(way.y)), dot(p, vec3f(way.z))) * k; let w = floor(v); let f0 = v - w; let c = vec3i(dot(tile, way.x), dot(tile, way.y), dot(tile, way.z)) * i32(1u << fine) + vec3i(w);
  let round_ = vec3i(i32(1024u << fine) - 1); let e = cragCorners(c & round_, (c + 1) & round_, salt); let f = f0 * f0 * f0 * (f0 * (f0 * 6.0 - 15.0) + 10.0); let slope = 30.0 * f0 * f0 * (f0 * (f0 - 2.0) + 1.0);
  let a = mix(e[0], e[1], f.x); let b = mix(a.xz, a.yw, f.y); let gx = e[1] - e[0]; let hx = mix(gx.xz, gx.yw, f.y); let gy = mix(a.y - a.x, a.w - a.z, f.z); let h = mix(b.x, b.y, f.z) - 0.5;
  let g = vec3f(mix(hx.x, hx.y, f.z), gy, b.y - b.x) * slope * mix(1.0, clamp(h * 24.0, -1.0, 1.0), sharp);
  return (g.x * vec3f(way.x) + g.y * vec3f(way.y) + g.z * vec3f(way.z)) / length(vec3f(way.x));
}
fn cragRough(p: vec3f, tile: vec3i, seen: f32, worn: f32) -> vec3f {
  var g = vec3f(0.0); let much = 0.30 + 0.70 * worn;
  let a = (1.0 - smoothstep(0.05, 0.16, seen)) * worn; if (a > 0.0) { g += a * 0.20 * cragShell(p, tile, 1u, 751u); }
  let b = (1.0 - smoothstep(0.03, 0.09, seen)) * much; if (b > 0.0) { g += b * 0.42 * cragSwell(p, tile, CRAG_TURNED, 1u, 752u, 0.6); }
  let c = 1.0 - smoothstep(0.010, 0.03, seen); if (c > 0.0) { g += c * (0.16 + 0.22 * much) * cragSwell(p, tile, CRAG_BEDDED, 0u, 756u, 0.75); }
  let d = 1.0 - smoothstep(0.007, 0.02, seen); if (d > 0.0) { g += d * 0.30 * much * cragSwell(p, tile, CRAG_TURNED, 3u, 753u, 0.5); }
  let e = 1.0 - smoothstep(0.0030, 0.009, seen); if (e > 0.0) { g += e * (0.14 * cragSwell(p, tile, CRAG_BEDDED, 2u, 755u, 0.6) + 0.22 * much * cragSwell(p, tile, CRAG_TURNED, 5u, 757u, 0.3)); }
  let h = 1.0 - smoothstep(0.0020, 0.006, seen); if (h > 0.0) { g += h * 0.0034 * cragGrain(p, tile, 8u, 754u); } return g;
}
// Folds 2^shift tiles long, twice that or more down the hill; sharp ones come to a crease. The way they go down, metres in one, and how low.
fn cragFold(p: vec3f, tile: vec3i, shift: u32, tall: u32, salt: u32, sharp: f32) -> vec4f {
  let up = shift + tall; let size = vec3f(vec2f(f32(1u << shift)), f32(1u << up)); let w = floor(p); let whole = tile + vec3i(w); let s = vec3u(shift, shift, up);
  let round_ = vec3i(1024) >> s; let c = whole >> s; let f0 = (vec3f(whole & ((vec3i(1) << s) - 1)) + p - w) / size; let e = cragCorners(c & (round_ - 1), (c + 1) & (round_ - 1), salt);
  let f = f0 * f0 * f0 * (f0 * (f0 * 6.0 - 15.0) + 10.0); let slope = 30.0 * f0 * f0 * (f0 * (f0 - 2.0) + 1.0);
  let a = mix(e[0], e[1], f.x); let b = mix(a.xz, a.yw, f.y); let gx = e[1] - e[0]; let hx = mix(gx.xz, gx.yw, f.y); let gy = mix(a.y - a.x, a.w - a.z, f.z); let h = mix(b.x, b.y, f.z) - 0.5;
  let crease = 1.0 - smoothstep(0.0, 0.16, abs(h)); return vec4f(vec3f(mix(hx.x, hx.y, f.z), gy, b.y - b.x) * slope / (size * CRAG_TILE) * mix(1.0, clamp(h * 14.0, -1.0, 1.0), sharp), mix(0.5 - h, crease, sharp));
}
// Rock breaks in faces: a field that is flat between its corners, six wedges to a cell, so that all of it lies in
// planes that meet at edges. The way it goes down, by the cell, and how high it is; and how far off the middle of this face is.
struct CragFacet { way: vec3f, high: f32, mid: vec3f }
fn cragFacet(p: vec3f, whole_: vec3i, s: vec3u, salt: u32) -> CragFacet {
  let w = floor(p); let whole = whole_ + vec3i(w); let c = whole >> s; let f = (vec3f(whole & ((vec3i(1) << s) - 1)) + p - w) / vec3f(vec3i(1) << s); let round_ = (vec3i(1024) >> s) - 1;
  let o = vec3i(vec3u(select(0u, 1u, f.x >= f.y) * select(0u, 1u, f.x >= f.z), select(0u, 1u, f.y > f.x) * select(0u, 1u, f.y >= f.z), select(0u, 1u, f.z > f.x) * select(0u, 1u, f.z > f.y)));
  let l = vec3i(vec3u(select(0u, 1u, f.x < f.y) * select(0u, 1u, f.x < f.z), select(0u, 1u, f.y <= f.x) * select(0u, 1u, f.y < f.z), select(0u, 1u, f.z <= f.x) * select(0u, 1u, f.z <= f.y)));
  let a = cragOf(c & round_, salt); let b = cragOf((c + o) & round_, salt); let d = cragOf((c + 1 - l) & round_, salt); let e = cragOf((c + 1) & round_, salt);
  let g = vec3f(o) * (b - a) + vec3f(1 - o - l) * (d - b) + vec3f(l) * (e - d); return CragFacet(g, a + dot(g, f), (0.25 * vec3f(o + 2 - l) - f) * vec3f(vec3i(1) << s));
}
// What water and frost have made of the whole of it: ribs with gullies between them down the hill, and lesser faces askew to those. How low it is there, too.
fn cragAskew(p: vec3f) -> vec3f { return vec3f(dot(p, vec3f(CRAG_TURNED.x)), dot(p, vec3f(CRAG_TURNED.y)), dot(p, vec3f(CRAG_TURNED.z))); }
fn cragBack(v: vec3f) -> vec3f { return (v.x * vec3f(CRAG_TURNED.x) + v.y * vec3f(CRAG_TURNED.y) + v.z * vec3f(CRAG_TURNED.z)) / 9.0; }
fn cragHewn(p: vec3f, tile: vec3i, seen: f32) -> vec4f {
  // (at arm's length an edge is worn, and what lies between two of them is not flat: the same ribs, but rounded)
  let far = smoothstep(0.018, 0.065, seen); var o = vec4f(0.0);
  if (far < 1.0) { let s = cragFold(p, tile, 2u, 2u, 791u, 1.0); o = (1.0 - far) * vec4f(4.6 * s.xyz, s.w); }
  if (far > 0.0) {
    // (A wall is broken small in some places and stands whole in others: that goes by how high the middling face is.)
    // Every one of the least faces lies one way: what the greater ones make of it is asked for at its middle, and so
    // they end where it does. (Edges that ran through one another would look like panes of glass.)
    let less = 1.0 - smoothstep(0.10, 0.30, seen); var q = p; var k = vec3f(0.0); let t = vec3i(dot(tile, CRAG_TURNED.x), dot(tile, CRAG_TURNED.y), dot(tile, CRAG_TURNED.z));
    if (less > 0.0) { let c = cragFacet(cragAskew(q), t, vec3u(0u), 794u); k = c.way; q += less * cragBack(c.mid); }
    let m = cragFacet(cragAskew(q), t, vec3u(2u), 792u); k = k * less * mix(0.04, 0.34, smoothstep(0.42, 0.72, m.high)) + m.way * 0.54; q += (1.0 - less) * cragBack(m.mid);
    let r = cragFacet(q, tile, vec3u(2u, 2u, 4u), 791u); let g = r.way * vec3f(1.0, 1.0, 0.25) * select(1.0, -1.0, r.high < 0.5) * 0.78;
    o += far * vec4f(g + 3.0 * cragBack(k), 1.0 - 2.0 * abs(r.high - 0.5));
  }
  return o;
}
// a crust: some cells have one, round and ragged, thicker at its rim
fn cragCrust(p: vec3f, tile: vec3i, fine: u32, salt: u32, share: f32, seen: f32) -> vec2f {
  let k = f32(1u << fine); let v = p * k; let w = floor(v); let f = v - w; let whole = tile * i32(1u << fine) + vec3i(w); let round_ = vec3i(i32(1024u << fine) - 1); var o = vec2f(0.0); let c = select(vec3i(0), vec3i(-1), f < vec3f(0.5)); let soft = max(0.06, 2.0 * seen * k / CRAG_TILE);
  for (var i = 0; i < 8; i++) { let at = c + vec3i(i & 1, (i >> 1u) & 1, i >> 2u); let h = cragDice((whole + at) & round_, salt); if (h.w >= share) { continue; } let r = length(f - vec3f(at) - 0.5 - (h.xyz - 0.5) * 0.7) / (0.22 + 0.42 * h.w / share); let on = 1.0 - smoothstep(1.0 - soft, 1.0 + soft, r); if (on > o.x) { o = vec2f(on, smoothstep(0.9, 0.4, r)); } }
  return o;
}
fn cragMet(spot: CragSpot) -> CragFace {
  var out: CragFace; let n = spot.normal; let lean = max(dot(spot.eye, n), 0.02); let seen = spot.seen; let tile = spot.tile; let q = 1.0 / CRAG_TILE;
  let bend = cragBend(spot.at, tile, seen, mix(0.05, 1.0, smoothstep(0.07, 0.36, 1.0 - n.z)));
  // ---- where the eye comes to the rock
  let reach = 2.6; let way = (n - spot.eye / max(lean, 0.16)) * reach * q; let near = 1.0 - smoothstep(90.0, 220.0, spot.away); var t = 0.0; var before = 0.0; var p = spot.at; var met = vec3f(0.0); var even = false;
  if (near > 0.0) {
    // Over most of it the face lies level: go down as far as there is room, but never so far aside as to step over a block.
    // The lesser blocks lie deeper than the great ones they are part of: first to those, then on to these, then halve what is left.
    let aside = max(length(way) * CRAG_TILE, 1e-3); let most = 0.42 / aside; let last = select(3, 5, seen < 0.05); t = 1.0; before = 0.0; var s = min((0.02 + 0.25 * bend.stands) / reach, most); var part = 0; var turns = 0; var over = 1.0; var under = -1.0;
    for (var i = 0; i < 28; i++) {
      let room = cragDown(spot.at + way * s, tile, bend, seen, select(0.0, 1.0, part > 0)).x / reach - s; turns += 1; let met = room <= 0.0; if (met) { t = s; under = room; } else { before = s; over = room; }
      if (part == 0) {
        if (met) { part = select(2, 1, seen < 0.24); turns = 0; s = select(0.5 * (before + t), before, part == 1); } else { s += clamp(0.75 * room, 0.012, most); if (s >= 1.0) { before = 1.0; break; } if (turns >= 16) { part = 2; turns = 0; s = 0.5 * (before + 1.0); } }
      } else if (part == 1) {
        if (!met) { s = min(s + clamp(0.8 * room, 0.012, 0.16 / aside), 1.0); t = s; } if (met || turns >= 6) { part = 2; turns = 0; s = 0.5 * (before + t); }
      } else { if (turns >= last) { break; } s = 0.5 * (before + t); }
    }
    // Between the last two steps lies either a face that runs on through both, or the edge of a block. A face is met where the two
    // depths say it should be, and taken at its true depth: a step's error on a steep one is enough to shade it in rings.
    if (near == 1.0 && t > before) { let s1 = mix(before, t, over / (over - under)); p = spot.at + way * s1; met = cragDown(p, tile, bend, seen, 1.0); even = abs(met.x / reach - s1) < 0.12 * (over - under); if (even) { t = s1; before = s1; }
      // (an edge is sought closer yet, and its light asked for from a little this side of it)
      else { for (var i = 0; i < 3; i++) { let mid = 0.5 * (before + t); if (cragDown(spot.at + way * mid, tile, bend, seen, 1.0).x / reach <= mid) { t = mid; } else { before = mid; } } before = max(before - 0.5 * max(0.008, seen) / aside, 0.0); } }
    t *= near; before *= near;
  }
  if (!even) { p = spot.at + way * t; met = cragDown(p, tile, bend, seen, 1.0); } var hit = CragRelief(met.x, gCragGreat.own, gCragGreat.more, gCragGreat.own, met.y, met.z); if (gCragParts > 0) { hit.own = gCragBlock.own; hit.more = gCragBlock.more; hit.lesser = hit.own; } if (gCragParts > 1) { hit.lesser = gCragLesser.own; } out.sink = way * t * CRAG_TILE; let free = spot.at + way * before; let deep = select(before * reach, hit.down, even || near <= 0.0);
  let m = 0.5 * (p + free); let solid = p - n * (deep * q); out.p = p; out.solid = solid; out.hit = hit; out.steep = 1.0 - n.z; out.stands = bend.stands;
  // ---- how it lies there
  let worn = smoothstep(0.42, 0.62, cragLump(solid, tile, 0u, 0u, 763u));
  let a = normalize(cross(n, select(vec3f(0.0, 0.0, 1.0), vec3f(1.0, 0.0, 0.0), abs(n.z) > 0.8))); let b = cross(n, a); let step_ = max(0.008, 0.75 * seen);
  // ---- how it lies there; how much sky and sun come to it
  let up = dot(spot.sun, n); let lit = up > 0.02 && near > 0.0; let go = (spot.sun / max(up, 0.10) - n) * q; var rise = vec4f(0.0); var shut = 0.0; var sun = 1.0;
  for (var i = 0; i < 15; i++) {
    if (i == 8 && seen >= 0.05) { i = 10; } if (i >= 10 && !lit) { break; }
    var at = m; var see = seen; var all = 1.0; var sunk = 0.0; let f = f32(i - 9) / 5.4;
    if (i < 8) { let d = select(b, a, (i & 2) == 0) * select(-1.0, 1.0, (i & 1) == 0); if (i < 4) { at = m + d * step_ * q; } else { at = free + d * 0.55 * q; see = max(seen, 0.08); all = 0.0; } }
    else if (i < 10) { let turn = 3.1416 * f32(i - 8) + 0.9; at = free + (a * cos(turn) + b * sin(turn)) * 0.09 * q; }
    else { sunk = deep * f * f; at = free + go * sunk; all = select(0.0, 1.0, i < 12); }
    let down = cragDown(at, tile, bend, see, all).x;
    if (i < 4) { rise[i] = down; } else if (i < 8) { shut += saturate((deep - down) / 0.7); } else if (i < 10) { shut += 1.2 * saturate((deep - down) / 0.12); }
    else { sun = min(sun, 1.0 - near * smoothstep(0.012 + 0.5 * seen, 0.05 + 0.10 * f + 1.5 * seen, deep - sunk - down)); if (sun < 0.01) { break; } }
  }
  let hewn = cragHewn(solid + bend.broad * 0.6, tile, seen); let worked = -out.stands * hewn.xyz;
  let small = cragRough(solid, tile, seen, worn) + worked; let da = (rise.x - rise.y) / (2.0 * step_); let db = (rise.z - rise.w) / (2.0 * step_);
  out.tilt = clamp(da + dot(small, a), -2.2, 2.2) * a + clamp(db + dot(small, b), -2.2, 2.2) * b;
  // (the side of a block has the next one before it, and half the sky at most)
  out.sky = exp(-0.62 * shut) * (1.0 - 0.30 * hewn.w * hewn.w * out.stands) * (1.0 - 0.75 * hit.open) * (1.0 - 0.5 * smoothstep(0.5, 1.9, length(out.tilt))); out.sun = sun; if (lit) { out.sun *= 1.0 - 0.8 * hit.open; }
  return out;
}
// What it is, and what has settled on it. tone is the colour of the country's rock.
// What has settled in an open joint: metres of it here, running out thin at either end, and in most of them none
fn cragHeld(face: CragFace, tile: vec3i) -> f32 {
  if (face.hit.open <= 0.0) { return 0.0; }
  let run = 0.70 * cragLump(face.p, tile, 1u, 0u, 771u) + 0.30 * cragLump(face.p, tile, 0u, 0u, 772u);
  return face.hit.open * smoothstep(0.50, 0.78, run);
}
fn cragPaint(face: CragFace, tone_: vec3f, tile: vec3i, seen: f32, alive: f32) -> CragPaint {
  let p = face.solid; let hit = face.hit;
  let closeBy = 1.0 - smoothstep(0.07, 0.24, seen); var rough = 0.90; let grey = dot(tone_, vec3f(0.30, 0.60, 0.10));
  let broad = cragLump(p, tile, 2u, 0u, 741u); let mid = cragLump(p, tile, 0u, 1u, 742u); let hand = cragLump(p, tile, 0u, 4u, 743u); let bits = mix(0.5, cragLump(p, tile, 0u, 5u, 748u), closeBy);
  // no two blocks quite of one colour, and where one came away of late it is pale
  let apart = 0.35 + 0.65 * face.stands; var tone = tone_ * (1.0 + 0.10 * apart * (hit.own.w - 0.5)) * mix(1.0, 0.91 + 0.18 * hit.lesser.w, closeBy) * mix(vec3f(1.0), mix(vec3f(1.05, 1.0, 0.93), vec3f(0.95, 1.0, 1.05), mix(hit.more.x, 1.6 * mid - 0.3, 0.75)), apart);
  tone *= 0.78 + 0.44 * (0.40 * broad + 0.35 * mid + 0.25 * mix(0.5, hand, closeBy)); let fresh = hit.fresh * smoothstep(0.35, 0.9, hit.own.y); tone = mix(tone, tone_ * vec3f(1.34, 1.25, 1.14), 0.55 * fresh);
  // iron bleeds out of the joints
  let rust = smoothstep(0.52, 0.78, 0.6 * mid + 0.4 * cragLump(p, tile, 1u, 0u, 749u)) * (0.35 + 0.65 * hit.open) * (1.0 - 0.6 * fresh); tone = mix(tone, grey * vec3f(1.55, 0.98, 0.52), 0.42 * rust);
  // water runs down it and leaves it dark, in tongues; under an edge it stays clean
  let wall = smoothstep(0.35, 0.80, face.steep); let wind = vec3f(0.05 * (hand - 0.5), 0.05 * (bits - 0.5), 0.0); let fall = vec3f(1.0, 1.0, 0.0625); let ft = vec3i(tile.xy, tile.z >> 4u); let fp = vec3f(p.xy, (f32(tile.z & 15) + p.z) * 0.0625);
  let tongue = 0.5 * cragLump(fp + wind, ft, 0u, 0u, 744u) + 0.32 * cragLump(fp + wind, ft, 0u, 2u, 745u) + 0.18 * mix(0.5, cragLump(fp + wind * 0.5, ft, 0u, 4u, 746u), 1.0 - smoothstep(0.03, 0.10, seen));
  let stain = wall * smoothstep(0.50, 0.66, tongue) * (1.0 - fresh); tone = mix(tone, tone * vec3f(0.42, 0.42, 0.43), 0.80 * stain * (0.6 + 0.4 * hand)); rough -= 0.10 * stain;
  // crusts that live on it: pale ones grown into one another, some black, a few the colour of egg
  // (thick where the rock has long stood in the weather, and in most places next to none)
  let kept = smoothstep(0.50, 0.74, 0.62 * broad + 0.38 * mid) * (1.0 - 0.85 * fresh) * (1.0 - 0.6 * stain) * alive;
  if (kept > 0.0) {
    let wobble = vec3f(hand, bits, cragLump(p, tile, 0u, 6u, 760u)) * 0.05; let share = 0.35 + 0.65 * kept;
    let pale = cragCrust(p + wobble * 1.5, tile, 2u, 764u, 0.30 * share, seen); tone = mix(tone, grey * mix(vec3f(1.52, 1.58, 1.38), vec3f(1.22, 1.30, 1.10), pale.y), 0.58 * smoothstep(0.0, 0.5, kept) * pale.x);
    let pale2 = cragCrust(p + wobble, tile, 4u, 767u, 0.30 * share, seen); tone = mix(tone, grey * vec3f(1.46, 1.50, 1.34), 0.50 * smoothstep(0.0, 0.5, kept) * pale2.x);
    let black = cragCrust(p - wobble * 0.7, tile, 5u, 765u, 0.26 * kept * kept, seen); tone = mix(tone, grey * vec3f(0.40, 0.39, 0.37), 0.60 * black.x);
    let egg = cragCrust(p + wobble.zxy * 0.7, tile, 5u, 766u, 0.09 * kept * smoothstep(0.45, 0.7, hand), seen); tone = mix(tone, grey * vec3f(1.85, 1.38, 0.58), 0.60 * egg.x);
  }
  // the grain of it
  let grainK = 1.0 - smoothstep(0.0035, 0.012, seen);
  if (grainK > 0.0) { let g = cragLump(p, tile, 0u, 7u, 761u); let h = cragLump(p, tile, 0u, 9u, 762u) * (1.0 - smoothstep(0.0012, 0.0035, seen)) + 0.5 * smoothstep(0.0012, 0.0035, seen); tone *= 1.0 + grainK * (0.34 * (g - 0.5) + 0.62 * (h - 0.5)); }
  return CragPaint(tone, rough);
}
`;
