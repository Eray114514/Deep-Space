// A whirl of dust over dry ground (src/dust-devils.js): a hollow wall that turns as a whole and
// widens as it climbs, wound with streaks, in a skirt of what it is just picking up.
import { sharedVolume } from './landing-wash-wgsl.js';

export const DEVIL_LAYOUT = [
  ['uSun', 'vec4f'],      // toward the light, in the axes of the column (downwind, up, across); time
  ['uSunE', 'vec4f'],     // light of the sun; how much of all this is to be seen
  ['uSkyE', 'vec4f'],     // light of the sky; a number of its own
  ['uGroundE', 'vec4f'],  // light off the ground; how thick the wall is with dust
  ['uDust', 'vec4f'],     // what the dust sends back; how wide it stands on the ground
  ['uSize', 'vec4f'],     // how high it goes, how far its top is downwind, how far to either side, turns a second (radians)
];
export const dustDevilWGSL = /* wgsl */`
struct DevilUniforms {
${DEVIL_LAYOUT.map(([n, t]) => `  ${n}: ${t},`).join('\n')}
}
@group(2) @binding(0) var<uniform> U: DevilUniforms;
@group(2) @binding(1) var uNoise: texture_3d<f32>;
@group(2) @binding(2) var uWrap: sampler;
@group(3) @binding(0) var halfMinDepthTex: texture_2d<f32>;
struct VOut { @builtin(position) position: vec4f, @location(0) world: vec3f }
const STEPS = 56;
const FLARE = 2.4;      // how many of its first widths it has gained at the top
fn boxLow() -> vec3f { return vec3f(-4.0 * U.uDust.w - 0.05 * U.uSize.x, -0.5 * U.uDust.w, -U.uSize.z); }
fn boxHigh() -> vec3f { return vec3f(U.uSize.y + 0.05 * U.uSize.x + 5.5 * U.uDust.w, U.uSize.x, U.uSize.z); }
@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut; let world = object.modelMatrix * vec4f(mix(boxLow(), boxHigh(), step(vec3f(0.0), position)), 1.0);
  out.world = world.xyz; out.position = frame.projectionMatrix * frame.viewMatrix * world; return out;
}
struct HalfOut { @location(0) color: vec4f, @location(1) depth: f32 }

// Where the middle of it is at a height, and how wide it is there: it leans with the wind, and
// slow bends climb it.
fn middle(y: f32) -> vec3f {
  let h = saturate(y / U.uSize.x); let own = U.uSkyE.w * 40.0; let T = U.uSun.w; let loose = U.uSize.x * smoothstep(0.02, 0.6, h);
  let bend = vec2f(0.030 * sin(9.0 * h - 0.23 * T + own) + 0.013 * sin(23.0 * h - 0.51 * T + 2.0 * own), 0.034 * sin(8.0 * h - 0.21 * T + 3.0 * own) + 0.012 * sin(21.0 * h - 0.47 * T + own));
  return vec3f(U.uSize.y * pow(h, 1.35) + bend.x * loose, bend.y * loose, U.uDust.w * (1.0 + FLARE * h));
}
// How much dust there is at p, a metre: the wall, what little is inside it, and the skirt
fn dust(p: vec3f, lod: f32, fine: bool) -> f32 {
  let H = U.uSize.x; let r0 = U.uDust.w; let h = saturate(p.y / H); let m = middle(p.y); let off = (p.xz - m.xy) / m.z; let d = length(off); let T = U.uSun.w; let own = U.uSkyE.w;
  if (d > 3.2 || p.y > H) { return 0.0; }
  // turned back to where this dust was, and further back the higher it is: streaks wind up the wall
  let climb = log(1.0 + FLARE * h) * H / (FLARE * r0); let turn = U.uSize.w * T - 0.42 * climb - 0.9 * d; let c = cos(turn); let s = sin(turn); let q = vec3f(c * off.x + s * off.y, 0.20 * climb - 0.10 * U.uSize.w * T, c * off.y - s * off.x);
  let n = textureSampleLevel(uNoise, uWrap, q * vec3f(0.30, 0.24, 0.30) + own * vec3f(3.1, 1.7, 5.3), lod); var f = 0.5; var g = 0.5;
  if (fine) {
    let k = textureSampleLevel(uNoise, uWrap, q * vec3f(1.05, 0.52, 1.05) + own * vec3f(1.3, 4.1, 0.7), lod + 1.6); f = 0.6 * k.r + 0.4 * k.b;
    let l = textureSampleLevel(uNoise, uWrap, q * vec3f(2.7, 1.05, 2.7) + own * vec3f(2.9, 0.3, 1.9), lod + 2.9); g = 0.55 * l.r + 0.45 * l.g;
  }
  let lobe = n.r * 0.44 + n.b * 0.18 + f * 0.24 + g * 0.14; let torn = mix(1.5, 2.6, h);
  let ring = (d + (lobe - 0.5) * 0.9 * torn - 0.76) / mix(0.30, 0.50, h); let threads = smoothstep(0.34, 0.66, 0.45 * lobe + 0.35 * f + 0.20 * g);
  let wall = exp(-ring * ring) * mix(0.10, 1.7, threads) * smoothstep(0.26 + 0.18 * h, 0.66, lobe + 0.10);
  let inside = 0.16 * (1.0 - smoothstep(0.4, 1.0, d)) * (0.4 + 1.2 * threads); let ends = pow(1.0 - h, 1.1) * (1.0 - smoothstep(0.35, 1.0, h + 1.3 * (lobe - 0.5)));
  // (thinner as the wall is drawn wider)
  let column = (wall + inside) * ends / (1.0 + 0.8 * FLARE * h);
  let low = max(p.y, 0.0) / r0; let skirt = smoothstep(3.1, 0.7, d + 3.2 * (lobe - 0.5)) * exp(-low * mix(2.4, 1.0, smoothstep(2.6, 0.8, d))) * smoothstep(0.30, 0.62, lobe + 0.06);
  return (column + 0.9 * skirt) * U.uGroundE.w / r0;
}
fn march(world: vec3f, opaque: f32, at: vec2f) -> HalfOut {
  let axes = mat3x3f(object.modelMatrix[0].xyz, object.modelMatrix[1].xyz, object.modelMatrix[2].xyz);
  let eye = (frame.cameraPosition - object.modelMatrix[3].xyz) * axes; let ray = normalize(world - frame.cameraPosition); let dir = ray * axes;
  let forward = -vec3f(frame.viewMatrix[0].z, frame.viewMatrix[1].z, frame.viewMatrix[2].z); let along = dot(ray, forward); let P = frame.projectionMatrix;
  let solid = P[3].z / max(opaque + P[2].z, 1e-9) / along;
  let inv = 1.0 / select(dir, vec3f(1e-5), abs(dir) < vec3f(1e-5)); let a = (boxLow() - eye) * inv; let b = (boxHigh() - eye) * inv; let near = min(a, b); let last = max(a, b);
  let t0 = max(0.0, max(near.x, max(near.y, near.z))); let t1 = min(solid, min(last.x, min(last.y, last.z)));
  if (t1 <= t0) { discard; }
  let S = U.uSun.xyz; let c = dot(dir, S); let phase = 0.74 + 0.26 * min((1.0 - 0.42) / pow(1.42 - 1.3 * c, 1.5), 5.0);
  let start = fract(52.9829189 * fract(dot(floor(at), vec2f(0.06711056, 0.00583715)))); let flat_ = max(length(dir.xz), 0.12);
  var light = vec3f(0.0); var through = 1.0; var depth = 0.0; var weight = 0.0; var at_ = t0;
  for (var i = 0; i < STEPS; i++) {
    if (at_ >= t1) { break; } let y = eye.y + dir.y * at_; let m = middle(y); let away = length(eye.xz + dir.xz * at_ - m.xy);
    let reach = m.z * mix(1.7, 3.2, 1.0 - smoothstep(1.6, 3.0, max(y, 0.0) / U.uDust.w));
    if (away > reach) { at_ += max(0.7 * (away - reach), 0.12 * m.z); continue; }
    let len = min(0.17 * m.z / flat_, t1 - at_); let t = at_ + start * len; at_ += len; let p = eye + dir * t; let lod = clamp(log2((0.6 * len + 0.004 * t) / m.z * 11.0), 0.0, 4.0);
    let s = dust(p, lod, true); let stop = exp(-s * len); if (stop > 0.9998) { continue; }
    let ahead = dust(p + S * (0.35 * m.z), lod + 0.8, false); let beyond = dust(p + S * (1.1 * m.z), lod + 1.2, false);
    let sun = exp(-(ahead * 0.7 + beyond * 0.9) * m.z) * 0.8 + 0.2 * exp(-(ahead + beyond) * 0.2 * m.z);
    let here = U.uDust.rgb * (U.uSunE.rgb * (0.0796 * 2.2 * phase * sun) + 0.3183 * (U.uSkyE.rgb * 0.62 + U.uGroundE.rgb * 0.5 * exp(-y / (0.4 * U.uSize.x))));
    let part = through * (1.0 - stop); light += part * here; depth += part * t; weight += part; through *= stop; if (through < 0.02) { break; }
  }
  if (weight < 2e-3) { discard; }
  let z = depth / weight * along; return HalfOut(vec4f(light, 1.0 - through) * U.uSunE.w, P[3].z / z - P[2].z);
}
@fragment fn fs(in: VOut) -> @location(0) vec4f { return march(in.world, 0.0, in.position.xy).color; }
@fragment fn fs_half(in: VOut) -> HalfOut { return march(in.world, textureLoad(halfMinDepthTex, vec2i(in.position.xy), 0).r, in.position.xy); }
`;

export function portDustDevil(material) {
  material.userData.wgslWorld = {
    code: dustDevilWGSL, layout: DEVIL_LAYOUT, uniforms: material.uniforms, attributes: [['position']],
    textures: [{ binding: 1, uniform: 'uNoise', kind: '3d', sampler: { binding: 2 } }],
    phase: 'transparent', halfRes: true, inAir: true, state: { depthTest: false, depthWrite: false, cullMode: 'front', blend: 'premultiplied' }, castShadow: false,
    onCompile(mat, renderer) { mat.userData.wgslWorld.uniforms = { ...mat.uniforms, uNoise: { value: sharedVolume(renderer, mat.uniforms.uNoise.value) } }; },
  };
}
