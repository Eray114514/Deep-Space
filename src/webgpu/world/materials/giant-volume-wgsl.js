import { weatherFunctions, weatherLayout, weatherMembersWGSL } from '../../../giant-cloud-belts.js';
import { giantFunctions } from '../../../giant-volume-shaders.js';
import { ringShadowWGSL, ringShadowUniformLayout } from '../../post/common/ring-shadow-wgsl.js';

const layout = [...weatherLayout, ['uBlend', 'f32'], ...ringShadowUniformLayout];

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
  out.ray = position;
  out.offset = -m[3].xyz * rotation;
  out.position = frame.projectionMatrix * vec4f(rotation * position, 1.0);
  return out;
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let light = giantMedium((U.uEye + in.offset) / U.uRadius, normalize(in.ray));
  return vec4f(light.rgb, light.a * U.uBlend);
}
`;

export function portGiantVolume(material) {
  material.userData.wgslWorld = {
    code, layout, uniforms: material.uniforms, attributes: [['position']],
    textures: [
      { binding: 1, uniform: 'uCloud', kind: '3d', sampler: { binding: 2 } },
      { binding: 3, uniform: 'uPattern', kind: '3d', sampler: { binding: 4 } },
    ],
    phase: 'transparent', castShadow: false,
    state: { depthTest: true, depthWrite: false, cullMode: 'front', blend: 'alpha' },
  };
}
