import { woodlandView, lightIsolation, woodlandLight, localAir } from '../../../vegetation/woodland-view.js';
import { STAND_HIGH, STAND_TONE_WGSL } from '../../../vegetation/stand-tone.js';
import { weatherFilm } from '../../../weather/precipitation.js';
import { rainFilmWGSL } from './rain-film-wgsl.js';
import { regolithShader, terrainFieldShader } from '../../../regolith-shader.js';
// Line-for-line WGSL translation of the terrain surface program for the WGSL
// world renderer (migration C2, docs/engine-webgpu.md): planet.terrainMaterial,
// a MeshStandardMaterial patched by applyTerrainDetail (src/shaders-webgl.js)
// plus the surface atmosphere (src/surface-atmosphere.js). Source: the
// program WebGL compiles (cache key terrain-layered-pbr-v27-bedding-false),
// captured with `node tools/webgpu-world/capture-programs.js terrain-layered
// <ground|lowflight|orbit>`; all three views compile the same single variant
// (STELLAR_UNION_OCCLUSION 0, SURFACE_CLOUD_SCREEN 0, SURFACE_CLOUD_MEDIUM 0,
// FOG_EXP2, PCF sun shadow). Gate: tools/webgpu-world/terrain-paritytest.js.
//
// Translation notes:
// - three's chunks come from the shared library (../three-chunks-wgsl.js);
//   the light loops run to the lights.num* counts (WebGL unrolled 4 point
//   lights and 1 directional) with the patch's per-light transmission
//   applied in each iteration, as the unrolled GLSL does.
// - The GLSL globals (gSnowW ...) are var<private>; the varyings the helper
//   functions read as globals (vViewPosition, vLocalPos) are copied into
//   private globals at the top of fs.
// - Functions the program declares but never calls are not carried:
//   rand, equirectUv, LTC_*, IBLSheenBRDF, EnvironmentBRDF, synopticCoverage,
//   eclipseVisibility, air_stellarDiscVisibility, air_localStellarVisibility,
//   air_sphereHits, air_ozoneDensity, air_eclipseVisibility,
//   air_starScatterWithPhase, air_starScatter, mediumIntegral, mediumStep,
//   airSample, air_airIntegrateSteps, airIntegrate, atmosphereSampleBoundary,
//   surfaceWaterReflectedSky; neither are the unused uCloudTex / uCloudK /
//   uCloudMat / uEclipse* / cloud_* uniforms and the vRadialView varying.
// - surface-atmosphere-wgsl.js shares the prefixed air_* transport functions
//   and their lighting inputs with the ocean.
// - WGSL reserves `macro`: that local is `macro_`.
// - Logarithmic depth is dropped (reversed depth); linearToOutputTexel is
//   the identity (linear HDR target).
// - Texture sampling inside non-uniform branches is legal in GLSL, so the
//   entry points carry @diagnostic(off, derivative_uniformity).
// - vs_shadow is the terrain's customDepthMaterial (terrainDepthMaterial):
//   MeshDepthMaterial with `transformed += aPositionDelta * aLodMorph`.
import { GRID_MORPH } from '../grid-morph.js';
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { SURFACE_LAYOUT, SURFACE_ATMOSPHERE_WGSL, SURFACE_LIGHTING_WGSL, surfaceLutUniforms } from './surface-atmosphere-wgsl.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';
import { GROUND_COVER_WGSL } from '../ground-cover-wgsl.js';
import { emptyContact } from '../../../vegetation/woodland-floor.js';
import { TerrainPageCache, PAGE_WGSL } from '../terrain-page-cache.js';
import { NEAR_SCANS } from '../../../terrain-scan-manifest.js';
import { SCAR_CAP, scarSpan, vegetationDisturbance } from '../../../vegetation/disturbance.js';

const NEAR_LAYERS = NEAR_SCANS.length;

// Material uniform block U, in declaration order (only what the program reads).
export const TERRAIN_LAYOUT = [
  ['uFilm', 'vec4f'], ['uAwning', 'f32'], ['uViewToHull','mat4x4f'],
  ['diffuse', 'vec3f'], ['opacity', 'f32'], ['emissive', 'vec3f'], ['roughness', 'f32'],
  ['metalness', 'f32'], ['fog', 'f32'],
  ['uLandingPad', 'vec4f'], ['uLandingRadius', 'f32'],
  ['uTime', 'f32'], ['uSeaCausticK', 'f32'], ['uSeaAbsorption', 'vec3f'], ['uEarthLike', 'f32'],
  ['uSeaScatter', 'vec3f'], ['uDetailK', 'f32'],
  ['uTerrainViewToLocal', 'mat3x3f'], ['uTerrainDomains', 'array<vec4f, 14>'],
  ['uCoverPhase', 'vec4f'], ['uMeadowTurns', 'f32'], ['uMeadowReach', 'f32'], ['uMeadowWind', 'vec4f'],
  ['uFloorU', 'vec4f'], ['uFloorV', 'vec4f'], ['uFloorCentre', 'vec2f'],
  ['uScrubU', 'vec4f'], ['uScrubV', 'vec4f'],
  ['uStandU', 'vec4f'], ['uStandV', 'vec4f'], ['uStandRange', 'vec4f'],
  ['uBed', 'vec4f'], ['uIceSurface', 'f32'],
  ['uBasinUp', 'vec4f'], ['uBasinU', 'vec4f'], ['uBasinV', 'vec4f'],
  ['uMacroK', 'f32'], ['uSnowK', 'f32'], ['uSnowLine', 'f32'], ['uSnowBand', 'f32'],
  ['uSnowColor', 'vec3f'], ['uSnowCap', 'f32'],
  ['uLandT', 'array<vec4f, 7>'], ['uLandC', 'array<vec3f, 7>'],
  ['uSeaT', 'array<vec4f, 7>'], ['uSeaC', 'array<vec3f, 7>'],
  ['uPlanetR', 'f32'], ['uLandN', 'f32'], ['uSeaN', 'f32'], ['uHasSea', 'f32'],
  ['uMeadowC', 'vec3f'], ['uT0', 'f32'],
  ['uRockC', 'vec3f'], ['uTSpan', 'f32'],
  ['uCanopySun', 'vec3f'], ['uTCurve', 'f32'],
  ['uCanopyC', 'vec3f'], ['uSeaDepthSpan', 'f32'],
  ['uCanopyRainC', 'vec3f'],
  ['uForestC', 'vec3f'], ['uSlopeLo', 'f32'],
  ['uBlotchC', 'vec3f'], ['uSlopeHi', 'f32'],
  ['uStripeA', 'vec3f'], ['uStripeK', 'f32'],
  ['uStripeB', 'vec3f'], ['uExtraMode', 'f32'],
  ['uExtraC', 'vec3f'],
  ['uScanFrame', 'mat3x3f'], ['uScanPhase', 'array<vec4f, 4>'], ['uScanTile', 'array<vec4f, 4>'],
  ['uNearMean', `array<vec3f, ${NEAR_LAYERS}>`], ['uNearLay', `array<vec4f, ${NEAR_LAYERS}>`], ['uAerialMean', 'array<vec3f, 4>'],
  ['uNearReady', 'f32'], ['uAerialReady', 'f32'],
  ['uScarCount', 'i32'],
  ['uScarPos', `array<vec4f, ${SCAR_CAP}>`],
  ['uScarData', `array<vec4f, ${SCAR_CAP}>`],
  ['uScarFwd', `array<vec4f, ${SCAR_CAP}>`],
  ['uScarRight', `array<vec4f, ${SCAR_CAP}>`],
  ...SURFACE_LAYOUT,
];

// Scanned ground comes as texture arrays (src/terrain-scan-layers.js).
const TEXTURES = [
  ['uDetailTex', 1], ['uNearColor', 3, 'array'], ['uNearDetail', 5, 'array'],
  ['uAerialColor', 7, 'array'], ['uAerialDetail', 9, 'array'],
  ['air_tOpticalDepth', 15], ['air_tMultipleScattering', 17],
  ['uFloorContact', 20],
  ['uScrubContact', 22],
  ['uBasin', 24], ['uBeds', 26], ['uStand', 28],
];
const MACRO_TERRAIN_BINDING = 19;

const uniformStruct = 'struct TerrainUniforms {\n'
  + TERRAIN_LAYOUT.map(([name, type]) => `  ${name}: ${type},`).join('\n') + '\n}\n'
  + '@group(2) @binding(0) var<uniform> U: TerrainUniforms;\n'
  + TEXTURES.map(([name, binding, kind]) => `@group(2) @binding(${binding}) var ${name}: texture_2d${kind === 'array' ? '_array' : ''}<f32>;\n`
    + `@group(2) @binding(${binding + 1}) var ${name}Sampler: sampler;`).join('\n') + '\n'
  + `@group(2) @binding(${MACRO_TERRAIN_BINDING}) var uMacroTerrainMap: texture_2d<f32>;\n`;

export const terrainWGSL = THREE_LIGHTING_WGSL + uniformStruct + PAGE_WGSL + /* wgsl */`
// Linear filtering of both bytes preserves elevation across byte carries.
fn surveyedElevation(sample: vec4f) -> f32 {
  return dot(sample.rg, vec2f(65280.0,255.0)) - 4096.0;
}

// The distant planetary atlas misses narrow spurs. Trace the local horizon
// against the static relief, never against a transient quadtree level.
fn basinSun(uv: vec2f, h: f32, up: vec3f, mu: f32) -> f32 {
  if (mu <= -0.02 || mu >= 0.87) { return 1.0; }
  let ray = normalize(U.uCanopySun - mu*up);
  let travel = vec2f(dot(ray,U.uBasinU.xyz),dot(ray,U.uBasinV.xyz)) * U.uBasinU.w / U.uMacroBodyR;
  let slope = mu * inverseSqrt(1.0 - mu*mu);
  var distanceM = U.uBasinV.w;
  var excess = 0.0;
  // The regional horizon already covers distant blockers. Keep the
  // higher-frequency survey for crests within the first kilometre.
  for (var k = 0; k < 15; k++) {
    if (k >= 9 && gRidgeSun.y >= 1.0) { break; }
    let at = uv + travel * distanceM;
    if (any(at < vec2f(0.005)) || any(at > vec2f(0.995))) { break; }
    let blocker = surveyedElevation(textureSampleLevel(uBasin,uBasinSampler,at,0.0));
    let grade = (blocker - h - 9.0) / distanceM - distanceM / (2.0 * U.uMacroBodyR);
    excess = max(excess,(grade-slope) * select(1.0,1.0-gRidgeSun.y,k >= 9));
    distanceM *= 1.39;
  }
  return 1.0 - 0.88 * smoothstep(0.003,0.068,excess) * (1.0-smoothstep(0.66,0.87,mu));
}
// ---- varyings read as globals by the helper functions, and the patch globals
var<private> gSnowW: f32 = 0.0;
var<private> gAlpineRelief: f32 = 0.0;
var<private> gRockRelief: f32 = 0.0;
var<private> gRockSlope: vec3f = vec3f(0.0);
var<private> gRockWeight: f32 = 0.0;
${woodlandLight}
${STAND_TONE_WGSL}
var<private> gWoodShade: f32 = 0.0;      // how far the canopy of a wood shuts the sky off from this ground
var<private> gWoodSun: f32 = 0.0;        // how much of the sun that canopy keeps off it, where no shadow map can say
var<private> gCanopyFar: f32 = 0.0;      // share of this pixel that is a wood's canopy painted on the ground, too far for trees
var<private> gCanopySun: vec3f = vec3f(0.0); // the sun a canopy catches and passes on that the level ground it is painted on does not
var<private> gMeadow: f32 = 0.0;
var<private> gSlopeBreak: f32 = 0.0;
var<private> gPatch: f32 = 0.0;
var<private> gShoreWet: f32 = 0.0;
var<private> gSand: f32 = 0.0;
var<private> gStrand: f32 = 0.0;         // on a beach, whatever it is made of
var<private> gShoreStony: f32 = 0.0;     // share of that beach that is stones, not sand
var<private> gSurfaceRoughness: f32 = 0.82;
var<private> gGrassCanopy: f32 = 0.0;
var<private> gNearK: f32 = 0.0;          // how much of the pixel is scanned ground
var<private> gScanSlope: vec2f = vec2f(0.0);  // scan relief, along the chart's T and B
${SURFACE_ATMOSPHERE_WGSL}
${GROUND_COVER_WGSL}

// Two heights in the same stand. At grazing angles a pixel may span tens
// of metres of bare ground lengthwise while still resolving metre-wide
// crowns across the slope. Filter for the standing stems, then fade out
// the parallax before the ground footprint runs away at the horizon.
fn meadowRelief(chart: vec2f, view: vec3f, sun: vec3f, depth: f32, footprint: f32,
                grazing: f32, breeze: f32, lean: f32) -> vec3f {
  let phase = U.uScanPhase[3];
  let crown = chart * phase.w + phase.xy;
  let scale = phase.w * f32(textureDimensions(uDetailTex, 0).x);
  let mip = max(0.0, log2(max(footprint * scale, 1.0)));
  let base = textureSampleLevel(uDetailTex, uDetailTexSampler, crown, mip).rg - 0.5;
  let height = (0.18 + depth * 0.68) * (1.0 + base.x);
  let parallax = view.xy * (height / max(abs(view.z), 0.18));
  let drift = (U.uMeadowWind.xy * breeze + vec2f(lean,-lean)) * height * 0.42;
  let offset = parallax - drift + vec2f(base.y, -base.x) * 1.7;
  let head = textureSampleLevel(uDetailTex, uDetailTexSampler, crown + offset * phase.w, mip).rg - 0.5;
  let fine = U.uScanPhase[2];
  let tip = textureSampleLevel(uDetailTex, uDetailTexSampler,
    (chart + offset) * fine.w + fine.xy, mip + 1.6).rg - 0.5;
  let stalks = (tip.x + tip.y * 0.68) * (1.0 - smoothstep(0.55, 2.8, footprint));
  let face = head.y + stalks * 0.8;
  let shade = clamp(face + (head.x - base.x) * 0.52 + base.y * 0.34, -0.34, 0.41);
  let normal = vec2f(head.x - base.x + stalks, face - base.y) + drift * 0.5;
  return vec3f(normal * 0.46, shade * (0.66 + 0.34 * grazing) + dot(normal,sun.xy) * 0.15);
}

fn terrainDetailPosition() -> vec3f { return U.uTerrainViewToLocal * -vViewPosition; }
// Bend the repeated 26 m relief with a slower, independently phased
// field. Mip 4 filters out sub-5 m wrinkles so the warp stays smooth.
// Each axis uses both others, including on an axis-aligned plain.
fn terrainReliefDrift(p: vec3f) -> vec3f {
  let heath = U.uTerrainDomains[13];
  let q = p * heath.w + heath.xyz;
  let a = textureSampleLevel(uDetailTex, uDetailTexSampler, q.yz, 4.0).rg - vec2f(0.5);
  let b = textureSampleLevel(uDetailTex, uDetailTexSampler, q.zx + vec2f(0.35, 0.61), 4.0).rg - vec2f(0.5);
  let c = textureSampleLevel(uDetailTex, uDetailTexSampler, q.xy + vec2f(0.74, 0.23), 4.0).rg - vec2f(0.5);
  return vec3f(a.x + b.y, b.x + c.y, c.x + a.y) * 8.5;
}

// Layers of the scan arrays (src/terrain-scan-manifest.js).
const NEAR_TURF: i32 = 0;
const NEAR_LITTER: i32 = 1;
const NEAR_SOIL: i32 = 2;
const NEAR_DRY: i32 = 3;
const NEAR_ROCK: i32 = 4;
const NEAR_SCREE: i32 = 5;
const NEAR_SAND: i32 = 6;
const NEAR_SNOW: i32 = 7;
const NEAR_MOSS: i32 = 8;
const NEAR_WET_SAND: i32 = 9;
const NEAR_SHINGLE: i32 = 10;
const NEAR_ALPINE: i32 = 11;
const NEAR_THAW: i32 = 12;
const NEAR_LAYERS: i32 = ${NEAR_LAYERS};
const SCAN_LUMA: vec3f = vec3f(0.2126, 0.7152, 0.0722);

// An aerial scan laid without a repeat: each cell of a hexagonal grid takes
// the scan from its own random place and the three nearest cells are blended
// (Heitz & Neyret; Mikkelsen's hex tiling). The tile argument is the absolute tile of the
// chart origin, so the cells stay put when the eye crosses a tile.
fn scanHash(p: vec2f) -> vec2f {
  let q = fract(vec3f(p.xyx) * vec3f(0.1031, 0.1030, 0.0973));
  let r = q + dot(q, q.yzx + 33.33);
  return fract((r.xx + r.yz) * r.zy);
}
// Build a different scan frame at each lattice vertex. The offset alone
// cannot break a wall of identical diagonal slabs. Use the same transform
// for the sample footprint and rotate the scanned slope back to the chart.
struct AerialSample {
  color: vec3f,
  slope: vec2f,
}
fn aerialPatch(layer: i32, id: vec2f, offset: vec2f, dx: vec2f, dy: vec2f, lit: bool) -> AerialSample {
  let hash = scanHash(id);
  let turn = hash - vec2f(0.5);
  let axis = turn * inverseSqrt(max(dot(turn, turn), 1e-8));
  let basis = mat2x2f(axis, vec2f(-axis.y, axis.x));
  let scale = 0.74 + 0.65 * fract(dot(hash, vec2f(13.71, 5.31)));
  let frame = basis * scale;
  let local = vec2f(offset.x + offset.y * 0.5, offset.y * 0.8660254) / 1.7;
  let uv = frame * local + hash;
  let gx = frame * dx;
  let gy = frame * dy;
  let rgb = textureSampleGrad(uAerialColor, uAerialColorSampler, uv, layer, gx, gy).rgb;
  var slope = vec2f(0.0);
  if (lit) {
    let n = textureSampleGrad(uAerialDetail, uAerialDetailSampler, uv, layer, gx, gy).rg * 2.0 - 1.0;
    slope = vec2f(n.x, -n.y) * basis;
  }
  return AerialSample(rgb, slope);
}
fn aerialUnrepeated(layer: i32, uv: vec2f, tile: vec2f, dx: vec2f, dy: vec2f, lit: bool) -> AerialSample {
  let skewed = mat2x2f(1.0, 0.0, -0.57735027, 1.15470054) * ((uv + tile) * 1.7);
  let cell = floor(skewed);
  let f = fract(skewed);
  let z = 1.0 - f.x - f.y;
  let s = step(0.0, -z);
  let s2 = 2.0 * s - 1.0;
  var k = vec3f(-z * s2, s - f.y * s2, s - f.x * s2);
  k = k * k * k;
  k /= k.x + k.y + k.z;
  let i = vec2f(s, s);
  let j = vec2f(s, 1.0 - s);
  let l = vec2f(1.0 - s, s);
  let a = aerialPatch(layer, cell + i, f - i, dx, dy, lit);
  let b = aerialPatch(layer, cell + j, f - j, dx, dy, lit);
  let c = aerialPatch(layer, cell + l, f - l, dx, dy, lit);
  return AerialSample(a.color * k.x + b.color * k.y + c.color * k.z,
    a.slope * k.x + b.slope * k.y + c.slope * k.z);
}
// The same for a near scan's wide lay. Ten metres of slabs or pebbles laid
// edge to edge show as rows across a hillside; here no two patches of ground
// are the same ten metres.
fn nearUnrepeated(layer: i32, uv: vec2f, tile: vec2f, dx: vec2f, dy: vec2f) -> vec4f {
  let skewed = mat2x2f(1.0, 0.0, -0.57735027, 1.15470054) * ((uv + tile) * 1.3);
  let cell = floor(skewed);
  let f = fract(skewed);
  let z = 1.0 - f.x - f.y;
  let s = step(0.0, -z);
  let s2 = 2.0 * s - 1.0;
  var k = vec3f(-z * s2, s - f.y * s2, s - f.x * s2);
  k = k * k * k;
  k /= k.x + k.y + k.z;
  let a = textureSampleGrad(uNearColor, uNearColorSampler, uv + scanHash(cell + vec2f(s, s)), layer, dx, dy);
  let b = textureSampleGrad(uNearColor, uNearColorSampler, uv + scanHash(cell + vec2f(s, 1.0 - s)), layer, dx, dy);
  let c = textureSampleGrad(uNearColor, uNearColorSampler, uv + scanHash(cell + vec2f(1.0 - s, s)), layer, dx, dy);
  return a * k.x + b * k.y + c * k.z;
}
@diagnostic(off, derivative_uniformity)
fn triChannels(p: vec3f, w: vec3f, domain: vec4f) -> vec2f {
  let q = p * domain.w + domain.xyz;
  let a = textureSample(uDetailTex, uDetailTexSampler, q.yz).rg;
  let b = textureSample(uDetailTex, uDetailTexSampler, q.zx).rg;
  let c = textureSample(uDetailTex, uDetailTexSampler, q.xy).rg;
  return a * w.x + b * w.y + c * w.z;
}
fn triDetail(p: vec3f, w: vec3f, domain: vec4f, ch: i32) -> f32 {
  let m = triChannels(p, w, domain);
  return select(m.g, m.r, ch == 0);
}
fn terrainHash(pIn: vec3f) -> f32 {
  var p = fract(pIn * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
${rainFilmWGSL}
${terrainFieldShader(true)}
// The crowns of a wood seen from above. x: distance from the middle of the
// nearest crown, in crown spacings; y: how far toward the sun this point lies
// on that crown; z: a number that crown keeps to itself.
fn canopyCrowns(p: vec3f, sun: vec3f) -> vec3f {
  let corner = floor(p - 0.5);
  var best = 9.0;
  var toward = 0.0;
  var own = 0.0;
  for (var i = 0; i < 8; i++) {
    let cell = corner + vec3f(f32(i & 1), f32((i >> 1) & 1), f32((i >> 2) & 1));
    let a = terrainHash(cell);
    let offset = p - cell - 0.17 - 0.66 * vec3f(a,
      terrainHash(cell + vec3f(17.3, 5.1, 9.7)), terrainHash(cell + vec3f(3.9, 41.7, 23.3)));
    let d = dot(offset, offset);
    if (d < best) { best = d; toward = dot(offset, sun); own = fract(a * 57.31); }
  }
  return vec3f(sqrt(best), toward, own);
}
fn terrainRegionalField(p: vec3f) -> f32 {
  let broad = terrainField(p * 0.000035);
  let rotated = vec3f(dot(p, vec3f(0.36, 0.48, -0.8)),
    dot(p, vec3f(-0.8, 0.60, 0.0)), dot(p, vec3f(0.48, 0.64, 0.60)));
  let regional = terrainField(rotated * 0.00032 + broad * 2.4);
  let drainage = terrainField(rotated.yzx * 0.0011 + regional * 3.1);
  let fine = terrainField(rotated.zxy * 0.0037 + drainage * 1.8);
  return broad * 0.38 + regional * 0.30 + drainage * 0.20 + fine * 0.12;
}

// A freshly approached pad may still consist of kilometre-wide triangles.
// Place its displayed ground at the contact height used by the parked ship.
// Use the same planet-local falloff on both sides of each chunk boundary.
fn landingOffset(local: vec3f) -> vec3f {
  if (U.uLandingPad.w == 0.0) { return vec3f(0.0); }
  let weight = 1.0 - smoothstep(U.uLandingRadius, 2.0 * U.uLandingRadius, distance(local, U.uLandingPad.xyz));
  return normalize(U.uLandingPad.xyz) * (U.uLandingPad.w * weight);
}

// Landing-scar clearing mask (0..1) so far canopy paint and overhead wood shade
// open up over blown-down landing clearings identically to the tree/impostor layer.
fn terrainScarClear(relCam: vec3f) -> f32 {
  var clear = 0.0;
  for (var i = 0; i < U.uScarCount; i++) {
    let fell = U.uScarData[i].x;
    let age = U.uScarData[i].z;
    if (fell <= 1e-4 && age <= 1e-4) { continue; }
    let off = relCam - U.uScarPos[i].xyz;
    let radius = U.uScarPos[i].w;
    let maxR = radius + 42.0;
    if (dot(off, off) > maxR * maxR) { continue; }
    let fwd = U.uScarFwd[i].xyz;
    let right = U.uScarRight[i].xyz;
    let sx = dot(off, right);
    let sz = -dot(off, fwd);
    let noseToCabin = mix(3.8, 5.2, smoothstep(-22.0, -10.0, sz));
    let mainBody = mix(noseToCabin, 9.2, smoothstep(-8.5, -3.5, sz));
    let wingAdd = 4.6 * smoothstep(2.5, 6.0, sz) * (1.0 - smoothstep(14.0, 17.5, sz));
    let hw = mix(mainBody + wingAdd, 4.4, smoothstep(18.5, 21.5, sz));
    let dx = max(abs(sx) - hw, 0.0);
    let dz = max(max(-22.2 - sz, sz - 24.8), 0.0);
    let shipDist = select(length(vec2f(dx, dz)), length(vec2f(sx, sz)), U.uScarRight[i].w <= 0.5);
    let phi = atan2(sz, sx);
    let s = U.uScarData[i].w * 6.2831853;
    let ragged = 1.0
      + 0.22 * sin(phi * 2.0 + s * 1.3)
      + 0.16 * sin(phi * 3.0 - s * 2.7 + 1.1)
      + 0.11 * cos(phi * 5.0 + s * 4.1 - 0.6);
    let outerReach = radius * 0.68 * ragged;
    let progress = smoothstep(0.25, 1.8, age);
    let mask = (1.0 - smoothstep(outerReach * 0.35, outerReach * 1.05, shipDist)) * progress;
    clear = max(clear, mask);
  }
  return clear;
}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vSurfaceHeight: f32,
  @location(5) vLocalPos: vec3f,
  @location(6) vLocalNrm: vec3f,
  @location(7) vMat: vec3f,
  @location(8) vExtra: vec4f,
}

${GRID_MORPH}
@vertex fn vs(
  @location(0) position: vec3f, @location(1) normal: vec3f, @location(2) aLocal: vec3f,
  @location(3) aMat: vec3f, @location(4) aSurfaceHeight: vec2f, @location(5) aExtra: vec4f,
  @location(6) aPositionDelta: vec3f, @location(7) aNormalDelta: vec3f, @location(8) aMatDelta: vec3f,
  @location(9) aExtraDelta: vec4f, @location(10) gridBand: f32,
) -> VOut {
  let aLodMorph = gridMorphValue(gridBand);
  var out: VOut;
  var objectNormal = vec3f(normal);
  objectNormal = normalize(objectNormal + aNormalDelta * aLodMorph);
  var transformedNormal = objectNormal;
  transformedNormal = object.normalMatrix * transformedNormal;
  out.vNormal = normalize(transformedNormal);
  var transformed = vec3f(position);
  transformed += aPositionDelta * aLodMorph;
  out.vSurfaceHeight = aSurfaceHeight.x + aSurfaceHeight.y * aLodMorph;
  out.vLocalPos = aLocal + aPositionDelta * aLodMorph;
  transformed += landingOffset(out.vLocalPos);
  out.vLocalNrm = normalize(normal + aNormalDelta * aLodMorph);
  // vRadialView is written by the GLSL vertex stage but never read: not carried.
  out.vMat = aMat + aMatDelta * aLodMorph;
  out.vExtra = aExtra + aExtraDelta * aLodMorph;
  // Beyond the fading impostors the forest has its own skyline. Use the
  // same linearly morphed woodland channel on both sides of tile seams.
  // Never move the local ground coordinates used for material queries.
  if (U.uEarthLike > 0.5 && out.vExtra.w > 0.0) {
    let dist = length((object.modelViewMatrix * vec4f(transformed,1.0)).xyz);
    let reach = mix(4200.0,U.uStandRange.y,U.uStandRange.x);
    let envelope = smoothstep(0.60*reach,1.04*reach,dist)*(1.0-smoothstep(12000.0,26000.0,dist));
    if (envelope > 0.0) {
      let up = normalize(out.vLocalPos);
      let slope = 1.0 - saturate(dot(up,out.vLocalNrm));
      var height = out.vExtra.w * 21.0;
      if (U.uStandRange.x > 0.0 && dist < 16000.0) {
        let local = vec4f(out.vLocalPos,1.0);
        let uv = vec2f(dot(local,U.uStandU),dot(local,U.uStandV));
        let sample = textureSampleLevel(uStand,uStandSampler,uv,0.0);
        let radial = length(uv-0.5)/(U.uStandRange.y*U.uStandRange.z);
        height = mix(height, sample.g*64.0, U.uStandRange.x * (1.0-smoothstep(0.58,0.98,radial))
          * (1.0-smoothstep(11000.0,15900.0,dist)));
      }
      transformed += up * (height * envelope * (1.0-smoothstep(0.5*U.uSlopeLo,0.7*U.uSlopeHi,slope)));
    }
  }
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

// customDepthMaterial (terrainDepthMaterial): MeshDepthMaterial + LOD morph.
@vertex fn vs_shadow(@location(0) position: vec3f, @location(2) aLocal: vec3f, @location(6) aPositionDelta: vec3f, @location(10) gridBand: f32) -> @builtin(position) vec4f {
  let aLodMorph = gridMorphValue(gridBand);
  var transformed = vec3f(position);
  transformed += aPositionDelta * aLodMorph;
  transformed += landingOffset(aLocal + aPositionDelta * aLodMorph);
  var mvPosition = vec4f(transformed, 1.0);
  mvPosition = object.modelViewMatrix * mvPosition;
  return frame.projectionMatrix * mvPosition;
}

@diagnostic(off, derivative_uniformity)
@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  vViewPosition = in.vViewPosition;
  vLocalPos = in.vLocalPos;
  let vSurfaceHeight = in.vSurfaceHeight;
  let vLocalNrm = in.vLocalNrm;
  let vMat = in.vMat;
  let vExtra = in.vExtra;
  let vFogDepth = in.vFogDepth;
  var diffuseColor = vec4f(U.diffuse, U.opacity);
  var blockedSky = 0.0;
  var bedCover = vec4f(0.0);
  var localCover = 0.0;
  var basinBounce = vec3f(0.0);
  gRidgeDirection = U.uCanopySun;
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  var totalEmissiveRadiance = U.emissive;
  if (U.uSurfaceDepthOnly > 0.5) { return vec4f(0.0); }
  if (lights.cascadeCount > 0u && lights.cascadeDebug > 0u) {
    return vec4f(cascadeDebugColor(in.vDirectionalShadowCoord0), 1.0);
  }
  initializeSurfaceCloudLighting(vLocalPos);
  // Scan chart: metres along the chart's T, B and N from the eye.
  var bedSlope = vec3f(0.0);
  var bedRoughness = 0.0;
  var bedVariance = 0.0;
  var ledgeRelief = 0.0;
  var ledgeWeight = 0.0;
  var bedWeight = 0.0;
  let scanChart = terrainDetailPosition() * U.uScanFrame;
  let scanDx = dpdx(scanChart);
  let scanDy = dpdy(scanChart);
  // Height is relative to the planet datum, not the current scan tile.
  // Compute its footprint before entering the material branches.
  let heightDx = dpdx(vSurfaceHeight);
  let heightDy = dpdy(vSurfaceHeight);
  var reliefDrift = vec3f(0.0);
  let driftK = 1.0 - smoothstep(9500.0, 24000.0, length(vViewPosition));
  if (driftK > 0.0) {
    reliefDrift = terrainReliefDrift(terrainDetailPosition()) * driftK;
  }
  let reliefPos = terrainDetailPosition() + reliefDrift;
  {
    // ---- the palette, per-pixel: exact height & slope
    let nd = normalize(vLocalPos);
    var hgt = vSurfaceHeight;
    let slope = 1.0 - clamp(dot(normalize(vLocalNrm), nd), 0.0, 1.0);
    let vertexFieldFade = 1.0;
    let viewDist = length(vViewPosition);
    var w = pow(abs(normalize(vLocalNrm)), vec3f(4.0));
    w /= max(w.x + w.y + w.z, 1e-5);
    // The meadow and the general grain layer use the same triplanar taps.
    var reliefSample = vec2f(-1.0);
    let coastFar = smoothstep(260000.0, 900000.0, viewDist) * U.uHasSea;
    let shoreBand = 1.0 - smoothstep(0.0, U.uTSpan * 0.03, abs(hgt - U.uT0));
    if (coastFar > 0.001 && shoreBand > 0.0) {
      let cq = vLocalPos / U.uPlanetR;
      let cn = (terrainField(cq * 97.0 + 1.3) - 0.5)
        + (terrainField(cq.yzx * 223.0 + 4.1) - 0.5) * 0.62
        + (terrainField(cq.zxy * 541.0 + 8.7) - 0.5) * 0.36;
      hgt += cn * U.uTSpan * 0.011 * coastFar * shoreBand;
    }
    let pixelMetres = max(length(dpdx(vViewPosition)), length(dpdy(vViewPosition)));
    let footprintArea = length(cross(dpdx(vViewPosition),dpdy(vViewPosition)));
    var base: vec3f;
    var landForest = 0.0;
    var canopyPaint = 0.0;       // share of this pixel painted as tree crowns seen from afar
    var landDry = 0.0;
    var landWet = 0.0;           // rain-fed country: where moss keeps
    var bankBreakup = 0.0;
    var patchDrift = vec3f(0.0);
    var rockLedge = 0.0;
    var landRain = 0.0;          // rainforest floor: wet litter and dark earth, nothing gone to straw
    var landHigh = 0.0;          // above the meadows: bare ground of the high country
    if (U.uHasSea > 0.5 && hgt < U.uT0) {
      let t = clamp(1.0 - (U.uT0 - hgt) / U.uSeaDepthSpan, 0.0, 1.0);
      base = U.uSeaC[0];
      for (var i = 1; i < 7; i++) {
        if (f32(i) >= U.uSeaN) { break; }
        base = mix(base, U.uSeaC[i],
          clamp((t - U.uSeaT[i - 1].x) / max(U.uSeaT[i].x - U.uSeaT[i - 1].x, 1e-5), 0.0, 1.0));
      }
      let seabedDepth = U.uT0 - hgt;
      let shelf = (1.0 - smoothstep(2.0, 42.0, seabedDepth))
        * (1.0 - smoothstep(3500.0, 7500.0, viewDist));
      if (shelf > 0.001) {
        var seaW = pow(abs(normalize(vLocalNrm)), vec3f(4.0));
        seaW /= max(seaW.x + seaW.y + seaW.z, 1e-5);
        let sediment = triDetail(terrainDetailPosition(), seaW, U.uTerrainDomains[0], 0)
          * 0.58 + triDetail(terrainDetailPosition(), seaW, U.uTerrainDomains[1], 1) * 0.42;
        let rippleBars = smoothstep(0.28, 0.72,
          triDetail(terrainDetailPosition(), seaW, U.uTerrainDomains[2], 1));
        let shelfSand = U.uLandC[0]
          * (0.46 + sediment * 0.48 + rippleBars * 0.18);
        base = mix(base, shelfSand, shelf * 0.88);
      }
    } else {
      let t = pow(clamp((hgt - U.uT0) / U.uTSpan, 0.0, 1.0), U.uTCurve);
      base = U.uLandC[0];
      for (var i = 1; i < 7; i++) {
        if (f32(i) >= U.uLandN) { break; }
        base = mix(base, U.uLandC[i],
          clamp((t - U.uLandT[i - 1].x) / max(U.uLandT[i].x - U.uLandT[i - 1].x, 1e-5), 0.0, 1.0));
      }
      // ---- climate mosaic, per pixel
      let climateP = vLocalPos / U.uPlanetR;
      let moistBroad = terrainField(climateP * 2.7 + vec3f(7.3, 1.9, 4.1));
      let moistMid = terrainField(vec3f(dot(climateP, vec3f(0.36, 0.48, -0.8)),
        dot(climateP, vec3f(-0.8, 0.60, 0.0)), dot(climateP, vec3f(0.48, 0.64, 0.60))) * 11.0 + moistBroad * 2.0);
      let moistFine = terrainField(climateP.yzx * 47.0 + moistMid * 1.7);
      var moisture = moistBroad * 0.5 + moistMid * 0.32 + moistFine * 0.18;
      // circulation: a dry belt either side of the equator, wet tropics
      let sinLat = abs(nd.y);
      let dryBelt = exp(-pow((sinLat - 0.42) / 0.13, 2.0));
      moisture += 0.1 * exp(-pow(sinLat / 0.16, 2.0)) - 0.2 * dryBelt;
      var standField = 0.0;
      var patchField = 0.0;
      if (U.uEarthLike != 0.0) {
        patchField = terrainField(vLocalPos * 0.0031 + 3.7);
        standField = terrainField(vLocalPos.zxy * 0.00052) * 0.6 + patchField * 0.4;
      }
      let chill = smoothstep(0.55, 0.92, abs(nd.y) + t * 0.5);
      var forestW = select(clamp(vExtra.x / 0.85, 0.0, 1.0), 0.0, U.uExtraMode == 2.0);
      if (U.uEarthLike > 0.5) {
        let wooded = smoothstep(0.12, 0.4, forestW);
        let dryW = (1.0 - smoothstep(0.24, 0.42, moisture)) * (1.0 - wooded);
        let steppe = mix(base, U.uMeadowC * vec3f(1.12, 0.98, 0.68), 0.45);
        base = mix(base, steppe, dryW * 0.52);
        let aridW = (1.0 - smoothstep(0.08, 0.22, moisture)) * (1.0 - wooded);
        base = mix(base, mix(U.uRockC, U.uLandC[0], 0.45) * vec3f(0.98, 0.90, 0.74), aridW * 0.72);
        gMeadow = (1.0 - aridW * 0.85) * (1.0 - dryW * 0.22) * (1.0 - chill)
          * (1.0 - smoothstep(U.uSlopeLo, U.uSlopeHi, slope)) * smoothstep(0.012, 0.05, t)
          * (1.0 - smoothstep(0.47, 0.61, t));
        // The ground carries the tone of the grass that stands on it: cropped
        // turf is a deeper green, a prairie gone to seed pales toward straw.
        if (U.uStripeK < 0.001) {
          let turf = 1.0 - smoothstep(0.0, 0.42, vExtra.z);
          let seeded = smoothstep(0.5, 1.0, vExtra.z);
          let sward = mix(mix(vec3f(1.0), vec3f(0.90, 0.98, 0.84), turf), vec3f(1.17, 1.08, 0.84), seeded);
          base *= mix(vec3f(1.0), sward, gMeadow * (1.0 - smoothstep(0.22, 0.82, vExtra.w)));
        }
        let tundra = mix(U.uRockC, base, 0.35) * vec3f(0.96, 0.94, 0.9);
        base = mix(base, tundra, chill * 0.7);
        forestW = max(smoothstep(0.3, 0.62, forestW * 0.75 + (moisture - 0.5) * 0.9
          + (standField - 0.5) * 0.8) * (1.0 - chill * 0.8)
          * smoothstep(0.02, 0.07, t) * (1.0 - smoothstep(0.42, 0.56, t)),
          wooded * (0.6 + 0.4 * standField));
        let groveFloor = smoothstep(0.03, 0.40, vExtra.w) * (1.0 - chill);
        base = mix(base, mix(U.uMeadowC * 0.78, U.uForestC, 0.52), groveFloor * 0.55);
        base *= 0.9 + 0.2 * terrainField(vLocalPos.yxz * 0.00017 + 9.1);
        let wetW = smoothstep(0.46, 0.7, moisture);
        base = mix(base, base * vec3f(0.72, 0.9, 0.78), wetW * 0.6);
        // litter lies where the trees stand, which is the cover the tree field plants by
        landForest = clamp(smoothstep(0.26, 0.72, vExtra.w) * (1.0 - chill), 0.0, 1.0);
        // A rainforest's ground is darker and a deeper green than a temperate
        // wood's: it never dries, and little light reaches it.
        landRain = vExtra.y;
        base = mix(base, base * vec3f(0.60, 0.86, 0.58), landRain * 0.7);
        landDry = clamp(dryW * 0.25 + aridW + chill * 0.6, 0.0, 1.0) * (1.0 - landRain);
        landWet = max(wetW, landRain);
        landHigh = smoothstep(0.50, 0.64, t);
      } else {
        base *= 0.86 + 0.28 * moisture;
        forestW *= 0.85;
      }
      // The dark of forest country belongs to its trees. A clearing in the
      // same wet climate is lush grass, not ground the colour of a wood.
      let treed = mix(1.0, 0.3 + 0.7 * smoothstep(0.08, 0.55, vExtra.w), U.uEarthLike);
      base = mix(base, U.uForestC, forestW * 0.85 * vertexFieldFade * treed);
      let scarClear = terrainScarClear(terrainDetailPosition());
      let canopyReach = U.uEarthLike * smoothstep(35.0, 310.0, viewDist);
      let standUV = vec2f(dot(vec4f(vLocalPos,1.0),U.uStandU),dot(vec4f(vLocalPos,1.0),U.uStandV));
      let standRadius = U.uStandRange.y*U.uStandRange.z;
      let atlas = U.uStandRange.x * smoothstep(600.0,1300.0,viewDist)
        * (1.0-smoothstep(11000.0,15900.0,viewDist))
        * (1.0-smoothstep(standRadius*0.54, max(standRadius,0.001), length(standUV-0.5)));
      // Outside woodland avoid the expensive crown loop even if the
      // planting chart happens to span this part of the meadow.
      if (canopyReach * vExtra.w > 0.004) {
        let sunTangent = U.uCanopySun - nd * dot(nd, U.uCanopySun);
        let groveFrame = mat3x3f(0.36, 0.48, -0.8, -0.8, 0.60, 0.0, 0.48, 0.64, 0.60);
        // Keep the domain from folding along a single direction. Bend
        // different axes with the coarse stand and finer patch fields.
        let groveP = groveFrame * vLocalPos * 0.012 + standField * vec3f(1.7, -1.6, 0.9)
          + (patchField-0.5) * vec3f(-0.74,0.12,0.78);
        // Retain some horizontal detail on a grazing slope, but filter
        // needles that are subpixel along the long axis of the footprint.
        let crownPixel = max(sqrt(max(footprintArea,0.0)), pixelMetres * 0.34);
        let coarse = 1.0 - smoothstep(19.0, 86.0, crownPixel);
        let sunlight = smoothstep(-0.01, 0.30, dot(nd, U.uCanopySun)) * vMat.z;
        var grove = 0.5;
        var shoulders = 0.0;
        if (coarse > 0.001) {
          grove = terrainField(groveP);
          shoulders = grove - terrainField(groveP + groveFrame * sunTangent * 0.264);
        }
        // The edge of a wood is made of crowns. Where they can be told apart
        // each crown is in the wood or out of it whole, so a grove ends in a
        // ragged line like the trees standing on it. Further off only its
        // share of the ground is left.
        let crowns = 1.0 - smoothstep(3.2, 11.0, crownPixel);
        // Out to most of a kilometre the trees themselves are the canopy, and
        // what shows between them is the floor of the wood in their shade.
        // Painting crowns there put discs on the ground under real trees. Past
        // that the ground under them turns to canopy, and is all canopy before
        // the trees begin to thin out over it (tree-lod.js): no ring shows
        // where they end.
        let canopyFar = smoothstep(700.0, 1600.0, viewDist);
        // Too far for crowns, a wood still ends at an edge. The cover reaches
        // this pixel smeared across a coarse mesh; cutting it against a field
        // the size of a stand gives the wood back a frayed outline instead of
        // a stain that fades into the grass.
        let spread = clamp(vExtra.w * 1.3, 0.0, 1.0);
        var canopyCover = mix(smoothstep(0.16, 0.74, spread + (standField - 0.5) * 0.2),
          smoothstep(0.30, 0.66, spread + (grove - 0.5) * 0.55 + (standField - 0.5) * 0.25), coarse);
        // Carry the mean self-shadow of unresolved crowns into the
        // clustered representation. A continuous wood should not light
        // up when the last individual crown falls below a pixel.
        var relief = -0.085 * canopyFar * (1.0 - crowns) * canopyCover;
        var crownShade = 0.0;         // the grain of a canopy seen from far off: crown by crown
        var standing = canopyCover;   // inside a wood, crown or the gap beside it
        if (crowns > 0.001) {
          // crowns stand where they fell, not in rows: bend the lattice they are counted on
          let crownP = groveFrame * groveP.yzx * 6.0;
          let c = canopyCrowns(crownP + (terrainField(crownP * 0.23 + 3.1) - 0.5) * vec3f(0.61, -0.47, 0.36)
            + (grove - 0.5) * vec3f(-0.52, 0.63, 0.69), groveFrame * (groveFrame * sunTangent).yzx);
          let feather = mix(0.04,0.13,smoothstep(2.0,9.0,crownPixel));
          let member = smoothstep(-feather, feather, vExtra.w - 0.22 - 0.36 * c.z);
          canopyCover = mix(canopyCover, member, crowns);
          standing = mix(standing, member, crowns);
          relief -= crowns * 0.30 * (1.0 - canopyFar);
          // Every crown has a lit side and a side in its neighbour's shade, a
          // dark seam where it meets the next, and a tone of its own.
          crownShade = crowns * canopyFar * (0.8 * c.y * sunlight - 0.42 * smoothstep(0.26, 0.5, c.x)
            + (c.z - 0.5) * 0.3);
        }
        // The atlas stores projected crown area and premultiplied height,
        // colour and rainforest fraction. Look up the crown intercepted by
        // this ray, then a second sample along the sun, even across a gap.
        // Replace subpixel crowns with the sunlit shoulders of groups of
        // trees. Both regimes share the same world-space relief, including
        // beyond the local planting chart. No circular edge around the eye.
        // A grazing ray can span several 29 m clumps along the slope
        // while the horizontal footprint still resolves single crowns.
        // Band-limit each field before using it as a lighting contrast.
        let clumpPixel = max(crownPixel, pixelMetres * .72);
        let clumpK = (1.0-smoothstep(10.0,34.0,clumpPixel))*canopyFar;
        var crownPocket = 0.0;
        if (clumpK > 0.001) {
          let warped = groveFrame * groveP.zxy * 2.85 + vec3f(0.59,-0.43,0.61)*(grove-0.5);
          let ahead = (groveFrame * (groveFrame * sunTangent).zxy) * 0.82;
          let top = terrainField(warped);
          let light = top-terrainField(warped+ahead);
          var pores = 0.0;
          if (clumpPixel < 17.0) {
            pores = (1.0-smoothstep(5.0,17.0,clumpPixel)) * (terrainField(warped.yzx*1.81+grove*1.43) - 0.5);
          }
          let ragged = 0.82*(top-0.5)+pores;
          let rim = canopyCover*(1.0-canopyCover);
          canopyCover = saturate(canopyCover + clumpK*(rim*ragged*2.7 - 0.095*canopyCover));
          standing = saturate(standing + clumpK*rim*ragged*2.3);
          let shadow = max(0.0,-light) * (1.0-top);
          // A low group behind a taller one loses direct sunlight before
          // the exposed crest does. Use the same height fields as the
          // outline so the shadows stay attached across the chart edge.
          let depression = .52 - top - .38*pores;
          let occluder = .66 * (-light) - .34*shoulders;
          crownPocket = clumpK * smoothstep(-.16, .40, depression + occluder);
          crownShade += clumpK*((0.35*light-0.24*shadow)*sunlight + 0.18*(top-0.5) + 0.16*pores);
        }
        var tint = 1.0;
        var rainMix = smoothstep(0.3,0.7,vExtra.y);
        if (atlas > 0.001) {
          let ray = normalize(terrainDetailPosition());
          let parallax = vec2f(dot(ray,U.uStandU.xyz),dot(ray,U.uStandV.xyz));
          let stepSun = vec2f(dot(sunTangent,U.uStandU.xyz),dot(sunTangent,U.uStandV.xyz));
          // The vertex envelope already lifts the stand. Offset only
          // the remaining crown height, otherwise the forest slips twice
          // across open ground at shallow angles.
          let column = textureSampleLevel(uStand,uStandSampler,standUV,0.0);
          let canopyHeight = clamp(column.g*64.0/max(column.r,0.08), 0.0, 48.0);
          let envelope = smoothstep(0.60*U.uStandRange.y,1.04*U.uStandRange.y,viewDist)
            * (1.0-smoothstep(12000.0,26000.0,viewDist));
          let residual = canopyHeight * (1.0-column.r*envelope*atlas);
          let uv = standUV - parallax * (residual / max(abs(dot(ray,nd)),0.34));
          let top = textureSampleLevel(uStand,uStandSampler,uv,0.0);
          let neighbour = textureSampleLevel(uStand,uStandSampler,uv + stepSun*U.uStandRange.w*1.35,0.0);
          let mean = top.gba / max(top.r,0.004);
          let shadeHeight = neighbour.g - top.g;
          // Sunward and lee samples measure a crown bank, keeping a
          // flat closed stand quieter than a scalloped edge or a clearing.
          let lee = textureSampleLevel(uStand,uStandSampler,uv-stepSun*U.uStandRange.w,0.0);
          let bank = (lee.g-neighbour.g)*0.68 + (lee.r-neighbour.r)*0.15;
          let edge = (top.r-neighbour.r)*0.28 - shadeHeight*0.76 + bank;
          let pocket = max(0.0, neighbour.g + lee.g - 2.0*top.g);
          let rooted = (1.0-smoothstep(0.5*U.uSlopeLo,0.7*U.uSlopeHi,slope))
            * mix(1.0,smoothstep(1.5,6.0,hgt-U.uT0),U.uHasSea);
          let area = saturate(top.r * (1.34 + 0.19*(grove-0.5))) * rooted;
          standing = mix(standing,area,atlas);
          canopyCover = mix(canopyCover,area,atlas);
          tint += (mean.y-0.5)*0.46*atlas;
          rainMix = mix(rainMix,mean.z,atlas);
          crownShade += atlas*canopyFar*(sunlight*clamp(edge,-0.34,0.29) - 0.28*pocket
            + 0.26*(mean.x-0.32) - 0.035*top.r);
          let projected = max(0.0,shadeHeight + 0.18*(neighbour.r-top.r));
          let gapShadow = min(0.62,1.42*projected)*sunlight*canopyFar*atlas*(1.0-area);
          base *= vec3f(1.0) - vec3f(0.72,0.62,0.46)*gapShadow;
        }
        canopyCover *= canopyReach;
        let gaps = 0.92;
        // In shade the floor is lit by the sky alone, which turns a leaf
        // green toward teal; the understorey is warmer than that.
        let understorey = mix(vec3f(1.0), vec3f(1.04, 0.95, 0.8), crowns * (1.0 - canopyFar));
        // Where the trees are drawn and their crowns can be told apart, what
        // shows between them is the floor of the wood: old leaves and bare
        // earth, brown, not more canopy.
        let woodFloor = crowns * (1.0 - canopyFar);
        // A rainforest's canopy is its own trees' colour, deeper and more
        // saturated than a temperate wood's; the two change over as the trees
        // themselves do (rainShare in surface-cells.js).
        // Warm crowns on exposed slopes and a cooler, closed canopy
        // in sheltered ravines. Use the same stand map at all heights.
        let aspect = dot(normalize(vLocalNrm)-nd,sunTangent);
        let exposure = clamp((standField-0.5) + aspect*0.76, -0.5, 0.5);
        // Tree groups below the up-sun shoulder receive mostly cool sky
        // light. Resolve this at stand scale even when individual crowns
        // have filtered away. Reuse the two existing grove samples.
        let hollow = smoothstep(0.04,0.35,-shoulders + (0.50-grove)*0.28);
        let rimLight = smoothstep(0.02,0.30,shoulders) * (0.52+0.48*grove);
        let groupK = coarse*canopyFar*sunlight;
        crownPocket += (canopyFar-clumpK)*coarse*smoothstep(-.14,.42,.49-grove-.55*shoulders);
        let bankLight = (vec3f(0.23,0.19,0.10)*rimLight - vec3f(0.36,0.30,0.21)*hollow)*groupK;
        let standTint = vec3f(1.0) + vec3f(0.33,0.097,-0.16)*exposure*canopyFar*sunlight + bankLight
          - vec3f(.21,.12,.025) * crownPocket;
        let canopyC = mix(U.uCanopyC, U.uCanopyRainC, rainMix) * tint * standTint
          * standTone(vLocalPos, smoothstep(${STAND_HIGH[0]}, ${STAND_HIGH[1]}, t), U.uEarthLike);
        let leaves = mix(canopyC * understorey * max(0.22, 0.76 + (standField - 0.5) * 0.5
          + coarse * ((grove - 0.5) * 0.23 + shoulders * 0.39 * sunlight) + relief + crownShade),
          mix(vec3f(0.074, 0.052, 0.033), U.uForestC, 0.18) * (0.84 + 0.4 * standField + 0.3 * (grove - 0.5)), woodFloor);
        // Seen from above a wood shows the ground between its crowns; seen
        // along the ground the crowns stand in front of one another and it
        // closes. A crown is about twice as tall a target from the side as
        // from the top.
        let rise = abs(dot(normalize(terrainDetailPosition()), nd));
        let behind = min(1.8 * sqrt(max(1.0 - rise * rise, 0.0)) / max(rise, 0.04), 5.0);
        // Only what is inside a wood closes, and a wood has an edge: closing
        // the smeared cover itself drags every grove out into a long stain.
        let stand = standing * 0.85 * canopyReach * (1.0 - scarClear);
        canopyPaint = max(canopyCover * gaps * (1.0 - scarClear), 1.0 - pow(1.0 - stand, 1.0 + behind));
        // From above a wood shows its shadowed gaps; from the side, the lit
        // flanks of its crowns, which is the green a distant treeline has.
        // A distant belt on a damp valley floor still has the shadowed
        // gaps between crowns. A sunlit meadow is brighter than these gaps.
        let sheltered = smoothstep(0.08, 0.61, -vMat.y) * canopyFar;
        let crownLight = 1.0 + 0.28 * smoothstep(0.6, 4.0, behind);
        let shade = mix(vec3f(1.0), vec3f(0.44, 0.57, 0.73), sheltered);
        base = mix(base, leaves * crownLight * shade, canopyPaint);
        gCanopyFar = canopyPaint * canopyFar;
        // A canopy is lit as the trees in it are (lightTree in farflora-wgsl.js),
        // or the last trees stand bright on dark paint. The sun finds the sides
        // of crowns that level ground turns away from it, the more the lower it
        // stands; and looking into it the leaves glow with what comes through
        // them, yellower than what they reflect.
        let sunUp = max(dot(nd, U.uCanopySun), 0.05);
        let against = pow(saturate(dot(normalize(terrainDetailPosition()), U.uCanopySun)), 3.0);
        // ...and the lower it stands, the more of every crown is in the shade
        // of the next: only the tops are lit.
        let crownVisibility = 1.0 - crownPocket * sunlight * mix(.64,.36,smoothstep(.15,.80,sunUp));
        gCanopySun = (vec3f(1.46, 1.32, 1.08)
          + vec3f(1.0, 0.95, 0.5) * clamp((sunUp + 0.32) / (1.32 * sunUp) - 1.0, 0.0, 3.0)
          + vec3f(1.34, 1.26, 0.42) * min(1.1 * against / sunUp, 5.0))
          * mix(0.5, 1.0, smoothstep(0.15, 0.8, sunUp)) * crownVisibility - 1.0;
      }
      gWoodShade = U.uEarthLike * smoothstep(0.2, 0.62, vExtra.w) * vertexFieldFade * (1.0 - smoothstep(700.0, 1600.0, viewDist)) * (1.0 - scarClear * 0.85);
      // From the air the floor of a wood is in the shade of its crowns: a
      // shadow map's texels are wider there than the gaps between them. Close
      // to, the shadows themselves say where the sun comes through.
      gWoodSun = gWoodShade * smoothstep(110.0, 380.0, viewDist);
      // (on a temperate world the slot is the rainforest, not a blotch)
      if (U.uExtraMode != 2.0) {
        base = mix(base, U.uBlotchC, vExtra.y * vertexFieldFade * (1.0 - U.uEarthLike));
      }
      if (U.uStripeK > 0.001) {
        base = mix(base,
          mix(U.uStripeA, U.uStripeB, vExtra.z), U.uStripeK * vertexFieldFade);
      }
      if (U.uExtraMode > 2.5) {
        let sand = smoothstep(.05,.94,vExtra.z) * (1.0-smoothstep(.04,.18,slope));
        let varnish = mix(vec3f(.43,.34,.31), vec3f(1.13,1.14,1.07), sand);
        base *= varnish * (1.0 + (vExtra.w - 0.5) * mix(.36,.09,sand));
      } else if (U.uExtraMode < -0.5) {
        let hot = clamp(vExtra.w,0.0,1.0);
        if (hot > 0.0) {
          let q = vLocalPos*.0016;
          let eddy = terrainField(q.yzx*1.38+q*.53);
          let crust = terrainField(q.zxy*.63-q*.31+1.53*eddy);
          let lace = terrainField((q.yzx*2.7-q.zxy*1.9)+crust*2.41);
          let cracks = abs(terrainField(q*7.9+lace*1.67)-.5);
          let vein = mix(1.0-smoothstep(.012,.087,cracks),.17,smoothstep(5.0,38.0,pixelMetres));
          let molten = smoothstep(.23,.77,.48*crust+.30*eddy+.22*lace);
          base *= 1.0-.62*hot;
          totalEmissiveRadiance += U.uExtraC * hot * (.029+1.25*vein+hot*hot*.42) * (.12+1.44*molten);
        }
      } else if (U.uExtraMode == 1.0) {
        base = mix(base, U.uExtraC, vExtra.w * vertexFieldFade);
      }
      base = mix(base, U.uRockC, smoothstep(U.uSlopeLo, U.uSlopeHi, slope)
        * mix(0.18, 1.0, vertexFieldFade));
    }
    if (!(U.uHasSea > 0.5 && hgt < U.uT0)) {
      // ---- ground mottle from 30 m to 3 km
      let fieldA = terrainFieldGradient(vLocalPos.zxy * 0.00041 + 5.3);
      let mA = fieldA.w;
      // Cover is a probability at a wood's edge. Once individual crowns
      // resolve, keep the meadow in the gaps and off the crowns themselves.
      let meadow = gMeadow * (1.0 - smoothstep(0.22, 0.82, vExtra.w))
        * (1.0 - canopyPaint * smoothstep(380.0, 1300.0, viewDist))
        * (1.0 - smoothstep(18.0, 110.0, pixelMetres));
      let exposed = U.uEarthLike * smoothstep(0.095, 0.34, slope);
      let fadeB = 1.0 - smoothstep(60000.0, 160000.0, viewDist);
      let fadeC = 1.0 - smoothstep(14000.0, 40000.0, viewDist);
      let fadeD = 1.0 - smoothstep(3000.0, 9000.0, viewDist);
      // Finer bands vanish at orbital distances. Keep their evaluations
      // wherever the resolved grass or exposed rock still samples them.
      var fieldB = vec4f(0.0, 0.0, 0.0, 0.5);
      var fieldC = fieldB;
      var fieldD = fieldB;
      if (fadeB > 0.0 || meadow > 0.001 || exposed > 0.001) {
        fieldB = terrainFieldGradient(vLocalPos * 0.0019 + mA * 2.0);
        if (fadeC > 0.0 || meadow > 0.001 || exposed > 0.001) {
          fieldC = terrainFieldGradient(vLocalPos.yzx * 0.0083 + fieldB.w * 1.5);
        }
      }
      if (fadeD > 0.0 || meadow > 0.001) { fieldD = terrainFieldGradient(vLocalPos * 0.034 + 1.7); }
      let mB = fieldB.w;
      let mC = fieldC.w;
      let mD = fieldD.w;
      let mottle = (mA - 0.5) * 0.9 + (mB - 0.5) * 0.7 * fadeB
        + (mC - 0.5) * 0.5 * fadeC + (mD - 0.5) * 0.35 * fadeD;
      bankBreakup = (mA - 0.5) * 0.72 - mottle * 0.94;
      // Reuse the bedding fields as a height in metres. Apply the mask
      // after differentiation so a changing slope cannot emboss its edge.
      let rib = mB - 0.5 + (mC - 0.5) * 0.14;
      gRockRelief = (0.18 - sqrt(rib * rib + 0.0025)) * 65.0 + (mC - 0.5) * 14.0;
      gRockWeight = U.uEarthLike * smoothstep(0.055, 0.29, slope) * smoothstep(250.0, 950.0, viewDist)
        * (1.0 - smoothstep(11.0, 44.0, pixelMetres)) * (1.0 - smoothstep(9500.0, 13500.0, viewDist));
      // Break up both repeats of the regional tint with the existing
      // kilometre and watershed fields, without another texture lookup.
      patchDrift = vec3f(mA - 0.5, mB - 0.5, mA - mB) * vec3f(153.0, 68.0, 57.0);
      let lean = mix(vec3f(1.04, 1.0, 0.90), vec3f(0.86, 1.0, 0.92), clamp(mottle + 0.5, 0.0, 1.0));
      base *= mix(vec3f(1.0), lean, 0.42) * (1.0 + mottle * 0.30);
      ${regolithShader(true)}
      if (meadow > 0.001) {
        let groundN = normalize(vLocalNrm);
        let slopeAng = sqrt(max(0.0, slope * (2.0 - slope)));
        let poleward = (vec3f(0.0, 1.0, 0.0) - nd * nd.y) * sign(nd.y);
        let exposure = -dot(groundN, poleward);
        let dryBank = smoothstep(0.36, 0.72,
          mB * 0.30 + mC * 0.42 + mD * 0.28 + exposure * 0.32);
        reliefSample = triChannels(reliefPos, w, U.uTerrainDomains[5]);
        let tuft = reliefSample.r;
        let sunTangent = U.uCanopySun - nd * dot(nd, U.uCanopySun);
        let shoulder = tuft - triDetail(reliefPos + sunTangent * 3.2, w, U.uTerrainDomains[5], 0);
        let resolved = 1.0 - smoothstep(2.5, 28.0, pixelMetres);
        let lit = smoothstep(0.01, 0.3, dot(groundN, U.uCanopySun)) * vMat.z;
        let lush = mix(base, U.uMeadowC * vec3f(0.78, 0.94, 0.80), 0.76);
        let drySward = mix(lush, U.uMeadowC * vec3f(1.24, 1.08, 0.68), 0.58);
        var sward = mix(lush, drySward, smoothstep(0.12, 0.95, dryBank * 0.72));
        landDry = clamp(landDry + smoothstep(0.62, 0.98, dryBank) * 0.32 * meadow, 0.0, 1.0);
        sward *= 1.0 + resolved * (0.24 * (tuft - 0.5) + 0.53 * shoulder * lit);
        // At flight altitude connect the colour of the sward to the same
        // washes as the mesh. Keep a broken fringe of dry seed heads on
        // sunny banks and darker turf where water gathers.
        let bank = vMat.y * 0.72 + (dryBank - 0.5) * 0.39 + (mA - 0.5) * 0.55;
        let fringe = (mC - 0.5) * 0.29 * fadeC + (mD - 0.5) * 0.17 * fadeD;
        let straw = smoothstep(0.05, 0.39, bank + fringe);
        let watercourse = smoothstep(0.09, 0.43, -bank - fringe * 0.72);
        let pasture = mix(mix(vec3f(1.0), vec3f(1.29, 1.13, 0.77), straw),
          vec3f(0.59, 0.82, 0.74), watercourse);
        sward *= mix(vec3f(1.0), pasture, smoothstep(80.0, 480.0, viewDist)
          * (1.0 - smoothstep(18.0, 80.0, pixelMetres)));
        let slopeBreak = smoothstep(0.11, 0.30, slopeAng + (dryBank - 0.5) * 0.08);
        gSlopeBreak = slopeBreak * meadow;
        let slopeSoil = mix(U.uRockC * vec3f(0.95, 0.92, 0.86), base * vec3f(0.74, 0.68, 0.56), 0.35);
        sward = mix(sward, slopeSoil, slopeBreak * 0.68);
        base = mix(base, sward, meadow);
      }
      if (exposed > 0.001) {
        let bedding = hgt + dot(vLocalPos, vec3f(0.13, -0.07, 0.09)) + 220.0 * mA + 93.0 * mB + 26.0 * mC;
        let seam = terrainField(vec3f(bedding * 0.011, mA * 4.6 + mC, 11.7 + mB * 3.7));
        var layers = smoothstep(0.29, 0.7, seam) - 0.5;
        layers *= (1.0 - smoothstep(12.0, 70.0, pixelMetres)) * smoothstep(0.26, 0.69, 0.65 * mA + 0.35 * mC);
        let fracture = smoothstep(0.04, 0.23, abs(mC - 0.5 + 0.32 * layers));
        let bench = smoothstep(0.26, 0.76, 0.37 * mA + 0.42 * mB + 0.21 * mC + 0.22 * layers);
        let shale = mix(vec3f(0.49, 0.61, 0.73), vec3f(1.07, 1.02, 0.92), bench);
        let stone = shale * (0.91 + 0.16 * layers + 0.13 * fracture);
        rockLedge = exposed * (0.32 + 0.68 * bench);
        base *= mix(vec3f(1.0), stone * vec3f(0.82, 0.91, 1.02), exposed);
      }
      // ---- aerial scans: what the country looks like from the air. Each is
      // divided by its own mean, so it brings structure and leaves the colour
      // to the planet; far away the mips reach that mean and it fades itself.
      // Wind-packed ice covers the rock scan except at exposed scarps.
      // Treating every non-temperate surface as bare stone magnified
      // individual grains to half-kilometre patches on glacier flats.
      let iceSheet = U.uIceSurface * (1.0 - smoothstep(0.035,0.18,slope));
      let lunar = U.uExtraMode == 2.0;
      let mineralScan = select(1.0 - iceSheet * 0.94, .24 + .21*vExtra.y + .32*smoothstep(.015,.16,slope), lunar);
      let aerialK = U.uAerialReady * smoothstep(18.0, 110.0, viewDist) * mineralScan;
      if (aerialK > 0.001 && pixelMetres < 70.0) {
        // Move scan colour and its normal together. Preserve the actual
        // footprint for the mip choice even when the flow bends locally.
        let qa = (scanChart + (reliefDrift * U.uScanFrame) * 0.65) * U.uScanPhase[2].w + U.uScanPhase[2].xyz;
        let qb = scanChart * U.uScanPhase[3].w + U.uScanPhase[3].xyz;
        let ax = scanDx.xy * U.uScanPhase[2].w;
        let ay = scanDy.xy * U.uScanPhase[2].w;
        let ub = vec2f(qb.y, -qb.x);
        let tileB = vec2f(U.uScanTile[3].y, -U.uScanTile[3].x);
        let fineK = 1.0 - smoothstep(140.0, 520.0, viewDist);
        let bx = vec2f(scanDx.y, -scanDx.x) * U.uScanPhase[3].w;
        let by = vec2f(scanDy.y, -scanDy.x) * U.uScanPhase[3].w;
        let bare = clamp(max(exposed, smoothstep(U.uSlopeLo * 0.6, U.uSlopeHi, slope))
          + (1.0 - U.uEarthLike) + landDry * 0.6, 0.0, 1.0);
        var fine = vec3f(0.0);
        var wide = vec3f(0.0);
        var relief = vec2f(0.0);
        if (bare < 0.995) {
          let k = 1.0 - bare;
          let coarse = aerialUnrepeated(2, ub, tileB, bx, by, fineK > 0.0);
          wide += coarse.color / max(U.uAerialMean[2], vec3f(0.02)) * k;
          if (fineK > 0.0) {
            fine += textureSampleGrad(uAerialColor, uAerialColorSampler, qa.xy, 0, ax, ay).rgb / max(U.uAerialMean[0], vec3f(0.02)) * k;
            let n = textureSampleGrad(uAerialDetail, uAerialDetailSampler, qa.xy, 0, ax, ay).rg * 2.0 - 1.0;
            relief += (vec2f(n.x, -n.y) * 0.55 + vec2f(-coarse.slope.y, coarse.slope.x)) * k;
          }
        }
        if (bare > 0.005) {
          let k = bare;
          // Two overhead projections stretch into aligned streaks down a
          // cliff. Incline the rock scans in different directions, carrying
          // the matching gradients into the mip selection.
          let tiltK = select(U.uEarthLike, 1.0, lunar);
          let tilt = vec2f(0.68, 0.49) * U.uScanPhase[3].w * tiltK;
          let coarse = aerialUnrepeated(3, ub + tilt * vSurfaceHeight, tileB,
            bx + tilt * heightDx, by + tilt * heightDy, fineK > 0.0);
          let slab = coarse.color / max(U.uAerialMean[3], vec3f(0.02));
          let broken = smoothstep(0.15, 0.83, mC * 0.6 + mB * 0.4 + 0.26 * (mD - 0.5));
          let rockK = U.uEarthLike * smoothstep(0.018, 0.12, slope);
          let strength = 0.24 + 0.32 * broken + 0.23 * rockLedge;
          // For the rotated chart (y + a*h, -x + b*h) the sampled
          // area scales with dot(N, (b,-a,1)). Suppress the singular
          // direction in both albedo and normal, leaving the side scan.
          let chartN = normalize(vLocalNrm) * U.uScanFrame;
          let area = abs(dot(chartN, vec3f(vec2f(0.49,-0.68) * tiltK, 1.0)));
          let coverage = smoothstep(0.09, 0.48, area);
          let contrast = (slab - vec3f(1.0)) * coverage;
          let weathered = contrast / (vec3f(1.0) + max(contrast, vec3f(0.0)) * 1.7);
          wide += (vec3f(1.0) + mix(contrast, weathered * strength, rockK)) * k;
          if (fineK > 0.0) {
            let overhead = smoothstep(0.24, 0.82, abs(chartN.z));
            let grain = textureSampleGrad(uAerialColor, uAerialColorSampler, qa.xy, 1, ax, ay).rgb;
            fine += mix(vec3f(1.0), grain / max(U.uAerialMean[1], vec3f(0.02)), overhead) * k;
            let n = textureSampleGrad(uAerialDetail, uAerialDetailSampler, qa.xy, 1, ax, ay).rg * 2.0 - 1.0;
            relief += (vec2f(n.x, -n.y) * (0.55 * overhead) + vec2f(-coarse.slope.y, coarse.slope.x) * coverage) * k;
          }
        }
        base *= mix(vec3f(1.0), clamp(fine, vec3f(0.4), vec3f(2.0)), 0.70 * aerialK * fineK)
          * mix(vec3f(1.0), clamp(wide, vec3f(0.4), vec3f(2.0)), 0.65 * aerialK);
        gScanSlope += relief * aerialK * fineK * 0.8;
      }
      // ---- the same scans once more, laid half a kilometre wide: crags and
      // gullies look much alike at any size, and a mountainside several
      // kilometres off is otherwise past the reach of every other lay.
      let vistaK = U.uAerialReady * mineralScan * smoothstep(500.0, 2200.0, viewDist)
        * (1.0 - smoothstep(110.0, 360.0, pixelMetres));
      if (vistaK > 0.001) {
        let qv = scanChart * U.uScanPhase[3].w + U.uScanPhase[3].xyz;
        // Distort the far scan on exposed faces so its repeats cannot
        // line up with one another across a kilometre of steep rock.
        let uv = (vec2f(qv.y, -qv.x) + vec2f(U.uScanTile[3].y, -U.uScanTile[3].x)) * 0.125
          + vec2f(mA - 0.5, mB - 0.5) * (0.28 * fadeB * exposed);
        let vx = vec2f(scanDx.y, -scanDx.x) * U.uScanPhase[3].w * 0.125;
        let vy = vec2f(scanDy.y, -scanDy.x) * U.uScanPhase[3].w * 0.125;
        let steep = clamp(max(exposed, smoothstep(U.uSlopeLo * 0.6, U.uSlopeHi, slope))
          + (1.0 - U.uEarthLike) + landDry * 0.6, 0.0, 1.0);
        var vista = vec3f(0.0);
        if (steep < 0.995) {
          vista += aerialUnrepeated(2, uv, vec2f(0.0), vx, vy, false).color / max(U.uAerialMean[2], vec3f(0.02)) * (1.0 - steep);
        }
        if (steep > 0.005) {
          let tilt = vec2f(-0.49, 0.68) * U.uScanPhase[3].w * 0.125 * select(U.uEarthLike, 1.0, lunar);
          let wall = aerialUnrepeated(3, uv + tilt * vSurfaceHeight, vec2f(0.0),
            vx + tilt * heightDx, vy + tilt * heightDy, false);
          vista += wall.color / max(U.uAerialMean[3], vec3f(0.02)) * steep;
        }
        // Ledges crop out in groups. Between them soil and talus mute the
        // bright slabs, instead of stamping the same pale chips on every face.
        let ledges = smoothstep(0.24, 0.77, mB * 0.52 + mC * 0.48 + 0.14 * exposed);
        // Broad changes in bedding dominate over pale flecks on steep faces.
        let mineral = mix(0.16, 0.51, ledges) * (1.0 - 0.32 * exposed);
        base *= mix(vec3f(1.0), clamp(vista, vec3f(0.45), vec3f(1.75)), vistaK * mix(0.46, mineral, steep));
      }
    }
    // Sheltered, low-gradient shores collect pale sand.
    let shoreHeight = hgt - U.uT0;
    if (U.uEarthLike > 0.5 && U.uHasSea > 0.5 && abs(shoreHeight) < 36.0) {
      let exposure = terrainField(vLocalPos * 0.00071 + 13.6);
      let gravel = terrainField(vLocalPos.zxy * 0.0087 + exposure * 2.4);
      let rocky = smoothstep(0.012, 0.085, slope + (exposure - 0.5) * 0.055);
      let upperBeach = mix(3.0, 15.0, 1.0 - exposure);
      let strand = (1.0 - smoothstep(upperBeach * 0.48, upperBeach, shoreHeight))
        * smoothstep(-34.0, -9.0, shoreHeight);
      gSand = strand * (1.0 - rocky);
      gStrand = strand;
      // An exposed or steeper shore is a beach of stones; a sandy one keeps a
      // berm of them along its top, where storms throw what they carry.
      let berm = smoothstep(upperBeach * 0.30, upperBeach * 0.52, shoreHeight)
        * smoothstep(0.36, 0.58, gravel + (exposure - 0.5) * 0.3);
      gShoreStony = max(rocky, berm * 0.85);
      let sand = U.uLandC[0] * vec3f(1.05, 1.01, 0.91) * (0.82 + gravel * 0.36);
      let outcrop = U.uRockC * (0.60 + 0.54 * gravel);
      base = mix(base, mix(sand, outcrop, rocky), strand * 0.86);
    }
    diffuseColor = vec4f(base, diffuseColor.a);

    // ---- baked ray-marched sun shadows
    diffuseColor = vec4f(mix(diffuseColor.rgb * vec3f(0.78, 0.82, 0.9),
      diffuseColor.rgb, vMat.z), diffuseColor.a);

    // ---- micro grain, biome-styled (gated by resolved camera distance)
    if (U.uHasSea > 0.5 && hgt >= U.uT0 && hgt - U.uT0 < 3.6 && viewDist < 4500.0) {
      let shoreDrift = triDetail(terrainDetailPosition(), w, U.uTerrainDomains[3], 1)
        + triDetail(terrainDetailPosition(), w, U.uTerrainDomains[4], 0) - 1.0;
      let wetReach = 2.4 + shoreDrift * 1.1;
      gShoreWet = (1.0 - smoothstep(0.2, wetReach, hgt - U.uT0))
        * (1.0 - smoothstep(2800.0, 4500.0, viewDist));
      diffuseColor = vec4f(mix(diffuseColor.rgb,
        diffuseColor.rgb * vec3f(0.56, 0.65, 0.69), gShoreWet * 0.80), diffuseColor.a);
    }
    // ---- submerged seabed optics
    if (U.uHasSea > 0.5 && U.uSeaCausticK > 0.001 && hgt < U.uT0 && viewDist < 6500.0) {
      let subDepth = max(0.0, U.uT0 - hgt);
      let subFade = 1.0 - smoothstep(3200.0, 6500.0, viewDist);
      let depthAtten = exp(-U.uSeaAbsorption * min(subDepth, 75.0) * 0.82);
      let scatterFloor = clamp(U.uSeaScatter * 2.2, vec3f(0.03), vec3f(0.75));
      diffuseColor = vec4f(mix(diffuseColor.rgb,
        diffuseColor.rgb * mix(scatterFloor, depthAtten, 0.78)
          + U.uSeaScatter * (1.0 - depthAtten) * 0.16,
        smoothstep(0.0, 2.4, subDepth) * subFade * 0.86), diffuseColor.a);
      let sunElev = smoothstep(-0.02, 0.24, dot(nd, U.uCanopySun));
      let nDotSun = max(0.0, dot(normalize(vLocalNrm), U.uCanopySun));
      let causticMask = smoothstep(0.0, 0.45, subDepth) * exp(-subDepth * 0.042)
        * sunElev * (0.30 + 0.70 * nDotSun) * vMat.z * subFade;
      if (causticMask > 0.002) {
        // Focus light along two drifting, distorted contours. Both sample
        // anchored sediment domains so moving the eye never drags the net.
        let relP = terrainDetailPosition() + U.uCanopySun * (subDepth * 0.24);
        let drift = vec3f(0.39, -0.23, 0.31) * U.uTime;
        let broad = triDetail(relP + drift, w, U.uTerrainDomains[0], 0) - 0.5;
        let focus = triDetail(relP - drift * 0.64 + broad * 1.65, w, U.uTerrainDomains[2], 1) - 0.5;
        let lobe = abs(broad + focus * 0.32);
        let fold = abs(focus - broad * 0.54);
        let beam = 0.85 * exp(-lobe * 62.0) + 0.58 * exp(-fold * 75.0);
        let causticWeb = beam * (1.0 - smoothstep(0.08, 0.95, pixelMetres));
        let causticSpectral = depthAtten / max(max(depthAtten.r, max(depthAtten.g, depthAtten.b)), 0.08);
        let causticTint = mix(causticSpectral, vec3f(1.0, 0.98, 0.92), exp(-subDepth * 0.22));
        diffuseColor = vec4f(diffuseColor.rgb * mix(1.0, 0.93 + causticWeb * 0.84 * U.uSeaCausticK, clamp(causticMask, 0.0, 0.94)), diffuseColor.a);
        diffuseColor = vec4f(diffuseColor.rgb + causticTint * causticWeb * causticMask * U.uSeaCausticK * 0.24, diffuseColor.a);
      }
    }
    // Both scan bands end within this grain band. Reuse its second
    // channel and the fine grain instead of projecting six more samples.
    var patchGrain = 0.0;
    var fineGrain = 0.0;
    let grainNear = 1.0 - smoothstep(2500.0, 9500.0, viewDist);
    if (grainNear > 0.001) {
      if (reliefSample.r < 0.0) {
        reliefSample = triChannels(reliefPos, w, U.uTerrainDomains[5]);
      }
      let channels = reliefSample;
      patchGrain = channels.g;
      fineGrain = triDetail(terrainDetailPosition(), w, U.uTerrainDomains[6], 1);
      let grain = (channels.r - 0.5) + (fineGrain - 0.5) * 0.8;
      let strat = textureSample(uDetailTex, uDetailTexSampler,
        vec2f((vSurfaceHeight + patchDrift.z) * 0.055, 0.31 + patchDrift.y * 0.018)).r - 0.5;
      var d = mix(grain, grain * 0.5 + strat * 1.15,
        vMat.x * vertexFieldFade);
      if (U.uExtraMode == 2.0) {
        // Unresolved stones contribute broken neutral shadows. The actual
        // meshes take over progressively as their footprints become visible.
        let unresolved = smoothstep(.045, .85, pixelMetres);
        let gravel = (smoothstep(-.26, .12, grain) - .59) * .46 - .19 * unresolved;
        d += gravel * vExtra.y;
        // Carry the broken apron past the last resolvable boulders. Keep
        // the modulation body-fixed and retire it before it can alias.
        let belt = unresolved * (1.0 - smoothstep(4., 13., pixelMetres)) * grainNear;
        let talus = terrainField(vLocalPos * .062 + patchDrift * .027);
        let broken = smoothstep(.28, .67, talus + grain * .65);
        let relief = (.11 + .29 * vExtra.y) * (1. - .46 * vExtra.w);
        diffuseColor = vec4f(diffuseColor.rgb * (1. + (broken - .64) * relief * belt), diffuseColor.a);
      }
      let organic = min(1.0, vExtra.x * 1.4);
      if (organic > 0.002 && U.uExtraMode != 2.0) {
        d += (triDetail(terrainDetailPosition(), w, U.uTerrainDomains[7], 0) - 0.5)
          * organic * vertexFieldFade * 0.75;
      }
      diffuseColor = vec4f(diffuseColor.rgb * (1.0 + d * U.uDetailK * grainNear), diffuseColor.a);
    }

    // ---- continental-scale tint drift: dry-brown swathes
    let macro_ = terrainRegionalField(vLocalPos) * 2.0 - 1.0;
    let mw = clamp(macro_ * 1.5 + 0.5, 0.0, 1.0) * U.uMacroK;
    diffuseColor = vec4f(diffuseColor.rgb * mix(vec3f(1.0), vec3f(1.04, 0.99, 0.90), mw), diffuseColor.a);
    diffuseColor = vec4f(diffuseColor.rgb * (1.0 + macro_ * 0.48 * U.uMacroK), diffuseColor.a);

    // At altitude the micro material has averaged away. Carry moisture
    // and exposure across the tree line using the actual terrain normal
    // and signed drainage. No new texture taps or camera-space noise.
    let upland = U.uEarthLike * smoothstep(980.0,7200.0,viewDist)
      * (1.0-smoothstep(75000.0,185000.0,viewDist)) * smoothstep(4.0,70.0,hgt-U.uT0);
    if (upland > 0.001) {
      let tangent = U.uCanopySun - nd*dot(nd,U.uCanopySun);
      let facing = dot(normalize(vLocalNrm)-nd,tangent);
      let shelter = clamp(vMat.y + 0.29*macro_,-1.0,1.0);
      let dry = smoothstep(0.06,0.65,shelter+0.65*facing);
      let damp = smoothstep(0.04,0.56,-shelter-0.44*facing);
      let warmth = mix(vec3f(0.26,0.110,-0.064),vec3f(0.39,0.17,-0.10),gCanopyFar);
      let bank = vec3f(1.0) + warmth*dry - vec3f(.22,.15,.058)*damp;
      let daylight = smoothstep(-0.02,0.21,dot(nd,U.uCanopySun));
      let aspect = clamp(facing*1.42,-.22,.19)*daylight;
      let gain = bank*(1.0+aspect*(1.0-smoothstep(.04,.31,slope)));
      diffuseColor = vec4f(diffuseColor.rgb * mix(vec3f(1.0),gain,upland),diffuseColor.a);
    }

    // ---- mid-scale patchiness (~100-500 m)
    let patchNear = 1.0 - smoothstep(1800.0, 10000.0, viewDist);
    if (patchNear > 0.001) {
      let pch = (triDetail(terrainDetailPosition() + patchDrift, w, U.uTerrainDomains[8], 1)
                 + triDetail(terrainDetailPosition() - patchDrift.zxy, w, U.uTerrainDomains[9], 0) - 1.0) * patchNear;
      gPatch = pch;
      diffuseColor = vec4f(diffuseColor.rgb * (1.0 + pch * (0.30 + 0.20 * vMat.z) * (0.5 + U.uMacroK)), diffuseColor.a);
      diffuseColor = vec4f(mix(diffuseColor.rgb,
        diffuseColor.rgb * vec3f(0.88, 0.97, 0.92),
        clamp(-pch * 1.8, 0.0, 0.5) * U.uMacroK), diffuseColor.a);
    }

    // Let sun-dried grass on the shoulders give way to damp turf along
    // shallow washes. Preserve the canopy and the shoreline palette.
    let lowland = U.uEarthLike * smoothstep(12.0, 100.0, hgt - U.uT0)
      * (1.0 - smoothstep(780.0, 1550.0, hgt - U.uT0))
      * (1.0 - smoothstep(0.04, 0.18, slope)) * (1.0 - canopyPaint)
      * smoothstep(40.0, 360.0, viewDist);
    if (lowland > 0.001) {
      let relief = vMat.y + (bankBreakup + gPatch * 0.24) * smoothstep(0.0, 0.36, abs(vMat.y));
      let hollow = smoothstep(0.19, 0.76, -relief);
      let crest = smoothstep(0.12, 0.61, relief);
      let margin = 1.0 - smoothstep(0.03, 0.25, abs(relief + 0.27));
      let grassBank = margin * smoothstep(0.0, 0.36, -vMat.y);
      let wet = mix(vec3f(0.55, 0.78, 0.68), vec3f(0.37, 0.60, 0.53), landWet);
      let ochre = vec3f(1.63, 1.19, 0.73);
      // A narrow wet bed sits below the broader grass banks. Keep the
      // channel tied to the height field as the material mips change.
      let bed = smoothstep(0.72, 1.08, -vMat.y - 0.9 * bankBreakup);
      let tint = mix(mix(vec3f(1.0), wet, hollow), ochre, crest)
        * mix(vec3f(1.0), vec3f(0.85, 1.14, 0.81), grassBank)
        * mix(vec3f(1.0), vec3f(0.69, 0.84, 0.82), bed);
      diffuseColor = vec4f(diffuseColor.rgb * mix(vec3f(1.0), tint, lowland), diffuseColor.a);
    }

    // ---- per-pixel snowline
    if (U.uSnowK > 0.5) {
      let lat = abs(nd.y) + (textureSample(uDetailTex, uDetailTexSampler, nd.xz * 2.0 + nd.y).r - 0.5) * 0.12;
      let sl = U.uSnowLine * (1.0 - 0.65 * smoothstep(0.45, 0.95, lat));
      let cap = smoothstep(U.uSnowCap, U.uSnowCap + 0.07, lat);
      let elevation = (hgt - sl) / U.uSnowBand;
      let aerial = smoothstep(2200.0, 10000.0, viewDist);
      var sw = cap;
      var scarp = slope;
      // The ground drifts match Planet.snowWeightAt. Thresholding their
      // 1.3 km lattice from above breaks even a continuous ridge into squares.
      if (aerial < 1.0 && elevation > -1.85) {
        let drifts = (terrainField(vLocalPos * 0.00075 + 2.9) - 0.5) * 2.6
          + (terrainField(vLocalPos.zxy * 0.0052) - 0.5) * 1.1;
        sw = max(cap, smoothstep(0.0, 0.55, elevation + drifts));
      }
      if (aerial > 0.0 && elevation > -2.0 && cap < 1.0) {
        // Fold a warped contour into narrow spurs on the mountain flanks.
        // Anchor it to the sphere so mesh refinement can't move the pattern.
        let p = nd * U.uPlanetR;
        let q = vec3f(dot(p, vec3f(0.36, 0.48, -0.8)), dot(p, vec3f(-0.8, 0.60, 0.0)),
          dot(p, vec3f(0.48, 0.64, 0.60)));
        let bend = terrainField(p * 0.00038) - 0.5;
        let fold = terrainField(q * 0.00021 + bend * vec3f(0.58, -0.46, 0.32)) - 0.5;
        let branch = (terrainField(q.yzx * 0.00073 + fold * 1.15) - 0.5)
          * (1.0 - smoothstep(115.0, 490.0, pixelMetres));
        let fine = (terrainField(p.zxy * 0.0023 + branch * 0.72) - 0.5)
          * (1.0 - smoothstep(36.0, 145.0, pixelMetres));
        // Round the crest and hand the shading back to resolved terrain on descent.
        let coarse = smoothstep(12000.0, 65000.0, viewDist);
        let crest = fold + branch * 0.51 + fine * 0.19;
        let ridge = 0.235 - sqrt(crest * crest + 0.0064 * (1.0 - coarse));
        let relief = ridge * 1.55 * (1.0 - smoothstep(350.0, 1500.0, pixelMetres));
        // Crags carry bare ribs while snow collects between them. Anchor
        // the fracture field to the same chart as the distant folds.
        let alpineK = U.uEarthLike * (1.0 - cap) * smoothstep(-1.6, -0.5, elevation)
          * (1.0 - smoothstep(50.0, 190.0, pixelMetres));
        var cuts = 0.0;
        if (alpineK > 0.001) {
          let seams = terrainField(q * 0.0084 + vec3f(fine, branch, fine) * 1.65) - 0.5;
          cuts = (branch * 0.46 + fine * 0.86 + seams * 0.55) * alpineK;
          scarp += aerial * (0.052 * alpineK + cuts * 0.29);
        }
        let height = elevation + relief - cuts * 0.78;
        let cover = smoothstep(-0.23, 0.78, height + 0.27*branch + 0.38*fine);
        sw = mix(sw, max(cap, cover), aerial);
        // Let the snow thin over exposed rock before the green foothills.
        let alpine = aerial * (1.0 - cap) * smoothstep(-1.45, -0.28, height);
        let rock = U.uRockC * vec3f(0.74, 0.83, 0.96) * (0.74 + relief * 0.52 + cuts * 0.44);
        diffuseColor = vec4f(mix(diffuseColor.rgb, rock, alpine * (0.85 - 0.18 * alpineK)), diffuseColor.a);
        gAlpineRelief = alpine * (relief * min(U.uSnowBand, mix(130.0, 480.0, coarse)) + cuts * 29.0);
      }
      // Keep the ground snow mask. At flight scales let snow gather in
      // sheltered runs and break across the steeper ribs of the same mesh.
      let driftK = U.uEarthLike * smoothstep(480.0, 2200.0, viewDist)
        * (1.0 - smoothstep(38.0, 140.0, pixelMetres));
      if (driftK > 0.001 && sw > 0.001) {
        // Break up the snow margin with the same outcrops as the exposed
        // rock. Keep the high snowfield intact and filter out distant grit.
        let rill = terrainField(nd * (U.uPlanetR * 0.0067) + bankBreakup * 0.67) - 0.5;
        let grit = (bankBreakup * 0.44 + gPatch * 0.28) * (1.0 - smoothstep(7.0, 32.0, pixelMetres));
        let rim = 4.0 * sw * (1.0 - sw);
        let drift = sw + (rill * 0.53 + grit) * rim - smoothstep(0.06, 0.32, scarp) * 0.27;
        sw = mix(sw, smoothstep(0.27, 0.69, drift), driftK);
      }
      sw *= 1.0 - smoothstep(0.2, 0.42, scarp) * 0.96;
      diffuseColor = vec4f(mix(diffuseColor.rgb, U.uSnowColor, sw), diffuseColor.a);
      gSnowW = sw;
    }

    // ---- scanned ground. The palette above is what the land looks like from
    // a distance; this is what it is made of. Layers are chosen by the same
    // fields that drive the palette and meet along their height maps, so soil
    // shows between turf and stones stand proud of sand.
    let nearK = U.uNearReady * (1.0 - smoothstep(180.0, 420.0, viewDist));
    // Seen along the ground, what lies between the trunks a kilometre off is
    // still leaf litter and turf, not the green the canopy shows from above.
    let faceN = normalize(vLocalNrm);
    let grazing = 1.0 - smoothstep(0.06, 0.30, abs(dot(normalize(terrainDetailPosition()), faceN)));
    let farK = U.uNearReady * U.uEarthLike * (1.0 - smoothstep(2500.0, 9000.0, viewDist));
    var contactShade = 0.0;
    var talus = 0.0;
    if (viewDist < 480.0 && dot(U.uScrubU.xyz, U.uScrubU.xyz) > 0.0) {
      let here = vec4f(terrainDetailPosition(), 1.0);
      let uv = vec2f(dot(here, U.uScrubU), dot(here, U.uScrubV));
      let tileDist = abs(uv - 0.5);
      let weight = (1.0 - smoothstep(0.44, 0.49, max(tileDist.x, tileDist.y)))
        * (1.0 - smoothstep(360.0, 480.0, viewDist));
      let size = textureDimensions(uScrubContact, 0);
      let layer = f32(size.x) / f32(size.y);
      let st = vec2f(uv.x, uv.y * layer);
      contactShade = textureSampleLevel(uScrubContact, uScrubContactSampler, st, 0.0).r
        * weight * smoothstep(3.0, 10.0, viewDist);
      if (size.y > size.x) {
        let bed = textureSampleLevel(uScrubContact, uScrubContactSampler, st+vec2f(0.0,layer), 0.0).r;
        talus = weight * smoothstep(0.09, 0.7, bed * (0.03 + 1.28*patchGrain + 0.59*fineGrain));
      }
      if (size.y == size.x * 3u && viewDist < 82.0) {
        localCover = 1.0-smoothstep(28.0,51.0,viewDist);
        let p = (uv - 0.5) * 4.0 + 0.25;
        let s = vec2f(p.x, (2.0+p.y)*layer);
        let edge = abs(p-0.25);
        bedCover = vec4f(
          textureSampleLevel(uScrubContact, uScrubContactSampler, s, 0.0).r,
          textureSampleLevel(uScrubContact, uScrubContactSampler, s+vec2f(0.5,0.0), 0.0).r,
          textureSampleLevel(uScrubContact, uScrubContactSampler, s+vec2f(0.0,0.5*layer), 0.0).r,
          textureSampleLevel(uScrubContact, uScrubContactSampler, s+vec2f(0.5,0.5*layer), 0.0).r)
          * (1.0-smoothstep(0.196,0.249,max(edge.x,edge.y))) * (1.0-smoothstep(44.0,78.0,viewDist));
      }
    }
    var sward = 0.0;
    var pastureCover = 0.0;
    if (nearK > 0.001 || farK > 0.001) {
      let underwater = U.uHasSea > 0.5 && hgt < U.uT0;
      let rockW = mix(smoothstep(U.uSlopeLo, U.uSlopeHi, slope), 0.24 + patchGrain*0.49, .56*talus);
      let screeW = clamp(gSlopeBreak * 0.9 + smoothstep(0.10, 0.26, slope) * 0.7 + .6*talus, 0.0, 1.0) * (1.0 - rockW);
      let ground = (1.0 - rockW) * (1.0 - screeW);
      let patchNoise = terrainField(vLocalPos * 0.034 + 1.7);
      let patchField = patchGrain * 0.6 + patchNoise * 0.4;
      var lw: array<f32, NEAR_LAYERS>;
      // The palette knows the meadow, not the straw and bare earth this lays
      // in it: of those two layers, the share that is such a patch.
      var patchDry = 0.0;
      var patchSoil = 0.0;
      lw[NEAR_ROCK] = rockW;
      lw[NEAR_SCREE] = screeW;
      // Sand the sea has just left, and the sand under it, is the damp kind.
      let dampSand = 1.0 - smoothstep(0.10, 0.85, hgt - U.uT0 + (patchField - 0.5) * 0.3);
      if (underwater) {
        // off a beach the bed is what the beach is; further out, sand with stony reaches
        let stones = ground * mix(0.3, gShoreStony, gStrand);
        lw[NEAR_WET_SAND] = ground - stones;
        lw[NEAR_SHINGLE] = stones * gStrand;
        lw[NEAR_SCREE] += stones * (1.0 - gStrand);
      } else if (U.uEarthLike > 0.5) {
        let beach = ground * gStrand;
        let veg = ground - beach;
        // Under an open wood the floor is turf with drifts of litter; only a
        // close stand buries it. Moss keeps to the damp of a wood: more of it
        // in wet country and on the slope that faces away from the sun's path.
        // A rainforest drops leaves all year: its floor is litter nearly everywhere
        // trees stand, and in drifts across its clearings.
        var litter = max(landForest, landRain * 0.8)
          * smoothstep(0.30 - 0.34 * landRain, 0.62 - 0.34 * landRain, patchField * 0.55 + landForest * 0.5);
        var moss = 0.0;
        if (landForest > 0.0) {
          let poleward = (vec3f(0.0, 1.0, 0.0) - nd * nd.y) * sign(nd.y);
          let shaded = clamp(dot(faceN, poleward) * 4.0, -1.0, 1.0);
          let mossField = terrainField(vLocalPos.zxy * 0.071 + 4.3) * 0.65 + terrainField(vLocalPos * 0.31 + 8.1) * 0.35;
          moss = landForest * smoothstep(0.50, 0.66, mossField + landWet * 0.22 + shaded * 0.10 + landForest * 0.06);
        }
        let wear = smoothstep(0.27,0.85,bedCover.z + (fineGrain-0.5)*0.21);
        moss = max(moss * (1.0-0.7*bedCover.x), bedCover.y) * (1.0-wear);
        litter = max(litter, bedCover.x) * (1.0-wear);
        // Above the meadows the ground is broken rock with thin grass in its hollows.
        let high = veg * smoothstep(0.35, 0.65, landHigh + (patchField - 0.5) * 0.5);
        let low = veg - high;
        let open = low * (1.0 - litter) * (1.0 - moss);
        let green = open * (1.0 - landDry);
        // Where a meadow's sward thins, what shows is last year's grass lying
        // flat, straw from any distance; earth is bare only in the middle of
        // the widest gaps and where little grows at all.
        // The straw lies in patches some paces across with frayed edges, not
        // in the fine grain the bare earth follows.
        // Such patches keep to their own country: a rise that dries out has
        // many and they run together, the damp ground beside it has none. Laid
        // evenly they read as a pattern from the air. Past the distance at
        // which one can be told from the next, the ground takes their share.
        let thatchBias = (terrainField(vLocalPos.zxy * 0.0019 + 6.3) - 0.5) * 0.46
          + (terrainField(vLocalPos.yzx * 0.0083 + 2.2) - 0.5) * 0.26 - 0.035;
        let thatchShare = clamp(0.2 + thatchBias * 2.4, 0.0, 0.62);
        var thatch = thatchShare;
        if (viewDist < 2000.0) {
          let thatchField = patchNoise * 0.50 + terrainField(vLocalPos.yzx * 0.12 + 3.9) * 0.22 + patchField * 0.28;
          thatch = mix(smoothstep(0.585, 0.70, thatchField + thatchBias), thatchShare, smoothstep(450.0, 2000.0, viewDist));
        }
        thatch *= 1.0 - landRain;
        let soil = max(wear,clamp(smoothstep(0.76 - 0.2 * landRain, 0.90 - 0.14 * landRain, patchField) * 0.7
          + (1.0 - gMeadow) * 0.3 * (1.0 - landHigh), 0.0, 1.0));
        let sand = beach * (1.0 - gShoreStony);
        lw[NEAR_SAND] = sand * (1.0 - dampSand);
        lw[NEAR_WET_SAND] = sand * dampSand;
        lw[NEAR_SHINGLE] = beach * gShoreStony;
        lw[NEAR_LITTER] = low * litter * (1.0 - moss * 0.6);
        lw[NEAR_MOSS] = low * moss * (1.0 - litter * 0.4);
        lw[NEAR_ALPINE] = high * 0.68;
        let straw = green * thatch * (1.0 - soil);
        lw[NEAR_DRY] = open * landDry + high * 0.32 + straw;
        lw[NEAR_SOIL] = green * soil;
        patchDry = straw / max(lw[NEAR_DRY], 1e-4);
        patchSoil = 1.0;
        lw[NEAR_TURF] = green * (1.0 - thatch) * (1.0 - soil);
        sward = lw[NEAR_TURF] * (1.0 - gSnowW);
        // Dry stems remain part of the meadow. Keep soil, scree, snow
        // and the forest floor out of the distant blade layer.
        pastureCover = (green * (1.0 - soil) + open * landDry * 0.36) * (1.0 - gSnowW);
      } else if (U.uExtraMode == 2.0) {
        let chips = smoothstep(.24,.86,patchField + .39*vExtra.y - .16*vExtra.w);
        lw[NEAR_SCREE] += ground * chips * .64;
        lw[NEAR_SAND] = ground * (1.0 - chips * .64);
      } else {
        let stony = smoothstep(0.35, 0.65, patchField) * 0.6;
        lw[NEAR_SCREE] += ground * stony;
        lw[NEAR_SOIL] = ground * (1.0 - stony);
      }
      // Snow does not end at a line: below the unbroken snow lies a belt where
      // it has thawed to patches and the grass shows through.
      let snowLies = smoothstep(0.04, 0.34, gSnowW);
      let snowDeep = mix(1.0, smoothstep(0.52, 0.86, gSnowW), U.uEarthLike);
      for (var i = 0; i < NEAR_LAYERS; i++) { lw[i] *= 1.0 - snowLies; }
      lw[NEAR_SNOW] = snowLies * snowDeep;
      lw[NEAR_THAW] = snowLies * (1.0 - snowDeep);
      // How bright the palette takes each layer's ground to be. A patch in a
      // meadow is lit as the turf about it is, and so keeps its own brightness
      // beside it: straw paler than the green, not the green's dark in brown.
      var lumaOf: array<f32, NEAR_LAYERS>;
      for (var i = 0; i < NEAR_LAYERS; i++) { lumaOf[i] = dot(max(U.uNearMean[i], vec3f(0.02)), SCAN_LUMA); }
      lumaOf[NEAR_DRY] = mix(lumaOf[NEAR_DRY], lumaOf[NEAR_TURF], patchDry);
      lumaOf[NEAR_SOIL] = mix(lumaOf[NEAR_SOIL], lumaOf[NEAR_TURF], patchSoil);
      if (farK > 0.001 && !underwater) {
        var hue = vec3f(0.0);
        var sum = 0.0;
        var share = 0.0;
        var taken = 0.0;
        for (var i = 0; i < NEAR_LAYERS; i++) {
          // from above a wood shows its crowns; its floor shows only along the ground
          let seen = lw[i] * select(0.85, mix(0.2, 0.8, grazing), i == NEAR_LITTER || i == NEAR_MOSS);
          hue += U.uNearMean[i] * seen;
          taken += lumaOf[i] * seen;
          share += seen;
          sum += lw[i];
        }
        hue /= max(share, 1e-4);
        let lit = dot(diffuseColor.rgb, SCAN_LUMA) / max(taken / max(share, 1e-4), 0.02);
        // The average scan colour anchors the close view. Preserve regional
        // changes in rock and grass beyond it, especially dark ravines that
        // would otherwise all hit the same scan brightness floor.
        let region = smoothstep(180.0, 1150.0, viewDist) * (1.0 - snowLies)
          * max(lowland * 0.41, smoothstep(0.04, 0.34, slope) * 0.53);
        diffuseColor = vec4f(mix(diffuseColor.rgb, hue * clamp(lit, 0.6, 1.5),
          farK * share / max(sum, 1e-4) * (1.0 - canopyPaint) * (1.0 - region)), diffuseColor.a);
      }
      if (nearK > 0.001) {

      // Bend the fine normal and colour together. A periodic 2.4 m
      // normal otherwise survives the randomized colour on a lit cliff.
      let stone = smoothstep(0.055, 0.21, slope);
      let rockDrift = (reliefDrift * U.uScanFrame) * (0.32 * stone);
      let q = (scanChart + rockDrift) * U.uScanPhase[0].w + U.uScanPhase[0].xyz;
      let qx = scanDx * U.uScanPhase[0].w;
      let qy = scanDy * U.uScanPhase[0].w;
      // A second, wider lay of the same scan takes over with distance, so the
      // 2.4 m repeat never reads as a grid.
      let qw = scanChart * U.uScanPhase[1].w + U.uScanPhase[1].xyz;
      let wideUv = vec2f(-qw.y, qw.x);
      let wideX = vec2f(-scanDx.y, scanDx.x) * U.uScanPhase[1].w;
      let wideY = vec2f(-scanDy.y, scanDy.x) * U.uScanPhase[1].w;
      let wideTile = vec2f(-U.uScanTile[1].y, U.uScanTile[1].x);
      let stoneK = stone * smoothstep(9.0, 74.0, viewDist);
      let wideK = smoothstep(5.0, 26.0, viewDist) * (0.7 + 0.24 * stoneK);
      // Steep faces take the rock from the side instead of smearing it downhill.
      let alongT = abs(dot(faceN, U.uScanFrame[0])) > abs(dot(faceN, U.uScanFrame[1]));
      let sideUv = select(vec2f(q.x, q.z), vec2f(q.y, q.z), alongT);
      let sideX = select(vec2f(qx.x, qx.z), vec2f(qx.y, qx.z), alongT);
      let sideY = select(vec2f(qy.x, qy.z), vec2f(qy.y, qy.z), alongT);
      let sideK = smoothstep(0.22, 0.42, slope);

      // Relief. Close to the eye the leading layer's height map is marched
      // along the line of sight, so blades and stones hide what lies behind
      // them, and again towards the sun, so they shade what lies beside them.
      var lead = 0;
      for (var i = 1; i < NEAR_LAYERS; i++) { if (lw[i] > lw[lead]) { lead = i; } }
      let reliefK = 1.0 - smoothstep(6.0, 15.0, viewDist);
      var sink = vec2f(0.0);        // how far the ground is seen displaced, in base tiles
      if (reliefK > 0.01 && !underwater) {
        let lay = U.uNearLay[lead];
        let toUv = U.uScanPhase[0].w * lay.x;
        let uvLead = q.xy * lay.x;
        let leadX = qx.xy * lay.x;
        let leadY = qy.xy * lay.x;
        let eye = normalize(-scanChart);
        let depth = lay.y * reliefK;
        let run = eye.xy / max(eye.z, 0.30) * depth * toUv;
        var t = 0.0;
        var beforeT = 0.0;
        var beforeH = 1.0;
        for (var i = 1; i <= 10; i++) {
          t = f32(i) * 0.1;
          let h = textureSampleGrad(uNearColor, uNearColorSampler, uvLead - run * t, lead, leadX, leadY).a;
          if (h >= 1.0 - t) {
            let above = (1.0 - beforeT) - beforeH;
            let below = h - (1.0 - t);
            t = mix(beforeT, t, above / max(above + below, 1e-4));
            break;
          }
          beforeT = t;
          beforeH = h;
        }
        sink = -run * t / lay.x;
        let sun = U.uCanopySun * U.uScanFrame;
        if (sun.z > 0.03) {
          let rise = 1.0 - t;
          let climb = sun.xy / max(sun.z, 0.12) * depth * toUv * (1.0 - rise);
          var shade = 0.0;
          // At k = 1 the ray is at unit height. No UNORM texel can occlude it.
          for (var i = 1; i < 5; i++) {
            let k = f32(i) * 0.2;
            let h = textureSampleGrad(uNearColor, uNearColorSampler, uvLead - run * t + climb * k, lead, leadX, leadY).a;
            shade = max(shade, h - (rise + (1.0 - rise) * k));
          }
          gSunContact = 1.0 - clamp(shade * 7.0, 0.0, 1.0) * reliefK * 0.85;
        }
      }

      // Reveal the scan of roots and pebbles in worn pockets. Do this after
      // tracing the relief so these tiny patches don't switch the parallax
      // surface. Only share the weight of live turf, never snow or beach.
      if ((sward + lw[NEAR_MOSS] + lw[NEAR_LITTER]) > 0.01 && viewDist < 18.0) {
        let wear = groundWear(terrainDetailPosition(), U.uCoverPhase);
        let grain = fineGrain;
        let bare = smoothstep(0.47, 0.73, wear + (grain - 0.5) * 0.54);
        let close = 1.0 - smoothstep(6.0, 18.0, viewDist);
        // A broken carpet of moss gives way to fallen leaves and exposed
        // roots along the same drifts that collect small branches.
        let duff = lw[NEAR_MOSS] * bare * close * 0.86;
        let roots = lw[NEAR_LITTER] * bare * close * (0.53 - landRain * 0.38);
        lw[NEAR_MOSS] -= duff;
        lw[NEAR_LITTER] += duff * 0.73 - roots;
        lw[NEAR_SOIL] += duff * 0.27 + roots;
        // The edges of gaps catch windblown fragments. Use the same
        // anchored fine grain to break up both the turf and the litter,
        // keeping exposed earth in the centre of worn patches.
        let flecks = smoothstep(0.55, 0.72, grain + bare * 0.055);
        let fringe = (1.0 - abs(bare * 2.0 - 1.0)) * 0.31;
        let leafShare = (0.72 * flecks + fringe) * (1.0 - 0.73 * bare);
        let opening = lw[NEAR_TURF] * max(bare * 0.83, leafShare) * close;
        let fragments = min(opening, lw[NEAR_TURF] * leafShare * close);
        lw[NEAR_LITTER] += fragments;
        lw[NEAR_SOIL] += opening - fragments;
        lw[NEAR_TURF] -= opening;
        sward = max(0.0, sward - opening);
      }

      var col: array<vec4f, NEAR_LAYERS>;
      var best = 0.0;
      for (var i = 0; i < NEAR_LAYERS; i++) {
        if (lw[i] < 0.004) { lw[i] = 0.0; continue; }
        let repeats = U.uNearLay[i].x;
        var c = textureSampleGrad(uNearColor, uNearColorSampler, (q.xy + sink) * repeats, i, qx.xy * repeats, qy.xy * repeats);
        if (i == NEAR_ROCK && sideK > 0.01) {
          c = mix(c, textureSampleGrad(uNearColor, uNearColorSampler, sideUv, i, sideX, sideY), sideK);
        }
        if (wideK > 0.01) {
          // Prefer the side plane on cliffs. A fixed oblique projection
          // becomes edge-on somewhere on every mountain. Blend samples,
          // not UVs, so no direction of view can stretch a rock into a line.
          let wall = select(0.0, smoothstep(0.14, 0.31, slope), i == NEAR_ROCK || i == NEAR_SCREE);
          var far = vec4f(0.0);
          if (wall < 0.999) {
            far = nearUnrepeated(i, wideUv, wideTile, wideX, wideY) * (1.0 - wall);
          }
          if (wall > 0.001) {
            let axis = abs(faceN * U.uScanFrame);
            let across = smoothstep(-0.15, 0.15, axis.x - axis.y);
            let dx = scanDx * U.uScanPhase[1].w;
            let dy = scanDy * U.uScanPhase[1].w;
            if (across < 0.999) {
              far += nearUnrepeated(i, qw.xz, U.uScanTile[1].xz, dx.xz, dy.xz) * (wall * (1.0 - across));
            }
            if (across > 0.001) {
              far += nearUnrepeated(i, qw.yz, U.uScanTile[1].yz, dx.yz, dy.yz) * (wall * across);
            }
          }
          c = vec4f(mix(c.rgb, far.rgb, wideK), mix(c.a, far.a, wideK * 0.5));
        }
        col[i] = c;
        lw[i] *= 0.55 + c.a;
        best = max(best, lw[i]);
      }
      var total = 0.0;
      for (var i = 0; i < NEAR_LAYERS; i++) {
        lw[i] = max(lw[i] - (best - 0.16), 0.0);
        total += lw[i];
      }
      var albedo = vec3f(0.0);
      var ratio = vec3f(0.0);
      var taken = 0.0;
      var stand = 0.0;
      var detail = vec4f(0.0);
      var relief = vec2f(0.0);
      for (var i = 0; i < NEAR_LAYERS; i++) {
        if (lw[i] <= 0.0) { continue; }
        let k = lw[i] / total;
        let mean = max(U.uNearMean[i], vec3f(0.02));
        albedo += col[i].rgb * k;
        stand += col[i].a * k;
        ratio += col[i].rgb / mean * k;
        taken += lumaOf[i] * k;
        let lay = U.uNearLay[i];
        var d = textureSampleGrad(uNearDetail, uNearDetailSampler, (q.xy + sink) * lay.x, i, qx.xy * lay.x, qy.xy * lay.x);
        if (i == NEAR_ROCK && sideK > 0.01) {
          d = mix(d, textureSampleGrad(uNearDetail, uNearDetailSampler, sideUv, i, sideX, sideY), sideK);
        }
        detail += d * k;
        // the map stores a unit normal: its slope is xy over z
        let tilt = d.rg * 2.0 - 1.0;
        relief += tilt / sqrt(max(1.0 - dot(tilt, tilt), 0.06)) * lay.z * k;
      }
      let palette = diffuseColor.rgb;
      // Other worlds keep their own colours and take only the scan's structure.
      let tinted = palette * clamp(ratio, vec3f(0.25), vec3f(2.6));
      // On an Earth-like world the scan's own colour is the truth up close;
      // its brightness still follows the palette, which carries the shading.
      let truth = albedo * clamp(dot(palette, SCAN_LUMA) / max(taken, 0.02), 0.6, 1.5);
      let trueK = U.uEarthLike * 0.85;
      // What stands proud catches the light and what lies between is in its
      // shade; the scan's own occlusion map is too gentle to say so.
      let hollow = mix(1.0, mix(0.60, 1.10, smoothstep(0.12, 0.78, stand)), 1.0 - smoothstep(10.0, 40.0, viewDist));
      var scanned = mix(tinted, truth, trueK) * mix(1.0, detail.a, 0.7) * hollow;
      if (U.uExtraMode == 2.0) {
        let mineral = dot(scanned, SCAN_LUMA) / max(.002,dot(palette,SCAN_LUMA));
        scanned = palette * clamp(.29 + .71*mineral, .37, 1.78);
      }
      // Shade the matted layer underneath live turf. Use the actual scan
      // relief so that pale strands remain visible across the darker gaps.
      let underTurf = sward * (1.0 - smoothstep(5.0, 24.0, viewDist));
      let shelter = 1.0 - 0.65 * smoothstep(0.28, 0.85, stand);
      scanned *= mix(vec3f(1.0), vec3f(0.43, 0.52, 0.42), underTurf * shelter);
      // A rainforest's floor is never dry: wet litter and earth are darker,
      // deeper in colour and faintly glossy.
      let soaked = landRain * 0.85;
      scanned = mix(scanned, pow(max(scanned, vec3f(0.0)), vec3f(1.55)) * 1.25, soaked);
      diffuseColor = vec4f(mix(palette, scanned, nearK), diffuseColor.a);
      gSurfaceRoughness = detail.b * (1.0 - 0.42 * soaked);
      gNearK = nearK;
      relief *= min(1.0, 3.0 / max(length(relief), 1e-4));
      gScanSlope += vec2f(relief.x, -relief.y) * nearK * (1.0 - 0.82 * stoneK);
      }
      // As individual stems run out of pixels, let the ground carry their
      // shade and the same groups of green and ripened shoots. Filter the
      // smaller groups first, particularly on slopes seen edge-on.
      let blades = pastureCover * farK * smoothstep(8.0, 34.0, viewDist)
        * (1.0 - smoothstep(1400.0, 3800.0, viewDist));
      if (blades > 0.001) {
        // Use the short axis for grass silhouettes. The cross product
        // also works when the horizon is diagonal on screen.
        let major = max(max(length(scanDx),length(scanDy)),0.001);
        let minor = length(cross(scanDx,scanDy)) / major;
        // Take over the missing fine contrast and root occlusion across
        // a wider band than the mesh fade (0.62..1). The distance is
        // three-dimensional, so this also holds on vertical departures.
        let rim = viewDist / max(1.0, U.uMeadowReach);
        let handoff = smoothstep(0.48,1.18,rim) * (1.0 - smoothstep(950.0,2200.0,viewDist));
        let footprint = min(major, minor * 1.3 + mix(0.11,0.07,handoff) * major);
        let coords = meadowCoords(terrainDetailPosition(), U.uCoverPhase, U.uMeadowTurns);
        let tint = meadowStand(coords, footprint);
        let shade = mix(vec3f(0.76, 0.84, 0.68), vec3f(0.54, 0.69, 0.47), grazing);
        let stand = mix(vec3f(1.0), tint.rgb, 1.0 - smoothstep(5.0, 24.0, footprint));
        var grass = shade * stand;
        let canopy = smoothstep(38.0, 168.0, viewDist) * (1.0 - smoothstep(3.0, 12.0, footprint));
        if (canopy > 0.001) {
          let view = -normalize(terrainDetailPosition());
          let sun = U.uCanopySun;
          let depth = clamp(vExtra.z,0.0,1.0);
          let breeze = meadowWave(coords, U.uTime) * min(1.0,U.uMeadowWind.z)
            * (1.0 - smoothstep(2.0, 9.0, footprint));
          let chart = scanChart.xy + (reliefDrift * U.uScanFrame).xy * 0.86;
          let cover = meadowRelief(chart, view * U.uScanFrame, sun * U.uScanFrame,
            depth, footprint, grazing, breeze, tint.w);
          let lit = smoothstep(-0.02,0.24,dot(nd,sun)) * vMat.z;
          let through = saturate(dot(view,-sun));
          let transmission = through * through * (0.25 + 0.75 * grazing) * lit;
          let roots = (0.06 + 0.11 * depth) * handoff * (0.58 + 0.42 * grazing);
          let tips = 1.0 - 0.09 * depth - roots + cover.z * (0.78 + 0.42 * handoff) + 0.105 * breeze;
          grass *= mix(vec3f(1.0), tips * (vec3f(1.0) + vec3f(0.48,0.34,0.09)*transmission), canopy);
          gScanSlope += cover.xy * (blades * canopy);
          gGrassCanopy = blades * canopy;
        }
        diffuseColor = vec4f(diffuseColor.rgb * mix(vec3f(1.0), grass, blades), diffuseColor.a);
      }
    }
    // Occlusion at the actual tuft crowns survives beyond sun shadow
    // resolution. A drawn camera's local origin keeps this centimetre
    // chart locked to the soil even on million-metre planets.
    if (viewDist < 7.8 && dot(U.uFloorU.xyz, U.uFloorU.xyz) > 0.0) {
      let here = vec4f(terrainDetailPosition(), 1.0);
      let uv = vec2f(dot(here, U.uFloorU), dot(here, U.uFloorV));
      let contact = textureSampleLevel(uFloorContact, uFloorContactSampler, uv, 0.0).r;
      let tileDist = abs(uv - U.uFloorCentre);
      let occlusion = contact * (1.0 - smoothstep(4.5, 7.8, viewDist))
        * (1.0 - smoothstep(0.49, 0.5, max(tileDist.x, tileDist.y)));
      diffuseColor = vec4f(diffuseColor.rgb * (vec3f(1.0) - vec3f(0.75, 0.72, 0.66) * occlusion), diffuseColor.a);
    }
    // Let the coarse shelter footprint break up along the local grass and
    // soil grain. Only the centre gets a deep contact shadow.
    if (contactShade > 0.0 || talus > 0.0) {
      let broken = saturate(contactShade * (0.45 + patchGrain * 0.8 + fineGrain * 0.4));
      let shade = vec3f(0.38, 0.23, 0.18) * broken + vec3f(0.32) * broken * broken;
      let stone = vec3f(1.26, 1.0, 0.76) * dot(diffuseColor.rgb, SCAN_LUMA);
      diffuseColor = vec4f(mix(diffuseColor.rgb, stone, .59*talus) * (1.0 - shade), diffuseColor.a);
    }
    // Separate sunny shoulders from the cooler lee slope, retaining the
    // actual slope magnitude so a flat plain doesn't inherit a fake aspect.
    if (viewDist > 90.0 && U.uEarthLike > 0.0 && !(U.uHasSea > 0.5 && hgt < U.uT0)) {
      let sunUp = dot(nd, U.uCanopySun);
      let aspect = dot(faceN - nd, U.uCanopySun - nd * sunUp);
      let daylight = smoothstep(-0.02, 0.23, sunUp) * smoothstep(90.0, 350.0, viewDist)
        * (1.0 - smoothstep(3200.0, 9500.0, viewDist)) * U.uEarthLike;
      let relief = clamp(aspect * 1.35, -0.24, 0.19) * daylight;
      diffuseColor = vec4f(diffuseColor.rgb * (1.0 + vec3f(1.0, 0.76, 0.35) * relief), diffuseColor.a);
    }
    // Open country is not one colour to the horizon: it runs drier and paler
    // over one rise, greener and darker in the next hollow, in swathes from a
    // few hundred metres to a few kilometres across. Up close the scans carry
    // the variety; this is what is left of it from far off and from the air.
    let roamK = U.uEarthLike * smoothstep(250.0, 1500.0, viewDist) * (1.0 - canopyPaint) * (1.0 - gSnowW)
      * (1.0 - smoothstep(U.uSlopeLo, U.uSlopeHi, slope)) * (1.0 - gSand);
    if (roamK > 0.001 && !(U.uHasSea > 0.5 && hgt < U.uT0)) {
      let roam = (terrainField(vLocalPos * 0.0011 + 5.3) - 0.5) * 0.7
        + (terrainField(vLocalPos.zxy * 0.00027 + 1.9) - 0.5) * 0.9;
      diffuseColor = vec4f(diffuseColor.rgb * (vec3f(1.0) + roam * vec3f(0.62, 0.42, 0.06) * roamK), diffuseColor.a);
    }
    // Continue the regional colour through the last survey page. Use
    // slanted, warped bedding in planet coordinates, never a face tangent
    // or a patch UV. Exposed ridges shed snow into blue compacted channels.
    let aerial = smoothstep(410.0,2250.0,viewDist) * (1.0-smoothstep(54000.0,145000.0,viewDist));
    if (aerial > 0.001 && (U.uHasSea < 0.5 || hgt > U.uT0)) {
      let crown = smoothstep(0.055,0.235,slope);
      let q = vLocalPos;
      let drift = terrainField(q.yzx * 0.00052 + 6.32);
      let tilt = hgt + dot(q,vec3f(0.095,-0.068,0.051)) + 165.0 * drift;
      let folds = terrainField(vec3f((q.x-q.z)*0.0019,tilt*0.0061,(q.y+q.z)*0.0024));
      let stream = terrainField(q.zxy * 0.00087 + 1.8 * folds);
      let closeShore = U.uHasSea * (1.0-smoothstep(2.0,95.0,hgt-U.uT0)) * (1.0-crown);
      let tail = smoothstep(0.40,0.72,stream + (drift-0.5)*0.42) * (1.0-crown);
      let oak = canopyPaint * (0.45 * (drift-0.5) + 0.38 * (stream-0.5));
      // Relief survives above the final tree LOD. Retain the directional
      // and moisture contrast of floodplain forest in the canopy shading.
      let bank = vMat.y + (stream-0.5)*.24;
      let oldBed = smoothstep(.16,.88,-bank);
      let levee = smoothstep(.08,.72,bank);
      let forest = U.uEarthLike * canopyPaint * (1.0-crown) * (1.0-gSnowW)
        * (1.0-smoothstep(780.0,1550.0,hgt-U.uT0));
      let grove = forest * (levee*vec3f(.29,.15,-.019) - oldBed*vec3f(.24,.105,.069));
      let plane = crown * (1.0-canopyPaint) * (folds - 0.44) * (1.0-gSnowW);
      let split = 1.0 - smoothstep(0.012,0.091,abs(folds + (stream-0.5)*0.31 - 0.48));
      let ice = max(gSnowW,U.uIceSurface) * (0.29*tail + 0.58*split*smoothstep(0.012,0.12,slope));
      let delta = plane * vec3f(0.57,0.43,0.31) + oak * vec3f(0.71,0.62,0.38) + grove
        - ice * vec3f(0.49,0.28,0.11) + closeShore * (1.0-gSnowW)
          * mix(vec3f(0.14,0.075,0.015),vec3f(-0.19,-0.12,-0.075),tail);
      diffuseColor = vec4f(diffuseColor.rgb * (vec3f(1.0) + delta * aerial),diffuseColor.a);
    }
    // Same planet-fixed material in ordinary country and the survey. Carry
    // the beds underneath the scans, and let snow, canopy and water own
    // their surfaces. Only the unresolved rock and soil change the BRDF.
    if (U.uBed.x > 0.0 && viewDist < 26500.0 && (U.uHasSea < 0.5 || hgt > U.uT0)) {
      let bed = terrainBed(nd,viewDist,pixelMetres);
      let coast = mix(1.0,smoothstep(0.0,24.0,hgt-U.uT0),U.uHasSea);
      let fade = (1.0-smoothstep(7800.0,24500.0,viewDist))*(1.0-smoothstep(60.0,180.0,pixelMetres));
      let strength = bed.weight*coast*fade*(1.0-gSnowW)*(1.0-canopyPaint)*(1.0-gNearK*0.68);
      let stone = bed.pigment.a;
      let silt = bed.cover.g;
      let meadow = bed.cover.b;
      // Sky visibility is the projected solid angle above the local
      // skyline. Unlike surface pigment it remains on snow and canopy.
      let lightK = bed.weight * coast * (1.0-smoothstep(10400.0,26500.0,viewDist));
      let mu = dot(nd,U.uCanopySun);
      let horizon = bed.light.x;
      let sun = 1.0 - 0.88 * smoothstep(0.012,0.115,horizon - max(0.0,mu));
      gRidgeSun = vec2f(sun,lightK);
      let bowl = bed.light.z;
      blockedSky = lightK * min(0.64,bowl*1.52);
      // A wall opposite the sun can return warm diffuse light to the
      // shady side. Keep the response proportional to its projected area,
      // the receiving pigment and available incident energy.
      let facing = max(0.0,-dot(normalize(vLocalNrm),U.uCanopySun));
      let wall = bed.light.y;
      let bounce = (0.32*wall*wall + 0.28*bowl) * (0.45+facing) * lightK
        * smoothstep(0.0,0.23,mu) * (1.0-blockedSky);
      let earth = mix(vec3f(1.0,0.87,0.70),vec3f(0.65,0.84,0.48),meadow);
      basinBounce = diffuseColor.rgb * earth * bounce;
      // Resolve bedding with the real surface height. Only weathered
      // outcrops carry the broken lip, not every elevation contour.
      let wear = bed.cover.a;
      let outcrop = smoothstep(0.055,0.27,slope + stone*0.069 - 0.095*silt);
      let rockK = strength * outcrop * (1.0-smoothstep(8.0,36.0,pixelMetres));
      var fracture = 0.0;
      if (rockK > 0.001) {
        let q = vLocalPos;
        let drift = terrainField(q.yzx*0.0058 + 0.37);
        let bedding = hgt + dot(q,vec3f(0.095,-0.068,0.051)) + 74.0*drift;
        let bedLine = terrainField(vec3f((q.x-q.z)*0.004,bedding*0.026,(q.y+q.z)*0.006));
        // Differentiate only the continuous bed. The metre-scale grain
        // belongs to pigment, never to the height of a six-metre ledge.
        let lip = smoothstep(0.24,0.69,bedLine);
        fracture = (lip-0.5)*(0.58+0.38*drift);
        ledgeRelief = fracture*5.2 + (drift-0.5)*11.0;
        ledgeWeight = rockK * smoothstep(120.0,480.0,viewDist);
      }
      var weathered = bed.pigment.rgb*2.0 + vec3f(fracture*0.36*rockK);
      if (U.uIceSurface > 0.5) {
        let compact = smoothstep(0.025,0.46,silt + 0.39*vExtra.w);
        let packedIce = vec3f(1.0) + (weathered-vec3f(1.0))*0.40
          - vec3f(0.26,0.15,0.066)*compact;
        weathered = mix(packedIce, weathered, stone);
      }
      let soil = vec3f(0.21,0.088,-0.061)*silt - vec3f(0.08,0.018,0.02)*meadow
        + vec3f(0.095,0.039,-0.012)*(0.5-wear)*(1.0-stone);
      let modulate = (weathered + soil*U.uEarthLike)*bed.cover.r;
      diffuseColor = vec4f(diffuseColor.rgb * mix(vec3f(1.0),modulate,strength),diffuseColor.a);
      bedSlope = bed.moment.xyz * strength;
      bedWeight = strength*(0.36+0.44*stone)*(1.0-gShoreWet);
      bedRoughness = bed.moment.a;
      bedVariance = bed.variance*strength;
    }
    let pole = dot(nd,U.uBasinUp.xyz);
    if (pole > U.uBasinUp.w && hgt > U.uT0 && viewDist < 95000.0) {
      let offset = vec2f(dot(nd,U.uBasinU.xyz),dot(nd,U.uBasinV.xyz)) * (U.uBasinU.w / pole);
      let weight = (1.0-smoothstep(0.31,0.48,length(offset))) * smoothstep(60.0,290.0,hgt-U.uT0)
        * (1.0-smoothstep(42000.0,95000.0,viewDist));
      if (weight > 0.001) {
        let uv = offset + 0.5;
        let basin = textureSampleLevel(uBasin,uBasinSampler,uv,0.0);
        let elevation = surveyedElevation(basin);
        let detailSun = basinSun(uv,max(elevation,hgt-U.uT0),nd,dot(nd,U.uCanopySun));
        let sunlight = min(detailSun, mix(1.0,gRidgeSun.x,gRidgeSun.y));
        let confidence = max(gRidgeSun.y,weight);
        gRidgeSun.x = 1.0-max((1.0-gRidgeSun.x)*gRidgeSun.y,(1.0-detailSun)*weight)/confidence;
        gRidgeSun.y = confidence;
        blockedSky = max(blockedSky,weight * min(0.56,1.22*basin.b));
        let transport = (basin.a - 128.0/255.0)*2.0;
        let openBed = weight * (1.0-gSnowW) * (1.0-canopyPaint);
        let runoff = max(0.0,transport) * openBed * (0.48 + 0.52 * patchGrain)
          * (1.0-0.55*smoothstep(.03,.24,slope));
        let fan = max(0.0,-transport) * openBed * (1.0-smoothstep(0.05,0.20,slope));
        // Inclined beds break into ledges where folds expose the formation.
        // All coordinates are fixed to the survey, including on cube seams.
        let metres = offset * U.uMacroBodyR / U.uBasinU.w;
        let fold = terrainField(vec3f(metres*0.0012, elevation*.0017));
        let layers = hgt + dot(metres,vec2f(.16,-.13)) + 235.0*fold;
        let shear = dot(metres,vec2f(1.0,.32));
        let bands = terrainField(vec3f(metres*.0083,layers*.015));
        let breakage = terrainField(vec3f(shear*.017+fold,metres.y*.003,layers*.005));
        let ledge = smoothstep(.32,.68,bands+.32*(breakage-.5));
        let cliff = openBed*smoothstep(.04,.26,slope)*(1.0-smoothstep(10.0,48.0,pixelMetres));
        let strata = (ledge-.5)*.40+(breakage-.5)*.57;
        let rib = abs(terrainField(vec3f(shear*.037,metres.y*.012,layers*.008)+breakage)-.47);
        let fine = (1.0-smoothstep(3.0,12.0,pixelMetres))*(.21-rib);
        gAlpineRelief += cliff*(strata*12.0 + (fold-.5)*24.0 + fine*8.0);
        // At flight altitude group the exposed beds by ridge, keeping
        // their cooler, soil-filled hollows visible beyond the fine pages.
        let aerialK = smoothstep(2400.0,10500.0,viewDist)*openBed;
        let hollow = smoothstep(0.035,0.32,basin.b);
        let shoulder = smoothstep(.015,.16,slope)*(1.0-hollow);
        let distanceTint = aerialK*(shoulder*vec3f(.17,.115,.071) - hollow*vec3f(.24,.18,.11)
          + (fold-.5)*vec3f(.25,.135,.056));
        let pigment = vec3f(1.0) + cliff*(strata + vec3f(.11,.035,-.054)*(fold-.5))
          + cliff*fine*.62 + fan*vec3f(.23,.075,-.09) - runoff*vec3f(.39,.25,.18) + distanceTint;
        diffuseColor = vec4f(diffuseColor.rgb*pigment,diffuseColor.a);
        // Diffuse rock bounce opens the skylit side of the ravine, but
        // keeps the deepest crevices and night side dark.
        let twilight = smoothstep(-.02,.16,dot(nd,U.uCanopySun));
        basinBounce = max(basinBounce,diffuseColor.rgb * vec3f(.108,.123,.143) * weight * twilight
          * (1.0-blockedSky) * (1.0-sunlight) * (.53+.47*ledge));
      }
    }
  }
  initializeSurfaceMedium(vLocalPos);
  var roughnessFactor = U.roughness;
  // snow glints, damp hollows go faintly glossy, dry rises stay matte
  roughnessFactor = clamp(roughnessFactor - gSnowW * 0.34
    - gShoreWet * 0.38 + gPatch * 0.12, 0.24, 1.0);
  roughnessFactor = mix(roughnessFactor, clamp(gSurfaceRoughness, 0.30, 1.0), gNearK * 0.8);
  roughnessFactor = mix(roughnessFactor, max(roughnessFactor,0.96), gGrassCanopy);
  roughnessFactor = mix(roughnessFactor, bedRoughness, bedWeight);
  let metalnessFactor = U.metalness;
  var normal = normalize(in.vNormal);
  let nonPerturbedNormal = normal;
  {
    // Surface gradient of the sub-grid spurs, in view space. Evaluate the
    // derivatives outside the snow mask so boundary pixels see both sides.
    if (U.uSnowK > 0.5 || U.uEarthLike > 0.5 || U.uExtraMode == 2.0) {
      let dx = dpdx(-vViewPosition);
      let dy = dpdy(-vViewPosition);
      let rx = cross(dy, normal);
      let ry = cross(normal, dx);
      let det = dot(dx, rx);
      let grad = rx * dpdx(gAlpineRelief) + ry * dpdy(gAlpineRelief)
        + (rx * dpdx(ledgeRelief) + ry * dpdy(ledgeRelief)) * ledgeWeight
        + (rx * (dpdx(gRockRelief) + dot(dx, gRockSlope))
         + ry * (dpdy(gRockRelief) + dot(dy, gRockSlope))) * gRockWeight * (1.0 - gSnowW);
      normal = normalize(normal - grad * sign(det) / max(max(abs(det), length(grad)), 1e-6));
    }
    let viewDistNrm = length(vViewPosition);
    let pixelMetresNrm = max(length(dpdx(vViewPosition)), length(dpdy(vViewPosition)));
    let normalVertexFieldFade = 1.0 - smoothstep(4500.0, 24000.0, viewDistNrm);
    if (normalVertexFieldFade > 0.001) {
      let locN = normalize(vLocalNrm);
      let refAxis = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(locN.y) < 0.9);
      let locT = normalize(cross(refAxis, locN));
      let locB = cross(locN, locT);
      var wN = pow(abs(locN), vec3f(4.0));
      wN /= max(wN.x + wN.y + wN.z, 1e-5);
      let detailPos = terrainDetailPosition();
      // A sub-metre difference no longer describes a slope once a pixel
      // spans several metres. Keep the 26 m band, filter the finer one.
      let fineNormal = 1.0 - smoothstep(0.65, 3.2, pixelMetresNrm);
      var gx = 0.0;
      var gy = 0.0;
      if (fineNormal > 0.001) {
        gx = (triDetail(detailPos + locT * 0.35, wN, U.uTerrainDomains[6], 1)
             - triDetail(detailPos - locT * 0.35, wN, U.uTerrainDomains[6], 1))*fineNormal;
        gy = (triDetail(detailPos + locB * 0.35, wN, U.uTerrainDomains[6], 1)
             - triDetail(detailPos - locB * 0.35, wN, U.uTerrainDomains[6], 1))*fineNormal;
      }
      // Mid-altitude turf swells & erosion micro-topography (26..110 m).
      let grainMid = (1.0 - smoothstep(4.0, 26.0, pixelMetresNrm)) * (1.0 - 0.8*U.uIceSurface);
      if (grainMid > 0.001) {
        gx += (triDetail(reliefPos + locT * 1.8, wN, U.uTerrainDomains[5], 0)
             - triDetail(reliefPos - locT * 1.8, wN, U.uTerrainDomains[5], 0)) * 1.35 * grainMid;
        gy += (triDetail(reliefPos + locB * 1.8, wN, U.uTerrainDomains[5], 0)
             - triDetail(reliefPos - locB * 1.8, wN, U.uTerrainDomains[5], 0)) * 1.35 * grainMid;
      }
      // Where the ground is scanned, the scan carries the fine relief.
      gx *= 1.0 - gNearK * 0.75;
      gy *= 1.0 - gNearK * 0.75;
      let localPerturb = (locT * gx + locB * gy) * U.uDetailK
        * normalVertexFieldFade
        * (1.7 + vMat.x * normalVertexFieldFade * 1.5);
      normal = normalize(normal + localPerturb * U.uTerrainViewToLocal);
    }
    let scanPerturb = U.uScanFrame[0] * gScanSlope.x + U.uScanFrame[1] * gScanSlope.y;
    normal = normalize(normal + (scanPerturb + bedSlope) * U.uTerrainViewToLocal);
  }
  var pool = 0.0;
  var wet = U.uFilm.x * (1.0 - smoothstep(140.0,720.0,length(vViewPosition))) * (1.0 - gSnowW);
  if (wet > 0.001) {
    // Umbra under the parked craft. Soften the edge to account for wind
    // and capillary spread. The particle collision itself uses the hull grid.
    if (U.uAwning > 0.5) {
      let deck = (U.uViewToHull * vec4f(-vViewPosition,1.0)).xyz;
      let body = length(deck.xz / vec2f(8.7,18.3));
      let wing = length(vec2f(deck.x / 21.0,(deck.z - abs(deck.x) * 0.33) / 4.3));
      let cover = (1.0 - smoothstep(0.75,1.08,min(body,wing))) * (1.0 - smoothstep(-1.1,0.0,deck.y));
      wet *= 1.0 - cover * 0.81;
    }
    // Surface chart in metres. Only low, flat parts of the material collect a film.
    let st = U.uScanPhase[0];
    let uv = scanChart.xy + (st.xy + U.uScanTile[0].xy) / st.w;
    let flat = smoothstep(0.955,0.999,dot(normalize(vLocalNrm), normalize(vLocalPos)));
    let basin = terrainField(vec3f(uv * 0.64,4.71)) * 0.69 + terrainField(vec3f(uv * 2.71,1.3)) * 0.31;
    let depression = basin - 0.086 * min(length(gScanSlope),1.0);
    pool = smoothstep(0.73,0.83,depression + 0.31 * wet) * flat * wet
      * (1.0 - 0.83 * gGrassCanopy) * (1.0 - smoothstep(14.0,50.0,length(vViewPosition)));
    diffuseColor = vec4f(diffuseColor.rgb * (1.0 - vec3f(0.37,0.34,0.31) * wet - 0.15 * pool),1.0);
    roughnessFactor = mix(roughnessFactor * (1.0 - 0.35 * wet),0.105,pool);
    if (pool > 0.005) {
      let wave = rainWave(uv,U.uFilm.z,U.uFilm.y);
      let radial = normalize(vLocalPos) + U.uScanFrame[0] * wave.x + U.uScanFrame[1] * wave.y;
      normal = normalize(mix(normal,normalize(radial * U.uTerrainViewToLocal),pool));
    }
  }
  var material: PhysicalMaterial;
  material.diffuseColor = diffuseColor.rgb;
  material.diffuseContribution = diffuseColor.rgb * (1.0 - metalnessFactor);
  material.metalness = metalnessFactor;
  let dxy = max(abs(dpdx(nonPerturbedNormal)), abs(dpdy(nonPerturbedNormal)));
  let geometryRoughness = max(max(dxy.x, dxy.y), dxy.z);
  material.roughness = max(roughnessFactor, 0.045); material.roughness += geometryRoughness;
  // Filter the GGX alpha squared, including unresolved slope variation
  // inside the material footprint and resolved scan-normal changes.
  let dnX = dpdx(normal - nonPerturbedNormal);
  let dnY = dpdy(normal - nonPerturbedNormal);
  let variance = min(0.078,bedVariance + 0.075*(dot(dnX,dnX)+dot(dnY,dnY)));
  let alpha = material.roughness*material.roughness;
  material.roughness = min(sqrt(sqrt(alpha*alpha + variance)), 1.0);
  material.specularColor = vec3f(0.04);
  material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);
  material.specularF90 = 1.0;

${SURFACE_LIGHTING_WGSL}
  ${woodlandView === 'open' ? 'gWoodShade = 0.0; blockedSky = 0.0;' : `
  // Replace part of the distant woodland estimate with actual crown
  // openings. Keep direct shadowing entirely in the sun cascades.
  let local = bedCover.w;
  let fringe = local*(1.0-local);
  gWoodShade = mix(gWoodShade,local,0.68*localCover*U.uEarthLike);
  let spill = mix(vec3f(.45,.24,.086),vec3f(.14,.34,.084),bedCover.y);
  reflectedLight.indirectDiffuse += fringe * spill * reflectedLight.indirectDiffuse;
  `}
  ${lightIsolation}
  diffuseColor.a = 1.0;
  // Under a wood most of the sky is leaves: less light comes down, and greener.
  // Seen from the air its floor is the dark between the crowns: nearly all of
  // the sun is kept off it, and what light it has left is off trunks and
  // litter, warm, not the blue of open sky.
  var fragColor = vec4f(reflectedLight.indirectDiffuse + reflectedLight.directDiffuse
    + reflectedLight.indirectSpecular + reflectedLight.directSpecular + totalEmissiveRadiance + U.uFilm.w * diffuseColor.rgb * vec3f(0.74,0.91,1.31) + reflectedLight.indirectDiffuse
    * (vec3f(-0.50, -0.38, -0.62) * gWoodShade + vec3f(0.10, -0.06, -0.17) * gWoodSun)
    - (reflectedLight.directDiffuse + reflectedLight.directSpecular) * (0.80 * gWoodSun)
    // A canopy is not flat ground. Its crowns stand in one another's way: the
    // sky reaches less of it than it does a meadow, and greener; the sun finds
    // the sides of its crowns and lights it a little more than its slope says.
    + (reflectedLight.indirectDiffuse * vec3f(-0.66, -0.40, -0.86)
      + reflectedLight.directDiffuse * gCanopySun) * gCanopyFar,
    diffuseColor.a);
  if (U.uExtraMode == 2.0) {
    // Sunlight returned from the opposite wall, attenuated in old basalt
    // plains. Apply the same stellar visibility as the other indirect light.
    let up = dot(normalize(vLocalPos), U.uCanopySun);
    let facing = dot(normalize(vLocalNrm), U.uCanopySun);
    let wall = saturate(.18 + .59*vExtra.w + .35*vExtra.y + .44*(up-facing));
    basinBounce += diffuseColor.rgb * vec3f(.082,.077,.071) * wall * smoothstep(-.018,.26,up)
      * (1.0 - .46*vExtra.x);
  }
  fragColor = vec4f(fragColor.rgb - blockedSky * min(fragColor.rgb,reflectedLight.indirectDiffuse)
    + basinBounce * U.air_uSunColor0 * U.air_uSunEnergy0 * gStarVis0,fragColor.a);
  ${localAir ? `
  if (lights.numDirectionalLights > 0u) {
    let toward = dot(-geometryViewDir,lights.directionalLights[0].direction);
    fragColor = vec4f(fragColor.rgb + woodlandLight(in.vDirectionalShadowCoord0.xyz,gWoodShade,toward),fragColor.a);
  }
  ` : ''}
  if (pool > 0.001) {
    let grazing = pow(1.0 - saturate(dot(normal,normalize(vViewPosition))),4.0);
    let fill = reflectedLight.indirectDiffuse * vec3f(1.5,1.77,2.1) + vec3f(0.025,0.031,0.038);
    fragColor = vec4f(fragColor.rgb + fill * pool * (0.32 + 3.2 * grazing),1.0);
  }
  // linearToOutputTexel: identity into the linear HDR frame target.
  if (U.fog > 0.5) {
    fragColor = vec4f(applyFog(fragColor.rgb, vFogDepth), fragColor.a);
  }
  return fragColor;
}
`;

const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };
/**
 * Draw planet.terrainMaterial (applyTerrainDetail) through the WGSL world
 * renderer. Uniforms are the patch's own objects: onCompile runs the patch's
 * onBeforeCompile on a stand-in shader exactly once (where WebGL would
 * compile), so material.userData.shader is populated for the rest of the
 * game; three's built-in StandardMaterial uniforms read the material.
 */
export function portTerrainMaterial(material, planet) {
  if (!material?.isMeshStandardMaterial) return material;
  const emissive = new THREE.Color();
  const landingPad = new THREE.Vector4(0, 0, 0, 0);
  const landingRadius = { value: 0 };
  const noStand = new THREE.Vector4(0,0,0,0);
  const floorU = new THREE.Vector4(0, 0, 0, 0), floorV = new THREE.Vector4(0, 0, 0, 0);
  const floorCentre = new THREE.Vector2();
  const scrubU = new THREE.Vector4(0, 0, 0, 0), scrubV = new THREE.Vector4(0, 0, 0, 0);
  const chart = planet?.reliefChart;
  const scarPos = Array.from({ length: SCAR_CAP }, () => new THREE.Vector4(1e9, 1e9, 1e9, 1));
  const scarData = Array.from({ length: SCAR_CAP }, () => new THREE.Vector4());
  const scarFwd = Array.from({ length: SCAR_CAP }, () => new THREE.Vector4(0, 0, -1, 0));
  const scarRight = Array.from({ length: SCAR_CAP }, () => new THREE.Vector4(1, 0, 0, 0));
  const desc = {
    pages: planet?.createGridSnapshot ? new TerrainPageCache(planet) : null,
    landingPad, landingRadius,
    syncFloor(eye) {
      if (this.scrub) this.scrub.sync(eye, scrubU, scrubV);
      else scrubU.set(0, 0, 0, 0);
      if (this.floor) this.floor.sync(eye, floorU, floorV, floorCentre);
      else floorU.set(0, 0, 0, 0);
    },
    scarUniforms: { scarPos, scarData, scarFwd, scarRight },
    syncScars(camLocal, planetId) {
      const active = planetId != null && planetId === vegetationDisturbance.planetId;
      for (let i = 0; i < SCAR_CAP; i++) {
        const s = active ? vegetationDisturbance.scars[i] : null;
        if (!s) {
          scarPos[i].set(1e9, 1e9, 1e9, 1);
          scarData[i].set(0, 0, 0, 0);
          scarFwd[i].set(0, 0, -1, 0);
          scarRight[i].set(1, 0, 0, 0);
          continue;
        }
        scarPos[i].set(s.center.x - camLocal.x, s.center.y - camLocal.y, s.center.z - camLocal.z, s.radius);
        scarData[i].set(s.fell, s.blast, s.age, s.seed);
        scarFwd[i].set(s.fwd.x, s.fwd.y, s.fwd.z, s.patch ? 1 : 0);
        scarRight[i].set(s.right.x, s.right.y, s.right.z, s.hullClear ? 1 : 0);
      }
    },
    terrainCaster: true,
    gridShadowViewOnly: true,
    cascadeInvariant: true,
    code: terrainWGSL,
    layout: TERRAIN_LAYOUT,
    // Chunk morph is a vertex attribute. Group 2 depends on the planet,
    // material, draw camera and render target, shared by chunks in this pass.
    bindingScope: 'pass',
    uniforms: {},
    attributes: [
      ['position'], ['normal'], ['aLocal'], ['aMat'], ['aSurfaceHeight'], ['aExtra'],
      ['aPositionDelta'], ['aNormalDelta'], ['aMatDelta'], ['aExtraDelta'], ['aLodMorph'],
    ],
    textures: [
      ...TEXTURES.map(([uniform, binding, kind = '2d']) => ({ binding, uniform, kind,
        texelData: ['uFloorContact','uScrubContact','uBasin','uBeds','uStand'].includes(uniform), sampler: { binding: binding + 1 } })),
      { binding: MACRO_TERRAIN_BINDING, uniform: 'uMacroTerrainMap', kind: '2d' },
    ],
    firstDrawRequired: true,
    chunkBundles: true,
    phase: 'opaque',
    state: { cullMode: CULL[material.side] ?? 'back' },
    shadowVertex: 'vs_shadow',
    shadowLocations: [0, 2, 6, 10],
    onCompile(mat, renderer) {
      const shader = runOnBeforeCompile(mat, renderer);
      const uniforms = { ...shader.uniforms, uFilm: weatherFilm.uFilm,
        uAwning: weatherFilm.uAwning, uViewToHull: weatherFilm.uViewToHull };
      uniforms.uLandingPad = { value: landingPad };
      uniforms.uLandingRadius = landingRadius;
      uniforms.uMeadowReach = { get value() { return desc.meadowReach ?? 0; } };
      uniforms.uFloorU = { value: floorU };
      uniforms.uFloorV = { value: floorV };
      uniforms.uFloorCentre = { value: floorCentre };
      uniforms.uFloorContact = { get value() { return desc.floor?.map ?? emptyContact; } };
      uniforms.uScrubU = { value: scrubU };
      uniforms.uScrubV = { value: scrubV };
      uniforms.uScrubContact = { get value() { return desc.scrub?.map ?? emptyContact; } };
      uniforms.uIceSurface = { value: planet?.type === 'ice' ? 1 : 0 };
      uniforms.uBed = { value: desc.pages?.params ?? new THREE.Vector4() };
      uniforms.uStand = { get value() { return desc.stands?.map ?? emptyContact; } };
      uniforms.uStandU = { get value() { return desc.stands?.u ?? noStand; } };
      uniforms.uStandV = { get value() { return desc.stands?.v ?? noStand; } };
      uniforms.uStandRange = { get value() { return desc.stands?.range ?? noStand; } };
      uniforms.uBeds = { get value() { return desc.pages?.map ?? emptyContact; } };
      uniforms.uBasin = { value: planet?.reliefLight ?? emptyContact };
      uniforms.uBasinUp = { value: chart ? new THREE.Vector4(...chart.up,chart.minDot) : new THREE.Vector4() };
      uniforms.uBasinU = { value: chart ? new THREE.Vector4(...chart.u,chart.scale/chart.size) : new THREE.Vector4() };
      uniforms.uBasinV = { value: chart ? new THREE.Vector4(...chart.v,planet.R/chart.scale) : new THREE.Vector4() };
      uniforms.uScarCount = { get value() { return scarSpan(scarData); } };
      uniforms.uScarPos = { value: scarPos };
      uniforms.uScarData = { value: scarData };
      uniforms.uScarFwd = { value: scarFwd };
      uniforms.uScarRight = { value: scarRight };
      uniforms.diffuse = { get value() { return mat.color; } };
      uniforms.opacity = { get value() { return mat.opacity; } };
      uniforms.emissive = { get value() { return emissive.copy(mat.emissive).multiplyScalar(mat.emissiveIntensity); } };
      uniforms.roughness = { get value() { return mat.roughness; } };
      uniforms.metalness = { get value() { return mat.metalness; } };
      uniforms.fog = { get value() { return mat.fog ? 1 : 0; } };
      Object.assign(uniforms, surfaceLutUniforms(shader.uniforms));
      desc.uniforms = uniforms;
    },
    version: 1,
  };
  material.userData.wgslWorld = desc;
  return material;
}
