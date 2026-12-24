import { VEIL_LAYOUT, veilSource } from '../../../voyage-veil.js';
import { WAKE_LAYOUT, wakeSource } from '../../../voyage-wake.js';

const bindings = (name, layout) => /* wgsl */`
struct ${name} { ${layout.map(([field, type]) => `${field}: ${type}`).join(', ')} }
@group(2) @binding(0) var<uniform> U: ${name};
@group(2) @binding(1) var uNoise: texture_2d<f32>;
@group(2) @binding(2) var uNoiseSampler: sampler;
fn noiseAt(uv: vec2f, dx: vec2f, dy: vec2f) -> vec4f {
  return textureSampleGrad(uNoise, uNoiseSampler, uv, dx, dy);
}`;

const wakeCode = /* wgsl */`
${bindings('WakeUniforms', WAKE_LAYOUT)}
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
  return wakeLight(in.at, in.tint, in.kind, dpdx(in.at), dpdy(in.at));
}
`;

const veilCode = /* wgsl */`
${bindings('VeilUniforms', VEIL_LAYOUT)}
struct VeilVertex {
  @builtin(position) position: vec4f,
  @location(0) dir: vec3f,
}
${veilSource}
@vertex fn vs(@location(0) position: vec3f) -> VeilVertex {
  return VeilVertex(frame.projectionMatrix * object.modelViewMatrix * vec4f(position, 1.0), position);
}
@fragment fn fs(in: VeilVertex) -> @location(0) vec4f {
  let d = normalize(in.dir);
  let grain = fract(52.9829189 * fract(dot(in.position.xy + U.uGear.y, vec2f(.06711056, .00583715))));
  return veilLight(d, dpdx(d), dpdy(d), grain);
}
`;

const port = (code, layout, state) => material => {
  material.userData.wgslWorld = {
    code, layout, uniforms: material.uniforms, attributes: [['position']],
    textures: [{ binding: 1, uniform: 'uNoise', kind: '2d', sampler: { binding: 2 } }],
    phase: 'transparent', state: { depthTest: true, depthWrite: false, ...state }, castShadow: false,
  };
};

const add = {
  color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
  alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
};

export const portVoyageWake = port(wakeCode, WAKE_LAYOUT, { cullMode: 'none', blend: add });

/** Behind every world, over the stars. */
export const portVoyageVeil = port(veilCode, VEIL_LAYOUT, { cullMode: 'front', blend: 'premultiplied' });
