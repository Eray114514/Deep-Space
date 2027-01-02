// What feet and pads have pressed into sand, dust and snow (src/ground-tracks.js),
// as a height of the ground: every ground that keeps it adds this to its own before
// it asks where a look meets it, how it slopes and what throws a shadow on it.
//
// Places are metres along the chart of the scans (terrain-detail-frame.js) from
// under the eye. A table of cells says which prints reach into each, newest first,
// so that a pixel looks at one entry of it and, where nobody has been, at nothing.
export const TRACK_CAP = 240, TRACK_SIDE = 16, TRACK_CELL = 0.8, TRACK_SLOTS = 8;
// a length of rut is told in steps of half its length, metres; from how many on the number says which ends are open; how far one lies over the next; and the radius of the wheel that made it
export const RUT_STEP = 0.02, RUT_ENDS = 128, RUT_LAP = 0.03, WHEEL = 0.62;
// Half as wide as this is what presses it in: a tyre, with its lugs, or one of the smooth ones a board leaves
export const RUT_WIDE = [0.185, 0.040, 0.075, 0.125, 0.19, 0.30, 0.46, 0.66], RUT_KIND = 4 * RUT_ENDS, RUT_NEXT = 8 * RUT_KIND, RUT_KNOBS = 8 * RUT_NEXT;     // (as wide as the one at its beginning, as the other at its end; and with the knobs of a bicycle's tyre in it)
// and the smooth ones go over into each other: how far past each other they lie, how much of that they fade in, and how much more to a metre of width
export const RUT_FADE = 0.10, RUT_LEAN = 0.2;
export const TRACK_LAYOUT = [
  // where, and how the print points times how deep it is, in metres (of a pad: how deep, and its radius)
  ['uTrackAt', `array<vec4f, ${TRACK_CAP}>`],
  // four to one: which foot by its sign and by its size how sharp the edge is, 0.1 to 1; over 2 a round pad; over 4 a length of rut: the steps of half its length more, which ends are open, how wide at its beginning and at its end, and nine tenths of how sharp it is
  ['uTrackKind', `array<vec4f, ${TRACK_CAP / 4}>`],
  ['uTrackCells', `array<vec4u, ${TRACK_SIDE * TRACK_SIDE / 2}>`],
  ['uTrackCount', 'f32'],
];
export const TRACK_WGSL = /* wgsl */`
const TRACK_RIM = 0.014;    // metres over the ground that a print has thrown up at most,
const TRACK_PIT = 0.046;    // and how deep it goes, but for deep snow
// Metres along the chart from this pixel to the next, for whoever asks: what is narrower than that it sees
// only as much of as it covers. Left at nothing a tyre's mark far off is a row of black dots.
var<private> gTrackDx: vec2f; var<private> gTrackDy: vec2f;
fn trackList(p: vec2f) -> vec2u {
  if (U.uTrackCount < 0.5) { return vec2u(0u); }
  let c = vec2i(floor(p / ${TRACK_CELL})) & vec2i(${TRACK_SIDE - 1}); let i = u32(c.y * ${TRACK_SIDE} + c.x); let two = U.uTrackCells[i >> 1u];
  return select(two.xy, two.zw, (i & 1u) == 1u);
}
fn trackDeepest(who: vec2u) -> f32 {
  var most = 0.0;
  for (var i = 0u; i < ${TRACK_SLOTS}u; i++) {
    let k = (who[i >> 2u] >> (8u * (i & 3u))) & 255u; if (k == 0u) { break; }
    let at = U.uTrackAt[k - 1u]; let kind = U.uTrackKind[(k - 1u) >> 2u][(k - 1u) & 3u]; most = max(most, select(length(at.zw), at.z, kind > 1.5 && kind < 3.95));
  }
  return most;
}
fn trackHalf(kind: f32, at: vec4f, d: vec2f) -> f32 {
  let n = u32(kind - 4.0); if (n < ${RUT_KIND}u) { return ${RUT_WIDE[0].toFixed(3)}; }
  let w = array<f32, 8>(${RUT_WIDE.map((w) => w.toFixed(3)).join(', ')}); let a = w[(n / ${RUT_KIND}u) & 7u]; let b = w[(n / ${RUT_NEXT}u) & 7u]; let long = f32(n & ${RUT_ENDS - 1}u) * ${RUT_STEP}; let run = dot(d, at.zw) / max(length(at.zw), 1e-5) + long;
  let from_ = ${RUT_FADE.toFixed(2)} + ${RUT_LEAN} * a; let to = 2.0 * long - ${RUT_FADE.toFixed(2)} - ${RUT_LEAN} * b; let t = saturate((run - from_) / max(to - from_, 0.02)); return mix(a, b, t * t * (3.0 - 2.0 * t));
}
fn trackSmooth(kind: f32) -> bool { return u32(kind - 4.0) >= ${RUT_KIND}u; }
// How long a board's mark takes to run out at an open end: as far as the board lies over it, along it or across.
fn trackEnd(half_: f32) -> f32 { return mix(0.75, 0.26, smoothstep(0.20, 0.50, half_)); }
// A length of rut: how far on from where the wheel stood at its beginning, how far aside, how deep there, and which part of its
// whole depth that is: an open end runs out as round as the wheel, and less far under its shoulders. torn: how much shorter still
fn trackRut(at: vec4f, kind: f32, d: vec2f, torn: f32) -> vec4f {
  let n = u32(kind - 4.0); let long = f32(n & ${RUT_ENDS - 1}u) * ${RUT_STEP}; let deep = length(at.zw); let e = at.zw / max(deep, 1e-5); let run = dot(d, e) + long; if (run < 0.0 || run > 2.0 * long) { return vec4f(0.0, 9.0, 0.0, 0.0); }
  let open = vec2<bool>((n & ${RUT_ENDS}u) != 0u, (n & ${2 * RUT_ENDS}u) != 0u); let ends = select(vec2f(9.0), vec2f(run, 2.0 * long - run), open); let round_ = sqrt(max(${2 * WHEEL} * deep, 1e-6)); let v = dot(d, vec2f(-e.y, e.x)); let aside = v * 0.185 / trackHalf(kind, at, d); let t = saturate((min(ends.x, ends.y) - torn) / round_ - 11.0 * aside * aside);
  // (where one goes over into the next neither has an end to be seen)
  var part = t * (2.0 - t); if (trackSmooth(kind)) { let out_ = saturate((min(ends.x, ends.y) - torn) / min(trackEnd(trackHalf(kind, at, d)), 2.0 * long)); part = out_ * out_ * (3.0 - 2.0 * out_); let fade = clamp(select(vec2f(run, 2.0 * long - run) / ${RUT_FADE.toFixed(2)}, vec2f(1.0), open), vec2f(0.0), vec2f(1.0)); let f = min(fade.x, fade.y); part *= f * f * (3.0 - 2.0 * f); }
  return vec4f(run - select(${RUT_LAP}, round_, open.x), v, vec2f(deep, 1.0) * part);
}
// How high the ground stands there, and how much is left of what lay on it before
fn trackAt(p: vec2f, who: vec2u) -> vec2f {
  var high = 0.0; var left = 1.0;
  for (var i = 0u; i < ${TRACK_SLOTS}u; i++) {
    let k = (who[i >> 2u] >> (8u * (i & 3u))) & 255u; if (k == 0u) { break; }
    let at = U.uTrackAt[k - 1u]; let kind = U.uTrackKind[(k - 1u) >> 2u][(k - 1u) & 3u]; let d = p - at.xy;
    var edge = 9.0; var deep = at.z; var crisp = saturate(abs(kind)); var floor_ = 1.0; var behind = 0.0; var whole = 1.0; var wide = min(length(gTrackDx), length(gTrackDy));
    if (kind > 3.9) {
      let rut = trackRut(at, kind, d, 0.0); let u = rut.x; let v = rut.y; deep = rut.z; whole = rut.w; if (deep <= 0.0) { continue; }
      let half_ = trackHalf(kind, at, d); crisp = fract(kind) / 0.9; edge = abs(v) - half_; let own = 3.0 * v;
      let on = normalize(at.zw); wide = length(vec2f(dot(vec2f(-on.y, on.x), gTrackDx), dot(vec2f(-on.y, on.x), gTrackDy))); deep *= min(1.0, 2.0 * half_ / max(wide, 1e-5));
      edge += (1.0 - crisp) * 0.006 * (sin(23.0 * u + own) + 0.6 * sin(51.0 * u - 1.7 * own));
      // the lugs: two rows of slanting blocks and a broken line down the middle
      let row = abs(fract((u - 0.55 * abs(v) + 0.055 * step(0.0, v)) / 0.118) - 0.5); let gap = abs(abs(v) - 0.055);
      floor_ = 0.74 + 0.42 * smoothstep(0.13, 0.13 + mix(0.22, 0.07, crisp), row) * smoothstep(0.004, 0.004 + mix(0.03, 0.010, crisp), gap);
      floor_ = mix(floor_, 0.92, smoothstep(0.03, 0.09, max(wide, length(vec2f(dot(on, gTrackDx), dot(on, gTrackDy)))))); if (trackSmooth(kind)) { floor_ = 1.0; }
      // a bicycle's: blocks down the middle and others at the shoulders. Some have taken well and some not at all, and the
      // ground has run back at the edges: every one of them as sharp as the next, it was the chain of a machine
      if (u32(kind - 4.0) >= ${RUT_KNOBS}u) {
        crisp = min(crisp, 0.52); let soft = mix(0.30, 0.18, crisp); let seen = 1.0 - smoothstep(0.011, 0.030, max(wide, length(vec2f(dot(on, gTrackDx), dot(on, gTrackDy)))));
        let side = abs(v); let a = u / 0.056 + 1.6 * side; let b = u / 0.056 + 0.5 + 0.18 * step(0.0, v);
        let took = fract(sin(vec2f(floor(a), floor(b) + select(23.0, 57.0, v > 0.0)) * 12.9898) * 43758.5453);
        let mid = smoothstep(0.14, 0.14 + soft, 0.5 - abs(fract(a) - 0.5)) * (1.0 - smoothstep(0.011, 0.021, side)) * (0.25 + 0.75 * smoothstep(0.12, 0.5, took.x));
        let out_ = smoothstep(0.16, 0.16 + soft, 0.5 - abs(fract(b) - 0.5)) * (0.2 + 0.8 * smoothstep(0.2, 0.6, took.y)); let shoulder = smoothstep(0.017, 0.027, side);
        floor_ = mix(0.90, 0.82 + 0.24 * max(mid, out_ * shoulder), seen); edge += seen * 0.006 * (1.0 - out_) * shoulder;
        edge += 0.0052 * sin(31.0 * u + 2.0 * own) * sin(12.7 * u - own) + 0.0034 * sin(71.0 * u + 11.0 * own) * sin(23.0 * u + 5.0 * own) + 0.0016 * sin(139.0 * u + 31.0 * v); deep *= 0.86 + 0.22 * sin(4.3 * u) * sin(11.0 * u);
      }
      // in deep snow the lugs are no deeper, and lumps have come down off the walls
      let sunk = smoothstep(0.045, 0.09, deep); floor_ = mix(floor_, 1.0 + (floor_ - 1.0) * 0.032 / max(deep, 0.032), sunk);
      edge += sunk * (0.012 * sin(9.0 * u + own) * sin(17.0 * v + 2.0 * own) + 0.006 * sin(41.0 * u - 23.0 * v + own));
    }
    else if (kind > 1.5) { crisp = saturate(kind - 2.0); edge = length(d) - at.w; }
    else {
      if (dot(d, d) > 0.080) { continue; }
      deep = length(at.zw); let e = at.zw / max(deep, 1e-5); let u = dot(d, e); let v = dot(d, vec2f(-e.y, e.x)) * sign(kind);
      // the ball of the foot and the heel, and the narrower part between them
      let ball = (length(vec2f((u - 0.052) / 0.098, (v - 0.004) / 0.049)) - 1.0) * 0.046; let heel = (length(vec2f((u + 0.094) / 0.058, (v + 0.002) / 0.037)) - 1.0) * 0.036;
      let join = max(0.052 - abs(ball - heel), 0.0) / 0.052; edge = min(ball, heel) - join * join * 0.013;
      // loose sand has run back into it, and leaves no straight edge
      let own = f32(k) * 1.7; edge += (1.0 - crisp) * (0.0026 * (sin(43.0 * u + own) * sin(51.0 * v + 2.3 * own) + 0.5 * sin(97.0 * u - 61.0 * v + own)) - 0.010);
      // the toes push off and the heel comes down: both deeper than the middle; firm ground shows the sole
      floor_ = 0.80 + 0.35 * smoothstep(0.0, 0.11, abs(u + 0.02)) + 1.1 * u;
      let bar = abs(fract(u / 0.0235 + 9.0 * abs(v)) - 0.5); floor_ -= 0.26 * smoothstep(0.45, 0.85, crisp) * smoothstep(0.20, 0.32, bar) * (1.0 - smoothstep(-0.012, -0.004, edge));
      behind = saturate(-u * 7.0);
      let sunk = smoothstep(0.050, 0.095, deep);
      if (sunk > 0.0) {
        // Over the ankle there is no sole to be seen: a hole as wide as the leg moved in it, its walls
        // broken, that the toes are dragged out of at the front with some of the snow before them
        let hole = length(vec2f(max(abs(u - 0.018) - 0.098, 0.0), v)) - 0.066 + 0.0065 * sin(29.0 * u + own) * sin(37.0 * v + 2.3 * own) + 0.0035 * sin(71.0 * u - 53.0 * v + own);
        let out_ = smoothstep(0.035, 0.175, u); let lumps = 0.5 + 0.5 * sin(47.0 * u + 3.0 * own) * sin(61.0 * v - own);
        edge = mix(edge, hole, sunk); floor_ = mix(floor_, (1.0 - 0.62 * out_ * out_) * (1.0 - 0.13 * lumps) + 0.10 * smoothstep(-0.03, -0.12, u) * lumps, sunk); behind = mix(behind, saturate((u - 0.05) * 9.0), sunk);
      }
    }
    if (edge > 0.085) { continue; }
    let steep = smoothstep(0.050, 0.095, deep) * step(crisp, 0.99); let wall = max(mix(mix(0.046, 0.0065, crisp), 0.030, steep), 0.6 * wide); let pressed = 1.0 - smoothstep(-wall, 0.35 * wall, edge);
    let off_ = (edge - max(mix(mix(0.021, 0.009, crisp), 0.030, steep), 0.5 * wide)) / max(mix(mix(0.019, 0.0085, crisp), 0.024, steep), 0.5 * wide); let rim = exp(-off_ * off_) * mix(mix(0.34, 0.16, crisp), 0.10, steep) * (0.75 + 0.6 * behind);
    let own_ = saturate(deep / 0.004) * whole; high += left * deep * (rim * (1.0 - pressed) - floor_ * pressed); left *= 1.0 - own_ * (1.0 - smoothstep(0.006, 0.048, edge));
  }
  return vec2f(high, left);
}
// The same for ground that has no height of its own to go with it: snow, and the
// dust of a world without air. shift: how far along the chart the look meets it.
struct Track { slope: vec2f, sun: f32, sky: f32, high: f32, left: f32, shift: vec2f, blue: f32 }
fn trackSeen(p: vec2f, eye: vec3f, sun: vec3f, foot: f32, away: f32) -> Track {
  var out = Track(vec2f(0.0), 1.0, 1.0, 0.0, 1.0, vec2f(0.0), 0.0); let who = trackList(p); if (who.x == 0u || foot > 0.12) { return out; }
  // (what lies under the ankle needs a finer look, and is still a hole from farther off)
  let most = trackDeepest(who); let snowy = smoothstep(0.050, 0.095, most); let brim = mix(TRACK_RIM, 0.028, snowy); let pit = mix(TRACK_PIT, 1.20 * most + 0.004, snowy);
  let near = 1.0 - smoothstep(mix(3.2, 14.0, snowy), mix(4.4, 24.0, snowy), away); var at = p;
  if (near > 0.0) {
    let lean = eye.xy / max(eye.z, 0.10) * near; var y = brim; var over = y - trackAt(p + lean * y, who).x; var z = 0.0; var met = false;
    let steps = select(8, i32(clamp(ceil((brim + pit) * max(length(lean), 1.0) / 0.020), 10.0, 26.0)), snowy > 0.0);
    for (var i = 1; i <= steps; i++) { let next = mix(brim, -pit, f32(i) / f32(steps)); let gap = next - trackAt(p + lean * next, who).x; if (gap > 0.0) { y = next; over = gap; continue; }
      // (a wall as steep as these are would show the steps it was found in)
      var b = next; var under = gap; for (var k = 0; k < 2 && snowy > 0.0; k++) { let m = mix(y, b, clamp(over / max(over - under, 1e-6), 0.1, 0.9)); let g = m - trackAt(p + lean * m, who).x; if (g > 0.0) { y = m; over = g; } else { b = m; under = g; } }
      z = mix(y, b, over / max(over - under, 1e-6)); met = true; break; }
    if (met) { at = p + lean * z; } out.shift = at - p;
  }
  let here = trackAt(at, who); let eps = max(0.45 * foot, 0.0016); let shown = 1.0 - smoothstep(0.03, 0.12, foot);
  out.high = here.x; out.left = here.y; out.slope = (vec2f(trackAt(at + vec2f(eps, 0.0), who).x, trackAt(at + vec2f(0.0, eps), who).x) - here.x) / eps * shown;
  out.sky = 1.0 - 0.42 * shown * smoothstep(0.0, mix(0.03, 0.14, snowy), -here.x); out.blue = snowy * shown * smoothstep(0.01, 0.13, -here.x);
  let run = max(length(sun.xy), 0.02); let steep = sun.z / run; if (steep > 0.0 && steep < mix(2.0, 5.0, snowy) && here.x < brim) { out.sun = 1.0 - trackShade(at, sun.xy / run, steep, here.x, foot, who) * shown; }
  return out;
}
fn trackShade(at: vec2f, way: vec2f, steep: f32, high: f32, foot: f32, who: vec2u) -> f32 {
  let end = min((TRACK_RIM - high) / max(steep, 0.06), 0.40); var shade = 0.0;
  for (var i = 1; i <= 6; i++) { let q = f32(i) / 6.0; let t = end * q * q; shade = max(shade, (trackAt(at + way * t, who).x - high - steep * t) / (0.0014 + 0.03 * t + 0.10 * foot)); }
  return saturate(shade);
}
`;
