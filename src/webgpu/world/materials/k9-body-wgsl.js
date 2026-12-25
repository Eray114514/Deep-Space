// Line-for-line WGSL translations of the three onBeforeCompile-patched skinned
// MeshStandardMaterials in src/surface/k9-and-body.js:
//   1. Wk (`gh-operator-5`): ColonistRig / FirstPersonBody (`FP_BODY`) / fade
//      variant (compiled WebGL #185 regular, #200 FP_BODY).
//   2. Yt0 (`gh-k9-main-4`): SurveyK9 main chassis & stencils (`k9:main`,
//      compiled WebGL #187).
//   3. Qt0 (`gh-k9-fx-3`): SurveyK9 smoked visor glass & lens/beacon/electrode
//      glow cards (`k9:fx`, compiled WebGL #186).
//
// Source: compiled WebGL programs saved to
// test-results/webgpu-world/programs/g17-gh-{operator-185,operator-200,k9-main-187,k9-fx-186}.active.{vert,frag}.
// Reuses THREE_LIGHTING_WGSL (../three-chunks-wgsl.js), world deformation
// chunks (`deformation: true`), and PMREM chunks (./three-extra-chunks-wgsl.js).
// Logarithmic depth lines are dropped (reversed depth, see ../wgsl-mesh.js).
//
// Translation notes:
// - `getTangentFrame` negates `dpdy(eye_pos)` and `dpdy(uv)` to match GLSL
//   bottom-up `dFdy` handedness under WebGPU top-down framebuffer coordinates.
// - In `gh-k9-main-4`, the perspective-space decal depth pull
//   `mvPosition.xyz *= 1.0 - 0.0018 * aFx2.y` is skipped when
//   `frame.isOrthographic > 0.5` (sun shadow map pass) so shadow casting matches
//   WebGL's default MeshDepthMaterial.
// - In `gh-k9-main-4`, WGSL requires derivatives (`getTangentFrame`,
//   `geometryRoughness`) and implicit-LOD `textureSample(normalMapTex, ...)` to
//   run in uniform control flow, so `uK9Fade` burnout `discard` is deferred
//   until after those operations (mathematically identical for surviving
//   fragments).
// - In `gh-k9-main-4`, `map` (stencil atlas `marks`) uses `uv1` (`channel = 1`),
//   while `normalMap` (`detail`) uses `uv` (`channel = 0`).
// - In `gh-k9-fx-3`, the material uses `premultipliedAlpha: true` with
//   NormalBlending (`blend: 'premultiplied'`), matching WebGL's
//   blendFuncSeparate(ONE, ONE_MINUS_SRC_ALPHA, ONE, ONE_MINUS_SRC_ALPHA), and
//   strips `#include <premultiplied_alpha_fragment>` because `Zt0` writes
//   premultiplied RGBA directly (alpha 0 for additive glow cards).
import { worldMaterialPort } from '../../registry.js';
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';
import { PMREM_LAYOUT, PMREM_WGSL, pmremUniforms } from './three-extra-chunks-wgsl.js';
import { WOOD_CHART_LAYOUT, WOOD_LIGHT_WGSL, WOOD_SUN_WGSL, woodChartBindings, woodChartTextures, woodChartWGSL, woodCharts } from '../../../vegetation/understorey-light.js';

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;
const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };

const ZERO_F = { value: 0 };
const ONE_F = { value: 1 };
const ZERO_V2 = { value: new THREE.Vector2() };
const ZERO_V3 = { value: new THREE.Vector3() };
const ZERO_V4 = { value: new THREE.Vector4() };

const GET_TANGENT_FRAME_WGSL = /* wgsl */`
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
}
`;

function mapTransformGetter(material, prop, identity) {
  return {
    get value() {
      const m = material[prop];
      if (!m) return identity;
      if (m.matrixAutoUpdate) m.updateMatrix();
      return m.matrix;
    },
  };
}

/* ============================================================================
 * 1. Wk (`gh-operator-5`): ColonistRig, FirstPersonBody (FP_BODY), fade clone
 * ============================================================================ */

const OPERATOR_BASE_LAYOUT = [
  ['diffuse', 'vec3f'],
  ['opacity', 'f32'],
  ['emissive', 'vec3f'],
  ['roughness', 'f32'],
  ['metalness', 'f32'],
  ['normalScale', 'vec2f'],
  ['fog', 'f32'],
  ['useMap', 'f32'],
  ['useNormalMap', 'f32'],
  ['useEnvMap', 'f32'],
  ['mapTransform', 'mat3x3f'],
  ['normalMapTransform', 'mat3x3f'],
  ['ghRim', 'vec4f'],
  ['ghFill', 'vec3f'],
  ...PMREM_LAYOUT,
];

const OPERATOR_FP_LAYOUT = [
  ...OPERATOR_BASE_LAYOUT,
  ['ghFpFill', 'vec3f'],
  ['ghFpRim', 'vec3f'],
  ['ghFpSky', 'vec3f'],
  ['ghFpGnd', 'vec3f'],
  ['ghFpSun', 'f32'],
];

const operatorCodeCache = new Map();

// Under trees a machine has the light the ground and the trunks beside it have
// (understorey-light.js). In that of the open sky it stood in a dark wood, where
// the eye is wide open, as if a lamp were on it.
const WOOD_LAYOUT = [...WOOD_CHART_LAYOUT, ['uWoodUp', 'vec3f']];
const woodWGSL = (binding) => woodChartBindings(2, binding) + WOOD_LIGHT_WGSL + WOOD_SUN_WGSL + woodChartWGSL('U');
const WOOD_VERTEX = 'out.vRoof = woodRoofAt(worldPosition.xyz - frame.cameraPosition, U.uWoodStand.w);';
const WOOD_FRAGMENT = /* wgsl */`let woodUp = (frame.viewMatrix * vec4f(U.uWoodUp, 0.0)).xyz;
  let wood = woodLight(in.vRoof, leafGlowToward(dot(normal, woodUp), dot(woodUp, lights.directionalLights[0].direction), dot(normal, lights.directionalLights[0].direction)));`;
const WOOD_SUN = 'woodSun(in.vRoof, flecksRun(length(in.vViewPosition)))';
const WOOD_INDIRECT = /* wgsl */`irradiance *= wood.sky;
  iblIrradiance *= wood.sky;
  radiance *= wood.sky;
  if (in.vRoof > 0.01 && lights.numDirectionalLights > 0u) {
    irradiance += lights.directionalLights[0].color * sunOnRoof(in.vDirectionalShadowCoord0) * wood.leaves;
  }`;

export function buildOperatorBodyWGSL({ fpBody, transparent, doubleSide }) {
  const key = `${fpBody ? 1 : 0}|${transparent ? 1 : 0}|${doubleSide ? 1 : 0}`;
  const cached = operatorCodeCache.get(key);
  if (cached) return cached;

  const layout = fpBody ? OPERATOR_FP_LAYOUT : OPERATOR_BASE_LAYOUT;
  const ghCharacterFill = fpBody ? /* wgsl */`
fn ghCharacterFill(N: vec3f, V: vec3f, albedo: vec3f, ao: f32) -> vec3f {
  let f = saturate(dot(N, vec3f(0.332, 0.730, 0.597)));
  let r = saturate(dot(N, vec3f(-0.684, 0.456, 0.570)));
  return albedo * (U.ghFpFill * f + U.ghFpRim * r + mix(U.ghFpGnd, U.ghFpSky, 0.5 + 0.5 * N.y)) * RECIPROCAL_PI * mix(1.0, ao, 0.8);
}
` : /* wgsl */`
fn ghCharacterFill(N: vec3f, V: vec3f, albedo: vec3f, ao: f32) -> vec3f {
  let nv = saturate(dot(N, V));
  let up = 0.5 + 0.5 * inverseTransformDirection(N, frame.viewMatrix).y;
  return (albedo * U.ghFill * (0.3 + 0.7 * nv) * (0.55 + 0.45 * up) + U.ghRim.rgb * pow(1.0 - nv, U.ghRim.w) * (0.35 + 0.65 * up)) * ao;
}
`;

  const code = THREE_LIGHTING_WGSL + /* wgsl */`
${struct('OperatorUniforms', layout)}
@group(2) @binding(0) var<uniform> U: OperatorUniforms;
@group(2) @binding(1) var mapTex: texture_2d<f32>;
@group(2) @binding(2) var mapSampler: sampler;
@group(2) @binding(3) var normalMapTex: texture_2d<f32>;
@group(2) @binding(4) var normalMapSampler: sampler;
@group(2) @binding(5) var envMap: texture_cube<f32>;
@group(2) @binding(6) var envMapSampler: sampler;

${PMREM_WGSL}
${GET_TANGENT_FRAME_WGSL}
${ghCharacterFill}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vMapUv: vec2f,
  @location(5) vNormalMapUv: vec2f,
  @location(6) vColor: vec4f,
  @location(7) vAux: vec4f,
  @location(8) vAux2: vec3f,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) color: vec3f,
  @location(4) aux: vec4f,
  @location(5) aux2: vec3f,
) -> VOut {
  var out: VOut;
  out.vMapUv = (U.mapTransform * vec3f(uv, 1.0)).xy;
  out.vNormalMapUv = (U.normalMapTransform * vec3f(uv, 1.0)).xy;
  out.vColor = vec4f(color, 1.0);
  out.vAux = aux;
  out.vAux2 = aux2;
  var objectNormal = vec3f(normal);
  var transformed = vec3f(position);
  /* world_deform_vertex */
  var transformedNormal = objectNormal;
  transformedNormal = object.normalMatrix * transformedNormal;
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
  return out;
}

@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  var diffuseColor = vec4f(U.diffuse, U.opacity);
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  var totalEmissiveRadiance = U.emissive;

  var ghGrime = 0.5;
  if (U.useMap > 0.5) {
    let ghCamo = textureSample(mapTex, mapSampler, in.vMapUv);
    let dye = select(mix(vec3f(1.0), ghCamo.rgb, in.vAux2.y), vec3f(.43 + 1.14 * ghCamo.a), in.vAux2.y < 0.0);
    diffuseColor = vec4f(diffuseColor.rgb * dye, diffuseColor.a);
    ghGrime = ghCamo.a;
  }
  diffuseColor = vec4f(diffuseColor.rgb * (mix(1.0, in.vAux.w, 0.5) * mix(0.9, 1.08, ghGrime)), diffuseColor.a);
  diffuseColor *= in.vColor;
  let roughnessFactor = clamp(U.roughness * in.vAux.y * mix(0.86, 1.12, ghGrime), 0.04, 1.0);
  let metalnessFactor = U.metalness * in.vAux.z;

  let faceDirection = select(-1.0, 1.0, frontFacing);
  var normal = normalize(in.vNormal);
  ${doubleSide ? 'normal *= faceDirection;' : ''}
  var tbn = getTangentFrame(-in.vViewPosition, normal, in.vNormalMapUv);
  ${doubleSide ? 'tbn[0] *= faceDirection; tbn[1] *= faceDirection;' : ''}
  let nonPerturbedNormal = normal;
  if (U.useNormalMap > 0.5) {
    let ghN = textureSample(normalMapTex, normalMapSampler, in.vNormalMapUv);
    let ghXY = (mix(ghN.rg, ghN.ba, min(in.vAux2.z, 1.0)) * 2.0 - 1.0) * U.normalScale * in.vAux2.x;
    normal = normalize(tbn * vec3f(ghXY, sqrt(max(1.0 - dot(ghXY, ghXY), 0.05))));
  }
  totalEmissiveRadiance += in.vColor.rgb * in.vAux.x;

  var material: PhysicalMaterial;
  material.diffuseColor = diffuseColor.rgb;
  material.diffuseContribution = diffuseColor.rgb * (1.0 - metalnessFactor);
  material.metalness = metalnessFactor;
  let dxy = max(abs(dpdx(nonPerturbedNormal)), abs(dpdy(nonPerturbedNormal)));
  let geometryRoughness = max(max(dxy.x, dxy.y), dxy.z);
  material.roughness = max(roughnessFactor, 0.045);
  material.roughness += geometryRoughness;
  material.roughness = min(material.roughness, 1.0);
  material.specularColor = vec3f(0.04);
  material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);
  material.specularF90 = 1.0;

  let geometryPosition = -in.vViewPosition;
  let geometryNormal = normal;
  let geometryViewDir = select(normalize(in.vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  let geometryClearcoatNormal = vec3f(0.0);
  material.dfg = dfgSample(vec2f(material.roughness, saturate(dot(geometryNormal, geometryViewDir))));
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
  if (U.useEnvMap > 0.5) {
    iblIrradiance += getIBLIrradiance(geometryNormal);
    radiance += getIBLRadiance(geometryViewDir, geometryNormal, material.roughness);
  }
  RE_Indirect(irradiance, iblIrradiance, radiance, geometryPosition, geometryNormal, geometryViewDir, geometryNormal, material, 1.0, &reflectedLight);
  // @lighting exportMade(false);
  let mirrored = max(reflectedLight.indirectSpecular, vec3f(1e-5));

  ${fpBody ? /* wgsl */`
  reflectedLight.directDiffuse *= U.ghFpSun;
  reflectedLight.directSpecular *= U.ghFpSun;
  if (in.vAux2.y < 0.0 && in.vAux2.z < 0.5) {
    let pile = pow(1.0 - saturate(dot(normal, normalize(in.vViewPosition))), 3.0);
    reflectedLight.indirectDiffuse += U.ghFpSky * sqrt(diffuseColor.rgb) * (.17 * pile * in.vAux.w);
  }
  if (in.vAux2.z > 1.5) {
    let V = normalize(in.vViewPosition);
    let edge = 1.0 - saturate(dot(normal, V));
    let radial = abs(in.vMapUv.x - .5) * 2.0;
    let gasket = min(1.0 - radial, min(in.vMapUv.y, 1.0 - in.vMapUv.y) * 1.7);
    let film = smoothstep(.025,.52,edge);
    let tint = mix(vec3f(.55,.35,.15), vec3f(.20,.56,.67), film);
    let rim = smoothstep(.014,.11,gasket);
    let interference = .5 + .5 * cos(42.0 * edge + .5);
    reflectedLight.indirectSpecular *= mix(vec3f(2.08,1.56,1.23), vec3f(.93,1.2,1.36), film) * (.36 + .64 * rim);
    reflectedLight.indirectSpecular += radiance * tint * (.139 + .27 * edge) * rim;
    reflectedLight.indirectSpecular += U.ghFpSky * tint * (.10 + (1.38 + .29 * interference) * edge * edge) * rim;
  }` : ''}
  reflectedLight.indirectDiffuse *= in.vAux.w;
  reflectedLight.indirectSpecular *= mix(1.0, in.vAux.w, 0.85);
  // (what near reflections take the place of is what is left of it here, not all of it)
  // @lighting lightingEnvironment = packRadiance(unpackRadiance(lightingEnvironment) * min(reflectedLight.indirectSpecular / mirrored, vec3f(1.5)));
  reflectedLight.indirectDiffuse += ghCharacterFill(normal, normalize(in.vViewPosition), diffuseColor.rgb * (1.0 - metalnessFactor), in.vAux.w);

  let totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
  let totalSpecular = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
  let outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;
  ${transparent ? '' : 'diffuseColor.a = 1.0;'}
  var fragColor = vec4f(outgoingLight, diffuseColor.a);
  // linearToOutputTexel: identity into the linear HDR frame target.
  if (U.fog > 0.5) {
    fragColor = vec4f(applyFog(fragColor.rgb, in.vFogDepth), fragColor.a);
  }
  return fragColor;
}
`;

  operatorCodeCache.set(key, code);
  return code;
}

/** Port Wk (`gh-operator-5`): ColonistRig, FirstPersonBody (`FP_BODY`), fade clone. */
export const portOperatorBody = worldMaterialPort(function (material) {
  if (!material?.isMeshStandardMaterial) return material;
  const fpBody = Boolean(material.defines?.FP_BODY);
  const transparent = Boolean(material.transparent);
  const doubleSide = material.side === THREE.DoubleSide;
  const emissive = new THREE.Color();
  const normalScale = new THREE.Vector2();
  const identityMat3 = new THREE.Matrix3();
  const pmrem = () => (material.envMap?.isPMREMTexture ? material.envMap : null);
  const fp = material.userData.fp || {};

  const uniforms = {
    diffuse: { get value() { return material.color; } },
    opacity: { get value() { return material.opacity; } },
    emissive: { get value() { return emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity); } },
    roughness: { get value() { return material.roughness; } },
    metalness: { get value() { return material.metalness; } },
    normalScale: {
      get value() {
        normalScale.copy(material.normalScale);
        if (material.side === THREE.BackSide) normalScale.negate();
        return normalScale;
      },
    },
    fog: { get value() { return material.fog ? 1 : 0; } },
    useMap: { get value() { return material.map ? 1 : 0; } },
    useNormalMap: { get value() { return material.normalMap ? 1 : 0; } },
    useEnvMap: { get value() { return pmrem() ? 1 : 0; } },
    mapTransform: mapTransformGetter(material, 'map', identityMat3),
    normalMapTransform: mapTransformGetter(material, 'normalMap', identityMat3),
    ghRim: material.userData.rim || ZERO_V4,
    ghFill: material.userData.fill || ZERO_V3,
    ...(fpBody ? {
      ghFpFill: fp.fill || ZERO_V3,
      ghFpRim: fp.rim || ZERO_V3,
      ghFpSky: fp.sky || ZERO_V3,
      ghFpGnd: fp.gnd || ZERO_V3,
      ghFpSun: fp.sun || ONE_F,
    } : {}),
    map: { get value() { return material.map; } },
    normalMap: { get value() { return material.normalMap; } },
    envMap: { get value() { return pmrem(); } },
    ...pmremUniforms(material, pmrem),
  };

  material.userData.wgslWorld = {
    code: buildOperatorBodyWGSL({ fpBody, transparent, doubleSide }),
    deformation: true,
    layout: fpBody ? OPERATOR_FP_LAYOUT : OPERATOR_BASE_LAYOUT,
    uniforms,
    attributes: [
      ['position', 'vec3f'],
      ['normal', 'vec3f'],
      ['uv', 'vec2f'],
      ['color', 'vec3f'],
      ['aux', 'vec4f'],
      ['aux2', 'vec3f'],
    ],
    textures: [
      { binding: 1, uniform: 'map', kind: '2d', sampler: { binding: 2 } },
      { binding: 3, uniform: 'normalMap', kind: '2d', sampler: { binding: 4 } },
      { binding: 5, uniform: 'envMap', kind: 'cube', sampler: { binding: 6 } },
    ],
    phase: transparent ? 'transparent' : 'opaque',
    get state() {
      return {
        depthTest: material.depthTest !== false,
        depthWrite: material.depthWrite !== false,
        cullMode: CULL[material.side] ?? 'back',
        blend: material.transparent ? 'alpha' : 'none',
      };
    },
    onCompile(mat, renderer) {
      const shader = runOnBeforeCompile(mat, renderer);
      mat.userData.shader = shader;
      for (const k of ['ghRim', 'ghFill', 'ghFpFill', 'ghFpRim', 'ghFpSky', 'ghFpGnd', 'ghFpSun']) {
        if (shader.uniforms[k]) uniforms[k] = shader.uniforms[k];
      }
    },
  };
  return material;
}, { userData: ['rim', 'fill', 'fp'] });

/* ============================================================================
 * 2. Yt0 (`gh-k9-main-4`): SurveyK9 main chassis & stencils (`k9:main`)
 * ============================================================================ */

const K9_MAIN_LAYOUT = [
  ['diffuse', 'vec3f'],
  ['opacity', 'f32'],
  ['emissive', 'vec3f'],
  ['roughness', 'f32'],
  ['metalness', 'f32'],
  ['normalScale', 'vec2f'],
  ['fog', 'f32'],
  ['useMap', 'f32'],
  ['useNormalMap', 'f32'],
  ['useEnvMap', 'f32'],
  ['mapTransform', 'mat3x3f'],
  ['normalMapTransform', 'mat3x3f'],
  ['uK9State', 'vec4f'],
  ['uK9Team', 'vec3f'],
  ['uK9Hot', 'vec3f'],
  ['uK9Shell', 'vec3f'],
  ['uK9Paint', 'vec3f'],
  ['uK9Glow', 'f32'],
  ['uK9Zap', 'vec2f'],
  ['uK9Fade', 'f32'],
  ['ghRim', 'vec4f'],
  ['ghFill', 'vec3f'],
  ...WOOD_LAYOUT,
  ...PMREM_LAYOUT,
];

const k9MainCodeCache = new Map();

export function buildK9MainWGSL({ debugAO }) {
  const key = debugAO ? '1' : '0';
  const cached = k9MainCodeCache.get(key);
  if (cached) return cached;

  const code = THREE_LIGHTING_WGSL + /* wgsl */`
${struct('K9MainUniforms', K9_MAIN_LAYOUT)}
@group(2) @binding(0) var<uniform> U: K9MainUniforms;
@group(2) @binding(1) var mapTex: texture_2d<f32>;
@group(2) @binding(2) var mapSampler: sampler;
@group(2) @binding(3) var normalMapTex: texture_2d<f32>;
@group(2) @binding(4) var normalMapSampler: sampler;
@group(2) @binding(5) var uK9MaskTex: texture_2d<f32>;
@group(2) @binding(6) var uK9MaskSampler: sampler;
@group(2) @binding(7) var envMap: texture_cube<f32>;
@group(2) @binding(8) var envMapSampler: sampler;

${PMREM_WGSL}
${woodWGSL(9)}
${GET_TANGENT_FRAME_WGSL}

fn k9Fill(N: vec3f, V: vec3f, albedo: vec3f, ao: f32) -> vec3f {
  let nv = saturate(dot(N, V));
  let up = 0.5 + 0.5 * inverseTransformDirection(N, frame.viewMatrix).y;
  return (albedo * U.ghFill * (0.3 + 0.7 * nv) * (0.55 + 0.45 * up) + U.ghRim.rgb * pow(1.0 - nv, U.ghRim.w) * (0.35 + 0.65 * up)) * ao;
}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vMapUv: vec2f,
  @location(5) vNormalMapUv: vec2f,
  @location(6) vColor: vec4f,
  @location(7) vMat: vec4f,
  @location(8) vMat2: vec4f,
  @location(9) vFx: vec4f,
  @location(10) vFx2: vec4f,
  @location(11) vRoof: f32,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) uv1: vec2f,
  @location(4) color: vec3f,
  @location(5) aMat: vec4f,
  @location(6) aMat2: vec4f,
  @location(7) aFx: vec4f,
  @location(8) aFx2: vec4f,
) -> VOut {
  var out: VOut;
  out.vMapUv = (U.mapTransform * vec3f(uv1, 1.0)).xy;
  out.vNormalMapUv = (U.normalMapTransform * vec3f(uv, 1.0)).xy;
  out.vColor = vec4f(color, 1.0);
  out.vMat = aMat;
  out.vMat2 = aMat2;
  out.vFx = aFx;
  out.vFx2 = aFx2;
  var objectNormal = vec3f(normal);
  var transformed = vec3f(position);
  /* world_deform_vertex */
  var transformedNormal = objectNormal;
  transformedNormal = object.normalMatrix * transformedNormal;
  out.vNormal = normalize(transformedNormal);
  var mvPosition = vec4f(transformed, 1.0);
  mvPosition = object.modelViewMatrix * mvPosition;
  if (frame.isOrthographic < 0.5) {
    mvPosition = vec4f(mvPosition.xyz * (1.0 - 0.0018 * aFx2.y), mvPosition.w);
  }
  out.position = frame.projectionMatrix * mvPosition;
  out.vViewPosition = -mvPosition.xyz;
  var worldPosition = vec4f(transformed, 1.0);
  worldPosition = object.modelMatrix * worldPosition;
  let shadowWorldNormal = transformNormalByInverseViewMatrix(transformedNormal, frame.viewMatrix);
  if (lights.numDirectionalShadows > 0u) {
    let shadowWorldPosition = worldPosition + vec4f(shadowWorldNormal * lights.directionalLightShadows[0].shadowNormalBias, 0.0);
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0] * shadowWorldPosition;
  }
  ${WOOD_VERTEX}
  out.vFogDepth = -mvPosition.z;
  return out;
}

@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  var diffuseColor = vec4f(U.diffuse, U.opacity);
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  var totalEmissiveRadiance = U.emissive;

  var kAlb = in.vColor.rgb * (1.0 - 0.86 * step(0.01, in.vFx.w));
  var kMetal = in.vMat.x;
  var kRough = in.vMat.y;
  let kAO = in.vMat.z;
  let kNrm = in.vMat.w;
  let kWear = in.vMat2.x;
  let kDust = in.vMat2.y;
  let kWeave = in.vMat2.z;
  let kPaint = in.vMat2.w;
  let kPower = U.uK9State.x;
  let kAlert = U.uK9State.y;
  let kDamage = U.uK9State.z;
  let kTime = U.uK9State.w;
  let kUv = select(vec2f(0.0), in.vNormalMapUv, U.useNormalMap > 0.5);
  let kA = textureSample(uK9MaskTex, uK9MaskSampler, kUv * 4.3);
  let kB = textureSample(uK9MaskTex, uK9MaskSampler, kUv * 26.0 + vec2f(0.37, 0.61));
  // shell paint, team stripe, tonal breakup
  kAlb = mix(kAlb, kAlb * U.uK9Shell, kPaint);
  kAlb = mix(kAlb, U.uK9Paint, in.vFx2.z);
  kAlb *= mix(1.0, 0.84 + 0.32 * kA.r, max(kPaint, in.vFx2.z));
  kRough *= mix(1.0, (0.84 + 0.32 * kB.r) * mix(1.0, 0.78 + 0.44 * kA.b, kPaint), step(0.01, kNrm));
  // stencils / plates / labels
  if (U.useMap > 0.5) {
    let kDec = textureSample(mapTex, mapSampler, in.vMapUv);
    kAlb = kAlb * (1.0 - kDec.a) + kDec.rgb;
    kMetal *= 1.0 - kDec.a;
    kRough = mix(kRough, 0.6, kDec.a);
  }
  // wear: chips and scratches down to the substrate
  let kC = textureSample(uK9MaskTex, uK9MaskSampler, kUv * 63.0 + vec2f(0.13, 0.71));
  let kWearE = kWear * (0.45 + 1.1 * kA.r);
  let kChip = smoothstep(1.0 - kWearE, 1.07 - kWearE, kB.g * 0.6 + kC.g * 0.4 + 0.06);
  let kSubM = step(0.45, kMetal);
  kAlb = mix(kAlb, mix(kAlb * 1.9 + vec3f(0.035, 0.034, 0.032), vec3f(0.36, 0.355, 0.345), kSubM), kChip * 0.85);
  kMetal = mix(kMetal, kSubM, kChip);
  kRough = mix(kRough, mix(0.66, 0.36, kSubM), kChip);
  // dust settles in recesses and low on the legs
  let kD = clamp(kDust * 2.0 * smoothstep(0.62, 1.15, kA.r * 0.42 + kB.r * 0.16 + (1.0 - kAO) * 1.25), 0.0, 1.0);
  kAlb = mix(kAlb, vec3f(0.17, 0.155, 0.135), kD * 0.5);
  kRough = mix(kRough, 0.93, kD * 0.8);
  kMetal *= 1.0 - kD * 0.6;
  // battle damage: scorch spreading from the hit sites, cracked coat, embers in the cores
  let kBurn = kDamage * 1.5 - (1.0 - in.vFx2.x) * 1.08 - (1.0 - (kA.b * 0.7 + kB.b * 0.3)) * 1.2;
  let kSoot = smoothstep(0.0, 0.22, kBurn);
  let kCore = smoothstep(0.24, 0.5, kBurn);
  let kRing = smoothstep(-0.2, 0.0, kBurn) * (1.0 - kSoot);
  let kCrack = kA.a * smoothstep(-0.32, 0.02, kBurn) * step(0.001, kDamage);
  kAlb = mix(kAlb, kAlb * vec3f(0.62, 0.44, 0.3), kRing);
  kAlb = mix(kAlb, vec3f(0.034, 0.031, 0.029), max(kSoot * 0.93, kCrack * 0.85));
  kRough = mix(kRough, 0.96, max(kSoot, kCrack));
  kMetal *= 1.0 - 0.85 * kSoot;
  let kHot = smoothstep(0.55, 0.9, kA.r) * kCore;
  let kEmber = (kHot * kCrack * 2.2 + kCore * smoothstep(0.93, 0.99, kB.b * 0.5 + kC.r * 0.5) * 3.0) * (0.6 + 0.4 * sin(kTime * 7.0 + kA.r * 40.0 + kA.g * 17.0));
  diffuseColor = vec4f(kAlb, diffuseColor.a);
  ${debugAO ? 'diffuseColor = vec4f(vec3f(kAO * 0.5), diffuseColor.a); kMetal = 0.0; kRough = 1.0;' : ''}
  // lights: boot sequence by order, breathing when calm, hard and hot when hostile
  let kT = kPower - in.vFx.y * 0.82;
  let kOn = clamp(kT / 0.09, 0.0, 1.0);
  let kFlash = 1.0 + 2.2 * kOn * (1.0 - smoothstep(0.09, 0.3, kT)) * (1.0 - smoothstep(0.86, 1.0, kPower));
  let kBreath = mix(0.74 + 0.26 * sin(kTime * 2.1 - in.vFx.y * 3.0), 1.0 + 0.05 * sin(kTime * 37.0), kAlert);
  var kEmis = mix(U.uK9Team, U.uK9Hot, max(kAlert * 0.55, U.uK9Zap.y)) * (in.vFx.x * kOn * kFlash * kBreath * mix(2.1, 7.0, kAlert) * (1.0 + 1.2 * U.uK9Zap.y) * U.uK9Glow);
  // electrodes
  kEmis += vec3f(0.5, 0.78, 1.0) * (in.vFx.z * kOn * (0.35 * kAlert * kAlert + U.uK9Zap.x * U.uK9Zap.x * (6.0 + 2.5 * sin(kTime * 53.0)) + U.uK9Zap.y * 13.0));
  kEmis += in.vColor.rgb * (in.vFx.w * kOn * kFlash * 5.0);
  kEmis += vec3f(5.0, 1.15, 0.14) * kEmber * (0.4 + 0.6 * kPower);
  // wreck burnout dissolve (discard deferred below for WGSL derivative uniformity)
  var fadeDiscard = false;
  if (U.uK9Fade < 0.999) {
    let kDis = 0.05 + 0.9 * clamp((kA.b * 0.5 + kB.r * 0.34 + kC.r * 0.16 - 0.24) / 0.52, 0.0, 1.0);
    let kEdge = U.uK9Fade - kDis;
    if (kEdge < 0.0) {
      fadeDiscard = true;
    } else {
      kEmis += vec3f(7.0, 1.7, 0.2) * (1.0 - smoothstep(0.0, 0.05, kEdge)) + vec3f(1.1, 0.18, 0.02) * (1.0 - smoothstep(0.0, 0.15, kEdge));
    }
  }

  let roughnessFactor = clamp(kRough, 0.045, 1.0);
  let metalnessFactor = clamp(kMetal, 0.0, 1.0);
  let faceDirection = select(-1.0, 1.0, frontFacing);
  var normal = normalize(in.vNormal);
  let tbn = getTangentFrame(-in.vViewPosition, normal, in.vNormalMapUv);
  let nonPerturbedNormal = normal;
  if (U.useNormalMap > 0.5) {
    let kXY = mix(
      (textureSample(normalMapTex, normalMapSampler, in.vNormalMapUv * 57.0).rg * 2.0 - 1.0) * kNrm,
      (textureSample(normalMapTex, normalMapSampler, in.vNormalMapUv * 41.666).ba * 2.0 - 1.0) * 0.5,
      kWeave
    ) * U.normalScale * (1.0 - 0.7 * kChip);
    normal = normalize(tbn * vec3f(kXY, sqrt(max(1.0 - dot(kXY, kXY), 0.05))));
  }
  totalEmissiveRadiance += kEmis;

  var material: PhysicalMaterial;
  material.diffuseColor = diffuseColor.rgb;
  material.diffuseContribution = diffuseColor.rgb * (1.0 - metalnessFactor);
  material.metalness = metalnessFactor;
  let dxy = max(abs(dpdx(nonPerturbedNormal)), abs(dpdy(nonPerturbedNormal)));
  let geometryRoughness = max(max(dxy.x, dxy.y), dxy.z);
  if (fadeDiscard) { discard; }
  material.roughness = max(roughnessFactor, 0.045);
  material.roughness += geometryRoughness;
  material.roughness = min(material.roughness, 1.0);
  material.specularColor = vec3f(0.04);
  material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);
  material.specularF90 = 1.0;

  let geometryPosition = -in.vViewPosition;
  let geometryNormal = normal;
  let geometryViewDir = select(normalize(in.vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  let geometryClearcoatNormal = vec3f(0.0);
  material.dfg = dfgSample(vec2f(material.roughness, saturate(dot(geometryNormal, geometryViewDir))));
  ${WOOD_FRAGMENT}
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
        directLight.visible && object.receiveShadow > 0.5) * ${WOOD_SUN};
    }
    RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  var iblIrradiance = vec3f(0.0);
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) {
    irradiance += getHemisphereLightIrradiance(lights.hemisphereLights[i], geometryNormal);
  }
  var radiance = vec3f(0.0);
  if (U.useEnvMap > 0.5) {
    iblIrradiance += getIBLIrradiance(geometryNormal);
    radiance += getIBLRadiance(geometryViewDir, geometryNormal, material.roughness);
  }
  ${WOOD_INDIRECT}
  RE_Indirect(irradiance, iblIrradiance, radiance, geometryPosition, geometryNormal, geometryViewDir, geometryNormal, material, 1.0, &reflectedLight);
  // @lighting exportMade(false);

  reflectedLight.indirectDiffuse *= kAO;
  reflectedLight.indirectSpecular *= mix(1.0, kAO, 0.9);
  // @lighting lightingEnvironment = packRadiance(unpackRadiance(lightingEnvironment) * mix(1.0, kAO, 0.9));
  reflectedLight.directDiffuse *= mix(1.0, kAO, 0.35);
  reflectedLight.directSpecular *= mix(1.0, kAO, 0.6);
  reflectedLight.indirectDiffuse += k9Fill(normal, normalize(in.vViewPosition), diffuseColor.rgb * (1.0 - metalnessFactor), kAO) * wood.sky;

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

  k9MainCodeCache.set(key, code);
  return code;
}

/** Port Yt0 (`gh-k9-main-4`): SurveyK9 main chassis & stencils (`k9:main`). */
export const portK9Main = worldMaterialPort(function (material) {
  if (!material?.isMeshStandardMaterial) return material;
  const debugAO = Boolean(material.defines?.K9_DEBUG_AO);
  const emissive = new THREE.Color();
  const normalScale = new THREE.Vector2();
  const identityMat3 = new THREE.Matrix3();
  const pmrem = () => (material.envMap?.isPMREMTexture ? material.envMap : null);
  const u = material.userData.u || {};

  const uniforms = {
    diffuse: { get value() { return material.color; } },
    opacity: { get value() { return material.opacity; } },
    emissive: { get value() { return emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity); } },
    roughness: { get value() { return material.roughness; } },
    metalness: { get value() { return material.metalness; } },
    normalScale: {
      get value() {
        normalScale.copy(material.normalScale);
        if (material.side === THREE.BackSide) normalScale.negate();
        return normalScale;
      },
    },
    fog: { get value() { return material.fog ? 1 : 0; } },
    useMap: { get value() { return material.map ? 1 : 0; } },
    useNormalMap: { get value() { return material.normalMap ? 1 : 0; } },
    useEnvMap: { get value() { return pmrem() ? 1 : 0; } },
    mapTransform: mapTransformGetter(material, 'map', identityMat3),
    normalMapTransform: mapTransformGetter(material, 'normalMap', identityMat3),
    uK9State: u.uK9State || ZERO_V4,
    uK9Team: u.uK9Team || ZERO_V3,
    uK9Hot: u.uK9Hot || ZERO_V3,
    uK9Shell: u.uK9Shell || ZERO_V3,
    uK9Paint: u.uK9Paint || ZERO_V3,
    uK9Glow: u.uK9Glow || ONE_F,
    uK9Mask: u.uK9Mask || { value: null },
    uK9Zap: u.uK9Zap || ZERO_V2,
    uK9Fade: u.uK9Fade || ONE_F,
    ghRim: u.ghRim || ZERO_V4,
    ghFill: u.ghFill || ZERO_V3,
    map: { get value() { return material.map; } },
    normalMap: { get value() { return material.normalMap; } },
    envMap: { get value() { return pmrem(); } },
    ...pmremUniforms(material, pmrem),
    ...woodCharts.world,
  };

  material.userData.wgslWorld = {
    code: buildK9MainWGSL({ debugAO }),
    deformation: true,
    layout: K9_MAIN_LAYOUT,
    uniforms,
    attributes: [
      ['position', 'vec3f'],
      ['normal', 'vec3f'],
      ['uv', 'vec2f'],
      ['uv1', 'vec2f'],
      ['color', 'vec3f'],
      ['aMat', 'vec4f'],
      ['aMat2', 'vec4f'],
      ['aFx', 'vec4f'],
      ['aFx2', 'vec4f'],
    ],
    textures: [
      { binding: 1, uniform: 'map', kind: '2d', sampler: { binding: 2 } },
      { binding: 3, uniform: 'normalMap', kind: '2d', sampler: { binding: 4 } },
      { binding: 5, uniform: 'uK9Mask', kind: '2d', sampler: { binding: 6 } },
      { binding: 7, uniform: 'envMap', kind: 'cube', sampler: { binding: 8 } },
      ...woodChartTextures(9),
    ],
    phase: 'opaque',
    get state() {
      return {
        depthTest: material.depthTest !== false,
        depthWrite: material.depthWrite !== false,
        cullMode: CULL[material.side] ?? 'back',
        blend: 'none',
      };
    },
    onCompile(mat, renderer) {
      const shader = runOnBeforeCompile(mat, renderer);
      mat.userData.shader = shader;
      for (const k of ['uK9State', 'uK9Team', 'uK9Hot', 'uK9Shell', 'uK9Paint', 'uK9Glow', 'uK9Mask', 'uK9Zap', 'uK9Fade', 'ghRim', 'ghFill']) {
        if (shader.uniforms[k]) uniforms[k] = shader.uniforms[k];
      }
    },
  };
  return material;
}, { userData: ['u'] });

/* ============================================================================
 * 3. Qt0 (`gh-k9-fx-3`): SurveyK9 visor glass & glow cards (`k9:fx`)
 * ============================================================================ */

const K9_FX_LAYOUT = [
  ['diffuse', 'vec3f'],
  ['opacity', 'f32'],
  ['emissive', 'vec3f'],
  ['roughness', 'f32'],
  ['metalness', 'f32'],
  ['fog', 'f32'],
  ['useEnvMap', 'f32'],
  ['uK9State', 'vec4f'],
  ['uK9Team', 'vec3f'],
  ['uK9Hot', 'vec3f'],
  ['uK9Glow', 'f32'],
  ['uK9Zap', 'vec2f'],
  ['uK9Fade', 'f32'],
  ...WOOD_LAYOUT,
  ...PMREM_LAYOUT,
];

export const k9FxWGSL = THREE_LIGHTING_WGSL + /* wgsl */`
${struct('K9FxUniforms', K9_FX_LAYOUT)}
@group(2) @binding(0) var<uniform> U: K9FxUniforms;
@group(2) @binding(1) var envMap: texture_cube<f32>;
@group(2) @binding(2) var envMapSampler: sampler;

${PMREM_WGSL}
${woodWGSL(3)}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vDirectionalShadowCoord0: vec4f,
  @location(3) vCard: vec4f,
  @location(4) vCuv: vec2f,
  @location(5) vRoof: f32,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) aCard: vec4f,
) -> VOut {
  var out: VOut;
  out.vCard = aCard;
  out.vCuv = uv;
  var objectNormal = vec3f(normal);
  var transformed = vec3f(position);
  /* world_deform_vertex */
  var transformedNormal = objectNormal;
  transformedNormal = object.normalMatrix * transformedNormal;
  out.vNormal = normalize(transformedNormal);
  var mvPosition = vec4f(transformed, 1.0);
  mvPosition = object.modelViewMatrix * mvPosition;
  if (aCard.x > 0.5) {
    let shifted = mvPosition.xyz - normalize(mvPosition.xyz) * min(0.07, aCard.y * 0.6);
    mvPosition = vec4f(shifted.xy + uv * aCard.yz, shifted.z, mvPosition.w);
  }
  out.position = frame.projectionMatrix * mvPosition;
  out.vViewPosition = -mvPosition.xyz;
  var worldPosition = vec4f(transformed, 1.0);
  worldPosition = object.modelMatrix * worldPosition;
  let shadowWorldNormal = transformNormalByInverseViewMatrix(transformedNormal, frame.viewMatrix);
  if (lights.numDirectionalShadows > 0u) {
    let shadowWorldPosition = worldPosition + vec4f(shadowWorldNormal * lights.directionalLightShadows[0].shadowNormalBias, 0.0);
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0] * shadowWorldPosition;
  }
  ${WOOD_VERTEX}
  return out;
}

@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  let diffuseColor = vec4f(U.diffuse, U.opacity);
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
  material.roughness = max(roughnessFactor, 0.045);
  material.roughness += geometryRoughness;
  material.roughness = min(material.roughness, 1.0);
  material.specularColor = vec3f(0.04);
  material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);
  material.specularF90 = 1.0;

  let geometryPosition = -in.vViewPosition;
  let geometryNormal = normal;
  let geometryViewDir = select(normalize(in.vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  let geometryClearcoatNormal = vec3f(0.0);
  material.dfg = dfgSample(vec2f(material.roughness, saturate(dot(geometryNormal, geometryViewDir))));
  ${WOOD_FRAGMENT}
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
        directLight.visible && object.receiveShadow > 0.5) * ${WOOD_SUN};
    }
    RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  var iblIrradiance = vec3f(0.0);
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) {
    irradiance += getHemisphereLightIrradiance(lights.hemisphereLights[i], geometryNormal);
  }
  var radiance = vec3f(0.0);
  if (U.useEnvMap > 0.5) {
    iblIrradiance += getIBLIrradiance(geometryNormal);
    radiance += getIBLRadiance(geometryViewDir, geometryNormal, material.roughness);
  }
  ${WOOD_INDIRECT}
  RE_Indirect(irradiance, iblIrradiance, radiance, geometryPosition, geometryNormal, geometryViewDir, geometryNormal, material, 1.0, &reflectedLight);
  // @lighting exportMade(false);
  let totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
  let totalSpecular = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
  let outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;

  var fragColor: vec4f;
  {
    let kPower = U.uK9State.x;
    let kAlert = U.uK9State.y;
    let kTime = U.uK9State.w;
    let kTeam = mix(U.uK9Team, U.uK9Hot, kAlert * 0.5) * U.uK9Glow;
    if (in.vCard.x < 0.5) {
      // visor glass: smoked, glossy; behind it a light guide that boots from the centre outwards
      let kV = normalize(in.vViewPosition);
      let kF = pow(1.0 - saturate(dot(normalize(in.vNormal), kV)), 4.0);
      let kA = mix(0.8, 0.98, kF);
      let u = in.vCuv.x;
      var v = in.vCuv.y;
      let kOn = clamp((kPower * 1.25 - abs(u) * 0.8 - 0.12) / 0.1, 0.0, 1.0);
      let kFlick = 1.0 - (1.0 - smoothstep(0.8, 1.0, kPower)) * 0.5 * step(0.5, fract(sin(floor(kTime * 31.0) * 12.9898 + floor(u * 6.0)) * 43758.5453));
      let kBreath = mix(0.7 + 0.3 * sin(kTime * 2.1), 1.0, kAlert);
      let kW = mix(0.42, 0.2, kAlert);
      v -= kAlert * 0.3 * (abs(u) - 0.45);
      let kBand = exp(-v * v / (kW * kW));
      let kSeg = 0.82 + 0.18 * smoothstep(0.04, 0.12, abs(fract(u * 5.5 + 0.5) - 0.5));
      var kGlow = kTeam * kBand * kSeg * (1.0 - 0.35 * u * u) * mix(0.16, 2.2, kAlert) * kBreath;
      // the light slit itself
      kGlow += kTeam * (1.0 - smoothstep(0.075, 0.115, abs(in.vCuv.y))) * (1.0 - smoothstep(0.4, 0.43, abs(u))) * (0.75 + 0.25 * smoothstep(0.03, 0.06, abs(fract(u * 5.72 + 0.5) - 0.5))) * 2.0 * kBreath * (1.0 - kAlert);
      // hostile: a hard white-hot slit with a burning core
      let kSlit = exp(-v * v / 0.012) * (0.25 + 0.75 * exp(-u * u / 0.22));
      kGlow += mix(kTeam, vec3f(1.0), 0.75) * kSlit * kAlert * kAlert * 14.0;
      // calm: a soft pupil that drifts a little
      let kPu = u - 0.12 * sin(kTime * 0.6);
      kGlow += kTeam * exp(-(kPu * kPu * 7.0 + v * v * 3.5)) * 0.22 * (1.0 - kAlert) * kBreath;
      kGlow += vec3f(0.75, 0.88, 1.0) * (U.uK9Zap.y * (1.2 * exp(-v * v / 0.2) + 6.0 * kSlit) + U.uK9Zap.x * U.uK9Zap.x * 1.6 * kSlit);
      kGlow *= kOn * kFlick;
      fragColor = vec4f(outgoingLight * kA + kGlow, kA);
    } else {
      let r2 = dot(in.vCuv, in.vCuv);
      let kFall = exp(-r2 * 4.2) * (1.0 - smoothstep(0.75, 1.0, r2));
      let kFace = saturate(dot(normalize(in.vNormal), normalize(in.vViewPosition)) * 1.6 + 0.25);
      let kFar = smoothstep(2.0, 9.0, length(in.vViewPosition));
      let kOn = clamp((kPower - 0.55) / 0.3, 0.0, 1.0);
      var c: vec3f;
      if (in.vCard.x < 1.5) {
        c = U.uK9Team * U.uK9Glow * kFace * kFar * mix(0.24, 0.85, kAlert) * mix(0.8 + 0.2 * sin(kTime * 2.1), 1.0, kAlert);
      } else if (in.vCard.x < 2.5) {
        let kBl = smoothstep(0.86, 0.9, fract(kTime * 0.55 + in.vCard.w)) + 0.6 * smoothstep(0.86, 0.9, fract(kTime * 0.55 + in.vCard.w + 0.12));
        c = kTeam * (0.12 + 1.6 * kBl) * (0.25 + 0.75 * kFar);
      } else {
        c = vec3f(0.5, 0.78, 1.0) * (0.4 + 0.6 * kFace) * (0.05 * kAlert * kAlert + U.uK9Zap.x * U.uK9Zap.x * (0.5 + 0.3 * sin(kTime * 53.0 + in.vCard.w * 9.0)) + U.uK9Zap.y * 1.1);
      }
      fragColor = vec4f(c * kFall * kOn, 0.0);
    }
    fragColor *= smoothstep(0.25, 0.8, U.uK9Fade);
  }
  // linearToOutputTexel: identity into the linear HDR frame target.
  return fragColor;
}
`;

/** Port Qt0 (`gh-k9-fx-3`): SurveyK9 visor glass & lens/beacon/electrode glow cards (`k9:fx`). */
export const portK9Fx = worldMaterialPort(function (material) {
  if (!material?.isMeshStandardMaterial) return material;
  const emissive = new THREE.Color();
  const pmrem = () => (material.envMap?.isPMREMTexture ? material.envMap : null);
  const u = material.userData.u || {};

  const uniforms = {
    diffuse: { get value() { return material.color; } },
    opacity: { get value() { return material.opacity; } },
    emissive: { get value() { return emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity); } },
    roughness: { get value() { return material.roughness; } },
    metalness: { get value() { return material.metalness; } },
    fog: { get value() { return material.fog ? 1 : 0; } },
    useEnvMap: { get value() { return pmrem() ? 1 : 0; } },
    uK9State: u.uK9State || ZERO_V4,
    uK9Team: u.uK9Team || ZERO_V3,
    uK9Hot: u.uK9Hot || ZERO_V3,
    uK9Glow: u.uK9Glow || ONE_F,
    uK9Zap: u.uK9Zap || ZERO_V2,
    uK9Fade: u.uK9Fade || ONE_F,
    envMap: { get value() { return pmrem(); } },
    ...pmremUniforms(material, pmrem),
    ...woodCharts.world,
  };

  material.userData.wgslWorld = {
    code: k9FxWGSL,
    deformation: true,
    layout: K9_FX_LAYOUT,
    uniforms,
    attributes: [
      ['position', 'vec3f'],
      ['normal', 'vec3f'],
      ['uv', 'vec2f'],
      ['aCard', 'vec4f'],
    ],
    textures: [
      { binding: 1, uniform: 'envMap', kind: 'cube', sampler: { binding: 2 } },
      ...woodChartTextures(3),
    ],
    phase: 'transparent',
    castShadow: false,
    get state() {
      return {
        depthTest: material.depthTest !== false,
        depthWrite: material.depthWrite !== false,
        cullMode: CULL[material.side] ?? 'back',
        blend: 'premultiplied',
      };
    },
    onCompile(mat, renderer) {
      const shader = runOnBeforeCompile(mat, renderer);
      mat.userData.shader = shader;
      for (const k of ['uK9State', 'uK9Team', 'uK9Hot', 'uK9Glow', 'uK9Zap', 'uK9Fade']) {
        if (shader.uniforms[k]) uniforms[k] = shader.uniforms[k];
      }
    },
  };
  return material;
}, { userData: ['u'] });
