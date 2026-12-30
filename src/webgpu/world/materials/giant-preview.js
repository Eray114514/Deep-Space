// Used only for a cold, unprepared view. Both projections use the same
// body-space jets, tracked storm centres and weather lattice as the full pass.
import { weatherMembersWGSL } from '../../../giant-cloud-belts.js';
import { atlasWGSL } from './giant-deck-wgsl.js';

export function giantPreview(layout, volume) {
  const pattern = volume ? 3 : 1;
  return /* wgsl */`
struct Weather {
${weatherMembersWGSL(layout)}
}
@group(2) @binding(0) var<uniform> U: Weather;
@group(2) @binding(${pattern}) var patternTex: texture_3d<f32>;
@group(2) @binding(${pattern + 1}) var patternSampler: sampler;
${atlasWGSL(pattern + 2)}struct Preview {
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
    let hot = U.uEmber.rgb;
    let light = vec3f(0.018, 0.041, 0.069) + hot * (1.0 - smoothstep(0.25, 0.80, radius));
    return vec4f(light * (0.25 + 0.48 * a.r + 0.55 * b.b), 1.0);
  }
  let b = dot(eye, d);
  let disc = b * b + 1.0 - radius * radius;
  if (disc <= 0.0 || b >= 0.0) { return vec4f(0.0); }
  d = normalize(eye - d * (b + sqrt(disc)));` : ''}
  // The bands of this world, ruffled, and its great spots; the clouds themselves if they are
  // worked out. Keep this short: it can run while the full pipeline is still compiling.
  let k = vec3f(U.uSeed * 4.7, U.uProfile.y * 2.3, U.uSeed);
  let n = textureSampleLevel(patternTex, patternSampler, (d * vec3f(5.0, 11.0, 5.0) + k) / 32.0, 0.0) - 0.5;
  let fine = textureSampleLevel(patternTex, patternSampler, ((d + 0.05 * n.xyz) * vec3f(15.0, 34.0, 15.0) + k.yzx) / 32.0, 0.0) - 0.5;
  let y = d.y + (0.012 + 0.030 * bandAt(d.y).w) * (0.9 * n.x + 0.62 * fine.x);
  var dye = vec4f(bandAt(y).z + 0.10 * n.y + 0.07 * fine.y, 0.5 + 0.45 * fine.z, clamp(bandHue(y) + 0.2 * n.z, 0.0, 0.7), 0.0);
  for (var i = 0u; i < 6u; i++) {
    let s = U.uCatalog[i * 2u]; let shape = U.uCatalog[i * 2u + 1u]; let east = normalize(vec3f(-s.z, 0.0, s.x));
    let r = length(vec2f(dot(d, east), dot(d, cross(east, s.xyz)) / shape.x)) / s.w + 0.12 * fine.x;
    dye = mix(dye, vec4f(U.uLooks[i].x, U.uLooks[i].w, U.uLooks[i].y, 0.0), (1.0 - smoothstep(0.7, 1.0, r)) * shape.w * step(0.8, dot(d, s.xyz)));
  }
  dye = mix(dye, textureSampleLevel(uMap, uMapSampler, d + 0.004 * fine.xyz, 0.0), U.uKnown);
  var color = dyed(dye.x, dye.z) * (0.80 + 0.38 * dye.y);
  color = mix(color, U.uVeil.rgb * (0.62 + 0.38 * dye.x), U.uVeil.w);
  let sun = U.uFluxA * max(0.0, dot(d, U.uSunA)) + U.uFluxB * max(0.0, dot(d, U.uSunB));
  return vec4f(color * (sun + vec3f(0.008)), ${volume ? 'U.uBlend' : 'U.uAppear'});
}
`;
}
