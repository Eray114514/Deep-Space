// Low-frequency per-frame atmospheric scattering LUTs and half-res hill shadows.
// Separates phase-free Mie integrals for up to two stars so high-frequency solar
// aureole, Mie forward peak, and ice-crystal halos stay razor-sharp per pixel.
import * as THREE from 'three';
import { AirBindings, uniformViews } from '../air-bindings.js';
import { computeUniformLayout, packUniforms, resolveGpuTexture } from '../wgsl-pass.js';
import { depthHelpersWGSL, wgslStructFromLayout } from '../common/depth-wgsl.js';
import { atmosphereTransportUniformLayout, SKY_LIGHT_GRID } from './atmosphere-transport-wgsl.js';
import { stellarOcclusionWGSL } from '../common/stellar-occlusion-wgsl.js';
import { kernel } from '../cloud/cloud-kernel.js';

export const SKY_LUT_W = 256;
export const SKY_LUT_H = 128;
export const FRUSTUM_W = 160;
export const FRUSTUM_H = 90;
export const FRUSTUM_D = 64;

export const airLutUniformLayout = [
  ['uSkyRight', 'vec3f'],
  ['uSkyHorizon', 'f32'],
  ['uSkyUp', 'vec3f'],
  ['uAirFrustumMax', 'f32'],
  ['uSkyForward', 'vec3f'],
  ['uAirLutOn', 'f32'],
  ['uAirHillOn', 'f32'],
  ['uAirClearTo', 'f32'],
];

const lutComputeLayout = [
  ...atmosphereTransportUniformLayout,
  ...airLutUniformLayout,
  ['uLandMatrix', 'mat4x4f'],
  ['uLandLayer', 'i32'],
  ['uLandBias', 'f32'],
  ['uLandShade', 'f32'],
  ['uLandPhase', 'f32'],
];
const packedLutLayout = computeUniformLayout(lutComputeLayout);

// Shared physical scattering helpers used by both LUT compute kernels.
// Mirrors atmosphere-transport-wgsl.js with exact stellar occlusion and gAirLit=1,
// keeping Sun 0 and Sun 1 Mie scattering phase-free so the consumer applies exact
// per-pixel HG + aureole + ice-needle phase functions.
const lutCommonWGSL = /* wgsl */`
${wgslStructFromLayout('AtmosphereLutUniforms', lutComputeLayout)}

@group(0) @binding(0) var<uniform> U: AtmosphereLutUniforms;
@group(0) @binding(1) var tOpticalDepth: texture_2d<f32>;
@group(0) @binding(2) var sOpticalDepth: sampler;
@group(0) @binding(3) var tSkyLight: texture_2d<f32>;
@group(0) @binding(4) var sSkyLight: sampler;

${stellarOcclusionWGSL}
const PI: f32 = 3.141592653589793;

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

fn sphereHits(origin: vec3f, radius: f32, direction: vec3f) -> vec2f {
  let b = dot(origin, direction);
  let closest = length(origin - direction * b);
  let discriminant = (radius - closest) * (radius + closest);
  if (discriminant < 0.0) { return vec2f(-1.0); }
  let root = sqrt(discriminant);
  return vec2f(-b - root, -b + root);
}

fn levelAir(radialCosine: f32) -> f32 {
  return 1.0 + (U.uLevelPath - 1.0) / (1.0 + 25.0 * radialCosine * radialCosine);
}

fn ozoneDensity(altitude: f32) -> f32 {
  return max(0.0, 1.0 - abs(altitude - U.uOzoneCenter) / U.uOzoneHalfWidth);
}

fn sunlightOpticalDepth(altitude: f32, radialCosine: f32) -> vec4f {
  let uv = vec2f(sign(radialCosine) * sqrt(abs(radialCosine)) * 0.5 + 0.5,
    sqrt(max(altitude / U.uTopAltitude, 0.0)));
  let size = vec2f(256.0, 96.0);
  let sampleUv = (clamp(uv, vec2f(0.0), vec2f(1.0)) * (size - 1.0) + 0.5) / size;
  return textureSampleLevel(tOpticalDepth, sOpticalDepth, sampleUv, 0.0);
}

fn multipleRadiance(altitude: f32, mu: f32) -> vec3f {
  if (U.uMultipleEnabled < 0.5) { return vec3f(0.0); }
  let uv = vec2f(sign(mu) * sqrt(abs(mu)) * 0.5 + 0.5, sqrt(clamp(altitude / U.uTopAltitude, 0.0, 1.0)));
  let size = vec2f(${SKY_LIGHT_GRID.width}.0, ${SKY_LIGHT_GRID.height}.0);
  return textureSampleLevel(tSkyLight, sSkyLight,
    (clamp(uv, vec2f(0.0), vec2f(1.0)) * (size - 1.0) + 0.5) / size, 0.0).rgb;
}

fn solarHorizonClearance(position: vec3f, sunDirection: vec3f) -> f32 {
  let radius = max(length(position), U.uGroundR);
  let horizonMu = -sqrt(max(0.0, 1.0 - (U.uGroundR / radius) * (U.uGroundR / radius)));
  return dot(position / radius, sunDirection) - horizonMu;
}

fn integratedLength(extinction: vec3f, distance: f32, transmission: vec3f) -> vec3f {
  let tau = extinction * distance;
  let small = vec3f(distance) * (vec3f(1.0) - tau * 0.5 + tau * tau / 6.0);
  let exact = (vec3f(1.0) - transmission) / max(extinction, vec3f(1e-30));
  return select(exact, small, abs(tau) < vec3f(0.001));
}

fn nightShare(sunMu: f32) -> f32 {
  let dark = 1.0 - smoothstep(-0.26, -0.07, sunMu);
  return dark * dark;
}

struct SplitStep {
  ext: vec3f,
  base: vec3f,
  mie0: vec3f,
  mie1: vec3f,
}

fn sunTransmissionVis(
  position: vec3f, viewDirection: vec3f, segmentLength: f32,
  radius: f32, altitude: f32, radial: vec3f, sunDirection: vec3f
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
  if (visibility <= 0.0) { return vec3f(0.0); }
  let lightDepth = sunlightOpticalDepth(altitude, sunMu);
  let sunDepth = vec3f(
    lightDepth.r * U.uRayleighScaleHeight,
    lightDepth.g * U.uMieScaleHeight,
    lightDepth.b * U.uOzoneHalfWidth
  ) * U.uDensityScale;
  let opticalDepth = U.uBetaRayleigh * sunDepth.x
    + U.uBetaMieExtinction * sunDepth.y
    + U.uBetaOzone * sunDepth.z;
  return exp(-min(opticalDepth, vec3f(50.0))) * visibility;
}

fn sampleAirSplit(
  position: vec3f, direction: vec3f, ds: f32,
  hasSun0: bool, sunDir0: vec3f, rayleighPhase0: f32, sunRad0: vec3f,
  hasSun1: bool, sunDir1: vec3f, rayleighPhase1: f32, sunRad1: vec3f,
  hasNight: bool, moonDir: vec3f, moonPhaseR: f32, moonPhaseM: f32
) -> SplitStep {
  var out = SplitStep(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  let radius = length(position);
  let altitude = max(0.0, radius - U.uGroundR);
  if (altitude > U.uTopAltitude) { return out; }
  let radial = position / max(radius, 1.0);
  let density = U.uDensityScale * levelAir(dot(radial, direction));
  let rayleighDensity = exp(-altitude / U.uRayleighScaleHeight) * density;
  let mieDensity = exp(-altitude / U.uMieScaleHeight) * density;
  out.ext = U.uBetaRayleigh * rayleighDensity + U.uBetaMieExtinction * mieDensity
    + U.uBetaOzone * ozoneDensity(altitude) * density;
  let scatterIso = U.uBetaRayleigh * rayleighDensity + U.uBetaMieScatter * mieDensity;
  let eclipsing = U.uLocalOccluderCount > 0 || U.uEclipseEnabled >= 0.5;
  if (hasSun0) {
    let sunMu = dot(radial, sunDir0);
    let ecl = select(1.0, eclipseVisibility(position, sunDir0), eclipsing);
    if (ecl > 0.0) {
      let tr = sunTransmissionVis(position, direction, ds, radius, altitude, radial, sunDir0) * (sunRad0 * ecl);
      out.base += U.uBetaRayleigh * (rayleighDensity * rayleighPhase0) * tr;
      out.mie0 = U.uBetaMieScatter * mieDensity * tr;
    }
    if (U.uMultipleEnabled >= 0.5) {
      out.base += scatterIso * multipleRadiance(altitude, sunMu) * (sunRad0 * mix(0.1, 1.0, ecl));
    }
  }
  if (hasSun1) {
    let sunMu1 = dot(radial, sunDir1);
    let ecl1 = select(1.0, eclipseVisibility(position, sunDir1), eclipsing);
    if (ecl1 > 0.0) {
      let tr1 = sunTransmissionVis(position, direction, ds, radius, altitude, radial, sunDir1) * (sunRad1 * ecl1);
      out.base += U.uBetaRayleigh * (rayleighDensity * rayleighPhase1) * tr1;
      out.mie1 = U.uBetaMieScatter * mieDensity * tr1;
    }
    if (U.uMultipleEnabled >= 0.5) {
      out.base += scatterIso * multipleRadiance(altitude, sunMu1) * (sunRad1 * mix(0.1, 1.0, ecl1));
    }
  }
  if (hasNight) {
    let sunMuN = dot(radial, sunDir0);
    let nightMask = nightShare(sunMuN);
    if (nightMask > 0.001) {
      let moonMu = dot(radial, moonDir);
      let moonVis = smoothstep(-0.08, 0.14, moonMu);
      let moonScatter = (U.uBetaRayleigh * rayleighDensity * moonPhaseR
        + U.uBetaMieScatter * mieDensity * moonPhaseM * 0.85)
        * U.uMoonColor * (U.uMoonEnergy * (0.28 + 0.72 * moonVis));
      let starGlow = (U.uBetaRayleigh * rayleighDensity * 0.095 + U.uBetaMieScatter * mieDensity * 0.045)
        * vec3f(0.32, 0.52, 0.96) * U.uNightSkyEnergy;
      let airglowH = U.uRayleighScaleHeight * 3.8;
      let airglowW = max(U.uRayleighScaleHeight * 1.15, 250.0);
      let airglowNorm = (altitude - airglowH) / airglowW;
      let airglowBand = exp(-(airglowNorm * airglowNorm));
      let airglow = vec3f(0.05, 0.16, 0.19) * airglowBand * (1.8e-7 * U.uNightSkyEnergy * min(U.uDensityScale, 1.2));
      out.base += (moonScatter + starGlow + airglow) * nightMask;
    }
  }
  return out;
}
`;

// 1. 2D Sky-View LUT: [256, 128, 3] rgba16float
//    layer 0: (L_base.rgb, T.r)
//    layer 1: (L_mie0.rgb, T.g)
//    layer 2: (L_mie1.rgb, T.b)
const skyLutWGSL = /* wgsl */`
${lutCommonWGSL}
@group(0) @binding(5) var outSky: texture_storage_2d_array<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= ${SKY_LUT_W}u || id.y >= ${SKY_LUT_H}u) { return; }
  let u = (f32(id.x) + 0.5) / ${SKY_LUT_W}.0;
  let v = f32(id.y) / ${SKY_LUT_H - 1}.0;
  let az = (u - 0.5) * (2.0 * PI);
  let s = v * 2.0 - 1.0;
  let horizon = U.uSkyHorizon;
  let elev = select(
    horizon - s * s * (0.5 * PI + horizon),
    horizon + s * s * (0.5 * PI - horizon),
    s >= 0.0
  );
  let cosE = cos(elev);
  let dir = normalize(
    U.uSkyForward * (cosE * cos(az))
    + U.uSkyRight * (cosE * sin(az))
    + U.uSkyUp * sin(elev)
  );
  let origin = U.uCameraLocal;
  let outer = sphereHits(origin, U.uTopR, dir);
  var Lbase = vec3f(0.0);
  var Lmie0 = vec3f(0.0);
  var Lmie1 = vec3f(0.0);
  var T = vec3f(1.0);
  if (outer.y > 0.0) {
    let t0 = max(outer.x, 0.0);
    let t1 = outer.y;
    let span = t1 - t0;
    let steps = i32(min(18.0 + span / 40000.0, 48.0) + 0.5);
    let hasSun0 = U.uSunEnergy0 > 0.00001;
    let hasSun1 = U.uSunEnergy1 > 0.00001;
    let sunDir0 = select(vec3f(0.0, 1.0, 0.0), normalize(U.uSunDirection0), hasSun0);
    let sunDir1 = select(vec3f(0.0, 1.0, 0.0), normalize(U.uSunDirection1), hasSun1);
    var hasNight = (U.uMoonEnergy > 0.0001 || U.uNightSkyEnergy > 0.0001);
    if (dot(origin + dir * t0, sunDir0) > 0.0 && dot(origin + dir * t1, sunDir0) > 0.0) {
      hasNight = false;
    }
    let mu0 = dot(dir, sunDir0);
    let rayleighPhase0 = 3.0 / (16.0 * PI) * (1.0 + mu0 * mu0);
    let sunRad0 = U.uSunColor0 * (U.uSunEnergy0 * U.uRadianceScale);
    let mu1 = dot(dir, sunDir1);
    let rayleighPhase1 = 3.0 / (16.0 * PI) * (1.0 + mu1 * mu1);
    let sunRad1 = U.uSunColor1 * (U.uSunEnergy1 * U.uRadianceScale);
    var moonDir = vec3f(0.0, 1.0, 0.0);
    var moonPhaseR = 0.0;
    var moonPhaseM = 0.0;
    if (hasNight) {
      moonDir = normalize(U.uMoonDirection);
      let muM = dot(dir, moonDir);
      moonPhaseR = 3.0 / (16.0 * PI) * (1.0 + muM * muM);
      let gm: f32 = 0.68;
      moonPhaseM = (1.0 - gm * gm) / (4.0 * PI * pow(max(0.06, 1.0 + gm * gm - 2.0 * gm * muM), 1.5));
    }
    let closest = -dot(origin, dir);
    let center = clamp(closest, t0, t1);
    let left = sqrt(max(center - t0, 0.0));
    let right = sqrt(max(t1 - center, 0.0));
    let invSteps = 1.0 / f32(steps);
    var previous = t0;
    for (var i: i32 = 0; i < 48; i++) {
      if (i >= steps) { break; }
      let q = mix(-left, right, f32(i + 1) * invSteps);
      let next = select(clamp(center + q * abs(q), previous, t1), t1, i + 1 == steps);
      let ds = next - previous;
      var pos = origin + dir * (previous + next) * 0.5;
      let posR = length(pos);
      if (posR < U.uGroundR && posR > 1.0) { pos *= U.uGroundR / posR; }
      let step = sampleAirSplit(
        pos, dir, ds,
        hasSun0, sunDir0, rayleighPhase0, sunRad0,
        hasSun1, sunDir1, rayleighPhase1, sunRad1,
        hasNight, moonDir, moonPhaseR, moonPhaseM
      );
      let tr = exp(-step.ext * ds);
      let w = T * integratedLength(step.ext, ds, tr);
      Lbase += w * step.base;
      Lmie0 += w * step.mie0;
      Lmie1 += w * step.mie1;
      T *= tr;
      previous = next;
    }
  }
  let xy = vec2i(id.xy);
  textureStore(outSky, xy, 0, vec4f(Lbase, T.r));
  textureStore(outSky, xy, 1, vec4f(Lmie0, T.g));
  textureStore(outSky, xy, 2, vec4f(Lmie1, T.b));
}
`;

// 2. 3D Aerial Perspective Frustum LUT: [160, 90, 64 * 3] rgba16float
//    + packed f16 storage buffer for cloud shading (shares the exact same air).
const frustumLutWGSL = /* wgsl */`
${lutCommonWGSL}
struct AirVoxel {
  a: vec2u, // pack2x16float(L_base.rg), pack2x16float(L_base.b, T.r)
  b: vec2u, // pack2x16float(L_mie0.rg), pack2x16float(L_mie0.b, T.g)
  c: vec2u, // pack2x16float(L_mie1.rg), pack2x16float(L_mie1.b, T.b)
}
@group(0) @binding(5) var outFrustum: texture_storage_3d<rgba16float, write>;
@group(0) @binding(6) var<storage, read_write> outFrustumBuf: array<AirVoxel>;

fn pack4(v: vec4f) -> vec2u {
  let c = clamp(v, vec4f(0.0), vec4f(65000.0));
  return vec2u(pack2x16float(c.xy), pack2x16float(c.zw));
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= ${FRUSTUM_W}u || id.y >= ${FRUSTUM_H}u) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(${FRUSTUM_W}.0, ${FRUSTUM_H}.0);
  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let view = U.uInvProjection * vec4f(ndc, 1.0, 1.0);
  let dirView = normalize(view.xyz / max(abs(view.w), 1e-6));
  let dirWorld = normalize((U.uCameraWorld * vec4f(dirView, 0.0)).xyz);
  let dir = normalize((U.uWorldToLocal * vec4f(dirWorld, 0.0)).xyz);

  let origin = U.uCameraLocal;
  let outer = sphereHits(origin, U.uTopR, dir);
  let tEnd = select(0.0, outer.y, outer.y > 0.0);
  let dMax = max(U.uAirFrustumMax, 1.0);

  let hasSun0 = U.uSunEnergy0 > 0.00001;
  let hasSun1 = U.uSunEnergy1 > 0.00001;
  let sunDir0 = select(vec3f(0.0, 1.0, 0.0), normalize(U.uSunDirection0), hasSun0);
  let sunDir1 = select(vec3f(0.0, 1.0, 0.0), normalize(U.uSunDirection1), hasSun1);
  var hasNight = (U.uMoonEnergy > 0.0001 || U.uNightSkyEnergy > 0.0001);
  let rayLimit = min(tEnd, dMax);
  if (dot(origin, sunDir0) > 0.0 && dot(origin + dir * rayLimit, sunDir0) > 0.0) {
    hasNight = false;
  }
  let mu0 = dot(dir, sunDir0);
  let rayleighPhase0 = 3.0 / (16.0 * PI) * (1.0 + mu0 * mu0);
  let sunRad0 = U.uSunColor0 * (U.uSunEnergy0 * U.uRadianceScale);
  let mu1 = dot(dir, sunDir1);
  let rayleighPhase1 = 3.0 / (16.0 * PI) * (1.0 + mu1 * mu1);
  let sunRad1 = U.uSunColor1 * (U.uSunEnergy1 * U.uRadianceScale);
  var moonDir = vec3f(0.0, 1.0, 0.0);
  var moonPhaseR = 0.0;
  var moonPhaseM = 0.0;
  if (hasNight) {
    moonDir = normalize(U.uMoonDirection);
    let muM = dot(dir, moonDir);
    moonPhaseR = 3.0 / (16.0 * PI) * (1.0 + muM * muM);
    let gm: f32 = 0.68;
    moonPhaseM = (1.0 - gm * gm) / (4.0 * PI * pow(max(0.06, 1.0 + gm * gm - 2.0 * gm * muM), 1.5));
  }

  var Lbase = vec3f(0.0);
  var Lmie0 = vec3f(0.0);
  var Lmie1 = vec3f(0.0);
  var T = vec3f(1.0);
  let invN = 1.0 / ${FRUSTUM_D - 1}.0;
  let xy = vec2i(id.xy);
  let baseIdx = (id.y * ${FRUSTUM_W}u + id.x) * ${FRUSTUM_D}u;

  var prevT = 0.0;
  for (var k: u32 = 0u; k < ${FRUSTUM_D}u; k++) {
    let frac = f32(k) * invN;
    let sliceT = dMax * frac * frac;
    let segStart = min(prevT, tEnd);
    let segEnd = min(sliceT, tEnd);
    if (segEnd > segStart) {
      // Subdivide long far segments so density variation across curved shells stays exact.
      let span = segEnd - segStart;
      let subs = select(1, 2, span > 6000.0);
      let subDt = span / f32(subs);
      for (var s = 0; s < subs; s++) {
        let a = segStart + f32(s) * subDt;
        var pos = origin + dir * (a + 0.5 * subDt);
        let posR = length(pos);
        if (posR < U.uGroundR && posR > 1.0) { pos *= U.uGroundR / posR; }
        let step = sampleAirSplit(
          pos, dir, subDt,
          hasSun0, sunDir0, rayleighPhase0, sunRad0,
          hasSun1, sunDir1, rayleighPhase1, sunRad1,
          hasNight, moonDir, moonPhaseR, moonPhaseM
        );
        let tr = exp(-step.ext * subDt);
        let w = T * integratedLength(step.ext, subDt, tr);
        Lbase += w * step.base;
        Lmie0 += w * step.mie0;
        Lmie1 += w * step.mie1;
        T *= tr;
      }
    }
    prevT = sliceT;
    let v0 = vec4f(Lbase, T.r);
    let v1 = vec4f(Lmie0, T.g);
    let v2 = vec4f(Lmie1, T.b);
    let zi = i32(k);
    textureStore(outFrustum, vec3i(xy, zi), v0);
    textureStore(outFrustum, vec3i(xy, ${FRUSTUM_D} + zi), v1);
    textureStore(outFrustum, vec3i(xy, ${FRUSTUM_D * 2} + zi), v2);
    outFrustumBuf[baseIdx + k] = AirVoxel(pack4(v0), pack4(v1), pack4(v2));
  }
}
`;

// 3. Half-resolution hill-shadow air attenuation pass (runs only when uLandShade > 0).
//    Outputs 2-layer rgba16float texture:
//      layer 0: (lossR.rgb, sunny)       (Rayleigh loss with phase + lit fraction for cloud shafts)
//      layer 1: (lossMie0.rgb, depth)    (phase-free Mie loss + linear depth or -1 for sky)
const hillAirWGSL = /* wgsl */`
${wgslStructFromLayout('AtmosphereLutUniforms', lutComputeLayout)}

@group(0) @binding(0) var<uniform> U: AtmosphereLutUniforms;
@group(0) @binding(1) var tSceneDepth: texture_depth_2d;
@group(0) @binding(2) var tOpticalDepth: texture_2d<f32>;
@group(0) @binding(3) var sOpticalDepth: sampler;
@group(0) @binding(4) var tLand: texture_depth_2d_array;
@group(0) @binding(5) var sLand: sampler_comparison;
@group(0) @binding(6) var outHill: texture_storage_2d_array<rgba16float, write>;

${stellarOcclusionWGSL}
const PI: f32 = 3.141592653589793;
${depthHelpersWGSL}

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

fn sphereHits(origin: vec3f, radius: f32, direction: vec3f) -> vec2f {
  let b = dot(origin, direction);
  let closest = length(origin - direction * b);
  let discriminant = (radius - closest) * (radius + closest);
  if (discriminant < 0.0) { return vec2f(-1.0); }
  let root = sqrt(discriminant);
  return vec2f(-b - root, -b + root);
}

fn levelAir(radialCosine: f32) -> f32 {
  return 1.0 + (U.uLevelPath - 1.0) / (1.0 + 25.0 * radialCosine * radialCosine);
}

fn ozoneDensity(altitude: f32) -> f32 {
  return max(0.0, 1.0 - abs(altitude - U.uOzoneCenter) / U.uOzoneHalfWidth);
}

fn sunlightOpticalDepth(altitude: f32, radialCosine: f32) -> vec4f {
  let uv = vec2f(sign(radialCosine) * sqrt(abs(radialCosine)) * 0.5 + 0.5,
    sqrt(max(altitude / U.uTopAltitude, 0.0)));
  let size = vec2f(256.0, 96.0);
  let sampleUv = (clamp(uv, vec2f(0.0), vec2f(1.0)) * (size - 1.0) + 0.5) / size;
  return textureSampleLevel(tOpticalDepth, sOpticalDepth, sampleUv, 0.0);
}

fn integratedLength(extinction: vec3f, distance: f32, transmission: vec3f) -> vec3f {
  let tau = extinction * distance;
  let small = vec3f(distance) * (vec3f(1.0) - tau * 0.5 + tau * tau / 6.0);
  let exact = (vec3f(1.0) - transmission) / max(extinction, vec3f(1e-30));
  return select(exact, small, abs(tau) < vec3f(0.001));
}

fn solarHorizonClearance(position: vec3f, sunDirection: vec3f) -> f32 {
  let radius = max(length(position), U.uGroundR);
  let horizonMu = -sqrt(max(0.0, 1.0 - (U.uGroundR / radius) * (U.uGroundR / radius)));
  return dot(position / radius, sunDirection) - horizonMu;
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let outDims = textureDimensions(outHill);
  if (id.x >= outDims.x || id.y >= outDims.y) { return; }
  let xy = vec2i(id.xy);
  let fullDims = vec2i(textureDimensions(tSceneDepth, 0));
  let fullCoord = min(xy * 2, fullDims - vec2i(1));
  let sceneDepth = textureLoad(tSceneDepth, fullCoord, 0);
  let uv = (vec2f(fullCoord) + 0.5) / vec2f(fullDims);
  let view = U.uInvProjection * vec4f(uvToNdc(uv), 1.0, 1.0);
  let dirView = normalize(view.xyz / max(abs(view.w), 1e-6));
  let dirWorld = normalize((U.uCameraWorld * vec4f(dirView, 0.0)).xyz);
  let dir = normalize((U.uWorldToLocal * vec4f(dirWorld, 0.0)).xyz);

  let isSky = isSkyDepth(sceneDepth);
  var linDepth = -1.0;
  let origin = U.uCameraLocal;
  let outer = sphereHits(origin, U.uTopR, dir);
  var t1 = min(max(outer.y, 0.0), 34000.0);
  if (!isSky) {
    let forwardDepth = decodeLinearDepth(sceneDepth, U.uInvProjection, U.uCameraFar);
    let dist = unliftedDistance(origin, dir, forwardDepth / max(-dirView.z, 0.0005), U.uGroundR);
    if (dist < outer.y) {
      linDepth = min(forwardDepth, 65504.0);
      t1 = min(t1, dist);
    }
  }
  if (U.uLandShade <= 0.0 || t1 <= 1.0 || U.uSunEnergy0 <= 0.00001) {
    textureStore(outHill, xy, 0, vec4f(0.0, 0.0, 0.0, 1.0));
    textureStore(outHill, xy, 1, vec4f(0.0, 0.0, 0.0, linDepth));
    return;
  }

  let landEye = (U.uLandMatrix * vec4f(0.0, 0.0, 0.0, 1.0)).xyz;
  let landRay = (U.uLandMatrix * vec4f(dirView, 0.0)).xyz;
  // Analytically clip [0, t1] to the shadow cascade volume [0, 1]^3.
  let safeRay = select(landRay, vec3f(1e-9), abs(landRay) < vec3f(1e-9));
  let invR = 1.0 / safeRay;
  let b0 = (vec3f(0.0) - landEye) * invR;
  let b1 = (vec3f(1.0) - landEye) * invR;
  let tNear = max(max(min(b0.x, b1.x), min(b0.y, b1.y)), min(b0.z, b1.z));
  let tFar = min(min(max(b0.x, b1.x), max(b0.y, b1.y)), max(b0.z, b1.z));
  let boxStart = clamp(tNear, 0.0, t1);
  let boxEnd = clamp(tFar, 0.0, t1);
  if (boxEnd <= boxStart + 1.0) {
    textureStore(outHill, xy, 0, vec4f(0.0, 0.0, 0.0, 1.0));
    textureStore(outHill, xy, 1, vec4f(0.0, 0.0, 0.0, linDepth));
    return;
  }

  let sunDir0 = normalize(U.uSunDirection0);
  let mu0 = dot(dir, sunDir0);
  let rayleighPhase0 = 3.0 / (16.0 * PI) * (1.0 + mu0 * mu0);
  let sunRad0 = U.uSunColor0 * (U.uSunEnergy0 * U.uRadianceScale);
  let dither = fract(52.9829189 * fract(dot(vec2f(xy), vec2f(0.06711056, 0.00583715))) + U.uLandPhase);

  var T = vec3f(1.0);
  // Pre-attenuate transmittance if the camera lies outside the shadow cascade box.
  if (boxStart > 1.0) {
    let preSteps = 2;
    let preDt = boxStart / f32(preSteps);
    for (var p = 0; p < preSteps; p++) {
      var pos = origin + dir * ((f32(p) + 0.5) * preDt);
      let r = max(length(pos), U.uGroundR);
      let h = max(0.0, r - U.uGroundR);
      let dens = U.uDensityScale * levelAir(dot(pos / r, dir));
      let ext = U.uBetaRayleigh * (exp(-h / U.uRayleighScaleHeight) * dens)
        + U.uBetaMieExtinction * (exp(-h / U.uMieScaleHeight) * dens)
        + U.uBetaOzone * (ozoneDensity(h) * dens);
      T *= exp(-ext * preDt);
    }
  }

  let span = boxEnd - boxStart;
  let maxSteps: i32 = select(16, 24, isSky || span > 8000.0);
  let steps: i32 = clamp(i32(ceil(span / 180.0)), 2, maxSteps);
  let invSteps = 1.0 / f32(steps);
  var lossR = vec3f(0.0);
  var lossM = vec3f(0.0);
  var landLit = vec2f(0.0);
  // Include unshaded air before boxStart in gLandLit to match airPastHills.
  if (boxStart > 0.0) {
    let preLen = min(boxStart, 24000.0);
    landLit += vec2f(preLen, preLen);
  }
  var prev = boxStart;
  for (var i: i32 = 0; i < 24; i++) {
    if (i >= steps) { break; }
    let f1 = f32(i + 1) * invSteps;
    // Slight quadratic bias near the camera where ridges are crispest.
    let next = boxStart + span * (0.45 * f1 + 0.55 * f1 * f1);
    let ds = next - prev;
    let sMid = prev + dither * ds;
    let at = landEye + landRay * sMid;
    var dark = 0.0;
    if (all(at >= vec3f(0.0)) && all(at <= vec3f(1.0))) {
      let rim = abs(at.xy * 2.0 - 1.0);
      dark = (1.0 - smoothstep(0.86, 1.0, max(rim.x, rim.y)))
        * (1.0 - textureSampleCompareLevel(tLand, sLand, vec2f(at.x, 1.0 - at.y), U.uLandLayer, at.z - U.uLandBias));
    }
    let shadeAmt = U.uLandShade * dark;
    let seg24 = max(0.0, min(next, 24000.0) - prev);
    landLit += vec2f(1.0 - shadeAmt, 1.0) * seg24;

    var pos = origin + dir * (0.5 * (prev + next));
    let posR = length(pos);
    if (posR < U.uGroundR && posR > 1.0) { pos *= U.uGroundR / posR; }
    let radius = max(length(pos), U.uGroundR);
    let altitude = max(0.0, radius - U.uGroundR);
    let radial = pos / radius;
    let dens = U.uDensityScale * levelAir(dot(radial, dir));
    let rayleighDensity = exp(-altitude / U.uRayleighScaleHeight) * dens;
    let mieDensity = exp(-altitude / U.uMieScaleHeight) * dens;
    let ext = U.uBetaRayleigh * rayleighDensity + U.uBetaMieExtinction * mieDensity
      + U.uBetaOzone * ozoneDensity(altitude) * dens;
    let tr = exp(-ext * ds);
    if (shadeAmt > 0.001 && altitude <= U.uTopAltitude) {
      let sunMu = dot(radial, sunDir0);
      let ratio = U.uGroundR / radius;
      let horizonMu = -sqrt(max(0.0, 1.0 - ratio * ratio));
      let clearance = sunMu - horizonMu;
      let band = (ds / radius) * 2.0 + 0.025;
      var vis = 1.0;
      if (clearance <= -band) {
        vis = 0.0;
      } else if (clearance < band) {
        let halfSeg = dir * (ds * 0.5);
        let e0 = solarHorizonClearance(pos - halfSeg, sunDir0);
        let e1 = solarHorizonClearance(pos + halfSeg, sunDir0);
        vis = clamp(0.5 + clearance / max(abs(e1 - e0), 1e-6), 0.0, 1.0);
      }
      let eclipsing = U.uLocalOccluderCount > 0 || U.uEclipseEnabled >= 0.5;
      let ecl = select(1.0, eclipseVisibility(pos, sunDir0), eclipsing);
      if (vis * ecl > 0.0) {
        let lightDepth = sunlightOpticalDepth(altitude, sunMu);
        let sunDepth = vec3f(
          lightDepth.r * U.uRayleighScaleHeight,
          lightDepth.g * U.uMieScaleHeight,
          lightDepth.b * U.uOzoneHalfWidth
        ) * U.uDensityScale;
        let sunTr = exp(-min(U.uBetaRayleigh * sunDepth.x + U.uBetaMieExtinction * sunDepth.y + U.uBetaOzone * sunDepth.z, vec3f(50.0)));
        let w = T * integratedLength(ext, ds, tr) * sunTr * sunRad0 * (vis * ecl * shadeAmt);
        lossR += w * (U.uBetaRayleigh * (rayleighDensity * rayleighPhase0));
        lossM += w * (U.uBetaMieScatter * mieDensity);
      }
    }
    T *= tr;
    prev = next;
  }
  if (t1 > boxEnd && boxEnd < 24000.0) {
    let tail = min(t1, 24000.0) - boxEnd;
    landLit += vec2f(tail, tail);
  }
  let sunny = select(1.0, landLit.x / landLit.y, landLit.y > 0.0);
  textureStore(outHill, xy, 0, vec4f(lossR, sunny));
  textureStore(outHill, xy, 1, vec4f(lossM, linDepth));
}
`;

// Reusable lookup functions injected into atmosphere-wgsl.js.
export const atmosphereLutLookupWGSL = /* wgsl */`
fn airMiePhase(direction: vec3f, sunDir: vec3f, originUp: vec3f) -> f32 {
  let g = clamp(U.uMieAsymmetry, -0.95, 0.95);
  let g2 = g * g;
  let mu = dot(direction, sunDir);
  return (1.0 - g2) / (4.0 * PI * pow(max(0.025, 1.0 + g2 - 2.0 * g * mu), 1.5))
    + aureole(mu) + needles(direction, sunDir, originUp);
}

fn sampleAirSkyLut(direction: vec3f, pixel: vec2f, radiance: ptr<function, vec3f>, transmittance: ptr<function, vec3f>) {
  let sinE = clamp(dot(direction, U.uSkyUp), -1.0, 1.0);
  let elev = asin(sinE);
  let az = atan2(dot(direction, U.uSkyRight), dot(direction, U.uSkyForward));
  let horizon = U.uSkyHorizon;
  let s = select(
    -sqrt(clamp((horizon - elev) / max(0.5 * PI + horizon, 1e-5), 0.0, 1.0)),
    sqrt(clamp((elev - horizon) / max(0.5 * PI - horizon, 1e-5), 0.0, 1.0)),
    elev >= horizon
  );
  // Subtle triangular IGN dither avoids subtle bilinear Mach bands on smooth twilight gradients.
  let ign = fract(52.9829189 * fract(dot(floor(pixel), vec2f(0.06711056, 0.00583715))));
  let jitter = (ign - 0.5) * 0.35;
  let u = az * (0.5 / PI) + 0.5 + jitter / ${SKY_LUT_W}.0;
  // Damp vertical jitter near the sharp planet horizon seam.
  let nearHorizon = smoothstep(0.0, 0.04, abs(s));
  let vCoord = clamp((s * 0.5 + 0.5) * ${SKY_LUT_H - 1}.0 + jitter * nearHorizon, 0.0, ${SKY_LUT_H - 1}.0);
  let v = (vCoord + 0.5) / ${SKY_LUT_H}.0;
  let b0 = textureSampleLevel(tAirSky, sAirSky, vec2f(u, v), 0, 0.0);
  let b1 = textureSampleLevel(tAirSky, sAirSky, vec2f(u, v), 1, 0.0);
  let b2 = textureSampleLevel(tAirSky, sAirSky, vec2f(u, v), 2, 0.0);
  var L = b0.rgb;
  let originUp = normalize(U.uCameraLocal);
  if (U.uSunEnergy0 > 0.00001) {
    L += b1.rgb * airMiePhase(direction, normalize(U.uSunDirection0), originUp);
  }
  if (U.uSunEnergy1 > 0.00001) {
    L += b2.rgb * airMiePhase(direction, normalize(U.uSunDirection1), originUp);
  }
  *radiance = max(L, vec3f(0.0));
  *transmittance = clamp(vec3f(b0.a, b1.a, b2.a), vec3f(0.0), vec3f(1.0));
}

fn sampleAirFrustumLut(uv: vec2f, distance: f32, direction: vec3f, pixel: vec2f, radiance: ptr<function, vec3f>, transmittance: ptr<function, vec3f>) {
  let dMax = max(U.uAirFrustumMax, 1.0);
  let d = clamp(distance, 0.0, dMax);
  let nMinus1 = ${FRUSTUM_D - 1}.0;
  let sRaw = sqrt(d / dMax) * nMinus1;
  let k = min(floor(sRaw), nMinus1 - 1.0);
  let tA = dMax * (k / nMinus1) * (k / nMinus1);
  let tB = dMax * ((k + 1.0) / nMinus1) * ((k + 1.0) / nMinus1);
  // Linear-in-distance fraction between quadratic slices prevents 2x near-field error in slice 0..1.
  let fLin = clamp((d - tA) / max(tB - tA, 1e-5), 0.0, 1.0);
  let ign = fract(52.9829189 * fract(dot(floor(pixel), vec2f(0.06711056, 0.00583715))));
  let zDither = (ign - 0.5) * 0.25 * smoothstep(0.5, 2.0, k + fLin);
  let z = clamp(k + fLin + zDither, 0.0, nMinus1);
  let xy = clamp(uv, vec2f(0.5 / ${FRUSTUM_W}.0, 0.5 / ${FRUSTUM_H}.0), vec2f(1.0 - 0.5 / ${FRUSTUM_W}.0, 1.0 - 0.5 / ${FRUSTUM_H}.0));
  let b0 = textureSampleLevel(tAirFrustum, sAirFrustum, vec3f(xy, (z + 0.5) / ${FRUSTUM_D * 3}.0), 0.0);
  let b1 = textureSampleLevel(tAirFrustum, sAirFrustum, vec3f(xy, (${FRUSTUM_D}.0 + z + 0.5) / ${FRUSTUM_D * 3}.0), 0.0);
  let b2 = textureSampleLevel(tAirFrustum, sAirFrustum, vec3f(xy, (${FRUSTUM_D * 2}.0 + z + 0.5) / ${FRUSTUM_D * 3}.0), 0.0);
  var L = b0.rgb;
  let originUp = normalize(U.uCameraLocal);
  if (U.uSunEnergy0 > 0.00001) {
    L += b1.rgb * airMiePhase(direction, normalize(U.uSunDirection0), originUp);
  }
  if (U.uSunEnergy1 > 0.00001) {
    L += b2.rgb * airMiePhase(direction, normalize(U.uSunDirection1), originUp);
  }
  *radiance = max(L, vec3f(0.0));
  *transmittance = clamp(vec3f(b0.a, b1.a, b2.a), vec3f(0.0), vec3f(1.0));
}

fn sampleHillAirBilateral(pixel: vec2f, isSky: bool, forwardDepth: f32, direction: vec3f, sunny: ptr<function, f32>) -> vec3f {
  let dims = vec2i(textureDimensions(tHillAir));
  let hPos = (pixel - 0.5) * 0.5;
  let base = vec2i(floor(hPos));
  let f = fract(hPos);
  var sumR = vec3f(0.0);
  var sumM = vec3f(0.0);
  var sumS = 0.0;
  var sumW = 0.0;
  for (var j: i32 = 0; j < 2; j++) {
    for (var i: i32 = 0; i < 2; i++) {
      let c = clamp(base + vec2i(i, j), vec2i(0), dims - vec2i(1));
      let l0 = textureLoad(tHillAir, c, 0, 0);
      let l1 = textureLoad(tHillAir, c, 1, 0);
      let wx = select(1.0 - f.x, f.x, i == 1);
      let wy = select(1.0 - f.y, f.y, j == 1);
      var dw: f32;
      if (isSky) {
        dw = select(0.0001, 1.0, l1.a < 0.0);
      } else {
        dw = select(0.0001, exp(-abs(l1.a - min(forwardDepth, 65504.0)) / max(forwardDepth * 0.12, 4.0)), l1.a >= 0.0);
      }
      let w = wx * wy * dw;
      sumR += l0.rgb * w;
      sumM += l1.rgb * w;
      sumS += l0.a * w;
      sumW += w;
    }
  }
  let invW = 1.0 / max(sumW, 1e-6);
  *sunny = clamp(sumS * invW, 0.0, 1.0);
  let lossR = sumR * invW;
  let lossM = sumM * invW;
  let mie0 = select(0.0, airMiePhase(direction, normalize(U.uSunDirection0), normalize(U.uCameraLocal)), U.uSunEnergy0 > 0.00001);
  return max(lossR + lossM * mie0, vec3f(0.0));
}
`;

// Reusable storage-buffer trilinear lookup for LiteCloudMarchWebGPU (shade stage).
// Uses zero sampled texture slots (cloud shade is already at the 16-texture limit).
export const cloudAirFrustumLookupWGSL = (binding) => /* wgsl */`
struct AirVoxel {
  a: vec2u,
  b: vec2u,
  c: vec2u,
}
@group(0) @binding(${binding}) var<storage, read> tAirFrustumBuf: array<AirVoxel>;

fn unpackAirVoxel(idx: u32) -> array<vec4f, 3> {
  let v = tAirFrustumBuf[idx];
  return array<vec4f, 3>(
    vec4f(unpack2x16float(v.a.x), unpack2x16float(v.a.y)),
    vec4f(unpack2x16float(v.b.x), unpack2x16float(v.b.y)),
    vec4f(unpack2x16float(v.c.x), unpack2x16float(v.c.y)),
  );
}

fn sampleCloudAirFrustum(uv: vec2f, distance: f32, direction: vec3f, radiance: ptr<function, vec3f>, transmittance: ptr<function, vec3f>) {
  let dMax = max(U.uAirFrustumMax, 1.0);
  let d = clamp(distance, 0.0, dMax);
  let nMinus1 = ${FRUSTUM_D - 1}.0;
  let sRaw = sqrt(d / dMax) * nMinus1;
  let kz = u32(min(floor(sRaw), nMinus1 - 1.0));
  let kf = f32(kz);
  let tA = dMax * (kf / nMinus1) * (kf / nMinus1);
  let tB = dMax * ((kf + 1.0) / nMinus1) * ((kf + 1.0) / nMinus1);
  let fz = clamp((d - tA) / max(tB - tA, 1e-5), 0.0, 1.0);

  let fxPos = clamp(uv.x * ${FRUSTUM_W}.0 - 0.5, 0.0, ${FRUSTUM_W - 1}.0);
  let fyPos = clamp(uv.y * ${FRUSTUM_H}.0 - 0.5, 0.0, ${FRUSTUM_H - 1}.0);
  let x0 = u32(floor(fxPos));
  let y0 = u32(floor(fyPos));
  let x1 = min(x0 + 1u, ${FRUSTUM_W - 1}u);
  let y1 = min(y0 + 1u, ${FRUSTUM_H - 1}u);
  let fx = fxPos - f32(x0);
  let fy = fyPos - f32(y0);

  let w00 = (1.0 - fx) * (1.0 - fy);
  let w10 = fx * (1.0 - fy);
  let w01 = (1.0 - fx) * fy;
  let w11 = fx * fy;

  let i00 = (y0 * ${FRUSTUM_W}u + x0) * ${FRUSTUM_D}u + kz;
  let i10 = (y0 * ${FRUSTUM_W}u + x1) * ${FRUSTUM_D}u + kz;
  let i01 = (y1 * ${FRUSTUM_W}u + x0) * ${FRUSTUM_D}u + kz;
  let i11 = (y1 * ${FRUSTUM_W}u + x1) * ${FRUSTUM_D}u + kz;

  var b0 = vec4f(0.0);
  var b1 = vec4f(0.0);
  var b2 = vec4f(0.0);
  let c00a = unpackAirVoxel(i00); let c00b = unpackAirVoxel(i00 + 1u);
  let c10a = unpackAirVoxel(i10); let c10b = unpackAirVoxel(i10 + 1u);
  let c01a = unpackAirVoxel(i01); let c01b = unpackAirVoxel(i01 + 1u);
  let c11a = unpackAirVoxel(i11); let c11b = unpackAirVoxel(i11 + 1u);
  b0 = w00 * mix(c00a[0], c00b[0], fz) + w10 * mix(c10a[0], c10b[0], fz)
     + w01 * mix(c01a[0], c01b[0], fz) + w11 * mix(c11a[0], c11b[0], fz);
  b1 = w00 * mix(c00a[1], c00b[1], fz) + w10 * mix(c10a[1], c10b[1], fz)
     + w01 * mix(c01a[1], c01b[1], fz) + w11 * mix(c11a[1], c11b[1], fz);
  b2 = w00 * mix(c00a[2], c00b[2], fz) + w10 * mix(c10a[2], c10b[2], fz)
     + w01 * mix(c01a[2], c01b[2], fz) + w11 * mix(c11a[2], c11b[2], fz);

  let g = clamp(U.uMieAsymmetry, -0.95, 0.95);
  let g2 = g * g;
  var L = b0.rgb;
  if (U.uSunEnergy0 > 0.00001) {
    let mu0 = dot(direction, normalize(U.uSunDirection0));
    let miePhase0 = (1.0 - g2) / (4.0 * PI * pow(max(0.025, 1.0 + g2 - 2.0 * g * mu0), 1.5));
    L += b1.rgb * miePhase0;
  }
  if (U.uSunEnergy1 > 0.00001) {
    let mu1 = dot(direction, normalize(U.uSunDirection1));
    let miePhase1 = (1.0 - g2) / (4.0 * PI * pow(max(0.025, 1.0 + g2 - 2.0 * g * mu1), 1.5));
    L += b2.rgb * miePhase1;
  }
  *radiance = max(L, vec3f(0.0));
  *transmittance = clamp(vec3f(b0.a, b1.a, b2.a), vec3f(0.0), vec3f(1.0));
}
`;

const _sun = new THREE.Vector3();
const _up = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();

// A ray from a point at most d from the eye can be translated to the eye
// and still intersect both discs if each radius grows by d. Disjoint cones
// to the enlarged spheres therefore rule out any eclipse in that ball.
// Keep the lower end of the bracket, with room for normalized f32 directions.
export function clearAirRadius(u, limit) {
  const count = u.uLocalOccluderCount.value;
  if (!count || !u.uLocalStarCount.value) return 0;
  const eye = u.uCameraLocal.value;
  let clear = limit;
  for (let k = 0; k < Math.min(2, u.uLocalStarCount.value); k++) {
    const s = u.uLocalStars.value[k];
    const x = s.x - eye.x, y = s.y - eye.y, z = s.z - eye.z;
    const distance = Math.hypot(x, y, z);
    for (let i = 0; i < count; i++) {
      const b = u.uLocalOccluders.value[i];
      const a = b.x - eye.x, c = b.y - eye.y, d = b.z - eye.z;
      const range = Math.hypot(a, c, d);
      if (!(range > b.w && distance > s.w)) return 0;
      const dot = (a * x + c * y + d * z) / (distance * range);
      const separation = Math.acos(Math.min(1, Math.max(-1, dot))) - 0.006;
      let lo = 0, hi = Math.min(clear, range - b.w, distance - s.w);
      for (let j = 0; j < 11; j++) {
        const mid = 0.5 * (lo + hi);
        if (Math.asin((s.w + mid) / distance) + Math.asin((b.w + mid) / range) < separation) lo = mid;
        else hi = mid;
      }
      clear = lo;
      if (!(clear > 0)) return 0;
    }
  }
  return clear;
}

export class AtmosphereLut {
  constructor(renderer, { useLogDepth = false } = {}) {
    this.renderer = renderer;
    this.device = renderer.backend.device;
    this.useLogDepth = Boolean(useLogDepth);
    this.skyTexture = null;
    this.skyWriteView = null;
    this.frustumTexture = null;
    this.frustumWriteView = null;
    this.frustumBuffer = null;
    this.hillTexture = null;
    this.hillWriteView = null;
    this.hillSize = [0, 0];
    this.uniformBuffer = null;
    this.uniformViews = uniformViews(packedLutLayout);
    this.sky = new AirBindings(this.device, 'AtmosphereSkyLut.bg');
    this.frustum = new AirBindings(this.device, 'AtmosphereFrustumLut.bg');
    this.hill = new AirBindings(this.device, 'AtmosphereHillPass.bg');
    this.samplerLinearClamp = null;
    this.samplerCompare = null;
    this.passes = null;
    this.disposed = false;
  }

  _ensureResources() {
    if (this.skyTexture || this.disposed) return;
    const { device } = this;
    const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING;
    this.skyTexture = device.createTexture({
      label: 'atmosphere.sky-lut',
      size: [SKY_LUT_W, SKY_LUT_H, 3],
      format: 'rgba16float',
      usage,
    });
    this.skyWriteView = this.skyTexture.createView({ dimension: '2d-array', arrayLayerCount: 3 });

    this.frustumTexture = device.createTexture({
      label: 'atmosphere.frustum-lut',
      dimension: '3d',
      size: [FRUSTUM_W, FRUSTUM_H, FRUSTUM_D * 3],
      format: 'rgba16float',
      usage,
    });
    this.frustumWriteView = this.frustumTexture.createView({ dimension: '3d' });

    this.frustumBuffer = device.createBuffer({
      label: 'atmosphere.frustum-buf',
      size: FRUSTUM_W * FRUSTUM_H * FRUSTUM_D * 24,
      usage: GPUBufferUsage.STORAGE,
    });

    this.uniformBuffer = device.createBuffer({
      label: 'atmosphere.lut.uniforms',
      size: packedLutLayout.byteSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.samplerLinearClamp = device.createSampler({
      addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge',
      magFilter: 'linear', minFilter: 'linear',
    });
    this.samplerCompare = device.createSampler({ compare: 'less-equal' });

    this.passes = {
      sky: kernel(device, 'AtmosphereSkyLut', skyLutWGSL.replace(
        'override STELLAR_UNION_OCCLUSION: bool = true;',
        'const STELLAR_UNION_OCCLUSION: bool = false;',
      )),
      frustum: kernel(device, 'AtmosphereFrustumLut', frustumLutWGSL.replace(
        'override STELLAR_UNION_OCCLUSION: bool = true;',
        'const STELLAR_UNION_OCCLUSION: bool = false;',
      )),
      hill: kernel(device, 'AtmosphereHillPass', hillAirWGSL
        .replace('override STELLAR_UNION_OCCLUSION: bool = true;', 'const STELLAR_UNION_OCCLUSION: bool = false;')
        .replace('override USE_LOG_DEPTH: bool = false;', `const USE_LOG_DEPTH: bool = ${this.useLogDepth ? 'true' : 'false'};`)),
    };
    this.unionPasses = null;
    this._ensureHillTarget(1, 1);
  }

  _getPasses(union) {
    if (!union) return this.passes;
    if (!this.unionPasses) {
      const { device } = this;
      this.unionPasses = {
        sky: kernel(device, 'AtmosphereSkyLutUnion', skyLutWGSL),
        frustum: kernel(device, 'AtmosphereFrustumLutUnion', frustumLutWGSL),
        hill: kernel(device, 'AtmosphereHillPassUnion', hillAirWGSL.replace(
          'override USE_LOG_DEPTH: bool = false;',
          `const USE_LOG_DEPTH: bool = ${this.useLogDepth ? 'true' : 'false'};`,
        )),
      };
    }
    return this.unionPasses;
  }

  _ensureHillTarget(halfW, halfH) {
    if (this.hillTexture && this.hillSize[0] === halfW && this.hillSize[1] === halfH) return;
    this.hillTexture?.destroy();
    this.hillTexture = this.device.createTexture({
      label: 'atmosphere.hill-air',
      size: [halfW, halfH, 2],
      format: 'rgba16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
    });
    this.hillWriteView = this.hillTexture.createView({ dimension: '2d-array', arrayLayerCount: 2 });
    this.hillSize = [halfW, halfH];
  }

  async checkCompilation() {
    this._ensureResources();
    if (!this.passes) return;
    await Promise.all(Object.values(this.passes).map((p) => p.checkCompilation()));
  }

  prewarm() {
    this._ensureResources();
    if (!this.passes) return Promise.resolve();
    return Promise.all(Object.values(this.passes).map((p) => p.ready));
  }

  // Decide whether the current view can safely use the low-frequency LUTs,
  // update uniforms, and dispatch the sky, frustum, and optional half-res hill passes.
  update(encoder, u, width, height, { enabled = true } = {}) {
    this._ensureResources();
    u.tAirSky.value = this.skyTexture;
    u.tAirFrustum.value = this.frustumTexture;
    u.tHillAir.value = this.hillTexture;

    const r0 = u.uCameraLocal.value.length();
    const groundR = u.uGroundR.value;
    const topR = u.uTopR.value;
    const topAlt = u.uTopAltitude.value;
    const alt = r0 - groundR;
    const rMin = Math.max(1, groundR - 8000);
    const horizonD = (Math.sqrt(Math.max(0, r0 * r0 - rMin * rMin))
      + Math.sqrt(Math.max(0, topR * topR - rMin * rMin))) * 1.02;

    // Keep exact per-pixel path for high-altitude/orbital views looking at the
    // thin atmospheric limb from outside or near the top of the atmosphere.
    const useLut = Boolean(enabled)
      && u.uEnabled.value >= 0.5
      && Boolean(u.tOpticalDepth.value) && Boolean(u.tSkyLight.value)
      && topAlt > 1
      && alt < 0.65 * topAlt;

    u.uAirLutOn.value = useLut ? 1 : 0;
    u.uAirFrustumMax.value = useLut ? Math.max(horizonD, topAlt) : 0;
    u.uAirHillOn.value = 0;

    u.uAirClearTo.value = enabled && !useLut && u.uEnabled.value >= 0.5 && topAlt > 1 && alt >= 0.65 * topAlt
      ? clearAirRadius(u, Math.max(horizonD, 1)) : 0;
    if (!useLut) return false;

    // Orthonormal planet-local horizon basis aligned to primary sun azimuth.
    _up.copy(u.uCameraLocal.value).normalize();
    _sun.copy(u.uSunDirection0.value);
    if (_sun.lengthSq() < 1e-8) _sun.set(0, 1, 0);
    else _sun.normalize();
    _fwd.copy(_sun).addScaledVector(_up, -_sun.dot(_up));
    if (_fwd.lengthSq() < 1e-6) {
      _fwd.set(Math.abs(_up.y) < 0.9 ? 0 : 1, Math.abs(_up.y) < 0.9 ? 1 : 0, 0);
      _fwd.addScaledVector(_up, -_fwd.dot(_up));
    }
    _fwd.normalize();
    _right.crossVectors(_fwd, _up).normalize();

    u.uSkyUp.value.copy(_up);
    u.uSkyForward.value.copy(_fwd);
    u.uSkyRight.value.copy(_right);
    u.uSkyHorizon.value = r0 > groundR ? -Math.acos(Math.min(1, groundR / r0)) : 0;

    const wantHill = u.uLandShade.value > 0.0001 && u.tLand.value && u.tSceneDepth.value;
    u.uAirHillOn.value = wantHill ? 1 : 0;
    if (wantHill) {
      const halfW = Math.max(1, Math.ceil(width / 2));
      const halfH = Math.max(1, Math.ceil(height / 2));
      this._ensureHillTarget(halfW, halfH);
      u.tHillAir.value = this.hillTexture;
    }

    const bytes = packUniforms(packedLutLayout, u, this.uniformViews);
    this.device.queue.writeBuffer(this.uniformBuffer, 0, bytes);

    const optical = resolveGpuTexture(this.renderer, this.device, u.tOpticalDepth.value, '2d');
    const light = resolveGpuTexture(this.renderer, this.device, u.tSkyLight.value, '2d');
    const enc = encoder || this.device.createCommandEncoder({ label: 'AtmosphereLut' });
    const passes = this._getPasses(u.uLocalOccluderCount.value > 1);
    const { sky, frustum, hill } = this;
    sky.buffer(0, this.uniformBuffer);
    sky.texture(1, optical);
    sky.set(2, this.samplerLinearClamp);
    sky.texture(3, light);
    sky.set(4, this.samplerLinearClamp);
    sky.set(5, this.skyWriteView);
    let pass = enc.beginComputePass({ label: 'AtmosphereSkyLut' });
    sky.bind(pass, passes.sky.pipeline);
    pass.dispatchWorkgroups(SKY_LUT_W / 8, SKY_LUT_H / 8);
    pass.end();

    frustum.buffer(0, this.uniformBuffer);
    frustum.texture(1, optical);
    frustum.set(2, this.samplerLinearClamp);
    frustum.texture(3, light);
    frustum.set(4, this.samplerLinearClamp);
    frustum.set(5, this.frustumWriteView);
    frustum.buffer(6, this.frustumBuffer);
    pass = enc.beginComputePass({ label: 'AtmosphereFrustumLut' });
    frustum.bind(pass, passes.frustum.pipeline);
    pass.dispatchWorkgroups(Math.ceil(FRUSTUM_W / 8), Math.ceil(FRUSTUM_H / 8));
    pass.end();

    if (wantHill) {
      hill.buffer(0, this.uniformBuffer);
      hill.texture(1, resolveGpuTexture(this.renderer, this.device, u.tSceneDepth.value, 'depth'));
      hill.texture(2, optical);
      hill.set(3, this.samplerLinearClamp);
      hill.texture(4, resolveGpuTexture(this.renderer, this.device, u.tLand.value, 'depth'), { dimension: '2d-array' });
      hill.set(5, this.samplerCompare);
      hill.set(6, this.hillWriteView);
      pass = enc.beginComputePass({ label: 'AtmosphereHillPass' });
      hill.bind(pass, passes.hill.pipeline);
      pass.dispatchWorkgroups(Math.ceil(this.hillSize[0] / 8), Math.ceil(this.hillSize[1] / 8));
      pass.end();
    }

    if (!encoder) this.device.queue.submit([enc.finish()]);
    return true;
  }

  dispose() {
    this.disposed = true;
    this.sky.clear();
    this.frustum.clear();
    this.hill.clear();
    this.skyTexture?.destroy();
    this.frustumTexture?.destroy();
    this.frustumBuffer?.destroy();
    this.hillTexture?.destroy();
    this.uniformBuffer?.destroy();
    this.skyTexture = this.skyWriteView = null;
    this.frustumTexture = this.frustumWriteView = this.frustumBuffer = null;
    this.hillTexture = this.hillWriteView = null;
    this.uniformBuffer = null;
    this.passes = null;
    this.unionPasses = null;
  }
}
