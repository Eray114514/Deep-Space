// Line-for-line WGSL translation of the shared procedural surface material
// patch (applySurfaceMaterialPatch in src/surface/materials.js, cache key
// `sl2|*`): three r188's MeshStandardMaterial with PMREM environment map
// (prefiltered cubemap), ORM packed AO/roughness/metalness, normal mapping
// (tangent-space or triplanar), macro variation, grime, rain wetness/beads,
// four tint modes (SL_TINT 0..3), distance-preserving wire alpha-cutout
// (SL_ACUT), vertex colors, double-sided normals, and transparent glass.
//
// Source: WebGL programs compiled at the MW-0019 mining outpost and saved to
// test-results/webgpu-world/programs/sl2-*.active.* (variants sl2|0f, sl2|1f,
// sl2|2f, sl2|3a, sl2|3, sl2|1tf, sl2|3t).
// Reuses THREE_LIGHTING_WGSL (../three-chunks-wgsl.js) and the PMREM chunks of
// ./three-extra-chunks-wgsl.js. Logarithmic depth lines are dropped (reversed
// depth, see ../wgsl-mesh.js).
//
// Translation notes:
// - Original GLSL writes `smoothstep(0.5, 0.0, vSlPos.y)` with edge0 > edge1
//   (undefined in GLSL ES 3.00 and invalid in WGSL); translated as
//   `1.0 - smoothstep(0.0, 0.5, in.vSlPos.y)`, matching ANGLE/D3D11.
// - WebGPU framebuffer Y runs top-down while WebGL runs bottom-up, so
//   `getTangentFrame` negates `dpdy(eye_pos)` and `dpdy(uv)` to match GLSL
//   `dFdy` handedness.
// - WGSL requires derivatives and implicit-LOD `textureSample` to run in
//   uniform control flow, so `if (diffuseColor.a < U.alphaTest) { discard; }`
//   is deferred until after `normalMap` sampling, `getTangentFrame`, and
//   `geometryRoughness` derivatives (mathematically identical for surviving
//   fragments).
// - `slH` uses `fma(p_in, vec3f(0.3183099), vec3f(0.71, 0.113, 0.419))` to match
//   ANGLE/D3D11's fused `mad` contraction; unfused mul+add differs by 1 ULP
//   (~7.6e-6 at |p| ~ 200), which the 17^4 polynomial hash amplifies to ~0.9.
// - Skin and morph variants use the shared world deformation chunks.
import { worldMaterialPort } from '../../registry.js';
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';
import { PMREM_LAYOUT, PMREM_WGSL, pmremUniforms } from './three-extra-chunks-wgsl.js';
import { WOOD_CHART_LAYOUT, WOOD_LIGHT_WGSL, WOOD_SUN_WGSL, woodChartBindings, woodChartTextures, woodChartWGSL, woodCharts } from '../../../vegetation/understorey-light.js';

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const SURFACE_LAYOUT = [
  ['diffuse', 'vec3f'],
  ['opacity', 'f32'],
  ['emissive', 'vec3f'],
  ['roughness', 'f32'],
  ['metalness', 'f32'],
  ['aoMapIntensity', 'f32'],
  ['normalScale', 'vec2f'],
  ['alphaTest', 'f32'],
  ['fog', 'f32'],
  ['useEnvMap', 'f32'],
  ['mapTransform', 'mat3x3f'],
  ['normalMapTransform', 'mat3x3f'],
  ['uSlWet', 'f32'],
  ['uSlWetP', 'vec4f'],
  ['uSlMacro', 'vec4f'],
  ['uSlUv', 'vec3f'],
  ['uSlX', 'vec2f'],
  ...PMREM_LAYOUT,
  // Under trees a machine or a crate has the light of the ground it stands on
  // (understorey-light.js), not that of the open sky.
  ...WOOD_CHART_LAYOUT,
  ['uWoodUp', 'vec3f'],
];

const variantCodeCache = new Map();

function variantKey(v) {
  return `${v.tint}|${v.triplanar ? 1 : 0}|${v.fx ? 1 : 0}|${v.acut ? 1 : 0}|${v.alphaTest ? 1 : 0}|${v.vertexColors ? 1 : 0}|${v.doubleSide ? 1 : 0}|${v.transparent ? 1 : 0}`;
}

export function buildSurfaceMaterialWGSL(variant) {
  const key = variantKey(variant);
  const cached = variantCodeCache.get(key);
  if (cached) return cached;

  const { tint, triplanar, fx, acut, alphaTest, vertexColors, doubleSide, transparent } = variant;
  const dualShadow = doubleSide && transparent;

  let loc = 7;
  const extraVOut = [];
  if (triplanar) {
    extraVOut.push(`  @location(${loc++}) vSlONrm: vec3f,`);
    extraVOut.push(`  @location(${loc++}) vSlAx: vec3f,`);
    extraVOut.push(`  @location(${loc++}) vSlAy: vec3f,`);
  }
  if (vertexColors) {
    extraVOut.push(`  @location(${loc++}) vColor: vec4f,`);
  }
  if (dualShadow) {
    extraVOut.push(`  @location(${loc++}) vDirectionalShadowCoord0Back: vec4f,`);
  }
  extraVOut.push(`  @location(${loc++}) vRoof: f32,`);

  const slHelpers = /* wgsl */`
fn slH(p_in: vec3f) -> f32 {
  var p = fract(fma(p_in, vec3f(0.3183099), vec3f(0.71, 0.113, 0.419)));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

fn slN3(x: vec3f) -> f32 {
  let i = floor(x);
  var f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(slH(i), slH(i + vec3f(1.0, 0.0, 0.0)), f.x),
      mix(slH(i + vec3f(0.0, 1.0, 0.0)), slH(i + vec3f(1.0, 1.0, 0.0)), f.x),
      f.y
    ),
    mix(
      mix(slH(i + vec3f(0.0, 0.0, 1.0)), slH(i + vec3f(1.0, 0.0, 1.0)), f.x),
      mix(slH(i + vec3f(0.0, 1.0, 1.0)), slH(i + vec3f(1.0, 1.0, 1.0)), f.x),
      f.y
    ),
    f.z
  );
}
`;

  const triHelper = triplanar ? /* wgsl */`
fn slTri(tex: texture_2d<f32>, samp: sampler, slUx: vec2f, slUy: vec2f, slUz: vec2f, slTw: vec3f) -> vec4f {
  return textureSample(tex, samp, slUx) * slTw.x + textureSample(tex, samp, slUy) * slTw.y + textureSample(tex, samp, slUz) * slTw.z;
}
` : /* wgsl */`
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

  const vsInputs = [
    '  @location(0) position: vec3f,',
    '  @location(1) normal: vec3f,',
    '  @location(2) uv: vec2f,',
    ...(vertexColors ? ['  @location(3) color: vec3f,'] : []),
  ].join('\n');

  const vsSlBlock = triplanar ? /* wgsl */`
  out.vSlPos = position;
  out.vSlONrm = normal;
  var slAx = vec3f(1.0, 0.0, 0.0);
  var slAy = vec3f(0.0, 1.0, 0.0);
  /* world_skin_vertex */
  let mvMat3 = mat3x3f(
    object.modelViewMatrix[0].xyz,
    object.modelViewMatrix[1].xyz,
    object.modelViewMatrix[2].xyz
  );
  out.vSlAx = normalize(mvMat3 * slAx);
  out.vSlAy = normalize(mvMat3 * slAy);
` : /* wgsl */`
  let slWP = vec4f(transformed, 1.0);
  out.vSlPos = (object.modelMatrix * slWP).xyz;
`;

  const vsShadowBlock = dualShadow ? /* wgsl */`
  if (lights.numDirectionalShadows > 0u) {
    let bias = lights.directionalLightShadows[0].shadowNormalBias;
    let shadowWorldPosition = worldPosition + vec4f(shadowWorldNormal * bias, 0.0);
    let shadowWorldPositionBack = worldPosition + vec4f(-shadowWorldNormal * bias, 0.0);
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0] * shadowWorldPosition;
    out.vDirectionalShadowCoord0Back = lights.directionalShadowMatrix[0] * shadowWorldPositionBack;
  }
` : /* wgsl */`
  if (lights.numDirectionalShadows > 0u) {
    let shadowWorldPosition = worldPosition + vec4f(shadowWorldNormal * lights.directionalLightShadows[0].shadowNormalBias, 0.0);
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0] * shadowWorldPosition;
  }
`;

  const fsSampleBlock = triplanar ? /* wgsl */`
  let slOn = normalize(in.vSlONrm);
  let slW3 = pow(abs(slOn), vec3f(6.0));
  let slTw = slW3 / (slW3.x + slW3.y + slW3.z);
  let slQ = in.vSlPos * U.uSlUv.z;
  let slUx = slQ.zy;
  let slUy = slQ.xz;
  let slUz = slQ.xy;
  var sampledDiffuseColor = slTri(mapTex, mapSampler, slUx, slUy, slUz, slTw);
  let slORM = slTri(ormMap, ormMapSampler, slUx, slUy, slUz, slTw);
` : /* wgsl */`
  let slUv = in.vMapUv * U.uSlUv.xy;
  var sampledDiffuseColor = textureSample(mapTex, mapSampler, slUv);
  let slORM = textureSample(ormMap, ormMapSampler, slUv);
`;

  const fsFxBlock = fx ? /* wgsl */`
  {
    var slVN = normalize(in.vNormal);
    ${doubleSide ? 'slVN *= select(-1.0, 1.0, frontFacing);' : ''}
    let slWN = inverseTransformDirection(slVN, frame.viewMatrix);
    let slMp = in.vSlPos * U.uSlMacro.z;
    slMac = slN3(slMp);
    slMac2 = slN3(slMp * 3.7 + 11.3);
    let slM = slMac * 0.65 + slMac2 * 0.35 - 0.5;
    sampledDiffuseColor = vec4f(sampledDiffuseColor.rgb * (1.0 + U.uSlMacro.x * slM * 2.0), sampledDiffuseColor.a);
    let slGr = smoothstep(0.5, 0.85, slMac * 0.6 + slMac2 * 0.4 + (1.0 - slORM.r) * 0.3) * U.uSlMacro.w;
    sampledDiffuseColor = vec4f(sampledDiffuseColor.rgb * (1.0 - slGr * 0.35), sampledDiffuseColor.a);
    ${tint === 1 ? 'sampledDiffuseColor.a *= 1.0 - slGr * 0.2;' : ''}
    slUp = smoothstep(0.15, 0.85, slWN.y);
    let slExpo = smoothstep(-0.4, -0.05, slWN.y);
    var slStreak: f32 = 0.0;
    ${!triplanar ? `
    let slSc = in.vSlPos.x + in.vSlPos.z;
    slStreak = slN3(vec3f(slSc * 9.0, in.vSlPos.y * 0.55, slSc * 0.7 + 3.0)) * slN3(vec3f(slSc * 29.0, in.vSlPos.y * 1.1, 7.0));
    slStreak = smoothstep(0.12, 0.42, slStreak) * smoothstep(0.3, 0.7, slN3(vec3f(slSc * 1.1, in.vSlPos.y * 0.25, 1.7)));
    ` : ''}
    let slW = U.uSlWet * U.uSlX.x * slExpo;
    slWetK = slW * mix(U.uSlWetP.z * (0.55 + 0.9 * slStreak), 0.75 + 0.5 * slMac, slUp);
    ${!triplanar ? `
    {
      let slLow = (1.0 - smoothstep(0.0, 0.5, in.vSlPos.y)) * (1.0 - slUp) * slExpo;
      slWetK += slW * slLow * 0.6;
      let slLg = 1.0 - slLow * min(U.uSlMacro.w, 0.5) * 0.45;
      sampledDiffuseColor = vec4f(sampledDiffuseColor.rgb * slLg, sampledDiffuseColor.a);
      ${tint === 1 ? 'sampledDiffuseColor.a *= slLg;' : ''}
    }
    ` : ''}
    slWetK = clamp(slWetK, 0.0, 1.0);
    let slBf = clamp(1.0 - length(fwidth(in.vSlPos)) * 120.0, 0.0, 1.0);
    if (U.uSlWetP.w > 0.0 && slBf > 0.0) {
      let slB = slN3(in.vSlPos * 170.0) * 0.6 + slN3(in.vSlPos * 410.0 + 5.0) * 0.4;
      slBead = smoothstep(0.6, 0.68, slB) * U.uSlWetP.w * slW * slBf * (0.4 + 0.6 * slUp + 0.5 * slStreak);
    }
  }
` : '';

  let fsTintBlock;
  if (tint === 1) {
    fsTintBlock = '  diffuseColor = vec4f(sampledDiffuseColor.rgb + U.diffuse * sampledDiffuseColor.a, diffuseColor.a);';
  } else if (tint === 2) {
    fsTintBlock = /* wgsl */`  {
    let slL = clamp(dot(sampledDiffuseColor.rgb, vec3f(0.3333)) / 0.19, 0.55, 1.35);
    diffuseColor = vec4f(mix(sampledDiffuseColor.rgb, U.diffuse * slL, sampledDiffuseColor.a * 0.96), diffuseColor.a);
  }`;
  } else if (tint === 3) {
    fsTintBlock = '  diffuseColor *= sampledDiffuseColor;';
  } else {
    fsTintBlock = '  diffuseColor = vec4f(diffuseColor.rgb * sampledDiffuseColor.rgb, diffuseColor.a);';
  }

  const fsWetTintBlock = fx ? /* wgsl */`
  {
    let slLum = dot(diffuseColor.rgb, vec3f(0.299, 0.587, 0.114));
    diffuseColor = vec4f(mix(vec3f(slLum), diffuseColor.rgb, 1.0 + 0.25 * slWetK * U.uSlWetP.x * 2.0), diffuseColor.a);
    diffuseColor = vec4f(diffuseColor.rgb * (1.0 - U.uSlWetP.x * slWetK), diffuseColor.a);
  }
` : '';

  const fsAcutBlock = acut ? /* wgsl */`
  {
    let slFw = fwidth(slUv) * 512.0;
    let slLod = log2(max(max(slFw.x, slFw.y), 1e-4));
    let slThC = 0.5 * exp2(-clamp(slLod - 1.0, 0.0, 4.0));
    let slIgn = fract(52.9829189 * fract(dot(fragCoordGL(in.position), vec2f(0.06711056, 0.00583715))));
    let slTh = mix(slThC, 0.05 + slIgn * 0.80, smoothstep(3.5, 5.5, slLod));
    diffuseColor.a = select(0.0, 1.0, sampledDiffuseColor.a > slTh);
    diffuseColor = vec4f(diffuseColor.rgb * mix(1.0, 0.45, smoothstep(1.5, 4.5, slLod)), diffuseColor.a);
  }
` : '';

  const fsRoughnessBlock = /* wgsl */`
  var roughnessFactor = U.roughness * slORM.g;
  ${fx ? `
  roughnessFactor += U.uSlMacro.y * ((slMac2 - 0.5) * 1.4 + (slMac - 0.5) * 0.8);
  roughnessFactor = mix(roughnessFactor, roughnessFactor * U.uSlWetP.y, slWetK);
  roughnessFactor = mix(roughnessFactor, 0.05, slBead);
  ` : ''}
  ${!triplanar ? `
  let slMapN = textureSample(normalMapTex, normalMapSampler, slUv).xyz * 2.0 - 1.0;
  {
    let slNl = length(slMapN);
    roughnessFactor = sqrt(roughnessFactor * roughnessFactor + clamp(1.0 - slNl, 0.0, 1.0) * 0.6);
  }
  ` : ''}
  roughnessFactor = clamp(roughnessFactor, 0.045, 1.0);
`;

  const fsNormalBlock = triplanar ? /* wgsl */`
  let faceDirection = select(-1.0, 1.0, frontFacing);
  var normal = normalize(in.vNormal);
  ${doubleSide ? 'normal *= faceDirection;' : ''}
  let nonPerturbedNormal = normal;
  {
    var slTx = textureSample(normalMapTex, normalMapSampler, slUx).xyz * 2.0 - 1.0;
    var slTy = textureSample(normalMapTex, normalMapSampler, slUy).xyz * 2.0 - 1.0;
    var slTz = textureSample(normalMapTex, normalMapSampler, slUz).xyz * 2.0 - 1.0;
    slTx = vec3f(slTx.xy * U.normalScale, slTx.z);
    slTy = vec3f(slTy.xy * U.normalScale, slTy.z);
    slTz = vec3f(slTz.xy * U.normalScale, slTz.z);
    slTx = vec3f(slTx.xy + slOn.zy, abs(slTx.z) * slOn.x);
    slTy = vec3f(slTy.xy + slOn.xz, abs(slTy.z) * slOn.y);
    slTz = vec3f(slTz.xy + slOn.xy, abs(slTz.z) * slOn.z);
    let slNo = normalize(slTx.zyx * slTw.x + slTy.xzy * slTw.y + slTz.xyz * slTw.z);
    let slA = normalize(in.vSlAx);
    let slB = normalize(in.vSlAy);
    let slC = cross(slA, slB);
    normal = normalize(slA * slNo.x + slB * slNo.y + slC * slNo.z);
    ${doubleSide ? 'normal *= faceDirection;' : ''}
  }
` : /* wgsl */`
  let faceDirection = select(-1.0, 1.0, frontFacing);
  var normal = normalize(in.vNormal);
  ${doubleSide ? 'normal *= faceDirection;' : ''}
  var tbn = getTangentFrame(-in.vViewPosition, normal, in.vNormalMapUv);
  ${doubleSide ? 'tbn[0] *= faceDirection; tbn[1] *= faceDirection;' : ''}
  let nonPerturbedNormal = normal;
  {
    var mapN = slMapN;
    mapN = vec3f(mapN.xy * (U.normalScale * (1.0 - 0.45 * slWetK * slUp)), mapN.z);
    normal = normalize(tbn * mapN);
  }
`;

  const fsShadowEntry = alphaTest ? /* wgsl */`
@fragment fn fs_shadow(in: VOut) {
  let alpha = U.opacity * textureSample(mapTex, mapSampler, in.vMapUv).a;
  if (alpha < U.alphaTest) {
    discard;
  }
}
` : '';

  const code = THREE_LIGHTING_WGSL + /* wgsl */`
${struct('SurfaceMaterialUniforms', SURFACE_LAYOUT)}
@group(2) @binding(0) var<uniform> U: SurfaceMaterialUniforms;
@group(2) @binding(1) var mapTex: texture_2d<f32>;
@group(2) @binding(2) var mapSampler: sampler;
@group(2) @binding(3) var ormMap: texture_2d<f32>;
@group(2) @binding(4) var ormMapSampler: sampler;
@group(2) @binding(5) var normalMapTex: texture_2d<f32>;
@group(2) @binding(6) var normalMapSampler: sampler;
@group(2) @binding(7) var envMap: texture_cube<f32>;
@group(2) @binding(8) var envMapSampler: sampler;
${woodChartBindings(2, 9)}${WOOD_LIGHT_WGSL}${WOOD_SUN_WGSL}${woodChartWGSL('U')}

${PMREM_WGSL}
${slHelpers}
${triHelper}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vMapUv: vec2f,
  @location(5) vNormalMapUv: vec2f,
  @location(6) vSlPos: vec3f,
${extraVOut.join('\n')}
}

@vertex fn vs(
${vsInputs}
) -> VOut {
  var out: VOut;
  out.vMapUv = (U.mapTransform * vec3f(uv, 1.0)).xy;
  out.vNormalMapUv = (U.normalMapTransform * vec3f(uv, 1.0)).xy;
  ${vertexColors ? 'out.vColor = vec4f(color, 1.0);' : ''}
  var objectNormal = vec3f(normal);
  var transformed = vec3f(position);
  /* world_deform_vertex */
  var transformedNormal = objectNormal;
  transformedNormal = object.normalMatrix * transformedNormal;
  out.vNormal = normalize(transformedNormal);
  var mvPosition = vec4f(transformed, 1.0);
  mvPosition = object.modelViewMatrix * mvPosition;
  out.position = frame.projectionMatrix * mvPosition;
${vsSlBlock}
  out.vViewPosition = -mvPosition.xyz;
  var worldPosition = vec4f(transformed, 1.0);
  worldPosition = object.modelMatrix * worldPosition;
  let shadowWorldNormal = transformNormalByInverseViewMatrix(transformedNormal, frame.viewMatrix);
${vsShadowBlock}
  out.vRoof = woodRoofAt(worldPosition.xyz - frame.cameraPosition, U.uWoodStand.w);
  out.vFogDepth = -mvPosition.z;
  return out;
}

@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  var diffuseColor = vec4f(U.diffuse, U.opacity);
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  let totalEmissiveRadiance = U.emissive;
  var slWetK: f32 = 0.0;
  var slUp: f32 = 0.0;
  var slMac: f32 = 0.5;
  var slMac2: f32 = 0.5;
  var slBead: f32 = 0.0;
${fsSampleBlock}
${fsFxBlock}
${fsTintBlock}
${fsWetTintBlock}
${fsAcutBlock}
  ${vertexColors ? 'diffuseColor *= in.vColor;' : ''}
  ${alphaTest ? 'let alphaDiscard = diffuseColor.a < U.alphaTest;' : ''}
${fsRoughnessBlock}
  let metalnessFactor = U.metalness * slORM.b;
${fsNormalBlock}
  var material: PhysicalMaterial;
  material.diffuseColor = diffuseColor.rgb;
  material.diffuseContribution = diffuseColor.rgb * (1.0 - metalnessFactor);
  material.metalness = metalnessFactor;
  let dxy = max(abs(dpdx(nonPerturbedNormal)), abs(dpdy(nonPerturbedNormal)));
  let geometryRoughness = max(max(dxy.x, dxy.y), dxy.z);
  ${alphaTest ? 'if (alphaDiscard) { discard; }' : ''}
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
  let woodUp = (frame.viewMatrix * vec4f(U.uWoodUp, 0.0)).xyz;
  let wood = woodLight(in.vRoof, leafGlowToward(dot(normal, woodUp), dot(woodUp, lights.directionalLights[0].direction), dot(normal, lights.directionalLights[0].direction)));
  var directLight: IncidentLight;
  for (var i = 0u; i < lights.numPointLights; i++) {
    let pointLight = lights.pointLights[i];
    directLight = getPointLightInfo(pointLight, geometryPosition);
    RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  ${dualShadow ? 'let shadowCoord0 = select(in.vDirectionalShadowCoord0Back, in.vDirectionalShadowCoord0, frontFacing);' : 'let shadowCoord0 = in.vDirectionalShadowCoord0;'}
  for (var i = 0u; i < lights.numDirectionalLights; i++) {
    let directionalLight = lights.directionalLights[i];
    directLight = getDirectionalLightInfo(directionalLight);
    if (i < lights.numDirectionalShadows) {
      let directionalLightShadow = lights.directionalLightShadows[0];
      directLight.color *= select(1.0, getShadow(directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity,
        directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, shadowCoord0, fragCoordGL(in.position)),
        directLight.visible && object.receiveShadow > 0.5) * woodSun(in.vRoof, flecksRun(in.vFogDepth));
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
  irradiance *= wood.sky;
  iblIrradiance *= wood.sky;
  radiance *= wood.sky;
  if (in.vRoof > 0.01 && lights.numDirectionalLights > 0u) {
    irradiance += lights.directionalLights[0].color * sunOnRoof(shadowCoord0) * wood.leaves;
  }
  RE_Indirect(irradiance, iblIrradiance, radiance, geometryPosition, geometryNormal, geometryViewDir, geometryNormal, material, 1.0, &reflectedLight);
  let ambientOcclusion = (slORM.r - 1.0) * U.aoMapIntensity + 1.0;
  reflectedLight.indirectDiffuse *= ambientOcclusion;
  let dotNV = saturate(dot(geometryNormal, geometryViewDir));
  let mirrorShade = computeSpecularOcclusion(dotNV, ambientOcclusion, material.roughness);
  reflectedLight.indirectSpecular *= mirrorShade;
  // @lighting exportMade(false);
  // @lighting lightingEnvironment = packRadiance(unpackRadiance(lightingEnvironment) * mirrorShade);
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
${fsShadowEntry}`;

  variantCodeCache.set(key, code);
  return code;
}

const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };

const ZERO_F = { value: 0 };
const ZERO_V2 = { value: new THREE.Vector2() };
const ZERO_V3 = { value: new THREE.Vector3(1, 1, 1) };
const ZERO_V4 = { value: new THREE.Vector4() };

/**
 * Route a shared procedural surface material (src/surface/materials.js,
 * applySurfaceMaterialPatch) through the WGSL world renderer. Selects a
 * compiled WGSL variant matching the material's defines and state, and shares
 * the live `material.userData.sl` uniform objects (including global wetness).
 */
export const portSurfaceMaterial = worldMaterialPort(function (material) {
  if (!material?.isMeshStandardMaterial || !material.userData?.sl) return material;
  const defs = material.defines || {};
  const variant = {
    tint: Number(defs.SL_TINT) || 0,
    triplanar: Object.prototype.hasOwnProperty.call(defs, 'SL_TRIPLANAR'),
    fx: Object.prototype.hasOwnProperty.call(defs, 'SL_FX'),
    acut: Object.prototype.hasOwnProperty.call(defs, 'SL_ACUT'),
    alphaTest: material.alphaTest > 0,
    vertexColors: Boolean(material.vertexColors),
    doubleSide: material.side === THREE.DoubleSide,
    transparent: Boolean(material.transparent),
  };

  const emissive = new THREE.Color();
  const normalScale = new THREE.Vector2();
  const identityMat3 = new THREE.Matrix3();
  const pmrem = () => (material.envMap?.isPMREMTexture ? material.envMap : null);
  const sl = material.userData.sl;

  const uniforms = {
    diffuse: { get value() { return material.color; } },
    opacity: { get value() { return material.opacity; } },
    emissive: { get value() { return emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity); } },
    roughness: { get value() { return material.roughness; } },
    metalness: { get value() { return material.metalness; } },
    aoMapIntensity: { get value() { return material.aoMapIntensity; } },
    normalScale: {
      get value() {
        normalScale.copy(material.normalScale);
        if (material.side === THREE.BackSide) normalScale.negate();
        return normalScale;
      },
    },
    alphaTest: { get value() { return material.alphaTest; } },
    fog: { get value() { return material.fog ? 1 : 0; } },
    useEnvMap: { get value() { return pmrem() ? 1 : 0; } },
    mapTransform: {
      get value() {
        const m = material.map;
        if (!m) return identityMat3;
        if (m.matrixAutoUpdate) m.updateMatrix();
        return m.matrix;
      },
    },
    normalMapTransform: {
      get value() {
        const m = material.normalMap;
        if (!m) return identityMat3;
        if (m.matrixAutoUpdate) m.updateMatrix();
        return m.matrix;
      },
    },
    uSlWet: sl.uSlWet || ZERO_F,
    uSlWetP: sl.uSlWetP || ZERO_V4,
    uSlMacro: sl.uSlMacro || ZERO_V4,
    uSlUv: sl.uSlUv || ZERO_V3,
    uSlX: sl.uSlX || ZERO_V2,
    map: { get value() { return material.map; } },
    roughnessMap: { get value() { return material.roughnessMap; } },
    normalMap: { get value() { return material.normalMap; } },
    envMap: { get value() { return pmrem(); } },
    ...pmremUniforms(material, pmrem),
    ...woodCharts.world,
    // what is held in the hand has lights of its own, dimmed under trees already (weapon-lighting.js)
    uWoodStand: { get value() { return material.userData.sharedPbrEnvironment ? ZERO_V4.value : woodCharts.world.uWoodStand.value; } },
  };

  const attributes = [
    ['position', 'vec3f'],
    ['normal', 'vec3f'],
    ['uv', 'vec2f'],
    ...(variant.vertexColors ? [['color', 'vec3f']] : []),
  ];

  material.userData.wgslWorld = {
    code: buildSurfaceMaterialWGSL(variant),
    deformation: true,
    skinVertex: `slAx = (skinMatrix * vec4f(slAx, 0.0)).xyz;
      slAy = (skinMatrix * vec4f(slAy, 0.0)).xyz;`,
    layout: SURFACE_LAYOUT,
    uniforms,
    attributes,
    textures: [
      { binding: 1, uniform: 'map', kind: '2d', sampler: { binding: 2 } },
      { binding: 3, uniform: 'roughnessMap', kind: '2d', sampler: { binding: 4 } },
      { binding: 5, uniform: 'normalMap', kind: '2d', sampler: { binding: 6 } },
      { binding: 7, uniform: 'envMap', kind: 'cube', sampler: { binding: 8 } },
      ...woodChartTextures(9),
    ],
    phase: variant.transparent ? 'transparent' : 'opaque',
    ...(variant.alphaTest ? { shadowEntry: 'fs_shadow' } : {}),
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
      for (const k of ['uSlWet', 'uSlWetP', 'uSlMacro', 'uSlUv', 'uSlX']) {
        if (shader.uniforms[k]) uniforms[k] = shader.uniforms[k];
      }
    },
  };
  return material;
}, { userData: ['sl'] });
