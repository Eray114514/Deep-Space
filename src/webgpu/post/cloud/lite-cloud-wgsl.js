// Line-for-line WGSL translations of all shaders in src/cloud/lite-cloud-pass.js:
//   1. shadowShader    (sun-aligned cloud transmittance map, 1024x1024 with mipmaps)
//   2. marchShader     (low-res 3-MRT shell march: radiance, aux depth-range, shaft loss)
//   3. resolveShader   (2x temporal Catmull-Rom upsampling & variance clamping)
//   4. compositeShader (full-res blend over lit scene + surface cloud shadow)
//   5. listenerProbe   (1x1 audio density probe at camera position)
import { wgslStructFromLayout, fullscreenVsWGSL, depthHelpersWGSL } from '../common/depth-wgsl.js';
import { ringShadowUniformLayout, ringShadowWGSL } from '../common/ring-shadow-wgsl.js';
import { atmosphereTransportUniformLayout, makeAtmosphereTransportWGSL } from '../atmosphere/atmosphere-transport-wgsl.js';
import {
  cloudFieldUniformLayout,
  shadowLookupUniformLayout,
  weatherAtlasWGSL,
  cloudHelpersWGSL,
  cloudFieldWGSL,
  shadowLookupWGSL,
  frontCoverageWGSL,
} from './cloud-field-wgsl.js';
import { CLOUD_DIFFUSE_GAIN, CLOUD_AMBIENT_GAIN, shaderFloat } from '../../../cloud/cloud-light.js';

// ---------------------------------------------------------------- 1. Shadow map

export const cloudShadowUniformLayout = [
  ...cloudFieldUniformLayout,
  ['uSunDirection0', 'vec3f'],
  ['uShadowExtent', 'f32'],
  ['uShadowX', 'vec3f'],
  ['uExtinction', 'f32'],
  ['uShadowY', 'vec3f'],
  ['uShadowCenter', 'vec2f'],
];

export const cloudShadowTextures = {
  1: { uniform: 'uNoise', kind: '3d', sampler: true },
  3: { uniform: 'uCloudTex', kind: '2d' },
  4: { uniform: 'uSurfaceTex', kind: '2d' },
};

export const cloudShadowWGSL = /* wgsl */`
${wgslStructFromLayout('CloudShadowUniforms', cloudShadowUniformLayout)}

@group(0) @binding(0) var<uniform> U: CloudShadowUniforms;
@group(0) @binding(1) var uNoise: texture_3d<f32>;
@group(0) @binding(2) var sNoise: sampler;
@group(0) @binding(3) var uCloudTex: texture_2d<f32>;
@group(0) @binding(4) var uSurfaceTex: texture_2d<f32>;

${fullscreenVsWGSL}
${cloudFieldWGSL}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  // vUv goes (0,0) at row 0 to (1,1) at row H-1, matching shadowLookupWGSL
  // textureSampleLevel(tShadow, ..., uv, lod) directly without Y-flip.
  let vUv = in.vUv;
  let sun = normalize(U.uSunDirection0);
  let texel = U.uShadowExtent / 512.0;
  gFootprint = texel * 2.2;
  gStepFilter = 0.0;
  gSheet = texel;
  gFarSmall = smoothstep(350.0, 1200.0, texel);
  gFarWide = smoothstep(2500.0, 8000.0, texel);
  let xy = U.uShadowCenter + (vUv * 2.0 - 1.0) * U.uShadowExtent;
  let origin = U.uShadowX * xy.x + U.uShadowY * xy.y;
  var transmittance: f32 = 1.0;
  var front: f32 = 1.0;
  var back: f32 = 1.0;
  let top = shellHits(origin, sun, U.uShellTop);
  if (top.y > top.x) {
    let base = shellHits(origin, sun, U.uShellBase);
    let s0 = select(top.x, base.y, base.y > base.x);
    let s1 = top.y;
    if (s1 > s0) {
      let lift0 = liftAt(origin + sun * s0);
      let lift1 = liftAt(origin + sun * mix(s0, s1, 0.5));
      let rBase = U.uShellBase + max(min(lift0, lift1) - 150.0, 0.0);
      let rLiftTop = min(U.uShellTop, U.uShellBase + max(lift0, lift1) + U.uShellDepth);
      let bHit = select(base, shellHits(origin, sun, rBase), rBase > U.uShellBase);
      let lHit = select(top, shellHits(origin, sun, rLiftTop), rLiftTop < U.uShellTop);
      var m0 = select(lHit.x, bHit.y, bHit.y > bHit.x);
      var m1 = select(s0, lHit.y, lHit.y > lHit.x);
      if (m1 > m0) {
        let m0Init = m0;
        let mSpanInit = max(m1 - m0, 1.0);
        let w0 = weatherAt(origin + sun * mix(m0, m1, 0.2));
        let w1 = weatherAt(origin + sun * mix(m0, m1, 0.8));
        if (max(w0.x, w1.x) > 0.03) {
          let c0 = cloudCeiling(origin + sun * mix(m0, m1, 0.15), mix(w0.y, w1.y, 0.0));
          let c1 = cloudCeiling(origin + sun * mix(m0, m1, 0.50), mix(w0.y, w1.y, 0.5));
          let c2 = cloudCeiling(origin + sun * mix(m0, m1, 0.85), mix(w0.y, w1.y, 1.0));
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
            let steps = clamp(i32(16.0 + mSpan / 1400.0), 16, 28);
            let ds = mSpan / f32(steps);
            var tau: f32 = 0.0;
            var hit = false;
            var previous: f32 = 0.0;
            var prevDepth = (s1 - m1) / fullSpan;
            gFootprint = texel * 2.2;
            gStepFilter = ds * 0.45;
            for (var i: i32 = 0; i < 28; i++) {
              if (i >= steps) { break; }
              let s = m1 - (f32(i) + 0.5) * ds;
              let uw = sat(((s - m0Init) / mSpanInit - 0.2) / 0.6);
              let currDepth = (s1 - s) / fullSpan;
              gStrat = mix(w0.z, w1.z, uw);
              let density = cloudDensity(origin + sun * s, mix(w0.x, w1.x, uw), 1, 0.0, mix(w0.y, w1.y, uw));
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
              tau += density * ds;
            }
            transmittance = exp(-tau * U.uExtinction);
          }
        }
      }
    }
  }
  return vec4f(transmittance, front, back, 1.0);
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
  ['uAltocumulus', 'f32'],
  ['uPixelAngle', 'f32'],
  ['uSheetAngle', 'f32'],
  ['uCloudCast', 'f32'],
  ['uCloudTint', 'vec3f'],
  ['uSubpixel', 'vec2f'],
  ['uMarchTexel', 'vec2f'],
  ['uSceneJitterUv', 'vec2f'],
];

export const cloudMarchTextures = {
  1: { uniform: 'tSceneDepth', kind: 'depth' },
  2: { uniform: 'tOpticalDepth', kind: '2d', sampler: true },
  4: { uniform: 'tMultipleScattering', kind: '2d', sampler: true },
  6: { uniform: 'uNoise', kind: '3d', sampler: true },
  8: { uniform: 'uCloudTex', kind: '2d' },
  9: { uniform: 'uSurfaceTex', kind: '2d' },
  10: { uniform: 'tShadow', kind: '2d', sampler: true },
};

export function makeCloudMarchWGSL({ steps = 96 } = {}) {
  const maxLoop = Math.max(steps, 96) * 2;
  const is56 = steps === 56;
  return /* wgsl */`
${wgslStructFromLayout('CloudMarchUniforms', cloudMarchUniformLayout)}

const MAX_EDGE_STEPS: i32 = 12;

@group(0) @binding(0) var<uniform> U: CloudMarchUniforms;
@group(0) @binding(1) var tSceneDepth: texture_depth_2d;
@group(0) @binding(2) var tOpticalDepth: texture_2d<f32>;
@group(0) @binding(3) var sOpticalDepth: sampler;
@group(0) @binding(4) var tMultipleScattering: texture_2d<f32>;
@group(0) @binding(5) var sMultipleScattering: sampler;
@group(0) @binding(6) var uNoise: texture_3d<f32>;
@group(0) @binding(7) var sNoise: sampler;
@group(0) @binding(8) var uCloudTex: texture_2d<f32>;
@group(0) @binding(9) var uSurfaceTex: texture_2d<f32>;
@group(0) @binding(10) var tShadow: texture_2d<f32>;
@group(0) @binding(11) var sShadow: sampler;

${fullscreenVsWGSL}
${depthHelpersWGSL}
${makeAtmosphereTransportWGSL({ viewSteps: 8 })}
${ringShadowWGSL}
${cloudFieldWGSL}
${shadowLookupWGSL}

struct MarchOut {
  @location(0) color: vec4f,
  @location(1) gAux: vec4f,
  @location(2) gShaft: vec4f,
}

fn hgPhase(mu: f32, g: f32) -> f32 {
  let g2 = g * g;
  return (1.0 - g2) / (4.0 * PI * pow(1.0 + g2 - 2.0 * g * mu, 1.5));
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

fn diffuseThrough(tau: f32) -> f32 {
  return (1.0 - exp(-tau)) / (1.0 + 0.1125 * tau);
}

fn skyLight(altitude: f32, sunMu: f32) -> vec3f {
  let betaMax = max(max(U.uBetaRayleigh.r, U.uBetaRayleigh.g), max(U.uBetaRayleigh.b, 1e-9));
  let rayleighChroma = clamp(U.uBetaRayleigh / betaMax, vec3f(0.08), vec3f(1.0));
  let coolSky = mix(vec3f(0.55, 0.72, 1.0), rayleighChroma * vec3f(0.75, 0.92, 1.25), 0.75);
  let daySky = smoothstep(-0.08, 0.28, sunMu) * clamp(U.uDensityScale, 0.0, 1.2);
  let dusk = smoothstep(-0.14, 0.02, sunMu) * (1.0 - smoothstep(0.04, 0.28, sunMu));
  return multipleRadiance(altitude, sunMu)
    + mix(coolSky * 0.095, vec3f(0.22, 0.10, 0.075), dusk * 0.62) * daySky;
}

@fragment fn fs(in: VsOut) -> MarchOut {
  var out = MarchOut(
    vec4f(0.0, 0.0, 0.0, 1.0),
    vec4f(6e4, 6e4, 0.0, 1.0),
    vec4f(0.0)
  );
  let vUv = in.vUv;
  // Flip uSubpixel.y for top-left WebGPU UV so screen-space quadrant offsets
  // and ray directions match WebGL (and pair identically with resolve).
  let sub = vec2f(U.uSubpixel.x, -U.uSubpixel.y);
  let rayUv = vUv + sub * U.uMarchTexel;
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

  // Match WebGL gl_FragCoord.xy (bottom-left origin) for stratified IGN jitter.
  let marchDims = vec2f(1.0) / U.uMarchTexel;
  let fragCoord = vec2f(in.pos.x, marchDims.y - in.pos.y);
  let jitter = fract(52.9829189 * fract(dot(fragCoord, vec2f(0.06711056, 0.00583715))) + U.uFrame * 0.40450850);
  let outer = shellHits(ro, rd, U.uShellTop);
  let inner = shellHits(ro, rd, U.uShellBase);
  let eclipsing = U.uLocalOccluderCount > 0 || U.uEclipseEnabled >= 0.5;

  // ---- Light shafts
  let baseHere = U.uShellBase + weatherAt(ro).y;
  if (U.uShadowOn > 0.5 && r0 < baseHere) {
    var tMax = min(inner.y, 90000.0);
    let sceneDepth = sampleDepthNearest(tSceneDepth, rayUv + U.uSceneJitterUv);
    if (!isSkyDepth(sceneDepth)) {
      tMax = min(tMax, decodeLinearDepth(sceneDepth, U.uInvProjection, U.uCameraFar) / max(-directionView.z, 0.0005));
    } else if (ground) {
      tMax = min(tMax, groundHit.x);
    }
    var loss = vec3f(0.0);
    var through = vec3f(1.0);
    var previous: f32 = 0.0;
    let phaseR = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
    let phaseM = hgPhase(mu, clamp(U.uMieAsymmetry, -0.95, 0.95));
    let sj = fract(jitter + 0.37);
    for (var i: i32 = 0; i < 16; i++) {
      let x = (f32(i) + sj) / 16.0;
      let t = tMax * x * x;
      let dt = t - previous;
      previous = t;
      let p = ro + rd * t;
      let altitude = max(length(p) - U.uGroundR, 0.0);
      let rayleigh = exp(-altitude / U.uRayleighScaleHeight) * U.uDensityScale;
      let mie = exp(-altitude / U.uMieScaleHeight) * U.uDensityScale;
      let ext = U.uBetaRayleigh * rayleigh + U.uBetaMieExtinction * mie
        + U.uBetaOzone * ozoneDensity(altitude) * U.uDensityScale;
      let source = (U.uBetaRayleigh * rayleigh * phaseR + U.uBetaMieScatter * mie * phaseM) * sunAt(p, sunDirection) * irradiance;
      loss += through * source * (1.0 - cloudShadowAt(p)) * mediumIntegral(ext, dt);
      through *= exp(-ext * dt);
    }
    if (eclipsing) { loss *= eclipseVisibility(ro, sunDirection); }
    out.gShaft = vec4f(loss * U.uShaftStrength * glslSmoothstep(baseHere, baseHere - 700.0, r0), 1.0);
  }

  // ---- High cirrus & altocumulus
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
  if (cirrusT > 0.0) {
    let p = ro + rd * cirrusT;
    let q = U.uCloudMat * p;
    let slant = abs(dot(rd, p / length(p)));
    let cirrusFootprint = cirrusT * U.uPixelAngle / max(slant, 0.14);
    let patches = smoothstep(0.50, 0.82, textureSampleLevel(uNoise, sNoise, q.zxy / 230000.0 + 0.2, 0.0).b);
    if (patches > 0.0) {
      let cUp = q / length(q);
      let zonal = vec3f(-cUp.z, 0.0, cUp.x);
      let warpLod = log2(max(cirrusFootprint * 24.0 / 92000.0, 1.0));
      let warp = textureSampleLevel(uNoise, sNoise, q / 92000.0, warpLod).b;
      let fibreLod = log2(max(cirrusFootprint * 26.0 / 34000.0, 1.0));
      let baseF = q / 34000.0 + vec3f(warp * 0.22, -warp * 0.12, warp * 0.18);
      let f0 = textureSampleLevel(uNoise, sNoise, baseF, fibreLod).g;
      let f1 = textureSampleLevel(uNoise, sNoise, baseF + zonal * 0.26, fibreLod).g;
      let f2 = textureSampleLevel(uNoise, sNoise, (baseF + zonal * 0.13) * 2.15 + 0.4, fibreLod + 0.9).r;
      var fibre = (f0 + f1) * 0.31 + f2 * 0.38;
      fibre = mix(fibre, 0.42, smoothstep(65000.0, 220000.0, cirrusT));
      let cellular = smoothstep(0.46, 0.68, textureSampleLevel(uNoise, sNoise, q.yzx / 160000.0 + 0.47, 0.0).b) * U.uAltocumulus;
      let cellLod = log2(max(cirrusFootprint * 26.0 / 11500.0, 1.0));
      let cq = q / 11500.0 + zonal * ((warp - 0.5) * 0.38) + (warp - 0.5) * 0.22;
      let cell = textureSampleLevel(uNoise, sNoise, cq, cellLod).r * 0.78
        + textureSampleLevel(uNoise, sNoise, cq * 1.65 + 0.31, cellLod + 0.9).g * 0.22;
      var puff = smoothstep(0.50, 0.78, cell);
      let cellFade = max(smoothstep(95000.0, 260000.0, cirrusT), 1.0 - smoothstep(0.10, 0.34, slant));
      puff = mix(puff, 0.22, cellFade);
      let horizonFade = smoothstep(0.03, 0.22, slant);
      let a = mix(smoothstep(0.52, 0.86, fibre) * 0.28, puff * 0.48, cellular) * patches * horizonFade;
      let cellThick = cellular * smoothstep(0.62, 0.95, cell) * (1.0 - cellFade);
      cirrusA = 1.0 - pow(1.0 - sat(a), 1.0 / max(slant, 0.32));
      let sunMuC = dot(p / length(p), sunDirection);
      var day = smoothstep(-0.12, 0.14, sunMuC);
      let ecl = select(1.0, eclipseVisibility(p, sunDirection), eclipsing);
      day *= mix(0.2, 1.0, ecl);
      let nightC = 1.0 - smoothstep(-0.14, 0.08, sunMuC);
      let orbitFadeC = mix(0.14, 1.0, 1.0 - smoothstep(45000.0, 190000.0, cirrusT));
      let moonDirC = normalize(U.uMoonDirection);
      let muMoonC = dot(rd, moonDirC);
      let moonCirrus = U.uMoonColor * (U.uMoonEnergy * 0.55 + U.uNightSkyEnergy * 0.18)
        * (mix(hgPhase(muMoonC, 0.65), 0.12, 0.58) * 1.85 + 0.16) * nightC * orbitFadeC;
      let ecl1 = select(1.0, eclipseVisibility(p, sunDirection1), eclipsing);
      cirrusL = (irradiance * sunAt(p, sunDirection) * ecl * mix(hgPhase(mu, 0.72), 0.0796, 0.52) * U.uScatterGain * 0.92
        + irradiance1 * sunAt(p, sunDirection1) * ecl1 * mix(hgPhase(mu1, 0.72), 0.0796, 0.52) * U.uScatterGain * 0.92
        + irradiance * vec3f(0.042, 0.060, 0.095) * day
        + moonCirrus) * U.uCloudTint;
      if (!cirrusFront) { cirrusL *= 1.0 - 0.42 * cellThick * (1.0 - smoothstep(0.7, 0.97, mu)); }
    }
  }

  // ---- Cumulus shell
  var T: f32 = 1.0;
  var weight: f32 = 0.0;
  var weighted: f32 = 0.0;
  var tFront: f32 = -1.0;
  var tBack: f32 = 0.0;
  var L = vec3f(0.0);
  var t0: f32 = -1.0;
  var t1: f32 = -1.0;
  if (r0 > U.uShellTop) {
    if (outer.y > 0.0) { t0 = max(outer.x, 0.0); t1 = select(outer.y, inner.x, inner.x > 0.0); }
  } else if (r0 > U.uShellBase) {
    t0 = 0.0; t1 = select(outer.y, inner.x, inner.x > 0.0);
  } else if (!ground) {
    t0 = inner.y; t1 = outer.y;
  }
  if (t1 > t0) {
    t1 = min(t1, t0 + 900000.0);
    let span = t1 - t0;
    var weatherA = vec3f(0.0);
    var weatherB = vec3f(0.0);
    var weatherCell: i32 = -2;
    let weatherStep = 3500.0;
    let sunNear = sunAt(ro + rd * t0, sunDirection);
    let sunMid = sunAt(ro + rd * (t0 + span * 0.4), sunDirection);
    let sunFar = sunAt(ro + rd * t1, sunDirection);
    let reach = clamp(span / 55000.0, 1.0, 2.0);
    var baseSteps: f32 = f32(${steps});
    ${is56 ? 'baseSteps += 40.0 * smoothstep(10000.0, 40000.0, span);' : ''}
    let steps = i32(baseSteps * reach);
    let dmin = max(min(min(44.0 + 0.0025 * t0, span / 80.0), 300.0), 20.0);
    let growth = max(0.048, 8.6 / f32(steps));
    let dtCap = max(dmin, (1.42 + 0.34 * reach) * span / f32(steps));
    var t = t0;
    var prevTs = t0;
    tBack = t0;
    let entry = ro + rd * t0;
    let edgeOn = (1.0 - smoothstep(0.1, 0.42, abs(dot(rd, entry / length(entry))))) * smoothstep(45000.0, 170000.0, t0);
    var wasEmpty = true;
    var subRemaining: i32 = 0;
    var subDt: f32 = 0.0;
    var prevD: f32 = 0.0;
    var stepsTaken: i32 = 0;
    var edgeStepsLeft = MAX_EDGE_STEPS;
    var parentStep: f32 = 0.0;
    for (var i: i32 = 0; i < ${maxLoop} + MAX_EDGE_STEPS; i++) {
      let refiningEdge = subRemaining > 0 && parentStep > 0.0;
      if (t >= t1 || (stepsTaken >= steps && !refiningEdge)) { break; }
      if (!refiningEdge) { stepsTaken++; }
      var dt: f32;
      if (subRemaining > 0) {
        dt = min(subDt, t1 - t);
      } else {
        dt = clamp(growth * (t - t0), dmin, dtCap);
        let inCloudSkin = smoothstep(0.012, 0.10, prevD) * glslSmoothstep(105000.0, 18000.0, t) * smoothstep(0.08, 0.45, T);
        dt *= mix(1.0, 0.34, inCloudSkin);
        dt = min(dt, t1 - t);
      }
      let ts = t + dt * jitter;
      let p = ro + rd * ts;
      // Reuse the same weather and terrain-lift samples at every jitter phase,
      // including when the front-edge refinement backs up along the ray.
      let cell = i32(floor((ts - t0) / weatherStep));
      let segment = t0 + f32(cell) * weatherStep;
      if (cell != weatherCell) {
        if (cell == weatherCell + 1) { weatherA = weatherB; }
        else { weatherA = weatherAt(ro + rd * segment); }
        weatherB = weatherAt(ro + rd * (segment + weatherStep));
        weatherCell = cell;
      }
      let weather = mix(weatherA, weatherB, sat((ts - segment) / weatherStep));
      let rp = length(p);
      let cov = weather.x;
      gStrat = weather.z;
      let near = sat(1.0 - ts / 85000.0);
      gFootprint = ts * U.uPixelAngle;
      gSheet = ts * U.uSheetAngle;
      let filterStep = select(dt, parentStep, refiningEdge);
      gStepFilter = filterStep * 0.44;
      gFarSmall = max(smoothstep(450.0, 1400.0, filterStep), smoothstep(650.0, 1800.0, gFootprint));
      gFarWide = max(smoothstep(2400.0, 6000.0, filterStep), smoothstep(1400.0, 3200.0, gFootprint));
      gFarSmall = max(gFarSmall, edgeOn);
      gFarWide = max(gFarWide, edgeOn * 0.7);
      let sampleLod: i32 = select(1, 2, near > 0.0);
      var d: f32 = 0.0;
      // Leave empty cells on the regular step grid. Jumping from a single
      // empty sample can miss a rising cloud top and align the misses in bands.
      if (cov >= 0.025 && rp <= U.uShellBase + weather.y + U.uShellDepth) {
        d = cloudDensity(p, cov, sampleLod, near, weather.y);
      }
      let crown = gCrown;
      // Reintegrate long steps that hit visible cloud, starting just before the
      // hit when entering an edge. Keep the parent filter so the extra samples
      // resolve the same density field. They don't spend the horizon budget.
      let edgeStep = max(270.0, gFootprint * 1.1);
      if (subRemaining == 0 && edgeStepsLeft >= 2 && dt > edgeStep * 1.7 && T > 0.08 && d > 0.003) {
        let start = select(t, max(t - dt * 0.35, prevTs), wasEmpty);
        let spanToRefine = t + dt - start;
        let subN = clamp(i32(ceil(spanToRefine / edgeStep)), 2, min(edgeStepsLeft, 7));
        t = start;
        parentStep = dt;
        wasEmpty = false;
        subRemaining = subN;
        subDt = spanToRefine / f32(subN);
        edgeStepsLeft -= subN;
        continue;
      }
      if (d > 0.002 && wasEmpty && subRemaining == 0 && T > 0.15 && stepsTaken <= steps - 12) {
        let subSpan = min(ts - prevTs, dt * 1.15);
        if (subSpan > 35.0) {
          let subN: i32 = select(select(2, 3, subSpan > 160.0), 4, subSpan > 480.0);
          t = ts - subSpan;
          parentStep = 0.0;
          wasEmpty = false;
          subRemaining = subN;
          subDt = subSpan / f32(subN);
          continue;
        }
      }
      if (d > 0.002) {
        if (tFront < 0.0) { tFront = ts; }
        let h = sat((rp - U.uShellBase - weather.y) / U.uShellDepth);
        var tau: f32 = 0.0;
        var ls: f32 = 180.0;
        var pl = p;
        for (var j: i32 = 0; j < 5; j++) {
          pl += sunDirection * select(ls, ls * 0.65, j == 0);
          let lLod = select(0, sampleLod, j == 0 && U.uLightLod > 0.5);
          tau += cloudDensity(pl, cov, lLod, near, weather.y) * ls;
          ls *= 2.05;
        }
        tau *= U.uExtinction;
        // Cast map texels stretch along a horizon sun (see the GLSL march).
        if (U.uShadowOn > 0.5) {
          tau = max(tau, cloudCastTau(p, sunDirection) * U.uCloudCast
            * smoothstep(0.0, 0.08, dot(p / rp, sunDirection)));
        }
        var scatter: f32 = 0.0;
        var scatter1: f32 = 0.0;
        var a: f32 = 1.0;
        for (var k: i32 = 0; k < 4; k++) {
          let e = a * exp(-tau * a);
          scatter += e * mix(hgPhase(mu, 0.82 * a), hgPhase(mu, -0.25 * a), 0.28);
          scatter1 += e * mix(hgPhase(mu1, 0.82 * a), hgPhase(mu1, -0.25 * a), 0.28);
          a *= 0.48;
        }
        let skin = 0.0796 * 0.55 * exp(-tau * 0.9);
        let diffuse = 0.0796 * CLOUD_DIFFUSE_GAIN * diffuseThrough(tau);
        scatter += skin + diffuse;
        scatter1 += skin + diffuse;
        let powderK = (0.35 * sat(0.5 - 0.5 * mu) + 0.15) * (1.0 - smoothstep(14000.0, 65000.0, ts));
        let powder = mix(1.0, 1.0 - exp(-tau * 2.0 - d * 3.0), powderK)
          * mix(0.78, 1.0, exp(-tau * 0.3));
        let ecl = select(1.0, eclipseVisibility(p, sunDirection), eclipsing);
        let uSpan = sat((ts - t0) / max(span, 1.0));
        let sunTrans = select(
          mix(sunMid, sunFar, (uSpan - 0.4) / 0.6),
          mix(sunNear, sunMid, uSpan / 0.4),
          uSpan < 0.4
        );
        var sun = irradiance * sunTrans * (scatter * powder * ecl);
        if (U.uSunEnergy1 > 0.001) {
          let ecl1 = select(1.0, eclipseVisibility(p, sunDirection1), eclipsing);
          sun += irradiance1 * sunAt(p, sunDirection1) * (scatter1 * powder * ecl1);
        }
        let sunMuP = dot(p / rp, sunDirection);
        let nightW = 1.0 - smoothstep(-0.14, 0.08, sunMuP);
        let relH = sat(h / max(crown, 0.22));
        let groundPoint = p / rp * (U.uGroundR + 50.0);
        let groundLight = U.uGroundAlbedo * (sunAt(groundPoint, sunDirection)
          * (max(sunMuP, 0.0) * (1.0 - 0.75 * cov)) + skyLight(0.0, sunMuP));
        let skyW = mix(0.3, 1.0, smoothstep(0.0, 0.78, h));
        let groundW = 1.0 - smoothstep(0.0, 0.6, h);
        var ambient = irradiance * (skyLight(max(rp - U.uGroundR, 0.0), sunMuP) * skyW + groundLight * groundW)
          * (CLOUD_AMBIENT_GAIN * mix(0.22, 1.0, ecl)) * (0.56 + 0.44 * exp(-d * 2.2)) * mix(0.76, 1.0, relH);
        if (nightW > 0.001 && (U.uMoonEnergy > 0.0001 || U.uNightSkyEnergy > 0.0001)) {
          let nearNightVis = mix(0.08, 1.0, 1.0 - smoothstep(42000.0, 185000.0, ts));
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
        var open = mix(0.74, 1.0, smoothstep(0.25, 0.8, crown));
        open = mix(open, 1.0, 0.5 * smoothstep(100000.0, 400000.0, ts));
        let source = (sun * U.uScatterGain * mix(0.7, 1.0, smoothstep(0.0, 0.55, relH)) + ambient) * open * U.uCloudTint;
        let Ti = exp(-d * U.uExtinction * dt);
        let w = T * (1.0 - Ti);
        L += w * source;
        weighted += w * ts;
        weight += w;
        T *= Ti;
        tBack = ts;
        wasEmpty = false;
        prevD = d;
        if (T < 0.008) { T = 0.0; break; }
      } else {
        prevTs = ts;
        if (subRemaining == 0) { wasEmpty = true; }
        prevD = 0.0;
      }
      if (subRemaining > 0) { subRemaining--; }
      t += dt;
    }
  }
  if (weight < 1e-4 && cirrusA < 0.004) { return out; }

  // Merge the cirrus sheet in ray order.
  var cirrusWeight: f32 = 0.0;
  if (cirrusA >= 0.004) {
    cirrusWeight = cirrusA * select(T, 1.0, cirrusFront);
    if (cirrusFront) { L = cirrusL * cirrusA + L * (1.0 - cirrusA); }
    else { L += T * cirrusL * cirrusA; }
    T *= 1.0 - cirrusA;
    tFront = select(min(tFront, cirrusT), cirrusT, tFront < 0.0);
    tBack = max(tBack, cirrusT);
  }

  var airRadiance: vec3f;
  var airTransmittance: vec3f;
  let representative = (weighted + cirrusWeight * cirrusT) / max(weight + cirrusWeight, 1e-5);
  airIntegrate(ro, rd, 0.0, representative, &airRadiance, &airTransmittance);
  out.color = vec4f(airRadiance * (1.0 - T) + airTransmittance * L, T);
  out.gAux = vec4f(tFront, max(tBack, tFront + 1.0), representative, 1000.0) * 0.001;
  return out;
}
`;
}

// ---------------------------------------------------------------- 3. Temporal Resolve

export const cloudResolveUniformLayout = [
  ['uInvProjection', 'mat4x4f'],
  ['uCameraWorld', 'mat4x4f'],
  ['uWorldToLocal', 'mat4x4f'],
  ['uPrevProjection', 'mat4x4f'],
  ['uPrevLocalToView', 'mat3x3f'],
  ['uDeckDelta', 'mat3x3f'],
  ['uCameraDelta', 'vec3f'],
  ['uHistoryWeight', 'f32'],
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
  // Exact bottom-left UV interpolated natively from (0,0)-(2,0)-(0,2), matching
  // Three.js FullScreenQuad without 1.0 - vUv.y cancellation error on half-pixel boundaries.
  out.vUvGl = p;
  return out;
}
${depthHelpersWGSL}
${frontCoverageWGSL}

var<private> surfaceDistance: f32 = -1.0;
var<private> cloudAbove: f32 = 0.0;
var<private> occluded: f32 = 0.0;
var<private> maxCell: vec2i = vec2i(0, 0);

fn sampleHistoryCatmullRom(uv: vec2f) -> vec4f {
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
  let tapMax = max(max(max(t0, t1), max(t2, t3)), t4);
  result = clamp(result, tapMin, tapMax);
  return vec4f(max(result.rgb, vec3f(0.0)), clamp(result.a, 0.0, 1.0));
}

fn texelCoord(cellIn: vec2i) -> vec2i {
  let cell = clamp(cellIn, vec2i(0), maxCell);
  return vec2i(cell.x, maxCell.y - cell.y);
}

fn maskedTexel(cellIn: vec2i) -> vec4f {
  let tc = texelCoord(cellIn);
  let cloud = textureLoad(tCurrent, tc, 0);
  if (surfaceDistance < 0.0) { return cloud; }
  let aux = textureLoad(tCurrentAux, tc, 0).xyz;
  let inFront = select(cloudAbove, frontCoverage(aux * 1000.0, surfaceDistance), aux.z > 0.0);
  if (aux.z > 0.0 && inFront < 0.98) { occluded = 1.0; }
  return vec4f(cloud.rgb * inFront, 1.0 - (1.0 - cloud.a) * inFront);
}

@fragment fn fs(in: ResolveVsOut) -> @location(0) vec4f {
  let vUv = in.vUv;
  occluded = 0.0;
  let size = vec2f(1.0) / U.uCloudTexel;
  maxCell = vec2i(size) - vec2i(1);
  // Compute march-grid addressing in bottom-left UV space (matching WebGL's
  // exact floor(st + 0.5) half-integer tie-breaking direction), then flip row
  // index inside texelCoord() when loading from top-left WebGPU textures.
  let st = in.vUvGl * size - 0.5 - U.uSubpixel;
  let cellF = clamp(floor(st + 0.5), vec2f(0.0), size - 1.0);
  let cell = vec2i(cellF);
  let off = st - cellF;
  let view = U.uInvProjection * vec4f(uvToNdc(vUv), 1.0, 1.0);
  let directionView = normalize(view.xyz / max(abs(view.w), 1e-6));
  let directionWorld = normalize((U.uCameraWorld * vec4f(directionView, 0.0)).xyz);
  let rd = normalize((U.uWorldToLocal * vec4f(directionWorld, 0.0)).xyz);
  let r0 = length(U.uCameraLocal);
  let sceneDepth = sampleDepthNearest(tSceneDepth, vUv + U.uSceneJitterUv);
  if (!isSkyDepth(sceneDepth)) {
    surfaceDistance = decodeLinearDepth(sceneDepth, U.uInvProjection, U.uCameraFar) / max(-directionView.z, 0.0005);
  } else {
    surfaceDistance = -1.0;
  }
  if (surfaceDistance >= 0.0 && r0 < U.uShellBase) {
    let b = dot(U.uCameraLocal, rd);
    let ld = length(U.uCameraLocal - b * rd);
    let h = (U.uShellBase - ld) * (U.uShellBase + ld);
    let deckExit = select(0.0, -b + sqrt(h), h >= 0.0);
    if (surfaceDistance <= deckExit) { surfaceDistance = -1.0; }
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
  var history = sampleHistoryCatmullRom(uv);
  let motion = length((uv - vUv) * size);
  var m1 = vec4f(0.0);
  var m2 = vec4f(0.0);
  var lo = nearest;
  var hi = nearest;
  for (var y: i32 = -1; y <= 1; y++) {
    for (var x: i32 = -1; x <= 1; x++) {
      let n = maskedTexel(cell + vec2i(x, y));
      lo = min(lo, n);
      hi = max(hi, n);
      m1 += n;
      m2 += n * n;
    }
  }
  m1 /= 9.0;
  let sigma = sqrt(max(m2 / 9.0 - m1 * m1, vec4f(0.0)));
  // With no current cloud in this footprint, reprojection has no surface to
  // track. Reject detached history before it can drift through clear sky.
  if (max(hi.r, max(hi.g, hi.b)) < 1e-4 && lo.a > 0.999) {
    return spatial;
  }
  let clampDrive = max(smoothstep(0.25, 1.5, motion), occluded);
  let gamma = mix(1.85, 1.15, clampDrive);
  let pad = ((hi - lo) * 0.22 + vec4f(vec3f(0.018), 0.01)) * (1.0 - occluded * 0.85);
  let varLo = max(lo - pad, m1 - sigma * gamma);
  let varHi = min(hi + pad, m1 + sigma * gamma);
  let boxLo = mix(lo - pad, varLo, clampDrive);
  let boxHi = mix(hi + pad, varHi, clampDrive);
  let clampAmount = max(max(smoothstep(0.12, 0.75, motion), U.uSettling * 0.65), max(U.uDeckMoving * 0.18, occluded));
  history = mix(history, clamp(history, boxLo, boxHi), clampAmount);
  let exact = 1.0 - smoothstep(0.18, 0.44, max(abs(off.x), abs(off.y)));
  let moving = smoothstep(1.1, 3.6, motion);
  let targetColor = mix(spatial, nearest, exact);
  return mix(history, targetColor, max(max(exact * U.uCurrentWeight, moving * 0.28), occluded * 0.5));
}
`;

// ---------------------------------------------------------------- 4. Composite

export const cloudCompositeUniformLayout = [
  ['uInvProjection', 'mat4x4f'],
  ['uCameraWorld', 'mat4x4f'],
  ['uWorldToLocal', 'mat4x4f'],
  ['uCameraLocal', 'vec3f'],
  ['uCameraFar', 'f32'],
  ['uSunDirection0', 'vec3f'],
  ['uShadowFloor', 'f32'],
  ['uFullPixelAngle', 'f32'],
  ['uShellBase', 'f32'],
  ['uShellTop', 'f32'],
  ['uSurfaceRange', 'f32'],
  ['uLiftBase', 'f32'],
  ['uLiftOn', 'f32'],
  ['uLiftMax', 'f32'],
  ['uHistTexel', 'vec2f'],
  ['uSceneJitterUv', 'vec2f'],
  ...shadowLookupUniformLayout,
];

export const cloudCompositeTextures = {
  1: { uniform: 'tBase', kind: '2d', sampler: true },
  3: { uniform: 'tSceneDepth', kind: 'depth' },
  4: { uniform: 'tCloud', kind: '2d', sampler: true },
  6: { uniform: 'tShaft', kind: '2d', sampler: true },
  8: { uniform: 'tShadow', kind: '2d', sampler: true },
  10: { uniform: 'uSurfaceTex', kind: '2d' },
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
@group(0) @binding(7) var sShaft: sampler;
@group(0) @binding(8) var tShadow: texture_2d<f32>;
@group(0) @binding(9) var sShadow: sampler;
@group(0) @binding(10) var uSurfaceTex: texture_2d<f32>;

${fullscreenVsWGSL}
${depthHelpersWGSL}
${weatherAtlasWGSL}
${cloudHelpersWGSL}
${shadowLookupWGSL}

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
    let distance = decodeLinearDepth(sceneDepth, U.uInvProjection, U.uCameraFar) / max(-directionView.z, 0.0005);
    if (r0 < U.uShellBase) {
      coverage = select(smoothstep(deck, deck + 50.0, distance), 0.0, distance <= deck);
    }
    shaftMask = smoothstep(50.0, 600.0, distance);
    if (U.uShadowOn > 0.5) {
      let p = U.uCameraLocal + rd * distance;
      let r = length(p);
      let up = p / r;
      let localBase = U.uShellBase + select(U.uLiftMax, liftAt(p), r < U.uShellBase + U.uLiftMax + 2600.0);
      let under = 1.0 - smoothstep(localBase, localBase + 2600.0, r);
      if (under > 0.0) {
        let day = smoothstep(0.0, 0.14, dot(up, normalize(U.uSunDirection0)));
        shade = mix(1.0, mix(U.uShadowFloor, 1.0, cloudSurfaceShadowAt(p, up, rd, distance, U.uFullPixelAngle)), day * under);
      }
    }
  }
  var cloud = vec4f(0.0, 0.0, 0.0, 1.0);
  if (coverage > 0.0) {
    cloud = textureSampleLevel(tCloud, sCloud, cloudUv, 0.0);
  }
  let far = smoothstep(25000.0, 90000.0, deck);
  if (far > 0.0 && coverage > 0.0) {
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
  let color = base.rgb * shade * mix(1.0, cloud.a, coverage) + cloud.rgb * coverage;
  let shaftLoss = min(textureSampleLevel(tShaft, sShaft, cloudUv, 0.0).rgb * shaftMask, base.rgb * 0.82);
  return vec4f(max(color - shaftLoss, vec3f(0.0)), base.a);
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
@group(0) @binding(1) var uNoise: texture_3d<f32>;
@group(0) @binding(2) var sNoise: sampler;
@group(0) @binding(3) var uCloudTex: texture_2d<f32>;
@group(0) @binding(4) var uSurfaceTex: texture_2d<f32>;

${fullscreenVsWGSL}
${cloudFieldWGSL}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let weather = weatherAt(U.uCameraLocal);
  gStrat = weather.z;
  let d = cloudDensity(U.uCameraLocal, weather.x, 2, 1.0, weather.y);
  return vec4f(d, 0.0, 0.0, 1.0);
}
`;
