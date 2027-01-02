import { RIPPLE_WRAP } from '../water-ripples.js';
import { STIR_LAYOUT, FROTH_WGSL, stirTexture, stirWGSL, stirUniforms, fitStir, seabedWGSL } from './ripples-wgsl.js';
import { BELTS_WGSL } from '../../../climate-belts.js';
import { compactGroundFragment } from './terrain-compact-wgsl.js';
import { lightIsolation, woodlandLight, localAir } from '../../../vegetation/woodland-view.js';
import { WOOD_CHART_LAYOUT, WOOD_LIGHT_WGSL, WOOD_SUN_WGSL, layWoodCharts, woodChartUniforms, woodChartWGSL } from '../../../vegetation/understorey-light.js';
import { STAND_HIGH, STAND_TONE_WGSL } from '../../../vegetation/stand-tone.js';
import { CANOPY, canopyTile } from '../../../vegetation/canopy-texture.js';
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
import { FOOT_SHADE_WGSL, HEAP_FULL, HEAP_GONE } from '../../../ground-feet.js';
import { SURFACE_LAYOUT, SURFACE_ATMOSPHERE_WGSL, SURFACE_LIGHTING_WGSL, surfaceLutUniforms } from './surface-atmosphere-wgsl.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';
import { GROUND_COVER_WGSL } from '../ground-cover-wgsl.js';
import { SWARD_GROUND_WGSL } from '../sward-band-wgsl.js';
import { FLOWERING_LAYOUT, FLOWERING_WGSL, floweringUniforms } from '../flowering-wgsl.js';
import { HEM } from '../../../plant-placement.js';
import { emptyContact } from '../../../vegetation/woodland-floor.js';
import { TerrainPageCache, PAGE_WGSL } from '../terrain-page-cache.js';
import { GroundPages, groundView } from '../ground-pages.js';
import { GroundTiles } from '../ground-tiles.js';
import { GROUND_LOOKUP } from '../ground-pages-wgsl.js';
import { LAND_COVER_WGSL, LAND_LAYOUT, MINERAL_COVER_WGSL, landColours } from './land-cover-wgsl.js';
import { clearSkyWGSL, hazeOver, skyDust } from './clear-sky-wgsl.js';
import { SPRINGS_AT, SPRINGS_WGSL } from './springs-wgsl.js';
import { MIRROR_RECORD_WGSL } from './mirror-record-wgsl.js';
import { ASHORE } from '../../../landform/landform.js';
import { SCAN_SCALES } from '../../../terrain-detail-frame.js';
import { NEAR_SCANS } from '../../../terrain-scan-manifest.js';
import { GRAVEL, PLOT_WGSL, SHINGLE_GROUND_WGSL, SHINGLE_HIGH, SHINGLE_LOW, SHINGLE_WIDEST, SHINGLE_TILE } from '../../../shingle-bed.js';
import { SAND_WGSL } from './sand-wgsl.js';
import { ICE_WGSL } from './ice-wgsl.js';
import { SNOW_WGSL } from './snow-wgsl.js';
import { SNOW_PRINTS_WGSL } from './snow-prints-wgsl.js';
import { SNOW_EDGE_WGSL } from './snow-edge-wgsl.js';
import { CRUST_WGSL } from './crust-wgsl.js';
import { SOIL_WGSL } from './soil-wgsl.js';
import { SOD_WGSL } from './sod-wgsl.js';
import { LITTER_WGSL } from './litter-wgsl.js';
import { MOSS_WGSL } from './moss-wgsl.js';
import { CRAG_WGSL } from './crag-wgsl.js';
import { TRACK_LAYOUT, TRACK_WGSL } from './track-wgsl.js';
import { TUFT_WGSL } from './tuft-foot-wgsl.js';
import { SCAR_CAP, scarSpan, vegetationDisturbance } from '../../../vegetation/disturbance.js';

const NEAR_LAYERS = NEAR_SCANS.length;

// Ripples of a light wind, each four fifths as long as the one before: the wave
// vector on the scan chart (radians a metre, whole turns in the 1024 tiles after
// which that begins again), radians a second, and how high each is: their slopes
// make 1 together, the shortest the least of it. (No two that follow one another
// come from the same side, nor do many from any two sides: those would cross like
// the threads of a cloth.)
const RIPPLES = 16, SHORTER = 0.80, CHART = 1024 / SCAN_SCALES[0];
const WIND_WAVES = Array.from({ length: RIPPLES }, (_, i) => {
  const k = 2 * Math.PI / (0.95 * SHORTER ** i), turn = 0.7 + 1.7 * (2 * ((0.618034 * i + 0.2) % 1) - 1), whole = 2 * Math.PI / CHART, steep = SHORTER ** (0.25 * i);
  return [Math.round(k * Math.cos(turn) / whole) * whole, Math.round(k * Math.sin(turn) / whole) * whole, Math.sqrt(9.81 * k + 7.3e-5 * k ** 3), steep * Math.sqrt(2 * (1 - SHORTER ** 0.5) / (1 - SHORTER ** (RIPPLES / 2))) / k];
});
// They come in groups two lengths wide: how many of those lie side by side on the chart
const RIPPLE_GROUPS = Array.from({ length: RIPPLES / 4 }, (_, i) => Math.round(CHART / (2.0 * 0.95 * SHORTER ** (4 * i + 1.5))));

// Material uniform block U, in declaration order (only what the program reads).
export const TERRAIN_LAYOUT = [
  ['uFilm', 'vec4f'], ['uAwning', 'f32'], ['uViewToHull','mat4x4f'],
  ['diffuse', 'vec3f'], ['opacity', 'f32'], ['emissive', 'vec3f'], ['roughness', 'f32'],
  ['metalness', 'f32'], ['fog', 'f32'],
  ['uLandingPad', 'vec4f'], ['uLandingRadius', 'f32'],
  ['uTime', 'f32'], ['uSeaCausticK', 'f32'], ['uSeaAbsorption', 'vec3f'], ['uEarthLike', 'f32'],
  ['uSeaScatter', 'vec3f'], ['uDetailK', 'f32'],
  ['uTerrainViewToLocal', 'mat3x3f'], ['uTerrainDomains', 'array<vec4f, 14>'],
  ['uCoverPhase', 'vec4f'], ['uMeadowTurns', 'f32'], ['uMeadowReach', 'f32'], ['uMeadowWind', 'vec4f'], ...FLOWERING_LAYOUT,
  ['uFloorU', 'vec4f'], ['uFloorV', 'vec4f'], ['uFloorCentre', 'vec2f'],
  ['uScrubU', 'vec4f'], ['uScrubV', 'vec4f'],
  ['uStandU', 'vec4f'], ['uStandV', 'vec4f'], ['uStandRange', 'vec4f'], ['uTreesOut', 'f32'], ['uWoodRise', 'vec4f'], ...WOOD_CHART_LAYOUT,
  ['uBed', 'vec4f'], ['uIceSurface', 'f32'],
  ['uBasinUp', 'vec4f'], ['uBasinU', 'vec4f'], ['uBasinV', 'vec4f'],
  ...LAND_LAYOUT, ['uEyeFar', 'vec3f'], ['uEyeNear', 'vec3f'], ['uGroundHome', 'vec4f'], ['uSkyDust', 'vec4f'], ['uSkyHaze', 'f32'], ['uPlunge', 'vec4f'], ['uPlungeBy', 'vec2f'], ['air_uBetaMieScatter', 'vec3f'], ['air_uMieAsymmetry', 'f32'],
  ['uMacroK', 'f32'], ['uSnowK', 'f32'], ['uSnowLine', 'f32'], ['uSnowBand', 'f32'],
  ['uSnowColor', 'vec3f'], ['uSnowCap', 'f32'], ['uBelts', 'vec4f'],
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
  ...TRACK_LAYOUT,
  ['uScarCount', 'i32'],
  ['uScarPos', `array<vec4f, ${SCAR_CAP}>`],
  ['uScarData', `array<vec4f, ${SCAR_CAP}>`],
  ['uScarFwd', `array<vec4f, ${SCAR_CAP}>`],
  ['uScarRight', `array<vec4f, ${SCAR_CAP}>`],
  ...STIR_LAYOUT, ...SURFACE_LAYOUT,
];

// Scanned ground comes as texture arrays (src/terrain-scan-layers.js).
const TEXTURES = [
  ['uDetailTex', 1], ['uNearColor', 3, 'array'], ['uNearDetail', 5, 'array'],
  ['uAerialColor', 7, 'array'], ['uAerialDetail', 9, 'array'],
  ['air_tOpticalDepth', 15], ['air_tMultipleScattering', 17],
  ['uFloorContact', 20],
  ['uScrubContact', 22],
  ['uBasin', 24], ['uBeds', 26], ['uStand', 28], ['uCanopyTile', 30, 'array'],
];
const MACRO_TERRAIN_BINDING = 19;
// A solved landform needs no baked beds: its pages of ground take their place.
const LAND_TEXTURES = [
  ...TEXTURES.filter(([name]) => name !== 'uBasin' && name !== 'uBeds'), ['uGround', 26, 'array'],
];
const NO_PLUNGE = { at: new THREE.Vector4(0, 1, 0, 0), by: new THREE.Vector2(0, 1) };   // the pool of the nearest waterfall (waterfalls/index.js): where, how high, how far round and how high the fall
const GROUND_TABLE_BINDING = 24, STIR_BINDING = 32;

const declare = (textures) => 'struct TerrainUniforms {\n'
  + TERRAIN_LAYOUT.map(([name, type]) => `  ${name}: ${type},`).join('\n') + '\n}\n'
  + '@group(2) @binding(0) var<uniform> U: TerrainUniforms;\n'
  + textures.map(([name, binding, kind]) => `@group(2) @binding(${binding}) var ${name}: texture_2d${kind === 'array' ? '_array' : ''}<f32>;\n`
    + `@group(2) @binding(${binding + 1}) var ${name}Sampler: sampler;`).join('\n') + '\n'
  + `@group(2) @binding(${MACRO_TERRAIN_BINDING}) var uMacroTerrainMap: texture_2d<f32>;\n`;

// Two programs share this text. Lines between //#land and //#old are only for
// worlds with a solved landform, those from there to //#end only for the rest.
const terrainLanding = /* wgsl */`
fn landingOffset(local: vec3f) -> vec3f {
  if (U.uLandingPad.w == 0.0) { return vec3f(0.0); }
  let weight = 1.0 - smoothstep(U.uLandingRadius, 2.0 * U.uLandingRadius, distance(local, U.uLandingPad.xyz));
  return normalize(U.uLandingPad.xyz) * (U.uLandingPad.w * weight);
}
`;
const terrainVertex = /* wgsl */`
struct VOut {
  @invariant @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFoot: vec3f,   // distance to the stone, share of small stones, height
  @location(4) vSurfaceHeight: f32,
  @location(5) vLocalPos: vec3f,
  @location(6) vLocalNrm: vec3f,
  @location(7) vMat: vec3f,
  @location(8) vExtra: vec4f,
  @location(9) vAside: vec3f,   // of a heap: which way its stone is not
}

override packedLand: bool = false;

fn groundShadow(in: VOut) -> vec4f {
  if (lights.numDirectionalShadows == 0u) { return vec4f(0.0); }
  let rotation = mat3x3f(frame.viewMatrix[0].xyz, frame.viewMatrix[1].xyz, frame.viewMatrix[2].xyz);
  let offset = in.vNormal * lights.directionalLightShadows[0].shadowNormalBias;
  let world = frame.cameraPosition + (offset - in.vViewPosition) * rotation;
  return lights.directionalShadowMatrix[0] * vec4f(world, 1.0);
}

${GRID_MORPH}
// Both eye passes project the same displaced point. Keep the order of
// the matrix products, including the small heap bias, identical for equal.
struct GroundPoint {
  clip: vec4f, view: vec3f, local: vec3f, slopeNormal: vec3f, stands: f32,
}
fn groundPoint(position: vec3f, aLocal: vec3f, aPositionDelta: vec3f, band: f32,
               slopeNormal: vec3f, wood: f32) -> GroundPoint {
  let aLodMorph = max(band, 0.0);
  let local = aLocal + aPositionDelta * aLodMorph;
  var transformed = position + aPositionDelta * aLodMorph;
  transformed += landingOffset(local);
  var stands = 1.0;
  if (band < 0.0) {
    stands = 1.0 - smoothstep(${HEAP_FULL}.0, ${HEAP_GONE}.0, length((object.modelViewMatrix * vec4f(transformed, 1.0)).xyz));
    transformed -= normalize(aLocal) * ((aPositionDelta.x + 0.03) * (1.0 - stands));
  }
  // Beyond the fading impostors the forest has its own skyline. Use the
  // same linearly morphed woodland channel on both sides of tile seams.
  // Never move the local ground coordinates used for material queries.
  if (U.uEarthLike > 0.5 && wood > 0.0) {
    let dist = length((object.modelViewMatrix * vec4f(transformed,1.0)).xyz);
    let envelope = smoothstep(U.uWoodRise.x,U.uWoodRise.y,dist)*(1.0-smoothstep(U.uWoodRise.z,U.uWoodRise.w,dist));
    if (envelope > 0.0) {
      let up = normalize(local);
      let slope = 1.0 - saturate(dot(up,slopeNormal));
      var height = wood * 21.0;
      if (U.uStandRange.x > 0.0 && dist < 16000.0) {
        let sampleAt = vec4f(local,1.0);
        let uv = vec2f(dot(sampleAt,U.uStandU),dot(sampleAt,U.uStandV));
        let sample = textureSampleLevel(uStand,uStandSampler,uv,0.0);
        let radial = length(uv-0.5)/(U.uStandRange.y*U.uStandRange.z);
        height = mix(height, sample.g*64.0, U.uStandRange.x * (1.0-smoothstep(0.58,0.98,radial))
          * (1.0-smoothstep(11000.0,15900.0,dist)));
      }
      transformed += up * (height * envelope * (1.0-smoothstep(U.uSlopeLo,U.uSlopeHi,slope)));
    }
  }
  var mvPosition = vec4f(transformed, 1.0);
  mvPosition = object.modelViewMatrix * mvPosition;
  // (a heap covers the ground it was reckoned from also where it is no higher)
  let clip = frame.projectionMatrix * vec4f(mvPosition.xyz * select(1.0, 0.9995, band < 0.0), 1.0);
  return GroundPoint(clip, -mvPosition.xyz, local, slopeNormal, stands);
}

@vertex fn groundPosition(
  @location(0) position: vec3f, @location(1) normal: vec3f, @location(2) aLocal: vec3f,
  @location(5) aExtra: vec4f, @location(6) aPositionDelta: vec3f, @location(7) aNormalDelta: vec3f,
  @location(9) aExtraDelta: vec4f, @location(10) gridBand: f32,
) -> @invariant @builtin(position) vec4f {
  let band = gridMorphValue(gridBand);
  let weight = max(band, 0.0);
  let slope = select(normalize(normal + aNormalDelta * weight), aNormalDelta, band < 0.0);
  let wood = select(aExtra.w + aExtraDelta.w * weight, aExtra.x + aExtra.y * weight, packedLand);
  return groundPoint(position, aLocal, aPositionDelta, band, slope, wood).clip;
}

// A plain grid outside the canopy envelope never needs surface attributes.
@vertex fn gridPosition(
  @location(0) position: vec3f, @location(2) aLocal: vec3f,
  @location(6) aPositionDelta: vec3f, @location(10) gridBand: f32,
) -> @invariant @builtin(position) vec4f {
  return groundPoint(position, aLocal, aPositionDelta, gridMorphValue(gridBand), vec3f(0.0), 0.0).clip;
}

@vertex fn vs(
  @location(0) position: vec3f, @location(1) normal: vec3f, @location(2) aLocal: vec3f,
  @location(3) aMat: vec4f, @location(4) aSurfaceHeight: vec2f, @location(5) aExtra: vec4f,
  @location(6) aPositionDelta: vec3f, @location(7) aNormalDelta: vec3f, @location(8) aMatDelta: vec4f,
  @location(9) aExtraDelta: vec4f, @location(10) gridBand: f32,
) -> VOut {
  let band = gridMorphValue(gridBand);
  let aLodMorph = max(band, 0.0);
  var out: VOut;
  out.vSurfaceHeight = aSurfaceHeight.x + aSurfaceHeight.y * aLodMorph;
  out.vMat = aMat.xyz + aMatDelta.xyz * aLodMorph;
  if (packedLand) {
    out.vExtra = vec4f(aExtraDelta.xy, aMat.w, aExtra.x) + vec4f(aExtraDelta.zw, aMatDelta.w, aExtra.y) * aLodMorph;
  } else {
    out.vExtra = aExtra + aExtraDelta * aLodMorph;
  }
  let slope = select(normalize(normal + aNormalDelta * aLodMorph), aNormalDelta, band < 0.0);
  let point = groundPoint(position, aLocal, aPositionDelta, band, slope, out.vExtra.w);
  var transformedNormal = object.normalMatrix * slope;
  out.position = point.clip;
  out.vViewPosition = point.view;
  out.vLocalPos = point.local;
  out.vLocalNrm = point.slopeNormal;
  // A heap inherits the ground beneath its stone and settles into it at distance.
  if (band < 0.0) {
    let stands = point.stands;
    transformedNormal = object.normalMatrix * mix(aNormalDelta, normal, stands);
    out.vAside = aMatDelta.xyz;
    let loose = select(select(0.0, 2.0, aPositionDelta.z > 1.5), 5.0, aPositionDelta.z > 3.5);   // (earth, small stones, or the bed of a bar: looseAt in ground-heaps.js)
    out.vFoot = vec3f(aPositionDelta.y + 9.0 * (1.0 - stands), loose + (aPositionDelta.z - loose) * stands, 0.001 + max(aPositionDelta.x, 0.0) * stands);
  }
  out.vNormal = normalize(transformedNormal);
  return out;
}

@fragment fn groundDepth() {}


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
`;

const terrainText = /* wgsl */`
//#land
${GROUND_LOOKUP}${BELTS_WGSL}${LAND_COVER_WGSL}
var<private> gCragFace: CragFace; var<private> gCragTile: vec3i; var<private> gCragSeen: f32 = 0.0; var<private> gCragFrost: f32 = 0.0;
var<private> gStream: f32 = 0.0;   // share of the pixel that is running water
var<private> gStirFroth: vec2f = vec2f(0.0); var<private> gStirRise: f32 = 0.0;
var<private> gFoam: f32 = 0.0; var<private> gFroth: f32 = 0.5; // foam, and how thick it stands
var<private> gChop: f32 = 0.0;
var<private> gDepth: f32 = 0.0;          // metres of water over the bed that is seen here
var<private> gRipple: vec3f = vec3f(0.0); // slope of its surface, as much as can be drawn of it
var<private> gSway: vec3f = vec3f(0.0);   // the same without the shortest ripples
var<private> gStand: f32 = 0.5;          // how far a stone or a tuft stands out of the ground here, 0 to 1
var<private> gBrink: f32 = 0.0;          // whether it is near enough to run between the stones
var<private> gOver: f32 = 1e3;           // metres the ground stands over it
var<private> gShingle: f32 = 0.0;        // share of the ground that is a bar or a beach of stones
var<private> gSandy: f32 = 0.0;          // share of the ground that is sand, and
var<private> gSandSpot: SandSpot;
var<private> gEarthy: f32 = 0.0;         // how much of that is plain earth instead, and
var<private> gSoilSpot: SoilSpot;        // what kind
var<private> gSoddy: f32 = 0.0;          // share of it that is turf or last year's grass, and
var<private> gSodSpot: SodSpot;          // what kind
var<private> gSodEarth: vec3f;           // what that stands in
var<private> gMossy: f32 = 0.0;          // share of it that is moss
var<private> gStrewn: f32 = 0.0;         // share of it that dead leaves cover, and
var<private> gLitter: LitterSpot;        // what kind
var<private> gHoar: vec3f;               // what is white there: snow, or on some worlds salt
var<private> gSnowy: f32 = 0.0;          // share of it that is snow, near enough to be worked out
var<private> gSnowCalm: f32 = 0.0;       // how far the trees keep the wind off that
var<private> gSnowSpark: f32 = 0.0; var<private> gSnowRim: vec2f = vec2f(0.0); // its slope where it ends
var<private> gSandFilm: f32 = 0.0;       // how much of it stands under a film of water
var<private> gShingleSea: vec3f = vec3f(0.0); // share that is a beach of stones; how high that lies over the sea, and how far from it
//#old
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
//#end
// ---- varyings read as globals by the helper functions, and the patch globals
var<private> gSnowW: f32 = 0.0; var<private> gThaw: vec3f = vec3f(0.0); // and how far a patch of it has gone: its slope at the edge, and how old it lies
var<private> gAlpineRelief: f32 = 0.0;
var<private> gRockRelief: f32 = 0.0;
var<private> gRockSlope: vec3f = vec3f(0.0);
var<private> gRockWeight: f32 = 0.0;
${woodlandLight}
${WOOD_LIGHT_WGSL}${WOOD_SUN_WGSL}${woodChartWGSL('U', 'uStand', 'uStandSampler', 'uScrubContact')}
${STAND_TONE_WGSL}
var<private> gRoof: f32 = 0.0;           // how closed the roof of a wood is over this ground
var<private> gCanopyFar: f32 = 0.0;      // share of this pixel that is a wood's canopy painted on the ground, too far for trees
var<private> gCanopySun: vec3f = vec3f(0.0); // the sun a canopy catches and passes on that the level ground it is painted on does not
var<private> gCanopySky: f32 = 1.0;      // how much of the sky its leaves see
var<private> gCanopyTone: vec3f = vec3f(0.0); // its leaves: laid over the finished ground, whose own stains and scans are not theirs
var<private> gMeadow: f32 = 0.0;
var<private> gSlopeBreak: f32 = 0.0;
var<private> gPatch: f32 = 0.0;
var<private> gShoreWet: f32 = 0.0;
var<private> gIce: f32 = 0.0;            // share of the pixel that is bare ice over a river
var<private> gFell: f32 = 0.0;           // how much of the ground is the bare wall of a waterfall's gorge
var<private> gBankWet: f32 = 0.0;        // the same beside a river, laid over the finished ground
var<private> gSand: f32 = 0.0;
var<private> gLeaves: f32 = 0.0;         // fallen leaves, as far as they are what is seen here
var<private> gHeaped: vec2f = vec2f(0.0);  // how high the ground is heaped against a stone here, and how coarse that is on a bar (shingleHeaped)
var<private> gStrand: f32 = 0.0;         // on a beach, whatever it is made of
var<private> gShoreStony: f32 = 0.0;     // share of that beach that is stones, not sand
var<private> gSurfaceRoughness: f32 = 0.82;
var<private> gGrassCanopy: f32 = 0.0;
var<private> gSilver: f32 = 0.0;         // share of this pixel that is a stand of silver grass too far to be planted (plumeSeen)
var<private> gSilverGlow: vec3f = vec3f(0.0); // what comes through its silk, over the sunlight there
var<private> gSilverTilt: vec3f = vec3f(0.0); // of its top, in the planet's frame
var<private> gNearK: f32 = 0.0;          // how much of the pixel is scanned ground
var<private> gScanSlope: vec2f = vec2f(0.0);  // scan relief, along the chart's T and B
var<private> gSink: vec3f = vec3f(0.0);  // how far along the wall the eye sees past this place
var<private> gPlot: vec3f = vec3f(0.0);
var<private> gScanTilt: vec3f = vec3f(0.0);  // the same of what is under one's feet, in the planet's frame
var<private> gParted: f32 = 0.0;         // whether a pixel is water or shore, and nothing between them
var<private> gMudTilt: vec3f = vec3f(0.0);   // and of the mud of a marsh
var<private> gSparks: f32 = 1.0;             // how a river breaks up the sun it throws back
var<private> gCrag: vec3f = vec3f(0.0);  // that of bare rock, in the planet's frame
var<private> gCraggy: f32 = 0.0;         // share of it that is rock, broken as crag-wgsl.js has it
var<private> gCragHeld: f32 = 0.0;       // what lies there in a joint, if one is open
var<private> gSnowOver: f32 = 0.0;       // 0 where snow gives out, 1 a little way in from there
var<private> gFromFar: vec3f;            // the place under this one at the planet's own radius, from uEyeFar
${SURFACE_ATMOSPHERE_WGSL}
${GROUND_COVER_WGSL}
${SWARD_GROUND_WGSL}
${FLOWERING_WGSL}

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
var<private> gLush: f32 = -1.0;          // how far this is green meadow, and below nothing where nobody asked
var<private> gLie: SwardLie;             // how the sward lies there, as far as this pixel can tell
//#land
// Open country past the planted blades: stands of one sort of grass, each as
// tall as that grows, with a border (standAt in ground-cover-wgsl.js). Where two
// meet, the taller one shows its side and hides or shades the foot of the other.
// p: the place as seen from the eye; n: the ground's normal; c: how dry, wet and
// high the country is; tall: metres that the first sort stands here; spot: whose colour it has
// (SwardLie). In green meadow (lush) they run into each other a tussock at a time, with no border.
fn swardSeen(p: vec3f, spot: vec4f, lush: f32, n: vec3f, c: vec3f, tall: f32, dx: vec3f, dy: vec3f) -> vec3f {
  let stand = standAt(spot, c); let mean = swardMean(c).rgb;
  let own = SWARD_TONE[stand.sort] / mean; let next = SWARD_TONE[stand.other] / mean;
  let flat_ = stand.way - n * dot(stand.way, n); let level = max(length(flat_), 0.2);
  let way = flat_ / level; let edge = stand.edge / level;                // metres along the ground
  let wide = max(abs(dot(dx, way)) + abs(dot(dy, way)), 0.12);           // of it in one pixel
  let up = (SWARD_RISE[stand.sort] - SWARD_RISE[stand.other]) * tall; let h = abs(up);
  // metres a ray to the eye, and one to the sun, runs toward the border for each it climbs
  let eye = -normalize(p); let sun = U.uCanopySun; let light = max(dot(n, sun), 0.0);
  let see = -dot(eye, way) / max(dot(eye, n), 0.06); let shine = -dot(sun, way) / max(light, 0.10);
  let apart = (1.0 - smoothstep(0.7 * h, 3.5 * h, 0.35 * wide)) * smoothstep(0.02, 0.10, h) * (1.0 - lush);
  if (apart <= 0.0) { return own; }
  var seen = own;
  if (up > 0.0) {
    // among the taller: past its border the eye meets the side of it
    let reach = max(see * h, 1e-3); let side = (1.0 - smoothstep(-0.5 * wide, 0.5 * wide, edge - reach)) * step(0.0, see) * apart;
    let climb = saturate(edge / reach);
    seen *= mix(1.0, mix(0.44 + 0.34 * climb, 0.84 + 0.42 * climb, smoothstep(-0.25, 0.75, shine * light)), side);
  } else {
    // among the lower: hidden behind the taller, or in its shade
    let hid = (1.0 - smoothstep(-0.5 * wide, 0.5 * wide, edge - see * h)) * step(0.0, see) * apart;
    let shade = (1.0 - smoothstep(-0.5 * wide, 0.5 * wide, edge - shine * h)) * step(0.0, shine) * smoothstep(0.02, 0.2, light);
    seen = mix(own * (1.0 - (0.50 * shade + 0.16 * exp(-edge / (0.6 * h + 0.05))) * apart), next, hid);
  }
  return seen;
}
//#old
//#end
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
const NEAR_CRAG: i32 = 13;
const NEAR_LAYERS: i32 = ${NEAR_LAYERS};
const SCAN_LUMA: vec3f = vec3f(0.2126, 0.7152, 0.0722);

// An aerial scan laid without a repeat: each cell of a hexagonal grid takes
// the scan from its own random place and the three nearest cells are blended
// (Heitz & Neyret; the weights of the three are from Mikkelsen's hextile-demo,
// MIT License, Copyright (c) 2022 mmikk). The tile argument is the absolute tile of the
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
// A near scan has no repeat either: two places of it are cross-faded along a
// slow field, the taller stone of the two winning, and most pixels only ever
// need one of them.
struct Lay { a: vec2f, b: vec2f, k: f32 }
fn layAt(drift: f32) -> Lay {
  let at = floor(drift);
  return Lay(fract(at * vec2f(0.6180, 0.7549)), fract((at + 1.0) * vec2f(0.6180, 0.7549)), smoothstep(0.34, 0.66, drift - at));
}
var<private> gLaid: f32 = 0.0;          // how much of the second place the last one took
fn nearLaid(layer: i32, uv: vec2f, dx: vec2f, dy: vec2f, lay: Lay) -> vec4f {
  gLaid = step(1.0, lay.k);
  if (lay.k <= 0.0) { return textureSampleGrad(uNearColor, uNearColorSampler, uv + lay.a, layer, dx, dy); }
  let b = textureSampleGrad(uNearColor, uNearColorSampler, uv + lay.b, layer, dx, dy);
  if (lay.k >= 1.0) { return b; }
  let a = textureSampleGrad(uNearColor, uNearColorSampler, uv + lay.a, layer, dx, dy);
  gLaid = smoothstep(0.3, 0.7, lay.k + (b.a - a.a) * 2.4 * lay.k * (1.0 - lay.k));
  return mix(a, b, gLaid);
}
// Steep ground takes a scan laid flat against it, never one smeared downhill.
// There are twenty-six ways to lay it, the faces, edges and corners of a cube
// that stands on the scan chart; no slope is far from one of them, and level
// ground only ever takes the first. Each has the strike of the slope along
// its first axis and the way up along its second.
struct ScanPlane { t: vec3f, b: vec3f, m: vec3f, k: f32 }
fn scanPlane(way: vec3f, k: f32) -> ScanPlane {
  let m = normalize(way); let run = length(m.xy);
  let t = select(vec3f(1.0, 0.0, 0.0), vec3f(-m.y, m.x, 0.0) / max(run, 1e-4), run > 0.01);
  return ScanPlane(t, cross(m, t), m, k);
}
fn scanPlanes(n: vec3f) -> array<ScanPlane, 3> {
  let a = abs(n); let s = select(vec3f(-1.0), vec3f(1.0), n >= vec3f(0.0));
  let i = select(select(2, 1, a.y >= a.z), 0, a.x >= a.y && a.x >= a.z); let j = (i + 1) % 3; let l = (i + 2) % 3;
  let mid = select(l, j, a[j] >= a[l]); let low = 3 - i - mid;
  var face = vec3f(0.0); face[i] = s[i]; var edge = face; edge[mid] = s[mid];
  var w = vec3f(a[i] - a[mid], (a[mid] - a[low]) * 1.4142, a[low] * 1.7321);
  w = max(w - (max(w.x, max(w.y, w.z)) - 0.2), vec3f(0.0)); w /= w.x + w.y + w.z;
  return array<ScanPlane, 3>(scanPlane(face, w.x), scanPlane(edge, w.y), scanPlane(s, w.z));
}
//#land
// Close to, stone has the colour of the bed it is in and only its breaks from
// the scan; so in part has the bare ground of the high country.
fn stoneLayer(i: i32) -> f32 {
  return select(select(0.0, 0.7, i == NEAR_ALPINE), 1.0, i == NEAR_ROCK || i == NEAR_CRAG || i == NEAR_SCREE || i == NEAR_SHINGLE);
}
// Sand is no scan: it is worked out where it is seen (sand-wgsl.js).
fn shoreDrained(rise: f32, fall: f32) -> f32 { return smoothstep(0.25, 1.1, rise / clamp(26.0 * fall, 0.12, 0.42)); }
fn sandMade(i: i32) -> bool { return (i == NEAR_SAND || i == NEAR_WET_SAND) && U.uExtraMode != 2.0; }
// Nor is snow (snow-wgsl.js).
fn snowMade(i: i32) -> bool { return i == NEAR_SNOW; }
// Nor the floor of a meadow (sod-wgsl.js).
fn sodMade(i: i32) -> bool { return (i == NEAR_TURF || i == NEAR_DRY) && U.uEarthLike > 0.5 && U.uExtraMode != 2.0; }
// Nor that of a wood (litter-wgsl.js).
fn litterMade(i: i32) -> bool { return i == NEAR_LITTER && U.uEarthLike > 0.5 && U.uExtraMode != 2.0; }
fn cragMade(i: i32) -> bool { return (i == NEAR_CRAG || i == NEAR_ROCK) && U.uEarthLike > 0.5 && U.uExtraMode != 2.0; }   // (crag-wgsl.js)
fn mossMade(i: i32) -> bool { return i == NEAR_MOSS && U.uEarthLike > 0.5 && U.uExtraMode != 2.0; }   // (moss-wgsl.js)
//#old
fn sodMade(i: i32) -> bool { return false; }
fn litterMade(i: i32) -> bool { return false; }
fn cragMade(i: i32) -> bool { return false; }
fn mossMade(i: i32) -> bool { return false; }
fn stoneLayer(i: i32) -> f32 { return 0.0; }
fn sandMade(i: i32) -> bool { return false; }
//#end
//#land
${SHINGLE_GROUND_WGSL}
// The stones of a bar as the picture made of them shows them (shingle-bed.js): the
// large ones, the gravel between them, and over both the sand. Near the eye they
// stand on it as things, each in its place (../shingle-stones.js).
struct Shingle { colour: vec3f, rough: f32, lean: vec3f, sun: f32, stand: f32, share: f32 }
fn shingleTall(uv: vec2f, layer: i32, lod: f32, gravel: f32) -> f32 {
  let large = textureSampleLevel(uNearColor, uNearColorSampler, uv, layer, lod).a; if (gravel < -0.07) { return mix(${SHINGLE_LOW}, ${SHINGLE_HIGH}, large); }
  return mix(${SHINGLE_LOW}, ${SHINGLE_HIGH}, max(large, textureSampleLevel(uNearColor, uNearColorSampler, uv, NEAR_LAYERS + ${GRAVEL}, lod).a + gravel * ${(1 / (SHINGLE_HIGH - SHINGLE_LOW)).toFixed(4)}));
}
fn shingleLaid(ground: GroundSample, dx: vec3f, dy: vec3f) -> Shingle {
  let near = U.uScanPhase[0].w; let at = gPlot.xy + (gSink * U.uScanFrame).xy * near; let gx = dx.xy * near; let gy = dy.xy * near;
  let tile = floor(at); let uv = at - tile; let layer = NEAR_LAYERS + shingleBed(tile); let foot = max(length(dx.xy), length(dy.xy));
  // (a pixel that spans several has some of them above the sand and some below)
  let soft = 0.003 + 0.045 * smoothstep(0.02, 0.20, foot); var lie = shingleLie(gPlot.xy, ground.rel, ground.river, ground.fall, gShingle);
  lie = shingleHeaped(lie, gPlot.xy, gHeaped);
  var c = textureSampleGrad(uNearColor, uNearColorSampler, uv, layer, gx, gy); var d = textureSampleGrad(uNearDetail, uNearDetailSampler, uv, layer, gx, gy);
  var tall = mix(${SHINGLE_LOW}, ${SHINGLE_HIGH}, c.a); var share = 1.0;
  if (lie.x > -0.075) {
    let g = textureSampleGrad(uNearColor, uNearColorSampler, uv, NEAR_LAYERS + ${GRAVEL}, gx, gy); let up = mix(${SHINGLE_LOW}, ${SHINGLE_HIGH}, g.a) + lie.x; let k = smoothstep(-soft, soft, up - tall);
    if (k > 0.0) { c = mix(c, g, k); d = mix(d, textureSampleGrad(uNearDetail, uNearDetailSampler, uv, NEAR_LAYERS + ${GRAVEL}, gx, gy), k); tall = mix(tall, up, k); }
  }
  let sandy = smoothstep(-soft, soft, lie.y - tall);
  if (sandy > 0.0) {
    // coarse sand and grit: the same gravel, a fifth as large
    let g = textureSampleGrad(uNearColor, uNearColorSampler, uv * 5.0, NEAR_LAYERS + ${GRAVEL}, gx * 5.0, gy * 5.0); let e = textureSampleGrad(uNearDetail, uNearDetailSampler, uv * 5.0, NEAR_LAYERS + ${GRAVEL}, gx * 5.0, gy * 5.0);
    // (gritty here and washed fine there; a hollow keeps the darker, damper grains)
    let swell = shingleSwell(gPlot.xy); let gritty = mix(0.22, 0.70, smoothstep(0.35, 0.65, plotWaves(gPlot.xy, 1331.0, 61.0))); let slopes = swell.xy * ${(1 / SHINGLE_TILE).toFixed(4)} * (1.0 - smoothstep(0.02, 0.15, foot));
    let grains = mix(textureSampleLevel(uNearColor, uNearColorSampler, uv, NEAR_LAYERS + ${GRAVEL}, 10.0).rgb, g.rgb, 0.45 + 0.75 * gritty) * vec3f(1.25, 1.18, 1.05) * (1.0 + 3.6 * swell.z);
    c = mix(c, vec4f(grains, c.a), sandy); d = mix(d, vec4f(mix(vec2f(0.5), e.rg, gritty) + vec2f(-0.5, 0.5) * slopes, e.b, 0.0), sandy); tall = mix(tall, lie.y, sandy); share = mix(1.0, 0.72 * smoothstep(0.1, 0.9, gShingle), sandy);
  }
  let base = max(max(lie.x, lie.y), 0.0); let stands = tall - base;
  let wet = max(gStream, shingleWet(shingleDamp(gPlot.xy, max(ground.rel, 0.0) + gHeaped.x, ground.river), stands, 0.012 + 0.4 * foot) * ground.weight);
  let tone = mix(U.uLand[LAND_DARK], U.uLand[LAND_PALE], 0.6); let tint = mix(vec3f(1.0), tone / max(dot(tone, SCAN_LUMA), 0.01), 0.35) * shingleTone(terrainField(vLocalPos * 0.00041 + 5.3));
  var colour = shingleSoaked(c.rgb * tint, wet) * d.b; let slant = vec2f(d.r * 2.0 - 1.0, 1.0 - d.g * 2.0); let rise = sqrt(max(1.0 - dot(slant, slant), 0.10));
  // (where a stone itself stands on its picture, all that is seen of that is the shade under it;
  // out of a river only its top does, and the picture is the rest of it, under water)
  let under = smoothstep(0.0085, 0.0130, d.a * d.a * ${SHINGLE_WIDEST} / max(length(vViewPosition), 0.1)) * (1.0 - gStream) * select(smoothstep(-0.012, 0.0, ground.rel), 1.0, gShingleSea.x > 0.003) * smoothstep(0.004, 0.012, tall - max(lie.y, 0.0)) * smoothstep(0.55, 0.90, gShingle); colour *= 1.0 - 0.45 * under;
  // each stands in the other's light, for as long as that can be told
  let sun = U.uCanopySun * U.uScanFrame; var open = 1.0;
  if (foot < 0.030 && sun.z > 0.02) {
    let flat_ = max(length(sun.xy), 0.02); let way = sun.xy / flat_ * near; let climb = sun.z / flat_; var t = max(0.004, 1.2 * foot); var shade = 0.0;
    for (var i = 0; i < 6; i++) {
      shade = max(shade, (shingleTall(uv + way * t, layer, clamp(log2(max(foot, 0.12 * t) * near * 1024.0), 0.0, 6.0), lie.x) - tall - climb * t - 0.001) / (0.002 + 0.12 * t)); t *= 1.62;
    }
    open = 1.0 - saturate(shade) * (1.0 - smoothstep(0.012, 0.030, foot));
  }
  open *= 1.0 - 0.85 * under;
  // under water the light falls on the water, not on them: what they are shaped like, and
  // how they stand in each other's light, is told in their colour, which the water veils
  colour *= mix(1.0, clamp(dot(vec3f(slant, rise), sun) / max(sun.z, 0.2), 0.35, 1.7) * mix(0.35, 1.0, open), gStream); open = mix(open, 1.0, gStream);
  // (round as they are they face every way: many in one pixel gleam as a rough thing does)
  let rough = sqrt(sqrt(pow(mix(0.58, 0.16, wet), 4.0) + 0.26 * smoothstep(0.004, 0.06, foot)));
  return Shingle(colour, rough, U.uScanFrame * vec3f(slant / rise, 0.0), open, 0.45 + stands / 0.11, share);
}
//#old
${PLOT_WGSL}
//#end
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
//#land
${TRACK_WGSL}
${TUFT_WGSL}
${SAND_WGSL}
${ICE_WGSL}
${SNOW_WGSL}
${SNOW_PRINTS_WGSL}
${SNOW_EDGE_WGSL}
${SOIL_WGSL}
${SOD_WGSL}
${LITTER_WGSL}
${MOSS_WGSL}
${CRAG_WGSL}
//#old
//#end
${terrainFieldShader(true)}
// ---- The roof of a wood from the air (vegetation/canopy-tile.js) ----
// Which way the square of wood lies over a place: every stretch of country a
// few hundred metres across has it turned its own way, so nothing repeats.
struct RoofChart { east: vec3f, north: vec3f, at: vec2f, up: vec3f }
// The square lies level where the ground does. On a hillside that would show the
// crowns drawn out into stripes down the slope, so there it leans with the hill, by
// thirty degrees and by fifty, toward the nearest of eight quarters. slope: the
// normal of the ground.
fn roofChart(p: vec3f, ragged: vec3f, slope: vec3f) -> RoofChart {
  let q = (p + ragged) / 640.0;
  let corner = floor(q - 0.5);
  var best = 9.0;
  var own = 0.0;
  var middle = vec3f(0.0);
  for (var i = 0; i < 8; i++) {
    let cell = corner + vec3f(f32(i & 1), f32((i >> 1) & 1), f32((i >> 2) & 1));
    let a = terrainHash(cell);
    let centre = cell + 0.17 + 0.66 * vec3f(a,
      terrainHash(cell + vec3f(17.3, 5.1, 9.7)), terrainHash(cell + vec3f(3.9, 41.7, 23.3)));
    let d = dot(q - centre, q - centre);
    if (d < best) { best = d; own = a; middle = centre; }
  }
  let level = normalize(middle);
  let turn = own * 113.0;
  let level_x = normalize(cross(select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(level.y) > 0.8), level));
  let level_y = cross(level, level_x);
  let fall = vec2f(dot(slope, level_x), dot(slope, level_y));
  let steep = length(fall) + 0.10 * (own - 0.5);
  let lean = select(select(0.0, 0.52, steep > 0.30), 0.87, steep > 0.66);
  let quarter = round(atan2(fall.y, fall.x + 1e-6) * 1.2732395) * 0.78539816;
  let up = level * cos(lean) + (level_x * cos(quarter) + level_y * sin(quarter)) * sin(lean);
  let x = normalize(level_x - up * dot(level_x, up));
  let y = cross(up, x);
  var chart: RoofChart;
  chart.up = up;
  chart.east = (x * cos(turn) + y * sin(turn)) / ROOF_METRES;
  chart.north = (y * cos(turn) - x * sin(turn)) / ROOF_METRES;
  let away = p - middle * 640.0;
  chart.at = vec2f(dot(away, chart.east), dot(away, chart.north)) + fract(own * vec2f(57.31, 91.7));
  return chart;
}
const ROOF_METRES = ${CANOPY.metres}.0;
const ROOF_SKY = vec3f(0.25, 0.37, 0.20);
const ROOF_TALL = ${CANOPY.tall}.0;
struct Roof {
  colour: vec3f,    // over the mean colour of such a wood
  cover: f32,       // whether a crown stands there
  sky: f32,         // how much of the sky it sees
  sun: f32,         // of the sun it could catch, facing it square
  through: f32,     // of the sun, what comes through its leaves
}
// The crown this line of sight meets: eye and sun point to them, slope is
// the normal of the ground, closed how closed the wood is, raised how far
// the mesh already stands over its ground.
fn roofAt(chart: RoofChart, dx: vec3f, dy: vec3f, wood: i32, up: vec3f, slope: vec3f, eye: vec3f, sun: vec3f, closed: f32, raised: f32) -> Roof {
  let gx = vec2f(dot(dx, chart.east), dot(dx, chart.north));
  let gy = vec2f(dot(dy, chart.east), dot(dy, chart.north));
  let texel = ${CANOPY.size}.0 * min(max(length(gx), length(gy)), 3.0 * min(length(gx), length(gy)));
  let level = max(0.0, log2(max(texel, 1e-3)));
  // how far crowns can be told apart at all
  let apart = 1.0 - smoothstep(2.0, 3.6, level);
  let feather = mix(0.5, 0.07, apart);
  // along the ground toward the eye, for every metre of height over it
  let level0 = max(dot(slope, up), 0.3);
  let eyeRun = vec2f(dot(eye, chart.east), dot(eye, chart.north)) * (level0 / max(dot(eye, slope), 0.09));
  var at = chart.at;
  if (!fromOrbit) { if (apart > 0.01) {
    let fine = max(0.0, level - 0.6);
    var over = 42.0;
    var high = 0.0;
    var last = 42.0;
    for (var i = 0; i < 8; i++) {
      last = over;
      over -= 5.0;
      let t = textureSampleLevel(uCanopyTile, uCanopyTileSampler, chart.at + eyeRun * (over - raised), wood * 2 + 1, fine);
      high = t.b * ROOF_TALL * smoothstep(-feather, feather, closed - t.a);
      if (high >= over) { break; }
    }
    // halfway, twice, between the step that passed over it and the one that met it
    for (var i = 0; i < 2; i++) {
      let middle = (over + last) * 0.5;
      let t = textureSampleLevel(uCanopyTile, uCanopyTileSampler, chart.at + eyeRun * (middle - raised), wood * 2 + 1, fine);
      if (t.b * ROOF_TALL * smoothstep(-feather, feather, closed - t.a) >= middle) { over = middle; } else { last = middle; }
    }
    at += eyeRun * (max(over, 0.0) - raised);
  } }
  let shape = textureSampleGrad(uCanopyTile, uCanopyTileSampler, at, wood * 2 + 1, gx, gy);
  let leaves = textureSampleGrad(uCanopyTile, uCanopyTileSampler, at, wood * 2, gx, gy);
  let stands = smoothstep(-feather, feather, closed - shape.a);
  let high = shape.b * ROOF_TALL * stands;
  let lean = shape.xy * 2.0 - 1.0;
  let face = normalize(chart.east * (lean.x * ROOF_METRES) + chart.north * (lean.y * ROOF_METRES) + up * sqrt(max(0.04, 1.0 - dot(lean, lean))));
  // how fast a ray from here to the sun rises over the ground, and what stands in its way
  let sunFlat = sun - up * dot(sun, up);
  let run = max(length(sunFlat), 0.02);
  let rise = dot(sun, slope) / (run * level0);
  let toSun = vec2f(dot(sunFlat, chart.east), dot(sunFlat, chart.north)) / run;
  var shade = 0.0;
  if (rise > 0.0) {
    var above = 0.0;
    if (!fromOrbit) { if (apart > 0.01) {
      let coarse = max(0.0, level - 0.3);
      for (var i = 0; i < 4; i++) {
        let d = 3.5 * exp2(f32(i) * 0.95);
        let t = textureSampleLevel(uCanopyTile, uCanopyTileSampler, at + toSun * d, wood * 2 + 1, coarse);
        above = max(above, t.b * ROOF_TALL * smoothstep(-feather, feather, closed - t.a) - high - rise * d);
      }
    } }
    shade = 1.0 - smoothstep(0.4, 4.6, above);
  }
  let nl = dot(face, sun);
  let toward = saturate(dot(-eye, sun));
  // Too far to tell crowns apart, what a wood shows of its lit and its shaded
  // sides goes by where the sun stands to whoever looks.
  // (measured on the tiles themselves, line of sight by line of sight)
  let level_ = dot(sun, up) / run;
  // A wood on a hillside catches the sun by how squarely it meets the hill:
  // on a slope that turns away a crown stands in the shade of the one above it.
  let square = (max(dot(sun, slope), 0.0) + 0.24) / (max(dot(sun, up), 0.0) + 0.24);
  let mean = 0.86 * (level_ + 0.1) / (max(level_, 0.0) + 0.7) * smoothstep(-0.02, 0.04, rise) * square
    * (1.0 + (0.62 - 0.45 * dot(sun, up)) * dot(eye - up * dot(eye, up), sunFlat));
  var roof: Roof;
  roof.colour = leaves.rgb * 2.0;
  roof.sky = leaves.a;
  roof.cover = mix(closed, max(smoothstep(0.8, 5.0, high), smoothstep(0.50, 0.82, closed)), apart);
  let leaf = smoothstep(0.8, 5.0, high);
  // A crown is itself heaps of leaves in each other's shade: it is bright
  // where it faces the sun and falls off faster than a smooth dome would.
  roof.sun = mix(mean, 1.85 * pow(saturate((nl + 0.25) / 1.25) * shade, 3.1) * mix(1.0, square, 0.6), apart);
  roof.through = (0.18 * saturate(0.5 - nl) + 0.85 * toward * toward * toward) * mix(0.85 * smoothstep(-0.02, 0.04, rise), shade * leaf, apart);
  return roof;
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
${terrainLanding}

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

${terrainVertex}
${FOOT_SHADE_WGSL}

//#land
${clearSkyWGSL('U.uSkyHaze')}
// p: metres from the eye.
fn groundFrom(p: vec3f, px: vec3f, py: vec3f) -> GroundPlace { return groundNear(p, px, py, U.uEyeFar, U.uEyeNear, U.uGroundHome); }
// How deep a river is some way off.
fn streamDepth(p: vec3f, px: vec3f, py: vec3f) -> f32 {
  let at = groundFrom(p, px, py); var level = i32(floor(at.want)); var s = groundSlot(level, at.face, at.chart, at.rest);
  while (s.age < 0.0 && level > 0) { level--; s = groundSlot(level, at.face, at.chart, at.rest); }
  if (s.age < 0.0) { return 0.0; }
  return max(-groundOver(textureSampleGrad(uGround, uGroundSampler, s.uv, 2, at.dx * s.k, at.dy * s.k).b), 0.0);
}
// Ripples the stream carries along for a few seconds and lets go, two sets in
// turn. One pattern that ran for ever would be drawn out to dust wherever the
// stream bends. run: tiles of the chart in the life of a set.
fn streamRipple(at: vec2f, run: vec2f, size: f32, turn: vec2f, beat: f32) -> vec3f {
  let life = fract(beat); let t = mat2x2f(turn.x, turn.y, -turn.y, turn.x); let first = levelField(t * ((at - run * (life - 0.5)) * size), size);
  let s = mix(first, levelField(t * ((at - run * (fract(beat + 0.5) - 0.5)) * size) + 17.3, size), abs(1.0 - 2.0 * life)); return vec3f(s.xy * t, s.z);
}
// A field over level water, which needs only its two level ways, at half of what
// terrainField costs. xy: how it leans, z: how high it is there, 0 to 1. (It is
// as even as a level cut through that one.)
fn levelField(p: vec2f, salt: f32) -> vec3f {
  let cell = floor(p); let f = p - cell; let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); let dw = 30.0 * f * f * (1.0 - f) * (1.0 - f);
  // terrainHash of the four corners
  let x = fract(vec4f(cell.x, cell.x + 1.0, cell.x, cell.x + 1.0) * 0.1031); let y = fract(vec4f(cell.yy, cell.yy + 1.0) * 0.1031); let z = fract(salt * 0.1031);
  let s = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33); let h = fract((x + y + 2.0 * s) * (z + s));
  let rise = h.yw - h.xz; let row = h.xz + rise * w.x; let high = mix(row.x, row.y, w.y);
  return vec3f(vec2f(mix(rise.x, rise.y, w.y), row.y - row.x) * dw, high - 0.5) * 0.885 + vec3f(0.0, 0.0, 0.5);
}
// terrainField for what is wide enough to be seen from the air. The chart begins
// again after 1024 tiles, and a field that did not know it left a line across a
// lake. p: place in cells, of which there are so many (round) to those tiles.
fn chartField(p: vec3f, round: f32) -> f32 {
  let cell = floor(p); let f = p - cell; let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); let next = cell + 1.0;
  let a = vec3f(cell.xy - round * floor(cell.xy / round), cell.z); let b = vec3f(next.xy - round * floor(next.xy / round), next.z);
  let low = mix(mix(terrainHash(a), terrainHash(vec3f(b.x, a.yz)), w.x), mix(terrainHash(vec3f(a.x, b.y, a.z)), terrainHash(vec3f(b.xy, a.z)), w.x), w.y);
  return mix(low, mix(mix(terrainHash(vec3f(a.xy, b.z)), terrainHash(vec3f(b.x, a.y, b.z)), w.x), mix(terrainHash(vec3f(a.x, b.yz)), terrainHash(b), w.x), w.y), w.z);
}
// Froth: how far a place is from the middle of the nearest bubble, 0 to about
// 1. The bubbles ride the stream as the ripples do.
fn bubbles(at: vec3f) -> f32 {
  let cell = floor(at - 0.5); let f = at - cell; var near = 4.0;
  for (var i = 0u; i < 8u; i++) {
    let o = vec3f(f32(i & 1u), f32((i >> 1u) & 1u), f32(i >> 2u)); let h = terrainHash(cell + o);
    let d = f - o - 0.5 - (vec3f(h, fract(h * 17.31), fract(h * 71.9)) - 0.5) * 0.8; near = min(near, dot(d, d));
  }
  return sqrt(near);
}
fn streamFroth(at: vec3f, run: vec3f, size: f32, beat: f32) -> f32 {
  let life = fract(beat); let next = abs(1.0 - 2.0 * life);
  let first = bubbles((at - run * (life - 0.5)) * size); let second = bubbles((at - run * (fract(beat + 0.5) - 0.5)) * size + 17.3);
  return mix(first, second, smoothstep(0.35, 0.65, next));
}
// Where a river tumbles, white water is drawn out below every stone and ledge:
// whole at its head, parted into threads further down, gone after a few metres.
// What has gone under makes it milky, white or not. A size of it is gone before
// a pixel spans it, and leaves its share of the water behind, evenly.
// whole: how much of it there is to be, 0 to 1. deep: metres of water. shaken:
// the place again, as the ripples shift it. mean and grain are the size of a
// pixel, for lumps and for threads (see streamSurface); all of it in metres.
struct Froth { white: f32, milk: f32, thick: f32, lean: vec2f }
// One field drawn out along a way: how it leans, and its deviation there.
fn drawnOut(at: vec2f, way: vec2f, size: f32) -> vec3f {
  // (never the same step twice, or one sees each lump of it again and again)
  const STEPS = array<f32, 6>(-2.62, -1.38, -0.55, 0.36, 1.52, 2.51);
  var s = vec3f(0.0); for (var i = 0; i < 6; i++) { s += levelField((at + way * STEPS[i]) * size, size); } return vec3f(s.xy / 6.0, s.z / 6.0 - 0.5);
}
// White water behind the stones of a bed, one in every cell: whole at the head,
// and a tail that spreads, thins and goes out as the stream carries it off.
fn wakes(at: vec2f, way: vec2f, cell: f32) -> f32 {
  // (a tail is no longer than a cell: the stones whose tails can reach a place
  // are in the four cells about one half a cell up the stream)
  let p = at / cell; let home = floor(p - 0.5 * way - 0.5); var most = 0.0;
  for (var i = 0u; i < 4u; i++) {
    let c = home + vec2f(f32(i & 1u), f32(i >> 1u)); let h = terrainHash(vec3f(c, cell)); let k = fract(h * vec3f(17.31, 71.9, 213.7));
    let d = (p - c - 0.1 - 0.8 * vec2f(h, k.x)) * cell; let along = dot(d, way) / (cell * (0.32 + 0.45 * k.y)); if (along < -0.06 || along > 1.0) { continue; }
    let off = dot(d, vec2f(-way.y, way.x)) / (cell * 0.10 * (1.0 + k.z) * (0.55 + 0.9 * along));
    most = max(most, smoothstep(-0.06, 0.05, along) * (1.0 - along) * exp(-off * off));
  }
  return most;
}
const SNOW_OLD = vec3f(0.56, 0.55, 0.53);
// Where the wind has laid the snow of a thinning cover: four sizes of drift, down to a stride across
fn snowDrifts(q: vec4f) -> vec4f {
  return vec4f(meadowNoise(q.xyz, vec3u(8, 8, 4)), meadowNoise(q.yzx, vec3u(16, 16, 16)), meadowNoise(q.zwy, vec3u(32, 32, 32)), meadowNoise(q.wxz, vec3u(128, 128, 64))) * vec4f(1.1, 0.8, 0.42, 0.20);
}
fn whiteWater(at: vec2f, trail: vec2f, run: vec2f, whole: f32, deep: f32, shaken: vec2f, mean: f32, grain: f32, time: f32) -> Froth {
  let k1 = 1.0 - smoothstep(0.050, 0.17, grain); let k2 = 1.0 - smoothstep(0.018, 0.06, grain); let k3 = 1.0 - smoothstep(0.012, 0.04, grain); let k4 = 1.0 - smoothstep(0.005, 0.018, grain);
  // (there is most of it where the stones come near the top, hardly any over a pool: what is white and deep has a fall coming down into it)
  let beaten = smoothstep(0.28, 0.68, whole) * smoothstep(1.1, 2.3, deep); let white = smoothstep(0.03, 0.75, whole) * mix(1.0, mix(0.45, 1.0, beaten), smoothstep(0.35, 1.3, deep));
  // It hangs together in bands a stride wide and as long as the stream is broad,
  // those are made of finer ones, and there is most of it behind the stones.
  let broad = 1.0 - smoothstep(0.8, 2.4, mean); let slim = 1.0 - smoothstep(0.25, 0.75, mean);
  var lean = vec2f(0.0); var fibre = 0.0; var fleck = 0.0; var lace = 0.5; var heap = 0.0;
  if (!fromOrbit) { if (broad > 0.0) {
    let s = drawnOut(at + 5.0, trail * 1.1, 0.50); let bent = at + 1.6 * s.xy;
    heap = broad * (6.0 * s.z + 2.7 * white * (wakes(bent, trail, 5.0) - 0.083));
    if (slim > 0.0) {
      let t = drawnOut(at + 23.0, trail * 0.34, 1.55); heap += slim * (4.4 * t.z + 1.9 * white * (wakes(bent + 31.0, trail, 3.0) - 0.086)); lean += t.xy * (0.5 * slim);
      // (and across all that it stands in short waves, white on their crests)
      var stand = vec3f(0.0); let over = vec2f(-trail.y, trail.x) * 0.42; for (var i = -1; i <= 1; i++) { stand += levelField((bent + 47.0 + over * f32(i)) * 1.15, 1.15); }
      heap += slim * (1.15 * stand.z - 1.725); lean += stand.xy * (0.32 * slim);
    }
    // (with nothing finer in them to be seen, they are softer, or they look like tufts of wool)
    heap *= mix(1.0, 0.55, smoothstep(0.06, 0.40, mean));
  } }
  if (!fromOrbit) { if (k1 > 0.0) { for (var i = -1; i <= 1; i++) { let s = streamRipple(shaken + trail * (0.13 * f32(i)), run * 0.9, 7.5, vec2f(0.697, 0.717), time * 0.46 + 0.7); fibre += 0.3333 * (s.z - 0.5); lean += s.xy * (0.17 * k1); } } }
  if (!fromOrbit) { if (k2 > 0.0) { for (var i = -1; i <= 1; i++) { let s = streamRipple(shaken + trail * (0.045 * f32(i)), run * 0.7, 21.0, vec2f(0.267, 0.964), time * 0.63 + 0.3); fleck += 0.3333 * (s.z - 0.5); lean += s.xy * (0.07 * k2); } } }
  if (!fromOrbit) { if (k3 > 0.0) { lace = mix(0.5, 0.6 * streamFroth(vec3f(shaken, 0.031), vec3f(run * 0.5, 0.0), 13.0, time * 0.62 + 0.4) + 0.4 * mix(0.5, streamFroth(vec3f(0.017, shaken), vec3f(0.0, run * 0.25), 37.0, time * 1.1 + 0.8), k4), k3); } }
  // half of the water is white where it runs down, three quarters under a fall, and never all of it:
  // so many deviations from the mean, and as much as that is
  let cover = (0.44 + 0.32 * beaten) * white * sqrt(white); let least = log((1.0 - cover) / max(cover, 1e-3)) * 0.588;
  // (where it lies thickest it is still a web of threads, with the water between)
  let raw = 0.95 * heap - least; let body = raw / (1.0 + 0.62 * max(raw, 0.0)); let thread = 6.0 * k1 * fibre + 5.0 * k2 * fleck + 2.1 * (lace - 0.5);
  // (what is too fine to be drawn makes it no less: the water only shows through
  // it evenly, where close by there are threads and gaps)
  let wide = sqrt(0.56 + 1.7 * (0.41 * (1.0 - k1 * k1) + 0.53 * (1.0 - k2 * k2) + 0.09 * (1.0 - k3 * k3) + 0.14 * (1.0 - slim * slim)));
  var out: Froth; let here = smoothstep(0.0, 0.10, white);
  out.white = here * mix(cover, smoothstep(0.45 - wide, 0.45 + wide, body + thread), broad);
  out.milk = here * mix(0.6 * cover, 0.55 * smoothstep(-1.6, 0.8, body + 0.3 * thread), broad);
  out.thick = saturate(0.40 + slim * (0.22 * body + 0.45 * thread));
  out.lean = lean * (0.55 * here);
  return out;
}
// The wind's own ripples, down to a few centimetres: short in the crest, each as
// quick as water lets one so long be. at: metres on the chart; px, py: the way
// from this pixel to the next. Leaves in z how much of their slope, squared, is
// too fine for the pixel and not drawn, and in w how they gather the sunlight on
// a bed so deep down (the shortest have parted it again before it gets there).
// gSwell: the slope without those that are shorter than a hand.
const WIND_WAVES = array<vec4f, ${WIND_WAVES.length}>(${WIND_WAVES.map((w) => `vec4f(${w.map((v) => v.toFixed(5)).join(', ')})`).join(', ')});
var<private> gSwell: vec2f;
const RIPPLE_GROUPS = array<f32, ${RIPPLE_GROUPS.length}>(${RIPPLE_GROUPS.map((n) => n.toFixed(1)).join(', ')});
fn rippleDice(cell: vec2f, round_: f32, salt: f32) -> vec4f {
  let c = cell - round_ * floor(cell / round_); var p = fract(vec4f(c.x, c.y, salt, c.x + 19.7) * vec4f(0.1031, 0.1030, 0.0973, 0.1099));
  p += dot(p, p.wzxy + 33.33); return fract((p.xxyz + p.yzzw) * p.zywx);
}
fn rippleGroups(at: vec2f, i: i32) -> vec4f {
  let round_ = RIPPLE_GROUPS[i]; let p = at * (round_ * ${(1 / CHART).toFixed(9)}); let cell = floor(p); let f = p - cell; let w = f * f * (3.0 - 2.0 * f); let salt = 3.7 + 11.3 * f32(i);
  return mix(mix(rippleDice(cell, round_, salt), rippleDice(cell + vec2f(1.0, 0.0), round_, salt), w.x), mix(rippleDice(cell + vec2f(0.0, 1.0), round_, salt), rippleDice(cell + vec2f(1.0, 1.0), round_, salt), w.x), w.y);
}
fn windRipples(at: vec2f, px: vec2f, py: vec2f, time: f32, deep: f32) -> vec4f {
  var slope = vec2f(0.0); var drawn = 0.0; var lens = 0.0; gSwell = vec2f(0.0); var group = vec4f(0.5);
  for (var i = 0; i < ${WIND_WAVES.length}; i++) {
    let w = WIND_WAVES[i]; let a = dot(w.xy, px); let b = dot(w.xy, py); let k = 1.0 - smoothstep(0.5, 2.2, sqrt(a * a + b * b));
    let j = i % 4; if (j == 0) { if (k <= 0.0 && i > 3) { break; } group = rippleGroups(at, i / 4); } if (k <= 0.0) { continue; }
    let high = 0.33 + 1.45 * smoothstep(0.2, 0.85, group[j]);
    let turn = dot(w.xy, at) - w.z * time + 6.9 * (group[(j + 1) % 4] - 0.5); let c = cos(turn); let s = sin(turn); let short = length(w.xy); let steep = short * w.w;
    slope += w.xy * (w.w * k * high * c * (1.0 + 0.55 * s)); if (i < 9) { gSwell = slope; } drawn += 0.5 * k * k * steep * steep; lens += short * steep * k * high * (0.55 * (c * c - s * s) - s) * exp(-0.05 * short * deep);
  }
  return vec4f(slope, 1.0 - drawn, 0.25 * deep * lens);
}
// The surface of a river, and how much water there is in front of its bed.
// Ripples run with the stream, small in a pool and choppy where it falls. A
// size of ripple is gone before a pixel spans it, but the water is no smoother
// for that: gChop is the slope of what is not drawn.
// Rows of light and dark, each with lengths and a beginning of its own, about
// nothing. at: along them and across, in cells.
fn drawnLines(at: vec2f, salt: f32) -> f32 {
  // terrainHash of the two rows, then of the two cells in each
  let row = floor(at.y); let y = fract(vec2f(row, row + 1.0) * 0.1031); let z = fract(salt * 0.1031);
  let t = y * (z + 33.33) + z * 34.05 + 0.72 * (y + 33.33); let own = fract((y + z + 2.0 * t) * (0.72 + t));
  let x = at.x * (0.65 + 0.7 * own) + 97.0 * own; let cell = floor(x); let f = vec3f(x - cell, at.y - row); let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let c = fract(vec4f(cell, cell + 1.0) * 0.1031); let r = y.xyxy; let s = c * (r + 33.33) + r * (z + 33.33) + z * (c + 33.33); let h = fract((c + r + 2.0 * s) * (z + s));
  let along = mix(h.xy, h.zw, w.xy); return mix(along.x, along.y, w.z) - 0.5;
}
// chartField, on one sheet of it
fn chartSheet(p: vec2f, salt: f32, round: f32) -> f32 {
  let cell = floor(p); let f = p - cell; let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); let next = cell + 1.0; let a = cell - round * floor(cell / round); let b = next - round * floor(next / round);
  return mix(mix(terrainHash(vec3f(a, salt)), terrainHash(vec3f(b.x, a.y, salt)), w.x), mix(terrainHash(vec3f(a.x, b.y, salt)), terrainHash(vec3f(b, salt)), w.x), w.y);
}
// What lies on the still water of a marsh: duckweed, and the leaves of water lilies,
// each a disc with a cut to its middle. at: in tiles of the chart. lean: the way a
// leaf is tilted; lift: how near to one, below its edge.
struct Afloat { cover: f32, colour: vec3f, lean: vec2f, rough: f32, near: f32 }
fn lilies(at: vec2f, cells: f32, grow: f32, salt: f32, px: f32, out: ptr<function, Afloat>) {
  let q = at * cells; let cell = floor(q); let size = 2.4 / cells; var top = -1.0;
  for (var i = 0; i < 9; i++) {
    let o = vec2f(f32(i % 3) - 1.0, f32(i / 3) - 1.0); let c = cell + o; let id = vec3f(c - 1024.0 * cells * floor(c / (1024.0 * cells)), salt); let h = terrainHash(id); if (h > grow || h <= top) { continue; }
    let r = fract(vec4f(h * 91.7, h * 353.3, h * 1571.1, h * 7919.7)); let d = (q - c - 0.5 - 0.62 * (r.xy - 0.5)) * size; let wide = size * (0.30 + 0.24 * r.z) * (0.6 + 0.4 * saturate(3.0 * (grow - h) / max(grow, 0.05)));
    let away = length(d); if (away > wide + 0.05) { continue; }
    let n = vec2f(cos(6.2832 * r.w), sin(6.2832 * r.w)); let along = dot(d, n); let way = atan2(d.y, d.x); var edge = wide * (1.0 + 0.030 * sin(2.0 * way + 6.2832 * r.x) + 0.018 * sin(3.0 * way + 6.2832 * r.y) + 0.011 * sin(7.0 * way + 6.2832 * r.z) + 0.006 * sin(17.0 * way + 9.0 * r.x)) - away; if (along > 0.0) { edge = min(edge, abs(d.x * n.y - d.y * n.x) - (0.13 + 0.10 * r.y) * along - 0.002); }
    if (r.y > 0.45 && px < 0.02) { let a = 6.2832 * fract(r.y * 23.0); let bite = d - wide * (0.96 + 0.08 * r.x) * vec2f(cos(a), sin(a)); edge = min(edge, length(bite) - wide * (0.06 + 0.16 * fract(r.x * 13.0)) * (1.0 + 0.2 * sin(4.0 * atan2(bite.y, bite.x) + 9.0 * r.z))); }
    let k = smoothstep(-px, px, edge); (*out).near = max((*out).near, 1.0 - smoothstep(0.0, 0.014, -edge)); if (k <= 0.0) { continue; }
    top = select(top, h, k > 0.5);
    // Thirteen ribs run out from where its stalk is, and part twice before they reach the edge; between
    // them it bulges. All that goes as soon as a pixel is wider.
    let s = saturate(away / wide); let close = 1.0 - smoothstep(0.0015, 0.0060, px); let round = d / max(away, 1e-4);
    let u = fract(atan2(d.y, d.x) * 2.06901 + r.x) - 0.5; let one = 0.25 * smoothstep(0.38, 0.92, s); let two = 0.115 * smoothstep(0.66, 1.05, s);
    let u2 = abs(u) - one; let u3 = abs(u2) - two; let cell_ = 0.48332 * away; let off = abs(u3) * cell_;
    let rib = (1.0 - smoothstep(0.0, 0.0011 * (1.5 - s) + 1.2 * px, off)) * close * smoothstep(0.0, 0.10, s);
    let bulge = sign(u) * sign(u2) * sign(u3) * exp(-off / 0.006) * close * smoothstep(0.05, 0.25, s);
    let patchy = levelField(d * 34.0 + 17.0 * r.xy, 5.0 + salt); let fleck = levelField(d * 150.0 + 40.0 * r.zw, 9.0 + salt);
    let old = smoothstep(0.80, 0.97, fract(h * 211.3)); let young = smoothstep(0.86, 0.98, fract(h * 577.1));
    var colour = mix(vec3f(0.019, 0.047, 0.011), vec3f(0.041, 0.077, 0.015), saturate(r.z + 0.9 * (patchy.z - 0.5))); colour = mix(colour, vec3f(0.058, 0.034, 0.017), 0.7 * young);
    // (an old one goes yellow, then brown, from its edge inward and in blotches)
    let gone = old * smoothstep(0.30, 0.85, s * 0.75 + 0.9 * (patchy.z - 0.5) + 0.25); colour = mix(colour, vec3f(0.108, 0.078, 0.017), old * 0.75); colour = mix(colour, vec3f(0.052, 0.027, 0.011), gone * 0.8);
    let blotch = smoothstep(0.80, 0.90, patchy.z + 0.25 * (fleck.z - 0.5) + 0.10 * s) * (1.0 - smoothstep(0.004, 0.02, px)); colour = mix(colour, vec3f(0.045, 0.027, 0.012), 0.75 * blotch);
    colour *= (0.90 + 0.75 * rib) * (1.0 + 0.45 * (fleck.z - 0.5) * close) * (1.0 + 0.18 * (1.0 - smoothstep(0.0, 0.18, s)));
    colour = mix(vec3f(0.062, 0.030, 0.017), colour, smoothstep(0.0005, 0.0045 + px, edge));
    // (its rim stands up a little from the water, and it lies in it in waves)
    let lean = 0.10 * (r.xy - 0.5) - round * (0.30 * smoothstep(0.028, 0.0, edge) * (0.4 + 1.2 * patchy.z) * step(s, 1.2)) + 0.045 * patchy.xy * (1.0 - smoothstep(0.01, 0.04, px)) + vec2f(-round.y, round.x) * (0.16 * bulge);
    (*out).colour = mix((*out).colour, colour, k); (*out).lean = mix((*out).lean, lean, k); (*out).rough = mix((*out).rough, 0.30 + 0.25 * max(blotch, gone), k); (*out).cover = max((*out).cover, k);
  }
}
// Duckweed is no film but grains. The wind drives them into streaks and against each
// other, what swims or drifts leaves a lane through them, and they end nowhere: they lie
// further and further apart. So one field says how much of the water they have there, and
// which of it is a matter of tufts, clots and single fronds, each for as long as a pixel
// is no wider than that; what it is wider than is a share of the pixel.
// (two of them turned against each other, or one sees the squares each is made of)
fn knots(p: vec2f, salt: f32) -> vec3f {
  let one = levelField(p, salt); let two = levelField(vec2f(0.766 * p.x - 0.643 * p.y, 0.643 * p.x + 0.766 * p.y) * 1.31 + 7.3, salt + 1.0);
  return vec3f(one.xy + two.xy, 0.5 + 0.72 * (one.z + two.z - 1.0));
}
fn afloat(at: vec2f, depth: f32, span: f32) -> Afloat {
  var out = Afloat(0.0, vec3f(0.0), vec2f(0.0), 0.5, 0.0);
  let broad = 0.5 + vec2f(0.86, 0.94) * (vec2f(chartSheet(at * ${31 / 1024}, 71.0, 31.0), chartSheet(at * ${31 / 1024}, 78.0, 31.0)) - 0.5); let wide = vec2f(chartSheet(at * ${149 / 1024}, 84.0, 149.0), 0.5 + 0.94 * (chartSheet(at * ${149 / 1024}, 88.0, 149.0) - 0.5));
  // (one way across the chart it is drawn out to three times as long)
  let slant = vec2f(at.x + at.y, 3.0 * (at.y - at.x)); var mid = 0.5; var small = 0.5;
  // lilies stand in beds of their own, where it is a foot deep and more
  let grow = smoothstep(0.54, 0.68, 0.45 * broad.y + 0.55 * wide.y) * smoothstep(0.26, 0.42, depth) * (1.0 - smoothstep(1.3, 2.2, depth));
  let kept = vec4f(0.38, 0.38, 0.34, 0.20) * (1.0 - smoothstep(vec4f(30.0, 6.0, 1.6, 0.4), vec4f(90.0, 18.0, 5.0, 1.3), vec4f(span))); let lapped = 0.10 * (1.0 - smoothstep(0.03, 0.30, depth)) - 0.16 * smoothstep(0.35, 0.70, depth);
  var lies = 0.5 + dot(kept.xy, vec2f(broad.x, wide.x) - 0.5) + lapped;
  // (open water, whatever the lesser of them say, is done with)
  if (grow <= 0.02 && lies + 0.36 * (kept.z + kept.w) < 0.42) { return out; }
  if (kept.z > 0.0 || grow > 0.02) { mid = 0.5 + 0.75 * (chartSheet(slant * ${233 / 1024}, 91.0, 233.0) - 0.5); } if (kept.w > 0.0 || grow > 0.02) { small = 0.5 + 0.94 * (chartSheet(slant * ${911 / 1024}, 61.0, 911.0) - 0.5); }
  lies += dot(kept.zw, vec2f(mid, small) - 0.5);
  var much = smoothstep(0.42, 0.80, lies) * (1.0 - 0.92 * grow);
  // the lanes: narrow, winding, as long as they please
  if (!fromOrbit) { if (much > 0.004 && span < 0.5) {
    let lane = 0.75 * abs(chartSheet(at * ${431 / 1024}, 23.0, 431.0) - 0.5) + 0.35 * max(0.52 - wide.y, 0.0) + 0.04 * small;
    much *= mix(1.0, smoothstep(0.018, 0.060, lane), 1.0 - smoothstep(0.05, 0.25, span));
  } }
  if (much > 0.004) {
    let fine = 1.0 - smoothstep(vec3f(0.12, 0.032, 0.009), vec3f(0.36, 0.100, 0.028), vec3f(span)); let share = vec3f(0.40, 0.33, 0.27) * fine; var clots = vec3f(0.5);
    // (each turned its own way and pulled about by the next smaller, or their squares are seen)
    var pull = vec2f(0.0); if (!fromOrbit) { if (fine.z > 0.0) { let f = knots(vec2f(0.92 * at.x - 0.39 * at.y, 0.39 * at.x + 0.92 * at.y) * 59.0, 7.0); clots.z = f.z; pull = 0.17 * fine.z * f.xy; } }
    if (!fromOrbit) { if (fine.y > 0.0) { let f = knots(vec2f(0.53 * at.x + 0.85 * at.y, 0.53 * at.y - 0.85 * at.x) * 17.0 + pull, 5.0); clots.y = f.z; pull = 0.28 * fine.y * f.xy; } } if (!fromOrbit) { if (fine.x > 0.0) { clots.x = levelField(vec2f(0.80 * at.x - 0.60 * at.y, 0.60 * at.x + 0.80 * at.y) * 5.1 + pull, 3.0).z; } }
    let left = vec3f(0.40, 0.33, 0.27) * (1.0 - fine); let soft = 0.075 * sqrt(0.10 + dot(left, left) / 0.3418);
    var film = 1.0 / (1.0 + exp((dot(share, clots - 0.5) - 0.075 * log(much / (1.001 - much))) / soft));
    // light and dark of it lie in patches too, and where it is thick it is pale
    var tone = 0.55 * mid + 0.45 * wide.y; tone = smoothstep(0.32, 0.68, tone + 0.25 * (much - 0.5)); var colour = mix(mix(vec3f(0.027, 0.045, 0.013), vec3f(0.056, 0.079, 0.019), tone), vec3f(0.098, 0.113, 0.030), tone * tone * smoothstep(0.35, 0.9, much));
    colour = mix(colour, vec3f(0.088, 0.066, 0.026), 0.55 * smoothstep(0.60, 0.74, broad.y) * (1.0 - tone)) * (1.0 + 0.55 * fine.y * (clots.y - 0.5) + 0.5 * fine.z * (clots.z - 0.5));
    let grain = 1.0 - smoothstep(0.0016, 0.0042, span);
    if (!fromOrbit) { if (grain > 0.0 && film > 0.01) {
      let q = at * 440.0; let first = floor(q - 0.5); var hit = 0.0; var own = 0.5; var rim = 0.0; let px = span / 0.00545;
      for (var i = 0u; i < 4u; i++) {
        let c = first + vec2f(f32(i & 1u), f32(i >> 1u)); let h = terrainHash(vec3f(c - 450560.0 * floor(c / 450560.0), 13.7)); if (h > film) { continue; }
        let r = fract(vec3f(h * 97.3, h * 389.1, h * 1613.7)); var d = q - c - 0.5 - 0.5 * (r.xy - 0.5); d += 0.35 * vec2f(d.y, d.x) * (r.z - 0.5); let away = length(d); let in = 1.0 - smoothstep(0.60 - px, 0.60 + px, away); if (in > hit) { hit = in; own = r.z; rim = away; }
      }
      film = mix(film, hit, grain); colour *= mix(1.0, (0.62 + 0.75 * own) * mix(1.12, 0.72, smoothstep(0.25, 0.62, rim)), grain);
    } }
    out.cover = film; out.colour = colour; out.rough = 0.62; out.near = film;
  }
  if (grow > 0.02) {
    let close = 1.0 - smoothstep(0.02, 0.09, span); let far = 1.0 - close;
    if (!fromOrbit) { if (close > 0.0) { var l = out; lilies(at, 11.0, 0.55 * grow, 23.0, span, &l); lilies(at, 6.0, 0.80 * grow, 41.0, span, &l); out = Afloat(mix(out.cover, l.cover, close), mix(out.colour, l.colour, select(close, 1.0, out.cover < 0.01)), l.lean * close, mix(out.rough, l.rough, close), l.near); } }
    if (far > 0.0) {
      // (from further off they are clumps, and then a dimness of the water)
      let lot = levelField(vec2f(0.71 * at.x - 0.71 * at.y, 0.71 * at.x + 0.71 * at.y) * 3.4, 17.0).z; let p = 0.72 * grow * (0.45 + 1.1 * small); let share = far * mix(p, smoothstep(-0.10, 0.10, p + 0.08 - lot), 1.0 - smoothstep(0.12, 0.40, span));
      out.colour = mix(out.colour, mix(vec3f(0.038, 0.059, 0.022), vec3f(0.062, 0.081, 0.030), lot), share / max(share + out.cover * (1.0 - share), 1e-3)); out.cover += (1.0 - out.cover) * share;
    }
  }
  return out;
}
var<private> gMarsh: f32 = 0.0;
var<private> gAfloat: f32 = 0.0;   // share of the pixel that lies on the water of a marsh
// The mud of a marsh is trodden and full of holes, and by the water those stand full.
// at: in tiles of the chart. xy: how it leans, along the chart; z: metres over its mean
fn trodden(at: vec2f) -> vec3f {
  let a = levelField(vec2f(0.80 * at.x - 0.60 * at.y, 0.60 * at.x + 0.80 * at.y) * 2.6, 31.0); let b = levelField(vec2f(0.53 * at.x + 0.85 * at.y, 0.53 * at.y - 0.85 * at.x) * 8.3, 33.0); let c = levelField(at * 23.0, 35.0);
  // (a hole has a steeper side than a hump)
  let hole = smoothstep(0.46, 0.33, b.z);
  return vec3f((0.24 * 2.6 * vec2f(0.80 * a.x + 0.60 * a.y, 0.80 * a.y - 0.60 * a.x) + (0.09 + 0.20 * hole * (1.0 - hole) * 4.0) * 8.3 * vec2f(0.53 * b.x - 0.85 * b.y, 0.85 * b.x + 0.53 * b.y) + 0.022 * 23.0 * c.xy) / 2.4,
    0.24 * (a.z - 0.5) + 0.09 * (b.z - 0.5) - 0.055 * hole + 0.022 * (c.z - 0.5));
}
struct Stream { a: vec3f, b: vec3f, run: vec2f, way: vec3f, reach: f32, riffle: f32, grain: f32, mean: f32, near: f32, fine: f32, coarse: f32, net: f32, seam: f32 }
var<private> gRun: Stream;
// px, py: the way from this pixel to the next ones.
fn streamSurface(ground: GroundSample, plot: vec3f, span: f32, px: vec3f, py: vec3f) {
  let up = normalize(vLocalPos); let place = terrainDetailPosition(); let time = U.uGroundPage.z; let sure = length(ground.way); let way = ground.way / max(sure, 1e-3); let fall = ground.fall;
  let run = (way * U.uScanFrame).xy * (min(0.4 + 7.0 * sqrt(fall), 2.6) * smoothstep(0.1, 0.4, sure));
  // Far out one looks along the water, and sees of its ripples how wide they are
  // and hardly how deep: streaks, which the eye still parts where the size of a
  // whole pixel (mean) would have them all a blur. So go by how wide it is.
  let off = length(place - up * dot(place, up)); let low = max(2.4 * abs(dot(place, up)), 1.0);
  let slant = max(abs(dot(place, up)) / max(length(place), 1e-3), 0.01); let mean = sqrt(length(cross(px, py)));
  let grain = mean * sqrt(slant) * min(1.0 / slant, 2.4); let near = 1.0 - smoothstep(0.03, 0.13, span);
  let fine = 1.0 - smoothstep(0.05, 0.22, grain); let coarse = 1.0 - smoothstep(0.12, 0.50, grain);
  let a = streamRipple(plot.xy, run * 1.4, 2.0, vec2f(0.868, 0.497), time * 0.30); let b = streamRipple(plot.xy, run * 0.5, 6.3, vec2f(0.427, 0.904), time * 0.84 + 0.27);
  let reach = chartField(vec3f(plot.xy * ${133 / 1024}, 4.4), 133.0) * 0.6 + chartField(vec3f(plot.xy * ${420 / 1024}, 2.2), 420.0) * 0.4;
  // (and where no wind comes down to it the water lies slick)
  let stirred = 0.45 + 1.1 * smoothstep(0.30, 0.72, 0.6 * chartField(vec3f(plot.xy * ${38 / 1024}, 9.1), 38.0) + 0.4 * reach);
  let riffle = max(smoothstep(0.003, 0.045, fall * (0.4 + 1.2 * reach)), 0.8 * ground.white);
  let open = smoothstep(8.0, 90.0, -ground.river); // (over wide water the wind has its way)
  // (nor does it get at the water of a marsh)
  let sheltered = 1.0 - 0.72 * ground.marsh * (1.0 - smoothstep(0.0, 6.0, -ground.river)); let swell = ((0.28 + 0.30 * open) * stirred + 1.25 * riffle) * sheltered; var ripple = (a.xy * (0.044 + 0.040 * smoothstep(12.0, 40.0, off) * (1.0 - smoothstep(250.0, 500.0, low))) * (1.0 - 0.45 * smoothstep(300.0, 700.0, low)) * coarse + b.xy * 0.056 * fine) * swell; var sway = ripple;
  let breeze = ((0.044 + 0.028 * open) * stirred + 0.080 * riffle) * sheltered; let whole = ((0.021 + 0.014 * open) * stirred + 0.13 * riffle) * sheltered * (1.0 - 0.45 * coarse - 0.3 * fine);
  var left = 1.0; var net = 1.0; let close = 1.0 - smoothstep(50.0, 140.0, off);
  if (!fromOrbit) { if (close > 0.0) {
    // (no crest is long: what lies under them shifts them this way and that)
    let wind = windRipples(plot.xy * ${(1 / SCAN_SCALES[0]).toFixed(4)} + a.xy * 0.11 + b.xy * 0.035, (px * U.uScanFrame).xy, (py * U.uScanFrame).xy, time, max(-ground.rel, 0.0));
    let gust = breeze * close * (0.45 + 1.1 * b.z); ripple += wind.xy * gust; sway += gSwell * gust; left = mix(1.0, wind.z, close);
    net = 1.0 / (1.0 + clamp(wind.w * gust, -0.70, 2.0));
  } }
  // Threads of the stream slip past one another. From above it is drawn out into
  // long lines, slick and ruffled by turns, and never the same amount of mud in
  // one as in the next. No pattern can be stretched along a way that turns: they
  // lie along the nearest two of 48 ways, and leave off where the chart begins again.
  var seam = 0.5; let brim = min(plot.xy, 1024.0 - plot.xy);
  let drawn = smoothstep(0.1, 0.4, sure) * smoothstep(1.0, 7.0, -ground.river) * (1.0 - smoothstep(0.9, 2.6, mean)) * smoothstep(4e-7, 3e-6, fall) * smoothstep(2.0, 16.0, min(brim.x, brim.y));
  if (!fromOrbit) { if (drawn > 0.0) {
    let flow = (way * U.uScanFrame).xy; let turn = atan2(flow.y, flow.x) * ${(24 / Math.PI).toFixed(6)}; let t = smoothstep(0.2, 0.8, fract(turn)); let thin = 0.42 * (1.0 - smoothstep(0.3, 0.9, mean)); var s = 0.0;
    for (var i = 0; i < 2; i++) {
      let n = floor(turn) + f32(i); let d = vec2f(cos(n * ${(Math.PI / 24).toFixed(7)}), sin(n * ${(Math.PI / 24).toFixed(7)})); let salt = n - 48.0 * floor(n / 48.0) + 0.5;
      let at = vec2f(dot(plot.xy, d) - 0.22 * time, dot(plot.xy, vec2f(-d.y, d.x)));
      s += select(1.0 - t, t, i == 1) * ((1.0 - thin) * drawnLines(at * vec2f(0.071, 0.53), salt) + thin * drawnLines(at * vec2f(0.163, 1.43), salt + 61.0));
    }
    seam = mix(0.5, saturate(0.5 + 1.45 * s / length(vec2f(t, 1.0 - t))), drawn);
  } }
  gRipple = U.uScanFrame * vec3f(ripple, 0.0); gRipple -= up * dot(gRipple, up); gSway = U.uScanFrame * vec3f(sway, 0.0); gSway -= up * dot(gSway, up); gChop = min(whole, sqrt(breeze * breeze * left + 1e-5)) * mix(0.70, 1.30, seam);
  gRun = Stream(a, b, run, way, reach, riffle, grain, mean, near, fine, coarse, net, seam);
  // Who wades or swims in it
  if (!fromOrbit) { if (U.uStirOn.x + U.uStirOn.y > 0.0 && off < 500.0) {
    let s = stirAt(place, px, py); let lean = U.uStirE.xyz * s.lean.x + U.uStirN.xyz * s.lean.y; let level = lean - up * dot(lean, up);
    gRipple -= level; gSway -= level; gStirFroth = freshFroth(s.at - U.uStirRun.xy + s.lean * 0.05, s.white, mean, ${RIPPLE_WRAP}); gStirRise = s.rise;
  } }
  // The sight is bent as it goes under, and a little more by every ripple that is
  // not too short: the bed is seen further off than the place it goes under at.
  let eye = -normalize(place); let rise = max(dot(eye, up), 0.02); let level_ = up * dot(eye, up) - eye; let steep = sqrt(1.0 - 0.5625 * (1.0 - rise * rise));
  let bent = 0.75 * level_ + (steep - 0.75 * rise) * gSway; let bend = bent / steep; gDepth = max(-ground.rel, 0.0);
  if (!fromOrbit) { if (span < 0.6 && gDepth > 0.02) {
    gDepth = 0.5 * (gDepth + streamDepth(place + bend * gDepth, px, py)); gDepth = streamDepth(place + bend * gDepth, px, py);
  } }
  gSink = bend * gDepth;
}
// What water mirrors goes on record as the sky alone and how much of it the woods
// and hills have left (unpackMirror in reflection-wgsl.js).
var<private> gSkyOver: vec3f; var<private> gSkyLeft: f32 = 1.0;
${MIRROR_RECORD_WGSL}
// What a river mirrors: the woods and the hills across it, and the sky over
// them. dome: the mean of the whole sky with its clouds. n: the lie of the
// water, as the eye sees it.
// The slopes of running water are spread as a bell is: it has none of the wide
// sheen about its glitter that a rough solid has. Told of each sun by itself, or
// the glitter of one puts out that of the other.
var<private> gBeside: vec3f;   // of a second sun, what has been told of in the light of the first: it glitters by itself
fn glintShare(light: IncidentLight, normal: vec3f, toEye: vec3f, roughness: f32) -> f32 {
  let rise = max(dot(normal, normalize(light.direction + toEye)), 0.05); let x = (1.0 / (rise * rise) - 1.0) / max(pow4(roughness), 1e-6);
  let bell = exp(-x) * (1.0 + x) * (1.0 + x); let own = gStream * (1.0 - gFoam);
  return mix(mix(1.0, bell, own), select(1.0 - own, own * bell, gStream > 0.5), gParted);
}
// (on still water the sun is an image of itself, too bright for any picture: past a few times white it only spreads in the lens)
fn glintHeld(glint: vec3f, light: IncidentLight) -> vec3f {
  let most = 3.0 * max(light.color.r, max(light.color.g, light.color.b)); let now = max(glint.r, max(glint.g, glint.b)); return glint * (most / max(most + now, 1e-6));
}
// Close to the ground the directional sun arrives attenuated. Keep
// eclipse visibility for the sky, but avoid the second optical-depth
// and ridge lookup unless another source can consume it.
fn landNeedsTransmission() -> bool {
  if (U.uOwnSun > 0.5 || U.air_uSunShadowPreTransmitted <= 0.5) { return true; }
  for (var i = 0u; i < lights.numPointLights; i++) {
    let point = lights.pointLights[i];
    if (point.withSun != 1.0 && any(point.color != vec3f(0.0))) { return true; }
  }
  return false;
}

fn lightOnLand(light: IncidentLight, position: vec3f, normal: vec3f, toEye: vec3f, coat: vec3f, material: PhysicalMaterial, lit: ptr<function, ReflectedLight>) {
  let before = (*lit).directSpecular;
  if (any(light.color != vec3f(0.0))) { RE_Direct(light, position, normal, toEye, coat, material, lit); }
  if (gStream <= 0.003) { return; }
  (*lit).directSpecular = before + glintHeld(((*lit).directSpecular - before) * glintShare(light, normal, toEye, material.roughness), light);
  if (all(gBeside <= vec3f(0.0))) { return; }
  var alone = light; alone.color = gBeside; gBeside = vec3f(0.0); var glint: ReflectedLight; RE_Direct(alone, position, normal, toEye, coat, material, &glint);
  (*lit).directSpecular += glintHeld(glint.directSpecular * glintShare(alone, normal, toEye, material.roughness), alone);
}
fn streamMirror(n: vec3f, dome: vec3f) -> vec3f {
  let up = normalize(vLocalPos); let here = terrainDetailPosition(); let q = reflect(normalize(here), U.uTerrainViewToLocal * n);
  // (a ripple that would send the sight down into the water has another before it, which sends it up: as in reflection-wgsl.js)
  let rise = max(abs(dot(q, up)), 0.015);
  let level = normalize(q - up * dot(q, up)); let ray = normalize(level * sqrt(max(1.0 - rise * rise, 1e-4)) + up * rise); let climb = rise / sqrt(max(1.0 - rise * rise, 1e-4));
  var sky = clearSky(max(length(vLocalPos) - U.air_uGroundR, 0.0), up, ray, 1.0); sky = mix(sky, dome, 0.35);
  // (under a sky shut by cloud there is no blue to mirror, whatever way one looks)
  let clear = sky; sky = mix(sky, lights.deckLight.rgb * (0.271 * mix(0.80, 1.20, rise)), smoothstep(0.55, 0.95, lights.deckLight.a / 0.85));
  // @springs veil
  gSkyOver = sky;
  // Crowns, uneven along the top, on ground that climbs away from the river.
  // Ripples too fine to be drawn send the sight a little higher and lower.
  var open = 1.0; var reach = 4.0; var under = 0.0; let uneven = 7.0 * (terrainField(level * 11.0 + 31.0) - 0.5) + 5.0 * (terrainField(level * 27.0 + 7.0) - 0.5);
  // (a stand ends in the bulge of its crowns, not straight up and down)
  let aside = level + cross(up, level) * (0.7 * (terrainField(vec3f(level.xy * 5.0, climb * 7.0)) - 0.5) + 0.3 * (terrainField(vec3f(climb * 19.0, level.yz * 13.0)) - 0.5));
  // (and the higher up the sight goes into the crowns, the more sky there is between them)
  let holes = smoothstep(0.12, 0.7, climb) * (0.26 + 0.36 * smoothstep(0.34, 0.66, 0.4 * terrainField(ray * 23.0 + 3.0) + 0.6 * terrainField(ray * 67.0 + 17.0)));
  // (as far as the other shore of a lake: 530 m. A sight that climbs is over the crowns long before)
  for (var i = 0; i < 11; i++) {
    let top = 15.0 + 0.07 * min(reach, 122.0) + uneven; let soft = 3.0 + reach * (1.6 * gChop + 0.02); let at = reach * climb; if (at > top + soft) { break; }
    let shut = open * woodStandAt(here + aside * reach, 0.0) * (1.0 - smoothstep(top - soft, top + soft, at)) * (1.0 - holes); open -= shut; under += shut * smoothstep(-2.0, 11.0, at); reach *= 1.63;
  }
  // (one that is no more than a few steps across mirrors its own banks)
  open *= max(smoothstep(0.35, 1.2, climb * max(pow(gDepth * 3.45, 1.43), 0.35) * 1.1), gMarsh);
  gSkyLeft = open; if (lights.numDirectionalLights == 0u) { return mix(U.uCanopyC * dome * 0.5, sky, open); }
  let sun = lights.directionalLights[0]; let toSun = U.uTerrainViewToLocal * sun.direction; let lit = sun.color * (0.10 + 0.24 * saturate(0.5 - 0.5 * dot(level, toSun))) * smoothstep(-0.02, 0.12, dot(up, toSun)) * 0.3183;
  var hills = 1.0;
  if (climb < 0.7) { hills = surfaceMacroTerrainShadow(vLocalPos, ray); }
  gSkyLeft = open * hills;
  // Toward a low sun leaves are bright with what comes through them, and the air in
  // front of them is as well: on the screen that is added later, and to the water never.
  let toward = saturate(dot(ray, toSun)); var through = vec3f(0.0); var air = vec3f(0.0);
  if (toward > 0.3) {
    let sunny = sun.color * (0.3183 * smoothstep(-0.02, 0.08, dot(up, toSun)) * surfaceMacroTerrainShadow(vLocalPos, toSun));
    through = sunny * vec3f(0.95, 0.72, 0.26) * pow(toward, 4.0);
    air = sunny * (0.055 * pow(toward, 14.0) * (1.0 - open));
  }
  // (in under the crowns at its edge a wood is dark)
  return air + U.uCanopyC * (lit + through + dome * 0.5) * (0.22 * (1.0 - open) + 0.78 * under) + mix(mix(mix(U.uCanopyC, U.uMeadowC, 0.35) * (lit + dome * 0.5), sky, 0.3), sky, hills) * open;
}
// The joints and broken faces of bare rock, from scans laid over it at three
// sizes: from any distance one of them is right for the pixel. Each lies flat
// against the wall it is on, in a chart that belongs to its patch of the
// planet, not to the eye, so nothing shifts as one flies past.
struct Crag { tilt: vec3f, open: f32 }
fn cragLaid(layer: i32, uv: vec2f, dx: vec2f, dy: vec2f, drift: f32) -> vec3f {
  // two places of the scan cross-faded along a slow field: no two crags alike
  let at = floor(drift); let turn = smoothstep(0.36, 0.64, drift - at); var s = vec4f(0.0);
  if (turn < 1.0) { s += textureSampleGrad(uNearDetail, uNearDetailSampler, uv + fract(at * vec2f(0.6180, 0.7549)), layer, dx, dy) * (1.0 - turn); }
  if (turn > 0.0) { s += textureSampleGrad(uNearDetail, uNearDetailSampler, uv + fract((at + 1.0) * vec2f(0.6180, 0.7549)), layer, dx, dy) * turn; }
  let t = s.xy * 2.0 - 1.0; return vec3f(t.x, -t.y, 0.0) / sqrt(max(1.0 - dot(t, t), 0.12)) + vec3f(0.0, 0.0, s.a);
}
// How one place of a scan gives way to the next. The blocks of the least size
// stay whole for some metres, and what is marched must be told to a hair.
fn cragDrift(i: i32, k: f32) -> f32 {
  if (i == 0) { return plotField(gPlot, 80.0, 3.7) * 3.5; }
  return terrainField(vLocalPos * (0.55 * k) + f32(i) * 3.7) * 9.0;
}
fn cragChart() -> mat3x3f {
  let p = normalize(vLocalPos); let a = abs(p); var up: vec3f; var side: vec3f;
  let major = max(a.x, max(a.y, a.z)); let cell = round(p / major * 48.0) / 48.0;
  if (a.x >= a.y && a.x >= a.z) { up = vec3f(sign(p.x), cell.yz); side = vec3f(0.0, 1.0, 0.0); }
  else if (a.y >= a.z) { up = vec3f(cell.x, sign(p.y), cell.z); side = vec3f(0.0, 0.0, 1.0); }
  else { up = vec3f(cell.xy, sign(p.z)); side = vec3f(1.0, 0.0, 0.0); }
  up = normalize(up); let east = normalize(cross(side, up)); return mat3x3f(east, cross(up, east), up);
}
fn cragFacing(n: vec3f, chart: mat3x3f) -> vec3f {
  var w = abs(n * chart); w = w * w * w * w * vec3f(1.0, 1.0, 0.5); w /= w.x + w.y + w.z; w = max(w - 0.14, vec3f(0.0)); return w / (w.x + w.y + w.z);
}
// Where along the wall the eye meets the block that stands before this place.
fn cragSink(n: vec3f, here: vec3f, dx: vec3f, dy: vec3f) -> vec3f {
  let away = length(here); let eye = -here / away; let lean = dot(n, eye); let k = 1.0 / 17.0;
  var depth = 0.42 * (1.0 - smoothstep(50.0, 140.0, away)) * smoothstep(0.03, 0.40, lean);
  if (depth < 0.02) { return vec3f(0.0); }
  let chart = cragChart(); let w = cragFacing(n, chart); let drift = cragDrift(0, k); let turn = drift - floor(drift);
  depth *= smoothstep(0.55, 0.95, max(w.x, max(w.y, w.z))) * smoothstep(0.14, 0.42, abs(turn - 0.5));
  if (depth < 0.02) { return vec3f(0.0); }
  let way = (n * lean - eye) / max(lean, 0.24); let q = ((here + U.uEyeNear) * chart) * k + fract((U.uEyeFar * chart) * k);
  let step_ = (way * chart) * (k * depth); let cx = (dx * chart) * k; let cy = (dy * chart) * k;
  var uv = q.xy; var go = step_.xy; var ux = cx.xy; var uy = cy.xy;
  if (w.x >= w.y && w.x >= w.z) { uv = q.yz; go = step_.yz; ux = cx.yz; uy = cy.yz; } else if (w.y >= w.z) { uv = q.xz; go = step_.xz; ux = cx.xz; uy = cy.xz; }
  uv += fract((floor(drift) + step(0.5, turn)) * vec2f(0.6180, 0.7549));
  let steps = floor(mix(14.0, 7.0, smoothstep(0.2, 0.7, lean))); var before = 0.0; var gap = 1.0; var t = 1.0;
  for (var i = 1; f32(i) <= steps; i++) {
    t = f32(i) / steps; let clear = 1.0 - t - textureSampleLevel(uNearColor, uNearColorSampler, uv + go * t, NEAR_CRAG, 4.0).a;
    if (clear <= 0.0) { t = mix(before, t, gap / max(gap - clear, 1e-4)); break; }
    before = t; gap = clear;
  }
  return way * (depth * t);
}
fn cragAt(n: vec3f, here: vec3f, dx: vec3f, dy: vec3f, metres: f32) -> Crag {
  let chart = cragChart(); let east = chart[0]; let north = chart[1]; let up = chart[2];
  let near = (here + U.uEyeNear) * chart; let far = U.uEyeFar * chart; let cx = dx * chart; let cy = dy * chart;
  let w = cragFacing(n, chart);
  var out = Crag(vec3f(0.0), 1.0); let sizes = vec3f(17.0, 112.0, 690.0);
  for (var i = 0; i < 3; i++) {
    let size = sizes[i]; let seen = 1.0 - smoothstep(0.035, 0.10, metres / size);
    if (seen <= 0.0) { continue; }
    let layer = NEAR_CRAG; let k = 1.0 / size; let q = near * k + fract(far * k); let qx = cx * k; let qy = cy * k;
    let drift = cragDrift(i, k); var tilt = vec3f(0.0); var open = 0.0;
    if (w.x > 0.0) { let s = cragLaid(layer, q.yz, qx.yz, qy.yz, drift); tilt += (north * s.x + up * s.y) * w.x; open += s.z * w.x; }
    if (w.y > 0.0) { let s = cragLaid(layer, q.xz, qx.xz, qy.xz, drift); tilt += (east * s.x + up * s.y) * w.y; open += s.z * w.y; }
    if (w.z > 0.0) { let s = cragLaid(layer, q.xy, qx.xy, qy.xy, drift); tilt += (east * s.x + north * s.y) * w.z; open += s.z * w.z; }
    out.tilt += tilt * seen; out.open *= mix(1.0, open, seen);
  }
  out.tilt *= min(1.0, 1.3 / max(length(out.tilt), 1e-3));
  return out;
}
//#old
//#end
override distantLand: bool = false;
// Where every pixel spans ORBIT.metres of ground or more, all of it ORBIT.away or further off. What
// has faded out long before is left out of that form of the program: the browser takes a quarter of
// the time over it, and it is the one that a game opens on (wgsl-mesh.js).
override fromOrbit: bool = false;
@diagnostic(off, derivative_uniformity)
@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  let shadowCoord = groundShadow(in);
  vViewPosition = in.vViewPosition;
  vLocalPos = in.vLocalPos;
  let vSurfaceHeight = in.vSurfaceHeight;
//#land
  // Close to, the mesh is finer than any page; past that the pages carry what
  // it leaves out, to the pixel.
  let groundSpot = groundFrom(terrainDetailPosition(), U.uTerrainViewToLocal * dpdx(vViewPosition), U.uTerrainViewToLocal * dpdy(vViewPosition)); var ground = groundAt(groundSpot, normalize(vLocalPos));
  let groundK = ground.weight * smoothstep(240.0, 700.0, length(vViewPosition));
  let vLocalNrm = normalize(mix(normalize(in.vLocalNrm), normalize(normalize(vLocalPos) - ground.slope), groundK));
  let vMat = in.vMat;
  let vExtra = vec4f(in.vExtra.xyz, mix(in.vExtra.w, ground.trees, groundK));
  var cover: LandCover;
  // Where the triangles of a wall that a fall comes down reach out over its pool, they are the wall and no water
  let plumb = normalize(vLocalPos); var facing_ = U.uTerrainViewToLocal * cross(dpdx(vViewPosition), dpdy(vViewPosition)); facing_ *= select(-1.0, 1.0, dot(facing_, plumb) > 0.0) / max(length(facing_), 1e-12);
  var wallFoot = ground.weight * smoothstep(0.30, 0.55, ground.white) * smoothstep(0.18, 0.34, 1.0 - dot(facing_, plumb));
  // Nor are those that stand over the pool and lean less: no water lies higher than the pool it is in. As water
  // they gave back the white of the fall, like drifts of snow along its foot
  var raised = 0.0;
  if (U.uPlungeBy.x > 0.0 && ground.river < 3.0) {
    let over = vSurfaceHeight - U.uPlunge.w;
    raised = ground.weight * smoothstep(0.2, 0.7, over) * (1.0 - smoothstep(0.7, 0.88, over / U.uPlungeBy.y)) * (1.0 - smoothstep(0.7, 1.0, distance(plumb, U.uPlunge.xyz) * U.uPlanetR / U.uPlungeBy.x)) * (1.0 - smoothstep(0.5, 3.0, ground.river));
    wallFoot = max(wallFoot, raised);
  }
  if (wallFoot > 0.0) { ground.river = mix(ground.river, max(ground.river, 26.0), wallFoot); }
  let wallDry = 1.0 - smoothstep(0.05, 0.40, wallFoot);
  // (that wall is bare rock. The bank of a torrent is not, and told by its triangles its turf ended in teeth)
  wallFoot = max(wallFoot * smoothstep(0.10, 0.35, ground.rock), raised); ground.rock = max(ground.rock, raised);
  gFell = max(wallFoot, ground.weight * smoothstep(0.90, 0.99, ground.white) * smoothstep(0.20, 0.24, ground.fall) * smoothstep(0.90, 1.0, ground.rock) * smoothstep(0.45, 0.60, 1.0 - dot(vLocalNrm, plumb)));   // (on such a wall the pages have all of these at their most)
//#old
  let vLocalNrm = in.vLocalNrm;
  let vMat = in.vMat;
  let vExtra = in.vExtra;
//#end
  let vFogDepth = in.vViewPosition.z; gHeaped = vec2f(max(in.vFoot.z - 0.001, 0.0), in.vFoot.y - 5.0);
  // (a stone beside it: over a hand's breadth or two, and in the crack along its foot)
  var beside = select(vec2f(0.0), exp(-max(in.vFoot.x, 0.0) * vec2f(1.0, 6.0)) * (1.0 - 0.85 * max(-in.vFoot.y - 1.0, 0.0)), in.vFoot.z > 0.0);   // (none where snow is packed against it)
  var diffuseColor = vec4f(U.diffuse, U.opacity);
  var blockedSky = 0.0;
  var bedCover = vec3f(0.0);
  var basinBounce = vec3f(0.0);
  gRidgeDirection = U.uCanopySun;
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  var totalEmissiveRadiance = U.emissive;
  if (U.uSurfaceDepthOnly > 0.5) { return vec4f(0.0); }
  if (lights.cascadeCount > 0u && lights.cascadeDebug > 0u) {
    return vec4f(cascadeDebugColor(shadowCoord), 1.0);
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
  // The same place counted in tiles of the near scans from a corner of their
  // chart. That is exact to a hair, where the way to the planet's centre is not
  // to a hand: for every pattern finer than a few paces.
  var plot = scanChart * U.uScanPhase[0].w + U.uScanPhase[0].xyz + U.uScanTile[0].xyz;
  plot -= 1024.0 * floor(plot / 1024.0); gPlot = plot;
  let placeDx = dpdx(terrainDetailPosition());
  let placeDy = dpdy(terrainDetailPosition());
//#land
  if (!fromOrbit) { if (ground.marsh > 0.02 && ground.rel > -0.6 && ground.rel < 0.9) {
    let near_ = ground.marsh * (1.0 - smoothstep(0.02, 0.07, sqrt(length(placeDx) * length(placeDy)))) * smoothstep(-0.6, -0.25, ground.rel) * (1.0 - smoothstep(0.45, 0.9, ground.rel));
    if (near_ > 0.0) { let mud = trodden(plot.xy); ground.rel += near_ * mud.z; gMudTilt = -near_ * smoothstep(-0.02, 0.03, ground.rel) * (U.uScanFrame * vec3f(mud.xy, 0.0)); }
  } }
//#old
//#end
  let scanDx = dpdx(scanChart);
  let scanDy = dpdy(scanChart);
  // Height is relative to the planet datum, not the current scan tile.
  // Compute its footprint before entering the material branches.
  let heightDx = dpdx(vSurfaceHeight);
  let heightDy = dpdy(vSurfaceHeight);
  var reliefDrift = vec3f(0.0);
  let driftK = 1.0 - smoothstep(9500.0, 24000.0, length(vViewPosition));
  if (!fromOrbit) { if (driftK > 0.0) {
    reliefDrift = terrainReliefDrift(terrainDetailPosition()) * driftK;
  } }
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
//#land
    // (further than that from the sea it only tells land from water)
    if (abs(ground.height) < 58.0 || ground.height * (hgt - U.uT0) < 0.0) { hgt = mix(hgt, U.uT0 + ground.height, groundK); }
    // (Under a steep shore the rock goes on down. As the floor of the sea it would be sand
    // to the very waterline, and every wave that draws back would bare a rim of it.)
    let sunk = U.uT0 - hgt;
    if (U.uHasSea > 0.5 && sunk >= 0.0 && sunk < 5.0) {
      let stands = max(1.0 - slope, 0.05);
      if (sqrt(max(1.0 - stands * stands, 0.0)) / stands > 0.24 + 0.05 * sunk + 0.16 * terrainField(vLocalPos * 0.31)) { hgt = U.uT0 + 0.02; }
    }
//#old
    let coastFar = smoothstep(260000.0, 900000.0, viewDist) * U.uHasSea;
    let shoreBand = 1.0 - smoothstep(0.0, U.uTSpan * 0.03, abs(hgt - U.uT0));
    if (coastFar > 0.001 && shoreBand > 0.0) {
      let cq = vLocalPos / U.uPlanetR;
      let cn = (terrainField(cq * 97.0 + 1.3) - 0.5)
        + (terrainField(cq.yzx * 223.0 + 4.1) - 0.5) * 0.62
        + (terrainField(cq.zxy * 541.0 + 8.7) - 0.5) * 0.36;
      hgt += cn * U.uTSpan * 0.011 * coastFar * shoreBand;
    }
//#end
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
    var landRain = 0.0;          // rainforest floor: wet litter and dark earth
    var landSteam = 0.0;         // how far this is rainforest country, its clearings with it: nothing here goes to straw
    var landHigh = 0.0;          // above the meadows: bare ground of the high country
    var cragK = 0.0;             // bedrock that cragAt gives its shape
    var nest = 0.0;
    if (U.uHasSea > 0.5 && hgt < U.uT0) {
//#land
      base = seaFloor(nd, normalize(vLocalNrm), U.uT0 - hgt, pixelMetres, saturate(ground.shore / ${ASHORE}.0) * step(ground.shore, 900.0) * (1.0 - smoothstep(4.0, 6.5, U.uT0 - hgt)));
//#old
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
//#end
    } else {
//#land
      // (never the face of the triangle itself: snow would end along its sides, in straight lines and points)
      let rise = normalize(vLocalNrm);
      let climb = sqrt(max(0.0, 1.0 - dot(rise, nd) * dot(rise, nd))) / max(dot(rise, nd), 0.05);
      let craggy = max(smoothstep(0.12, 0.40, ground.rock), smoothstep(0.36, 0.62, climb)) * U.uNearReady;
      var crag = Crag(vec3f(0.0), 1.0); let belt = beltAt(U.uBelts, nd); let lineHere = U.uSnowLine * (1.0 - 0.65 * smoothstep(0.45, 0.95, belt) - 0.33 * smoothstep(0.88, 0.99, belt)); gCragFrost = smoothstep(0.66, 0.90, (hgt - U.uT0) / lineHere); var shelf = vec3f(0.0); var hollow = 0.0;
      if (!fromOrbit) { if (craggy > 0.0) {
        let dx = -(U.uTerrainViewToLocal * dpdx(vViewPosition)); let dy = -(U.uTerrainViewToLocal * dpdy(vViewPosition));
        if (cragMade(NEAR_CRAG) && !distantLand) {
          let q = scanChart * U.uScanPhase[0].w + U.uScanPhase[0].xyz; let whole = floor(q); gCragTile = vec3i(U.uScanTile[0].xyz) + vec3i(whole);
          let a = length(scanDx); let b = length(scanDy); gCragSeen = pow(min(a, b), 0.4) * pow(max(a, b), 0.6);
          if (gCragSeen < 3.2) { gCragFace = cragMet(CragSpot(q - whole, gCragTile, scanDx * U.uScanPhase[0].w, scanDy * U.uScanPhase[0].w, normalize(mix(rise, facing_, wallFoot)) * U.uScanFrame, normalize(-scanChart), U.uCanopySun * U.uScanFrame, gCragSeen, viewDist, smoothstep(0.0, 0.04, gHeaped.x))); } gCraggy = craggy;
          gSink = U.uScanFrame * gCragFace.sink * smoothstep(0.2, 0.8, craggy);
        } else { gSink = cragSink(rise, terrainDetailPosition(), dx, dy) * smoothstep(0.2, 0.8, craggy); }
        crag = cragAt(rise, terrainDetailPosition() + gSink, dx, dy, pixelMetres);
        // How far a place lies under the rock around it: snow gives out on its bosses first and stays in its joints
        let told = 1.0 - smoothstep(0.028, 0.075, gCragSeen);   // (cragMet lets its depths go with distance: this goes with them)
        nest = craggy * (clamp(2.6 * (0.62 - crag.open), -0.40, 0.95) + select(0.0, told * clamp(4.5 * (gCragFace.deep / max(told, 0.02) - 0.13), -0.30, 0.90), gCraggy > 0.0));
        // Snow lies on ledges and in hollows of a pace and more, whatever chips there are in them, and next to nothing hangs on a wall
        // (near by its small chips count for little, or the edge of the snow sparkles)
        shelf = crag.tilt * (0.55 * craggy * mix(0.25, 1.0, smoothstep(0.02, 0.14, pixelMetres)));
        if (gCragFrost > 0.0) {
          var broad = crag; if (pixelMetres < 0.9) { let wide = 0.9 / max(pixelMetres, 1e-4); broad = cragAt(rise, terrainDetailPosition() + gSink, dx * wide, dy * wide, 0.9); }
          let wall = smoothstep(0.85, 1.45, climb); shelf = mix(shelf, broad.tilt * (craggy * mix(0.55, 0.22, wall)), gCragFrost); hollow = gCragFrost * craggy * (1.0 - wall) * 0.45 * smoothstep(0.10, 0.45, 1.0 - broad.open);
        }
      } }
      if (!fromOrbit) { gCragHeld = cragHeld(gCragFace, gCragTile) * craggy; }
      gFromFar = terrainDetailPosition() + U.uEyeNear - nd * vSurfaceHeight;
      cover = landCover(nd, normalize(mix(normalize(mix(rise, facing_, wallFoot) + shelf), nd, max(hollow, 0.6 * gCragHeld * (1.0 - smoothstep(0.25, 0.55, gCragFace.steep))))), hgt - U.uT0, ground, pixelMetres);
      gHoar = U.uLand[LAND_SNOW];
      // @springs ground
      // (and a hand's breadth away the scans of blocks are out of focus)
      cragK = craggy * cover.rock * mix(0.35, 1.0, smoothstep(1.0, 7.0, viewDist));
      base = cover.colour * mix(1.0, mix(0.74 + 0.30 * crag.open, 0.42 + 0.68 * crag.open, smoothstep(10.0, 60.0, viewDist)), cragK);
      gCrag = crag.tilt * craggy * max(cover.rock, 0.45 * cover.scree); gCraggy *= cover.rock;
      // (earth that lies over the blocks is not seen past their edges: its picture would be drawn out down their sides)
      gSink *= smoothstep(0.15, 0.75, cover.rock);
      let patchField = mix(terrainField(vLocalPos * 0.0031 + 3.7), 0.5, smoothstep(110.0, 420.0, pixelMetres));
      let standField = mix(terrainField(vLocalPos.zxy * 0.00052), 0.5, smoothstep(700.0, 2600.0, pixelMetres)) * 0.6 + patchField * 0.4;
      let t = cover.high * 0.71;   // woods turn grey toward their own upper edge
      let open = (1.0 - cover.rock) * (1.0 - cover.scree);
      landForest = smoothstep(0.26, 0.72, vExtra.w);
      // (the floor of a rainforest lies under its trees: a clearing in it is a meadow)
      landRain = vExtra.y * smoothstep(0.10, 0.42, vExtra.w); landSteam = vExtra.y;
      landWet = max(smoothstep(0.10, 0.50, ground.moist), landSteam);
      landDry = clamp(cover.dry * 0.8 + cover.heath * 0.35, 0.0, 1.0) * (1.0 - landSteam);
      landHigh = smoothstep(0.62, 0.86, cover.high);
      gMeadow = open * smoothstep(0.05, 0.5, cover.green) * (1.0 - 0.7 * cover.heath) * (1.0 - cover.strand);
      let grassy = U.uEarthLike * open * (1.0 - cover.strand) * (1.0 - cover.bar) * (1.0 - cover.snow) * (1.0 - smoothstep(0.15, 0.6, vExtra.w)) * (1.0 - landRain)
        * smoothstep(-0.70, -0.40, ground.moist) * (1.0 - smoothstep(3.0, 11.0, pixelMetres));
      if (!fromOrbit) { if (grassy > 0.01) {
        // whose country it is, as the planted cells have it (countryAt in cell-sampling.js)
        let sway = terrainField(vLocalPos * 0.013 + 3.7) - 0.5; let damp = ground.moist - 0.1 * ground.crease; let high_ = smoothstep(0.50, 0.80, cover.high);
        let c = clamp(vec3f(max(1.0 - smoothstep(-0.30, 0.24, damp + 0.4 * sway), 0.5 * smoothstep(0.16, 0.46, climb) * (1.0 - high_)) * (1.0 - landSteam),
          (1.0 - high_) * smoothstep(0.62, 0.98, damp + 0.7 * sway) * (1.0 - smoothstep(0.05, 0.20, climb)), high_), vec3f(0.0), vec3f(1.0));
        // (close by the blades themselves have the heights)
        let depth = clamp(vExtra.z, 0.0, 1.0); let tall = 0.46 * select(1.0 + 2.9 * (depth - 0.5), 0.42 + 1.16 * depth, depth < 0.5) * smoothstep(60.0, 180.0, viewDist);
        let sx = dpdx(vViewPosition); let sy = dpdy(vViewPosition); let broad = max(max(length(sx), length(sy)), 0.001); let wide_ = min(broad, length(cross(sx, sy)) / broad * 1.3 + 0.09 * broad);
        gLush = swardLush(c); gLie = swardLie(meadowCoords(terrainDetailPosition(), U.uCoverPhase, U.uMeadowTurns), rise, wide_, gLush, swardOver(-dot(terrainDetailPosition(), rise)));
        base *= mix(vec3f(1.0), swardSeen(terrainDetailPosition(), gLie.spot, gLush, rise, c, tall, -(U.uTerrainViewToLocal * dpdx(vViewPosition)), -(U.uTerrainViewToLocal * dpdy(vViewPosition))), grassy);
        // Silver grass, by the same share as the planted cells have it, where what
        // is planted thins out. Nearer, this under it would be a pale sand the
        // blades are dark against, for what they glow with is theirs and not the soil's.
        let deep = depth * (1.0 - 0.35 * c.z) * (1.0 - 0.25 * c.x); let afar = grassy * smoothstep(170.0, 480.0, viewDist) * step(0.38, deep);
        if (afar > 0.002) {
          let dx = dpdx(vViewPosition); let dy = dpdy(vViewPosition); let major = max(max(length(dx), length(dy)), 0.001); let wide = min(major, length(cross(dx, dy)) / major * 1.3 + 0.09 * major);
          let q = meadowCoords(terrainDetailPosition(), U.uCoverPhase, U.uMeadowTurns);
          gSilver = afar * plumeShare(deep + plumeRim(q, wide, deep), c);
          if (gSilver > 0.002) {
            let a = normalize(cross(vec3f(0.31, 0.91, 0.27), rise));
            let seen = plumeSeen(q, plumeBank(q), -normalize(terrainDetailPosition()), U.uCanopySun, rise, a, cross(rise, a), base, wide, meadowWave(q, U.uTime) * min(1.0, 2.0 * U.uMeadowWind.z));
            base = mix(base, seen.colour, gSilver); gSilverGlow = seen.glow * gSilver; gSilverTilt = seen.tilt * gSilver;
          }
        }
      } }
      // a hillside in flower, from where its plants thin out (plant-placement.js has the rules)
      let flowers = U.uEarthLike * open * (1.0 - cover.strand) * (1.0 - cover.bar) * (1.0 - smoothstep(14.0, 60.0, pixelMetres)) * flBeyond(viewDist);
      if (!fromOrbit) { if (flowers > 0.01) {
        let seen = flowering(nd * U.uPlanetR, Env(vExtra.w, ground.moist, max(cover.snow, smoothstep(${HEM[0].toFixed(2)}, ${HEM[1].toFixed(2)}, (hgt - U.uT0) * (1.0 - 1.0 / max(cover.high, 0.001)) / U.uSnowBand)), vExtra.y, pow(clamp((hgt - U.uT0) / U.uTSpan, 0.0, 1.0), U.uTCurve), climb, 0.0, cover.bar), pixelMetres);
        let level = abs(dot(rise, normalize(U.uTerrainViewToLocal * vViewPosition)));
        base = mix(base, seen.rgb, flowers * (1.0 - exp(-seen.a * mix(2.6, 1.0, level))));
      } }
//#old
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
        landRain = vExtra.y; landSteam = vExtra.y;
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
//#end
      let scarClear = terrainScarClear(terrainDetailPosition());
      let trees = clamp(U.uTreesOut, 1.0, 1600.0);
      let canopyReach = U.uEarthLike * smoothstep(35.0, 310.0, viewDist);
      let standUV = vec2f(dot(vec4f(vLocalPos,1.0),U.uStandU),dot(vec4f(vLocalPos,1.0),U.uStandV));
      let standRadius = U.uStandRange.y*U.uStandRange.z;
      // (in by the time anything is painted over it: what is painted among the
      // last of the trees has to be the wood they stand in)
      let atlas = U.uStandRange.x * smoothstep(380.0,740.0,viewDist)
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
        // Out to most of a kilometre the trees themselves are the canopy, and
        // what shows between them is the floor of the wood in their shade.
        // Painting crowns there put discs on the ground under real trees. Past
        // that the ground under them turns to canopy, and is all canopy before
        // the trees begin to thin out over it (tree-lod.js): no ring shows
        // where they end. (sooner, while they are still being planted)
        var canopyFar = smoothstep(0.4375 * trees, trees, viewDist);
        var grove = 0.5;
        var ragged = vec3f(0.0);
        if (coarse > 0.001) {
          let swell = terrainFieldGradient(groveP);
          grove = swell.w;
          ragged = swell.xyz * 40.0;
        }
        // The share of the ground under crowns. Too far for the planting
        // chart, a wood still ends at an edge: the cover reaches this pixel
        // smeared across a coarse mesh, and cutting it against fields the
        // size of a stand gives the wood back a frayed outline instead of a
        // stain that fades into the grass.
        let spread = clamp(vExtra.w * 1.3, 0.0, 1.0);
        // From tens of kilometres the mesh knows a wood only as an oval. Bays,
        // tongues and glades a few hundred metres across make it a wood again.
        let bays = (patchField - 0.5) * 1.15 * smoothstep(0.0, 0.22, spread) * (1.0 - smoothstep(90.0, 380.0, crownPixel));
        var closed = mix(smoothstep(0.16, 0.86, spread + bays + (standField - 0.5) * 0.2),
          smoothstep(0.18, 0.78, spread + (grove - 0.5) * 0.8 + (standField - 0.5) * 0.25), coarse);
        // From orbit no edge can be seen, only how much of a pixel is wood.
        closed = mix(closed, min(1.0, 1.1 * vExtra.w), smoothstep(160.0, 700.0, crownPixel));
        var tint = 1.0;
        var rainMix = smoothstep(0.3,0.7,vExtra.y);
        // how far the mesh of the ground has been raised to the tops of its trees (vs)
        let envelope = smoothstep(U.uWoodRise.x,U.uWoodRise.y,viewDist)
          * (1.0-smoothstep(U.uWoodRise.z,U.uWoodRise.w,viewDist)) * (1.0-smoothstep(U.uSlopeLo,U.uSlopeHi,slope));
        var raised = vExtra.w * 21.0;
        // The atlas stores projected crown area and premultiplied height,
        // colour and rainforest fraction.
        if (!fromOrbit) { if (atlas > 0.001) {
          let stepSun = vec2f(dot(sunTangent,U.uStandU.xyz),dot(sunTangent,U.uStandV.xyz));
          let top = textureSampleLevel(uStand,uStandSampler,standUV,0.0);
          let neighbour = textureSampleLevel(uStand,uStandSampler,standUV + stepSun*U.uStandRange.w*1.35,0.0);
          let mean = top.gba / max(top.r,0.004);
          let rooted = (1.0-smoothstep(U.uSlopeLo,U.uSlopeHi,slope))
            * mix(1.0,smoothstep(1.5,6.0,hgt-U.uT0),U.uHasSea);
          // (the chart counts crowns over level ground: on a slope as many stand on more of it)
          let crowns = 1.0 - pow(max(1.0 - top.r, 0.004), clamp(1.0 - slope, 0.3, 1.0));
          closed = mix(closed, saturate(crowns * (1.34 + 0.19*(grove-0.5))) * rooted, atlas);
          // Where they stand apart the ground is seen between them for as long as they
          // are drawn: painted over as a roof, a thin wood on a cliff was dark blots.
          let sown = max(U.uTreesOut, 1.0);
          canopyFar = min(canopyFar, mix(1.0, smoothstep(0.48 * sown, 0.62 * sown, viewDist), atlas * (1.0 - smoothstep(0.45, 0.82, closed))));
          tint += (mean.y-0.5)*0.46*atlas;
          rainMix = mix(rainMix,mean.z,atlas);
          raised = mix(raised, top.g*64.0, atlas);
          // the ground past the lee edge lies in the shadow of the wood
          let projected = max(0.0,neighbour.g - top.g + 0.18*(neighbour.r-top.r));
          let gapShadow = min(0.62,1.42*projected)*sunlight*canopyFar*atlas*(1.0-closed)*(1.0-0.8*smoothstep(1.5,7.0,crownPixel));
          base *= vec3f(1.0) - vec3f(0.72,0.62,0.46)*gapShadow;
        } }
        let eye = -normalize(terrainDetailPosition());
        // which of the planet's woods this is: a stand is one or another
        let rainy = rainMix > 0.25 + 0.5 * patchField;
        let wood = select(select(0, 1, smoothstep(0.20, 0.44, t) > 0.2 + 0.6 * standField), 2, rainy);
        var roof = Roof(vec3f(1.0), closed, 1.0, 0.0, 0.0);
        if (canopyFar > 0.001) {
          let hill = normalize(vLocalNrm); let chart = roofChart(vLocalPos, ragged, hill);
          roof = roofAt(chart, placeDx, placeDy, wood, chart.up, hill, eye, U.uCanopySun,
            closed, raised * envelope * dot(chart.up, nd));
        }
        // Seen from above a wood shows the ground between its crowns; seen
        // along the ground the crowns stand in front of one another and it
        // closes. A crown is about twice as tall a target from the side as
        // from the top.
        let lookDown = abs(dot(eye, nd));
        let behind = min(1.8 * sqrt(max(1.0 - lookDown * lookDown, 0.0)) / max(lookDown, 0.04), 5.0);
        canopyPaint = mix(max(closed * 0.92, 1.0 - pow(1.0 - 0.85 * closed, 1.0 + behind)), roof.cover, canopyFar)
          * canopyReach * (1.0 - scarClear) * (1.0 - smoothstep(U.uSlopeLo,U.uSlopeHi, slope));
        // Where the trees are drawn, what shows between them is the floor of
        // the wood: old leaves and bare earth, brown, not more canopy.
        base = mix(base, mix(vec3f(0.074, 0.052, 0.033), U.uForestC, 0.18)
          * (0.84 + 0.4 * standField + 0.3 * (grove - 0.5)), canopyPaint * (1.0 - canopyFar));
        gCanopyFar = canopyPaint * canopyFar;
        // The colour of the trees that grow there, from stand to stand.
        gCanopyTone = select(U.uCanopyC, U.uCanopyRainC, rainy) * roof.colour * tint
          // (set further apart the more air is before them, which takes half of what tells one from another)
          * pow(standTone(vLocalPos, smoothstep(${STAND_HIGH[0]}, ${STAND_HIGH[1]}, t), U.uEarthLike * (1.0 - smoothstep(50.0, 260.0, pixelMetres))),
            vec3f(1.0 + 0.6 * smoothstep(5000.0, 14000.0, viewDist)))
          // from far up forests differ by the province more than by the stand
          // (the shade between the crowns is in the colour already)
          * mix(vec3f(1.0), vec3f(1.30, 1.24, 1.00) * (vec3f(1.0) + (terrainField(vLocalPos.yzx * 0.0000078 + 5.0) - 0.5) * vec3f(0.70, 0.40, 0.10)), smoothstep(50.0, 700.0, pixelMetres));
        // Past the last of the drawn trees: paler and greener where a wood
        // stands open, and down along the waters.
        var sunlit = 0.5 * (1.0 - smoothstep(0.76, 0.97, vExtra.w));
//#land
        sunlit += 0.9 * ground.weight * (1.0 - smoothstep(50.0, 260.0, ground.river + 180.0 * (patchField - 0.5))) * (1.0 - 0.8 * ground.marsh);
//#old
//#end
        gCanopyTone *= mix(vec3f(1.0), vec3f(1.36, 1.28, 1.05), saturate(sunlit) * U.uEarthLike * smoothstep(2200.0, 6500.0, viewDist));
        // A canopy is lit as the trees in it are (lightTree in farflora-wgsl.js),
        // or the last trees stand bright on dark paint; its ground is lit as
        // level ground, so this is over what falls on that.
        gCanopySun = (vec3f(roof.sun) + vec3f(1.34, 1.26, 0.42) * roof.through) / max(dot(nd, U.uCanopySun), 0.05) - 1.0;
        gCanopySky = roof.sky;
      }
      if (!fromOrbit) { if (viewDist < 1600.0 && U.uEarthLike > 0.0) {
        // (the near chart knows which crowns a landing has felled; the atlas does not)
        gRoof = woodRoofAt(terrainDetailPosition(), smoothstep(0.2, 0.62, vExtra.w)) * U.uEarthLike * (1.0 - smoothstep(U.uSlopeLo,U.uSlopeHi, slope) * smoothstep(60.0, 160.0, viewDist))
          * (1.0 - smoothstep(0.4375 * trees, trees, viewDist)) * (1.0 - 0.85 * scarClear * smoothstep(40.0, 140.0, viewDist));
      } }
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
//#land
//#old
      base = mix(base, U.uRockC, smoothstep(U.uSlopeLo, U.uSlopeHi, slope)
        * mix(0.18, 1.0, vertexFieldFade));
//#end
    }
    if (!(U.uHasSea > 0.5 && hgt < U.uT0)) {
      // ---- ground mottle from 30 m to 3 km
//#land
      let fadeB = 1.0 - smoothstep(60000.0, 160000.0, viewDist);
      let mA = terrainField(vLocalPos.zxy * 0.00041 + 5.3);
      let mB = terrainField(vLocalPos * 0.0019 + mA * 2.0);
      let mC = terrainField(vLocalPos.yzx * 0.0083 + mB * 1.5);
      let mD = terrainField(vLocalPos * 0.034 + 1.7);
      let meadow = gMeadow;
      let exposed = saturate(cover.rock + 0.6 * cover.scree);
      patchDrift = vec3f(mA - 0.5, mB - 0.5, mA - mB) * vec3f(153.0, 68.0, 57.0);
      rockLedge = cover.rock * smoothstep(0.3, 0.7, mC);
//#old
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
          vec3f(0.70, 0.84, 0.64), watercourse);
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
//#end
      // ---- aerial scans: what the country looks like from the air. Each is
      // divided by its own mean, so it brings structure and leaves the colour
      // to the planet; far away the mips reach that mean and it fades itself.
      // Wind-packed ice covers the rock scan except at exposed scarps.
      // Treating every non-temperate surface as bare stone magnified
      // individual grains to half-kilometre patches on glacier flats.
      let iceSheet = U.uIceSurface * (1.0 - smoothstep(0.035,0.18,slope));
      let lunar = U.uExtraMode == 2.0;
      let mineralScan = select(1.0 - iceSheet * 0.94, .24 + .21*vExtra.y + .32*smoothstep(.015,.16,slope), lunar);
//#land
      // (they are of turf with stones in it, and of crags: a river's bar is neither)
      let aerialK = U.uAerialReady * smoothstep(18.0, 110.0, viewDist) * mineralScan * (1.0 - 0.92 * smoothstep(0.08, 0.26, slope)) * (1.0 - cover.bar);
//#old
      let aerialK = U.uAerialReady * smoothstep(18.0, 110.0, viewDist) * mineralScan * (1.0 - 0.92 * smoothstep(0.08, 0.26, slope));
//#end
      if (!fromOrbit) { if (aerialK > 0.001 && pixelMetres < 70.0) {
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
//#land
        fine = seenFromAbove(fine, slope); wide = seenFromAbove(wide, slope);
//#old
//#end
        base *= mix(vec3f(1.0), clamp(fine, vec3f(0.4), vec3f(2.0)), 0.70 * aerialK * fineK)
          * mix(vec3f(1.0), clamp(wide, vec3f(0.4), vec3f(2.0)), 0.65 * aerialK);
        gScanSlope += relief * aerialK * fineK * 0.8;
      } }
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
//#land
        vista = seenFromAbove(vista, slope);
//#old
//#end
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
//#land
    gSand = cover.strand * (1.0 - cover.stony);
    gStrand = select(cover.strand, 1.0, shoreHeight < 0.0 && shoreHeight > -30.0);
    gShoreStony = cover.stony;
    if (!fromOrbit) { if (ground.river > 62.0) {
      let level = clamp(1.0 - slope, 0.05, 1.0); gShingleSea = vec3f(gStrand * smoothstep(0.25, 0.75, gShoreStony) * smoothstep(-6.0, -3.0, shoreHeight) * U.uNearReady, shoreHeight, shingleStrand(shoreHeight, sqrt(1.0 - level * level) / level));
    } }
    // (the last of the snow goes first where water runs past it)
    if (cover.snow > 0.004 && ground.weight > 0.0 && ground.river < 14.0) {
      cover.snow *= 1.0 - (1.0 - smoothstep(0.35, 0.75, cover.snow)) * ground.weight * (1.0 - smoothstep(3.0, 11.0, ground.river + 5.0 * (terrainField(plot * 0.21 + 13.0) - 0.5)));
    }
    // Where snow lies the water is shut: ice grows out from the banks, and it snows on that
    // as on the land. The wind keeps some of it swept, and down the middle, where it runs
    // too quick to freeze, a dark thread of water stays open.
    if (cover.snow > 0.004 && ground.weight > 0.0 && (ground.river < 1.0 || ground.marsh > 0.0)) {
      let inland = ground.river / max(pixelMetres, 0.35); let bog = smoothstep(0.0, 0.25, ground.marsh); let rough = marshRough(pixelMetres);
      let under = ground.weight * mix(1.0 - smoothstep(-0.55, 0.55, inland), 1.0 - smoothstep(-rough, rough, ground.rel), bog);
      let fine = 1.0 - smoothstep(0.8, 3.0, pixelMetres);
      // (each field is turned its own way and drawn aside by the one before: lying all alike they cut the ice into squares)
      let turn = mat3x3f(vec3f(0.0, 0.80, 0.60), vec3f(-0.80, 0.36, -0.48), vec3f(-0.60, -0.48, 0.64)); let once = turn * plot; let twice = turn * once; let thrice = turn * twice;
      let calm = terrainField(once * 0.027 + 5.0) - 0.5; let drawn = vec3f(calm, 0.6 * calm, -calm);
      let cut = terrainField(thrice * 0.09 + 11.0 + 2.2 * drawn) - 0.5; let mid = 1.0 - smoothstep(0.5, 1.8, pixelMetres);
      let sway = 0.50 * calm + 0.34 * cut + 0.20 * (terrainField(twice * 0.23 + 3.0 + 1.7 * cut) - 0.5) + 0.13 * mid * (terrainField(once * 0.61 + 19.0 + 1.4 * cut) - 0.5)
        + 0.08 * fine * (terrainField(thrice * 1.7 + 2.0 + 1.1 * cut) - 0.5) + 0.10 * smoothstep(1.5, 7.0, -ground.river) - 0.03;
      let broad = terrainField(once * 0.041 + 23.0) - 0.5; let bent = vec3f(broad, -broad, 0.7 * broad);
      let patchy = terrainField(twice * 0.19 + 31.0 + 2.6 * bent) - 0.5;
      let swept = 0.6 * broad + 0.40 * patchy + 0.17 * mid * (terrainField(once * 0.43 + 41.0 + 1.6 * patchy) - 0.5) + 0.16 * fine * (terrainField(thrice * 0.91 + 7.0 + 1.9 * patchy) - 0.5);
      let lead = smoothstep(0.0, 0.05, sway - mix(0.085, -0.03, smoothstep(0.003, 0.045, ground.fall))) * smoothstep(0.35, 1.25, -ground.river) * (1.0 - bog);
      // (what the wind leaves has a ragged edge)
      let near = 1.0 - smoothstep(0.10, 0.60, pixelMetres); var ragged = 0.0;
      if (near > 0.0) { ragged = near * (0.20 * (terrainField(twice * 1.9 + 3.0 + 1.5 * patchy) - 0.5) + 0.09 * (terrainField(once * 4.1 + 17.0) - 0.5) + 0.04 * (terrainField(thrice * 12.0 + 29.0) - 0.5)); }
      gIce = under * smoothstep(0.35, 0.85, cover.snow) * (1.0 - lead) * smoothstep(mix(0.03, 0.070, near), mix(0.15, 0.092, near), swept + ragged + 0.5 * max(lead, smoothstep(-0.10, 0.0, sway) * (1.0 - bog) * smoothstep(0.0, 1.0, -ground.river)));
      cover.snow *= 1.0 - under * lead;
    }
    // (nor does the edge of a pool climb that wall, where it is as high as the water)
    gBrink = ground.weight * smoothstep(-0.45, -0.35, hgt - U.uT0) * (1.0 - cover.snow) * wallDry;
    // (from further off than its grass is drawn, what grows on a bank still hides
    // the water behind it from whoever looks across)
    let sight = normalize(terrainDetailPosition()); let steep_ = max(abs(dot(sight, nd)), 0.12); let aside = abs(dot(sight, cross(nd, ground.way)));
    let hidden = 0.45 * smoothstep(0.12, 0.45, pixelMetres) * min(aside / steep_, 3.0);
    gStream = gBrink * (1.0 - smoothstep(-0.55, 0.55, (ground.river + hidden) / max(pixelMetres, 0.35)));
    // (the water of a marsh ends anywhere, and its ground lies so flat that only how deep it is tells where)
    if (ground.marsh > 0.0) { gMarsh = ground.marsh; let rough = marshRough(pixelMetres); gStream = mix(gStream, gBrink * (1.0 - smoothstep(-rough, rough, ground.rel)), smoothstep(0.0, 0.25, gMarsh)); }
    gBrink *= 1.0 - smoothstep(0.15, 0.50, pixelMetres); gOver = ground.rel;
    if (gStream > 0.003 || (gBrink > 0.0 && ground.rel < 0.08)) { streamSurface(ground, plot, pixelMetres, placeDx, placeDy); }
    if (!fromOrbit) { if (ground.river < 12.0 && ground.weight > 0.0 && shoreHeight > 0.0) {
      // wet as far as the stones draw the water up, and it laps
      let lap = 0.07 + 0.34 * plotField(plot, 911.0, 3.3);
      gBankWet = (1.0 - smoothstep(0.3 * lap, lap, ground.rel)) * ground.weight * (1.0 - smoothstep(4.0, 16.0, pixelMetres));
      // (between stones as they are)
      if (cover.bar > 0.0) { gBankWet = mix(gBankWet, shingleWet(shingleDamp(plot.xy, max(ground.rel, 0.0), ground.river), 0.0, 0.03 + 0.4 * pixelMetres) * ground.weight, cover.bar * U.uNearReady); }
      gBankWet *= 1.0 - smoothstep(0.3, 0.9, cover.snow);
    } }
    // the wall that stands in the spray of a fall never dries
    if (ground.white > 0.0 && ground.weight > 0.0) { gBankWet = max(gBankWet, 0.9 * ground.weight * smoothstep(0.85, 0.97, ground.white) * max(smoothstep(0.30, 0.55, slope) * (1.0 - smoothstep(6.0, 22.0, ground.river)), wallFoot) * (1.0 - smoothstep(4.0, 16.0, pixelMetres))); }
//#old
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
//#end
    diffuseColor = vec4f(base, diffuseColor.a);

    // ---- baked ray-marched sun shadows
    diffuseColor = vec4f(mix(diffuseColor.rgb * vec3f(0.78, 0.82, 0.9),
      diffuseColor.rgb, vMat.z), diffuseColor.a);

    // ---- micro grain, biome-styled (gated by resolved camera distance)
    if (!fromOrbit) { if (U.uHasSea > 0.5 && hgt >= U.uT0 && hgt - U.uT0 < 13.0 && viewDist < 16000.0) {
      let shoreDrift = triDetail(terrainDetailPosition(), w, U.uTerrainDomains[3], 1)
        + triDetail(terrainDetailPosition(), w, U.uTerrainDomains[4], 0) - 1.0;
      // Up a steep shore the waves are thrown, and it is dark as far as they reach:
      // black where weed and lichen keep it wet, and paler on to where salt dries.
      let stand = dot(normalize(vLocalNrm), normalize(vLocalPos)); let crag_ = smoothstep(0.24, 0.55, sqrt(max(1.0 - stand * stand, 0.0)));
      let wetReach = mix(2.4 + shoreDrift * 1.1, 7.0 + shoreDrift * 7.0, crag_);
      gShoreWet = (1.0 - smoothstep(0.2, wetReach, hgt - U.uT0))
        * (1.0 - smoothstep(mix(2800.0, 9000.0, crag_), mix(4500.0, 16000.0, crag_), viewDist));
//#land
      let shoreLean = dot(normalize(vLocalNrm), normalize(vLocalPos)); if (U.uExtraMode != 2.0) { gShoreWet *= 1.0 - (1.0 - crag_) * shoreDrained(hgt - U.uT0, sqrt(max(1.0 - shoreLean * shoreLean, 0.0))); }
//#old
//#end
      diffuseColor = vec4f(mix(diffuseColor.rgb,
        diffuseColor.rgb * mix(vec3f(0.56, 0.65, 0.69), vec3f(0.30, 0.31, 0.31), crag_ * smoothstep(0.35, 0.8, gShoreWet)), gShoreWet * 0.80), diffuseColor.a);
    } }
    // ---- submerged seabed optics
    if (!fromOrbit) { if (U.uHasSea > 0.5 && U.uSeaCausticK > 0.001 && hgt < U.uT0 && viewDist < 6500.0) {
      let subDepth = max(0.0, U.uT0 - hgt);
//#land
      if (gStream <= 0.003 && U.uSeaNetOn.x > 0.0) { seabedSeen(terrainDetailPosition(), placeDx, placeDy, subDepth); }
//#old
//#end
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
        // (its meshes are a stride wide: from a hundred metres up there is only the light of it)
//#land
        let causticWeb = mix(0.11, beam, (1.0 - smoothstep(0.04, 0.20, pixelMetres)) * (1.0 - gSeaNetK));
//#old
        let causticWeb = mix(0.11, beam, 1.0 - smoothstep(0.04, 0.20, pixelMetres));
//#end
        let causticSpectral = depthAtten / max(max(depthAtten.r, max(depthAtten.g, depthAtten.b)), 0.08);
        let causticTint = mix(causticSpectral, vec3f(1.0, 0.98, 0.92), exp(-subDepth * 0.22));
        diffuseColor = vec4f(diffuseColor.rgb * mix(1.0, 0.93 + causticWeb * 0.84 * U.uSeaCausticK, clamp(causticMask, 0.0, 0.94)), diffuseColor.a);
        diffuseColor = vec4f(diffuseColor.rgb + causticTint * causticWeb * causticMask * U.uSeaCausticK * 0.24, diffuseColor.a);
      }
    } }
    // Both scan bands end within this grain band. Reuse its second
    // channel and the fine grain instead of projecting six more samples.
    var patchGrain = 0.0;
    var fineGrain = 0.0;
    let grainNear = 1.0 - smoothstep(2500.0, 9500.0, viewDist);
    if (!fromOrbit) { if (grainNear > 0.001) {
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
    } }

//#land
//#old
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
      let bank = vec3f(1.0) + vec3f(0.26,0.110,-0.064)*dry - vec3f(.22,.15,.058)*damp;
      let daylight = smoothstep(-0.02,0.21,dot(nd,U.uCanopySun));
      let aspect = clamp(facing*1.42,-.22,.19)*daylight;
      let gain = bank*(1.0+aspect*(1.0-smoothstep(.04,.31,slope)));
      diffuseColor = vec4f(diffuseColor.rgb * mix(vec3f(1.0),gain,upland),diffuseColor.a);
    }

//#end
    // ---- mid-scale patchiness (~100-500 m)
    let patchNear = 1.0 - smoothstep(1800.0, 10000.0, viewDist);
    if (!fromOrbit) { if (patchNear > 0.001) {
      let pch = (triDetail(terrainDetailPosition() + patchDrift, w, U.uTerrainDomains[8], 1)
                 + triDetail(terrainDetailPosition() - patchDrift.zxy, w, U.uTerrainDomains[9], 0) - 1.0) * patchNear;
      gPatch = pch;
      diffuseColor = vec4f(diffuseColor.rgb * (1.0 + pch * (0.30 + 0.20 * vMat.z) * (0.5 + U.uMacroK)), diffuseColor.a);
      diffuseColor = vec4f(mix(diffuseColor.rgb,
        diffuseColor.rgb * vec3f(0.88, 0.97, 0.92),
        clamp(-pch * 1.8, 0.0, 0.5) * U.uMacroK), diffuseColor.a);
    } }

//#land
    gSnowW = max(cover.snow, min(-in.vFoot.y, 1.0)); var ends = 1.3 * (cover.snow - 0.5);
    // Where the snow is thinning it lies in drifts: metres deep into a hollow,
    // gone off the next rise. From afar the drifts run together into their mean.
    if (!fromOrbit) { if (U.uEarthLike > 0.5 && cover.snow > 0.01 && cover.snow < 0.99 && pixelMetres < 6.0) {
      let q = meadowCoords(terrainDetailPosition(), U.uCoverPhase, U.uMeadowTurns);
      let seen = 1.0 - smoothstep(vec4f(1.6, 0.8, 0.4, 0.12), vec4f(6.0, 3.0, 1.5, 0.45), vec4f(pixelMetres));
      let waves = snowDrifts(q);
      let lies = 1.7 * (cover.snow - 0.5) + dot(waves, seen) + nest * select(1.0, smoothstep(0.01, 0.06, cover.snow), nest > 0.0);
      let soft = 0.10 + 0.75 * (1.0 - dot(seen, vec4f(0.42, 0.30, 0.18, 0.10)));
      let lain = smoothstep(-soft, soft, lies);
      gSnowW = max(lain, min(-in.vFoot.y, 1.0)); ends = lies;
      // What thaws at the edge of a patch soaks the ground there. The patch is a hand or two thick, highest
      // in the middle, and the last of the snow is old and grey
      let last_ = seen.z * (1.0 - smoothstep(0.40, 0.80, cover.snow)); gBankWet = max(gBankWet, 0.85 * last_ * smoothstep(-0.36, -0.04, lies) * (1.0 - lain));
      if (last_ > 0.01) {   // (what its ragged edge has out beyond the drift is as old)
        gThaw.z = last_ * mix(0.70, 1.0, 1.0 - smoothstep(0.0, 0.45, lies)); let here = terrainDetailPosition(); let all_ = dot(waves, vec4f(1.0)); let clear = last_ * (1.0 - smoothstep(0.05, 0.20, pixelMetres)) * smoothstep(0.0, 0.2, lain);
        if (clear > 0.0) { gThaw = vec3f((vec2f(dot(snowDrifts(meadowCoords(here + 0.12 * U.uScanFrame[0], U.uCoverPhase, U.uMeadowTurns)), vec4f(1.0)), dot(snowDrifts(meadowCoords(here + 0.12 * U.uScanFrame[1], U.uCoverPhase, U.uMeadowTurns)), vec4f(1.0))) - all_) / 0.12 * (0.46 * clear * exp(-2.4 * max(lies + 0.1, 0.0))), gThaw.z); }
      }
    } }   // (blown in against a stone: ground-heaps.js)
    if (!fromOrbit) { if (cover.snow > 0.01 && cover.snow < 0.99 && pixelMetres < 0.9) {
      let a = length(scanDx); let b = length(scanDy); let foot = pow(max(min(a, b), 1e-5), 0.35) * pow(max(a, b), 0.65); let near_ = 1.0 - smoothstep(0.45, 0.9, pixelMetres);
      let edge = snowEdge(ends, scanChart.xy * U.uScanPhase[0].w + U.uScanPhase[0].xy, U.uScanTile[0].xy, foot); gSnowW = mix(gSnowW, max(edge.share, min(-in.vFoot.y, 1.0)), near_); gSnowRim = edge.slope * near_;
    } }
    gSnowOver = smoothstep(-0.04, 0.10, ends);
    diffuseColor = vec4f(mix(diffuseColor.rgb, U.uLand[LAND_SNOW] * mix(vec3f(1.0), SNOW_OLD, gThaw.z), gSnowW), diffuseColor.a);

//#old
    // Let sun-dried grass on the shoulders give way to damp turf along
    // shallow washes. Preserve the canopy and the shoreline palette.
    let lowland = U.uEarthLike * smoothstep(12.0, 100.0, hgt - U.uT0)
      * (1.0 - smoothstep(780.0, 1550.0, hgt - U.uT0))
      * (1.0 - smoothstep(0.04, 0.18, slope))
      * smoothstep(40.0, 360.0, viewDist);
    if (lowland > 0.001) {
      let relief = vMat.y + (bankBreakup + gPatch * 0.24) * smoothstep(0.0, 0.36, abs(vMat.y));
      let hollow = smoothstep(0.19, 0.76, -relief);
      let crest = smoothstep(0.12, 0.61, relief);
      let margin = 1.0 - smoothstep(0.03, 0.25, abs(relief + 0.27));
      let grassBank = margin * smoothstep(0.0, 0.36, -vMat.y);
      let wet = mix(vec3f(0.72, 0.83, 0.64), vec3f(0.62, 0.74, 0.54), landWet);
      let ochre = vec3f(1.63, 1.19, 0.73);
      // A narrow wet bed sits below the broader grass banks. Keep the
      // channel tied to the height field as the material mips change.
      let bed = smoothstep(0.72, 1.08, -vMat.y - 0.9 * bankBreakup);
      let tint = mix(mix(vec3f(1.0), wet, hollow), ochre, crest)
        * mix(vec3f(1.0), vec3f(0.93, 1.07, 0.83), grassBank)
        * mix(vec3f(1.0), vec3f(0.76, 0.84, 0.70), bed);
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
      sw = max(sw * (1.0 - smoothstep(0.2, 0.42, scarp) * 0.96), min(-in.vFoot.y, 1.0));
      diffuseColor = vec4f(mix(diffuseColor.rgb, U.uSnowColor, sw), diffuseColor.a);
      gSnowW = sw;
    }

//#end
    // ---- scanned ground. The palette above is what the land looks like from
    // a distance; this is what it is made of. Layers are chosen by the same
    // fields that drive the palette and meet along their height maps, so soil
    // shows between turf and stones stand proud of sand.
    let nearK = U.uNearReady * (1.0 - smoothstep(180.0, 420.0, viewDist));
    // Seen along the ground, what lies between the trunks a kilometre off is
    // still leaf litter and turf, not the green the canopy shows from above.
    let faceN = normalize(vLocalNrm);
    let grazing = 1.0 - smoothstep(0.06, 0.30, abs(dot(normalize(terrainDetailPosition()), faceN)));
//#land
    let farK = U.uNearReady * U.uEarthLike * (1.0 - smoothstep(1200.0, 4200.0, viewDist));
//#old
    let farK = U.uNearReady * U.uEarthLike * (1.0 - smoothstep(2500.0, 9000.0, viewDist));
//#end
    var contactShade = 0.0;
    var talus = 0.0;
    if (!distantLand) { if (viewDist < 480.0 && dot(U.uScrubU.xyz, U.uScrubU.xyz) > 0.0) {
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
        let p = (uv - 0.5) * 4.0 + 0.25;
        let s = vec2f(p.x, (2.0+p.y)*layer);
        let edge = abs(p-0.25);
        bedCover = vec3f(
          textureSampleLevel(uScrubContact, uScrubContactSampler, s, 0.0).r,
          textureSampleLevel(uScrubContact, uScrubContactSampler, s+vec2f(0.5,0.0), 0.0).r,
          textureSampleLevel(uScrubContact, uScrubContactSampler, s+vec2f(0.0,0.5*layer), 0.0).r)
          * (1.0-smoothstep(0.196,0.249,max(edge.x,edge.y))) * (1.0-smoothstep(44.0,78.0,viewDist));
      }
    } }
    var sward = 0.0;
    var pastureCover = 0.0;
    // @scan-layers
    if (!distantLand) {
//#land
      // Unbroken snow replaces the scan colour and relief before tracks and lighting.
      if (nearK == 1.0 && gSnowW == 1.0 && gCanopyFar == 0.0 && gBrink == 0.0
          && cover.bar == 0.0 && gShingleSea.x == 0.0 && U.uEarthLike > 0.5) {
        gSnowCalm = smoothstep(0.10, 0.55, landForest);
        gSnowy = 1.0;
        gNearK = 1.0;
        gCraggy = 0.0;
        gSurfaceRoughness = 0.9 * (1.0 - 0.42 * landRain * 0.85);
      } else
//#old
//#end
      if ((nearK > 0.001 || farK > 0.001)) {
      let underwater = U.uHasSea > 0.5 && hgt < U.uT0;
//#land
      let rockW = mix(cover.rock, 0.24 + patchGrain*0.49, .56*talus);
      let screeW = saturate(cover.scree + .6*talus) * (1.0 - rockW);
//#old
      let rockW = mix(smoothstep(U.uSlopeLo, U.uSlopeHi, slope), 0.24 + patchGrain*0.49, .56*talus);
      let screeW = clamp(gSlopeBreak * 0.9 + smoothstep(0.10, 0.26, slope) * 0.7 + .6*talus, 0.0, 1.0) * (1.0 - rockW);
//#end
      let ground = (1.0 - rockW) * (1.0 - screeW);
      let patchNoise = terrainField(vLocalPos * 0.034 + 1.7);
      let patchField = patchGrain * 0.6 + patchNoise * 0.4;
      var lw: array<f32, NEAR_LAYERS>;
      // The palette knows the meadow, not the straw and bare earth this lays
      // in it: of those two layers, the share that is such a patch.
      var patchDry = 0.0;
      var patchSoil = 0.0;
//#land
      // Most bedrock breaks into blocks; the pale beds weather rounder.
      let round = smoothstep(0.60, 0.68, patchField) * smoothstep(0.5, 0.8, cover.pale);
      lw[NEAR_ROCK] = rockW * round;
      lw[NEAR_CRAG] = rockW * (1.0 - round);
//#old
      lw[NEAR_ROCK] = rockW;
//#end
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
        thatch *= 1.0 - landSteam;
//#land
        // (the grass gives way at its edge blade by blade, not along a curve)
        let frayed = select(0.0, 0.26 * (terrainField(vLocalPos * 0.27 + 5.7) - 0.5) + 0.20 * (terrainField(vLocalPos.zxy * 0.83 + 2.9) - 0.5), viewDist < 1400.0);
//#old
        let frayed = 0.0;
//#end
        let soil = max(wear,clamp(smoothstep(0.76 - 0.2 * landRain, 0.90 - 0.14 * landRain, patchField + frayed) * 0.7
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
//#land
        // High ground is a patchwork a few paces across: mats of grass, moss
        // where the wet keeps, and between them grit and stones.
        let close = 1.0 - smoothstep(90.0, 260.0, viewDist);
        if (high > 0.004) {
          // (what creeps outward cushion by cushion has no smooth outline: it breaks up into islands)
          var creep = 0.0; if (close > 0.0) { creep = close * (0.42 * (plotField(plot.yzx, 1433.0, 4.4) - 0.5) + 0.34 * (plotField(plot, 3587.0, 6.1) - 0.5)); }
          let damp = mix(0.5, 0.14 + 0.72 * plotField(plot.zxy, 461.0, 7.7), close) + creep + 0.30 * (patchNoise - 0.5) + 0.16 * (landWet - 0.5);
          let cushions = high * smoothstep(0.42, 0.72, damp + 0.16 * (fineGrain - 0.5)) * 0.92;
          let mat = (high - cushions) * mix(0.42, smoothstep(0.32, 0.62, patchField * 0.6 + 0.4 * plotField(plot, 205.0, 1.9)), close);
          lw[NEAR_DRY] += mat - high * 0.32;
          lw[NEAR_MOSS] += cushions;
          lw[NEAR_ALPINE] = high - cushions - mat;
        }
        let loose = (lw[NEAR_SOIL] + 0.15 * lw[NEAR_LITTER]) * smoothstep(0.10, 0.24, slope) * 0.85;
        if (loose > 0.0) { lw[NEAR_SCREE] += loose; lw[NEAR_SOIL] = max(lw[NEAR_SOIL] - loose, 0.0); }
        // Poor ground is never covered. The grass leaves the same places free
        // (vegetation-placement-wgsl.js); there lie earth, grit and small stones.
        let poor = max(0.62 * landDry * (1.0 - landWet), 0.80 * landHigh);
        if (poor > 0.02) {
          let open_ = groundWear(terrainDetailPosition(), U.uCoverPhase, U.uMeadowTurns) - 1.02 + 0.62 * poor;
          let gap = 0.86 * mix(0.55 * poor, smoothstep(-0.50, 0.36, open_ + 0.40 * (fineGrain - 0.5)), close);
          let stones = mix(0.3, smoothstep(0.42, 0.78, 0.55 * patchGrain + 0.45 * plotField(plot.yzx, 911.0, 5.1) + 0.10 * landHigh), close);
          let freed = (lw[NEAR_TURF] + lw[NEAR_DRY] + 0.6 * lw[NEAR_ALPINE]) * gap;
          lw[NEAR_TURF] *= 1.0 - gap; lw[NEAR_DRY] *= 1.0 - gap; lw[NEAR_ALPINE] *= 1.0 - 0.6 * gap;
          lw[NEAR_SAND] += freed * (1.0 - stones); lw[NEAR_SCREE] += freed * stones;
          sward *= 1.0 - gap;
        }
        // The scan of earth is a wood's, full of bark and twigs. In the open
        // earth has dried smooth, or there is grit on it.
        let open_soil = lw[NEAR_SOIL] * (1.0 - smoothstep(0.02, 0.30, max(landForest, landRain)));
        let grit = 0.75 * smoothstep(0.40, 0.70, 0.5 * patchGrain + 0.5 * plotField(plot.zxy, 748.0, 3.9));
        lw[NEAR_SOIL] -= open_soil; lw[NEAR_WET_SAND] += open_soil * (1.0 - grit); lw[NEAR_SCREE] += open_soil * grit;
        // What a river lays beside itself: stones, and silt in the slack of them.
        if (cover.bar > 0.003) {
          // (the sand that they lie in: the stones themselves come last, in shingleLaid)
          let damp = max(gBankWet, gStream); gShingle = cover.bar * U.uNearReady;
          for (var i = 0; i < NEAR_LAYERS; i++) { lw[i] *= 1.0 - cover.bar; }
          lw[NEAR_WET_SAND] += cover.bar * damp; lw[NEAR_SAND] += cover.bar * (1.0 - damp);
          sward *= 1.0 - cover.bar; pastureCover *= 1.0 - cover.bar;
        }
        // (mud by the water; further up peat, with what the trees have dropped on it, and moss on its humps)
        if (cover.mire > 0.003) {
          for (var i = 0; i < NEAR_LAYERS; i++) { lw[i] *= 1.0 - cover.mire; } sward *= 1.0 - cover.mire; pastureCover *= 1.0 - cover.mire;
          let slime = 1.0 - smoothstep(0.03, 0.20, gOver + 0.12 * (patchField - 0.5)); let moss = 0.8 * (1.0 - slime) * smoothstep(0.46, 0.62, 0.6 * terrainField(plot * 0.67 + 9.1) + 0.4 * patchField); let leaves = (0.35 + 0.5 * patchField) * (1.0 - 0.75 * slime);
          let bare = cover.mire * (1.0 - moss); lw[NEAR_MOSS] += cover.mire * moss; lw[NEAR_LITTER] += bare * leaves; lw[NEAR_WET_SAND] += bare * (1.0 - leaves) * slime; lw[NEAR_SOIL] += bare * (1.0 - leaves) * (1.0 - slime);
        }
//#old
//#end
      } else if (U.uExtraMode == 2.0) {
        let chips = smoothstep(.24,.86,patchField + .39*vExtra.y - .16*vExtra.w);
        lw[NEAR_SCREE] += ground * chips * .64;
        lw[NEAR_SAND] = ground * (1.0 - chips * .64);
      } else {
//#land
        looseGround(cover, ground, patchField, &lw);
        // @springs near
//#old
        let stony = smoothstep(0.35, 0.65, patchField) * 0.6;
        lw[NEAR_SCREE] += ground * stony;
        lw[NEAR_SOIL] = ground * (1.0 - stony);
//#end
      }
      // Wind and rain leave the coarse behind, and what rolls comes to rest against
      // a stone; in a meadow it is bare soil that lies there.
      if (in.vFoot.y > 0.004 && in.vFoot.y < 3.5) {
        let loose = in.vFoot.y > 1.5; let grit = 0.9 * smoothstep(0.16, 0.62, in.vFoot.y - select(0.0, 2.0, loose) + 0.5 * (fineGrain - 0.5));
        let fresh = select(select(select(NEAR_WET_SAND, NEAR_SAND, landDry > 0.35), NEAR_SOIL, landForest > 0.3), NEAR_SHINGLE, loose && gStrand > 0.5);
        for (var i = 0; i < NEAR_LAYERS; i++) { lw[i] *= 1.0 - grit; }
        lw[fresh] += grit; sward *= 1.0 - grit;
      }
      // (damp, and in the shade of it most of the day)
//#land
      beside *= 1.0 - vec2f(1.0, 0.5) * gShingle;   // (what lies between pebbles is dark enough)
      diffuseColor = vec4f(diffuseColor.rgb * (1.0 - 0.06 * beside.x), diffuseColor.a);
//#old
      diffuseColor = vec4f(diffuseColor.rgb * (1.0 - 0.06 * beside.x), diffuseColor.a);
//#end
//#land
      let snowLies = smoothstep(0.30, 0.70, gSnowW); gSnowCalm = smoothstep(0.10, 0.55, landForest);
      for (var i = 0; i < NEAR_LAYERS; i++) { lw[i] *= 1.0 - snowLies; }
      lw[NEAR_SNOW] += snowLies;
//#old
      // Snow does not end at a line: below the unbroken snow lies a belt where
      // it has thawed to patches and the grass shows through.
      let snowLies = smoothstep(0.04, 0.34, gSnowW);
      let snowDeep = mix(1.0, smoothstep(0.52, 0.86, gSnowW), U.uEarthLike);
      for (var i = 0; i < NEAR_LAYERS; i++) { lw[i] *= 1.0 - snowLies; }
      lw[NEAR_SNOW] += snowLies * snowDeep;
      lw[NEAR_THAW] = snowLies * (1.0 - snowDeep);
//#end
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
        var bared = 0.0;
        for (var i = 0; i < NEAR_LAYERS; i++) {
          // from above a wood shows its crowns; its floor shows only along the ground
          let seen = lw[i] * select(0.85, mix(0.2, 0.8, grazing), i == NEAR_LITTER || i == NEAR_MOSS) * (1.0 - stoneLayer(i));
//#land
          // (earth is not as pale as the sand that this calls it, nor green for lying among grass)
          if (sandMade(i)) { bared += lw[i]; sum += lw[i]; continue; }
//#old
//#end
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
//#land
        let region = smoothstep(120.0, 1100.0, viewDist);
//#old
        let region = smoothstep(180.0, 1150.0, viewDist) * (1.0 - snowLies)
          * max(lowland * 0.41, smoothstep(0.04, 0.34, slope) * 0.53);
//#end
        diffuseColor = vec4f(mix(diffuseColor.rgb, hue * clamp(lit, 0.6, 1.5),
          farK * share / max(sum, 1e-4) * (1.0 - canopyPaint) * (1.0 - region)), diffuseColor.a);
//#land
        // (what is no shore and no bar; that has its colour already)
        bared *= saturate(1.0 - cover.strand - cover.bar) * U.uEarthLike;
        diffuseColor = vec4f(mix(diffuseColor.rgb, cover.earth, 0.9 * farK * bared / max(sum, 1e-4) * (1.0 - canopyPaint) * (1.0 - region)), diffuseColor.a);
//#old
//#end
      }
      if (nearK > 0.001) {

      let stone = smoothstep(0.055, 0.21, slope);
      let near = U.uScanPhase[0].w;
      let seenAt = scanChart + gSink * U.uScanFrame;
      let at = seenAt * near + U.uScanPhase[0].xyz;
      let drift = plotField(plot, 512.0, 9.1) * 6.0;
      let nearLay = layAt(drift);
      // A second, wider lay of the same scan takes over with distance, so the
      // 2.4 m repeat never reads as a grid.
      let wide = U.uScanPhase[1].w;
      let wideAt = seenAt * wide + U.uScanPhase[1].xyz;
      let wideLay = layAt(plotField(plot, 116.0, 2.6) * 7.0);
      let stoneK = stone * smoothstep(9.0, 74.0, viewDist);
      let wideK = smoothstep(5.0, 26.0, viewDist) * (0.7 + 0.24 * stoneK);
      var planes = scanPlanes(faceN * U.uScanFrame);
      var uv: array<vec2f, 3>; var ux: array<vec2f, 3>; var uy: array<vec2f, 3>; var uw: array<vec2f, 3>;
      var front = 0;
      for (var j = 0; j < 3; j++) {
        let p = planes[j];
        // whole tiles between here and the chart's origin count only for the part of one they leave over
        uv[j] = vec2f(dot(at, p.t), dot(at, p.b)) + fract(vec2f(dot(U.uScanTile[0].xyz, p.t), dot(U.uScanTile[0].xyz, p.b)));
        uw[j] = vec2f(dot(wideAt, p.t), dot(wideAt, p.b)) + fract(vec2f(dot(U.uScanTile[1].xyz, p.t), dot(U.uScanTile[1].xyz, p.b)));
        ux[j] = vec2f(dot(scanDx, p.t), dot(scanDx, p.b));
        uy[j] = vec2f(dot(scanDy, p.t), dot(scanDy, p.b));
        if (p.k > planes[front].k) { front = j; }
      }
      var lead = 0;
      for (var i = 1; i < NEAR_LAYERS; i++) { if (lw[i] > lw[lead]) { lead = i; } }
      // (how surely one picture, laid one way, is all there is here)
      var settled = smoothstep(0.14, 0.46, abs(fract(drift) - 0.5));
      if (planes[front].k < 0.999) {
        // A wall that lies between two ways of laying it has the one for some
        // paces and then the other, not both at once. Along the line where they
        // meet the taller stone of either stands: a mean of both is a blur.
        var tops = vec3f(-9.0);
        for (var j = 0; j < 3; j++) { if (planes[j].k > 0.0) { tops[j] = planes[j].k + 0.7 * (plotField(plot, 635.0, f32(j) * 11.3) - 0.5); } }
        front = select(select(2, 1, tops.y >= tops.z), 0, tops.x >= tops.y && tops.x >= tops.z);
        settled *= smoothstep(0.14, 0.50, tops[front] - max(tops[(front + 1) % 3], tops[(front + 2) % 3]));
        let r = U.uNearLay[lead].x; let reach = tops[front] - 0.30;
        for (var j = 0; j < 3; j++) { if (tops[j] > reach) { tops[j] += 0.24 * nearLaid(lead, uv[j] * r, ux[j] * near * r, uy[j] * near * r, nearLay).a; } }
        tops = max(tops - (max(tops.x, max(tops.y, tops.z)) - 0.05 - 0.3 * smoothstep(6.0, 40.0, viewDist)), vec3f(0.0)); tops /= tops.x + tops.y + tops.z;
        for (var j = 0; j < 3; j++) { planes[j].k = tops[j]; if (tops[j] > tops[front]) { front = j; } }
      }

      // Relief. Close to the eye the leading layer's height map is marched
      // along the line of sight, so blades and stones hide what lies behind
      // them, and again towards the sun, so they shade what lies beside them.
      // One picture is marched and only that one is moved by it: another laid
      // over it would swim. So the relief sinks away where two pictures meet.
      var next = 0.0;
      for (var i = 0; i < NEAR_LAYERS; i++) { if (i != lead) { next = max(next, lw[i]); } }
      // It sinks slowly, or the picture would fold over itself on the way.
//#land
      // (the bed of a river has its water to part it from the eye)
      let reliefK = (1.0 - smoothstep(7.0, 19.0, viewDist)) * (1.0 - gStream) * settled * smoothstep(0.05, 0.60, (lw[lead] - next) / max(lw[lead] + next, 1e-3)) * select(1.0, 0.0, sandMade(lead) || sodMade(lead) || cragMade(lead) || litterMade(lead) || mossMade(lead));
//#old
      let reliefK = (1.0 - smoothstep(7.0, 19.0, viewDist)) * settled * smoothstep(0.05, 0.60, (lw[lead] - next) / max(lw[lead] + next, 1e-3));
//#end
      var sink = vec2f(0.0);        // how far the ground is seen displaced, in base tiles
      if (reliefK > 0.01 && !underwater) {
        let lay = U.uNearLay[lead];
        let p = planes[front];
        let toUv = near * lay.x;
        let uvLead = uv[front] * lay.x + select(nearLay.a, nearLay.b, nearLay.k > 0.5);
        let leadX = ux[front] * toUv;
        let leadY = uy[front] * toUv;
        let toEye = normalize(-scanChart);
        var eye = vec3f(dot(toEye, p.t), dot(toEye, p.b), dot(toEye, p.m));
        // (one looks less along the side of a heap than along the ground about it)
        if (in.vFoot.z > 0.0) { let side = (U.uTerrainViewToLocal * in.vNormal) * U.uScanFrame; eye.z += dot(vec2f(dot(side, p.t), dot(side, p.b)), eye.xy) / max(dot(side, p.m), 0.3); }
        let depth = lay.y * reliefK * (1.0 - 0.35 * stoneLayer(lead)) * smoothstep(0.03, 0.40, eye.z);
        let run = eye.xy / max(eye.z, 0.24) * depth * toUv;
        // The flatter the look the longer the way through the relief.
        let steps = floor(mix(28.0, 12.0, smoothstep(0.2, 0.7, eye.z)));
        var t = 0.0;
        var beforeT = 0.0;
        var beforeH = 1.0;
        for (var i = 1; f32(i) <= steps; i++) {
          t = f32(i) / steps;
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
        let toSun = U.uCanopySun * U.uScanFrame;
        let sun = vec3f(dot(toSun, p.t), dot(toSun, p.b), dot(toSun, p.m));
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
        let wear = groundWear(terrainDetailPosition(), U.uCoverPhase, U.uMeadowTurns);
        let grain = fineGrain;
        let bare = smoothstep(0.47, 0.73, wear + (grain - 0.5) * 0.54);
        let close = 1.0 - smoothstep(6.0, 18.0, viewDist);
        // A broken carpet of moss gives way to fallen leaves and exposed
        // roots along the same drifts that collect small branches; out of the
        // reach of trees, to dead grass and grit.
        let woody = smoothstep(0.02, 0.30, max(landForest, landRain));
        let duff = lw[NEAR_MOSS] * bare * close * 0.86;
        let roots = lw[NEAR_LITTER] * bare * close * (0.53 - landRain * 0.38);
        lw[NEAR_MOSS] -= duff;
        lw[NEAR_LITTER] += duff * 0.73 * woody - roots;
        lw[NEAR_DRY] += duff * 0.30 * (1.0 - woody);
        lw[NEAR_ALPINE] += duff * 0.70 * (1.0 - woody);
        lw[NEAR_SOIL] += duff * 0.27 * woody + roots;
        // The edges of gaps catch windblown fragments. Use the same
        // anchored fine grain to break up both the turf and the litter,
        // keeping exposed earth in the centre of worn patches.
        let flecks = smoothstep(0.55, 0.72, grain + bare * 0.055);
        let fringe = (1.0 - abs(bare * 2.0 - 1.0)) * 0.31;
        let leafShare = (0.72 * flecks + fringe) * (1.0 - 0.73 * bare);
        let opening = lw[NEAR_TURF] * max(bare * 0.83, leafShare) * close;
        let fragments = min(opening, lw[NEAR_TURF] * leafShare * close);
        lw[NEAR_LITTER] += fragments * woody;
        lw[NEAR_DRY] += fragments * (1.0 - woody);
        lw[NEAR_SOIL] += (opening - fragments) * woody;
        lw[NEAR_WET_SAND] += (opening - fragments) * (1.0 - woody);
        lw[NEAR_TURF] -= opening;
        sward = max(0.0, sward - opening);
      }

//#land
      // (of a beach of stones too: here is only the sand that they lie in)
      if (gShingleSea.x > 0.003) { gShingle = gShingleSea.x; lw[NEAR_WET_SAND] += lw[NEAR_SHINGLE] * gShingle; lw[NEAR_SHINGLE] *= 1.0 - gShingle; }
//#old
//#end
//#land
      if (lw[NEAR_SAND] + lw[NEAR_WET_SAND] > 0.004) {
        // On a beach it is that of the country's shores, on a bar what the river brought,
        // elsewhere what the earth there is ground down to.
        let beach = select(gStrand, 1.0, underwater) * (1.0 - gShoreStony); let bar = cover.bar * (1.0 - beach); let earth = saturate(1.0 - beach - bar); let alive = U.uEarthLike;
        // (sand gathers where it is dry and flat: elsewhere the bare ground is earth, soil-wgsl.js)
        let desert = earth * smoothstep(0.62, 0.92, landDry) * (1.0 - landForest) * (1.0 - landHigh) * (1.0 - smoothstep(0.012, 0.05, slope)) * alive;
        gEarthy = saturate(earth * alive - desert);
        // (where nothing grows it lies in the flats and leaves the slopes and whole plains to stones)
        if (alive < 0.5) { gEarthy = earth * max(smoothstep(0.012, 0.05, slope), smoothstep(0.47, 0.60, 0.65 * terrainField(vLocalPos * 0.0021 + 8.1) + 0.35 * terrainField(vLocalPos.yzx * 0.013 + 3.3))); }
        gSoilSpot = SoilSpot(saturate(max(gBankWet, (0.10 + 0.75 * landWet * (1.0 - landDry)) * alive) + 0.25 * landForest), saturate(mix(0.55, 0.25, alive) + 0.55 * landHigh + 0.7 * smoothstep(0.02, 0.16, slope) - 0.3 * landWet), saturate(0.75 * gMeadow + 0.35 * landForest + 0.25 * landDry) * (1.0 - 0.6 * landHigh) * alive, mix(cover.rubble, vec3f(dot(cover.rubble, vec3f(0.3, 0.6, 0.1))), 0.25)); let fresh = lw[NEAR_SAND] / (lw[NEAR_SAND] + lw[NEAR_WET_SAND]); let over = select(1e3, hgt - U.uT0, U.uHasSea > 0.5);
        // (earth is ground down from the rock near by, and the higher up the less has become of it since)
        let loam = mix(mix(cover.earth, dot(cover.earth, SCAN_LUMA) * vec3f(1.24, 0.96, 0.72), 0.55 * alive) * mix(1.0, 0.78, alive), cover.rubble * 0.62, alive * (0.30 + 0.42 * landHigh));
        gSandSpot.tone = U.uLand[LAND_BEACH] * beach + mix(mix(U.uLand[LAND_BEACH], U.uLand[LAND_PALE], 0.45), U.uLand[LAND_EARTH] * 0.8, 0.85 * cover.silt) * bar + loam * earth;
        gSandSpot.dry = mix(mix(1.0, fresh, saturate(earth + bar)), 0.85 - 0.5 * landWet * (1.0 - landDry), earth * alive) * (1.0 - gBankWet) * select(1.0, 0.0, underwater);
        gSandSpot.wind = saturate(0.80 * beach + 0.25 * bar + mix(0.70, 0.30 + 0.70 * desert, alive) * earth); gSandSpot.flow = saturate(beach + 0.65 * bar);
        gSandSpot.tide = select(0.0, smoothstep(0.2, 0.6, beach), U.uHasSea > 0.5); gSandSpot.rise = over; gSandSpot.shells = 0.6 * beach;
      }
      if (lw[NEAR_TURF] + lw[NEAR_DRY] + lw[NEAR_MOSS] > 0.004) { gSodSpot.thick = saturate(0.50 + 0.38 * gMeadow + 0.15 * landForest - 0.25 * landHigh); gSodSpot.wet = saturate(0.7 * landWet * (1.0 - landDry) - 0.15); gSodEarth = cover.earth * 0.85; }
      if (lw[NEAR_LITTER] > 0.004) {
        // (under conifers, which stand where it is cold: treeCountry in vegetation/tree-country.js)
        let cold = cover.high + 0.6 * smoothstep(0.35, 0.9, abs(normalize(vLocalPos).y)); gLitter = LitterSpot(vec3f(0.0), smoothstep(0.42, 0.68, cold + 0.10 * (patchField - 0.5)), saturate(0.55 + 0.35 * landForest), saturate(0.55 * landRain + 0.35 * landWet - 0.10)); gSodEarth = cover.earth * 0.85;
      }
//#old
//#end
      var col: array<vec4f, NEAR_LAYERS>;
      var place: array<vec2f, NEAR_LAYERS>;    // which of the two lays each is seen in
      var best = 0.0;
      var cragNear = 0.0; var fallen = 0.0; for (var i = 0; i < NEAR_LAYERS; i++) { fallen += lw[i]; } fallen = lw[NEAR_LITTER] / max(fallen, 1e-4);
      for (var i = 0; i < NEAR_LAYERS; i++) {
        if (lw[i] < 0.004) { lw[i] = 0.0; continue; }
        if (sandMade(i)) { col[i] = vec4f(U.uNearMean[i], 0.36 + 0.30 * fineGrain); lw[i] *= 0.55 + col[i].a; best = max(best, lw[i]); continue; }
        if (cragMade(i)) { col[i] = vec4f(U.uNearMean[i], 0.45 + 0.30 * fineGrain); lw[i] *= 0.55 + col[i].a; best = max(best, lw[i]); continue; }
        if (mossMade(i)) { col[i] = vec4f(U.uNearMean[i], 0.34 + 0.36 * fineGrain); lw[i] *= 0.55 + col[i].a; best = max(best, lw[i]); continue; }
        if (sodMade(i)) { col[i] = vec4f(U.uNearMean[i], 0.40 + 0.26 * fineGrain); lw[i] *= 0.55 + col[i].a; best = max(best, lw[i]); continue; }
        if (litterMade(i)) { col[i] = vec4f(U.uNearMean[i], 0.30 + 0.45 * fineGrain); lw[i] *= 0.55 + col[i].a; if (fallen > 0.98) { best = max(best, lw[i]); } continue; }
        let repeats = U.uNearLay[i].x;
        var c = vec4f(0.0);
        for (var j = 0; j < 3; j++) {
          let p = planes[j];
          if (p.k <= 0.0) { continue; }
          var s = nearLaid(i, (uv[j] + select(vec2f(0.0), sink, j == front && i == lead)) * repeats, ux[j] * near * repeats, uy[j] * near * repeats, nearLay);
          if (j == front) { place[i] = select(nearLay.a, nearLay.b, gLaid > 0.5); }
          if (wideK > 0.01) {
            var far = nearLaid(i, uw[j], ux[j] * wide, uy[j] * wide, wideLay); // @springs wide

            s = vec4f(mix(s.rgb, far.rgb, wideK), mix(s.a, far.a, wideK * 0.5));
          }
          c += s * p.k;
        }
        col[i] = c;
        lw[i] *= 0.55 + c.a;
        if (i != NEAR_LITTER || fallen > 0.98) { best = max(best, lw[i]); }
      }
      var total = 0.0; let strewn = lw[NEAR_LITTER] > 0.0 && fallen <= 0.98; var rim = 0.0;
      for (var i = 0; i < NEAR_LAYERS; i++) {
        if (strewn && i == NEAR_LITTER) { continue; }
        lw[i] = max(lw[i] - (best - 0.16), 0.0);
        total += lw[i];
      }
      // Leaves do not thin out as a mist does. Each of them lies there or not, and
      // towards their edge there are fewer, what stands up most of them to the last.
      if (strewn) {
        let lies = col[NEAR_LITTER].a + 0.55 * (fineGrain - 0.5) - 0.94 * (1.0 - fallen); let soft = select(0.03 + 0.25 * smoothstep(4.0, 30.0, viewDist), 0.30, litterMade(NEAR_LITTER));
        let on = smoothstep(-soft, soft, lies); rim = smoothstep(-0.12, 0.0, lies) * (1.0 - on) * (1.0 - smoothstep(4.0, 16.0, viewDist)) * select(1.0, 0.0, litterMade(NEAR_LITTER));
        for (var i = 0; i < NEAR_LAYERS; i++) { lw[i] *= (1.0 - on) / max(total, 1e-4); }
        lw[NEAR_LITTER] = on; total = 1.0;
      }
      let palette = diffuseColor.rgb; gLeaves = lw[NEAR_LITTER] / max(total, 1e-4);
      var taken = 0.0;
      for (var i = 0; i < NEAR_LAYERS; i++) { taken += lumaOf[i] * lw[i] / total; }
      let brightness = clamp(dot(palette, SCAN_LUMA) / max(taken, 0.02), 0.6, 1.5);
      let nearStone = 1.0 - smoothstep(40.0, 300.0, viewDist);
      var body = vec3f(0.0);
      var stand = 0.0;
      var stony = 0.0;
      var detail = vec4f(0.0);
      var relief = vec3f(0.0);
      for (var i = 0; i < NEAR_LAYERS; i++) {
        if (lw[i] <= 0.0) { continue; }
        let k = lw[i] / total;
        // On an Earth-like world what grows and what rots has the scan's own
        // colour close to. Stone has that of the country, bed by bed: the
        // scan only breaks it up, and so it does everything on other worlds.
        let mineral = stoneLayer(i);
        var light = dot(col[i].rgb, SCAN_LUMA) / max(dot(U.uNearMean[i], SCAN_LUMA), 0.02);
        // (a scan of stone carries the lichen and the shade of the place it was
        // taken in: on another wall those lie about as if burnt into it)
        if (light < 1.0) { light = mix(light, pow(max(light, 0.02), 0.5), mineral); }
        // (and a river has rolled all of its stones together)
        let hue = mix(col[i].rgb / max(U.uNearMean[i], vec3f(0.02)), vec3f(light), select(0.62, 0.90, i == NEAR_SHINGLE) * mineral);
        var own = palette;
        var scans = mix(0.85, 0.10, mineral);
//#land
        // the turf of a country has the green of that country, and straw its own
        if (i == NEAR_TURF) { scans = 0.45; }
        if (i == NEAR_DRY) { own = mix(own, U.uLand[LAND_STRAW] * 0.72, patchDry); scans = 0.40; }
        // (in the wind of high ground moss is brown as often as green)
        if (i == NEAR_MOSS) { let bare = landHigh * (1.0 - landForest); own = mix(own, U.uLand[LAND_HEATH] * 0.8, bare); scans -= 0.4 * bare; }
        // (stones and bare earth between the grass are not green)
        own = mix(own, cover.rubble, 0.8 * mineral * (1.0 - saturate(cover.rock + cover.scree + cover.bar)));
        if ((i == NEAR_SAND || i == NEAR_WET_SAND) && !underwater) {
          let dirt = 1.0 - saturate(cover.strand + cover.bar); own = mix(own, cover.earth, dirt); scans -= 0.5 * dirt;
        }
//#old
//#end
        let tinted = own * (1.0 + 0.5 * mineral * nearStone) * clamp(hue, vec3f(0.25), vec3f(2.6));
        body += mix(tinted, col[i].rgb * brightness, U.uEarthLike * scans) * k;
        stand += col[i].a * k;
        stony += mineral * k;
//#land
        if (sandMade(i)) { gSandy += k * nearK; detail += vec4f(0.5, 0.5, 0.9, 1.0) * k; continue; }
//#old
//#end
//#land
        if (sodMade(i)) { gSoddy += k * nearK; gSodSpot.dry += select(0.0, k * nearK, i == NEAR_DRY); detail += vec4f(0.5, 0.5, 0.92, 1.0) * k; continue; }
        if (cragMade(i)) { cragNear += k; detail += vec4f(0.5, 0.5, 0.92, 1.0) * k; continue; }
        if (mossMade(i)) { gMossy += k * nearK; detail += vec4f(0.5, 0.5, 0.92, 1.0) * k; continue; }
        if (litterMade(i)) { gStrewn += k * nearK; detail += vec4f(0.5, 0.5, 0.92, 1.0) * k; continue; }
        if (snowMade(i)) { gSnowy += k * nearK; detail += vec4f(0.5, 0.5, 0.9, 1.0) * k; continue; }
//#old
//#end
        let lay = U.uNearLay[i];
        for (var j = 0; j < 3; j++) {
          let p = planes[j];
          if (p.k <= 0.0) { continue; }
          let d = textureSampleGrad(uNearDetail, uNearDetailSampler, (uv[j] + select(vec2f(0.0), sink, j == front && i == lead)) * lay.x + place[i], i,
            ux[j] * near * lay.x, uy[j] * near * lay.x);
          detail += d * (k * p.k);
          // the map stores a unit normal: its slope is xy over z
          let tilt = d.rg * 2.0 - 1.0;
          relief += (p.t * tilt.x - p.b * tilt.y) * (inverseSqrt(max(1.0 - dot(tilt, tilt), 0.06)) * lay.z * (1.0 + 0.3 * mineral) * k * p.k);
        }
      }
      // What stands proud catches the light and what lies between is in its
      // shade; the scan's own occlusion map is too gentle to say so. (Stone
      // is measured dry and whole: its cracks are not in the palette.)
      let hollow = mix(1.0, mix(mix(0.60, 0.48, stony), 1.10, smoothstep(0.12, 0.72, stand)), 1.0 - smoothstep(10.0, 40.0, viewDist));
      var scanned = body * mix(1.0, detail.a, 0.7) * hollow * (1.0 + 0.40 * stony) * (1.0 - 0.35 * rim);
//#land
      gStand = mix(0.5, stand, nearK);
      // (water goes round a stone in one line, whatever grain is on that: where it
      // may stand among them, have their height as smooth as two centimetres)
      if (gBrink > 0.0 && abs(gOver) < 0.15) {
        let r = U.uNearLay[lead].x; let soft = max(max(length(ux[front]), length(uy[front])) * near, 0.0083) * r;
        gStand = mix(0.5, textureSampleGrad(uNearColor, uNearColorSampler, (uv[front] + sink) * r + place[lead], lead, vec2f(soft, 0.0), vec2f(0.0, soft)).a, nearK);
      }
      // Where there is air and rain, lichen pales what stands dry of a rock
      // and moss takes the cracks that stay wet.
      gCraggy = mix(gCraggy, cragNear * smoothstep(0.0, 0.3, gCraggy), nearK);
      let crusted = stony * cover.rock * (1.0 - saturate(gCraggy * 1.5)) * U.uEarthLike * (1.0 - smoothstep(22.0, 60.0, viewDist)) * (1.0 - landHigh * 0.4);
      if (crusted > 0.02) {
        let colony = plotField(plot.yzx, 2355.0, 5.0);
        let crust = smoothstep(0.55, 0.68, 0.46 * plotField(plot, 177152.0, 0.0) + 0.24 * plotField(plot.zxy, 62464.0, 0.0) + 0.30 * colony + 0.14 * (stand - 0.5));
        scanned *= 1.0 + vec3f(0.42, 0.46, 0.40) * crust * crusted * (1.0 - smoothstep(3.0, 9.0, viewDist));
        let damp = smoothstep(0.46, 0.70, colony + 0.34 * landWet - 0.10) * (1.0 - smoothstep(0.22, 0.52, stand));
        scanned = mix(scanned, vec3f(0.046, 0.052, 0.020) * (0.7 + stand), 0.65 * damp * crusted);
      }
      // A hand's breadth from the eye one point of the scan covers many of the
      // screen; the same stone, much smaller, gives it its grain again.
      let hand = stony * (1.0 - saturate(gCraggy * 1.5)) * (1.0 - smoothstep(1.0, 3.2, viewDist));
      if (hand > 0.02) {
        let r = U.uNearLay[lead].x * 5.3; let spot = (uv[front] + sink) * r + 0.37;
        let speck = textureSampleGrad(uNearColor, uNearColorSampler, spot, lead, ux[front] * near * r, uy[front] * near * r);
        scanned *= mix(1.0, clamp(dot(speck.rgb, SCAN_LUMA) / max(dot(U.uNearMean[lead], SCAN_LUMA), 0.02), 0.55, 1.6), 0.6 * hand);
        let bump = textureSampleGrad(uNearDetail, uNearDetailSampler, spot, lead, ux[front] * near * r, uy[front] * near * r).rg * 2.0 - 1.0;
        relief += (planes[front].t * bump.x - planes[front].b * bump.y) * (0.6 * hand);
      }
//#old
//#end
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
      gScanTilt = U.uScanFrame * relief * (nearK * (1.0 - 0.82 * stoneK));
      }
      // As individual stems run out of pixels, let the ground carry their
      // shade and the same groups of green and ripened shoots. Filter the
      // smaller groups first, particularly on slopes seen edge-on.
      let blades = pastureCover * farK * smoothstep(8.0, 34.0, viewDist) * (1.0 - gSilver)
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
        let lush = max(gLush, 0.0); var lie = gLie; if (gLush < 0.0) { lie = swardLie(coords, normalize(vLocalPos), footprint, 0.0, 0.0); }
        let spotted = meadowStand(lie.spot, footprint); let tint = vec4f(swardHue(spotted.rgb, lush), spotted.w);
        // Between the strips one looks into the foot of the sward. Past them the ground is
        // all there is of it, and has their colour and what light comes through their tips.
        // (and so it is under the strips, as soon as one looks down on them from a height)
        let over = lush * swardOver(-dot(terrainDetailPosition(), faceN)) * (1.0 - smoothstep(0.14, 0.24, footprint));
        let alone = max(smoothstep(0.55, 1.05, rim), 0.8 * over); let down = saturate(-dot(normalize(terrainDetailPosition()), faceN));
        let leaves = mix(vec3f(1.10, 1.12, 1.22), vec3f(1.04, 1.01, 0.86), landDry) * (SWARD_SEEN * swardDepth(down));
        gSilverTilt += lie.tilt * (blades * swardSlant(dot(normalize(vLocalPos), U.uCanopySun)));
        var shade = mix(mix(vec3f(0.76, 0.84, 0.68), vec3f(0.54, 0.69, 0.47), grazing), leaves, alone) * swardPale(lush) * lie.tone;
        if (lush > 0.0) { shade *= mix(1.0, swardShady(faceN, normalize(vLocalPos), U.uCanopySun, viewDist), lush); }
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
          var cover = vec3f(0.0);
          if (lush < 1.0) { cover = meadowRelief(chart, view * U.uScanFrame, sun * U.uScanFrame,
            depth, footprint, grazing, breeze, tint.w) * (1.0 - lush); }
          let lit = smoothstep(-0.02,0.24,dot(nd,sun)) * vMat.z;
          let through = saturate(dot(view,-sun));
          let transmission = through * through * (0.25 + 0.75 * grazing) * lit;
          let roots = (0.06 + 0.11 * depth) * handoff * (0.58 + 0.42 * grazing);
          let tips = 1.0 - 0.09 * depth - roots + cover.z * (0.78 + 0.42 * handoff) + 0.105 * breeze;
          grass *= mix(vec3f(1.0), tips * (vec3f(1.0) + vec3f(0.48,0.34,0.09)*transmission*(1.0-alone)), canopy);
          gScanSlope += cover.xy * (blades * canopy);
          gGrassCanopy = blades * canopy;
        }
        diffuseColor = vec4f(diffuseColor.rgb * mix(vec3f(1.0), grass, blades), diffuseColor.a);
        if (alone > 0.0) { gSilverGlow += swardGlow(diffuseColor.rgb, dot(normalize(terrainDetailPosition()), U.uCanopySun)) * (blades * alone); }
      }
    } }
    // @end-scan-layers
    // Occlusion at the actual tuft crowns survives beyond sun shadow
    // resolution. A drawn camera's local origin keeps this centimetre
    // chart locked to the soil even on million-metre planets.
    if (!distantLand) { if (viewDist < 7.8 && dot(U.uFloorU.xyz, U.uFloorU.xyz) > 0.0) {
      let here = vec4f(terrainDetailPosition(), 1.0);
      let uv = vec2f(dot(here, U.uFloorU), dot(here, U.uFloorV));
      let contact = textureSampleLevel(uFloorContact, uFloorContactSampler, uv, 0.0).r;
      let tileDist = abs(uv - U.uFloorCentre);
      let occlusion = contact * (1.0 - smoothstep(4.5, 7.8, viewDist))
        * (1.0 - smoothstep(0.49, 0.5, max(tileDist.x, tileDist.y)));
//#land
      tuftFind(terrainDetailPosition(), viewDist);
      if (occlusion > 0.004) {
        let heaped = U.uScanFrame * vec3f(-tuftSlope(vec2f(0.0), vec2f(0.0)), 0.0); gScanTilt += heaped * (1.0 - gSnowW);
        // (crumbs of last year's leaves, that lie closer the nearer to the stems)
        let strewn = smoothstep(0.25, 0.95, occlusion + 0.55 * (patchGrain - 0.5) + 0.35 * (fineGrain - 0.5)); let light = dot(diffuseColor.rgb, SCAN_LUMA);
        diffuseColor = vec4f(mix(diffuseColor.rgb, light * vec3f(1.42, 1.02, 0.55), 0.6 * strewn) * (vec3f(1.0) - vec3f(0.46, 0.45, 0.43) * occlusion), diffuseColor.a);
      }
//#old
      diffuseColor = vec4f(diffuseColor.rgb * (vec3f(1.0) - vec3f(0.75, 0.72, 0.66) * occlusion), diffuseColor.a);
//#end
    } }
    // Let the coarse shelter footprint break up along the local grass and
    // soil grain. Only the centre gets a deep contact shadow.
    if (!fromOrbit) { if (contactShade > 0.0 || talus > 0.0) {
      let broken = saturate(contactShade * (0.45 + patchGrain * 0.8 + fineGrain * 0.4));
      // (greener under a bush in the grass; bare rock and earth are only darker there, or they turn blue)
      let turf = smoothstep(0.0, 0.16, (diffuseColor.g - diffuseColor.r) / max(diffuseColor.g, 0.001));
      let shade = mix(vec3f(0.26, 0.26, 0.27), vec3f(0.38, 0.23, 0.18), turf) * broken + vec3f(0.32) * broken * broken;
      let stone = vec3f(1.26, 1.0, 0.76) * dot(diffuseColor.rgb, SCAN_LUMA);
      diffuseColor = vec4f(mix(diffuseColor.rgb, stone, .59*talus) * (1.0 - shade), diffuseColor.a);
    } }
//#land
    // gullies and the feet of walls see less of the sky
    blockedSky = groundK * (0.34 * smoothstep(0.05, 1.1, -ground.crease) + 0.16 * smoothstep(0.02, 0.4, slope));
//#old
    // Separate sunny shoulders from the cooler lee slope, retaining the
    // actual slope magnitude so a flat plain doesn't inherit a fake aspect.
    if (!fromOrbit) { if (viewDist > 90.0 && U.uEarthLike > 0.0 && !(U.uHasSea > 0.5 && hgt < U.uT0)) {
      let sunUp = dot(nd, U.uCanopySun);
      let aspect = dot(faceN - nd, U.uCanopySun - nd * sunUp);
      let daylight = smoothstep(-0.02, 0.23, sunUp) * smoothstep(90.0, 350.0, viewDist)
        * (1.0 - smoothstep(3200.0, 9500.0, viewDist)) * U.uEarthLike;
      let relief = clamp(aspect * 1.35, -0.24, 0.19) * daylight;
      diffuseColor = vec4f(diffuseColor.rgb * (1.0 + vec3f(1.0, 0.76, 0.35) * relief), diffuseColor.a);
    } }
    // Open country is not one colour to the horizon: it runs drier and paler
    // over one rise, greener and darker in the next hollow, in swathes from a
    // few hundred metres to a few kilometres across. Up close the scans carry
    // the variety; this is what is left of it from far off and from the air.
    let roamK = U.uEarthLike * smoothstep(250.0, 1500.0, viewDist) * (1.0 - gSnowW)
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
      let plane = crown * (folds - 0.44) * (1.0-gSnowW);
      let split = 1.0 - smoothstep(0.012,0.091,abs(folds + (stream-0.5)*0.31 - 0.48));
      let ice = max(gSnowW,U.uIceSurface) * (0.29*tail + 0.58*split*smoothstep(0.012,0.12,slope));
      let delta = plane * vec3f(0.57,0.43,0.31) - ice * vec3f(0.49,0.28,0.11) + closeShore * (1.0-gSnowW)
          * mix(vec3f(0.14,0.075,0.015),vec3f(-0.19,-0.12,-0.075),tail);
      diffuseColor = vec4f(diffuseColor.rgb * (vec3f(1.0) + delta * aerial),diffuseColor.a);
    }
    // Same planet-fixed material in ordinary country and the survey. Carry
    // the beds underneath the scans, and let snow, canopy and water own
    // their surfaces. Only the unresolved rock and soil change the BRDF.
    if (!fromOrbit) { if (U.uBed.x > 0.0 && viewDist < 26500.0 && (U.uHasSea < 0.5 || hgt > U.uT0)) {
      let bed = terrainBed(nd,viewDist,pixelMetres);
      let coast = mix(1.0,smoothstep(0.0,24.0,hgt-U.uT0),U.uHasSea);
      let fade = (1.0-smoothstep(7800.0,24500.0,viewDist))*(1.0-smoothstep(60.0,180.0,pixelMetres));
      let strength = bed.weight*coast*fade*(1.0-gSnowW)*(1.0-gNearK*0.68);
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
    } }
    let pole = dot(nd,U.uBasinUp.xyz);
    if (!fromOrbit) { if (pole > U.uBasinUp.w && hgt > U.uT0 && viewDist < 95000.0) {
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
        let openBed = weight * (1.0-gSnowW);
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
    } }
//#end
    // ---- the roof of a wood, over whatever the ground beneath it is
    diffuseColor = vec4f(mix(diffuseColor.rgb, mix(gCanopyTone, U.uSnowColor, 0.7 * gSnowW), gCanopyFar), diffuseColor.a);
  }
//#land
  prepareSurfaceStars(vLocalPos, landNeedsTransmission());
//#old
  initializeSurfaceMedium(vLocalPos);
//#end
  var roughnessFactor = U.roughness;
  // snow glints, damp hollows go faintly glossy, dry rises stay matte
  roughnessFactor = clamp(roughnessFactor - gSnowW * 0.34
    - gShoreWet * 0.38 + gPatch * 0.12, 0.24, 1.0);
  roughnessFactor = mix(roughnessFactor, clamp(gSurfaceRoughness, 0.30, 1.0), gNearK * 0.8);
  roughnessFactor *= 1.0 - mix(0.52, 0.10, smoothstep(12.0, 60.0, length(vViewPosition))) * gBankWet;
  if (gFell > 0.0) { let c = diffuseColor.rgb; let grey = dot(c, vec3f(0.30, 0.59, 0.11)); diffuseColor = vec4f(mix(c, grey * vec3f(1.04, 1.0, 0.92), 0.65 * gFell * smoothstep(0.02, 0.15, c.r / max(c.g, 1e-4) - 1.0)), diffuseColor.a); }
  diffuseColor = vec4f(diffuseColor.rgb * mix(vec3f(1.0), vec3f(0.40, 0.41, 0.39), gBankWet), diffuseColor.a);
//#land
  // (mud shines in its puddles, and hardly between them)
  let mire = smoothstep(0.1, 0.5, gMarsh) * (1.0 - gStream); roughnessFactor = max(roughnessFactor, 0.56 * mire);
  let groundTone = diffuseColor.rgb;
  let uncovered = gCanopyFar != 1.0 && gSnowW != 1.0;
  if (!fromOrbit) { if (uncovered && gCraggy > 0.003 && gCragSeen < 3.2) {
    // (as far off as its blocks can be told apart)
    let k = saturate(gCraggy) * (1.0 - gCanopyFar) * (1.0 - gSnowW) * (1.0 - smoothstep(1.2, 3.2, gCragSeen)); let paint = cragPaint(gCragFace, groundTone * 1.12, gCragTile, gCragSeen, 1.0 - gCragFrost);
    diffuseColor = vec4f(mix(diffuseColor.rgb, paint.colour, k), diffuseColor.a); roughnessFactor = mix(roughnessFactor, paint.rough, k);
    gScanTilt = mix(gScanTilt, U.uScanFrame * gCragFace.tilt, k); gScanSlope *= 1.0 - k; gSunContact = mix(gSunContact, gCragFace.sun, k); gStand = mix(gStand, 0.5, k); blockedSky = max(blockedSky * (1.0 - k), (1.0 - gCragFace.sky) * k);
  } }
  if (!fromOrbit) { if (uncovered && gSoddy > 0.003) {
    let up = normalize(vLocalPos); let lies = normalize(select(normalize(vLocalNrm), U.uTerrainViewToLocal * in.vNormal, in.vFoot.z > 0.0)); let facing = lies * U.uScanFrame; let toEye = normalize(-scanChart); let sun = U.uCanopySun * U.uScanFrame;
    var spot: SandSpot; spot.at = (scanChart + gSink * U.uScanFrame).xy * U.uScanPhase[0].w + U.uScanPhase[0].xy; spot.tile = U.uScanTile[0].xy; spot.dx = scanDx.xy; spot.dy = scanDy.xy; spot.chart = scanChart.xy; spot.away = length(scanChart); spot.tone = gSodEarth;
    spot.eye = vec3f(toEye.xy, max(dot(toEye, facing), 0.02)); spot.sun = vec3f(sun.xy, dot(sun, facing)); spot.down = ((lies - up * dot(lies, up)) * U.uScanFrame).xy;
    // (its leaves are in each other's shade: together they come to the colour the place has from afar)
    var sod = gSodSpot; sod.dry = saturate(sod.dry / max(gSoddy, 1e-3)); let own = groundTone * 1.5;
    sod.live = own * mix(vec3f(0.84, 1.04, 0.80), vec3f(0.62, 0.92, 0.58), sod.dry); sod.dead = own * mix(vec3f(2.05, 1.55, 1.30), vec3f(1.12, 1.03, 0.94), sod.dry);
    // (straw bleaches: whatever colour the country has, what has dried in it is much the same)
    sod.dead = mix(sod.dead, dot(sod.dead, SCAN_LUMA) * vec3f(1.20, 0.98, 0.64), 0.62);
    let k = saturate(gSoddy / max(1.0 - saturate(gSandy + gSnowy + gStrewn + gMossy), max(gSoddy, 1e-3))) * (1.0 - gCanopyFar) * (1.0 - gSnowW); let laid = sodLaid(spot, sod);
    diffuseColor = vec4f(mix(diffuseColor.rgb, laid.colour, k), diffuseColor.a); roughnessFactor = mix(roughnessFactor, laid.rough, k);
    gScanTilt = mix(gScanTilt, U.uScanFrame * vec3f(-laid.slope, 0.0), k); gScanSlope *= 1.0 - k; gSunContact = mix(gSunContact, gSunContact * laid.sun, k); gStand = mix(gStand, 0.45 + laid.high / 0.11, k); blockedSky = max(blockedSky * (1.0 - k), (1.0 - laid.sky) * k);
  } }
  if (!fromOrbit) { if (uncovered && gMossy > 0.003) {
    let up = normalize(vLocalPos); let lies = normalize(select(normalize(vLocalNrm), U.uTerrainViewToLocal * in.vNormal, in.vFoot.z > 0.0)); let facing = lies * U.uScanFrame; let toEye = normalize(-scanChart); let sun = U.uCanopySun * U.uScanFrame;
    var spot: SandSpot; spot.at = (scanChart + gSink * U.uScanFrame).xy * U.uScanPhase[0].w + U.uScanPhase[0].xy; spot.tile = U.uScanTile[0].xy; spot.dx = scanDx.xy; spot.dy = scanDy.xy; spot.chart = scanChart.xy; spot.away = length(scanChart); spot.tone = gSodEarth;
    spot.eye = vec3f(toEye.xy, max(dot(toEye, facing), 0.02)); spot.sun = vec3f(sun.xy, dot(sun, facing)); spot.down = ((lies - up * dot(lies, up)) * U.uScanFrame).xy;
    let k = saturate(gMossy / max(1.0 - saturate(gSandy + gSnowy + gStrewn), max(gMossy, 1e-3))) * (1.0 - gCanopyFar) * (1.0 - gSnowW);
    let laid = mossLaid(spot, MossSpot(mix(groundTone * vec3f(0.84, 1.02, 0.68), dot(groundTone, SCAN_LUMA) * vec3f(0.74, 1.06, 0.40), 0.65), 0.45 + 0.45 * smoothstep(0.1, 0.7, k), gSodSpot.wet, dot(groundTone, SCAN_LUMA) * vec3f(1.62, 1.18, 0.74)));
    diffuseColor = vec4f(mix(diffuseColor.rgb, laid.colour, k), diffuseColor.a); roughnessFactor = mix(roughnessFactor, laid.rough, k);
    gScanTilt = mix(gScanTilt, U.uScanFrame * vec3f(-laid.slope, 0.0), k); gScanSlope *= 1.0 - k; gSunContact = mix(gSunContact, gSunContact * laid.sun, k); gStand = mix(gStand, 0.45 + laid.high / 0.11, k); blockedSky = max(blockedSky * (1.0 - k), (1.0 - laid.sky) * k);
  } }
  if (!fromOrbit) { if (uncovered && gSandy > 0.003) {
    let up = normalize(vLocalPos); let lies = normalize(select(normalize(vLocalNrm), U.uTerrainViewToLocal * in.vNormal, in.vFoot.z > 0.0)); let facing = lies * U.uScanFrame; let toEye = normalize(-scanChart); let sun = U.uCanopySun * U.uScanFrame;
    var spot = gSandSpot; spot.at = (scanChart + gSink * U.uScanFrame).xy * U.uScanPhase[0].w + U.uScanPhase[0].xy; spot.tile = U.uScanTile[0].xy; spot.dx = scanDx.xy; spot.dy = scanDy.xy;
    // (through water one looks nearly straight down at it)
    spot.chart = (scanChart + gSink * U.uScanFrame).xy; spot.away = length(scanChart);
    spot.eye = select(vec3f(toEye.xy, max(dot(toEye, facing), 0.02)), vec3f(0.0, 0.0, 1.0), (spot.rise < 0.0 && spot.tide > 0.0) || gStream > 0.5); spot.sun = vec3f(sun.xy, dot(sun, facing)); spot.down = ((lies - up * dot(lies, up)) * U.uScanFrame).xy;
    if (gEarthy > 0.01) {
      let bare = saturate(gSandy) * (1.0 - gCanopyFar) * (1.0 - gSnowW); let k = bare * select(1.0, saturate(gEarthy / max(1.0 - bare * (1.0 - gEarthy), 1e-3)), gEarthy < 0.99); let soil = soilLaid(spot, gSoilSpot);
      diffuseColor = vec4f(mix(diffuseColor.rgb, soil.colour, k), diffuseColor.a); roughnessFactor = mix(roughnessFactor, soil.rough, k);
      gScanTilt = mix(gScanTilt, U.uScanFrame * vec3f(-soil.slope, 0.0), k); gScanSlope *= 1.0 - k; gSunContact = mix(gSunContact, soil.sun, k); gStand = mix(gStand, 0.45 + soil.high / 0.11, k); blockedSky = max(blockedSky * (1.0 - k), (1.0 - soil.sky) * k);
    }
    if (gEarthy < 0.99) {
    let sand = sandLaid(spot); let k = saturate(gSandy) * (1.0 - gEarthy) * (1.0 - gCanopyFar) * (1.0 - gSnowW); gSandFilm = sand.film * k;
    diffuseColor = vec4f(mix(diffuseColor.rgb, sand.colour, k), diffuseColor.a); roughnessFactor = mix(roughnessFactor, sand.rough, k);
    gScanTilt = mix(gScanTilt, U.uScanFrame * vec3f(-sand.slope, 0.0), k); gScanSlope *= 1.0 - k; gSunContact = mix(gSunContact, sand.sun, k); gStand = mix(gStand, 0.45 + sand.high / 0.11, k); blockedSky = max(blockedSky * (1.0 - k), (1.0 - sand.sky) * k);
    }
  } }
  if (!fromOrbit) { if (uncovered && gStrewn > 0.003) {
    let up = normalize(vLocalPos); let lies = normalize(select(normalize(vLocalNrm), U.uTerrainViewToLocal * in.vNormal, in.vFoot.z > 0.0)); let facing = lies * U.uScanFrame; let toEye = normalize(-scanChart); let sun = U.uCanopySun * U.uScanFrame;
    var spot: SandSpot; spot.at = (scanChart + gSink * U.uScanFrame).xy * U.uScanPhase[0].w + U.uScanPhase[0].xy; spot.tile = U.uScanTile[0].xy; spot.dx = scanDx.xy; spot.dy = scanDy.xy; spot.chart = scanChart.xy; spot.away = length(scanChart); spot.tone = gSodEarth;
    spot.eye = vec3f(toEye.xy, max(dot(toEye, facing), 0.02)); spot.sun = vec3f(sun.xy, dot(sun, facing)); spot.down = ((lies - up * dot(lies, up)) * U.uScanFrame).xy;
    var strewn = gLitter; strewn.tone = 1.45 * mix(groundTone, dot(groundTone, SCAN_LUMA) * mix(vec3f(1.24, 0.96, 0.64), vec3f(1.20, 0.96, 0.72), gLitter.needles), 0.80); strewn.thick *= mix(0.35, 1.0, gStrewn); let laid = litterLaid(spot, strewn);
    // (where there are fewer of them each still lies there or not, and the ground shows between)
    let k = saturate(max(smoothstep(0.55, 0.95, gStrewn), gLeafHere * smoothstep(0.0, 0.20, gStrewn))) * (1.0 - gCanopyFar) * (1.0 - gSnowW);
    diffuseColor = vec4f(mix(diffuseColor.rgb, laid.colour, k), diffuseColor.a); roughnessFactor = mix(roughnessFactor, laid.rough, k);
    gScanTilt = mix(gScanTilt, U.uScanFrame * vec3f(-laid.slope, 0.0), k); gScanSlope *= 1.0 - k; gSunContact = mix(gSunContact, laid.sun, k); gStand = mix(gStand, 0.45 + laid.high / 0.11, k); blockedSky = max(blockedSky * (1.0 - k), (1.0 - laid.sky) * k);
  } }
  if (!fromOrbit) { if (gSnowy > 0.003) {
    let up = normalize(vLocalPos); let lies = normalize(select(normalize(vLocalNrm), U.uTerrainViewToLocal * in.vNormal, in.vFoot.z > 0.0)); let facing = lies * U.uScanFrame; let toEye = normalize(-scanChart); let sun = U.uCanopySun * U.uScanFrame;
    var spot: SandSpot; spot.at = scanChart.xy * U.uScanPhase[0].w + U.uScanPhase[0].xy; spot.tile = U.uScanTile[0].xy; spot.dx = scanDx.xy; spot.dy = scanDy.xy; spot.chart = scanChart.xy; spot.away = length(scanChart);
    spot.eye = vec3f(toEye.xy, max(dot(toEye, facing), 0.02)); spot.sun = vec3f(sun.xy, dot(sun, facing)); spot.down = ((lies - up * dot(lies, up)) * U.uScanFrame).xy;
    let k = saturate(gSnowy) * (1.0 - gCanopyFar); let swept = ground.weight * smoothstep(0.8, 1.7, ground.crease) * (1.0 - smoothstep(0.0, 0.3, gSnowCalm));   // (the wind has free run along a crest, and nowhere else)
    var snow = snowLaid(spot, SnowSpot(gSnowCalm - swept, smoothstep(0.55, 0.95, gSnowW), gHoar));
    // (down in a joint it has the shade of the joint, but where it lies all about that is full to the brim)
    if (gCragHeld > 0.0 && gSnowOver < 1.0) { let sunk = smoothstep(0.0, 0.3, gCragHeld) * smoothstep(0.62, 0.95, length(spot.down)) * (1.0 - gSnowOver); snow.sun *= mix(1.0, gCragFace.sun, sunk); snow.sky *= mix(1.0, gCragFace.sky, sunk); }
    var tone = snow.colour;
    if (gThaw.z > 0.01) {
      // (needles, bark and dust come out of it as it goes, and stay on top)
      let near_ = 1.0 - smoothstep(6.0, 26.0, spot.away); let dust = terrainField(plot * 1.9 + 7.0); let a = length(scanDx); let b = length(scanDy); var bits = 0.0; if (gSnowCalm > 0.02) { bits = snowLitter(spot.at, spot.tile, pow(max(min(a, b), 1e-5), 0.35) * pow(max(a, b), 0.65), gSnowCalm * smoothstep(0.30, 0.62, dust)) * near_; }
      tone *= mix(vec3f(1.0), SNOW_OLD * (0.80 + 0.40 * dust) * mix(vec3f(1.0), vec3f(0.34, 0.27, 0.20), 0.8 * bits), gThaw.z);
    }
    diffuseColor = vec4f(mix(diffuseColor.rgb, tone, k), diffuseColor.a); roughnessFactor = mix(roughnessFactor, snow.rough, k); gSnowSpark = snow.spark * k * (1.0 - 0.7 * gThaw.z);
    gScanTilt = mix(gScanTilt, U.uScanFrame * vec3f(-snow.slope - gThaw.xy - gSnowRim, 0.0), k); gScanSlope *= 1.0 - k; gSunContact = mix(gSunContact, snow.sun, k); blockedSky = max(blockedSky * (1.0 - k), (1.0 - snow.sky) * k);
  } }
  if (!fromOrbit) { if (gSnowW > 0.35 && U.uTrackCount > 0.5) {
    let lies = normalize(select(normalize(vLocalNrm), U.uTerrainViewToLocal * in.vNormal, in.vFoot.z > 0.0)) * U.uScanFrame; let toEye = normalize(-scanChart); let sun = U.uCanopySun * U.uScanFrame; let a = length(scanDx); let b = length(scanDy);
    let trod = snowTrod(scanChart.xy * U.uScanPhase[0].w + U.uScanPhase[0].xy, U.uScanTile[0].xy, scanChart.xy, vec3f(toEye.xy, max(dot(toEye, lies), 0.05)), vec3f(sun.xy, dot(sun, lies)), pow(min(a, b), 0.35) * pow(max(a, b), 0.65), length(scanChart)); let k = smoothstep(0.35, 0.70, gSnowW);
    gScanTilt = mix(gScanTilt, gScanTilt * trod.left + U.uScanFrame * vec3f(-trod.slope, 0.0), k); gScanSlope *= mix(1.0, trod.left, k); gSunContact *= mix(1.0, trod.sun, k); blockedSky = max(blockedSky * mix(1.0, trod.left, k), (1.0 - trod.sky) * k); gSnowSpark *= mix(1.0, trod.left, k);
    diffuseColor = vec4f(diffuseColor.rgb * mix(vec3f(1.0), snowDeepTone(trod.deep), k), diffuseColor.a);
    gSilverGlow += diffuseColor.rgb * vec3f(0.80, 0.92, 1.0) * (trod.glow * k);
  } }
  if (!fromOrbit) { if (gShingle > 0.003) {
    var lies = ground;
    if (gShingleSea.x > 0.003) { lies.rel = gShingleSea.y; lies.river = gShingleSea.z; lies.fall = 0.0; lies.weight = 1.0; }
    let bed = shingleLaid(lies, scanDx, scanDy); let k = bed.share * (1.0 - gCanopyFar) * (1.0 - gSnowW) * (1.0 - gLeaves);   // (a leaf lies on the sand or it does not)
    diffuseColor = vec4f(mix(diffuseColor.rgb, bed.colour, k), diffuseColor.a); roughnessFactor = mix(roughnessFactor, bed.rough, k);
    gScanTilt = mix(gScanTilt, bed.lean, k); gScanSlope *= 1.0 - k; gSunContact = mix(gSunContact, bed.sun, k); gStand = mix(gStand, bed.stand, max(gShingle, k));
  } }
//#old
//#end
  // (the shadow map does not reach into that crack)
  diffuseColor = vec4f(diffuseColor.rgb * (1.0 - 0.35 * beside.y), diffuseColor.a); gSunContact *= (1.0 - 0.75 * beside.y) * (1.0 - footShade(in.vFoot.x, in.vAside, U.uCanopySun));
//#land
  if (!fromOrbit) { if (gSeaNetK > 0.0) {
    gSunContact *= gSeaNet; gSunBent = ((gSink + gSeaBent) * U.uTerrainViewToLocal) * mat3x3f(frame.viewMatrix[0].xyz, frame.viewMatrix[1].xyz, frame.viewMatrix[2].xyz); gShadeDrift = gSunBent;
  } }
//#old
//#end
  roughnessFactor = mix(roughnessFactor, max(roughnessFactor,0.96), max(gGrassCanopy, gSilver));
  roughnessFactor = mix(roughnessFactor, bedRoughness, bedWeight);
  let metalnessFactor = U.metalness;
//#land
  var normal = normalize(normalize(vLocalNrm) * U.uTerrainViewToLocal);
  if (in.vFoot.z > 0.0) { normal = normalize(normal + in.vNormal - normalize(normalize(in.vLocalNrm) * U.uTerrainViewToLocal)); }
//#old
  var normal = normalize(in.vNormal);
//#end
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
    if (!fromOrbit) { if (normalVertexFieldFade > 0.001) {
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
    } }
    let scanPerturb = U.uScanFrame[0] * gScanSlope.x + U.uScanFrame[1] * gScanSlope.y;
    normal = normalize(normal + (scanPerturb + gScanTilt + gMudTilt + gSilverTilt + bedSlope + gCrag * (1.0 - 0.7 * gSnowW)) * U.uTerrainViewToLocal);
    let toEye = normalize(vViewPosition); normal = normalize(normal + toEye * max(0.14 - dot(normal, toEye), 0.0));
    // (crowns stand upright, whatever the slope and its stones do)
    normal = normalize(mix(normal, normalize(vLocalPos) * U.uTerrainViewToLocal, gCanopyFar));
  }
//#land
  var pool = 0.0;
  // Close to, the water ends among the stones that stand out of it. It clings to
  // them: the last of it is drawn up their sides, and mirrors the sky at a slant.
  // As far as it has lapped they are dark, and on from there under the water they
  // grow darker with every inch (runningWater).
  // (from too far away for its trees the wood in a marsh hides the water it stands in)
  gStream *= 1.0 - 0.94 * gCanopyFar * smoothstep(0.02, 0.3, gMarsh);
  let brink = ground.rel + 0.11 * (gStand - 0.45); var climb = vec3f(0.0); let size = max(length(dpdx(vViewPosition)), length(dpdy(vViewPosition)));
  if (!fromOrbit) { if (gBrink > 0.0 && abs(ground.rel) < 0.15) {
    // (how steep they are there, the picture of them says. Told from one pixel to the
    // next it came in steps of two, and the gleam along the water in stitches)
    let lean = (ground.slope - gScanTilt - U.uScanFrame[0] * gScanSlope.x - U.uScanFrame[1] * gScanSlope.y) * U.uTerrainViewToLocal;
    let steep = max(length(lean), 0.05); let brinkWide = max(0.8 * steep * size, 0.003);
    gStream = mix(gStream, 1.0 - smoothstep(-brinkWide, brinkWide, brink - 0.004), gBrink); gDepth = max(gDepth - 0.11 * (gStand - 0.45) * (1.0 - smoothstep(0.07, 0.15, abs(ground.rel))), 0.0);
    let lapped = (0.010 + 0.034 * terrainField(plot * 5.3 + 1.7)) * (1.0 + 1.5 * gRun.riffle);
    let collar = (1.0 - smoothstep(0.25 * lapped, lapped, brink)) * gBrink * (1.0 - smoothstep(0.02, 0.10, size)) * (1.0 - gStream);
    diffuseColor = vec4f(diffuseColor.rgb * mix(1.0, mix(0.42, 0.62, gBankWet), collar), diffuseColor.a); roughnessFactor = max(roughnessFactor * (1.0 - 0.45 * collar * (1.0 - gMarsh)), 0.24 * collar);
    climb = lean / steep * (0.65 * exp(-max(0.004 - brink, 0.0) / (0.012 * steep)) * (1.0 - smoothstep(0.004, 0.016, size))) * (1.0 - 0.85 * gMarsh);
  } }
  if (gIce > 0.003) {
    // Black where it froze still and clear, white where it holds air or has melted once; and broken all through (ice-wgsl.js)
    let far_ = length(scanChart); let within = (1.0 - smoothstep(0.012, 0.050, size)) * (1.0 - smoothstep(22.0, 48.0, far_)); var ice = IceInside(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0); var cloudy = 0.25;
    if (!fromOrbit) {
      let upward = normalize(vLocalPos) * U.uScanFrame; let look = scanChart / max(far_, 1e-3); let bent = (look - upward * dot(look, upward)).xy / 1.31; let run = bent / sqrt(max(1.0 - dot(bent, bent), 0.05)); let chart = scanChart.xy * U.uScanPhase[0].w + U.uScanPhase[0].xy;
      cloudy = iceCloudy(chart, U.uScanTile[0].xy, run, size); if (within > 0.0) { ice = iceInside(plot, chart, U.uScanTile[0].xy, run, scanDx.xy, scanDy.xy, size); }
    }
    var tone = mix(mix(vec3f(0.032, 0.055, 0.061), mix(vec3f(0.0048, 0.0108, 0.0096), vec3f(0.036, 0.062, 0.058), ice.deep * ice.deep), within), vec3f(0.42, 0.52, 0.56), 0.015 + 0.72 * cloudy);
    // (what stands in it is white, and the greener the more ice there is over it)
    tone = mix(tone, vec3f(0.62, 0.72, 0.75) * mix(vec3f(1.0), vec3f(0.36, 0.80, 0.86), saturate(1.6 * ice.low)), within * ice.veil * (1.0 - 0.6 * cloudy)); tone += vec3f(0.022, 0.036, 0.040) * (within * ice.haze); tone = mix(tone, vec3f(0.60, 0.70, 0.73) * mix(vec3f(1.0), vec3f(0.22, 0.52, 0.60), 1.0 - exp(-ice.sunk / 0.07)), within * ice.gas * (1.0 - 0.7 * cloudy)); tone = mix(tone, vec3f(0.74, 0.82, 0.85), 0.85 * within * ice.line);
    tone = mix(tone, mix(vec3f(0.62, 0.70, 0.72), vec3f(0.24, 0.36, 0.37), saturate(8.0 * ice.under)), within * ice.chip * (1.0 - 0.6 * cloudy)); let rime = within * ice.rime; tone = mix(tone, vec3f(0.65, 0.72, 0.74), rime);
    diffuseColor = vec4f(mix(diffuseColor.rgb, tone, smoothstep(0.0, 0.9, gIce)), diffuseColor.a); roughnessFactor = mix(roughnessFactor, 0.11 + 0.28 * cloudy + 0.25 * within * ice.line + 0.50 * rime, gIce);
    let up = normalize(vLocalPos); normal = normalize(mix(normal, normalize((up + U.uScanFrame * vec3f(0.03 * (terrainField(plot * 1.3) - 0.5), 0.03 * (terrainField(plot * 1.3 + 9.0) - 0.5), 0.0)) * U.uTerrainViewToLocal), gIce));   // (nothing of what the ground is like under it)
    gSnowSpark *= 1.0 - gIce; gSnowW *= 1.0 - gIce;
  }
  if (gStream > 0.003) {
    let up = normalize(vLocalPos); let time = U.uGroundPage.z; let fall = ground.fall; let stream = gRun; let span = max(length(dpdx(vViewPosition)), length(dpdy(vViewPosition)));
    var leaf = Afloat(0.0, vec3f(0.0), vec2f(0.0), 0.5, 0.0); let slack = gMarsh * (1.0 - smoothstep(0.0, 0.3, length(ground.way)));
    if (slack > 0.01) {
      // (looked at along the water a pixel is long and narrow, and what lies there is told apart by both)
      let wide = length(dpdx(vViewPosition)); let long = length(dpdy(vViewPosition)); leaf = afloat(plot.xy, gDepth, pow(min(wide, long), 0.45) * pow(max(wide, long), 0.55)); leaf.cover *= smoothstep(0.0, 0.5, slack); leaf.near *= slack;
    }
    let inside = saturate(gDepth / 0.12);
    gFoam = ground.white * inside; var heaped = vec3f(0.0); var milk = 0.0;
    // (so little is none at all: whiteWater)
    gFoam *= step(0.03, gFoam);
    if (gFoam > 0.0) {
      const M = ${(1 / SCAN_SCALES[0]).toFixed(4)}; let froth = whiteWater(plot.xy * M, (stream.way * U.uScanFrame).xy, stream.run * M, gFoam, gDepth, plot.xy * M + (stream.a.xy * 0.030 + stream.b.xy * 0.016), stream.mean * M, stream.grain * M, time);
      gFoam = 0.92 * froth.white; gFroth = froth.thick; milk = froth.milk; heaped = -(U.uScanFrame * vec3f(froth.lean, 0.0)); heaped -= up * dot(heaped, up);
    }
    if (!fromOrbit) { if (gStirFroth.x > 0.0) { let k = 0.92 * gStirFroth.x * inside; gFroth = mix(gFroth, saturate(0.35 + 0.5 * gStirFroth.y), k / max(gFoam + k, 1e-3)); gFoam = max(gFoam, k); } }
    normal = normalize(mix(normal, normalize((up + gRipple * (1.0 + milk) + heaped + stream.way * fall) * U.uTerrainViewToLocal - climb), smoothstep(0.0, 0.6, gStream)));
    // A shade lies on the bed, not on the water: the light that falls on the place
    // one sees there came in through the surface further on, toward the sun. (Where
    // the bed is out of sight, what is seen is mud not far down.)
    let low = dot(up, U.uCanopySun); let entry = (U.uCanopySun - up * low) * (0.75 / sqrt(1.0 - 0.5625 * (1.0 - low * low)));
    let aside = (gSink / max(gDepth, 1e-3) + entry) * min(gDepth, 0.9);
    // Sunlight wavers on its way down, so that the edge of a shade moves with the
    // water, and is drawn together there into a net of bright lines.
    // What the water throws back is sparks, for as long as the eye can tell
    // one ripple from the next. (Both leave the mean of the light as it is.)
    // Close to, where the ripples are all there, they do that of themselves.
    let tiny = 1.0 - smoothstep(0.010, 0.036, stream.grain);
    gSunBent = ((aside + gSway * min(0.8 * gDepth, 1.3)) * U.uTerrainViewToLocal) * mat3x3f(frame.viewMatrix[0].xyz, frame.viewMatrix[1].xyz, frame.viewMatrix[2].xyz) * gStream;
    gShadeDrift = gSunBent;
    gSunContact *= mix(1.0, stream.net, stream.near * gStream * inside * exp(-0.4 * gDepth) * (1.0 - gFoam));
    gSparks = mix(1.0, mix(mix(mix(1.0, 7.6 * smoothstep(0.58, 0.82, stream.a.z), stream.coarse), 7.6 * smoothstep(0.58, 0.82, stream.b.z), stream.fine), 1.0, tiny), gStream);
    // Light comes down through the water and goes back up through it.
    let eye = max(dot(normalize(terrainDetailPosition()), -up), 0.02); let sun = saturate(dot(up, U.uCanopySun));
    let path = gDepth * (inverseSqrt(1.0 - 0.5625 * (1.0 - eye * eye)) + inverseSqrt(1.0 - 0.5625 * (1.0 - sun * sun)));
    // (the sea it runs out into has no such streaks: they are gone before it is reached)
    let overSea = select(max(vSurfaceHeight - U.uT0, ground.shore), 4.0 - 4.0 * ground.mouth, ground.mouth > 0.0);
    diffuseColor = vec4f(mix(diffuseColor.rgb, mix(mix(mix(runningWater(diffuseColor.rgb, path, up, overSea, 1.0 - smoothstep(4e-7, 3e-6, fall), -ground.river) * mix(1.0, mix(0.80, 1.20, stream.seam), smoothstep(0.3, 2.8, overSea)), marshWater(diffuseColor.rgb, path, up), smoothstep(0.0, 0.5, gMarsh)), vec3f(0.115, 0.165, 0.150), 0.75 * milk), vec3f(0.44, 0.47, 0.47) * (0.50 + 0.75 * gFroth), gFoam), gStream), diffuseColor.a);
    // (what is half stone, half water glitters no more than the stone, and the
    // film that is drawn up it gleams, all along: it is too narrow to show the sun)
    // (from further off, and on mud, which gleams itself, a pixel is the one or the
    // other: a surface half as smooth would catch the sun from far aside of it, and
    // every shore have a bright line)
    gParted = max(smoothstep(0.05, 0.3, size), smoothstep(0.1, 0.4, gMarsh));
    roughnessFactor = mix(roughnessFactor, mix(sqrt(0.008 + 1.3 * gChop + 0.17 * dot(climb, climb)), 0.6, gFoam), mix(gStream * gStream * gStream, step(0.5, gStream), gParted));
    if (leaf.near > 0.0) {
      // (a leaf is no water: it has the light of its own surface, and keeps it off the water at its edge)
      let k = leaf.cover * gStream; let flat = up + U.uScanFrame * vec3f(leaf.lean, 0.0); diffuseColor = vec4f(mix(diffuseColor.rgb * (1.0 - 0.30 * leaf.near), leaf.colour, k), diffuseColor.a);
      normal = normalize(mix(normal, normalize((flat + gRipple * 0.3) * U.uTerrainViewToLocal), k)); roughnessFactor = mix(roughnessFactor, leaf.rough, step(0.5, k)); gAfloat = k; gSunBent *= 1.0 - k; gShadeDrift = gSunBent; gSparks = mix(gSparks, 1.0, k); gSunContact = mix(gSunContact, 1.0, k); gStream *= 1.0 - leaf.cover;
    }
  }
  // @springs water
//#old
  var pool = 0.0;
//#end
  var wet = U.uFilm.x * (1.0 - smoothstep(140.0,720.0,length(vViewPosition))) * (1.0 - gSnowW);
  if (!fromOrbit) { if (wet > 0.001) {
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
    let depression = basin - 0.086 * min(length(gScanSlope) + length(gScanTilt),1.0);
    pool = smoothstep(0.73,0.83,depression + 0.31 * wet) * flat * wet
      * (1.0 - 0.83 * gGrassCanopy) * (1.0 - smoothstep(14.0,50.0,length(vViewPosition)));
    diffuseColor = vec4f(diffuseColor.rgb * (1.0 - vec3f(0.37,0.34,0.31) * wet - 0.15 * pool),1.0);
    roughnessFactor = mix(roughnessFactor * (1.0 - 0.35 * wet),0.105,pool);
    if (pool > 0.005) {
      let wave = rainWave(uv,U.uFilm.z,U.uFilm.y);
      let radial = normalize(vLocalPos) + U.uScanFrame[0] * wave.x + U.uScanFrame[1] * wave.y;
      normal = normalize(mix(normal,normalize(radial * U.uTerrainViewToLocal),pool));
    }
  } }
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
//#land
  // (how a shore bends down to the water is no roughness of the water)
  let variance = min(0.078,bedVariance + 0.075*(dot(dnX,dnX)+dot(dnY,dnY))) * (1.0 - gParted * step(0.5, gStream + gAfloat));
//#old
  let variance = min(0.078,bedVariance + 0.075*(dot(dnX,dnX)+dot(dnY,dnY)));
//#end
  let alpha = material.roughness*material.roughness;
  material.roughness = min(sqrt(sqrt(alpha*alpha + variance)), 1.0);
  material.specularColor = vec3f(0.04);
  material.specularF90 = 1.0;
//#land
  // Dry ground is rough at every size: its grains stand in one another's light,
  // and against the sun it has no sheen as a smooth thing has. Wet, worn or
  // frozen it has.
  // (and the mud of a marsh, which is dark, only where one looks along it)
  let sheen = mix(1.0, 0.16 + 0.44 * gSnowW, smoothstep(0.42, 0.72, roughnessFactor)) * (1.0 - 0.72 * mire);
  material.specularColor *= sheen; material.specularF90 = sheen;
//#old
//#end
  material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);

//#land
${SURFACE_LIGHTING_WGSL.replaceAll('in.vDirectionalShadowCoord0', 'shadowCoord').replaceAll('RE_Direct(directLight,', 'lightOnLand(directLight,').replace('directLight = getPointLightInfo(pointLight, geometryPosition);', '$& gBeside = pointLight.color * pointLight.withSun;')
    .replace(/directLight\.color \*= getShadow\([^]*?\)\);/, 'if (!fromOrbit) { $& }')}
//#old
${SURFACE_LIGHTING_WGSL.replaceAll('in.vDirectionalShadowCoord0', 'shadowCoord')}
//#end
  reflectedLight.directSpecular *= gSparks;
//#land
  reflectedLight.directSpecular += reflectedLight.directDiffuse * gSnowSpark;
//#old
//#end
//#land
  // (half water, half leaves is no surface half as smooth, but one that half of it glitters)
  reflectedLight.directSpecular *= mix(1.0 - 0.9 * gAfloat, 0.1, step(0.5, gAfloat));
//#old
//#end
//#land
  // (directLight is the sun as it came through the air and the shadows to here)
  if (gSilverGlow.g > 0.0 && lights.numDirectionalLights > 0u) { reflectedLight.directDiffuse += gSilverGlow * directLight.color * RECIPROCAL_PI; }
//#old
//#end
//#land
  if (gStream > 0.003 && lights.numDirectionalLights > 0u) {
    // (from high up a river under the sun is a thread of silver, and no white scratch, nor
    // are its edges)
    let most = directLight.color * mix(0.05, 0.14, smoothstep(60.0, 400.0, -ground.river));
    reflectedLight.directSpecular = mix(reflectedLight.directSpecular, reflectedLight.directSpecular * most / (reflectedLight.directSpecular + most + 1e-6), smoothstep(0.0, 0.2, gStream) * smoothstep(1500.0, 9000.0, length(vViewPosition)));
  }
  reflectedLight.directSpecular *= 1.0 - 0.6 * mire;
  // (in a pool as smooth as glass the sun is brighter than a half float holds)
  reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3f(2000.0));
  // (under trees there are leaves where the sky would be)
  reflectedLight.indirectSpecular *= 1.0 - 0.8 * mire * smoothstep(0.15, 0.7, ground.trees);
//#old
//#end
  // The floor of a wood, under its roof. From the air it is the dark between
  // the crowns: a shadow map's texels are wider there than the gaps in them.
  if (!fromOrbit) { if (gRoof > 0.001 && lights.numDirectionalLights > 0u) {
    let zenith = normalize(vLocalPos) * U.uTerrainViewToLocal;
    var wood = woodLight(gRoof, leafGlowToward(dot(normal, zenith), dot(zenith, lights.directionalLights[0].direction), dot(normal, lights.directionalLights[0].direction)));
    // What stands in snow are needles, and they let no green through to it.
    wood.leaves = mix(wood.leaves, vec3f(0.5 * dot(wood.leaves, vec3f(0.3, 0.6, 0.1))), 0.9 * gSnowW);
    wood.sky = mix(wood.sky, vec3f(dot(wood.sky, vec3f(0.3, 0.6, 0.1))) * vec3f(0.97, 1.0, 1.05), 0.9 * gSnowW);
    let flecks = woodSun(gRoof, flecksRun(length(vViewPosition)));
    reflectedLight.indirectDiffuse = reflectedLight.indirectDiffuse * wood.sky + BRDF_Lambert(material.diffuseColor)
      * lights.directionalLights[0].color * sunOnRoof(shadowCoord) * wood.leaves;
    reflectedLight.indirectSpecular *= wood.sky;
    reflectedLight.directDiffuse *= flecks;
    reflectedLight.directSpecular *= flecks;
  } }
  ${lightIsolation}
  diffuseColor.a = 1.0;
  var fragColor = vec4f(reflectedLight.indirectDiffuse + reflectedLight.directDiffuse
    + reflectedLight.indirectSpecular + reflectedLight.directSpecular + totalEmissiveRadiance + select(U.uFilm.w, 0.0, U.uOwnSun > 0.5) * diffuseColor.rgb * vec3f(0.74,0.91,1.31)
    // A canopy is not flat ground. Its crowns stand in one another's way: the
    // sky reaches less of it than it does a meadow, and greener; the sun finds
    // the sides of its crowns and lights it a little more than its slope says.
    // Its leaves lie every way and send back no sheen of the sky: left in,
    // that sheen was half the blue of a distant wood.
    + (reflectedLight.indirectDiffuse * (ROOF_SKY * gCanopySky - 1.0) + reflectedLight.directDiffuse * gCanopySun
      - reflectedLight.indirectSpecular - reflectedLight.directSpecular) * gCanopyFar,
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
  // (half the sky is stone to what lies at its foot)
  blockedSky = max(blockedSky, 0.2 * beside.x + 0.35 * beside.y);
  fragColor = vec4f(fragColor.rgb - blockedSky * min(fragColor.rgb,reflectedLight.indirectDiffuse)
    + basinBounce * U.air_uSunColor0 * U.air_uSunEnergy0 * gStarVis0,fragColor.a);
  ${localAir ? `
  if (lights.numDirectionalLights > 0u) {
    let toward = dot(-geometryViewDir,lights.directionalLights[0].direction);
    fragColor = vec4f(fragColor.rgb + woodlandLight(shadowCoord.xyz,gRoof,toward),fragColor.a);
  }
  ` : ''}
//#land
  // (what a river mirrors is worked out below, where trees and hills count)
  fragColor = vec4f(fragColor.rgb - reflectedLight.indirectSpecular * gStream * (1.0 - gFoam), fragColor.a);
  if (!fromOrbit) { if (pool > 0.001) {
    let dome = reflectedLight.indirectDiffuse / max(material.diffuseContribution, vec3f(0.004)) * vec3f(0.9, 1.0, 1.12);
    fragColor = vec4f(mix(fragColor.rgb, dome, pool * (0.02 + 0.9 * pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 5.0))), 1.0);
  } }
  if (!fromOrbit) { if (gSandy > 0.003 && gStream < 0.5) {
    let gloss = max(gSandFilm, 0.24 * saturate(gSandy) * (1.0 - gEarthy) * (1.0 - smoothstep(0.34, 0.60, roughnessFactor)));
    if (gloss > 0.004) {
      let up = normalize(vLocalPos); let toEye = normalize(vViewPosition); let q = reflect(normalize(terrainDetailPosition()), U.uTerrainViewToLocal * normal); let ray = normalize(q + up * max(0.02 - dot(q, up), 0.0));
      let sky = mix(clearSky(max(length(vLocalPos) - U.air_uGroundR, 0.0), up, ray, 1.0), reflectedLight.indirectDiffuse / max(material.diffuseContribution, vec3f(0.004)), 0.3);
      let glance = 1.0 - saturate(dot(normal, toEye)); fragColor = vec4f(mix(fragColor.rgb, sky, gloss * (0.02 + 0.96 * pow(glance, 5.0))), 1.0);
    }
  } }
  if (gStream > 0.003) {
    // (of all its slopes one sees mostly those turned this way)
    // (far off the ripples are drawn steeper than they are, for the eye to see them)
    let place = terrainDetailPosition(); let lies = max(-dot(place, normalize(vLocalPos)) / max(length(place), 1e-3), 0.0); let facing = mix(max(dot(normal, normalize(vViewPosition)), 0.0), lies, 0.6 * smoothstep(4.0, 20.0, length(place))); let grazing = 1.0 - min(sqrt(facing * facing + 0.4 * gChop * gChop), 1.0);
    // (a slick mirrors less of the sky than the ruffled water at its side, looked down upon)
    let mirror = (0.02 + 0.96 * pow(grazing, 5.0)) * mix(0.78, 1.22, gRun.seam) * gStream * (1.0 - gFoam);
    let mirrored = streamMirror(normalize(normal + normalize(vViewPosition) * gChop * 0.8), reflectedLight.indirectDiffuse / max(material.diffuseContribution, vec3f(0.004)));
    fragColor = vec4f(mix(fragColor.rgb, mirrored, mirror), 1.0);
    // (and goes on record as water, for what stands on the screen to be mirrored in it: reflection-wgsl.js)
    // (a puddle thins out over a hand's breadth, and trees are mirrored in all of that)
    // @lighting if (gStream * (1.0 - gFoam) > mix(0.6, 0.15, smoothstep(0.2, 0.6, gMarsh))) { exportMaterial(normal, sqrt(0.008 + 1.3 * gChop), 1.0 / 255.0, material.diffuseColor); lightingEnvironment = packMirror(gSkyOver * mirror, gSkyLeft, in.position.xy); lightingMaterial.y = packWater(material.diffuseColor, mirrored - gSkyOver * gSkyLeft, gSkyOver); }
  }
  if (gIce > 0.003) {
    let grazing = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 5.0); let dome = reflectedLight.indirectDiffuse / max(material.diffuseContribution, vec3f(0.01));
    fragColor = vec4f(mix(fragColor.rgb, dome, gIce * (0.02 + 0.75 * grazing)), 1.0);
  }
//#old
  if (pool > 0.001) {
    let grazing = pow(1.0 - saturate(dot(normal,normalize(vViewPosition))),4.0);
    let fill = reflectedLight.indirectDiffuse * vec3f(1.5,1.77,2.1) + vec3f(0.025,0.031,0.038);
    fragColor = vec4f(fragColor.rgb + fill * pool * (0.32 + 3.2 * grazing),1.0);
  }
//#end
  // linearToOutputTexel: identity into the linear HDR frame target.
  if (U.fog > 0.5) {
    fragColor = vec4f(applyFog(fragColor.rgb, vFogDepth), fragColor.a);
  }
  return fragColor;
}
`;
const pick = (land) => terrainText.replace(/^\/\/#land\n([\s\S]*?)^\/\/#old\n([\s\S]*?)^\/\/#end\n/gm, land ? '$1' : '$2');
export const terrainWGSL = THREE_LIGHTING_WGSL + declare(TEXTURES) + PAGE_WGSL + pick(false);
export const landWGSL = THREE_LIGHTING_WGSL + declare(LAND_TEXTURES)
  + `@group(2) @binding(${GROUND_TABLE_BINDING}) var uGroundTable: texture_2d<u32>;\n@group(2) @binding(${STIR_BINDING}) var uStir: texture_2d_array<f32>;\n` + FROTH_WGSL + stirWGSL('uNearColorSampler') + pick(true) + seabedWGSL('uNearColorSampler');
export const mineralWGSL = landWGSL.replace(LAND_COVER_WGSL, () => SPRINGS_WGSL + MINERAL_COVER_WGSL + CRUST_WGSL).replace('snow = snowLaid(', 'snow = crustLaid(').replace(/\/\/ @springs (\w+)/g, (_, at) => SPRINGS_AT[at]);

const ORBIT = { metres: 90, away: 95000 };   // fromOrbit in the program
const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };
/**
 * Draw planet.terrainMaterial (applyTerrainDetail) through the WGSL world
 * renderer. Uniforms are the patch's own objects: onCompile runs the patch's
 * onBeforeCompile on a stand-in shader exactly once (where WebGL would
 * compile), so material.userData.shader is populated for the rest of the
 * game; three's built-in StandardMaterial uniforms read the material.
 */
const compactGround = new Map();
function groundProgram(full, economical) {
  if (!economical) return full;
  const land = full !== terrainWGSL;
  if (!compactGround.has(full)) {
    const pages = land ? `@group(2) @binding(${GROUND_TABLE_BINDING}) var uGroundTable: texture_2d<u32>;
@group(2) @binding(${STIR_BINDING}) var uStir: texture_2d_array<f32>;
${stirWGSL('uNearColorSampler')}
${GROUND_LOOKUP}` : '';
    compactGround.set(full, THREE_LIGHTING_WGSL + declare(land ? LAND_TEXTURES : TEXTURES)
      + pages + terrainLanding + terrainVertex + compactGroundFragment(land, full === mineralWGSL));
  }
  return compactGround.get(full);
}

export function portTerrainMaterial(material, planet) {
  if (!material?.isMeshStandardMaterial) return material;
  const emissive = new THREE.Color();
  const landingPad = new THREE.Vector4(0, 0, 0, 0);
  const landingRadius = { value: 0 };
  const noStand = new THREE.Vector4(0,0,0,0);
  const floorU = new THREE.Vector4(0, 0, 0, 0), floorV = new THREE.Vector4(0, 0, 0, 0);
  const floorCentre = new THREE.Vector2();
  const scrubU = new THREE.Vector4(0, 0, 0, 0), scrubV = new THREE.Vector4(0, 0, 0, 0);
  const wood = woodChartUniforms();
  const chart = planet?.reliefChart, land = planet?.landform ? new GroundPages(planet) : null, zero = new THREE.Vector4();
  const eyeAt = new THREE.Vector3(), orbit = { ...ORBIT, over: 0 };
  const scarPos = Array.from({ length: SCAR_CAP }, () => new THREE.Vector4(1e9, 1e9, 1e9, 1));
  const scarData = Array.from({ length: SCAR_CAP }, () => new THREE.Vector4());
  const scarFwd = Array.from({ length: SCAR_CAP }, () => new THREE.Vector4(0, 0, -1, 0));
  const scarRight = Array.from({ length: SCAR_CAP }, () => new THREE.Vector4(1, 0, 0, 0));
  const full = !land ? terrainWGSL : planet.pal.mineral ? mineralWGSL : landWGSL;
  const desc = {
    setEconomical(on) {
      const code = groundProgram(full, on);
      if (this.economical === on) return;
      this.economical = on;
      this.code = code;
      if (land && this.waterDevice) fitStir(this, this.waterDevice, 'uNearColorSampler');
      this.version++;
    },
    pages: planet?.createGridSnapshot && !land ? new TerrainPageCache(planet) : null, ground: land,
    tiles: land && GroundTiles.fits(planet) ? new GroundTiles(land) : null,
    landingPad, landingRadius,
    // How far the eye is from the middle of the world.
    seenFrom(away) { orbit.over = away - planet.R - 2 * planet.hAmp; },
    syncFloor(eye) {
      eyeAt.copy(eye); this.seenFrom(eye.length());
      if (this.scrub) this.scrub.sync(eye, scrubU, scrubV);
      else scrubU.set(0, 0, 0, 0);
      if (this.floor) this.floor.sync(eye, floorU, floorV, floorCentre);
      else floorU.set(0, 0, 0, 0);
      layWoodCharts(wood, this, eye);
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
    depthFirst: 'groundDepth', groundPosition: 'groundPosition',
    // The scan chart and tracks belong to the view, not to a particular
    // tile. A replacement hook opts the material out of paired drawing.
    groundViewHook: material.onBeforeRender,
    // Both scan weights vanish beyond this distance. Other worlds use
    // different transitions and keep the regular fragment program.
    distantLand: land ? 4200 : 0,
    // (over: how far the eye is at the least above whatever stands highest on this world)
    get fromOrbit() { return land && !this.economical ? orbit : null; },
    gridShadowViewOnly: true,
    cascadeInvariant: true,
    economical: groundView.economical,
    code: groundProgram(full, groundView.economical),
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
      ...(land ? LAND_TEXTURES : TEXTURES).map(([uniform, binding, kind = '2d']) => ({ binding, uniform, kind,
        texelData: ['uFloorContact','uScrubContact','uBasin','uBeds','uStand'].includes(uniform), sampler: { binding: binding + 1 } })),
      { binding: MACRO_TERRAIN_BINDING, uniform: 'uMacroTerrainMap', kind: '2d' },
      ...(land ? [{ binding: GROUND_TABLE_BINDING, uniform: 'uGroundTable', kind: '2d', sampleType: 'uint' }, stirTexture(STIR_BINDING)] : []),
    ],
    // Only the world the camera is at may hold a frame up for its ground.
    get firstDrawRequired() { return planet?.lod?.focused !== false; },
    chunkBundles: true,
    phase: 'opaque',
    state: { cullMode: CULL[material.side] ?? 'back' },
    shadowVertex: 'vs_shadow',
    shadowLocations: [0, 2, 6, 10],
    onCompile(mat, renderer) {
      const shader = runOnBeforeCompile(mat, renderer);
      land?.attach(renderer.backend.device); desc.tiles?.attach();
      const stir = land && stirUniforms(planet, () => eyeAt, renderer.backend.device);
      if (land) { desc.waterDevice = renderer.backend.device; fitStir(desc, renderer.backend.device, 'uNearColorSampler'); desc.beforeBind = stir.update; }
      const uniforms = { ...shader.uniforms, ...wood, uFilm: weatherFilm.uFilm,
        uAwning: weatherFilm.uAwning, uViewToHull: weatherFilm.uViewToHull, ...stir?.uniforms };
      uniforms.uLandingPad = { value: landingPad };
      uniforms.uGroundPage = { value: land?.params ?? zero };
      uniforms.uLand = { value: landColours(planet?.pal ?? {}) };
      Object.assign(uniforms, floweringUniforms(planet));
      uniforms.uPlunge = { get value() { return planet.plunge?.at ?? NO_PLUNGE.at; } }; uniforms.uPlungeBy = { get value() { return planet.plunge?.by ?? NO_PLUNGE.by; } };
      uniforms.uSkyDust = skyDust(uniforms, planet); uniforms.uSkyHaze = { get value() { return hazeOver(planet); } };
      uniforms.uGround = { get value() { return land?.atlas.map; } };
      uniforms.uGroundTable = { get value() { return land?.tableMap; } };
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
      uniforms.uCanopyTile = { get value() { return canopyTile(planet); } };
      uniforms.uStand = { get value() { return desc.stands?.map ?? emptyContact; } };
      uniforms.uStandU = { get value() { return desc.stands?.u ?? noStand; } };
      uniforms.uStandV = { get value() { return desc.stands?.v ?? noStand; } };
      uniforms.uStandRange = { get value() { return desc.stands?.range ?? noStand; } };
      uniforms.uTreesOut = { get value() { return desc.woods ? Math.max(desc.woods.standing,desc.woods.beyond) : 1600; } };
      // The ground of a wood rises to its crowns where the trees thin out: from
      // and to how far off it does, and where that is too fine to be seen again.
      const woodRise = new THREE.Vector4();
      uniforms.uWoodRise = { get value() {
        const { range } = desc.stands || { range: noStand }, reach = 4200 + (range.y - 4200) * range.x, beyond = desc.woods?.beyond || 0;
        return beyond ? woodRise.set(Math.max(0.32 * beyond, 2520), Math.max(0.88 * beyond, 4368), 18000, 34000) : woodRise.set(0.6 * reach, 1.04 * reach, 12000, 26000);
      } };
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
