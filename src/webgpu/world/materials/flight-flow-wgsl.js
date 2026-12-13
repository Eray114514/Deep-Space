import { flowSource } from '../../../halcyon/ship/flight-flow.js';

const code = /* wgsl */`
struct FlowUniforms { uFlow: vec4f, uState: vec4f }
@group(2) @binding(0) var<uniform> U: FlowUniforms;
struct FlowVertex {
  @builtin(position) position: vec4f,
  @location(0) param: vec3f,
  @location(1) view: vec4f,
}
${flowSource}
@vertex fn vs(@location(0) position: vec3f) -> FlowVertex {
  let local = flowPoint(position);
  let world = object.modelMatrix * vec4f(local, 1.0);
  let delta = frame.cameraPosition - world.xyz;
  let plasma = position.z < .5;
  let view = vec4f((vec4f(delta,0.0) * object.modelMatrix).xyz,
    select(0.0, distance(frame.cameraPosition, object.modelMatrix[3].xyz), plasma));
  return FlowVertex(frame.projectionMatrix * frame.viewMatrix * world, select(position,local,plasma), view);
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
