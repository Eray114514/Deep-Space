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
// Chance is asked for once at every pixel, never along a look or a ray of light:
// near a place its ripples run on as evenly as they do there. What a pixel is too
// wide to show goes over into how rough the ground is, how much of it lies in its
// own shade, and which side of its ripples one sees.
//
// Whoever uses it brings trackList and trackAt (track-wgsl.js), tuftTap and tuftHeap (tuft-foot-wgsl.js).
export const SAND_TILE = 2.4;
// How wind and water lie on the chart, and metres from one of their ripples to the next
const lay = (way, apart) => [Math.cos(way), Math.sin(way)].map((v) => Math.round(v * SAND_TILE * 1024 / apart));
const WIND = lay(0.62, 0.092), FLOW = lay(1.21, 0.074);

export const SAND_WGSL = /* wgsl */`
const SAND_TILE = ${SAND_TILE};
const SAND_LEE = vec2f(${Math.cos(0.62).toFixed(4)}, ${Math.sin(0.62).toFixed(4)}); const SAND_WIND = vec2i(${WIND}); const SAND_FLOW = vec2i(${FLOW});   // how many ripples to 1024 tiles, along either axis
struct SandSpot {
  at: vec2f, tile: vec2f,       // tiles from the eye's own, and the count of that
  chart: vec2f,                 // metres from under the eye
  dx: vec2f, dy: vec2f,         // metres along the chart from this pixel to the next
  eye: vec3f, sun: vec3f,       // the ways there, z off the ground
  away: f32,                    // metres to the eye
  down: vec2f,                  // how the ground falls, metres in one
  tone: vec3f,                  // the colour of it when dry
  dry: f32,                     // 0 soaked, 1 loose
  wind: f32, flow: f32,         // how much of it either has rippled
  tide: f32,                    // how much of it is a shore that the sea comes up, and
  rise: f32,                    // metres over that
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
fn sandCarried(r: Ripples, at: vec2f, tile: vec2f, k: vec2i, swung: f32, slope: vec2f) -> Ripples {
  let t = vec2i(tile); let whole = (t.x * k.x + t.y * k.y) & 1023;
  return Ripples(r.turns + f32(whole) / 1024.0 + dot(at, vec2f(k)) / 1024.0 + swung, r.run + vec2f(k) / (1024.0 * SAND_TILE) + slope, r.whole);
}
// Those of the wind run far and fork seldom, those of water are shorter and fork at
// every other step. Where one gives way to the other they are laid over each other.
fn sandRipples(at: vec2f, tile: vec2f, wind: f32, flow: f32) -> Ripples {
  // each of them wavers a little by itself, and all sway together over several paces
  let a = sandWaves(sandCell(at, tile, vec2i(5, -7), 0u), 13u); let sway = sandWaves(sandWide(at, tile, 2), 12u);
  let swayed = sway.xy / (2.0 * SAND_TILE); let wavered = sandTurned(a.xy, vec2i(5, -7), 0u); var r = Ripples(0.0, vec2f(SAND_WIND) / (1024.0 * SAND_TILE), 0.0);
  if (wind > 0.0) { r = sandCarried(sandForks(at, tile, vec2i(3, 1), 0u, 11u, 0.80, 2.2, vec2f(0.0)), at, tile, SAND_WIND, 7.0 * sway.z + 0.62 * a.z, swayed * 7.0 + wavered * 0.62); }
  if (flow > 0.0) {
    let q = sandCarried(sandForks(at, tile, vec2i(5, 1), 0u, 15u, 0.92, 2.1, vec2f(0.0)), at, tile, SAND_FLOW, 9.0 * sway.z - 0.80 * a.z, swayed * 9.0 - wavered * 0.80);
    if (wind > 0.0) {
      let x = 6.2831853 * r.turns; let y = 6.2831853 * q.turns; let u = vec2f(cos(x), sin(x)) * (r.whole * wind); let v = vec2f(cos(y), sin(y)) * (q.whole * flow); let z = u + v; let size = max(dot(z, z), 1e-4);
      r = Ripples(atan2(z.y, z.x) / 6.2831853, (r.run * dot(z, u) + q.run * dot(z, v)) / size, sqrt(size) / max(wind + flow, 1e-3));
    } else { r = q; }
  }
  r.whole = smoothstep(0.02, 0.22, r.whole) * clamp(1.0 + 1.3 * a.z, 0.45, 1.4); return r;
}
// Across one of them, 0 to 1, and how that climbs: up the side it came from for most of
// the way, and down behind it faster. Water leaves them more alike and their crests sharper.
fn sandCrest(turns: f32, flow: f32) -> vec2f {
  let t = fract(turns); let up = mix(0.74, 0.57, flow); let rise = t < up; let u = select(0.5 + 0.5 * (t - up) / (1.0 - up), 0.5 * t / up, rise); let turn = 6.2831853 * u;
  let s = 0.5 - 0.5 * cos(turn); let ds = 3.14159265 * sin(turn) * select(0.5 / (1.0 - up), 0.5 / up, rise); let sharp = mix(0.28, 0.66, flow);
  return vec2f(s * (1.0 - sharp + sharp * s), ds * (1.0 - sharp + 2.0 * sharp * s));
}

// What is known of a place when a look or a ray of light runs through near it, so many metres off
struct SandLie { turns: f32, run: vec2f, ripple: f32, flow: f32, chart: vec2f, who: vec2u, heap: f32 }
fn sandHeight(o: vec2f, lie: SandLie) -> f32 {
  var t = vec2f(0.0, 1.0); if (lie.who.x != 0u) { t = trackAt(lie.chart + o, lie.who); }
  var heap = 0.0; if (lie.heap > 0.0) { heap = tuftTap(o); t.y *= 1.0 - 0.7 * heap; }
  return t.x + lie.heap * heap + t.y * lie.ripple * (sandCrest(lie.turns + dot(lie.run, o), lie.flow).x - 0.40);
}
// How much of something so many metres across a pixel can still show
fn sandShows(size: f32, foot: f32) -> f32 { return 1.0 - smoothstep(0.30, 1.0, foot / size); }

fn sandLaid(spot: SandSpot) -> Sand {
  var out: Sand; let tile = spot.tile; let a = length(spot.dx); let b = length(spot.dy); let long = max(max(a, b), 1e-5); let foot = pow(max(min(a, b), 1e-5), 0.35) * pow(long, 0.65);
  // ---- how it lies here, over a hill, some paces, one, and half of one
  let land = sandWaves(sandWide(spot.at, tile, 16), 41u); var reach = vec3f(0.0); var pace = vec3f(0.0); var lump = vec3f(0.0);
  let reachK = sandShows(9.6, foot); let paceK = sandShows(1.7, foot); let lumpK = sandShows(0.45, foot);
  if (reachK > 0.0) { reach = sandWaves(sandWide(spot.at, tile, 4), 42u) * reachK; }
  if (paceK > 0.0) { pace = sandWaves(sandCell(spot.at, tile, vec2i(1, 1), 0u), 43u) * paceK; }
  if (lumpK > 0.0) { lump = sandWaves(sandCell(spot.at, tile, vec2i(5, 2), 0u), 54u) * lumpK; }
  let reachOn = reach.xy / (4.0 * SAND_TILE); let paceOn = sandTurned(pace.xy, vec2i(1, 1), 0u);
  // ---- a shore goes in bands: swept flat and shining where the waves still run, rippled by the
  // water that ebbs off it, and over the last line of flotsam dry, for the wind. q: 0 at the water, 1 at that line.
  let fallen = length(spot.down); let climbs = clamp(26.0 * fallen, 0.12, 0.42); let q = spot.rise / climbs; let bent = q + 0.55 * reach.z + 0.22 * pace.z; let edge = q + 0.26 * reach.z;
  let dry = spot.dry * mix(1.0, smoothstep(0.50, 1.20, bent), spot.tide); let packed = 1.0 - dry;
  let patchy = saturate(0.78 + 2.0 * (reach.z + 0.45 * pace.z) + 0.9 * (spot.wind - 0.6));
  let windHigh = spot.wind * mix(1.0, smoothstep(0.90, 1.45, bent), spot.tide) * patchy * mix(0.0074, 0.0096, spot.wind);
  let flowHigh = spot.flow * mix(1.0, max(smoothstep(0.14, 0.62, edge) * (1.0 - smoothstep(0.86, 1.16, bent)), smoothstep(0.15, 0.7, -q)), spot.tide) * saturate(0.82 + 1.5 * reach.z + 1.1 * pace.z) * 0.0088;
  let rippleHigh = windHigh + flowHigh; let flow = flowHigh / max(rippleHigh, 1e-5);
  let loose = mix(0.25, 1.0, dry); let swells = (paceOn * 0.034 + reachOn * 0.16 + sandTurned(lump.xy, vec2i(5, 2), 0u) * 0.0055) * loose;
  // ---- the ripples
  var ripples = Ripples(0.0, vec2f(SAND_WIND) / (1024.0 * SAND_TILE), 1.0); let rippled = foot < 0.16 && rippleHigh > 0.0002;
  if (rippled) { ripples = sandRipples(spot.at, tile, select(0.0, 1.0 - flow, flow < 0.98), select(0.0, flow, flow > 0.02)); }
  let spread = length(vec2f(dot(ripples.run, spot.dx), dot(ripples.run, spot.dy))); let shown = select(0.0, 1.0 - smoothstep(0.75, 1.5, spread), rippled);
  let full = rippleHigh * mix(0.85, ripples.whole, shown); var lie = SandLie(ripples.turns, ripples.run, full * shown, flow, spot.chart, trackList(spot.chart), 0.0); let trodden = lie.who.x != 0u && foot < 0.12;
  if (!trodden) { lie.who = vec2u(0u); } gTrackDx = spot.dx; gTrackDy = spot.dy;
  // (what grows here has sand heaped about its foot: looked for a hand's breadth along the look too)
  var rooted = false;
  if (gTuftOn > 0.0) { let on = spot.eye.xy / max(length(spot.eye.xy), 0.05); rooted = max(max(tuftHeap(vec2f(0.0), SAND_LEE), tuftTap(on * 0.05)), tuftTap(on * 0.12)) > 0.02; if (rooted) { lie.heap = TUFT_HIGH * gTuftOn; } }
  // ---- along the look, down to where it meets the sand (no chance is asked for on the way)
  let near = 1.0 - smoothstep(3.0, 4.2, spot.away); var o = vec2f(0.0);
  let top = 0.60 * lie.ripple + select(0.0, TRACK_RIM, trodden) + lie.heap; let low = 0.40 * lie.ripple + select(0.0, TRACK_PIT, trodden);
  if (near > 0.0 && top + low > 0.0008) {
    let lean = spot.eye.xy / max(spot.eye.z, 0.06) * near; let steps = select(4.0, 7.0, trodden || rooted) + floor(6.0 * (1.0 - smoothstep(0.15, 0.80, spot.eye.z)));
    var z = top; var over = top - sandHeight(lean * top, lie);
    for (var i = 1.0; i <= steps; i += 1.0) {
      let y = mix(top, -low, i / steps); let gap = y - sandHeight(lean * y, lie);
      if (gap <= 0.0) { z = mix(z, y, over / max(over - gap, 1e-6)); break; }
      z = y; over = gap;
    }
    o = lean * z; o -= lean * (0.7 * (z - sandHeight(o, lie)));
  }
  let seen = spot.at + o / SAND_TILE; var pressed = vec2f(0.0, 1.0); if (trodden) { pressed = trackAt(lie.chart + o, lie.who); }
  var heaped = 0.0; if (rooted) { heaped = tuftHeap(o, SAND_LEE) * gTuftOn; pressed.y *= 1.0 - 0.7 * heaped; }
  // ---- how it slopes there and who stands in whose light, over all of the ripple this pixel
  // covers: a crest lit from behind is a thread narrower than that, and must count for no more
  let sunRun = max(length(spot.sun.xy), 0.02); let steep = spot.sun.z / sunRun; let way = spot.sun.xy / sunRun; let high_ = lie.ripple * pressed.y; let phase = lie.turns + dot(lie.run, o);
  let runEye = dot(lie.run, spot.eye.xy); let runSun = dot(lie.run, spot.sun.xy); let runWay = dot(lie.run, way); let run2 = dot(lie.run, lie.run);
  var mean = 0.0; var square = 0.0; var light = 0.0; var share = 0.0; var stand = 0.0; let taps = select(1, 4, spread > 0.06);
  if (high_ > 1e-5) {
    let end = min(high_ / max(steep, 0.03), 0.9 / max(abs(runWay), 1e-3));
    for (var i = 0; i < taps; i++) {
      let t = phase + min(spread, 1.0) * ((f32(i) + 0.5) / f32(taps) - 0.5); let c = sandCrest(t, flow); let s = high_ * c.y; let k = clamp(1.0 - s * runEye / max(spot.eye.z, 0.05), 0.02, 3.0); var lit = 1.0;
      if (steep < 0.62) { for (var j = 1; j <= 4; j++) { let d = end * f32(j * j) / 16.0; lit = min(lit, 1.0 - saturate((high_ * (sandCrest(t + runWay * d, flow).x - c.x) - steep * d) / (0.0007 + 0.06 * d))); } }
      share += k; mean += k * s; square += k * s * s; stand += k * c.x; light += k * lit * max(spot.sun.z - s * runSun, 0.0) / sqrt(1.0 + s * s * run2);
    }
    mean /= share; square /= share; stand /= share; light /= share;
  }
  var sunny = 1.0; if (high_ > 1e-5 && spot.sun.z > 0.0) { sunny = clamp(light * sqrt(1.0 + mean * mean * run2) / max(spot.sun.z - mean * runSun, 0.25 * spot.sun.z + 0.01), 0.0, 1.5); }
  let crest = select(0.4, stand, high_ > 1e-5); var high = pressed.x + TUFT_HIGH * heaped + high_ * (crest - 0.40); var slope = lie.run * mean + swells * mix(0.3, 1.0, pressed.y); var hollow = 0.0; if (rooted) { slope += tuftSlope(o, SAND_LEE); }
  if (trodden) {
    let eps = max(0.45 * foot, 0.0014); let shownTrack = 1.0 - smoothstep(0.03, 0.12, foot);
    slope += (vec2f(trackAt(lie.chart + o + vec2f(eps, 0.0), lie.who).x, trackAt(lie.chart + o + vec2f(0.0, eps), lie.who).x) - pressed.x) / eps * shownTrack; hollow = smoothstep(0.0, 0.03, -pressed.x) * shownTrack;
    if (steep > 0.0 && steep < 2.0) { sunny *= 1.0 - trackShade(lie.chart + o, way, steep, pressed.x, foot, lie.who) * shownTrack; }
  }
  // (the leaves of a tuft are too thin for any shadow map: the ground beside it is in their shade)
  if (gTuftOn > 0.0 && steep > 0.0) { let run = min(1.0 / steep, 2.4); sunny *= 1.0 - gTuftOn * 0.62 * saturate(0.55 * tuftTap(o) + 0.60 * tuftTap(o + way * (0.05 * run)) + 0.45 * tuftTap(o + way * (0.13 * run))); }
  // ---- and what a pixel is too wide for: so steep it is on the whole
  let rippleSteep = 2.2 * full * length(ripples.run); let lostRipple = mix(rippleSteep * rippleSteep, max(square - mean * mean, 0.0) * run2, shown * shown); let wayOf = ripples.run / max(length(ripples.run), 1e-3);
  let lumpSteep = 0.030 * loose; let lostLumps = lumpSteep * lumpSteep * (1.0 - lumpK * lumpK); let lost = lostRipple + lostLumps; let unseen = lostRipple * (1.0 - shown);
  // one sees more of the sides turned to one, and in a low sun some stand in the shade of others
  let turned = unseen * dot(wayOf, spot.sun.xy) * dot(wayOf, spot.eye.xy) + 0.5 * lostLumps * dot(spot.sun.xy, spot.eye.xy);
  let toSun = unseen * dot(wayOf, way) * dot(wayOf, way) + 0.5 * lostLumps; let clear = max(steep, 0.02) / max(sqrt(2.0 * toSun), 1e-3);
  let hidden = select((1.0 - 1.259 * clear + 0.396 * clear * clear) / (3.535 * clear + 2.181 * clear * clear), 0.0, clear > 1.6);
  sunny *= clamp(1.0 + turned / (max(spot.eye.z, 0.22) * max(spot.sun.z, 0.12)), 0.45, 1.5) / (1.0 + hidden);
  // ---- grains: seen one by one at one's feet, further off as a mottling that never quite goes
  var grain = 1.0; var hue = vec3f(1.0); let speck = sandShows(0.0019, foot); let coarse = mix(0.75, 1.25, crest * saturate(rippleHigh * 140.0));
  if (speck > 0.0) {
    let cell = sandCell(seen, tile, vec2i(7, 4), 8u); var close = 9.0; var who = vec4f(0.5); var off_ = vec2f(0.0);
    for (var i = 0; i < 4; i++) {
      let c = vec2i(i & 1, i >> 1u) + select(vec2i(0), vec2i(-1), cell.f < vec2f(0.5)); let h = sandChance((cell.id + c) & vec2i(cell.wrap), 51u); let d = vec2f(c) + 0.12 + 0.76 * h.xy - cell.f; let l = dot(d, d);
      if (l < close) { close = l; who = h; off_ = d; }
    }
    // quartz mostly, some of it stained; here and there a dark one
    let dark = step(0.945, who.z); let amber = step(0.62, who.w) * (1.0 - dark); grain = mix(1.0, mix(0.72 + 0.60 * who.z, 0.34, dark) * (1.12 - 0.75 * close), speck);
    hue = mix(vec3f(1.0), mix(vec3f(1.0), vec3f(1.08, 0.97, 0.80), amber), speck); slope += sandTurned(off_, vec2i(7, 4), 0u) * (0.34 * SAND_TILE / 8.06 * speck * coarse * mix(0.25, 1.0, dry));
  }
  let s0 = sandShows(0.0046, foot); let s1 = sandShows(0.013, foot); let s2 = sandShows(0.047, foot); grain *= 1.0 + 0.10 * pace.z; var bits = 0.0;
  if (s0 > 0.0) { let m = sandWaves(sandCell(seen, tile, vec2i(7, 4), 6u), 55u); slope += sandTurned(m.xy, vec2i(7, 4), 6u) * (0.00019 * s0 * coarse * mix(0.2, 1.0, dry)); grain *= 1.0 + 0.18 * m.z * s0; }
  if (s1 > 0.0) { let m = sandWaves(sandCell(seen, tile, vec2i(5, 3), 5u), 52u); slope += sandTurned(m.xy, vec2i(5, 3), 5u) * (0.00055 * s1 * coarse * mix(0.15, 1.0, dry)); grain *= 1.0 + 0.08 * m.z * s1; bits += m.z * s1; }
  if (s2 > 0.0) { let m = sandWaves(sandCell(seen, tile, vec2i(4, 5), 3u), 53u); slope += sandTurned(m.xy, vec2i(4, 5), 3u) * (0.0018 * s2 * mix(0.12, 1.0, dry) * (1.0 - 0.7 * saturate(rippleHigh * 140.0))); grain *= 1.0 + 0.06 * m.z * s2; bits += 0.35 * m.z * s2; }
  // ---- every tide leaves a line of what it carried, in bows that meet in points towards the sea,
  // and where the last wave went back it cut runnels
  var line = 0.0; var strewn = 0.0;
  if (spot.tide > 0.0 && q > -0.1 && q < 2.4 && fallen > 0.002) {
    let onto = spot.down / climbs;
    for (var i = 0; i < 3; i++) {
      let n = select(select(reach.z - 0.42 * pace.z + 0.06, 0.8 * pace.z + 0.5 * reach.z - 0.05, i == 1), reach.z + 0.30 * pace.z - 0.09, i == 0); let dn = select(select(reachOn - 0.42 * paceOn, 0.8 * paceOn + 0.5 * reachOn, i == 1), reachOn + 0.30 * paceOn, i == 0);
      let own = f32(i); let level = 0.36 + 0.33 * own; let f = q - level - 0.62 * abs(n) + 0.03 * lump.z; let d = abs(f) / max(length(onto + 0.62 * sign(n) * dn), 0.08); let wide = (0.055 + 0.040 * own) * (1.0 + 1.5 * lump.z); let w2 = wide * wide + 0.30 * long * long;
      let whole = smoothstep(-0.22, 0.26, lump.z + pace.z * select(1.0, -1.0, i == 1) + 0.10 * own); line += exp(-d * d / w2) * (wide / sqrt(w2)) * whole * (0.45 + 0.25 * own); strewn += exp(-d * d / 0.045) * whole * (0.25 + 0.38 * own);
    }
    line *= spot.tide * 0.26 * saturate(0.7 + 1.6 * bits); strewn *= spot.tide;   // (a faint stain of dark grains: what lies on it is laid piece by piece, below)
    let cut = packed * spot.tide * smoothstep(0.004, 0.02, fallen) * sandShows(0.09, foot) * (1.0 - smoothstep(0.30, 0.60, bent)) * smoothstep(0.0, 0.10, q) * smoothstep(-0.05, 0.3, reach.z + 0.5 * pace.z);
    if (cut > 0.02) {
      let side = vec2f(-spot.down.y, spot.down.x) / max(fallen, 1e-3); let r = sandForks(seen, tile, vec2i(3, 2), 0u, 61u, 1.0, 1.6, sandOnto(side, vec2i(3, 2)) * 7.0);
      let v = 0.5 + 0.5 * cos(6.2831853 * r.turns); let deep = 0.0022 * cut * r.whole; high -= deep * v * v; slope += r.run * (deep * v * sin(6.2831853 * r.turns) * 6.2831853);
    }
  }
  // ---- shells and grit
  var bit = 0.0; var bitTone = vec3f(0.0); let bitShown = sandShows(0.016, foot) * pressed.y;
  if (bitShown > 0.0 && spot.shells > 0.0) {
    for (var i = 0; i < 2; i++) {
      let m = select(vec2i(9, 5), vec2i(-13, 21), i == 1); let cell = sandCell(seen, tile, m, 0u); let h = sandChance(cell.id, u32(71 + i)); let size = SAND_TILE / length(vec2f(m));
      if (h.w > spot.shells * (0.010 + 0.014 * f32(i) + (0.42 + 0.36 * f32(i)) * strewn)) { continue; }
      let g = sandChance(cell.id, u32(81 + i)); let turn = 6.2831853 * g.x; let e = vec2f(cos(turn), sin(turn)); let d = (cell.f - 0.3 - 0.4 * h.xy) * size; let half = mix(0.16, 0.05, sqrt(h.z)) * size * vec2f(1.0, 0.55 + 0.4 * g.y);
      let u = vec2f(dot(d, e), dot(d, vec2f(-e.y, e.x))) / half; let r = length(u) * (1.0 + 0.16 * sin(3.0 * atan2(u.y, u.x) + 6.3 * g.w) + 0.09 * sin(5.0 * atan2(u.y, u.x) + 6.3 * g.z)); let rim = max(long / half.y, 0.08); let on = (1.0 - smoothstep(1.0 - 0.5 * rim, 1.0 + 0.5 * rim, r)) * bitShown;
      // (it throws its shade over the sand beside it)
      let tall = 0.55 * half.y; let s = d + sandOnto(way, m) * min(tall * 0.6 / max(steep, 0.05), 3.0 * half.x); let us = vec2f(dot(s, e), dot(s, vec2f(-e.y, e.x))) / (half * 1.05);
      sunny *= 1.0 - 0.8 * bitShown * (1.0 - on) * (1.0 - smoothstep(0.7, 1.15, length(us)));
      if (on > 0.0) {
        let pale = mix(mix(vec3f(0.62, 0.57, 0.48), vec3f(0.46, 0.30, 0.20), step(0.7, g.z)), vec3f(0.10, 0.095, 0.09), step(0.84, g.z)) * (0.8 + 0.4 * g.w) * (1.0 - 0.18 * sin(16.0 * u.x) * f32(1 - i));
        bitTone = mix(bitTone, pale, on); bit = max(bit, on); let lean = (e * u.x / half.x + vec2f(-e.y, e.x) * u.y / half.y) * (-tall * min(r, 0.9)); slope = mix(slope, sandTurned(lean * SAND_TILE, m, 0u) / length(vec2f(m)), on); high += tall * on * (1.0 - r * r);
      }
    }
  }
  // crumbs of weed and wood along those lines, a few millimetres each
  if (strewn > 0.04) {
    let show = sandShows(0.007, foot) * pressed.y; let m = vec2i(103, -71); let cell = sandCell(seen, tile, m, 0u); let h = sandChance(cell.id, 91u); let size = SAND_TILE / length(vec2f(m));
    if (show > 0.0 && h.w < 0.62 * strewn * smoothstep(-0.25, 0.25, lump.z + 0.6 * bits)) {
      let g = sandChance(cell.id, 92u); let turn = 6.2831853 * g.x; let e = vec2f(cos(turn), sin(turn)); let half = size * vec2f(mix(0.12, 0.34, g.y * g.y), mix(0.05, 0.12, g.z)); let d = (cell.f - 0.36 - 0.28 * h.xy) * size;
      let u = vec2f(dot(d, e), dot(d, vec2f(-e.y, e.x)) + 0.35 * half.y * sin(3.0 * dot(d, e) / half.x + 6.3 * g.w)) / half; let r = length(u); let rim = max(long / half.y, 0.15); let on = (1.0 - smoothstep(1.0 - 0.5 * rim, 1.0 + 0.5 * rim, r)) * show * (1.0 - bit) * min(1.0, 1.6 * half.y / max(long, 1e-5));
      bitTone = mix(bitTone, mix(vec3f(0.060, 0.043, 0.026), vec3f(0.17, 0.105, 0.05), h.z) * (0.7 + 0.6 * g.w), on / max(on + bit, 1e-3)); bit = max(bit, on); high += 0.4 * half.y * on;
    }
  }
  // ---- wet, and how wet: what stands up dries first. Water stands only where the sea still reaches:
  // a sheet of it along the edge, then between the ripples, and further up nowhere
  let damp = smoothstep(0.08, 0.92, packed + 4.0 * packed * dry * (0.55 * reach.z + 0.22 * pace.z + 0.10 * lump.z - 9.0 * high));
  let level = mix(0.0030, -0.0080, smoothstep(0.02, 0.44, edge)); let still = 0.0010 + 0.004 * smoothstep(0.02, 0.4, foot);
  let film = select(0.0, smoothstep(-still, still, level - high) * spot.tide * (1.0 - smoothstep(0.28, 0.46, edge)) * smoothstep(-0.03, 0.0, spot.rise), spot.tide > 0.0) * (1.0 - bit);
  // ---- its colour: the country's, paler where the wind has sorted it, darker where heavy grains gather
  var tone = spot.tone * (1.0 + 0.24 * land.z + 0.20 * reach.z + 0.13 * pace.z + 0.09 * lump.z) * mix(vec3f(1.0), vec3f(1.05, 1.0, 0.90), saturate(0.5 + 1.6 * land.z));
  tone *= mix(1.0, 0.88 + 0.24 * crest, saturate(rippleHigh * 140.0) * shown * pressed.y); tone *= mix(vec3f(1.0), vec3f(0.58, 0.54, 0.49), saturate(line)); tone *= 1.0 - 0.07 * packed * smoothstep(0.0, 0.4, reach.z);
  tone *= grain * hue;
  // round a tuft lies what it has dropped, in crumbs, more and more of it towards the stems
  if (heaped > 0.0) { let tap = tuftTap(o) * gTuftOn; let fallen_ = smoothstep(0.30, 0.95, tap + 1.1 * bits); tone = mix(tone, dot(tone, vec3f(0.21, 0.72, 0.07)) * vec3f(0.92, 0.70, 0.42), 0.75 * fallen_); }
  // (water between the grains lets the light in deeper, and less of it finds its way out)
  let soaked = tone * vec3f(0.53, 0.485, 0.43); tone = mix(tone, soaked, max(damp, film));
  tone = mix(tone, bitTone * mix(1.0, 0.8, damp), bit);
  // a hollow sees less of the sky
  out.sky = 1.0 - 0.28 * (1.0 - smoothstep(0.0, 0.42, crest)) * smoothstep(0.0015, 0.007, high_) - 0.40 * hollow - 0.14 * heaped - 0.30 * saturate(0.8 * lost);
  slope *= 1.0 - film; let rough = mix(mix(0.92, mix(0.60, 0.38, 1.0 - smoothstep(0.02, 0.38, bent)), damp * damp), 0.09, film); let rest = lost * (1.0 - film) * mix(1.0, 0.35, damp);
  out.colour = tone; out.rough = sqrt(sqrt(min(rough * rough * rough * rough + 2.0 * rest, 1.0))); out.slope = slope; out.sun = mix(sunny, 1.0, film); out.film = film; out.high = high;
  return out;
}
`;
