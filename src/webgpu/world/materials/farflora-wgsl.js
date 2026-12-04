// Line-for-line WGSL translation of the distant tree-field materials in
// src/farflora.js (FarFlora: applyTreeField on MeshLambertMaterial and its
// depthOnly customDepthMaterial across all 4 LOD tiers: horizon, far, mid,
// near; cache keys `tree-field-v5-physical-<tier>` and `...-depth`).
// Source: the 7 programs WebGL compiles at the ground view, preprocessed
// (test-results/webgpu-world/programs/tree-field-v5-physical-ground-{15..18,215..217}.active.*).
// Reuses THREE_LIGHTING_WGSL (../three-chunks-wgsl.js). Logarithmic depth
// lines are dropped (reversed depth, see ../wgsl-mesh.js).
//
// Translation notes:
// - three r185's LambertModel chunks (LambertMaterial, RE_Direct_Lambert,
//   RE_IndirectDiffuse_Lambert) are not yet in three-chunks-wgsl.js, so they
//   are translated verbatim here (candidates to lift to the shared library,
//   along with the vegetation disturbance helpers).
// - Each FarFlora mesh is a THREE.InstancedMesh with per-instance Float32
//   attributes `aRand` (@location(4)) and `aBorn` (@location(5));
//   WgslWorldRenderer appends `instanceMatrix` as 4 vec4f columns at
//   @location(6..9).
// - Shadow pass: WebGL uses PCFShadowMap with a hardware DepthTexture, so
//   customDepthMaterial's RGBADepthPacking color output is unused and the
//   shadow map stores rasterised hardware depth after alpha-test. Although
//   farflora.js constructs customDepthMaterial with alphaTest: 0.28, three
//   r185's WebGLShadowMap.getDepthMaterial unconditionally overwrites
//   result.alphaTest = material.alphaTest (0.40) and result.map = material.map
//   before every shadow draw. So `fs_shadow` tests against U.alphaTest (0.40)
//   to match actual WebGL output verbatim.
//   Here `shadowVertex: 'vs_shadow'` and `shadowEntry: 'fs_shadow'` match
//   both the depthOnly vertex deformation (single-harmonic wind, deterministic
//   0.88 midpoint handoff, far-tier lower-trunk stem padding) and the shadow
//   alpha-test discard.
// - Original GLSL uses `smoothstep(5.5, 0.8, ...)` in the far-tier shadow
//   vertex stage (edge0 > edge1); WGSL forbids low >= high in `smoothstep`,
//   so `glslSmoothstep` evaluates the exact GLSL formula.
// - Original GLSL has no parentheses around `1.0 - smoothstep(...) * tileReveal`
//   when `hasHi` is true (`far`, `mid`, `near`), so `*` binds tighter than `-`.
//   Preserved verbatim for parity.
// - `@diagnostic(off, derivative_uniformity)` is on `fs` because the ordered
//   dither discard precedes `textureSample(mapTex, ...)`.
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';
import { DISTURBANCE_CAP } from '../../../vegetation/disturbance.js';
import { OUTDOOR_LOOK } from '../daylight-fill.js';

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };
// WebGPU look only (docs/issues.md E7): bark albedo multiplier, a WGSL float literal.
const BARK_ALBEDO_GAIN = OUTDOOR_LOOK ? '3.4' : '1.0';

const FARFLORA_LAYOUT = [
  ['diffuse', 'vec3f'],
  ['opacity', 'f32'],
  ['emissive', 'vec3f'],
  ['alphaTest', 'f32'],
  ['fog', 'f32'],
  ['mapTransform', 'mat3x3f'],
  ['uCamL', 'vec3f'],
  ['uAltK', 'f32'],
  ['uTreeTime', 'f32'],
  ['uRevealTime', 'f32'],
  ['uTreeWind', 'vec4f'],
  ['uTreeWindPhase', 'vec2f'],
  ['uTreeSunDir', 'vec3f'],
  ['uTreeSunColor', 'vec3f'],
  ['uTreeSkyColor', 'vec3f'],
  ['uTreeGroundColor', 'vec3f'],
  ['uTreeEnvParams', 'vec2f'],
  ['uDistPos', `array<vec4f, ${DISTURBANCE_CAP}>`],
  ['uDistData', `array<vec4f, ${DISTURBANCE_CAP}>`],
];

const PATCH_UNIFORM_KEYS = [
  'uCamL', 'uAltK', 'uTreeTime', 'uRevealTime',
  'uTreeWind', 'uTreeWindPhase', 'uTreeSunDir',
  'uTreeSunColor', 'uTreeSkyColor', 'uTreeGroundColor', 'uTreeEnvParams',
  'uDistPos', 'uDistData',
];

// three r185 lights_lambert_pars_fragment (candidate to lift to three-chunks-wgsl.js).
export const LAMBERT_PARS_WGSL = /* wgsl */`
struct LambertMaterial {
  diffuseColor: vec3f,
  specularStrength: f32,
}
fn RE_Direct_Lambert(directLight: IncidentLight, geometryPosition: vec3f, geometryNormal: vec3f,
    geometryViewDir: vec3f, geometryClearcoatNormal: vec3f, material: LambertMaterial,
    reflectedLight: ptr<function, ReflectedLight>) {
  let dotNL = saturate(dot(geometryNormal, directLight.direction));
  let irradiance = dotNL * directLight.color;
  (*reflectedLight).directDiffuse += irradiance * BRDF_Lambert(material.diffuseColor);
}
fn RE_IndirectDiffuse_Lambert(irradiance: vec3f, geometryPosition: vec3f, geometryNormal: vec3f,
    geometryViewDir: vec3f, geometryClearcoatNormal: vec3f, material: LambertMaterial,
    reflectedLight: ptr<function, ReflectedLight>) {
  // @lighting exportMaterial(geometryNormal, 0.96, 0.0, material.diffuseColor);
  var diffuse = irradiance * BRDF_Lambert(material.diffuseColor);
  // @lighting diffuse *= 1.0-localFillShare(geometryPosition);
  (*reflectedLight).indirectDiffuse += diffuse;
}
`;

// src/vegetation/disturbance.js DISTURBANCE_GLSL (candidate to share with scatter/near trees).
export const DISTURBANCE_WGSL = /* wgsl */`
fn plantDisturbance(base: vec3f, upW: vec3f, r: f32, fallAngle: f32, scarReach: f32) -> vec4f {
  var lean = vec3f(0.0);
  var angle = 0.0;
  for (var i = 0; i < ${DISTURBANCE_CAP}; i++) {
    var off = base - U.uDistPos[i].xyz;
    off -= upW * dot(off, upW);
    let d = length(off);
    let radius = U.uDistPos[i].w;
    var dir = vec3f(1.0, 0.0, 0.0);
    if (d > 1e-3) { dir = off / d; }
    let core = 1.0 - smoothstep(radius * 0.72, radius * scarReach, d);
    let innerPad = 1.0 - smoothstep(radius * 0.58, radius * 0.78, d);
    var stagger = clamp(U.uDistData[i].x * 1.7 - (d / max(radius, 1.0)) * 0.55 - r * 0.25, 0.0, 1.0);
    stagger = stagger * stagger * (3.0 - 2.0 * stagger);
    let scarAngle = fallAngle * mix(0.82 + 0.18 * r, 1.0, innerPad) * core * stagger;
    let wash = U.uDistData[i].y * (1.0 - smoothstep(0.0, radius, d));
    let washAngle = fallAngle * 0.42 * wash;
    let a = max(scarAngle, washAngle);
    if (a > angle) { angle = a; lean = dir; }
  }
  return vec4f(lean, angle);
}
fn plantPadCrush(base: vec3f, upW: vec3f, r: f32, innerFrac: f32, outerFrac: f32) -> f32 {
  var crush = 0.0;
  for (var i = 0; i < ${DISTURBANCE_CAP}; i++) {
    if (U.uDistData[i].x <= 1e-4) { continue; }
    var off = base - U.uDistPos[i].xyz;
    off -= upW * dot(off, upW);
    let d = length(off);
    let radius = U.uDistPos[i].w;
    let pad = 1.0 - smoothstep(radius * innerFrac, radius * outerFrac, d);
    let stagger = clamp(U.uDistData[i].x * 1.7 - (d / max(radius, 1.0)) * 0.55 - r * 0.25, 0.0, 1.0);
    crush = max(crush, pad * smoothstep(0.45, 0.95, stagger));
  }
  return crush;
}
fn plantBendMatrix(dist: vec4f, instanceRotation: mat3x3f) -> mat3x3f {
  let ident = mat3x3f(1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0);
  if (dist.w < 1e-4) { return ident; }
  var l = transpose(instanceRotation) * dist.xyz;
  l.y = 0.0;
  let ll = length(l);
  if (ll < 1e-4) { return ident; }
  l /= ll;
  let axis = normalize(cross(vec3f(0.0, 1.0, 0.0), l));
  let c = cos(dist.w);
  let s = sin(dist.w);
  let t = 1.0 - c;
  return mat3x3f(
    t * axis.x * axis.x + c,          t * axis.x * axis.y + s * axis.z, t * axis.x * axis.z - s * axis.y,
    t * axis.x * axis.y - s * axis.z, t * axis.y * axis.y + c,          t * axis.y * axis.z + s * axis.x,
    t * axis.x * axis.z + s * axis.y, t * axis.y * axis.z - s * axis.x, t * axis.z * axis.z + c);
}
fn treeBend(instanceMatrix: mat4x4f, aRand: f32) -> mat3x3f {
  let dist = plantDisturbance(instanceMatrix[3].xyz, normalize(instanceMatrix[1].xyz), aRand, 1.53, 1.0);
  return plantBendMatrix(dist, mat3x3f(instanceMatrix[0].xyz, instanceMatrix[1].xyz, instanceMatrix[2].xyz));
}
`;

const tierCodeCache = new Map();

export function buildFarFloraWGSL(tier) {
  const key = `${tier.name}|${tier.lo}|${tier.hi}|${tier.shadow ? 1 : 0}|${Boolean(tier.gpuOwner)}`;
  const cached = tierCodeCache.get(key);
  if (cached) return cached;

  const lo = tier.lo.toFixed(1);
  const hi = Number.isFinite(tier.hi) ? tier.hi.toFixed(1) : '1.0e9';
  const hasHi = Number.isFinite(tier.hi);
  const hasLo = tier.lo > 0;
  const isHorizon = tier.name === 'horizon';
  const isFar = tier.name === 'far';
  const windScale = isHorizon ? '0.0' : '1.0';

  const shadowCode = tier.shadow ? /* wgsl */`
struct ShadowVOut {
  @builtin(position) position: vec4f,
  @location(0) vMapUv: vec2f,
}

@vertex fn vs_shadow(
  @location(0) position: vec3f,
  @location(2) uv: vec2f,
  @location(4) aRand: f32,
  @location(5) aBorn: f32,
  @location(6) im0: vec4f,
  @location(7) im1: vec4f,
  @location(8) im2: vec4f,
  @location(9) im3: vec4f,
) -> ShadowVOut {
  let instanceMatrix = mat4x4f(im0, im1, im2, im3);
  var out: ShadowVOut;
  out.vMapUv = (U.mapTransform * vec3f(uv, 1.0)).xy;
  var transformed = vec3f(position);
  {
    let treeBase = instanceMatrix[3].xyz;
    let d = distance(treeBase, U.uCamL);
    let jitter = 1.0 + (aRand - 0.5) * 0.30;
    let lo = ${lo} * jitter;
    let hi = ${hi} * jitter;
    let tileReveal = smoothstep(0.0, 0.65, U.uRevealTime - aBorn);
    var g = U.uAltK * ${hasLo ? 'step(lo * 0.88, d)' : '1.0'} * ${hasHi ? 'step(d, hi * 0.88)' : '1.0'} * step(0.35, tileReveal);
    ${tier.gpuOwner ? 'g = 1.0;' : ''}
    let treeView = object.modelViewMatrix * instanceMatrix * vec4f(0.0, 0.0, 0.0, 1.0);
    if (frame.isOrthographic <= 0.5 && treeView.z > 40.0) { g = 0.0; }
    let crush = plantPadCrush(treeBase, normalize(instanceMatrix[1].xyz), aRand, 0.46, 0.58);
    g *= 1.0 - crush;
    let lift = max(transformed.y, 0.0);
    let basePhase = treeBase.x * 0.37 + treeBase.z * 0.29;
    let p1 = basePhase + U.uTreeWindPhase.x + aRand * 6.283185;
    let sway = (0.62 * sin(U.uTreeTime * 0.85 + p1)) * (0.35 + U.uTreeWind.w) + 0.36;
    let bend = lift * lift * 0.00105 * U.uTreeWind.z * (1.0 - crush) * ${windScale};
    transformed.x += U.uTreeWind.x * sway * bend;
    transformed.z += U.uTreeWind.y * sway * bend;
${isFar ? /* wgsl */`    let stemMask = glslSmoothstep(5.5, 0.8, max(transformed.y, 0.0)) * step(length(transformed.xz), 0.75);
    if (stemMask > 0.001) {
      var radialXZ = vec2f(1.0, 0.0);
      if (length(transformed.xz) > 1e-4) { radialXZ = normalize(transformed.xz); }
      transformed.xz += radialXZ * (0.48 * stemMask);
    }` : ''}
    transformed = treeBend(instanceMatrix, aRand) * transformed;
    transformed *= g;
  }
  var mvPosition = vec4f(transformed, 1.0);
  mvPosition = instanceMatrix * mvPosition;
  mvPosition = object.modelViewMatrix * mvPosition;
  out.position = frame.projectionMatrix * mvPosition;
  return out;
}

@fragment fn fs_shadow(in: ShadowVOut) {
  var diffuseColor = vec4f(1.0);
  let sampledDiffuseColor = textureSample(mapTex, mapSampler, in.vMapUv);
  diffuseColor *= sampledDiffuseColor;
  if (diffuseColor.a < U.alphaTest) { discard; }
}
` : '';

  const code = THREE_LIGHTING_WGSL + LAMBERT_PARS_WGSL + /* wgsl */`
${struct('FarFloraUniforms', FARFLORA_LAYOUT)}
@group(2) @binding(0) var<uniform> U: FarFloraUniforms;
@group(2) @binding(1) var mapTex: texture_2d<f32>;
@group(2) @binding(2) var mapSampler: sampler;

fn glslSmoothstep(edge0: f32, edge1: f32, x: f32) -> f32 {
  let t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

fn glslMod2(x: vec2f, y: f32) -> vec2f {
  return x - y * floor(x / y);
}

fn horizonKeep(d: f32) -> f32 {
  return mix(1.0, 0.12, smoothstep(1100.0, 4400.0, d));
}

${DISTURBANCE_WGSL}

fn treeDither(p: vec2f) -> f32 {
  let c = glslMod2(floor(p), 4.0);
  let idx = i32(c.x) + i32(c.y) * 4;
  var b = 0.0;
  if (idx == 0) { b = 0.0; } else if (idx == 1) { b = 8.0; } else if (idx == 2) { b = 2.0; } else if (idx == 3) { b = 10.0; }
  else if (idx == 4) { b = 12.0; } else if (idx == 5) { b = 4.0; } else if (idx == 6) { b = 14.0; } else if (idx == 7) { b = 6.0; }
  else if (idx == 8) { b = 3.0; } else if (idx == 9) { b = 11.0; } else if (idx == 10) { b = 1.0; } else if (idx == 11) { b = 9.0; }
  else if (idx == 12) { b = 15.0; } else if (idx == 13) { b = 7.0; } else if (idx == 14) { b = 13.0; } else { b = 5.0; }
  return (b + 0.5) / 16.0;
}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vMapUv: vec2f,
  @location(5) vColor: vec4f,
  @location(6) vTreeFade: vec2f,
  @location(7) vTreeUv: vec2f,
  @location(8) vTreeShading: vec3f,
  @location(9) vTreeDist: f32,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) color: vec3f,
  @location(4) aRand: f32,
  @location(5) aBorn: f32,
  @location(6) im0: vec4f,
  @location(7) im1: vec4f,
  @location(8) im2: vec4f,
  @location(9) im3: vec4f,
) -> VOut {
  let instanceMatrix = mat4x4f(im0, im1, im2, im3);
  var out: VOut;
  out.vMapUv = (U.mapTransform * vec3f(uv, 1.0)).xy;
  out.vColor = vec4f(color, 1.0);
  var objectNormal = vec3f(normal);
  objectNormal = treeBend(instanceMatrix, aRand) * objectNormal;
  var transformedNormal = objectNormal;
  let im = mat3x3f(instanceMatrix[0].xyz, instanceMatrix[1].xyz, instanceMatrix[2].xyz);
  transformedNormal /= vec3f(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2]));
  transformedNormal = im * transformedNormal;
  transformedNormal = object.normalMatrix * transformedNormal;
  out.vNormal = normalize(transformedNormal);
  var transformed = vec3f(position);
  {
    let treeBase = instanceMatrix[3].xyz;
    let d = distance(treeBase, U.uCamL);
    let jitter = 1.0 + (aRand - 0.5) * 0.30;
    let lo = ${lo} * jitter;
    let hi = ${hi} * jitter;
    let tileReveal = smoothstep(0.0, 0.65, U.uRevealTime - aBorn);
    out.vTreeUv = uv;
    out.vTreeDist = d;
    out.vTreeFade = vec2f(${hasHi ? '1.0 - smoothstep(hi * 0.76, hi, d)' : '1.0'} * tileReveal, ${hasLo ? 'smoothstep(lo * 0.76, lo, d)' : '1.0'});
    var g = U.uAltK * ${hasLo ? 'step(lo * 0.76, d)' : '1.0'} * ${hasHi ? 'step(d, hi)' : '1.0'} * (0.86 + 0.14 * tileReveal);
${isHorizon ? /* wgsl */`    let r2 = fract(aRand * 7.13);
    let rim = 4400.0 * (0.72 + 0.28 * r2);
    g *= 1.0 - smoothstep(rim * 0.82, rim, d);
    let keep = horizonKeep(d);
    g *= 1.0 - smoothstep(keep - 0.07, keep, r2);` : ''}
    ${tier.gpuOwner ? 'g = 1.0; out.vTreeFade = vec2f(1.0);' : ''}
    let treeView = object.modelViewMatrix * instanceMatrix * vec4f(0.0, 0.0, 0.0, 1.0);
    if (frame.isOrthographic <= 0.5 && treeView.z > 40.0) { g = 0.0; }
    let crush = plantPadCrush(treeBase, normalize(instanceMatrix[1].xyz), aRand, 0.46, 0.58);
    g *= 1.0 - crush;
    let lift = max(transformed.y, 0.0);
    let basePhase = treeBase.x * 0.37 + treeBase.z * 0.29;
    let p1 = basePhase + U.uTreeWindPhase.x + aRand * 6.283185;
    let p2 = basePhase * 1.67 + U.uTreeWindPhase.y + aRand * 10.4929;
    let sway = (0.62 * sin(U.uTreeTime * 0.85 + p1) + 0.26 * sin(U.uTreeTime * 1.95 + p2))
      * (0.35 + U.uTreeWind.w) + 0.36;
    let bend = lift * lift * 0.00105 * U.uTreeWind.z * (1.0 - crush) * ${windScale};
    transformed.x += U.uTreeWind.x * sway * bend;
    transformed.z += U.uTreeWind.y * sway * bend;
    transformed = treeBend(instanceMatrix, aRand) * transformed;
    let instUp = normalize(instanceMatrix[1].xyz);
    let worldN = normalize(im * objectNormal);
    let upFactor = clamp(dot(worldN, instUp) * 0.5 + 0.5, 0.0, 1.0);
    let trunkRootAo = smoothstep(0.0, 2.2, max(transformed.y, 0.0));
    let localVert = (instanceMatrix * vec4f(transformed * g, 1.0)).xyz;
    let toCam = normalize(U.uCamL - localVert + vec3f(1e-5));
    let backlit = pow(clamp(dot(toCam, -U.uTreeSunDir), 0.0, 1.0), 3.0);
    out.vTreeShading = vec3f(aRand, upFactor * (0.72 + 0.28 * trunkRootAo), backlit);
    transformed *= g;
  }
  var mvPosition = vec4f(transformed, 1.0);
  mvPosition = instanceMatrix * mvPosition;
  mvPosition = object.modelViewMatrix * mvPosition;
  out.position = frame.projectionMatrix * mvPosition;
  out.vViewPosition = -mvPosition.xyz;
  var worldPosition = vec4f(transformed, 1.0);
  worldPosition = instanceMatrix * worldPosition;
  worldPosition = object.modelMatrix * worldPosition;
  let shadowWorldNormal = transformNormalByInverseViewMatrix(transformedNormal, frame.viewMatrix);
  if (lights.numDirectionalShadows > 0u) {
    let shadowWorldPosition = worldPosition + vec4f(shadowWorldNormal * lights.directionalLightShadows[0].shadowNormalBias, 0.0);
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0] * shadowWorldPosition;
  }
  out.vFogDepth = -mvPosition.z;
  return out;
}

@diagnostic(off, derivative_uniformity)
@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  if (in.vTreeFade.x < 0.999 || in.vTreeFade.y < 0.999) {
    let n = treeDither(fragCoordGL(in.position));
    if (n > in.vTreeFade.x || n <= 1.0 - in.vTreeFade.y) { discard; }
  }
  var diffuseColor = vec4f(U.diffuse, U.opacity);
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  let totalEmissiveRadiance = U.emissive;
  let sampledDiffuseColor = textureSample(mapTex, mapSampler, in.vMapUv);
  diffuseColor *= sampledDiffuseColor;
  diffuseColor *= in.vColor;
  // Bark reflectance: vertex tint x atlas averages about 0.03, darker than
  // charcoal, so shaded trunks went black. Lift it to real bark (0.10-0.15).
  diffuseColor = vec4f(diffuseColor.rgb * mix(${BARK_ALBEDO_GAIN}, 1.0, step(0.5, in.vTreeUv.x)), diffuseColor.a);
  {
    let isLeafC = step(0.5, in.vTreeUv.x);
    let rA = in.vTreeShading.x - 0.5;
    let rB = fract(in.vTreeShading.x * 13.73) - 0.5;
    let treeVar = mix(
      vec3f(1.0 + rB * 0.08, 1.0 + rB * 0.06, 1.0 + rB * 0.04),
      vec3f(1.0 + rA * 0.14 + rB * 0.12, 1.0 + rB * 0.14, 1.0 - rA * 0.12 + rB * 0.10),
      isLeafC
    );
    diffuseColor = vec4f(diffuseColor.rgb * treeVar, diffuseColor.a);
  }
  {
    let isLeafA = step(0.5, in.vTreeUv.x);
    let effAlphaTest = mix(0.05, U.alphaTest * mix(1.0, 0.72, smoothstep(55.0, 260.0, in.vTreeDist)), isLeafA);
    if (diffuseColor.a < effAlphaTest) { discard; }
  }
  let specularStrength = 1.0;
  let faceDirection = select(-1.0, 1.0, frontFacing);
  var normal = normalize(in.vNormal);
  normal *= faceDirection;
  let nonPerturbedNormal = normal;
  normal *= faceDirection;
  var material: LambertMaterial;
  material.diffuseColor = diffuseColor.rgb;
  material.specularStrength = specularStrength;

  let geometryPosition = -in.vViewPosition;
  let geometryNormal = normal;
  let geometryViewDir = select(normalize(in.vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  let geometryClearcoatNormal = vec3f(0.0);
  var directLight: IncidentLight;
  for (var i = 0u; i < lights.numPointLights; i++) {
    let pointLight = lights.pointLights[i];
    directLight = getPointLightInfo(pointLight, geometryPosition);
    RE_Direct_Lambert(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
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
    RE_Direct_Lambert(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  let iblIrradiance = vec3f(0.0);
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) {
    irradiance += getHemisphereLightIrradiance(lights.hemisphereLights[i], geometryNormal);
  }
  irradiance += iblIrradiance;
  RE_IndirectDiffuse_Lambert(irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  {
    let isLeafE = step(0.5, in.vTreeUv.x);
    let upK = in.vTreeShading.y;
    let backlit = in.vTreeShading.z;
    let crownAo = mix(0.78, 1.12, upK);
    reflectedLight.indirectDiffuse *= crownAo;
    let envFillCol = mix(U.uTreeGroundColor, U.uTreeSkyColor, mix(0.35, 0.88, upK));
    let bounceGain = mix(0.32, 0.44, isLeafE) * U.uTreeEnvParams.y * crownAo;
    reflectedLight.indirectDiffuse += diffuseColor.rgb * envFillCol * bounceGain;
    let underCanopy = (1.0 - upK) * isLeafE;
    let canopyTrans = diffuseColor.rgb * vec3f(1.18, 1.34, 0.68)
      * (U.uTreeSkyColor * (0.30 * U.uTreeEnvParams.y) + U.uTreeSunColor * (0.22 * U.uTreeEnvParams.x));
    reflectedLight.indirectDiffuse += canopyTrans * (0.30 + 0.70 * underCanopy) * isLeafE;
    let directLit = smoothstep(0.004, 0.09, dot(reflectedLight.directDiffuse, vec3f(0.2126, 0.7152, 0.0722)));
    let outerCrown = mix(0.45, 1.0, upK);
    let sssTint = diffuseColor.rgb * vec3f(1.28, 1.22, 0.48);
    let leafTrans = sssTint * U.uTreeSunColor * ((0.08 + 0.50 * backlit) * U.uTreeEnvParams.x)
      * isLeafE * mix(0.46 * outerCrown, 1.0, directLit);
    reflectedLight.directDiffuse += leafTrans;
  }
  let outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;
  diffuseColor.a = 1.0;
  var fragColor = vec4f(outgoingLight, diffuseColor.a);
  if (U.fog > 0.5) {
    fragColor = vec4f(applyFog(fragColor.rgb, in.vFogDepth), fragColor.a);
  }
  return fragColor;
}
${shadowCode}`;

  tierCodeCache.set(key, code);
  return code;
}

const identityMat3 = new THREE.Matrix3();

/**
 * Route a FarFlora tree-field MeshLambertMaterial (applyTreeField in
 * src/farflora.js) through the WGSL world renderer.
 */
export function portFarFlora(material, tier, fieldUniforms) {
  if (!material?.isMeshLambertMaterial || !tier) return material;
  const emissive = new THREE.Color();
  const uniforms = {
    diffuse: { get value() { return material.color; } },
    opacity: { get value() { return material.opacity; } },
    emissive: { get value() { return emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity); } },
    alphaTest: { get value() { return material.alphaTest; } },
    fog: { get value() { return material.fog ? 1 : 0; } },
    mapTransform: {
      get value() {
        const m = material.map;
        if (!m) return identityMat3;
        if (m.matrixAutoUpdate) m.updateMatrix();
        return m.matrix;
      },
    },
    map: { get value() { return material.map; } },
    ...(fieldUniforms || {}),
  };

  material.userData.wgslWorld = {
    code: buildFarFloraWGSL(tier),
    layout: FARFLORA_LAYOUT,
    uniforms,
    attributes: [
      ['position', 'vec3f'],
      ['normal', 'vec3f'],
      ['uv', 'vec2f'],
      ['color', 'vec3f'],
      ['aRand', 'f32'],
      ['aBorn', 'f32'],
    ],
    textures: [
      { binding: 1, uniform: 'map', kind: '2d', sampler: { binding: 2 } },
    ],
    phase: 'opaque',
    castShadow: Boolean(tier.shadow),
    ...(tier.shadow ? { shadowVertex: 'vs_shadow', shadowEntry: 'fs_shadow' } : {}),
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
      for (const k of PATCH_UNIFORM_KEYS) {
        if (shader.uniforms[k]) uniforms[k] = shader.uniforms[k];
      }
    },
  };
  return material;
}
