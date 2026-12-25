// Sand, made here and not photographed: one height for every place of it, and
// from that and from how wet it is follow its slope, what hides behind what, who
// stands in whose light, its colour and its gloss. No picture is read, so nothing
// comes round again and there is no edge where one copy meets the next.
//
// It is laid out on the chart of the scans (terrain-detail-frame.js), counted in
// tiles of 2.4 m: the whole ones and the part of one apart from each other, since
// a grain is too small for a number that also holds the way to the next hill.
// Every lattice below is turned and scaled by whole numbers of that chart, and so
// closes where its count begins again after 1024 tiles.
//
// What a pixel is too wide to show goes over into how rough the ground is, how much
// of it lies in its own shade, and which side of its ripples one sees.
export const SAND_TILE = 2.4;
// How the wind lies on the chart, and metres from one ripple to the next
const WIND = 0.62, RIPPLE = 0.105;
const TURNS = [Math.cos(WIND), Math.sin(WIND)].map((v) => Math.round(v * SAND_TILE * 1024 / RIPPLE));

export const SAND_WGSL = /* wgsl */`
const SAND_TILE = ${SAND_TILE};
const SAND_RIPPLE = vec2i(${TURNS});        // how many ripples to 1024 tiles, along either axis
struct SandSpot {
  at: vec2f, tile: vec2f,       // tiles from the eye's own, and the count of that
  dx: vec2f, dy: vec2f,         // metres along the chart from this pixel to the next
  eye: vec3f, sun: vec3f,       // the ways there, z off the ground
  down: vec2f,                  // how the ground falls, metres in one
  tone: vec3f,                  // the colour of it when dry
  dry: f32,                     // 0 where the sea has just been, 1 loose
  blown: f32,                   // how much of it the wind has rippled
  trod: f32,                    // how much it is walked over
  rise: f32,                    // metres over the water
  film: f32,                    // metres of water that still stand on it, over its mean height; below nothing none
  shells: f32,
}
struct Sand {
  colour: vec3f, rough: f32,
  slope: vec2f,                 // metres it climbs in one
  sun: f32, sky: f32,           // the share of either that gets there
  film: f32,                    // share of it under water
  high: f32,                    // metres over its mean
}
fn sandChance(c: vec2i, salt: u32) -> vec4f {
  var v = vec2u(c) * 1664525u + vec2u(1013904223u + salt * 2654435761u, 1013904223u);
  v.x += v.y * 1664525u; v.y += v.x * 1664525u; v = v ^ (v >> vec2u(16u));
  v.x += v.y * 1664525u; v.y += v.x * 1664525u; v = v ^ (v >> vec2u(16u));
  return vec4f(vec4u(v.x & 0xffffu, v.x >> 16u, v.y & 0xffffu, v.y >> 16u)) / 65536.0;
}
// A lattice turned by the whole numbers m and 2^k times as fine: which of its
// cells, and where in that.
struct SandCell { id: vec2i, f: vec2f, wrap: i32 }
fn sandCell(at: vec2f, tile: vec2f, m: vec2i, k: u32) -> SandCell {
  let w = vec2i(m.x << k, m.y << k); let p = vec2f(at.x * f32(w.x) - at.y * f32(w.y), at.x * f32(w.y) + at.y * f32(w.x)); let c = floor(p); let t = vec2i(tile);
  let wrap = (1024 << k) - 1; return SandCell((vec2i(c) + vec2i(t.x * w.x - t.y * w.y, t.x * w.y + t.y * w.x)) & vec2i(wrap), p - c, wrap);
}
// (one wider than a tile)
fn sandWide(at: vec2f, tile: vec2f, tiles: i32) -> SandCell {
  let t = vec2i(tile); let whole = t / tiles; let p = (at + vec2f(t - whole * tiles)) / f32(tiles); let c = floor(p);
  let wrap = 1024 / tiles - 1; return SandCell((vec2i(c) + whole) & vec2i(wrap), p - c, wrap);
}
// From -0.5 to 0.5, and how it climbs from cell to cell in xy
fn sandWaves(cell: SandCell, salt: u32) -> vec3f {
  let a = sandChance(cell.id, salt).x; let b = sandChance((cell.id + vec2i(1, 0)) & vec2i(cell.wrap), salt).x;
  let c = sandChance((cell.id + vec2i(0, 1)) & vec2i(cell.wrap), salt).x; let d = sandChance((cell.id + vec2i(1, 1)) & vec2i(cell.wrap), salt).x;
  let f = cell.f; let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); let dw = 30.0 * f * f * (1.0 - f) * (1.0 - f);
  return vec3f(dw.x * mix(b - a, d - c, w.y), dw.y * mix(c - a, d - b, w.x), mix(mix(a, b, w.x), mix(c, d, w.x), w.y) - 0.5);
}
// The slope on a turned lattice, back on the chart and by the metre
fn sandOnto(v: vec2f, m: vec2i) -> vec2f { return vec2f(v.x * f32(m.x) - v.y * f32(m.y), v.x * f32(m.y) + v.y * f32(m.x)) / length(vec2f(m)); }   // (and a way on the chart, there)
fn sandTurned(g: vec2f, m: vec2i, k: u32) -> vec2f { return vec2f(g.x * f32(m.x) + g.y * f32(m.y), g.y * f32(m.x) - g.x * f32(m.y)) * (f32(1u << k) / SAND_TILE); }

// Ripples run side by side for a metre or two and then one splits or ends: at every
// corner of a lattice stands a wave of its own beat and way, and between them they
// are laid over each other. Where two are out of step a crest forks. turns: which
// ripple, and how far into it; run: turns to the metre; whole: how clear it is.
struct Ripples { turns: f32, run: vec2f, whole: f32 }
fn sandForks(at: vec2f, tile: vec2f, m: vec2i, k: u32, salt: u32, beat: f32, stray: f32, own: vec2f) -> Ripples {
  let cell = sandCell(at, tile, m, k); let f = cell.f; let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); let dw = 30.0 * f * f * (1.0 - f) * (1.0 - f);
  var z = vec2f(0.0); var zx = vec2f(0.0); var zy = vec2f(0.0);
  for (var i = 0; i < 4; i++) {
    let o = vec2i(i & 1, i >> 1u); let h = sandChance((cell.id + o) & vec2i(cell.wrap), salt); let d = f - vec2f(o); let run = own + (h.yz - 0.5) * stray;
    let turn = 6.2831853 * (beat * (h.x - 0.5) + dot(run, d)); let e = vec2f(cos(turn), sin(turn)); let side = vec2f(-e.y, e.x) * 6.2831853;
    let wx = select(1.0 - w.x, w.x, o.x == 1); let wy = select(1.0 - w.y, w.y, o.y == 1); let sx = select(-dw.x, dw.x, o.x == 1); let sy = select(-dw.y, dw.y, o.y == 1);
    z += e * (wx * wy); zx += e * (sx * wy) + side * (run.x * wx * wy); zy += e * (wx * sy) + side * (run.y * wx * wy);
  }
  let size = max(dot(z, z), 0.004); let g = vec2f(z.x * zx.y - z.y * zx.x, z.x * zy.y - z.y * zy.x) / (size * 6.2831853);
  return Ripples(atan2(z.y, z.x) / 6.2831853, sandTurned(g, m, k), sqrt(size));
}
fn sandRipples(at: vec2f, tile: vec2f) -> Ripples {
  var r = sandForks(at, tile, vec2i(4, 1), 0u, 11u, 0.95, 2.3, vec2f(0.0));
  // each of them wavers a little by itself, and all sway together over several paces
  let a = sandWaves(sandCell(at, tile, vec2i(5, -7), 0u), 13u); let b = sandWaves(sandCell(at, tile, vec2i(13, 9), 0u), 14u); let sway = sandWaves(sandWide(at, tile, 2), 12u);
  let t = vec2i(tile); let k = SAND_RIPPLE; let whole = (t.x * k.x + t.y * k.y) & 1023;
  r.turns += f32(whole) / 1024.0 + dot(at, vec2f(k)) / 1024.0 + 7.0 * sway.z + 0.50 * a.z + 0.13 * b.z;
  r.run += vec2f(k) / (1024.0 * SAND_TILE) + sway.xy * (7.0 / (2.0 * SAND_TILE)) + sandTurned(a.xy, vec2i(5, -7), 0u) * 0.50 + sandTurned(b.xy, vec2i(13, 9), 0u) * 0.13;
  r.whole = smoothstep(0.01, 0.15, r.whole) * clamp(1.0 + 1.7 * a.z + 0.7 * b.z, 0.15, 1.5); return r;
}
// Across one of them, 0 to 1: up the wind's side it climbs for three fifths of the way,
// and down behind it for two; both the crest and the foot are rounded, the foot the wider.
fn sandCrest(turns: f32) -> f32 {
  let t = fract(turns); let s = 0.5 - 0.5 * cos(6.2831853 * select(0.5 + (t - 0.63) / 0.74, t / 1.26, t < 0.63)); return s * (0.55 + 0.45 * s);
}

// What is known of a place when a look or a ray of light runs through near it: which
// ripple it is on, and in metres how high those are, the hollows of feet, and the rest
struct SandLie { at: vec2f, tile: vec2f, turns: f32, run: vec2f, ripple: f32, tread: f32, low: f32, fine: f32 }
const SAND_LUMP = vec2i(5, 2);   // 0.45 m
// Two uneven grounds at once, about -0.5 to 0.5: chance slopes as well as heights at the
// corners give each more shape than its lattice is fine
fn sandUneven(at: vec2f, tile: vec2f) -> vec2f {
  let cell = sandCell(at, tile, SAND_LUMP, 0u); let f = cell.f; let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); var out = vec2f(0.0);
  for (var i = 0; i < 4; i++) {
    let o = vec2i(i & 1, i >> 1u); let h = sandChance((cell.id + o) & vec2i(cell.wrap), 21u) - 0.5; let d = f - vec2f(o); let k = select(1.0 - w.x, w.x, o.x == 1) * select(1.0 - w.y, w.y, o.y == 1);
    out += k * (h.xw + 2.2 * vec2f(dot(h.yz, d), h.z * d.x - h.y * d.y));
  }
  return out;
}
// Where someone trod, a while ago: a long hollow with a low rim, at most one to a cell. From -1 to a little over nothing.
fn sandPit(at: vec2f, tile: vec2f, m: vec2i, salt: u32) -> f32 {
  let cell = sandCell(at, tile, m, 0u); let h = sandChance(cell.id, salt); if (h.w > 0.72) { return 0.0; }
  let way = 6.2831853 * h.z; let e = vec2f(cos(way), sin(way)); let d = cell.f - vec2f(0.44) - 0.12 * h.xy;
  let long = 0.34 + 0.08 * h.w; let u = vec2f(dot(d, e), dot(d, vec2f(-e.y, e.x)) / mix(0.50, 0.85, h.x)) / long; let q = 1.0 - dot(u, u);
  return select(0.0, q * q * (2.4 - 3.4 * q) * (0.45 + 0.55 * h.y), q > 0.0);
}
fn sandHeight(at: vec2f, lie: SandLie) -> f32 {
  var h = 0.0; var worn = 1.0;
  if (lie.tread + lie.low > 0.0) {
    let u = sandUneven(at, lie.tile); h += lie.low * u.x;
    if (lie.tread > 0.0) {
      var c = 0.0; if (lie.fine > 0.0) { c = lie.fine * sandWaves(sandCell(at, lie.tile, vec2i(17, 11), 0u), 23u).z; }
      let bent = u.y + 0.3 * u.x + 0.35 * c; let bend = vec2f(u.y + 0.5 * c, u.x - 0.5 * c) * 0.05; let pit = sandPit(at + bend, lie.tile, vec2i(4, -1), 31u) + 0.7 * sandPit(at - bend.yx, lie.tile, vec2i(3, 5), 32u);
      h += lie.tread * (0.028 * u.x + 0.015 * (0.62 - sqrt(9.0 * bent * bent + 0.13)) + 0.007 * c + 0.024 * pit); worn = saturate(1.0 + 1.6 * pit * min(lie.tread, 1.0));
    }
  }
  if (lie.ripple > 0.0) { h += lie.ripple * worn * (sandCrest(lie.turns + dot(lie.run, (at - lie.at) * SAND_TILE)) - 0.40); }
  return h;
}
// How much of something so many metres across a pixel can still show
fn sandShows(size: f32, foot: f32) -> f32 { return 1.0 - smoothstep(0.30, 1.0, foot / size); }

fn sandLaid(spot: SandSpot) -> Sand {
  var out: Sand; let tile = spot.tile; let a = length(spot.dx); let b = length(spot.dy); let long = max(max(a, b), 1e-5); let foot = pow(max(min(a, b), 1e-5), 0.35) * pow(long, 0.65);
  let packed = 1.0 - spot.dry;
  // ---- how it lies here: swept, rippled or trodden, a few paces of each
  let land = sandWaves(sandWide(spot.at, tile, 16), 41u); let reach = sandWaves(sandWide(spot.at, tile, 4), 42u) * sandShows(9.6, foot); let pace = sandWaves(sandCell(spot.at, tile, vec2i(1, 1), 0u), 43u) * sandShows(1.7, foot);
  let wind = saturate(0.5 + 2.2 * (reach.z + 0.35 * pace.z) + 1.6 * (spot.blown - 0.5)); let tread = spot.trod * smoothstep(-0.30, 0.25, land.z + 0.7 * pace.z - 0.5 * reach.z);
  // (swells of some paces, too low and wide to hide anything)
  let loose = mix(0.30, 1.0, spot.dry); let swell = (0.018 * pace.z + 0.075 * reach.z) * loose; let swells = (sandTurned(pace.xy, vec2i(1, 1), 0u) * 0.018 + reach.xy * (0.075 / (4.0 * SAND_TILE))) * loose; let trodden = tread * loose; let treadShown = sandShows(0.34, foot);
  let rippleHigh = 0.0108 * spot.dry * mix(wind * spot.blown, 0.62 * spot.blown, tread) * (1.0 + 0.5 * pace.z); let lowHigh = 0.010 * loose;
  var ripples = Ripples(0.0, vec2f(SAND_RIPPLE) / (1024.0 * SAND_TILE), 1.0); if (foot < 0.16) { ripples = sandRipples(spot.at, tile); }
  let across = vec2f(dot(ripples.run, spot.dx), dot(ripples.run, spot.dy)); let rippleShown = exp(-3.4 * dot(across, across));
  var lie = SandLie(spot.at, tile, ripples.turns, ripples.run, select(0.0, rippleHigh * rippleShown * ripples.whole, rippleShown > 0.02), trodden * treadShown, lowHigh * treadShown, sandShows(0.12, foot));
  let crumbs = lie.fine; lie.fine = 0.0;
  // ---- along the look, down to where it meets the sand
  let far = 1.0 - smoothstep(0.06, 0.18, foot); var seen = spot.at; var high = 0.0;
  let top = 0.60 * lie.ripple + 0.5 * lie.low + 0.026 * lie.tread; let low = 0.40 * lie.ripple + 0.5 * lie.low + 0.050 * lie.tread; let rough_ = top + low > 0.0008;
  if (far > 0.0 && rough_) {
    let lean = spot.eye.xy / max(spot.eye.z, 0.045) * (far / SAND_TILE); let steps = 4.0 + floor(9.0 * (1.0 - smoothstep(0.15, 0.90, spot.eye.z)));
    var z = top; var over = top - sandHeight(spot.at + lean * top, lie); var met = false;
    for (var i = 1.0; i <= steps; i += 1.0) {
      let y = mix(top, -low, i / steps); let gap = y - sandHeight(spot.at + lean * y, lie);
      if (gap <= 0.0) { z = mix(z, y, over / max(over - gap, 1e-6)); met = true; break; }
      z = y; over = gap;
    }
    seen = spot.at + lean * z; if (lie.ripple > 0.0) { ripples = sandRipples(seen, tile); lie.at = seen; lie.turns = ripples.turns; lie.run = ripples.run; }
    // (once more, now that it is known which ripple that is)
    let gap = z - sandHeight(seen, lie); seen -= lean * (0.6 * gap);
  }
  // ---- what it is like there
  let eps = max(0.45 * foot, 0.0012); let step_ = eps / SAND_TILE; let plain = sandHeight(seen, lie); lie.fine = crumbs; high = plain; if (crumbs > 0.0 && lie.tread > 0.0) { high = sandHeight(seen, lie); }
  var slope = vec2f(sandHeight(seen + vec2f(step_, 0.0), lie), sandHeight(seen + vec2f(0.0, step_), lie)); slope = (slope - high) / eps + swells; let crest = select(0.4, sandCrest(lie.turns), lie.ripple > 0.0);
  lie.fine = 0.0;
  // ---- who stands in whose light
  let sunRun = max(length(spot.sun.xy), 0.02); let steep = spot.sun.z / sunRun; var lit = 1.0;
  if (far > 0.0 && rough_ && steep > 0.0 && steep < 2.5) {
    let way = spot.sun.xy / (sunRun * SAND_TILE); let end = min((top - plain) / max(steep, 0.05), 0.55); var t = max(0.10 * end, 0.6 * foot); var shade = 0.0; let grow = pow(max(end / max(t, 1e-4), 1.0), 0.1667);
    for (var i = 0; i < 6; i++) { t *= grow; shade = max(shade, (sandHeight(seen + way * t, lie) - plain - steep * t) / (0.0012 + 0.030 * t + 0.10 * foot)); }
    lit = 1.0 - saturate(shade) * far;
  }
  // ---- and what a pixel is too wide for: so steep it is on the whole
  let rippleSteep = 2.1 * rippleHigh * length(ripples.run); let lostRipple = rippleSteep * rippleSteep * (1.0 - rippleShown * rippleShown); let wayOf = ripples.run / max(length(ripples.run), 1e-3);
  let treadSteep = 0.17 * trodden + 1.6 * lowHigh; let lostLumps = treadSteep * treadSteep * (1.0 - treadShown * treadShown);
  let lost = lostRipple + lostLumps;
  // one sees more of the sides turned to one, and in a low sun some stand in the shade of others
  let turned = lostRipple * dot(wayOf, spot.sun.xy) * dot(wayOf, spot.eye.xy) + 0.5 * lostLumps * dot(spot.sun.xy, spot.eye.xy);
  let toSun = lostRipple * pow(dot(wayOf, spot.sun.xy) / sunRun, 2.0) + 0.5 * lostLumps; let clear = max(steep, 0.02) / max(sqrt(2.0 * toSun), 1e-3);
  let hidden = select((1.0 - 1.259 * clear + 0.396 * clear * clear) / (3.535 * clear + 2.181 * clear * clear), 0.0, clear > 1.6);
  lit *= clamp(1.0 + turned / (max(spot.eye.z, 0.22) * max(spot.sun.z, 0.12)), 0.45, 1.5) / (1.0 + hidden);
  // ---- grains: seen one by one at one's feet, further off as a mottling that never quite goes
  var grain = 1.0; var hue = vec3f(1.0); let speck = sandShows(0.0019, foot); let coarse = mix(0.75, 1.25, crest * wind);
  if (speck > 0.0) {
    let cell = sandCell(seen, tile, vec2i(7, 4), 8u); var near = 9.0; var who = vec4f(0.5); var off = vec2f(0.0);
    for (var i = 0; i < 4; i++) {
      let o = vec2i(i & 1, i >> 1u) + select(vec2i(0), vec2i(-1), cell.f < vec2f(0.5)); let h = sandChance((cell.id + o) & vec2i(cell.wrap), 51u); let d = vec2f(o) + 0.12 + 0.76 * h.xy - cell.f; let l = dot(d, d);
      if (l < near) { near = l; who = h; off = d; }
    }
    // quartz mostly, some of it stained; here and there a dark one
    let dark = step(0.945, who.z); let amber = step(0.62, who.w) * (1.0 - dark); grain = mix(1.0, mix(0.72 + 0.60 * who.z, 0.34, dark) * (1.12 - 0.75 * near), speck);
    hue = mix(vec3f(1.0), mix(vec3f(1.0), vec3f(1.08, 0.97, 0.80), amber), speck); slope += sandTurned(off, vec2i(7, 4), 0u) * (0.60 * SAND_TILE / 8.06 * speck * coarse * mix(0.25, 1.0, spot.dry));
  }
  let streak = sandWaves(sandCell(seen, tile, vec2i(2, 1), 0u), 54u).z * sandShows(1.1, foot);
  let m1 = sandWaves(sandCell(seen, tile, vec2i(5, 3), 5u), 52u); let m2 = sandWaves(sandCell(seen, tile, vec2i(4, 5), 3u), 53u);
  let m0 = sandWaves(sandCell(seen, tile, vec2i(7, 4), 6u), 55u); let s0 = sandShows(0.0062, foot); let s1 = sandShows(0.013, foot); let s2 = sandShows(0.047, foot);
  slope += sandTurned(m1.xy, vec2i(5, 3), 5u) * (0.0011 * s1 * coarse * mix(0.15, 1.0, spot.dry)) + sandTurned(m2.xy, vec2i(4, 5), 3u) * (0.0030 * s2 * mix(0.12, 1.0, spot.dry) * (1.0 - 0.65 * wind * spot.blown));
  slope += sandTurned(m0.xy, vec2i(7, 4), 6u) * (0.00042 * s0 * coarse * mix(0.2, 1.0, spot.dry));
  grain *= 1.0 + 0.30 * m0.z * s0 + 0.08 * m1.z * s1 + 0.06 * m2.z * s2 + 0.10 * pace.z;
  // ---- where a wave ran out it left a line of what it carried, and runnels where it went back
  let fallen = length(spot.down); var line = 0.0;
  let wash = packed * smoothstep(0.004, 0.02, fallen) * smoothstep(-0.05, 0.04, spot.rise);
  if (wash > 0.01) {
    let bent = 0.40 * pace.z + 1.5 * reach.z + 0.05 * m2.z; let l = spot.rise * 13.0 + bent; let across_ = length(13.0 * spot.down + sandTurned(pace.xy, vec2i(1, 1), 0u) * 0.40); let off_ = abs(fract(l) - 0.5) / max(across_, 0.05);
    line = wash * exp(-off_ * off_ / (0.0006 + 0.30 * long * long)) * (0.02449 / sqrt(0.0006 + 0.30 * long * long)) * smoothstep(-0.35, 0.2, streak + pace.z);
    let side = vec2f(-spot.down.y, spot.down.x) / max(fallen, 1e-3); let r = sandForks(seen, tile, vec2i(3, 2), 0u, 61u, 1.0, 1.6, sandOnto(side, vec2i(3, 2)) * 7.0);
    let cut = r.whole * wash * sandShows(0.09, foot) * smoothstep(-0.1, 0.3, reach.z + 0.5 * pace.z); let v = 0.5 + 0.5 * cos(6.2831853 * r.turns); let deep = 0.0030 * cut;
    high -= deep * v * v; slope += r.run * (deep * v * sin(6.2831853 * r.turns) * 6.2831853);
  }
  // ---- shells and grit
  var bit = 0.0; var bitTone = vec3f(0.0); let bitShown = sandShows(0.016, foot);
  if (bitShown > 0.0 && spot.shells > 0.0) {
    for (var i = 0; i < 2; i++) {
      let m = select(vec2i(9, 5), vec2i(-13, 21), i == 1); let cell = sandCell(seen, tile, m, 0u); let h = sandChance(cell.id, u32(71 + i)); let size = SAND_TILE / length(vec2f(m));
      if (h.w > spot.shells * (0.05 + 0.06 * f32(i)) * (1.0 + 7.0 * line + 2.0 * tread)) { continue; }
      let g = sandChance(cell.id, u32(81 + i)); let way = 6.2831853 * g.x; let e = vec2f(cos(way), sin(way)); let d = (cell.f - 0.3 - 0.4 * h.xy) * size; let half = mix(0.16, 0.05, sqrt(h.z)) * size * vec2f(1.0, 0.55 + 0.4 * g.y);
      let u = vec2f(dot(d, e), dot(d, vec2f(-e.y, e.x))) / half; let r = length(u) * (1.0 + 0.16 * sin(3.0 * atan2(u.y, u.x) + 6.3 * g.w) + 0.09 * sin(5.0 * atan2(u.y, u.x) + 6.3 * g.z)); let rim = max(long / half.y, 0.08); let on = (1.0 - smoothstep(1.0 - 0.5 * rim, 1.0 + 0.5 * rim, r)) * bitShown;
      // (it throws its shade over the sand beside it)
      let tall = 0.55 * half.y; let s = d + sandOnto(spot.sun.xy / sunRun, m) * min(tall * 0.6 / max(steep, 0.05), 3.0 * half.x) ; let us = vec2f(dot(s, e), dot(s, vec2f(-e.y, e.x))) / (half * 1.05);
      lit *= 1.0 - 0.8 * bitShown * (1.0 - on) * (1.0 - smoothstep(0.7, 1.15, length(us)));
      if (on > 0.0) {
        let pale = mix(mix(vec3f(0.62, 0.57, 0.48), vec3f(0.46, 0.30, 0.20), step(0.7, g.z)), vec3f(0.10, 0.095, 0.09), step(0.84, g.z)) * (0.8 + 0.4 * g.w) * (1.0 - 0.18 * sin(16.0 * u.x) * f32(1 - i));
        bitTone = mix(bitTone, pale, on); bit = max(bit, on); let lean = (e * u.x / half.x + vec2f(-e.y, e.x) * u.y / half.y) * (-tall * min(r, 0.9)); slope = mix(slope, sandTurned(lean * SAND_TILE, m, 0u) / length(vec2f(m)), on); high += tall * on * (1.0 - r * r);
      }
    }
  }
  // ---- wet, and how wet: what stands up dries first
  let damp = smoothstep(0.08, 0.92, packed + 4.0 * packed * spot.dry * (0.60 * reach.z + 0.45 * pace.z + 0.22 * streak - 8.0 * high));
  let level = spot.film - swell; let still = 0.0012 + 0.004 * smoothstep(0.02, 0.4, foot);
  let film = select(0.0, smoothstep(-still, still, level - high), spot.film > -0.05) * (1.0 - bit);
  // ---- its colour: the country's, paler where the wind has sorted it, darker where heavy grains gather
  var tone = spot.tone * (1.0 + 0.24 * land.z + 0.20 * reach.z + 0.13 * pace.z + 0.09 * streak) * mix(vec3f(1.0), vec3f(1.05, 1.0, 0.90), saturate(0.5 + 1.6 * land.z));
  tone *= mix(1.0, 0.90 + 0.20 * crest, wind * spot.blown * spot.dry * rippleShown); tone *= 1.0 - 0.34 * line - 0.12 * packed * smoothstep(0.05, 0.35, streak + reach.z);
  tone *= grain * hue;
  // (water between the grains lets the light in deeper, and less of it finds its way out)
  let soaked = tone * vec3f(0.53, 0.485, 0.43); tone = mix(tone, soaked, max(damp, film));
  tone = mix(tone, bitTone * mix(1.0, 0.8, damp), bit);
  // a hollow sees less of the sky
  let depth = max(top + low, 0.004); out.sky = 1.0 - 0.38 * (1.0 - smoothstep(-0.55, 0.15, high / depth)) * smoothstep(0.004, 0.02, top + low) - 0.35 * saturate(0.8 * lost);
  slope *= 1.0 - film; let rough = mix(mix(0.92, 0.40, damp * damp), 0.05, film); let rest = mix(lost, 0.0, film);
  out.colour = tone; out.rough = sqrt(sqrt(min(rough * rough * rough * rough + 2.0 * rest, 1.0))); out.slope = slope; out.sun = mix(lit, 1.0, film); out.film = film; out.high = high;
  return out;
}
`;
