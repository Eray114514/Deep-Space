import { flowSource } from '../../../halcyon/ship/flight-flow.js';

const code = /* wgsl */`
struct FlowUniforms { uFlow: vec4f, uState: vec4f }
@group(2) @binding(0) var<uniform> U: FlowUniforms;
struct FlowVertex {
  @builtin(position) position: vec4f,
  @location(0) param: vec3f,
  @location(1) view: vec3f,
}
${flowSource}
@vertex fn vs(@location(0) position: vec3f, @location(1) seed: vec3f) -> FlowVertex {
  let eye = (vec4f(frame.cameraPosition - object.modelMatrix[3].xyz, 0.0) * object.modelMatrix).xyz;
  let local = flowPoint(position, seed, eye);
  return FlowVertex(frame.projectionMatrix * frame.viewMatrix * object.modelMatrix * vec4f(local, 1.0), position, eye - local);
}
@fragment fn fs(in: FlowVertex) -> @location(0) vec4f {
  return flowLight(in.param, in.view);
}
`;

export function portFlightFlow(material) {
  material.userData.wgslWorld = {
    code, layout: [['uFlow', 'vec4f'], ['uState', 'vec4f']],
    uniforms: material.uniforms, attributes: [['position'], ['seed']], phase: 'transparent',
    state: {
      depthTest: true, depthWrite: false, cullMode: 'none',
      blend: {
        color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
        alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
      },
    },
    castShadow: false,
  };
}
