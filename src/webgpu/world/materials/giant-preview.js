// Used only for a cold, unprepared view. Both projections use the same
// body-space jets, tracked storm centres and weather lattice as the full pass.
import { weatherMembersWGSL } from '../../../giant-cloud-belts.js';

export function giantPreview(layout, volume) {
  const pattern = volume ? 3 : 1;
  return /* wgsl */`
struct Weather {
${weatherMembersWGSL(layout)}
}
@group(2) @binding(0) var<uniform> U: Weather;
@group(2) @binding(${pattern}) var patternTex: texture_3d<f32>;
@group(2) @binding(${pattern + 1}) var patternSampler: sampler;
struct Preview {
  @builtin(position) position: vec4f,
  @location(0) direction: vec3f,
}
@vertex fn vs(@location(0) position: vec3f) -> Preview {
  var out: Preview;
  out.direction = ${volume ? 'select(position * 2048.0, -position * (1.03 * U.uRadius) - U.uEye, length(U.uEye) > 1.055 * U.uRadius)' : 'position'};
  let view = object.modelViewMatrix * vec4f(out.direction, ${volume ? '0.0' : '1.0'});
  out.position = frame.projectionMatrix * vec4f(view.xyz, 1.0);
  return out;
}
@fragment fn fs(in: Preview) -> @location(0) vec4f {
  var d = normalize(in.direction);
  ${volume ? `
  let eye = U.uEye / U.uRadius;
  let radius = length(eye);
  // Match updateGiantVolume: during the fade the resident deck is
  // visible. For a direct arrival the volume is the only occluder.
  if (radius > 1.10 && U.uBlend < 1.0) { return vec4f(0.0); }
  if (radius < 1.0) {
    let q = eye * 1.7 + vec3f(U.uSeed);
    let a = textureSampleLevel(patternTex, patternSampler, q + d * 0.07, 0.0);
    let b = textureSampleLevel(patternTex, patternSampler, q + d * 0.21, 0.0);
    let hot = mix(vec3f(1.05, 0.29, 0.067), vec3f(0.08, 0.41, 0.87), U.uIce);
    let light = vec3f(0.018, 0.041, 0.069) + hot * (1.0 - smoothstep(0.25, 0.80, radius));
    return vec4f(light * (0.25 + 0.48 * a.r + 0.55 * b.b), 1.0);
  }
  let b = dot(eye, d);
  let disc = b * b + 1.0 - radius * radius;
  if (disc <= 0.0 || b >= 0.0) { return vec4f(0.0); }
  d = normalize(eye - d * (b + sqrt(disc)));` : ''}
  // Sample the rolled fronts and the same eyes on a cold frame. Keep
  // this short: it can run while the full pipeline is still compiling.
  let k = vec3f(U.uSeed * 4.7, U.uProfile.y * 2.3, U.uSeed);
  let warp = textureSampleLevel(patternTex, patternSampler, (d * 16.0 + k + U.uDrift.zwx * 0.25 + 0.5) / 32.0, 0.0);
  let flow = (warp.xyz - 0.5) * 0.028;
  let n = textureSampleLevel(patternTex, patternSampler, (d + flow) * vec3f(0.32, 0.87, 0.32) + k / 32.0, 0.0);
  let fine = textureSampleLevel(patternTex, patternSampler, (d + flow * 0.63) * 3.8 + n.yzx * 0.056, 0.0);
  let y = d.y + flow.y + 0.035 * (n.g - 0.5);
  let jet = y * U.uProfile.x + 1.18 * sin(9.0 * y + U.uProfile.y) + U.uProfile.y;
  let band = 0.87 * sin(jet) + 0.53 * cos(jet * 2.17 + U.uProfile.y) + 1.6 * (n.x - 0.5) + 0.45 * (fine.g - 0.5);
  let high = smoothstep(-1.36, 1.13, band);
  let warm = mix(vec3f(0.19, 0.10, 0.069), vec3f(0.84, 0.74, 0.62), high);
  let frost = mix(vec3f(0.067, 0.22, 0.39), vec3f(0.112, 0.365, 0.56), high);
  var color = mix(warm, frost, U.uIce);
  for (var i = 0u; i < 4u; i += 2u) {
    let center = U.uCatalog[i];
    let shape = U.uCatalog[i + 1u];
    let east = normalize(vec3f(-center.z, 0.0, center.x));
    let dy = dot(d, cross(east, center.xyz)) / shape.x;
    let r = length(vec2f(dot(d, east), dy)) / center.w;
    let eye = (1.0 - smoothstep(0.13, 0.64, r)) * max(0.0, dot(d, center.xyz));
    color = mix(color, mix(vec3f(0.51, 0.15, 0.062), vec3f(0.02, 0.065, 0.18), U.uIce), eye * shape.w);
  }
  let poles = smoothstep(0.82, 0.995, abs(d.y));
  color = mix(color, vec3f(0.19, 0.26, 0.28), 0.59 * poles);
  color *= 0.53 + 0.29 * n.r + 0.24 * fine.b + 0.13 * fine.g;
  let sun = U.uFluxA * max(0.0, dot(d, U.uSunA)) + U.uFluxB * max(0.0, dot(d, U.uSunB));
  return vec4f(color * (sun + vec3f(0.008)), ${volume ? 'U.uBlend' : 'U.uAppear'});
}
`;
}
