// WebGPU pipeline for the HALCYON VII exhaust volume (src/halcyon/ship/exhaust.js).
// The gas is in exhaust-shader.js; this file adds the uniform block, the vertex
// stage, what the ray ends on, and the shimmer of hot gas over what lies behind.
//
// The far faces of the box are drawn, without a depth test: a ray is followed
// from the eye, or from where it enters the box, to whatever solid thing is in
// the way, so the gas meets the metal and nothing is lost with the eye inside.
import * as THREE from 'three';
import { liteCloudNoiseTexture } from '../../../cloud/lite-cloud-noise.js';
import { wetBackdrop } from '../../../weather/precipitation.js';
import { EXHAUST_CORE, EXHAUST_LAYOUT, EXHAUST_SHAPE_FN } from '../../../halcyon/ship/exhaust-shader.js';
import { sharedVolume } from './landing-wash-wgsl.js';

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

export const shipExhaustWGSL = /* wgsl */`
${struct('ShipExhaustUniforms', EXHAUST_LAYOUT)}
@group(2) @binding(0) var<uniform> U: ShipExhaustUniforms;
@group(2) @binding(1) var uNoise: texture_3d<f32>;
@group(2) @binding(2) var uWrap: sampler;
@group(2) @binding(3) var uCells: texture_2d<f32>;
@group(2) @binding(4) var uClamp: sampler;
@group(2) @binding(5) var uBack: texture_2d<f32>;
@group(3) @binding(0) var halfMinDepthTex: texture_2d<f32>;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) world: vec3f,
  @location(1) @interpolate(flat) eye: vec3f,
  @location(2) @interpolate(flat) side: f32,
}
${EXHAUST_SHAPE_FN}
@vertex fn vs(@location(0) position: vec3f) -> VOut {
  let len = U.uBox.z;
  let zm = TAPER * len;
  let k = (zm - Z_NEAR) / (len - Z_NEAR);
  var local = vec3f(position.xy * vec2f(BX0, BY0), Z_NEAR);
  if (position.z > 0.25) { local = vec3f(position.x * mix(BX0, U.uBox.x, k), position.y * mix(BY0, U.uBox.y, k), zm); }
  if (position.z > 0.75) { local = vec3f(position.x * U.uBox.x, position.y * U.uBox.w, len); }
  let world = object.modelMatrix * vec4f(local, 1.0);
  let bx = object.modelMatrix[0].xyz;
  let by = object.modelMatrix[1].xyz;
  let bz = object.modelMatrix[2].xyz;
  let delta = frame.cameraPosition - object.modelMatrix[3].xyz;
  var out: VOut;
  out.eye = vec3f(dot(delta, bx) / dot(bx, bx), dot(delta, by) / dot(by, by), dot(delta, bz) / dot(bz, bz));
  out.world = world.xyz;
  out.side = sign(dot(cross(bx, by), bz));
  out.position = frame.projectionMatrix * frame.viewMatrix * world;
  return out;
}

fn noiseAt(p: vec3f, lod: f32) -> vec4f { return textureSampleLevel(uNoise, uWrap, p, max(lod, 0.0)); }
fn flowAt(uv: vec2f) -> vec4f { return textureSampleLevel(uCells, uClamp, uv, 0.0); }
${EXHAUST_CORE}
struct HalfOut { @location(0) color: vec4f, @location(1) depth: f32 }

fn plume(in: VOut, opaque: f32) -> HalfOut {
  let ray = normalize(in.world - frame.cameraPosition);
  let forward = -vec3f(frame.viewMatrix[0].z, frame.viewMatrix[1].z, frame.viewMatrix[2].z);
  let along = max(dot(ray, forward), 1e-3);
  let P = frame.projectionMatrix;
  let solid = P[3].z / max(opaque + P[2].z, 1e-9) / along;
  let axes = mat3x3f(normalize(object.modelMatrix[0].xyz), normalize(object.modelMatrix[1].xyz), normalize(object.modelMatrix[2].xyz));
  let rd = ray * axes;
  let pixel = 2.0 / (P[1].y * frame.viewport.w);
  let gas = exhaustGas(in.eye, rd, solid, in.position.xy, pixel, in.side);
  var color = gas.light;
  var alpha = gas.veil;
  // Hot air bends what is seen through it.  The copy behind holds everything but
  // the ship herself, so where she stands behind the gas it is left alone.
  let size = textureDimensions(uBack);
  if (U.uMetal.w > 0.0 && size.x > 1u && gas.heat > 0.002 && solid > 400.0) {
    let p = in.eye + rd * gas.at;
    let a = noiseAt(vec3f(p.x * 0.55, p.y * 0.55, p.z * 0.30 - U.uDrift.y), 0.0);
    let b = noiseAt(vec3f(p.x * 1.6 + 0.4, p.y * 1.6, p.z * 0.8 - U.uDrift.y * 2.0), 0.0);
    let push = (vec2f(a.g, a.b) - 0.5) * 1.2 + (vec2f(b.r, b.g) - 0.5) * 0.7;
    let reach = U.uMetal.z * (1.0 - exp(-gas.heat * 1.4)) * 0.055 / (pixel * max(gas.at, 2.0));
    let at = clamp(vec2i((in.position.xy + push * reach) * U.uMetal.w), vec2i(0), vec2i(size) - 1);
    let cover = smoothstep(0.004, 0.06, gas.heat * U.uMetal.z);
    // Only what the bending changes is added.  Where the ship is a thing of the world the air has
    // yet to come before it, and the copy, being the frame before, has all of that in it already.
    let here = clamp(vec2i(in.position.xy * U.uMetal.w), vec2i(0), vec2i(size) - 1);
    color += (textureLoad(uBack, at, 0).rgb - textureLoad(uBack, here, 0).rgb) * cover * (1.0 - alpha);
  }
  let much = abs(color);
  if (max(alpha, max(much.r, max(much.g, much.b))) < 3e-4) { discard; }
  let zv = max(gas.at, 0.02) * along;
  return HalfOut(vec4f(color, alpha), max(P[3].z / zv - P[2].z, opaque * 1.0001));
}
@fragment fn fs(in: VOut) -> @location(0) vec4f { return plume(in, 0.0).color; }
@fragment fn fs_half(in: VOut) -> HalfOut {
  return plume(in, textureLoad(halfMinDepthTex, vec2i(in.position.xy), 0).r);
}
`;

export function portShipExhaust(material) {
  material.uniforms.uNoise = { value: liteCloudNoiseTexture() };
  material.userData.wgslWorld = {
    code: shipExhaustWGSL,
    layout: EXHAUST_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position']],
    textures: [
      { binding: 1, uniform: 'uNoise', kind: '3d', sampler: { binding: 2 } },
      { binding: 3, uniform: 'uCells', kind: '2d', sampler: { binding: 4 } },
      { binding: 5, uniform: 'uBack', kind: '2d' },
    ],
    phase: 'transparent',
    halfRes: true,
    // Up close every pixel is worked out: metres from the slits.
    fullResWithin: 24,
    state: { depthTest: false, depthWrite: false, cullMode: 'front', blend: 'premultiplied' },
    castShadow: false,
    onCompile(mat, renderer) {
      const none = new THREE.DataTexture(new Uint8Array(4), 1, 1); none.needsUpdate = true;
      mat.userData.wgslWorld.uniforms = { ...mat.uniforms, uNoise: { value: sharedVolume(renderer, mat.uniforms.uNoise.value) },
        uBack: { get value() { return wetBackdrop.value ?? none; } } };
    },
  };
}
