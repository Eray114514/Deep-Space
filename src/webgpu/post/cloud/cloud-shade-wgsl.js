// Reading the charts that CloudShade keeps: how much of the light of a star the clouds
// let through to the land and the sea. Square charts lie inside each other round the
// place below the eye, each with cells twice as wide as those of the one within. The
// cells are fixed to the clouds, not to the star or to the eye. A chart that is drawn
// again has the same edges in the same cells, and a shadow goes on smoothly from one
// version to the next instead of falling to other cells each time.
export const shadeSide = 1024;
export const shadeSlots = 7;
// Metres across a cell of the finest chart there may be.
export const shadeCell = 24;
// Of the optical depth of a cloud, the part that turns light far enough out of its way
// for the ground to miss it. The droplets throw the most of it nearly straight on.
export const shadeLoss = 0.28;

export const cloudShadeLayout = [
  // Of each chart: its axes in the frame of the planet, with the metres across a cell,
  // the share that it takes and how far it has gone over from one version to the next;
  // the corners of the two, in cells; the layers that they are on.
  ['uShadeCharts', `array<vec4f, ${shadeSlots * 5}>`],
  // Radius of the shell that they show the light on. 0: there is nothing to read.
  ['uShadeShell', 'f32'],
  // The map of all that is in view, for what lies beyond the charts and for the eye
  // too high above them: its axes, its middle and half its width. 0: there is none.
  ['uShadeWideX', 'vec3f'], ['uShadeWideY', 'vec3f'], ['uShadeWide', 'vec3f'],
];

export const cloudShadeWGSL = /* wgsl */`
const SHADE_SIDE: f32 = ${shadeSide}.0;
// The part of the light of a star that comes through to p. The footprint of the pixel
// on the ground is so many metres across and as long as the vector tells.
fn cloudShade(charts: texture_2d_array<f32>, linear: sampler, p: vec3f, star: vec3f, across: f32, along: vec3f) -> f32 {
  let shell = U.uShadeShell;
  if (shell <= 0.0) { return 1.0; }
  // All that lies on one ray of light has the same shadow. It is written down where the
  // ray passes the middle of the clouds: that place moves with the star by itself.
  let r = length(p);
  let b = dot(p, star);
  let u = normalize(p + star * (sqrt(max(0.0, b * b + (shell - r) * (shell + r))) - b));
  let wide = max(0.8 * across, 0.25 * length(along));
  var light = 0.0;
  var rest = 1.0;
  for (var i = 0u; i < ${5 * shadeSlots}u && rest > 0.004; i += 5u) {
    let east = U.uShadeCharts[i];
    let north = U.uShadeCharts[i + 1u];
    let up = U.uShadeCharts[i + 2u];
    let facing = dot(u, up.xyz);
    if (north.w <= 0.0 || facing < 0.2) { continue; }
    // Cells that a pixel spans several of are left to the next chart.
    let fit = max(1.0 - smoothstep(1.0, 2.0, wide / east.w), U.uShadeCharts[i + 4u].z);
    if (fit <= 0.0) { continue; }
    let scale = 2.0 * shell / (east.w * (1.0 + facing));
    let cells = vec2f(dot(u, east.xyz), dot(u, north.xyz)) * scale;
    let corners = U.uShadeCharts[i + 3u];
    let now = cells - corners.zw;
    let room = min(min(now.x, now.y), SHADE_SIDE - max(now.x, now.y));
    if (room < 2.0) { continue; }
    let before = cells - corners.xy;
    let known = min(min(before.x, before.y), SHADE_SIDE - max(before.x, before.y)) > 1.0;
    let turn = select(1.0, up.w, known);
    let layers = vec2i(U.uShadeCharts[i + 4u].xy);
    let reach = vec2f(dot(along, east.xyz), dot(along, north.xyz)) * (scale / shell);
    var seen = 0.0;
    for (var k = 0; k < 4; k++) {
      let off = reach * (0.25 * f32(k) - 0.375);
      seen += mix(textureSampleLevel(charts, linear, (before + off) / SHADE_SIDE, layers.x, 0.0).r,
        textureSampleLevel(charts, linear, (now + off) / SHADE_SIDE, layers.y, 0.0).r, turn);
    }
    let share = rest * north.w * fit * smoothstep(2.0, 0.08 * SHADE_SIDE, room);
    light += share * 0.25 * seen;
    rest -= share;
  }
  if (rest <= 0.004) { return light / (1.0 - rest); }
  var seen = 1.0;
  if (U.uShadeWide.z > 0.0) {
    let half = 0.5 / U.uShadeWide.z;
    let q = u * shell;
    let uv = (vec2f(dot(q, U.uShadeWideX), dot(q, U.uShadeWideY)) - U.uShadeWide.xy) * half + 0.5;
    let rim = min(min(uv.x, uv.y), 1.0 - max(uv.x, uv.y));
    if (rim > 0.0) {
      let reach = vec2f(dot(along, U.uShadeWideX), dot(along, U.uShadeWideY)) * half;
      var sum = 0.0;
      for (var k = 0; k < 4; k++) {
        sum += textureSampleLevel(charts, linear, uv + reach * (0.25 * f32(k) - 0.375), ${3 * shadeSlots}, 0.0).r;
      }
      seen = mix(1.0, 0.25 * sum, smoothstep(0.0, 0.08, rim));
    }
  }
  return light + rest * seen;
}
`;
