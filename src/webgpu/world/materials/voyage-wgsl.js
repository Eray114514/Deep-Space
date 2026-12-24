import { WAKE_LAYOUT, wakeSource } from '../../../voyage-wake.js';

const code = /* wgsl */`
struct WakeUniforms { uTime: vec4f, uFront: vec4f, uDust: vec4f, uMore: vec4f }
@group(2) @binding(0) var<uniform> U: WakeUniforms;
struct WakeVertex {
  @builtin(position) position: vec4f,
  @location(0) at: vec2f,
  @location(1) tint: vec4f,
  @location(2) kind: f32,
}
${wakeSource}
@vertex fn vs(@location(0) position: vec3f) -> WakeVertex {
  let eye = (vec4f(frame.cameraPosition - object.modelMatrix[3].xyz, 0.0) * object.modelMatrix).xyz;
  let world = object.modelMatrix * vec4f(wakePoint(position, eye), 1.0);
  return WakeVertex(frame.projectionMatrix * frame.viewMatrix * world, position.xy, wakeTint(position, eye), position.z);
}
@fragment fn fs(in: WakeVertex) -> @location(0) vec4f {
  return wakeLight(in.at, in.tint, in.kind);
}
`;

export function portVoyageWake(material) {
  material.userData.wgslWorld = {
    code, layout: WAKE_LAYOUT, uniforms: material.uniforms, attributes: [['position']], phase: 'transparent',
    state: {
      depthTest: true, depthWrite: false, cullMode: 'none',
      blend: {
        color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
        alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
      },
    },
    castShadow: false,
  };
}
