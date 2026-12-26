import { worldMaterialPort } from '../registry.js';

// Line-for-line WGSL translation of SpaceRadianceMaterial (src/space-radiance.js).
export const spaceRadianceWGSL = /* wgsl */`
struct SpaceRadianceUniforms { uDim: f32, uSkyMode: f32, uPhase: f32, uHalo: f32 }
@group(2) @binding(0) var<uniform> U: SpaceRadianceUniforms;
@group(2) @binding(1) var uMap: texture_2d<f32>;
@group(2) @binding(2) var uMapSampler: sampler;
@group(2) @binding(3) var uLight: texture_2d<f32>;
@group(2) @binding(4) var uLightSampler: sampler;
@group(2) @binding(5) var uCap: texture_2d<f32>;
@group(2) @binding(6) var uCapSampler: sampler;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vDirection: vec3f,
}

@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut;
  out.vDirection = normalize(position);
  out.position = frame.projectionMatrix * object.modelViewMatrix * vec4f(position, 1.0);
  return out;
}

const RECIP_PI: f32 = 0.31830988618;
const RECIP_PI2: f32 = 0.15915494309;

fn plate(uv: vec2f) -> vec3f {
  var dx = dpdx(uv);
  var dy = dpdy(uv);
  dx.x -= floor(dx.x + .5);
  dy.x -= floor(dy.x + .5);
  return textureSampleGrad(uMap, uMapSampler, uv, dx, dy).rgb;
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let dir = normalize(in.vDirection);
  let uv = vec2f(atan2(dir.z, dir.x) * RECIP_PI2 + 0.5,
    asin(clamp(dir.y, -1.0, 1.0)) * RECIP_PI + 0.5);
  var radiance: vec3f;
  if (U.uSkyMode < .5) {
    radiance = plate(uv);
  } else if (U.uSkyMode < 1.5) {
    let c = plate(vec2f(uv.x, (uv.y - .5) * (8.0 / 3.0) + .5));
    // The plate ends at thirty-four degrees and its light with it, in a line. Let the disc thin out
    // on its own long before that, as it does for an eye inside it.
    let away = abs(uv.y - .5) * 180.0;
    radiance = c * c * .34 * exp(-pow(away / 15.0, 1.3));
  } else {
    let light = textureSampleLevel(uLight, uLightSampler, uv, 0.0);
    let lat = (uv.y - .5) / RECIP_PI + light.a;
    let warp = .07 * (dir.z * cos(13.0 * U.uPhase) + dir.x * sin(13.0 * U.uPhase));
    let v = .5 + .85 * (lat + warp * .48);
    let w = .5 - .92 * (lat - warp - .06);
    let a = plate(vec2f(uv.x + U.uPhase, v));
    let b = plate(vec2f(uv.x - U.uPhase * .71 + .24, w));
    var dust = mix(a, b, .24 + U.uHalo * .28) / vec3f(.209, .225, .238);
    let spin = U.uPhase * 6.2831853;
    let p = dir.xz * (.497 / (1.0 + abs(dir.y)));
    let capUV = vec2f(p.x * cos(spin) - p.y * sin(spin), p.x * sin(spin) + p.y * cos(spin));
    let cap = textureSample(uCap, uCapSampler, .5 + capUV).rgb / vec3f(.209, .225, .238);
    let blend = max(.94 * U.uHalo, smoothstep(.19, .41, abs(lat)));
    dust = mix(dust, cap, blend);
    radiance = light.rgb * dust * dust;
  }
  if (U.uSkyMode > .5) { radiance += vec3f(.00016, .0002, .00032); }
  return vec4f(radiance * (1.0 - U.uDim), 1.0);
}
`;

const portBackdrop = worldMaterialPort(function (material) {
  material.userData.wgslWorld = {
    code: spaceRadianceWGSL,
    layout: [['uDim', 'f32'], ['uSkyMode', 'f32'], ['uPhase', 'f32'], ['uHalo', 'f32']],
    uniforms: material.uniforms,
    attributes: [['position', 'float32x3']],
    textures: [
      { binding: 1, uniform: 'uMap', kind: '2d', sampler: { binding: 2 } },
      { binding: 3, uniform: 'uLight', kind: '2d', sampler: { binding: 4 } },
      { binding: 5, uniform: 'uCap', kind: '2d', sampler: { binding: 6 } },
    ],
    phase: 'background',
    // BackSide sphere, no depth: drawn first, under everything.
    state: { depthTest: false, depthWrite: false, cullMode: 'front' },
  };
});

/** Route a SpaceRadiance instance's backdrop through the WGSL world renderer. */
export function portSpaceRadiance(spaceRadiance) {
  portBackdrop(spaceRadiance.material);
}
