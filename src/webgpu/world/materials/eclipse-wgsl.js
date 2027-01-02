// The sky round a hidden sun (src/eclipse.js): the ring of every sunset at once round a
// world that stands before it, and the crown that the sun's own glare drowns otherwise.
const RIM_LAYOUT = [
  ['uSun', 'vec4f'],     // the way to it, how bright a day it is where the eye stands
  ['uLight', 'vec4f'],   // its light; radians to a pixel
  ['uBody', 'vec4f'],    // radius, scale height, strength of the air, seed
  ['uAir', 'vec4f'],     // colour of the air high up, fade
];
const CROWN_LAYOUT = [
  ['uSun', 'vec4f'],     // seen radius of the disk in radians, how much of the crown is seen, seed, time
  ['uLight', 'vec4f'],
  ['uPole', 'vec4f'],    // the pole of the system
];
const DUSK_LAYOUT = [
  ['uSun', 'vec4f'],     // the way to it, how much of the dusk is seen
  ['uLight', 'vec4f'],
  ['uUp', 'vec4f'],      // overhead, sine of how far the horizon lies below level
];
const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

// A strip along the limb as the eye sees it, never thinner than the picture can show.
const rimWGSL = /* wgsl */`
${struct('Rim', RIM_LAYOUT)}
@group(2) @binding(0) var<uniform> U: Rim;
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) way: vec3f,
  @location(1) place: vec3f,   // of the limb, from the middle of the body
  @location(2) height: f32,    // over it, in widths of the strip
}
const low = 5.0;
const high = 9.0;
fn stripWidth(d: f32) -> f32 { let pixel = 0.62 * d * U.uLight.w; return sqrt(U.uBody.y * U.uBody.y + pixel * pixel); }
@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut;
  let middle = (object.modelMatrix * vec4f(0.0, 0.0, 0.0, 1.0)).xyz - frame.cameraPosition;
  let d = length(middle);
  let n = middle / d;
  var side = U.uSun.xyz - n * dot(n, U.uSun.xyz);
  if (length(side) < 0.00001) { side = cross(n, vec3f(0.0, 1.0, 0.0)); }
  side = normalize(side);
  let e = side * cos(position.x) + cross(n, side) * sin(position.x);
  let h = mix(-low, high, position.y);
  let r = U.uBody.x + h * stripWidth(d);
  let s = min(U.uBody.x / d, 0.9999);
  out.place = r * (e * sqrt(1.0 - s * s) - n * s);
  out.way = middle + out.place;
  out.height = h;
  out.position = frame.projectionMatrix * frame.viewMatrix * vec4f(out.way + frame.cameraPosition, 1.0);
  return out;
}
fn bendShare(turn: f32, g: f32) -> f32 {
  return (1.0 - g * g) / (12.5663706 * pow(max(1.0 + g * g - 2.0 * g * cos(turn), 0.00001), 1.5));
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let way = normalize(in.way);
  let turn = atan2(length(cross(way, U.uSun.xyz)), dot(way, U.uSun.xyz));
  let d = length(in.way);
  let wide = stripWidth(d);
  let h = in.height * wide / U.uBody.y;            // in scale heights
  let soft = wide / U.uBody.y;                     // of which the picture shows so many as one
  // Light that grazes the air comes through where it is thin enough, the redder the lower:
  // each colour has its own height, spread by what a pixel holds.
  let reach = vec3f(1.1, 2.3, 3.5);
  let above = max(vec3f(h) - reach, vec3f(0.0));
  let below = max(reach - vec3f(h), vec3f(0.0));
  let air = exp(-above / (1.15 * soft) - below / (0.75 * soft)) * vec3f(1.0, 0.86, 0.62) / soft;
  // Bent past the limb, and sent on by the haze above it: both the less, the farther round.
  // (by day, through a bright sky, only as much more as lets the whole round of it be made out)
  let on = 0.11 * bendShare(turn, 0.96) + 0.24 * bendShare(turn, 0.60) + 0.55 * U.uSun.w;
  let red = 1.0 - exp(-turn * 14.0);
  let tint = mix(vec3f(1.0, 0.74, 0.47), vec3f(1.0, 0.25, 0.055), red);
  let blue = U.uAir.rgb * (0.10 * exp(-max(h - 4.0, 0.0) / (2.6 * soft)) * smoothstep(1.0, 4.0 + soft, h) / soft);
  // Banks of cloud stand in it here and there.
  let p = in.place / U.uBody.x;
  let s = U.uBody.w;
  let cloud = 0.80 + 0.20 * sin(p.y * 23.0 + s) * sin(p.y * 9.0 + p.x * 3.0 + 2.0 * s) + 0.12 * sin(p.x * 17.0 - p.z * 13.0 + 3.0 * s);
  let edge = 1.0 - smoothstep(high - 3.0, high, in.height);
  let light = U.uLight.rgb * on * (tint * air * cloud + blue) * (2.1 * U.uBody.z * U.uAir.w * edge);
  return vec4f(light, 1.0);
}
`;

const crownWGSL = /* wgsl */`
${struct('Crown', CROWN_LAYOUT)}
@group(2) @binding(0) var<uniform> U: Crown;
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) way: vec3f,
}
@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut;
  let middle = (object.modelMatrix * vec4f(0.0, 0.0, 0.0, 1.0)).xyz - frame.cameraPosition;
  let d = length(middle);
  let n = middle / d;
  let right = normalize(cross(U.uPole.xyz, n));
  let up = cross(n, right);
  out.way = middle + (right * position.x + up * position.y) * (0.62 * d);
  out.position = frame.projectionMatrix * frame.viewMatrix * vec4f(out.way + frame.cameraPosition, 1.0);
  return out;
}
fn hash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), u.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), u.x), u.y);
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let n = normalize((object.modelMatrix * vec4f(0.0, 0.0, 0.0, 1.0)).xyz - frame.cameraPosition);
  let right = normalize(cross(U.uPole.xyz, n));
  let up = cross(n, right);
  let way = normalize(in.way);
  let q = vec2f(dot(way, right), dot(way, up));
  let turn = atan2(length(q), dot(way, n));
  let o = q / max(length(q), 0.000001);
  let b = max(turn / U.uSun.x, 1.0);
  // A pearly glow, drawn out in a few broad petals, longest over the sun's middle and hardly there at its poles.
  // (narrower ones, or any that stand out more from what lies between them, are the rays of a child's sun)
  let l = log(b);
  let s = U.uSun.z;
  let slow = U.uSun.w * 0.004;
  let few = noise(o * 1.7 + vec2f(s, l * 0.55 - slow));
  let many = noise(o * 5.0 + vec2f(-s, l * 1.1 - 2.0 * slow));
  let fine = noise(o * 21.0 + vec2f(2.0 * s, l * 1.7));
  let flat = 1.0 - 0.50 * o.y * o.y;
  let petal = smoothstep(0.18, 0.90, few * 0.74 + many * 0.26);
  let ray = flat * (0.34 + 0.95 * petal) * (0.95 + 0.10 * fine);
  let near = 9.0 * pow(b, -4.6) + 16.0 * pow(b, -2.4) * ray;
  // Dust between the worlds sends light on too: a glow that lies along their plane.
  let lens = length(vec2f(q.x, q.y * 1.9));
  let dust = 0.0005 * pow(max(lens, 0.012), -1.25);
  let edge = 1.0 - smoothstep(0.08, 0.42, turn);
  let light = U.uLight.rgb * (near * vec3f(1.0, 0.985, 0.97) + dust * vec3f(1.0, 0.93, 0.84)) * (U.uSun.y * edge * edge);
  return vec4f(light, 1.0);
}
`;

// In the shadow the sun still shines on the air beyond it, and what light comes round the
// limb is that of all its sunsets: low over the land, on every side, it stays dusk.
const duskWGSL = /* wgsl */`
${struct('Dusk', DUSK_LAYOUT)}
@group(2) @binding(0) var<uniform> U: Dusk;
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) way: vec3f,
}
@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut;
  let up = U.uUp.xyz;
  var side = U.uSun.xyz - up * dot(up, U.uSun.xyz);
  if (length(side) < 0.001) { side = cross(up, vec3f(0.31, 0.2, 0.93)); }
  side = normalize(side);
  let high = mix(-0.12, 1.0, position.y * position.y);
  out.way = (side * cos(position.x) + cross(up, side) * sin(position.x)) * cos(high) + up * sin(high);
  let clip = frame.projectionMatrix * vec4f((frame.viewMatrix * vec4f(out.way, 0.0)).xyz * 1000.0, 1.0);
  out.position = vec4f(clip.xy, 0.0, clip.w);   // behind everything there is
  return out;
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let way = normalize(in.way);
  let high = asin(clamp(dot(way, U.uUp.xyz), -1.0, 1.0)) + U.uUp.w;
  let flat = normalize(way - U.uUp.xyz * dot(way, U.uUp.xyz));
  let level = normalize(U.uSun.xyz - U.uUp.xyz * dot(U.uSun.xyz, U.uUp.xyz) + vec3f(0.00001));
  let round = 0.72 + 0.28 * dot(flat, level);
  let h = max(high, 0.0);
  let glow = vec3f(1.15, 0.62, 0.20) * exp(-h * 30.0) + vec3f(0.52, 0.215, 0.10) * exp(-h * 12.0) + vec3f(0.13, 0.075, 0.095) * exp(-h * 5.0) + vec3f(0.020, 0.028, 0.060) * exp(-h * 2.2);
  let fade = smoothstep(-0.05, 0.0, high) * (1.0 - smoothstep(0.7, 1.0, high));
  return vec4f(U.uLight.rgb * glow * (U.uSun.w * round * fade), 1.0);
}
`;

export function portEclipse(material, kind) {
  const rim = kind === 'rim';
  material.userData.wgslWorld = {
    code: rim ? rimWGSL : kind === 'dusk' ? duskWGSL : crownWGSL,
    layout: rim ? RIM_LAYOUT : kind === 'dusk' ? DUSK_LAYOUT : CROWN_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position']],
    phase: 'transparent',
    state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: 'additive' },
    castShadow: false,
  };
}
