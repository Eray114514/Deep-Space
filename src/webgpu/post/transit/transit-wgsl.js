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
  ['uBlur', 'f32'],
  ['uFold', 'f32'],
  ['uCenter', 'vec2f'],
  ['uEcho', 'vec2f'],
  ['uShockR', 'f32'],
  ['uShockAmp', 'f32'],
  ['uFlash', 'f32'],
  ['uColorA', 'vec3f'],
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

fn hash13(pIn: vec3f) -> f32 {
  var p = fract(pIn * 0.1031);
  p += vec3f(dot(p, p.zyx + 31.32));
  return fract((p.x + p.y) * p.z);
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

fn sceneSample(uv: vec2f) -> vec3f {
  return textureSampleLevel(tDiffuse, sDiffuse, clamp(uv, vec2f(0.001), vec2f(0.999)), 0.0).rgb;
}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let vUv = in.vUv;
  let center = vec2f(U.uCenter.x, 1.0 - U.uCenter.y);
  let p = (vUv - center) * vec2f(U.uAspect, 1.0);
  let r = length(p);
  let dir = p / max(r, 1e-4);

  // A thin, uneven refractive front. Both sides come from the scene;
  // the lensed horizon and cloud edges carry the apparent displacement.
  let invAspect = vec2f(1.0 / U.uAspect, 1.0);
  let guard = smoothstep(.0, .075, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));
  let fold = U.uFold * .46 * exp(-r * r * 6.5);
  var ripple = 0.0;
  var crest = 0.0;
  var veil = 0.0;
  // Both fronts remain continuous when the next charge overtakes an echo.
  for (var wave: i32 = 0; wave < 2; wave++) {
    let front = select(U.uEcho, vec2f(U.uShockR, U.uShockAmp), wave == 0);
    let width = .023 + .041 * front.x;
    let distanceFromFront = (r - front.x) / width;
    if (front.y <= .001 || abs(distanceFromFront) > 7.0) { continue; }
    let arc = vec2f(dir.x, -dir.y) * (1.0 + front.x);
    let billow = noise3(vec3f(arc * 3.8, U.uTime * .95)) - .5;
    let lace = noise3(vec3f(arc * 15.0, U.uTime * 1.65)) - .5;
    let g = distanceFromFront + .66 * billow + .22 * lace;
    let amp = front.y * (.74 + .64 * billow + .46 * lace) * smoothstep(.015, .10, r);
    ripple += amp * (.067 * g * exp(-g * g) - .009 * exp(-g * g * .14));
    // The thin leading lip breaks up into a second, slipping caustic.
    let lit = smoothstep(-.23, .36, billow + .78 * lace);
    let wake = g + 1.3 + .86 * billow - .42 * lace;
    let lip = exp(-abs(g) * 7.0) + .23 * exp(-g * g * 1.8);
    crest += amp * ((.18 + 1.48 * lit) * lip + .58 * exp(-abs(wake) * 6.0) * (1.0 - lit));
    veil += amp * (.48 + .45 * lit) * exp(-g * g * .16);
    ripple += .013 * amp * wake * exp(-wake * wake);
  }
  let axis = dir * invAspect;
  let baseUv = vUv + axis * (r * fold + ripple) * guard;
  let split = guard * (.17 * abs(ripple) + .0013 * U.uFold * r + .0016 * crest);
  let cd = axis * split;
  var scene = vec3f(sceneSample(baseUv + cd).r, sceneSample(baseUv).g, sceneSample(baseUv - cd).b);

  // Stratified shutter, accumulating in linear light. Bias the three
  // channels slightly along the exposure instead of tripling the fetches.
  if (U.uBlur > .002) {
    let reach = .26 * U.uBlur * smoothstep(.025, .48, r);
    let jitter = fract(52.9829189 * fract(dot(floor(vec2f(in.pos.x, f32(textureDimensions(tDiffuse).y) - in.pos.y)), vec2f(.06711056, .00583715))));
    var acc = vec3f(.0);
    var total = vec3f(.0);
    for (var i: i32 = 0; i < 18; i++) {
      let t = (f32(i) + jitter) / 18.0;
      let weight = (1.0 - .78 * t) * (vec3f(1.0) + vec3f(-.25, .0, .25) * (2.0 * t - 1.0));
      acc += weight * sceneSample(mix(baseUv, center, reach * t));
      total += weight;
    }
    scene = mix(scene, acc / total, .81 * smoothstep(.0, .60, U.uBlur));
  }

  // A deep blue penumbra makes the breaking wave legible in bright air.
  // Let the illuminated lip and the narrow anamorphic flare catch bloom.
  let falloff = exp(-r * r * 8.0);
  let iris = smoothstep(.08, .68, r) * min(1.0, U.uFold);
  scene *= exp(-vec3f(1.06, .62, .32) * (iris + .78 * veil));
  scene *= 1.0 + U.uFlash * 1.4 * falloff;
  scene += vec3f(.14, .63, 1.17) * (.8 * crest + .115 * veil);
  let star = mix(U.uColorA, U.uColorB, U.uColorMix);
  let glare = .082 * falloff + 1.65 * exp(-r * 38.0)
    + .47 * exp(-abs(p.y) * 114.0 - abs(p.x) * 4.0);
  scene += mix(star, vec3f(.27, .64, 1.0), .83) * U.uFlash * glare;

  return vec4f(scene, 1.0);
}
`;
