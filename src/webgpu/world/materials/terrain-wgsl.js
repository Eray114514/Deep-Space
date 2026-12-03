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
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { SURFACE_LAYOUT, SURFACE_ATMOSPHERE_WGSL, SURFACE_LIGHTING_WGSL, surfaceLutUniforms } from './surface-atmosphere-wgsl.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';

// Material uniform block U, in declaration order (only what the program reads).
export const TERRAIN_LAYOUT = [
  ['diffuse', 'vec3f'], ['opacity', 'f32'], ['emissive', 'vec3f'], ['roughness', 'f32'],
  ['metalness', 'f32'], ['fog', 'f32'],
  ['uLandingPad', 'vec4f'], ['uLandingRadius', 'f32'],
  ['uTime', 'f32'], ['uSeaCausticK', 'f32'], ['uSeaAbsorption', 'vec3f'], ['uEarthLike', 'f32'],
  ['uSeaScatter', 'vec3f'], ['uDetailK', 'f32'],
  ['uTerrainViewToLocal', 'mat3x3f'], ['uTerrainDomains', 'array<vec4f, 14>'],
  ['uMacroK', 'f32'], ['uSnowK', 'f32'], ['uSnowLine', 'f32'], ['uSnowBand', 'f32'],
  ['uSnowColor', 'vec3f'], ['uSnowCap', 'f32'],
  ['uLandT', 'array<vec4f, 7>'], ['uLandC', 'array<vec3f, 7>'],
  ['uSeaT', 'array<vec4f, 7>'], ['uSeaC', 'array<vec3f, 7>'],
  ['uPlanetR', 'f32'], ['uLandN', 'f32'], ['uSeaN', 'f32'], ['uHasSea', 'f32'],
  ['uMeadowC', 'vec3f'], ['uT0', 'f32'],
  ['uRockC', 'vec3f'], ['uTSpan', 'f32'],
  ['uCanopySun', 'vec3f'], ['uTCurve', 'f32'],
  ['uCanopyC', 'vec3f'], ['uSeaDepthSpan', 'f32'],
  ['uForestC', 'vec3f'], ['uSlopeLo', 'f32'],
  ['uBlotchC', 'vec3f'], ['uSlopeHi', 'f32'],
  ['uStripeA', 'vec3f'], ['uStripeK', 'f32'],
  ['uStripeB', 'vec3f'], ['uExtraMode', 'f32'],
  ['uExtraC', 'vec3f'], ['uMistK', 'f32'],
  ['uMistColor', 'vec3f'], ['uMistH', 'f32'],
  ...SURFACE_LAYOUT,
];

const TEXTURES = [
  ['uDetailTex', 1], ['uGrassColor', 3], ['uGrassNormal', 5], ['uGrassOrm', 7],
  ['uRockColor', 9], ['uRockNormal', 11], ['uRockRoughness', 13],
  ['air_tOpticalDepth', 15], ['air_tMultipleScattering', 17],
];
const MACRO_TERRAIN_BINDING = 19;

const uniformStruct = 'struct TerrainUniforms {\n'
  + TERRAIN_LAYOUT.map(([name, type]) => `  ${name}: ${type},`).join('\n') + '\n}\n'
  + '@group(2) @binding(0) var<uniform> U: TerrainUniforms;\n'
  + TEXTURES.map(([name, binding]) => `@group(2) @binding(${binding}) var ${name}: texture_2d<f32>;\n`
    + `@group(2) @binding(${binding + 1}) var ${name}Sampler: sampler;`).join('\n') + '\n'
  + `@group(2) @binding(${MACRO_TERRAIN_BINDING}) var uMacroTerrainMap: texture_2d<f32>;\n`;

export const terrainWGSL = THREE_LIGHTING_WGSL + uniformStruct + /* wgsl */`
// ---- varyings read as globals by the helper functions, and the patch globals
var<private> gSnowW: f32 = 0.0;
var<private> gMeadow: f32 = 0.0;
var<private> gSlopeBreak: f32 = 0.0;
var<private> gPatch: f32 = 0.0;
var<private> gShoreWet: f32 = 0.0;
var<private> gSand: f32 = 0.0;
var<private> gSurfaceRoughness: f32 = 0.82;
${SURFACE_ATMOSPHERE_WGSL}

fn terrainDetailPosition() -> vec3f { return U.uTerrainViewToLocal * -vViewPosition; }

fn surfaceMaterialUv(p: vec3f, n: vec3f, domain: vec4f) -> vec2f {
  let an = abs(n);
  let q = p * domain.w + domain.xyz;
  if (an.x > an.y && an.x > an.z) { return q.yz; }
  if (an.y > an.z) { return q.zx; }
  return q.xy;
}
@diagnostic(off, derivative_uniformity)
fn triScanSample(tex: texture_2d<f32>, texSampler: sampler, q: vec3f, weights: vec3f, bend: vec2f, meanColor: vec3f) -> vec3f {
  let sampleColor = textureSample(tex, texSampler, q.yz + bend).rgb * weights.x
    + textureSample(tex, texSampler, q.zx + bend).rgb * weights.y
    + textureSample(tex, texSampler, q.xy + bend).rgb * weights.z;
  return sampleColor / max(meanColor, vec3f(0.02));
}
@diagnostic(off, derivative_uniformity)
fn triDetail(p: vec3f, w: vec3f, domain: vec4f, ch: i32) -> f32 {
  let q = p * domain.w + domain.xyz;
  let a = textureSample(uDetailTex, uDetailTexSampler, q.yz).rg;
  let b = textureSample(uDetailTex, uDetailTexSampler, q.zx).rg;
  let c = textureSample(uDetailTex, uDetailTexSampler, q.xy).rg;
  let m = a * w.x + b * w.y + c * w.z;
  return select(m.g, m.r, ch == 0);
}
fn terrainHash(pIn: vec3f) -> f32 {
  var p = fract(pIn * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
fn terrainField(p: vec3f) -> f32 {
  let cell = floor(p);
  let f = fract(p);
  let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(mix(terrainHash(cell), terrainHash(cell + vec3f(1.0, 0.0, 0.0)), w.x),
                 mix(terrainHash(cell + vec3f(0.0, 1.0, 0.0)), terrainHash(cell + vec3f(1.0, 1.0, 0.0)), w.x), w.y),
             mix(mix(terrainHash(cell + vec3f(0.0, 0.0, 1.0)), terrainHash(cell + vec3f(1.0, 0.0, 1.0)), w.x),
                 mix(terrainHash(cell + vec3f(0.0, 1.0, 1.0)), terrainHash(cell + vec3f(1.0, 1.0, 1.0)), w.x), w.y), w.z);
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

@vertex fn vs(
  @location(0) position: vec3f, @location(1) normal: vec3f, @location(2) aLocal: vec3f,
  @location(3) aMat: vec3f, @location(4) aSurfaceHeight: vec2f, @location(5) aExtra: vec4f,
  @location(6) aPositionDelta: vec3f, @location(7) aNormalDelta: vec3f, @location(8) aMatDelta: vec3f,
  @location(9) aExtraDelta: vec4f, @location(10) aLodMorph: f32,
) -> VOut {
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
@vertex fn vs_shadow(@location(0) position: vec3f, @location(2) aLocal: vec3f, @location(6) aPositionDelta: vec3f, @location(10) aLodMorph: f32) -> @builtin(position) vec4f {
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
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  let totalEmissiveRadiance = U.emissive;
  if (U.uSurfaceDepthOnly > 0.5) { return vec4f(0.0); }
  if (lights.cascadeCount > 0u && lights.cascadeDebug > 0u) {
    return vec4f(cascadeDebugColor(in.vDirectionalShadowCoord0), 1.0);
  }
  initializeSurfaceCloudLighting(vLocalPos);
  initializeSurfaceMedium(vLocalPos);
  {
    // ---- the palette, per-pixel: exact height & slope
    let nd = normalize(vLocalPos);
    var hgt = vSurfaceHeight;
    let slope = 1.0 - clamp(dot(normalize(vLocalNrm), nd), 0.0, 1.0);
    let vertexFieldFade = 1.0;
    let viewDist = length(vViewPosition);
    let coastFar = smoothstep(260000.0, 900000.0, viewDist) * U.uHasSea;
    let shoreBand = 1.0 - smoothstep(0.0, U.uTSpan * 0.03, abs(hgt - U.uT0));
    if (coastFar > 0.001 && shoreBand > 0.0) {
      let cq = vLocalPos / U.uPlanetR;
      let cn = (terrainField(cq * 97.0 + 1.3) - 0.5)
        + (terrainField(cq.yzx * 223.0 + 4.1) - 0.5) * 0.62
        + (terrainField(cq.zxy * 541.0 + 8.7) - 0.5) * 0.36;
      hgt += cn * U.uTSpan * 0.011 * coastFar * shoreBand;
    }
    let pixelMetres = max(length(dpdx(vLocalPos)), length(dpdy(vLocalPos)));
    var base: vec3f;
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
      if (U.uEarthLike != 0.0) {
        standField = terrainField(vLocalPos.zxy * 0.00052) * 0.6
          + terrainField(vLocalPos * 0.0031 + 3.7) * 0.4;
      }
      let chill = smoothstep(0.55, 0.92, abs(nd.y) + t * 0.5);
      var forestW = clamp(vExtra.x / 0.85, 0.0, 1.0);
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
      } else {
        base *= 0.86 + 0.28 * moisture;
        forestW *= 0.85;
      }
      base = mix(base, U.uForestC, forestW * 0.85 * vertexFieldFade);
      let canopyCover = U.uEarthLike * smoothstep(0.08, 0.88, vExtra.w + (standField - 0.5) * 0.42)
        * smoothstep(35.0, 310.0, viewDist);
      if (canopyCover > 0.001) {
        let sunTangent = U.uCanopySun - nd * dot(nd, U.uCanopySun);
        let groveFrame = mat3x3f(0.36, 0.48, -0.8, -0.8, 0.60, 0.0, 0.48, 0.64, 0.60);
        let groveP = groveFrame * vLocalPos * 0.012 + standField * vec3f(2.3, -3.1, 1.7);
        let grove = terrainField(groveP);
        let coarse = 1.0 - smoothstep(12.0, 68.0, pixelMetres);
        let q = groveFrame * groveP.yzx * 5.42 + grove * vec3f(-1.3, 1.6, 2.1);
        let crown = terrainField(q);
        let lit = crown - terrainField(q + groveFrame * (groveFrame * sunTangent).yzx * 0.58);
        let fine = 1.0 - smoothstep(2.5, 14.0, pixelMetres);
        let gaps = mix(0.84, 0.42 + 0.58 * smoothstep(0.18, 0.58, grove), coarse);
        let shoulders = grove - terrainField(groveP + groveFrame * sunTangent * 0.264);
        let sunlight = smoothstep(-0.01, 0.30, dot(nd, U.uCanopySun)) * vMat.z;
        let leaves = U.uCanopyC * max(0.22, 0.88 + (standField - 0.5) * 0.85
          + coarse * ((grove - 0.5) * 1.1 + shoulders * 1.2 * sunlight)
          + fine * ((crown - 0.5) * 0.86 + lit * 1.6 * sunlight));
        base = mix(base, leaves, canopyCover * gaps);
      }
      base = mix(base, U.uBlotchC, vExtra.y * vertexFieldFade);
      if (U.uStripeK > 0.001) {
        base = mix(base,
          mix(U.uStripeA, U.uStripeB, vExtra.z), U.uStripeK * vertexFieldFade);
      }
      if (U.uExtraMode > 2.5) {
        base *= 1.0 + (vExtra.w - 0.5) * 0.2 * vertexFieldFade;
      } else if (U.uExtraMode > 0.5) {
        base = mix(base, U.uExtraC, vExtra.w * vertexFieldFade);
      }
      base = mix(base, U.uRockC, smoothstep(U.uSlopeLo, U.uSlopeHi, slope)
        * mix(0.18, 1.0, vertexFieldFade));
    }
    if (!(U.uHasSea > 0.5 && hgt < U.uT0)) {
      // ---- ground mottle from 30 m to 3 km
      let mA = terrainField(vLocalPos.zxy * 0.00041 + 5.3);
      let meadow = gMeadow * (1.0 - smoothstep(0.22, 0.82, vExtra.w))
        * (1.0 - smoothstep(18.0, 110.0, pixelMetres));
      let exposed = U.uEarthLike * smoothstep(0.095, 0.34, slope);
      let fadeB = 1.0 - smoothstep(60000.0, 160000.0, viewDist);
      let fadeC = 1.0 - smoothstep(14000.0, 40000.0, viewDist);
      let fadeD = 1.0 - smoothstep(3000.0, 9000.0, viewDist);
      // Finer bands vanish at orbital distances. Keep their evaluations
      // wherever the resolved grass or exposed rock still samples them.
      var mB = 0.5;
      var mC = 0.5;
      var mD = 0.5;
      if (fadeB > 0.0 || meadow > 0.001 || exposed > 0.001) {
        mB = terrainField(vLocalPos * 0.0019 + mA * 2.0);
        if (fadeC > 0.0 || meadow > 0.001 || exposed > 0.001) {
          mC = terrainField(vLocalPos.yzx * 0.0083 + mB * 1.5);
        }
      }
      if (fadeD > 0.0 || meadow > 0.001) { mD = terrainField(vLocalPos * 0.034 + 1.7); }
      let mottle = (mA - 0.5) * 0.9 + (mB - 0.5) * 0.7 * fadeB
        + (mC - 0.5) * 0.5 * fadeC + (mD - 0.5) * 0.35 * fadeD;
      let lean = mix(vec3f(1.04, 1.0, 0.90), vec3f(0.86, 1.0, 0.92), clamp(mottle + 0.5, 0.0, 1.0));
      base *= mix(vec3f(1.0), lean, 0.42) * (1.0 + mottle * 0.30);
      if (meadow > 0.001) {
        let groundN = normalize(vLocalNrm);
        let slopeAng = sqrt(max(0.0, slope * (2.0 - slope)));
        let poleward = (vec3f(0.0, 1.0, 0.0) - nd * nd.y) * sign(nd.y);
        let exposure = -dot(groundN, poleward);
        let dryBank = smoothstep(0.36, 0.72,
          mB * 0.30 + mC * 0.42 + mD * 0.28 + exposure * 0.32);
        let rel = terrainDetailPosition();
        var weights = pow(abs(groundN), vec3f(6.0));
        weights /= max(dot(weights, vec3f(1.0)), 1e-5);
        let uv = rel * U.uTerrainDomains[12].w + U.uTerrainDomains[12].xyz;
        let broadUv = rel * U.uTerrainDomains[13].w + U.uTerrainDomains[13].xyz;
        let grassMean = max(textureSampleLevel(uGrassColor, uGrassColorSampler, vec2f(0.5), 12.0).rgb, vec3f(0.02));
        let rockMean = max(textureSampleLevel(uRockColor, uRockColorSampler, vec2f(0.5), 12.0).rgb, vec3f(0.02));
        let swardScan = clamp(triScanSample(uGrassColor, uGrassColorSampler, uv, weights,
          vec2f(mC, mD) * 0.46, grassMean), vec3f(0.32), vec3f(1.85));
        let heathScan = clamp(triScanSample(uGrassColor, uGrassColorSampler, -broadUv.zyx, weights.zyx,
          vec2f(mB, mC) * 0.73, grassMean), vec3f(0.36), vec3f(1.75));
        let fibre = dot(swardScan, vec3f(0.2126, 0.7152, 0.0722));
        let breaks = dot(heathScan, vec3f(0.2126, 0.7152, 0.0722));
        let tuft = triDetail(rel, weights, U.uTerrainDomains[5], 0);
        let sunTangent = U.uCanopySun - nd * dot(nd, U.uCanopySun);
        let shoulder = tuft - triDetail(rel + sunTangent * 3.2, weights, U.uTerrainDomains[5], 0);
        let resolved = 1.0 - smoothstep(2.5, 28.0, pixelMetres);
        let lit = smoothstep(0.01, 0.3, dot(groundN, U.uCanopySun)) * vMat.z;
        let lush = mix(base, U.uMeadowC * vec3f(0.78, 0.94, 0.80), 0.76);
        let drySward = mix(lush, U.uMeadowC * vec3f(1.24, 1.08, 0.68), 0.58);
        let swardTex = mix(vec3f(1.0), swardScan, 0.55) * mix(vec3f(1.0), heathScan, 0.35);
        var sward = mix(lush, drySward, smoothstep(0.12, 0.95,
          dryBank * 0.72 + (breaks - 0.85) * 0.55));
        sward *= swardTex * (0.68 + 0.32 * clamp(fibre, 0.4, 1.7))
          * (0.78 + 0.22 * clamp(breaks, 0.4, 1.6));
        sward *= 1.0 + resolved * (0.24 * (tuft - 0.5) + 0.70 * shoulder * lit);
        let slopeBreak = smoothstep(0.11, 0.30,
          slopeAng + (1.0 - breaks) * 0.12 + (dryBank - 0.5) * 0.08);
        gSlopeBreak = slopeBreak * meadow;
        let rockScan = clamp(triScanSample(uRockColor, uRockColorSampler, -uv.zyx + vec3f(0.37, 0.71, 0.19), weights.zyx,
          vec2f(mD, mB) * 0.35, rockMean), vec3f(0.32), vec3f(1.85));
        let slopeSoil = mix(U.uRockC * vec3f(0.95, 0.92, 0.86),
          base * vec3f(0.74, 0.68, 0.56), 0.35) * mix(vec3f(1.0), rockScan, 0.78);
        sward = mix(sward, slopeSoil, slopeBreak * 0.68);
        base = mix(base, sward, meadow);
      }
      if (exposed > 0.001) {
        let bedding = hgt + 95.0 * mA + 37.0 * mB;
        let seam = terrainField(vec3f(bedding * 0.021, mA * 1.4, 11.7));
        var layers = smoothstep(0.29, 0.7, seam) - 0.5;
        layers *= 1.0 - smoothstep(12.0, 70.0, pixelMetres);
        let shale = mix(vec3f(0.64, 0.70, 0.74), vec3f(1.16, 1.09, 0.97), mC);
        base *= mix(vec3f(1.0), shale * (0.92 + 0.52 * layers), exposed);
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
      let sand = U.uLandC[0] * vec3f(1.05, 1.01, 0.91) * (0.82 + gravel * 0.36);
      let outcrop = U.uRockC * (0.60 + 0.54 * gravel);
      base = mix(base, mix(sand, outcrop, rocky), strand * 0.86);
    }
    diffuseColor = vec4f(base, diffuseColor.a);

    // ---- baked ray-marched sun shadows
    diffuseColor = vec4f(mix(diffuseColor.rgb * vec3f(0.78, 0.82, 0.9),
      diffuseColor.rgb, vMat.z), diffuseColor.a);

    // ---- micro grain, biome-styled (gated by resolved camera distance)
    var w = pow(abs(normalize(vLocalNrm)), vec3f(4.0));
    w /= max(w.x + w.y + w.z, 1e-5);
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
        let cRef = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(nd.y) < 0.9);
        let cT = normalize(cross(cRef, nd));
        let cB = cross(nd, cT);
        let relP = terrainDetailPosition() + U.uCanopySun * (subDepth * 0.24);
        let cp = vec2f(dot(relP, cT), dot(relP, cB)) * 0.62;
        let ct = U.uTime * 1.15;
        let w1 = cp + vec2f(sin(cp.y * 0.7 + ct * 0.8), cos(cp.x * 0.7 - ct * 0.65)) * 0.85;
        let w2 = mat2x2f(0.82, -0.57, 0.57, 0.82) * cp * 1.38
          + vec2f(cos(cp.y * 0.9 - ct * 0.95), sin(cp.x * 0.85 + ct * 0.72)) * 0.75;
        let g1 = abs(sin(w1.x + ct * 0.5) + cos(w1.y - ct * 0.42));
        let g2 = abs(sin(w2.x - ct * 0.62) + cos(w2.y + ct * 0.54));
        let net1 = pow(clamp(1.0 - g1 * 0.62, 0.0, 1.0), 4.0);
        let net2 = pow(clamp(1.0 - g2 * 0.62, 0.0, 1.0), 4.0);
        let causticWeb = clamp((net1 * 0.85 + net2 * 0.75 + net1 * net2 * 1.4), 0.0, 1.6)
          * (1.0 - smoothstep(0.9, 8.5, pixelMetres));
        let causticSpectral = depthAtten / max(max(depthAtten.r, max(depthAtten.g, depthAtten.b)), 0.08);
        let causticTint = mix(causticSpectral, vec3f(1.0, 0.98, 0.92), exp(-subDepth * 0.22));
        diffuseColor = vec4f(diffuseColor.rgb * mix(1.0, 0.62 + causticWeb * 1.15 * U.uSeaCausticK, clamp(causticMask, 0.0, 0.94)), diffuseColor.a);
        diffuseColor = vec4f(diffuseColor.rgb + causticTint * causticWeb * causticMask * U.uSeaCausticK * 0.85, diffuseColor.a);
      }
    }
    let grainNear = 1.0 - smoothstep(2500.0, 9500.0, viewDist);
    if (grainNear > 0.001) {
      let grain = (triDetail(terrainDetailPosition(), w, U.uTerrainDomains[5], 0) - 0.5)
                + (triDetail(terrainDetailPosition(), w, U.uTerrainDomains[6], 1) - 0.5) * 0.8;
      let strat = textureSample(uDetailTex, uDetailTexSampler, vec2f(vSurfaceHeight * 0.055, 0.31)).r - 0.5;
      var d = mix(grain, grain * 0.5 + strat * 1.15,
        vMat.x * vertexFieldFade);
      if (vMat.y > 0.002) {
        d += (triDetail(terrainDetailPosition(), w, U.uTerrainDomains[7], 0) - 0.5)
          * vMat.y * vertexFieldFade * 0.75;
      }
      diffuseColor = vec4f(diffuseColor.rgb * (1.0 + d * U.uDetailK * grainNear), diffuseColor.a);
    }

    let pbrNear = 1.0 - smoothstep(70.0, 720.0, viewDist);
    if (pbrNear > 0.001) {
      let pbrRock = max(smoothstep(U.uSlopeLo, U.uSlopeHi, slope), gSlopeBreak * 0.7);
      let pbrUv = surfaceMaterialUv(terrainDetailPosition(), normalize(vLocalNrm), U.uTerrainDomains[10]);
      let pbrRockUv = surfaceMaterialUv(terrainDetailPosition(), normalize(vLocalNrm), U.uTerrainDomains[11]);
      let grassMean = max(textureSampleLevel(uGrassColor, uGrassColorSampler, vec2f(0.5), 12.0).rgb, vec3f(0.02));
      let rockMean = max(textureSampleLevel(uRockColor, uRockColorSampler, vec2f(0.5), 12.0).rgb, vec3f(0.02));
      let pbrGrass = textureSample(uGrassColor, uGrassColorSampler, pbrUv).rgb / grassMean;
      let pbrStone = textureSample(uRockColor, uRockColorSampler, pbrRockUv).rgb / rockMean;
      let pbrGrass2 = textureSample(uGrassColor, uGrassColorSampler, vec2f(pbrUv.y, -pbrUv.x) * 0.31 + vec2f(0.37, 0.71)).rgb / grassMean;
      let pbrStone2 = textureSample(uRockColor, uRockColorSampler, vec2f(-pbrRockUv.y, pbrRockUv.x) * 0.27 + vec2f(0.13, 0.52)).rgb / rockMean;
      let pbrSample = mix(pbrGrass * (0.55 + 0.45 * pbrGrass2), pbrStone * (0.6 + 0.4 * pbrStone2), pbrRock);
      let pbrLum = dot(pbrSample, vec3f(0.2126, 0.7152, 0.0722));
      var pbrStructure = mix(vec3f(pbrLum), pbrSample, 0.25 + U.uEarthLike * 0.45);
      pbrStructure = clamp(pbrStructure, vec3f(0.25), vec3f(2.2));
      let meadowNear = gMeadow * (1.0 - gSand) * (1.0 - gSlopeBreak * 0.8)
        * (1.0 - smoothstep(18.0, 62.0, viewDist));
      let swardBase = mix(diffuseColor.rgb, U.uMeadowC * 0.68, 0.42)
        * mix(vec3f(1.0), pbrStructure, 0.62);
      diffuseColor = vec4f(diffuseColor.rgb * mix(vec3f(1.0), mix(pbrStructure, vec3f(0.83 + 0.17 * pbrLum), gSand),
        pbrNear * 0.85 * (1.0 - meadowNear * 0.65)), diffuseColor.a);
      diffuseColor = vec4f(mix(diffuseColor.rgb, swardBase, meadowNear * 0.65), diffuseColor.a);
      let grassOrm = textureSample(uGrassOrm, uGrassOrmSampler, pbrUv).rgb;
      let scanAo = mix(grassOrm.r, 1.0, pbrRock * 0.55);
      diffuseColor = vec4f(diffuseColor.rgb * mix(1.0, mix(0.68, 1.04, scanAo), pbrNear * (1.0 - gSand * 0.75) * 0.72), diffuseColor.a);
      gSurfaceRoughness = mix(grassOrm.g,
        textureSample(uRockRoughness, uRockRoughnessSampler, pbrRockUv).r, pbrRock);
    }

    // ---- continental-scale tint drift: dry-brown swathes
    let macro_ = terrainRegionalField(vLocalPos) * 2.0 - 1.0;
    let mw = clamp(macro_ * 1.5 + 0.5, 0.0, 1.0) * U.uMacroK;
    diffuseColor = vec4f(diffuseColor.rgb * mix(vec3f(1.0), vec3f(1.04, 0.99, 0.90), mw), diffuseColor.a);
    diffuseColor = vec4f(diffuseColor.rgb * (1.0 + macro_ * 0.48 * U.uMacroK), diffuseColor.a);

    // ---- mid-scale patchiness (~100-500 m)
    let patchNear = 1.0 - smoothstep(1800.0, 10000.0, viewDist);
    if (patchNear > 0.001) {
      let pch = (triDetail(terrainDetailPosition(), w, U.uTerrainDomains[8], 1)
                 + triDetail(terrainDetailPosition(), w, U.uTerrainDomains[9], 0) - 1.0) * patchNear;
      gPatch = pch;
      diffuseColor = vec4f(diffuseColor.rgb * (1.0 + pch * (0.30 + 0.20 * vMat.z) * (0.5 + U.uMacroK)), diffuseColor.a);
      diffuseColor = vec4f(mix(diffuseColor.rgb,
        diffuseColor.rgb * vec3f(0.88, 0.97, 0.92),
        clamp(-pch * 1.8, 0.0, 0.5) * U.uMacroK), diffuseColor.a);
    }

    // ---- per-pixel snowline: crisp caps from orbit
    if (U.uSnowK > 0.5) {
      let lat = abs(nd.y) + (textureSample(uDetailTex, uDetailTexSampler, nd.xz * 2.0 + nd.y).r - 0.5) * 0.12;
      let sl = U.uSnowLine * (1.0 - 0.65 * smoothstep(0.45, 0.95, lat));
      let snowH = hgt + (terrainField(vLocalPos * 0.00075 + 2.9) - 0.5) * U.uSnowBand * 2.6
        + (terrainField(vLocalPos.zxy * 0.0052) - 0.5) * U.uSnowBand * 1.1;
      var sw = smoothstep(sl, sl + U.uSnowBand * 0.55, snowH);
      sw = max(sw, smoothstep(U.uSnowCap, U.uSnowCap + 0.07, lat));
      sw *= 1.0 - smoothstep(0.2, 0.42, slope) * 0.9;
      diffuseColor = vec4f(mix(diffuseColor.rgb, U.uSnowColor, sw), diffuseColor.a);
      gSnowW = sw;
    }
  }
  var roughnessFactor = U.roughness;
  // snow glints, damp hollows go faintly glossy, dry rises stay matte
  roughnessFactor = clamp(roughnessFactor - gSnowW * 0.34
    - gShoreWet * 0.38 + gPatch * 0.12, 0.24, 1.0);
  let pbrNearRough = 1.0 - smoothstep(70.0, 720.0, length(vViewPosition));
  roughnessFactor = mix(roughnessFactor, clamp(gSurfaceRoughness, 0.38, 1.0), pbrNearRough * 0.35);
  let metalnessFactor = U.metalness;
  var normal = normalize(in.vNormal);
  let nonPerturbedNormal = normal;
  {
    normal = normalize(normal);
    let viewDistNrm = length(vViewPosition);
    let pixelMetresNrm = max(length(dpdx(vLocalPos)), length(dpdy(vLocalPos)));
    let normalVertexFieldFade = 1.0 - smoothstep(4500.0, 24000.0, viewDistNrm);
    if (normalVertexFieldFade > 0.001) {
      let locN = normalize(vLocalNrm);
      let refAxis = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(locN.y) < 0.9);
      let locT = normalize(cross(refAxis, locN));
      let locB = cross(locN, locT);
      var wN = pow(abs(locN), vec3f(4.0));
      wN /= max(wN.x + wN.y + wN.z, 1e-5);
      let detailPos = terrainDetailPosition();
      var gx = triDetail(detailPos + locT * 0.35, wN, U.uTerrainDomains[6], 1)
             - triDetail(detailPos - locT * 0.35, wN, U.uTerrainDomains[6], 1);
      var gy = triDetail(detailPos + locB * 0.35, wN, U.uTerrainDomains[6], 1)
             - triDetail(detailPos - locB * 0.35, wN, U.uTerrainDomains[6], 1);
      // Mid-altitude turf swells & erosion micro-topography (26..110 m).
      let grainMid = 1.0 - smoothstep(14.0, 110.0, pixelMetresNrm);
      if (grainMid > 0.001) {
        gx += (triDetail(detailPos + locT * 1.8, wN, U.uTerrainDomains[5], 0)
             - triDetail(detailPos - locT * 1.8, wN, U.uTerrainDomains[5], 0)) * 1.35 * grainMid;
        gy += (triDetail(detailPos + locB * 1.8, wN, U.uTerrainDomains[5], 0)
             - triDetail(detailPos - locB * 1.8, wN, U.uTerrainDomains[5], 0)) * 1.35 * grainMid;
      }
      let scanNear = 1.0 - smoothstep(35.0, 420.0, viewDistNrm);
      let swardScanNear = (1.0 - smoothstep(10.0, 65.0, pixelMetresNrm)) * U.uEarthLike;
      if (scanNear > 0.001 || swardScanNear > 0.001) {
        let ndPbr = normalize(vLocalPos);
        let slopePbr = 1.0 - clamp(dot(locN, ndPbr), 0.0, 1.0);
        let rockPbr = max(smoothstep(U.uSlopeLo, U.uSlopeHi, slopePbr), gSlopeBreak * 0.7);
        if (scanNear > 0.001) {
          let uvPbr = surfaceMaterialUv(detailPos, locN, U.uTerrainDomains[10]);
          let uvRockPbr = surfaceMaterialUv(detailPos, locN, U.uTerrainDomains[11]);
          let grassN = textureSample(uGrassNormal, uGrassNormalSampler, uvPbr).xy * 2.0 - 1.0;
          let rockN = textureSample(uRockNormal, uRockNormalSampler, uvRockPbr).xy * 2.0 - 1.0;
          let scanN = mix(grassN, rockN, rockPbr);
          gx += scanN.x * scanNear * 0.36;
          gy += scanN.y * scanNear * 0.36;
        }
        if (swardScanNear > 0.001) {
          let uvSward = surfaceMaterialUv(detailPos, locN, U.uTerrainDomains[12]);
          let sGrassN = textureSample(uGrassNormal, uGrassNormalSampler, uvSward).xy * 2.0 - 1.0;
          let sRockN = textureSample(uRockNormal, uRockNormalSampler, vec2f(-uvSward.y, uvSward.x) + vec2f(0.37, 0.71)).xy * 2.0 - 1.0;
          let sScanN = mix(sGrassN, sRockN, rockPbr);
          gx += sScanN.x * swardScanNear * 0.30;
          gy += sScanN.y * swardScanNear * 0.30;
        }
      }
      let localPerturb = (locT * gx + locB * gy) * U.uDetailK
        * normalVertexFieldFade
        * (1.7 + vMat.x * normalVertexFieldFade * 1.5);
      normal = normalize(normal + localPerturb * U.uTerrainViewToLocal);
    }
  }
  var material: PhysicalMaterial;
  material.diffuseColor = diffuseColor.rgb;
  material.diffuseContribution = diffuseColor.rgb * (1.0 - metalnessFactor);
  material.metalness = metalnessFactor;
  let dxy = max(abs(dpdx(nonPerturbedNormal)), abs(dpdy(nonPerturbedNormal)));
  let geometryRoughness = max(max(dxy.x, dxy.y), dxy.z);
  material.roughness = max(roughnessFactor, 0.0525); material.roughness += geometryRoughness;
  material.roughness = min(material.roughness, 1.0);
  material.specularColor = vec3f(0.04);
  material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);
  material.specularF90 = 1.0;

${SURFACE_LIGHTING_WGSL}
  diffuseColor.a = 1.0;
  var fragColor = vec4f(outgoingLight, diffuseColor.a);
  // linearToOutputTexel: identity into the linear HDR frame target.
  {
    // valley mist: haze pools in the low country and thickens with distance
    let mist = U.uMistK
      * smoothstep(U.uMistH, 0.0, vSurfaceHeight - U.uT0)
      * (1.0 - exp(-vFogDepth * 3.2e-4));
    fragColor = vec4f(mix(fragColor.rgb, U.uMistColor, clamp(mist, 0.0, 0.6)), fragColor.a);
  }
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
export function portTerrainMaterial(material /* , planet */) {
  if (!material?.isMeshStandardMaterial) return material;
  const emissive = new THREE.Color();
  const landingPad = new THREE.Vector4(0, 0, 0, 0);
  const landingRadius = { value: 0 };
  const desc = {
    landingPad, landingRadius,
    terrainCaster: true,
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
      ...TEXTURES.map(([uniform, binding]) => ({ binding, uniform, kind: '2d', sampler: { binding: binding + 1 } })),
      { binding: MACRO_TERRAIN_BINDING, uniform: 'uMacroTerrainMap', kind: '2d' },
    ],
    firstDrawRequired: true,
    chunkBundles: true,
    phase: 'opaque',
    state: { cullMode: CULL[material.side] ?? 'back' },
    shadowVertex: 'vs_shadow',
    onCompile(mat, renderer) {
      const shader = runOnBeforeCompile(mat, renderer);
      const uniforms = { ...shader.uniforms };
      uniforms.uLandingPad = { value: landingPad };
      uniforms.uLandingRadius = landingRadius;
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
