// The light of two lamps on its way through the air (src/ship-lights.js). What a
// ray through a reflector's cone picks up is summed by equal angles seen from the
// lamp, which takes the glare close to it out of the sum: a dozen steps, no grain.
import { sharedVolume } from './landing-wash-wgsl.js';

const LAYOUT = [
  ['uLampA', 'vec4f'], ['uLampB', 'vec4f'],   // where they are; the strength of each
  ['uWay', 'vec4f'],      // where they point; cosine of half the cone
  ['uLight', 'vec4f'],    // colour; how far they are followed
  ['uAir', 'vec4f'],      // light scattered a metre, light lost a metre, how patchy, how much of it straight on
  ['uDrift', 'vec4f'],    // where the patches are; how far from a lamp its glare has settled
];

const beamWGSL = /* wgsl */`
struct BeamUniforms {
${LAYOUT.map(([n, t]) => `  ${n}: ${t},`).join('\n')}
}
@group(2) @binding(0) var<uniform> U: BeamUniforms;
@group(2) @binding(1) var uNoise: texture_3d<f32>;
@group(2) @binding(2) var uWrap: sampler;
@group(3) @binding(0) var halfMinDepthTex: texture_2d<f32>;

const STEPS = 14;

struct VOut { @builtin(position) position: vec4f, @location(0) world: vec3f }
@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut;
  let world = object.modelMatrix * vec4f(position, 1.0);
  out.world = world.xyz;
  out.position = frame.projectionMatrix * frame.viewMatrix * world;
  return out;
}

// The stretch of a ray from the eye that lies in the cone of a lamp at -co.
fn within(co: vec3f, d: vec3f, w: vec3f, c: f32, last: f32) -> vec2f {
  let dw = dot(d, w); let cw = dot(co, w); let c2 = c * c;
  let a = dw * dw - c2; let b = dw * cw - c2 * dot(d, co); let e = cw * cw - c2 * dot(co, co);
  let disc = b * b - a * e;
  var r = vec2f(-1.0, -1.0);
  if (disc > 0.0) { let q = sqrt(disc); let k = select(a, 1e-6, abs(a) < 1e-6); r = vec2f((-b - q) / k, (-b + q) / k); r = vec2f(min(r.x, r.y), max(r.x, r.y)); }
  let s = clamp(vec4f(0.0, r.x, r.y, last), vec4f(0.0), vec4f(last));
  for (var i = 0; i < 3; i++) {
    let near_ = s[i]; let to = s[i + 1]; if (to - near_ < 1e-3) { continue; }
    let p = co + d * (0.5 * (near_ + to)); let along = dot(p, w);
    if (along > 0.0 && along * along > c2 * dot(p, p)) { return vec2f(near_, to); }
  }
  return vec2f(0.0);
}

fn beam(eye: vec3f, d: vec3f, lamp: vec4f, last: f32) -> vec2f {
  if (lamp.w <= 0.0) { return vec2f(0.0); }
  let co = eye - lamp.xyz; let w = U.uWay.xyz; let c = U.uWay.w;
  let seen = within(co, d, w, c, last); if (seen.y <= seen.x) { return vec2f(0.0); }
  let mid = -dot(co, d); let off = max(sqrt(max(dot(co, co) - mid * mid, 0.0)), 0.06);
  let a = atan((seen.x - mid) / off); let b = atan((seen.y - mid) / off);
  var sum = 0.0; var at = 0.0;
  for (var i = 0; i < STEPS; i++) {
    let t = mid + off * tan(mix(a, b, (f32(i) + 0.5) / f32(STEPS)));
    let p = co + d * t; let r = length(p); let ray = p / max(r, 1e-3);
    let k = saturate((dot(ray, w) - c) / (1.0 - c)); let k2 = k * k;
    // forward, as droplets throw it, and a little all round
    let g = 0.72; let m = -dot(ray, d); let h = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * m, 1.5);
    let phase = (U.uAir.w * h + (1.0 - U.uAir.w) * 0.75 * (1.0 + m * m)) / 12.566;
    let n = textureSampleLevel(uNoise, uWrap, (eye + d * t) * 0.021 + U.uDrift.xyz, clamp(log2(t * 0.05), 0.0, 3.0));
    let patch_ = mix(1.0, 0.25 + 1.5 * n.r * n.r + 0.35 * n.g, U.uAir.z);
    let end = 1.0 - smoothstep(0.6, 1.0, r / U.uLight.w);
    let v = k2 * (0.42 + 0.58 * k2 * k2) * phase * patch_ * end * exp(-U.uAir.y * (r + t)) * r * r / (r * r + U.uDrift.w);
    sum += v; at += v * t;
  }
  return vec2f(lamp.w * U.uAir.x * sum * (b - a) / f32(STEPS) / off, at / max(sum, 1e-9));
}

struct HalfOut { @location(0) color: vec4f, @location(1) depth: f32 }
fn air(world: vec3f, opaque: f32) -> HalfOut {
  let eye = frame.cameraPosition; let d = normalize(world - eye);
  let forward = -vec3f(frame.viewMatrix[0].z, frame.viewMatrix[1].z, frame.viewMatrix[2].z);
  let along = dot(d, forward); let P = frame.projectionMatrix;
  let last = min(P[3].z / max(opaque + P[2].z, 1e-9) / along, length(eye - U.uLampA.xyz) + U.uLight.w);
  let a = beam(eye, d, U.uLampA, last); let b = beam(eye, d, U.uLampB, last);
  let light = a.x + b.x; if (light < 1e-7) { discard; }
  let zv = max(0.2, (a.x * a.y + b.x * b.y) / light) * along;
  return HalfOut(vec4f(U.uLight.rgb * light, 0.0), P[3].z / zv - P[2].z);
}
@fragment fn fs(in: VOut) -> @location(0) vec4f { return air(in.world, 0.0).color; }
@fragment fn fs_half(in: VOut) -> HalfOut { return air(in.world, textureLoad(halfMinDepthTex, vec2i(in.position.xy), 0).r); }
`;

export function portLampBeam(material) {
  material.userData.wgslWorld = {
    code: beamWGSL, layout: LAYOUT, uniforms: material.uniforms, attributes: [['position']],
    textures: [{ binding: 1, uniform: 'uNoise', kind: '3d', sampler: { binding: 2 } }],
    phase: 'transparent', halfRes: true,
    state: { depthTest: false, depthWrite: false, cullMode: 'front', blend: 'premultiplied' },
    castShadow: false,
    onCompile(mat, renderer) {
      mat.userData.wgslWorld.uniforms = { ...mat.uniforms, uNoise: { value: sharedVolume(renderer, mat.uniforms.uNoise.value) } };
    },
  };
}
