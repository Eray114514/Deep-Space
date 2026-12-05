// WebGPU pipeline for the HALCYON VII exhaust volume (src/halcyon/ship/exhaust.js).
// The integrand is the shared source in exhaust-shader.js, used here as written;
// this file adds the uniform block, the vertex stage and the texture fetch.
import { EXHAUST_CORE, EXHAUST_LAYOUT, EXHAUST_SHAPE_FN } from '../../../halcyon/ship/exhaust-shader.js';

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

export const shipExhaustWGSL = /* wgsl */`
${struct('ShipExhaustUniforms', EXHAUST_LAYOUT)}
@group(2) @binding(0) var<uniform> U: ShipExhaustUniforms;
@group(2) @binding(1) var uNoise: texture_2d<f32>;
@group(2) @binding(2) var uNoiseSampler: sampler;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vLocal: vec3f,
  @location(1) vCamLocal: vec3f,
  @location(2) vSide: f32,
}
${EXHAUST_SHAPE_FN}
@vertex fn vs(@location(0) position: vec3f) -> VOut {
  let toMid = clamp(position.z * 2.0, 0.0, 1.0);
  let toFar = clamp(position.z * 2.0 - 1.0, 0.0, 1.0);
  let xn = position.x * BX0;
  let nearP = vec3f(xn, position.y * BY0, chevron(clamp(xn, -HW, HW)) - CAP_INSET);
  let zm = TAPER * U.uBox.z;
  let fm = (zm - Z_NEAR) / (U.uBox.z - Z_NEAR);
  let midP = vec3f(position.x * mix(BX0, U.uBox.x, fm), position.y * mix(BY0, U.uBox.y, fm), zm);
  let farP = vec3f(position.x * U.uBox.x, position.y * U.uBox.w, U.uBox.z);
  let local = mix(mix(nearP, midP, toMid), farP, toFar);
  let world = object.modelMatrix * vec4f(local, 1.0);
  let bx = object.modelMatrix[0].xyz;
  let by = object.modelMatrix[1].xyz;
  let bz = object.modelMatrix[2].xyz;
  let delta = frame.cameraPosition - object.modelMatrix[3].xyz;
  var out: VOut;
  out.vCamLocal = vec3f(dot(delta, bx), dot(delta, by), dot(delta, bz))
    / max(vec3f(dot(bx, bx), dot(by, by), dot(bz, bz)), vec3f(1e-8));
  out.vLocal = local;
  out.vSide = sign(dot(cross(bx, by), bz));
  let clip = frame.projectionMatrix * frame.viewMatrix * world;
  // Near cap: test a little nearer an axial camera (see exhaust.js).
  let toCamLocal = out.vCamLocal - local;
  let axial = abs(toCamLocal.z) / max(length(toCamLocal), 1e-4);
  let toCam = frame.cameraPosition - world.xyz;
  let camDistance = length(toCam);
  let pull = min((1.0 - toMid) * CAP_BIAS * smoothstep(0.35, 0.8, axial), 0.5 * camDistance);
  let pulled = frame.projectionMatrix * frame.viewMatrix
    * vec4f(world.xyz + toCam / max(camDistance, 1e-4) * pull, 1.0);
  out.position = vec4f(clip.xy, pulled.z / pulled.w * clip.w, clip.w);
  return out;
}

fn noiseAt(uv: vec2f, lod: f32) -> vec4f {
  return textureSampleLevel(uNoise, uNoiseSampler, uv, lod);
}
${EXHAUST_CORE}
@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  let ray = in.vLocal - in.vCamLocal;
  let rayLength = length(ray);
  if (rayLength < 1e-4) { discard; }
  let lod = clamp(log2(max(rayLength, 1.0) * 0.025), 0.0, 5.0);
  let radiance = exhaustRadiance(in.vCamLocal, ray / rayLength, vec2f(in.position.x, frame.viewport.w - in.position.y), lod, in.vSide, 1.0 - f32(frontFacing));
  if (max(radiance.r, max(radiance.g, radiance.b)) < 2e-4) { discard; }
  return radiance;
}
`;

/** Exhaust volume: both faces (the shader keeps one per ray), premultiplied blending, depth-tested, no depth write. */
export function portShipExhaust(material) {
  material.userData.wgslWorld = {
    code: shipExhaustWGSL,
    layout: EXHAUST_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position']],
    textures: [{ binding: 1, uniform: 'uNoise', kind: '2d', sampler: { binding: 2 } }],
    phase: 'transparent',
    state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: 'premultiplied' },
    castShadow: false,
  };
}
