// Line-for-line WGSL translation of src/transit-shader.js.
// Preserves all function names, constants, evaluation order, and comments.
//
// Coordinate note:
// - Existing CPU code (src/main.js) computes `uCenter.y` in WebGL bottom-left UV
//   (`0.5 + 0.5 * ndcY`). This shader converts `center = vec2f(U.uCenter.x, 1.0 - U.uCenter.y)`
//   into WebGPU top-left UV so CPU uniform writes need no modification.
import { wgslStructFromLayout, fullscreenVsWGSL } from '../common/depth-wgsl.js';

export const transitUniformLayout = [
  ['uTime', 'f32'],
  ['uAspect', 'f32'],
  ['uTanHalfFov', 'f32'],
  ['uBlur', 'f32'],
  ['uAxis', 'vec3f'],
  ['uFold', 'f32'],
  ['uCenter', 'vec2f'],
  ['uBend', 'vec2f'],
  ['uShockR', 'f32'],
  ['uShockAmp', 'f32'],
  ['uFlash', 'f32'],
  ['uTunnel', 'f32'],
  ['uMouth', 'f32'],
  ['uExit', 'f32'],
  ['uFlow', 'f32'],
  ['uEndGlow', 'f32'],
  ['uColorA', 'vec3f'],
  ['uTwist', 'f32'],
  ['uColorB', 'vec3f'],
  ['uColorMix', 'f32'],
];

export const transitTextures = {
  1: { uniform: 'tDiffuse', kind: '2d', sampler: true },
};

export const transitWGSL = /* wgsl */`
${wgslStructFromLayout('TransitUniforms', transitUniformLayout)}

@group(0) @binding(0) var<uniform> U: TransitUniforms;
@group(0) @binding(1) var tDiffuse: texture_2d<f32>;
@group(0) @binding(2) var sDiffuse: sampler;

${fullscreenVsWGSL}

const TAU: f32 = 6.28318530718;
const BEND_LENGTH: f32 = 22.0;
const MAX_DEPTH: f32 = 3000.0;

fn hash13(pIn: vec3f) -> f32 {
  var p = fract(pIn * 0.1031);
  p += vec3f(dot(p, p.zyx + 31.32));
  return fract((p.x + p.y) * p.z);
}

fn hash12(p: vec2f) -> f32 {
  var q = fract(vec3f(p.x, p.y, p.x) * 0.1031);
  q += vec3f(dot(q, q.yzx + 33.33));
  return fract((q.x + q.y) * q.z);
}

fn noise3(p: vec3f) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  let n000 = hash13(i);
  let n100 = hash13(i + vec3f(1.0, 0.0, 0.0));
  let n010 = hash13(i + vec3f(0.0, 1.0, 0.0));
  let n110 = hash13(i + vec3f(1.0, 1.0, 0.0));
  let n001 = hash13(i + vec3f(0.0, 0.0, 1.0));
  let n101 = hash13(i + vec3f(1.0, 0.0, 1.0));
  let n011 = hash13(i + vec3f(0.0, 1.0, 1.0));
  let n111 = hash13(i + vec3f(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
    mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
    f.z
  );
}

fn fbm(pIn: vec3f) -> f32 {
  var p = pIn;
  var v: f32 = 0.0;
  var a: f32 = 0.5;
  for (var i: i32 = 0; i < 4; i++) {
    v += a * noise3(p);
    p = p * 2.03 + vec3f(1.7, 9.2, 4.1);
    a *= 0.5;
  }
  return v / 0.9375;
}

fn sceneSample(uv: vec2f) -> vec3f {
  return textureSampleLevel(tDiffuse, sDiffuse, clamp(uv, vec2f(0.001), vec2f(0.999)), 0.0).rgb;
}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let vUv = in.vUv;
  let center = vec2f(U.uCenter.x, 1.0 - U.uCenter.y);
  let p = (vUv - center) * vec2f(U.uAspect, 1.0);
  let r = length(p);
  let dir = p / max(r, 1e-4);

  // ---- space distortion: fold (pinch into the vanishing point) + shock ring
  let fold = U.uFold * 0.30 * exp(-r * r * 7.0) * smoothstep(0.0, 0.06, r);
  let g = (r - U.uShockR) / 0.065;
  let edgeGuard = smoothstep(0.0, 0.05, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));
  let ring = U.uShockAmp * 0.032 * g * exp(-g * g) * edgeGuard;
  let baseUv = center + (vUv - center) * (1.0 + fold) + dir * ring / vec2f(U.uAspect, 1.0);
  // Lens-like dispersion stays a hint: strongest on the refractive ring.
  let chroma = abs(ring) * 0.22 + U.uFold * 0.0016 * r + U.uBlur * 0.0018 * r;
  let cd = dir / vec2f(U.uAspect, 1.0) * chroma;

  // ---- radial motion blur of the lit scene
  var scene: vec3f;
  if (U.uBlur > 0.002) {
    var acc = vec3f(0.0);
    var wsum: f32 = 0.0;
    let reach = U.uBlur * 0.11 * smoothstep(0.015, 0.55, r);
    for (var i: i32 = 0; i < 12; i++) {
      let k = f32(i) / 11.0;
      let uv = center + (baseUv - center) * (1.0 - reach * k);
      let w = 1.0 - k * 0.55;
      acc += vec3f(sceneSample(uv + cd).r, sceneSample(uv).g, sceneSample(uv - cd).b) * w;
      wsum += w;
    }
    scene = acc / wsum;
  } else {
    scene = vec3f(sceneSample(baseUv + cd).r, sceneSample(baseUv).g, sceneSample(baseUv - cd).b);
  }
  let hot = vec3f(1.0, 0.98, 0.95);
  let star = mix(U.uColorA, U.uColorB, U.uColorMix);
  scene *= 1.0 + U.uFlash * 1.4 * exp(-r * r * 5.0);
  scene += mix(star, hot, 0.5) * U.uFlash * 0.35 * exp(-r * r * 40.0);
  scene += vec3f(0.35, 0.55, 1.0) * ring * ring * 30.0 * U.uShockAmp;

  return vec4f(scene, 1.0);
}
`;
