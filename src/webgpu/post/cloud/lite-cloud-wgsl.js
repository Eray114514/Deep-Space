import { thermalBudget } from './thermal-budget.js';
// WGSL shaders for the WebGPU Lite Cloud pass:
//   1. shadowShader    (sun-aligned cloud transmittance map, 1024x1024 with mipmaps)
//   2. marchShader     (low-res 3-MRT shell march: radiance, aux depth-range, shaft loss)
//   3. resolveShader   (2x temporal Catmull-Rom upsampling & variance clamping)
//   4. compositeShader (full-res blend over lit scene + surface cloud shadow)
//   5. listenerProbe   (1x1 audio density probe at camera position)
import { HAZE_WGSL } from '../common/haze-in-air.js';
import { wgslStructFromLayout, fullscreenVsWGSL, depthHelpersWGSL } from '../common/depth-wgsl.js';
import { ringShadowUniformLayout, ringShadowWGSL } from '../common/ring-shadow-wgsl.js';
import { atmosphereTransportUniformLayout, makeAtmosphereTransportWGSL } from '../atmosphere/atmosphere-transport-wgsl.js';
import {
  cloudFieldUniformLayout,
  cloudFieldBindingsWGSL,
  cloudFieldTextures,
  shadowLookupUniformLayout,
  weatherAtlasWGSL,
  cloudHelpersWGSL,
  cloudFieldWGSL,
  shadowLookupWGSL,
  surfaceShadow,
  frontCoverageWGSL,
} from './cloud-field-wgsl.js';
import { CLOUD_DIFFUSE_GAIN, CLOUD_AMBIENT_GAIN, shaderFloat } from '../../../cloud/cloud-light.js';
import { thermalFieldWGSL, thermalLayout } from './thermal-field-wgsl.js';
import { farViewWGSL } from './far-deck-wgsl.js';
import { reliefLookupWGSL, reliefViewWGSL } from './cloud-relief-wgsl.js';
import { DROP_FALL_SPEED } from '../../../weather/wind.js';
import { hillSunWGSL } from './hill-shade.js';
import { iceLightWGSL, thermalIceWGSL, thermalIceMarchWGSL, thermalIceBackWGSL } from './thermal-ice-wgsl.js';
import {
  solarLookupWGSL, thermalFarWGSL, thermalResolveWGSL, thermalTraceWGSL, thermalMarchWGSL, thermalStoreWGSL, thermalShadeWGSL,
} from './thermal-trace-wgsl.js';
import { cloudLightLookupWGSL, gridSize } from './cloud-light-volume.js';

// ---------------------------------------------------------------- 1. Shadow map

export const cloudShadowUniformLayout = [
  ...cloudFieldUniformLayout,
  ['uCameraLocal', 'vec3f'],
  ['uSunDirection0', 'vec3f'],
  ['uShadowExtent', 'f32'],
  ['uShadowX', 'vec3f'],
  ['uExtinction', 'f32'],
  ['uShadowY', 'vec3f'],
  ['uShadowCenter', 'vec2f'],
  ['uClipLeft', 'vec3f'],
  ['uClipRight', 'vec3f'],
];

export const cloudShadowTextures = cloudFieldTextures;

export const cloudShadowWGSL = /* wgsl */`
${wgslStructFromLayout('CloudShadowUniforms', cloudShadowUniformLayout)}

@group(0) @binding(0) var<uniform> U: CloudShadowUniforms;
${cloudFieldBindingsWGSL}

${fullscreenVsWGSL}
${cloudFieldWGSL}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let vUv = in.vUv;
  let sun = normalize(U.uSunDirection0);
  let texel = U.uShadowExtent / 512.0;
  gFootprint = texel * 2.2;
  gStepFilter = 0.0;
  gFarSmall = smoothstep(350.0, 1200.0, texel);
  gFarWide = smoothstep(2500.0, 8000.0, texel);
  let xy = U.uShadowCenter + (vUv * 2.0 - 1.0) * U.uShadowExtent;
  let point = vec3f(xy, 1.0);
  if (min(dot(U.uClipLeft, point), dot(U.uClipRight, point)) < 0.0) {
    return vec4f(1.0);
  }
  let origin = U.uShadowX * xy.x + U.uShadowY * xy.y;
  var transmittance: f32 = 1.0;
  var front: f32 = 1.0;
  var back: f32 = 1.0;
  var blockingDepth: f32 = 1.0;
  let top = shellHits(origin, sun, U.uShellTop);
  if (top.y > top.x) {
    let base = shellHits(origin, sun, U.uShellBase);
    let s0 = select(top.x, base.y, base.y > base.x);
    let s1 = top.y;
    if (s1 > s0) {
      let lift0 = liftAt(origin + sun * s0);
      let lift1 = liftAt(origin + sun * mix(s0, s1, 0.5));
      let lclHeadroom = 1800.0 * (U.uShellDepth / 11000.0);
      let rBase = U.uShellBase + max(min(lift0, lift1) - 150.0, 0.0);
      let rLiftTop = min(U.uShellTop, U.uShellBase + max(lift0, lift1) + U.uShellDepth + lclHeadroom);
      let bHit = select(base, shellHits(origin, sun, rBase), rBase > U.uShellBase);
      let lHit = select(top, shellHits(origin, sun, rLiftTop), rLiftTop < U.uShellTop);
      var m0 = select(lHit.x, bHit.y, bHit.y > bHit.x);
      var m1 = select(s0, lHit.y, lHit.y > lHit.x);
      if (m1 > m0) {
        let m0Init = m0;
        let mSpanInit = max(m1 - m0, 1.0);
        let w0 = weatherSampleAt(origin + sun * mix(m0, m1, 0.2));
        let w1 = weatherSampleAt(origin + sun * mix(m0, m1, 0.8));
        if (max(w0.cov, w1.cov) > 0.03) {
          applyCloudWeather(w0);
          let c0 = cloudCeiling(origin + sun * mix(m0, m1, 0.15), w0.lift);
          applyCloudWeather(mixWeather(w0, w1, 0.5));
          let c1 = cloudCeiling(origin + sun * mix(m0, m1, 0.50), mix(w0.lift, w1.lift, 0.5));
          applyCloudWeather(w1);
          let c2 = cloudCeiling(origin + sun * mix(m0, m1, 0.85), w1.lift);
          let rCeil = min(rLiftTop, max(max(c0, c1), c2) + 500.0);
          if (rCeil < rLiftTop) {
            let cHit = shellHits(origin, sun, rCeil);
            if (cHit.y > cHit.x) {
              m0 = select(cHit.x, bHit.y, bHit.y > bHit.x);
              m1 = cHit.y;
            } else {
              m1 = m0;
            }
          }
          if (m1 > m0) {
            let mSpan = m1 - m0;
            let fullSpan = max(s1 - s0, 1.0);
            let steps = clamp(i32(18.0 + mSpan / 1200.0), 18, 30);
            let ds = mSpan / f32(steps);
            var tau: f32 = 0.0;
            var hit = false;
            var previous: f32 = 0.0;
            var prevDepth = (s1 - m1) / fullSpan;
            gFootprint = texel * 2.2;
            gStepFilter = ds * 0.5;
            for (var i: i32 = 0; i < 30; i++) {
              if (i >= steps) { break; }
              let s = m1 - (f32(i) + 0.5) * ds;
              let uw = sat(((s - m0Init) / mSpanInit - 0.2) / 0.6);
              let currDepth = (s1 - s) / fullSpan;
              let wi = mixWeather(w0, w1, uw);
              applyCloudWeather(wi);
              let samplePos = origin + sun * s;
              gColumnDetail = columnDetail(distance(samplePos, U.uCameraLocal));
              let density = cloudDensity(samplePos, wi.cov, 1, 0.0, wi.lift);
              if (density > 0.002) {
                if (!hit) {
                  let frac = sat((0.002 - previous) / max(density - previous, 1e-4));
                  front = mix(prevDepth, currDepth, frac);
                  hit = true;
                }
                back = (s1 - (s - 0.5 * ds)) / fullSpan;
              } else if (hit && previous > 0.002) {
                let frac = sat((previous - 0.002) / max(previous - density, 1e-4));
                back = mix(prevDepth, currDepth, frac);
              }
              previous = density;
              prevDepth = currDepth;
              // Keep the first optical depth of one in the spare channel.
              // A high turret can shadow a lower shelf across clear air.
              let mass = density * ds;
              let remaining = 1.0 / U.uExtinction - tau;
              if (remaining > 0.0 && mass >= remaining) {
                blockingDepth = currDepth + (remaining / mass - 0.5) * ds / fullSpan;
              }
              tau += mass;
            }
            transmittance = exp(-tau * U.uExtinction);
          }
        }
      }
    }
  }
  return vec4f(transmittance, front, back, blockingDepth);
}
`;

// ---------------------------------------------------------------- 2. March (3-MRT)

export const cloudMarchUniformLayout = [
  ...atmosphereTransportUniformLayout,
  ...ringShadowUniformLayout,
  ...cloudFieldUniformLayout,
  ...shadowLookupUniformLayout,
  ['uFrame', 'f32'],
  ['uExtinction', 'f32'],
  ['uScatterGain', 'f32'],
  ['uShaftStrength', 'f32'],
  ['uRainClimate', 'vec3f'],
  ['uSquall', 'f32'],
  ['uFlash', 'vec4f'], ['uStrikeR', 'f32'], ['uFilm', 'vec4f'],
  ['uPixelAngle', 'f32'],
  ['uCloudCast', 'f32'],
  ['uLightOrigin', 'vec4f'],
  ['uFlightGrid', 'f32'],
  ['uCloudTint', 'vec3f'],
  ['uSubpixel', 'vec2f'],
  ['uMarchTexel', 'vec2f'],
  ['uSceneJitterUv', 'vec2f'],
  ['uOcclusionDepth', 'f32'],
];

export const cloudMarchTextures = {
  1: { uniform: 'tSceneDepth', kind: 'depth' },
  2: { uniform: 'tOpticalDepth', kind: '2d', sampler: true },
  4: { uniform: 'tSkyLight', kind: '2d', sampler: true },
  6: { uniform: 'uNoise', kind: '3d', sampler: true },
  8: { uniform: 'uCloudTex', kind: '2d' },
  9: { uniform: 'uSurfaceTex', kind: '2d' },
  10: { uniform: 'tShadow', kind: '2d', sampler: true },
  12: { uniform: 'uDetailNoise', kind: '3d', sampler: true },
  14: { uniform: 'tOcclusionDepth', kind: '2d' },
  15: { uniform: 'tCloudLight', kind: '2d', sampler: true },
  17: { uniform: 'uCells', kind: '3d' },
  18: { uniform: 'uPrecipitation', kind: '2d' },
  19: { uniform: 'tCloudField', kind: '2d' },
};

export const thermalMarchLayout = [
  ...cloudMarchUniformLayout, ...thermalLayout, ['uFillOrigins', 'mat3x3f'],
  ['uSolarFrame', 'mat3x3f'], ['uSolarOrigin', 'vec4f'],
];
export const thermalMarchTextures = {
  ...cloudMarchTextures,
  8: null,
  23: { uniform: 'tThermalBounds', kind: 'buffer' },
  25: { uniform: 'tSolarBeam', kind: '3d' },
  15: { uniform: 'tCloudLight', kind: '3d' },
  19: { uniform: 'tCloudField', kind: '3d' },
  20: { uniform: 'tThermalFar', kind: '3d' },
  21: { uniform: 'tThermalFill', kind: '3d' },
  22: { uniform: 'tForecast', kind: '2d' },
};

export function makeCloudMarchWGSL({ steps = 96, thermal = false, stage = 'combined' } = {}) {
  const { packed } = thermalBudget(steps);
  const trace = thermal && stage === 'trace';
  const shade = thermal && stage === 'shade';
  const remote = thermal && stage === 'far';
  const flightSteps = 46;
  // 10–62 m steps take up to 323 samples across the 13.44 km flight
  // grid. Leave room in the loop for the remaining horizon segment.
  const gridSteps = gridSize(steps) > 48 ? 266 : 0;
  const maxLoop = Math.ceil(Math.max(steps, 96) * 2.2) + flightSteps;
  const is56 = steps === 56;
  const start = /* wgsl */`
${wgslStructFromLayout('CloudMarchUniforms', thermal ? thermalMarchLayout : cloudMarchUniformLayout)}

@group(0) @binding(0) var<uniform> U: CloudMarchUniforms;
@group(0) @binding(1) var tSceneDepth: texture_depth_2d;
@group(0) @binding(2) var tOpticalDepth: texture_2d<f32>;
@group(0) @binding(3) var sOpticalDepth: sampler;
@group(0) @binding(4) var tSkyLight: texture_2d<f32>;
@group(0) @binding(5) var sSkyLight: sampler;
@group(0) @binding(6) var uNoise: texture_3d<f32>;
@group(0) @binding(7) var sNoise: sampler;
@group(0) @binding(8) var uCloudTex: texture_2d<f32>;
@group(0) @binding(9) var uSurfaceTex: texture_2d<f32>;
@group(0) @binding(10) var tShadow: texture_2d<f32>;
@group(0) @binding(11) var sShadow: sampler;
@group(0) @binding(12) var uDetailNoise: texture_3d<f32>;
@group(0) @binding(13) var sDetailNoise: sampler;
@group(0) @binding(14) var tOcclusionDepth: texture_2d<f32>;
${thermal ? /* wgsl */`
@group(0) @binding(15) var tCloudLight: texture_3d<f32>;
@group(0) @binding(19) var tCloudField: texture_3d<f32>;
@group(0) @binding(23) var<storage, read> tThermalBounds: array<vec4f>;
@group(0) @binding(20) var tThermalFar: texture_3d<f32>;
@group(0) @binding(21) var tThermalFill: texture_3d<f32>;
@group(0) @binding(22) var tForecast: texture_2d_array<f32>;` : /* wgsl */`
@group(0) @binding(15) var tCloudLight: texture_2d<f32>;
@group(0) @binding(16) var sCloudLight: sampler;
@group(0) @binding(19) var tCloudField: texture_2d<f32>;`}
@group(0) @binding(17) var uCells: texture_3d<f32>;
@group(0) @binding(18) var uPrecipitation: texture_2d<f32>;

${fullscreenVsWGSL}
${depthHelpersWGSL}
${makeAtmosphereTransportWGSL()}
${ringShadowWGSL}
${thermal ? thermalFieldWGSL : cloudFieldWGSL}
${shadowLookupWGSL}
${thermal ? 'var<private> gOverhead: f32;' : cloudLightLookupWGSL(steps)}

struct MarchOut {
  @location(0) color: vec4f,
  @location(1) gAux: vec4f,
  @location(2) gShaft: vec4f,
}

fn hgPhase(mu: f32, g: f32) -> f32 {
  let g2 = g * g;
  let r = inverseSqrt(1.0 + g2 - 2.0 * g * mu);
  return ((1.0 - g2) / (4.0 * PI)) * r * r * r;
}

${!thermal ? '' : !trace ? solarLookupWGSL : 'fn solarTail(q: vec3f, t: f32, cached: f32) -> f32 { return cached; }'}
${shade ? hillSunWGSL(31) : thermal ? 'fn hillSun(p: vec3f) -> vec2f { return vec2f(1.0); }' : ''}
${thermal ? thermalTraceWGSL(thermalBudget(steps)) : ''}

fn cloudPhase(mu: f32, spread: f32) -> f32 {
  let broad = mix(hgPhase(mu, -0.26 * spread), hgPhase(mu, 0.74 * spread), 0.58);
  let aureole = hgPhase(mu, 0.93 * spread);
  return mix(broad, aureole, 0.06);
}

// Scattering direction is fixed for the entire ray. Leave only the
// optical-depth-dependent part of the five octaves inside the march.
struct PhaseSeries { first: vec4f, tail: f32 }
fn phaseSeries(mu: f32) -> PhaseSeries {
  return PhaseSeries(vec4f(cloudPhase(mu, 1.0), cloudPhase(mu, 0.5) * 0.58,
    cloudPhase(mu, 0.25) * 0.3364, cloudPhase(mu, 0.125) * 0.195112),
    cloudPhase(mu, 0.0625) * 0.11316496);
}

fn sunAt(p: vec3f, sunDirection: vec3f) -> vec3f {
  let r = length(p);
  let altitude = clamp(r - U.uGroundR, 0.0, U.uTopAltitude);
  let depth = sunlightOpticalDepth(altitude, dot(p / r, sunDirection));
  let tau = (U.uBetaRayleigh * depth.r * U.uRayleighScaleHeight
    + U.uBetaMieExtinction * depth.g * U.uMieScaleHeight
    + U.uBetaOzone * depth.b * U.uOzoneHalfWidth) * U.uDensityScale;
  return exp(-min(tau, vec3f(50.0))) * depth.a * ringShadowTransmission(p, sunDirection);
}

const CLOUD_DIFFUSE_GAIN: f32 = ${shaderFloat(CLOUD_DIFFUSE_GAIN)};
const CLOUD_AMBIENT_GAIN: f32 = ${shaderFloat(CLOUD_AMBIENT_GAIN)};

fn behindSurface(uv: vec2f, rd: vec3f, forward: f32, r0: f32) -> bool {
  // Include the resolve's 3x3 neighbourhood, reconstruction, subpixel
  // sequence and the grazing filter. A single uncovered texel keeps the ray.
  let dims = vec2f(textureDimensions(tSceneDepth));
  let radius = 5.0 * U.uMarchTexel * dims + 2.0;
  let p = (uv + U.uSceneJitterUv) * dims;
  let lo = max(vec2i(0), vec2i(floor((p - radius) / 8.0)));
  let hi = min(vec2i(textureDimensions(tOcclusionDepth)) - 1, vec2i(floor((p + radius) / 8.0)));
  var minDepth = 1.0;
  for (var y = lo.y; y <= hi.y; y++) {
    for (var x = lo.x; x <= hi.x; x++) {
      let z = textureLoad(tOcclusionDepth, vec2i(x, y), 0).x;
      if (z <= 0.0) { return false; }
      minDepth = min(minDepth, z);
    }
  }
  if (minDepth > U.uOcclusionDepth) { return true; }
  // A low hill may be farther away than the vertical gap and still
  // completely hide the deck. Bound the entire filter cone, including
  // jitter. Normalising a perspective ray (z = -1) cannot increase its
  // differential. Each world/local rotation preserves that bound.
  let slope = vec2f(U.uInvProjection[0][0], U.uInvProjection[1][1]);
  let spread = 2.0 * length((radius + 2.0) / dims * slope) + 0.0001;
  if (forward <= spread) { return false; }
  let zFar = decodeLinearDepth(minDepth, U.uInvProjection, U.uCameraFar);
  let t = zFar / (forward - spread);
  let radial = dot(U.uCameraLocal / r0, rd) + spread;
  // sqrt(R^2 + 2Rt*radial + t^2) <= R + t*radial + t^2/(2R).
  // The starting point is inside the base sphere, so convexity covers
  // all shorter rays. Retain a margin for float32 and grazing surfaces.
  let gap = U.uShellBase - r0;
  return t * (radial + 0.5 * t / r0) < gap - max(4.0, 0.02 * gap);
}

// Where a ray ends for the clouds: at a mountainside that goes on all round the cell.
// Followed on behind it the ray met clouds that are not to be seen, and as nobody can
// tell afterwards how much of its light came from in front, their outlines showed on
// the slope. A cell with anything nearer, farther or the sky beside it is asked for all
// of its ray by the pixels there, and has to go on (frontCoverage).
fn cloudCut(uv: vec2f, rd: vec3f, forward: f32) -> f32 {
  let own = sampleDepthNearest(tSceneDepth, uv + U.uSceneJitterUv);
  if (isSkyDepth(own)) { return 1.0e12; }
  let reach = decodeLinearDepth(own, U.uInvProjection, U.uCameraFar);
  for (var i = 0; i < 9; i++) {
    if (i == 4) { continue; }
    let o = vec2f(f32(i % 3 - 1), f32(i / 3 - 1)) * 1.75 * U.uMarchTexel;
    let there = sampleDepthNearest(tSceneDepth, uv + o + U.uSceneJitterUv);
    if (isSkyDepth(there) || abs(decodeLinearDepth(there, U.uInvProjection, U.uCameraFar) - reach) > 0.3 * reach) { return 1.0e12; }
  }
  return unliftedDistance(U.uCameraLocal, rd, reach / max(forward, 0.0005), U.uGroundR);
}

// Elevation of the star relative to the depressed horizon of the
// sample. As the planet turns, high ice and turrets keep catching light
// after the lower deck has entered shadow.
fn grazingLight(radius: f32, solarCosine: f32) -> f32 {
  let horizonDip = sqrt(max(0.0, (radius - U.uGroundR) * (radius + U.uGroundR))) / radius;
  return smoothstep(0.0, 0.075, solarCosine + horizonDip)
    * (1.0 - smoothstep(0.06, 0.39, solarCosine));
}

fn diffuseThrough(tau: f32) -> f32 {
  return (1.0 - exp(-tau)) / (1.0 + 0.1125 * tau);
}

// Light from all of the sky and the ground round a droplet, off the tables the
// sky itself is drawn with: a cloud in shade has the colour of the air it hangs
// in, at noon and at dusk. Droplets pass it on many times over, hence the gain.
fn skyLight(altitude: f32, up: vec3f) -> vec3f {
  var light = U.uSunColor0 * U.uSunEnergy0 * multipleRadiance(altitude, dot(up, normalize(U.uSunDirection0)));
  if (U.uSunEnergy1 > 0.001) {
    light += U.uSunColor1 * U.uSunEnergy1 * multipleRadiance(altitude, dot(up, normalize(U.uSunDirection1)));
  }
  return light * (2.4 * U.uRadianceScale);
}

// The same under a deck that rains. What comes down through a cloud has lost
// its colour on the way: drops send back every kind of light alike, so the air
// between them is the grey of the deck and not the blue of the open sky.
fn rainSkyLight(altitude: f32, up: vec3f) -> vec3f {
  let luma = vec3f(0.2126, 0.7152, 0.0722);
  let open = skyLight(altitude, up);
  let star = U.uSunColor0 / max(dot(U.uSunColor0, luma), 1e-4);
  return mix(dot(open, luma) * star, open, 0.14);
}

fn flightStride(t: f32) -> f32 {
  return min(62.0, 20.0 + 0.0058 * t - 10.0 * (1.0 - smoothstep(0.0, 1700.0, t)));
}

fn rayPhaseHash(pixel: vec2u) -> f32 {
  let h = (pixel.x + pixel.y * 65536u) * 747796405u + 2891336453u;
  let seed = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  return f32((seed >> 22u) ^ seed) * (1.0 / 4294967296.0);
}

// Trace the space *below* the cloud march. Sample the published wind
// and precipitation without the cloud-shape warp, as on the ground.
// Rain shares the shaft attachment so it can also veil distant terrain.
fn rainCurtain(rd: vec3f, limit: f32, cloudDepth: f32, opacity: f32) -> vec4f {
  let ro = U.uCameraLocal;
  let dt = limit / 22.0;
  let spread = clamp(0.24 * cloudDepth, 180.0, 1700.0);
  var mass = 0.0;
  var height = 0.0;
  for (var i = 0; i < 22; i++) {
    let t = (f32(i) + 0.5) * dt;
    let visible = 1.0 - opacity * smoothstep(cloudDepth - spread, cloudDepth + spread, t);
    if (visible < 0.01) { break; }
    let p = ro + rd * t;
    let r = length(p);
    let up = p / r;
    let q = U.uCloudMat * up;
    let uv = weatherAtlasUV(q);
    let wind = weatherAtlasSampleUV(uPrecipitation, vec2f(uv.x, 1.0 - uv.y));
    if (wind.a < 0.018) { continue; }
    ${thermal ? 'let cover = smoothstep(0.55, 0.80, thermalWeather(q).bounds.w);' : /* wgsl */`
    let low = weatherAtlasSampleUV(uCloudTex, uv);
    let cover = smoothstep(0.55, 0.80, synopticCoverage(low.r, 0.35));`}
    let surface = (weatherAtlasSample(uSurfaceTex, up).g * 2.0 - 1.0) * U.uSurfaceRange;
    let kelvin = U.uRainClimate.x - up.y * up.y * U.uRainClimate.y - 0.0065 * surface;
    let rain = cover * smoothstep(271.0, 275.0, kelvin) * smoothstep(0.018, 0.42, wind.a);
    if (rain < 0.001) { continue; }
    let lift = min(max(surface + 500.0 - U.uLiftBase, 0.0) * 0.85, U.uLiftMax);
    let high = weatherAtlasSampleUV(uSurfaceTex, uv);
    let base = U.uShellBase + lift + high.a * (1600.0 / 11000.0) * U.uShellDepth;
    let fall = (base - r) / max(500.0, base - U.uGroundR - surface);
    if (fall < -0.22) { continue; }
    // Integrate the smooth vertical wind profile over the drop's flight.
    // At this scale use the organised rain band as a proxy for gusts. A
    // curtain curves towards vertical in the sheltered layer below it.
    let flow = wind.xyz - up * dot(wind.xyz, up);
    let speed = length(flow);
    let front = smoothstep(0.5, 0.82, high.b) * smoothstep(28.0, 38.0, speed)
      * smoothstep(0.16, 0.37, wind.a);
    let storm = max(max(front, smoothstep(39.0, 55.0, speed)),
      smoothstep(0.24, 0.56, wind.a) * smoothstep(0.44, 0.84, high.b));
    let surfaceRatio = mix(0.05, min(0.82, 0.32 + 7.0 / max(speed, 12.0)), storm);
    let f = sat(fall);
    let ratio = mix(1.0, surfaceRatio, f * f * (1.0 - 0.5 * f));
    let drag = 0.8 * inverseSqrt(1.0 + dot(flow, flow) / 324.0);
    let drift = flow * (max(base - r, 0.0) * ratio * drag / ${DROP_FALL_SPEED});
    let root = U.uCloudMat * (up * U.uShellBase - drift);
    let broad = textureSampleLevel(uNoise, sNoise, root / 54500.0, 0.0).rg;
    let streak = textureSampleLevel(uNoise, sNoise, cloudRotate1(root / 13400.0), 0.35).ba;
    let sheet = smoothstep(0.39, 0.69, dot(broad, vec2f(0.39, 0.24)) + dot(streak, vec2f(0.25, 0.12)));
    let threads = textureSampleLevel(uDetailNoise, sDetailNoise,
      cloudRotate2(root / 4100.0), 0.6 + 0.55 * t / 34000.0).rg;
    let filament = smoothstep(0.28, 0.72, dot(threads, vec2f(0.45, 0.55)));
    let reach = 0.21 + 1.06 * smoothstep(0.035, 0.39, wind.a) + 0.49 * (sheet - 0.5);
    let evaporate = 1.0 - smoothstep(reach - 0.32, reach + 0.24, fall);
    let drop = rain * (0.032 + (0.38 + 1.92 * filament) * sheet * sheet) * smoothstep(-0.22, 0.06, fall) * evaporate
      * smoothstep(60.0, 890.0, t) * (1.0 - smoothstep(19500.0, 34000.0, t)) * visible;
    mass += drop;
    height += drop * sat(1.0 - fall);
  }
  if (mass <= 0.0) { return vec4f(0.0); }
  let sun = normalize(U.uSunDirection0);
  let sun1 = normalize(U.uSunDirection1);
  let mid = ro + rd * (0.38 * limit);
  let up = normalize(mid);
  let warm = 0.036 + 0.096 * smoothstep(0.55, 0.98, dot(rd, sun));
  let light = U.uSunColor0 * U.uSunEnergy0 * U.uRadianceScale;
  var tint = 0.4 * rainSkyLight(max(length(mid) - U.uGroundR, 0.0), up) + light * warm * sunAt(mid, sun);
  if (U.uSunEnergy1 > 0.001) {
    tint += U.uSunColor1 * U.uSunEnergy1 * U.uRadianceScale * 0.12 * sunAt(mid, sun1);
  }
  let alpha = 1.0 - exp(-dt * (mass + 0.88 * height) * 0.00031);
  let lit = tint * (0.70 - 0.48 * height / mass) + vec3f(0.004, 0.008, 0.016) * nightShare(dot(up, sun));
  return vec4f(lit * alpha, alpha);
}

// Project a broken leader onto the view ray. All forks start exactly
// on the parent. Anchor the whole discharge to this storm, outside history.
fn leaderNoise(x: f32, seed: f32) -> vec2f {
  let a = sin(vec2f(37.19,91.51) * floor(x) + seed) * 753.83;
  let b = sin(vec2f(37.19,91.51) * (floor(x) + 1.0) + seed) * 753.83;
  return mix(fract(a),fract(b),fract(x)) - 0.5;
}
fn leaderPoint(s: f32, seed: f32) -> vec2f {
  return sin(s * 3.14159) * (leaderNoise(s * 5.0,seed) * 0.23
    + leaderNoise(s * 19.0,seed) * 0.072 + leaderNoise(s * 69.0,seed) * 0.03);
}
fn strikeLight(ro: vec3f, rd: vec3f, limit: f32) -> f32 {
  let point = U.uFlash.xyz - ro;
  let up = normalize(U.uFlash.xyz);
  let lengthM = max(50.0,length(U.uFlash.xyz) - U.uStrikeR);
  let t = dot(point,rd);
  if (t < -lengthM || t > limit + lengthM || length(point - rd * t) > 1.3 * lengthM) { return 0.0; }
  let x = normalize(cross(up,select(vec3f(0,1,0),vec3f(1,0,0),abs(up.y) > 0.9)));
  let y = cross(up,x);
  let seed = dot(round(up * 1600.0),vec3f(0.33,1.71,0.82));
  let plane = up - rd * dot(up,rd);
  let s = dot(point,plane) / max(0.01,dot(plane,plane)) / lengthM;
  if (s < -0.02 || s > 1.02) { return 0.0; }
  let across = normalize(cross(up,rd) + vec3f(1e-7));
  var energy = 0.0;
  let size = max(1.7,t * 0.00125);
  for (var k = 0; k < 4; k++) {
    let root = 0.16 * f32(k);
    let v = clamp((s - root) / 0.41,0.0,1.0);
    var bend = leaderPoint(s,seed);
    if (k > 0) {
      if (s <= root || s >= root + 0.41) { continue; }
      let spread = f32(k) * 2.0944 + seed;
      bend = leaderPoint(root,seed) + 0.66 * leaderPoint(v,seed + f32(k))
        + vec2f(cos(spread),sin(spread)) * 0.32 * v;
    }
    let tip = point + (x * bend.x + y * bend.y - up * s) * lengthM;
    let dist = dot(rd,tip);
    if (dist <= 0.0 || dist > limit) { continue; }
    // At a given projected height, only the transverse miss distance
    // controls brightness. Counting depth changes as misses dotted the arc.
    let vertical = max(-s,s-1.0) * lengthM;
    let projected = length(vec2f(dot(tip,across),max(vertical,0.0)));
    let delta = mix(length(tip-rd*dist),projected,smoothstep(0.01,0.12,dot(plane,plane))) / size;
    let glow = 3.4 * exp(-0.76 * delta * delta) + 0.27 * exp(-0.2 * delta);
    energy += glow * select(0.68 * (1.0 - v*v),1.0,k == 0);
  }
  return energy * exp(-max(0.0,t) / 28500.0) * U.uFlash.w;
}

// What the shadow of the clouds takes from the clear-air integration, which has
// all of the air in the sun. A beam between two clouds is as bright as open sky
// and shows only by the shaded air beside it. Trace along the view ray in the sun's shadow volume, including light
// sources outside the camera frustum. The shadow map stores full-column
// transmission, front/back depth and the first unit of optical depth.
fn shaftLight(rd: vec3f, sun: vec3f, limit: f32, cloudDepth: f32, opacity: f32) -> vec3f {
  let ro = U.uCameraLocal;
  let mu = dot(rd, sun);
  let phaseR = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
  let phaseM = hgPhase(mu, clamp(U.uMieAsymmetry, -0.95, 0.95));
  // Solar colour changes slowly across this short path. Keep a middle
  // sample for rays that enter or leave the planet's twilight shadow.
  let sun0 = sunAt(ro, sun);
  let sun1 = sunAt(ro + rd * (0.5 * limit), sun);
  let sun2 = sunAt(ro + rd * limit, sun);
  let texel = U.uShadowExtent / 512.0;
  let lateral = sqrt(max(0.0, 1.0 - mu * mu));
  let dt = limit / 28.0;
  // Filter to the projected interval instead of jittering a sparse
  // sequence in screen space. Keep the footprint inside the shadow wedge.
  let lod = clamp(log2(max(1.0, 0.66 * lateral * dt / texel)), 0.0, 2.8);
  let uv0 = (vec2f(dot(ro, U.uShadowX), dot(ro, U.uShadowY)) - U.uShadowCenter) / U.uShadowExtent * 0.5 + 0.5;
  let duv = vec2f(dot(rd, U.uShadowX), dot(rd, U.uShadowY)) * (0.5 / U.uShadowExtent);
  let width = max(120.0, min(0.32 * cloudDepth, 1800.0));
  var lost = vec3f(0.0);
  var through = vec3f(1.0);
  for (var i = 0; i < 28; i++) {
    let t = (f32(i) + 0.5) * dt;
    let visible = 1.0 - opacity * smoothstep(cloudDepth - width, cloudDepth + width, t);
    if (visible < 0.005) { break; }
    let p = ro + rd * t;
    let altitude = max(length(p) - U.uGroundR, 0.0);
    let uv = uv0 + duv * t;
    let map = textureSampleLevel(tShadow, sShadow, uv, lod);
    let edge = smoothstep(vec2f(0.0), vec2f(0.07), min(uv, 1.0 - uv));
    let tau = -log(max(map.r, 0.002));
    var shadow = 1.0 - map.r;
    if (length(p) > U.uShellBase && shadow > 0.001) {
      let along = dot(p, sun);
      let origin = p - sun * along;
      let top = shellHits(origin, sun, U.uShellTop);
      let base = shellHits(origin, sun, U.uShellBase);
      let span = max(1.0, top.y - select(top.x, base.y, base.y > base.x));
      let depth = (top.y - along) / span;
      let taken = sat((depth - map.g) / max(map.b - map.g, 0.025));
      let blocked = smoothstep(-180.0, 320.0, (depth - map.a) * span);
      shadow = 1.0 - exp(-tau * max(taken, 0.65 * blocked));
    }
    let density = U.uDensityScale * levelAir(dot(p, rd) / length(p));
    let rayleigh = exp(-altitude / U.uRayleighScaleHeight) * density;
    let mie = exp(-altitude / U.uMieScaleHeight) * density;
    let ext = U.uBetaRayleigh * rayleigh + U.uBetaMieExtinction * mie
      + U.uBetaOzone * ozoneDensity(altitude) * density;
    let transmission = exp(-ext * dt);
    let source = U.uBetaRayleigh * rayleigh * phaseR + U.uBetaMieScatter * mie * phaseM;
    let u = (2.0 * t) / limit;
    let solar = mix(mix(sun0, sun1, min(1.0, u)), sun2, max(0.0, u - 1.0));
    // (never quite all: some light always comes into the shade from round it)
    let shaded = 0.97 * shadow * edge.x * edge.y * visible;
    lost += through * solar * source * (shaded * integratedLength(ext, dt, transmission));
    through *= transmission;
  }
  // of the air as the picture shows it, thinned as the air pass thins it
  return lost * veilSeen(ro, through);
}

${thermal && !trace && !remote ? thermalIceWGSL : ''}
${remote ? reliefLookupWGSL(26) + farViewWGSL + iceLightWGSL + reliefViewWGSL : ''}
${remote ? /* wgsl */`
@group(0) @binding(24) var rayNodes: texture_2d_array<f32>;
@fragment fn fs(in: VsOut) -> @location(0) vec4f {` : trace ? /* wgsl */`
@group(0) @binding(24) var rayNodes: texture_storage_2d_array<rgba32float, write>;
@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  var nodes: array<vec3f, 6>;` : /* wgsl */`
${shade ? /* wgsl */`
@group(0) @binding(24) var rayNodes: texture_2d_array<f32>;` : ''}
@fragment fn fs(in: VsOut) -> MarchOut {`}
  var out = MarchOut(
    vec4f(0.0, 0.0, 0.0, 1.0),
    vec4f(6e4, 6e4, 0.0, 1.0),
    vec4f(0.0)
  );
  let vUv = in.vUv;
  let sub = vec2f(U.uSubpixel.x, -U.uSubpixel.y);
  let rayUv = vUv + sub * U.uMarchTexel;
  ${thermal && !trace && !remote ? /* wgsl */`
  if ((U.uInspect == 4 || U.uInspect == 5) && U.uIsolated > 0.0) {
    let up = U.uStudyAxis;
    let x = normalize(safeZonal(up));
    let y = cross(up, x);
    let uv = vec2f((rayUv.x - 0.5) * 11200.0, (0.5 - rayUv.y) * 6300.0);
    let q = up * (U.uShellBase + select(2600.0, 1640.0, U.uInspect == 5)) + x * uv.x
      + select(up, y, U.uInspect == 5) * uv.y;
    let field = thermalShape(q, thermalWeather(q), 2.0);
    let mass = vapourInColumn(q, encodeParcel(field), 2.0, thermalWeather(q));
    let gray = 0.001 + 1.1 * mass;
    out.color = vec4f(vec3f(gray), 0.0);
    out.gAux = vec4f(0.01, 0.1, 0.05, 0.05);
    return out;
  }` : ''}
  let view = U.uInvProjection * vec4f(uvToNdc(rayUv), 1.0, 1.0);
  let directionView = normalize(view.xyz / max(abs(view.w), 1e-6));
  let directionWorld = normalize((U.uCameraWorld * vec4f(directionView, 0.0)).xyz);
  let rd = normalize((U.uWorldToLocal * vec4f(directionWorld, 0.0)).xyz);
  let ro = U.uCameraLocal;
  let r0 = length(ro);
  let groundHit = shellHits(ro, rd, U.uGroundR - 3000.0);
  let ground = groundHit.x > 0.0;
  let sunDirection = normalize(U.uSunDirection0);
  let irradiance = U.uSunColor0 * U.uSunEnergy0 * U.uRadianceScale;
  let mu = dot(rd, sunDirection);
  let sunDirection1 = normalize(U.uSunDirection1);
  let irradiance1 = U.uSunColor1 * U.uSunEnergy1 * U.uRadianceScale;
  let mu1 = dot(rd, sunDirection1);

  let marchDims = vec2f(1.0) / U.uMarchTexel;
  let fragCoord = vec2f(in.pos.x, marchDims.y - in.pos.y);
  let pixel = vec2u(fragCoord);
  let phase = rayPhaseHash(pixel);
  let rayPhase = fract(phase + U.uFrame * 0.40450850);
  // Stratify the four near-field rays in a 2x2 block. Rotate the
  // strata per block to keep narrow sunlit rims free of diagonal bands.
  let rotation = rayPhaseHash(pixel / 2u);
  let quadrant = (pixel.x & 1u) * 2u + ((pixel.x ^ pixel.y) & 1u);
  let stratified = (f32(quadrant) + phase) * 0.25 + rotation;
  let interleave = fract(stratified - phase + 0.5) - 0.5;
  let outer = shellHits(ro, rd, U.uShellTop);
  let inner = shellHits(ro, rd, U.uShellBase);
  let eclipsing = U.uLocalOccluderCount > 0 || U.uEclipseEnabled >= 0.5;

  // Preserve shafts in front of opaque surfaces even when the cloud
  // march behind them can be skipped.
  ${remote ? 'let hidden = textureLoad(rayNodes, vec2i(in.pos.xy), 0, 0).w < 0.0;' : shade ? /* wgsl */`
  let ray = textureLoad(rayNodes, vec2i(in.pos.xy), 0, 0);
  let hidden = ray.w < 0.0;` : /* wgsl */`
  let hidden = U.uOcclusionDepth > 0.0 && behindSurface(rayUv, rd, -directionView.z, r0);`}
  if (hidden) { out.gAux.w = -1.0; }
  ${thermal && !remote ? 'let cut = cloudCut(rayUv, rd, -directionView.z);' : ''}

  // ---- High cirrus (weather-atlas driven, wind-sheared streaks + clean tufts)
  gOverhead = smoothstep(20000.0, 110000.0, r0 - U.uShellTop);
  ${thermal ? '' : /* wgsl */`
  let cirrusRadius = U.uShellTop + U.uShellDepth * 0.41;
  var cirrusT: f32 = -1.0;
  var cirrusA: f32 = 0.0;
  var cirrusL = vec3f(0.0);
  let cirrusFront = r0 >= cirrusRadius;
  let cirrusHit = shellHits(ro, rd, cirrusRadius);
  if (cirrusFront) {
    if (cirrusHit.x > 0.0) { cirrusT = cirrusHit.x; }
  } else if (!ground) {
    cirrusT = cirrusHit.y;
  }
  if (!hidden && cirrusT > 0.0) {
    let p = ro + rd * cirrusT;
    let q = U.uCloudMat * p;
    let qRot = cloudRotate1(q);
    let qRot2 = cloudRotate2(q);
    let slant = abs(dot(rd, p / length(p)));
    let cirrusFootprint = cirrusT * U.uPixelAngle / max(slant, 0.14);

    // Synoptic high-cloud potential + convective anvil outflow, with clean clear-sky separations.
    let wHi = weatherSampleAt(p);
    let patchNoise = textureSampleLevel(uNoise, sNoise, qRot / 240000.0 + 0.2, 0.0).b;
    let beltMask = smoothstep(0.40, 0.76, patchNoise);
    let synopticPatch = smoothstep(0.30, 0.74, wHi.highCov + (patchNoise - 0.5) * 0.32) * mix(0.35, 1.0, beltMask);
    let fallbackPatch = smoothstep(0.56, 0.84, patchNoise);
    // Ice streamers are a stronger signature of cold or arid air.
    // Keep them tied to the high forecast, including clear gaps.
    let iceAir = U.uClimate.y + 0.65 * U.uClimate.z;
    let potential = synopticPatch + iceAir * smoothstep(0.12, 0.70, wHi.highCov) * (1.0 - synopticPatch) * 0.78;
    let patches = select(fallbackPatch, potential, U.uHasHiAtlas > 0.5);

    if (patches > 0.005) {
      let cUp = normalize(q);
      let zonal = safeZonal(cUp);
      let merid = cross(cUp, zonal);
      // Project the ice source onto the upper wind field. The lower
      // fallstreak is displaced both by shear and by the second shell
      // intersection, so the two separate as the camera passes below.
      let lower = cirrusRadius - 0.095 * U.uShellDepth;
      let hits = shellHits(ro, rd, lower);
      let tailT = select(hits.y, hits.x, cirrusFront);
      let depth = smoothstep(0.0, 1700.0, tailT) * smoothstep(0.0, 60000.0, hits.y - hits.x)
        * (1.0 - smoothstep(45000.0, 145000.0, cirrusT));
      let source = q + U.uCloudMat * rd * ((tailT - cirrusT) * depth);
      let wind = textureSampleLevel(uNoise, sNoise, qRot / 138000.0, 0.0).bra;
      let warpA = wind.x;
      let warpB = wind.y;
      let fall = (normalize(source) * cirrusRadius - zonal * (960.0 + wind.z * 1720.0)
        + merid * (warpB - 0.5) * 1570.0);
      let root = textureSampleLevel(uNoise, sNoise, cloudRotate2(fall) / 63000.0, 0.0).bra;
      let envelope = textureSampleLevel(uNoise, sNoise, qRot2 / 63000.0, 0.0).bra;
      let tuft = smoothstep(0.46, 0.74, dot(envelope, vec3f(0.48, 0.32, 0.20)));
      let tuftTail = smoothstep(0.39, 0.70, dot(root, vec3f(0.48, 0.32, 0.20)));

      // Jets split into short fans. A smooth bend across the large
      // scales and a smaller transverse ripple avoid parallel teeth.
      let jet = textureSampleLevel(uNoise, sNoise, cloudRotate1(fall) / 45800.0, 0.0).ba;
      let bend = (warpA - 0.5) * 11800.0 + (root.x - 0.5) * 5300.0 + (jet.x - 0.5) * 1700.0;
      let flow = fall + vec3f(0.0, bend + fall.z * 0.13, 0.0);
      let fanUv = cloudRotate1(flow / vec3f(32500.0, 9100.0, 32500.0));
      let fanLod = log2(max(1.0, cirrusFootprint * (24.0 / 9100.0)));
      let fan = textureSampleLevel(uDetailNoise, sDetailNoise, fanUv, fanLod);
      let driftUv = cloudRotate2(flow / vec3f(9800.0, 1460.0, 9800.0));
      let curl = (fan.arb - 0.5) * 0.46;
      let strandsUv = driftUv + curl;
      let iceLod = log2(max(1.0, cirrusFootprint * (24.0 / 1460.0)));
      let threads = textureSampleLevel(uDetailNoise, sDetailNoise, strandsUv, iceLod);
      let farVeil = smoothstep(75000.0, 260000.0, cirrusT);
      let fibre = smoothstep(0.28, 0.76, 0.38 * fan.r + 0.35 * threads.a + 0.27 * threads.r);
      let knot = textureSampleLevel(uDetailNoise, sDetailNoise,
        qRot / 7800.0 + envelope * 0.42, fanLod).ga;
      let head = tuft * smoothstep(0.32, 0.74, knot.x * 0.32 + knot.y * 0.28 + envelope.z * 0.40);
      let fringe = tuftTail * smoothstep(0.35, 0.71, fan.r * 0.43 + fan.g * 0.28 + jet.y * 0.29);
      let streamers = (0.14 * head + fringe * (0.025 + 0.29 * fibre))
        * (1.0 + 0.48 * iceAir) * mix(1.0, 0.19, farVeil);
      let horizonFade = smoothstep(0.05, 0.25, slant);
      // The forecast supplies the ice shield even when individual ice
      // filaments are subpixel. Shear along latitude before rotating, so
      // cloud streaks follow the same flow across the longitude seam.
      let drift = cUp + zonal * (cUp.y * 1.65 + (patchNoise - 0.5) * 0.128)
        + merid * (warpA - 0.5) * 0.023;
      let winds = cloudRotate2(drift) * 2.13;
      let broad = textureSampleLevel(uNoise, sNoise, winds, 0.0).ba;
      let ridge = 1.0 - abs(broad.x * 2.0 - 1.0);
      let plume = smoothstep(0.32, 0.79, ridge * 0.43 + broad.y * 0.39 + warpB * 0.18);
      let ice = (0.075 + 0.64 * plume) * wHi.highCov * smoothstep(0.015, 0.54, patches);
      let haze = mix(0.18, 1.0, smoothstep(0.085, 0.66, cirrusT / U.uShellBase));
      let strands = mix(0.18, 0.82, tuft * smoothstep(0.18, 0.74, fibre));
      // Retain broad wind-sheared filaments as the fine fibres disappear.
      // Ice potential is not itself an opaque cover over the whole front.
      let outflow = smoothstep(0.43, 0.79, 0.48 * broad.y + 0.32 * ridge + 0.20 * warpB);
      let shield = mix(haze * mix(strands, 0.54, farVeil),
        min(haze, 0.30) * outflow * mix(strands, 0.68, farVeil * 0.62), gOverhead);
      // From above, a single long strand projected across several cloud
      // layers looks like a vertical smear. Let it separate into shorter
      // fans, with more of the broad ice field between the strands.
      let aboveIce = smoothstep(1800.0, 26000.0, r0 - cirrusRadius) * (1.0 - 0.72 * iceAir);
      let plumeMask = smoothstep(0.32, 0.69, 0.56 * root.z + 0.44 * root.x);
      let trail = streamers * mix(1.0, 0.09 + 0.39 * plumeMask, aboveIce);
      let a = max(trail * patches, ice * shield * (1.0 - 0.45 * aboveIce)) * horizonFade;

      // Ease thin trails to zero before the cheap empty-ray return.
      // A hard opacity cutoff leaves a contour in forward scattering.
      let alpha = 1.0 - pow(1.0 - sat(a), 1.0 / max(slant, 0.32));
      // Fade the thin ice sheet through the camera before its ray
      // intersection switches sides during descent.
      cirrusA = alpha * smoothstep(0.002, 0.017, alpha) * smoothstep(0.0, 1800.0, cirrusT);
      let tailShare = fringe * fibre / max(0.0001, head * 0.5 + fringe * fibre);
      cirrusT = mix(cirrusT, tailT, depth * tailShare);
      let sunMuC = dot(p / length(p), sunDirection);
      let grazingIce = grazingLight(cirrusRadius, sunMuC);
      let ecl = select(1.0, eclipseVisibility(p, sunDirection), eclipsing);
      let nightC = nightShare(sunMuC);
      let orbitFadeC = mix(0.14, 1.0, 1.0 - smoothstep(45000.0, 190000.0, cirrusT));
      let moonDirC = normalize(U.uMoonDirection);
      let muMoonC = dot(rd, moonDirC);
      let moonCirrus = U.uMoonColor * (U.uMoonEnergy * 0.55 + U.uNightSkyEnergy * 0.18)
        * (mix(hgPhase(muMoonC, 0.65), 0.12, 0.58) * 1.85 + 0.16) * nightC * orbitFadeC;
      let phaseC = mix(hgPhase(mu, 0.76), 0.0796, 0.46);
      let iceFalloff = 0.72 - 0.49 * tuft;
      var cirrusSun = irradiance * sunAt(p, sunDirection) * ecl * phaseC * (1.0 - grazingIce * iceFalloff);
      if (U.uSunEnergy1 > 0.001) {
        let ecl1 = select(1.0, eclipseVisibility(p, sunDirection1), eclipsing);
        let phaseC1 = mix(hgPhase(mu1, 0.76), 0.0796, 0.46);
        let grazingIce1 = grazingLight(cirrusRadius, dot(p / cirrusRadius, sunDirection1));
        cirrusSun += irradiance1 * sunAt(p, sunDirection1) * ecl1 * phaseC1 * (1.0 - grazingIce1 * iceFalloff);
      }
      cirrusL = (cirrusSun * U.uScatterGain * 0.86
        + skyLight(cirrusRadius - U.uGroundR, p / cirrusRadius) * (0.55 * mix(0.2, 1.0, ecl))
        + moonCirrus) * U.uCloudTint;
    }
  }

  `}
  // Keep the transient radiance out of the cloud history. Integrate
  // it with the same weights and extinction, stopping at scene geometry.
  var flashLight = vec3f(0.0);
  var flashLimit = 0.0;
  if (U.uFlash.w > 0.0) {
    let scene = sampleDepthNearest(tSceneDepth, rayUv + U.uSceneJitterUv);
    flashLimit = select(decodeLinearDepth(scene, U.uInvProjection, U.uCameraFar)
      / max(-directionView.z, 0.0005), 110000.0, isSkyDepth(scene));
  }

  // ---- Cumulus shell
  var T: f32 = 1.0;
  var weight: f32 = 0.0;
  var weighted: f32 = 0.0;
  var parallax: f32 = 0.0;
  var tFront: f32 = -1.0;
  var tBack: f32 = 0.0;
  var L = vec3f(0.0);
  var far = 0.0;
  var t0: f32 = -1.0;
  var t1: f32 = -1.0;
  if (r0 > U.uShellTop) {
    if (outer.y > 0.0) { t0 = max(outer.x, 0.0); t1 = select(outer.y, inner.x, inner.x > 0.0); }
  } else if (r0 > U.uShellBase) {
    t0 = 0.0; t1 = select(outer.y, inner.x, inner.x > 0.0);
  } else if (!ground) {
    t0 = inner.y; t1 = outer.y;
  }
  if (!hidden && t1 > t0) {`;
  const integrate = /* wgsl */`
    t1 = min(t1, t0 + 900000.0);
    ${thermal ? 'if (cut > t0) { t1 = min(t1, cut); }' : ''}
    // A grazing ray can pass below the cloud base and re-enter the
    // deck beyond the horizon. Keep that second interval visible on
    // both sides of the crossing, without marching the empty gap.
    var farBank = false;
    if (inner.x > 0.0 && !ground && inner.y < t0 + 900000.0) {
      farBank = isSkyDepth(sampleDepthNearest(tSceneDepth, rayUv + U.uSceneJitterUv));
    }
    let farEnd = min(outer.y, t0 + 900000.0);
    let span = t1 - t0 + select(0.0, farEnd - inner.y, farBank);

${thermal ? thermalMarchWGSL(trace, thermalBudget(steps).stride) : /* wgsl */`
    var weatherA: WeatherSample;
    var weatherB: WeatherSample;
    var weatherCell: i32 = -2;
    let weatherStep = 3500.0;
    let reach = clamp(span / 48000.0, 1.0, 2.2);
    var baseSteps: f32 = f32(${steps});
    ${is56 ? 'baseSteps += 36.0 * smoothstep(10000.0, 40000.0, span);' : ''}
    let steps = i32(baseSteps * reach);
    // Reserve extra samples for the first few kilometres of a flight
    // ray. Keep the original step growth and full reach in the distance.
    let flight = (1.0 - smoothstep(1500.0, 9000.0, r0 - U.uShellTop))
      * smoothstep(-1600.0, -250.0, r0 - U.uShellBase);
    let gridStep = U.uLightOrigin.w;
    let bankRange = select(0.0, LIGHT_REACH * gridStep, SIDE > 48);
    let gridDay = smoothstep(-0.14, -0.07, dot(ro / r0, sunDirection));
    let cachedFlight = select(0.0, U.uFlightGrid, SIDE > 48);
    let budget = i32(${gridSteps}.0 * cachedFlight) + steps + i32(${flightSteps}.0 * flight);
    var dmin = max(min(min(40.0 + 0.0022 * t0, span / 84.0), 280.0), 20.0);
    let growth = max(0.044, 8.2 / f32(steps));
    let dtCap = max(dmin, (1.42 + 0.36 * reach) * span / f32(steps));
    // Descending rays meet the thinnest stratus at the far end of the
    // interval. Distribute their budget across the full column so the
    // largest steps don't all fall on the low deck.
    let descending = smoothstep(8000.0, 42000.0, t0) * select(0.0, 1.0, r0 > U.uShellTop && inner.x > 0.0);
    let columnStep = span / f32(steps);
    let primary = phaseSeries(mu);
    var secondary: PhaseSeries;
    if (U.uSunEnergy1 > 0.001) { secondary = phaseSeries(mu1); }
    var t = t0;
    tBack = t0;
    let entry = ro + rd * t0;
    let elevation = dot(rd, ro / r0);
    // At low sun a bright tower seen from below exposes the same gaps
    // between steps as a daylit, grazing view across the cloud deck.
    let litSlope = (1.0 - smoothstep(0.28, 0.56, abs(elevation))) * smoothstep(0.13, 0.44, dot(ro / r0, sunDirection));
    let grazingMarch = max(litSlope, smoothstep(0.0, 0.18, elevation)) * (1.0 - descending) * (1.0 - gOverhead);
    let slantFade = 1.0 - smoothstep(0.10, 0.42, abs(dot(rd, entry / length(entry))));
    var edgeOn = slantFade * smoothstep(45000.0, 170000.0, t0);
    let inDeck = 1.0 - smoothstep(0.48, 0.93, (r0 - U.uShellBase) / U.uShellDepth);
    var prevD: f32 = 0.0;
    for (var i: i32 = 0; i < ${maxLoop + gridSteps}; i++) {
      if (i >= budget) { break; }
      if (t >= t1) {
        if (!farBank) { break; }
        farBank = false;
        t0 = inner.y;
        t = t0;
        t1 = farEnd;
        dmin = min(40.0 + 0.0022 * t0, 280.0);
        edgeOn = slantFade * smoothstep(45000.0, 170000.0, t0);
        prevD = 0.0;
        weatherCell = -2;
      }
      var dt = clamp(growth * (t - t0), dmin, dtCap);
      let localRay = flight * (1.0 - smoothstep(9000.0, 26000.0, t));
      // In flight the shortest rays used to oversample the first few
      // hundred metres, then change stride abruptly at the first trace
      // of mist. Keep a steadier spacing through translucent shoulders.
      let stepScale = 1.0 - localRay * (0.46 - 0.35 * inDeck);
      dt *= stepScale;
      let inCloudSkin = smoothstep(0.005, 0.075, prevD) * glslSmoothstep(145000.0, 18000.0, t) * smoothstep(0.05, 0.42, T);
      dt *= mix(1.0, 0.50 + 0.19 * inDeck * localRay, inCloudSkin);
      let reuse = cachedFlight * (1.0 - smoothstep(0.81 * bankRange, max(bankRange, 1.0), t));
      if (reuse > 0.0) {
        let q = (U.uCloudMat * (ro + rd * t) - U.uLightOrigin.xyz) / gridStep + CENTER;
        let nearby = sampleGrid(tCloudLight, sCloudLight, q).a;
        // Skip empty samples on the same depth sequence. Varying
        // the stride with opacity distorts every subsequent fold.
        let stride = flightStride(t);
        if (reuse == 1.0 && nearby == 0.0 && prevD == 0.0) {
          t += stride;
          if (stride < 0.63 * gridStep) { t += flightStride(t); }
          continue;
        }
        dt = mix(dt, stride, reuse);
      }
      dt = mix(dt, columnStep, descending);
      dt = min(dt, t1 - t);

      // Grazing rays can span a whole illuminated shoulder in one step.
      // Cover the full interval with a common phase along the ray there,
      // avoiding periodic gaps without clustering neighbouring samples.
      let samplePhase = fract(rayPhase + interleave * (1.0 - smoothstep(26000.0, 56000.0, t)));
      // Interpolating two wrapped phases biases samples towards the
      // middle of the interval. Rotate a single uniform phase instead,
      // so oblique rays keep sampling both edges of a thin distant bank.
      let phaseOffset = fract(f32(i) * 0.75487766 + 0.5) - 0.5;
      let phaseStep = fract(samplePhase + phaseOffset * (1.0 - grazingMarch));
      let fullInterval = smoothstep(110.0, 310.0, dt) * (1.0 - descending);
      let jitter = mix(0.5, phaseStep, mix(mix(0.75, 0.48, descending), 1.0, max(fullInterval, grazingMarch)));
      // Narrow the random phase where the shorter steps already
      // resolve a wisp. Retain the full distribution on long intervals.
      let centred = localRay * (1.0 - smoothstep(52.0, 155.0, dt));
      // A cached ray can integrate at interval centres. Keep stochastic
      // coverage only where the longer, uncached steps need it.
      let ts = t + dt * mix(jitter, 0.5, max(0.94 * centred, reuse));
      let p = ro + rd * ts;
      let cell = i32(floor((ts - t0) / weatherStep));
      let segment = t0 + f32(cell) * weatherStep;
      if (cell != weatherCell) {
        if (cell == weatherCell + 1) { weatherA = weatherB; }
        else { weatherA = weatherSampleAt(ro + rd * segment); }
        weatherB = weatherSampleAt(ro + rd * (segment + weatherStep));
        weatherCell = cell;
      }
      let weather = mixWeather(weatherA, weatherB, sat((ts - segment) / weatherStep));
      let rp = length(p);
      let cov = weather.cov;
      applyCloudWeather(weather);
      let near = sat(1.0 - ts / 90000.0);
      gFootprint = ts * U.uPixelAngle;
      // Subdividing an interval must not reintroduce erosion at
      // frequencies that the parent interval cannot resolve.
      // Keep the cross-ray folds of the first few kilometres visible.
      // For an opaque bank, a long empty stride is not its pixel width.
      gStepFilter = dt * (0.55 - 0.23 * localRay * inDeck) / stepScale;
      gColumnDetail = columnDetail(ts);
      // A downward ray can still resolve kilometre-scale groups well
      // beyond the range of fine erosion. Share the result with the sun
      // march so a crest and its shadow transition together.
      gCellDetail = smoothstep(0.22, 0.62, -dot(rd, p / rp))
        * (1.0 - smoothstep(65.0, 235.0, max(gFootprint, ts * 0.001)));
      gFarSmall = max(smoothstep(950.0, 2500.0, dt), smoothstep(950.0, 2400.0, gFootprint));
      gFarWide = max(smoothstep(3200.0, 7600.0, dt), smoothstep(2200.0, 5200.0, gFootprint));
      gFarSmall = max(gFarSmall, edgeOn);
      gFarWide = max(gFarWide, edgeOn * 0.7);
      let sampleLod: i32 = select(1, 2, near > 0.0);

      var d: f32 = 0.0;
      var slopeLight = 0.0;
      var displaced = vec3f(0.0);
      let localTop = U.uShellBase + weather.lift + weather.lclShift + U.uShellDepth;
      if (cov >= 0.025 && rp <= localTop) {
        if (reuse < 1.0) {
          d = cloudDensity(p, cov, sampleLod, near, weather.lift);
        }
        if (reuse > 0.0) {
          let q = U.uCloudMat * p;
          // Stretch rising columns along the local vertical. Warp all
          // their children together so rolling shoulders stay attached
          // to the same parent as the deck advects around the planet.
          let up = q / rp;
          let rise = rp - U.uShellBase;
          let plume = q - up * (0.21 * rise);
          let plumeUv = cloudRotate2(plume) / 5230.0;
          let plumeFlow = textureSampleLevel(uNoise, sNoise, plumeUv, 0.0);
          let lift = plumeFlow.a - 0.50;
          let roll = q - up * (670.0 * lift) + 360.0 * (plumeFlow.bra - 0.5);
          let shapeUv = cloudRotate1(roll) / 2780.0;
          let shape = textureSampleLevel(uDetailNoise, sDetailNoise, shapeUv, 0.0);
          let cellUv = cloudRotate2(roll) / 1235.0 + 0.21 * shape.arg;
          let cell = textureSampleLevel(uDetailNoise, sDetailNoise, cellUv, 0.0);
          let curl = smoothstep(0.25, 0.72, shape.a + 0.47 * (cell.r - 0.5));
          let microUv = roll / 480.0 + 0.29 * cell.gar;
          let micro = textureSampleLevel(uDetailNoise, sDetailNoise, microUv, 0.0);
          let laceUv = cloudRotate1(roll) / 184.0 + 0.25 * micro.agr;
          let lace = textureSampleLevel(uDetailNoise, sDetailNoise, laceUv, 0.0);
          // The finest breakup is only resolved in the first few km.
          // Fade its warp with its density so it cannot slide over a lip.
          let wisps = 1.0 - smoothstep(700.0, 3000.0, ts);
          var froth = vec4f(0.5);
          if (wisps > 0.0) {
            froth = textureSampleLevel(uDetailNoise, sDetailNoise, cloudRotate2(roll) / 93.0 + 0.25 * lace.arg, 0.0);
          }
          // The solar and density lookups must follow the same displaced volume.
          displaced = ((shape.agr - 0.5) * 1.24 - up * (2.18 * lift)
            + (cell.gra - 0.5) * 0.69 + (micro.arg - 0.5) * (0.25 + 0.18 * curl)
            + (lace.rag - 0.5) * (0.10 + 0.08 * curl + wisps * 0.14)
            + (froth.agr - 0.5) * 0.09 * wisps) * reuse;
          let coord = (q - U.uLightOrigin.xyz) / gridStep + CENTER + displaced;
          let field = sampleGrid(tCloudField, sCloudLight, coord);
          let mass = field.r * 4.0 / (gridStep * U.uExtinction);
          let parent = 0.62 * lift + 0.72 * (shape.r - 0.5) + 0.96 * (shape.g - 0.54);
          let bud = dot(cell.rg - vec2f(0.5, 0.54), vec2f(0.55, 0.51));
          let fringe = (micro.r - 0.5) * 0.33 + (micro.g - 0.54) * 0.42
            + (lace.r - 0.5) * 0.25 + (lace.g - 0.54) * 0.16;
          let wispy = (froth.r - 0.5) * 0.32 + (froth.a - 0.5) * 0.15;
          let lobe = parent + bud + (0.51 + 0.77 * curl + wisps * 0.27) * fringe
            + wisps * (wispy + (lace.a - 0.5) * 0.29);
          let edge = mass + lobe * mix(1.0, 0.60, smoothstep(0.12, 0.46, mass));
          let body = smoothstep(0.077, 0.266, edge);
          let detail = mass * body * clamp(2.73 + 2.12 * lobe, 0.15, 4.5);
          let lightDir = U.uCloudMat * sunDirection;
          let parentSun = textureSampleLevel(uDetailNoise, sDetailNoise, shapeUv + cloudRotate1(lightDir) * 0.044, 0.0);
          let ahead = textureSampleLevel(uDetailNoise, sDetailNoise, cellUv + cloudRotate2(lightDir) * 0.081, 0.0);
          let crest = textureSampleLevel(uDetailNoise, sDetailNoise, microUv + lightDir * 0.104, 0.0);
          // Match the directional differences to the density channels.
          // Reserve the finest relief for exposed folds. An opaque core
          // shouldn't pick up a separate glint from every small cell.
          let slope = dot(shape.rg - parentSun.rg, vec2f(0.72, 0.96))
            + dot(cell.rg - ahead.rg, vec2f(0.55, 0.51));
          let grain = dot(micro.rg - crest.rg, vec2f(0.33, 0.42)) * (0.55 + curl);
          let lip = 1.0 - smoothstep(0.20, 0.67, edge);
          let exposed = 1.0 - smoothstep(0.055, 0.29, edge - slope - grain);
          slopeLight = clamp(1.37 * slope + (0.30 + 1.11 * lip) * grain
            + lip * (0.26 * exposed - 0.08) + wisps * (0.78 * wispy + 0.53 * (lace.r - 0.5)), -0.62, 0.74) * reuse;
          d = mix(d, detail, reuse);
          gCrown = mix(gCrown, field.g, reuse);
          gHollow = mix(gHollow, sat(0.58 * field.b - 0.72 * parent - 0.37 * bud + 0.10), reuse);
          gTurret = mix(gTurret, field.a, reuse);
          gDeckBase *= 1.0 - reuse;
        }
      } else if (prevD <= 0.0 && dt < dtCap * 0.52 && descending == 0.0) {
        // Fast skip across guaranteed clear weather/altitude above local ceiling.
        t += min(dt * 1.28, t1 - t);
        prevD = 0.0;
        continue;
      }
      // Integrate the mist in front of the camera too. A short ramp
      // into the denser folds lets the next illuminated layer show through.
      let interior = 1.0 - smoothstep(600.0, 3400.0, ts);
      d *= smoothstep(0.0, 90.0, ts) * mix(0.26 - 0.09 * reuse, 1.0, smoothstep(30.0, 820.0, ts));
      let crown = gCrown;
      let deckBase = gDeckBase;
      let hollow = gHollow;
      let turret = gTurret;
      if (d > 0.002) {
        // Resolve drifting, tens-of-metres wisps only where a step
        // can sample them. The warp and advection stay in cloud space.
        var tuft = 0.0;
        if (ts < 1600.0) {
          let q = U.uCloudMat * p;
          let air = textureSampleLevel(uDetailNoise, sDetailNoise,
            q / 420.0 + vec3f(hollow, crown, (rp - U.uShellBase) / U.uShellDepth) * 0.22, noiseLod(420.0));
          tuft = (smoothstep(0.29, 0.71, 0.62 * air.r + 0.38 * air.g) - 0.5) * (1.0 - 0.37 * reuse)
            * (1.0 - smoothstep(540.0, 1600.0, ts));
          d *= 1.0 + 1.44 * tuft;
        }
        if (tFront < 0.0) { tFront = ts; }
        let baseR = U.uShellBase + weather.lift + weather.lclShift;
        let h = sat((rp - baseR) / U.uShellDepth);
        let orbital = max(smoothstep(240.0, 1500.0, gFootprint), smoothstep(65000.0, 210000.0, ts));
        let sunMuP = dot(p / rp, sunDirection);
        let daylight = smoothstep(0.13, 0.44, sunMuP) * (1.0 - gOverhead)
          * smoothstep(0.0, 0.42, (r0 - baseR) / U.uShellDepth);

        // Spend the fine solar probes on the nearby lip. Integrate the
        // longer intervals at their density-weighted centres and let the
        // shadow atlas supply the full column behind the shoulder.
        let reachSun = mix(1.0, 4.8, orbital);
        // Below the crowns the last interval sits in the shadow
        // volume. Share its mass with the preceding probe, retaining
        // the longer ray when the local shadow volume is unavailable.
        let local = inDeck * U.uShadowOn * (1.0 - smoothstep(14000.0, 30000.0, ts));
        let offsets = vec4f(88.0, 582.0, 2070.0 + 625.0 * local, 4720.0);
        let lengths = vec4f(150.0, 756.0, 1179.0 + 2652.0 * local, 2652.0 * (1.0 - local));
        // The near field shares solar depth. Its directional
        // samples above supply the sub-voxel relief. Keep the original
        // sun march for other tiers and blend back to it on shell exit.
        var probe = vec3f(0.0);
        var cached = 0.0;
        if (ts < LIGHT_REACH * gridStep) {
          probe = sampleCloudLight(p, displaced);
          cached = 1.0 - smoothstep(LIGHT_REACH - 6.0, LIGHT_REACH, ts / gridStep);
        }
        var tau = 0.0;
        if (cachedFlight < 1.0) {
          // From below, retain one fine probe for the underside and
          // share the remaining solar path with the lit upper surface.
          let sharedPath = select(0.0, cached * gridDay, SIDE > 48);
          let taps = select(select(4, 3, local == 1.0), 1, sharedPath == 1.0);
          for (var j = 0; j < taps; j++) {
            let pl = p + sunDirection * (offsets[j] * reachSun);
            let lLod = select(0, sampleLod, j < 2 && U.uLightLod > 0.5);
            let metres = lengths[j] * select(1.0 - sharedPath, 1.0, j == 0);
            tau += cloudDensity(pl, cov, lLod, near, weather.lift) * metres;
          }
          tau = tau * reachSun * U.uExtinction + probe.b * (16.0 * sharedPath);
        }
        let path = d * U.uExtinction * mix(220.0, 134.0, cached) + probe.b * (16.0 * cached);
        tau = mix(tau, path, cachedFlight);
        if (U.uShadowOn > 0.5) {
          tau = max(tau, cloudCastTau(p, sunDirection, daylight) * U.uCloudCast);
        }

        // 5-octave multiple scattering cascade (Wrenninge / Hillaire approximation).
        let attenuation = exp(-tau * vec4f(1.0, 0.34, 0.1156, 0.039304));
        let tail = exp(-tau * 0.01336336);
        let skin = 0.0796 * 0.42 * exp(-tau * 0.95);
        let diffuse = 0.0796 * 0.46 * CLOUD_DIFFUSE_GAIN * diffuseThrough(tau);
        // A thin veil scatters a forward lobe before accumulated optical
        // depth extinguishes the direct sun. Leave exposed crowns intact.
        let veil = tau * exp(-1.65 * tau) * flight * smoothstep(0.64, 0.99, mu)
          * (1.0 - smoothstep(12000.0, 32000.0, ts));
        let scatter = dot(attenuation, primary.first) + tail * primary.tail + skin + diffuse + 0.46 * veil;

        let powderK = (0.44 * sat(0.5 - 0.5 * mu) + 0.18) * max(0.8 * gOverhead, 1.0 - smoothstep(45000.0, 220000.0, ts));
        let powder = mix(1.0, 1.0 - exp(-tau * 2.2 - d * 2.4), powderK)
          * mix(0.76, 1.0, exp(-tau * 0.28));

        let ecl = select(1.0, eclipseVisibility(p, sunDirection), eclipsing);
        let sunTrans = sunAt(p, sunDirection);
        // Measure the underside relative to the bank we actually hit.
        let relH = sat((h - deckBase) / max(crown - deckBase, select(0.22, 0.01, deckBase > 0.0)));
        let grazing = grazingLight(rp, sunMuP);
        let highSunlit = smoothstep(0.015, 0.29, h) * smoothstep(0.10, 0.73, relH);
        let silver = highSunlit * mix(attenuation.y, attenuation.z, 0.36) * (1.0 - 0.34 * hollow);
        let profileLight = (0.84 + 2.71 * silver) * (0.82 + 0.18 * smoothstep(0.02, 0.31, d));
        var sun = irradiance * sunTrans * (scatter * powder * ecl)
          * mix(1.0, profileLight, grazing);
        // Only the primary star is aligned with this transmission path.
        // Narrow its forward peak to exposed, optically thin cloud edges.
        let backlight = smoothstep(0.22, 0.90, mu);
        let edgeLight = exp(-tau * 5.2) * (1.0 - smoothstep(0.045, 0.30, d)) * T;
        let silverEdge = turret * backlight * edgeLight * smoothstep(0.34, 0.86, relH);
        sun *= 1.0 - sqrt(turret) * smoothstep(0.72, 0.99, mu) * 0.81 * (1.0 - edgeLight);
        sun += irradiance * sunTrans * ecl * silverEdge * 0.50;
        // Suppress the wide forward lobe in dense shoulders. Keep a
        // narrow warm rim where both view and solar paths are short.
        let lowSun = grazing * (1.0 - gOverhead);
        let lip = attenuation.x * exp(-2.6 * d) * T;
        let forwardPeak = smoothstep(0.63, 0.99, mu);
        let thick = 1.0 - lip * exp(-0.9 * (tau + d));
        sun *= 1.0 - lowSun * (0.20 + 0.43 * forwardPeak) * thick;
        let peak = max(sun.r, max(sun.g, sun.b));
        sun /= 1.0 + lowSun * (0.16 + 0.36 * thick) * peak;
        if (U.uSunEnergy1 > 0.001) {
          let scatter1 = dot(attenuation, secondary.first) + tail * secondary.tail + skin + diffuse;
          let ecl1 = select(1.0, eclipseVisibility(p, sunDirection1), eclipsing);
          sun += irradiance1 * sunAt(p, sunDirection1) * (scatter1 * powder * ecl1)
            * mix(1.0, profileLight, grazingLight(rp, dot(p / rp, sunDirection1)));
        }

        let nightW = nightShare(sunMuP);
        let groundPoint = p / rp * (U.uGroundR + 50.0);
        let groundLight = U.uGroundAlbedo * (irradiance * sunAt(groundPoint, sunDirection)
          * (max(sunMuP, 0.0) * (1.0 - 0.72 * cov)) + skyLight(0.0, p / rp));
        let skyW = mix(0.28, 1.0, smoothstep(0.0, 0.78, h));
        let sky = skyLight(max(rp - U.uGroundR, 0.0), p / rp);
        let groundW = 1.0 - smoothstep(0.0, 0.62, h);
        // Slightly deepen valley self-occlusion at orbital distances so convective towers pop crisply over storm shields.
        let valleyAo = mix(mix(0.64, 0.46, orbital), 1.0, relH);
        var ambient = (sky * skyW + groundLight * groundW)
          * (CLOUD_AMBIENT_GAIN * mix(0.22, 1.0, ecl)) * (0.56 + 0.44 * exp(-d * 1.8)) * valleyAo;
        // A trough sees less sky than an exposed crest at the same
        // relative height. Direct sunlight reaches it only through the
        // neighbouring billows. Keep the cooler diffuse fill in shadow.
        let recess = hollow * smoothstep(0.22, 0.77, relH) * max(1.0 - orbital, gOverhead);
        let detail = billowWeight(near);
        let shoulder = smoothstep(0.20, 2.8, tau);
        let shelter = recess * mix(shoulder, 0.32 + 0.68 * smoothstep(0.08, 2.45, tau), detail);
        let shadow = smoothstep(0.24, 3.8, tau) * max(detail, gOverhead);
        let diffuseW = smoothstep(0.08, 0.48, sunMuP) * (1.0 - smoothstep(14500.0, 39000.0, ts));
        sun *= (1.0 - mix(0.58, 0.81, detail) * shelter) * (vec3f(1.0) - vec3f(0.46, 0.37, 0.23) * shadow);
        // Light catches the shallow outer rim before reaching the sheltered core.
        let rim = smoothstep(0.48, 0.88, relH) * exp(-tau * 1.7) * (1.0 - orbital);
        sun *= mix(vec3f(1.0), vec3f(0.83, 0.94, 1.10), diffuseW) * (1.0 + 0.29 * rim);
        ambient *= vec3f(1.0) - vec3f(0.34, 0.25, 0.10) * shelter;
        ambient += sky * (0.05 * shadow * ecl);
        // The narrow sunlit caps and their sheltered shoulders occupy
        // the same pixel from orbit. Keep the cool diffuse component
        // and reserve the brightest direct light for exposed turrets.
        let exposure = smoothstep(0.30, 0.91, relH) * attenuation.y * attenuation.y;
        let prominence = smoothstep(0.10, 0.48, crown);
        let skyView = (0.55 + 1.03 * exposure) * (0.76 + 0.24 * prominence);
        // Between the close billows and the orbital view the march
        // still resolves broad saddles. Light the exposed crests but
        // retain the sky colour in the deeper cloud between them.
        let slope = dot(rd, p / rp);
        let above = smoothstep(0.05, 0.50, -slope);
        let underside = smoothstep(0.01, 0.33, slope) * (1.0 - smoothstep(0.30, 0.83, relH));
        let umbra = smoothstep(0.28, 4.3, tau) * smoothstep(0.02, 0.45, d);
        ambient *= vec3f(1.0) - underside * vec3f(0.56, 0.43, 0.27) * umbra;
        sun *= 1.0 + underside * (0.32 - 0.79 * umbra);
        let deckLight = mix(above, 1.0, daylight) * (1.0 - gOverhead) * smoothstep(0.04, 0.40, relH);
        let cap = smoothstep(0.34, 0.86, relH) * attenuation.x;
        // A short sun path exposes the crest. Deeper shoulders see less
        // of the sky even when the view is level with the cloud bank.
        let skylight = (0.45 + 0.55 * prominence) * (1.0 - 0.58 * hollow);
        let sheltered = (1.0 - skylight * attenuation.y) * (1.0 - cap);
        let basin = mix((0.35 + 0.65 * hollow) * (1.0 - cap), sheltered, daylight);
        sun *= mix(1.0, skyView, gOverhead) * (1.0 + deckLight * (0.23 * cap - 0.80 * basin));
        ambient *= mix(vec3f(1.0), vec3f(0.73, 0.81, 0.94), gOverhead)
          * (vec3f(1.0) - deckLight * basin * vec3f(0.44, 0.30, 0.11));
        ambient *= vec3f(1.0) - daylight * (1.0 - skylight) * vec3f(0.37, 0.34, 0.30);
        // The distant approximation gives way to measured sky access
        // and light returned by nearby illuminated banks inside the grid.
        var fill = 0.036 * daylight * shelter * prominence;
        var enclosed = 0.0;
        if (ts < BOUNCE_REACH * gridStep) {
          let local = probe.rg;
          let blend = (1.0 - smoothstep(8.0, BOUNCE_REACH, ts / gridStep)) * (1.0 - nightW);
          let shaded = 1.0 - attenuation.x;
          let aperture = smoothstep(0.08, 0.84, local.r);
          let skyTint = mix(vec3f(0.39, 0.50, 0.67), vec3f(1.2), aperture);
          ambient *= mix(vec3f(1.0), skyTint, blend * (0.25 + 0.75 * shaded));
          // Leave exposed rims alone. Deep in shadow the broad orders
          // of scattering also depend on how much sky the bank sees.
          sun *= mix(vec3f(1.0), skyTint, blend * (1.0 - attenuation.y) * 0.75);
          let bounce = local.g / (0.90 + 4.0 * local.g);
          fill = mix(fill, bounce * (0.16 + 0.84 * shaded), blend);
          // A sealed core gets little of the blue skylight that tints
          // exposed walls. Avoid compounding that tint at every order.
          enclosed = blend * interior * (1.0 - smoothstep(0.0, 0.24, local.r + local.g))
            * (1.0 - smoothstep(0.03, 0.38, attenuation.y));
        }
        ambient += irradiance * sunTrans * (fill * ecl);
        // A broad footprint averages lit wisps with shaded material. Let
        // diffuse sky fill replace the unresolved directional contrast
        // before applying the atmospheric path to the integrated volume.
        let scatterFill = daylight * smoothstep(18000.0, 84000.0, ts) * (0.58 - 0.30 * gCellDetail);
        sun *= (1.0 - scatterFill) * (1.0 - 0.30 * daylight * (1.0 - attenuation.y));
        ambient += scatterFill * (sky * 0.72 + irradiance * sunTrans * 0.12) * ecl;
        ambient += sky * (0.07 * grazing * ecl * (0.4 + 0.6 * relH));

        // The diffuse light in a thick bank arrives preferentially
        // from the brighter sky above. Let locally sunlit filaments
        // stand out against cooler, sheltered material below them.
        let window = attenuation.y * (0.55 + 0.45 * attenuation.x);
        let upLight = smoothstep(-0.65, 0.65, slope);
        let inside = interior * (1.0 - nightW);
        ambient *= mix(vec3f(1.0), vec3f(0.48, 0.59, 0.77) + 0.66 * upLight + 0.38 * window, inside);
        sun *= 1.0 + inside * (0.72 * window + 0.44 * upLight - 0.61);
        // Preserve the skylight between the sunlit lip and its recessed side.
        let foldShade = turret * (0.40 + 0.60 * backlight) * (1.0 - attenuation.x)
          * (0.46 + 0.54 * hollow);
        let lee = turret * (0.22 + 0.78 * hollow) * smoothstep(0.04, 0.74, tau + d);
        sun *= (1.0 - 0.78 * foldShade) * (1.0 - 0.64 * lee);
        ambient *= (1.0 - 0.43 * foldShade) * (1.0 - 0.33 * lee);
        if (deckBase > 0.0) {
          let diffuseFace = smoothstep(0.12, 0.90, relH) * attenuation.y;
          sun *= 0.45 + 0.83 * diffuseFace;
          ambient *= vec3f(0.53, 0.60, 0.70) + 0.43 * diffuseFace;
        }
        let leeSky = lowSun * (1.0 - attenuation.y) * (1.0 - enclosed);
        ambient *= mix(vec3f(1.0), vec3f(0.68, 0.84, 1.03), leeSky);
        ambient += sky * (0.07 * leeSky * ecl);
        ambient *= 1.0 - 0.74 * tuft;
        // Separate exposed folds from the more diffuse cached core.
        slopeLight *= 0.34 + 0.96 * sqrt(window);
        let exposureGain = reuse * (0.43 * sqrt(window) - 0.084);
        // The small lobes occlude the direct beam before they block
        // the wider sky. Keep diffuse light on sheltered daytime walls.
        let diffuseReturn = reuse * (1.0 - window) * smoothstep(0.30, 0.72, sunMuP);
        sun *= (1.0 - 1.10 * tuft) * (1.0 + slopeLight + exposureGain);
        ambient *= 1.0 + 0.48 * slopeLight + exposureGain * 0.47 + 0.18 * diffuseReturn;

        if (nightW > 0.001 && (U.uMoonEnergy > 0.0001 || U.uNightSkyEnergy > 0.0001)) {
          let nearNightVis = mix(0.06, 1.0, 1.0 - smoothstep(42000.0, 185000.0, ts));
          let moonDirP = normalize(U.uMoonDirection);
          let muMoon = dot(rd, moonDirP);
          let moonTop = smoothstep(0.05, 0.85, relH);
          let moonEdge = exp(-d * 1.65) * mix(0.32, 1.25, moonTop);
          let moonPhase = mix(hgPhase(muMoon, 0.66), 0.12, 0.52) * 2.8;
          let moonSilver = U.uMoonColor * (U.uMoonEnergy * 0.58) * (0.22 + moonPhase * moonEdge);
          let nightSkyCloud = mix(vec3f(0.008, 0.015, 0.036), vec3f(0.032, 0.056, 0.108), moonTop)
            * (0.58 + 0.42 * exp(-d * 1.8)) * (0.48 + 2.2 * U.uMoonEnergy + 1.6 * U.uNightSkyEnergy);
          ambient += (moonSilver + nightSkyCloud) * nightW * nearNightVis;
        }

        var open = mix(0.72, 1.0, smoothstep(0.25, 0.8, crown));
        open = mix(open, 1.0, 0.5 * smoothstep(100000.0, 400000.0, ts));
        let Ti = exp(-d * U.uExtinction * dt);
        let w = T * (1.0 - Ti);
        if (ts < flashLimit) {
          let offset = p - U.uFlash.xyz;
          let rise = dot(offset, p / rp);
          let delta = (offset - (p / rp) * (0.42 * rise)) / 2950.0;
          let energy = U.uFlash.w * exp(-dot(delta, delta)) * smoothstep(0.30, 0.77, weather.conv);
          flashLight += w * vec3f(0.96, 1.34, 2.38) * energy * (0.35 + 0.65 * attenuation.y);
        }
        let lit = sun * U.uScatterGain * mix(0.58, 1.0, smoothstep(0.0, 0.55, relH)) + ambient;
        let neutral = vec3f(dot(lit, vec3f(0.2126, 0.7152, 0.0722)));
        let source = mix(lit, neutral, 0.62 * enclosed) * open * U.uCloudTint;
        L += w * source;
        weighted += w * ts;
        parallax += w / max(ts, 100.0);
        weight += w;
        T *= Ti;
        tBack = ts;
        prevD = d;
        if (T < 0.008) { T = 0.0; break; }
      } else {
        prevD = 0.0;
      }
      t += dt;
    }
`}`;
  if (trace) return start + integrate + thermalStoreWGSL(packed);
  if (remote) return start + thermalFarWGSL(packed);
  return start + (shade ? thermalShadeWGSL(packed) : integrate) + /* wgsl */`
  }
  // Use the actual contributing cloud depth so a beam ends at the
  // near wall and remains visible through translucent wisps.
  let shaftFade = 1.0 - smoothstep(0.32, 0.76, (r0 - U.uShellBase - U.uLiftMax) / U.uShellDepth);
  if (U.uShadowOn > 0.5 && shaftFade > 0.0 && dot(ro / r0, sunDirection) > -0.16) {
    let sceneDepth = sampleDepthNearest(tSceneDepth, rayUv + U.uSceneJitterUv);
    var limit = min(24000.0, U.uShadowExtent * 0.85);
    if (!isSkyDepth(sceneDepth)) {
      limit = min(limit, decodeLinearDepth(sceneDepth, U.uInvProjection, U.uCameraFar) / max(-directionView.z, 0.0005));
    } else if (ground) { limit = min(limit, groundHit.x); }
    let cloudDepth = weighted / max(weight, 0.0001);
    limit = min(limit, mix(limit, 1.4 * cloudDepth, smoothstep(0.89, 1.0, weight)));
    if (limit > 50.0) {
      let ecl = select(1.0, eclipseVisibility(ro, sunDirection), eclipsing);
      out.gShaft = vec4f(shaftLight(rd, sunDirection, limit, cloudDepth, weight)
        * irradiance * (ecl * U.uShaftStrength * shaftFade), 0.0);
    }
  }
  if ((U.uRainClimate.z > 0.5 || U.uFilm.y > 0.01) && shaftFade > 0.0) {
    let surface = sampleDepthNearest(tSceneDepth, rayUv + U.uSceneJitterUv);
    var limit = 34000.0;
    if (!isSkyDepth(surface)) {
      limit = min(limit, decodeLinearDepth(surface, U.uInvProjection, U.uCameraFar) / max(-directionView.z, 0.0005));
    } else if (ground) { limit = min(limit, groundHit.x); }
    let depth = weighted / max(weight, 0.0001);
    limit = min(limit, mix(limit, 1.4 * depth, smoothstep(0.89, 1.0, weight)));
    if (limit > 150.0 && U.uRainClimate.z > 0.5) {
      let rain = rainCurtain(rd, limit, depth, weight) * shaftFade;
      out.gShaft = vec4f(out.gShaft.rgb * (1.0 - rain.a) - rain.rgb, rain.a);
    }
    if (U.uFilm.y > 0.01) {
      // Short range spray, including rays too short for the atlas integral.
      let mass = U.uFilm.y * U.uFilm.y * min(limit, 1650.0) * mix(0.00115, 0.0048, U.uSquall);
      let fog = 1.0 - exp(-mass);
      let tint = vec3f(0.003,0.005,0.008) * nightShare(dot(ro / r0, sunDirection))
        + rainSkyLight(max(r0 - U.uGroundR, 0.0), ro / r0) * mix(0.7, 0.22, U.uSquall);
      out.gShaft = mix(out.gShaft, vec4f(-tint,1.0),fog);
    }
  }
  ${thermal ? /* wgsl */`
  if (U.uInspect > 0) { out.gShaft = vec4f(0.0); }
  if (U.uInspect == 8) {
    // False colour distance bands in the local volume, surrounding
    // towers and the weather beyond. Uncovered sky remains black.
    let metres = weighted / max(weight, 0.00001);
    let transitions = smoothstep(vec3f(1200.0, 4200.0, 15000.0), vec3f(4200.0, 15000.0, 68000.0), vec3f(metres));
    let bands = vec3f(1.0 - transitions.x, transitions.x - transitions.z, transitions.y);
    out.color = vec4f(bands * weight, 0.0);
    out.gAux = vec4f(0.01, 0.1, 0.05, 0.05);
    return out;
  }
  if (U.uInspect == 1 || U.uInspect == 6) {
    // Normalize optical depth to the integration cutoff for inspection.
    let opacity = select(1.0 - T, log(max(0.004, T)) / log(0.004), U.uInspect == 6);
    out.color = vec4f(vec3f(opacity), 0.0);
    out.gAux = vec4f(0.01, 0.1, 0.05, 0.05);
    return out;
  }` : ''}
  ${thermal ? thermalIceMarchWGSL + thermalIceBackWGSL : ''}
  if (flashLimit > 0.0 && U.uStrikeR > 0.0) {
    let strike = strikeLight(ro,rd,flashLimit);
    let visibility = 1.0 - weight * smoothstep(tFront,tFront + 850.0,length(U.uFlash.xyz - ro));
    out.gShaft = vec4f(out.gShaft.rgb - vec3f(0.79,0.87,1.0) * strike
      * visibility * (1.0 - 0.72 * out.gShaft.a),out.gShaft.a);
  }
  if (weight < 1e-4 && cirrusA < 0.0001) { return out; }

  // Merge the cirrus sheet in ray order.
  var cirrusWeight: f32 = 0.0;
  if (cirrusA >= 0.0001) {
    cirrusWeight = cirrusA * select(T, 1.0, cirrusFront);
    if (cirrusFront) {
      // The ice occludes both the radiance and the depth contribution
      // of the deck behind it. Reproject with the same visible weights.
      L = cirrusL * cirrusA + L * (1.0 - cirrusA);
      weight *= 1.0 - cirrusA;
      weighted *= 1.0 - cirrusA;
      parallax *= 1.0 - cirrusA;
    } else { L += T * cirrusL * cirrusA; }
    T *= 1.0 - cirrusA;
    tFront = select(min(tFront, cirrusT), cirrusT, tFront < 0.0);
    tBack = max(tBack, cirrusT);
  }

  var airRadiance: vec3f;
  var airTransmittance: vec3f;
  let representative = (weighted + cirrusWeight * cirrusT) / max(weight + cirrusWeight, 1e-5);
  // From where the ray enters the air: a camera in space would spend the cells
  // on vacuum.
  let entry = max(sphereHits(ro, U.uTopR, rd).x, 0.0);
  airIntegrateSteps(ro, rd, entry, representative, airCells(representative - entry, false),
    &airRadiance, &airTransmittance);
  airRadiance *= veilSeen(ro, airTransmittance);
  out.color = vec4f(airRadiance * (1.0 - T) + airTransmittance * L, T);
  if (flashLimit > 0.0) {
    let clear = (1.0 - out.gShaft.a) * select(1.0, 1.0 - cirrusA, cirrusFront);
    out.gShaft = vec4f(out.gShaft.rgb - clear * airTransmittance * flashLight, out.gShaft.a);
  }
  // Air transport uses mean distance. Motion follows inverse distance:
  // a far cirrus layer must not pin a nearby wisp to the background.
  let motionDepth = (weight + cirrusWeight) / max(parallax + cirrusWeight / max(100.0, cirrusT), 1e-10);
  out.gAux = vec4f(tFront, max(tBack, tFront + 1.0), representative, motionDepth) * 0.001;
  ${thermal ? 'if (cut > t0 && cut < 1.0e11) { out.gAux.y = -out.gAux.y; }' : ''}
  return out;
}
`;
}

// ---------------------------------------------------------------- 3. Temporal Resolve

export const cloudResolveUniformLayout = [
  ['uThermal', 'f32'],
  ['uInvProjection', 'mat4x4f'],
  ['uCameraWorld', 'mat4x4f'],
  ['uWorldToLocal', 'mat4x4f'],
  ['uPrevProjection', 'mat4x4f'],
  ['uPrevLocalToView', 'mat3x3f'],
  ['uDeckDelta', 'mat3x3f'],
  ['uCameraDelta', 'vec3f'],
  ['uHistoryWeight', 'f32'],
  ['uFlightGrid', 'f32'],
  ['uDeckCameraDelta', 'vec3f'],
  ['uCurrentWeight', 'f32'],
  ['uCameraLocal', 'vec3f'],
  ['uSettling', 'f32'],
  ['uCloudTexel', 'vec2f'],
  ['uHistTexel', 'vec2f'],
  ['uHistSize', 'vec2f'],
  ['uSubpixel', 'vec2f'],
  ['uSceneJitterUv', 'vec2f'],
  ['uDeckMoving', 'f32'],
  ['uCameraFar', 'f32'],
  ['uShellTop', 'f32'],
  ['uShellBase', 'f32'],
  ['uGroundR', 'f32'],
];

export const cloudResolveTextures = {
  1: { uniform: 'tCurrent', kind: '2d' },
  2: { uniform: 'tCurrentAux', kind: '2d' },
  3: { uniform: 'tHistory', kind: '2d', sampler: true },
  5: { uniform: 'tSceneDepth', kind: 'depth' },
};

export const cloudResolveWGSL = /* wgsl */`
${wgslStructFromLayout('CloudResolveUniforms', cloudResolveUniformLayout)}

@group(0) @binding(0) var<uniform> U: CloudResolveUniforms;
@group(0) @binding(1) var tCurrent: texture_2d<f32>;
@group(0) @binding(2) var tCurrentAux: texture_2d<f32>;
@group(0) @binding(3) var tHistory: texture_2d<f32>;
@group(0) @binding(4) var sHistory: sampler;
@group(0) @binding(5) var tSceneDepth: texture_depth_2d;

struct ResolveVsOut {
  @builtin(position) pos: vec4f,
  @location(0) vUv: vec2f,
  @location(1) vUvGl: vec2f,
}

@vertex fn vs(@builtin(vertex_index) i: u32) -> ResolveVsOut {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  var out: ResolveVsOut;
  out.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
  out.vUv = vec2f(p.x, 1.0 - p.y);
  out.vUvGl = p;
  return out;
}
${depthHelpersWGSL}
${frontCoverageWGSL}

var<private> surfaceDistance: f32 = -1.0;
var<private> cloudAbove: f32 = 0.0;
var<private> occluded: f32 = 0.0;
var<private> maxCell: vec2i = vec2i(0, 0);

fn sampleHistoryCatmullRom(uv: vec2f, deck: f32, distant: f32) -> vec4f {
  let pos = uv * U.uHistSize;
  let center = floor(pos - 0.5) + 0.5;
  let f = pos - center;
  let f2 = f * f;
  let f3 = f2 * f;
  let w0 = f2 - 0.5 * (f3 + f);
  let w1 = 1.5 * f3 - 2.5 * f2 + 1.0;
  let w3 = 0.5 * (f3 - f2);
  let w2 = 1.0 - w0 - w1 - w3;
  let w12 = w1 + w2;
  let tc0 = (center - 1.0) * U.uHistTexel;
  let tc3 = (center + 2.0) * U.uHistTexel;
  let tc12 = (center + w2 / max(w12, vec2f(1e-5))) * U.uHistTexel;
  let s0 = w12.x * w0.y;
  let s1 = w0.x * w12.y;
  let s2 = w12.x * w12.y;
  let s3 = w3.x * w12.y;
  let s4 = w12.x * w3.y;
  let t0 = textureSampleLevel(tHistory, sHistory, clamp(vec2f(tc12.x, tc0.y), vec2f(0.0), vec2f(1.0)), 0.0);
  let t1 = textureSampleLevel(tHistory, sHistory, clamp(vec2f(tc0.x, tc12.y), vec2f(0.0), vec2f(1.0)), 0.0);
  let t2 = textureSampleLevel(tHistory, sHistory, clamp(vec2f(tc12.x, tc12.y), vec2f(0.0), vec2f(1.0)), 0.0);
  let t3 = textureSampleLevel(tHistory, sHistory, clamp(vec2f(tc3.x, tc12.y), vec2f(0.0), vec2f(1.0)), 0.0);
  let t4 = textureSampleLevel(tHistory, sHistory, clamp(vec2f(tc12.x, tc3.y), vec2f(0.0), vec2f(1.0)), 0.0);
  var result = (t0 * s0 + t1 * s1 + t2 * s2 + t3 * s3 + t4 * s4) / max(s0 + s1 + s2 + s3 + s4, 1e-5);
  let tapMin = min(min(min(t0, t1), min(t2, t3)), t4);
  if (tapMin.a < 0.0) { return vec4f(-1.0); }
  let tapMax = max(max(max(t0, t1), max(t2, t3)), t4);
  result = clamp(result, tapMin, tapMax);
  // A stationary reprojection otherwise accumulates the same narrow
  // steps for many frames. Reuse the four bracketing taps, weighting by
  // distance to keep the centroid on the projected UV. Keep transmission
  // paired with premultiplied light across a distant, translucent edge.
  let across = mix(t1, t3, (f.x + 1.0) / 3.0);
  let along = mix(t0, t4, (f.y + 1.0) / 3.0);
  let opaque = 1.0 - smoothstep(0.0, 0.04, tapMax.a);
  result = mix(result, (across + along) * 0.5, max(0.055 * deck * opaque, 0.30 * distant));
  return vec4f(max(result.rgb, vec3f(0.0)), clamp(result.a, 0.0, 1.0));
}

fn texelCoord(cellIn: vec2i) -> vec2i {
  let cell = clamp(cellIn, vec2i(0), maxCell);
  return vec2i(cell.x, maxCell.y - cell.y);
}

// Nine bilinear taps centred on the ray. Reconstruct the full footprint
// while in motion, when a single jittered ray cannot describe a thin rim.
struct MovingCloud {
  color: vec4f,
  deviation: vec4f,
}

fn movingFootprint(uv: vec2f, detail: f32) -> MovingCloud {
  let o = U.uCloudTexel * 1.06;
  let x = vec2f(o.x, 0.0);
  let y = vec2f(0.0, o.y);
  let centre = textureSampleLevel(tCurrent, sHistory, uv, 0.0);
  let left = textureSampleLevel(tCurrent, sHistory, uv - x, 0.0);
  let right = textureSampleLevel(tCurrent, sHistory, uv + x, 0.0);
  let up = textureSampleLevel(tCurrent, sHistory, uv - y, 0.0);
  let down = textureSampleLevel(tCurrent, sHistory, uv + y, 0.0);
  let axes = left + right + up + down;
  let nw = textureSampleLevel(tCurrent, sHistory, uv - x - y, 0.0);
  let ne = textureSampleLevel(tCurrent, sHistory, uv + x - y, 0.0);
  let sw = textureSampleLevel(tCurrent, sHistory, uv - x + y, 0.0);
  let se = textureSampleLevel(tCurrent, sHistory, uv + x + y, 0.0);
  let corners = nw + ne + sw + se;
  // A compact reconstruction kernel keeps the centre of a moving
  // silhouette sharp without sampling the corners at full strength.
  let weight = 5.0 + 10.0 * detail;
  let filtered = (weight * centre + 2.0 * axes + corners) / (weight + 12.0);
  // Restore contrast at billow scale only. Leave single-ray grain out
  // of the detail band and keep premultiplied light and opacity paired.
  let d = 3.2 * U.uCloudTexel;
  let e = vec2f(d.x, -d.y);
  let surround = (textureSampleLevel(tCurrent, sHistory, uv + d, 0.0)
    + textureSampleLevel(tCurrent, sHistory, uv - d, 0.0)
    + textureSampleLevel(tCurrent, sHistory, uv + e, 0.0)
    + textureSampleLevel(tCurrent, sHistory, uv - e, 0.0)) * 0.25;
  let boost = clamp((filtered - surround) * 0.18, vec4f(-0.045), vec4f(0.045));
  let enhanced = filtered + boost;
  // Sample the bounds on the same continuous grid as the colour.
  // An isolated bright tap has little influence on the mean deviation.
  let dev = (abs(centre - filtered)
    + abs(left - filtered) + abs(right - filtered) + abs(up - filtered) + abs(down - filtered)
    + abs(nw - filtered) + abs(ne - filtered) + abs(sw - filtered) + abs(se - filtered)) / 9.0;
  // Bound an isolated ray by the four immediate neighbours. A genuine
  // edge has support along at least one axis, even at a narrow crest.
  let low = min(min(left, right), min(up, down));
  let high = max(max(left, right), max(up, down));
  let limited = clamp(enhanced, min(centre, filtered), max(centre, filtered));
  let color = clamp(limited, low - dev * 0.32, high + dev * 0.32);
  return MovingCloud(color, dev);
}

fn maskedTexel(cellIn: vec2i) -> vec4f {
  let tc = texelCoord(cellIn);
  let cloud = textureLoad(tCurrent, tc, 0);
  if (surfaceDistance < 0.0) { return cloud; }
  let aux = textureLoad(tCurrentAux, tc, 0).xyz;
  let inFront = select(cloudAbove, frontCoverage(aux * 1000.0, surfaceDistance, cloud.a), aux.z > 0.0);
  if (aux.z > 0.0 && inFront < 0.98) { occluded = 1.0; }
  return vec4f(cloud.rgb * inFront, 1.0 - (1.0 - cloud.a) * inFront);
}

// How far off the surface is that a cell's cloud ends at; below zero, the cell
// holds all of the cloud along its ray (as it does behind what stands under the base).
fn cloudEnd(uv: vec2f) -> f32 {
  let depth = sampleDepthNearest(tSceneDepth, uv + U.uSceneJitterUv);
  if (isSkyDepth(depth)) { return -1.0; }
  let view = U.uInvProjection * vec4f(uvToNdc(uv), 1.0, 1.0);
  let ahead = normalize(view.xyz / max(abs(view.w), 1e-6));
  let reach = decodeLinearDepth(depth, U.uInvProjection, U.uCameraFar) / max(-ahead.z, 0.0005);
  if (length(U.uCameraLocal) < U.uShellBase) {
    let rd = normalize((U.uWorldToLocal * vec4f((U.uCameraWorld * vec4f(ahead, 0.0)).xyz, 0.0)).xyz);
    let there = unliftedDistance(U.uCameraLocal, rd, reach, U.uGroundR);
    let footprint = 2.0 * abs(U.uInvProjection[1][1]) * U.uHistTexel.y * there;
    if (U.uShellBase - length(U.uCameraLocal + rd * there) >= max(4.0, 8.0 * footprint)) { return -1.0; }
  }
  return reach;
}

// Is a cell next to one that holds another stretch of cloud? What was there a frame
// ago is read from both, and from grass that hid the clouds it brings clear sky.
fn besideAnother(uv: vec2f) -> f32 {
  let own = cloudEnd(uv);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      if (x == 0 && y == 0) { continue; }
      let other = cloudEnd(uv + vec2f(f32(x), f32(y)) * U.uHistTexel);
      if ((own < 0.0) != (other < 0.0) || (own >= 0.0 && abs(other - own) > 0.4 * own)) { return 1.0; }
    }
  }
  return 0.0;
}

@fragment fn fs(in: ResolveVsOut) -> @location(0) vec4f {
  let vUv = in.vUv;
  occluded = 0.0;
  // The reciprocal of the rounded texel size can truncate the last row
  // or column, shifting both the coverage mask and the history lookup.
  let size = vec2f(textureDimensions(tCurrent));
  maxCell = vec2i(size) - vec2i(1);
  let st = in.vUvGl * size - 0.5 - U.uSubpixel;
  // At exactly half a cell the two rays are equidistant. Bias the
  // tie towards the cell containing this display pixel. Otherwise a
  // jitter phase can import a third-row foreground into newly clear sky.
  let bias = select(vec2f(0.0), U.uSubpixel * 0.002, U.uThermal > 0.0);
  let cellF = clamp(floor(st + 0.5 + bias), vec2f(0.0), size - 1.0);
  let cell = vec2i(cellF);
  // Never reuse a hidden cloud as clear sky after disocclusion. Negative
  // transmission tags only fully covered cells outside all display taps.
  if (textureLoad(tCurrentAux, texelCoord(cell), 0).w < 0.0) {
    return vec4f(0.0, 0.0, 0.0, -256.0);
  }
  let off = st - cellF;
  let view = U.uInvProjection * vec4f(uvToNdc(vUv), 1.0, 1.0);
  let directionView = normalize(view.xyz / max(abs(view.w), 1e-6));
  let directionWorld = normalize((U.uCameraWorld * vec4f(directionView, 0.0)).xyz);
  let rd = normalize((U.uWorldToLocal * vec4f(directionWorld, 0.0)).xyz);
  let r0 = length(U.uCameraLocal);
  let sceneDepth = sampleDepthNearest(tSceneDepth, vUv + U.uSceneJitterUv);
  if (!isSkyDepth(sceneDepth)) {
    surfaceDistance = unliftedDistance(U.uCameraLocal, rd,
      decodeLinearDepth(sceneDepth, U.uInvProjection, U.uCameraFar) / max(-directionView.z, 0.0005), U.uGroundR);
    // A cell of the march stands for the pixels next to it as well. From space
    // the round of the planet takes a pixel's neighbour kilometres nearer or
    // farther, more than cloud stands over the ground.
    surfaceDistance *= 1.0 + 0.005 * smoothstep(3e5, 1e6, surfaceDistance);
  } else {
    surfaceDistance = -1.0;
  }
  if (surfaceDistance >= 0.0 && r0 < U.uShellBase) {
    // Both endpoints inside the inner sphere imply an entirely clear ray.
    // Preserve sky history behind low foreground objects, but not where
    // a slope crosses the base. The jittered composite can otherwise
    // interpolate an unmasked cloud from just below the crossing.
    let below = U.uShellBase - length(U.uCameraLocal + rd * surfaceDistance);
    if (below >= 0.0) {
      let footprint = 2.0 * abs(U.uInvProjection[1][1]) * U.uHistTexel.y * surfaceDistance;
      if (below < max(4.0, 8.0 * footprint)) { return vec4f(0.0, 0.0, 0.0, 1.0); }
      surfaceDistance = -1.0;
    }
  }
  cloudAbove = select(0.0, 1.0, r0 > U.uShellTop);
  let nearest = maskedTexel(cell);
  let corner = floor(st);
  let f = st - corner;
  let c0 = vec2i(corner);
  let spatial = mix(
    mix(maskedTexel(c0), maskedTexel(c0 + vec2i(1, 0)), f.x),
    mix(maskedTexel(c0 + vec2i(0, 1)), maskedTexel(c0 + vec2i(1, 1)), f.x),
    f.y
  );
  if (U.uHistoryWeight <= 0.0) { return spatial; }

  var km = textureLoad(tCurrentAux, texelCoord(cell), 0).z;
  let altitude = r0 - U.uShellTop;
  let flying = smoothstep(0.1, 2.0, length(U.uDeckCameraDelta));
  if (flying > 0.0 && occluded == 0.0) {
    // Parallax scales with inverse depth. Give transparent holes no
    // vote when estimating the motion of the cloud covering a pixel.
    var coverage = 0.0;
    var parallax = 0.0;
    for (var y = -1; y <= 1; y++) {
      for (var x = -1; x <= 1; x++) {
        let tc = texelCoord(cell + vec2i(x, y));
        let z = textureLoad(tCurrentAux, tc, 0).w;
        // The tent weight vanishes at the boundary where a tap
        // leaves the 3x3 window, keeping the projected depth continuous.
        let delta = vec2f(f32(x), f32(y)) - off;
        let w = select(0.0, 1.0 - textureLoad(tCurrent, tc, 0).a, z > 0.0)
          * max(0.0, 1.0 - abs(delta.x) / 1.5) * max(0.0, 1.0 - abs(delta.y) / 1.5);
        coverage += w;
        parallax += w / max(z, 0.10);
      }
    }
    if (coverage > 0.001) { km = mix(km, coverage / parallax, select(flying, 1.0, km <= 0.0)); }
  }
  if (km <= 0.0) {
    var best: f32 = 1e9;
    let kL = textureLoad(tCurrentAux, texelCoord(cell + vec2i(-1, 0)), 0).z;
    let kR = textureLoad(tCurrentAux, texelCoord(cell + vec2i(1, 0)), 0).z;
    let kD = textureLoad(tCurrentAux, texelCoord(cell + vec2i(0, -1)), 0).z;
    let kU = textureLoad(tCurrentAux, texelCoord(cell + vec2i(0, 1)), 0).z;
    if (kL > 0.0) { best = min(best, kL); }
    if (kR > 0.0) { best = min(best, kR); }
    if (kD > 0.0) { best = min(best, kD); }
    if (kU > 0.0) { best = min(best, kU); }
    if (best < 1e8) { km = best; }
  }
  var distance = select(150000.0, km * 1000.0, km > 0.0);
  var onDeck = km > 0.0;
  if (!onDeck) {
    let mid = 0.5 * (U.uShellBase + U.uShellTop);
    let b = dot(U.uCameraLocal, rd);
    var h = b * b - (r0 - mid) * (r0 + mid);
    if (h > 0.0) {
      h = sqrt(h);
      let t = select(-b + h, -b - h, r0 > mid);
      if (t > 0.0) { distance = t; onDeck = true; }
    }
  }
  let previousView = select(
    U.uPrevLocalToView * (U.uCameraDelta + rd * distance),
    U.uPrevLocalToView * (U.uDeckCameraDelta + U.uDeckDelta * (rd * distance)),
    onDeck
  );
  let clip = U.uPrevProjection * vec4f(previousView, 1.0);
  let uv = ndcToUv(clip.xy / max(clip.w, 1e-6));
  if (!(clip.w > 0.0 && uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0)) { return spatial; }
  // At the focus of expansion, forward flight has no screen velocity.
  // Refresh nearby mist there as well, or a stale bright dot survives.
  let travel = length(U.uDeckCameraDelta) / max(distance, 100.0);
  let motion = max(length((uv - vUv) * size), 4.0 * smoothstep(0.008, 0.065, travel));
  var m1 = vec4f(0.0);
  var m2 = vec4f(0.0);
  // Track rotation as well as translation. A steady camera retains
  // the original subpixel accumulation and its sharper detail.
  let high = smoothstep(6000.0, 30000.0, altitude);
  let tracking = max(flying * (1.0 - high), smoothstep(0.06, 0.8, motion) * (1.0 - high));
  // During a fast descent the reprojection can remain just under one
  // texel per frame. Waiting for the next exact quadrant then trails
  // each isolated rim along the direction of travel.
  let sweep = high * smoothstep(0.04, 0.56, motion) * (1.0 - occluded);
  var lo = nearest;
  var hi = nearest;
  var bundle = vec4f(0.0);
  var bundleWeight = 0.0;
  for (var y: i32 = -1; y <= 1; y++) {
    for (var x: i32 = -1; x <= 1; x++) {
      let n = maskedTexel(cell + vec2i(x, y));
      lo = min(lo, n);
      hi = max(hi, n);
      m1 += n;
      m2 += n * n;
      if (U.uThermal > 0.0) {
        let v = max(vec2f(0.0), 1.5 - abs(vec2f(f32(x), f32(y)) - off));
        let w = v.x * v.y * v.x * v.y;
        bundle += w * n;
        bundleWeight += w;
      }
    }
  }
  m1 /= 9.0;
  let sigma = sqrt(max(m2 / 9.0 - m1 * m1, vec4f(0.0)));
  if (max(hi.r, max(hi.g, hi.b)) < 1e-4 && lo.a > 0.999) {
    return spatial;
  }
  let seam = besideAnother(vUv);
${thermalResolveWGSL}
  // Resolve billows inside opaque decks according to local contrast.
  // Beyond that, even a translucent edge can span multiple march steps.
  // Both paths reject near geometry.
  // At orbital altitude the entire deck is distant, but the march
  // already prefilters it. Preserve the edges of small weather cells.
  // Keep the grazing-ray filter at the horizon. Diffusing a short
  // downward column every frame erases the cells during the approach.
  let downward = smoothstep(0.30, 0.68, -dot(rd, U.uCameraLocal / r0));
  let inAir = (1.0 - smoothstep(4500.0, 48000.0, r0 - U.uShellTop)) * (1.0 - occluded) * (1.0 - 0.84 * downward);
  let deck = inAir * smoothstep(10000.0, 26000.0, distance) * (1.0 - smoothstep(0.0, 0.04, hi.a))
    * (1.0 - smoothstep(0.34, 0.78, sigma.g / max(m1.g, 0.08)));
  let stationary = 1.0 - smoothstep(0.5, 2.0, motion);
  // Nearby cloud edges are undersampled along the ray even where the
  // deck is translucent. Filter the radiance and transmission together,
  // with less mixing across an opaque silhouette or foreground geometry.
  let close = (1.0 - smoothstep(17000.0, 32000.0, distance)) * (1.0 - occluded)
    * select(0.0, 1.0, km > 0.0) * (1.0 - 0.46 * smoothstep(0.18, 0.43, sigma.a));
  let distant = inAir * smoothstep(28000.0, 68000.0, distance) * select(0.0, 1.0, km > 0.0);
  // A thin shoulder seen almost edge-on can cross several long ray steps
  // before becoming opaque. Diffuse stationary history on those faces.
  let shoulder = inAir * smoothstep(16000.0, 42000.0, distance) * select(0.0, 1.0, km > 0.0);
  let transport = tracking * (1.0 - occluded) * (1.0 - 0.6 * downward);
  // A turn moves the image across the screen but leaves the cloud
  // columns aligned. Only translation shears a translucent volume.
  // Refresh by projected parallax instead of the full camera velocity.
  let slide = length(cross(U.uDeckCameraDelta, rd));
  let parallaxMotion = max(slide, 0.25 * length(U.uDeckCameraDelta)) / max(100.0, distance)
    * size.y * 0.5 / max(0.01, abs(U.uInvProjection[1][1]));
  let shear = mix(motion, min(motion, parallaxMotion), U.uFlightGrid);
  let moving = smoothstep(1.1, 3.6, shear);
  // The near field is already integrated in stable cloud space.
  // Keep the wider filter for the stochastic horizon and uncovered sky.
  let detail = U.uFlightGrid * (1.0 - smoothstep(7200.0, 12600.0, distance));
  let diffusion = max(max(shoulder, close * 0.31) * stationary * (1.0 - 0.90 * transport),
    mix(0.052 + 0.17 * moving, 0.012 + 0.037 * moving, U.uFlightGrid) * transport * (1.0 - 0.53 * detail));
  var history = sampleHistoryCatmullRom(uv, deck * stationary, diffusion);
  if (history.a < 0.0) { return spatial; }
  // When a wisp uncovers distant cirrus, that background has almost
  // no parallax. Bound the old foreground by the new neighbourhood
  // even when reprojection reports a stationary background.
  let crossing = smoothstep(0.5, 6.0, length(U.uCameraDelta))
    * (1.0 - smoothstep(0.0, 18000.0, r0 - U.uShellTop));
  let clampDrive = max(smoothstep(0.25, 1.5, motion), max(crossing, occluded));
  let gamma = mix(1.85, 1.15 + 0.64 * tracking * (1.0 - occluded), clampDrive);
  var footprint = m1;
  var deviation = sigma;
  if (tracking > 0.0 && occluded == 0.0) {
    let rayUv = vUv - vec2f(U.uSubpixel.x, -U.uSubpixel.y) * U.uCloudTexel;
    let sample = movingFootprint(rayUv, detail);
    footprint = sample.color;
    deviation = sample.deviation;
  }
  let centre = mix(m1, footprint, tracking);
  let pad = ((hi - lo) * 0.22 + vec4f(vec3f(0.018), 0.01)) * (1.0 - occluded * 0.85);
  // A hard zero-variance clamp snaps to the nearest ray when the last
  // translucent sample exits the 3x3 neighbourhood. Retain a small
  // tolerance around the continuous footprint during camera motion.
  // A single jittered sample must not force a hard rewrite of every
  // nearby edge. Retain the stable reconstruction when its discrepancy
  // fits the local contrast, but reject genuinely uncovered background.
  let margin = mix(deviation * 1.96 + vec4f(vec3f(0.020), 0.011),
    deviation * 3.25 + vec4f(vec3f(0.049), 0.03), U.uFlightGrid);
  // History from a large translation can cross several unrelated folds.
  let reject = smoothstep(0.035, 0.125, travel) * U.uFlightGrid;
  history = mix(history, centre, reject);
  let varLo = mix(max(lo - pad, centre - sigma * gamma), centre - margin, transport);
  let varHi = mix(min(hi + pad, centre + sigma * gamma), centre + margin, transport);
  let boxLo = mix(lo - pad, varLo, clampDrive);
  let boxHi = mix(hi + pad, varHi, clampDrive);
  let clampAmount = max(max(clampDrive, seam), max(smoothstep(0.14, 0.80, motion), max(U.uSettling * 0.65, U.uDeckMoving * 0.18)));
  history = mix(history, clamp(history, boxLo, boxHi), clampAmount);
  let exact = 1.0 - smoothstep(0.18, 0.44, max(abs(off.x), abs(off.y)));
  // An isolated optically thin sample can survive several frames between
  // updates of the same quadrant. Reject only outliers in transmittance,
  // keeping premultiplied radiance and transmission paired. Near geometry
  // already has a depth mask and must not bleed into the sky.
  let outlier = smoothstep(0.65, 1.95, abs(nearest.a - m1.a) / max(0.032, sigma.a));
  let fringe = smoothstep(0.01, 0.075, sigma.a) * (1.0 - occluded);
  // A connected bank should keep its edge, while a single ray through
  // a wisp must not leave a bright tile in otherwise transparent sky.
  let orbit = smoothstep(20000.0, 110000.0, r0 - U.uShellTop) * (1.0 - occluded);
  let support = smoothstep(0.06, 0.38, 1.0 - m1.a);
  let resolved = mix(nearest, m1, mix(0.68, 0.20, orbit * support) * outlier * fringe);
  let current = mix(spatial, resolved, exact);
  let filterWeight = max((0.89 - 0.26 * detail) * close, max(0.48 * deck, 0.74 * distant));
  let filtered = mix(mix(current, m1, filterWeight), footprint, tracking * (1.0 - occluded));
  let gain = 1.0 - orbit * (1.0 - support) * smoothstep(0.025, 0.115, sigma.a);
  let targetColor = mix(vec4f(0.0, 0.0, 0.0, 1.0), filtered, gain);
  // Give a stable shoulder time to converge. Fast changes in the
  // projected footprint must replace history before it trails the lip.
  let refresh = smoothstep(0.35, 3.2, shear);
  // A forward pass through a thin lip needs fresh detail even at the
  // centre of the frame where lateral parallax approaches zero.
  let approach = detail * smoothstep(0.0, 0.006, travel);
  // Shorten the trail of fast, close wisps without refreshing a distant
  // crown at the same rate during a pure camera rotation.
  let proximity = 1.0 - smoothstep(650.0, 3400.0, distance);
  let renew = smoothstep(0.002, 0.012, travel) * proximity;
  let response = 0.017 + 0.08 * refresh + 0.08 * approach + 0.55 * renew;
  let rate = mix(0.045 + 0.11 * refresh, response, U.uFlightGrid);
  let update = mix(max(exact * U.uCurrentWeight, moving * 0.28), rate, tracking);
  let window = 0.68 * sigma + vec4f(0.003);
  history = mix(history, clamp(history, spatial - window, spatial + window), sweep);
  let fresh = mix(targetColor, mix(spatial, m1, 0.13), sweep);
  return mix(history, fresh, max(max(update, 0.37 * sweep), occluded * 0.5));
}
`;

// ---------------------------------------------------------------- 4. Composite

export const cloudCompositeUniformLayout = [
  ['uSmoothDeck', 'f32'],
  ['uInvProjection', 'mat4x4f'],
  ['uCameraWorld', 'mat4x4f'],
  ['uWorldToLocal', 'mat4x4f'],
  ['uCameraLocal', 'vec3f'],
  ['uCameraFar', 'f32'],
  ['uSunDirection0', 'vec3f'],
  ['uSunEnergy0', 'f32'],
  ['uSunDirection1', 'vec3f'],
  ['uSunEnergy1', 'f32'],
  ['uFlightGrid', 'f32'],
  ['uFullPixelAngle', 'f32'],
  ['uShellBase', 'f32'],
  ['uShellTop', 'f32'],
  ['uSurfaceRange', 'f32'],
  ['uLiftBase', 'f32'],
  ['uLiftOn', 'f32'],
  ['uLiftMax', 'f32'],
  ['uHistTexel', 'vec2f'],
  ['uSubpixel', 'vec2f'],
  ['uCloudTexel', 'vec2f'],
  ['uSceneJitterUv', 'vec2f'],
  ['uGroundR', 'f32'],
  ['uPlume', 'f32'],
  ...shadowLookupUniformLayout,
];

export const cloudCompositeTextures = {
  1: { uniform: 'tBase', kind: '2d', sampler: true },
  3: { uniform: 'tSceneDepth', kind: 'depth' },
  4: { uniform: 'tCloud', kind: '2d', sampler: true },
  6: { uniform: 'tShaft', kind: '2d' },
  8: { uniform: 'tShadow', kind: '2d', sampler: true },
  10: { uniform: 'uSurfaceTex', kind: '2d' },
  11: { uniform: 'tPlume', kind: '2d' },
  12: { kind: 'sampler', sampler: {} },
  13: { uniform: 'tPlumeDepth', kind: '2d' },
};

export const cloudCompositeWGSL = /* wgsl */`
${wgslStructFromLayout('CloudCompositeUniforms', cloudCompositeUniformLayout)}

@group(0) @binding(0) var<uniform> U: CloudCompositeUniforms;
@group(0) @binding(1) var tBase: texture_2d<f32>;
@group(0) @binding(2) var sBase: sampler;
@group(0) @binding(3) var tSceneDepth: texture_depth_2d;
@group(0) @binding(4) var tCloud: texture_2d<f32>;
@group(0) @binding(5) var sCloud: sampler;
@group(0) @binding(6) var tShaft: texture_2d<f32>;
@group(0) @binding(8) var tShadow: texture_2d<f32>;
@group(0) @binding(9) var sShadow: sampler;
@group(0) @binding(10) var uSurfaceTex: texture_2d<f32>;
@group(0) @binding(11) var tPlume: texture_2d<f32>;
@group(0) @binding(12) var sPlume: sampler;
@group(0) @binding(13) var tPlumeDepth: texture_2d<f32>;

${fullscreenVsWGSL}
${depthHelpersWGSL}
${HAZE_WGSL}
${weatherAtlasWGSL}
${cloudHelpersWGSL}
${surfaceShadow(false)}

// Clouds come on a coarser grid. A cell with a hill or a tree in it holds the
// cloud before that only, one over low ground the open sky behind. Mixed into a
// pixel that shows something else, either draws a bright edge along the ridge and
// fills the gaps between leaves with white: only cells of its own kind will do.
fn cellSuits(cell: vec2f, sky: bool, away: f32) -> f32 {
  let uv = cell * U.uHistTexel;
  let depth = sampleDepthNearest(tSceneDepth, uv + U.uSceneJitterUv);
  if (isSkyDepth(depth)) { return select(0.0, 1.0, sky); }
  let r0 = length(U.uCameraLocal);
  let view = U.uInvProjection * vec4f(uvToNdc(uv), 1.0, 1.0);
  let ahead = normalize(view.xyz / max(abs(view.w), 1e-6));
  let reach = decodeLinearDepth(depth, U.uInvProjection, U.uCameraFar) / max(-ahead.z, 0.0005);
  var open = false;
  if (r0 < U.uShellBase) {
    let rd = normalize((U.uWorldToLocal * vec4f((U.uCameraWorld * vec4f(ahead, 0.0)).xyz, 0.0)).xyz);
    let there = unliftedDistance(U.uCameraLocal, rd, reach, U.uGroundR);
    open = U.uShellBase - length(U.uCameraLocal + rd * there)
      >= max(4.0, 16.0 * abs(U.uInvProjection[1][1]) * U.uHistTexel.y * there);
  }
  if (sky) { return select(0.0, 1.0, open); }
  return select(0.0, 1.0, !open && abs(reach - away) < 0.4 * away);
}

// Cloud for a pixel, and whether all the cells round it were of the pixel's kind.
struct Kin { cloud: vec4f, whole: bool }
fn cloudOfKind(uv: vec2f, sky: bool, away: f32) -> Kin {
  let st = uv / U.uHistTexel - 0.5;
  let corner = floor(st);
  let f = st - corner;
  let last = vec2i(textureDimensions(tCloud)) - 1;
  var sum = vec4f(0.0);
  var total = 0.0;
  var fits = 0;
  for (var i = 0; i < 4; i++) {
    let o = vec2f(f32(i & 1), f32(i >> 1u));
    let cell = corner + o;
    if (cellSuits(cell + 0.5, sky, away) < 0.5) { continue; }
    let c = textureLoad(tCloud, clamp(vec2i(cell), vec2i(0), last), 0);
    if (c.a < 0.0) { continue; }
    fits++;
    let w = mix(1.0 - f.x, f.x, o.x) * mix(1.0 - f.y, f.y, o.y);
    sum += w * c;
    total += w;
  }
  if (fits == 4) { return Kin(sum, true); }
  if (total > 0.02) { return Kin(sum / total, false); }
  for (var y = -2; y <= 3; y++) {
    for (var x = -2; x <= 3; x++) {
      if (x >= 0 && x <= 1 && y >= 0 && y <= 1) { continue; }
      let cell = corner + vec2f(f32(x), f32(y));
      if (cellSuits(cell + 0.5, sky, away) < 0.5) { continue; }
      let c = textureLoad(tCloud, clamp(vec2i(cell), vec2i(0), last), 0);
      if (c.a < 0.0) { continue; }
      let d = cell - st;
      let w = exp(-0.8 * dot(d, d)) + 1e-4;
      sum += w * c;
      total += w;
    }
  }
  // (a gap in thick grass may have none so near: farther out, then, and fewer of them)
  if (total == 0.0) {
    for (var y = -3; y <= 3; y++) {
      for (var x = -3; x <= 3; x++) {
        if (max(abs(x), abs(y)) < 2) { continue; }
        let cell = corner + 3.0 * vec2f(f32(x), f32(y));
        if (cellSuits(cell + 0.5, sky, away) < 0.5) { continue; }
        let c = textureLoad(tCloud, clamp(vec2i(cell), vec2i(0), last), 0);
        if (c.a < 0.0) { continue; }
        let w = 1.0 / (1.0 + dot(cell - st, cell - st));
        sum += w * c;
        total += w;
      }
    }
  }
  if (total > 0.0) { return Kin(sum / total, false); }
  let near = textureSampleLevel(tCloud, sCloud, uv, 0.0);
  return Kin(vec4f(near.rgb, max(near.a, 0.0)), false);
}

// What the shade of the clouds takes out of the air ahead grows with the way through
// it: to the sky it is many times all the light of a tree that stands before it. Taken
// from the cells round about without a look at them, it left every crown and ridge a
// black rim, and the sky behind a pale one. A pixel goes by the cells that see about as
// far as it does, and takes of any other only its own part of the way.
const SHAFT_REACH: f32 = 24000.0;
fn shaftReach(uv: vec2f, slant: f32) -> f32 {
  let depth = sampleDepthNearest(tSceneDepth, uv);
  if (isSkyDepth(depth)) { return SHAFT_REACH; }
  return clamp(decodeLinearDepth(depth, U.uInvProjection, U.uCameraFar) * slant, 1.0, SHAFT_REACH);
}
fn shaftAhead(cloudUv: vec2f, reach: f32, slant: f32) -> vec4f {
  let turn = vec2f(U.uSubpixel.x, -U.uSubpixel.y);
  let st = cloudUv / U.uCloudTexel - turn - 0.5;
  let corner = floor(st);
  let last = vec2i(textureDimensions(tShaft)) - 1;
  var sum = vec4f(0.0);
  var total = 0.0;
  for (var i = 0; i < 16; i++) {
    let cell = corner + vec2f(f32(i & 3), f32(i >> 2u)) - 1.0;
    let there = shaftReach((cell + 0.5 + turn) * U.uCloudTexel + U.uSceneJitterUv, slant);
    let alike = min(reach, there) / max(reach, there);
    let d = cell - st;
    let w = exp(-0.6 * dot(d, d)) * (0.01 + smoothstep(0.45, 0.85, alike));
    sum += w * min(1.0, reach / there) * textureLoad(tShaft, clamp(vec2i(cell), vec2i(0), last), 0);
    total += w;
  }
  return sum / total;
}

fn cloudRing(uv: vec2f, offset: vec2f) -> vec4f {
  let cross = vec2f(offset.x, -offset.y);
  return 0.25 * (textureSampleLevel(tCloud, sCloud, uv + offset, 0.0)
    + textureSampleLevel(tCloud, sCloud, uv - offset, 0.0)
    + textureSampleLevel(tCloud, sCloud, uv + cross, 0.0)
    + textureSampleLevel(tCloud, sCloud, uv - cross, 0.0));
}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let vUv = in.vUv;
  let cloudUv = vUv - U.uSceneJitterUv;
  let base = textureSampleLevel(tBase, sBase, vUv, 0.0);
  let view = U.uInvProjection * vec4f(uvToNdc(vUv), 1.0, 1.0);
  let directionView = normalize(view.xyz / max(abs(view.w), 1e-6));
  let directionWorld = normalize((U.uCameraWorld * vec4f(directionView, 0.0)).xyz);
  let rd = normalize((U.uWorldToLocal * vec4f(directionWorld, 0.0)).xyz);
  let r0 = length(U.uCameraLocal);
  var deck: f32 = 0.0;
  if (r0 > U.uShellTop) { deck = shellHits(U.uCameraLocal, rd, U.uShellTop).x; }
  else if (r0 < U.uShellBase) { deck = shellHits(U.uCameraLocal, rd, U.uShellBase).y; }
  var coverage: f32 = 1.0;
  var shade: f32 = 1.0;
  var shaftMask: f32 = 1.0;
  let sceneDepth = sampleDepthNearest(tSceneDepth, vUv);
  if (!isSkyDepth(sceneDepth)) {
    let distance = unliftedDistance(U.uCameraLocal, rd,
      decodeLinearDepth(sceneDepth, U.uInvProjection, U.uCameraFar) / max(-directionView.z, 0.0005), U.uGroundR);
    if (r0 < U.uShellBase) {
      coverage = select(smoothstep(deck, deck + 50.0, distance), 0.0, distance <= deck);
    }
    shaftMask = smoothstep(50.0, 600.0, distance);
    if (U.uShadowOn > 0.5) {
      let p = U.uCameraLocal + rd * distance;
      shade = cloudSurfaceLight(p, rd, distance, 0.06);
    }
  }
  var cloud = vec4f(0.0, 0.0, 0.0, 1.0);
  var whole = true;
  if (coverage > 0.0) {
    let kin = cloudOfKind(cloudUv, isSkyDepth(sceneDepth),
      decodeLinearDepth(sceneDepth, U.uInvProjection, U.uCameraFar) / max(-directionView.z, 0.0005));
    cloud = kin.cloud;
    whole = kin.whole;
  }
  // Recover contrast at the scale of a fold after reprojection. Two
  // filtered radii reject single-ray noise. Leave foreground geometry,
  // clear sky, discontinuous depth and the premultiplied edge alone.
  let flight = smoothstep(-1600.0, 0.0, r0 - U.uShellBase)
    * (1.0 - smoothstep(0.35, 0.73, (r0 - U.uShellBase) / (U.uShellTop - U.uShellBase)));
  if (U.uSmoothDeck > 0.0 && flight > 0.0 && whole && coverage > 0.99 && cloud.a < 0.87) {
    let a = U.uHistTexel * mix(1.65, 1.24, U.uFlightGrid);
    let b = U.uHistTexel * mix(8.0, 7.0, U.uFlightGrid);
    let inner = cloudRing(cloudUv, a);
    let outer = cloudRing(cloudUv, b);
    let valid = smoothstep(0.0, 0.12, min(inner.a, outer.a) + 0.12);
    let weight = flight * valid * (1.0 - smoothstep(0.05, 0.38, abs(outer.a - cloud.a)));
    let detail = (inner.rgb - outer.rgb) * mix(0.72, 1.25, U.uFlightGrid);
    let bound = max(mix(0.18, 0.26, U.uFlightGrid) * cloud.rgb, vec3f(0.0001));
    // Suppress isolated rays in both light and transmittance before
    // restoring billow contrast. Keep masked neighbours out of the mix.
    cloud = mix(cloud, inner, 0.71 * U.uFlightGrid * weight * step(0.0, inner.a));
    cloud = vec4f(cloud.rgb + (detail * bound / (bound + abs(detail))) * weight, cloud.a);
  }
  let far = smoothstep(25000.0, 90000.0, deck);
  if (far > 0.0 && whole && coverage > 0.0) {
    let entryP = U.uCameraLocal + rd * deck;
    let grazing = 1.0 - smoothstep(0.08, 0.28, abs(dot(rd, entryP / max(length(entryP), 1.0))));
    if (grazing > 0.0) {
      let o = U.uHistTexel * 1.5;
      let blurred = (cloud * 2.0
        + textureSampleLevel(tCloud, sCloud, cloudUv + o, 0.0)
        + textureSampleLevel(tCloud, sCloud, cloudUv - o, 0.0)
        + textureSampleLevel(tCloud, sCloud, cloudUv + vec2f(o.x, -o.y), 0.0)
        + textureSampleLevel(tCloud, sCloud, cloudUv + vec2f(-o.x, o.y), 0.0)) / 6.0;
      cloud = mix(cloud, blurred, far * grazing * 0.12);
    }
  }
  // (smoke and steam under the clouds are before them)
  if (r0 < U.uShellBase && coverage > 0.0) {
    let haze = hazeAt(in.pos.xy, sceneDepth); if (haze.light.a > 0.0 && haze.ahead < deck) { coverage *= 1.0 - haze.light.a; }
  }
  let color = base.rgb * shade * mix(1.0, cloud.a, coverage) + cloud.rgb * coverage;
  if (shaftMask <= 0.0) { return vec4f(max(color, vec3f(0.0)), base.a); }
  // Shafts use the current march grid, not the reprojected cloud grid.
  let slant = 1.0 / max(-directionView.z, 0.0005);
  let shaftAvg = shaftAhead(cloudUv, shaftReach(vUv, slant), slant);
  // Alpha of the air pass: how much of the air ahead the sun reaches past the hills.
  // Taken from air that lies in a hill's shadow already, a beam's loss turns it violet.
  let taken = shaftAvg.rgb * shaftMask;
  // Under a deck nearly all of the air is in shade, and nearly all of its light has to go:
  // what a tighter limit left of it stood round a low sun as a ball of fog.
  let shaftLoss = min(select(taken, taken * base.a, taken > vec3f(0.0)), color * 0.94);
  let through = 1.0 - shaftAvg.a * shaftMask;
  return vec4f(max(color * through - shaftLoss, vec3f(0.0)), base.a);
}
`;

// ---------------------------------------------------------------- 5. Listener probe (1x1)

export const cloudListenerUniformLayout = [
  ...cloudFieldUniformLayout,
  ['uCameraLocal', 'vec3f'],
];

export const cloudListenerTextures = cloudShadowTextures;

export const cloudListenerWGSL = /* wgsl */`
${wgslStructFromLayout('CloudListenerUniforms', cloudListenerUniformLayout)}

@group(0) @binding(0) var<uniform> U: CloudListenerUniforms;
${cloudFieldBindingsWGSL}

${fullscreenVsWGSL}
${cloudFieldWGSL}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let weather = weatherSampleAt(U.uCameraLocal);
  applyCloudWeather(weather);
  let d = cloudDensity(U.uCameraLocal, weather.cov, 2, 1.0, weather.lift);
  return vec4f(d, 0.0, 0.0, 1.0);
}
`;
