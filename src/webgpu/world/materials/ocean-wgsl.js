import { materialBudget } from '../material-budget.js';
import { LOOK } from '../../post/common/look.js';
import { SURF_WGSL } from './surf-wgsl.js';
import { seaWaves, SEA_TILES } from '../sea-waves.js';
import { SEA_RINGS, SEA_SPOKES } from '../../../sea-rings.js';
import { Vector2, Vector3, Vector4 } from 'three';
import { GRID_MORPH } from '../grid-morph.js';
import { SEA_LIFT } from '../../post/common/depth-wgsl.js';
import { weatherFilm } from '../../../weather/precipitation.js';
import { COVERAGE_RAMP } from '../../../cloud/weather-atlas.js';
import { cloudShadeLayout, cloudShadeWGSL, shadeSlots } from '../../post/cloud/cloud-shade-wgsl.js';
import { oval } from '../../../life/night.js';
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
import { RIPPLE_WRAP } from '../water-ripples.js';
import { fitBehind, waterBehind, WATER_BEHIND_WGSL } from '../water-behind.js';
import { LEE_LAYOUT, LEE_WGSL, leeUniforms } from '../../../hull-lee.js';
import { STIR_LAYOUT, FROTH_WGSL, stirTexture, stirWGSL, stirUniforms, fitStir, lightSea } from './ripples-wgsl.js';
import { SURFACE_LAYOUT, SURFACE_ATMOSPHERE_WGSL, SURFACE_LIGHTING_WGSL, surfaceLutUniforms } from './surface-atmosphere-wgsl.js';
import { clearSkyWGSL, hazeOver, skyDust } from './clear-sky-wgsl.js';
import { GROUND_LOOKUP } from '../ground-pages-wgsl.js';
import { SILTY } from '../../../landform/channel.js';

// Above the breakers, their facets merge into one sky reflection and one
// solar lobe. Keep the same ring ownership, displaced vertices and tidal edge.
const offshoreLight = /* wgsl */`
    if (offshoreWeight > 0.0) {
      let up = normalize(vWaveUp);
      let view = normalize(vViewPosition);
      let sun = normalize(vSunDirView);
      let shore = groundShore(normalize(vLocalPos), dpdx(vOceanRelative), dpdy(vOceanRelative));
      let chart = shore.y * max(smoothstep(240.0, 700.0, length(vViewPosition)), smoothstep(7.0, 20.0, vWaterCell));
      let depth = mix(vDepth, select(-shore.x, max(vDepth, 55.0), shore.x < -55.0), chart) + vWaveHeight * 0.42;
      let coarse = smoothstep(mix(150.0, 400.0, vNearPatchPass), 720.0, vWaterCell) * (1.0 - chart);
      let cover = mix(smoothstep(-0.7, 0.24, depth), 1.0, coarse);
      let n = normalize(in.vNormal + up);
      let reflected = reflect(-view, n);
      let day = smoothstep(-0.12, 0.32, dot(up, sun));
      let shelf = exp(-0.068 * max(depth, coarse * 36.0));
      let body = mix(U.uDeepC, U.uShelfC, shelf) * (0.006 + 0.13 * day);
      let fresnel = 0.021 + 0.82 * pow(1.0 - clamp(dot(view, n), 0.0, 1.0), 5.0);
      let sky = mix(U.uSkyHorizon, U.uSkyZenith, sqrt(clamp(dot(reflected, up), 0.0, 1.0)));
      // The sun on a sea too far down for its waves: as wide as their slopes lean, and as faint.
      let glancing = 0.021 + 0.82 * pow(1.0 - saturate(dot(view, normalize(view + sun))), 5.0);
      let gleam = 2.4 * glancing * pow(max(0.0, dot(reflected, sun)), 17.0) * day;
      let light = mix(body, sky * (0.035 + 0.72 * day), fresnel)
        + U.uSunColor * (U.uSunEnergy * U.air_uRadianceScale * gleam);
      offshore = vec4f(ownAirOver(light, normalize(vLocalPos), normalize(U.uSurfaceViewToLocal * vViewPosition)), cover * (1.0 - 0.30 * shelf));
      if (offshoreWeight >= 1.0) {
        if (cover <= 0.0) { discard; }
        return offshore;
      }
    }`;

function offshoreProgram(code) {
  if (!materialBudget.compactWater) return code;
  return code.replace('// Offshore declarations',
    'var offshore = vec4f(0.0); let offshoreWeight = smoothstep(130.0, 320.0, U.uSeaFoot.w);')
    .replace('// Offshore light', offshoreLight)
    .replace('// Offshore blend', 'fragColor = mix(fragColor, offshore, offshoreWeight);');
}

const OCEAN_LAYOUT = [
  ['uAurora', 'vec4f'], ['uFilm', 'vec4f'], ['uDeckEye', 'vec4f'], ['uDeckShell', 'vec2f'], ['uGroundPage', 'vec4f'],
  ['diffuse', 'vec3f'], ['opacity', 'f32'], ['emissive', 'vec3f'],
  ['metalness', 'f32'], ['ior', 'f32'], ['specularIntensity', 'f32'], ['specularColor', 'vec3f'], ['fog', 'f32'],
  ['uTime', 'f32'], ['uSunDir', 'vec3f'],
  ['uSecondarySunDir', 'vec3f'], ['uOceanViewToLocal', 'mat3x3f'],
  ['uOceanCameraToAnchor', 'vec3f'], ['uOceanAnchorToPatch', 'vec3f'],
  ['uNearPatchRadius', 'f32'], ['uOceanModes', 'array<vec4f, 12>'],
  // The GLSL phases are vec2; uniform arrays have a 16-byte element stride.
  ['uOceanPhases', 'array<vec4f, 12>'], ['uOceanHeight', 'f32'],
  ['uOceanNormalization', 'f32'], ['uCloudSynoptic', 'f32'],
  // Wind under the camera, prevailing wind, capillary habit, low haze.
  ['uSeaWind', 'vec4f'],
  // Dust in each quarter of the air, in Mie scale heights.
  ['uSkyDust', 'vec4f'],
  // Slope of a metre of significant height and the wavenumber that carries it.
  ['uSwellSlope', 'vec2f'],
  // The waves of the wind (sea-waves.js): the two axes of its tiles, and the radius
  // of the sea; where on each tile the anchor lies, how many there are to a metre
  // and how steep it is; how high its waves stand, and the layer of this frame.
  ['uSeaE', 'vec4f'], ['uSeaN', 'vec4f'], ['uSeaAt', 'array<vec4f, 3>'], ['uSeaCalm', 'vec4f'],
  // What is under the eye, from the anchor, and how far down; how far the rings of
  // near water reach (sea-rings.js), their inner width, whether there is such a
  // sea at all and whether the eye is over it.
  ['uSeaBed', 'vec4f'], ['uSeaFoot', 'vec4f'], ['uSeaRing', 'vec4f'], ['uOceanAnchor', 'vec3f'],
  ...cloudShadeLayout,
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
  ['uSunColor', 'vec3f'],
  ['uSunEnergy', 'f32'], ['uSecondarySunColor', 'vec3f'],
  ['uSecondarySunEnergy', 'f32'], ['uCloudK', 'f32'],
  ['uCloudMat', 'mat3x3f'], ['uRippleCount', 'i32'],
  ['uRippleLow', 'vec3f'], ['uRippleHigh', 'vec3f'],
  ['uOceanDetailOffsets', 'array<vec4f, 8>'],
  ['air_uBetaMieScatter', 'vec3f'], ['air_uMieAsymmetry', 'f32'], ['uTidalAxis', 'vec3f'],
  ['uTidalSide', 'vec3f'], ['uTidalUp', 'vec3f'],
  ['uTidalOffset', 'vec3f'], ['uTidalShape', 'vec4f'],
  ['uTidalDepthRatio', 'f32'],
  ['uBehind', 'f32'], ...STIR_LAYOUT, ...LEE_LAYOUT, ...SURFACE_LAYOUT,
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
  { binding: 16, uniform: 'uCloudShadeMap', kind: '2d-array', sampler: { binding: 17 } },
  // The pages of the ground (ground-pages.js), which know the shore to the pixel.
  { binding: 18, uniform: 'uGround', kind: '2d-array', sampler: { binding: 19 } },
  { binding: 20, uniform: 'uGroundTable', sampleType: 'uint' },
  { binding: 21, uniform: 'uSeaMoves', kind: '2d-array', sampler: { binding: 22 } },
  { binding: 23, uniform: 'uSeaSlopes', kind: '2d-array', sampler: { binding: 24 } },
  stirTexture(25),
  { binding: 27, uniform: 'uBehindDepth', sampleType: 'unfilterable-float' },
];
const bindings = 'struct OceanUniforms {\n'
  + OCEAN_LAYOUT.map(([name, type]) => `  ${name}: ${type},`).join('\n')
  + '\n}\n@group(2) @binding(0) var<uniform> U: OceanUniforms;\n'
  + textures.map(({ binding, uniform, sampler, kind, sampleType }) => `@group(2) @binding(${binding}) var ${uniform}: texture_${(kind || '2d').replace('-', '_')}<${sampleType === 'uint' ? 'u32' : 'f32'}>;`
    + (sampler ? `\n@group(2) @binding(${sampler.binding}) var ${uniform}Sampler: sampler;` : '')).join('\n');

const STIR = FROTH_WGSL + stirWGSL('uDetailTexSampler') + LEE_WGSL;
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

const oceanWGSL = (tidal) => GROUND_LOOKUP + /* wgsl */`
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

// The waves of the wind near by. Further off they are the baked bands of windSurface.
// What stands in the sun throws its shade into all of the water behind it, and not onto its surface: how much of
// the sun there is on the way down that is looked along. eye, sun, up: in the view.
fn sunDown(at: vec3f, px: vec3f, py: vec3f, eye: vec3f, sun: vec3f, up: vec3f, deep: f32, frag: vec2f) -> f32 {
  let rise = max(dot(eye, up), 0.05); let low = max(dot(sun, up), 0.08);
  let aside = (up * rise - eye) * (0.75 / sqrt(1.0 - 0.5625 * (1.0 - rise * rise))) + (sun - up * low) * (0.75 / sqrt(1.0 - 0.5625 * (1.0 - low * low)));
  let back = mat3x3f(frame.viewMatrix[0].xyz, frame.viewMatrix[1].xyz, frame.viewMatrix[2].xyz);
  let drift = aside * back * (deep / 3.0);
  // (what little water there is over a near bottom is as bright as that is, and the bottom is drawn where a straight look meets it)
  let near = 1.0 - smoothstep(0.7, 3.0, deep); let bed = -eye * back * (deep / rise);
  let layer = cascadeIndex(length(at)); let turn = interleavedGradientNoise(frag + lights.shadowTurn); var sum = 0.0;
  for (var i = 0; i < 3; i++) {
    let there = vec4f(at + mix(drift * (f32(i) + turn), bed, near), 1.0); var lit = cascadeSample(layer, there, 0.5, px, py, frag);
    if (lights.contactLayer > 0u) { lit = min(lit, cascadeSample(lights.contactLayer, there, 0.5, px, py, frag)); }
    sum += lit;
  }
  return sum / 3.0;
}
fn seaNear(distance: f32) -> f32 { return U.uSeaRing.z * (1.0 - smoothstep(520.0, 1500.0, distance)); }
fn seaCalm(depth: f32, i: i32) -> f32 { return clamp(depth * 0.55 / max(U.uSeaCalm[i], 0.02), 0.0, 1.0); }
fn seaPlane(p: vec3f) -> vec2f { return vec2f(dot(p, U.uSeaE.xyz), dot(p, U.uSeaN.xyz)); }
// How far the water of a place is off it: along the one axis, up, and along the other
fn seaMoves(relativePosition: vec3f, cell: f32, depth: f32) -> vec3f {
  let p = seaPlane(relativePosition); var sum = vec3f(0.0);
  for (var i = 0; i < 3; i++) {
    let r = U.uSeaAt[i]; let lod = log2(max(1.0, cell * r.z * 256.0));
    if (lod < 7.0) { sum += textureSampleLevel(uSeaMoves, uSeaMovesSampler, p * r.z + r.xy, i32(U.uSeaCalm.w) + i, lod).xyz * seaCalm(depth, i); }
  }
  return sum;
}
// The web that white water dies into, so many times to a tile of the waves: it goes on from one anchor to the next
fn seaLace(p: vec2f, dx: vec2f, dy: vec2f, tile: i32, times: f32, bend: vec2f) -> f32 {
  let a = length(dx); let b = length(dy); let most = 6.0 * min(a, b) + 1e-6;
  let r = U.uSeaAt[tile]; let k = select(0.0726, r.z * times, r.z > 0.0); return textureSampleGrad(uDetailTex, uDetailTexSampler, p * k + r.xy * times + bend, dx * (k * min(1.0, most / max(a, 1e-6))), dy * (k * min(1.0, most / max(b, 1e-6)))).b;
}
fn seaAnchorNow() -> vec3f { return U.uOceanAnchor; }
struct RingPlace { rel: vec3f, up: vec3f, cell: f32, away: f32 }
fn ringPlaceNow(spoke: vec3f) -> RingPlace {
  let reach = asinh(max(U.uSeaRing.x, 1.0) / U.uSeaRing.y); let r = U.uSeaRing.y * sinh(spoke.z * reach);
  let along = U.uSeaE.xyz * spoke.x + U.uSeaN.xyz * spoke.y; let up = cross(U.uSeaN.xyz, U.uSeaE.xyz);
  return RingPlace(U.uSeaFoot.xyz + along * r - up * (r * r * 0.5 / U.uSeaE.w), normalize(up + along * (r / U.uSeaE.w)),
    max(reach / ${SEA_RINGS}.0 * sqrt(r * r + U.uSeaRing.y * U.uSeaRing.y), r * ${(2 * Math.PI / SEA_SPOKES).toFixed(6)}), r);
}

fn synopticCoverage(encoded: f32, transitionWidth: f32) -> f32 {
  return smoothstep(-transitionWidth, transitionWidth, (encoded - 0.5) * 4.0);
}
const SILTY_THICK = ${SILTY.thick}; const SILTY_DIMS = vec3f(${SILTY.dims}); const SILTY_MOUTH = vec3f(${SILTY.mouth});
var<private> gWaterFoam: f32 = 0.0;
var<private> gUnderDeck: f32 = 0.0;
var<private> gWaterWakeFoam: f32 = 0.0;
var<private> gFoamLit: f32 = 1.0;
var<private> gWaterLangmuir: f32 = 0.0;
// Mean-square slope the pixel cannot resolve: the width of every reflection.
var<private> gWaterVariance: f32 = 0.02;
// Slope of the whole wind sea along any one direction.
var<private> gWaterSlope: f32 = 0.1;
var<private> gWaterFootprint: f32 = 0.0;
// The pixel on the water: how wide it is, and its long side.
var<private> gWaterAcross: f32 = 0.0;
var<private> gWaterAlong: vec3f = vec3f(0.0);
var<private> gWaterBefore: f32 = 1.0; var<private> gWaterSunk: f32 = -1.0; var<private> gWaterClear: f32 = 0.0;
var<private> gWaterEdge: f32 = 1.0;
var<private> gWaterWind: vec2f = vec2f(0.0);
var<private> gWaterWash: vec2f = vec2f(0.0);
var<private> gWaterMacroSlope: vec2f = vec2f(0.0);
var<private> gWaterShallow: f32 = 0.0;
var<private> gWaterFacetLight: f32 = 0.5;
var<private> gWaterCrest: f32 = 0.0;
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
fn oceanShore(relativePosition: vec3f, drift: vec2f) -> f32 {
  let p = vec2f(
    dot(relativePosition, vec3f(0.7072167951766756, 0.2030622481200356, -0.6772075959471138)) * 0.013,
    dot(relativePosition, vec3f(-0.31894801570981374, 0.9108515432966781, 0.2619573044387812)) * 0.013) + drift;
  let offset = U.uOceanDetailOffsets[4];
  let a = textureSample(uDetailTex, uDetailTexSampler, p * 0.04 + offset.xy).r;
  let b = textureSample(uDetailTex, uDetailTexSampler, mat2x2f(0.8, -0.6, 0.6, 0.8) * p * 0.067 + offset.zw).g;
  return clamp(0.5 + ((a * 0.65 + b * 0.35) - 0.5) * 2.0, 0.0, 1.0);
}

${SURF_WGSL}
${WATER_BEHIND_WGSL}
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
      // (whoever falls in moves the water itself where that is reckoned: water-stir.js)
      if (U.uStirOn.x + U.uStirOn.y > 0.0) { continue; }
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
// A turn of whole numbers reuses the tile at a finer scale: the wrapped phase
// stays continuous because every copy of the tile lands on another copy.
fn windTrain(row: i32, point: vec3f, up: vec3f, footprint: f32, turn: vec2f) -> vec4f {
  let a = U.uWindRows[row];
  let b = U.uWindRows[row + 1];
  let tile = vec2f(dot(point, a.xyz) + a.w, dot(point, b.xyz) + b.w);
  let uv = vec2f(dot(turn, tile), turn.x * tile.y - turn.y * tile.x);
  let span = inverseSqrt(dot(a.xyz, a.xyz));
  let scale = length(turn);
  let lod = log2(max(1.0, footprint * 208.0 * scale / span));
  let along = a.xyz * span;
  let beside = b.xyz * span;
  let axis = (along * turn.x + beside * turn.y) / scale;
  let across = (beside * turn.x - along * turn.y) / scale;
  let support = smoothstep(0.16, 0.88, abs(dot(cross(axis, across), up)));
  if (support <= 0.0) { return vec4f(0.0); }
  let wave = textureSampleLevel(uWindSea, uWindSeaSampler, uv, lod) - 0.5;
  return vec4f(axis * wave.x + across * wave.y, wave.z * 0.78 + wave.w * 0.45) * support;
}

fn windBand(row: i32, point: vec3f, up: vec3f, footprint: f32, turn: vec2f) -> vec4f {
  return windTrain(row, point, up, footprint, turn)
    + windTrain(row + 2, point, up, footprint, turn)
    + windTrain(row + 4, point, up, footprint, turn);
}

// Swell keeps its heading over many wavelengths. Squeezing the widest tile by
// a whole number draws crests four times as long as they stand apart.
fn swellTrain(row: i32, point: vec3f, up: vec3f, footprint: f32) -> vec4f {
  let a = U.uWindRows[row];
  let b = U.uWindRows[row + 1];
  let span = inverseSqrt(dot(a.xyz, a.xyz));
  let along = a.xyz * span;
  let beside = b.xyz * span;
  let support = smoothstep(0.16, 0.88, abs(dot(cross(along, beside), up)));
  if (support <= 0.0) { return vec4f(0.0); }
  let uv = vec2f(4.0 * (dot(point, a.xyz) + a.w), dot(point, b.xyz) + b.w);
  let lod = log2(max(1.0, footprint * 832.0 / span));
  let wave = textureSampleLevel(uWindSea, uWindSeaSampler, uv, lod) - 0.5;
  return vec4f(along * wave.x + beside * (0.25 * wave.y), wave.z * 0.78 + wave.w * 0.45) * support;
}

// Mean-square slope a band still draws after filtering to the pixel, measured
// from the mips of the baked tile. Whatever is missing belongs to the lobe.
fn bandVariance(footprint: f32, span: f32, weight: f32) -> f32 {
  let texels = footprint * 208.0 / span;
  let spill = texels * texels;
  return 0.0286 * weight * weight / (1.0 + spill * (0.04 + spill * 0.000385));
}

struct WindSea {
  wave: vec4f,      // short wind waves: gradient and convergence, for a unit sea
  swell: vec4f,     // the two bands longer than a hundred metres
  drawn: f32,       // mean-square slope the pixel resolves out of each
  swellDrawn: f32,
}
// Large bands bend and break up the smaller ones instead of tracing the
// projection grid. Never phase-warp the contact solver's displaced geometry.
var<private> gWaterDrift: vec3f;
fn windSurface(point: vec3f, up: vec3f, footprint: f32, share: f32) -> WindSea {
  let whole = vec2f(1.0, 0.0);
  let large = windBand(30, point, up, footprint, whole);
  // Two independent long bands let the GPU overlap their reads.
  // Bend each pair of shorter bands together to limit dependent fetches.
  let banks = swellTrain(30, point, up, footprint) + swellTrain(32, point, up, footprint)
    + swellTrain(34, point, up, footprint);
  gWaterDrift = large.xyz * 126.0 + banks.xyz * 26.0;
  // Crests that fall on only one or two pixels are a weave that flickers. From high
  // up they are a part of the roughness, and the glint is as smooth as it is in life.
  let swell = 1.0 - smoothstep(26.0, 62.0, footprint);
  let roll = 0.045 * (1.0 - smoothstep(26.0, 78.0, footprint));
  var sea = WindSea(vec4f(0.0), large * roll + banks * (0.3 * swell), 0.0,
    bandVariance(footprint, 7950.0, roll) + bandVariance(footprint, 1987.0, 0.265 * swell));
  // (near by the short ones are of another kind, and only what is left of these is read)
  if (footprint < 34.0 && share > 0.002) {
    var warped = point + banks.xyz * 18.0 + large.xyz * 24.0;
    let chop = windBand(18, warped, up, footprint, whole);
    var weight = 0.39 * (1.0 - smoothstep(17.0, 34.0, footprint));
    sea.wave += chop * weight;
    sea.drawn += bandVariance(footprint, 438.0, weight);
    if (footprint < 8.6) {
      warped = point + banks.xyz * 8.5 - large.xyz * 7.0;
      let shortSea = windBand(12, warped, up, footprint, whole);
      weight = 0.46 * (1.0 - smoothstep(5.0, 8.6, footprint));
      sea.wave += shortSea * weight;
      sea.drawn += bandVariance(footprint, 113.0, weight);
      if (footprint < 1.9) {
        warped = point + shortSea.xyz * 0.76 + chop.xyz * 0.95;
        weight = 0.41 * (1.0 - smoothstep(0.9, 1.9, footprint));
        sea.wave += windBand(6, warped, up, footprint, whole) * weight;
        sea.drawn += bandVariance(footprint, 26.0, weight);
        if (footprint < 0.42) {
          warped = point + shortSea.xyz * 0.3 - chop.xyz * 0.37;
          let ripple = windBand(0, warped, up, footprint, whole);
          weight = 0.35 * (1.0 - smoothstep(0.25, 0.42, footprint));
          sea.wave += ripple * weight;
          sea.drawn += bandVariance(footprint, 5.7, weight);
          if (footprint < 0.1) {
            // Hand-wide wavelets, the facets that flash one by one near the eye.
            weight = 0.34 * (1.0 - smoothstep(0.055, 0.1, footprint));
            sea.wave += windBand(0, warped + ripple.xyz * 0.05, up, footprint, vec2f(4.0, 1.0)) * weight;
            sea.drawn += bandVariance(footprint, 1.38, weight);
          }
        }
      }
    }
  }
  sea.wave *= share;
  return sea;
}

// Several kilometres of wind shadow and sediment circulation. Coordinates
// are planet fixed, including when a near-mesh job is published mid-flight.
// Suppress projections seen edge-on so pigment in the gaps between
// cloud shadows never stretches into spokes. Normalize the weights by
// length to keep the variance of independent currents across seams. Most of
// the globe reads one or two projections.
fn currentWeights(local: vec3f) -> vec3f {
  return normalize(max(normalize(local * local) - 0.12, vec3f(0.0)));
}
fn currentLayer(point: vec3f, scale: f32, w: vec3f, shift: vec2f) -> vec2f {
  let p = point * scale;
  let lod = log2(max(1.0, gWaterFootprint * scale * f32(textureDimensions(uDetailTex).x)));
  var sum = vec2f(0.0);
  if (w.x > 0.0) { sum += w.x * (textureSampleLevel(uDetailTex, uDetailTexSampler, p.yz + vec2f(0.23, -0.16) * p.x + shift, lod).rg - 0.5); }
  if (w.y > 0.0) { sum += w.y * (textureSampleLevel(uDetailTex, uDetailTexSampler, p.zx + vec2f(-0.15, 0.21) * p.y + shift, lod).rg - 0.5); }
  if (w.z > 0.0) { sum += w.z * (textureSampleLevel(uDetailTex, uDetailTexSampler, p.xy + vec2f(0.19, 0.24) * p.z + shift, lod).rg - 0.5); }
  return sum;
}
fn waterMass(p: vec3f, w: vec3f) -> vec4f {
  let eddy = currentLayer(p, 0.0000064, w, vec2f(0.0));
  let drift = currentLayer(p, 0.000058, w, eddy * 1.65).gr;
  // The third value follows the seams between the eddies, the fourth the large ones alone.
  return vec4f(clamp(eddy * 1.88 + drift * 1.36, vec2f(-1.0), vec2f(1.0)), eddy.y * 1.88 + drift.x * 0.4, eddy.y * 1.88);
}
// Wind over the water in metres a second. Weather systems a few hundred
// kilometres wide carry gusts of a kilometre or two, drawn out downwind, and
// the lanes between windrows. The report under the camera fades into the
// planet's prevailing wind over the distance a report stands for.
fn windOver(p: vec3f, w: vec3f, current: vec4f, distance: f32) -> f32 {
  let away = smoothstep(16000.0, 140000.0, distance);
  var front = 0.0;
  if (away > 0.0) { front = currentLayer(p, 0.00000037, w, vec2f(0.41, 0.13)).x; }
  let base = mix(U.uSeaWind.x, U.uSeaWind.y * clamp(1.0 + 3.4 * front, 0.3, 2.0), away);
  let axis = U.uOceanModes[0].xyz;
  let downwind = axis * dot(p, axis);
  // Only the broad eddies may bend the gusts: finer ones fold them into loops.
  // (and from high up they are seen as soft as they are, not down to the single pixel)
  let sharp = gWaterFootprint;
  gWaterFootprint *= 1.0 + 1.8 * smoothstep(20.0, 90.0, sharp);
  let gust = currentLayer(p - downwind * 0.74, 0.000083, w, vec2f(0.14, -0.11) * current.w);
  gWaterFootprint = sharp;
  var lane = 0.0;
  if (distance < 24000.0) {
    lane = currentLayer(p - downwind * 0.955, 0.00085, w, gust * 0.21).y
      * smoothstep(3.0, 8.0, base) * (1.0 - smoothstep(12000.0, 24000.0, distance));
  }
  // From high up the gusts blend into the squalls and calms that carry them. The rim of
  // the glint shows a tenth more wind as twice the light: all of them there would be fur.
  let fine = mix(1.0, 0.34, smoothstep(6000.0, 46000.0, distance));
  return base * clamp(1.0 + fine * (2.5 * gust.x + 1.3 * gust.y) + 0.85 * current.x + 1.5 * lane, 0.12, 2.3);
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
${oval}
fn waterCloud(localDirection: vec3f) -> f32 {
  let cd = U.uCloudMat * normalize(localDirection);
  var cloudCover: f32 = weatherAtlasSample(uCloudTex, cd).r;
  if (U.uCloudSynoptic > 0.5) { cloudCover = synopticCoverage(cloudCover, ${COVERAGE_RAMP}); }
  return cloudCover * U.uCloudK;
}
${clearSkyWGSL('U.uSeaWind.w')}
// The clouds the sea mirrors, seen from below: grey bases that leak a few
// hundredths of the sun, brighter flanks opposite it. Never the white of
// their tops, which only somebody above them can see.
fn cloudGlow(altitude: f32, up: vec3f, ray: vec3f) -> vec3f {
  var glow = vec3f(0.0);
  for (var star = 0; star < 2; star++) {
    let energy = select(U.air_uSunEnergy1, U.air_uSunEnergy0, star == 0);
    if (energy <= 0.0001) { continue; }
    let sun = normalize(select(U.air_uSunDirection1, U.air_uSunDirection0, star == 0));
    let sunMu = dot(up, sun);
    let path = air_sunlightOpticalDepth(altitude + 1400.0, sunMu).rgb
      * vec3f(U.air_uRayleighScaleHeight, U.air_uMieScaleHeight, U.air_uOzoneHalfWidth) * U.air_uDensityScale;
    let whole = select(1.0, select(gStarVis1, gStarVis0, star == 0), star < U.uLocalStarCount);
    let arrives = exp(-min(U.air_uBetaRayleigh * path.r + U.air_uBetaMieExtinction * path.g
      + U.air_uBetaOzone * path.b, vec3f(40.0))) * smoothstep(-0.04, 0.02, sunMu) * whole;
    glow += (arrives * (0.02 + 0.06 * max(sunMu, 0.0) + 0.05 * (0.5 - 0.5 * dot(ray, sun)))
      + air_multipleRadiance(altitude + 1400.0, sunMu) * 0.4 * mix(0.1, 1.0, whole))
      * select(U.air_uSunColor1, U.air_uSunColor0, star == 0) * energy;
  }
  return glow * U.air_uRadianceScale;
}

// Sky, cloud, coast and night along the mirrored ray. "variance" is the
// mean-square slope the pixel leaves unresolved, "inshore" fades out where
// the water is too deep for land to stand near it.
fn surfaceWaterReflectedSky(localPos: vec3f, rDir: vec3f, variance: f32, inshore: f32) -> vec3f {
  let radial = normalize(localPos);
  let h = max(length(localPos) - U.air_uGroundR, 0.0);
  let muR = max(dot(rDir, radial), 0.012);
  // Intersect the actual weather shell along the reflected ray.
  let offset = max(0.0, U.uWaterCloudR * U.uWaterCloudR - dot(localPos, localPos));
  let b = dot(localPos, rDir);
  let tCloud = sqrt(b * b + offset) - b;
  if (U.air_uEnabled < 0.5) {
    return mix(mix(U.uSkyHorizon, U.uSkyZenith, sqrt(muR)), vec3f(0.46, 0.5, 0.56) * (0.22 + U.uDay * 0.62),
      waterCloud(localPos + rDir * tCloud) * 0.62);
  }
  var skyRadiance = clearSky(h, radial, rDir, exp(-2.0 * variance));

  var reflCloud = 0.0;
  var gleam = 1.0;
  var trust = 0.0;
  if (U.uDeckEye.w > 0.0 && tCloud < 52000.0 && length(vViewPosition) < 73000.0) {
    let pitch = 288.0 * U.uDeckEye.w;
    let extent = pitch * f32(textureDimensions(uDeck).x);
    var trans = 1.0;
    var light = 0.0;
    for (var k = 0; k < 3; k++) {
      let height = U.uDeckShell.x + U.uDeckShell.y * (0.092 + 0.188 * f32(k));
      let t = sqrt(b * b + max(0.0,height * height - dot(localPos,localPos))) - b;
      let q = U.uCloudMat * (localPos + rDir * t);
      let dist = max(abs(q - U.uDeckEye.xyz),vec3f(0.0));
      let fade = 1.0 - smoothstep(0.32,0.46,max(dist.x,max(dist.y,dist.z)) / extent);
      // A rough sea smears the cloud over the cone its facets look into.
      let blur = log2(1.0 + 2.8 * sqrt(variance) * t / pitch);
      let parcel = textureSampleLevel(uDeck,uDeckSampler,q / extent,blur);
      let w = trans * fade * smoothstep(0.29,0.63,parcel.r) * 0.86;
      light += w * (0.54 + 0.74 * parcel.b + 0.40 * parcel.a);
      trans -= w;
      trust += fade / 3.0;
    }
    reflCloud = (1.0 - trans) * trust;
    gleam = mix(gleam,light / max(0.01,1.0 - trans),trust);
  }
  // Beyond the parcels the atlas marks cloudy regions; about half of one is
  // open sky.
  if (trust < 0.99) { reflCloud += waterCloud(localPos + rDir * tCloud) * 0.6 * (1.0 - trust); }
  if (reflCloud > 0.005) {
    let near = U.air_uBetaRayleigh + U.air_uBetaMieExtinction * (1.0 + U.uSeaWind.w)
      * min(1.0, U.air_uMieScaleHeight / max(1.0, muR * tCloud));
    let airToCloud = exp(-min(near * U.air_uDensityScale * min(tCloud, 60000.0), vec3f(12.0)));
    skyRadiance = mix(skyRadiance, skyRadiance * (1.0 - airToCloud) + cloudGlow(h, radial, rDir) * gleam * airToCloud, reflCloud);
  }

  gUnderDeck = smoothstep(0.55, 0.95, lights.deckLight.a / 0.85) * (1.0 - reflCloud);
  if (gUnderDeck > 0.0) { skyRadiance = mix(skyRadiance, lights.deckLight.rgb * (0.271 * mix(0.80, 1.20, muR)), gUnderDeck); }

  // Coastal mountain horizon occlusion on low-elevation reflection rays
  if (muR < 0.38 && inshore > 0.0 && length(vViewPosition) < 120000.0) {
    let coastOcc = mix(1.0, mix(0.45, 1.0, surfaceMacroTerrainShadow(localPos, rDir)), inshore);
    let fade = max(smoothstep(0.08, 0.38, muR), smoothstep(55000.0, 120000.0, length(vViewPosition)));
    skyRadiance *= mix(coastOcc, 1.0, fade);
  }
  // The moon's glade on dark-side ocean waters
  let sunMuW = dot(radial, normalize(U.air_uSunDirection0));
  let nightWater = 1.0 - smoothstep(-0.14, 0.08, sunMuW);
  if (nightWater > 0.001 && U.air_uMoonEnergy > 0.0001) {
    let moonDirW = normalize(U.air_uMoonDirection);
    let moonRefl = pow(max(dot(rDir, moonDirW), 0.0), mix(180.0, 14.0, clamp(sqrt(variance), 0.0, 1.0)))
      * smoothstep(-0.02, 0.06, dot(radial, moonDirW)) * (1.0 - reflCloud);
    skyRadiance += U.air_uMoonColor * (moonRefl * U.air_uMoonEnergy * 4.5 * nightWater);
  }
  if (U.uAurora.x > 0.001 && muR > 0.0) {
    let v = radial * U.uAurora.w;
    let b = dot(v, rDir);
    let at = normalize(v + rDir * (sqrt(b * b + 2.2 * U.uAurora.w + 1.21) - b));
    let delta = asin(abs(at.y)) - curtainLatitude(atan2(at.z, at.x), U.uAurora);
    let band = exp(-680.0 * delta * delta) + 0.66 * exp(-620.0 * (delta - 0.063) * (delta - 0.063));
    skyRadiance += vec3f(0.003, 0.021, 0.013) * (band * U.uAurora.x * (1.0 - reflCloud) * (1.0 - reflCloud) * smoothstep(0.0, 0.15, muR));
  }
  return max(vec3f(0.0), skyRadiance);
}

// What a direction sees of facets whose slopes are spread normally: x is their
// projected area over that of the mean plane, y the share turned towards it.
fn visibleFacets(cosine: f32, spread: f32) -> vec2f {
  let level = max(sqrt(max(0.0, 1.0 - cosine * cosine)), 1e-4) * spread;
  let reach = max(cosine, 0.0) / level;
  let facing = 1.0 - 0.5 * exp(-(0.717 + 0.416 * reach) * reach);
  return vec2f(level * (reach * facing + 0.398942 * exp(-0.5 * reach * reach)), facing);
}
// Radiance the unresolved facets throw to the eye from a unit solar beam
// (Cox and Munk): their share that mirrors the disc, its reflectance and the
// waves standing in the way of either ray.
fn sunGlitter(normal: vec3f, view: vec3f, sun: vec3f, variance: f32, seen: f32) -> f32 {
  let bisector = normalize(view + sun);
  let upright = dot(normal, bisector);
  if (upright <= 0.05) { return 0.0; }
  let tilt = upright * upright;
  let share = exp(-(1.0 - tilt) / (tilt * variance)) / (3.14159265 * variance * tilt * tilt);
  let c = clamp(dot(view, bisector), 0.0, 1.0);
  let g = sqrt(0.7769 + c * c);
  let p = (g - c) / (g + c);
  let q = (c * (g + c) - 1.0) / (c * (g - c) + 1.0);
  let reflectance = 0.5 * p * p * (1.0 + q * q);
  let lift = dot(normal, sun);
  let shaded = visibleFacets(lift, sqrt(variance * 0.5)).x / max(lift, 0.002) - 1.0;
  return share * reflectance / (4.0 * (seen + max(dot(normal, view), 0.0) * max(shaded, 0.0)));
}
${cloudShadeWGSL}
// The disc through whatever cloud stands between it and this water.
fn sunThroughCloud(localPos: vec3f, ray: vec3f) -> f32 {
  // The shadows as the cloud pass had them last frame, when it lends them: a
  // glint this bright would shine through the floor that the air leaves under them.
  // The ground still has the light that a cloud turns a little out of its way. A mirror loses it.
  if (U.uShadeShell > 0.0) { let clear = cloudShade(uCloudShadeMap, uCloudShadeMapSampler, localPos, ray, gWaterAcross, gWaterAlong); return clear * clear; }
  let b = dot(localPos, ray);
  var clear = 1.0;
  var trust = 0.0;
  if (U.uDeckEye.w > 0.0 && length(vViewPosition) < 73000.0) {
    let extent = 288.0 * U.uDeckEye.w * f32(textureDimensions(uDeck).x);
    for (var k = 0; k < 3; k++) {
      let height = U.uDeckShell.x + U.uDeckShell.y * (0.092 + 0.188 * f32(k));
      let t = sqrt(b * b + max(0.0, height * height - dot(localPos, localPos))) - b;
      let q = U.uCloudMat * (localPos + ray * t);
      let dist = abs(q - U.uDeckEye.xyz);
      trust += (1.0 - smoothstep(0.32, 0.46, max(dist.x, max(dist.y, dist.z)) / extent)) / 3.0;
      clear *= 1.0 - smoothstep(0.24, 0.52, textureSampleLevel(uDeck, uDeckSampler, q / extent, 0.0).r);
    }
    if (trust > 0.99) { return clear; }
  }
  // The atlas knows how much of a region is covered, not which part of it.
  let shell = sqrt(b * b + max(0.0, U.uWaterCloudR * U.uWaterCloudR - dot(localPos, localPos))) - b;
  return mix(1.0 - 0.6 * smoothstep(0.2, 0.72, waterCloud(localPos + ray * shell)), clear, trust);
}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vLocalPos: vec3f,
  @location(3) vOceanRelative: vec3f,
  @location(4) vWaveUp: vec3f,
  @location(6) vDrift: vec2f, // how far the wind's waves carry the water here aside
  @location(5) vCrest: f32,   // how high the wind's waves stand here, in halves of their height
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
  var aWaterCell = select(localSpacing, object.waterCell, object.hasBands > 0.5);
  // The rings about the eye (sea-rings.js) have no place of their own but this
  let ring = dot(aLocal, aLocal) < 1.0;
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
  var waveUp = normalize(out.vLocalPos);
  var macroWave: f32 = 0.0;
  var wind = vec3f(0.0); var ringAway = 1e9; var surf = 0.0;
  // Both meshes use the same pre-displacement rendered position and
  // sampling anchor. Never subtract planet-scale Float32 attributes.
  var basePlace = (object.modelViewMatrix * vec4f(transformed, 1.0)).xyz;
  out.vOceanRelative = oceanRelativeFromView(basePlace);
  if (ring) {
    let place = ringPlaceNow(position); aWaterCell = place.cell; waveUp = place.up; ringAway = place.away;
    out.vOceanRelative = place.rel + (seaAnchorNow() - U.uOceanAnchor);
    out.vLocalPos = U.uOceanAnchor + out.vOceanRelative; out.wave.z = aWaterCell; out.vNearPatchPass = 2.0;
    let eyeX = U.uOceanViewToLocal[0];
    basePlace = (out.vOceanRelative - U.uOceanCameraToAnchor) * U.uOceanViewToLocal / dot(eyeX, eyeX);
    transformedNormal = object.normalMatrix * waveUp; out.vNormal = normalize(transformedNormal);
    let bed = groundShore(waveUp, U.uSeaE.xyz * aWaterCell, U.uSeaN.xyz * aWaterCell);
    // (the pages tell no depth past 55 metres, and nothing at all before they are there)
    let deep = U.uSeaBed.w + dot(U.uSeaBed.xyz, out.vOceanRelative - U.uSeaFoot.xyz);
    out.wave.x = select(max(deep, 2.0), select(-bed.x, max(deep, 55.0), bed.x < -55.0), bed.y > 0.5);
    if (bed.y > 0.5 && out.wave.x > -2.5 && out.wave.x < 11.0) {
      let wide = max(aWaterCell, 2.0); let strand = strandAt(out.vLocalPos, U.uSeaE.xyz, U.uSeaN.xyz, out.wave.x, 30.0, U.uSeaE.xyz * wide, U.uSeaN.xyz * wide);
      surf = surfLift(strand, max(out.wave.x, 0.0), out.vOceanRelative, surfWide(out.vOceanRelative));
    }
  }
  let cameraDistance = length(basePlace);
  out.wave.w = 1.0 - smoothstep(18000.0, 220000.0, cameraDistance);
  let patchDistanceVertex = oceanPatchDistance(out.vOceanRelative);
  let patchGeometry = 1.0 - smoothstep(U.uNearPatchRadius - 1840.0,
    U.uNearPatchRadius - 640.0, patchDistanceVertex);
  let geometryNear = select(step(0.5, aNearPatchPass) * patchGeometry, 1.0, ring);
  if (geometryNear > 0.0001) {
    let breezy = seaNear(cameraDistance) * geometryNear;
    if (breezy > 0.001) { wind = seaMoves(out.vOceanRelative, aWaterCell, out.wave.x) * breezy; }
    let localCell = max(4.0, aWaterCell);
    let waveSample = oceanWaveField(out.vOceanRelative, localCell);
    macroWave = waveSample.x;
  }
  let shoal = min(1.0, max(0.0, out.wave.x) * 0.62 / max(U.uOceanHeight, 0.001));
  let tidalSample = oceanTidalEvent(out.vOceanRelative, out.wave.x);
  out.vCrest = wind.y * 2.0 / max(U.uSeaCalm.x, 0.05);
  var displacedWave = macroWave * shoal * geometryNear + tidalSample.x + wind.y + surf;
  if (U.uRippleCount > 0 && geometryNear > 0.001 && cameraDistance < 4500.0) {
    displacedWave += oceanWash(out.vOceanRelative, waveUp).height * geometryNear
      * smoothstep(0.0, 4.0, out.wave.x) * (1.0 - smoothstep(4.0, 12.0, aWaterCell));
  }
  out.vDrift = wind.xz;
  if (U.uStirOn.x + U.uStirOn.y > 0.0 && U.uStirOn.w < 0.5) { displacedWave += stirLift(out.vOceanRelative + U.uSeaE.xyz * wind.x + U.uSeaN.xyz * wind.z, aWaterCell); }
  out.vWaveUp = normalize(object.normalMatrix * waveUp);
  // The corners of a cell lie on the sea, and the middle of it below by the sag
  // of its chord. Before the fine cells are built, on a fast way down, that is
  // enough to bare a shallow bed. Raise it by as much, but never up to the eye.
  let sag = aWaterCell * aWaterCell * (1.0 + 3.0 * aLodMorph) * 0.33 / length(aLocal);
  let above = -dot(out.vWaveUp, basePlace);
  // (a crest goes under the eye, not over it)
  if (ringAway < 5.0) { displacedWave = min(displacedWave, mix(U.uSeaFoot.w - 0.42, displacedWave, smoothstep(1.5, 5.0, ringAway))); }
  // (nor do the waves come over the side of a ship, or into it)
  displacedWave -= hullDrop(out.vOceanRelative + waveUp * displacedWave + U.uSeaE.xyz * wind.x + U.uSeaN.xyz * wind.z);
  let shift = waveUp * (displacedWave + select(0.18, 0.07, ring) + select(min(sag, max(0.3 * above, 0.0)), 0.0, ring)) + U.uSeaE.xyz * wind.x + U.uSeaN.xyz * wind.z;
  transformed += shift;
  out.vSunDirView = normalize(object.normalMatrix * U.uSunDir);
  out.vSecondarySunDirView = normalize(object.normalMatrix * U.uSecondarySunDir);
  out.wave.y = displacedWave;
  var mvPosition: vec4f = vec4f(transformed, 1.0);
  mvPosition = object.modelViewMatrix * mvPosition;
  if (ring) { mvPosition = vec4f(basePlace + (object.modelViewMatrix * vec4f(shift, 0.0)).xyz, 1.0); }
  out.position = frame.projectionMatrix * mvPosition;
  // From afar the mesh of the land finds the shore only to its own cells.
  // There the water passes before whatever stands less than two pixels over
  // it, and leaves out for itself what the pages of the ground call land.
  // On a fast way down it is so close by too: where the cells of the sea are
  // wide yet, those of the land under it are, and stand out of a shallow.
  let lift = max((cameraDistance - 700.0) * ${SEA_LIFT}, smoothstep(7.0, 40.0, aWaterCell) * clamp(0.02 * above, 0.0, 4.0));
  if (U.uGroundPage.w > 0.5 && lift > 0.0 && !ring) {
    let raised = frame.projectionMatrix * object.modelViewMatrix * vec4f(transformed + waveUp * lift, 1.0);
    if (raised.w > 1.0) { out.position.z = raised.z / raised.w * out.position.w; }
  }
  out.vViewPosition = -mvPosition.xyz;
  var worldPosition: vec4f = vec4f(transformed, 1.0);
  worldPosition = object.modelMatrix * worldPosition;
  if (ring) { let v = frame.viewMatrix; worldPosition = vec4f((mvPosition.xyz - v[3].xyz) * mat3x3f(v[0].xyz, v[1].xyz, v[2].xyz), 1.0); }
  let shadowWorldNormal = transformNormalByInverseViewMatrix(transformedNormal, frame.viewMatrix);
  if (lights.numDirectionalShadows > 0u) {
    let shadowWorldPosition = worldPosition + vec4f(shadowWorldNormal * lights.directionalLightShadows[0].shadowNormalBias, 0.0);
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0] * shadowWorldPosition;
  }
  out.vFogDepth = -mvPosition.z;
  return out;
}

@diagnostic(off, derivative_uniformity)
@fragment fn fs(in: VOut, @builtin(front_facing) facing: bool) -> @location(0) vec4f {
  // (a crest that leans over shows its back to an eye that is over the water)
  let frontFacing = facing || U.uSeaRing.w > 0.5;
  vViewPosition = in.vViewPosition;
  let vNormal = in.vNormal;
  vLocalPos = in.vLocalPos;
  vOceanRelative = in.vOceanRelative;
  let vWaveUp = in.vWaveUp; let vDrift = in.vDrift;
  let vSunDirView = in.vSunDirView;
  let vSecondarySunDirView = in.vSecondarySunDirView;
  let vWaveNear = in.wave.w;
  var vDepth = in.wave.x;
  let vWaveHeight = in.wave.y;
  let vWaterCell = in.wave.z;
  let vNearPatchPass = min(in.vNearPatchPass, 1.0); let ring = in.vNearPatchPass > 1.5;
  var diffuseColor: vec4f = vec4f(U.diffuse, U.opacity);
  var reflectedLight: ReflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  var totalEmissiveRadiance: vec3f = U.emissive;

  if (hullHolds(vOceanRelative + normalize(vLocalPos) * vWaveHeight + U.uSeaE.xyz * vDrift.x + U.uSeaN.xyz * vDrift.y)) { discard; }
  if (U.uSurfaceDepthOnly > 0.5) { return vec4f(0.0); }
  // Offshore declarations
  {
    // The rings have what lies about the eye, by where it would be with no waves
    if (ring != (length(vOceanRelative - U.uSeaFoot.xyz) < U.uSeaRing.x * 0.985)) { discard; }
    var patchDistance = oceanPatchDistance(vOceanRelative);
    if (U.uNearPatchRadius > 0.0) {
      // World-space ownership boundary. Geometric waves have already
      // reached zero before this radius, so both meshes meet on the
      // same sphere and a camera pan cannot reveal a screen-locked
      // checkerboard or rectangular coverage edge.
      // On a fast way down the far mesh is still coarse and raised by tens of
      // metres. Seen from above, a ray belongs to the mesh that owns the place
      // where it would meet the level of the sea, whatever height it is drawn at.
      let eyeOver = dot(normalize(vWaveUp), vViewPosition);
      if (eyeOver > 2.0) {
        let ray = U.uOceanViewToLocal * -vViewPosition;
        let q = ray + U.uOceanCameraToAnchor + U.uOceanAnchorToPatch;
        let rise = dot(q, normalize(vLocalPos)) - dot(q, q) * 0.5 / length(vLocalPos);
        patchDistance = length(q + ray * clamp(rise / eyeOver, -0.5, 0.5));
      }
      // From underwater (!gl_FrontFacing), upward grazing rays cross
      // coarse inscribed waterLod chords before the finer NearWaterPatch
      // sphere, turning the above-water sag overlap into a double-discard
      // slit. Bridge that chord sag with a bounded overlap band.
      let patchHandoff = U.uNearPatchRadius - 640.0;
      let maxOverlap = max(0.0, min(420.0,
        min(patchHandoff * 0.45, (U.uNearPatchRadius - patchHandoff) * 0.7)));
      let overlap = min(maxOverlap, select(18.0, 2.0, eyeOver > 2.0) / max(abs(dot(normalize(vWaveUp),
        normalize(vViewPosition))), 0.03));
      if (vNearPatchPass < 0.5 && patchDistance < patchHandoff - select(overlap, 0.0, frontFacing)) { discard; }
      if (vNearPatchPass > 0.5 && patchDistance >= patchHandoff + overlap) { discard; }
    }
    // Offshore light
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
    let nextX = dpdx(vOceanRelative); let nextY = dpdy(vOceanRelative);
    let shore = groundShore(localUp, nextX, nextY);
    // Before its fine cells are built, a cell of the near mesh can reach from a
    // cape far out to sea, and tells no more of the depth between them.
    let charted = shore.y * select(max(smoothstep(select(240.0, 160.0, U.uSeaRing.x > 0.0), select(700.0, 330.0, U.uSeaRing.x > 0.0), viewDist), smoothstep(7.0, 20.0, vWaterCell)), 1.0, ring);
    // (past 55 metres either way the pages only tell the one from the other)
    vDepth = mix(vDepth, select(-shore.x, max(vDepth, 55.0), shore.x < -55.0), charted);
    // A real waterline advances and retreats over the authored contour.
    // Modulate depth with a broad stochastic swash field and the actual
    // geometric crest so the coverage, wet band and foam never collapse
    // to a ruler-straight material boundary.
    // (off the mouth of a river the sea is the river's: smooth, and thick with soil)
    let fresh = shore.z; let silt = min(1.12 * fresh, 1.0);
    // (and in a bay shut off from it green and half clear)
    let muddy = smoothstep(0.55, 0.92, fresh);
    // Waves run up a beach and break on it because the bed rises under them. On a
    // flat that falls a hand's breadth in a hundred metres they have died away
    // long since: clear water lies over the sand as still as a pool. beach: which
    // of the two it is, from the lie of the bed thirty metres on.
    var beach = 1.0; var strand = Strand(1e4, 0.0, localT, 1.0, 0.0, 0.0); let coarse_ = max(length(nextX), length(nextY));
    if (shore.y > 0.5 && abs(shore.x) < 45.0 && coarse_ < 60.0) {
      strand = strandAt(vLocalPos, localT, localB, -shore.x, max(30.0, 2.0 * coarse_), nextX, nextY); beach = smoothstep(0.012, 0.043, strand.fall);
      // (with dry land at the top: under water the banks of a channel are none)
      if (beach > 0.0) { let dry = smoothstep(-0.3, 0.5, groundShore(normalize(vLocalPos + strand.toward * (strand.off * 1.2 + 14.0)), nextX, nextY).x); beach *= dry; strand.beach *= dry; strand.cliff *= dry; }
    }
    let swashField = ((detailSample.r - 0.5) * 2.6
      + (detailSample.g - 0.5) * 1.2) * (1.0 - 0.85 * silt) * mix(0.06, 0.42, beach) * select(1.0, 0.0, ring) + vWaveHeight * select(0.42, 1.0, ring);
    let edgeDepth = vDepth + swashField;
    let rim = select(mix(0.08, 1.0, beach), 0.04, ring);
    // Kilometre-wide triangles can interpolate a dry cape across a
    // deep inlet. Opaque terrain already occludes inland water. Let it
    // own the silhouette until the bathymetry resolves the shoreline.
    let coarseShell = smoothstep(mix(150.0, 400.0, vNearPatchPass), 720.0, vWaterCell) * (1.0 - charted);
    if (frontFacing && coarseShell < 0.001 && edgeDepth <= -0.85 * rim) { discard; }
    let edgeCoverage = select(1.0, mix(smoothstep(-0.85 * rim, 0.22 * rim, edgeDepth), 1.0, coarseShell), frontFacing);
    let dep = max(edgeDepth, coarseShell * 36.0);
    let across = length(nextX);
    let down = length(nextY);
    let opticalFootprint = max(across, down);
    // A pixel seen at a slant is long and thin. The jittered frames average
    // what its long side crosses, so the ripples need not blur over all of it.
    let waveFootprint = max(min(across, down), opticalFootprint * 0.55);
    gWaterFootprint = opticalFootprint;
    gWaterAcross = min(across, down);
    gWaterAlong = select(nextY, nextX, across > down);
    let farBathymetry = smoothstep(2.0, 22.0, opticalFootprint);
    // Orbital footprints cannot resolve metre-scale shelf triangles,
    // but their authored depth still identifies shelf, slope or abyss.
    // Lift only the first metres so unresolved shoals stay continuous
    // while preserving full shelf-to-abyss contrast from high altitude.
    let unresolvedDepth = max(dep, mix(3.0, 0.0, smoothstep(0.0, 12.0, dep)));
    // White sand under clear water shows from orbit off a few coasts. Off the
    // others weed, mud and what the rivers bring down make the shallows dark.
    let planes = currentWeights(vLocalPos);
    let current = waterMass(vLocalPos, planes);
    let murky = smoothstep(120.0, 1500.0, opticalFootprint) * (1.0 - 0.6 * smoothstep(0.35, 0.75, current.x));
    let opticalDepth = mix(mix(dep, unresolvedDepth, farBathymetry), max(dep, 150.0), murky);
    gWaterShallow = 1.0 - smoothstep(0.08, 6.0, dep);
    let shoalMask = mix(0.28, 1.0, clamp(dep / max(U.uOceanHeight * 2.2, 2.0), 0.0, 1.0));
    let viewCos = clamp(abs(dot(normalize(vWaveUp),
      normalize(vViewPosition))), 0.015, 1.0);
    let fragmentShoal = min(1.0, dep * 0.62 / max(U.uOceanHeight, 0.001));
    let breeze = windOver(vLocalPos, planes, current, viewDist);
    // Natural films gather where the eddies meet and iron the ripples out
    // until the wind tears them, long bright or dark threads in the glitter.
    let film = (1.0 - smoothstep(0.0, 0.055, abs(current.z - 0.06)))
      * (1.0 - smoothstep(4.0, 9.0, breeze)) * smoothstep(1.0, 9.0, dep)
      * (1.0 - smoothstep(24.0, 120.0, opticalFootprint));
    // Mean-square slope of the whole wind sea, Cox and Munk's clean surface.
    // (between its own banks a river's water lies as sheltered as further up)
    let calmed = 1.0 - 0.92 * smoothstep(0.66, 0.98, fresh);
    let agitation = min(0.003 + 0.00512 * breeze, 0.11) * (1.0 - 0.62 * film) * calmed
      * mix(1.0, U.uSeaWind.z, 0.5) / U.uWaterOpticsParams.x;
    gWaterSlope = sqrt(agitation * 0.5);
    let breezy = seaNear(viewDist);
    let wind = windSurface(detailPosition, localUp, waveFootprint, 1.0 - breezy);
    let seaEnergy = smoothstep(0.7, 6.5, U.uOceanHeight);
    // The bands together carry four fifths of those slopes. Capillaries keep
    // the rest, and every band the pixel cannot follow hands over its own.
    let ripple = sqrt(agitation * 34.5) * shoalMask;
    let roll = clamp(0.28 + 0.3 * U.uOceanHeight, 0.35, 1.6) * shoalMask * calmed;
    var slopes = wind.wave.xyz * ripple + wind.swell.xyz * roll;
    var crests = wind.wave.w + wind.swell.w;
    var unseen = max(agitation * 0.2, agitation - ripple * ripple * wind.drawn);
    var white = 0.0; let plane = seaPlane(vOceanRelative); let planeX = seaPlane(nextX); let planeY = seaPlane(nextY);
    if (breezy > 0.001) {
      // Gusts and slicks are of the short waves. The long ones have come from elsewhere.
      let gust = clamp(agitation / (min(0.003 + 0.00512 * U.uSeaWind.x, 0.11) * mix(1.0, U.uSeaWind.z, 0.5) / U.uWaterOpticsParams.x), 0.12, 1.9);
      var lean = vec2f(0.0); var lost = agitation * 0.12;
      for (var i = 0; i < 3; i++) {
        let r = U.uSeaAt[i];
        let t = textureSampleGrad(uSeaSlopes, uSeaSlopesSampler, plane * r.z + r.xy, i32(U.uSeaCalm.w) + i, planeX * (r.z * 0.75), planeY * (r.z * 0.75));
        let k = seaCalm(dep, i) * sqrt(mix(1.0, gust, select(1.0, 0.25, i == 0)));
        lean += t.xy * k; lost += max(0.0, t.z - dot(t.xy, t.xy)) * k * k; white = max(white, t.w * k * select(0.8, 1.0, i == 0));
      }
      // Beside the eye there are the shortest of them as well, a finger wide, that break the sun's image up
      let beside = 1.0 - smoothstep(0.010, 0.034, max(length(planeX), length(planeY)));
      if (beside > 0.0) {
        let r = U.uSeaAt[2]; let q = vec2f(-plane.y, plane.x);
        let t = textureSampleGrad(uSeaSlopes, uSeaSlopesSampler, (q * r.z + vec2f(-r.y, r.x)) * 6.0, i32(U.uSeaCalm.w) + 2, vec2f(-planeX.y, planeX.x) * (r.z * 4.5), vec2f(-planeY.y, planeY.x) * (r.z * 4.5));
        let k = beside * 0.62 * seaCalm(dep, 2) * sqrt(gust);
        lean += vec2f(t.y, -t.x) * k; lost = max(lost * (1.0 - 0.6 * beside), 0.0006) + max(0.0, t.z - dot(t.xy, t.xy)) * k * k;
      }
      slopes += (U.uSeaE.xyz * lean.x + U.uSeaN.xyz * lean.y) * breezy;
      crests += in.vCrest * 0.13 * breezy;
      unseen = mix(unseen, lost, breezy);
    }
    gWaterWind = vec2f(dot(slopes, localT), dot(slopes, localB));
    gWaterVariance = unseen + roll * roll * max(0.0, 0.00207 - wind.swellDrawn);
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
    let lostSwell = U.uOceanHeight * U.uSwellSlope.x;
    gWaterVariance += lostSwell * lostSwell * (1.0 - oceanWaveFilter(U.uSwellSlope.y, opticalFootprint));
    let smallDetail = clamp(detailSample.r * 0.58 + detailSample.g * 0.42, 0.0, 1.0);
    let aeration = clamp(0.5 + crests * 1.8 + (smallDetail - 0.5) * 0.38, 0.0, 1.0);
    gWaterFacetLight = aeration;

    // Refracted view rays never approach grazing inside the denser medium.
    // The bottom already contributes through alpha. Scattering ramps from
    // optically thin shallows through suspended sediment to clear open water.
    // Surf and river plumes stir sediment up over the first tens of metres and
    // currents carry it off in tongues: milky green water that hides the sand.
    let plume = smoothstep(-0.35, 0.75, current.y + current.x * 0.4);
    let sediment = exp(-opticalDepth / (9.0 + 45.0 * plume)) * (0.16 + 0.84 * plume)
      * smoothstep(0.0, 5.0, opticalDepth);
    // (and what stands in the water has only that much of it before it)
    var covered = opticalDepth;
    if (U.uBehind > 0.5 && frontFacing && viewDist < 400.0 && dep > 0.02) {
      let sunk = max(0.0, waterBefore(vec2i(in.position.xy), vViewPosition.z)) * length(vViewPosition) / max(vViewPosition.z, 0.01) * viewCos;
      gWaterBefore = mix(clamp(1.15 * sunk / dep, 0.0, 1.0), 1.0, smoothstep(250.0, 400.0, viewDist)); covered *= gWaterBefore; gWaterSunk = sunk;
    }
    let waterPath = covered * (1.0 + inverseSqrt(0.438 + 0.562 * viewCos * viewCos));
    let transmission = exp(-mix(U.uAbsorption + 0.085 * sediment, SILTY_DIMS * mix(0.70, 1.0 + SILTY_THICK, muddy), silt) * waterPath);
    let shelfSpan = max(60.0, U.uShelfSpan * (0.38 + current.y * 0.14));
    let innerShelf = 1.0 - exp(-opticalDepth * 0.052);
    let outerShelf = 1.0 - exp(-opticalDepth * 1.65 / shelfSpan);
    let shelfColumn = mix(U.uShallowC * 1.05, U.uShelfC * 0.74, innerShelf);
    let abyssColumn = U.uDeepC * (0.54 + current.y * 0.12);
    var body = mix(shelfColumn, abyssColumn, outerShelf);
    let pigment = mix(U.uDeepC, U.uWaterSssColor * 0.28, 0.48);
    body = mix(body, pigment, plume * 0.14 * (1.0 - outerShelf));
    body = mix(body, mix(U.uShallowC, U.uShoreTint, 0.34) * 0.72, sediment * 0.62);
    // Soil throws the light back: what a river brings down is paler than the sea
    // it runs out into, brown at the mouth and greener the more it is thinned.
    body = mix(body, SILTY_MOUTH * mix(mix(vec3f(0.62, 1.06, 1.40), vec3f(0.42, 0.64, 0.68), smoothstep(0.25, 0.6, fresh)), vec3f(1.0), muddy), silt);
    diffuseColor = vec4f(body, diffuseColor.a);

    // A shoaling front runs toward decreasing depth. Vary its spacing with
    // slope and break it into connected sheets, bubble patches and backwash.
    let shoreFade = (1.0 - smoothstep(14.0, 45.0, opticalFootprint)) * (1.0 - smoothstep(9000.0, 26000.0, viewDist));
    var shoreFoam = 0.0;
    let crestHeight = smoothstep(0.06, 0.54, incidentCrest + crests * 0.48);
    gWaterCrest = mix(crestHeight, smoothstep(0.35, 1.6, in.vCrest), seaNear(viewDist));
    let alongShoreBreak = oceanShore(vOceanRelative, vec2f(U.uTime * 0.0032, -U.uTime * 0.0024));
    if (vDepth < 11.0 && shoreFade * (strand.beach + strand.cliff) > 0.001) {
      let deep = max(vDepth, 0.0); let wide = surfWide(vOceanRelative); let water = max(vDepth + vWaveHeight * select(0.0, 1.0, ring), 0.0);
      shoreFoam = surfFoam(strand, deep, water, vOceanRelative, wide, opticalFootprint, vec2f(seaLace(plane, planeX, planeY, 1, 3.0, 0.03 * detailSample), seaLace(plane, planeX, planeY, 0, 4.0, 0.02 * detailSample.yx)))
        * shoreFade * min(U.uFoamK, 1.0) * (1.0 - silt);
      if (breezy > 0.001 && strand.beach > 0.0) {
        let h = 0.25; let up_ = surfLift(strand, deep + h * strand.fall, vOceanRelative, wide) - surfLift(strand, max(deep - h * strand.fall, 0.0), vOceanRelative, wide);
        let lean_ = -strand.toward * (clamp(up_ / (2.0 * h), -1.0, 1.0) * breezy * (1.0 - smoothstep(0.3, 2.0, opticalFootprint)));
        gWaterWind += vec2f(dot(lean_, localT), dot(lean_, localB));
      }
    }
    // Cap the windward face in broken groups. Foam density changes with sea
    // state and local fetch. No crest whitens below a gentle breeze, and
    // unresolved caps leave the share of the sea they cover (Monahan). A cap is
    // a few metres long: from high up there are none, only a paler sea.
    let steep = smoothstep(0.035, 0.21, length(gWaterMacroSlope) + length(gWaterWind) * 0.57);
    let group = incidentCrest + crests * 1.14 + (smallDetail - 0.5) * 0.30;
    let cap = smoothstep(U.uWaterWhitecap.y + 0.095, U.uWaterWhitecap.y + 0.38, group);
    let deepWater = smoothstep(1.0, 9.0, dep);
    let offshore = deepWater * (1.0 - smoothstep(1.5, 6.0, opticalFootprint));
    let whitening = smoothstep(4.0, 12.0, breeze);
    var openWhitecap = cap * steep * offshore * (0.18 + 0.82 * seaEnergy) * whitening
      * U.uWaterWhitecap.x * (0.14 + 0.62 * aeration);
    let langmuirStreak = smoothstep(0.17, 0.44, crests) * (0.18 + crestHeight) * whitening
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
    let froth = clamp(0.5 + (smallDetail - 0.5) * 2.6 + crests * 1.65, 0.0, 1.0);
    // White water peels from the moving lip. Shred its lee edge with
    // crossing chop and let the wind comb residual froth down the face.
    let downwind = U.uOceanModes[0].xyz;
    let face = -dot(gWaterMacroSlope, vec2f(dot(downwind, localT), dot(downwind, localB)));
    let breaking = smoothstep(0.27, 0.59, incidentCrest * 0.79 + face * 0.7 + crests * 0.85);
    let lip = smoothstep(0.35, 0.66, incidentCrest + face * 0.39);
    let lace = smoothstep(0.29, 0.81, froth + 0.11 * steep);
    let sheets = breaking * (0.006 + 0.48 * lace) * (0.26 + 0.74 * steep);
    let flecks = smoothstep(0.15, 0.39, crests + 0.09 * steep) * (0.055 + 0.33 * lace);
    openWhitecap = mix(openWhitecap, sheets + lip * (0.018 + 0.18 * lace) + flecks, gale);
    // Near by it is where the water has broken, and wears into a net as it dies
    if (white * breezy > 0.004) {
      let net = seaLace(plane, planeX, planeY, 1, 3.0, 0.02 * detailSample);
      let torn = smoothstep(0.94 - white, 1.12 - white * 0.6, net) * smoothstep(0.0, 0.12, white);
      openWhitecap = mix(openWhitecap, mix(torn, white * 0.7, smoothstep(0.12, 0.7, opticalFootprint)) * (0.35 + 0.65 * white) * U.uWaterWhitecap.x, breezy * (1.0 - gale));
    } else { openWhitecap *= 1.0 - breezy * (1.0 - gale); }
    openWhitecap += min(0.3, 3.84e-6 * pow(breeze, 3.41)) * U.uWaterWhitecap.x * (deepWater - offshore);
    gWaterCrest += gale * (breaking * (1.0 - lace) + steep * crestHeight * 0.6);

    var wakeFoam = 0.0;
    if (U.uRippleCount > 0 && viewDist < 4500.0) {
      let wash = oceanWash(vOceanRelative, localUp);
      gWaterWash = vec2f(dot(wash.gradient, localT), dot(wash.gradient, localB));
      gWaterWind *= 1.0 + wash.turbulence * 1.25;
      wakeFoam = wash.foam * mix(1.0, 0.18 + froth * 1.12, smoothstep(0.0, 0.22, wash.turbulence));
    }
    if (U.uStirOn.x + U.uStirOn.y > 0.0 && U.uStirOn.w < 0.5 && viewDist < 500.0) {
      let s = stirAt(vOceanRelative + U.uSeaE.xyz * vDrift.x + U.uSeaN.xyz * vDrift.y, nextX, nextY); let lean = U.uStirE.xyz * s.lean.x + U.uStirN.xyz * s.lean.y;
      gWaterWash += vec2f(dot(lean, localT), dot(lean, localB));
      let froth_ = litFroth(s.at - U.uStirRun.xy + s.lean * 0.05, s.white, coarse_, ${RIPPLE_WRAP}, vec2f(dot(U.uSunDir, U.uStirE.xyz), dot(U.uSunDir, U.uStirN.xyz)));
      if (0.92 * froth_.x > wakeFoam) { wakeFoam = 0.92 * froth_.x; gFoamLit = froth_.z; }
    }
    gWaterWakeFoam = clamp(wakeFoam, 0.0, 0.78);
    // Whoever stands beside it sees that foam is bubbles
    var laid = shoreFoam * 0.92 + openWhitecap + langmuirStreak; let beside_ = 1.0 - smoothstep(0.015, 0.07, coarse_);
    let white_ = max(gSurfCover * (0.24 + 0.26 * gSurfCover) * shoreFade * min(U.uFoamK, 1.0) * (1.0 - silt), openWhitecap);
    if (max(laid, white_) > 0.012 && beside_ > 0.0 && U.uSeaAt[0].z > 0.0) {
      let froth_ = litFroth((plane + U.uSeaAt[0].xy / U.uSeaAt[0].z) + 0.02 * detailSample, white_, coarse_, 1.0 / U.uSeaAt[0].z, vec2f(dot(U.uSunDir, U.uSeaE.xyz), dot(U.uSunDir, U.uSeaN.xyz)));
      laid = mix(laid, 0.94 * froth_.x, beside_); if (laid > wakeFoam) { gFoamLit = mix(1.0, froth_.z, beside_); }
    }
    gWaterFoam = clamp(laid + wakeFoam * (1.0 - 0.6 * laid), 0.0, 0.96);
    // Preserve a coherent water surface while allowing the actual shelf
    // geometry to read through clear shallows. Deep water is fully
    // opaque; foam locally restores full coverage. Underwater ceiling
    // (!gl_FrontFacing) renders Snell's window + TIR as an opaque boundary.
    gWaterClear = dot(transmission, vec3f(0.2126, 0.7152, 0.0722));
    gWaterEdge = edgeCoverage;
    if (!frontFacing) {
      let foamAlbedo = mix(vec3f(0.93, 0.97, 0.99),
        normalize(max(U.uShallowC, vec3f(0.02))) * 0.95, 0.16);
      diffuseColor = vec4f(mix(diffuseColor.rgb * (0.74 + 0.26 * viewCos), foamAlbedo, gWaterFoam * 0.92) * 0.12, 0.97);
    }
  }
  let metalnessFactor = U.metalness;
  let faceDirection = select(-1.0, 1.0, frontFacing);
  var normal: vec3f = normalize(vNormal);
  normal *= faceDirection;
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
      gWaterVariance += 0.01 * flux;
    }
    let slopeMag = length(finalSlope);
    let steepest = mix(0.68, 1.3, seaNear(length(vViewPosition)));
    if (slopeMag > steepest) { finalSlope *= steepest / slopeMag; }
    // Project in the fragment. Interpolated polar tangent bases can
    // cancel across the latitude where the reference axis changes.
    let localSlope = tanL * finalSlope.x + bitL * finalSlope.y;
    let eyeX = U.uOceanViewToLocal[0];
    normal = normalize(normal - (localSlope * U.uOceanViewToLocal) * inverseSqrt(dot(eyeX, eyeX)));
  }
  // What the land leaves of the sun here: for the light in the water, and for its image on it.
  var sunPastLand = 1.0;
  if (lights.numDirectionalShadows > 0u && object.receiveShadow > 0.5 && U.uOwnSun < 0.5) {
    let maps = lights.directionalLightShadows[0];
    sunPastLand = getShadow(maps.shadowMapSize, maps.shadowIntensity, maps.shadowBias, maps.shadowRadius,
      in.vDirectionalShadowCoord0, fragCoordGL(in.position));
  }
  var sunInWater = sunPastLand; let shadeX = dpdx(in.vDirectionalShadowCoord0.xyz); let shadeY = dpdy(in.vDirectionalShadowCoord0.xyz);
  if (lights.numDirectionalShadows > 0u && lights.cascadeCount > 0u && object.receiveShadow > 0.5 && U.uOwnSun < 0.5 && length(vViewPosition) < 90.0 && vDepth > 0.03) {
    sunInWater = mix(sunDown(in.vDirectionalShadowCoord0.xyz, shadeX, shadeY, normalize(vViewPosition), normalize(vSunDirView), normalize(vWaveUp), clamp(select(vDepth + vWaveHeight, gWaterSunk, gWaterSunk >= 0.0), 0.0, 4.0), fragCoordGL(in.position)), sunPastLand, smoothstep(55.0, 90.0, length(vViewPosition)));
  }
  {
    let viewDir = normalize(vViewPosition);
    let sunDirV = normalize(vSunDirView);
    let waveUp = normalize(vWaveUp);
    let sunTrans = surfaceStellarTransmission(normalize(U.uSurfaceViewToLocal * vSunDirView));
    let underN = normalize(normal);
    let refrSkyDir = normalize(mix(waveUp, -viewDir + underN * 0.36, 0.58));
    // The eye sees more of the facets turned towards it, all the more so at a
    // glancing angle: the far sea mirrors the sky well above the horizon.
    // A facet turned away hides behind its own crest: what shows in its place
    // leans towards the eye as far as it leant away.
    normal -= viewDir * (2.0 * min(dot(normal, viewDir), 0.0));
    let spread = sqrt(gWaterVariance * 0.5);
    let ndv = dot(normal, viewDir);
    let level = sqrt(max(1e-6, 1.0 - ndv * ndv));
    let seen = visibleFacets(ndv, spread);
    let lean = spread * spread * level * seen.y / max(seen.x, 1e-5);
    let facet = normalize(normal + (viewDir - normal * ndv) * (lean / level));
    var reflectionDir: vec3f = reflect(-viewDir, facet);
    // Prevent steep wave backs from reflecting below-horizon darkness
    let reflUp = dot(reflectionDir, waveUp);
    if (reflUp < 0.035) {
      reflectionDir = normalize(reflectionDir + waveUp * (0.045 - reflUp));
    }
    // Single shared surfaceWaterReflectedSky call for both above-water
    // reflection and underwater Snell's window (prevents 2x FXC inlining).
    let skySampleDir = select(refrSkyDir, reflectionDir, frontFacing);
    // Surface cloud shadows are applied once by the cloud composite after
    // this draw.
    let skyLocal = normalize(U.uSurfaceViewToLocal * skySampleDir);
    let inshore = 1.0 - smoothstep(150.0, 320.0, vDepth);
    let sampledSky = surfaceWaterReflectedSky(vLocalPos, skyLocal, select(0.0064, gWaterVariance, frontFacing), inshore);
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
      // Mean reflectance of the visible facets (Bruneton 2010).
      let fresnel = 0.0204 + 0.9796 * pow(1.0 - clamp(ndv, 0.0, 1.0), 5.0 * exp(-2.69 * spread))
        / (1.0 + 22.7 * pow(spread, 1.5));
      let galeMask = smoothstep(12.0, 45.0, U.uOceanHeight) * (1.0 - gWaterShallow);
      // A ray that leaves low soon meets the next wave and shows its face
      // instead of the sky (Smith's shadowing by the whole wind sea).
      let climb = (reflUp + sqrt(reflUp * reflUp + spread * spread)) / (2.828 * gWaterSlope);
      let visibleSky = select((3.535 + 2.181 * climb) * climb / (1.0 + (2.276 + 2.577 * climb) * climb), 1.0, climb > 1.6);
      let sunward = smoothstep(-0.31, 0.05, reflUp);
      let sunElevation = dot(sunDirV, waveUp);
      let waterDay = smoothstep(-0.14, 0.23, sunElevation) * mix(0.06, 1.0, gStarVis0);
      let upLight = mix(U.uDeepC, U.uShelfC, gWaterShallow * 0.78);
      let waveFace = upLight * (0.015 + 0.28 * waterDay);
      var coast = 0.0;
      if (inshore > 0.0) { coast = shoreHorizon(skyLocal, max(reflUp, 0.0), length(vViewPosition)) * inshore; }
      // The land the water shows is lit as land is: a slope that faces this way, by the
      // suns that stand behind the eye and by the sky. With the sun beyond it it is dark.
      var landLight = vec3f(0.0);
      if (coast > 0.0) {
        let bank = normalize(waveUp * 0.75 - skySampleDir * 0.66);
        landLight = 0.6 * (surfaceSkyIrradiance(normalize(vLocalPos), U.uShoreTint) * (1.0 - lights.deckLight.a) + lights.deckLight.rgb)
          + U.uSunColor * sunTrans * (U.uSunEnergy * U.air_uRadianceScale * max(0.0, dot(bank, sunDirV)));
        if (U.uSecondarySunEnergy > 0.0001) {
          let second = normalize(vSecondarySunDirView);
          landLight += U.uSecondarySunColor * surfaceStellarTransmission(normalize(U.uSurfaceViewToLocal * second))
            * (U.uSecondarySunEnergy * U.air_uRadianceScale * max(0.0, dot(bank, second)));
        }
        // (woods and hollows keep a good part of it)
        landLight *= U.uShoreTint * 0.13;
      }
      let horizon = mix(sampledSky, landLight + sampledSky * 0.13, coast);
      // That face mirrors less of the horizon the further down the ray strikes it.
      let reflection = mix(waveFace + horizon * (0.45 * smoothstep(-0.3, 0.1, reflUp)), horizon, visibleSky);
      var mirrored = reflection * fresnel;

      // One solar image per facet near the eye, one sheet of light from orbit:
      // the same lobe, fed by whatever slopes this pixel cannot resolve.
      if (sunElevation > -0.02) {
        let beam = U.uSunColor * sunTrans * (U.uSunEnergy * U.air_uRadianceScale);
        if (max(beam.r, max(beam.g, beam.b)) > 0.0001) {
          let glitter = sunGlitter(normal, viewDir, sunDirV, gWaterVariance, seen.x) * sunward * (1.0 - coast);
          if (glitter > 0.0002) {
            mirrored += beam * (glitter * sunPastLand) * sunThroughCloud(vLocalPos, normalize(U.uSurfaceViewToLocal * sunDirV));
          }
        }
      }
      if (U.uSecondarySunEnergy > 0.0001) {
        let second = normalize(vSecondarySunDirView);
        mirrored += U.uSecondarySunColor * (U.uSecondarySunEnergy * U.air_uRadianceScale)
          * surfaceStellarTransmission(normalize(U.uSurfaceViewToLocal * second))
          * (sunGlitter(normal, viewDir, second, gWaterVariance, seen.x) * sunward
            // (the maps are the first sun's, and good for one that stands beside it)
            * mix(1.0, sunPastLand, smoothstep(0.90, 0.98, dot(second, sunDirV))));
      }
      // Hold the brightest facets where the eye and the bloom clip anyway.
      mirrored /= 1.0 + max(mirrored.r, max(mirrored.g, mirrored.b)) * 0.025;

      // Transmission is concentrated at thin, backlit crests. Dark troughs
      // remain the local sea colour, even under the grazing sky reflection.
      let backlight = pow(max(0.0, dot(viewDir, -sunDirV)), 3.0);
      // Light scattered by bubbles beneath the white water. Keep its
      // colour visible even under the diffuse sky of a storm.
      var inner = U.uWaterSssColor * galeMask * waterDay
        * (0.012 + 0.14 * gWaterCrest * (0.5 + 0.5 * gWaterFacetLight));
      // Only a lip close enough to be seen as one is thin enough to glow.
      let lip = 1.0 - smoothstep(0.25, 1.6, gWaterFootprint);
      let lift = gWaterCrest * (0.18 + gWaterFacetLight * 0.82) * smoothstep(0.05, 0.3, length(gWaterMacroSlope) + length(gWaterWind) * 0.5);
      let tint = mix(U.uWaterSssColor, U.uShallowC, 0.24 + gWaterShallow * 0.34);
      inner += tint * U.uWaterSssStrength * sunTrans * (waterDay * mix(0.25, 1.0, sunInWater))
        * (lift * lip * (0.02 + backlight * 0.23) + gWaterShallow * 0.025);
      inner *= (1.0 - 0.8 * gUnderDeck) * gWaterBefore;

      // Everything mirrored lies on top of the pane, whatever shows through it.
      let through = gWaterClear * (1.0 - fresnel);
      let open = 1.0 - gWaterFoam;
      let opaque = max(0.02, 1.0 - through * open);
      let foamAlbedo = mix(vec3f(0.93, 0.97, 0.99),
        normalize(max(U.uShallowC, vec3f(0.02))) * 0.95, 0.16) * (0.62 * gFoamLit);
      diffuseColor = vec4f((diffuseColor.rgb * (1.0 - fresnel) * (1.0 - gWaterClear) * open + foamAlbedo * gWaterFoam) / opaque,
        opaque * gWaterEdge);
      totalEmissiveRadiance += (mirrored + inner * (1.0 - fresnel)) * (open / opaque);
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
      // Light comes back out of the water column, not off its facets.
      // (and a mat of bubbles smothers the small waves under it)
      normal = normalize(mix(waveUp, normal, 0.25 + mix(0.08, 0.5, smoothstep(0.012, 0.06, gWaterFootprint)) * gWaterFoam));
    }
  }
  var material: PhysicalMaterial;
  material.diffuseColor = diffuseColor.rgb;
  material.diffuseContribution = diffuseColor.rgb * (1.0 - metalnessFactor);
  material.metalness = metalnessFactor;
  material.roughness = 1.0;

  let specularIntensityFactor = U.specularIntensity;
  let specularColorFactor = U.specularColor;
  material.specularF90 = mix(specularIntensityFactor, 1.0, metalnessFactor);
  material.specularColor = min(pow2((U.ior - 1.0) / (U.ior + 1.0)) * specularColorFactor, vec3f(1.0)) * specularIntensityFactor;
  material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);

${SURFACE_LIGHTING_WGSL.replace(/getShadow\([^;]*\)/, 'mix(sunInWater, sunPastLand, gWaterFoam)')}
  var fragColor = vec4f(outgoingLight, diffuseColor.a);
  if (U.fog > 0.5) { fragColor = vec4f(applyFog(fragColor.rgb, in.vFogDepth), fragColor.a); }
  // Offshore blend
  return fragColor;
}
`;

// Root-mean-square slope of the shared wave field for a metre of significant
// height, and the wavenumber where that slope sits. Its axes point anywhere,
// so a third of each gradient is vertical and never tilts the water.
function fieldSlope(field) {
  let power = 0, moment = 0;
  for (const { k, weight } of field?.modes ?? []) {
    const slope = (weight * field.normalization * k) ** 2 / 3;
    power += slope;
    moment += slope * k;
  }
  return new Vector2(Math.sqrt(power), power > 0 ? moment / power : 1);
}

export const portOceanMaterial = worldMaterialPort(function (material, planet) {
  if (!material.userData.waterUniforms) return material;
  const emissive = material.emissive.clone();
  const tidal = Boolean(material.userData.oceanTidalField);
  material.userData.wgslWorld = {
    oceanGrid: true,
    adapt: offshoreProgram,
    get version() { return Number(materialBudget.compactWater); },
    code: THREE_LIGHTING_WGSL + GRID_MORPH + bindings + SURFACE_ATMOSPHERE_WGSL
      + STIR + (tidal ? tidalEvent : ordinaryEvent) + oceanWGSL(tidal),
    attributes: [['position'], ['normal'], ['aLocal'], ['aDepth'], ['aPositionDelta'],
      ['aNormalDelta'], ['aDepthDelta'], ['aLodMorph'], ['aNearPatchPass'], ['aWaterCell']],
    layout: OCEAN_LAYOUT,
    // The rebased ocean frame and ripple atlas belong to the camera and
    // planet. Patch selection, LOD morph and cell size come from vertices.
    bindingScope: 'pass',
    textures,
    // Only the world the camera is at may hold a frame up for its sea.
    get firstDrawRequired() { return planet?.lod?.focused !== false; },
    chunkBundles: true,
    phase: 'transparent',
    state: { blend: 'alpha', depthWrite: true, cullMode: 'none' },
    temporalWater: true,
    onCompile(mat, renderer) {
      const { uniforms } = runOnBeforeCompile(mat, renderer);
      const emptyEye = new Vector4(0,0,0,0), emptyShell = new Vector2();
      const ground = () => planet?.terrainMaterial?.userData.wgslWorld?.ground;
      const noAxis = new Vector3(), noCharts = new Float32Array(20 * shadeSlots), lent = () => mat.userData.cloudShade;
      const sea = LOOK.sea ? seaWaves(renderer.backend.device) : null, ring = mat.userData.seaRing, anchor = mat.userData.oceanSamplingAnchor, eye = mat.userData.oceanEye;
      const seaE = new Vector4(1, 0, 0, 1), seaN = new Vector4(0, 1, 0, 0), seaAt = SEA_TILES.map(() => new Vector4()), seaHeights = new Vector4(), seaFoot = new Vector4(), seaBed = new Vector4(0, 0, 0, 30), seaRing = new Vector4(0, 1, 0, 0);
      const breeze = () => Math.max(5.2 * (planet?.oceanClimate?.windScale ?? 1) * 0.7, mat.userData.oceanState?.surfaceWindSpeed ?? 5.2 * (planet?.oceanClimate?.windScale ?? 1));
      mat.userData.seaLift = (local, depth) => sea?.heightAt(planet, local, depth) ?? 0;
      const stir = stirUniforms(planet, () => anchor ?? noAxis, renderer.backend.device); fitStir(mat.userData.wgslWorld, renderer.backend.device, 'uDetailTexSampler'); fitBehind(mat.userData.wgslWorld, renderer.backend.device);
      const behind = waterBehind(renderer.backend.device);
      mat.userData.wgslWorld.beforeBind = () => {
        stir.update();
        const height = eye ? eye.length() - planet.seaRadius : Infinity;
        if (height > -3 && height < 90) behind.asked = 3;
        let on = Boolean(sea && ring && planet.lod?.focused !== false && height < 1700 && height > -400);
        if (on) {
          sea.leaning(ring.toward, ring.shore);
          on = sea.step({ planet, eye, seconds: uniforms.uTime.value, wind: breeze(), field: mat.userData.oceanWaveField,
            mss: Math.min(0.003 + 0.00512 * breeze(), 0.11) * (0.5 + 0.5 * (mat.userData.oceanState?.seaState?.capillaryAmp ?? 1)) / uniforms.uWaterOpticsParams.value.x });
        }
        if (ring) ring.ready = on;
        if (sea && (on || sea.planet === planet)) sea.strength = on ? 1 : 0;
        seaRing.set(on ? ring.reach : 0, ring?.bend ?? 1, on ? 1 : 0, on && height > 0 ? 1 : 0);
        if (!on) {
          if (materialBudget.compactWater) seaFoot.w = Math.min(height, 1e9);
          return;
        }
        lightSea(renderer.backend.device, sea, height);
        const { along, across, foot } = sea, x = foot.x - anchor.x, y = foot.y - anchor.y, z = foot.z - anchor.z;
        seaE.set(along.x, along.y, along.z, planet.seaRadius); seaN.set(across.x, across.y, across.z, 0); seaFoot.set(x, y, z, height);
        if (ring) { const { deep, at, fall } = ring; seaBed.set(fall.x, fall.y, fall.z, deep + (foot.x - at.x) * fall.x + (foot.y - at.y) * fall.y + (foot.z - at.z) * fall.z); }
        const u = x * along.x + y * along.y + z * along.z, v = x * across.x + y * across.y + z * across.z, part = (n) => n - Math.floor(n);
        SEA_TILES.forEach((size, i) => seaAt[i].set(part(sea.phase[i][0] - u / size), part(sea.phase[i][1] - v / size), 1 / size, sea.rough[i]));
        seaHeights.set(...sea.calm, sea.layer);
      };
      const seaWind = new Vector4(), swellSlope = fieldSlope(mat.userData.oceanWaveField);
      mat.userData.wgslWorld.uniforms = {
        uDeck: { get value() { return mat.userData.reflectionGrid ?? null; } },
        uDeckEye: { get value() { return mat.userData.reflectionGrid?.origin ?? emptyEye; } },
        uDeckShell: { get value() { return mat.userData.reflectionGrid?.shell ?? emptyShell; } },
        ...uniforms, ...stir.uniforms, ...leeUniforms(planet, anchor ?? noAxis), uFilm: weatherFilm.uFilm,
        uAurora: { get value() { return planet?.aurora ?? emptyEye; } },
        uGroundPage: { get value() { return ground()?.params ?? emptyEye; } },
        uGround: { get value() { return ground()?.atlas?.map; } },
        uGroundTable: { get value() { return ground()?.tableMap; } },
        uSwellSlope: { value: swellSlope },
        uBehind: { get value() { return behind.ready ? 1 : 0; } }, uBehindDepth: { get value() { return behind.ready ? behind : null; } },
        uSeaE: { value: seaE }, uSeaN: { value: seaN }, uSeaAt: { value: seaAt }, uSeaCalm: { value: seaHeights },
        uSeaBed: { value: seaBed }, uSeaFoot: { value: seaFoot }, uSeaRing: { value: seaRing }, uOceanAnchor: { value: anchor ?? noAxis },
        uSeaMoves: { get value() { return sea?.moves.texture ? sea.moves : null; } }, uSeaSlopes: { get value() { return sea?.slopes.texture ? sea.slopes : null; } },
        uCloudShadeMap: { get value() { return lent()?.shade.texture ? lent().shade : null; } },
        uShadeShell: { get value() { return lent()?.uShadowOn.value ? lent().uShadeShell.value : 0; } },
        uShadeCharts: { get value() { return lent()?.uShadeCharts.value ?? noCharts; } },
        uShadeWideX: { get value() { return lent()?.uShadeWideX.value ?? noAxis; } },
        uShadeWideY: { get value() { return lent()?.uShadeWideY.value ?? noAxis; } },
        uShadeWide: { get value() { return lent()?.uShadeWide.value ?? noAxis; } },
        uSeaWind: { get value() {
          const state = mat.userData.oceanState;
          const prevailing = 5.2 * (planet?.oceanClimate?.windScale ?? 1);
          // A lull ashore or aloft still leaves the open sea its breeze.
          return seaWind.set(Math.max(prevailing * 0.7, state?.surfaceWindSpeed ?? prevailing), prevailing,
            state?.seaState?.capillaryAmp ?? 1, hazeOver(planet));
        } },
        uSkyDust: skyDust(uniforms, planet),
        ...surfaceLutUniforms(uniforms),
        diffuse: { get value() { return mat.color; } },
        opacity: { get value() { return mat.opacity; } },
        emissive: { get value() { return emissive.copy(mat.emissive).multiplyScalar(mat.emissiveIntensity); } },
        metalness: { get value() { return mat.metalness; } },
        ior: { get value() { return mat.ior; } },
        specularIntensity: { get value() { return mat.specularIntensity; } },
        specularColor: { get value() { return mat.specularColor; } },
        fog: { get value() { return mat.fog ? 1 : 0; } },
      };
    },
  };
  return material;
}, { userData: ['waterUniforms', 'oceanWaveField', 'oceanTidalField', 'oceanSamplingAnchor', 'oceanState', 'oceanEye', 'seaRing'] });
