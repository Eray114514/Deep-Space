// Shared transport for the atmosphere, clouds and scattering LUT. Integrals
// follow src/atmosphere-quadrature.js in planet-local metres.
import { ATMOSPHERE_VIEW_STEPS } from '../../../atmosphere-quadrature.js';
import { veilShare } from '../../../own-air-shader.js';
import { stellarOcclusionUniformLayout, stellarOcclusionWGSL } from '../common/stellar-occlusion-wgsl.js';

export const atmosphereTransportUniformLayout = [
  ...stellarOcclusionUniformLayout,
  ['uMultipleEnabled', 'f32'],
  ['uEnabled', 'f32'],
  ['uCameraFar', 'f32'],
  ['uViewSteps', 'f32'],
  ['uCameraLocal', 'vec3f'],
  ['uGroundR', 'f32'],
  ['uInvProjection', 'mat4x4f'],
  ['uCameraWorld', 'mat4x4f'],
  ['uWorldToLocal', 'mat4x4f'],
  ['uTopR', 'f32'],
  ['uTopAltitude', 'f32'],
  ['uRayleighScaleHeight', 'f32'],
  ['uMieScaleHeight', 'f32'],
  ['uOzoneCenter', 'f32'],
  ['uOzoneHalfWidth', 'f32'],
  ['uMieAsymmetry', 'f32'],
  ['uNeedles', 'f32'],
  ['uDensityScale', 'f32'],
  ['uLevelPath', 'f32'],
  ['uBetaRayleigh', 'vec3f'],
  ['uSunEnergy0', 'f32'],
  ['uBetaMieScatter', 'vec3f'],
  ['uSunEnergy1', 'f32'],
  ['uBetaMieExtinction', 'vec3f'],
  ['uEclipseEnabled', 'f32'],
  ['uBetaOzone', 'vec3f'],
  ['uEclipseRadius', 'f32'],
  ['uGroundAlbedo', 'vec3f'],
  ['uEclipseStarAngle', 'f32'],
  ['uSunDirection0', 'vec3f'],
  ['uRadianceScale', 'f32'],
  ['uSunColor0', 'vec3f'],
  ['uMoonEnergy', 'f32'],
  ['uSunDirection1', 'vec3f'],
  ['uNightSkyEnergy', 'f32'],
  ['uSunColor1', 'vec3f'],
  ['uSunShadowPreTransmitted', 'f32'],
  ['uEclipseCenter', 'vec3f'],
  ['uMoonDirection', 'vec3f'],
  ['uMoonColor', 'vec3f'],
];

// Light scattered more than once, by altitude and height of the sun. A signed
// square root packs texels at the horizon, where dusk halves every degree.
export const SKY_LIGHT_GRID = Object.freeze({ width: 64, height: 32 });

export const atmosphereQuadratureWGSL = /* wgsl */`
fn atmosphereSampleBoundary(t0: f32, t1: f32, closest: f32, fraction: f32) -> f32 {
  let center = clamp(closest, t0, t1);
  let left = sqrt(max(center - t0, 0.0));
  let right = sqrt(max(t1 - center, 0.0));
  let q = mix(-left, right, fraction);
  return center + q * abs(q);
}
`;

export function makeAtmosphereTransportWGSL({
  viewSteps = ATMOSPHERE_VIEW_STEPS,
  sampleShare = null,
  opticalDepthTex = 'tOpticalDepth',
  opticalDepthSampler = 'sOpticalDepth',
  skyLightTex = 'tSkyLight',
  skyLightSampler = 'sSkyLight',
  // fn(t0, t1) -> f32: how much of the ray between two distances the first sun reaches
  airLit = '',
} = {}) {
  return /* wgsl */`
${stellarOcclusionWGSL}
const PI: f32 = 3.141592653589793;
const VIEW_STEPS: i32 = ${viewSteps};
${atmosphereQuadratureWGSL}

fn sphereHits(origin: vec3f, radius: f32, direction: vec3f) -> vec2f {
  let b = dot(origin, direction);
  // Match the cloud shell at the limb. Subtracting two squared orbital
  // distances loses the thin grazing chord as the camera moves away.
  let closest = length(origin - direction * b);
  let discriminant = (radius - closest) * (radius + closest);
  if (discriminant < 0.0) { return vec2f(-1.0); }
  let root = sqrt(discriminant);
  return vec2f(-b - root, -b + root);
}

// levelAir() of src/atmosphere-physics.js.
fn levelAir(radialCosine: f32) -> f32 {
  return 1.0 + (U.uLevelPath - 1.0) / (1.0 + 25.0 * radialCosine * radialCosine);
}

fn ozoneDensity(altitude: f32) -> f32 {
  return max(0.0, 1.0 - abs(altitude - U.uOzoneCenter) / U.uOzoneHalfWidth);
}

fn sunlightOpticalDepth(altitude: f32, radialCosine: f32) -> vec4f {
  // Quadratic altitude and signed-quadratic cosine grids resolve
  // the aerosol layer and solar horizon without enlarging the LUT.
  let uv = vec2f(sign(radialCosine) * sqrt(abs(radialCosine)) * 0.5 + 0.5,
    sqrt(max(altitude / U.uTopAltitude, 0.0)));
  let size = vec2f(256.0, 96.0);
  let sampleUv = (clamp(uv, vec2f(0.0), vec2f(1.0)) * (size - 1.0) + 0.5) / size;
  return textureSampleLevel(${opticalDepthTex}, ${opticalDepthSampler}, sampleUv, 0.0);
}

fn multipleRadiance(altitude: f32, mu: f32) -> vec3f {
  if (U.uMultipleEnabled < 0.5) { return vec3f(0.0); }
  let uv = vec2f(sign(mu) * sqrt(abs(mu)) * 0.5 + 0.5, sqrt(clamp(altitude / U.uTopAltitude, 0.0, 1.0)));
  let size = vec2f(${SKY_LIGHT_GRID.width}.0, ${SKY_LIGHT_GRID.height}.0);
  return textureSampleLevel(${skyLightTex}, ${skyLightSampler},
    (clamp(uv, vec2f(0.0), vec2f(1.0)) * (size - 1.0) + 0.5) / size, 0.0).rgb;
}

// Set for each integration, never for surface or cloud lighting.
var<private> gClearAir: bool = false;

fn eclipseVisibility(samplePosition: vec3f, sunDirection: vec3f) -> f32 {
  if (U.uLocalOccluderCount > 0) { return localStellarVisibility(samplePosition, sunDirection); }
  if (U.uEclipseEnabled < 0.5) { return 1.0; }
  let toOccluder = U.uEclipseCenter - samplePosition;
  let distanceToOccluder = length(toOccluder);
  if (distanceToOccluder <= U.uEclipseRadius) { return 0.0; }
  let angularRadius = asin(clamp(U.uEclipseRadius / distanceToOccluder, 0.0, 0.9999));
  let separation = acos(clamp(dot(normalize(toOccluder), sunDirection), -1.0, 1.0));
  let penumbra = max(U.uEclipseStarAngle, 0.00002);
  return smoothstep(max(angularRadius - penumbra, 0.0),
    angularRadius + penumbra, separation);
}

fn solarHorizonClearance(position: vec3f, sunDirection: vec3f) -> f32 {
  let radius = max(length(position), U.uGroundR);
  let horizonMu = -sqrt(max(0.0, 1.0 - (U.uGroundR / radius) * (U.uGroundR / radius)));
  return dot(position / radius, sunDirection) - horizonMu;
}

// How much of the cell at hand the sun reaches past the hills.
var<private> gAirLit: f32 = 1.0;

fn starScatterWithPhase(
  position: vec3f, viewDirection: vec3f, segmentLength: f32,
  radius: f32, altitude: f32, radial: vec3f,
  rayleighDensity: f32, mieDensity: f32, sunDirection: vec3f,
  rayleighPhase: f32, miePhase: f32, sunRadiance: vec3f
) -> vec3f {
  let sunMu = dot(radial, sunDirection);
  let clampedR = max(radius, U.uGroundR);
  let ratio = U.uGroundR / clampedR;
  let horizonMu = -sqrt(max(0.0, 1.0 - ratio * ratio));
  let clearance = sunMu - horizonMu;
  let band = (segmentLength / clampedR) * 2.0 + 0.025;
  var visibility: f32;
  if (clearance >= band) {
    visibility = 1.0;
  } else if (clearance <= -band) {
    visibility = 0.0;
  } else {
    let halfSegment = viewDirection * (segmentLength * 0.5);
    let edge0 = solarHorizonClearance(position - halfSegment, sunDirection);
    let edge1 = solarHorizonClearance(position + halfSegment, sunDirection);
    visibility = clamp(0.5 + clearance / max(abs(edge1 - edge0), 1e-6), 0.0, 1.0);
  }

  var direct = vec3f(0.0);
  var eclipse = 1.0;
  if (!gClearAir && (U.uLocalOccluderCount > 0 || U.uEclipseEnabled >= 0.5)) {
    eclipse = eclipseVisibility(position, sunDirection);
  }
  if (visibility > 0.0) {
    if (eclipse > 0.0) {
      let lightDepth = sunlightOpticalDepth(altitude, sunMu);
      let sunDepth = vec3f(
        lightDepth.r * U.uRayleighScaleHeight,
        lightDepth.g * U.uMieScaleHeight,
        lightDepth.b * U.uOzoneHalfWidth
      ) * U.uDensityScale;
      let opticalDepth = U.uBetaRayleigh * sunDepth.x
        + U.uBetaMieExtinction * sunDepth.y
        + U.uBetaOzone * sunDepth.z;
      let transmission = exp(-min(opticalDepth, vec3f(50.0)));
      let coefficient = U.uBetaRayleigh * rayleighDensity * rayleighPhase
        + U.uBetaMieScatter * mieDensity * miePhase;
      direct = coefficient * transmission * (visibility * eclipse * gAirLit);
    }
  }
  var indirect = vec3f(0.0);
  if (U.uMultipleEnabled >= 0.5) {
    indirect = (U.uBetaRayleigh * rayleighDensity + U.uBetaMieScatter * mieDensity)
      * multipleRadiance(altitude, sunMu) * mix(0.1, 1.0, eclipse);   // (what the air around hands on is as short of the sun)
  }
  return (direct + indirect) * sunRadiance;
}

fn starScatter(
  position: vec3f, viewDirection: vec3f, segmentLength: f32,
  rayleighDensity: f32, mieDensity: f32, sunDirection: vec3f,
  sunColor: vec3f, sunEnergy: f32
) -> vec3f {
  if (sunEnergy <= 0.00001) { return vec3f(0.0); }
  let radius = length(position);
  let altitude = clamp(radius - U.uGroundR, 0.0, U.uTopAltitude);
  let radial = position / max(radius, 1.0);
  let mu = dot(viewDirection, sunDirection);
  let rayleighPhase = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
  let g = clamp(U.uMieAsymmetry, -0.95, 0.95);
  let miePhase = (1.0 - g * g) / (4.0 * PI
    * pow(max(0.025, 1.0 + g * g - 2.0 * g * mu), 1.5));
  return starScatterWithPhase(position, viewDirection, segmentLength,
    radius, altitude, radial, rayleighDensity, mieDensity,
    sunDirection, rayleighPhase, miePhase, sunColor * sunEnergy);
}

// Homogeneous-cell exact transfer, including the zero-extinction limit.
// Radiance is unexposed; extinction is inverse metres.
fn integratedLength(extinction: vec3f, distance: f32, transmission: vec3f) -> vec3f {
  let tau = extinction * distance;
  let small = vec3f(distance) * (vec3f(1.0) - tau * 0.5 + tau * tau / 6.0);
  let exact = (vec3f(1.0) - transmission) / max(extinction, vec3f(1e-30));
  return select(exact, small, abs(tau) < vec3f(0.001));
}

fn mediumIntegral(extinction: vec3f, distance: f32) -> vec3f {
  return integratedLength(extinction, distance, exp(-extinction * distance));
}

fn mediumStep(L: ptr<function, vec3f>, T: ptr<function, vec3f>, extinction: vec3f, source: vec3f, distance: f32) {
  let transmission = exp(-extinction * distance);
  *L += *T * source * integratedLength(extinction, distance, transmission);
  *T *= transmission;
}

// Moon and stars come up only in nautical dusk. Any earlier and they grey the
// colours that are left of the sunset.
fn nightShare(sunMu: f32) -> f32 {
  let dark = 1.0 - smoothstep(-0.26, -0.07, sunMu);
  return dark * dark;
}

// The larger grains in the air bend light only a little: a tenth of what they
// scatter stays within a few degrees of the sun and rings it with a glow. Only
// open sky shows it: air in front of a hill or a cloud that hides the sun lies in
// that hill's or cloud's shadow. The pass that draws the sky says which it is.
var<private> gAirOpen: f32 = 0.0;
fn aureole(mu: f32) -> f32 { return gAirOpen * 0.1 * 0.04937 / (4.0 * PI * pow(1.950625 - 1.95 * mu, 1.5)); }

// Needles of ice in it bend the light by 22 degrees or more: a ring with a sharp inner edge, and where they
// float level, as most do, a bright spot on either side of the star and a pillar over it.
fn needles(direction: vec3f, star: vec3f, up: vec3f) -> f32 {
  if (U.uNeedles <= 0.0 || gAirOpen <= 0.0) { return 0.0; }
  let turn = 57.29578 * acos(clamp(dot(direction, star), -1.0, 1.0)); if (turn > 60.0) { return 0.0; }
  let s = clamp(dot(star, up), -1.0, 1.0); let d = clamp(dot(direction, up), -1.0, 1.0); let level = sqrt(max(1.0 - s * s, 1e-4)); let mine = sqrt(max(1.0 - d * d, 1e-4));
  let above = 57.29578 * (asin(d) - asin(s)); let beside = 57.29578 * acos(clamp((dot(direction, star) - d * s) / (mine * level), -1.0, 1.0));
  let ring = smoothstep(21.2, 22.2, turn) * exp(-max(turn - 22.2, 0.0) / 2.6);
  let out = 22.0 / (level * level); let past = beside - out; let spot = exp(-above * above / (3.0 + 0.5 * clamp(past + 2.0, 0.0, 6.0))) * smoothstep(-2.4, 1.5, past) * exp(-max(past - 0.4, 0.0) / 3.4) * smoothstep(0.60, 0.90, level);
  let pillar = exp(-beside * beside * mine * mine / 1.1) * exp(-abs(above) / 5.5) * smoothstep(0.90, 0.985, level);
  return U.uNeedles * gAirOpen * (0.32 * ring + 1.9 * spot + 0.9 * pillar);
}

var<private> gAirPhasesReady: bool = false;
var<private> gAirHasSun0: bool = false;
var<private> gAirHasSun1: bool = false;
var<private> gAirHasNight: bool = false;
var<private> gAirSunDir0: vec3f = vec3f(0.0, 1.0, 0.0);
var<private> gAirSunDir1: vec3f = vec3f(0.0, 1.0, 0.0);
var<private> gAirMoonDir: vec3f = vec3f(0.0, 1.0, 0.0);
var<private> gAirRayleighPhase0: f32 = 0.0;
var<private> gAirMiePhase0: f32 = 0.0;
var<private> gAirRayleighPhase1: f32 = 0.0;
var<private> gAirMiePhase1: f32 = 0.0;
var<private> gAirMoonPhaseR: f32 = 0.0;
var<private> gAirMoonPhaseM: f32 = 0.0;
var<private> gAirSunRad0: vec3f = vec3f(0.0);
var<private> gAirSunRad1: vec3f = vec3f(0.0);

fn airSample(position: vec3f, direction: vec3f, distance: f32, extinction: ptr<function, vec3f>, source: ptr<function, vec3f>) {
  *extinction = vec3f(0.0);
  *source = vec3f(0.0);
  let radius = length(position);
  // Reprojected sea-level points can round down by one ULP. They still
  // contain air, including over a below-datum river or basin.
  let altitude = max(0.0, radius - U.uGroundR);
  if (U.uEnabled < 0.5 || altitude > U.uTopAltitude) { return; }
  let density = U.uDensityScale * levelAir(dot(position, direction) / max(radius, 1.0));
  let rayleighDensity = exp(-altitude / U.uRayleighScaleHeight) * density;
  let mieDensity = exp(-altitude / U.uMieScaleHeight) * density;
  *extinction = U.uBetaRayleigh * rayleighDensity + U.uBetaMieExtinction * mieDensity
    + U.uBetaOzone * ozoneDensity(altitude) * density;
  if (gAirPhasesReady) {
    let radial = position / max(radius, 1.0);
    if (gAirHasSun0) {
      *source += starScatterWithPhase(position, direction, distance, radius, altitude, radial,
        rayleighDensity, mieDensity, gAirSunDir0, gAirRayleighPhase0, gAirMiePhase0, gAirSunRad0);
    }
    if (gAirHasSun1) {
      gAirLit = 1.0;   // the map of the hills is the first sun's
      *source += starScatterWithPhase(position, direction, distance, radius, altitude, radial,
        rayleighDensity, mieDensity, gAirSunDir1, gAirRayleighPhase1, gAirMiePhase1, gAirSunRad1);
    }
    if (gAirHasNight) {
      let sunMuN = dot(radial, gAirSunDir0);
      let nightMask = nightShare(sunMuN);
      if (nightMask > 0.001) {
        // Moonlit Rayleigh + Mie atmospheric scatter (creates readable midnight sapphire
        // sky dome, silver-blue moon halo, and misty aerial depth over nocturnal ridges)
        let moonMu = dot(radial, gAirMoonDir);
        let moonVis = smoothstep(-0.08, 0.14, moonMu);
        let moonScatter = (U.uBetaRayleigh * rayleighDensity * gAirMoonPhaseR
          + U.uBetaMieScatter * mieDensity * gAirMoonPhaseM * 0.85)
          * U.uMoonColor * (U.uMoonEnergy * (0.28 + 0.72 * moonVis));
        // Ambient starlight Rayleigh glow (very subtle midnight indigo horizon)
        let starGlow = (U.uBetaRayleigh * rayleighDensity * 0.095 + U.uBetaMieScatter * mieDensity * 0.045)
          * vec3f(0.32, 0.52, 0.96) * U.uNightSkyEnergy;
        // Delicate upper-atmosphere oxygen/OH airglow band (visible as a gossamer rim from orbit)
        let airglowH = U.uRayleighScaleHeight * 3.8;
        let airglowW = max(U.uRayleighScaleHeight * 1.15, 250.0);
        let airglowNorm = (altitude - airglowH) / airglowW;
        let airglowBand = exp(-(airglowNorm * airglowNorm));
        let airglow = vec3f(0.05, 0.16, 0.19) * airglowBand * (1.8e-7 * U.uNightSkyEnergy * min(U.uDensityScale, 1.2));
        *source += (moonScatter + starGlow + airglow) * nightMask;
      }
    }
    return;
  }
  *source = starScatter(position, direction, distance, rayleighDensity, mieDensity,
    normalize(U.uSunDirection0), U.uSunColor0, U.uSunEnergy0);
  *source += starScatter(position, direction, distance, rayleighDensity, mieDensity,
    normalize(U.uSunDirection1), U.uSunColor1, U.uSunEnergy1);
  *source *= U.uRadianceScale;
}

fn airIntegrateSteps(origin: vec3f, direction: vec3f, t0: f32, t1: f32, steps: i32, L: ptr<function, vec3f>, T: ptr<function, vec3f>) {
  *L = vec3f(0.0);
  *T = vec3f(1.0);
  if (U.uEnabled < 0.5 || t1 <= t0 || steps <= 0) { return; }
  gAirHasSun0 = U.uSunEnergy0 > 0.00001;
  gAirHasSun1 = U.uSunEnergy1 > 0.00001;
  gAirHasNight = (U.uMoonEnergy > 0.0001 || U.uNightSkyEnergy > 0.0001);
  gAirSunDir0 = select(vec3f(0.0, 1.0, 0.0), normalize(U.uSunDirection0), gAirHasSun0);
  gAirSunDir1 = select(vec3f(0.0, 1.0, 0.0), normalize(U.uSunDirection1), gAirHasSun1);
  // The half space towards the sun is convex: with both ends in it no
  // sample along the ray is dark.
  if (dot(origin + direction * t0, gAirSunDir0) > 0.0 && dot(origin + direction * t1, gAirSunDir0) > 0.0) {
    gAirHasNight = false;
  }
  let g = clamp(U.uMieAsymmetry, -0.95, 0.95);
  let g2 = g * g;
  let mu0 = dot(direction, gAirSunDir0);
  gAirRayleighPhase0 = 3.0 / (16.0 * PI) * (1.0 + mu0 * mu0);
  gAirMiePhase0 = (1.0 - g2) / (4.0 * PI * pow(max(0.025, 1.0 + g2 - 2.0 * g * mu0), 1.5)) + aureole(mu0) + needles(direction, gAirSunDir0, normalize(origin));
  gAirSunRad0 = U.uSunColor0 * (U.uSunEnergy0 * U.uRadianceScale);
  let mu1 = dot(direction, gAirSunDir1);
  gAirRayleighPhase1 = 3.0 / (16.0 * PI) * (1.0 + mu1 * mu1);
  gAirMiePhase1 = (1.0 - g2) / (4.0 * PI * pow(max(0.025, 1.0 + g2 - 2.0 * g * mu1), 1.5)) + aureole(mu1) + needles(direction, gAirSunDir1, normalize(origin));
  gAirSunRad1 = U.uSunColor1 * (U.uSunEnergy1 * U.uRadianceScale);
  if (gAirHasNight) {
    gAirMoonDir = normalize(U.uMoonDirection);
    let muM = dot(direction, gAirMoonDir);
    gAirMoonPhaseR = 3.0 / (16.0 * PI) * (1.0 + muM * muM);
    let gm: f32 = 0.68;
    let gm2 = gm * gm;
    gAirMoonPhaseM = (1.0 - gm2) / (4.0 * PI * pow(max(0.06, 1.0 + gm2 - 2.0 * gm * muM), 1.5));
  }
  gAirPhasesReady = true;

  let closest = -dot(origin, direction);
  let center = clamp(closest, t0, t1);
${sampleShare ? `  // Along the outward half of a ray the difference of two columns in the
  // planet's optical-depth table is the column between their endpoints.
  // At twilight keep the regular march to follow the moving shadow.
  if (${sampleShare} <= 0.31 && !gAirHasNight && U.uLocalOccluderCount == 0 && U.uEclipseEnabled < 0.5) {
    for (var leg = 0u; leg < 2u; leg++) {
      let a = select(t0,center,leg==1u);
      let b = select(center,t1,leg==1u);
      let span = b-a;
      if (span < 0.01) { continue; }
      let start = origin+direction*a;
      let end = origin+direction*b;
      let outward = select(-direction,direction,leg==1u);
      let scales = vec3f(U.uRayleighScaleHeight,U.uMieScaleHeight,U.uOzoneHalfWidth);
      let nearPoint = select(end,start,leg==1u);
      let farPoint = select(start,end,leg==1u);
      let rise = max(0.0,length(farPoint)-length(nearPoint));
      let fraction = 0.5/(1.0+0.45*rise/U.uRayleighScaleHeight);
      let pos = mix(nearPoint,farPoint,fraction);
      let up = normalize(pos);
      let mu = dot(up,outward);
      let h = max(0.0,length(pos)-U.uGroundR);
      var column = vec3f(exp(-h/scales.x), exp(-h/scales.y), ozoneDensity(h))*span;
      if (rise > 30.0 || span > 1200.0) {
        let n = sunlightOpticalDepth(max(0.0,length(nearPoint)-U.uGroundR),max(0.0,dot(normalize(nearPoint),outward))).rgb;
        let f = sunlightOpticalDepth(max(0.0,length(farPoint)-U.uGroundR),max(0.0,dot(normalize(farPoint),outward))).rgb;
        column = max(vec3f(0.0),n-f)*scales;
      }
      column *= U.uDensityScale;
      let ext = U.uBetaRayleigh*column.x + U.uBetaMieExtinction*column.y + U.uBetaOzone*column.z;
      var light = vec3f(0.0);
${airLit ? `      gAirLit = ${airLit}(a,b);\n` : ''}      if (gAirHasSun0) {
        light += starScatterWithPhase(pos,direction,span,length(pos),h,up,column.x,column.y,
          gAirSunDir0,gAirRayleighPhase0,gAirMiePhase0,gAirSunRad0);
      }
      if (gAirHasSun1) {
        gAirLit = 1.0;
        light += starScatterWithPhase(pos,direction,span,length(pos),h,up,column.x,column.y,
          gAirSunDir1,gAirRayleighPhase1,gAirMiePhase1,gAirSunRad1);
      }
      mediumStep(L,T,ext,light,1.0);
    }
    gAirPhasesReady = false; gAirLit = 1.0;
    return;
  }
` : ''}  let left = sqrt(center - t0);
  let right = sqrt(t1 - center);
  var previous = t0;
  let invSteps = 1.0 / f32(steps);
  for (var i: i32 = 0; i < VIEW_STEPS; i++) {
    if (i >= steps) { break; }
    let q = mix(-left, right, f32(i + 1) * invSteps);
    let next = select(clamp(center + q * abs(q), previous, t1), t1, i + 1 == steps);
    let distance = next - previous;
    var position = origin + direction * (previous + next) * 0.5;
    // Oceans, coastal plains and dry basins can sit below the nominal
    // body radius R; keep sea-level air there instead of a vacuum gap.
    let positionRadius = length(position);
    if (positionRadius < U.uGroundR && positionRadius > 1.0) {
      position *= U.uGroundR / positionRadius;
    }
    var extinction: vec3f;
    var source: vec3f;
${airLit ? `    gAirLit = ${airLit}(previous, next);\n` : ''}    airSample(position, direction, distance, &extinction, &source);
    mediumStep(L, T, extinction, source, distance);
    previous = next;
  }
  gAirPhasesReady = false;
${airLit ? '  gAirLit = 1.0;\n' : ''}}

// What of the light of the air in front of ground or cloud counts for an eye that
// looks down on it from the height of an airliner or more, through air that lets
// this much by.
fn veilSeen(origin: vec3f, through: vec3f) -> vec3f {
  let height = length(origin) - U.uGroundR;
  if (height <= 2000.0) { return vec3f(1.0); }
  return ${veilShare('through.g', 'U.uBetaRayleigh.g * U.uRayleighScaleHeight * U.uDensityScale', 'height', 'vec3f')};
}

// Cells that hold a ray within one percent: the quadrature already puts them
// where the air is dense. Clouds and the sky behind them share this count, or
// the edge of a cloud would show the difference.
fn airCellBudget(span: f32, open: bool, shadow: f32) -> i32 {
  var cells = select(1.5 + 0.034 * sqrt(span), 18.0 + span / 40000.0, open);
  // The edge of a moon's shadow is sharper than any density change.
  if (U.uLocalOccluderCount > 0 || U.uEclipseEnabled >= 0.5) { cells += shadow * (cells + 8.0); }
  ${sampleShare ? `if (${sampleShare} < 1.0) { cells = max(2.0, cells * ${sampleShare}); }` : ''}
  return i32(min(cells, f32(VIEW_STEPS)) + 0.5);
}

fn airCells(span: f32, open: bool) -> i32 {
  return airCellBudget(span, open, 1.0);
}

fn airPathCells(direction: vec3f, start: f32, end: f32, open: bool, clearTo: f32) -> i32 {
  gClearAir = false;
  var shadow = 1.0;
  if (end < clearTo && end > start) {
    // Below nominal sea level the integrator lifts the sample to the
    // surface. Include even the largest such lift in the distance bound.
    let closest = clamp(-dot(U.uCameraLocal, direction), start, end);
    let lift = max(0.0, U.uGroundR - length(U.uCameraLocal + direction * closest));
    let reach = end + lift;
    gClearAir = reach < clearTo;
    shadow = smoothstep(0.78 * clearTo, clearTo, reach);
  }
  return airCellBudget(end - start, open, shadow);
}
`;
}
