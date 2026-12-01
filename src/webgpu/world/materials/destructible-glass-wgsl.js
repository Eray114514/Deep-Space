// Line-for-line WGSL translation of the destructible architectural glass
// material (createDestructibleGlassMaterial in src/surface/destructibles.js,
// cache key `ds-gh-destructible-glass-v1`): three r185's MeshStandardMaterial
// (transparent, DoubleSide, depthWrite: false, envMapIntensity: 2.2) with the
// PMREM environment map (ENVMAP_TYPE_CUBE_UV) plus per-vertex `crack`
// attribute, procedural Voronoi fracture lines (`ghGlassHash2`, `ghGlassEdge`),
// and Fresnel-weighted glass alpha/specular composition.
// Source: the programs WebGL compiled at the Forward Camp (ground view),
// preprocessed (test-results/webgpu-world/programs/
// ds-gh-destructible-glass-v1-ground-{180,181}.active.*).
// Reuses THREE_LIGHTING_WGSL (../three-chunks-wgsl.js) and the PMREM chunks of
// ./three-extra-chunks-wgsl.js. Logarithmic depth lines are dropped (reversed
// depth, see ../wgsl-mesh.js).
//
// Translation notes:
// - WebGL draws transparent DoubleSide materials in two passes: BackSide with
//   `#define FLIP_SIDED` (`transformedNormal = -transformedNormal`, program
//   #180) and FrontSide (#181). Single-pass `cullMode: 'none'` reproduces the
//   facing normal via `normalize(in.vNormal) * faceDirection` and selects
//   between front/back shadow-biased coordinates with `frontFacing`.
// - Original GLSL calls `fwidth(gq.x) + fwidth(gq.y)` inside the non-uniform
//   `if (vCrack > 0.01)` branch; WGSL requires derivatives in uniform control
//   flow, so `gq` and `aw` are evaluated unconditionally before the branch.
// - Original GLSL writes `smoothstep(1.2, 0.25, aw)` with `edge0 > edge1`
//   (undefined in GLSL ES 3.00 and a validation error in WGSL); translated as
//   `1.0 - smoothstep(0.25, 1.2, aw)`, which matches ANGLE/D3D11's evaluation.
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { ENVMAP_CUBE_UV_LAYOUT, ENVMAP_CUBE_UV_WGSL, envMapCubeUVUniforms } from './three-extra-chunks-wgsl.js';

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const GLASS_LAYOUT = [
  ['diffuse', 'vec3f'],
  ['opacity', 'f32'],
  ['emissive', 'vec3f'],
  ['roughness', 'f32'],
  ['metalness', 'f32'],
  ['fog', 'f32'],
  ['useEnvMap', 'f32'],
  ...ENVMAP_CUBE_UV_LAYOUT,
];

export const destructibleGlassWGSL = THREE_LIGHTING_WGSL + /* wgsl */`
${struct('DestructibleGlassUniforms', GLASS_LAYOUT)}
@group(2) @binding(0) var<uniform> U: DestructibleGlassUniforms;
@group(2) @binding(1) var envMap: texture_2d<f32>;
@group(2) @binding(2) var envMapSampler: sampler;

${ENVMAP_CUBE_UV_WGSL}

fn ghGlassHash2(p_in: vec2f) -> vec2f {
  let p = vec2f(dot(p_in, vec2f(127.1, 311.7)), dot(p_in, vec2f(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}

fn ghGlassEdge(x: vec2f) -> f32 {
  let n = floor(x);
  let f = fract(x);
  var mg = vec2f(0.0);
  var mr = vec2f(0.0);
  var md = 8.0;
  for (var j: i32 = -1; j <= 1; j++) {
    for (var i: i32 = -1; i <= 1; i++) {
      let g = vec2f(f32(i), f32(j));
      let r = g + ghGlassHash2(n + g) - f;
      let d = dot(r, r);
      if (d < md) { md = d; mr = r; mg = g; }
    }
  }
  md = 8.0;
  for (var j: i32 = -2; j <= 2; j++) {
    for (var i: i32 = -2; i <= 2; i++) {
      let g = mg + vec2f(f32(i), f32(j));
      let r = g + ghGlassHash2(n + g) - f;
      if (dot(mr - r, mr - r) > 0.00001) {
        md = min(md, dot(0.5 * (mr + r), normalize(r - mr)));
      }
    }
  }
  return md;
}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vDirectionalShadowCoord0Back: vec4f,
  @location(5) vCrack: f32,
  @location(6) vGuv: vec2f,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) crack: f32,
) -> VOut {
  var out: VOut;
  let objectNormal = vec3f(normal);
  var transformedNormal = objectNormal;
  transformedNormal = object.normalMatrix * transformedNormal;
  out.vNormal = normalize(transformedNormal);
  let transformed = vec3f(position);
  out.vCrack = crack;
  out.vGuv = uv;
  var mvPosition = vec4f(transformed, 1.0);
  mvPosition = object.modelViewMatrix * mvPosition;
  out.position = frame.projectionMatrix * mvPosition;
  out.vViewPosition = -mvPosition.xyz;
  var worldPosition = vec4f(transformed, 1.0);
  worldPosition = object.modelMatrix * worldPosition;
  let shadowWorldNormal = transformNormalByInverseViewMatrix(transformedNormal, frame.viewMatrix);
  if (lights.numDirectionalShadows > 0u) {
    let bias = lights.directionalLightShadows[0].shadowNormalBias;
    let shadowWorldPosition = worldPosition + vec4f(shadowWorldNormal * bias, 0.0);
    let shadowWorldPositionBack = worldPosition + vec4f(-shadowWorldNormal * bias, 0.0);
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0] * shadowWorldPosition;
    out.vDirectionalShadowCoord0Back = lights.directionalShadowMatrix[0] * shadowWorldPositionBack;
  }
  out.vFogDepth = -mvPosition.z;
  return out;
}

@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  var diffuseColor = vec4f(U.diffuse, U.opacity);
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  let totalEmissiveRadiance = U.emissive;

  let gq = in.vGuv * 5.5;
  let aw = fwidth(gq.x) + fwidth(gq.y) + 0.004;
  var gCk = 0.0;
  if (in.vCrack > 0.01) {
    let e = min(ghGlassEdge(gq), ghGlassEdge(gq * 2.7 + 3.7) * 0.75);
    let ln = (1.0 - smoothstep(aw * 0.5, aw * 1.6 + 0.012, e)) * (1.0 - smoothstep(0.25, 1.2, aw));
    gCk = in.vCrack * (0.06 + 0.94 * ln);
    diffuseColor = vec4f(
      mix(diffuseColor.rgb, vec3f(0.92, 0.97, 1.0), gCk),
      clamp(diffuseColor.a + in.vCrack * (0.04 + 0.82 * ln), 0.0, 1.0),
    );
  }

  let roughnessFactor = U.roughness;
  let metalnessFactor = U.metalness;
  let faceDirection = select(-1.0, 1.0, frontFacing);
  let normal = normalize(in.vNormal) * faceDirection;
  let nonPerturbedNormal = normal;

  var material: PhysicalMaterial;
  material.diffuseColor = diffuseColor.rgb;
  material.diffuseContribution = diffuseColor.rgb * (1.0 - metalnessFactor);
  material.metalness = metalnessFactor;
  let dxy = max(abs(dpdx(nonPerturbedNormal)), abs(dpdy(nonPerturbedNormal)));
  let geometryRoughness = max(max(dxy.x, dxy.y), dxy.z);
  material.roughness = max(roughnessFactor, 0.0525);
  material.roughness += geometryRoughness;
  material.roughness = min(material.roughness, 1.0);
  material.specularColor = vec3f(0.04);
  material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);
  material.specularF90 = 1.0;

  let geometryPosition = -in.vViewPosition;
  let geometryNormal = normal;
  let geometryViewDir = select(normalize(in.vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  let geometryClearcoatNormal = vec3f(0.0);
  var directLight: IncidentLight;
  for (var i = 0u; i < lights.numPointLights; i++) {
    let pointLight = lights.pointLights[i];
    directLight = getPointLightInfo(pointLight, geometryPosition);
    RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  let shadowCoord0 = select(in.vDirectionalShadowCoord0Back, in.vDirectionalShadowCoord0, frontFacing);
  for (var i = 0u; i < lights.numDirectionalLights; i++) {
    let directionalLight = lights.directionalLights[i];
    directLight = getDirectionalLightInfo(directionalLight);
    if (i < lights.numDirectionalShadows) {
      let directionalLightShadow = lights.directionalLightShadows[0];
      directLight.color *= select(1.0, getShadow(directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity,
        directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, shadowCoord0, fragCoordGL(in.position)),
        directLight.visible && object.receiveShadow > 0.5);
    }
    RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  var iblIrradiance = vec3f(0.0);
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) {
    irradiance += getHemisphereLightIrradiance(lights.hemisphereLights[i], geometryNormal);
  }
  var radiance = vec3f(0.0);
  let clearcoatRadiance = vec3f(0.0);
  if (U.useEnvMap > 0.5) {
    iblIrradiance += getIBLIrradiance(geometryNormal);
    radiance += getIBLRadiance(geometryViewDir, geometryNormal, material.roughness);
  }
  RE_IndirectDiffuse(irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  RE_IndirectSpecular(radiance, iblIrradiance, clearcoatRadiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);

  let totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
  let totalSpecular = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
  let gFres = pow(clamp(1.0 - abs(dot(normalize(in.vViewPosition), normal)), 0.0, 1.0), 4.0);
  let gA = clamp(diffuseColor.a + gFres * 0.45, 0.0, 1.0);
  var fragColor = vec4f(
    totalDiffuse * mix(0.14, 0.65, gCk) + totalEmissiveRadiance + totalSpecular / max(gA, 0.06),
    gA,
  );
  // linearToOutputTexel: identity into the linear HDR frame target.
  if (U.fog > 0.5) {
    fragColor = vec4f(applyFog(fragColor.rgb, in.vFogDepth), fragColor.a);
  }
  return fragColor;
}
`;

const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };
const _flipY = new THREE.Matrix3().set(1, 0, 0, 0, -1, 0, 0, 0, 1);

/**
 * Route createDestructibleGlassMaterial() (src/surface/destructibles.js)
 * through the WGSL world renderer. Built-in PBR and PMREM uniforms follow the
 * material's properties each draw, as WebGL's refreshUniformsStandard.
 */
export function portDestructibleGlass(material) {
  if (!material?.isMeshStandardMaterial) return material;
  const emissive = new THREE.Color();
  const envRot = new THREE.Matrix3();
  const cubeUVEnvMap = () => (material.envMap?.mapping === THREE.CubeUVReflectionMapping ? material.envMap : null);
  const envUniforms = envMapCubeUVUniforms(material, cubeUVEnvMap);
  const uniforms = {
    diffuse: { get value() { return material.color; } },
    opacity: { get value() { return material.opacity; } },
    emissive: { get value() { return emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity); } },
    roughness: { get value() { return material.roughness; } },
    metalness: { get value() { return material.metalness; } },
    fog: { get value() { return material.fog ? 1 : 0; } },
    useEnvMap: { get value() { return cubeUVEnvMap() ? 1 : 0; } },
    envMap: { get value() { return cubeUVEnvMap(); } },
    ...envUniforms,
    envMapRotation: {
      get value() {
        envRot.copy(envUniforms.envMapRotation.value);
        // WebGPU PMREMGenerator renders into a RenderTarget with inverted Y
        // (three.webgpu.js PMREMNode: materialEnvRotation * vec3(x, -y, z)).
        if (cubeUVEnvMap()?.isRenderTargetTexture) envRot.multiply(_flipY);
        return envRot;
      },
    },
  };
  material.userData.wgslWorld = {
    code: destructibleGlassWGSL,
    layout: GLASS_LAYOUT,
    uniforms,
    attributes: [['position'], ['normal'], ['uv'], ['crack']],
    textures: [{ binding: 1, uniform: 'envMap', kind: '2d', sampler: { binding: 2 } }],
    phase: 'transparent',
    castShadow: false,
    get state() {
      return {
        depthTest: material.depthTest !== false,
        depthWrite: material.depthWrite !== false,
        cullMode: CULL[material.side] ?? 'none',
        blend: material.transparent ? 'alpha' : 'none',
      };
    },
  };
  return material;
}
