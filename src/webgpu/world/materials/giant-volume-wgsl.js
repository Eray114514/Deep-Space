import { weatherFunctions, weatherLayout, weatherMembersWGSL } from '../../../giant-cloud-belts.js';
import { giantFunctions } from '../../../giant-volume-shaders.js';
import { giantPreview } from './giant-preview.js';
import { ringShadowWGSL, ringShadowUniformLayout } from '../../post/common/ring-shadow-wgsl.js';

const layout = [...weatherLayout, ['uBlend', 'f32'], ['uFlow', 'f32'], ['uFlash', 'vec4f'], ...ringShadowUniformLayout];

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
${ringShadowWGSL}
${weatherFunctions(true)}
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
  // Stagger the three rays used below within each step. Scramble
  // quad origins to avoid a diagonal lattice across the upper veil.
  let quad = floor(in.position.xy * 0.5);
  let split = fract(floor(in.position.xy) * 0.5);
  let seed = fract(vec3f(quad.xyx) * vec3f(0.1031, 0.1030, 0.0973));
  let h = seed + vec3f(dot(seed, seed.yzx + vec3f(33.33)));
  let jitter = fract((h.x + h.y) * h.z + dot(split, vec2f(0.61, 0.94))) - 0.5;
  let light = giantMedium((U.uEye + in.offset) / U.uRadius, normalize(in.ray), jitter);
  // Reuse two neighbouring integrations in the pixel quad. Resolve in
  // premultiplied space so faint wisps never inherit a black fringe.
  let pixel = vec4f(light.rgb * light.a, light.a);
  let side = vec2f(1.0) - 4.0 * split;
  let dx = dpdxFine(pixel) * side.x;
  let dy = dpdyFine(pixel) * side.y;
  let soft = pixel + dx * 0.24 + dy * 0.21;
  return vec4f(soft.rgb / max(0.0001, soft.a), soft.a);
}
`;

export function portGiantVolume(material) {
  material.userData.wgslWorld = {
    code, pendingCode, layout, uniforms: material.uniforms, attributes: [['position']],
    textures: [
      { binding: 1, uniform: 'uCloud', kind: '3d', sampler: { binding: 2 } },
      { binding: 3, uniform: 'uPattern', kind: '3d', sampler: { binding: 4 } },
    ],
    phase: 'transparent', castShadow: false,
    state: { depthTest: true, depthWrite: false, cullMode: 'front', blend: 'alpha' },
  };
}
