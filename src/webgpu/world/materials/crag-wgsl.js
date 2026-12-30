// Bare rock. What it is made of, faces and hollows and hairline cracks, is a scan of a broken wall, laid level
// where the ground is and upright where it stands; through that run the joints of the country, long ones that
// die out and take up again, some shut, some gaping, one side of them higher than the other. What the eye
// meets is looked for along its line of sight, so an edge hides what is behind it and shades it from the sun.
//
// All of it is a height over the face of the hill and goes by the place alone: neither by how far off the eye is
// nor by the way it looks, and the hill's own height counts for nothing on a slope and little on a wall. So a
// crack stays where it is while one walks, and while the mesh under it grows finer (tools/cragstilltest.js).
// Distance may only take away what has become too small to see.
//
// Laid out on the chart of the scans (terrain-detail-frame.js), counted in whole tiles and the rest.
export const CRAG_WGSL = /* wgsl */`
const CRAG_TILE = 2.4;
// The scan is laid two tiles wide and stands this many metres deep, from its lowest hollow to its highest edge; its middle lies in the face of the hill
const CRAG_DEEP = 0.34; const CRAG_MIDDLE = 0.47;
// how far over the face and under it anything of it comes, in metres
const CRAG_OVER = 0.24; const CRAG_UNDER = 0.42;
// at, tile: the place, by the tile; dx, dy its steps to the next pixels, by the tile too. seen: metres to a pixel;
// filled: how far the hollows are filled up, as they are about the foot of a loose stone
struct CragSpot { at: vec3f, tile: vec3i, dx: vec3f, dy: vec3f, normal: vec3f, eye: vec3f, sun: vec3f, seen: f32, away: f32, filled: f32 }
// tilt is how the rock lies against the hill, sink how far along that the eye sees past this place, in metres, and deep how far below it;
// p, solid the place there, on the face and in the rock; tint the scan's own colour over its mean, open how open a joint is there
struct CragFace { tilt: vec3f, sun: f32, sky: f32, sink: vec3f, deep: f32, p: vec3f, solid: vec3f, tint: vec3f, open: f32, steep: f32, stands: f32 }
struct CragPaint { colour: vec3f, rough: f32 }
fn cragDice(a: vec3i, salt: u32) -> vec4f {
  var v = vec4u(vec3u(a), salt) * 1664525u + 1013904223u; v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z; v ^= v >> vec4u(16u); v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  return vec4f(v >> vec4u(8u)) * (1.0 / 16777216.0);
}
fn cragOf(a: vec3i, salt: u32) -> f32 { let u = vec3u(a); var v = (u.x * 1597334677u) ^ (u.y * 3812015801u) ^ (u.z * 2798796415u) ^ (salt * 2654435769u); v = (v ^ (v >> 15u)) * 2246822519u; v = (v ^ (v >> 13u)) * 3266489917u; return f32((v ^ (v >> 16u)) >> 8u) * (1.0 / 16777216.0); }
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
// ---- one chart of the three: across and up along a wall, or level
fn cragOn(v: vec3f, chart: i32) -> vec2f { return select(select(v.yz, v.xz, chart == 1), v.xy, chart == 2); }
fn cragOnTile(v: vec3i, chart: i32) -> vec2i { return select(select(v.yz, v.xz, chart == 1), v.xy, chart == 2); }
fn cragOff(v: vec2f, chart: i32) -> vec3f { return select(select(vec3f(0.0, v), vec3f(v.x, 0.0, v.y), chart == 1), vec3f(v, 0.0), chart == 2); }
// Four slow fields at once, two tiles to a wave: how far the joints and the scan are drawn aside, and where the
// joints gape. The corners asked for last are kept: most of what is asked lies between the same four.
var<private> gCragSlowAt: vec3i = vec3i(-9); var<private> gCragSlow: array<vec4f, 4>;
fn cragSlow(p: vec2f, tile: vec2i, chart: i32) -> vec4f {
  let w = floor(p); let whole = tile + vec2i(w); let c = whole >> vec2u(1u); let f0 = (vec2f(whole & vec2i(1)) + p - w) * 0.5; let f = f0 * f0 * (3.0 - 2.0 * f0); let me = vec3i(c, chart);
  if (any(me != gCragSlowAt)) { gCragSlowAt = me; let a = c & vec2i(511); let b = (c + 1) & vec2i(511); gCragSlow = array<vec4f, 4>(cragDice(vec3i(a, chart), 701u), cragDice(vec3i(b.x, a.y, chart), 701u), cragDice(vec3i(a.x, b.y, chart), 701u), cragDice(vec3i(b, chart), 701u)); }
  return mix(mix(gCragSlow[0], gCragSlow[1], f.x), mix(gCragSlow[2], gCragSlow[3], f.x), f.y);
}
// The sets of joints: whole numbers across the chart, so that they come round with it, and 2^shift of those from one to the next.
// Each slab of the rock has one joint in it, somewhere in the middle three fifths, and what a joint does ends within the slab.
struct CragSet { way: vec2i, shift: u32, wide: f32, step_: f32 }
const CRAG_WALL = array<CragSet, 3>(CragSet(vec2i(-1, 4), 3u, 0.010, 0.16), CragSet(vec2i(5, 2), 4u, 0.012, 0.14), CragSet(vec2i(-3, 2), 4u, 0.008, 0.10));
const CRAG_SLAB = array<CragSet, 3>(CragSet(vec2i(1, 3), 3u, 0.009, 0.08), CragSet(vec2i(4, -1), 4u, 0.012, 0.10), CragSet(vec2i(2, -3), 4u, 0.008, 0.05));
// what a joint does to the height at e metres from it: x the height, y how open it is
fn cragLip(e: f32, wide: f32, deep: f32, step_: f32, reach: f32, blur: f32) -> vec2f {
  let far = abs(e); let rim = max(wide, blur); let faint = wide / rim; let soft = 0.007 + 0.25 * wide;
  let gap = (1.0 - smoothstep(rim, rim + max(soft, blur), far)) * faint; let round_ = 0.22 * step_ + 0.3 * wide;
  let on = saturate(1.0 - far / reach); return vec2f(0.5 * abs(step_) * sign(step_) * clamp(e / (rim + 0.004), -1.0, 1.0) * on * on - deep * gap - 0.45 * abs(round_) * exp(-far / (abs(round_) + 0.006)), gap);
}
// How broken the rock is (x), some twenty metres to a wave: whole and nearly smooth in one place, all edges in the next.
// By the same field (y) one set of joints or another has the upper hand: all of them at once would be a town seen from the air
var<private> gCragBrokenAt: vec3i = vec3i(-9); var<private> gCragBroken: vec4f;
fn cragBroken(p: vec2f, tile: vec2i, chart: i32) -> vec2f {
  let w = floor(p); let whole = tile + vec2i(w); let c = whole >> vec2u(3u); let f0 = (vec2f(whole & vec2i(7)) + p - w) * 0.125; let f = f0 * f0 * (3.0 - 2.0 * f0); let me = vec3i(c, chart);
  if (any(me != gCragBrokenAt)) { gCragBrokenAt = me; let a = c & vec2i(127); let b = (c + 1) & vec2i(127); gCragBroken = vec4f(cragOf(vec3i(a, chart), 721u), cragOf(vec3i(b.x, a.y, chart), 721u), cragOf(vec3i(a.x, b.y, chart), 721u), cragOf(vec3i(b, chart), 721u)); }
  let m = mix(gCragBroken.xz, gCragBroken.yw, f.x); let k = mix(m.x, m.y, f.y); return vec2f(mix(0.38, 1.0, smoothstep(0.25, 0.70, k)), k);
}
// shut: how little of the sky gets down there; along: the way the joint runs, and how far along it this is; fill: how far broken stone fills it
struct CragHeight { high: f32, open: f32, lean: vec2f, shut: f32, along: vec3f, fill: f32 }
fn cragJoints(p: vec2f, tile: vec2i, chart: i32, slow: vec4f, sort: f32, uv: vec2f, lay: vec3f, seen: f32, level: f32, stands: f32, leans: bool) -> CragHeight {
  var o = CragHeight(0.0, 0.0, vec2f(0.0), 0.0, vec3f(1.0, 0.0, 0.0), 0.0); var steepest = 0.0; if (seen > 1.6) { return o; } let rule = vec3f(smoothstep(0.36, 0.52, sort), 1.0 - smoothstep(0.40, 0.56, sort), 1.0 - smoothstep(0.10, 0.22, abs(sort - 0.42))); var wall = CRAG_WALL; var slab = CRAG_SLAB; let blur = 0.6 * seen; var rag = -9.0;
  for (var i = 0; i < 3; i++) {
    var set_ = wall[i]; if (chart == 2) { set_ = slab[i]; }
    let long = length(vec2f(set_.way)); let unit = CRAG_TILE / long; let v = dot(p, vec2f(set_.way)) + (select(slow.x, slow.y, i == 1) - 0.5) * 0.9 / unit;
    let w = floor(v); let whole = dot(tile, set_.way) + i32(w); let size = 1 << set_.shift; let n = (whole >> set_.shift) & ((1024 >> set_.shift) - 1);
    let own = cragDice(vec3i(n, i, chart), 711u); var e = (f32(whole & (size - 1)) + v - w - f32(size) * (0.2 + 0.6 * own.x)) * unit; let reach = 0.2 * f32(size) * unit; if (abs(e) >= reach) { continue; }
    if (rule[i] <= 0.0) { continue; } let there = rule[i] * smoothstep(0.40, 0.72, 0.55 * own.y + 0.75 * select(select(slow.z, slow.w, i == 1), 1.0 - slow.z, i == 2) - 0.10); if (there <= 0.0) { continue; }
    // (it goes round the edges and hollows it meets, opens in the hollows, and is choked with grit between them)
    let by = 1.0 - smoothstep(0.30, 0.46, abs(e)); if (by > 0.0 && rag < -1.0) { let much = smoothstep(0.0, 1.0, lay.y); rag = -CRAG_MIDDLE; if (much < 1.0) { rag += (1.0 - much) * textureSampleLevel(uNearColor, uNearColorSampler, uv + cragShift(lay.x), NEAR_CRAG, max(level, 3.6)).a; } if (much > 0.0) { rag += much * textureSampleLevel(uNearColor, uNearColorSampler, uv + cragShift(lay.x + 1.0), NEAR_CRAG, max(level, 3.6)).a; } }
    let turn = max(rag, -1.0) * by; e += 0.62 * turn;
    // Along its way it widens, pinches out and is gone for a pace, and here and there what broke off its edges lies in it
    let across = vec2i(-set_.way.y, set_.way.x); let u = dot(p, vec2f(across)); let u0 = floor(u); let cell = dot(tile, across) + i32(u0); var run = 0.5; var fill = 0.0;
    if (by > 0.0) {
      let c = cell >> 2u; let f4 = smoothstep(0.0, 1.0, (f32(cell & 3) + u - u0) * 0.25); let id = n * 4 + i; let far = vec4f(cragOf(vec3i(c & 255, id, chart), 731u), cragOf(vec3i((c + 1) & 255, id, chart), 731u), cragOf(vec3i(c & 255, id, chart), 732u), cragOf(vec3i((c + 1) & 255, id, chart), 732u));
      let hand = mix(cragOf(vec3i(cell & 1023, id, chart), 733u), cragOf(vec3i((cell + 1) & 1023, id, chart), 733u), smoothstep(0.0, 1.0, u - u0)); run = mix(0.5, 0.68 * mix(far.x, far.y, f4) + 0.32 * hand, by); fill = smoothstep(0.50, 0.64, 0.6 * mix(far.z, far.w, f4) + 0.4 * (1.0 - hand));
    }
    let gape = there * there * set_.wide * (0.20 + 1.7 * own.z * own.z * own.z) * 2.1 * smoothstep(0.24, 0.80, run) * mix(1.7, 0.15, smoothstep(-0.18, 0.14, turn)); let fault = (own.w - 0.5) * 2.0 * set_.step_ * there * stands * mix(0.15, 1.35, smoothstep(0.30, 0.72, run)) * mix(1.0, 0.35, smoothstep(-0.02, 0.16, turn)) * (1.0 - 0.85 * fill);
    let deep = min(0.22, 7.0 * gape) * (0.4 + 0.6 * stands) * mix(1.0, 0.25, smoothstep(-0.06, 0.12, turn)) * mix(1.0, 0.30, fill);
    let at = cragLip(e, gape, deep, fault, reach, blur); o.high += at.x; o.open = max(o.open, at.y * saturate(gape * 60.0));
    if (leans) {
      let d = max(0.004, 0.5 * seen); let g = (cragLip(e + d, gape, deep, fault, reach, blur).x - cragLip(e - d, gape, deep, fault, reach, blur).x) / (2.0 * d); o.lean += g * vec2f(set_.way) / long;
      let down = deep * sqrt(at.y) / (0.010 + 1.15 * gape); o.shut = max(o.shut, (1.0 - 1.0 / (1.0 + down * down)) * (1.0 - smoothstep(0.012, 0.040, seen))); o.fill = max(o.fill, fill * at.y);
      if (abs(g) > steepest) { steepest = abs(g); o.along = vec3f(vec2f(across) / long, (f32(cell & 7) + u - u0) * 0.125); }
    }
  }
  return o;
}
// Which patch of the scan lies here: two of them cross-faded along a slow field, so that no two walls are alike
fn cragPatch(slow: vec4f) -> vec3f { let d = (slow.x + slow.w) * 3.2; let at = floor(d); return vec3f(at, smoothstep(0.34, 0.66, d - at), 0.0); }
fn cragShift(n: f32) -> vec2f { return fract(n * vec2f(0.6180, 0.7549) + vec2f(0.13, 0.41)); }
fn cragScan(p: vec2f, tile: vec2i) -> vec2f { return (vec2f(tile & vec2i(1)) + p) * 0.5; }
fn cragHigh(p: vec2f, tile: vec2i, chart: i32, seen: f32, level: f32, stands: f32) -> CragHeight {
  let slow = cragSlow(p, tile, chart); let lay = cragPatch(slow); let uv = cragScan(p, tile); var h = 0.0;
  if (lay.y < 1.0) { h += (1.0 - lay.y) * textureSampleLevel(uNearColor, uNearColorSampler, uv + cragShift(lay.x), NEAR_CRAG, level).a; }
  if (lay.y > 0.0) { h += lay.y * textureSampleLevel(uNearColor, uNearColorSampler, uv + cragShift(lay.x + 1.0), NEAR_CRAG, level).a; }
  let rock = (h - CRAG_MIDDLE) * CRAG_DEEP; let whole = cragBroken(p, tile, chart); var o = cragJoints(p, tile, chart, slow, whole.y, uv, lay, seen, level, stands, false); o.high += rock * mix(0.45, 1.0, stands) * whole.x; return o;
}
fn cragWeights(n: vec3f) -> vec3f { var w = n * n; w = w * w * w * vec3f(1.0, 1.0, 0.8); w /= w.x + w.y + w.z; w = max(w - 0.2, vec3f(0.0)); return w / (w.x + w.y + w.z); }
// how high the rock stands over the face of the hill at a place on it, and how open a joint is there
fn cragOver(at: vec3f, tile: vec3i, w: vec3f, seen: f32, level: f32, stands: f32) -> vec2f {
  var o = vec2f(0.0); for (var c = 0; c < 3; c++) { if (w[c] > 0.0) { let h = cragHigh(cragOn(at, c), cragOnTile(tile, c), c, seen, level, stands); o += w[c] * vec2f(h.high, h.open); } } return o;
}
fn cragMet(spot: CragSpot) -> CragFace {
  var out: CragFace; let n = spot.normal; let tile = spot.tile; let q = 1.0 / CRAG_TILE; let seen = spot.seen; let w = cragWeights(n); let stands = smoothstep(0.12, 0.45, 1.0 - n.z);
  let level = max(1.4, log2(max(seen, 1e-4) * (1024.0 / (2.0 * CRAG_TILE))));   // (finer than that the picture of its heights is only noise)
  // ---- where the eye comes to the rock: s metres below the face of the hill, from a little over it
  let lean = max(dot(spot.eye, n), 0.02); let way = (n - spot.eye / max(lean, 0.13)) * q; let near = (1.0 - smoothstep(0.028, 0.075, seen)) * (1.0 - spot.filled); var deep = 0.0;
  var lit = 1.0;
  if (near > 0.0) {
    // First down to the rock in even steps, then closer in on it, and from there up toward the sun. All in one loop: the height of
    // the rock is long, and every place in the program that asks for it adds seconds to the time the program takes to make.
    let steps = i32(mix(18.0, 7.0, smoothstep(0.1, 0.6, lean))); let stride = (CRAG_OVER + CRAG_UNDER) / f32(steps); let up = dot(spot.sun, n); let go = (spot.sun / max(up, 0.10) - n) * q;
    var a = -CRAG_OVER; var b = a; var ga = 0.2; var gb = 0.0; var stage = 0; var turn = 0;
    for (var i = 0; i < 28; i++) {
      var s = a + stride; var asked = vec3f(0.0); var r = 0.0;
      if (stage == 1) { s = mix(a, b, clamp(ga / max(ga + gb, 1e-5), 0.12, 0.88)); }
      if (stage < 2) { asked = spot.at + way * (s * near); } else { r = CRAG_OVER * f32(turn * turn) / 25.0; asked = spot.at + way * deep + go * r; }
      let h = cragOver(asked, tile, w, seen, level, stands).x; turn++;
      if (stage == 0) {
        b = s; if (s + h >= 0.0) { gb = s + h; stage = 1; turn = 0; } else { a = s; ga = -(s + h); if (turn == steps) { stage = 1; turn = 0; } }
      } else if (stage == 1) {
        if (s + h >= 0.0) { b = s; gb = s + h; } else { a = s; ga = -(s + h); }
        if (turn == 5) { deep = mix(a, b, clamp(ga / max(ga + gb, 1e-5), 0.0, 1.0)) * near; stage = 2; turn = 1; if (up <= 0.02) { break; } }
      } else {
        lit = min(lit, 1.0 - near * smoothstep(0.004 + 0.3 * seen, 0.030 + 0.5 * seen + 0.05 * r, h + deep - r)); if (turn > 5) { break; }
      }
    }
  }
  let p = spot.at + way * deep; out.p = p; out.sink = way * deep * CRAG_TILE; out.deep = deep; out.steep = 1.0 - n.z; out.stands = stands;
  // ---- how it lies there, and what colour it is
  var sky = 0.0; var shut = 0.0; var tint = vec3f(0.0); var high = 0.0; let fine = 1.0 - smoothstep(0.004, 0.014, seen); let grit = 1.0 - smoothstep(0.0014, 0.005, seen);
  for (var c = 0; c < 3; c++) {
    if (w[c] <= 0.0) { continue; } let at = cragOn(p, c); let t = cragOnTile(tile, c); let slow = cragSlow(at, t, c); let lay = cragPatch(slow); let uv = cragScan(at, t);
    let whole = cragBroken(at, t, c); let much = mix(0.45, 1.0, stands) * whole.x; let j = cragJoints(at, t, c, slow, whole.y, uv, lay, seen, level, stands, true);
    let dx = cragOn(spot.dx, c) * 0.5; let dy = cragOn(spot.dy, c) * 0.5;
    var d = vec4f(0.0); var k = vec4f(0.0);
    if (lay.y < 1.0) { let u = uv + cragShift(lay.x); d += (1.0 - lay.y) * textureSampleGrad(uNearDetail, uNearDetailSampler, u, NEAR_CRAG, dx, dy); k += (1.0 - lay.y) * textureSampleGrad(uNearColor, uNearColorSampler, u, NEAR_CRAG, dx, dy); }
    if (lay.y > 0.0) { let u = uv + cragShift(lay.x + 1.0); d += lay.y * textureSampleGrad(uNearDetail, uNearDetailSampler, u, NEAR_CRAG, dx, dy); k += lay.y * textureSampleGrad(uNearColor, uNearColorSampler, u, NEAR_CRAG, dx, dy); }
    let rock = (k.a - CRAG_MIDDLE) * CRAG_DEEP;
    // Down the wall of a joint the pictures would be drawn out into stripes: there they are hung along it, by how deep it is. What fills it is the same rock, broken small
    let walled = smoothstep(0.35, 1.0, length(j.lean)) * step(0.01, j.open + j.shut); let other = max(walled, j.fill);
    if (other > 0.0) { let hung = walled > 0.5; let u = select(uv * 4.0 + 0.37, vec2f(j.along.z, deep * 0.5 * q) * 3.0, hung); let lod = max(0.0, log2(max(seen, 1e-4) * (512.0 / CRAG_TILE)) + select(2.0, 1.6, hung)); d = mix(d, textureSampleLevel(uNearDetail, uNearDetailSampler, u, NEAR_CRAG, lod), other); k = mix(k, textureSampleLevel(uNearColor, uNearColorSampler, u, NEAR_CRAG, lod), other); }
    let bump = d.xy * 2.0 - 1.0; let bumps = vec2f(bump.x, -bump.y) / sqrt(max(1.0 - dot(bump, bump), 0.12)) * (0.10 + 1.10 * much);
    var slant = mix(bumps, j.along.xy * (1.8 * bumps.x), walled) - j.lean * (1.0 + 0.8 * clamp(bumps.y, -1.0, 1.0) * walled);
    if (fine > 0.0) { let turned = vec2f(2.0 * at.x - at.y, at.x + 2.0 * at.y); let tdx = cragOn(spot.dx, c); let tdy = cragOn(spot.dy, c); let r = textureSampleGrad(uNearDetail, uNearDetailSampler, turned, NEAR_ROCK, vec2f(2.0 * tdx.x - tdx.y, tdx.x + 2.0 * tdx.y), vec2f(2.0 * tdy.x - tdy.y, tdy.x + 2.0 * tdy.y)); let b = r.xy * 2.0 - 1.0;
      let s = vec2f(b.x, -b.y); slant += fine * (1.0 - walled) * 0.55 * (vec2f(2.0 * s.x + s.y, 2.0 * s.y - s.x) / 2.236); sky += w[c] * fine * (1.0 - walled) * 0.5 * (r.a - 0.85); }
    out.tilt += w[c] * cragOff(slant, c); sky += w[c] * mix(1.0, d.a, 0.35 + 0.65 * much) * (1.0 - max(0.8 * j.open, 0.94 * j.shut)); tint += w[c] * k.rgb; high += w[c] * (rock * much + j.high); out.open += w[c] * j.open; shut += w[c] * max(j.shut, 0.75 * j.fill);
  }
  out.tilt -= n * dot(out.tilt, n); out.tilt *= min(1.0, 2.0 / max(length(out.tilt), 1e-3)); out.solid = p + n * (high * q); out.tint = tint;
  // ---- how much sun and sky come to it
  out.sky = saturate(sky) * (1.0 - 0.30 * smoothstep(0.0, 0.16, -high)); out.sun = lit * (1.0 - smoothstep(0.10, 0.60, shut));
  return out;
}
// What has settled in an open joint: metres of it here, running out thin at either end, and in most of them none
fn cragHeld(face: CragFace, tile: vec3i) -> f32 {
  if (face.open <= 0.0) { return 0.0; }
  let run = 0.70 * cragLump(face.p, tile, 1u, 0u, 771u) + 0.30 * cragLump(face.p, tile, 0u, 0u, 772u);
  return face.open * smoothstep(0.50, 0.78, run);
}
// a crust: some cells have one, round and ragged, thicker at its rim
fn cragCrust(p: vec3f, tile: vec3i, fine: u32, salt: u32, share: f32, seen: f32) -> vec2f {
  let k = f32(1u << fine); let v = p * k; let w = floor(v); let f = v - w; let whole = tile * i32(1u << fine) + vec3i(w); let round_ = vec3i(i32(1024u << fine) - 1); var o = vec2f(0.0); let c = select(vec3i(0), vec3i(-1), f < vec3f(0.5)); let soft = max(0.06, 2.0 * seen * k / CRAG_TILE);
  for (var i = 0; i < 8; i++) { let at = c + vec3i(i & 1, (i >> 1u) & 1, i >> 2u); let h = cragDice((whole + at) & round_, salt); if (h.w >= share) { continue; } let r = length(f - vec3f(at) - 0.5 - (h.xyz - 0.5) * 0.7) / (0.22 + 0.42 * h.w / share); let on = 1.0 - smoothstep(1.0 - soft, 1.0 + soft, r); if (on > o.x) { o = vec2f(on, smoothstep(0.9, 0.4, r)); } }
  return o;
}
// What it is, and what has settled on it. tone is the colour of the country's rock; alive is 0 up in the frost,
// where rock is grey, next to nothing lives on it, and iron and the scan's own colours would show for green in blue shade.
fn cragPaint(face: CragFace, tone_: vec3f, tile: vec3i, seen: f32, alive: f32) -> CragPaint {
  let p = face.solid; let closeBy = 1.0 - smoothstep(0.07, 0.24, seen); var rough = 0.90; let grey = dot(tone_, vec3f(0.30, 0.60, 0.10));
  let broad = cragLump(p, tile, 2u, 0u, 741u); let mid = cragLump(p, tile, 0u, 1u, 742u); let hand = cragLump(p, tile, 0u, 4u, 743u); let bits = mix(0.5, cragLump(p, tile, 0u, 5u, 748u), closeBy);
  // the scan's own light and dark, and a little of its colour
  let own = face.tint / max(U_CRAG_MEAN, vec3f(0.01)); let shade = dot(own, vec3f(0.30, 0.60, 0.10)); let warm = mix(0.30, 1.0, alive); var tone = tone_ * mix(vec3f(shade), own, 0.45 * warm);
  tone *= mix(vec3f(1.05, 1.0, 0.93), vec3f(0.95, 1.0, 1.05), mid) * (0.80 + 0.40 * (0.45 * broad + 0.35 * mid + 0.20 * mix(0.5, hand, closeBy)));
  // iron bleeds out of the joints
  let rust = smoothstep(0.52, 0.78, 0.6 * mid + 0.4 * cragLump(p, tile, 1u, 0u, 749u)) * (0.35 + 2.0 * face.open * (1.0 - face.open)); tone = mix(tone, grey * shade * vec3f(1.55, 0.98, 0.52), 0.36 * warm * rust);
  // water runs down it and leaves it dark, in tongues
  let wall = smoothstep(0.35, 0.80, face.steep); let wind = vec3f(0.05 * (hand - 0.5), 0.05 * (bits - 0.5), 0.0); let fall = vec3f(1.0, 1.0, 0.0625); let ft = vec3i(tile.xy, tile.z >> 4u); let fp = vec3f(p.xy, (f32(tile.z & 15) + p.z) * 0.0625);
  let tongue = 0.5 * cragLump(fp + wind, ft, 0u, 0u, 744u) + 0.32 * cragLump(fp + wind, ft, 0u, 2u, 745u) + 0.18 * mix(0.5, cragLump(fp + wind * 0.5, ft, 0u, 4u, 746u), 1.0 - smoothstep(0.03, 0.10, seen));
  let stain = wall * smoothstep(0.50, 0.66, tongue); tone = mix(tone, tone * vec3f(0.42, 0.42, 0.43), 0.80 * stain * (0.6 + 0.4 * hand)); rough -= 0.10 * stain;
  // what is blown into a joint is dark
  tone *= 1.0 - 0.45 * face.open;
  // crusts that live on it: pale ones grown into one another, some black, a few the colour of egg
  // (thick where the rock has long stood in the weather, and in most places next to none)
  let kept = smoothstep(0.50, 0.74, 0.62 * broad + 0.38 * mid) * (1.0 - 0.6 * stain) * (1.0 - face.open) * warm;
  if (kept > 0.0) {
    let wobble = vec3f(hand, bits, cragLump(p, tile, 0u, 6u, 760u)) * 0.05; let share = 0.35 + 0.65 * kept;
    let pale = cragCrust(p + wobble * 1.5, tile, 2u, 764u, 0.30 * share, seen); tone = mix(tone, grey * mix(vec3f(1.52, 1.58, 1.38), vec3f(1.22, 1.30, 1.10), pale.y), 0.30 * smoothstep(0.0, 0.5, kept) * pale.x);
    let pale2 = cragCrust(p + wobble, tile, 4u, 767u, 0.30 * share, seen); tone = mix(tone, grey * vec3f(1.46, 1.50, 1.34), 0.30 * smoothstep(0.0, 0.5, kept) * pale2.x);
    let black = cragCrust(p - wobble * 0.7, tile, 5u, 765u, 0.26 * kept * kept, seen); tone = mix(tone, grey * vec3f(0.40, 0.39, 0.37), 0.42 * black.x);
    let egg = cragCrust(p + wobble.zxy * 0.7, tile, 5u, 766u, 0.09 * kept * smoothstep(0.45, 0.7, hand), seen); tone = mix(tone, grey * vec3f(1.85, 1.38, 0.58), 0.38 * egg.x);
  }
  // the grain of it
  let grainK = 1.0 - smoothstep(0.0035, 0.012, seen);
  if (grainK > 0.0) { let g = cragLump(p, tile, 0u, 7u, 761u); let h = cragLump(p, tile, 0u, 9u, 762u) * (1.0 - smoothstep(0.0012, 0.0035, seen)) + 0.5 * smoothstep(0.0012, 0.0035, seen); tone *= 1.0 + grainK * (0.26 * (g - 0.5) + 0.46 * (h - 0.5)); }
  return CragPaint(tone, rough);
}
`.replaceAll('U_CRAG_MEAN', 'U.uNearMean[NEAR_CRAG]');
