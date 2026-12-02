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
  /* uv_vertex */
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

// Texture slots of the textured variant: [name, three's varying, binding].
const MAPS = [['map', 'vMapUv'], ['emissiveMap', 'vEmissiveMapUv'], ['normalMap', 'vNormalMapUv'],
  ['roughnessMap', 'vRoughnessMapUv'], ['metalnessMap', 'vMetalnessMapUv']].map(([name, uv], i) => ({ name, uv, binding: 1 + 2 * i }));
const has = (name) => 'has' + name[0].toUpperCase() + name.slice(1);
const TEXTURED_LAYOUT = [
  ...MAPS.map(({ name }) => [name + 'Transform', 'mat3x3f']),
  ['normalScale', 'vec2f'],
  ...MAPS.map(({ name }) => [has(name), 'f32']),
];

// textured: map, emissiveMap, normalMap (tangent space, no tangents),
// roughnessMap, metalnessMap on uv. Each map's own uv transform is applied
// per fragment to the interpolated uv (the transform is affine).
function standardShader(vertexColors, environment = false, textured = false) {
  const first = 2 + Number(vertexColors) + Number(textured);
  const colorInput = vertexColors ? ', @location(2) tint: vec3f' : '';
  const uvInput = textured ? `, @location(${2 + Number(vertexColors)}) uv: vec2f` : '';
  const tint = vertexColors ? 'tint' : 'vec3f(1.0)';
  const uvArg = textured ? 'uv' : 'vec2f(0.0)';
  const envBinding = textured ? 1 + 2 * MAPS.length : 1;
  const matrixInputs = [0, 1, 2, 3].map(i => `@location(${first + i}) c${i}: vec4f`).join(', ');
  const body = vertexBody.replace('/* uv_vertex */', textured ? 'out.vUv = vertexUv;' : '');
  const mapUvs = MAPS.map(({ name, uv }) => `let ${uv} = (U.${name}Transform * vec3f(in.vUv, 1.0)).xy;`).join('\n  ');
  return THREE_LIGHTING_WGSL + /* wgsl */`
struct StandardUniforms {
  diffuse: vec3f,
  opacity: f32,
  emissive: vec3f,
  roughness: f32,
  metalness: f32,
  fog: f32,
  transparent: f32,
  doubleSided: f32,
  ${textured ? TEXTURED_LAYOUT.map(([name, type]) => name + ': ' + type + ',').join('\n  ') : ''}
  ${environment ? ENVMAP_CUBE_UV_LAYOUT.map(([name, type]) => name + ': ' + type + ',').join('\n  ') : ''}
}
@group(2) @binding(0) var<uniform> U: StandardUniforms;
${textured ? MAPS.map(({ name, binding }) => `@group(2) @binding(${binding}) var ${name}: texture_2d<f32>;
@group(2) @binding(${binding + 1}) var ${name}Sampler: sampler;`).join('\n') : ''}
${environment ? `@group(2) @binding(${envBinding}) var envMap: texture_2d<f32>;
@group(2) @binding(${envBinding + 1}) var envMapSampler: sampler;
${ENVMAP_CUBE_UV_WGSL}` : ''}
${textured ? `// getTangentFrame (normal_fragment_begin without USE_TANGENT); dFdy is -dpdy.
fn getTangentFrame(eye_pos: vec3f, surf_norm: vec3f, uv: vec2f) -> mat3x3f {
  let q0 = dpdx(eye_pos);
  let q1 = -dpdy(eye_pos);
  let st0 = dpdx(uv);
  let st1 = -dpdy(uv);
  let N = surf_norm;
  let q1perp = cross(q1, N);
  let q0perp = cross(N, q0);
  let T = q1perp * st0.x + q0perp * st1.x;
  let B = q1perp * st0.y + q0perp * st1.y;
  let det = max(dot(T, T), dot(B, B));
  let scale = select(inverseSqrt(det), 0.0, det == 0.0);
  return mat3x3f(T * scale, B * scale, N);
}` : ''}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vColor: vec3f,
  @location(5) vUv: vec2f,
}

@vertex fn vs(@location(0) position: vec3f, @location(1) normal: vec3f${colorInput}${uvInput}) -> VOut {
  let vertexTint = ${tint};
  let vertexUv = ${uvArg};
  var objectNormal = normal;
  var transformed = position;
  /* world_deform_vertex */
  ${body}
}

fn instanceVertex(position: vec3f, normal: vec3f, m: mat4x4f, color: vec3f, vertexUv: vec2f) -> VOut {
  let im = mat3x3f(m[0].xyz, m[1].xyz, m[2].xyz);
  let scale2 = vec3f(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2]));
  let transformed = (m * vec4f(position, 1.0)).xyz;
  let objectNormal = im * (normal / scale2);
  let vertexTint = color;
  ${body}
}

@vertex fn vsInstanced(@location(0) p: vec3f, @location(1) n: vec3f${colorInput}${uvInput},
    ${matrixInputs}) -> VOut {
  return instanceVertex(p, n, mat4x4f(c0, c1, c2, c3), ${tint}, ${uvArg});
}

@vertex fn vsInstancedColor(@location(0) p: vec3f, @location(1) n: vec3f${colorInput}${uvInput},
    ${matrixInputs}, @location(${first + 4}) color: vec3f) -> VOut {
  return instanceVertex(p, n, mat4x4f(c0, c1, c2, c3), color * ${tint}, ${uvArg});
}

@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  ${textured ? mapUvs : ''}
  var diffuseColor = vec4f(U.diffuse * in.vColor, U.opacity);
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  var totalEmissiveRadiance = U.emissive;
  ${textured ? `if (U.hasMap > 0.5) {
    let sampledDiffuseColor = textureSample(map, mapSampler, vMapUv);
    diffuseColor *= sampledDiffuseColor;
  }` : ''}
  var roughnessFactor = U.roughness;
  ${textured ? `if (U.hasRoughnessMap > 0.5) {
    let texelRoughness = textureSample(roughnessMap, roughnessMapSampler, vRoughnessMapUv);
    roughnessFactor *= texelRoughness.g;
  }` : ''}
  var metalnessFactor = U.metalness;
  ${textured ? `if (U.hasMetalnessMap > 0.5) {
    let texelMetalness = textureSample(metalnessMap, metalnessMapSampler, vMetalnessMapUv);
    metalnessFactor *= texelMetalness.b;
  }` : ''}
  let faceDirection = select(-1.0, 1.0, frontFacing);
  // normal_fragment_begin: DOUBLE_SIDED flips the normal on back faces.
  var normal = normalize(in.vNormal);
  if (U.doubleSided > 0.5) {
    normal *= faceDirection;
  }
  let nonPerturbedNormal = normal;
  ${textured ? `if (U.hasNormalMap > 0.5) {
    var tbn = getTangentFrame(-in.vViewPosition, normal, vNormalMapUv);
    if (U.doubleSided > 0.5) {
      tbn[0] *= faceDirection;
      tbn[1] *= faceDirection;
    }
    // normal_fragment_maps (USE_NORMALMAP_TANGENTSPACE)
    var mapN = textureSample(normalMap, normalMapSampler, vNormalMapUv).xyz * 2.0 - 1.0;
    mapN = vec3f(mapN.xy * U.normalScale, mapN.z);
    normal = normalize(tbn * mapN);
  }
  if (U.hasEmissiveMap > 0.5) {
    let emissiveColor = textureSample(emissiveMap, emissiveMapSampler, vEmissiveMapUv);
    totalEmissiveRadiance *= emissiveColor.rgb;
  }` : ''}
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
  // opaque_fragment: without TRANSPARENT the alpha is forced to one.
  if (U.transparent < 0.5) {
    diffuseColor.a = 1.0;
  }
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
const shaderCache = new Map();
function standardVariant(vertexColors, environment, textured) {
  const key = `${Number(vertexColors)}${Number(environment)}${Number(textured)}`;
  if (!shaderCache.has(key)) shaderCache.set(key, standardShader(vertexColors, environment, textured));
  return shaderCache.get(key);
}

const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };
const IDENTITY = new THREE.Matrix3();
function uvTransform(texture) {
  if (!texture) return IDENTITY;
  if (texture.matrixAutoUpdate) texture.updateMatrix();
  return texture.matrix;
}

/** True for a MeshStandardMaterial this translation draws exactly. */
export function standardPortable(material) {
  return Boolean(material?.isMeshStandardMaterial && !material.isMeshPhysicalMaterial
    && material.onBeforeCompile === THREE.Material.prototype.onBeforeCompile
    && !material.aoMap && !material.lightMap && !material.alphaMap && !material.bumpMap
    && !material.displacementMap && !(material.alphaTest > 0) && !material.alphaHash
    && !material.flatShading && !material.wireframe
    && material.blending === THREE.NormalBlending && !material.premultipliedAlpha);
}

/**
 * Draw a MeshStandardMaterial without patches through the WGSL world renderer:
 * colour, emissive, roughness, metalness, vertex colours, transparency and
 * polygon offset, double-sided normals, the map / emissiveMap / normalMap
 * (tangent space) / roughnessMap / metalnessMap set (the textured variant is
 * chosen when the material has any of them at port time), and the CubeUV
 * PMREM when `environment` is true. aoMap, lightMap, alphaMap, bumpMap,
 * displacementMap and alphaTest are not translated: do not port materials
 * that use them. The uniforms read the material's properties each draw, as
 * WebGL's refreshUniformsStandard.
 */
export const portStandardMaterial = worldMaterialPort(function (material, environment = false) {
  if (!material.isMeshStandardMaterial) throw new TypeError('portStandardMaterial expects a MeshStandardMaterial');
  // Creation sites may hand any library material here: leave what this
  // translation does not cover (physical, GLSL patches, other maps) to
  // three or to its own port.
  if (!standardPortable(material)) return material;
  const emissive = new THREE.Color();
  const normalScale = new THREE.Vector2();
  // The variant follows the maps the material has now (a library may assign
  // them after creation); `version` rebuilds the pipeline when that changes.
  const isTextured = () => MAPS.some(({ name }) => material[name]);
  const cubeUV = () => material.envMap?.mapping === THREE.CubeUVReflectionMapping ? material.envMap : null;
  const baseLayout = [
    ['diffuse', 'vec3f'], ['opacity', 'f32'], ['emissive', 'vec3f'], ['roughness', 'f32'],
    ['metalness', 'f32'], ['fog', 'f32'], ['transparent', 'f32'], ['doubleSided', 'f32'],
  ];
  const layouts = [false, true].map((textured) => [...baseLayout,
    ...(textured ? TEXTURED_LAYOUT : []), ...(environment ? ENVMAP_CUBE_UV_LAYOUT : [])]);
  const textureLists = [false, true].map((textured) => {
    const envBinding = textured ? 1 + 2 * MAPS.length : 1;
    return [
      ...(textured ? MAPS.map(({ name, binding }) => ({ binding, uniform: name, sampler: { binding: binding + 1 } })) : []),
      ...(environment ? [{ binding: envBinding, uniform: 'envMap', sampler: { binding: envBinding + 1 } }] : []),
    ];
  });
  const mapUniforms = {};
  for (const { name } of MAPS) {
    mapUniforms[name] = { get value() { return material[name]; } };
    mapUniforms[name + 'Transform'] = { get value() { return uvTransform(material[name]); } };
    mapUniforms[has(name)] = { get value() { return material[name] ? 1 : 0; } };
  }
  // refreshUniformsCommon: a BackSide material negates normalScale.
  mapUniforms.normalScale = { get value() {
    normalScale.copy(material.normalScale);
    if (material.side === THREE.BackSide) normalScale.negate();
    return normalScale;
  } };
  let customCode, customInputs;
  material.userData.wgslWorld = {
    get code() { return customCode ?? standardVariant(material.vertexColors, environment, isTextured()); },
    set code(value) { customCode = value; },
    get version() { return Number(material.vertexColors) + 2 * Number(isTextured()); },
    deformation: true,
    instanceVertex: 'vsInstanced',
    instanceColorVertex: 'vsInstancedColor',
    get layout() { return layouts[Number(isTextured())]; },
    uniforms: {
      ...(environment ? { envMap: { get value() { return cubeUV(); } }, ...envMapCubeUVUniforms(material, cubeUV) } : {}),
      ...mapUniforms,
      diffuse: { get value() { return material.color; } },
      opacity: { get value() { return material.opacity; } },
      emissive: { get value() { return emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity); } },
      roughness: { get value() { return material.roughness; } },
      metalness: { get value() { return material.metalness; } },
      fog: { get value() { return material.fog ? 1 : 0; } },
      transparent: { get value() { return material.transparent ? 1 : 0; } },
      doubleSided: { get value() { return material.side === THREE.DoubleSide ? 1 : 0; } },
    },
    get textures() { return textureLists[Number(isTextured())]; },
    get attributes() {
      return customInputs ?? [['position', 'vec3f'], ['normal', 'vec3f'],
        ...(material.vertexColors ? [['color', 'vec3f']] : []), ...(isTextured() ? [['uv', 'vec2f']] : [])];
    },
    set attributes(value) { customInputs = value; },
    // Transparent decals and glazing draw after three's scene, sorted, with
    // three's NormalBlending and polygon offset (reversed depth: negated).
    get phase() { return material.transparent ? 'transparent' : 'opaque'; },
    get state() {
      return {
        cullMode: CULL[material.side] ?? 'back',
        depthTest: material.depthTest !== false,
        depthWrite: material.depthWrite !== false,
        blend: material.transparent ? 'alpha' : 'none',
        depthBias: material.polygonOffset ? -material.polygonOffsetUnits : 0,
        depthBiasSlopeScale: material.polygonOffset ? -material.polygonOffsetFactor : 0,
      };
    },
  };
  return material;
});
