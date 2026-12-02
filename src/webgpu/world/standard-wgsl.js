// Line-for-line WGSL translation of three r185's MeshStandardMaterial program
// (meshphysical vert/frag with STANDARD and optional CubeUV environment) for the
// WGSL world renderer. It is the gate for the shared lighting library
// (./three-chunks-wgsl.js): tools/webgpu-world/standard-paritytest.js compares
// it with WebGL on the game's light set. Source: the compiled program saved by
// `standard-paritytest.js --capture` (test-results/webgpu-world/programs).
import { worldMaterialPort } from '../registry.js';
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from './three-chunks-wgsl.js';
import { ENVMAP_CUBE_UV_LAYOUT, ENVMAP_CUBE_UV_WGSL, envMapCubeUVUniforms } from './materials/three-extra-chunks-wgsl.js';

const vertexBody = /* wgsl */`var out: VOut;
  out.vColor = vertexTint;
  let transformedNormal = object.normalMatrix * objectNormal;
  out.vNormal = normalize(transformedNormal);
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
  return out;`;

function standardShader(vertexColors, environment = false) {
  const first = vertexColors ? 3 : 2;
  const colorInput = vertexColors ? ', @location(2) tint: vec3f' : '';
  const tint = vertexColors ? 'tint' : 'vec3f(1.0)';
  const matrixInputs = [0, 1, 2, 3].map(i => `@location(${first + i}) c${i}: vec4f`).join(', ');
  return THREE_LIGHTING_WGSL + /* wgsl */`
struct StandardUniforms {
  diffuse: vec3f,
  opacity: f32,
  emissive: vec3f,
  roughness: f32,
  metalness: f32,
  fog: f32,
  ${environment ? ENVMAP_CUBE_UV_LAYOUT.map(([name, type]) => name + ': ' + type + ',').join('\n  ') : ''}
}
@group(2) @binding(0) var<uniform> U: StandardUniforms;
${environment ? `@group(2) @binding(1) var envMap: texture_2d<f32>;
@group(2) @binding(2) var envMapSampler: sampler;
${ENVMAP_CUBE_UV_WGSL}` : ''}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vColor: vec3f,
}

@vertex fn vs(@location(0) position: vec3f, @location(1) normal: vec3f${colorInput}) -> VOut {
  let vertexTint = ${tint};
  var objectNormal = normal;
  var transformed = position;
  /* world_deform_vertex */
  ${vertexBody}
}

fn instanceVertex(position: vec3f, normal: vec3f, m: mat4x4f, color: vec3f) -> VOut {
  let im = mat3x3f(m[0].xyz, m[1].xyz, m[2].xyz);
  let scale2 = vec3f(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2]));
  let transformed = (m * vec4f(position, 1.0)).xyz;
  let objectNormal = im * (normal / scale2);
  let vertexTint = color;
  ${vertexBody}
}

@vertex fn vsInstanced(@location(0) p: vec3f, @location(1) n: vec3f${colorInput},
    ${matrixInputs}) -> VOut {
  return instanceVertex(p, n, mat4x4f(c0, c1, c2, c3), ${tint});
}

@vertex fn vsInstancedColor(@location(0) p: vec3f, @location(1) n: vec3f${colorInput},
    ${matrixInputs}, @location(${first + 4}) color: vec3f) -> VOut {
  return instanceVertex(p, n, mat4x4f(c0, c1, c2, c3), color * ${tint});
}

@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  var diffuseColor = vec4f(U.diffuse * in.vColor, U.opacity);
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  let totalEmissiveRadiance = U.emissive;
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
  material.roughness = max(roughnessFactor, 0.0525); material.roughness += geometryRoughness;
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
  for (var i = 0u; i < lights.numDirectionalLights; i++) {
    let directionalLight = lights.directionalLights[i];
    directLight = getDirectionalLightInfo(directionalLight);
    if (i < lights.numDirectionalShadows) {
      let directionalLightShadow = lights.directionalLightShadows[0];
      directLight.color *= select(1.0, getShadow(directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity,
        directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, in.vDirectionalShadowCoord0, fragCoordGL(in.position)),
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
  ${environment ? `if (U.CUBEUV_TEXEL_HEIGHT > 0.0) {
    iblIrradiance = getIBLIrradiance(geometryNormal);
    radiance = getIBLRadiance(geometryViewDir, geometryNormal, material.roughness);
  }` : ''}
  let clearcoatRadiance = vec3f(0.0);
  RE_IndirectDiffuse(irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  RE_IndirectSpecular(radiance, iblIrradiance, clearcoatRadiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  let totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
  let totalSpecular = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
  let outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;
  diffuseColor.a = 1.0;
  var fragColor = vec4f(outgoingLight, diffuseColor.a);
  // linearToOutputTexel: identity into the linear HDR frame target.
  if (U.fog > 0.5) {
    fragColor = vec4f(applyFog(fragColor.rgb, in.vFogDepth), fragColor.a);
  }
  return fragColor;
}
`;
}

export const standardWGSL = standardShader(false);
const coloredStandardWGSL = standardShader(true);
const standardShaders = [standardWGSL, coloredStandardWGSL];
const environmentShaders = [standardShader(false, true), standardShader(true, true)];
const standardInputs = [['position', 'vec3f'], ['normal', 'vec3f']];
const coloredInputs = [...standardInputs, ['color', 'vec3f']];

const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };

/**
 * Draw an untextured MeshStandardMaterial with an optional PMREM through
 * the WGSL world renderer. The uniforms read
 * the material's properties each draw, as WebGL's refreshUniformsStandard.
 */
export const portStandardMaterial = worldMaterialPort(function (material, environment = false) {
  if (!material.isMeshStandardMaterial) throw new TypeError('portStandardMaterial expects a MeshStandardMaterial');
  const emissive = new THREE.Color();
  const shaders = environment ? environmentShaders : standardShaders;
  const cubeUV = () => material.envMap?.mapping === THREE.CubeUVReflectionMapping ? material.envMap : null;
  let customCode, customInputs;
  material.userData.wgslWorld = {
    get code() { return customCode ?? shaders[Number(material.vertexColors)]; },
    set code(value) { customCode = value; },
    get version() { return Number(material.vertexColors); },
    deformation: true,
    instanceVertex: 'vsInstanced',
    instanceColorVertex: 'vsInstancedColor',
    layout: [
      ['diffuse', 'vec3f'], ['opacity', 'f32'], ['emissive', 'vec3f'], ['roughness', 'f32'],
      ['metalness', 'f32'], ['fog', 'f32'],
      ...(environment ? ENVMAP_CUBE_UV_LAYOUT : []),
    ],
    uniforms: {
      ...(environment ? { envMap: { get value() { return cubeUV(); } }, ...envMapCubeUVUniforms(material, cubeUV) } : {}),
      diffuse: { get value() { return material.color; } },
      opacity: { get value() { return material.opacity; } },
      emissive: { get value() { return emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity); } },
      roughness: { get value() { return material.roughness; } },
      metalness: { get value() { return material.metalness; } },
      fog: { get value() { return material.fog ? 1 : 0; } },
    },
    textures: environment ? [{ binding: 1, uniform: 'envMap', sampler: { binding: 2 } }] : [],
    get attributes() { return customInputs ?? (material.vertexColors ? coloredInputs : standardInputs); },
    set attributes(value) { customInputs = value; },
    phase: 'opaque',
    state: { cullMode: CULL[material.side] ?? 'back' },
  };
  return material;
});
