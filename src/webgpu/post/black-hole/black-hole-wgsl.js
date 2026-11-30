// Line-for-line WGSL translation of src/black-hole-webgl.js (BLACK_HOLE_RELATIVISTIC_GLSL)
// and src/black-hole-pass.js (BlackHolePassShader).
// Preserves all function names, constants, evaluation order, and comments.
import { wgslStructFromLayout, fullscreenVsWGSL, depthHelpersWGSL } from '../common/depth-wgsl.js';

export const blackHoleUniformLayout = [
  ['uInvProjection', 'mat4x4f'],
  ['uProjection', 'mat4x4f'],
  ['uCameraWorld', 'mat4x4f'],
  ['uWorldToViewRot', 'mat3x3f'],
  ['uBhCenter', 'vec3f'],
  ['uHasDepth', 'f32'],
  ['uDiscRight', 'vec3f'],
  ['uCameraFar', 'f32'],
  ['uDiscNormal', 'vec3f'],
  ['uTime', 'f32'],
  ['uDiscForward', 'vec3f'],
  ['uRs', 'f32'],
  ['uOuter', 'f32'],
  ['uSpin', 'f32'],
  ['uTempK', 'f32'],
  ['uIntensity', 'f32'],
  ['uFovRad', 'f32'],
  ['uViewportHeight', 'f32'],
];

export const blackHoleTextures = {
  1: { uniform: 'tBase', kind: '2d', sampler: true },
  3: { uniform: 'tSceneDepth', kind: 'depth' },
};

export const blackHoleRelativisticWGSL = /* wgsl */`
fn bhHash12(p: vec2f) -> f32 {
  var p3 = fract(vec3f(p.x, p.y, p.x) * 0.1031);
  p3 += vec3f(dot(p3, p3.yzx + 33.33));
  return fract((p3.x + p3.y) * p3.z);
}

fn bhHash13(pIn: vec3f) -> f32 {
  var p3 = fract(pIn * 0.1031);
  p3 += vec3f(dot(p3, p3.zyx + 31.32));
  return fract((p3.x + p3.y) * p3.z);
}

fn bhNoise2(p: vec2f) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  let a = bhHash12(i);
  let b = bhHash12(i + vec2f(1.0, 0.0));
  let c = bhHash12(i + vec2f(0.0, 1.0));
  let d = bhHash12(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// Cinema-calibrated Planckian blackbody curve in linear HDR RGB (AgX / ACES).
fn bhBlackbodyLinear(tempK: f32) -> vec3f {
  let t = clamp(tempK, 1800.0, 18000.0) * 0.001;
  let r = select(
    clamp(1.292936 * pow(max(t - 6.0, 0.1) * 10.0, -0.1332048), 0.0, 1.0),
    1.0,
    t <= 6.6
  );
  let g = select(
    clamp(1.129891 * pow(max(t - 6.0, 0.1) * 10.0, -0.0755148), 0.0, 1.0),
    clamp(0.425 * log(max(t * 10.0, 1.05)) - 0.675, 0.0, 1.0),
    t <= 6.6
  );
  let b = select(
    select(
      clamp(0.565 * log(max(t * 10.0 - 9.2, 1.01)) - 1.18, 0.02, 1.0),
      0.02,
      t <= 1.9
    ),
    1.0,
    t >= 6.6
  );
  let srgb = vec3f(r, g, b);
  return pow(max(srgb, vec3f(0.0)), vec3f(1.68));
}

// Continuous, finely striated Keplerian plasma sheet with sheared spiral wisps.
fn bhOrbitalRibbons(phi: f32, xi: f32, radial: f32, timeSec: f32, detailWeight: f32) -> vec2f {
  let spin1 = phi + timeSec * 0.24;
  let spin2 = phi * 2.0 - xi * 2.2 + timeSec * 0.39;
  let spin3 = phi * 3.0 - xi * 3.8 + timeSec * 0.56;

  let warpA = bhNoise2(vec2f(cos(spin1) * 1.1 + xi * 1.2, sin(spin1) * 1.1 - xi * 0.8));
  let warpB = bhNoise2(vec2f(cos(spin2) * 1.3, sin(spin2) * 1.3 + xi * 2.4));
  let xiWarped = xi + (warpA - 0.5) * 0.095 + (warpB - 0.5) * 0.045;

  let macroN = bhNoise2(vec2f(xiWarped * 5.4, sin(spin1 - xi * 1.4) * 0.55 + 3.7));
  let stream = bhNoise2(vec2f(xiWarped * 16.0, cos(spin2) * 0.45 + 11.3));
  let fine = bhNoise2(vec2f(xiWarped * 36.0, sin(spin3) * 0.38 + 23.9));
  let micro = bhNoise2(vec2f(xiWarped * 72.0, cos(spin3 + spin1) * 0.30 + 41.1));

  let striation = 0.58 + 0.42 * sin(xiWarped * 26.0 + stream * 2.6);
  let hi = mix(0.5, fine * 0.65 + micro * 0.35, detailWeight);

  let innerContinuum = 1.0 - smoothstep(0.0, 0.30, radial);
  let baseSheet = mix(0.52 + 0.48 * macroN, 0.90 + 0.10 * macroN, innerContinuum);
  let filaments = mix(0.68, 0.46 + 0.54 * (striation * 0.55 + stream * 0.45), detailWeight * 0.75 + 0.25);

  let density = baseSheet * filaments * (0.84 + 0.34 * (hi - 0.5));
  let hotStreak = smoothstep(0.48, 0.90, striation * 0.52 + hi * 0.48) * (0.4 + 0.6 * detailWeight);
  return vec2f(clamp(density, 0.0, 1.45), hotStreak);
}

fn bhShadeCrossing(
  hit: vec4f,
  crossingOrder: i32,
  e1: vec3f,
  e2: vec3f,
  rInRs: f32,
  rOutRs: f32,
  discRight: vec3f,
  discNormal: vec3f,
  discForward: vec3f,
  tempBaseK: f32,
  timeSec: f32,
  intensityScale: f32,
  pixelFootprintRad: f32,
  accumRadiance: ptr<function, vec3f>,
  transmittance: ptr<function, f32>
) {
  if (hit.w <= 0.0005 || *transmittance <= 0.004) { return; }

  let uMid = hit.x;
  let duMid = hit.y;
  let psiMid = hit.z;
  let pathAndEta = hit.w;
  let pathScale = floor(pathAndEta) * 0.001;
  let etaAbs = fract(pathAndEta) * 2.0;

  let rRs = 1.0 / max(uMid, 1e-5);
  if (rRs < rInRs * 0.74 || rRs > rOutRs * 1.02) { return; }

  let cM = cos(psiMid);
  let sM = sin(psiMid);
  let rHat = cM * e1 + sM * e2;
  let psiHat = -sM * e1 + cM * e2;
  let rayMoveDir = normalize(-duMid * rHat + uMid * psiHat);

  let radial = clamp((rRs - rInRs) / max(rOutRs - rInRs, 0.5), 0.0, 1.0);
  let xi = log(max(rRs, rInRs * 0.74) / rInRs);

  let innerRise = smoothstep(rInRs * 0.74, rInRs * 1.12, rRs);
  let innerCore = pow(rInRs / max(rRs, rInRs * 0.94), 2.35);
  let wingSustain = pow(max(0.0, 1.0 - radial), 1.55);

  let dx = dot(rHat, discRight);
  let dz = dot(rHat, discForward);
  let phi = atan2(dz, dx);

  let orderDamp = select(0.55, 1.0, crossingOrder == 0);
  let aaDamp = 1.0 - smoothstep(0.012, 0.095, pixelFootprintRad * rRs);
  let detailW = orderDamp * aaDamp;

  let rib = bhOrbitalRibbons(phi, xi, radial, timeSec, detailW);

  let outerFeather = smoothstep(0.0, 0.26, wingSustain * (0.62 + 0.55 * rib.x));
  let vertProfile = exp(-2.1 * etaAbs * etaAbs);
  let sigma = innerRise * outerFeather * vertProfile * rib.x;
  if (sigma <= 0.0008) { return; }

  let gasTangent = normalize(cross(discNormal, rHat));
  let beta = clamp(sqrt(0.50 / max(rRs - 0.75, 0.48)), 0.0, 0.55);
  let invGamma = sqrt(max(1.0 - beta * beta, 0.16));
  let cosEmit = dot(gasTangent, -rayMoveDir);
  let gravRedshift = sqrt(clamp(1.0 - 1.0 / max(rRs, 1.05), 0.08, 1.0));
  let gFactor = (gravRedshift * invGamma) / max(1.0 - beta * cosEmit, 0.30);

  let dopplerBoost = clamp(pow(gFactor, 2.15), 0.28, 2.30);

  let radialTemp = mix(1.05, 0.48, pow(radial, 0.58));
  let localTempK = tempBaseK * radialTemp * pow(gFactor, 0.68) * (0.88 + 0.26 * rib.y);
  let plasmaColor = bhBlackbodyLinear(localTempK);

  let radialTau = mix(1.75, 0.10, pow(radial, 0.66));
  let tau = sigma * pathScale * radialTau;
  let stepAlpha = 1.0 - exp(-clamp(tau, 0.0, 8.0));

  let brightness = (0.38 + 2.15 * innerCore + 0.75 * rib.y * innerCore + 0.42 * wingSustain)
    * dopplerBoost * intensityScale;
  let emission = plasmaColor * brightness * stepAlpha;

  *accumRadiance += *transmittance * emission;
  *transmittance *= (1.0 - stepAlpha);
}

struct BhTraceResult {
  radiance: vec3f,
  transmittance: f32,
  escapedDir: vec3f,
  captured: bool,
  closestApproachRs: f32,
}

fn bhTraceGeodesic(
  p0: vec3f,
  rayDir: vec3f,
  rs: f32,
  outerRadius: f32,
  spin: f32,
  tempPeakK: f32,
  timeSec: f32,
  intensityScale: f32,
  discRight: vec3f,
  discNormal: vec3f,
  discForward: vec3f,
  pixelFootprintRad: f32
) -> BhTraceResult {
  var res = BhTraceResult(vec3f(0.0), 1.0, rayDir, false, 1e6);

  let r0 = length(p0);
  let e1 = p0 / max(r0, 1e-4);
  let cosAlpha = clamp(dot(e1, rayDir), -1.0, 1.0);
  let tang = rayDir - e1 * cosAlpha;
  var sinAlpha = length(tang);
  let fallback = select(cross(e1, vec3f(1.0, 0.0, 0.0)), cross(e1, vec3f(0.0, 1.0, 0.0)), abs(e1.y) < 0.9);
  let e2 = select(normalize(fallback), tang / sinAlpha, sinAlpha > 1e-5);
  sinAlpha = max(sinAlpha, 1e-5);

  let bRs = (r0 * sinAlpha) / rs;

  let hVec = cross(e1, e2);
  let prograde = clamp(-dot(hVec, discNormal), -1.0, 1.0);
  let kerrScale = 1.0 - 0.10 * spin * prograde;
  let gravStrength = 1.5 * kerrScale;
  let horizonU = 1.0 / max(kerrScale, 0.82);

  let rInRs = mix(2.65, 1.58, clamp(spin, 0.0, 0.95));
  let rOutRs = max(outerRadius / rs, rInRs + 4.0);
  let uMinDisc = 1.0 / (rOutRs * 1.02);
  let uMaxDisc = 1.0 / (rInRs * 0.74);

  const hRel: f32 = 0.022;
  let n1 = dot(e1, discNormal);
  let n2 = dot(e2, discNormal);

  var u = rs / max(r0, rs * 1.05);
  var du = -(u * cosAlpha) / sinAlpha;
  var psi: f32 = 0.0;
  var etaPrev = n1 / hRel;
  var uMax = u;

  var hit0 = vec4f(0.0);
  var hit1 = vec4f(0.0);
  var visitIdx: i32 = 0;
  var inSlab = false;
  var accWeight: f32 = 0.0;
  var accPath: f32 = 0.0;
  var accU: f32 = 0.0;
  var accDu: f32 = 0.0;
  var accPsi: f32 = 0.0;
  var accEta: f32 = 0.0;

  for (var step: i32 = 0; step < 36; step++) {
    let prox = clamp(u / horizonU, 0.0, 1.2);
    let dPsi = mix(0.130, 0.058, smoothstep(0.16, 0.70, prox));

    let acc0 = -u + gravStrength * u * u;
    let uHalf = u + 0.5 * dPsi * du + 0.125 * dPsi * dPsi * acc0;
    let duHalf = du + 0.5 * dPsi * acc0;
    let accHalf = -uHalf + gravStrength * uHalf * uHalf;
    let uNext = u + dPsi * duHalf;
    let duNext = du + dPsi * accHalf;

    let escapedNow = (uNext <= 0.0 && duNext < 0.0 && step > 0);
    var fracLimit = select(1.0, clamp(u / max(u - uNext, 1e-6), 0.0, 1.0), escapedNow);
    let capturedNow = (!escapedNow && uNext >= horizonU);
    if (capturedNow) {
      fracLimit = clamp((horizonU - u) / max(uNext - u, 1e-6), 0.0, 1.0);
    }

    let dP = dPsi * fracLimit;
    let psiEnd = psi + dP;
    let uEnd = mix(u, uNext, fracLimit);
    let duEnd = mix(du, duNext, fracLimit);
    let etaEnd = (n1 * cos(psiEnd) + n2 * sin(psiEnd)) / hRel;
    uMax = max(uMax, max(u, uEnd));

    let lo = min(etaPrev, etaEnd);
    let hi = max(etaPrev, etaEnd);
    let touchesSlab = (lo <= 1.0 && hi >= -1.0);

    if (touchesSlab && visitIdx < 2) {
      let dEta = etaEnd - etaPrev;
      var s0: f32 = 0.0;
      var s1: f32 = 1.0;
      if (abs(dEta) > 1e-4) {
        let tA = (-1.0 - etaPrev) / dEta;
        let tB = (1.0 - etaPrev) / dEta;
        s0 = clamp(min(tA, tB), 0.0, 1.0);
        s1 = clamp(max(tA, tB), 0.0, 1.0);
      }
      let segSpan = s1 - s0;
      if (segSpan > 1e-4) {
        let sMid = 0.5 * (s0 + s1);
        let uMid = max(mix(u, uEnd, sMid), 1e-5);
        if (uMid >= uMinDisc && uMid <= uMaxDisc) {
          let duMid = mix(du, duEnd, sMid);
          let psiMid = psi + dP * sMid;
          let etaSigned = mix(etaPrev, etaEnd, sMid);
          let segPath = clamp(segSpan * dP * sqrt(1.0 + (duMid / uMid) * (duMid / uMid)) / (2.0 * hRel), 0.02, 4.8);
          let w = segPath * (uMid * uMid + 0.02);
          inSlab = true;
          accPath += segPath;
          accU += uMid * w;
          accDu += duMid * w;
          accPsi += psiMid * w;
          accEta += etaSigned * w;
          accWeight += w;
        }
      }
    }

    let exitedSlab = inSlab && (!touchesSlab || abs(etaEnd) > 1.0 || capturedNow || escapedNow);
    if (exitedSlab) {
      let invW = 1.0 / max(accWeight, 1e-6);
      let packedHit = floor(clamp(accPath, 0.05, 6.0) * 1000.0) + clamp(abs(accEta * invW) * 0.5, 0.0, 0.499);
      let committed = vec4f(accU * invW, accDu * invW, accPsi * invW, packedHit);
      if (visitIdx == 0) { hit0 = committed; }
      else if (visitIdx == 1) { hit1 = committed; }
      visitIdx++;
      inSlab = false;
      accWeight = 0.0;
      accPath = 0.0;
      accU = 0.0;
      accDu = 0.0;
      accPsi = 0.0;
      accEta = 0.0;
    }

    psi = psiEnd;
    u = uEnd;
    du = duEnd;
    etaPrev = etaEnd;

    if (capturedNow) {
      res.captured = true;
      break;
    }
    if (escapedNow) {
      res.escapedDir = normalize(cos(psi) * e1 + sin(psi) * e2);
      break;
    }
  }

  if (inSlab && visitIdx < 2 && accWeight > 0.0) {
    let invW = 1.0 / accWeight;
    let packedHit = floor(clamp(accPath, 0.05, 6.0) * 1000.0) + clamp(abs(accEta * invW) * 0.5, 0.0, 0.499);
    let committed = vec4f(accU * invW, accDu * invW, accPsi * invW, packedHit);
    if (visitIdx == 0) { hit0 = committed; }
    else { hit1 = committed; }
  }

  if (!res.captured && u > 0.70 * horizonU && du > 0.0) {
    res.captured = true;
  } else if (!res.captured && u > 0.0) {
    let tailPsi = psi + atan2(u, max(-du, 1e-4));
    res.escapedDir = normalize(cos(tailPsi) * e1 + sin(tailPsi) * e2);
  }

  res.closestApproachRs = 1.0 / max(uMax, 1e-5);

  var rad = res.radiance;
  var tr = res.transmittance;
  bhShadeCrossing(
    hit0, 0, e1, e2, rInRs, rOutRs,
    discRight, discNormal, discForward, tempPeakK, timeSec, intensityScale, pixelFootprintRad,
    &rad, &tr
  );
  bhShadeCrossing(
    hit1, 1, e1, e2, rInRs, rOutRs,
    discRight, discNormal, discForward, tempPeakK, timeSec, intensityScale, pixelFootprintRad,
    &rad, &tr
  );
  res.radiance = rad;
  res.transmittance = tr;

  let bCrit = 2.598076 * sqrt(max(kerrScale, 0.75));
  let ringDelta = (bRs - bCrit) / max(bCrit, 1.0);
  if (!res.captured && ringDelta > -0.014 && ringDelta < 0.13 && res.transmittance > 0.01) {
    let filament = exp(-abs(ringDelta) / 0.013) * 1.15 + exp(-max(ringDelta, 0.0) / 0.046) * 0.30;
    let dopplerRing = clamp(pow(1.0 + 0.30 * prograde, 2.0), 0.45, 1.95);
    let ringCol = bhBlackbodyLinear(tempPeakK * (1.14 + 0.24 * prograde));
    res.radiance += res.transmittance * ringCol * filament * dopplerRing * intensityScale * 1.25;
  }

  return res;
}
`;

export const blackHolePassWGSL = /* wgsl */`
${wgslStructFromLayout('BlackHoleUniforms', blackHoleUniformLayout)}

@group(0) @binding(0) var<uniform> U: BlackHoleUniforms;
@group(0) @binding(1) var tBase: texture_2d<f32>;
@group(0) @binding(2) var sBase: sampler;
@group(0) @binding(3) var tSceneDepth: texture_depth_2d;

${fullscreenVsWGSL}
${depthHelpersWGSL}
${blackHoleRelativisticWGSL}

fn proceduralFarSky(dir: vec3f) -> vec3f {
  let d = normalize(dir);
  // Original GLSL writes pow(d.y * 4.2, 2.0) which is undefined for d.y < 0 in WGSL/HLSL.
  let bandY = d.y * 4.2;
  let band = exp(-(bandY * bandY));
  let dust = mix(vec3f(0.004, 0.006, 0.010), vec3f(0.026, 0.020, 0.014), band) * (0.4 + 0.6 * band);

  let cell = floor(d * 260.0);
  let local = fract(d * 260.0) - 0.5;
  let h = bhHash13(cell);
  var star: f32 = 0.0;
  var starCol = vec3f(1.0);
  if (h > 0.986) {
    let jitter = vec3f(
      bhHash13(cell + 7.1),
      bhHash13(cell + 13.7),
      bhHash13(cell + 29.3)
    ) - 0.5;
    let delta = local - jitter * 0.55;
    let dist2 = dot(delta, delta);
    let mag = smoothstep(0.986, 0.9995, h);
    star = exp(-dist2 * 52.0) * (0.35 + 2.4 * mag * mag);
    starCol = mix(vec3f(0.76, 0.86, 1.0), vec3f(1.0, 0.86, 0.68), bhHash13(cell + 43.1));
  }
  return dust + starCol * star;
}

fn sampleDeflectedSky(dOut: vec3f, bhDist: f32, outerR: f32, einsteinBoost: f32) -> vec3f {
  let viewDir = U.uWorldToViewRot * dOut;
  let skyFallback = proceduralFarSky(dOut);
  if (viewDir.z >= -0.04) {
    return skyFallback * einsteinBoost;
  }
  let clip = U.uProjection * vec4f(viewDir, 1.0);
  let ndc = clip.xy / max(clip.w, 1e-5);
  let edge = max(abs(ndc.x), abs(ndc.y));
  let inFrustum = 1.0 - smoothstep(0.86, 0.995, edge);
  if (inFrustum <= 0.001) {
    return skyFallback * einsteinBoost;
  }
  let uvOut = clamp(ndcToUv(ndc), vec2f(0.001), vec2f(0.999));
  if (U.uHasDepth > 0.5) {
    let dSample = sampleDepthNearest(tSceneDepth, uvOut);
    if (!isSkyDepth(dSample)) {
      let sampleDist = decodeLinearDepth(dSample, U.uInvProjection, U.uCameraFar) / max(-viewDir.z, 5e-4);
      if (sampleDist < bhDist - outerR * 1.15) {
        return skyFallback * einsteinBoost;
      }
    }
  }
  let screenSky = min(textureSampleLevel(tBase, sBase, uvOut, 0.0).rgb, vec3f(2.2));
  return mix(skyFallback, screenSky, inFrustum) * einsteinBoost;
}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let vUv = in.vUv;
  let base = textureSampleLevel(tBase, sBase, vUv, 0.0);
  let depth = select(select(0.0, 1.0, USE_LOG_DEPTH), sampleDepthNearest(tSceneDepth, vUv), U.uHasDepth > 0.5);

  let viewPos = U.uInvProjection * vec4f(uvToNdc(vUv), 1.0, 1.0);
  let dirView = normalize(viewPos.xyz / max(abs(viewPos.w), 1e-6));
  let rayDir = normalize((U.uCameraWorld * vec4f(dirView, 0.0)).xyz);
  let origin = U.uCameraWorld[3].xyz;

  let p0 = origin - U.uBhCenter;
  let r0Sq = dot(p0, p0);
  let r0 = sqrt(max(r0Sq, 1.0));
  let tCa = -dot(p0, rayDir);

  let rLensMax = max(U.uOuter * 2.15, U.uRs * 26.0);
  if (tCa <= 0.0 && r0 > rLensMax) {
    return base;
  }

  let bSq = select(r0Sq, max(0.0, r0Sq - tCa * tCa), tCa > 0.0);
  if (bSq >= rLensMax * rLensMax) {
    return base;
  }

  var sceneDist: f32 = 1e30;
  if (U.uHasDepth > 0.5 && !isSkyDepth(depth)) {
    sceneDist = decodeLinearDepth(depth, U.uInvProjection, U.uCameraFar) / max(-dirView.z, 5e-4);
  }
  if (sceneDist < r0 - U.uOuter * 1.18) {
    return base;
  }

  let b = sqrt(bSq);
  let rGeodesic = max(U.uOuter * 1.18, U.uRs * 14.0);
  const dlsOverDos: f32 = 0.34;

  // Fast analytical Einstein deflection in the outer weak-field halo
  if (b >= rGeodesic && r0 > rGeodesic) {
    let perp = p0 + rayDir * tCa;
    let perpLen = length(perp);
    let bHat = select(vec3f(0.0, 1.0, 0.0), perp / perpLen, perpLen > 1e-4);
    let uRatio = U.uRs / max(b, U.uRs);
    let deflect = (2.0 * uRatio + 2.94524 * uRatio * uRatio) * dlsOverDos;
    let outerTaper = 1.0 - smoothstep(rLensMax * 0.58, rLensMax, b);
    let dOut = normalize(rayDir - bHat * (deflect * outerTaper));
    let lensedSky = sampleDeflectedSky(dOut, r0, U.uOuter, 1.0);
    return vec4f(mix(base.rgb, lensedSky, outerTaper), base.a);
  }

  let pixelRad = max(U.uFovRad / max(U.uViewportHeight, 256.0), 1e-4);
  let tr = bhTraceGeodesic(
    p0, rayDir, U.uRs, U.uOuter, U.uSpin, U.uTempK, U.uTime, U.uIntensity,
    U.uDiscRight, U.uDiscNormal, U.uDiscForward, pixelRad
  );

  var finalRgb = tr.radiance;
  if (!tr.captured) {
    let bRs = b / U.uRs;
    let strongNearPhoton = 1.0 - smoothstep(2.6, 5.8, bRs);
    let lensMix = mix(dlsOverDos, 0.85, strongNearPhoton);
    let outerTaper = 1.0 - smoothstep(rLensMax * 0.58, rLensMax, b);
    let skyDir = normalize(mix(rayDir, tr.escapedDir, lensMix * outerTaper));
    let einsteinBoost = 1.0 + 0.22 * exp(-abs(bRs - 3.25) * 0.85);
    let bgSky = sampleDeflectedSky(skyDir, r0, U.uOuter, einsteinBoost);
    finalRgb += tr.transmittance * bgSky;
  }

  return vec4f(max(finalRgb, vec3f(0.0)), base.a);
}
`;
