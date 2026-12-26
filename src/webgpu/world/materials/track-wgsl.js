// What feet and pads have pressed into sand, dust and snow (src/ground-tracks.js),
// as a height of the ground: every ground that keeps it adds this to its own before
// it asks where a look meets it, how it slopes and what throws a shadow on it.
//
// Places are metres along the chart of the scans (terrain-detail-frame.js) from
// under the eye. A table of cells says which prints reach into each, newest first,
// so that a pixel looks at one entry of it and, where nobody has been, at nothing.
export const TRACK_CAP = 240, TRACK_SIDE = 16, TRACK_CELL = 0.8, TRACK_SLOTS = 8;
export const TRACK_LAYOUT = [
  // where, and how the print points times how deep it is, in metres (of a pad: how deep, and its radius)
  ['uTrackAt', `array<vec4f, ${TRACK_CAP}>`],
  // four to one: which foot by its sign and by its size how sharp the edge is, 0.1 to 1; over 2 a round pad; over 4 a length of rut: twenty times half its length more, and nine tenths of how sharp it is
  ['uTrackKind', `array<vec4f, ${TRACK_CAP / 4}>`],
  ['uTrackCells', `array<vec4u, ${TRACK_SIDE * TRACK_SIDE / 2}>`],
  ['uTrackCount', 'f32'],
];
export const TRACK_WGSL = /* wgsl */`
const TRACK_RIM = 0.014;    // metres over the ground that a print has thrown up at most,
const TRACK_PIT = 0.046;    // and how deep it goes
fn trackList(p: vec2f) -> vec2u {
  if (U.uTrackCount < 0.5) { return vec2u(0u); }
  let c = vec2i(floor(p / ${TRACK_CELL})) & vec2i(${TRACK_SIDE - 1}); let i = u32(c.y * ${TRACK_SIDE} + c.x); let two = U.uTrackCells[i >> 1u];
  return select(two.xy, two.zw, (i & 1u) == 1u);
}
// How high the ground stands there, and how much is left of what lay on it before
fn trackAt(p: vec2f, who: vec2u) -> vec2f {
  var high = 0.0; var left = 1.0;
  for (var i = 0u; i < ${TRACK_SLOTS}u; i++) {
    let k = (who[i >> 2u] >> (8u * (i & 3u))) & 255u; if (k == 0u) { break; }
    let at = U.uTrackAt[k - 1u]; let kind = U.uTrackKind[(k - 1u) >> 2u][(k - 1u) & 3u]; let d = p - at.xy;
    var edge = 9.0; var deep = at.z; var crisp = saturate(abs(kind)); var floor_ = 1.0; var behind = 0.0;
    if (kind > 3.9) {
      let long = floor(kind - 4.0) * 0.05; deep = length(at.zw); let e = at.zw / max(deep, 1e-5); let u = dot(d, e); let v = dot(d, vec2f(-e.y, e.x));
      if (abs(u) > long) { continue; }
      crisp = fract(kind) / 0.9; edge = abs(v) - 0.185; let own = dot(p, vec2f(7.1, 5.3));
      edge += (1.0 - crisp) * 0.006 * (sin(23.0 * u + own) + 0.6 * sin(51.0 * u - 1.7 * own));
      // the lugs: two rows of slanting blocks and a broken line down the middle
      let row = abs(fract((u - 0.55 * abs(v) + 0.055 * step(0.0, v)) / 0.118) - 0.5); let gap = abs(abs(v) - 0.055);
      floor_ = 0.74 + 0.42 * smoothstep(0.13, 0.13 + mix(0.22, 0.07, crisp), row) * smoothstep(0.004, 0.004 + mix(0.03, 0.010, crisp), gap);
    }
    else if (kind > 1.5) { crisp = saturate(kind - 2.0); edge = length(d) - at.w; }
    else {
      if (dot(d, d) > 0.056) { continue; }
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
    }
    if (edge > 0.085) { continue; }
    let wall = mix(0.046, 0.0065, crisp); let pressed = 1.0 - smoothstep(-wall, 0.35 * wall, edge);
    let off_ = (edge - mix(0.021, 0.009, crisp)) / mix(0.019, 0.0085, crisp); let rim = exp(-off_ * off_) * mix(0.34, 0.16, crisp) * (0.75 + 0.6 * behind);
    let own_ = saturate(deep / 0.004); high += left * deep * (rim * (1.0 - pressed) - floor_ * pressed); left *= 1.0 - own_ * (1.0 - smoothstep(0.006, 0.048, edge));
  }
  return vec2f(high, left);
}
// The same for ground that has no height of its own to go with it: snow, and the
// dust of a world without air. shift: how far along the chart the look meets it.
struct Track { slope: vec2f, sun: f32, sky: f32, high: f32, left: f32, shift: vec2f }
fn trackSeen(p: vec2f, eye: vec3f, sun: vec3f, foot: f32, away: f32) -> Track {
  var out = Track(vec2f(0.0), 1.0, 1.0, 0.0, 1.0, vec2f(0.0)); let who = trackList(p); if (who.x == 0u || foot > 0.12) { return out; }
  let near = 1.0 - smoothstep(3.2, 4.4, away); var at = p;
  if (near > 0.0) {
    let lean = eye.xy / max(eye.z, 0.10) * near; var y = TRACK_RIM; var over = y - trackAt(p + lean * y, who).x; var z = 0.0; var met = false;
    for (var i = 1; i <= 8; i++) { let next = mix(TRACK_RIM, -TRACK_PIT, f32(i) / 8.0); let gap = next - trackAt(p + lean * next, who).x; if (gap <= 0.0) { z = mix(y, next, over / max(over - gap, 1e-6)); met = true; break; } y = next; over = gap; }
    if (met) { at = p + lean * z; } out.shift = at - p;
  }
  let here = trackAt(at, who); let eps = max(0.45 * foot, 0.0016); let shown = 1.0 - smoothstep(0.03, 0.12, foot);
  out.high = here.x; out.left = here.y; out.slope = (vec2f(trackAt(at + vec2f(eps, 0.0), who).x, trackAt(at + vec2f(0.0, eps), who).x) - here.x) / eps * shown;
  out.sky = 1.0 - 0.42 * shown * smoothstep(0.0, 0.03, -here.x);
  let run = max(length(sun.xy), 0.02); let steep = sun.z / run; if (steep > 0.0 && steep < 2.0 && here.x < TRACK_RIM) { out.sun = 1.0 - trackShade(at, sun.xy / run, steep, here.x, foot, who) * shown; }
  return out;
}
fn trackShade(at: vec2f, way: vec2f, steep: f32, high: f32, foot: f32, who: vec2u) -> f32 {
  let end = min((TRACK_RIM - high) / max(steep, 0.06), 0.40); var shade = 0.0;
  for (var i = 1; i <= 6; i++) { let q = f32(i) / 6.0; let t = end * q * q; shade = max(shade, (trackAt(at + way * t, who).x - high - steep * t) / (0.0014 + 0.03 * t + 0.10 * foot)); }
  return saturate(shade);
}
`;
