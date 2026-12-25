// The black hole: light followed along its bent path through a disc of gas.
// src/black-hole-webgl.js and src/black-hole-pass.js are the same in GLSL, for
// the WebGL 2 fallback; a change here belongs there too.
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
fn bhHash13(pIn: vec3f) -> f32 {
  var p3 = fract(pIn * 0.1031);
  p3 += vec3f(dot(p3, p3.zyx + 31.32));
  return fract((p3.x + p3.y) * p3.z);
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

fn bhNoise3(p: vec3f) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  let x00 = mix(bhHash13(i), bhHash13(i + vec3f(1.0, 0.0, 0.0)), f.x);
  let x10 = mix(bhHash13(i + vec3f(0.0, 1.0, 0.0)), bhHash13(i + vec3f(1.0, 1.0, 0.0)), f.x);
  let x01 = mix(bhHash13(i + vec3f(0.0, 0.0, 1.0)), bhHash13(i + vec3f(1.0, 0.0, 1.0)), f.x);
  let x11 = mix(bhHash13(i + vec3f(0.0, 1.0, 1.0)), bhHash13(i + vec3f(1.0, 1.0, 1.0)), f.x);
  return mix(mix(x00, x10, f.y), mix(x01, x11, f.y), f.z);
}

// Orbital rate of the gas, radians a second, r in horizon radii.
fn bhOmega(r: f32) -> f32 {
  return 0.85 / (r * sqrt(r));
}

// Turbulence carried round by the gas. The inside laps the outside, which
// draws every clump out into a trailing filament. The angle rides on a circle,
// so there is no seam, and radius counts by its logarithm, so clumps grow
// outward. x: billows, y: filaments.
fn bhTurbulence(phi: f32, lnR: f32, height: f32, wound: f32, salt: f32, detail: vec2f) -> vec2f {
  let a = phi + wound - 2.6 * lnR;
  let c = vec2f(cos(a), sin(a));
  let warp = bhNoise3(vec3f(c * 1.7, lnR * 2.3 + salt)) - 0.5;
  let l = lnR + warp * 0.16;
  let broad = bhNoise3(vec3f(c * 2.6, l * 3.4 + height * 0.30 + salt * 1.7));
  let mid = bhNoise3(vec3f(c * 5.7 + 11.0, l * 8.5 + height * 0.55 + salt));
  let fine = mix(0.5, bhNoise3(vec3f(c * 11.0 + 23.0, l * 21.0 + height * 0.8 + salt)), detail.x);
  let hair = mix(0.5, bhNoise3(vec3f(c * 19.0 + 41.0, l * 47.0 + height + salt)), detail.y);
  let ridge = 1.0 - abs(2.0 * fine - 1.0);
  return vec2f(broad * 0.52 + mid * 0.30 + fine * 0.18, ridge * 0.6 + hair * 0.4);
}

// Half thickness of the disc.
fn bhDiscHeight(r: f32) -> f32 {
  return 0.035 + 0.020 * r;
}

struct BhGas {
  density: f32,
  heat: f32,
}

fn bhGas(q: vec3f, r: f32, rIn: f32, rOut: f32, timeSec: f32, pixelSize: f32) -> BhGas {
  var gas: BhGas;
  gas.density = 0.0;
  gas.heat = 0.0;
  let height = q.y / bhDiscHeight(r);
  let x = clamp((r - rIn) / (rOut - rIn), 0.0, 1.0);
  let inner = smoothstep(rIn * 0.84, rIn * 1.16, r);
  let body = exp(-1.5 * height * height) * inner * (1.0 - smoothstep(0.86, 1.0, x));
  if (body < 0.004) {
    return gas;
  }
  let phi = atan2(q.z, q.x);
  let lnR = log(r);
  // Detail finer than a pixel is noise that crawls: let it go to its mean.
  let detail = 1.0 - smoothstep(vec2f(0.35), vec2f(1.1), pixelSize / r * vec2f(21.0, 47.0));
  // Winding never stops, so two runs of it cross-fade, each starting over
  // while the other carries the picture.
  let T = 22.0;
  let ta = timeSec / T;
  let tb = ta + 0.5;
  let omega = bhOmega(r);
  let wa = 1.0 - abs(2.0 * fract(ta) - 1.0);
  let na = bhTurbulence(phi, lnR, height, omega * T * (fract(ta) + 0.35), 7.3 * (floor(ta) % 61.0), detail);
  let nb = bhTurbulence(phi, lnR, height, omega * T * (fract(tb) + 0.35), 7.3 * (floor(tb) % 61.0) + 131.0, detail);
  var n = mix(nb, na, wa);
  // (a blend of two fields is flatter than either)
  n = 0.5 + (n - 0.5) / sqrt(wa * wa + (1.0 - wa) * (1.0 - wa));

  // Close in the gas is a sheet; outward it tears into streamers.
  let tear = mix(0.10, 0.50, smoothstep(0.0, 0.95, x));
  let billow = smoothstep(tear, tear + 0.46, n.x + (n.y - 0.5) * 0.36);
  gas.density = body * billow * (0.30 + 1.2 * n.y);
  gas.heat = clamp(0.55 * n.x + 0.75 * n.y, 0.0, 1.3);
  return gas;
}

struct BhTraceResult {
  radiance: vec3f,
  transmittance: f32,
  escapedDir: vec3f,
  captured: bool,
}

// Follows one ray of light past the hole, through a disc that has thickness.
// Lengths are in horizon radii and the frame is the disc's, y up its axis.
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
  pixelFootprintRad: f32,
  jitter: f32
) -> BhTraceResult {
  var res: BhTraceResult;
  res.radiance = vec3f(0.0);
  res.transmittance = 1.0;
  res.escapedDir = rayDir;
  res.captured = false;

  var p = vec3f(dot(p0, discRight), dot(p0, discNormal), dot(p0, discForward)) / rs;
  var v = vec3f(dot(rayDir, discRight), dot(rayDir, discNormal), dot(rayDir, discForward));
  let eye = length(p);
  let rOut = max(outerRadius / rs, 6.0);
  let rIn = mix(3.0, 2.05, clamp(spin, 0.0, 0.95));
  let bound = rOut * 1.10;

  // Straight in to the edge of the region that is followed step by step.
  let along = dot(p, v);
  let bSq = max(dot(p, p) - along * along, 0.0);
  let b = sqrt(bSq);
  if (eye > bound) {
    if (along >= 0.0 || b >= bound) {
      return res;
    }
    p += v * (-along - sqrt(bound * bound - bSq));
  }
  let h = cross(p, v);
  // A turning hole lets light by closer on the side that turns with it.
  let prograde = clamp(h.y / max(length(h), 1e-4), -1.0, 1.0);
  let pull = -1.5 * dot(h, h) * (1.0 - 0.10 * spin * prograde);
  let toHole = -normalize(p - v * dot(p, v) + vec3f(1e-5, 0.0, 0.0));

  var r = length(p);
  var a = p * (pull / (r * r * r * r * r));
  var travelled = max(eye - bound, 0.0);

  for (var i = 0; i < 170; i++) {
    let axial = length(p.xz);
    let slab = 2.1 * bhDiscHeight(axial);
    var dt = r * mix(0.075, 0.13, smoothstep(2.0, 6.0, r));
    let over = abs(p.y) - slab;
    let climb = max(abs(v.y), 1e-3);
    if (over > 0.0) {
      // Down to the face of the disc, not through it.
      if (p.y * v.y < 0.0 && axial < rOut + 1.5) {
        dt = min(dt, max(over / climb, slab * 0.10) + 0.002);
      }
    } else if (axial < rOut && axial > rIn * 0.8) {
      dt = min(dt, clamp(slab * 0.34 / climb, slab * 0.22, 0.05 * axial));
    }

    // The last step ends on the rim: a step more or less in the count would
    // show as terraces in the sky behind.
    let away = dot(p, v);
    let vv = dot(v, v);
    dt = min(dt, (sqrt(max(away * away + vv * (bound * bound - r * r), 0.0)) - away) / vv + 0.002);

    let q = p + v * (dt * jitter);
    let qr = length(q.xz);
    if (abs(q.y) < 2.1 * bhDiscHeight(qr) && qr > rIn * 0.84 && qr < rOut) {
      let gas = bhGas(q, qr, rIn, rOut, timeSec, pixelFootprintRad * (travelled + 1.0));
      if (gas.density > 0.002) {
        let speed = length(v);
        let tau = gas.density * dt * speed * mix(11.0, 1.5, smoothstep(rIn, rOut * 0.75, qr));
        let alpha = 1.0 - exp(-tau);
        // Gas at orbital speed: light it sends ahead is bluer and stronger.
        let beta = clamp(sqrt(0.5 / max(qr - 1.0, 0.6)), 0.0, 0.66);
        let gasDir = vec3f(q.z, 0.0, -q.x) / qr;
        let toward = dot(gasDir, -v / speed);
        let g = sqrt(max(1.0 - 1.0 / qr, 0.05)) * sqrt(1.0 - beta * beta) / (1.0 - beta * toward);
        let fall = rIn / max(qr, rIn);
        let temp = tempPeakK * 1.28 * pow(fall, 0.74) * pow(g, 0.70) * (0.78 + 0.40 * gas.heat);
        let glow = (3.6 * pow(fall, 2.4) + 0.34 * fall) * pow(g, 2.0) * (0.10 + 1.9 * gas.heat * gas.heat * gas.heat);
        res.radiance += res.transmittance * alpha * bhBlackbodyLinear(temp) * glow * intensityScale;
        res.transmittance *= 1.0 - alpha;
      }
    }
    // Thin hot gas over the inner disc, never seen as more than a haze.
    let haze = exp(-abs(p.y) / (0.30 * r)) * smoothstep(1.4, 2.6, r) * (1.0 - smoothstep(0.3 * bound, 0.9 * bound, r)) / (r * r * r);
    res.radiance += res.transmittance * haze * dt * 0.16 * intensityScale * bhBlackbodyLinear(tempPeakK * 0.92);

    if (res.transmittance < 0.006) {
      res.transmittance = 0.0;
      break;
    }

    // Velocity Verlet on the bent path.
    let next = p + v * dt + a * (0.5 * dt * dt);
    let nr = length(next);
    let na = next * (pull / (nr * nr * nr * nr * nr));
    v += (a + na) * (0.5 * dt);
    p = next;
    a = na;
    r = nr;
    travelled += dt;
    if (r < 1.02) {
      res.captured = true;
      break;
    }
    if (r > bound - 0.02 && dot(p, v) > 0.0) {
      break;
    }
  }
  if (r < 2.2) {
    res.captured = true;
  }

  // The rest of the bending happens outside the region that was followed.
  let outside = (2.0 / max(b, 1.0)) * (1.0 - sqrt(max(1.0 - bSq / (bound * bound), 0.0)));
  let d = normalize(normalize(v) + toHole * select(0.0, outside, eye > bound));
  res.escapedDir = normalize(d.x * discRight + d.y * discNormal + d.z * discForward);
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

fn sampleDeflectedSky(dOut: vec3f, bhDist: f32, outerR: f32) -> vec3f {
  let viewDir = U.uWorldToViewRot * dOut;
  let skyFallback = proceduralFarSky(dOut);
  if (viewDir.z >= -0.04) {
    return skyFallback;
  }
  let clip = U.uProjection * vec4f(viewDir, 1.0);
  let ndc = clip.xy / max(clip.w, 1e-5);
  let edge = max(abs(ndc.x), abs(ndc.y));
  // A little way past the edge of the picture its mirror image will do.
  let inFrustum = 1.0 - smoothstep(1.0, 1.7, edge);
  if (inFrustum <= 0.001) {
    return skyFallback;
  }
  let uvOut = clamp(ndcToUv(select(ndc, sign(ndc) * (2.0 - abs(ndc)), abs(ndc) > vec2f(1.0))), vec2f(0.001), vec2f(0.999));
  if (U.uHasDepth > 0.5) {
    let dSample = sampleDepthNearest(tSceneDepth, uvOut);
    if (!isSkyDepth(dSample)) {
      let sampleDist = decodeLinearDepth(dSample, U.uInvProjection, U.uCameraFar) / max(-viewDir.z, 5e-4);
      if (sampleDist < bhDist - outerR * 1.15) {
        return skyFallback;
      }
    }
  }
  let screenSky = min(textureSampleLevel(tBase, sBase, uvOut, 0.0).rgb, vec3f(2.2));
  return mix(skyFallback, screenSky, inFrustum);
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
  let bRs = b / U.uRs;
  // The bending dies away toward the edge of the region the pass covers.
  let outerTaper = 1.0 - smoothstep(rLensMax * 0.50, rLensMax, b);

  if (b >= U.uOuter * 1.10 && r0 > U.uOuter * 1.10) {
    let perp = p0 + rayDir * tCa;
    let dOut = normalize(rayDir - perp / max(b, 1e-4) * (2.0 / bRs * outerTaper));
    return vec4f(sampleDeflectedSky(dOut, r0, U.uOuter), base.a);
  }

  let pixelRad = max(U.uFovRad / max(U.uViewportHeight, 256.0), 1e-4);
  let jitter = fract(52.9829189 * fract(dot(in.pos.xy, vec2f(0.06711056, 0.00583715))) + U.uTime * 37.0);
  let tr = bhTraceGeodesic(
    p0, rayDir, U.uRs, U.uOuter, U.uSpin, U.uTempK, U.uTime, U.uIntensity,
    U.uDiscRight, U.uDiscNormal, U.uDiscForward, pixelRad, jitter
  );

  var finalRgb = tr.radiance;
  if (!tr.captured && tr.transmittance > 0.0) {
    let skyDir = normalize(mix(rayDir, tr.escapedDir, outerTaper));
    finalRgb += tr.transmittance * sampleDeflectedSky(skyDir, r0, U.uOuter);
  }

  return vec4f(max(finalRgb, vec3f(0.0)), base.a);
}
`;
