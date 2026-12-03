// applyWaterWaves, MeshPhysicalMaterial. Translation sources: water-regional-
// wave-field-v37-cinematic-snell ordinary and tidal .active.vert/.active.frag.
// Capture with tools/webgpu-world/capture-programs.js water-regional ocean-<view>.
// The closed, double-sided surface uses signed vertex bathymetry and procedural
// sky reflection. Transparency blends over the opaque scene with depth writes.
// None of the captured programs sample scene colour, depth or a PMREM.
import { worldMaterialPort } from '../../registry.js';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';
import { SURFACE_LAYOUT, SURFACE_ATMOSPHERE_WGSL, SURFACE_LIGHTING_WGSL, surfaceLutUniforms } from './surface-atmosphere-wgsl.js';

const OCEAN_LAYOUT = [
  ['diffuse', 'vec3f'], ['opacity', 'f32'], ['emissive', 'vec3f'], ['roughness', 'f32'],
  ['metalness', 'f32'], ['ior', 'f32'], ['specularIntensity', 'f32'], ['specularColor', 'vec3f'], ['fog', 'f32'],
  ['uTime', 'f32'], ['uSunDir', 'vec3f'],
  ['uSecondarySunDir', 'vec3f'], ['uOceanViewToLocal', 'mat3x3f'],
  ['uOceanCameraToAnchor', 'vec3f'], ['uOceanAnchorToPatch', 'vec3f'],
  ['uNearPatchRadius', 'f32'], ['uOceanModes', 'array<vec4f, 12>'],
  // The GLSL phases are vec2; uniform arrays have a 16-byte element stride.
  ['uOceanPhases', 'array<vec4f, 12>'], ['uOceanHeight', 'f32'],
  ['uOceanNormalization', 'f32'], ['uCloudSynoptic', 'f32'],
  ['uWaveS', 'f32'], ['uFoamK', 'f32'],
  ['uDeepC', 'vec3f'], ['uShelfC', 'vec3f'],
  ['uShallowC', 'vec3f'], ['uAbsorption', 'vec3f'],
  ['uShelfSpan', 'f32'], ['uBiologicalActivity', 'f32'],
  ['uDepthHazeDistance', 'f32'], ['uMesoOffsets', 'vec4f'],
  ['uWaterSssColor', 'vec3f'], ['uWaterSssStrength', 'f32'],
  ['uWaterLangmuir', 'f32'], ['uWaterWhitecap', 'vec2f'],
  ['uWaterOpticsParams', 'vec4f'], ['uWaterBiolumColor', 'vec3f'],
  ['uWaterUnderScatter', 'vec3f'], ['uSkyZenith', 'vec3f'],
  ['uSkyHorizon', 'vec3f'], ['uDay', 'f32'],
  ['uSunset', 'f32'], ['uSunColor', 'vec3f'],
  ['uSunEnergy', 'f32'], ['uSecondarySunColor', 'vec3f'],
  ['uSecondarySunEnergy', 'f32'], ['uCloudK', 'f32'],
  ['uCloudMat', 'mat3x3f'], ['uRippleCount', 'i32'],
  ['uOceanDetailOffsets', 'array<vec4f, 8>'], ['air_uOzoneCenter', 'f32'],
  ['air_uBetaMieScatter', 'vec3f'], ['uTidalAxis', 'vec3f'],
  ['uTidalSide', 'vec3f'], ['uTidalUp', 'vec3f'],
  ['uTidalOffset', 'vec3f'], ['uTidalShape', 'vec4f'],
  ['uTidalDepthRatio', 'f32'],
  ...SURFACE_LAYOUT,
];

const textures = [
  { binding: 1, uniform: 'uDetailTex', sampler: { binding: 2 } },
  { binding: 3, uniform: 'uCloudTex', texelData: true },
  { binding: 4, uniform: 'uRippleTex', texelData: true },
  { binding: 5, uniform: 'uMacroTerrainMap', texelData: true },
  { binding: 6, uniform: 'air_tOpticalDepth', sampler: { binding: 7 } },
  { binding: 8, uniform: 'air_tMultipleScattering', sampler: { binding: 9 } },
];
const bindings = 'struct OceanUniforms {\n'
  + OCEAN_LAYOUT.map(([name, type]) => `  ${name}: ${type},`).join('\n')
  + '\n}\n@group(2) @binding(0) var<uniform> U: OceanUniforms;\n'
  + textures.map(({ binding, uniform, sampler }) => `@group(2) @binding(${binding}) var ${uniform}: texture_2d<f32>;`
    + (sampler ? `\n@group(2) @binding(${sampler.binding}) var ${uniform}Sampler: sampler;` : '')).join('\n');

const tidalEvent = /* wgsl */`
fn tidalSmooth(x: f32, lo: f32, hi: f32) -> vec2f {
  let t = clamp((x - lo) / (hi - lo), 0.0, 1.0);
  return vec2f(t * t * (3.0 - 2.0 * t), 6.0 * t * (1.0 - t) / (hi - lo));
}
fn tidalSupport(x: f32, lo: f32, hi: f32) -> vec2f {
  let sampleValue = tidalSmooth(abs(x), lo, hi);
  return vec2f(1.0 - sampleValue.x, -sign(x) * sampleValue.y);
}
fn oceanTidalEvent(relativePosition: vec3f, depth: f32) -> vec4f {
  let width = U.uTidalShape.y;
  let lateralWidth = U.uTidalShape.z;
  let heightScale = min(U.uTidalShape.x, max(0.0, depth) * U.uTidalDepthRatio);
  let s = dot(relativePosition, U.uTidalAxis) + U.uTidalOffset.x;
  let v = dot(relativePosition, U.uTidalSide) + U.uTidalOffset.y;
  let radial = (dot(relativePosition, U.uTidalUp) + U.uTidalOffset.z) / U.uTidalShape.w;
  if (heightScale <= 0.0 || abs(s) >= width * 6.0
    || abs(v) >= lateralWidth * 3.0 || radial <= 0.5) { return vec4f(0.0); }
  let localWidth = width * select(1.65, 0.32, s > 0.0);
  let u = s / localWidth;
  let exponential = exp(-2.0 * abs(u));
  let crest = 4.0 * exponential / ((1.0 + exponential) * (1.0 + exponential));
  let tanhValue = sign(u) * (1.0 - exponential) / (1.0 + exponential);
  let draw = (s - width * 2.5) / (width * 1.2);
  let trough = exp(-draw * draw);
  let profile = crest - 0.08 * trough;
  let derivative = -2.0 * crest * tanhValue / localWidth
    + 0.08 * trough * 2.0 * draw / (width * 1.2);
  let alongMask = tidalSupport(s, width * 5.0, width * 6.0);
  let sideMask = tidalSupport(v, lateralWidth * 2.0, lateralWidth * 3.0);
  let gaussian = exp(-0.5 * (v / lateralWidth) * (v / lateralWidth));
  let lateral = gaussian * sideMask.x;
  let lateralDerivative = gaussian * (sideMask.y - v / (lateralWidth * lateralWidth) * sideMask.x);
  let facing = tidalSmooth(radial, 0.5, 0.75);
  let h = profile * alongMask.x * lateral * facing.x;
  let ds = (derivative * alongMask.x + profile * alongMask.y) * lateral * facing.x;
  let dv = profile * alongMask.x * lateralDerivative * facing.x;
  let dr = profile * alongMask.x * lateral * facing.y / U.uTidalShape.w;
  return vec4f(h, U.uTidalAxis * ds + U.uTidalSide * dv + U.uTidalUp * dr) * heightScale;
}
`;
const ordinaryEvent = 'fn oceanTidalEvent(p: vec3f, depth: f32) -> vec4f { return vec4f(0.0); }';

const oceanWGSL = (tidal) => /* wgsl */`
var<private> vOceanRelative: vec3f;

fn oceanRelativeFromView(viewPosition: vec3f) -> vec3f {
  return U.uOceanViewToLocal * viewPosition + U.uOceanCameraToAnchor;
}
fn oceanPatchDistance(relativePosition: vec3f) -> f32 {
  return length(relativePosition + U.uOceanAnchorToPatch);
}

fn oceanWaveFilter(k: f32, footprint: f32) -> f32 {
  let t = clamp((max(0.0, footprint) * k / 6.283185307179586 - 0.125) * 8.0, 0.0, 1.0);
  return 1.0 - t * t * (3.0 - 2.0 * t);
}
fn oceanWaveField(relativePosition: vec3f, footprint: f32) -> vec4f {
  var result: vec4f = vec4f(0.0);
  for (var i: i32 = 0; i < 12; i++) {
    let mode = U.uOceanModes[i];
    let phase = mode.w * dot(relativePosition, mode.xyz) + U.uOceanPhases[i].x;
    let fundamental = oceanWaveFilter(mode.w, footprint);
    let harmonic = 0.22 * oceanWaveFilter(2.0 * mode.w, footprint);
    let height = fundamental * sin(phase) + harmonic * sin(2.0 * phase);
    let slope = mode.w * (fundamental * cos(phase) + 2.0 * harmonic * cos(2.0 * phase));
    result += vec4f(height, mode.xyz * slope) * U.uOceanPhases[i].y;
  }
  return result * max(0.0, U.uOceanHeight) * U.uOceanNormalization;
}

fn synopticCoverage(encoded: f32, transitionWidth: f32) -> f32 {
  return smoothstep(-transitionWidth, transitionWidth, (encoded - 0.5) * 4.0);
}
var<private> gWaterFoam: f32 = 0.0;
var<private> gWaterWakeFoam: f32 = 0.0;
var<private> gWaterLangmuir: f32 = 0.0;
var<private> gWaterRoughness: f32 = 0.16;
var<private> gWaterDetail: vec2f = vec2f(0.5);
var<private> gWaterMacroSlope: vec2f = vec2f(0.0);
var<private> gWaterCloud: f32 = 0.0;
var<private> gWaterShallow: f32 = 0.0;
var<private> gWaterFacetLight: f32 = 0.5;
var<private> gWaterCrest: f32 = 0.0;
var<private> gWaterShoalMask: f32 = 1.0;
fn waterHash21(p: vec2f) -> f32 {
  var p3: vec3f = fract(vec3f(p.xyx) * vec3f(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
fn waterNoise2(p: vec2f) -> f32 {
  let i = floor(p);
  var f: vec2f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(waterHash21(i), waterHash21(i + vec2f(1.0, 0.0)), f.x),
    mix(waterHash21(i + vec2f(0.0, 1.0)),
    waterHash21(i + vec2f(1.0, 1.0)), f.x), f.y);
}
@diagnostic(off, derivative_uniformity)
fn waterFbm2(p: vec2f) -> f32 {
  // The shared tile already contains four octaves. Hardware mipmaps
  // integrate unresolved roughness; rotating a second incommensurate
  // sample hides the tile without evaluating hundreds of hash ALU
  // operations for every covered near-water pixel.
  let rotation = mat2x2f(0.8, -0.6, 0.6, 0.8);
  let a = textureSample(uDetailTex, uDetailTexSampler, p * 0.04).r;
  let b = textureSample(uDetailTex, uDetailTexSampler, rotation * p * 0.067 + vec2f(0.37, 0.19)).g;
  return clamp(0.5 + ((a * 0.65 + b * 0.35) - 0.5) * 2.0, 0.0, 1.0);
}

@diagnostic(off, derivative_uniformity)
fn oceanDetailA(relativePosition: vec3f, drift: vec2f) -> f32 {
  let p = vec2f(
    dot(relativePosition, vec3f(0.7072167951766756, 0.2030622481200356, -0.6772075959471138)) * 0.5257142857142857,
    dot(relativePosition, vec3f(-0.31894801570981374, 0.9108515432966781, 0.2619573044387812)) * 0.5257142857142857) + drift;
  let offset = U.uOceanDetailOffsets[0];
  let a = textureSample(uDetailTex, uDetailTexSampler, p * 0.04 + offset.xy).r;
  let b = textureSample(uDetailTex, uDetailTexSampler, mat2x2f(0.8, -0.6, 0.6, 0.8) * p * 0.067 + offset.zw).g;
  return clamp(0.5 + ((a * 0.65 + b * 0.35) - 0.5) * 2.0, 0.0, 1.0);
}

@diagnostic(off, derivative_uniformity)
fn oceanDetailB(relativePosition: vec3f, drift: vec2f) -> f32 {
  let p = vec2f(
    dot(relativePosition, vec3f(-0.5280649559846249, 0.4110505623289409, 0.7430914058647278)) * 0.9620571428571428,
    dot(relativePosition, vec3f(0.636931851937569, 0.7579189070151919, 0.14098491542103173)) * 0.9620571428571428) + drift;
  let offset = U.uOceanDetailOffsets[1];
  let a = textureSample(uDetailTex, uDetailTexSampler, p * 0.04 + offset.xy).r;
  let b = textureSample(uDetailTex, uDetailTexSampler, mat2x2f(0.8, -0.6, 0.6, 0.8) * p * 0.067 + offset.zw).g;
  return clamp(0.5 + ((a * 0.65 + b * 0.35) - 0.5) * 2.0, 0.0, 1.0);
}

@diagnostic(off, derivative_uniformity)
fn oceanCausticWarp(relativePosition: vec3f, drift: vec2f) -> f32 {
  let p = vec2f(
    dot(relativePosition, vec3f(0.7072167951766756, 0.2030622481200356, -0.6772075959471138)) * 0.021,
    dot(relativePosition, vec3f(-0.31894801570981374, 0.9108515432966781, 0.2619573044387812)) * 0.021) + drift;
  let offset = U.uOceanDetailOffsets[2];
  let a = textureSample(uDetailTex, uDetailTexSampler, p * 0.04 + offset.xy).r;
  let b = textureSample(uDetailTex, uDetailTexSampler, mat2x2f(0.8, -0.6, 0.6, 0.8) * p * 0.067 + offset.zw).g;
  return clamp(0.5 + ((a * 0.65 + b * 0.35) - 0.5) * 2.0, 0.0, 1.0);
}

@diagnostic(off, derivative_uniformity)
fn oceanCaustic(relativePosition: vec3f, drift: vec2f) -> f32 {
  let p = vec2f(
    dot(relativePosition, vec3f(0.7072167951766756, 0.2030622481200356, -0.6772075959471138)) * 0.071,
    dot(relativePosition, vec3f(-0.31894801570981374, 0.9108515432966781, 0.2619573044387812)) * 0.071) + drift;
  let offset = U.uOceanDetailOffsets[3];
  let a = textureSample(uDetailTex, uDetailTexSampler, p * 0.04 + offset.xy).r;
  let b = textureSample(uDetailTex, uDetailTexSampler, mat2x2f(0.8, -0.6, 0.6, 0.8) * p * 0.067 + offset.zw).g;
  return clamp(0.5 + ((a * 0.65 + b * 0.35) - 0.5) * 2.0, 0.0, 1.0);
}

@diagnostic(off, derivative_uniformity)
fn oceanShore(relativePosition: vec3f, drift: vec2f) -> f32 {
  let p = vec2f(
    dot(relativePosition, vec3f(0.7072167951766756, 0.2030622481200356, -0.6772075959471138)) * 0.013,
    dot(relativePosition, vec3f(-0.31894801570981374, 0.9108515432966781, 0.2619573044387812)) * 0.013) + drift;
  let offset = U.uOceanDetailOffsets[4];
  let a = textureSample(uDetailTex, uDetailTexSampler, p * 0.04 + offset.xy).r;
  let b = textureSample(uDetailTex, uDetailTexSampler, mat2x2f(0.8, -0.6, 0.6, 0.8) * p * 0.067 + offset.zw).g;
  return clamp(0.5 + ((a * 0.65 + b * 0.35) - 0.5) * 2.0, 0.0, 1.0);
}

@diagnostic(off, derivative_uniformity)
fn oceanGlitter(relativePosition: vec3f, drift: vec2f) -> f32 {
  let p = vec2f(
    dot(relativePosition, vec3f(-0.5280649559846249, 0.4110505623289409, 0.7430914058647278)) * 0.087,
    dot(relativePosition, vec3f(0.636931851937569, 0.7579189070151919, 0.14098491542103173)) * 0.087) + drift;
  let offset = U.uOceanDetailOffsets[5];
  let a = textureSample(uDetailTex, uDetailTexSampler, p * 0.04 + offset.xy).r;
  let b = textureSample(uDetailTex, uDetailTexSampler, mat2x2f(0.8, -0.6, 0.6, 0.8) * p * 0.067 + offset.zw).g;
  return clamp(0.5 + ((a * 0.65 + b * 0.35) - 0.5) * 2.0, 0.0, 1.0);
}

fn oceanCapillary(relativePosition: vec3f, drift: vec2f) -> vec2f {
  return vec2f(
    dot(relativePosition, vec3f(0.7072167951766756, 0.2030622481200356, -0.6772075959471138)) * 0.53,
    dot(relativePosition, vec3f(-0.31894801570981374, 0.9108515432966781, 0.2619573044387812)) * 0.53) + drift + U.uOceanDetailOffsets[6].xy;
}

fn oceanShorePhase(relativePosition: vec3f, drift: vec2f) -> vec2f {
  return vec2f(
    dot(relativePosition, vec3f(0.7072167951766756, 0.2030622481200356, -0.6772075959471138)) * 0.004297183463481174,
    dot(relativePosition, vec3f(-0.31894801570981374, 0.9108515432966781, 0.2619573044387812)) * 0.0030239439187460114) + drift + U.uOceanDetailOffsets[7].xy;
}

struct OceanWakePacket {
  envelope: f32,
  longitudinal: f32,
  energy: f32,
  armCenter: f32,
  armDistance: f32,
  width: f32,
  coreWidth: f32,
  length: f32,
  centerAlong: f32,
  propagation: f32,
  trailDistance: f32,
  armEnvelope: f32,
  coreEnvelope: f32,
  centerEnvelope: f32,
}
fn oceanWakeLobe(coordinate: f32) -> f32 {
  let q = abs(coordinate);
  return exp(-0.5 * q * q) * (1.0 - smoothstep(2.0, 3.0, q));
}
fn oceanWakeAlongSupport(along: f32, age: f32, speed: f32) -> bool {
  let t = clamp(age, 0.0, 8.0);
  let velocity = clamp(speed, 0.0, 60.0);
  return t < 8.0 && abs(along + velocity * 0.45 * t)
    < 3.0 * (6.0 + velocity * 0.22 * t);
}
fn oceanWakePacket(along: f32, lateral: f32, age: f32, speed: f32, strength: f32) -> OceanWakePacket {
  var p: OceanWakePacket;
  let t = clamp(age, 0.0, 8.0);
  let velocity = clamp(speed, 0.0, 60.0);
  let expansion = sqrt(1.0 + t * 1.8);
  p.width = 1.8 * expansion;
  p.coreWidth = 0.55 * expansion;
  p.length = 6.0 + velocity * 0.22 * t;
  p.centerAlong = -velocity * 0.45 * t;
  p.trailDistance = max(0.0, -along);
  p.propagation = (0.65 + velocity * 0.09) * t;
  p.armCenter = 3.4 + p.trailDistance * 0.354 + p.propagation;
  p.armDistance = abs(abs(lateral) - p.armCenter);
  p.longitudinal = oceanWakeLobe((along - p.centerAlong) / p.length);
  p.energy = max(0.0, strength) * exp(-0.32 * t) * (1.0 - smoothstep(6.0, 8.0, t));
  p.envelope = p.longitudinal * p.energy * 6.0 / p.length;
  p.armEnvelope = p.envelope * 0.5
    * (oceanWakeLobe((lateral - p.armCenter) / p.width)
    + oceanWakeLobe((lateral + p.armCenter) / p.width)) * 1.8 / p.width;
  p.coreEnvelope = p.envelope * 0.5
    * (oceanWakeLobe((lateral - p.armCenter) / p.coreWidth)
    + oceanWakeLobe((lateral + p.armCenter) / p.coreWidth)) * 0.55 / p.coreWidth;
  p.centerEnvelope = p.envelope * oceanWakeLobe(lateral / p.width) * 1.8 / p.width;
  return p;
}

fn waterDetail(p: vec3f, scale: f32, drift: vec2f) -> vec2f {
  // Work in a camera-local tangent-sized frame near the patch so the
  // 6,000 km planet does not quantise metre-scale facets in mediump
  // arithmetic. Two unrelated world projections feed non-periodic
  // value-noise fBm; unlike the old tiled normal texture and analytic
  // sines, this cannot form kilometre-long rails or rectangular cells.
  return vec2f(
    oceanDetailA(p, drift * 9.0),
    oceanDetailB(p, drift.yx * vec2f(-7.0, 11.0)));
}
@diagnostic(off, derivative_uniformity)
fn waterWaveGradient() -> vec3f {
  let footprint = max(length(dpdx(vOceanRelative)), length(dpdy(vOceanRelative)));
  return oceanWaveField(vOceanRelative, footprint).yzw;
}
fn waterCloud(localDirection: vec3f) -> f32 {
  let cd = U.uCloudMat * normalize(localDirection);
  var cloudCover: f32 = weatherAtlasSample(uCloudTex, cd).r;
  if (U.uCloudSynoptic > 0.5) { cloudCover = synopticCoverage(cloudCover, 0.12); }
  return cloudCover * U.uCloudK;
}
fn air_ozoneDensity(altitude: f32) -> f32 {
  return max(0.0, 1.0 - abs(altitude - U.air_uOzoneCenter) / U.air_uOzoneHalfWidth);
}

// Shared physical atmosphere + ray-shell parallax cloud + coastal horizon water reflection
fn surfaceWaterReflectedSky(localPos: vec3f, localReflectDir: vec3f, roughness: f32, fallbackCloud: f32, fallbackSky: vec3f) -> vec3f {
  if (U.air_uEnabled < 0.5) { return fallbackSky; }
  let radial = normalize(localPos);
  let h = max(length(localPos) - U.air_uGroundR, 0.0);
  let rDir = normalize(mix(localReflectDir, radial, clamp(roughness * roughness * 0.68, 0.0, 0.52)));
  let muR = max(dot(rDir, radial), 0.018);

  let rayleighD = exp(-h / max(U.air_uRayleighScaleHeight, 1.0)) * U.air_uDensityScale;
  let mieD = exp(-h / max(U.air_uMieScaleHeight, 1.0)) * U.air_uDensityScale;
  let ext = U.air_uBetaRayleigh * rayleighD + U.air_uBetaMieExtinction * mieD
    + U.air_uBetaOzone * air_ozoneDensity(h) * U.air_uDensityScale;
  let effPath = min(48000.0, U.air_uRayleighScaleHeight * 1.15 / max(muR, 0.055));
  let pathT = exp(-min(ext * effPath, vec3f(20.0)));
  let pathIntegral = (vec3f(1.0) - pathT) / max(ext, vec3f(1e-12));

  var skyRadiance: vec3f = vec3f(0.0);
  var cloudBaseLit: vec3f = vec3f(0.0);
  for (var star: i32 = 0; star < 2; star++) {
    let sunDir = select(normalize(U.air_uSunDirection1), normalize(U.air_uSunDirection0), star == 0);
    let sunColor = select(U.air_uSunColor1, U.air_uSunColor0, star == 0);
    let sunEnergy = select(U.air_uSunEnergy1, U.air_uSunEnergy0, star == 0);
    if (sunEnergy <= 0.0001) { continue; }
    let sunMu = dot(radial, sunDir);
    let sunOd = air_sunlightOpticalDepth(h, sunMu).rgb
      * vec3f(U.air_uRayleighScaleHeight, U.air_uMieScaleHeight, U.air_uOzoneHalfWidth) * U.air_uDensityScale;
    let sunTrans = exp(-min(U.air_uBetaRayleigh * sunOd.r + U.air_uBetaMieExtinction * sunOd.g + U.air_uBetaOzone * sunOd.b, vec3f(40.0)));
    let vis = smoothstep(-0.04, 0.02, sunMu) * select(1.0, select(gStarVis1, gStarVis0, star == 0), star < U.uLocalStarCount);
    let cosTheta = dot(rDir, sunDir);
    let phaseR = 3.0 / (16.0 * 3.14159265) * (1.0 + cosTheta * cosTheta);
    let g = 0.76 * (1.0 - roughness * 0.45);
    let phaseM = (1.0 - g * g) / (4.0 * 3.14159265 * pow(max(0.04, 1.0 + g * g - 2.0 * g * cosTheta), 1.5));
    let single = (U.air_uBetaRayleigh * rayleighD * phaseR + U.air_uBetaMieScatter * mieD * phaseM) * sunTrans * vis;
    let multi = (U.air_uBetaRayleigh * rayleighD + U.air_uBetaMieScatter * mieD) * air_multipleRadiance(h, sunMu);
    let starRad = (single + multi) * sunColor * sunEnergy * U.air_uRadianceScale;
    skyRadiance += starRad * pathIntegral;
    cloudBaseLit += (sunTrans * vis * max(0.08, sunMu * 0.55 + 0.18) + air_multipleRadiance(h + 1400.0, sunMu) * 2.2)
      * sunColor * sunEnergy * U.air_uRadianceScale;
  }

  // Ray-shell parallax cloud reflection using shared weather atlas
  let reflCloud = fallbackCloud;
  let tCloud = 6000.0;
  if (reflCloud > 0.005) {
    let airToCloudT = exp(-min(ext * min(tCloud, 32000.0), vec3f(12.0)));
    let cloudRad = cloudBaseLit * 0.42;
    skyRadiance = mix(skyRadiance, skyRadiance * (1.0 - airToCloudT) + cloudRad * airToCloudT, reflCloud * (1.0 - roughness * 0.35));
  }

  // Coastal mountain horizon occlusion on low-elevation reflection rays
  if (muR < 0.38 && length(vViewPosition) < 120000.0) {
    let coastOcc = mix(0.45, 1.0, surfaceMacroTerrainShadow(localPos, rDir));
    skyRadiance *= mix(coastOcc, 1.0, smoothstep(0.08, 0.38, muR));
  }
  // Night-sky & moonlight reflection on dark-side ocean waters
  let sunMuW = dot(radial, normalize(U.air_uSunDirection0));
  let nightWater = 1.0 - smoothstep(-0.14, 0.08, sunMuW);
  if (nightWater > 0.001 && (U.air_uMoonEnergy > 0.0001 || U.air_uNightSkyEnergy > 0.0001)) {
    let moonDirW = normalize(U.air_uMoonDirection);
    let moonRefl = pow(max(dot(rDir, moonDirW), 0.0), mix(180.0, 14.0, clamp(roughness, 0.0, 1.0)));
    let nightSkyRefl = mix(vec3f(0.022, 0.038, 0.076), vec3f(0.008, 0.015, 0.034), pow(muR, 0.55))
      * (0.55 + 2.2 * U.air_uMoonEnergy + 1.8 * U.air_uNightSkyEnergy);
    skyRadiance += (nightSkyRefl + U.air_uMoonColor * moonRefl * U.air_uMoonEnergy * 4.5) * nightWater;
  }
  return max(vec3f(0.0), skyRadiance);
}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vLocalPos: vec3f,
  @location(3) vOceanRelative: vec3f,
  @location(4) vWaveUp: vec3f,
  @location(5) vWaveT: vec3f,
  @location(6) vWaveB: vec3f,
  @location(7) vSunDirView: vec3f,
  @location(8) vSecondarySunDirView: vec3f,
  @location(9) vMacroSlope: vec2f,
  // Pack scalar GLSL varyings into one inter-stage location.
  @location(10) wave: vec4f, // vDepth, vWaveHeight, vWaterCell, vWaveNear
  @location(11) vNearPatchPass: f32,
  @location(12) vFogDepth: f32,
  @location(13) vDirectionalShadowCoord0: vec4f,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) aLocal: vec3f,
  @location(3) aDepth: f32,
  @location(4) aPositionDelta: vec3f,
  @location(5) aNormalDelta: vec3f,
  @location(6) aDepthDelta: f32,
  @location(7) aLodMorph: f32,
  @location(8) aNearPatchPass: f32,
  @location(9) aWaterCell: f32,
) -> VOut {
  var out: VOut;
  var objectNormal: vec3f = vec3f(normal);
  objectNormal = normalize(objectNormal + aNormalDelta * aLodMorph);
  var transformedNormal: vec3f = objectNormal;
  transformedNormal = object.normalMatrix * transformedNormal;
  out.vNormal = normalize(transformedNormal);
  var transformed: vec3f = vec3f(position);
  transformed += aPositionDelta * aLodMorph;
  out.vLocalPos = aLocal + aPositionDelta * aLodMorph;
  out.wave.x = aDepth + aDepthDelta * aLodMorph;
  out.vNearPatchPass = aNearPatchPass;
  out.wave.z = aWaterCell;
  let waveUp = normalize(out.vLocalPos);
  let waveT = normalize(cross(waveUp, select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(waveUp.y) < 0.92)));
  let waveB = cross(waveUp, waveT);
  var macroWave: f32 = 0.0;
  // Both meshes use the same pre-displacement rendered position and
  // sampling anchor. Never subtract planet-scale Float32 attributes.
  out.vOceanRelative = oceanRelativeFromView((object.modelViewMatrix * vec4f(transformed, 1.0)).xyz);
  let cameraDistance = length((object.modelViewMatrix * vec4f(transformed, 1.0)).xyz);
  out.wave.w = 1.0 - smoothstep(18000.0, 220000.0, cameraDistance);
  let patchDistanceVertex = oceanPatchDistance(out.vOceanRelative);
  let patchGeometry = 1.0 - smoothstep(U.uNearPatchRadius - 1840.0,
    U.uNearPatchRadius - 640.0, patchDistanceVertex);
  let geometryNear = step(0.5, aNearPatchPass) * patchGeometry;
  var waveGradient: vec3f = vec3f(0.0);
  if (geometryNear > 0.0001) {
    let localCell = max(4.0, aWaterCell);
    let waveSample = oceanWaveField(out.vOceanRelative, localCell);
    macroWave = waveSample.x;
    waveGradient = waveSample.yzw;
  }
  let shoal = min(1.0, max(0.0, out.wave.x) * 0.62 / max(U.uOceanHeight, 0.001));
  let tidalSample = oceanTidalEvent(out.vOceanRelative, out.wave.x);
  let displacedWave = macroWave * shoal * geometryNear + tidalSample.x;
  transformed += waveUp * (displacedWave + 0.18);
  out.vWaveUp = normalize(object.normalMatrix * waveUp);
  out.vWaveT = normalize(object.normalMatrix * waveT);
  out.vWaveB = normalize(object.normalMatrix * waveB);
  out.vSunDirView = normalize(object.normalMatrix * U.uSunDir);
  out.vSecondarySunDirView = normalize(object.normalMatrix * U.uSecondarySunDir);
  out.vMacroSlope = vec2f(dot(waveGradient, waveT),
    dot(waveGradient, waveB)) * shoal * geometryNear;
  out.wave.y = displacedWave;
  var mvPosition: vec4f = vec4f(transformed, 1.0);
  mvPosition = object.modelViewMatrix * mvPosition;
  out.position = frame.projectionMatrix * mvPosition;
  out.vViewPosition = -mvPosition.xyz;
  var worldPosition: vec4f = vec4f(transformed, 1.0);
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
  vViewPosition = in.vViewPosition;
  let vNormal = in.vNormal;
  vLocalPos = in.vLocalPos;
  vOceanRelative = in.vOceanRelative;
  let vWaveUp = in.vWaveUp;
  let vWaveT = in.vWaveT;
  let vWaveB = in.vWaveB;
  let vSunDirView = in.vSunDirView;
  let vSecondarySunDirView = in.vSecondarySunDirView;
  let vMacroSlope = in.vMacroSlope;
  let vWaveNear = in.wave.w;
  let vDepth = in.wave.x;
  let vWaveHeight = in.wave.y;
  let vWaterCell = in.wave.z;
  let vNearPatchPass = in.vNearPatchPass;
  var diffuseColor: vec4f = vec4f(U.diffuse, U.opacity);
  var reflectedLight: ReflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  var totalEmissiveRadiance: vec3f = U.emissive;

  if (U.uSurfaceDepthOnly > 0.5) { return vec4f(0.0); }
  initializeSurfaceCloudLighting(vLocalPos);
  initializeSurfaceMedium(vLocalPos);
  {
    let patchDistance = oceanPatchDistance(vOceanRelative);
    if (U.uNearPatchRadius > 0.0) {
      // World-space ownership boundary. Geometric waves have already
      // reached zero before this radius, so both meshes meet on the
      // same sphere and a camera pan cannot reveal a screen-locked
      // checkerboard or rectangular coverage edge.
      // From underwater (!gl_FrontFacing), upward grazing rays cross
      // coarse inscribed waterLod chords before the finer NearWaterPatch
      // sphere, turning the above-water sag overlap into a double-discard
      // slit. Bridge that chord sag with a bounded overlap band.
      let patchHandoff = U.uNearPatchRadius - 640.0;
      let maxOverlap = max(0.0, min(420.0,
        min(patchHandoff * 0.45, (U.uNearPatchRadius - patchHandoff) * 0.7)));
      let underwaterOverlap = select(min(maxOverlap, 18.0 / max(abs(dot(normalize(vWaveUp),
        normalize(vViewPosition))), 0.03)), 0.0, frontFacing);
      if (vNearPatchPass < 0.5 && patchDistance < patchHandoff - underwaterOverlap) { discard; }
      if (vNearPatchPass > 0.5 && patchDistance >= patchHandoff + underwaterOverlap) { discard; }
    }
    let localUp = normalize(vLocalPos);
    let localT = normalize(cross(localUp, select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(localUp.y) < 0.92)));
    let localB = cross(localUp, localT);
    // Sample the displaced surface, not its flat sea-sphere footprint.
    // Otherwise a 280 m wave face stretches a few metres of texture
    // into long vertical fabric streaks. The anchor remains unchanged.
    let viewDist = length(vViewPosition);
    let detailPosition = vOceanRelative + localUp * vWaveHeight;
    let detailFade = 1.0 - smoothstep(22000.0, 48000.0, viewDist);
    var detailSample = vec2f(0.5);
    if (detailFade > 0.001) {
      detailSample = mix(vec2f(0.5), waterDetail(detailPosition, U.uWaveS, vec2f(U.uTime * 0.095, -U.uTime * 0.065)), detailFade);
    }
    gWaterDetail = detailSample;
    // A real waterline advances and retreats over the authored contour.
    // Modulate depth with a broad stochastic swash field and the actual
    // geometric crest so the coverage, wet band and foam never collapse
    // to a ruler-straight material boundary.
    let swashField = (detailSample.r - 0.5) * 2.6
      + (detailSample.g - 0.5) * 1.2 + vWaveHeight * 0.42;
    let edgeDepth = vDepth + swashField;
    // Kilometre-wide triangles can interpolate a dry cape across a
    // deep inlet. Opaque terrain already occludes inland water. Let it
    // own the silhouette until the bathymetry resolves the shoreline.
    let coarseShell = (1.0 - vNearPatchPass) * smoothstep(150.0, 720.0, vWaterCell);
    if (frontFacing && coarseShell < 0.001 && edgeDepth <= -0.85) { discard; }
    let edgeCoverage = select(1.0, mix(smoothstep(-0.85, 0.22, edgeDepth), 1.0, coarseShell), frontFacing);
    let dep = max(edgeDepth, coarseShell * 36.0);
    let opticalFootprint = max(length(dpdx(vOceanRelative)), length(dpdy(vOceanRelative)));
    let farBathymetry = smoothstep(2.0, 22.0, opticalFootprint);
    // Orbital footprints cannot resolve metre-scale shelf triangles,
    // but their authored depth still identifies shelf, slope or abyss.
    // Lift only the first metres so unresolved shoals stay continuous
    // while preserving full shelf-to-abyss contrast from high altitude.
    let unresolvedDepth = max(dep, mix(3.0, 0.0, smoothstep(0.0, 12.0, dep)));
    let opticalDepth = mix(dep, unresolvedDepth, farBathymetry);
    gWaterShallow = 1.0 - smoothstep(0.08, 6.0, dep);
    gWaterShoalMask = mix(0.28, 1.0, clamp(dep / max(U.uOceanHeight * 2.2, 2.0), 0.0, 1.0));
    let viewCos = clamp(abs(dot(normalize(vWaveUp),
      normalize(vViewPosition))), 0.015, 1.0);
    // Sea-floor light makes a down/up trip through the column. The
    // coefficients scale with the planet's real bathymetry, preserving
    // a broad shelf-to-abyss response instead of saturating at 20 m.
    let waterPath = 2.0 * opticalDepth / viewCos;
    let transmission = exp(-U.uAbsorption * waterPath);
    let depthHaze = smoothstep(0.0, U.uDepthHazeDistance, opticalDepth) * 0.9;
    let bodyTransmit = transmission * (1.0 - depthHaze);
    let fragmentShoal = min(1.0, dep * 0.62 / max(U.uOceanHeight, 0.001));
    if (vWaveNear > 0.001) {
      if (fragmentShoal > 0.001 && opticalFootprint < 900.0) {
        let analyticWaveGradient = waterWaveGradient();
        gWaterMacroSlope = vec2f(dot(analyticWaveGradient, localT),
          dot(analyticWaveGradient, localB)) * fragmentShoal * vWaveNear;
      }
      let tidalFragment = oceanTidalEvent(vOceanRelative, dep);
      let tidalGradient = tidalFragment.yzw;
      gWaterMacroSlope += vec2f(dot(tidalGradient, localT), dot(tidalGradient, localB)) * vWaveNear;
    } else {
      let tidalFragment = vec4f(0.0);
    }
    let smallDetail = clamp(detailSample.r * 0.58 + detailSample.g * 0.42,
      0.0, 1.0);
    var refractiveWarp: f32 = 0.0;
    var caustic: f32 = 0.0;
    if (dep < 95.0 && U.uDay > 0.002 && viewDist < 6500.0) {
      let causticFade = 1.0 - smoothstep(4200.0, 6500.0, viewDist);
      refractiveWarp = (oceanCausticWarp(vOceanRelative,
        vec2f(U.uTime * 0.035, -U.uTime * 0.027)) - 0.5) * causticFade;
      caustic = pow(smoothstep(0.51, 0.86,
        oceanCaustic(vOceanRelative, vec2f(refractiveWarp * 3.2)
        + vec2f(U.uTime * 0.19, -U.uTime * 0.13))), 2.0)
        * exp(-dep * 0.024) * U.uDay * causticFade;
    }
    let seabed = U.uShallowC * (0.76 + caustic * 0.72)
      * (0.92 + refractiveWarp * 0.2);
    let shelfSpan = max(80.0, U.uShelfSpan);
    let innerShelf = smoothstep(1.5, max(26.0, shelfSpan * 0.14), opticalDepth);
    let outerShelf = smoothstep(max(24.0, shelfSpan * 0.09), shelfSpan * 1.4, opticalDepth);
    let abyssRamp = smoothstep(shelfSpan * 0.85, shelfSpan * 3.0, opticalDepth);
    let shelfColumn = mix(U.uShallowC * (0.86 + U.uDay * 0.28),
      U.uShelfC * (0.74 + U.uDay * 0.34), innerShelf);
    let abyssColumn = U.uDeepC * (0.76 + U.uDay * 0.38) * mix(1.0, 0.78, abyssRamp);
    let waterScatter = mix(shelfColumn, abyssColumn, outerShelf);
    diffuseColor = vec4f(seabed * bodyTransmit + waterScatter * (1.0 - bodyTransmit), diffuseColor.a);
    let authoredDepthColor = mix(shelfColumn, abyssColumn, outerShelf);
    diffuseColor = vec4f(mix(diffuseColor.rgb, authoredDepthColor,
      0.22 + outerShelf * 0.42), diffuseColor.a);
    // Looking down through a clear shelf retains its bright water column;
    // at grazing angles the body darkens before Fresnel sky reflection
    // takes over in emissivemap_fragment.
    diffuseColor = vec4f(diffuseColor.rgb * (mix(0.76, 1.06, smoothstep(0.16, 0.78, viewCos))), diffuseColor.a);
    diffuseColor = vec4f(diffuseColor.rgb * (0.88 + smallDetail * 0.18), diffuseColor.a);
    // Approximate unresolved facet skylight below the specular lobe.
    let facetLight = clamp(0.12 + smallDetail * 0.7
      + detailSample.g * 0.34
      + dot(gWaterMacroSlope, vec2f(0.71, -0.49)) * 0.16, 0.0, 1.0);
    gWaterFacetLight = facetLight;
    diffuseColor = vec4f(mix(diffuseColor.rgb * vec3f(0.77, 0.88, 0.94),
      diffuseColor.rgb * vec3f(1.12, 1.1, 1.03), facetLight), diffuseColor.a);
    let shoreFade = 1.0 - smoothstep(1800.0, 11500.0, viewDist);
    var shoreFoam: f32 = 0.0;
    let crestHeight = smoothstep(0.0, 0.12,
      vWaveHeight / max(U.uOceanHeight, 0.25));
    gWaterCrest = crestHeight;
    let macroSlopeLen = length(gWaterMacroSlope);
    let needAlongShore = (dep < 24.0 && shoreFade > 0.001)
      || (crestHeight > 0.001 && macroSlopeLen > 0.035 && dep > 5.0)${tidal ? ' || true' : ''};
    var alongShoreBreak = 0.5;
    if (needAlongShore) {
      alongShoreBreak = oceanShore(vOceanRelative, vec2f(U.uTime * 0.032, -U.uTime * 0.024));
    }
    if (dep < 24.0 && shoreFade > 0.001) {
      let shoreCoordinates = oceanShorePhase(vOceanRelative, vec2f(0.0, U.uTime * 0.37 / 6.28318530718));
      let shoreWarp = (alongShoreBreak - 0.5) * 3.4
        + sin(shoreCoordinates.x * 6.28318530718) * 1.15
        + sin(shoreCoordinates.y * 6.28318530718) * 0.85;
      let shorePhase = sqrt(max(dep, 0.08)) * 3.35 - U.uTime * 1.75 + shoreWarp;
      let waveLine = sin(shorePhase);
      let shoreBand = pow(1.0 - smoothstep(0.12, 22.0, dep), 0.82);
      let poreBreak = mix(0.68, smoothstep(0.32, 0.72, smallDetail),
        1.0 - smoothstep(1.0, 9.0, opticalFootprint));
      let alongBreak = smoothstep(0.28, 0.76, alongShoreBreak);
      let breakingCrest = smoothstep(0.42, 0.90, waveLine) * poreBreak;
      let trailingLace = smoothstep(0.08, 0.62, sin(shorePhase - 0.52))
        * (1.0 - smoothstep(0.8, 12.0, dep)) * poreBreak * 0.34;
      let swashNoise = smoothstep(0.40, 0.75,
        alongShoreBreak * 0.62
        + (sin(shorePhase * 0.65 + (alongShoreBreak - 0.5) * 2.2) * 0.5 + 0.5) * 0.44);
      let swashRibbon = (1.0 - smoothstep(0.03, 2.2, dep))
        * swashNoise * U.uFoamK * 0.40;
      shoreFoam = ((shoreBand * breakingCrest + trailingLace)
        * (0.36 + alongBreak * 0.64) * U.uFoamK * 0.82
        + swashRibbon) * shoreFade;
    }
    var openWhitecap: f32 = 0.0;
    var langmuirStreak: f32 = 0.0;
    let seaEnergy = smoothstep(0.9, 4.8, U.uOceanHeight);
    if (crestHeight > 0.001 && macroSlopeLen > 0.025 && dep > 4.0) {
      let foamPoreUv = oceanCapillary(vOceanRelative + localUp * vWaveHeight,
        vec2f(U.uTime * 0.08, -U.uTime * 0.055));
      let foamPore = textureSample(uDetailTex, uDetailTexSampler, foamPoreUv).rg;
      let resolvedPores = smoothstep(0.40, 0.60, foamPore.x * 0.58 + foamPore.y * 0.42);
      let crestSlopeGate = smoothstep(0.025, 0.095, macroSlopeLen);
      let detailGate = smoothstep(U.uWaterWhitecap.y, U.uWaterWhitecap.y + 0.28,
        smallDetail * 0.65 + alongShoreBreak * 0.35);
      openWhitecap = crestHeight * resolvedPores * crestSlopeGate
        * smoothstep(4.0, 26.0, dep) * detailGate
        * U.uFoamK * U.uWaterWhitecap.x * 0.58;
      // Trailing aerated foam lace sliding down steep storm wave backs
      let spumeTail = smoothstep(0.05, 0.16, macroSlopeLen)
        * smoothstep(0.48, 0.80, foamPore.y)
        * smoothstep(8.0, 42.0, dep) * seaEnergy * U.uWaterWhitecap.x * 0.24;
      openWhitecap = max(openWhitecap, spumeTail * crestHeight);
    }
    // Wind-aligned Langmuir foam lanes on energetic / stormy seas
    if (U.uWaterLangmuir > 0.02 && dep > 6.0 && viewDist < 9000.0 && vWaveNear > 0.01) {
      let langFade = (1.0 - smoothstep(2600.0, 9000.0, viewDist))
        * smoothstep(6.0, 32.0, dep) * (0.28 + 0.72 * seaEnergy) * vWaveNear;
      if (langFade > 0.002) {
        let windAxis = U.uOceanModes[0].xyz - localUp * dot(U.uOceanModes[0].xyz, localUp);
        let windAxisLen = length(windAxis);
        let wDir = select(localT, (windAxis / windAxisLen), windAxisLen > 1e-4);
        let wSide = cross(localUp, wDir);
        let wPos = vOceanRelative + localUp * vWaveHeight;
        let lUv = vec2f(dot(wPos, wDir) * 0.0042 - U.uTime * 0.014,
          dot(wPos, wSide) * 0.029);
        let lWarp = (textureSample(uDetailTex, uDetailTexSampler, lUv * 0.45 + vec2f(0.19, 0.43)).r - 0.5) * 0.32;
        let laneA = textureSample(uDetailTex, uDetailTexSampler, vec2f(lUv.x, lUv.y + lWarp)).g;
        let laneB = textureSample(uDetailTex, uDetailTexSampler, vec2f(lUv.x * 1.9 + 0.31, lUv.y * 2.1 - lWarp)).r;
        let laneSharp = smoothstep(0.60, 0.86, laneA * 0.62 + laneB * 0.38);
        langmuirStreak = laneSharp * smoothstep(0.32, 0.78, smallDetail)
          * U.uWaterLangmuir * langFade * 0.42;
      }
    }
    gWaterLangmuir = langmuirStreak;
${tidal ? /* wgsl */`
    let tidalFoamSample = oceanTidalEvent(vOceanRelative, dep);
    let crestFraction = tidalFoamSample.x / max(1.0, U.uTidalShape.x);
    let tidalCrestFoam = smoothstep(0.62, 0.92, crestFraction)
      * smoothstep(0.38, 0.68, smallDetail * 0.6 + alongShoreBreak * 0.4);
    openWhitecap += tidalCrestFoam * 0.78;
` : ''}

    var wakeFoam: f32 = 0.0;
    if (U.uRippleCount > 0 && viewDist < 4500.0) {
      for (var i: i32 = 0; i < 12; i++) {
        if (i >= U.uRippleCount) { break; }
        let ripplePosition = textureLoad(uRippleTex, vec2i(i, 0), 0).xyz;
        let rd = textureLoad(uRippleTex, vec2i(i, 1), 0);
        if (rd.z <= 0.001) { continue; }
        let rdir = textureLoad(uRippleTex, vec2i(i, 2), 0);
        let delta = vOceanRelative - ripplePosition;
        let planar = vec2f(dot(delta, localT), dot(delta, localB));
        let dist = max(length(planar), 0.05);
        let ring = dist - rd.x * rd.y;
        let impactEnvelope = exp(-abs(ring) * 0.24 - rd.x * 0.42) * rd.z;
        let impactCore = exp(-dist * 0.45 - rd.x * 0.95) * rd.z * 0.85;
        let impactFoam = ((0.35 + 0.65 * max(0.0, sin(ring * 1.45)))
          * impactEnvelope + impactCore) * rd.w * 1.35;
        let wakeAxis = normalize(rdir.xyz - localUp * dot(rdir.xyz, localUp)
          + localT * 0.0001);
        let wakeSide = normalize(cross(localUp, wakeAxis));
        let along = dot(delta, wakeAxis);
        let lateral = dot(delta, wakeSide);
        if (rdir.w > 0.5 && !oceanWakeAlongSupport(along, rd.x, rd.y)) { continue; }
        let packet = oceanWakePacket(along, lateral, rd.x, rd.y, rd.z);
        let trailDistance = packet.trailDistance;
        let armEnvelope = packet.armEnvelope;
        let armCore = packet.coreEnvelope;
        let centreEnvelope = packet.centerEnvelope;
        let shoulderPhase = sin(trailDistance * 0.27 - rd.x * 3.1
          + abs(lateral) * 0.09 + sign(lateral) * 1.37) * 0.5 + 0.5;
        // Both divergent pressure shoulders must survive, while their
        // crests still break into unequal packets instead of two rails.
        let wakeBreak = waterFbm2(vec2f(trailDistance * 0.055,
          lateral * 0.095) + vec2f(rd.x * 0.23, -rd.x * 0.17));
        let shoulderBreak = smoothstep(0.40, 0.72,
          shoulderPhase * 0.43 + wakeBreak * 0.57);
        let sternWash = centreEnvelope;
        let wedgeHalfWidth = packet.armCenter;
        let insideWedge = 1.0 - smoothstep(wedgeHalfWidth - 2.0,
          wedgeHalfWidth + 3.0, abs(lateral));
        let transverseCrest = pow(max(0.0,
          sin(trailDistance * 0.31 + abs(lateral) * 0.085 - rd.x * 2.4)), 2.0)
          * insideWedge * packet.envelope
          * smoothstep(0.45, 0.75, wakeBreak);
        // A dim continuous pressure shoulder carries the V from the
        // stern; stochastic breaking rides on top. Previously almost all
        // visible energy lived in shoulderBreak, creating detached stamps.
        let directionalFoam = (armEnvelope * (0.16 + shoulderBreak * 2.05)
          + armCore * shoulderBreak * 0.72
          + transverseCrest * 0.62
          + centreEnvelope * (0.14 + smallDetail * 0.24)
          + sternWash * 0.26) * rd.w * 1.05;
        // A hull emits several overlapping pressure samples. Summing all
        // of them filled the Kelvin wedge into a flat grey slab before
        // either divergent shoulder could read. The physical surface at
        // a pixel is owned by the strongest breaking event instead.
        wakeFoam = max(wakeFoam,
          mix(impactFoam, directionalFoam, step(0.5, rdir.w)));
      }
    }
    gWaterWakeFoam = clamp(wakeFoam, 0.0, 0.78);
    gWaterFoam = clamp(shoreFoam * 0.92 + openWhitecap + langmuirStreak + wakeFoam, 0.0, 0.96);
    let foamAlbedo = mix(vec3f(0.93, 0.97, 0.99),
      normalize(max(U.uShallowC, vec3f(0.02))) * 0.95, 0.16);
    diffuseColor = vec4f(mix(diffuseColor.rgb, foamAlbedo, gWaterFoam * 0.92), diffuseColor.a);
    let cloud = waterCloud(vLocalPos);
    gWaterCloud = cloud;
    // Preserve a coherent water surface while allowing the actual shelf
    // geometry to read through clear shallows. Deep water is fully
    // opaque; foam locally restores full coverage. Underwater ceiling
    // (!gl_FrontFacing) renders Snell's window + TIR as an opaque boundary.
    let interfaceFresnel = 0.0201 + 0.9799 * pow(1.0 - viewCos, 5.0);
    let transmittedEnergy = dot(transmission, vec3f(0.2126, 0.7152, 0.0722));
    let alphaFloor = mix(0.10, 0.18, farBathymetry);
    if (frontFacing) {
      diffuseColor.a = clamp(1.0 - transmittedEnergy * (1.0 - interfaceFresnel), alphaFloor, 1.0);
      diffuseColor.a = mix(diffuseColor.a, 1.0, gWaterFoam) * edgeCoverage;
    } else {
      diffuseColor = vec4f(diffuseColor.rgb * (0.12), diffuseColor.a);
      diffuseColor.a = 0.97;
    }
    let distanceRough = smoothstep(2.0, 32.0, opticalFootprint) * 0.12;
    gWaterRoughness = clamp(0.044 + (1.0 - smallDetail) * 0.082 + distanceRough
      + gWaterFoam * 0.50 + cloud * 0.05, 0.038, 0.78);
  }
  var roughnessFactor: f32 = U.roughness;
  roughnessFactor = gWaterRoughness;
  let metalnessFactor = U.metalness;
  let faceDirection = select(-1.0, 1.0, frontFacing);
  var normal: vec3f = normalize(vNormal);
  normal *= faceDirection;
  let nonPerturbedNormal = normal;
  {
    let upL = normalize(vLocalPos);
    let tanL = normalize(cross(upL, select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(upL.y) < 0.92)));
    let bitL = cross(upL, tanL);
    // The stochastic fBm channels are unrelated slope axes. Keeping the
    // normal field noise-owned removes the perspective-compressed sine
    // rails that previously read as a brushed-metal plane. Cross-fade
    // scales smoothly with pixelFootprint so total wave slope stays
    // fluid and liquid at every altitude rather than stacking.
    // Keep micro-normals smoothly liquid so wave backs never spike into
    // dark black facets or reveal a circular near-patch seam.
    var g: vec2f = (gWaterDetail - 0.5) * 0.68 * U.uWaterOpticsParams.z;
    let pixelFootprint = max(length(dpdx(vOceanRelative)), length(dpdy(vOceanRelative)));
    g *= (1.0 - smoothstep(3.0, 26.0, pixelFootprint)) * vWaveNear;
    let capFade = (1.0 - smoothstep(0.35, 4.2, pixelFootprint)) * vWaveNear;
    if (capFade > 0.001) {
      let capillaryUv = oceanCapillary(vOceanRelative, vec2f(U.uTime * 0.42, -U.uTime * 0.29));
      let capillary = textureSample(uDetailTex, uDetailTexSampler, capillaryUv).rg - 0.5;
      let fineCapUv = mat2x2f(0.8, -0.6, 0.6, 0.8) * capillaryUv * 2.05 + vec2f(-U.uTime * 0.31, U.uTime * 0.38);
      let fineCap = textureSample(uDetailTex, uDetailTexSampler, fineCapUv).rg - 0.5;
      let fineFade = 1.0 - smoothstep(0.08, 1.1, pixelFootprint);
      g += (capillary * 0.26 + fineCap * 0.16 * fineFade) * U.uWaterOpticsParams.z * capFade;
    }
    if (pixelFootprint < 110.0 && vWaveNear > 0.001) {
      let mesoUv0 = vec2f(dot(vOceanRelative, vec3f(-0.4119600418138221, 0.7929230901901966, -0.44895645333593726)),
        dot(vOceanRelative, vec3f(0.8961802980157306, 0.2634796293044786, -0.35698649608915256))) * 0.014
        + U.uMesoOffsets.xy + vec2f(U.uTime * 0.052, -U.uTime * 0.036);
      let mesoUv1 = vec2f(dot(vOceanRelative, vec3f(0.6181641443733902, -0.34109057157172507, 0.7081880488937868)),
        dot(vOceanRelative, vec3f(-0.42854161037732325, 0.609037605185278, 0.6674018906516463))) * 0.0055
        + U.uMesoOffsets.zw + vec2f(-U.uTime * 0.034, U.uTime * 0.026);
      let meso0 = textureSample(uDetailTex, uDetailTexSampler, mesoUv0).rg - 0.5;
      let meso1 = textureSample(uDetailTex, uDetailTexSampler, mesoUv1).rg - 0.5;
      let mesoFade0 = mix(0.24, 0.42, smoothstep(1.5, 8.0, pixelFootprint))
        * (1.0 - smoothstep(12.0, 48.0, pixelFootprint));
      let mesoFade1 = mix(0.14, 0.36, smoothstep(5.0, 22.0, pixelFootprint))
        * (1.0 - smoothstep(26.0, 105.0, pixelFootprint));
      g += (meso0 * mesoFade0 + meso1 * mesoFade1) * gWaterShoalMask * vWaveNear;
    }
    if (U.uRippleCount > 0 && length(vViewPosition) < 4500.0) {
      for (var i: i32 = 0; i < 12; i++) {
        if (i >= U.uRippleCount) { break; }
        let ripplePosition = textureLoad(uRippleTex, vec2i(i, 0), 0).xyz;
        let rd = textureLoad(uRippleTex, vec2i(i, 1), 0);
        if (rd.z <= 0.001) { continue; }
        let rdir = textureLoad(uRippleTex, vec2i(i, 2), 0);
        let delta = vOceanRelative - ripplePosition;
        let planar = vec2f(dot(delta, tanL), dot(delta, bitL));
        let dist = max(length(planar), 0.05);
        let ring = dist - rd.x * rd.y;
        let impactEnvelope = exp(-abs(ring) * 0.24 - rd.x * 0.42) * rd.z;
        let impactGradient = planar / dist * cos(ring * 1.4) * impactEnvelope * 0.72;
        let wakeAxis = normalize(rdir.xyz - upL * dot(rdir.xyz, upL)
          + tanL * 0.0001);
        let wakeSide = normalize(cross(upL, wakeAxis));
        let along = dot(delta, wakeAxis);
        let lateral = dot(delta, wakeSide);
        if (rdir.w > 0.5 && !oceanWakeAlongSupport(along, rd.x, rd.y)) { continue; }
        let packet = oceanWakePacket(along, lateral, rd.x, rd.y, rd.z);
        let trailDistance = packet.trailDistance;
        let armDistance = packet.armDistance;
        let armEnvelope = packet.armEnvelope;
        let centreEnvelope = packet.centerEnvelope;
        let armOscillation = cos(armDistance * 2.1 - rd.x * 4.2);
        let packetBreak = smoothstep(0.34, 0.72,
          waterFbm2(vec2f(trailDistance * 0.052 + rd.x * 0.19,
          lateral * 0.087 - rd.x * 0.13)));
        let wakeGradientObject = wakeSide * sign(lateral) * armOscillation
          * armEnvelope * mix(0.036, 0.115, packetBreak)
          - wakeAxis * centreEnvelope * (0.014 + packetBreak * 0.026);
        let wakeGradient = vec2f(dot(wakeGradientObject, tanL),
          dot(wakeGradientObject, bitL));
        g += mix(impactGradient * 1.18, wakeGradient, step(0.5, rdir.w));
      }
    }
    let opticalSwellBoost = mix(1.0, clamp(1.22 * U.uWaterOpticsParams.w, 1.0, 1.78),
      vWaveNear * (1.0 - smoothstep(35.0, 260.0, pixelFootprint)));
    var finalSlope: vec2f = gWaterMacroSlope * opticalSwellBoost + g * 0.34;
    let slopeMag = length(finalSlope);
    if (slopeMag > 0.68) { finalSlope *= 0.68 / slopeMag; }
    normal = normalize(normal
      - vWaveT * finalSlope.x
      - vWaveB * finalSlope.y);
  }
  {
    let viewDir = normalize(vViewPosition);
    let sunDirV = normalize(vSunDirView);
    let waveUp = normalize(vWaveUp);
    let sunTrans = surfaceStellarTransmission(normalize(U.uSurfaceViewToLocal * vSunDirView));
    let underN = normalize(normal);
    let refrSkyDir = normalize(mix(waveUp, -viewDir + underN * 0.36, 0.58));
    var reflectionDir: vec3f = reflect(-viewDir, normal);
    // Prevent steep wave backs from reflecting below-horizon darkness
    let reflUp = dot(reflectionDir, waveUp);
    if (reflUp < 0.035) {
      reflectionDir = normalize(reflectionDir + waveUp * (0.045 - reflUp));
    }
    // Single shared surfaceWaterReflectedSky call for both above-water
    // reflection and underwater Snell's window (prevents 2x FXC inlining).
    let skySampleDir = select(refrSkyDir, reflectionDir, frontFacing);
    let skySampleRough = select(0.08, gWaterRoughness, frontFacing);
    let skyHeight = clamp(dot(skySampleDir, waveUp), 0.0, 1.0);
    let cloud = gWaterCloud;
    var sampledSky: vec3f = mix(U.uSkyHorizon, U.uSkyZenith, sqrt(skyHeight));
    if (frontFacing) {
      sampledSky = mix(sampledSky, vec3f(0.46, 0.5, 0.56)
        * (0.22 + U.uDay * 0.62), cloud * 0.62);
    }
    sampledSky = surfaceWaterReflectedSky(
      vLocalPos,
      normalize(U.uSurfaceViewToLocal * skySampleDir),
      skySampleRough,
      cloud,
      sampledSky
      );
    if (!frontFacing) {
      // Physical underwater ceiling optics: Snell's window refraction cone
      // (~48.6 deg for water IOR 1.333) surrounded by abyssal Total Internal Reflection.
      let cosUnder = clamp(dot(underN, viewDir), 0.0, 1.0);
      let snellWindow = smoothstep(0.54, 0.72, cosUnder);
      let criticalRing = exp(-pow((cosUnder - 0.645) / 0.062, 2.0));
      let refrSunDot = max(dot(refrSkyDir, sunDirV), 0.0);
      let sunOverhead = U.uSunColor * (pow(refrSunDot, 38.0) * 1.85 + pow(refrSunDot, 4.5) * 0.38)
        * min(U.uSunEnergy, 1.6) * sunTrans;
      // Dancing underside wave caustic sparkle inside the window
      let underRipple = smoothstep(0.45, 0.85, gWaterFacetLight) * (0.25 + 0.75 * U.uDay);
      let windowCol = (sampledSky * (0.72 + 0.45 * U.uDay) + sunOverhead)
        * (0.84 + 0.36 * underRipple);
      // Total Internal Reflection outside Snell's window reflects the deep column
      let tirCol = mix(U.uDeepC * 0.52, U.uWaterUnderScatter * 0.38,
        clamp(gWaterFacetLight * 0.65 + 0.2, 0.0, 1.0)) * (0.18 + 0.82 * U.uDay);
      // Silvery-cyan dispersion shimmer along the critical-angle ring
      let rimCol = mix(U.uWaterSssColor, vec3f(0.62, 0.92, 1.0), 0.5)
        * criticalRing * (0.16 + 0.40 * U.uDay) * (0.65 + 0.6 * gWaterFacetLight);
      totalEmissiveRadiance += mix(tirCol, windowCol, snellWindow) + rimCol;
    } else {
      let ndv = clamp(abs(dot(normal, viewDir)), 0.0, 1.0);
      let fresnelRaw = 0.0201 + 0.9799 * pow(1.0 - ndv, 5.0);
      let fresnel = clamp(fresnelRaw * U.uWaterOpticsParams.y, 0.0, 0.96);
      diffuseColor = vec4f(diffuseColor.rgb * (mix(1.0 - fresnel * 0.64, 1.0, gWaterFoam)), diffuseColor.a);
      let reflectedSky = sampledSky;
      let sunDot = max(dot(reflectionDir, sunDirV), 0.0);
      var glitterField = 0.5;
      if (sunDot > 0.008 || (U.uSunset > 1e-3 && sunDot > 1e-4)) {
        glitterField = oceanGlitter(vOceanRelative, vec2f(U.uTime * 0.16, -U.uTime * 0.11));
      }
      let glitterBreak = 0.12 + 0.88 * smoothstep(0.45, 0.79,
        glitterField * 0.72 + gWaterFacetLight * 0.28);
      let glintPower = mix(1550.0, 200.0, gWaterRoughness) * U.uWaterOpticsParams.x;
      let broadPower = mix(105.0, 22.0, gWaterRoughness);
      var sunGlint = 0.0;
      if (sunDot > 1e-5) {
        sunGlint = (pow(sunDot, glintPower) * mix(0.92, 0.30, gWaterRoughness) * glitterBreak
          + pow(sunDot, broadPower) * 0.09 * smoothstep(0.42, 0.84, glitterField))
          * min(U.uSunEnergy, 1.6);
      }
      let secondDot = max(dot(reflectionDir,
        normalize(vSecondarySunDirView)), 0.0);
      var secondGlint = 0.0;
      if (secondDot > 1e-5 && U.uSecondarySunEnergy > 1e-5) {
        secondGlint = pow(secondDot, glintPower) * mix(0.58, 0.20, gWaterRoughness) * min(U.uSecondarySunEnergy, 1.6);
      }
      totalEmissiveRadiance += reflectedSky
        * (0.022 + gWaterShallow * 0.024
        + fresnel * mix(0.46, 0.82, max(U.uDay, U.uSunset * 0.88)))
        * (1.0 - gWaterFoam * 0.74);
      // Rich upward internal ocean scatter keeps wave troughs luminous
      // jewel-blue/emerald rather than muddy black when tilted away from sun.
      let bodyUpScatter = mix(U.uDeepC, U.uShelfC, clamp(gWaterShallow * 0.75 + 0.25, 0.0, 1.0));
      totalEmissiveRadiance += bodyUpScatter * (0.055 + 0.065 * U.uDay)
        * (1.0 - fresnel * 0.55) * (1.0 - gWaterFoam * 0.85);
      // Physical backlit wave-crest subsurface scattering (SSS): sunlight
      // transmits through thin raised wave crests toward the camera, tinted
      // by the planet's sea-state archetype and modulated by clouds & ring shadows.
      let crestSlope = smoothstep(0.035, 0.18, length(gWaterMacroSlope));
      let subsurfaceWave = clamp(gWaterCrest * 0.85 + crestSlope * 0.55 + gWaterShallow * 0.55, 0.0, 1.0);
      let sssHalf = normalize(-sunDirV + normal * 0.42);
      let crestBacklight = pow(clamp(dot(viewDir, sssHalf), 0.0, 1.0), 2.8) * 0.95
        + max(0.0, dot(normal, sunDirV)) * 0.28;
      let sssTint = mix(U.uWaterSssColor, U.uShallowC * 1.15, gWaterShallow * 0.48);
      totalEmissiveRadiance += sssTint * U.uWaterSssStrength
        * (0.018 + subsurfaceWave * mix(0.055, 0.36, vWaveNear) * (0.26 + crestBacklight * (0.55 + gWaterFacetLight * 0.45)))
        * (0.14 + U.uDay * 0.86)
        * mix(vec3f(0.38), sunTrans, 0.76)
        * (1.0 - gWaterFoam * 0.84);
      // The broad low-sun lobe stays chromatic while the much narrower
      // solar core remains bright. Separating them avoids a clipped white
      // pillar and preserves the warm path across individual wave facets.
      var warmPath = 0.0;
      if (sunDot > 1e-5 && U.uSunset > 1e-4) {
        warmPath = (pow(sunDot, mix(18.0, 5.0, gWaterRoughness)) * 0.34 * glitterBreak
          + pow(sunDot, 2.4) * 0.038 * smoothstep(0.38, 0.78, glitterField)) * U.uSunset;
      }
      let reflectedSunColor = mix(U.uSunColor, vec3f(1.0, 0.12, 0.018),
        U.uSunset * 0.9);
      sunGlint *= mix(1.0, 0.012, U.uSunset);
      if (sunGlint + warmPath > 1e-6) {
        totalEmissiveRadiance += reflectedSunColor * (sunGlint + warmPath) * sunTrans;
      }
      if (secondGlint > 1e-6) {
        totalEmissiveRadiance += U.uSecondarySunColor * secondGlint
          * surfaceStellarTransmission(normalize(U.uSurfaceViewToLocal * vSecondarySunDirView));
      }
      totalEmissiveRadiance += vec3f(0.38, 0.46, 0.52)
        * gWaterFoam * (0.05 + 0.065 * U.uDay);
      // Aerated wake water remains bright even when it interrupts a dark
      // reflection. Keeping this separate from generic shore foam makes
      // the two Kelvin shoulders legible in a normal chase camera.
      totalEmissiveRadiance += vec3f(0.62, 0.72, 0.78)
        * gWaterWakeFoam * (0.08 + 0.07 * U.uDay);
      // Organisms respond to local agitation, not a uniformly emissive
      // planet. Daylight overwhelms the faint glow; breaking crests,
      // plankton lanes and vessel disturbance reveal luminous trails after dusk.
      let biologicalAgitation = clamp(gWaterFoam * 0.72
        + gWaterWakeFoam * 2.4
        + gWaterLangmuir * 1.15
        + smoothstep(0.05, 0.20, length(gWaterMacroSlope)) * 0.42, 0.0, 1.0);
      let biologicalNight = 1.0 - smoothstep(0.0, 0.22, U.uDay);
      totalEmissiveRadiance += U.uWaterBiolumColor
        * U.uBiologicalActivity * biologicalAgitation * biologicalNight * 2.45;
    }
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

  let specularIntensityFactor = U.specularIntensity;
  let specularColorFactor = U.specularColor;
  material.specularF90 = mix(specularIntensityFactor, 1.0, metalnessFactor);
  material.specularColor = min(pow2((U.ior - 1.0) / (U.ior + 1.0)) * specularColorFactor, vec3f(1.0)) * specularIntensityFactor;
  material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);

${SURFACE_LIGHTING_WGSL}
  var fragColor = vec4f(outgoingLight, diffuseColor.a);
  if (U.fog > 0.5) { fragColor = vec4f(applyFog(fragColor.rgb, in.vFogDepth), fragColor.a); }
  return fragColor;
}
`;

export const portOceanMaterial = worldMaterialPort(function (material) {
  if (!material.userData.waterUniforms) return material;
  const emissive = material.emissive.clone();
  const tidal = Boolean(material.userData.oceanTidalField);
  material.userData.wgslWorld = {
    code: THREE_LIGHTING_WGSL + bindings + SURFACE_ATMOSPHERE_WGSL
      + (tidal ? tidalEvent : ordinaryEvent) + oceanWGSL(tidal),
    attributes: [['position'], ['normal'], ['aLocal'], ['aDepth'], ['aPositionDelta'],
      ['aNormalDelta'], ['aDepthDelta'], ['aLodMorph'], ['aNearPatchPass'], ['aWaterCell']],
    layout: OCEAN_LAYOUT,
    // The rebased ocean frame and ripple atlas belong to the camera and
    // planet. Patch selection, LOD morph and cell size come from vertices.
    bindingScope: 'pass',
    textures,
    firstDrawRequired: true,
    chunkBundles: true,
    phase: 'transparent',
    state: { blend: 'alpha', depthWrite: true, cullMode: 'none' },
    temporalWater: true,
    onCompile(mat, renderer) {
      const { uniforms } = runOnBeforeCompile(mat, renderer);
      mat.userData.wgslWorld.uniforms = {
        ...uniforms,
        ...surfaceLutUniforms(uniforms),
        diffuse: { get value() { return mat.color; } },
        opacity: { get value() { return mat.opacity; } },
        emissive: { get value() { return emissive.copy(mat.emissive).multiplyScalar(mat.emissiveIntensity); } },
        roughness: { get value() { return mat.roughness; } },
        metalness: { get value() { return mat.metalness; } },
        ior: { get value() { return mat.ior; } },
        specularIntensity: { get value() { return mat.specularIntensity; } },
        specularColor: { get value() { return mat.specularColor; } },
        fog: { get value() { return mat.fog ? 1 : 0; } },
      };
    },
  };
  return material;
}, { userData: ['waterUniforms', 'oceanWaveField', 'oceanTidalField', 'oceanSamplingAnchor', 'oceanState'] });
