// What boots, pads and wheels leave in snow (the marks are those of track-wgsl.js).
//
// Thin or packed snow keeps the sole: its lugs stand in it a few millimetres deep, and
// the ground about it only rounds down into it. Where one sinks over the ankle it is a
// hole with broken walls, steep in one place and slid down in another, trodden hard at
// the bottom, and lumps of what came out lie before it. Two that meet run into one
// another, for the wall between them has gone.
//
// Nothing here is dark by itself. Snow throws back nine tenths of what falls on it, and
// whatever has come into a hole goes from wall to wall until it is out again: that much
// is worked out from how deep and how wide it is, and the little blue with it.
//
// Whatever is uneven is asked of the chart (sand-wgsl.js) and never of the number of a
// mark or of the way to the eye, or old prints would change with every step.
import { SAND_TILE } from './sand-wgsl.js';

export const SNOW_PRINTS_WGSL = /* wgsl */`
struct SnowMark {
  slope: vec2f, sun: f32, sky: f32,
  left: f32,                   // how much there is yet of what the snow was before
  shift: vec2f,                // how far along the chart the look meets it
  glow: f32,                   // of the sun on level ground, what comes from wall to wall
  deep: f32,                   // 0 on top, 1 a span down
}
// where the chart begins, so that a place on it is the same from wherever one looks
struct SnowChart { at: vec2f, tile: vec2f, foot: f32 }
struct SnowTread { high: f32, left: f32, near: f32, floor_: f32, lug: f32, packed: f32 }     // (packed: how hard and smooth what ran flat over it has left the bottom)
fn snowWob(c: SnowChart, p: vec2f, m: vec2i, k: u32, salt: u32) -> f32 { return sandWaves(sandCell(c.at + p / SAND_TILE, c.tile, m, k), salt).z; }
// lugs round the edge of a sole, and bars across the middle of it: 0 where they pressed, 1 between them
fn snowSole(u: f32, v: f32, inside: f32, soft: f32) -> f32 {
  let side = smoothstep(0.019, 0.016, inside); let bar = abs(fract((u + 0.42 * abs(v)) / 0.0225) - 0.5); let block = abs(fract(u / 0.0275 + 0.25) - 0.5);
  let across = smoothstep(0.30 - soft, 0.30 + soft, bar); let round_ = smoothstep(0.34 - soft, 0.34 + soft, block);
  let ring = smoothstep(0.0026, 0.0010, abs(inside - 0.0175)); return max(mix(across, round_, side), ring) * smoothstep(0.0, 0.004, inside);
}
// fine: with the lugs and lumps, for how it is lit; without them it is enough to find where the look comes to it
fn snowTread(c: SnowChart, p: vec2f, fine: bool) -> SnowTread {
  var down = 0.0; var left = 1.0; var near = 0.0; var flat_ = 0.0; var stands = 0.0; var packed = 0.0; var beside = 9.0; let who = trackList(p); if (who.x == 0u) { return SnowTread(0.0, 1.0, 0.0, 0.0, 0.0, 0.0); } let a = snowWob(c, p, vec2i(5, 3), 2u, 701u); let b = snowWob(c, p, vec2i(4, -7), 3u, 702u); let wide = snowWob(c, p, vec2i(3, 1), 1u, 703u);
  for (var i = 0u; i < 8u; i++) {
    let k = (who[i >> 2u] >> (8u * (i & 3u))) & 255u; if (k == 0u) { break; }
    let at = U.uTrackAt[k - 1u]; let kind = U.uTrackKind[(k - 1u) >> 2u][(k - 1u) & 3u]; let d = p - at.xy; var edge = 9.0; var deep = at.z; var floor_ = 1.0; var thrown = 0.4; var lug = 0.0; var tall = 0.0; var laid = 1.0; var loose = 1.0; var hard = 0.0;
    if (kind > 3.9) {
      let rut = trackRut(at, kind, d, 0.05 + 0.07 * a + 0.03 * b); let v = rut.y; deep = rut.z; if (deep <= 0.0) { continue; }
      let sunk = smoothstep(0.045, 0.09, deep); let half = trackHalf(kind, at, d); edge = abs(v) - half - sunk * (0.030 * a + 0.016 * b); thrown = 0.45;
      // (what slid over it, and did not roll, combed it along its way and left no ruled edge)
      // and crumbs along both sides of where it slid
      if (trackSmooth(kind)) { let slid = smoothstep(0.09, 0.30, half); hard = 1.0 - 0.75 * slid; laid = rut.w; loose = 1.0 + 2.2 * slid; thrown = 0.45 + 2.6 * slid; edge -= min(half, 0.34) * (0.13 * wide + 0.07 * a + 0.07 * b); floor_ = 1.0 - smoothstep(0.05, 0.25, half) * (0.16 + 0.20 * sin(37.0 * v + 2.4 * a) * sin(83.0 * v + 3.0 * b)); }
      // (slanting blocks in two rows and a rib between them. What came down off the walls has filled some of it)
      if (fine && !trackSmooth(kind)) {
        let row = abs(fract((rut.x - 0.55 * abs(v) + 0.055 * step(0.0, v)) / 0.118) - 0.5); let soft = max(0.05, c.foot / 0.08);
        let gap = (1.0 - smoothstep(0.17 - soft, 0.17 + soft, row)) + (1.0 - smoothstep(0.006, 0.012 + c.foot, abs(abs(v) - 0.055))); lug = min(gap, 1.0) * smoothstep(0.30, -0.10, wide + 0.4 * a) * (1.0 - smoothstep(0.012, 0.05, c.foot)); tall = min(0.014, 0.30 * deep);
      }
    } else if (kind > 1.5) { edge = length(d) - at.w - 0.02 * a; }
    else {
      if (dot(d, d) > 0.16) { continue; }
      deep = length(at.zw); let e = at.zw / max(deep, 1e-5); let u = dot(d, e); let v = dot(d, vec2f(-e.y, e.x)) * sign(kind); let sunk = smoothstep(0.045, 0.10, deep);
      let ball = (length(vec2f((u - 0.052) / 0.100, (v - 0.004) / 0.051)) - 1.0) * 0.048; let heel = (length(vec2f((u + 0.094) / 0.060, (v + 0.002) / 0.040)) - 1.0) * 0.038;
      let join = max(0.060 - abs(ball - heel), 0.0) / 0.060; let sole = min(ball, heel) - join * join * 0.015; edge = sole; thrown = 0.30 + 0.70 * smoothstep(-0.02, 0.14, u);
      if (sunk > 0.0) {
        // the leg moved in it, and the toes were dragged out over the edge before them
        let hole = min(length(vec2f(max(abs(u - 0.012) - 0.092, 0.0), v * 1.04)) - 0.071, length(vec2f(u - 0.150, v * (1.0 + 0.8 * wide))) - 0.052); edge = mix(sole, hole - 0.036 * a - 0.007 * b, sunk);
        floor_ = 1.0 - sunk * (0.74 * smoothstep(0.085, 0.215, u + 0.05 * a) + 0.10 * (0.5 + a) + 0.16 * smoothstep(-0.06, -0.15, u + 0.05 * b));
      }
      // it came down on the heel and went off the toes
      floor_ *= 0.93 + 0.12 * smoothstep(0.02, 0.12, abs(u + 0.02)) * (1.0 - 0.6 * sunk);
      if (fine) {
        let shown = (1.0 - smoothstep(0.0035, 0.010, c.foot)) * smoothstep(-0.10, 0.16, 0.34 - 0.36 * sunk + wide + 0.5 * b) * (1.0 - sunk * smoothstep(0.03, 0.08, u)) * mix(1.0, smoothstep(0.004, 0.016, -sole), sunk);
        lug = shown * snowSole(u, v, -sole, max(0.07, c.foot / 0.020)); tall = min(0.0065, 0.42 * deep) * (1.0 - 0.5 * sunk);
      }
    }
    if (edge > 0.115) { continue; }
    // how far in the wall takes to come down, and how far out the snow has given way: never the same twice
    let sunk = smoothstep(0.035, 0.11, deep); let give = saturate(0.38 + 1.1 * wide + 1.5 * a);
    // (what was left standing between two of them has fallen in)
    let own_ = edge; var part_ = 1.0; if (kind < 3.9 && sunk > 0.0) { let h = max(0.13 - abs(edge - beside), 0.0) / 0.13; edge = mix(edge, min(edge, beside) - h * h * 0.0325, sunk); part_ = 1.0 - smoothstep(0.055, 0.105, own_); beside = min(beside, own_); } let wall = mix(0.0045 + 0.015 * give * give, mix(0.020, 0.088, give * give), sunk) * loose + 1.2 * c.foot; let t = saturate((0.30 * wall - edge) / (1.30 * wall)); let come = t * t * (3.0 - 2.0 * t) * part_;
    let brow = saturate(1.0 - (edge - 0.30 * wall) / (0.003 + 0.017 * give + 0.050 * give * sunk)); let bowed = brow * brow * min(0.10 * deep, 0.012) * (0.15 + 0.85 * give) * part_ * step(1e-4, 1.0 - come);
    let level = smoothstep(0.80, 1.0, come) * mix(1.0, smoothstep(0.018, 0.045, -own_), sunk); lug *= level; let own = max(deep * floor_ - lug * tall, 0.0) * come + bowed * (1.0 - come); let k_ = min(0.075, 2.4 * min(own, down)); let m = max(k_ - abs(own - down), 0.0) / max(k_, 1e-5);
    // (a later step has the say about what the bottom looks like)
    down = mix(max(own, down) + 0.25 * m * m * k_, max(down, own - 0.012), (1.0 - left) * (1.0 - left));
    near = max(near, thrown * mix(0.30, 1.0, sunk) * exp(-max(edge, 0.0) / 0.045) * (1.0 - smoothstep(0.08, 0.112, own_)) * saturate(deep / 0.07)); flat_ = max(flat_, level); stands = max(stands, lug * left); packed = max(packed, hard * level * left * laid); left *= 1.0 - saturate(deep / 0.004) * part_ * laid * smoothstep(1.35, -0.10, edge / max(0.45 * wall, 0.004));
  }
  return SnowTread(-down, left, near * smoothstep(-0.05, 0.30, wide + 0.7 * a), flat_, stands, packed);
}
// Lumps of it, each within a cell of its own: how high they stand there
fn snowLumps(c: SnowChart, p: vec2f, much: f32) -> f32 {
  var high = 0.0;
  for (var i = 0; i < 3; i++) {
    let k = array<u32, 3>(2u, 3u, 4u)[i]; let m = array<vec2i, 3>(vec2i(7, 4), vec2i(5, -6), vec2i(8, 3))[i]; let size = SAND_TILE / (length(vec2f(m)) * f32(1u << k)); let show = 1.0 - smoothstep(0.16, 0.42, c.foot / size); if (show <= 0.0) { break; }
    let cell = sandCell(c.at + p / SAND_TILE, c.tile, m, k); let h = sandChance(cell.id, 710u + u32(i)); let on = smoothstep(0.0, 0.22, much * array<f32, 3>(0.50, 0.44, 0.34)[i] - h.x); if (on <= 0.0) { continue; }
    let r = (0.20 + 0.24 * h.w) * on; let d = cell.f - 0.5 - (h.yz - 0.5) * (0.98 - 2.0 * r); let turn = h.x * 40.0; let q = vec2f(d.x * cos(turn) - d.y * sin(turn), d.x * sin(turn) + d.y * cos(turn)) * vec2f(1.0, 1.25 + 0.5 * h.y);
    // (broken, and not rolled: flat faces with a blunt edge)
    let l = max(max(abs(q.x) + 0.45 * abs(q.y), abs(q.y) * 1.10 - 0.25 * q.x), abs(q.x + 0.8 * q.y)) / r; if (l < 1.0) { let top = (1.0 - l) * 2.2 + (h.w - 0.5) * q.x / r * 0.9; high = max(high, size * r * (0.50 + 0.55 * h.z) * min(smoothstep(0.0, 0.55, 1.0 - l) + 0.35 * (h.y - 0.5) * q.y / r, top) * show); }
  }
  return high;
}
fn snowFine(c: SnowChart, p: vec2f) -> SnowTread { var t = snowTread(c, p, true); let much = max(t.near, 0.34 * t.floor_ * smoothstep(0.05, 0.11, -t.high)) * (1.0 - 0.85 * t.packed); if (much > 0.02) { t.high += snowLumps(c, p, much); } return t; }
// at, tile: the place on the chart, as the snow has it; p: the same in metres from under the eye
fn snowTrod(at: vec2f, tile: vec2f, p: vec2f, eye: vec3f, sun: vec3f, foot: f32, away: f32) -> SnowMark {
  var out = SnowMark(vec2f(0.0), 1.0, 1.0, 1.0, vec2f(0.0), 0.0, 0.0); let who = trackList(p); if (who.x == 0u || foot > 0.14) { return out; }
  let c = SnowChart(at - p / SAND_TILE, tile, foot); let most = trackDeepest(who) * 1.10 + 0.012; let near = 1.0 - smoothstep(16.0, 26.0, away); var q = p;
  // ---- down along the look: in steps no longer aside than a wall is wide, and then halved
  if (near > 0.0) {
    let lean = eye.xy / max(eye.z, 0.10) * near; let steps = i32(clamp(ceil(most * max(length(lean), 1.2) / 0.013), 6.0, 24.0)); var y = 0.0; var over = -snowTread(c, p, false).high; var z = 0.0;
    if (over > 1e-5) {
      z = -most;
      for (var i = 1; i <= steps; i++) {
        let next = -most * f32(i) / f32(steps); let gap = next - snowTread(c, p + lean * next, false).high; if (gap > 0.0) { y = next; over = gap; continue; }
        var low = next; var under = gap; for (var k = 0; k < 4; k++) { let m = select(0.5 * (y + low), mix(y, low, clamp(over / max(over - under, 1e-6), 0.12, 0.88)), (k & 1) == 0); let g = m - snowTread(c, p + lean * m, false).high; if (g > 0.0) { y = m; over = g; } else { low = m; under = g; } }
        z = mix(y, low, over / max(over - under, 1e-6)); break;
      }
      q = p + lean * z;
    }
    out.shift = q - p;
  }
  // ---- how it lies there
  let shown = 1.0 - smoothstep(0.035, 0.14, foot); let here = snowFine(c, q);
  // (most of what a cell of the table covers is snow that nothing has touched)
  if (here.high > -1e-5 && here.high < 1e-5 && here.left > 0.999 && here.near < 0.02) { out.shift = vec2f(0.0); return out; }
  let eps = max(0.6 * foot, 0.0013); let x = vec2f(eps, 0.0); let yy = vec2f(0.0, eps); var g = (vec2f(snowFine(c, q + x).high, snowFine(c, q + yy).high) - here.high) / eps;
  g *= min(1.0, 3.2 / max(length(g), 1e-4)); let depth = max(-here.high, 0.0); let walls = smoothstep(0.35, 1.3, length(g)) * smoothstep(0.012, 0.05, depth);
  // what broke is grainy, on its walls as on its floor: the grain runs down a wall and not along it
  var n = normalize(vec3f(-g, 1.0)); let broken = max(1.0 - here.left, 0.8 * here.near) * mix(0.35, 1.0, smoothstep(0.03, 0.10, depth + 0.1 * here.near)) * (1.0 - 0.86 * here.packed);
  if (broken > 0.02 && foot < 0.02) {
    // (unrolled the way the wall leans: of two ways the nearer, or it would be drawn out into threads)
    let lean = select(vec2f(0.83, -0.56), vec2f(0.56, 0.83), length(g) > 0.35 && abs(dot(g, vec2f(0.56, 0.83))) > abs(dot(g, vec2f(0.83, -0.56)))); let s = c.at + (q + lean * here.high) / SAND_TILE; let r0 = sandWaves(sandCell(s, c.tile, vec2i(7, 4), 3u), 721u); let r1 = sandWaves(sandCell(s, c.tile, vec2i(5, 8), 4u), 722u); let r2 = sandWaves(sandCell(s, c.tile, vec2i(9, 4), 5u), 723u);
    var r = sandTurned(r0.xy, vec2i(7, 4), 3u) * (0.0120 * sandShows(0.037, foot)) + sandTurned(r1.xy, vec2i(5, 8), 4u) * (0.0046 * sandShows(0.016, foot)) + sandTurned(r2.xy, vec2i(9, 4), 5u) * (0.0016 * sandShows(0.0076, foot));
    let r3 = vec3f(r, dot(r, lean) * walls); n = normalize(n - (r3 - n * dot(r3, n)) * broken);
  }
  out.slope = -n.xy / max(n.z, 0.16) * shown; out.left = mix(1.0, here.left, shown); out.deep = smoothstep(0.0, 0.16, depth) * shown;
  // ---- how much comes to it. (as in a well as wide as this one: what the walls hide of the sky they give back, but for a tenth at each turn)
  let r = select(0.085, 0.20, depth > 0.0 && trackWide(who)); let seen = r * r / (r * r + depth * depth); let whole = seen / (1.0 - 0.82 * (1.0 - seen)); out.sky = mix(1.0, whole * (1.0 - 0.16 * walls) * (1.0 - 0.13 * here.floor_ * (1.0 - here.lug)), shown);
  let run = max(length(sun.xy), 0.02); let steep = sun.z / run; let way = sun.xy / run;
  if (sun.z > 0.0) {
    let end = min((0.010 - here.high) / max(steep, 0.05), 0.44); if (steep < 7.0) { var shade = 0.0; for (var i = 1; i <= 7; i++) { let t = end * f32(i) / 7.0 * mix(0.55, 1.0, f32(i) / 7.0); shade = max(shade, (snowTread(c, q + way * t, false).high - here.high - steep * t) / (0.0035 + 0.085 * t + 0.4 * foot)); }
      // (a lump is small, and its shade falls close by)
      if (here.near > 0.05 && foot < 0.012 && steep < 2.0) { for (var i = 1; i <= 3; i++) { let t = 0.011 * f32(i * i) * mix(1.0, 0.45, min(steep, 1.0)); shade = max(shade, (snowFine(c, q + way * t).high - here.high - steep * t) / (0.004 + 0.10 * t)); } }
      shade = saturate(shade); out.sun = 1.0 - shade * shade * (3.0 - 2.0 * shade) * shown; }
    let part = r / (r + 2.0 * depth); let from_ = normalize(vec3f(-way, 0.45)); out.glow = shown * (0.42 + 0.95 * saturate(dot(n, from_))) * sun.z * 0.46 * (1.0 - part) * part / (1.0 - 0.90 * (1.0 - part)) * mix(1.0, 0.35, out.sun);
    // it also comes some way through the snow itself, so that no shade in it ends in a line
  }
  return out;
}
// what has gone from wall to wall in it has lost a little of its red each time
fn snowDeepTone(deep: f32) -> vec3f { return mix(vec3f(1.0), vec3f(0.850, 0.940, 1.0), deep); }
fn trackWide(who: vec2u) -> bool { let k = who.x & 255u; if (k == 0u) { return false; } return U.uTrackKind[(k - 1u) >> 2u][(k - 1u) & 3u] > 1.5; }
`;
