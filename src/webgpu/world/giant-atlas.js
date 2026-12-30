// The clouds of a giant, from its winds.
//
// Every giant has its own weather worked out once, on the graphics card, on the six faces
// of a cube: a shallow layer of gas under the jets that giant-climate.js lays down (one
// and a half layers, quasi-geostrophic). Where neighbouring jets shear past one another the
// layer curls up by itself, eddies pair and tear, and the storms of giant-weather.js are
// held in their places among them. What is seen is dye carried through all that: the tone
// of the belts, their hue, the height of the cloud tops and young white cloud. So a whorl
// has the shape its neighbours gave it, and no two are the same.
//
// Two pictures come out of it. map: tone, relief, hue, white cloud. wind: which way and
// how fast the gas goes (tangent, body axes) and how it turns, from which the materials
// draw threads finer than the map.
import * as THREE from 'three';
import { JET_CELLS } from '../../giant-climate.js';
import { GIANT_VORTICES, GiantWeather } from '../../giant-weather.js';

const WIND = 512, DYE = 1024, LEVELS = 6, HALF = 'rgba16float';
const SPIN_UP = 340, DYE_STEPS = 560;            // steps before the dye goes in, and with it
export const SMALL = { wind: 256, dye: 512 };    // for a slow card: an eighth of the work
const KEPT = 4, REACH = 500;                     // giants with their clouds on the card; how many radii off one is worth it
const CHART = 512, CHARTS = 6;                   // a face of the chart's copy; how many of those are kept
const HEAD = 24, F = HEAD + GIANT_VORTICES * 12;

const head = /* wgsl */`
struct Law {
  dt: f32, cell: f32, deform: f32, steep: f32,
  step: f32, seed: f32, unrest: f32, sprays: f32,
  reds: f32, dye: f32, phase: f32, hexagon: f32,
  drag: f32, stir: f32, sharp: f32, poleSpin: f32,
  contrast: f32, ice: f32, pace: f32, spare: f32,
  spare2: vec4f,          // (pace: how many steps of the full grid one step here stands for)
  storms: array<array<vec4f, 3>, ${GIANT_VORTICES}>,       // axis, half length; aspect, spin, strength, seed; tone, hue, white, relief
}
@group(0) @binding(0) var<uniform> law: Law;
fn facing(p: vec2f, face: u32) -> vec3f {                  // p: -1 to 1, right and down on the face
  switch face {
    case 0u: { return vec3f(1.0, -p.y, -p.x); } case 1u: { return vec3f(-1.0, -p.y, p.x); }
    case 2u: { return vec3f(p.x, 1.0, p.y); } case 3u: { return vec3f(p.x, -1.0, -p.y); }
    case 4u: { return vec3f(p.x, -p.y, 1.0); } default: { return vec3f(-p.x, -p.y, -1.0); }
  }
}
fn direction(id: vec3u, size: f32) -> vec3f { return normalize(facing((vec2f(id.xy) + 0.5) * 2.0 / size - 1.0, id.z)); }
struct Spot { face: u32, at: vec2f }
fn spot(d: vec3f) -> Spot {
  let a = abs(d);
  if (a.x >= a.y && a.x >= a.z) { return Spot(select(1u, 0u, d.x > 0.0), vec2f(select(d.z, -d.z, d.x > 0.0), -d.y) / a.x); }
  if (a.y >= a.z) { return Spot(select(3u, 2u, d.y > 0.0), vec2f(d.x, select(-d.z, d.z, d.y > 0.0)) / a.y); }
  return Spot(select(5u, 4u, d.z > 0.0), vec2f(select(-d.x, d.x, d.z > 0.0), -d.y) / a.z);
}
// Nine looks for a Catmull-Rom of sixteen texels; past the rim of a face they fall on the next.
fn crisp(from_: texture_cube<f32>, soft: sampler, d: vec3f, size: f32) -> vec4f {
  let s = spot(d); let x = (s.at * 0.5 + 0.5) * size; let mid = floor(x - 0.5) + 0.5; let f = x - mid;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f)); let w1 = 1.0 + f * f * (-2.5 + 1.5 * f); let w2 = f * (0.5 + f * (2.0 - 1.5 * f)); let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2; let k = 2.0 / size;
  let p0 = (mid - 1.0) * k - 1.0; let p1 = (mid + w2 / w12) * k - 1.0; let p2 = (mid + 2.0) * k - 1.0;
  var c = textureSampleLevel(from_, soft, facing(p1, s.face), 0.0) * w12.x * w12.y;
  c += textureSampleLevel(from_, soft, facing(vec2f(p0.x, p1.y), s.face), 0.0) * w0.x * w12.y;
  c += textureSampleLevel(from_, soft, facing(vec2f(p2.x, p1.y), s.face), 0.0) * w3.x * w12.y;
  c += textureSampleLevel(from_, soft, facing(vec2f(p1.x, p0.y), s.face), 0.0) * w12.x * w0.y;
  c += textureSampleLevel(from_, soft, facing(vec2f(p1.x, p2.y), s.face), 0.0) * w12.x * w3.y;
  return c / (w12.x * w12.y + (w0.x + w3.x) * w12.y + w12.x * (w0.y + w3.y));
}
fn chance(p: vec3f) -> vec4f {
  var q = fract(p.xyzx * vec4f(0.1031, 0.1030, 0.0973, 0.1099)); q += dot(q, q.wzxy + 33.33);
  return fract((q.xxyz + q.yzzw) * q.zywx);
}
fn lattice(p: vec3f) -> vec4f {                            // four smooth noises, -1/2 to 1/2
  let i = floor(p); let t = p - i; let f = t * t * (3.0 - 2.0 * t);
  let a = mix(mix(chance(i), chance(i + vec3f(1.0, 0.0, 0.0)), f.x), mix(chance(i + vec3f(0.0, 1.0, 0.0)), chance(i + vec3f(1.0, 1.0, 0.0)), f.x), f.y);
  let b = mix(mix(chance(i + vec3f(0.0, 0.0, 1.0)), chance(i + vec3f(1.0, 0.0, 1.0)), f.x), mix(chance(i + vec3f(0.0, 1.0, 1.0)), chance(i + vec3f(1.0, 1.0, 1.0)), f.x), f.y);
  return mix(a, b, f.z) - 0.5;
}
fn row(table: texture_2d<f32>, y: f32, line: i32) -> vec4f {
  let x = clamp((asin(clamp(y, -1.0, 1.0)) / 3.14159265 + 0.5) * ${JET_CELLS}.0 - 0.5, 0.0, ${JET_CELLS}.0 - 1.001); let i = i32(floor(x));
  return mix(textureLoad(table, vec2i(i, line), 0), textureLoad(table, vec2i(i + 1, line), 0), x - floor(x));
}
fn eastward(d: vec3f) -> vec3f { return vec3f(-d.z, 0.0, d.x) / max(0.02, length(d.xz)); }
// In a storm's own frame: along and across, a round unit at its rim
fn within(d: vec3f, i: u32) -> vec2f {
  let c = law.storms[i][0]; if (dot(d, c.xyz) < 0.6) { return vec2f(9.0); }
  let e = normalize(vec3f(-c.z, 0.0, c.x)); let n = cross(e, c.xyz);
  return vec2f(dot(d, e), dot(d, n) / law.storms[i][1].x) / c.w;
}
fn cyclones(d: vec3f) -> vec4f {                           // the lows that ring a pole: off its middle, width, speed
  let r = length(d.xz); let pole = sign(d.y); if (r < 0.079) { return vec4f(d.x, d.z, 0.078, pole); }
  let count = 6.0 + pole + step(0.0, sin(law.phase + pole)); let sector = 6.283185307 / count;
  let mid = floor((atan2(d.z, d.x) - law.phase) / sector + 0.5) * sector + law.phase;
  let eddy = sin(3.0 * mid + law.seed) * cos(mid - law.phase); let orbit = 0.166 + 0.014 * eddy;
  let width = orbit * min(0.45, 0.95 * sin(0.5 * sector)) * (0.90 + 0.10 * sin(mid + law.seed));
  return vec4f(d.x - orbit * cos(mid), d.z - orbit * sin(mid), width, pole * (0.78 + 0.18 * eddy) * (1.0 - 0.88 * law.hexagon * max(pole, 0.0)));
}
`;

// What turns, carried by the wind. With it goes the turning of the jets themselves and of
// the planet: gas that strays to another latitude keeps what it had.
const turnWGSL = head + /* wgsl */`
@group(0) @binding(1) var from_: texture_cube<f32>;
@group(0) @binding(2) var wind: texture_cube<f32>;
@group(0) @binding(3) var soft: sampler;
@group(0) @binding(4) var table: texture_2d<f32>;
@group(0) @binding(5) var into: texture_storage_2d_array<${HALF}, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = f32(textureDimensions(into).x); let d = direction(id, size);
  let half_ = normalize(d - 0.5 * law.dt * textureSampleLevel(wind, soft, d, 0.0).xyz);
  let p = normalize(d - law.dt * textureSampleLevel(wind, soft, half_, 0.0).xyz);
  let here = row(table, d.y, 0); let own = row(table, d.y, 1).y; let there = row(table, p.y, 1).y;
  var q = crisp(from_, soft, p, size).x + there - own;
  let unrest = here.w;
  q *= exp(-law.dt * law.drag / (0.22 + unrest));
  // Convection from below, a little everywhere, never the same twice
  let beat = floor(law.step * law.pace / 9.0); let turn = chance(vec3f(beat, law.seed, 3.7)).xyz * 61.0;
  let small = lattice(d * 0.62 / law.deform + turn); let wide = lattice(d * 0.21 / law.deform + turn.zxy);
  q += law.dt * law.stir * unrest * (small.x + small.y) * smoothstep(-0.12, 0.30, wide.x);
  for (var i = 0u; i < ${GIANT_VORTICES}u; i++) {
    let s = law.storms[i][1]; if (s.z <= 0.0) { continue; }
    let r = length(within(d, i)); if (r > 1.9) { continue; }
    // strongest wind along the rim, the middle nearly still, as in the great ovals
    let want = s.y * s.z * 1.9 / (law.storms[i][0].w * s.x) * (smoothstep(1.12, 0.70, r) - 0.62 * smoothstep(0.62, 0.20, r));
    q += (want - q) * (0.10 * smoothstep(1.30, 0.95, r));
  }
  if (abs(d.y) > 0.955) {
    let c = cyclones(d); let r = length(c.xy) / c.z;
    let want = c.w * 3.2 / c.z * (smoothstep(0.95, 0.35, r) - 0.45 * smoothstep(1.35, 0.95, r));
    q += (want * (1.0 - 0.65 * law.ice) - q) * (0.03 * smoothstep(1.25, 0.85, r) * smoothstep(0.955, 0.965, abs(d.y)));
  }
  let most = 7.0 / law.deform; q = clamp(q, -most, most);
  textureStore(into, id.xy, id.z, vec4f(q, 0.0, 0.0, 0.0));
}`;

// The stream that belongs to it: a sum of ever wider blurs is the kernel of a layer this deep.
const downWGSL = head + /* wgsl */`
@group(0) @binding(1) var from_: texture_cube<f32>;
@group(0) @binding(2) var soft: sampler;
@group(0) @binding(3) var into: texture_storage_2d_array<${HALF}, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = f32(textureDimensions(into).x); if (any(vec2f(id.xy) >= vec2f(size))) { return; }
  let p = (vec2f(id.xy) + 0.5) * 2.0 / size - 1.0; let k = 1.0 / size;
  var c = 0.25 * textureSampleLevel(from_, soft, facing(p, id.z), 0.0);
  c += 0.125 * (textureSampleLevel(from_, soft, facing(p + vec2f(1.6 * k, 0.0), id.z), 0.0) + textureSampleLevel(from_, soft, facing(p - vec2f(1.6 * k, 0.0), id.z), 0.0)
    + textureSampleLevel(from_, soft, facing(p + vec2f(0.0, 1.6 * k), id.z), 0.0) + textureSampleLevel(from_, soft, facing(p - vec2f(0.0, 1.6 * k), id.z), 0.0));
  c += 0.0625 * (textureSampleLevel(from_, soft, facing(p + 1.6 * k, id.z), 0.0) + textureSampleLevel(from_, soft, facing(p - 1.6 * k, id.z), 0.0)
    + textureSampleLevel(from_, soft, facing(p + vec2f(1.6, -1.6) * k, id.z), 0.0) + textureSampleLevel(from_, soft, facing(p - vec2f(1.6, -1.6) * k, id.z), 0.0));
  textureStore(into, id.xy, id.z, c);
}`;
const upWGSL = head + /* wgsl */`
@group(0) @binding(1) var own: texture_cube<f32>;
@group(0) @binding(2) var wide: texture_cube<f32>;
@group(0) @binding(3) var soft: sampler;
@group(0) @binding(4) var into: texture_storage_2d_array<${HALF}, write>;
override LEVEL: f32; override TOP: bool;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = f32(textureDimensions(into).x); let p = (vec2f(id.xy) + 0.5) * 2.0 / size - 1.0; let k = 2.0 / size;
  let t = law.cell * law.cell * pow(4.0, LEVEL) * 0.16; let share = 1.386 * t * exp(-t / (law.deform * law.deform));
  var psi = -share * textureSampleLevel(own, soft, facing(p, id.z), 0.0).x;
  if (!TOP) {
    var c = 0.0;
    for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) {
      let w = select(1.0, 2.0, i == 0) * select(1.0, 2.0, j == 0) / 16.0;
      c += w * textureSampleLevel(wide, soft, facing(p + vec2f(f32(i), f32(j)) * k, id.z), 0.0).x;
    } }
    psi += c;
  }
  textureStore(into, id.xy, id.z, vec4f(psi, 0.0, 0.0, 0.0));
}`;
const windWGSL = head + /* wgsl */`
@group(0) @binding(1) var psi: texture_cube<f32>;
@group(0) @binding(2) var turning: texture_cube<f32>;
@group(0) @binding(3) var soft: sampler;
@group(0) @binding(4) var table: texture_2d<f32>;
@group(0) @binding(5) var into: texture_storage_2d_array<${HALF}, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = f32(textureDimensions(into).x); let d = direction(id, size);
  var a = vec3f(0.0, 1.0, 0.0); if (abs(d.y) > 0.7) { a = vec3f(1.0, 0.0, 0.0); }
  let x = normalize(cross(a, d)); let y = cross(d, x); let k = 1.2 * law.cell;
  let gx = textureSampleLevel(psi, soft, d + x * k, 0.0).x - textureSampleLevel(psi, soft, d - x * k, 0.0).x;
  let gy = textureSampleLevel(psi, soft, d + y * k, 0.0).x - textureSampleLevel(psi, soft, d - y * k, 0.0).x;
  var v = cross(d, x * gx + y * gy) / (2.0 * k);
  let fast = length(v); v *= min(1.0, 1.5 / max(fast, 1e-4));
  textureStore(into, id.xy, id.z, vec4f(v + eastward(d) * row(table, d.y, 0).x, textureSampleLevel(turning, soft, d, 0.0).x * law.deform));
}`;

// The dye: carried without smearing, and slowly steeped again in the colour of its latitude.
const dyeWGSL = head + /* wgsl */`
@group(0) @binding(1) var from_: texture_cube<f32>;
@group(0) @binding(2) var wind: texture_cube<f32>;
@group(0) @binding(3) var soft: sampler;
@group(0) @binding(4) var table: texture_2d<f32>;
@group(0) @binding(5) var into: texture_storage_2d_array<${HALF}, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = f32(textureDimensions(into).x); let d = direction(id, size);
  let half_ = normalize(d - 0.5 * law.dt * textureSampleLevel(wind, soft, d, 0.0).xyz);
  let p = normalize(d - law.dt * textureSampleLevel(wind, soft, half_, 0.0).xyz);
  let turning = textureSampleLevel(wind, soft, d, 0.0).w;
  let here = row(table, d.y, 0); let hue = row(table, d.y, 1).x;
  let broad = lattice(d * vec3f(3.1, 7.0, 3.1) + law.seed); let patch_ = lattice(d * vec3f(9.0, 21.0, 9.0) + law.seed * 1.7 + broad.xyz);
  // Cloud streets: threads of thicker and thinner cloud that the wind then draws out
  let thread = lattice(d * vec3f(46.0, 118.0, 46.0) + law.seed * 2.3 + patch_.zxy * 3.0);
  let relief = 0.5 + (0.55 * patch_.y + 0.80 * thread.x) * (0.55 + 0.45 * law.contrast);
  let tone = here.z + (0.40 * broad.x + 0.36 * patch_.x + 0.22 * thread.z) * (0.24 + 0.42 * min(1.2, here.w)) * law.contrast;
  var want = vec4f(tone, relief, clamp(hue + 0.30 * broad.y + 0.18 * patch_.z, 0.0, 0.72), 0.0);
  var c = crisp(from_, soft, p, size);
  if (law.dye < 0.5) { c = want; }
  let keep = vec4f(0.0060, 0.018, 0.0050, 0.013) * (1.15 - 0.45 * min(1.0, here.w)) * law.pace;
  c += (want - c) * keep;
  // Young cloud breaks out where the layer is stirred, in a few places at a time
  if (abs(d.y) > 0.955) {
    let low = cyclones(d); let r = length(low.xy) / low.z; let hold = law.pace * smoothstep(0.955, 0.965, abs(d.y)) * abs(low.w) * (1.0 - 0.6 * law.ice);
    let arm = 0.5 + 0.5 * sin(3.0 * atan2(low.y, low.x) + 9.0 * r + 5.0 * patch_.x);
    let eye = smoothstep(0.24, 0.08, r); let wall = smoothstep(1.05, 0.75, r);
    c.x += (mix(0.30 + 0.62 * arm, 0.08, eye) - c.x) * wall * hold * 0.010;
    c.y += (mix(0.25 + 0.75 * arm, 0.05, eye) - c.y) * wall * hold * 0.012;
    c.z += (0.05 + 0.20 * arm - c.z) * wall * hold * 0.008;
  }
  let beat = floor(law.step * law.pace / 26.0); let turn = chance(vec3f(beat, law.seed, 8.1)).xyz * 57.0;
  let spring = lattice(d * vec3f(58.0, 74.0, 58.0) + turn); let place = lattice(d * vec3f(5.0, 11.0, 5.0) + law.seed * 3.1);
  let burst = law.pace * smoothstep(0.02, 0.40, spring.x + 0.55 * thread.y) * smoothstep(0.12, 0.36, place.x + 0.10 * here.w);
  c.w += (1.0 - c.w) * burst * 0.026 * law.sprays;
  c.y += (0.9 - c.y) * burst * 0.02;
  for (var i = 0u; i < ${GIANT_VORTICES}u; i++) {
    let s = law.storms[i][1]; if (s.z <= 0.0) { continue; }
    let at = within(d, i); let r = length(at); if (r > 1.6) { continue; }
    let look = law.storms[i][2]; let ring = 0.5 + 0.5 * sin(2.0 * atan2(at.y, at.x) - s.y * 15.0 * sqrt(r + 0.02) + s.w + 5.0 * patch_.x + 2.0 * thread.x);
    let core = law.pace * smoothstep(0.92, 0.55, r); let rim = law.pace * smoothstep(0.80, 0.98, r) * smoothstep(1.24, 1.02, r);
    let stain = vec4f(look.x + 0.30 * (ring - 0.5) + 0.2 * thread.y - 0.10 * smoothstep(0.35, 0.0, r), look.w + 0.6 * (ring - 0.5) + 0.3 * thread.x, look.y, look.z * (0.35 + 0.65 * ring));
    c += (stain - c) * (core * vec4f(0.016, 0.014, 0.02, 0.004) * s.z);
    c.x += (0.86 - c.x) * rim * 0.012 * s.z; c.z += (0.36 - c.z) * rim * 0.012 * s.z;
  }
  c = clamp(c, vec4f(0.0), vec4f(1.0));
  textureStore(into, id.xy, id.z, c);
}`;

const packWGSL = head + /* wgsl */`
@group(0) @binding(1) var from_: texture_cube<f32>;
@group(0) @binding(2) var soft: sampler;
@group(0) @binding(3) var into: texture_storage_2d_array<rgba8unorm, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = f32(textureDimensions(into).x); let d = direction(id, size); let p = (vec2f(id.xy) + 0.5) * 2.0 / size - 1.0; let k = 2.0 / size;
  let c = textureSampleLevel(from_, soft, d, 0.0);
  // a last touch of the pen: what the grid has softened is drawn a little firmer
  let around = 0.25 * (textureSampleLevel(from_, soft, facing(p + vec2f(k, 0.0), id.z), 0.0) + textureSampleLevel(from_, soft, facing(p - vec2f(k, 0.0), id.z), 0.0)
    + textureSampleLevel(from_, soft, facing(p + vec2f(0.0, k), id.z), 0.0) + textureSampleLevel(from_, soft, facing(p - vec2f(0.0, k), id.z), 0.0));
  let dither = (chance(vec3f(id) + 0.5) - 0.5) / 255.0;
  textureStore(into, id.xy, id.z, clamp(c + (c - around) * vec4f(0.45, 0.45, 0.2, 0.3) * law.sharp + dither, vec4f(0.0), vec4f(1.0)));
}`;
const mipWGSL = /* wgsl */`
@group(0) @binding(0) var from_: texture_2d_array<f32>;
@group(0) @binding(1) var into: texture_storage_2d_array<rgba8unorm, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(into))) { return; } let p = vec2i(id.xy) * 2; let f = i32(id.z);
  textureStore(into, id.xy, id.z, 0.25 * (textureLoad(from_, p, f, 0) + textureLoad(from_, p + vec2i(1, 0), f, 0) + textureLoad(from_, p + vec2i(0, 1), f, 0) + textureLoad(from_, p + vec2i(1, 1), f, 0)));
}`;

const PROGRAMS = { turn: { code: turnWGSL }, down: { code: downWGSL }, wind: { code: windWGSL }, dye: { code: dyeWGSL }, pack: { code: packWGSL }, mip: { code: mipWGSL },
  ...Object.fromEntries(Array.from({ length: LEVELS }, (_, i) => ['up' + i, { code: upWGSL, constants: { LEVEL: i, TOP: i === LEVELS - 1 ? 1 : 0 } }])) };

const picture = (texture) => ({ isCloudVolume: true, texture, magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter,
  wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, wrapR: THREE.ClampToEdgeWrapping });

// One giant's weather while it is being worked out.
class Weather {
  constructor(owner, giant, { wind = WIND, dye = DYE } = {}) {
    const { device, pipes, soft } = owner, T = GPUTextureUsage, both = T.TEXTURE_BINDING | T.STORAGE_BINDING;
    this.owner = owner; this.wind = wind; this.dye = dye; this.step = 0; this.held = [];
    const cube = (label, size, format, mips = 1, usage = both) => { const t = device.createTexture({ label: 'giant ' + label, size: [size, size, 6], format, mipLevelCount: mips, usage }); this.held.push(t); return t; };
    const look = (t, level = 0) => t.createView({ dimension: 'cube', baseMipLevel: level, mipLevelCount: 1 });
    const face = (t, level = 0) => t.createView({ dimension: '2d-array', baseMipLevel: level, mipLevelCount: 1 });
    const { environment: { climate, weather } } = giant;
    const table = device.createTexture({ label: 'giant winds', size: [JET_CELLS, 2], format: 'rgba32float', usage: T.TEXTURE_BINDING | T.COPY_DST }); this.held.push(table);
    this.law = device.createBuffer({ label: 'giant law', size: F * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const f = this.data = new Float32Array(F), cell = 2 / wind, steep = 260;
    f.set([1.45 * cell, cell, climate.deform, steep, 0, weather.profile.x, climate.unrest, climate.sprays, climate.reds, 0, weather.profile.y, weather.profile.w,
      .42, 900, 1, 0, climate.contrast, climate.ice ? 1 : 0, WIND / wind]);
    this.spin = SPIN_UP * wind / WIND; this.steps = this.spin + DYE_STEPS * wind / WIND;
    weather.storms.forEach((s, i) => f.set([s.axis.x, s.axis.y, s.axis.z, s.size, s.aspect, -s.spin, s.power, s.phase, ...s.look], HEAD + i * 12));
    const rows = new Float32Array(JET_CELLS * 8); rows.set(climate.table);
    for (let i = 0; i < JET_CELLS; i++) {
      const lat = ((i + .5) / JET_CELLS - .5) * Math.PI;
      rows.set([climate.hue[i], climate.spin(lat) + steep * Math.sin(lat), 0, 0], (JET_CELLS + i) * 4);
    }
    device.queue.writeTexture({ texture: table }, rows, { bytesPerRow: JET_CELLS * 16 }, [JET_CELLS, 2]);
    const q = [cube('turning', wind, HALF, LEVELS), cube('turning', wind, HALF, LEVELS)], psi = cube('stream', wind, HALF, LEVELS), air = cube('wind', wind, HALF), c = [cube('dye', dye, HALF), cube('dye', dye, HALF)];
    const mips = Math.log2(dye) - 2, map = cube('map', dye, 'rgba8unorm', mips, both | T.COPY_SRC);
    this.out = { map, wind: air };
    const group = (pipe, ...resources) => device.createBindGroup({ layout: pipes[pipe].getBindGroupLayout(0), entries: resources.map((r, binding) => r && { binding, resource: r instanceof GPUBuffer ? { buffer: r } : r }).filter(Boolean) });
    const groups = (size) => Math.ceil(size / 8), l = this.law, winds = table.createView();
    // even and odd steps read what the other wrote
    this.turns = [0, 1].map((i) => [
      ['turn', group('turn', l, look(q[1 - i]), look(air), soft, winds, face(q[i])), groups(wind)],
      ...Array.from({ length: LEVELS - 1 }, (_, m) => ['down', group('down', null, look(q[i], m), soft, face(q[i], m + 1)), groups(wind >> m + 1)]),
      ...Array.from({ length: LEVELS }, (_, k) => { const m = LEVELS - 1 - k, top = m === LEVELS - 1; return ['up' + m, group('up' + m, l, look(q[i], m), ...top ? [look(q[i], m)] : [look(psi, m + 1)], soft, face(psi, m)), groups(wind >> m)]; }),
      ['wind', group('wind', l, look(psi), look(q[i]), soft, winds, face(air)), groups(wind)]]);
    this.steeps = [0, 1].map((i) => ['dye', group('dye', l, look(c[1 - i]), look(air), soft, winds, face(c[i])), groups(dye)]);
    this.ends = [0, 1].map((i) => [['pack', group('pack', l, look(c[i]), soft, face(map)), groups(dye)],
      ...Array.from({ length: mips - 1 }, (_, m) => ['mip', group('mip', face(map, m), face(map, m + 1)), groups(dye >> m + 1)])]);
  }
  get done() { return this.step >= this.steps; }
  run(count) {
    const { device, pipes } = this.owner;
    for (; count > 0 && !this.done; count--) {
      const encoder = device.createCommandEncoder({ label: 'giant weather' }), side = this.step & 1, dyed = this.step >= this.spin;
      this.data[4] = this.step; this.data[9] = this.step > this.spin ? 1 : 0;
      device.queue.writeBuffer(this.law, 0, this.data);
      const pass = encoder.beginComputePass({ label: 'giant weather' });
      const go = ([name, group, size]) => { pass.setPipeline(pipes[name]); pass.setBindGroup(0, group); pass.dispatchWorkgroups(size, size, 6); };
      this.turns[side].forEach(go);
      if (dyed) go(this.steeps[side]);
      this.step++;
      if (this.done) this.ends[side].forEach(go);
      pass.end(); device.queue.submit([encoder.finish()]);
    }
  }
  /** Keep the two pictures, give back everything it took to make them. */
  finish() {
    const { map, wind } = this.out;
    for (const t of this.held) if (t !== map && t !== wind) t.destroy();
    this.law.destroy(); this.held = [map, wind]; this.turns = this.steeps = this.ends = null;
    return { map: picture(map), wind: picture(wind) };
  }
  dispose() { for (const t of this.held) t.destroy(); this.held = []; if (this.turns) this.law.destroy(); }
}

const atlases = new WeakMap();
export function giantAtlas(device) {
  let it = atlases.get(device);
  if (!it) atlases.set(device, it = new GiantAtlas(device));
  return it;
}

export class GiantAtlas {
  constructor(device) {
    this.device = device; this.pipes = null; this.kept = []; this.work = null; this.charts = new Map();
    this.soft = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.ready = Promise.all(Object.entries(PROGRAMS).map(async ([name, { code, constants }]) => [name, await device.createComputePipelineAsync({
      label: 'giant ' + name, layout: 'auto', compute: { module: device.createShaderModule({ label: 'giant ' + name, code }), entryPoint: 'main', constants } })]))
      .then((pipes) => { this.pipes = Object.fromEntries(pipes); }, (error) => { this.failed = true; console.warn('no giant weather', error); });
  }
  /** All at once: for the lab. */
  async finish(giant, options) {
    await this.ready;
    if (!this.pipes) return;
    giant.setAtlas(await this.#whole(giant, options));
  }
  async #whole(giant, options) {
    const work = new Weather(this, giant, options);
    while (!work.done) { work.run(20); await this.device.queue.onSubmittedWorkDone(); }
    return work.finish();
  }

  /**
   * The clouds of the giants in reach, a few steps of the weather to a frame. The one the ship
   * is bound for comes first, then whichever is largest in the sky.
   */
  tend(giants, eye, bound, steps, size) {
    if (!this.pipes) return;
    const far = (g) => g === bound ? 0 : g.posUniv.distanceTo(eye) / g.R;
    this.kept = this.kept.filter((g) => !g.disposed && g.atlas);
    if (this.work?.giant.disposed) { this.work.weather.dispose(); this.work = null; }
    if (!this.work) {
      let next = null, best = REACH;
      for (const g of giants) if (g?.isGasGiant && !g.atlas && !g.disposed && far(g) < best) { best = far(g); next = g; }
      if (!next) return;
      if (this.kept.length >= KEPT) {
        const last = this.kept.reduce((a, b) => far(b) > far(a) ? b : a);
        if (far(last) < 2 * best) return;
        last.setAtlas(null); this.kept.splice(this.kept.indexOf(last), 1);
      }
      this.work = { giant: next, weather: new Weather(this, next, size) };
    }
    const { giant, weather } = this.work;
    weather.run(weather.step < weather.spin ? 2 * steps : steps);
    if (!weather.done) return;
    giant.setAtlas(weather.finish(), false);
    this.kept.push(giant); this.work = null;
  }

  /**
   * The same clouds for the chart, which has a canvas of its own: six faces of tone, relief,
   * hue and white cloud, CHART across. Those of the world in flight if they are there.
   */
  chart({ seed, type, equilibriumK }) {
    const known = this.charts.get(seed);
    if (known) { this.charts.delete(seed); this.charts.set(seed, known); return known; }
    const faces = this.ready.then(async () => {
      if (!this.pipes) return null;
      const flown = this.kept.find((g) => g.seed === seed && g.atlas);
      const own = flown ? null : await this.#whole({ environment: { weather: new GiantWeather(seed, type === 'iceGiant', equilibriumK), get climate() { return this.weather.climate; } } }, SMALL);
      const { device } = this, { texture } = (flown?.atlas ?? own).map, bytes = CHART * CHART * 4;
      const buffer = device.createBuffer({ label: 'giant chart', size: 6 * bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const encoder = device.createCommandEncoder({ label: 'giant chart' });
      encoder.copyTextureToBuffer({ texture, mipLevel: Math.log2(texture.width / CHART) }, { buffer, bytesPerRow: CHART * 4, rowsPerImage: CHART }, [CHART, CHART, 6]);
      device.queue.submit([encoder.finish()]);
      if (own) { own.map.texture.destroy(); own.wind.texture.destroy(); }
      await buffer.mapAsync(GPUMapMode.READ);
      const all = new Uint8Array(buffer.getMappedRange()).slice(); buffer.destroy();
      return { size: CHART, faces: Array.from({ length: 6 }, (_, i) => all.subarray(i * bytes, (i + 1) * bytes)) };
    }).catch((error) => { console.warn('no chart of a giant', error); this.charts.delete(seed); return null; });
    this.charts.set(seed, faces);
    if (this.charts.size > CHARTS) this.charts.delete(this.charts.keys().next().value);
    return faces;
  }
}
