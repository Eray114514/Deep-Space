import { noiseWGSL } from './planetary-ring-wgsl.js';
import { giantBelts } from '../../../giant-cloud-belts.js';
// Line-for-line WGSL translation of GasGiant's patched MeshStandardMaterial
// (src/gas-giant-webgl.js, cache key gas-giant-ring-shadow-v1).
// Source: the program WebGL compiled, preprocessed
// (test-results/webgpu-world/programs/gas-giant-251.active.*).
// Reuses THREE_LIGHTING_WGSL (../three-chunks-wgsl.js) and ringShadowWGSL
// (../../post/common/ring-shadow-wgsl.js). Logarithmic depth lines are dropped
// (reversed depth, see ../wgsl-mesh.js).
import { worldMaterialPort } from '../../registry.js';
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';
import { ringShadowWGSL, ringShadowUniformLayout } from '../../post/common/ring-shadow-wgsl.js';

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const GAS_GIANT_LAYOUT = [
  ['diffuse', 'vec3f'],
  ['opacity', 'f32'],
  ['emissive', 'vec3f'],
  ['roughness', 'f32'],
  ['metalness', 'f32'],
  ['fog', 'f32'],
  ['uOpaque', 'f32'],
  ['mapTransform', 'mat3x3f'],
  ['uGasMeshToGroup', 'mat3x3f'],
  ['uGasViewToLocal', 'mat3x3f'],
  ...ringShadowUniformLayout,
];

export const gasGiantWGSL = THREE_LIGHTING_WGSL + /* wgsl */`
${struct('GasGiantUniforms', GAS_GIANT_LAYOUT)}
@group(2) @binding(0) var<uniform> U: GasGiantUniforms;
@group(2) @binding(1) var mapTex: texture_2d<f32>;
@group(2) @binding(2) var mapSampler: sampler;

${ringShadowWGSL}
${noiseWGSL}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vMapUv: vec2f,
  @location(5) vGasLocalPos: vec3f,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
) -> VOut {
  var out: VOut;
  out.vMapUv = (U.mapTransform * vec3f(uv, 1.0)).xy;
  let objectNormal = vec3f(normal);
  var transformedNormal = objectNormal;
  transformedNormal = object.normalMatrix * transformedNormal;
  out.vNormal = normalize(transformedNormal);
  let transformed = vec3f(position);
  out.vGasLocalPos = U.uGasMeshToGroup * position;
  var mvPosition = vec4f(transformed, 1.0);
  mvPosition = object.modelViewMatrix * mvPosition;
  out.position = frame.projectionMatrix * mvPosition;
  out.vViewPosition = -mvPosition.xyz;
  var worldPosition = vec4f(transformed, 1.0);
  worldPosition = object.modelMatrix * worldPosition;
  let shadowWorldNormal = transformNormalByInverseViewMatrix(transformedNormal, frame.viewMatrix);
  if (lights.numDirectionalShadows > 0u) {
    let shadowWorldPosition = worldPosition + vec4f(shadowWorldNormal * lights.directionalLightShadows[0].shadowNormalBias, 0.0);
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0] * shadowWorldPosition;
  }
  out.vFogDepth = -mvPosition.z;
  return out;
}

@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  var diffuseColor = vec4f(U.diffuse, U.opacity);
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  let totalEmissiveRadiance = U.emissive;
  ${giantBelts(true)}
  let roughnessFactor = U.roughness;
  let metalnessFactor = U.metalness;
  let faceDirection = select(-1.0, 1.0, frontFacing);
  let normal = normalize(in.vNormal);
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
    if (directLight.visible && U.uRingShadowEnabled > 0.5) {
      let localLightDir = normalize(U.uGasViewToLocal * directLight.direction);
      directLight.color *= ringShadowTransmission(in.vGasLocalPos, localLightDir);
    }
    RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  for (var i = 0u; i < lights.numDirectionalLights; i++) {
    let directionalLight = lights.directionalLights[i];
    directLight = getDirectionalLightInfo(directionalLight);
    if (directLight.visible && U.uRingShadowEnabled > 0.5) {
      let localLightDir = normalize(U.uGasViewToLocal * directLight.direction);
      directLight.color *= ringShadowTransmission(in.vGasLocalPos, localLightDir);
    }
    if (i < lights.numDirectionalShadows) {
      let directionalLightShadow = lights.directionalLightShadows[0];
      directLight.color *= select(1.0, getShadow(directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity,
        directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, in.vDirectionalShadowCoord0, fragCoordGL(in.position)),
        directLight.visible && object.receiveShadow > 0.5);
    }
    RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  let iblIrradiance = vec3f(0.0);
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) {
    irradiance += getHemisphereLightIrradiance(lights.hemisphereLights[i], geometryNormal);
  }
  let radiance = vec3f(0.0);
  let clearcoatRadiance = vec3f(0.0);
  RE_IndirectDiffuse(irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  RE_IndirectSpecular(radiance, iblIrradiance, clearcoatRadiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  let totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
  let totalSpecular = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
  let outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;
  if (U.uOpaque > 0.5) {
    diffuseColor.a = 1.0;
  }
  var fragColor = vec4f(outgoingLight, diffuseColor.a);
  if (U.fog > 0.5) {
    fragColor = vec4f(applyFog(fragColor.rgb, in.vFogDepth), fragColor.a);
  }
  return fragColor;
}
`;

const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };

/** Route GasGiant's ring-shadowed MeshStandardMaterial through the WGSL world renderer. */
export const portGasGiantMaterial = worldMaterialPort(function (material) {
  const emissive = new THREE.Color();
  const identityMat3 = new THREE.Matrix3();
  const uniforms = {
    diffuse: { get value() { return material.color; } },
    opacity: { get value() { return material.opacity; } },
    emissive: { get value() { return emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity); } },
    roughness: { get value() { return material.roughness; } },
    metalness: { get value() { return material.metalness; } },
    fog: { get value() { return material.fog ? 1 : 0; } },
    uOpaque: { get value() { return material.transparent ? 0 : 1; } },
    map: { get value() { return material.map; } },
    mapTransform: {
      get value() {
        const m = material.map;
        if (!m) return identityMat3;
        if (m.matrixAutoUpdate) m.updateMatrix();
        return m.matrix;
      },
    },
    ...(material.userData.ringShadowUniforms || {}),
  };
  material.userData.wgslWorld = {
    code: gasGiantWGSL,
    layout: GAS_GIANT_LAYOUT,
    uniforms,
    attributes: [['position'], ['normal'], ['uv']],
    textures: [{ binding: 1, uniform: 'map', kind: '2d', sampler: { binding: 2 } }],
    phase: material.transparent ? 'transparent' : 'opaque',
    state: {
      depthTest: material.depthTest !== false,
      depthWrite: material.depthWrite !== false,
      cullMode: CULL[material.side] ?? 'back',
      blend: material.transparent ? 'alpha' : 'none',
    },
    onCompile(mat, renderer) {
      runOnBeforeCompile(mat, renderer);
    },
  };
  return material;
}, { userData: ['ringShadowUniforms'] });
