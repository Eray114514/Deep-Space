import { lightIsolation } from '../../vegetation/woodland-view.js';
import { WOOD_CHART_LAYOUT, WOOD_LIGHT_WGSL, WOOD_SUN_WGSL, woodChartBindings, woodChartTextures, woodChartWGSL, woodCharts } from '../../vegetation/understorey-light.js';
// WGSL port of Three.js r188's MeshStandardMaterial program
// (meshphysical vert/frag with STANDARD and optional cubemap environment) for the
// WGSL world renderer. Variants add alpha test (with its shadow cut-out),
// RGBA vertex colours (USE_COLOR_ALPHA) and the plain MeshPhysicalMaterial
// (IOR / specular factors, optional sheen). It is the gate for the shared lighting library
// (./three-chunks-wgsl.js): tools/webgpu-world/standard-paritytest.js compares
// it with WebGL on the game's light set. Source: the compiled program saved by
// `standard-paritytest.js --capture` (test-results/webgpu-world/programs).
import { worldMaterialPort } from '../registry.js';
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from './three-chunks-wgsl.js';
import { SHEEN_WGSL } from './sheen-wgsl.js';
import { PMREM_LAYOUT, PMREM_WGSL, pmremUniforms } from './materials/three-extra-chunks-wgsl.js';

export const TANGENT_FRAME_WGSL = /* wgsl */`fn getTangentFrame(eye_pos: vec3f, surf_norm: vec3f, uv: vec2f) -> mat3x3f {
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
}`;

const vertexBody = /* wgsl */`var out: VOut;
  /* fade_vertex */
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
  /* wood_vertex */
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
// physical: MeshPhysicalMaterial without clearcoat, transmission, iridescence,
// anisotropy or dispersion (IOR and specular factors), sheen: USE_SHEEN.
// colorAlpha: a four-component colour attribute (USE_COLOR_ALPHA).
// alphaTest: ALPHATEST discard, plus fs_shadow for the depth material's cut-out.
// fade: instances that come and go by a screen dither instead of by size. The
// share still missing rides in the matrix lane an affine transform leaves at 0.
// wood: lies on the ground of a planet, and is lit by what the roof of a wood
// there lets down (understorey-light.js). The stones that fade in do too.
const PHYSICAL_LAYOUT = [['ior', 'f32'], ['specularIntensity', 'f32'], ['specularColor', 'vec3f']];
const SHEEN_LAYOUT = [['sheenColor', 'vec3f'], ['sheenRoughness', 'f32']];
const BASE_LAYOUT = [
  ['diffuse', 'vec3f'], ['opacity', 'f32'], ['emissive', 'vec3f'], ['roughness', 'f32'],
  ['metalness', 'f32'], ['fog', 'f32'], ['transparent', 'f32'], ['doubleSided', 'f32'],
];
function variantLayout({ textured, environment, physical, sheen, alphaTest, wood }) {
  return [...BASE_LAYOUT, ...(alphaTest ? [['alphaTest', 'f32']] : []),
    ...(wood ? [...WOOD_CHART_LAYOUT, ['uWoodUp', 'vec3f']] : []),
    ...(physical ? PHYSICAL_LAYOUT : []), ...(sheen ? SHEEN_LAYOUT : []),
    ...(textured ? TEXTURED_LAYOUT : []), ...(environment ? PMREM_LAYOUT : [])];
}

function standardShader(vertexColors, environment = false, textured = false,
  { colorAlpha = false, alphaTest = false, physical = false, sheen = false, fade = false, wood = false } = {}) {
  const first = 2 + Number(vertexColors) + Number(textured);
  const colorInput = vertexColors ? `, @location(2) tint: ${colorAlpha ? 'vec4f' : 'vec3f'}` : '';
  const uvInput = textured ? `, @location(${2 + Number(vertexColors)}) uv: vec2f` : '';
  const tint = vertexColors ? (colorAlpha ? 'tint' : 'vec4f(tint, 1.0)') : 'vec4f(1.0)';
  const uvArg = textured ? 'uv' : 'vec2f(0.0)';
  const envBinding = textured ? 1 + 2 * MAPS.length : 1;
  const woodBinding = envBinding + (environment ? 2 : 0);
  const matrixInputs = [0, 1, 2, 3].map(i => `@location(${first + i}) c${i}: vec4f`).join(', ');
  const body = vertexBody.replace('/* uv_vertex */', textured ? 'out.vUv = vertexUv;' : '')
    .replace('/* fade_vertex */', fade ? 'out.vFade = missing;' : '')
    .replace('/* wood_vertex */', wood ? 'out.vRoof = woodRoofAt(worldPosition.xyz - frame.cameraPosition, U.uWoodStand.w);' : '');
  const mapUvs = MAPS.map(({ name, uv }) => `let ${uv} = (U.${name}Transform * vec3f(in.vUv, 1.0)).xy;`).join('\n  ');
  const layout = variantLayout({ textured, environment, physical, sheen, alphaTest, wood });
  const re = sheen ? {
    direct: 'RE_Direct_Sheen(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, matSheenColor, matSheenRoughness, &reflectedLight, &sheenSpecularDirect);',
    indirect: 'RE_Indirect_Sheen(irradiance, iblIrradiance, radiance, geometryPosition, geometryNormal, geometryViewDir, material, matSheenColor, matSheenRoughness, &reflectedLight, &sheenSpecularIndirect);',
  } : {
    direct: 'RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);',
    indirect: 'RE_Indirect(irradiance, iblIrradiance, radiance, geometryPosition, geometryNormal, geometryViewDir, geometryNormal, material, 1.0, &reflectedLight);',
  };
  return THREE_LIGHTING_WGSL + (sheen ? SHEEN_WGSL : '') + /* wgsl */`
struct StandardUniforms {
  ${layout.map(([name, type]) => name + ': ' + type + ',').join('\n  ')}
}
@group(2) @binding(0) var<uniform> U: StandardUniforms;
${textured ? MAPS.map(({ name, binding }) => `@group(2) @binding(${binding}) var ${name}: texture_2d<f32>;
@group(2) @binding(${binding + 1}) var ${name}Sampler: sampler;`).join('\n') : ''}
${environment ? `@group(2) @binding(${envBinding}) var envMap: texture_cube<f32>;
@group(2) @binding(${envBinding + 1}) var envMapSampler: sampler;
${PMREM_WGSL}` : ''}
${wood ? woodChartBindings(2, woodBinding) + WOOD_LIGHT_WGSL + WOOD_SUN_WGSL + woodChartWGSL('U') : ''}
${textured ? `// getTangentFrame (normal_fragment_begin without USE_TANGENT); dFdy is -dpdy.
${TANGENT_FRAME_WGSL}` : ''}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vColor: vec4f,
  @location(5) vUv: vec2f,${fade ? '\n  @location(6) @interpolate(flat) vFade: f32,' : ''}${wood ? '\n  @location(7) vRoof: f32,' : ''}
}

@vertex fn vs(@location(0) position: vec3f, @location(1) normal: vec3f${colorInput}${uvInput}) -> VOut {
  let vertexTint = ${tint};
  let vertexUv = ${uvArg};${fade ? '\n  let missing = 0.0;' : ''}
  var objectNormal = normal;
  var transformed = position;
  /* world_deform_vertex */
  ${body}
}

fn instanceVertex(position: vec3f, normal: vec3f, m: mat4x4f, color: vec4f, vertexUv: vec2f) -> VOut {
  let im = mat3x3f(m[0].xyz, m[1].xyz, m[2].xyz);
  let scale2 = vec3f(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2]));
  let transformed = (m * vec4f(position, 1.0)).xyz;
  let objectNormal = im * (normal / scale2);
  let vertexTint = color;${fade ? '\n  let missing = m[0].w;' : ''}
  ${body}
}

@vertex fn vsInstanced(@location(0) p: vec3f, @location(1) n: vec3f${colorInput}${uvInput},
    ${matrixInputs}) -> VOut {
  return instanceVertex(p, n, mat4x4f(c0, c1, c2, c3), ${tint}, ${uvArg});
}

@vertex fn vsInstancedColor(@location(0) p: vec3f, @location(1) n: vec3f${colorInput}${uvInput},
    ${matrixInputs}, @location(${first + 4}) color: vec3f) -> VOut {
  return instanceVertex(p, n, mat4x4f(c0, c1, c2, c3), vec4f(color, 1.0) * ${tint}, ${uvArg});
}

@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  ${fade ? `if (in.vFade > 0.0) {
    // the stationary grain the trees use (farflora-wgsl.js treeDither)
    let grain = fract(52.9829189 * fract(dot(floor(fragCoordGL(in.position)), vec2f(0.06711056, 0.00583715))));
    if (grain < in.vFade) { discard; }
  }` : ''}
  ${textured ? mapUvs : ''}
  var diffuseColor = vec4f(U.diffuse, U.opacity);
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  var totalEmissiveRadiance = U.emissive;
  ${textured ? `if (U.hasMap > 0.5) {
    let sampledDiffuseColor = textureSample(map, mapSampler, vMapUv);
    diffuseColor *= sampledDiffuseColor;
  }` : ''}
  // color_fragment: USE_COLOR_ALPHA multiplies alpha too (vColor.a is 1 otherwise).
  diffuseColor *= in.vColor;
  ${alphaTest ? `if (diffuseColor.a < U.alphaTest) {
    discard;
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
  material.roughness = max(roughnessFactor, 0.045); material.roughness += geometryRoughness;
  material.roughness = min(material.roughness, 1.0);
  ${physical ? `// IOR: lights_physical_fragment with the specular factors (no maps).
  let specularIntensityFactor = U.specularIntensity;
  let specularColorFactor = U.specularColor;
  material.specularF90 = mix(specularIntensityFactor, 1.0, metalnessFactor);
  material.specularColor = min(vec3f(pow2((U.ior - 1.0) / (U.ior + 1.0))) * specularColorFactor, vec3f(1.0)) * specularIntensityFactor;
  material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);` : `material.specularColor = vec3f(0.04);
  material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);
  material.specularF90 = 1.0;`}
  ${sheen ? `let matSheenColor = U.sheenColor;
  let matSheenRoughness = clamp(U.sheenRoughness, 0.0001, 1.0);
  var sheenSpecularDirect = vec3f(0.0);
  var sheenSpecularIndirect = vec3f(0.0);` : ''}

  let geometryPosition = -in.vViewPosition;
  let geometryNormal = normal;
  let geometryViewDir = select(normalize(in.vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  let geometryClearcoatNormal = vec3f(0.0);
  material.dfg = dfgSample(vec2f(material.roughness, saturate(dot(geometryNormal, geometryViewDir))));
  ${wood ? `let up = (frame.viewMatrix * vec4f(U.uWoodUp, 0.0)).xyz;
  let wood = woodLight(in.vRoof, leafGlowToward(dot(normal, up), dot(up, lights.directionalLights[0].direction), dot(normal, lights.directionalLights[0].direction)));` : ''}
  var directLight: IncidentLight;
  for (var i = 0u; i < lights.numPointLights; i++) {
    let pointLight = lights.pointLights[i];
    directLight = getPointLightInfo(pointLight, geometryPosition);
    ${re.direct}
  }
  for (var i = 0u; i < lights.numDirectionalLights; i++) {
    let directionalLight = lights.directionalLights[i];
    directLight = getDirectionalLightInfo(directionalLight);
    if (i < lights.numDirectionalShadows) {
      let directionalLightShadow = lights.directionalLightShadows[0];
      directLight.color *= select(1.0, getShadow(directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity,
        directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, in.vDirectionalShadowCoord0, fragCoordGL(in.position)),
        directLight.visible && object.receiveShadow > 0.5)${wood ? ' * woodSun(in.vRoof, flecksRun(in.vFogDepth))' : ''};
    }
    ${re.direct}
  }
  var iblIrradiance = vec3f(0.0);
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) {
    irradiance += getHemisphereLightIrradiance(lights.hemisphereLights[i], geometryNormal);
  }
  var radiance = vec3f(0.0);
  ${environment ? `if (U.envMaxLod >= 0.0) {
    iblIrradiance = getIBLIrradiance(geometryNormal);
    radiance = getIBLRadiance(geometryViewDir, geometryNormal, material.roughness);
  }` : ''}
  ${wood ? `irradiance *= wood.sky;
  iblIrradiance *= wood.sky;
  radiance *= wood.sky;
  if (in.vRoof > 0.01 && lights.numDirectionalLights > 0u) {
    irradiance += lights.directionalLights[0].color * sunOnRoof(in.vDirectionalShadowCoord0) * wood.leaves;
  }` : ''}
  ${re.indirect}
  ${lightIsolation}
  let totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
  let totalSpecular = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
  var outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;
  ${sheen ? 'outgoingLight = outgoingLight + sheenSpecularDirect + sheenSpecularIndirect;' : ''}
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
${alphaTest ? `
// MeshDepthMaterial as WebGLShadowMap configures it for an alpha-tested caster:
// opacity 1, the caster's map and alphaTest, no vertex colours.
@fragment fn fs_shadow(in: VOut) {
  var alpha = 1.0;
  ${textured ? `if (U.hasMap > 0.5) {
    alpha *= textureSample(map, mapSampler, (U.mapTransform * vec3f(in.vUv, 1.0)).xy).a;
  }` : ''}
  if (alpha < U.alphaTest) {
    discard;
  }
}` : ''}
`;
}

export const standardWGSL = standardShader(false);
const shaderCache = new Map();
function standardVariant(vertexColors, environment, textured, options) {
  const key = [vertexColors, environment, textured, options.colorAlpha, options.alphaTest, options.physical, options.sheen, options.fade, options.wood]
    .map(Number).join('');
  if (!shaderCache.has(key)) shaderCache.set(key, standardShader(vertexColors, environment, textured, options));
  return shaderCache.get(key);
}

const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };
const IDENTITY = new THREE.Matrix3();
const WHITE = new THREE.Color(1, 1, 1);
function uvTransform(texture) {
  if (!texture) return IDENTITY;
  if (texture.matrixAutoUpdate) texture.updateMatrix();
  return texture.matrix;
}

// MeshPhysicalMaterial features beyond IOR, the specular factors and an
// untextured sheen are not translated.
function physicalPortable(m) {
  return !m.isMeshPhysicalMaterial || (m.clearcoat === 0 && m.transmission === 0 && m.iridescence === 0
    && m.anisotropy === 0 && m.dispersion === 0 && !m.specularIntensityMap && !m.specularColorMap
    && !m.sheenColorMap && !m.sheenRoughnessMap);
}

/** True for a MeshStandardMaterial (or plain physical one) this translation draws exactly. */
export function standardPortable(material) {
  return Boolean(material?.isMeshStandardMaterial && physicalPortable(material)
    && material.onBeforeCompile === THREE.Material.prototype.onBeforeCompile
    && !material.aoMap && !material.lightMap && !material.alphaMap && !material.bumpMap
    && !material.displacementMap && !material.alphaHash && !material.alphaToCoverage
    && !material.flatShading && !material.wireframe
    && material.blending === THREE.NormalBlending && !material.premultipliedAlpha);
}

/**
 * Draw a MeshStandardMaterial without patches through the WGSL world renderer:
 * colour, emissive, roughness, metalness, vertex colours, transparency and
 * polygon offset, double-sided normals, the map / emissiveMap / normalMap
 * (tangent space) / roughnessMap / metalnessMap set (the textured variant is
 * chosen when the material has any of them at port time), and the cubemap
 * PMREM when `environment` is true. Alpha test, MeshPhysicalMaterial's IOR,
 * specular factors and sheen, and (with `{ colorAlpha: true }`) RGBA vertex
 * colours are covered. aoMap, lightMap, alphaMap, bumpMap and
 * displacementMap are not translated: do not port materials that use them.
 * The uniforms read the material's properties each draw, as WebGL's
 * refreshUniformsStandard / refreshUniformsPhysical.
 */
export const portStandardMaterial = worldMaterialPort(function (material, environment = false, { colorAlpha = false, fade = false, wood = fade } = {}) {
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
  const physical = Boolean(material.isMeshPhysicalMaterial);
  // USE_SHEEN and ALPHATEST follow the material like WebGL's program key.
  const options = () => ({ colorAlpha: Boolean(colorAlpha && material.vertexColors), alphaTest: material.alphaTest > 0,
    physical, sheen: physical && material.sheen > 0, fade, wood });
  const pmrem = () => material.envMap?.isPMREMTexture ? material.envMap : null;
  const sheenColor = new THREE.Color();
  const layouts = new Map();
  const variantOf = () => {
    const o = options(), textured = isTextured();
    const key = [textured, o.alphaTest, o.sheen].map(Number).join('');
    if (!layouts.has(key)) layouts.set(key, variantLayout({ textured, environment, ...o }));
    return layouts.get(key);
  };
  const textureLists = [false, true].map((textured) => {
    const envBinding = textured ? 1 + 2 * MAPS.length : 1;
    return [
      ...(textured ? MAPS.map(({ name, binding }) => ({ binding, uniform: name, sampler: { binding: binding + 1 } })) : []),
      ...(environment ? [{ binding: envBinding, uniform: 'envMap', kind: 'cube', sampler: { binding: envBinding + 1 } }] : []),
      ...(wood ? woodChartTextures(envBinding + (environment ? 2 : 0)) : []),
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
    get code() { return customCode ?? standardVariant(material.vertexColors, environment, isTextured(), options()); },
    set code(value) { customCode = value; },
    get version() {
      const o = options();
      return Number(material.vertexColors) + 2 * Number(isTextured()) + 4 * Number(o.alphaTest) + 8 * Number(o.sheen);
    },
    // WebGLShadowMap cuts alpha-tested casters with the caster's map.
    get shadowEntry() { return material.alphaTest > 0 && !customCode ? 'fs_shadow' : undefined; },
    deformation: true,
    instanceVertex: 'vsInstanced',
    instanceColorVertex: 'vsInstancedColor',
    get layout() { return variantOf(); },
    uniforms: {
      ...(environment ? { envMap: { get value() { return pmrem(); } }, ...pmremUniforms(material, pmrem) } : {}),
      ...mapUniforms,
      ...(wood ? woodCharts.world : {}),
      diffuse: { get value() { return material.color; } },
      opacity: { get value() { return material.opacity; } },
      emissive: { get value() { return emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity); } },
      roughness: { get value() { return material.roughness; } },
      metalness: { get value() { return material.metalness; } },
      fog: { get value() { return material.fog ? 1 : 0; } },
      transparent: { get value() { return material.transparent ? 1 : 0; } },
      doubleSided: { get value() { return material.side === THREE.DoubleSide ? 1 : 0; } },
      alphaTest: { get value() { return material.alphaTest; } },
      ior: { get value() { return material.ior ?? 1.5; } },
      specularIntensity: { get value() { return material.specularIntensity ?? 1; } },
      specularColor: { get value() { return material.specularColor ?? WHITE; } },
      // refreshUniformsPhysical: sheenColor * sheen.
      sheenColor: { get value() { return sheenColor.copy(material.sheenColor ?? WHITE).multiplyScalar(material.sheen ?? 0); } },
      sheenRoughness: { get value() { return material.sheenRoughness ?? 1; } },
    },
    get textures() { return textureLists[Number(isTextured())]; },
    get attributes() {
      return customInputs ?? [['position', 'vec3f'], ['normal', 'vec3f'],
        ...(material.vertexColors ? [['color', options().colorAlpha ? 'vec4f' : 'vec3f']] : []), ...(isTextured() ? [['uv', 'vec2f']] : [])];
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
