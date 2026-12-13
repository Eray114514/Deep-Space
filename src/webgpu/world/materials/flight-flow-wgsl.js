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
@vertex fn vs(@location(0) position: vec3f) -> FlowVertex {
  let world = object.modelMatrix * vec4f(flowPoint(position), 1.0);
  let delta = frame.cameraPosition - world.xyz;
  let view = vec3f(dot(delta, object.modelMatrix[0].xyz), dot(delta, object.modelMatrix[1].xyz),
    distance(frame.cameraPosition, object.modelMatrix[3].xyz));
  return FlowVertex(frame.projectionMatrix * frame.viewMatrix * world, position, view);
}
@fragment fn fs(in: FlowVertex) -> @location(0) vec4f {
  return flowLight(in.param, in.view);
}
`;

export function portFlightFlow(material) {
  material.userData.wgslWorld = {
    code, layout: [['uFlow', 'vec4f'], ['uState', 'vec4f']],
    uniforms: material.uniforms, attributes: [['position']], phase: 'transparent',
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
