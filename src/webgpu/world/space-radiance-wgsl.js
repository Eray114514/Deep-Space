import { worldMaterialPort } from '../registry.js';

// Line-for-line WGSL translation of SpaceRadianceMaterial (src/space-radiance.js).
export const spaceRadianceWGSL = /* wgsl */`
struct SpaceRadianceUniforms { uDim: f32 }
@group(2) @binding(0) var<uniform> U: SpaceRadianceUniforms;
@group(2) @binding(1) var uMap: texture_2d<f32>;
@group(2) @binding(2) var uMapSampler: sampler;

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

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let dir = normalize(in.vDirection);
  let uv = vec2f(atan2(dir.z, dir.x) * RECIP_PI2 + 0.5,
    asin(clamp(dir.y, -1.0, 1.0)) * RECIP_PI + 0.5);
  let radiance = textureSample(uMap, uMapSampler, uv).rgb * (1.0 - U.uDim * 0.985);
  return vec4f(radiance, 1.0);
}
`;

const portBackdrop = worldMaterialPort(function (material) {
  material.userData.wgslWorld = {
    code: spaceRadianceWGSL,
    layout: [['uDim', 'f32']],
    uniforms: material.uniforms,
    attributes: [['position', 'float32x3']],
    textures: [{ binding: 1, uniform: 'uMap', kind: '2d', sampler: { binding: 2 } }],
    phase: 'background',
    // BackSide sphere, no depth: drawn first, under everything.
    state: { depthTest: false, depthWrite: false, cullMode: 'front' },
  };
});

/** Route a SpaceRadiance instance's backdrop through the WGSL world renderer. */
export function portSpaceRadiance(spaceRadiance) {
  portBackdrop(spaceRadiance.material);
}
