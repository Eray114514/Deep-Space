import { weatherFunctions, deckLayout, weatherMembersWGSL } from '../../../giant-cloud-belts.js';
import { BOLT_ROWS } from '../../../giant-lightning.js';
import { giantFunctions } from '../../../giant-volume-shaders.js';
import { giantPreview } from './giant-preview.js';
import { atlasTextures, atlasWGSL } from './giant-deck-wgsl.js';
import { ringShadowWGSL, ringShadowUniformLayout } from '../../post/common/ring-shadow-wgsl.js';

const layout = [...deckLayout, ['uBlend', 'f32'], ['uFlow', 'f32'], ['uFlash', 'vec4f'],
  ['uBolt', `array<vec4f, ${BOLT_ROWS}>`], ...ringShadowUniformLayout];

const pendingCode = giantPreview(layout, true);
const code = /* wgsl */`
struct GiantVolume {
${weatherMembersWGSL(layout)}
}
@group(2) @binding(0) var<uniform> U: GiantVolume;
@group(2) @binding(1) var uCloud: texture_3d<f32>;
@group(2) @binding(2) var uCloudSampler: sampler;
@group(2) @binding(3) var uPattern: texture_3d<f32>;
@group(2) @binding(4) var uPatternSampler: sampler;
${atlasWGSL(5)}${ringShadowWGSL}
${weatherFunctions()}
var<private> cloudDistance: f32;
${giantFunctions(true)}
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) ray: vec3f,
  @location(1) offset: vec3f,
}
@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut;
  let m = object.modelViewMatrix;
  let rotation = mat3x3f(m[0].xyz, m[1].xyz, m[2].xyz);
  out.offset = -m[3].xyz * rotation;
  let eye = U.uEye + out.offset;
  out.ray = select(position * 2048.0, -position * (1.03 * U.uRadius) - eye, length(eye) > 1.055 * U.uRadius);
  out.position = frame.projectionMatrix * vec4f(rotation * out.ray, 1.0);
  return out;
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let quad = floor(in.position.xy * 0.5);
  let split = fract(floor(in.position.xy) * 0.5);
  // Together the four rays of a quad cover every quarter of a
  // stratum. A rotating shared offset avoids lining up depth slices.
  var cycle = 0.0;
  /* @motion cycle = dot(CameraPairData.jitter.xy, vec2f(0.91, 0.57)); */
  let hash = fract(quad.xyx * vec3f(0.1031, 0.1030, 0.0973));
  let seed = hash + vec3f(dot(hash, hash.yzx + vec3f(33.33)));
  let phase = fract((seed.x + seed.y) * seed.z + cycle);
  let parity = select(split, split.yx, seed.y % 1.0 > 0.5);
  let jitter = fract(phase + dot(parity, vec2f(0.5, 1.0))) - 0.5;
  let light = giantMedium((U.uEye + in.offset) / U.uRadius, normalize(in.ray), jitter);
  // Resolve in premultiplied space so faint wisps never inherit a black fringe.
  let pixel = vec4f(light.rgb * light.a, light.a);
  let side = vec2f(1.0) - 4.0 * split;
  let row = pixel + dpdxFine(pixel) * side.x * 0.318;
  let soft = row + dpdyFine(row) * side.y * 0.318;
  if (soft.a < 0.00001) { discard; }
  // The proxy changes from a shell to an eye-centred sky on approach.
  // Reproject the actual cloud in the rotating body frame instead. The
  // object is placed at the ship, so subtract the two eye positions
  // before adding the short ray to preserve precision close to a bank.
  /* @motion
  let path = max(1.0, cloudDistance * U.uRadius);
  let offset = in.offset + normalize(in.ray) * path;
  let travel = U.uEye - MaterialPairData.previous.uEye;
  let prev = ObjectPairData.previous.modelViewMatrix * vec4f(offset + travel, 1.0);
  motionClip = CameraPairData.previous.projectionMatrix * prev;
  let hit = frame.projectionMatrix * (object.modelViewMatrix * vec4f(offset, 1.0));
  let depth = clamp(hit.z / max(0.00001, hit.w), 0.0, 1.0);
  let rush = smoothstep(0.004, 0.051, length(travel) / path);
  let reject = max(1.0 - smoothstep(0.48, 0.96, soft.a), max(rush, min(1.0, U.uFlash.w)));
  let masks = mix(vec2f(0.022, 0.037), vec2f(0.88, 1.0), reject);
  motionSurface = vec3f(depth, masks);
  */
  return vec4f(soft.rgb / max(0.0001, soft.a), soft.a);
}
`;

export function portGiantVolume(material) {
  material.userData.wgslWorld = {
    code, pendingCode, layout, uniforms: material.uniforms, attributes: [['position']],
    textures: [
      { binding: 1, uniform: 'uCloud', kind: '3d', sampler: { binding: 2 } },
      { binding: 3, uniform: 'uPattern', kind: '3d', sampler: { binding: 4 } },
      ...atlasTextures(5),
    ],
    phase: 'transparent', castShadow: false,
    state: { depthTest: true, depthWrite: false, cullMode: 'front', blend: 'alpha' },
  };
}
