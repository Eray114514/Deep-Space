// Line-for-line WGSL translation of the Gull scan-beam cone ShaderMaterial in
// src/surface/robots-engine.js (createRobotFleet: u.cone).
// Source: compiled WebGL program saved to
// test-results/webgpu-world/programs/g17-robot-cone-207.active.{vert,frag}.
//
// Translation notes:
// - Skinned mesh deformation reuses the shared world deformation chunks
//   (`deformation: true`, /* world_deform_vertex */).
// - AdditiveBlending without premultipliedAlpha uses explicit GPUBlendState
//   matching WebGL's blendFuncSeparate(SRC_ALPHA, ONE, ONE, ONE).
// - The original WebGL ShaderMaterial omitted <logdepthbuf_*>; under WebGPU
//   the fragment entry converts its window depth for testing against the terrain.
import { webglWindowFragmentWGSL } from '../webgl-window-depth.js';
import { worldMaterialPort } from '../../registry.js';

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const CONE_LAYOUT = [
  ['uColor', 'vec3f'],
  ['uGain', 'f32'],
];

export const robotConeWGSL = /* wgsl */`
${struct('RobotConeUniforms', CONE_LAYOUT)}
@group(2) @binding(0) var<uniform> U: RobotConeUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vT: f32,
  @location(1) vN: vec3f,
  @location(2) vV: vec3f,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
) -> VOut {
  var objectNormal = vec3f(normal);
  var transformed = vec3f(position);
  /* world_deform_vertex */
  let mv = object.modelViewMatrix * vec4f(transformed, 1.0);
  var out: VOut;
  out.vN = object.normalMatrix * objectNormal;
  out.vV = -mv.xyz;
  out.vT = 1.0 - uv.y;
  out.position = frame.projectionMatrix * mv;
  return out;
}

fn fragmentColor(in: VOut) -> vec4f {
  var f = abs(dot(normalize(in.vN), normalize(in.vV)));
  f = f * f * (3.0 - 2.0 * f);
  let t = clamp(in.vT, 0.0, 1.0);
  let k = pow(1.0 - t, 1.7) * (0.35 + 0.65 * smoothstep(0.0, 0.06, t));
  return vec4f(U.uColor * (U.uGain * f * k), 1.0);
}
${webglWindowFragmentWGSL()}
`;

// three's AdditiveBlending without premultiplied alpha (WebGLState):
// blendFuncSeparate(SRC_ALPHA, ONE, ONE, ONE).
const ADDITIVE = {
  color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
};

/** Gull drone scan-beam cone: DoubleSide, AdditiveBlending, skinned, no depth write, no shadow. */
export const portRobotCone = worldMaterialPort(function (material) {
  if (!material?.isShaderMaterial) return material;
  material.userData.wgslWorld = {
    code: robotConeWGSL,
    deformation: true,
    layout: CONE_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position', 'vec3f'], ['normal', 'vec3f'], ['uv', 'vec2f']],
    phase: 'transparent',
    state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: ADDITIVE },
    castShadow: false,
  };
  return material;
});
