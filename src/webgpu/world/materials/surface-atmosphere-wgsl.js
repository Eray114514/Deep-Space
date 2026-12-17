// Shared translation of the active surface-atmosphere.js patch (SURFACE_CLOUD_MEDIUM 0).
// The caller supplies U, the two air LUTs and uMacroTerrainMap. Both materials
// set vLocalPos and vViewPosition before evaluating the per-fragment medium.
import * as THREE from 'three/webgpu';

export const SURFACE_LAYOUT = [
  ['air_uBetaRayleigh', 'vec3f'], ['air_uMultipleEnabled', 'f32'],
  ['air_uBetaMieExtinction', 'vec3f'], ['air_uEnabled', 'f32'],
  ['air_uBetaOzone', 'vec3f'], ['air_uGroundR', 'f32'],
  ['air_uGroundAlbedo', 'vec3f'], ['air_uTopAltitude', 'f32'],
  ['air_uSunDirection0', 'vec3f'], ['air_uRayleighScaleHeight', 'f32'],
  ['air_uSunColor0', 'vec3f'], ['air_uMieScaleHeight', 'f32'],
  ['air_uSunDirection1', 'vec3f'], ['air_uOzoneHalfWidth', 'f32'],
  ['air_uSunColor1', 'vec3f'], ['air_uDensityScale', 'f32'],
  ['air_uMoonDirection', 'vec3f'], ['air_uSunEnergy0', 'f32'],
  ['air_uMoonColor', 'vec3f'], ['air_uSunEnergy1', 'f32'],
  ['air_uRadianceScale', 'f32'], ['air_uMoonEnergy', 'f32'], ['air_uNightSkyEnergy', 'f32'],
  ['air_uSunShadowPreTransmitted', 'f32'],
  ['uLocalStarCount', 'i32'], ['uLocalOccluderCount', 'i32'],
  ['uLocalStars', 'array<vec4f, 2>'], ['uLocalOccluders', 'array<vec4f, 16>'],
  ['uRingNormal', 'vec3f'], ['uRingShadowEnabled', 'f32'],
  ['uRingParams', 'vec4f'],
  ['uRingGaps', 'vec3f'], ['uSurfaceCloudEnabled', 'f32'],
  ['uSurfaceViewToLocal', 'mat3x3f'],
  ['uSurfaceDepthOnly', 'f32'], ['uMacroTerrainRange', 'f32'], ['uMacroBodyR', 'f32'],
];

export const SURFACE_ATMOSPHERE_WGSL = /* wgsl */`
var<private> vViewPosition: vec3f;
var<private> vLocalPos: vec3f;
var<private> surfaceCloudSunT: vec2f = vec2f(1.0);
var<private> gStarDir0: vec3f = vec3f(0.0, 1.0, 0.0);
var<private> gStarDir1: vec3f = vec3f(0.0, 1.0, 0.0);
var<private> gStarVis0: f32 = 1.0;
var<private> gStarVis1: f32 = 1.0;
var<private> gStarTrans0: vec3f = vec3f(1.0);
var<private> gStarTrans1: vec3f = vec3f(1.0);
var<private> gFallbackSunTrans: vec3f = vec3f(1.0);
// How much of the sun the surface's own relief lets through at this pixel:
// a material that marches its height map writes it, the rest leave it at 1.
var<private> gSunContact: f32 = 1.0;
// x is the primary sun's regional visibility, y is residency. Oceans,
// other suns and uncovered regions retain the planetary horizon.
var<private> gRidgeSun: vec2f = vec2f(1.0,0.0);
var<private> gRidgeDirection: vec3f = vec3f(0.0);

// Driver atan/acos approximations can shift steep regional terrain by metres.
// Reduce atan to |x| <= tan(pi/8), then use the convergent odd series.
fn weatherAtan2(y: f32, x: f32) -> f32 {
  let a = abs(vec2f(x, y));
  let ratio = min(a.x, a.y) / max(max(a.x, a.y), 1e-30);
  let reduce = ratio > 0.414213562373095;
  let t = select(ratio, (ratio - 1.0) / (ratio + 1.0), reduce);
  let z = t * t;
  var angle = t * (1.0 + z * (-1.0 / 3.0 + z * (1.0 / 5.0 + z * (-1.0 / 7.0 + z * (1.0 / 9.0
    + z * (-1.0 / 11.0 + z * (1.0 / 13.0 + z * (-1.0 / 15.0 + z * (1.0 / 17.0 + z * (-1.0 / 19.0))))))))));
  if (reduce) { angle += 0.7853981633974483; }
  if (a.y > a.x) { angle = 1.5707963267948966 - angle; }
  if (x < 0.0) { angle = 3.141592653589793 - angle; }
  return select(angle, -angle, y < 0.0);
}
fn weatherAtlasUV(direction: vec3f) -> vec2f {
  let d = normalize(direction);
  // Longitude is undefined at the poles; use the same meridian on CPU/GPU.
  var u: f32;
  if (dot(d.xz, d.xz) < 1e-12) { u = 0.5; } else { u = 0.5 + weatherAtan2(-d.z, -d.x) * 0.15915494309189535; }
  return vec2f(u,
    weatherAtan2(length(d.xz), d.y) * 0.3183098861837907);
}
fn weatherAtlasSample(atlas: texture_2d<f32>, direction: vec3f) -> vec4f {
  let size = vec2i(textureDimensions(atlas, 0));
  let p = weatherAtlasUV(direction) * vec2f(size) - 0.5;
  let cell = vec2i(floor(p));
  let f = fract(p);
  let x0 = (cell.x % size.x + size.x) % size.x;
  let x1 = (x0 + 1) % size.x;
  let y0 = clamp(cell.y, 0, size.y - 1);
  let y1 = clamp(cell.y + 1, 0, size.y - 1);
  return mix(mix(textureLoad(atlas, vec2i(x0, y0), 0), textureLoad(atlas, vec2i(x1, y0), 0), f.x),
    mix(textureLoad(atlas, vec2i(x0, y1), 0), textureLoad(atlas, vec2i(x1, y1), 0), f.x), f.y);
}

// ---- atmosphere transport (air_ prefixed copy of atmosphere-transport-glsl)
@diagnostic(off, derivative_uniformity)
fn air_sunlightOpticalDepth(altitude: f32, radialCosine: f32) -> vec4f {
  let uv = vec2f(sign(radialCosine) * sqrt(abs(radialCosine)) * 0.5 + 0.5,
    sqrt(max(altitude / U.air_uTopAltitude, 0.0)));
  let size = vec2f(256.0, 96.0);
  let sampleUv = (clamp(uv, vec2f(0.0), vec2f(1.0)) * (size - 1.0) + 0.5) / size;
  return textureSample(air_tOpticalDepth, air_tOpticalDepthSampler, sampleUv);
}
@diagnostic(off, derivative_uniformity)
fn air_multipleRadiance(altitude: f32, mu: f32) -> vec3f {
  if (U.air_uMultipleEnabled < 0.5) { return vec3f(0.0); }
  let uv = vec2f(mu * 0.5 + 0.5, sqrt(clamp(altitude / U.air_uTopAltitude, 0.0, 1.0)));
  return textureSample(air_tMultipleScattering, air_tMultipleScatteringSampler, (uv * 31.0 + 0.5) / 32.0).rgb;
}
fn air_solarHorizonClearance(position: vec3f, sunDirection: vec3f) -> f32 {
  let radius = max(length(position), U.air_uGroundR);
  let horizonMu = -sqrt(max(0.0, 1.0 - (U.air_uGroundR / radius) * (U.air_uGroundR / radius)));
  return dot(position / radius, sunDirection) - horizonMu;
}

// ---- stellar occlusion (STELLAR_UNION_OCCLUSION 0)
fn stellarDiscVisibility(starRadius: f32, blockerRadius: f32, separation: f32) -> f32 {
  if (separation >= starRadius + blockerRadius) { return 1.0; }
  if (blockerRadius >= separation + starRadius) { return 0.0; }
  if (starRadius >= separation + blockerRadius) {
    return 1.0 - (blockerRadius * blockerRadius) / (starRadius * starRadius);
  }
  let r = starRadius; let s = blockerRadius; let d = max(separation, 1e-12);
  let a = acos(clamp((d * d + r * r - s * s) / (2.0 * d * r), -1.0, 1.0));
  let b = acos(clamp((d * d + s * s - r * r) / (2.0 * d * s), -1.0, 1.0));
  let area = r * r * a + s * s * b - 0.5 * sqrt(max(0.0,
    (-d + r + s) * (d + r - s) * (d - r + s) * (d + r + s)));
  return clamp(1.0 - area / (3.141592653589793 * r * r), 0.0, 1.0);
}
fn localStellarVisibility(position: vec3f, direction: vec3f) -> f32 {
  if (U.uLocalStarCount == 0 || U.uLocalOccluderCount == 0) { return 1.0; }
  var star = 0;
  if (U.uLocalStarCount > 1 && dot(normalize(U.uLocalStars[1].xyz), direction)
    > dot(normalize(U.uLocalStars[0].xyz), direction)) { star = 1; }
  let delta = U.uLocalStars[star].xyz - position;
  let distance = length(delta); let starAngle = asin(clamp(U.uLocalStars[star].w / distance, 0.0, 0.9999));
  let sun = delta / distance;
  if (U.uLocalOccluderCount == 1) {
    let v = U.uLocalOccluders[0].xyz - position;
    let d = length(v); let along = dot(v, sun); let radius = U.uLocalOccluders[0].w;
    if (d <= radius) { return 0.0; }
    if (along <= 0.0 || along >= distance) { return 1.0; }
    let angle = asin(clamp(radius / d, 0.0, 0.9999));
    let separation = acos(clamp(dot(v / d, sun), -1.0, 1.0));
    if (starAngle < 1e-8) { return step(angle, separation); }
    return stellarDiscVisibility(starAngle, angle, separation);
  }
  return 1.0;
}

// ---- ring shadow
fn ringShadowTransmission(localPos: vec3f, lightDir: vec3f) -> f32 {
  if (U.uRingShadowEnabled < 0.5) { return 1.0; }
  let denom = dot(lightDir, U.uRingNormal);
  if (abs(denom) < 1e-4) { return 1.0; }
  let t = -dot(localPos, U.uRingNormal) / denom;
  if (t <= 0.0) { return 1.0; }
  let hit = localPos + lightDir * t;
  let r = length(hit);
  let span = max(U.uRingParams.y - U.uRingParams.x, 1.0);
  let u = (r - U.uRingParams.x) / span;
  if (u < -0.025 || u > 1.025) { return 1.0; }
  let penU = clamp(t * 0.0045 / span, 0.004, 0.022);
  let innerEdge = smoothstep(-penU, 0.045 + penU, u);
  let mainOuterEdge = 1.0 - smoothstep(0.905 - penU, 0.942 + penU, u);
  let crepe = smoothstep(0.0, 0.06, u) * (1.0 - smoothstep(0.19, 0.24, u)) * 0.28;
  let bRing = smoothstep(0.17, 0.24, u) * (1.0 - smoothstep(U.uRingGaps.x - 0.028 - penU, U.uRingGaps.x, u)) * 0.96;
  let aRing = smoothstep(U.uRingGaps.x + 0.012, U.uRingGaps.x + 0.048 + penU, u) * mainOuterEdge * 0.72;
  let df = (u - 0.968) / (0.0075 + penU * 0.7);
  let fRing = exp(-df * df) * 0.52;
  let s1 = U.uRingParams.w * 62.8318;
  let r1 = 0.5 + 0.5 * sin(u * 34.0 + s1);
  let r2 = 0.5 + 0.5 * sin(u * 89.0 - s1 * 1.73 + r1 * 1.4);
  let ringlets = 0.74 + 0.22 * r1 + 0.14 * r2 * (1.0 - smoothstep(0.006, 0.022, penU));
  let d1 = (u - U.uRingGaps.x) / (0.028 + penU * 0.85);
  let cassiniGap = 1.0 - 0.93 * exp(-d1 * d1);
  let d2 = (u - U.uRingGaps.y) / (0.011 + penU * 0.85);
  let enckeGap = 1.0 - 0.88 * exp(-d2 * d2);
  let density = ((crepe + bRing + aRing) * ringlets * cassiniGap * enckeGap + fRing) * innerEdge;
  let tau = clamp(density * (0.48 + U.uRingParams.z * 0.92), 0.0, 1.35);
  let softEdge = smoothstep(-0.02, 0.01, u) * (1.0 - smoothstep(0.99, 1.02, u));
  let slant = clamp(1.0 / max(abs(denom), 0.28), 1.0, 2.2);
  let trans = clamp(exp(-tau * 1.18 * slant), 0.14, 1.0);
  return mix(1.0, trans, softEdge);
}

// ---- surface clouds (SURFACE_CLOUD_MEDIUM 0)
fn surfaceCloudTransmission(local: vec3f, direction: vec3f) -> f32 {
  if (U.uSurfaceCloudEnabled < 0.5) { return 1.0; }
  return 1.0;
}
fn initializeSurfaceCloudLighting(local: vec3f) {
  for (var star = 0; star < U.uLocalStarCount; star++) {
    let direction = normalize(U.uLocalStars[star].xyz - local);
    surfaceCloudSunT[star] = surfaceCloudTransmission(local, direction);
  }
}
fn surfaceCloudLighting(direction: vec3f) -> f32 {
  return 1.0;
}

// ---- surface medium
// Multi-kilometre planetary relief horizon self-shadowing (1.4 km .. 16.5 km).
fn surfaceMacroTerrainShadow(localPos: vec3f, direction: vec3f) -> f32 {
  let bodyR = U.uMacroBodyR;
  let surfaceRange = U.uMacroTerrainRange;
  let local = gRidgeSun.y * smoothstep(0.998,0.9998,dot(direction,gRidgeDirection));
  if (local >= 1.0) { return gRidgeSun.x; }
  if (surfaceRange <= 1.0 || bodyR <= 1000.0) { return mix(1.0,gRidgeSun.x,local); }
  let radial = normalize(localPos);
  let sunMu = dot(radial, direction);
  if (sunMu <= -0.08 || sunMu >= 0.62) { return mix(1.0,gRidgeSun.x,local); }
  var horizDir = direction - radial * sunMu;
  let horizLen = length(horizDir);
  if (horizLen < 1e-4) { return 1.0; }
  horizDir /= horizLen;
  let raySlope = sunMu / horizLen;
  let atlasSelf = (weatherAtlasSample(uMacroTerrainMap, radial).g * 2.0 - 1.0) * surfaceRange;
  let hSelf = max(length(localPos) - bodyR, atlasSelf);
  var maxExcess = 0.0;
  for (var s = 0; s < 4; s++) {
    let dist = select(select(select(16500.0, 7800.0, s == 2), 3400.0, s == 1), 1400.0, s == 0);
    let sampleDir = normalize(radial + horizDir * (dist / bodyR));
    let hSample = (weatherAtlasSample(uMacroTerrainMap, sampleDir).g * 2.0 - 1.0) * surfaceRange;
    let curvatureDrop = (dist * dist) / (2.0 * bodyR);
    let sampleSlope = (hSample - curvatureDrop - hSelf) / dist;
    maxExcess = max(maxExcess, sampleSlope - raySlope);
  }
  let lowSunWeight = 1.0 - smoothstep(0.42, 0.62, sunMu);
  let penumbra = 1.0 - smoothstep(0.008, 0.085, maxExcess) * 0.82 * lowSunWeight;
  return mix(clamp(penumbra, 0.18, 1.0),gRidgeSun.x,local);
}

fn surfaceSunTransmission(direction: vec3f) -> vec3f {
  let cloud = surfaceCloudLighting(direction);
  let ringShadow = ringShadowTransmission(vLocalPos, direction);
  var macroTerrain = 1.0;
  if (length(vViewPosition) < 220000.0) { macroTerrain = surfaceMacroTerrainShadow(vLocalPos, direction); }
  if (U.air_uEnabled < 0.5) { return vec3f(cloud * macroTerrain * ringShadow); }
  let h = max(length(vLocalPos) - U.air_uGroundR, 0.0);
  let mu = dot(normalize(vLocalPos), direction);
  let visible = step(0.0, air_solarHorizonClearance(vLocalPos, direction));
  if (visible <= 0.0) { return vec3f(0.0); }
  let od = air_sunlightOpticalDepth(h, mu).rgb
    * vec3f(U.air_uRayleighScaleHeight, U.air_uMieScaleHeight, U.air_uOzoneHalfWidth) * U.air_uDensityScale;
  return exp(-(U.air_uBetaRayleigh * od.r + U.air_uBetaMieExtinction * od.g + U.air_uBetaOzone * od.b))
    * (visible * cloud * macroTerrain * ringShadow);
}

// Pre-evaluate solar transmission and multi-moon disc occlusion once per fragment.
fn initializeSurfaceMedium(localPos: vec3f) {
  if (U.uLocalStarCount <= 0) {
    gFallbackSunTrans = surfaceSunTransmission(normalize(U.uSurfaceViewToLocal * lights.directionalLights[0].direction));
    return;
  }
  for (var star = 0; star < 2; star++) {
    if (star >= U.uLocalStarCount) { break; }
    let starData = select(U.uLocalStars[1], U.uLocalStars[0], star == 0);
    let d = normalize(starData.xyz - localPos);
    let vis = localStellarVisibility(localPos, d);
    var trans = vec3f(0.0);
    if (vis > 0.0) { trans = surfaceSunTransmission(d) * vis; }
    if (star == 0) {
      gStarDir0 = d;
      gStarVis0 = vis;
      gStarTrans0 = trans;
    } else {
      gStarDir1 = d;
      gStarVis1 = vis;
      gStarTrans1 = trans;
    }
  }
}

// Local-only shadow transmission (cloud + ring + macro terrain + eclipse + horizon)
// used when directionalLights[0] already carries exact atmospheric transmittance.
fn surfaceLocalShadowOnly(direction: vec3f) -> vec3f {
  let horizon = smoothstep(-0.04, 0.02, dot(normalize(vLocalPos), direction));
  if (horizon <= 0.0001) { return vec3f(0.0); }
  let cloud = surfaceCloudLighting(direction);
  let ringShadow = ringShadowTransmission(vLocalPos, direction);
  var macroTerrain = 1.0;
  if (length(vViewPosition) < 220000.0) { macroTerrain = surfaceMacroTerrainShadow(vLocalPos, direction); }
  var vis = 1.0;
  if (U.uLocalStarCount > 0) {
    let d0 = dot(direction, gStarDir0);
    let d1 = select(-2.0, dot(direction, gStarDir1), U.uLocalStarCount > 1);
    if (max(d0, d1) > 0.98) { vis = select(gStarVis0, gStarVis1, d1 > d0); }
  }
  return vec3f(horizon * cloud * ringShadow * macroTerrain * vis);
}

fn surfaceStellarTransmission(direction: vec3f) -> vec3f {
  if (U.uLocalStarCount > 0) {
    let d0 = dot(direction, gStarDir0);
    let d1 = select(-2.0, dot(direction, gStarDir1), U.uLocalStarCount > 1);
    if (max(d0, d1) <= 0.98) { return vec3f(1.0); }   // not a star (moon / fill light)
    return select(gStarTrans0, gStarTrans1, d1 > d0);
  }
  return gFallbackSunTrans;
}

// Normal-aware directional hemispheric sky + Rayleigh colored-shadow fill
// + ground-bounce + physical moonlit nocturnal sky irradiance.
fn surfaceSkyIrradiance(localNormal: vec3f) -> vec3f {
  let h = max(length(vLocalPos) - U.air_uGroundR, 0.0);
  let radial = normalize(vLocalPos);
  let upDot = clamp(dot(localNormal, radial), -1.0, 1.0);
  let skyHemi = 0.5 + 0.5 * upDot;
  let groundHemi = 0.5 - 0.5 * upDot;

  let betaMax = max(max(U.air_uBetaRayleigh.r, U.air_uBetaRayleigh.g), max(U.air_uBetaRayleigh.b, 1e-9));
  let rayleighChroma = clamp(U.air_uBetaRayleigh / betaMax, vec3f(0.08), vec3f(1.0));
  let coolSkyTint = mix(vec3f(0.55, 0.72, 1.0), rayleighChroma * vec3f(0.75, 0.92, 1.25), 0.75);

  var totalSky = vec3f(0.0);
  var maxSunMu = -1.0;
  for (var star = 0; star < 2; star++) {
    let sunDir = select(normalize(U.air_uSunDirection1), normalize(U.air_uSunDirection0), star == 0);
    let sunColor = select(U.air_uSunColor1, U.air_uSunColor0, star == 0);
    let sunEnergy = select(U.air_uSunEnergy1, U.air_uSunEnergy0, star == 0);
    if (sunEnergy <= 0.0001) { continue; }
    let sunMu = dot(radial, sunDir);
    maxSunMu = max(maxSunMu, sunMu);
    let multi = air_multipleRadiance(h, sunMu) * sunColor * sunEnergy;
    let starVis = select(1.0, select(gStarVis1, gStarVis0, star == 0), star < U.uLocalStarCount);
    let daySkyW = smoothstep(-0.08, 0.28, sunMu) * starVis * clamp(U.air_uDensityScale, 0.0, 1.2);
    let sunsetW = smoothstep(-0.14, 0.02, sunMu) * (1.0 - smoothstep(0.04, 0.28, sunMu)) * starVis;
    let sunAlign = dot(localNormal, sunDir);
    let skyDomeCol = mix(coolSkyTint * 0.095, vec3f(0.22, 0.10, 0.075), sunsetW * 0.62) * daySkyW;
    let horizonBoost = 1.0 - clamp(abs(sunMu), 0.0, 1.0) * 0.55;
    let dipole = 1.0 + 0.34 * sunAlign * horizonBoost * starVis;
    let tint = mix(coolSkyTint * 1.15, vec3f(1.14, 0.98, 0.84), clamp(0.5 + 0.5 * sunAlign, 0.0, 1.0));
    let skyPart = (multi + skyDomeCol * sunColor * sunEnergy) * skyHemi * dipole * tint;
    let bouncePart = (multi + skyDomeCol * 0.5) * U.air_uGroundAlbedo * groundHemi * 0.38 * max(0.18, sunMu + 0.25);
    totalSky += skyPart + bouncePart;
  }

  let cloudSkyFactor = 1.0;
  var litSky = totalSky * U.air_uRadianceScale * 3.141592653589793 * cloudSkyFactor;

  let nightMask = 1.0 - smoothstep(-0.15, 0.08, maxSunMu);
  if (nightMask > 0.001 && (U.air_uMoonEnergy > 0.0001 || U.air_uNightSkyEnergy > 0.0001)) {
    let nearTerrain = 1.0 - smoothstep(28000.0, 220000.0, length(vViewPosition));
    let moonDir = normalize(U.air_uMoonDirection);
    let moonAlign = 0.5 + 0.5 * dot(localNormal, moonDir);
    let nightTop = mix(vec3f(0.015, 0.032, 0.076), U.air_uMoonColor * 0.078, clamp(U.air_uMoonEnergy * 4.0, 0.0, 1.0));
    let nightGnd = vec3f(0.007, 0.013, 0.030) * (0.4 + 0.6 * U.air_uGroundAlbedo * 2.2);
    let nightIrr = mix(nightGnd, nightTop, skyHemi) * (0.72 + 0.56 * moonAlign);
    let nightGain = (0.35 + 0.65 * clamp(U.air_uDensityScale, 0.0, 1.2))
      * (0.04 + 0.96 * nearTerrain) * (0.38 + 2.0 * U.air_uMoonEnergy + 1.5 * U.air_uNightSkyEnergy);
    litSky += nightIrr * nightMask * nightGain;
  }

  return litSky;
}
`;

// lights_fragment_begin/maps/end with the surface transmission and sky edits.
export const SURFACE_LIGHTING_WGSL = /* wgsl */`
  let geometryPosition = -vViewPosition;
  let geometryNormal = normal;
  let geometryViewDir = select(normalize(vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  let geometryClearcoatNormal = vec3f(0.0);
  var directLight: IncidentLight;
  for (var i = 0u; i < lights.numPointLights; i++) {
    let pointLight = lights.pointLights[i];
    directLight = getPointLightInfo(pointLight, geometryPosition);
    if (directLight.visible) {
      let localPointDirection = normalize(U.uSurfaceViewToLocal * directLight.direction);
      let pointDistance = length(pointLight.position - geometryPosition);
      var isStar = false;
      for (var star = 0; star < 2; star++) {
        if (star >= U.uLocalStarCount) { break; }
        let distanceToStar = length(U.uLocalStars[star].xyz - vLocalPos);
        if (abs(pointDistance - distanceToStar) < max(10.0, distanceToStar * 0.001)) { isStar = true; }
      }
      if (isStar) { directLight.color *= surfaceStellarTransmission(localPointDirection) * gSunContact; }
    }
    RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  for (var i = 0u; i < lights.numDirectionalLights; i++) {
    let directionalLight = lights.directionalLights[i];
    // The orbital shadow sun stays in the light list with exactly zero
    // radiance. Its atmospheric transmission and PCF cannot contribute.
    if (all(directionalLight.color == vec3f(0.0))) { continue; }
    directLight = getDirectionalLightInfo(directionalLight);
    if (directLight.visible) {
      let localLightDirection = normalize(U.uSurfaceViewToLocal * directLight.direction);
      if (U.air_uSunShadowPreTransmitted > 0.5) {
        directLight.color *= surfaceLocalShadowOnly(localLightDirection);
      } else {
        directLight.color *= surfaceStellarTransmission(localLightDirection);
      }
    }
    directLight.color *= gSunContact;
    if (i < lights.numDirectionalShadows && directLight.visible && object.receiveShadow > 0.5) {
      let directionalLightShadow = lights.directionalLightShadows[0];
      directLight.color *= getShadow(directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity,
        directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, in.vDirectionalShadowCoord0, fragCoordGL(in.position));
    }
    RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  let iblIrradiance = vec3f(0.0);
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) {
    irradiance += getHemisphereLightIrradiance(lights.hemisphereLights[i], geometryNormal);
  }
  let radiance = vec3f(0.0);
  let clearcoatRadiance = vec3f(0.0);
  if (U.air_uEnabled > 0.5 && U.air_uMultipleEnabled > 0.5) {
    irradiance = surfaceSkyIrradiance(normalize(U.uSurfaceViewToLocal * geometryNormal));
  }
  RE_IndirectDiffuse(irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  RE_IndirectSpecular(radiance, iblIrradiance, clearcoatRadiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  let totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
  let totalSpecular = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
  let outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;
`;

let fallbackTexture = null;
// Stands in for a transport LUT that is not baked yet (WebGL would sample an
// unbound unit; the branches reading it are gated off by air_uEnabled /
// air_uMultipleEnabled in that state).
function blankFloatTexture() {
  if (!fallbackTexture) {
    fallbackTexture = new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType);
    fallbackTexture.name = 'surface-wgsl-blank';
    fallbackTexture.needsUpdate = true;
  }
  return fallbackTexture;
}

export function surfaceLutUniforms(uniforms) {
  const lut = (source) => ({ get value() { return source.value || blankFloatTexture(); } });
  return {
    air_tOpticalDepth: lut(uniforms.air_tOpticalDepth),
    air_tMultipleScattering: lut(uniforms.air_tMultipleScattering),
  };
}
