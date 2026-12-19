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
  // The actual weather disk is already resident outside the central
  // opening. Never paint a low-detail preview over its storm systems.
  if (radius > 1.10) { return vec4f(0.0); }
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
  let n = textureSampleLevel(patternTex, patternSampler, d * 0.43 + vec3f(U.uSeed), 0.0);
  let jet = d.y * U.uProfile.x + 1.18 * sin(9.0 * d.y + U.uProfile.y) + U.uProfile.y;
  let bands = 0.53 + 0.17 * cos(jet + n.x) + 0.15 * sin(jet * 2.17 + n.y) + (n.z - 0.5) * 0.16;
  let storm = U.uCatalog[0];
  let edge = distance(d, storm.xyz) / max(0.001, storm.w);
  let band = bands + 0.14 * (1.0 - smoothstep(0.2, 1.1, edge));
  let color = mix(vec3f(0.99, 0.72, 0.49), vec3f(0.21, 0.59, 0.90), U.uIce);
  let sun = U.uFluxA * max(0.0, dot(d, U.uSunA)) + U.uFluxB * max(0.0, dot(d, U.uSunB));
  return vec4f(color * band * (sun + vec3f(0.008)), ${volume ? 'U.uBlend' : 'U.uAppear'});
}
`;
}
