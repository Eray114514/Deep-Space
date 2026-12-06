// WGSL for the tree field (src/farflora.js): one material per tree and level
// of detail (horizon, far, mid, near), and its shadow pass.
//
// It began as a line-for-line translation of applyTreeField's patched
// MeshLambertMaterial and still shares its level hand-over, reveal and
// disturbance arithmetic with that GLSL (the WebGL fallback). The surface
// itself is now this file's own:
//
// - Wood (u < 0) wears the scanned bark of src/vegetation/bark-library.js:
//   albedo, a tangent normal, roughness, occlusion and height from two texture
//   arrays, tiled round the stem. The tangent frame comes from screen
//   derivatives, so the meshes carry no tangents. Near the eye the bark is
//   shifted along the view ray by its height (one parallax step). The foot of
//   a trunk takes the colour of the ground it stands in, and moss.
// - Foliage (u >= 0) is the sprig atlas, alpha-tested. Sunlight wraps round a
//   crown and comes through leaves that have the sun behind them.
// - A tree in a wood stands under a canopy: the sky reaches less of it the
//   lower down, what reaches it is green, and past the shadow maps the sun is
//   dimmed by the same roof (vTreeStand, from the cover the field planted it in).
//
// Notes kept from the translation:
// - Each FarFlora mesh is a THREE.InstancedMesh with per-instance Float32
//   attributes `aRand` (@location(4)) and `aBorn` (@location(5));
//   WgslWorldRenderer appends `instanceMatrix` as 4 vec4f columns at
//   @location(6..9). A tree planted by the GPU field (gpuOwner) is never
//   revealed over time, and its aBorn carries how closed the wood is where it
//   stands instead: -100 - cover.
// - `shadowVertex: 'vs_shadow'` and `shadowEntry: 'fs_shadow'` match the
//   depthOnly vertex deformation (no leaf flutter, deterministic 0.88 midpoint
//   handoff, far-tier lower-trunk stem padding) and the alpha-test discard.
// - `smoothstep(5.5, 0.8, ...)` (edge0 > edge1) is `glslSmoothstep` here.
// - `@diagnostic(off, derivative_uniformity)` is on `fs` because the ordered
//   dither discard precedes the texture samples.
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';
import { DISTURBANCE_CAP } from '../../../vegetation/disturbance.js';

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };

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
  // x layer of the bark arrays, y relief in metres, zw metres one repeat covers around and along
  ['uBark', 'vec4f'],
  ['uBarkMean', 'vec3f'],
  // x height of the tree as grown, y how readily it bends
  ['uTreeSize', 'vec4f'],
  // the ground a wood stands in, and the moss on the feet of its trees (a = how much)
  ['uTreeFloor', 'vec3f'],
  ['uTreeMoss', 'vec4f'],
  ['uDistPos', `array<vec4f, ${DISTURBANCE_CAP}>`],
  ['uDistData', `array<vec4f, ${DISTURBANCE_CAP}>`],
];

const PATCH_UNIFORM_KEYS = [
  'uCamL', 'uAltK', 'uTreeTime', 'uRevealTime',
  'uTreeWind', 'uTreeWindPhase', 'uTreeSunDir',
  'uTreeSunColor', 'uTreeSkyColor', 'uTreeGroundColor', 'uTreeEnvParams',
  'uBark', 'uBarkMean', 'uTreeSize', 'uTreeFloor', 'uTreeMoss',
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
  // @lighting exportMaterial(geometryNormal, material.specularStrength, 0.0, material.diffuseColor);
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

// Wind. A tree bends as a whole, most toward its top and by a share of its
// own height, so a tall tree leans further but no more steeply than a short
// one, and what the bend takes sideways it gives up in height: the stem keeps
// its length. On that, each limb rides its own slower swing, and (outside the
// shadow pass, where it would make the shade crawl) the leaves flutter.
// `local` is the vertex in the tree's own metres, `leaf` 1 on foliage.
const WIND_WGSL = /* wgsl */`
fn treeWind(local: vec3f, treeBase: vec3f, aRand: f32, crush: f32, leaf: f32, flutter: f32) -> vec3f {
  let height = max(U.uTreeSize.x, 1.0);
  let lift = max(local.y, 0.0);
  let t = min(lift / height, 1.25);
  let basePhase = treeBase.x * 0.37 + treeBase.z * 0.29;
  let p1 = basePhase + U.uTreeWindPhase.x + aRand * 6.283185;
  let p2 = basePhase * 1.67 + U.uTreeWindPhase.y + aRand * 10.4929;
  let gust = 0.35 + U.uTreeWind.w;
  let sway = (0.62 * sin(U.uTreeTime * 0.85 + p1) + 0.26 * sin(U.uTreeTime * 1.95 + p2) * flutter) * gust + 0.36;
  let strength = U.uTreeWind.z * (1.0 - crush);
  let reach = height * (0.006 + 0.021 * strength) * U.uTreeSize.y * sway * pow(t, 2.2);
  var out = local;
  out.x += U.uTreeWind.x * reach;
  out.z += U.uTreeWind.y * reach;
  out.y -= reach * reach / max(2.0 * lift, 1.0);
  // limbs: the further from the stem, the more a limb swings on its own
  let arm = length(local.xz);
  let limb = smoothstep(0.4, 3.5, arm) * min(1.0, lift / 3.0);
  let q = dot(local, vec3f(0.31, 0.17, 0.23)) + aRand * 17.0;
  let swing = sin(U.uTreeTime * 1.3 + q) * gust;
  let limbReach = (0.015 + 0.075 * strength) * limb;
  out.x += U.uTreeWind.x * swing * limbReach;
  out.z += U.uTreeWind.y * swing * limbReach;
  out.y += cos(U.uTreeTime * 1.1 + q * 1.3) * limbReach * 0.45;
  // leaves
  let f = leaf * flutter * (0.006 + 0.022 * strength);
  let s = U.uTreeTime * (3.1 + 2.0 * fract(aRand * 5.3)) + dot(local, vec3f(2.3, 3.1, 2.7));
  out += vec3f(sin(s), cos(s * 1.31), sin(s * 0.83 + 1.7)) * f;
  return out;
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
  // the horizon level stands still; leaves only flutter where they can be seen to
  const wind = (flutter) => (isHorizon ? '' : `transformed = treeWind(transformed, treeBase, aRand, crush, step(0.0, uv.x), ${flutter});`);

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
    ${wind('0.0')}
${isFar ? /* wgsl */`    let stemMask = glslSmoothstep(5.5, 0.8, max(transformed.y, 0.0)) * step(length(transformed.xz), 0.75) * step(uv.x, 0.0);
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
  // wood is solid; a leaf card is cut to its picture
  let alpha = textureSample(mapTex, mapSampler, in.vMapUv).a;
  if (in.vMapUv.x >= 0.0 && alpha < U.alphaTest) { discard; }
}
` : '';

  const code = THREE_LIGHTING_WGSL + LAMBERT_PARS_WGSL + /* wgsl */`
${struct('FarFloraUniforms', FARFLORA_LAYOUT)}
@group(2) @binding(0) var<uniform> U: FarFloraUniforms;
@group(2) @binding(1) var mapTex: texture_2d<f32>;
@group(2) @binding(2) var mapSampler: sampler;
@group(2) @binding(3) var barkColor: texture_2d_array<f32>;
@group(2) @binding(4) var barkSampler: sampler;
@group(2) @binding(5) var barkDetail: texture_2d_array<f32>;
@group(2) @binding(6) var barkDetailSampler: sampler;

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
${WIND_WGSL}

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

// smooth noise over a tiling surface coordinate, for moss and soil on bark
fn barkHash(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453);
}
fn barkNoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(barkHash(i), barkHash(i + vec2f(1.0, 0.0)), u.x),
    mix(barkHash(i + vec2f(0.0, 1.0)), barkHash(i + vec2f(1.0, 1.0)), u.x), u.y);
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
  // x metres above the ground at the root, y how closed the wood is here, z height as a share of the tree's
  @location(10) vTreeStand: vec3f,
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
    // the tree is planted a hand under the ground it was given
    let scaleY = length(instanceMatrix[1].xyz);
    out.vTreeStand = vec3f(position.y * scaleY - 0.25, clamp(-aBorn - 100.0, 0.0, 1.0),
      clamp(position.y / max(U.uTreeSize.x, 1.0), 0.0, 1.0));
    ${wind('1.0')}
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
  let isLeaf = in.vTreeUv.x >= 0.0;
  let leafK = select(0.0, 1.0, isLeaf);
  var diffuseColor = vec4f(U.diffuse, U.opacity);
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  let totalEmissiveRadiance = U.emissive;
  // Foliage normals describe the crown as one rounded volume and are not
  // flipped on back faces; bark's are perturbed by its normal map below.
  var normal = normalize(in.vNormal);
  var roughness = 0.96;
  var occlusion = 1.0;
  let geometryPosition = -in.vViewPosition;
  let geometryViewDir = select(normalize(in.vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  let rA = in.vTreeShading.x - 0.5;
  let rB = fract(in.vTreeShading.x * 13.73) - 0.5;
  if (isLeaf) {
    diffuseColor *= textureSample(mapTex, mapSampler, in.vMapUv);
    diffuseColor *= in.vColor;
    diffuseColor = vec4f(diffuseColor.rgb
      * vec3f(1.0 + rA * 0.14 + rB * 0.12, 1.0 + rB * 0.14, 1.0 - rA * 0.12 + rB * 0.10), diffuseColor.a);
    // Gently lower the foliage cutoff at distance to preserve mipmap crown volume.
    if (diffuseColor.a < U.alphaTest * mix(1.0, 0.72, smoothstep(55.0, 260.0, in.vTreeDist))) { discard; }
  } else {
    let layer = i32(U.uBark.x + 0.5);
    let barkUv = vec2f(-in.vTreeUv.x - 1.0, in.vTreeUv.y);
    let uvX = dpdx(barkUv);
    let uvY = dpdy(barkUv);
    // the surface's own tangent frame, from how position and bark coordinate change across the screen
    let posX = dpdx(geometryPosition);
    let posY = dpdy(geometryPosition);
    let crossY = cross(posY, normal);
    let crossX = cross(normal, posX);
    var tangent = crossY * uvX.x + crossX * uvY.x;
    var bitangent = crossY * uvX.y + crossX * uvY.y;
    let frameScale = max(dot(tangent, tangent), dot(bitangent, bitangent));
    let frameNorm = select(0.0, inverseSqrt(frameScale), frameScale > 0.0);
    tangent *= frameNorm;
    bitangent *= frameNorm;
    // one parallax step: the bark sinks away from the eye by its own depth
    let close = (1.0 - smoothstep(10.0, 18.0, in.vTreeDist)) * step(1e-4, U.uBark.y);
    var uv = barkUv;
    if (close > 0.0) {
      let depth = 1.0 - textureSampleGrad(barkColor, barkSampler, barkUv, layer, uvX, uvY).a;
      let slant = vec3f(dot(geometryViewDir, tangent), dot(geometryViewDir, bitangent), dot(geometryViewDir, normal));
      uv -= slant.xy / max(slant.z, 0.4) * (depth * U.uBark.y * close) / U.uBark.zw;
    }
    let colour = textureSampleGrad(barkColor, barkSampler, uv, layer, uvX, uvY);
    let detail = textureSampleGrad(barkDetail, barkDetailSampler, uv, layer, uvX, uvY);
    let lumaW = vec3f(0.2126, 0.7152, 0.0722);
    var albedo = colour.rgb / max(dot(U.uBarkMean, lumaW), 1e-3) * in.vColor.rgb
      * vec3f(1.0 + rB * 0.10, 1.0 + rB * 0.08, 1.0 + rB * 0.06);
    roughness = detail.b;
    occlusion = detail.a;
    // The foot of the trunk: soil and litter reach up it, further in the
    // cracks, and moss grows on the first metres where the wood is damp.
    let above = in.vTreeStand.x;
    let patches = barkNoise(barkUv * vec2f(5.0, 9.0) + in.vTreeShading.x * 37.0);
    let soil = 1.0 - smoothstep(-0.05, 0.42, above + (colour.a - 0.55) * 0.3 + (patches - 0.5) * 0.3);
    let broad = barkNoise(barkUv * vec2f(1.7, 2.3) + in.vTreeShading.x * 91.0);
    let moss = U.uTreeMoss.a * (1.0 - soil) * (1.0 - smoothstep(0.3, 2.6 + 2.0 * broad, above))
      * smoothstep(0.42, 0.7, broad * 0.6 + patches * 0.25 + colour.a * 0.3);
    albedo = mix(albedo, U.uTreeMoss.rgb * (0.55 + 0.9 * colour.a), moss * 0.85);
    albedo = mix(albedo, U.uTreeFloor * (0.6 + 0.7 * colour.a), soil * 0.85);
    roughness = mix(roughness, 0.97, max(soil, moss));
    diffuseColor = vec4f(albedo * U.diffuse, 1.0);
    // the normal map; OpenGL green points up the image, against v
    let bump = mix(0.55, 1.0, 1.0 - smoothstep(30.0, 90.0, in.vTreeDist));
    let slope = (detail.xy * 2.0 - 1.0) * vec2f(1.0, -1.0) * bump * step(1e-4, frameScale);
    normal = normalize(tangent * slope.x + bitangent * slope.y + normal * sqrt(max(1.0 - dot(slope, slope), 0.04)));
  }
  var material: LambertMaterial;
  material.diffuseColor = diffuseColor.rgb;
  material.specularStrength = roughness;

  // Where the tree stands. Inside a wood the canopy is a roof: the foot of a
  // trunk sees a fifth of the sky a treetop does, and what does come down has
  // been through leaves and is green. ht is 0 at the root, 1 at the top.
  let cover = in.vTreeStand.y;
  let ht = in.vTreeStand.z;
  let upK = in.vTreeShading.y;
  let skyOpen = mix(1.0, mix(0.52, 1.0, smoothstep(0.3, 0.95, ht)), cover);
  let underLeaves = cover * (1.0 - skyOpen);
  let leafFilter = mix(vec3f(1.0), vec3f(0.74, 1.0, 0.5), underLeaves);

  let geometryNormal = normal;
  let geometryClearcoatNormal = vec3f(0.0);
  var directLight: IncidentLight;
  var sunSpecular = vec3f(0.0);
  var sunSide = 0.0;
  for (var i = 0u; i < lights.numPointLights; i++) {
    let pointLight = lights.pointLights[i];
    directLight = getPointLightInfo(pointLight, geometryPosition);
    RE_Direct_Lambert(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  for (var i = 0u; i < lights.numDirectionalLights; i++) {
    let directionalLight = lights.directionalLights[i];
    directLight = getDirectionalLightInfo(directionalLight);
    var shade = 1.0;
    if (i < lights.numDirectionalShadows) {
      let directionalLightShadow = lights.directionalLightShadows[0];
      shade = select(1.0, getShadow(directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity,
        directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, in.vDirectionalShadowCoord0, fragCoordGL(in.position)),
        directLight.visible && object.receiveShadow > 0.5);
      // Past the reach of the shadow maps the canopy still stands over the
      // lower wood: there its shade is a share of the sun, not a pattern.
      var past = 1.0;
      if (lights.cascadeCount > 0u) {
        let reach = lights.cascadeParams[lights.cascadeCount - 1u].x;
        past = smoothstep(reach * 0.7, reach, length(in.vDirectionalShadowCoord0.xyz));
      }
      shade *= mix(1.0, mix(0.22, 1.0, smoothstep(0.4, 0.9, ht)), cover * past);
    }
    let nl = dot(geometryNormal, directLight.direction);
    if (i == 0u) { sunSide = nl; }
    if (isLeaf) {
      // A crown is not a solid: light wraps round it, and a leaf with the sun
      // behind it glows with what comes through, yellower than what it reflects.
      let wrapped = saturate((nl + 0.32) / 1.32);
      let lit = directLight.color * shade;
      reflectedLight.directDiffuse += lit * wrapped * BRDF_Lambert(material.diffuseColor);
      let against = pow(saturate(dot(-geometryViewDir, directLight.direction)), 3.0);
      let through = (0.3 * saturate(0.5 - nl) + 1.5 * against) * mix(0.55, 1.0, upK);
      reflectedLight.directDiffuse += directLight.color * mix(shade, 1.0, 0.45) * through
        * BRDF_Lambert(material.diffuseColor * vec3f(1.34, 1.26, 0.42));
    } else {
      // sunlight does not reach the bottom of a crack as it reaches the ridge beside it
      directLight.color *= shade * mix(1.0, occlusion, 0.55);
      RE_Direct_Lambert(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
      // the dull sheen of bark
      let halfDir = normalize(directLight.direction + geometryViewDir);
      let gloss = 1.0 - roughness;
      sunSpecular += directLight.color * saturate(nl)
        * pow(saturate(dot(geometryNormal, halfDir)), 4.0 + 60.0 * gloss * gloss) * (0.02 + 0.25 * gloss * gloss);
    }
  }
  let iblIrradiance = vec3f(0.0);
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) {
    irradiance += getHemisphereLightIrradiance(lights.hemisphereLights[i], geometryNormal);
  }
  irradiance += iblIrradiance;
  // The sky is not even: it is brighter round the sun, and sunlit leaves and
  // ground lie that way too. A trunk in shade still has a light side.
  irradiance *= occlusion * skyOpen * leafFilter * (1.0 + mix(0.3, 0.16, leafK) * sunSide);
  RE_IndirectDiffuse_Lambert(irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  {
    // the inside and underside of a crown are in its own shade
    let crownAo = mix(0.70, 1.12, upK);
    reflectedLight.indirectDiffuse *= crownAo;
    // light from the ground below and the sky above
    let envFillCol = mix(U.uTreeGroundColor * mix(1.0, 0.6, cover), U.uTreeSkyColor * skyOpen, mix(0.35, 0.88, upK));
    let bounceGain = mix(0.32, 0.44, leafK) * U.uTreeEnvParams.y * crownAo * occlusion;
    reflectedLight.indirectDiffuse += diffuseColor.rgb * envFillCol * leafFilter * bounceGain;
    // the underside of a crown is lit through the leaves over it
    let underCanopy = (1.0 - upK) * leafK;
    let canopyTrans = diffuseColor.rgb * vec3f(1.18, 1.34, 0.68)
      * (U.uTreeSkyColor * (0.30 * U.uTreeEnvParams.y) + U.uTreeSunColor * (0.22 * U.uTreeEnvParams.x));
    reflectedLight.indirectDiffuse += canopyTrans * (0.30 + 0.70 * underCanopy) * leafK * mix(1.0, 0.7, underLeaves);
  }
  let outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + sunSpecular + totalEmissiveRadiance;
  var fragColor = vec4f(outgoingLight, 1.0);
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
 * src/farflora.js) through the WGSL world renderer. `fieldUniforms` are the
 * field's shared uniforms and this tree's own (its bark, its size).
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
      { binding: 3, uniform: 'uBarkColor', kind: 'array', sampler: { binding: 4 } },
      { binding: 5, uniform: 'uBarkDetail', kind: 'array', sampler: { binding: 6 } },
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
