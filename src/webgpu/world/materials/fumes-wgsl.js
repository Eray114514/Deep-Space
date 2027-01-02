// Smoke over open melt (src/fumes.js): a column that rises, bends over in the wind and
// spreads, marched through the box around it. By day the sun and the sky light it, by
// night the melt does from below, and that dies away within a few widths of the vent.
// Steam (uSkyE.w below zero) begins on the ground itself, as that lies there, in one piece.
import { sharedVolume } from './landing-wash-wgsl.js';

export const FUME_LAYOUT = [
  ['uSun', 'vec4f'],      // toward the light, in the axes of the column (downwind, up, across); time
  ['uSunE', 'vec4f'],     // light of the sun or moon; how much of all this is to be seen
  ['uSkyE', 'vec4f'],     // light of the sky; how dark the smoke itself is
  ['uGroundE', 'vec4f'],  // light off the ground; how fast the wind takes it, metres a second
  ['uGlow', 'vec4f'],     // light of the melt; how wide the column leaves it
  ['uSize', 'vec4f'],     // how high it goes, how far downwind, how far to either side; a number of its own
  ['uFoot', 'vec4f'],     // how the ground rises under it, downwind and across; how much of the sun gets over the land to its foot, and to its top
];
export const fumesWGSL = /* wgsl */`
struct FumeUniforms {
${FUME_LAYOUT.map(([n, t]) => `  ${n}: ${t},`).join('\n')}
}
@group(2) @binding(0) var<uniform> U: FumeUniforms;
@group(2) @binding(1) var uNoise: texture_3d<f32>;
@group(2) @binding(2) var uWrap: sampler;
@group(3) @binding(0) var halfMinDepthTex: texture_2d<f32>;
struct VOut { @builtin(position) position: vec4f, @location(0) world: vec3f }
fn boxLow() -> vec3f { return vec3f(-2.2 * U.uGlow.w - 0.16 * U.uSize.x, -0.02 * U.uSize.x - 4.0 - 2.5 * U.uGlow.w * length(U.uFoot.xy), -U.uSize.z); }
fn boxHigh() -> vec3f { return vec3f(U.uSize.y, 1.16 * U.uSize.x, U.uSize.z); }
@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut; let world = object.modelMatrix * vec4f(mix(boxLow(), boxHigh(), step(vec3f(0.0), position)), 1.0);
  out.world = world.xyz; out.position = frame.projectionMatrix * frame.viewMatrix * world; return out;
}
struct HalfOut { @location(0) color: vec4f, @location(1) depth: f32 }
const STEPS = 44;

// The line it rises along is taken level where it stands and upright where it lies over. How far
// outside the smoke p is, in metres, how wide the smoke is there, and p in widths from the line
fn column(p: vec3f) -> vec3f {
  let own = U.uSize.w; let H = U.uSize.x; let L = U.uSize.y * mix(0.45, 1.0, fract(own * 7.31)); let y = max(p.y, 0.0); let x = max(p.x, 0.0);
  let wide = U.uGlow.w + mix(0.09, 0.19, fract(own * 3.77)) * y + 0.12 * x; let sway = wide * (0.75 * sin(own * 40.0 + 4.0 * x / L + 3.0 * y / H) + 0.40 * sin(own * 91.0 + 11.0 * x / L + 8.0 * y / H - 0.05 * U.uSun.w));
  let bend = mix(1.3, 2.4, fract(own * 13.7));
  let aside = min(abs(p.x - L * pow(y / H, bend)), length(vec2f(p.y - H * pow(x / L, 1.0 / bend), min(p.x, 0.0)))); let off = length(vec2f(aside, p.z - sway));
  return vec3f(off - 1.75 * wide, wide, off / wide);
}

// How much of it is steam off a pool: that leaves the water in wisps all over, where a vent's stands as one stem
fn off_water() -> f32 { return (1.0 - step(0.0, U.uSkyE.w)) * smoothstep(5.0, 8.0, U.uGlow.w); }
fn curl() -> f32 { return mix(0.20, 0.12, off_water()) * U.uSize.x + mix(5.0, 1.0, off_water()) * U.uGlow.w; }

// How thick the smoke is at p, a metre, and how its curls stand there
fn smoke(p: vec3f, lod: f32, fine: bool) -> vec2f {
  let H = U.uSize.x; let own = U.uSize.w; let L = U.uSize.y * mix(0.45, 1.0, fract(own * 7.31)); let r0 = U.uGlow.w; let T = U.uSun.w;
  let y = max(p.y, 0.0); let x = max(p.x, 0.0); let c = column(p); let wide = c.y; let d = c.z;
  if (d > 1.75) { return vec2f(0.0); }
  let pool = off_water(); let tile = curl(); let drift = vec3f(U.uGroundE.w * 0.8, 5.5, 0.0) * T;
  let n = textureSampleLevel(uNoise, uWrap, (p - drift) * vec3f(1.0, mix(1.0, 0.5, pool), 1.0) / tile + own * vec3f(3.1, 1.7, 5.3), lod); var m = vec4f(0.5);
  if (fine) { m = textureSampleLevel(uNoise, uWrap, (p - drift * 1.15) * 3.3 / tile + vec3f(0.31, 0.7, 0.17), lod + 1.3); }
  let lobe = n.r * 0.46 + n.b * 0.20 + n.g * 0.12 + m.r * 0.22; let gone = max(y / (1.1 * H), x / L); let white = 1.0 - step(0.0, U.uSkyE.w); let torn = mix(1.3, 0.7, white) + mix(1.6, 2.2, white) * smoothstep(mix(0.0, 0.12, white), 0.8, gone) + 1.5 * pool * (1.0 - smoothstep(0.1, 0.8, gone));
  let shape = clamp((0.90 - d + (lobe - 0.5) * torn * 1.7) * mix(1.1, 0.7, gone), 0.0, 1.0);
  // it comes in breaths, and thins as it widens until the sky is all there is
  let along = gone * 9.0 - U.uGroundE.w * T * 9.0 / L; let breath = mix(0.5 + 0.5 * sin(along + own * 57.0) * sin(0.61 * along + own * 23.0), 0.6, white * (1.0 - smoothstep(0.05, 0.40, gone)));
  // (over melt it is hot gas at first, and smoke only as it cools)
  let clear = p.y - dot(U.uFoot.xy, clamp(p.xz, vec2f(-2.5 * r0), vec2f(2.5 * r0)));
  let begins = mix(smoothstep(0.0, 5.5 * r0, p.y + 0.8 * r0 * (lobe - 0.4)) * step(0.0, p.y) * 0.75, smoothstep(-0.45, 0.60, clear / r0 + 0.5 * (lobe - 0.5)) * smoothstep(0.0, 0.18 * r0, clear), white);
  var ends = (1.0 - smoothstep(0.05, 0.95, gone)) * begins;
  // (off the water in strands, each from a place of its own, that run together as they rise)
  if (pool > 0.0) { let s = textureSampleLevel(uNoise, uWrap, vec3f(p.x - 0.5 * y, 0.16 * y - 0.5 * T, p.z) / (1.5 * r0) + own * 9.7, max(lod, 0.5)).r; ends *= mix(1.0, smoothstep(0.38, 0.66, s + 0.5 * smoothstep(0.15, 0.7, gone)), pool); }
  return vec2f(shape * shape * (3.0 - 2.0 * shape) * ends * mix(0.45, 1.25, breath) * mix(0.55, 1.25, fract(own * 5.93)) * mix(1.0, 0.50, pool) / r0 * pow(r0 / wide, 1.9), lobe);
}
fn march(world: vec3f, opaque: f32, at: vec2f) -> HalfOut {
  let axes = mat3x3f(object.modelMatrix[0].xyz, object.modelMatrix[1].xyz, object.modelMatrix[2].xyz);
  let eye = (frame.cameraPosition - object.modelMatrix[3].xyz) * axes; let ray = normalize(world - frame.cameraPosition); let dir = ray * axes;
  let forward = -vec3f(frame.viewMatrix[0].z, frame.viewMatrix[1].z, frame.viewMatrix[2].z); let along = dot(ray, forward); let P = frame.projectionMatrix;
  let solid = P[3].z / max(opaque + P[2].z, 1e-9) / along;
  let inv = 1.0 / select(dir, vec3f(1e-5), abs(dir) < vec3f(1e-5)); let a = (boxLow() - eye) * inv; let b = (boxHigh() - eye) * inv; let near = min(a, b); let last = max(a, b);
  let t0 = max(0.0, max(near.x, max(near.y, near.z))); let t1 = min(solid, min(last.x, min(last.y, last.z)));
  if (t1 <= t0) { discard; }
  let S = U.uSun.xyz; let c = dot(dir, S); let r0 = U.uGlow.w; let H = U.uSize.x;
  let phase = 0.72 + 0.28 * min((1.0 - 0.36) / pow(1.36 - 1.2 * c, 1.5), 5.0); let albedo = mix(vec3f(0.60, 0.575, 0.55), vec3f(0.27, 0.245, 0.23), U.uSkyE.w);
  // (steam is lit all through, smoke only from outside)
  let white = saturate(-U.uSkyE.w);
  let start = fract(52.9829189 * fract(dot(floor(at), vec2f(0.06711056, 0.00583715))));
  var light = vec3f(0.0); var through = 1.0; var depth = 0.0; var weight = 0.0; var at_ = t0;
  for (var i = 0; i < STEPS; i++) {
    if (at_ >= t1) { break; } let c = column(eye + dir * at_); let wide = c.y;
    // (past the empty air in strides, through the smoke by a fifth of its width)
    if (c.x > 0.0) { at_ += max(0.6 * c.x, 0.1 * wide); continue; }
    let len = min(0.20 * wide, t1 - at_); let t = at_ + start * len; at_ += len; let p = eye + dir * t; let lod = clamp(log2((len * 0.7 + 0.004 * t) * 64.0 / curl()), 0.0, 4.0);
    let s = smoke(p, lod, true); let stop = exp(-s.x * len * saturate((solid - t) / (0.35 * wide))); if (stop > 0.9998) { continue; }
    let ahead = smoke(p + S * (0.45 * wide), lod + 1.0, false); let beyond = smoke(p + S * (1.2 * wide), lod + 1.5, false);
    let sun = exp(-(ahead.x * 0.8 + beyond.x * 1.1) * wide * 1.3) * 0.85 + 0.15 * exp(-(ahead.x + beyond.x) * wide * 0.12);
    // (the melt is as wide as the column at its foot)
    let up_ = p.y + 0.6 * r0; let by = r0 * r0 / (r0 * r0 + up_ * up_ + p.x * p.x + p.z * p.z); let under = smoke(p - vec3f(0.0, 0.5 * wide, 0.0), lod + 1.0, false);
    let here = albedo * (U.uSunE.rgb * (0.0796 * mix(1.9, 3.1, white) * phase * sun * mix(U.uFoot.z, U.uFoot.w, saturate(p.y / H))) + 0.3183 * (U.uSkyE.rgb * mix(0.45 + 0.35 * saturate(p.y / H), 0.92, white) + U.uGroundE.rgb * mix(0.25, 0.42, white)) + U.uGlow.rgb * by * (0.35 + 0.65 * exp(-under.x * wide)));
    let part = through * (1.0 - stop); light += part * here; depth += part * t; weight += part; through *= stop; if (through < 0.02) { break; }
  }
  if (weight < 2e-3) { discard; }
  let z = depth / weight * along; return HalfOut(vec4f(light, 1.0 - through) * U.uSunE.w, P[3].z / z - P[2].z);
}
@fragment fn fs(in: VOut) -> @location(0) vec4f { return march(in.world, 0.0, in.position.xy).color; }
@fragment fn fs_half(in: VOut) -> HalfOut { return march(in.world, textureLoad(halfMinDepthTex, vec2i(in.position.xy), 0).r, in.position.xy); }
`;

export function portFumes(material) {
  material.userData.wgslWorld = {
    code: fumesWGSL, layout: FUME_LAYOUT, uniforms: material.uniforms, attributes: [['position']],
    textures: [{ binding: 1, uniform: 'uNoise', kind: '3d', sampler: { binding: 2 } }],
    phase: 'transparent', halfRes: true, inAir: true, state: { depthTest: false, depthWrite: false, cullMode: 'front', blend: 'premultiplied' }, castShadow: false,
    onCompile(mat, renderer) { mat.userData.wgslWorld.uniforms = { ...mat.uniforms, uNoise: { value: sharedVolume(renderer, mat.uniforms.uNoise.value) } }; },
  };
}
