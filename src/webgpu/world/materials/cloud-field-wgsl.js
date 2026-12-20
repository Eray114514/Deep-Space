// Line-for-line WGSL translation of the planet analytic cloud deck: the
// MeshBasicMaterial patched by applyCloudField (src/shaders-webgl.js), used by
// planet.js for cloudMesh (lower deck) and cloudMesh2 (upper deck).
// Source: the program WebGL compiled, preprocessed
// (`node tools/webgpu-world/capture-programs.js cloud-field orbit`,
// test-results/webgpu-world/programs/cloud-field-orbit-*.active.*). Every
// variant compiles the same GLSL text: localLayer (synoptic weather), the
// upper deck and an external weatherMap only change uniform values
// (uLocalLayer, uLayerHigh, uWeatherReady); the cache keys low / high /
// legacy differ but the programs do not. Defines in effect: USE_FOG FOG_EXP2,
// DOUBLE_SIDED (no normal use), USE_LOGARITHMIC_DEPTH_BUFFER (dropped:
// reversed depth). linearToOutputTexel is the identity (linear-sRGB target).
// Gate: tools/webgpu-world/cloud-field-paritytest.js.
//
// Translation notes:
// - The vertex and fragment programs each declare a weatherSystem(); WGSL
//   has one module, so the vertex copy is weatherSystem_vs. GLSL vertex
//   texture() has an implicit LOD of 0: textureSampleLevel(..., 0.0).
// - weatherAtlasSample (texelFetch) reads uWeatherSystem / uSurfaceAtlas
//   with textureLoad. When the deck receives the planet's weather atlas
//   (every in-game deck: planet.js always passes cloudShadowTex /
//   cloudWeatherHiTex), the renderer's texelData table refreshes the GPU bytes
//   when a new forecast is published. The binding also carries the sampler for
//   weatherSystem(), which only runs when uWeatherReady < 0.5.
// - three's chunks: fog from the shared library (FOG_WGSL); the unlit basic
//   lighting (indirectDiffuse = 1 * diffuseColor.rgb) is kept as written.
// - Functions the program declares but never calls are not carried: pow2,
//   pow3, pow4, max3, average, rand, precisionSafeLength, transformDirection,
//   transformNormalByInverseViewMatrix, transformDirectionByInverseViewMatrix,
//   isPerspectiveMatrix (log depth only), equirectUv, BRDF_Lambert,
//   F_Schlick, luminance and the colour-space helpers.
import * as THREE from 'three/webgpu';
import { worldMaterialPort } from '../../registry.js';
import { FOG_WGSL } from '../three-chunks-wgsl.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';

export const CLOUD_FIELD_LAYOUT = [
  ['diffuse', 'vec3f'],
  ['opacity', 'f32'],
  ['uCOff', 'vec3f'],
  ['fog', 'f32'],
  ['uCSun', 'vec3f'],
  ['uWeatherReady', 'f32'],
  ['uSurfaceSpin', 'mat3x3f'],
  ['uLocalLayer', 'f32'],
  ['uLayerHigh', 'f32'],
  ['uSurfaceRange', 'f32'],
  ['uDeckBaseAltitude', 'f32'],
  ['uCov0', 'f32'],
  ['uCov1', 'f32'],
  ['uCloudRelief', 'f32'],
  ['uCamProx', 'f32'],
  ['uSurfaceView', 'f32'],
];

const struct = `struct CloudFieldUniforms {\n${CLOUD_FIELD_LAYOUT.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

export const cloudFieldWGSL = FOG_WGSL + /* wgsl */`
${struct}
@group(2) @binding(0) var<uniform> U: CloudFieldUniforms;
@group(2) @binding(1) var uCloudNoise: texture_2d<f32>;
@group(2) @binding(2) var uCloudNoiseSampler: sampler;
@group(2) @binding(3) var uWeatherSystem: texture_2d<f32>;
@group(2) @binding(4) var uWeatherSystemSampler: sampler;
@group(2) @binding(5) var uSurfaceAtlas: texture_2d<f32>;

// ---- weatherAtlasGLSL (src/cloud/weather-atlas.js)
fn synopticCoverage(encoded: f32, transitionWidth: f32) -> f32 {
  return smoothstep(-transitionWidth, transitionWidth, (encoded - 0.5) * 4.0);
}
// Driver atan/acos approximations can shift steep regional terrain by metres.
// Reduce atan to |x| <= tan(pi/8), then use the convergent odd series. This
// preserves the authored atlas mapping at Float32 precision on ANGLE/D3D11.
fn weatherAtan2(y: f32, x: f32) -> f32 {
  let a = abs(vec2f(x, y));
  let ratio = min(a.x, a.y) / max(max(a.x, a.y), 1e-30);
  let reduce = ratio > 0.414213562373095;
  let t = select(ratio, (ratio - 1.0) / (ratio + 1.0), reduce);
  let z = t * t;
  var angle = t * (1.0 + z * (-1.0 / 3.0 + z * (1.0 / 5.0 + z * (-1.0 / 7.0 + z * (1.0 / 9.0
    + z * (-1.0 / 11.0 + z * (1.0 / 13.0 + z * (-1.0 / 15.0 + z * (1.0 / 17.0 + z * (-1.0 / 19.0))))))))));
  if (reduce) { angle += 0.7853981633974483; }
  if (a.y > a.x) { angle = 1.5707963267948966 - angle; }
  if (x < 0.0) { angle = 3.141592653589793 - angle; }
  return select(angle, -angle, y < 0.0);
}
fn weatherAtlasUV(direction: vec3f) -> vec2f {
  let d = normalize(direction);
  // Longitude is undefined at the poles; use the same meridian on CPU/GPU.
  let u = select(0.5 + weatherAtan2(-d.z, -d.x) * 0.15915494309189535, 0.5, dot(d.xz, d.xz) < 1e-12);
  return vec2f(u,
    weatherAtan2(length(d.xz), d.y) * 0.3183098861837907);
}
fn weatherAtlasSample(atlas: texture_2d<f32>, direction: vec3f) -> vec4f {
  let size = vec2i(textureDimensions(atlas, 0));
  let p = weatherAtlasUV(direction) * vec2f(size) - 0.5;
  let cell = vec2i(floor(p));
  let f = fract(p);
  let x0 = (cell.x % size.x + size.x) % size.x;
  let x1 = (x0 + 1) % size.x;
  let y0 = clamp(cell.y, 0, size.y - 1);
  let y1 = clamp(cell.y + 1, 0, size.y - 1);
  return mix(mix(textureLoad(atlas, vec2i(x0, y0), 0), textureLoad(atlas, vec2i(x1, y0), 0), f.x),
    mix(textureLoad(atlas, vec2i(x0, y1), 0), textureLoad(atlas, vec2i(x1, y1), 0), f.x), f.y);
}

// ---- vertex patch
fn cloudVertexFbm(d: vec3f) -> f32 {
  var f = textureSampleLevel(uCloudNoise, uCloudNoiseSampler, d.xy * 0.55 + U.uCOff.xy, 0.0).g * 0.5;
  f += textureSampleLevel(uCloudNoise, uCloudNoiseSampler, d.yz * 1.15 + U.uCOff.yz, 0.0).r * 0.25;
  f += textureSampleLevel(uCloudNoise, uCloudNoiseSampler, d.zx * 2.35 + U.uCOff.zx, 0.0).g * 0.125;
  return f / 0.875;
}
fn weatherSystem_vs(d_in: vec3f) -> f32 {
  var d = d_in;
  d /= abs(d.x) + abs(d.y) + abs(d.z);
  var oct = d.xz;
  if (d.y < 0.0) { oct = (1.0 - abs(oct.yx)) * sign(oct.xy); }
  return textureSampleLevel(uWeatherSystem, uWeatherSystemSampler, oct * 0.5 + 0.5, 0.0).r;
}
fn cloudVertexAmount(d: vec3f) -> f32 {
  if (U.uWeatherReady > 0.5) {
    let amount = weatherAtlasSample(uWeatherSystem, d).r;
    return select(amount, synopticCoverage(amount, select(0.12, 0.14, U.uLayerHigh > 0.5)), U.uLocalLayer > 0.5);
  }
  let fine = cloudVertexFbm(d);
  let base = smoothstep(U.uCov0, U.uCov1, fine);
  let system = weatherSystem_vs(d) * smoothstep(0.24, 0.68, fine) * 0.86;
  return max(base, system);
}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vCDir: vec3f,
  @location(1) vFogDepth: f32,
  @location(2) vDeckSun: f32,
}

@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut;
  var transformed = vec3f(position);
  out.vCDir = normalize(position);
  // Match applyCloudField's distant moon phase, independent of render resolution.
  let remote = smoothstep(4.0, 15.0, length(object.modelViewMatrix[3].xyz) /
    length((object.modelViewMatrix * vec4f(position, 0.0)).xyz));
  let mu = dot(out.vCDir, U.uCSun);
  out.vDeckSun = mix(1.0, 0.008 + 0.68 * sqrt(max(mu, 0.0)) * smoothstep(0.0, 0.16, mu), remote);
  let vertexCloud = cloudVertexAmount(out.vCDir);
  var altitudeShift = U.uCloudRelief * pow(vertexCloud, 1.15);
  if (U.uLocalLayer > 0.5) {
    let layer = weatherAtlasSample(uSurfaceAtlas, out.vCDir);
    let surface = (weatherAtlasSample(uSurfaceAtlas,
      U.uSurfaceSpin * out.vCDir).g * 2.0 - 1.0) * U.uSurfaceRange;
    let targetAltitude = select(max(250.0, surface + 350.0 + layer.a * 3850.0 + 1100.0),
      11200.0, U.uLayerHigh > 0.5);
    altitudeShift += targetAltitude - U.uDeckBaseAltitude;
  }
  transformed += out.vCDir * altitudeShift;
  var mvPosition = vec4f(transformed, 1.0);
  mvPosition = object.modelViewMatrix * mvPosition;
  out.position = frame.projectionMatrix * mvPosition;
  out.vFogDepth = -mvPosition.z;
  return out;
}

// ---- fragment patch
fn cloudFbm(d: vec3f) -> f32 {
  let s = mix(1.0, 5.4, U.uSurfaceView);
  var f = textureSample(uCloudNoise, uCloudNoiseSampler, d.xy * (0.55 * s) + U.uCOff.xy).g * 0.5;
  f += textureSample(uCloudNoise, uCloudNoiseSampler, d.yz * (1.15 * s) + U.uCOff.yz).r * 0.25;
  f += textureSample(uCloudNoise, uCloudNoiseSampler, d.zx * (2.35 * s) + U.uCOff.zx).g * 0.125;
  f += textureSample(uCloudNoise, uCloudNoiseSampler, d.xy * (4.8 * s) - U.uCOff.xz).r * 0.0625;
  return f / 0.9375;
}
fn weatherSystem(d_in: vec3f) -> f32 {
  var d = d_in;
  d /= abs(d.x) + abs(d.y) + abs(d.z);
  var oct = d.xz;
  if (d.y < 0.0) { oct = (1.0 - abs(oct.yx)) * sign(oct.xy); }
  return textureSample(uWeatherSystem, uWeatherSystemSampler, oct * 0.5 + 0.5).r;
}
fn cloudAmount(d: vec3f) -> f32 {
  if (U.uWeatherReady > 0.5) {
    let amount = weatherAtlasSample(uWeatherSystem, d).r;
    return select(amount, synopticCoverage(amount, select(0.12, 0.14, U.uLayerHigh > 0.5)), U.uLocalLayer > 0.5);
  }
  let fine = cloudFbm(d);
  let base = smoothstep(
    U.uCov0 - 0.02 * U.uSurfaceView,
    U.uCov1 - 0.10 * U.uSurfaceView,
    fine);
  let system = weatherSystem(d) * smoothstep(0.24, 0.68, fine) * 0.86;
  return max(base, system);
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  var diffuseColor = vec4f(U.diffuse, U.opacity);
  {
    let nd = normalize(in.vCDir);
    let a = cloudAmount(nd);
    // Dense orbital cores must read as kilometres of suspended water,
    // not translucent paint on the planet. A sub-linear response keeps
    // broad opaque bodies while retaining soft procedural edges.
    diffuseColor.a *= pow(a, mix(0.95, 0.72, U.uSurfaceView)) * U.uCamProx;
    // volumetric look from one extra tap: density INCREASING toward
    // the sun means we're in a cloud's shadowed core; decreasing
    // means a sunlit edge. Thick cores also darken (their own bulk).
    let aSun = cloudAmount(normalize(nd + U.uCSun * 0.05));
    let self_ = clamp(1.0 - (aSun - a) * 1.9, 0.42, 1.18);
    diffuseColor = vec4f(diffuseColor.rgb * (self_ * (1.0 - a * 0.3) * in.vDeckSun), diffuseColor.a);
  }
  var indirectDiffuse = vec3f(0.0);
  indirectDiffuse += vec3f(1.0);
  indirectDiffuse *= diffuseColor.rgb;
  let outgoingLight = indirectDiffuse;
  var fragColor = vec4f(outgoingLight, diffuseColor.a);
  if (U.fog > 0.5) {
    fragColor = vec4f(applyFog(fragColor.rgb, in.vFogDepth), fragColor.a);
  }
  return fragColor;
}
`;

const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };

/**
 * Route an applyCloudField deck through the WGSL world renderer. The patch's
 * uniforms are created by its own onBeforeCompile (run on a stand-in shader
 * at the first draw) and stored on material.userData.shader, where planet.js
 * updates them; the weather texture uniforms are the closure objects
 * planet.js retargets through userData.weatherSystemTextureNode /
 * surfaceSystemTextureNode.
 */
export const portCloudField = worldMaterialPort(function (material) {
  // Only applyCloudField's own procedural fallback (weatherMap null, a
  // RedFormat octahedral texture) is not an RGBA weather atlas.
  const atlas = !material.userData.weatherSystemTextureOwned;
  material.userData.wgslWorld = {
    code: cloudFieldWGSL,
    layout: CLOUD_FIELD_LAYOUT,
    uniforms: {},
    attributes: [['position']],
    textures: [
      { binding: 1, uniform: 'uCloudNoise', sampler: { binding: 2 } },
      { binding: 3, uniform: 'uWeatherSystem', texelData: atlas, sampler: { binding: 4 } },
      { binding: 5, uniform: 'uSurfaceAtlas', texelData: atlas },
    ],
    phase: 'transparent',
    castShadow: false,
    // transparent, NormalBlending, premultipliedAlpha false on WebGL:
    // blendFuncSeparate(SRC_ALPHA, ONE_MINUS_SRC_ALPHA, ONE, ONE_MINUS_SRC_ALPHA).
    // DoubleSide with forceSinglePass: one draw, no culling (the renderer
    // splits transparent DoubleSide only when forceSinglePass is false).
    get state() {
      return {
        depthTest: material.depthTest !== false,
        depthWrite: material.depthWrite !== false,
        cullMode: CULL[material.side] ?? 'back',
        blend: material.transparent ? 'alpha' : 'none',
      };
    },
    onCompile(mat, renderer) {
      // dfgLUT is in three's basic uniform set but the program never reads it.
      const { dfgLUT, ...uniforms } = runOnBeforeCompile(mat, renderer).uniforms;
      mat.userData.wgslWorld.uniforms = {
        ...uniforms,
        diffuse: { get value() { return mat.color; } },
        opacity: { get value() { return mat.opacity; } },
        fog: { get value() { return mat.fog ? 1 : 0; } },
      };
    },
  };
  return material;
}, { userData: ['weatherSystemTexture', 'weatherSystemTextureOwned', 'weatherSystemTextureNode', 'surfaceSystemTextureNode'] });
