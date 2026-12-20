import { Vector2, Vector4 } from 'three';
import { GRID_MORPH } from '../grid-morph.js';
import { weatherFilm } from '../../../weather/precipitation.js';
import { rainFilmWGSL } from './rain-film-wgsl.js';
// applyWaterWaves, MeshPhysicalMaterial. Translation sources: water-regional-
// wave-field ordinary and tidal .active.vert/.active.frag.
// Capture with tools/webgpu-world/capture-programs.js water-regional ocean-<view>.
// The closed, double-sided surface uses signed vertex bathymetry and procedural
// sky reflection. Transparency blends over the opaque scene with depth writes.
// None of the captured programs sample scene colour, depth or a PMREM.
import { worldMaterialPort } from '../../registry.js';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';
import { SURFACE_LAYOUT, SURFACE_ATMOSPHERE_WGSL, SURFACE_LIGHTING_WGSL, surfaceLutUniforms } from './surface-atmosphere-wgsl.js';

const OCEAN_LAYOUT = [
  ['uFilm', 'vec4f'], ['uDeckEye', 'vec4f'], ['uDeckShell', 'vec2f'],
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
  ['uWaterCloudR', 'f32'], ['uWindRows', 'array<vec4f, 36>'],
  ['uShoreU', 'vec4f'], ['uShoreV', 'vec4f'], ['uShoreTint', 'vec3f'],
  ['uWaterSssColor', 'vec3f'], ['uWaterSssStrength', 'f32'],
  ['uWaterLangmuir', 'f32'], ['uWaterWhitecap', 'vec2f'],
  ['uWaterOpticsParams', 'vec4f'], ['uWaterBiolumColor', 'vec3f'],
  ['uWaterUnderScatter', 'vec3f'], ['uSkyZenith', 'vec3f'],
  ['uSkyHorizon', 'vec3f'], ['uDay', 'f32'],
  ['uSunset', 'f32'], ['uSunColor', 'vec3f'],
  ['uSunEnergy', 'f32'], ['uSecondarySunColor', 'vec3f'],
  ['uSecondarySunEnergy', 'f32'], ['uCloudK', 'f32'],
  ['uCloudMat', 'mat3x3f'], ['uRippleCount', 'i32'],
  ['uRippleLow', 'vec3f'], ['uRippleHigh', 'vec3f'],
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
  { binding: 10, uniform: 'uWindSea', sampler: { binding: 11 } },
  { binding: 14, uniform: 'uDeck', kind: '3d', sampler: { binding: 15 } },
  { binding: 12, uniform: 'uShoreHeight', sampler: { binding: 13 } },
];
const bindings = 'struct OceanUniforms {\n'
  + OCEAN_LAYOUT.map(([name, type]) => `  ${name}: ${type},`).join('\n')
  + '\n}\n@group(2) @binding(0) var<uniform> U: OceanUniforms;\n'
  + textures.map(({ binding, uniform, sampler, kind }) => `@group(2) @binding(${binding}) var ${uniform}: texture_${kind || '2d'}<f32>;`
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
    let sn = sin(phase);
    let cs = cos(phase);
    let height = sn * (fundamental + 2.0 * harmonic * cs);
    let slope = mode.w * (fundamental * cs + 2.0 * harmonic * (2.0 * cs * cs - 1.0));
    result += vec4f(height, mode.xyz * slope) * U.uOceanPhases[i].y;
  }
  result *= U.uOceanNormalization;
  let skew = 0.48 * smoothstep(8.0, 38.0, U.uOceanHeight);
  let tail = min(0.0, result.x + 0.75);
  let mean = 0.0625 * oceanWaveFilter(U.uOceanModes[0].w, footprint);
  let gradient = result.yzw * (1.0 + 2.0 * skew * max(-0.75, result.x));
  let height = result.x + skew * (result.x * result.x - tail * tail - mean);
  return vec4f(height, gradient) * max(0.0, U.uOceanHeight);
}

fn synopticCoverage(encoded: f32, transitionWidth: f32) -> f32 {
  return smoothstep(-transitionWidth, transitionWidth, (encoded - 0.5) * 4.0);
}
var<private> gWaterFoam: f32 = 0.0;
var<private> gWaterWakeFoam: f32 = 0.0;
var<private> gWaterLangmuir: f32 = 0.0;
var<private> gWaterRoughness: f32 = 0.16;
var<private> gWaterWind: vec2f = vec2f(0.0);
var<private> gWaterWash: vec2f = vec2f(0.0);
var<private> gWaterMacroSlope: vec2f = vec2f(0.0);
var<private> gWaterShallow: f32 = 0.0;
var<private> gWaterFacetLight: f32 = 0.5;
var<private> gWaterCrest: f32 = 0.0;
var<private> gWaterShoalMask: f32 = 1.0;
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

// The first texel stores the head and chord length, the third the unit
// travel axis and 1 + travel time. Interpolate time along the swept hull,
// then expand two rolling shoulders around a low-pressure trough. Overlap
// the ends without adding the energy of coincident segments twice.
struct OceanWash {
  height: f32,
  gradient: vec3f,
  foam: f32,
  turbulence: f32,
}
fn oceanWash(point: vec3f, up: vec3f) -> OceanWash {
  var wash = OceanWash(0.0, vec3f(0.0), 0.0, 0.0);
  if (any(point < U.uRippleLow) || any(point > U.uRippleHigh)) { return wash; }
  var strongest = 0.0;
  for (var i: i32 = 0; i < 12; i++) {
    if (i >= U.uRippleCount) { break; }
    let head = textureLoad(uRippleTex, vec2i(i, 0), 0);
    let delta = point - head.xyz;
    if (dot(delta, delta) > (head.w + 420.0) * (head.w + 420.0)) { continue; }
    let rd = textureLoad(uRippleTex, vec2i(i, 1), 0);
    let travel = textureLoad(uRippleTex, vec2i(i, 2), 0);
    if (travel.w < 0.5) {
      let dist = max(length(delta), 0.05);
      let ring = dist - rd.x * rd.y;
      let envelope = exp(-abs(ring) * 0.24 - rd.x * 0.42) * rd.z;
      let core = exp(-dist * 0.45 - rd.x * 0.95) * rd.z * 0.85;
      wash.foam = max(wash.foam, ((0.35 + 0.65 * max(0.0, sin(ring * 1.45)))
        * envelope + core) * rd.w * 1.35);
      wash.gradient += delta / dist * cos(ring * 1.4) * envelope * 0.46;
      continue;
    }
    let along = -dot(delta, travel.xyz);
    let path = clamp(along, 0.0, head.w);
    let age = rd.x + path / max(head.w, 0.01) * (travel.w - 1.0);
    let gap = abs(along - path);
    if (gap > 9.0 + age * 3.0) { continue; }
    let side = cross(up, travel.xyz);
    let lateral = dot(delta, side);
    let radius = 6.4 + rd.y * age / (1.0 + 0.52 * age);
    let width = 3.1 + age * 2.65;
    let q = (abs(lateral) - radius) / width;
    if (q > 3.0) { continue; }
    let energy = rd.z * exp(-0.49 * age) * (1.0 - smoothstep(5.5, 8.0, age))
      * (1.0 - smoothstep(0.0, 9.0 + age * 3.0, gap));
    let bank = exp(-q * q);
    let inside = 1.0 - smoothstep(-1.5, 0.2, q);
    let coverage = energy * (bank + inside * 0.36);
    if (coverage <= strongest) { continue; }
    strongest = coverage;
    let trough = lateral / (radius * 0.72);
    let hollow = exp(-trough * trough);
    let roll = sin((radius - abs(lateral)) * 1.55 - age * 7.0);
    wash.height = (1.45 * bank - 0.84 * hollow) * energy;
    wash.gradient = side * energy * (sign(lateral) * bank * (-2.9 * q / width + 0.16 * roll)
      + 1.68 * trough * hollow / (radius * 0.72));
    wash.turbulence = energy * (0.66 * inside + bank);
    wash.foam = max(wash.foam, energy * rd.w * (bank * 1.28
      + inside * (0.12 + 0.26 * hollow + 0.105 * roll)));
  }
  return wash;
}

fn waterDetail(p: vec3f, scale: f32, drift: vec2f) -> vec2f {
  // Use the same rebased coordinates for the foam grain and swash.
  return vec2f(
    oceanDetailA(p, drift * 9.0),
    oceanDetailB(p, drift.yx * vec2f(-7.0, 11.0)));
}
// Recover the slope in body axes, not in the camera tangent frame. The
// convergence channel is signed so it vanishes when the band is unresolved.
fn windTrain(row: i32, point: vec3f, up: vec3f, footprint: f32) -> vec4f {
  let a = U.uWindRows[row];
  let b = U.uWindRows[row + 1];
  let uv = vec2f(dot(point, a.xyz) + a.w, dot(point, b.xyz) + b.w);
  let span = inverseSqrt(dot(a.xyz, a.xyz));
  let lod = log2(max(1.0, footprint * 208.0 / span));
  let axis = a.xyz * span;
  let across = b.xyz * span;
  let support = smoothstep(0.16, 0.88, abs(dot(cross(axis, across), up)));
  if (support <= 0.0) { return vec4f(0.0); }
  let wave = textureSampleLevel(uWindSea, uWindSeaSampler, uv, lod) - 0.5;
  return vec4f(axis * wave.x + across * wave.y, wave.z * 0.78 + wave.w * 0.45) * support;
}

fn windBand(row: i32, point: vec3f, up: vec3f, footprint: f32) -> vec4f {
  return windTrain(row, point, up, footprint)
    + windTrain(row + 2, point, up, footprint)
    + windTrain(row + 4, point, up, footprint);
}

// Transport energy from unresolved ripples to the sun lobe continuously.
// Large bands bend and break up the smaller ones instead of tracing the
// projection grid. Never phase-warp the contact solver's displaced geometry.
var<private> gWaterDrift: vec3f;
fn windSurface(point: vec3f, up: vec3f, footprint: f32) -> vec4f {
  let large = windBand(30, point, up, footprint);
  // Two independent long bands let the GPU overlap their reads.
  // Bend each pair of shorter bands together to limit dependent fetches.
  let banks = windBand(24, point, up, footprint);
  gWaterDrift = large.xyz * 126.0 + banks.xyz * 26.0;
  var sea = large * 0.135 + banks * 0.245;
  if (footprint < 34.0) {
    var warped = point + banks.xyz * 18.0 + large.xyz * 24.0;
    let chop = windBand(18, warped, up, footprint);
    sea += chop * (0.39 * (1.0 - smoothstep(17.0, 34.0, footprint)));
    if (footprint < 8.6) {
      warped = point + banks.xyz * 8.5 - large.xyz * 7.0;
      let shortSea = windBand(12, warped, up, footprint);
      sea += shortSea * (0.46 * (1.0 - smoothstep(5.0, 8.6, footprint)));
      if (footprint < 1.9) {
        warped = point + shortSea.xyz * 0.76 + chop.xyz * 0.95;
        let ripple = windBand(6, warped, up, footprint);
        sea += ripple * (0.41 * (1.0 - smoothstep(0.9, 1.9, footprint)));
        if (footprint < 0.42) {
          warped = point + shortSea.xyz * 0.3 - chop.xyz * 0.37;
          sea += (windBand(0, warped, up, footprint))
            * (0.35 * (1.0 - smoothstep(0.25, 0.42, footprint)));
        }
      }
    }
  }
  return sea;
}

// Several kilometres of wind shadow and sediment circulation. Coordinates
// are planet fixed, including when a near-mesh job is published mid-flight.
// Suppress projections seen edge-on so pigment in the gaps between
// cloud shadows never stretches into spokes. Normalize the weights by
// length to keep the variance of independent currents across seams.
fn currentLayer(p: vec3f, w: vec3f, shift: vec2f) -> vec2f {
  let x = textureSample(uDetailTex, uDetailTexSampler, p.yz + vec2f(0.23, -0.16) * p.x + shift).rg - 0.5;
  let y = textureSample(uDetailTex, uDetailTexSampler, p.zx + vec2f(-0.15, 0.21) * p.y + shift).rg - 0.5;
  let z = textureSample(uDetailTex, uDetailTexSampler, p.xy + vec2f(0.19, 0.24) * p.z + shift).rg - 0.5;
  return x * w.x + y * w.y + z * w.z;
}
fn waterMass(p: vec3f) -> vec2f {
  let w = normalize(p * p);
  let eddy = currentLayer(p * 0.0000064, w, vec2f(0.0));
  let drift = currentLayer(p * 0.000058, w, eddy * 1.65).gr;
  return clamp(eddy * 1.88 + drift * 1.36, vec2f(-1.0), vec2f(1.0));
}
// Trace low-elevation reflections against the actual signed water survey.
// Fade individual hits at the map edge so a recenter never paints a box.
fn shoreHorizon(ray: vec3f, elevation: f32, distanceToEye: f32) -> f32 {
  if (U.uShoreU.w < 0.5 || U.uNearPatchRadius <= 0.0 || elevation > 0.49
      || distanceToEye > 3400.0) { return 0.0; }
  let fromCenter = vOceanRelative + U.uOceanAnchorToPatch;
  let start = vec2f(dot(fromCenter, U.uShoreU.xyz), dot(fromCenter, U.uShoreV.xyz));
  let stepUV = vec2f(dot(ray, U.uShoreU.xyz), dot(ray, U.uShoreV.xyz));
  var reach = 24.0;
  var hit = 0.0;
  for (var j = 0; j < 6; j++) {
    let sampleUV = start + stepUV * reach;
    let extent = max(abs(sampleUV.x), abs(sampleUV.y));
    let edge = 1.0 - smoothstep(0.35, 0.5, extent);
    let encoded = textureSampleLevel(uShoreHeight, uShoreHeightSampler, sampleUV + 0.5, 0.0).r * 31.875;
    let excess = (encoded * encoded - 0.6) / reach - elevation;
    hit = max(hit, smoothstep(-0.006, 0.024, excess) * edge);
    reach *= 2.26;
  }
  return hit * (1.0 - smoothstep(0.25, 0.49, elevation))
    * (1.0 - smoothstep(1600.0, 3400.0, distanceToEye));
}
${rainFilmWGSL}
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
  var reflCloud = fallbackCloud;
  var gleam = 0.42;
  let offset = max(0.0, U.uWaterCloudR * U.uWaterCloudR - dot(localPos, localPos));
  let b = dot(localPos, rDir);
  let tCloud = sqrt(b * b + offset) - b;
  if (U.uDeckEye.w > 0.0 && tCloud < 52000.0 && length(vViewPosition) < 73000.0) {
    let pitch = 288.0 * U.uDeckEye.w;
    let extent = pitch * f32(textureDimensions(uDeck).x);
    var trans = 1.0;
    var light = 0.0;
    var trust = 0.0;
    for (var k = 0; k < 3; k++) {
      let height = U.uDeckShell.x + U.uDeckShell.y * (0.092 + 0.188 * f32(k));
      let t = sqrt(b * b + max(0.0,height * height - dot(localPos,localPos))) - b;
      let q = U.uCloudMat * (localPos + rDir * t);
      let dist = max(abs(q - U.uDeckEye.xyz),vec3f(0.0));
      let fade = 1.0 - smoothstep(0.32,0.46,max(dist.x,max(dist.y,dist.z)) / extent);
      let parcel = textureSampleLevel(uDeck,uDeckSampler,q / extent,0.0);
      let w = trans * fade * smoothstep(0.29,0.63,parcel.r) * 0.86;
      light += w * (0.135 + 0.41 * parcel.b + 0.18 * parcel.a);
      trans -= w;
      trust += fade / 3.0;
    }
    let confidence = trust * (1.0 - smoothstep(0.3,0.92,roughness));
    reflCloud = mix(fallbackCloud,1.0 - trans,confidence);
    gleam = mix(gleam,light / max(0.01,1.0 - trans),confidence);
  }
  if (reflCloud > 0.005) {
    let airToCloudT = exp(-min(ext * min(tCloud, 32000.0), vec3f(12.0)));
    let cloudRad = cloudBaseLit * gleam;
    skyRadiance = mix(skyRadiance, skyRadiance * (1.0 - airToCloudT) + cloudRad * airToCloudT, reflCloud * (1.0 - roughness * 0.35));
  }

  // Coastal mountain horizon occlusion on low-elevation reflection rays
  if (muR < 0.38 && length(vViewPosition) < 120000.0) {
    let coastOcc = mix(0.45, 1.0, surfaceMacroTerrainShadow(localPos, rDir));
    let fade = max(smoothstep(0.08, 0.38, muR), smoothstep(55000.0, 120000.0, length(vViewPosition)));
    skyRadiance *= mix(coastOcc, 1.0, fade);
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
  @location(7) vSunDirView: vec3f,
  @location(8) vSecondarySunDirView: vec3f,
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
  @location(7) gridBand: f32,
  @location(8) aNearPatchPass: f32,
  @location(9) localSpacing: f32,
) -> VOut {
  let aLodMorph = gridMorphValue(gridBand);
  let aWaterCell = select(localSpacing, object.waterCell, object.hasBands > 0.5);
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
  if (geometryNear > 0.0001) {
    let localCell = max(4.0, aWaterCell);
    let waveSample = oceanWaveField(out.vOceanRelative, localCell);
    macroWave = waveSample.x;
  }
  let shoal = min(1.0, max(0.0, out.wave.x) * 0.62 / max(U.uOceanHeight, 0.001));
  let tidalSample = oceanTidalEvent(out.vOceanRelative, out.wave.x);
  var displacedWave = macroWave * shoal * geometryNear + tidalSample.x;
  if (U.uRippleCount > 0 && geometryNear > 0.001 && cameraDistance < 4500.0) {
    displacedWave += oceanWash(out.vOceanRelative, waveUp).height * geometryNear
      * smoothstep(0.0, 4.0, out.wave.x) * (1.0 - smoothstep(4.0, 12.0, aWaterCell));
  }
  transformed += waveUp * (displacedWave + 0.18);
  out.vWaveUp = normalize(object.normalMatrix * waveUp);
  out.vSunDirView = normalize(object.normalMatrix * U.uSunDir);
  out.vSecondarySunDirView = normalize(object.normalMatrix * U.uSecondarySunDir);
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
  let vSunDirView = in.vSunDirView;
  let vSecondarySunDirView = in.vSecondarySunDirView;
  let vWaveNear = in.wave.w;
  let vDepth = in.wave.x;
  let vWaveHeight = in.wave.y;
  let vWaterCell = in.wave.z;
  let vNearPatchPass = in.vNearPatchPass;
  var diffuseColor: vec4f = vec4f(U.diffuse, U.opacity);
  var reflectedLight: ReflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  var totalEmissiveRadiance: vec3f = U.emissive;

  if (U.uSurfaceDepthOnly > 0.5) { return vec4f(0.0); }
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
    initializeSurfaceCloudLighting(vLocalPos);
    initializeSurfaceMedium(vLocalPos);
    let localUp = normalize(vLocalPos);
    let localT = normalize(cross(localUp, select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(localUp.y) < 0.92)));
    let localB = cross(localUp, localT);
    // Sample the displaced surface, not its flat sea-sphere footprint.
    // Otherwise a 280 m wave face stretches a few metres of texture
    // into long vertical fabric streaks. The anchor remains unchanged.
    let viewDist = length(vViewPosition);
    let detailPosition = vOceanRelative + localUp * vWaveHeight;
    let detailFade = 1.0 - smoothstep(600.0, 1650.0, viewDist);
    var detailSample = vec2f(0.5);
    if (detailFade > 0.001) {
      detailSample = mix(vec2f(0.5), waterDetail(detailPosition, U.uWaveS, vec2f(U.uTime * 0.095, -U.uTime * 0.065)), detailFade);
    }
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
    let coarseShell = smoothstep(mix(150.0, 400.0, vNearPatchPass), 720.0, vWaterCell);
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
    let waterPath = opticalDepth * (1.0 + inverseSqrt(0.438 + 0.562 * viewCos * viewCos));
    let transmission = exp(-U.uAbsorption * waterPath);
    let fragmentShoal = min(1.0, dep * 0.62 / max(U.uOceanHeight, 0.001));
    let current = waterMass(vLocalPos);
    let wind = windSurface(detailPosition, localUp, opticalFootprint);
    let seaEnergy = smoothstep(0.7, 6.5, U.uOceanHeight);
    let gust = clamp(0.82 + current.x * 0.48 + 0.28 * seaEnergy, 0.42, 1.42);
    gWaterWind = vec2f(dot(wind.xyz, localT), dot(wind.xyz, localB))
      * U.uWaterOpticsParams.z * gust * gWaterShoalMask;
    var incidentCrest = 0.0;
    if (vWaveNear > 0.001 && opticalFootprint < 400.0) {
      // The fragment owns the optical crest on BOTH meshes. Using the
      // mesh height here painted a bright disc around the near patch.
      let distant = smoothstep(450.0, 2450.0, viewDist);
      // Refract distant wave fronts through broad wind cells. Leave
      // the near-field contact surface and its normal in phase.
      let resolved = oceanWaveField(vOceanRelative + gWaterDrift * distant, opticalFootprint);
      let support = fragmentShoal * vWaveNear * (1.0 - smoothstep(180.0, 400.0, opticalFootprint));
      incidentCrest = resolved.x * support / max(U.uOceanHeight, 0.25);
      let tidalGradient = oceanTidalEvent(vOceanRelative, dep).yzw;
      let slope = resolved.yzw * support * (1.0 - 0.26 * distant) + tidalGradient * vWaveNear;
      gWaterMacroSlope = vec2f(dot(slope, localT), dot(slope, localB));
    }
    let smallDetail = clamp(detailSample.r * 0.58 + detailSample.g * 0.42, 0.0, 1.0);
    let aeration = clamp(0.5 + wind.w * 1.8 + (smallDetail - 0.5) * 0.38, 0.0, 1.0);
    gWaterFacetLight = aeration;

    // Refracted view rays never approach grazing inside the denser medium.
    // The bottom already contributes through alpha. Scattering ramps from
    // optically thin shallows through suspended sediment to clear open water.
    let shelfSpan = max(60.0, U.uShelfSpan * (0.38 + current.y * 0.14));
    let innerShelf = 1.0 - exp(-opticalDepth * 0.052);
    let outerShelf = 1.0 - exp(-opticalDepth * 1.65 / shelfSpan);
    let shelfColumn = mix(U.uShallowC * 1.05, U.uShelfC * 0.74, innerShelf);
    let abyssColumn = U.uDeepC * (0.54 + current.y * 0.12);
    var body = mix(shelfColumn, abyssColumn, outerShelf);
    let pigment = mix(U.uDeepC, U.uWaterSssColor * 0.28, 0.48);
    let plume = smoothstep(-0.15, 0.88, current.y + current.x * 0.27);
    body = mix(body, pigment, plume * (0.05 + 0.12 * innerShelf));
    diffuseColor = vec4f(body * (0.74 + 0.26 * viewCos), diffuseColor.a);

    // A shoaling front runs toward decreasing depth. Vary its spacing with
    // slope and break it into connected sheets, bubble patches and backwash.
    let shoreFade = (1.0 - smoothstep(2.0, 14.0, opticalFootprint))
      * (1.0 - smoothstep(3600.0, 14500.0, viewDist));
    var shoreFoam = 0.0;
    let crestHeight = smoothstep(0.06, 0.54, incidentCrest + wind.w * 0.48);
    gWaterCrest = crestHeight;
    var alongShoreBreak = 0.5;
    let breakerDepth = clamp(2.6 + U.uOceanHeight * 1.25, 3.5, 15.0);
    if (dep < breakerDepth * 1.5 && shoreFade > 0.001) {
      alongShoreBreak = oceanShore(vOceanRelative, vec2f(U.uTime * 0.032, -U.uTime * 0.024));
      let turbulent = (alongShoreBreak - 0.5) * 2.8 + wind.w * 0.96;
      let line = sqrt(max(vDepth, 0.0) + 0.15) * 4.15 + U.uTime * 1.37 + turbulent;
      let bore = sin(line) * 0.5 + 0.5;
      let white = smoothstep(0.55, 1.05, bore + turbulent * 0.14 + incidentCrest * 0.64);
      let patches = smoothstep(0.20, 0.76, smallDetail * 0.72 + aeration * 0.28);
      let pores = mix(patches, 0.62, smoothstep(0.3, 3.0, opticalFootprint));
      let surf = (1.0 - smoothstep(0.25, breakerDepth * 1.5, dep))
        * smoothstep(0.28, 0.72, 0.33 + alongShoreBreak * 0.52 + incidentCrest * 0.6);
      let swash = (1.0 - smoothstep(0.04, 1.5, dep)) * (0.32 + 0.68 * bore);
      shoreFoam = (swash + surf * (white + 0.14)) * (0.18 + pores * 0.82) * shoreFade * U.uFoamK;
    }
    // Cap the windward face in broken groups. Foam density changes with sea
    // state and local fetch, and is filtered away before it becomes speckle.
    let steep = smoothstep(0.035, 0.21, length(gWaterMacroSlope) + length(gWaterWind) * 0.57);
    let group = incidentCrest + wind.w * 1.14 + (smallDetail - 0.5) * 0.30;
    let cap = smoothstep(U.uWaterWhitecap.y + 0.095, U.uWaterWhitecap.y + 0.38, group);
    let offshore = smoothstep(1.0, 9.0, dep) * (1.0 - smoothstep(7.0, 42.0, opticalFootprint));
    var openWhitecap = cap * steep * offshore * (0.18 + 0.82 * seaEnergy)
      * U.uWaterWhitecap.x * (0.14 + 0.62 * aeration);
    let langmuirStreak = smoothstep(0.17, 0.44, wind.w) * (0.18 + crestHeight)
      * U.uWaterLangmuir * offshore * (0.05 + 0.24 * seaEnergy);
    gWaterLangmuir = langmuirStreak;
${tidal ? /* wgsl */`
    let tidalFoamSample = oceanTidalEvent(vOceanRelative, dep);
    let crestFraction = tidalFoamSample.x / max(1.0, U.uTidalShape.x);
    let tidalCrestFoam = smoothstep(0.62, 0.92, crestFraction)
      * smoothstep(0.38, 0.68, smallDetail * 0.6 + alongShoreBreak * 0.4);
    openWhitecap += tidalCrestFoam * 0.78;
` : ''}

    let gale = smoothstep(12.0, 45.0, U.uOceanHeight) * offshore;
    let froth = clamp(0.5 + (smallDetail - 0.5) * 2.6 + wind.w * 1.65, 0.0, 1.0);
    // White water peels from the moving lip. Shred its lee edge with
    // crossing chop and let the wind comb residual froth down the face.
    let downwind = U.uOceanModes[0].xyz;
    let face = -dot(gWaterMacroSlope, vec2f(dot(downwind, localT), dot(downwind, localB)));
    let breaking = smoothstep(0.27, 0.59, incidentCrest * 0.79 + face * 0.7 + wind.w * 0.85);
    let lip = smoothstep(0.35, 0.66, incidentCrest + face * 0.39);
    let lace = smoothstep(0.29, 0.81, froth + 0.11 * steep);
    let sheets = breaking * (0.006 + 0.48 * lace) * (0.26 + 0.74 * steep);
    let flecks = smoothstep(0.15, 0.39, wind.w + 0.09 * steep) * (0.055 + 0.33 * lace);
    openWhitecap = mix(openWhitecap, sheets + lip * (0.018 + 0.18 * lace) + flecks, gale);
    gWaterCrest += gale * (breaking * (1.0 - lace) + steep * crestHeight * 0.6);

    var wakeFoam = 0.0;
    if (U.uRippleCount > 0 && viewDist < 4500.0) {
      let wash = oceanWash(vOceanRelative, localUp);
      gWaterWash = vec2f(dot(wash.gradient, localT), dot(wash.gradient, localB));
      gWaterWind *= 1.0 + wash.turbulence * 1.25;
      wakeFoam = wash.foam * mix(1.0, 0.18 + froth * 1.12, smoothstep(0.0, 0.22, wash.turbulence));
    }
    gWaterWakeFoam = clamp(wakeFoam, 0.0, 0.78);
    gWaterFoam = clamp(shoreFoam * 0.92 + openWhitecap + langmuirStreak + wakeFoam, 0.0, 0.96);
    let foamAlbedo = mix(vec3f(0.93, 0.97, 0.99),
      normalize(max(U.uShallowC, vec3f(0.02))) * 0.95, 0.16);
    diffuseColor = vec4f(mix(diffuseColor.rgb, foamAlbedo, gWaterFoam * 0.92), diffuseColor.a);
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
    let unresolved = smoothstep(0.03, 1.4, opticalFootprint) * 0.04
      + smoothstep(1.0, 14.0, opticalFootprint) * 0.08
      + smoothstep(9.0, 115.0, opticalFootprint) * 0.12;
    gWaterRoughness = clamp((0.043 + unresolved) * gust * U.uWaterOpticsParams.z
      + gWaterFoam * 0.46, 0.035, 0.64);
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
    var finalSlope = gWaterMacroSlope * (0.72 + U.uWaterOpticsParams.w * 0.22)
      + gWaterWind + gWaterWash;
    if (U.uFilm.y > 0.005 && length(vViewPosition) < 70.0) {
      let uv = vec2f(dot(vOceanRelative,tanL),dot(vOceanRelative,bitL));
      let flux = U.uFilm.y * (1.0 - smoothstep(15.0,70.0,length(vViewPosition)));
      finalSlope += rainWave(uv,U.uFilm.z,flux);
      roughnessFactor += 0.08 * flux;
    }
    let slopeMag = length(finalSlope);
    if (slopeMag > 0.68) { finalSlope *= 0.68 / slopeMag; }
    // Project in the fragment. Interpolated polar tangent bases can
    // cancel across the latitude where the reference axis changes.
    let localSlope = tanL * finalSlope.x + bitL * finalSlope.y;
    let eyeX = U.uOceanViewToLocal[0];
    normal = normalize(normal - (localSlope * U.uOceanViewToLocal) * inverseSqrt(dot(eyeX, eyeX)));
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
    // Intersect the actual weather shell along the reflected ray. Surface
    // cloud shadows are applied once by the cloud composite after this draw.
    let skyLocal = normalize(U.uSurfaceViewToLocal * skySampleDir);
    let radialRay = dot(vLocalPos, skyLocal);
    let toDeck = max(0.0, U.uWaterCloudR * U.uWaterCloudR - dot(vLocalPos, vLocalPos));
    let rayLength = sqrt(radialRay * radialRay + toDeck) - radialRay;
    let cloud = waterCloud(vLocalPos + skyLocal * rayLength);
    var sampledSky: vec3f = mix(U.uSkyHorizon, U.uSkyZenith, sqrt(skyHeight));
    if (frontFacing) {
      sampledSky = mix(sampledSky, vec3f(0.46, 0.5, 0.56)
        * (0.22 + U.uDay * 0.62), cloud * 0.62);
    }
    sampledSky = surfaceWaterReflectedSky(
      vLocalPos,
      skyLocal,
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
      // Smith-style masking softens only the grazing tail. A facet tilted
      // below the horizon sees the next wave face, never a second sun.
      let ndv = clamp(dot(normal, viewDir), 0.0, 1.0);
      let grazing = 1.0 - ndv;
      let fresnel = clamp((0.0204 + 0.9796 * pow(grazing, 5.0))
        * U.uWaterOpticsParams.y / (1.0 + gWaterRoughness * 1.9 * grazing), 0.0, 0.96);
      let openFace = 1.0 - gWaterFoam * 0.92;
      let galeMask = smoothstep(12.0, 45.0, U.uOceanHeight) * (1.0 - gWaterShallow);
      let visibleSky = smoothstep(-0.31, 0.05 + 0.29 * galeMask, reflUp);
      let sunElevation = dot(sunDirV, waveUp);
      let waterDay = smoothstep(-0.14, 0.23, sunElevation);
      let upLight = mix(U.uDeepC, U.uShelfC, gWaterShallow * 0.78);
      let waveFace = upLight * (0.015 + 0.28 * waterDay);
      let coast = shoreHorizon(skyLocal, max(reflUp, 0.0), length(vViewPosition));
      let landLight = U.uShoreTint * (0.008 + waterDay * (0.26 + 0.46 * max(0.0, -dot(skySampleDir, sunDirV))));
      let horizon = mix(sampledSky, landLight + sampledSky * 0.13, coast);
      let reflection = mix(waveFace + horizon * 0.13, horizon, visibleSky);
      diffuseColor = vec4f(diffuseColor.rgb * (1.0 - fresnel * openFace * 0.92), diffuseColor.a);
      totalEmissiveRadiance += (reflection * (fresnel * (1.14 - galeMask * 0.36) + 0.01)
        + upLight * (0.005 + 0.095 * waterDay) * (1.0 - fresnel)) * openFace;

      // Narrow resolved solar image and the integrated trail of unresolved
      // facets share the same reflection vector and extinction through the air.
      let spread = gWaterRoughness * gWaterRoughness;
      let peak = U.uWaterOpticsParams.x / (0.00022 + 0.24 * spread);
      let sunDot = clamp(dot(reflectionDir, sunDirV), 0.0, 1.0);
      let disc = pow(sunDot, peak) * min(6.5, peak * 0.0055);
      let halo = pow(sunDot, 28.0 / (1.0 + 34.0 * spread));
      let lit = smoothstep(-0.01, 0.055, sunElevation);
      let path = (disc + 0.11 * halo) * lit * visibleSky * openFace * (1.0 - coast);
      totalEmissiveRadiance += U.uSunColor * sunTrans * min(U.uSunEnergy, 1.8) * path;
      if (U.uSecondarySunEnergy > 0.0001) {
        let second = normalize(vSecondarySunDirView);
        let secondDot = clamp(dot(reflectionDir, second), 0.0, 1.0);
        totalEmissiveRadiance += U.uSecondarySunColor * min(U.uSecondarySunEnergy, 1.8)
          * pow(secondDot, peak) * min(5.0, peak * 0.005) * visibleSky * openFace
          * surfaceStellarTransmission(normalize(U.uSurfaceViewToLocal * second));
      }

      // Transmission is concentrated at thin, backlit crests. Dark troughs
      // remain the local sea colour, even under the grazing sky reflection.
      let backlight = pow(max(0.0, dot(viewDir, -sunDirV)), 3.0);
      // Light scattered by bubbles beneath the white water. Keep its
      // colour visible even under the diffuse sky of a storm.
      totalEmissiveRadiance += U.uWaterSssColor * galeMask * waterDay * openFace
        * (0.012 + 0.14 * gWaterCrest * (0.5 + 0.5 * gWaterFacetLight));
      let lift = gWaterCrest * (0.18 + gWaterFacetLight * 0.82);
      let tint = mix(U.uWaterSssColor, U.uShallowC, 0.24 + gWaterShallow * 0.34);
      totalEmissiveRadiance += tint * U.uWaterSssStrength * sunTrans * openFace
        * (lift * (0.052 + backlight * 0.23) + gWaterShallow * 0.025) * waterDay;
      totalEmissiveRadiance += vec3f(0.38, 0.46, 0.52)
        * gWaterFoam * (0.01 + 0.11 * waterDay);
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
      let biologicalNight = 1.0 - smoothstep(0.0, 0.22, waterDay);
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
    oceanGrid: true,
    code: THREE_LIGHTING_WGSL + GRID_MORPH + bindings + SURFACE_ATMOSPHERE_WGSL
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
      const emptyEye = new Vector4(0,0,0,0), emptyShell = new Vector2();
      mat.userData.wgslWorld.uniforms = {
        uDeck: { get value() { return mat.userData.reflectionGrid ?? null; } },
        uDeckEye: { get value() { return mat.userData.reflectionGrid?.origin ?? emptyEye; } },
        uDeckShell: { get value() { return mat.userData.reflectionGrid?.shell ?? emptyShell; } },
        ...uniforms, uFilm: weatherFilm.uFilm,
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
