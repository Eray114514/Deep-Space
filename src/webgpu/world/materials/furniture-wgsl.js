// Line-for-line WGSL translations of the habitat furniture onBeforeCompile
// material patches in src/surface/furniture.js:
//   1. `gh-surface2` (Nj): general procedural surface detail, tile/board/
//      herringbone/strip layouts with analytic bevelled joints, macro/wear
//      modulation, micro-detail map, parallax back-lit depth (`HAB_DEPTH` on
//      onyx), and MeshPhysicalMaterial sheen (`USE_SHEEN` on velvetTeal).
//   2. `gh-foliage` (p.foliage): DoubleSide MeshStandardMaterial with back-lit
//      leaf translucency in `RE_Direct_Leaf`.
//   3. `gh-crystal` (D9): MeshStandardMaterial with refracted chromatic
//      dispersion sparkle modulating `totalEmissiveRadiance`.
//
// Note: `gh-leaf-atlas` (`l.alphaToCoverage = true` in TD / planter) is NOT
// ported here because WgslWorldRenderer (`wgsl-mesh.js`) does not support
// multisample `alphaToCoverageEnabled` and the world target is single-sampled.
//
// Source: WebGL programs compiled in test-results/webgpu-world/programs/g12/
// (gh-surface2-{277,279,280}.active.*, gh-foliage-281.active.*,
// gh-crystal-282.active.*).
// Reuses THREE_LIGHTING_WGSL (../three-chunks-wgsl.js) and the PMREM chunks of
// ./three-extra-chunks-wgsl.js. Logarithmic depth lines are dropped (reversed
// depth, see ../wgsl-mesh.js).
//
// Translation notes:
// - WebGPU framebuffer Y runs top-down while WebGL runs bottom-up, so
//   `ghDyM = -dpdy(in.vGhUv)` and `getTangentFrame` negates `dpdy(eye_pos)`
//   and `dpdy(uv)` to match GLSL `dFdy` handedness.
// - GLSL `mod(a, b)` is `a - b * floor(a / b)` (always non-negative for b > 0),
//   whereas WGSL `%` truncates toward zero; translated via `glslMod`.
// - `crn ? normalize(rk) : ...` uses `if (crn)` instead of `select()` so
//   `normalize(vec2f(0.0))` is never evaluated when `crn` is false.
// - `pow(max(gq, 0.0), 3.0)` in `gh-crystal` is translated with `pow3(max(gq, 0.0))`
//   to avoid `exp2(3 * log2(0))` NaN on backends where `pow(0, y)` is undefined.
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';
import { ENVMAP_CUBE_UV_LAYOUT, ENVMAP_CUBE_UV_WGSL, envMapCubeUVUniforms } from './three-extra-chunks-wgsl.js';

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;
const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };

// Store `wgslWorld` non-enumerably so THREE.Material.copy()'s
// `JSON.parse(JSON.stringify(source.userData))` does not serialize live getters
// / textures into dead JSON data when furniture props clone materials (e.g.
// chandelier crystal keeps in furniture.js), and re-port clones automatically.
function attachWgslWorld(material, desc, portFn) {
  Object.defineProperty(material.userData, 'wgslWorld', {
    value: desc,
    configurable: true,
    writable: true,
    enumerable: false,
  });
  if (portFn && !Object.prototype.hasOwnProperty.call(material, '__wgslCloneWrapped')) {
    const prevClone = material.clone;
    material.clone = function() {
      const cloned = prevClone.call(this);
      return cloned.userData.wgslWorld ? cloned : portFn(cloned);
    };
    Object.defineProperty(material, '__wgslCloneWrapped', { value: true, configurable: true });
  }
  return material;
}

const ZERO_V3 = { value: new THREE.Vector3(1, 1, 1) };
const ZERO_V4 = { value: new THREE.Vector4() };

/* ---------------------------------------------------------- gh-surface2 */

const GH_UNIFORM_KEYS = [
  'ghMacro', 'ghDetail',
  'ghP', 'ghT', 'ghL', 'ghX', 'ghD', 'ghD2', 'ghJ', 'ghJc', 'ghC',
  'ghW0', 'ghW1', 'ghW2', 'ghFl', 'ghWc',
];

const SURFACE2_LAYOUT = [
  ['diffuse', 'vec3f'],
  ['opacity', 'f32'],
  ['emissive', 'vec3f'],
  ['roughness', 'f32'],
  ['metalness', 'f32'],
  ['normalScale', 'vec2f'],
  ['fog', 'f32'],
  ['useEnvMap', 'f32'],
  ['habDepth', 'f32'],
  ['ior', 'f32'],
  ['specularIntensity', 'f32'],
  ['specularColor', 'vec3f'],
  ['sheenColor', 'vec3f'],
  ['sheenRoughness', 'f32'],
  ['ghP', 'vec4f'],
  ['ghT', 'vec4f'],
  ['ghL', 'vec4f'],
  ['ghX', 'vec4f'],
  ['ghD', 'vec4f'],
  ['ghD2', 'vec4f'],
  ['ghJ', 'vec4f'],
  ['ghJc', 'vec4f'],
  ['ghC', 'vec4f'],
  ['ghW0', 'vec4f'],
  ['ghW1', 'vec4f'],
  ['ghW2', 'vec4f'],
  ['ghFl', 'vec4f'],
  ['ghWc', 'vec3f'],
  ...ENVMAP_CUBE_UV_LAYOUT,
];

const SHEEN_WGSL = /* wgsl */`
fn D_Charlie(roughness: f32, dotNH: f32) -> f32 {
  let alpha = pow2(roughness);
  let invAlpha = 1.0 / alpha;
  let cos2h = dotNH * dotNH;
  let sin2h = max(1.0 - cos2h, 0.0078125);
  return (2.0 + invAlpha) * pow(sin2h, invAlpha * 0.5) / (2.0 * PI);
}
fn V_Neubelt(dotNV: f32, dotNL: f32) -> f32 {
  return saturate(1.0 / (4.0 * (dotNL + dotNV - dotNL * dotNV)));
}
fn BRDF_Sheen(lightDir: vec3f, viewDir: vec3f, normal: vec3f, sheenColor: vec3f, sheenRoughness: f32) -> vec3f {
  let halfDir = normalize(lightDir + viewDir);
  let dotNL = saturate(dot(normal, lightDir));
  let dotNV = saturate(dot(normal, viewDir));
  let dotNH = saturate(dot(normal, halfDir));
  let D = D_Charlie(sheenRoughness, dotNH);
  let V = V_Neubelt(dotNV, dotNL);
  return sheenColor * (D * V);
}
fn RE_Direct_Sheen(directLight: IncidentLight, geometryPosition: vec3f, geometryNormal: vec3f, geometryViewDir: vec3f,
    geometryClearcoatNormal: vec3f, material: PhysicalMaterial, sheenColor: vec3f, sheenRoughness: f32,
    reflectedLight: ptr<function, ReflectedLight>, sheenSpecularDirect: ptr<function, vec3f>) {
  let dotNL = saturate(dot(geometryNormal, directLight.direction));
  var irradiance = dotNL * directLight.color;
  *sheenSpecularDirect += irradiance * BRDF_Sheen(directLight.direction, geometryViewDir, geometryNormal, sheenColor, sheenRoughness);
  let sheenAlbedoV = IBLSheenBRDF(geometryNormal, geometryViewDir, sheenRoughness);
  let sheenAlbedoL = IBLSheenBRDF(geometryNormal, directLight.direction, sheenRoughness);
  let sheenEnergyComp = 1.0 - max3(sheenColor) * max(sheenAlbedoV, sheenAlbedoL);
  irradiance *= sheenEnergyComp;
  (*reflectedLight).directSpecular += irradiance * BRDF_GGX_Multiscatter(directLight.direction, geometryViewDir, geometryNormal, material);
  (*reflectedLight).directDiffuse += irradiance * BRDF_Lambert(material.diffuseContribution);
}
fn RE_IndirectDiffuse_Sheen(irradiance: vec3f, geometryPosition: vec3f, geometryNormal: vec3f, geometryViewDir: vec3f,
    geometryClearcoatNormal: vec3f, material: PhysicalMaterial, sheenColor: vec3f, sheenRoughness: f32,
    reflectedLight: ptr<function, ReflectedLight>) {
  var diffuse = irradiance * BRDF_Lambert(material.diffuseContribution);
  let sheenAlbedo = IBLSheenBRDF(geometryNormal, geometryViewDir, sheenRoughness);
  let sheenEnergyComp = 1.0 - max3(sheenColor) * sheenAlbedo;
  diffuse *= sheenEnergyComp;
  (*reflectedLight).indirectDiffuse += diffuse;
}
fn RE_IndirectSpecular_Sheen(radiance: vec3f, irradiance: vec3f, clearcoatRadiance: vec3f, geometryPosition: vec3f,
    geometryNormal: vec3f, geometryViewDir: vec3f, geometryClearcoatNormal: vec3f, material: PhysicalMaterial,
    sheenColor: vec3f, sheenRoughness: f32, reflectedLight: ptr<function, ReflectedLight>,
    sheenSpecularIndirect: ptr<function, vec3f>) {
  *sheenSpecularIndirect += irradiance * sheenColor * IBLSheenBRDF(geometryNormal, geometryViewDir, sheenRoughness) * RECIPROCAL_PI;
  var singleScatteringDielectric = vec3f(0.0);
  var multiScatteringDielectric = vec3f(0.0);
  var singleScatteringMetallic = vec3f(0.0);
  var multiScatteringMetallic = vec3f(0.0);
  computeMultiscattering(geometryNormal, geometryViewDir, material.specularColor, material.specularF90, material.roughness, &singleScatteringDielectric, &multiScatteringDielectric);
  computeMultiscattering(geometryNormal, geometryViewDir, material.diffuseColor, material.specularF90, material.roughness, &singleScatteringMetallic, &multiScatteringMetallic);
  let singleScattering = mix(singleScatteringDielectric, singleScatteringMetallic, material.metalness);
  let multiScattering = mix(multiScatteringDielectric, multiScatteringMetallic, material.metalness);
  let totalScatteringDielectric = singleScatteringDielectric + multiScatteringDielectric;
  let diffuse = material.diffuseContribution * (1.0 - totalScatteringDielectric);
  let cosineWeightedIrradiance = irradiance * RECIPROCAL_PI;
  var indirectSpecular = radiance * singleScattering;
  indirectSpecular += multiScattering * cosineWeightedIrradiance;
  var indirectDiffuse = diffuse * cosineWeightedIrradiance;
  let sheenAlbedo = IBLSheenBRDF(geometryNormal, geometryViewDir, sheenRoughness);
  let sheenEnergyComp = 1.0 - max3(sheenColor) * sheenAlbedo;
  indirectSpecular *= sheenEnergyComp;
  indirectDiffuse *= sheenEnergyComp;
  (*reflectedLight).indirectSpecular += indirectSpecular;
  (*reflectedLight).indirectDiffuse += indirectDiffuse;
}
`;

const surface2VariantCache = new Map();

function surface2VariantKey(v) {
  return `${v.hasDetail ? 1 : 0}|${v.hasWear ? 1 : 0}|${v.hasEmissiveMap ? 1 : 0}|${v.hasDepth ? 1 : 0}|${v.isPhysical ? 1 : 0}|${v.useSheen ? 1 : 0}|${v.doubleSide ? 1 : 0}`;
}

export function buildFurnitureSurfaceWGSL(variant) {
  const key = surface2VariantKey(variant);
  const cached = surface2VariantCache.get(key);
  if (cached) return cached;

  const { hasDetail, hasWear, hasEmissiveMap, hasDepth, isPhysical, useSheen, doubleSide } = variant;

  const emissiveBindings = hasEmissiveMap ? /* wgsl */`
@group(2) @binding(13) var emissiveMapTex: texture_2d<f32>;
@group(2) @binding(14) var emissiveMapSampler: sampler;
` : '';

  const wearPreBlock = hasWear ? /* wgsl */`
  let ghWr = textureSample(ghMacro, ghMacroSampler, ghM * U.ghP.w + vec2f(0.37, 0.61));
  ghPa = smoothstep(U.ghW0.x, U.ghW0.y, ghWr.b + (ghMc.g - 0.5) * U.ghW0.z);
  ghSt = ghWr.a - 0.5;
  if (U.ghFl.z + U.ghFl.w > 0.0) {
    let gHt = in.vGhW.x - select(U.ghFl.x, U.ghFl.y, in.vGhW.x > U.ghFl.y - 0.06);
    let gWall = 1.0 - smoothstep(0.35, 0.75, abs(in.vGhW.y));
    let gSc = textureSampleGrad(ghMacro, ghMacroSampler, vec2f(gHt * 2.3 + 0.11, ghM.x * 0.21), vec2f(0.0, length(ghDxM) * 0.21), vec2f(0.0, length(ghDyM) * 0.21)).a;
    ghBd = U.ghFl.z * gWall * (exp(-max(gHt, 0.0) * 13.0) * (0.3 + 1.4 * ghWr.b)
      + 0.5 * smoothstep(0.9, 0.97, gSc) * smoothstep(0.0, 0.03, gHt) * (1.0 - smoothstep(0.1, 0.3, gHt)));
    ghPa *= 1.0 - U.ghFl.w * exp(-(gHt - 1.0) * (gHt - 1.0) * 14.0);
  }
  ghRim = ghPa * (1.0 - ghPa) * 4.0;
` : '';

  const detailSampleBlock = hasDetail ? /* wgsl */`
  ghDt = textureSample(ghDetail, ghDetailSampler, ghM * U.ghD.xy);
` : '';

  const wearDiffuseBlock = hasWear ? /* wgsl */`
  diffuseColor = vec4f(diffuseColor.rgb * (mix(vec3f(1.0), U.ghWc, ghPa) * (1.0 + U.ghW1.y * ghRim + U.ghW2.x * ghSt) * (1.0 - U.ghW1.x * ghBd)), diffuseColor.a);
  diffuseColor = vec4f(diffuseColor.rgb * (1.0 - ghOrm.a * U.ghW0.w * smoothstep(0.84, 0.92, ghMc.b)), diffuseColor.a);
` : '';

  const emissiveBlock = hasEmissiveMap ? /* wgsl */`
  {
    var emissiveColor = textureSampleGrad(emissiveMapTex, emissiveMapSampler, ghUv, ghDx, ghDy);
    ${hasDepth ? /* wgsl */`
    {
      let ghV = normalize(in.vViewPosition);
      let ghPx = vec2f(dot(ghV, tbn[0]), dot(ghV, tbn[1])) / max(dot(ghV, nonPerturbedNormal), 0.3);
      let ghUd = (ghUv - ghPx * U.ghT.xy * U.habDepth) * 0.57 + vec2f(0.31, 0.67);
      let ghDeep = textureSampleGrad(emissiveMapTex, emissiveMapSampler, ghUd, ghDx * 0.57, ghDy * 0.57).rgb;
      let ghUe = (ghUv - ghPx * U.ghT.xy * U.habDepth * 0.4) * 1.31 + vec2f(0.13, 0.41);
      let ghMid = textureSampleGrad(emissiveMapTex, emissiveMapSampler, ghUe, ghDx * 1.31, ghDy * 1.31).rgb;
      emissiveColor = vec4f(
        (emissiveColor.rgb * (0.34 + 0.66 * ghOrm.b) * (0.46 + 1.0 * ghDeep.g + 0.3 * ghMid.r) + ghDeep * 0.05) * (1.0 + (ghMc.r - 0.5) * 0.5),
        emissiveColor.a
      );
    }
    ` : ''}
    totalEmissiveRadiance *= emissiveColor.rgb;
  }
` : '';

  const specularSetupBlock = isPhysical ? /* wgsl */`
  let specularIntensityFactor = U.specularIntensity;
  let specularColorFactor = U.specularColor;
  material.specularF90 = mix(specularIntensityFactor, 1.0, metalnessFactor);
  material.specularColor = min(vec3f(pow2((U.ior - 1.0) / (U.ior + 1.0))) * specularColorFactor, vec3f(1.0)) * specularIntensityFactor;
  material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);
` : /* wgsl */`
  material.specularColor = vec3f(0.04);
  material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);
  material.specularF90 = 1.0;
`;

  const directCall = useSheen
    ? 'RE_Direct_Sheen(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, matSheenColor, matSheenRoughness, &reflectedLight, &sheenSpecularDirect);'
    : 'RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);';

  const indirectCalls = useSheen ? /* wgsl */`
  RE_IndirectDiffuse_Sheen(irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, matSheenColor, matSheenRoughness, &reflectedLight);
  RE_IndirectSpecular_Sheen(radiance, iblIrradiance, clearcoatRadiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, matSheenColor, matSheenRoughness, &reflectedLight, &sheenSpecularIndirect);
` : /* wgsl */`
  RE_IndirectDiffuse(irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  RE_IndirectSpecular(radiance, iblIrradiance, clearcoatRadiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
`;

  const code = THREE_LIGHTING_WGSL + /* wgsl */`
${struct('FurnitureSurfaceUniforms', SURFACE2_LAYOUT)}
@group(2) @binding(0) var<uniform> U: FurnitureSurfaceUniforms;
@group(2) @binding(1) var mapTex: texture_2d<f32>;
@group(2) @binding(2) var mapSampler: sampler;
@group(2) @binding(3) var roughnessMapTex: texture_2d<f32>;
@group(2) @binding(4) var roughnessMapSampler: sampler;
@group(2) @binding(5) var normalMapTex: texture_2d<f32>;
@group(2) @binding(6) var normalMapSampler: sampler;
@group(2) @binding(7) var ghMacro: texture_2d<f32>;
@group(2) @binding(8) var ghMacroSampler: sampler;
@group(2) @binding(9) var ghDetail: texture_2d<f32>;
@group(2) @binding(10) var ghDetailSampler: sampler;
@group(2) @binding(11) var envMap: texture_2d<f32>;
@group(2) @binding(12) var envMapSampler: sampler;
${emissiveBindings}
${ENVMAP_CUBE_UV_WGSL}
${useSheen ? SHEEN_WGSL : ''}

fn glslMod(x: f32, y: f32) -> f32 {
  return x - y * floor(x / y);
}

fn ghHash(p: vec2f) -> f32 {
  var p3 = fract(vec3f(p.x, p.y, p.x) * 0.1031);
  p3 += dot(p3, p3.yzx + vec3f(33.33));
  return fract((p3.x + p3.y) * p3.z);
}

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

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vGhUv: vec2f,
  @location(5) vGhW: vec2f,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
) -> VOut {
  var out: VOut;
  let objectNormal = vec3f(normal);
  var transformedNormal = objectNormal;
  transformedNormal = object.normalMatrix * transformedNormal;
  out.vNormal = normalize(transformedNormal);
  let transformed = vec3f(position);
  var mvPosition = vec4f(transformed, 1.0);
  mvPosition = object.modelViewMatrix * mvPosition;
  out.position = frame.projectionMatrix * mvPosition;
  out.vGhUv = uv;
  {
    let ghWp = vec4f(transformed, 1.0);
    let ghWn = objectNormal;
    let modelMat3 = mat3x3f(object.modelMatrix[0].xyz, object.modelMatrix[1].xyz, object.modelMatrix[2].xyz);
    out.vGhW = vec2f((object.modelMatrix * ghWp).y, normalize(modelMat3 * ghWn).y);
  }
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
  let ghM = in.vGhUv;
  let ghDxM = dpdx(in.vGhUv);
  let ghDyM = -dpdy(in.vGhUv);
  var ghUv = ghM * U.ghT.xy;
  var ghDx = ghDxM * U.ghT.xy;
  var ghDy = ghDyM * U.ghT.xy;
  var ghR = mat2x2f(1.0, 0.0, 0.0, 1.0);
  var ghH = vec3f(0.5);
  var ghEn = vec2f(0.0);
  var ghCc = vec2f(0.0);
  var ghE: f32 = 1.0;
  var ghLod: f32 = 1.0;
  var ghJt: f32 = 0.0;
  var ghBv: f32 = 0.0;
  var ghAO: f32 = 1.0;
  if (U.ghL.x > 0.5) {
    var gId = vec2f(0.0);
    var gL0 = vec2f(0.0);
    var gAx = vec2f(1.0, 0.0);
    var gAy = vec2f(0.0, 1.0);
    var gCs = U.ghT.z;
    let gHerr = U.ghL.x > 2.5 && U.ghL.x < 3.5;
    if (U.ghL.x < 1.5) {
      let gt = ghM / U.ghT.zw;
      let gf = fract(gt);
      gId = floor(gt);
      let ed = min(gf, vec2f(1.0) - gf) * U.ghT.zw;
      let sg = vec2f(select(1.0, -1.0, gf.x < 0.5), select(1.0, -1.0, gf.y < 0.5));
      let rk = max(vec2f(U.ghL.z) - ed, vec2f(0.0));
      let crn = rk.x > 0.0 && rk.y > 0.0;
      if (crn) {
        ghE = U.ghL.z - length(rk);
        ghEn = normalize(rk) * sg;
      } else {
        ghE = min(ed.x, ed.y);
        ghEn = select(vec2f(0.0, 1.0), vec2f(1.0, 0.0), ed.x < ed.y) * sg;
      }
      ghCc = gf * 2.0 - vec2f(1.0);
      gL0 = (gf - vec2f(0.5)) * U.ghT.zw;
      gCs = min(U.ghT.z, U.ghT.w);
    } else if (gHerr) {
      let hp = ghM / U.ghT.z;
      let hX = (hp.x + hp.y) * 0.70710678;
      let hY = (hp.x - hp.y) * 0.70710678;
      let hn = U.ghL.w;
      let hrow = floor(hY);
      let hxs = hX - hrow;
      let hm = glslMod(floor(hxs), 2.0 * hn);
      var ha: f32 = 0.0;
      var hc: f32 = 0.0;
      if (hm < hn) {
        let hb = floor(hxs / (2.0 * hn)) * 2.0 * hn;
        ha = hxs - hb;
        hc = hY - hrow;
        gId = vec2f(hb + hrow, hrow);
        gAx = vec2f(0.70710678, 0.70710678);
        gAy = vec2f(0.70710678, -0.70710678);
      } else {
        let hcx = floor(hX);
        let hj = 2.0 * hn - 1.0 - hm;
        ha = hj + (hY - hrow);
        hc = hX - hcx;
        gId = vec2f(hcx + 0.5, hrow - hj);
        gAx = vec2f(0.70710678, -0.70710678);
        gAy = vec2f(0.70710678, 0.70710678);
      }
      let ed = vec2f(min(ha, hn - ha), min(hc, 1.0 - hc)) * U.ghT.z;
      ghE = min(ed.x, ed.y);
      ghEn = select(gAy * select(1.0, -1.0, hc < 0.5), gAx * select(1.0, -1.0, ha < hn * 0.5), ed.x < ed.y);
      gL0 = vec2f(ha - hn * 0.5, hc - 0.5) * U.ghT.z;
    } else {
      let gU = U.ghL.x > 3.5;
      let gt = select(ghM.x, ghM.y, gU) / U.ghT.z;
      let gi = floor(gt);
      let gf = gt - gi;
      let gAc = select(vec2f(1.0, 0.0), vec2f(0.0, 1.0), gU);
      gId = vec2f(gi, 7.0);
      ghE = min(gf, 1.0 - gf) * U.ghT.z;
      ghEn = gAc * select(1.0, -1.0, gf < 0.5);
      ghCc = gAc * (gf * 2.0 - 1.0);
      gAx = select(vec2f(0.0, 1.0), vec2f(1.0, 0.0), gU);
      gAy = gAc;
      gL0 = vec2f(select(ghM.y, ghM.x, gU), (gf - 0.5) * U.ghT.z);
    }
    ghH = vec3f(ghHash(gId + vec2f(17.0)), ghHash(gId.yx + vec2f(59.0, 3.0)), ghHash(gId * 1.31 + vec2f(113.5)));
    let gSx = select(1.0, -1.0, ghH.z > 0.5);
    let gSy = select(select(1.0, gSx, gHerr), select(1.0, -1.0, fract(ghH.z * 2.0) > 0.5), U.ghL.x < 1.5);
    gL0 *= vec2f(gSx, gSy);
    gAx *= gSx;
    gAy *= gSy;
    if (fract(ghH.z * 4.0) < U.ghL.y) {
      gL0 = gL0.yx;
      let gsw = gAx;
      gAx = gAy;
      gAy = gsw;
    }
    ghUv = gL0 * U.ghT.xy + ghH.xy * vec2f(7.31, 5.77);
    ghDx = vec2f(dot(ghDxM, gAx), dot(ghDxM, gAy)) * U.ghT.xy;
    ghDy = vec2f(dot(ghDyM, gAx), dot(ghDyM, gAy)) * U.ghT.xy;
    ghR = mat2x2f(gAx, gAy);
    ghLod = clamp(1.5 - 1.6 * sqrt(length(ghDxM) * length(ghDyM)) / gCs, 0.0, 1.0);
    let gCb = 1.0 + (1.0 - ghLod) * U.ghX.z;
    ghDx *= gCb;
    ghDy *= gCb;
    let gAa = abs(dot(ghDxM, ghEn)) + abs(dot(ghDyM, ghEn)) + 1e-5;
    let gBw = max(U.ghJ.y, 1e-6);
    ghJt = clamp((U.ghJ.x - ghE) / gAa + 0.5, 0.0, 1.0) * min(1.0, 2.0 * U.ghJ.x / (U.ghJ.x + 0.5 * gAa));
    ghBv = clamp((ghE - U.ghJ.x) / gAa + 0.5, 0.0, 1.0) * clamp((U.ghJ.x + U.ghJ.y - ghE) / gAa + 0.5, 0.0, 1.0)
      * min(1.0, U.ghJ.y / gAa) * (1.0 - 0.6 * clamp((ghE - U.ghJ.x) / gBw, 0.0, 1.0));
    let gAw = U.ghJ.x + 2.5 * U.ghJ.y + 1e-6;
    ghAO *= 1.0 - U.ghJ.w * (1.0 - smoothstep(0.0, gAw + gAa, ghE)) * min(1.0, gAw / (0.5 * gAw + gAa));
  }
  let ghMc = textureSample(ghMacro, ghMacroSampler, ghM * U.ghP.z);
  if (U.ghX.x > 0.0) {
    let gWs = vec2f(U.ghP.z * 1.7);
    ghUv += (textureSampleGrad(ghMacro, ghMacroSampler, ghM * gWs + vec2f(0.31), ghDxM * gWs, ghDyM * gWs).rg - vec2f(0.5)) * U.ghX.x;
  }
  var ghPa: f32 = 0.0;
  var ghRim: f32 = 0.0;
  var ghSt: f32 = 0.0;
  var ghBd: f32 = 0.0;
${wearPreBlock}
  let ghOrm = textureSampleGrad(roughnessMapTex, roughnessMapSampler, ghUv, ghDx, ghDy);
  var ghDt = vec4f(0.5);
${detailSampleBlock}
  let ghDm = mix(1.0, ghOrm.b, U.ghD2.y) * (1.0 - ghJt);
  ghAO *= ghOrm.r;

  var diffuseColor = vec4f(U.diffuse, U.opacity);
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  var totalEmissiveRadiance = U.emissive;
  var sampledDiffuseColor = textureSampleGrad(mapTex, mapSampler, ghUv, ghDx, ghDy);
  if (U.ghX.y > 0.0) {
    let gDu = mat2x2f(0.57524, 0.44968, -0.44968, 0.57524);
    sampledDiffuseColor = vec4f(
      max(sampledDiffuseColor.rgb, textureSampleGrad(mapTex, mapSampler, gDu * (ghM * U.ghT.xy) + vec2f(0.37, 0.61), gDu * (ghDxM * U.ghT.xy), gDu * (ghDyM * U.ghT.xy)).rgb * U.ghX.y),
      sampledDiffuseColor.a
    );
  }
  diffuseColor *= sampledDiffuseColor;
  diffuseColor = vec4f(diffuseColor.rgb * ((1.0 + (ghH.x - 0.5) * U.ghC.x * ghLod) * (1.0 + (ghMc.r - 0.5) * 2.0 * U.ghP.x) * (1.0 + (ghDt.a - 0.5) * U.ghD2.x * ghDm)), diffuseColor.a);
${wearDiffuseBlock}
  diffuseColor = vec4f(diffuseColor.rgb * (1.0 + U.ghD2.w * ghBv), diffuseColor.a);
  diffuseColor = vec4f(mix(diffuseColor.rgb, U.ghJc.rgb * (0.7 + 0.6 * ghDt.a) * (1.0 - 0.3 * ghPa), ghJt), diffuseColor.a);

  var roughnessFactor = U.roughness * ghOrm.g;
  roughnessFactor *= (1.0 + (ghH.y - 0.5) * U.ghC.w * ghLod) * (1.0 + (ghMc.g - 0.5) * 2.0 * U.ghP.y);
  roughnessFactor += U.ghW1.z * ghPa + U.ghW1.w * ghRim + U.ghW2.y * ghSt + U.ghW2.z * ghBd;
  roughnessFactor += (ghDt.b - 0.5) * U.ghD.w * ghDm * (1.0 + U.ghD2.z * ghPa) - 0.5 * U.ghD2.w * ghBv;
  roughnessFactor = clamp(mix(roughnessFactor, U.ghJc.a, ghJt), 0.04, 1.0);

  let metalnessFactor = U.metalness;
  let faceDirection = select(-1.0, 1.0, frontFacing);
  var normal = normalize(in.vNormal);
  ${doubleSide ? 'normal *= faceDirection;' : ''}
  var tbn = getTangentFrame(-in.vViewPosition, normal, in.vGhUv);
  ${doubleSide ? 'tbn[0] *= faceDirection; tbn[1] *= faceDirection;' : ''}
  let nonPerturbedNormal = normal;
  {
    var mapN = textureSampleGrad(normalMapTex, normalMapSampler, ghUv, ghDx, ghDy).xyz * 2.0 - vec3f(1.0);
    var mapNxy = mapN.xy * U.normalScale;
    mapNxy = ghR * mapNxy + (ghDt.rg - vec2f(0.5)) * 2.0 * U.ghD.z * ghDm;
    mapNxy += ((ghH.xy - vec2f(0.5)) * U.ghC.y + ghCc * ghCc * ghCc * U.ghC.z) * ghLod;
    mapNxy = mapNxy * (1.0 - ghJt) + ghEn * (U.ghJ.z * ghBv);
    normal = normalize(tbn * vec3f(mapNxy, mapN.z));
  }
${emissiveBlock}
  var material: PhysicalMaterial;
  material.diffuseColor = diffuseColor.rgb;
  material.diffuseContribution = diffuseColor.rgb * (1.0 - metalnessFactor);
  material.metalness = metalnessFactor;
  let dxy = max(abs(dpdx(nonPerturbedNormal)), abs(dpdy(nonPerturbedNormal)));
  let geometryRoughness = max(max(dxy.x, dxy.y), dxy.z);
  material.roughness = max(roughnessFactor, 0.0525);
  material.roughness += geometryRoughness;
  material.roughness = min(material.roughness, 1.0);
${specularSetupBlock}
  ${useSheen ? `
  let matSheenColor = U.sheenColor;
  let matSheenRoughness = clamp(U.sheenRoughness, 0.0001, 1.0);
  var sheenSpecularDirect = vec3f(0.0);
  var sheenSpecularIndirect = vec3f(0.0);
  ` : ''}

  let geometryPosition = -in.vViewPosition;
  let geometryNormal = normal;
  let geometryViewDir = select(normalize(in.vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  let geometryClearcoatNormal = vec3f(0.0);
  var directLight: IncidentLight;
  for (var i = 0u; i < lights.numPointLights; i++) {
    let pointLight = lights.pointLights[i];
    directLight = getPointLightInfo(pointLight, geometryPosition);
    ${directCall}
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
    ${directCall}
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
${indirectCalls}
  reflectedLight.indirectDiffuse *= ghAO;
  reflectedLight.indirectSpecular *= ghAO;
  reflectedLight.directDiffuse *= 0.55 + 0.45 * ghAO;
  reflectedLight.directSpecular *= ghAO;

  let totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
  let totalSpecular = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
  var outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;
  ${useSheen ? 'outgoingLight = outgoingLight + sheenSpecularDirect + sheenSpecularIndirect;' : ''}
  diffuseColor.a = 1.0;
  var fragColor = vec4f(outgoingLight, diffuseColor.a);
  if (U.fog > 0.5) {
    fragColor = vec4f(applyFog(fragColor.rgb, in.vFogDepth), fragColor.a);
  }
  return fragColor;
}
`;

  surface2VariantCache.set(key, code);
  return code;
}

/**
 * Route a habitat furniture `gh-surface2` patched material (Nj in
 * src/surface/furniture.js) through the WGSL world renderer.
 */
export function portFurnitureSurface(material) {
  if (!material?.isMeshStandardMaterial || !material.ghUniforms) return material;
  const defs = material.defines || {};
  const variant = {
    hasDetail: Object.prototype.hasOwnProperty.call(defs, 'HAB_DETAIL'),
    hasWear: Object.prototype.hasOwnProperty.call(defs, 'HAB_WEAR'),
    hasEmissiveMap: Boolean(material.emissiveMap),
    hasDepth: Boolean(defs.HAB_DEPTH),
    isPhysical: Boolean(material.isMeshPhysicalMaterial),
    useSheen: Boolean(material.isMeshPhysicalMaterial && material.sheen > 0),
    doubleSide: material.side === THREE.DoubleSide,
  };

  const emissive = new THREE.Color();
  const normalScale = new THREE.Vector2();
  const specularColor = new THREE.Color(1, 1, 1);
  const sheenColor = new THREE.Color(0, 0, 0);
  const cubeUVEnvMap = () => (material.envMap?.mapping === THREE.CubeUVReflectionMapping ? material.envMap : null);
  const gh = material.ghUniforms;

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
    useEnvMap: { get value() { return cubeUVEnvMap() ? 1 : 0; } },
    habDepth: { get value() { return Number(material.defines?.HAB_DEPTH) || 0; } },
    ior: { get value() { return material.ior ?? 1.5; } },
    specularIntensity: { get value() { return material.specularIntensity ?? 1; } },
    specularColor: {
      get value() {
        return material.specularColor ? specularColor.copy(material.specularColor) : specularColor.setRGB(1, 1, 1);
      },
    },
    sheenColor: {
      get value() {
        return material.sheenColor ? sheenColor.copy(material.sheenColor).multiplyScalar(material.sheen || 0) : sheenColor.setRGB(0, 0, 0);
      },
    },
    sheenRoughness: { get value() { return material.sheenRoughness ?? 1; } },
    ghP: gh.ghP || ZERO_V4,
    ghT: gh.ghT || ZERO_V4,
    ghL: gh.ghL || ZERO_V4,
    ghX: gh.ghX || ZERO_V4,
    ghD: gh.ghD || ZERO_V4,
    ghD2: gh.ghD2 || ZERO_V4,
    ghJ: gh.ghJ || ZERO_V4,
    ghJc: gh.ghJc || ZERO_V4,
    ghC: gh.ghC || ZERO_V4,
    ghW0: gh.ghW0 || ZERO_V4,
    ghW1: gh.ghW1 || ZERO_V4,
    ghW2: gh.ghW2 || ZERO_V4,
    ghFl: gh.ghFl || ZERO_V4,
    ghWc: gh.ghWc || ZERO_V3,
    map: { get value() { return material.map; } },
    roughnessMap: { get value() { return material.roughnessMap; } },
    normalMap: { get value() { return material.normalMap; } },
    ghMacro: gh.ghMacro || { value: null },
    ghDetail: gh.ghDetail || { value: null },
    envMap: { get value() { return cubeUVEnvMap(); } },
    ...(variant.hasEmissiveMap ? { emissiveMap: { get value() { return material.emissiveMap; } } } : {}),
    ...envMapCubeUVUniforms(material, cubeUVEnvMap),
  };

  const textures = [
    { binding: 1, uniform: 'map', kind: '2d', sampler: { binding: 2 } },
    { binding: 3, uniform: 'roughnessMap', kind: '2d', sampler: { binding: 4 } },
    { binding: 5, uniform: 'normalMap', kind: '2d', sampler: { binding: 6 } },
    { binding: 7, uniform: 'ghMacro', kind: '2d', sampler: { binding: 8 } },
    { binding: 9, uniform: 'ghDetail', kind: '2d', sampler: { binding: 10 } },
    { binding: 11, uniform: 'envMap', kind: '2d', sampler: { binding: 12 } },
    ...(variant.hasEmissiveMap ? [{ binding: 13, uniform: 'emissiveMap', kind: '2d', sampler: { binding: 14 } }] : []),
  ];

  return attachWgslWorld(material, {
    code: buildFurnitureSurfaceWGSL(variant),
    layout: SURFACE2_LAYOUT,
    uniforms,
    attributes: [['position', 'vec3f'], ['normal', 'vec3f'], ['uv', 'vec2f']],
    textures,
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
      for (const k of GH_UNIFORM_KEYS) {
        if (shader.uniforms[k]) uniforms[k] = shader.uniforms[k];
      }
    },
  }, portFurnitureSurface);
}

/* ----------------------------------------------------------- gh-foliage */

const SIMPLE_PBR_LAYOUT = [
  ['diffuse', 'vec3f'],
  ['opacity', 'f32'],
  ['emissive', 'vec3f'],
  ['roughness', 'f32'],
  ['metalness', 'f32'],
  ['fog', 'f32'],
  ['useEnvMap', 'f32'],
  ['doubleSide', 'f32'],
  ...ENVMAP_CUBE_UV_LAYOUT,
];

export const furnitureFoliageWGSL = THREE_LIGHTING_WGSL + /* wgsl */`
${struct('FurnitureFoliageUniforms', SIMPLE_PBR_LAYOUT)}
@group(2) @binding(0) var<uniform> U: FurnitureFoliageUniforms;
@group(2) @binding(1) var envMap: texture_2d<f32>;
@group(2) @binding(2) var envMapSampler: sampler;

${ENVMAP_CUBE_UV_WGSL}

fn RE_Direct_Leaf(directLight: IncidentLight, geometryPosition: vec3f, geometryNormal: vec3f, geometryViewDir: vec3f,
    geometryClearcoatNormal: vec3f, material: PhysicalMaterial, reflectedLight: ptr<function, ReflectedLight>) {
  RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  let back = saturate(dot(-geometryNormal, directLight.direction));
  (*reflectedLight).directDiffuse += back * directLight.color * material.diffuseColor * vec3f(0.95, 1.0, 0.3) * (0.62 * RECIPROCAL_PI);
}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
) -> VOut {
  var out: VOut;
  let objectNormal = vec3f(normal);
  var transformedNormal = objectNormal;
  transformedNormal = object.normalMatrix * transformedNormal;
  out.vNormal = normalize(transformedNormal);
  let transformed = vec3f(position);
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

  let roughnessFactor = U.roughness;
  let metalnessFactor = U.metalness;
  let faceDirection = select(-1.0, 1.0, frontFacing);
  var normal = normalize(in.vNormal);
  if (U.doubleSide > 0.5) {
    normal *= faceDirection;
  }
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
    RE_Direct_Leaf(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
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
    RE_Direct_Leaf(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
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
  let outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;
  diffuseColor.a = 1.0;
  var fragColor = vec4f(outgoingLight, diffuseColor.a);
  if (U.fog > 0.5) {
    fragColor = vec4f(applyFog(fragColor.rgb, in.vFogDepth), fragColor.a);
  }
  return fragColor;
}
`;

/* ----------------------------------------------------------- gh-crystal */

export const furnitureCrystalWGSL = THREE_LIGHTING_WGSL + /* wgsl */`
${struct('FurnitureCrystalUniforms', SIMPLE_PBR_LAYOUT)}
@group(2) @binding(0) var<uniform> U: FurnitureCrystalUniforms;
@group(2) @binding(1) var envMap: texture_2d<f32>;
@group(2) @binding(2) var envMapSampler: sampler;

${ENVMAP_CUBE_UV_WGSL}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
) -> VOut {
  var out: VOut;
  let objectNormal = vec3f(normal);
  var transformedNormal = objectNormal;
  transformedNormal = object.normalMatrix * transformedNormal;
  out.vNormal = normalize(transformedNormal);
  let transformed = vec3f(position);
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

  let roughnessFactor = U.roughness;
  let metalnessFactor = U.metalness;
  let faceDirection = select(-1.0, 1.0, frontFacing);
  var normal = normalize(in.vNormal);
  if (U.doubleSide > 0.5) {
    normal *= faceDirection;
  }
  let nonPerturbedNormal = normal;
  {
    let ghT = inverseTransformDirection(refract(-normalize(in.vViewPosition), normal, 0.64), frame.viewMatrix);
    let ghK = vec3f(
      dot(ghT, vec3f(31.0, 17.0, 23.0)),
      dot(ghT, vec3f(-13.0, 37.0, 19.0)),
      dot(ghT, vec3f(21.0, -11.0, 41.0))
    );
    var ghF = vec3f(0.0);
    for (var i: i32 = 0; i < 3; i++) {
      let sc = 0.99 + 0.01 * f32(i);
      let gq = sin(ghK.x * sc) * sin(ghK.y * sc + 1.7) * sin(ghK.z * sc + 0.6);
      ghF[i] = 0.12 + 0.55 * smoothstep(-0.2, 0.4, gq) + 7.0 * pow3(max(gq, 0.0));
    }
    totalEmissiveRadiance *= ghF;
  }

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
  let clearcoatRadiance = vec3f(0.0);
  if (U.useEnvMap > 0.5) {
    iblIrradiance += getIBLIrradiance(geometryNormal);
    radiance += getIBLRadiance(geometryViewDir, geometryNormal, material.roughness);
  }
  RE_IndirectDiffuse(irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  RE_IndirectSpecular(radiance, iblIrradiance, clearcoatRadiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  let totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
  let totalSpecular = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
  let outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;
  diffuseColor.a = 1.0;
  var fragColor = vec4f(outgoingLight, diffuseColor.a);
  if (U.fog > 0.5) {
    fragColor = vec4f(applyFog(fragColor.rgb, in.vFogDepth), fragColor.a);
  }
  return fragColor;
}
`;

function portSimplePatchedPbr(material, code, portFn) {
  if (!material?.isMeshStandardMaterial) return material;
  const emissive = new THREE.Color();
  const cubeUVEnvMap = () => (material.envMap?.mapping === THREE.CubeUVReflectionMapping ? material.envMap : null);
  const uniforms = {
    diffuse: { get value() { return material.color; } },
    opacity: { get value() { return material.opacity; } },
    emissive: { get value() { return emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity); } },
    roughness: { get value() { return material.roughness; } },
    metalness: { get value() { return material.metalness; } },
    fog: { get value() { return material.fog ? 1 : 0; } },
    useEnvMap: { get value() { return cubeUVEnvMap() ? 1 : 0; } },
    doubleSide: { get value() { return material.side === THREE.DoubleSide ? 1 : 0; } },
    envMap: { get value() { return cubeUVEnvMap(); } },
    ...envMapCubeUVUniforms(material, cubeUVEnvMap),
  };
  return attachWgslWorld(material, {
    code,
    layout: SIMPLE_PBR_LAYOUT,
    uniforms,
    attributes: [['position', 'vec3f'], ['normal', 'vec3f']],
    textures: [{ binding: 1, uniform: 'envMap', kind: '2d', sampler: { binding: 2 } }],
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
      mat.userData.shader = runOnBeforeCompile(mat, renderer);
    },
  }, portFn);
}

/** Route `p.foliage` (`gh-foliage`) in src/surface/furniture.js through WGSL. */
export function portFurnitureFoliage(material) {
  return portSimplePatchedPbr(material, furnitureFoliageWGSL, portFurnitureFoliage);
}

/** Route `D9` (`gh-crystal`) in src/surface/furniture.js through WGSL. */
export function portFurnitureCrystal(material) {
  return portSimplePatchedPbr(material, furnitureCrystalWGSL, portFurnitureCrystal);
}
