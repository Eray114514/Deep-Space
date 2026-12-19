// The cloud pass shares ray generation, atmospheric transport, eclipses,
// scene depth, shafts, precipitation and temporal reprojection between models.
import { fillSize, solarStep, solarWidth, tileColumns, tileRows } from './thermal-volume.js';

export const solarLookupWGSL = /* wgsl */`
@group(0) @binding(25) var tSolarBeam: texture_3d<f32>;

fn solarTail(q: vec3f, t: f32, cached: f32, second: bool) -> f32 {
  let scale = U.uSolarOrigin.w;
  let reach = t / max(scale, 0.001);
  if (second || scale <= 0.0 || reach > 10800.0) { return cached; }
  let coords = transpose(U.uSolarFrame) * q;
  let pitch = scale * vec3f(${solarWidth}.0, ${solarWidth}.0, ${solarStep}.0);
  let uv = (coords / pitch - U.uSolarOrigin.xyz) / vec3f(textureDimensions(tSolarBeam)) + 0.5;
  let border = 0.5 - max(max(abs(uv.x - 0.5), abs(uv.y - 0.5)), abs(uv.z - 0.5));
  let valid = smoothstep(0.011, 0.045, border);
  let sampled = textureSampleLevel(tSolarBeam, sNoise, uv, 0);
  let depth = tauFromGrid(sampled.g);
  return mix(cached, depth, valid * (1.0 - smoothstep(9400.0, 10800.0, reach)));
}
`;

export const thermalTraceWGSL = /* wgsl */`

// Diagnostic reference. Trace both stars through the same analytic field
// as the eye. Specializing the pipeline keeps this loop out of real time.
override TRACE_CLOUD_SHADOW: bool = false;

fn referenceDepth(q: vec3f, dir: vec3f, width: f32) -> f32 {
  var distance = 0.0;
  var tau = 0.0;
  var step = 6.0;
  for (var i = 0; i < 77; i++) {
    let v = q + dir * (distance + 0.5 * step);
    let r = length(v);
    if (r > U.uShellTop || r < U.uShellBase) { break; }
    let fw = max(width, step * 0.21);
    let column = thermalWeather(v);
    let d = thermalShape(v, column, fw);
    tau += step * U.uExtinction * vapourInColumn(v, encodeParcel(d), fw, column);
    distance += step;
    if (tau > 116.0 || distance > 18000.0) { break; }
    step = min(235.0, 1.52 * step);
  }
  return tau;
}

fn grid(tex: texture_3d<f32>, q: vec3f, spacing: f32) -> vec4f {
  return textureSampleLevel(tex, sNoise, q / (f32(textureDimensions(tex).x) * spacing), 0);
}

fn lookup(q: vec3f, t: f32, scale: f32) -> vec4f {
  let u = t / scale;
  if (u < 1120.0) {
    let a = grid(tCloudField, q, 20.0 * scale);
    if (u < 840.0) { return a; }
    return mix(a, grid(tCloudLight, q, 100.0 * scale), smoothstep(840.0, 1120.0, u));
  }
  if (u < 9040.0) {
    let a = grid(tCloudLight, q, 100.0 * scale);
    if (u < 7470.0) { return a; }
    return mix(a, grid(tThermalFar, q, 288.0 * scale), smoothstep(7470.0, 9040.0, u));
  }
  return grid(tThermalFar, q, 288.0 * scale);
}

fn illumination(q: vec3f, step: f32, layer: f32) -> vec4f {
  let centre = floor(U.uFillOrigins[u32(layer)] * 0.5) * 2.0;
  let uv = (q / step - centre) / ${fillSize * 2}.0 + 0.5;
  return textureSampleLevel(tThermalFill, sNoise, vec3f(uv.xy, (layer + uv.z) / 3.0), 0);
}

// Leave room for snap error, trilinear interpolation and the two
// outer incident-light taps on every side of the scrolling volume.
const FILL_REACH = ${fillSize}.0 - 8.0;
fn fillAt(q: vec3f, t: f32, scale: f32) -> vec4f {
  let u = t / scale;
  let far = illumination(q, 288.0 * scale, 0.0);
  if (u > (100.0 * FILL_REACH)) { return far; }
  let mid = illumination(q, 100.0 * scale, 1.0);
  var local = mid;
  if (u < (20.0 * FILL_REACH)) {
    let close = illumination(q, 20.0 * scale, 2.0);
    local = mix(close, mid, 0.27 + 0.73 * smoothstep(410.0, (20.0 * FILL_REACH), u));
  }
  return mix(local, far, 0.19 + 0.81 * smoothstep(1640.0, (100.0 * FILL_REACH), u));
}

fn tauFromGrid(b: f32) -> f32 { return 4.0 * (1.0 / max(b, 0.032) - 1.0); }

fn localShadow(q: vec3f, s: vec3f, t: f32, d: f32, scale: f32, width: f32, adjust: f32, w: Column, second: bool) -> f32 {
  let u = t / scale;
  let outside = smoothstep(7120.0, 8880.0, u);
  var depth = 0.0;
  if (outside < 1.0) {
    // Match the near water along the light ray before using the
    // integrated column. The intervals widen with the ray footprint.
    var distance = 0.0;
    var step = 9.0;
    for (var i = 0; i < 6; i++) {
      let x = distance + 0.5 * step;
      let v = q + s * x;
      let fw = max(width, step * 0.21);
      let field = lookup(v, t + x, scale).r + adjust * (1.0 - smoothstep(12.0, 250.0, x));
      depth += step * U.uExtinction * vapour(v, field, fw);
      distance += step;
      if (depth > 90.0) { break; }
      step = min(235.0, step * 2.10);
    }
    let rest = lookup(q + s * distance, t + distance, scale);
    depth += solarTail(q + s * distance, t, tauFromGrid(select(rest.b, rest.g, second)), second);
  }
  if (outside > 0.0) {
    // At the last grid transition the eye already sees the analytic
    // silhouette. Follow it on the short segment facing the light too.
    let a = q + s * 40.0;
    let b = q + s * 162.0;
    let first = vapourInColumn(a, encodeParcel(thermalShape(a, w, width)), width, w);
    let next = vapourInColumn(b, encodeParcel(thermalShape(b, w, max(width, 10.0))), max(width, 10.0), w);
    let rest = lookup(q + s * 278.0, t + 278.0, scale);
    let tail = solarTail(q + s * 278.0, t, tauFromGrid(select(rest.b, rest.g, second)), second);
    depth = mix(depth, (15.0 * d + 77.0 * first + 186.0 * next) * U.uExtinction + tail, outside);
  }
  return depth;
}

// Integrate outward with a widening cone. Reuse the weather column
// for the short segment and consult the next column across a cloud gap.
fn lightCone(origin: vec3f, dir: vec3f, w: Column, d: f32, width: f32) -> f32 {
  var tau = 14.0 * d;
  let length = vec4f(58.0, 164.0, 475.0, 1200.0);
  let sampleAt = vec4f(39.0, 137.0, 416.0, 1170.0);
  for (var j = 0; j < 4; j++) {
    let v = origin + dir * sampleAt[j];
    let span = length[j];
    let fw = max(width, 0.17 * span);
    var weather = w;
    if (j >= 2) { weather = thermalWeather(v); }
    let field = thermalShape(v, weather, fw);
    let density = vapourInColumn(v, encodeParcel(field), fw, weather);
    tau += span * density;
    if (tau > 2000.0) { break; }
  }
  return U.uExtinction * tau / (1.0 + 0.006 * width);
}

fn cloudBeam(mu: f32) -> f32 {
  return 0.12 + 0.24 * hgPhase(mu, 0.68) * (4.0 * PI)
    + 0.030 * hgPhase(mu, 0.92) * (4.0 * PI)
    + 0.10 * hgPhase(mu, -0.26) * (4.0 * PI);
}

fn daylightOrders(tau: f32, mu: f32, beam: f32, aperture: f32, deep: f32) -> vec2f {
  let through = exp(-tau * vec4f(1.0, 0.33 * deep, 0.095 * deep, 0.032 * deep));
  let direct = through.x * beam;
  let scattered = dot(through.yzw, vec3f(0.27 + 0.043 * mu, 0.155, 0.07));
  let relief = mix(1.0, 0.36 + 0.46 * aperture, smoothstep(0.08, 0.85, -mu));
  return relief * vec2f(direct, scattered);
}

// Only the amount of scattered light depends on how the column was
// integrated. Surface positions and the illumination model are shared.
fn scatterAt(rd: vec3f, ts: f32, t0: f32, dt: f32, filtered: f32, d: f32, base: f32,
    w: Column, probe: vec4f) -> vec3f {
  let scale = U.uLightOrigin.w;
  let compact = min(1.0, U.uShellDepth / 7000.0);
  let p = U.uCameraLocal + rd * ts;
  let q = U.uCloudMat * p;
  let r = length(p);
  let sunDirection = normalize(U.uSunDirection0);
  let sunDirection1 = normalize(U.uSunDirection1);
  let irradiance = U.uSunColor0 * U.uSunEnergy0 * U.uRadianceScale;
  let irradiance1 = U.uSunColor1 * U.uSunEnergy1 * U.uRadianceScale;
  let mu = dot(rd, sunDirection);
  let mu1 = dot(rd, sunDirection1);
  let s = U.uCloudMat * sunDirection;
  let s2 = U.uCloudMat * sunDirection1;
  let binary = U.uSunEnergy1 > 0.001;
  let beam = cloudBeam(mu);
  let beam2 = cloudBeam(mu1);
  let eclipsing = U.uLocalOccluderCount > 0 || U.uEclipseEnabled >= 0.5;
  let up = p / r;
  let h = sat((r - U.uShellBase) / U.uShellDepth);
  let sunMu = dot(sunDirection, up);
  let ecl = select(1.0, eclipseVisibility(p, sunDirection), eclipsing);
  let solar = irradiance * sunAt(p, sunDirection) * ecl;
  var extra = vec3f(0.0);
  if (binary) {
    let visible = select(1.0, eclipseVisibility(p, sunDirection1), eclipsing);
    extra = irradiance1 * sunAt(p, sunDirection1) * visible;
  }
  let night = 1.0 - smoothstep(-0.14, 0.06, max(sunMu, select(-1.0, dot(up, sunDirection1), binary)));
  // The planet can already block the whole solar disc. In full night
  // the solar depth then multiplies zero in every scattering order,
  // including the shelter term. Keep the sky cone for moonlight.
  let traceSun = night < 1.0 || any(solar + extra > vec3f(0.0));
  var tau = 0.0;
  var tau2 = 0.0;
  var sky = 0.0;
  let farLight = smoothstep(10800.0, 13950.0, ts / max(scale, 0.01));
  if (scale > 0.0 && farLight < 1.0) {
    sky = probe.a;
    let zenith = normalize(q);
    let outside = smoothstep(7120.0, 8880.0, ts / scale);
    if (outside < 1.0) {
      var distance = 0.0;
      var depth = 0.0;
      var step = 33.0;
      for (var i = 0; i < 3; i++) {
        let x = distance + 0.5 * step;
        let v = q + zenith * x;
        let fw = max(filtered, step * 0.21);
        depth += step * vapour(v, lookup(v, ts + x, scale).r, fw);
        distance += step;
        if (depth > 270.0) { break; }
        step = min(235.0, step * 2.70);
      }
      let cap = lookup(q + zenith * distance, ts + distance, scale).a;
      sky = cap * exp(-0.33 * U.uExtinction * depth);
    }
    if (outside > 0.0) {
      let apex = q + zenith * 84.0;
      let edge = thermalShape(apex, w, max(23.0, filtered));
      let k = vapourInColumn(apex, encodeParcel(edge), max(23.0, filtered), w);
      let cap = lookup(q + zenith * 167.0, ts + 167.0, scale).a;
      let fresh = cap * exp(-0.33 * U.uExtinction * (33.0 * d + 134.0 * k));
      sky = mix(sky, fresh, outside);
    }
    if (traceSun) {
      tau = localShadow(q, s, ts, d, scale, filtered, base - probe.r, w, false);
      if (binary) {
        tau2 = localShadow(q, s2, ts, d, scale, filtered, base - probe.r, w, true);
      }
    }
  }
  if (scale <= 0.0 || farLight > 0.0) {
    // Estimate the light integral over the front of the cone.
    // A distant sample can be hundreds of metres inside the head.
    // Estimate where the view entered it before probing towards the star.
    let here = (base - 0.5) * 1344.0;
    let backtrack = min(max(0.0, here - 35.0), 0.11 * dt);
    let surface = q - (U.uCloudMat * rd) * backtrack;
    let reach = min(1150.0, 193.0 + 1.24 * filtered) * compact;
    let shell = thermalShape(surface + s * reach, w, max(52.0, filtered));
    let slope = clamp((here - backtrack - shell) / reach, -1.0, 1.0);
    let face = smoothstep(-0.49, 1.02, slope);
    let spread = min(500.0, filtered * 0.61);
    let covered = smoothstep(-95.0 - spread, 165.0 + spread, shell);
    let beamWidth = smoothstep(285.0, 930.0, filtered);
    let sunSide = smoothstep(-0.02, 0.92, sunMu) * beamWidth;
    var beyond = 0.11 + (2.65 * (1.0 - face) + 22.0 * covered) * (1.0 - 0.87 * sunSide);
    let column = select(0.0, cloudCastTau(p, sunDirection, 1.0), U.uShadowOn > 0.0);
    // The cloud above a gap can remove direct light well before
    // the local surface starts to shade itself. Retain the light
    // arriving diffusely from other directions.
    // Farther out a texel spans several formations. Trust its mean
    // transmission there, avoiding an opaque moving patch at the horizon.
    let shadow = smoothstep(0.18, 3.15, column) * (1.0 - smoothstep(43000.0, 149000.0, ts));
    let canopy = 5.4 * shadow + 0.31 * column;
    let amount = select(farLight, 1.0, scale <= 0.0);
    let grade = smoothstep(0.0, 0.40, h);
    var openSky = mix(0.075 + 0.25 * grade + 0.59 * face, 0.67 + 0.30 * face, beamWidth);
    if (filtered < 142.0) {
      let cap = lightCone(surface, normalize(surface), w, d, filtered);
      let detail = 1.0 - smoothstep(75.0, 142.0, filtered);
      if (traceSun) {
        let cone = lightCone(surface, s, w, d, filtered);
        beyond = mix(beyond, cone, detail);
      }
      openSky = mix(openSky, exp(-0.33 * cap), detail);
    }

    tau = mix(tau, beyond + canopy, amount);
    // Distant unresolved columns share the large-scale coverage.
    // Let light from a second star escape the primary penumbra.
    let alignment = smoothstep(0.84, 1.0, dot(s, s2));
    var other = beyond;
    if (traceSun && binary && filtered < 97.0) {
      let beam = lightCone(surface, s2, w, d, filtered);
      other = mix(other, beam, 1.0 - smoothstep(46.0, 97.0, filtered));
    }
    tau2 = mix(tau2, other + alignment * 0.63 * canopy, amount);
    sky = mix(sky, openSky * (1.0 - 0.13 * shadow), amount);
  }
  if (TRACE_CLOUD_SHADOW) {
    tau = referenceDepth(q, s, filtered);
    if (binary) { tau2 = referenceDepth(q, s2, filtered); }
    sky = exp(-0.33 * referenceDepth(q, normalize(q), filtered));
  }
  var bounce = 0.0;
  var diffusion = 0.0;
  var open = sky;
  if (scale > 0.0 && ts < (288.0 * FILL_REACH) * scale) {
    let angles = fillAt(q, ts, scale);
    let influence = 1.0 - smoothstep(7800.0, (288.0 * FILL_REACH), ts / scale);
    open = mix(sky, angles.w, influence);
    let diffuseSky = 0.35 * angles.x + 0.10 * angles.z;
    diffusion = influence * angles.z;
    bounce = angles.y * influence;
    sky = mix(sky, 0.63 * sky + diffuseSky, influence);
  }
  // From orbit one pixel spans a whole cumulus and its shaded flank.
  // Light diffusing through the droplets cannot cross that distance,
  // so the side away from the star keeps far less of it than a fold
  // seen from inside the deck. Near the terminator every column is
  // long. Leave the diffuse orders there to carry the low red light.
  let orbital = smoothstep(40000.0, 200000.0, length(U.uCameraLocal) - U.uGroundR);
  let deep = 1.0 + 2.0 * orbital * smoothstep(0.05, 0.30, sunMu);
  let primary = daylightOrders(tau, mu, beam, sky, deep);
  var direct = solar * primary.x;
  var indirect = solar * primary.y;
  var diffuseSun = solar;
  let light = skyLight(max(0.0, r - U.uGroundR), sunMu);
  let ambient = light * (0.098 + 0.78 * sky + 0.16 * h + 0.28 * open) + vec3f(0.048, 0.064, 0.095)
    * (1.0 - night) * (0.31 + 0.73 * sky);
  indirect += irradiance * ambient * mix(0.18, 1.0, ecl);
  if (binary) {
    let orders = daylightOrders(tau2, mu1, beam2, sky, deep);
    direct += extra * orders.x;
    indirect += extra * orders.y;
    diffuseSun += extra;
  }
  // Light transported by droplets broadens over neighbouring faces in
  // shadow. An already irradiated surface scatters less additional light.
  let shelter = 1.0 - 0.76 * sat(sky + 0.78 * primary.y);
  indirect += shelter * (0.142 * diffuseSun * bounce
    + irradiance * diffusion * (0.195 * light + vec3f(0.008, 0.011, 0.019)) * (1.0 - night));
  if (night > 0.0) {
    let silver = hgPhase(dot(rd, normalize(U.uMoonDirection)), 0.62);
    let moon = U.uMoonColor * U.uMoonEnergy * (0.16 + 1.1 * silver);
    let dark = vec3f(0.012, 0.024, 0.061) * (0.65 + 1.4 * U.uNightSkyEnergy);
    indirect += (dark + moon) * night * (0.32 + 0.68 * sky);
  }
  // The last collision of an oblique ray can be in a very dilute
  // fringe. Its first-order silver should survive, but the diffuse
  // orders need several more collisions to approach the same energy.
  let powder = (1.0 - exp(-4.3 * d)) * (1.0 - smoothstep(36.0, 172.0, filtered));
  let exposed = mix(0.16, 1.0, sky);
  let split = mix(0.79 + 0.31 * powder, 1.0, smoothstep(42.0, 164.0, filtered));
  // The sunlit faces carry the relief of a cloud field seen whole.
  // Weight them over the even skylight, most of all where grazing
  // light picks out the crests along the terminator.
  let relief = orbital * (1.2 + 1.2 * (1.0 - smoothstep(0.0, 0.30, sunMu)));
  let directed = (0.55 + 0.078 * smoothstep(0.30, 0.91, -mu)) * (1.0 + relief);
  let local = (1.0 - orbital) * (1.0 - night);
  let lowSun = 1.0 - smoothstep(0.02,0.44,sunMu);
  let rim = local * (0.25 + 0.75 * lowSun) * (0.54 + 0.46 * powder);
  let sunFace = direct * directed * (vec3f(1.0) + vec3f(0.115,0.048,-0.032) * rim);
  let lee = local * (1.0 - 0.6 * exposed) * (0.58 + 0.42 * lowSun);
  let skylight = indirect * (vec3f(1.0) - lee * vec3f(0.27,0.16,0.028));
  var lit = sunFace + skylight * (0.198 + 0.244 * exposed) * split * (1.0 - 0.35 * orbital);
  if (U.uInspect == 7) { lit = vec3f(bounce); }
  if (U.uInspect == 2) { lit = direct; }
  if (U.uInspect == 3) { lit = indirect; }
  if (U.uInspect == 0) {
    // A shallow humid layer lowers the contrast between distant
    // banks. Count only the part of the ray inside the troposphere.
    let throughAir = max(0.0, ts - t0);
    // A camera above the atmosphere already looks through the whole
    // column once. The slant path inside the shell is not more haze.
    let veil = (1.0 - exp(-0.000018 * throughAir)) * (1.0 - night) * (1.0 - 0.9 * orbital);
    let air = irradiance * (0.72 * light + vec3f(0.054, 0.091, 0.142))
      + solar * (0.053 + 0.048 * min(2.0, beam));
    lit = mix(lit, air, veil * 0.74);
  }
  return lit * U.uCloudTint;
}

fn shadeMoment(rd: vec3f, ts: f32, t0: f32, d: f32) -> vec3f {
  let q = U.uCloudMat * (U.uCameraLocal + rd * ts);
  let scale = U.uLightOrigin.w;
  let u = ts / max(scale, 0.01);
  let dt = min(4.20 + ts * 0.002070 + 0.007650 * max(0.0, ts - 20100.0),
    69.0 + min(820.0, 0.76 * ts * U.uPixelAngle)) * min(1.0, U.uShellDepth / 7000.0);
  let filtered = max(ts * U.uPixelAngle, 0.397 * dt);
  var probe = vec4f(0.0);
  if (scale > 0.0 && u < 13950.0) { probe = lookup(q, ts, scale); }
  var base = probe.r;
  var w: Column;
  if (scale <= 0.0 || u > 7120.0) {
    w = thermalWeather(q);
    let shape = encodeParcel(thermalShape(q, w, filtered));
    base = mix(base, shape, select(smoothstep(7120.0, 8880.0, u), 1.0, scale <= 0.0));
  }
  return scatterAt(rd, ts, t0, dt, filtered, d, base, w, probe);
}
// Preserve the ray's integration lattice across clear regions. Inside a
// linear spacing regime the sum of n samples is a geometric series.
// Stop before changing slope, including when a tile leaps past the
// 20.1 km knee or the footprint starts to limit the marching rate.
fn skipAir(t: f32, interval: f32, distance: f32, cell: f32, ceiling: f32, compact: f32) -> f32 {
  let fine = TRACE_CLOUD_SHADOW;
  let rising = select(0.002070, 0.009720, t >= 20100.0);
  let ray = 0.76 * U.uPixelAngle;
  var reach = min(distance, select(1.0e12, 20100.0 - t, t < 20100.0));
  var growth = rising;
  if (fine) {
    if (0.28 * cell >= 295.0) { return interval * floor(distance / interval); }
    growth *= 0.28;
    reach = min(reach, (295.0 - 0.28 * cell) / growth);
  } else {
    if (ray * t < 820.0) { reach = min(reach, 820.0 / ray - t); }
    let slope = select(ray, 0.0, ray * t >= 820.0);
    if (cell >= ceiling) {
      if (slope == 0.0) { return interval * floor(distance / interval); }
      growth = slope;
    } else if (rising > slope) {
      reach = min(reach, (ceiling - cell) / (rising - slope));
    }
  }
  if (reach < 2.0 * interval) { return interval; }
  let rate = growth * compact;
  let f = rate * (1.44269504 + rate * (-0.72134752 + 0.48089835 * rate));
  let n = floor(log2(1.0 + reach * rate / interval) / f);
  return interval * ((exp2(n * f) - 1.0) / rate);
}
`;

export function thermalMarchWGSL(deferred) {
  return /* wgsl */`
    let scale = U.uLightOrigin.w;
    var scatteredWeight = vec3f(0.0);
    var mean = vec3f(0.0);
    var variance = vec3f(0.0);
    var third = vec3f(0.0);
    var condensate = vec3f(0.0);
    var covariance = vec3f(0.0);
    let steep = sat(abs(dot(rd, ro)) / r0);
    var t = t0;
    let compact = min(1.0, U.uShellDepth / 7000.0);
    let fine = TRACE_CLOUD_SHADOW;
    var ranges = vec4f(0.0, 1.0e12, 0.0, 0.0);
    if (!fine && scale > 0.0 && !farBank && t1 < 274000.0) {
      let dims = vec2u(${tileColumns}u, ${tileRows}u);
      let tile = min(dims - 1u, vec2u(vUv * vec2f(dims)));
      ranges = tThermalBounds[tile.y * dims.x + tile.x];
    }
    for (var i = 0; i < 8192; i++) {
      if (t > ranges.y || ranges.x > ranges.y) { break; }
      if (t >= t1) {
        if (!farBank) { break; }
        farBank = false;
        t = inner.y;
        t1 = farEnd;
      }
      let pixelWidth = max(t * U.uPixelAngle, 0.3);
      let cell = 4.20 + 0.002070 * t + 0.007650 * max(0.0, t - 20100.0);
      let spacingCap = 69.0 + min(0.76 * pixelWidth, 820.0)
         + (1.0 - steep) * 290.0 * smoothstep(95000.0, 230000.0, span);
      let segment = min(cell, spacingCap);
      let interval = select(segment, min(295.0, 0.28 * cell), fine) * compact;
      let dt = min(interval, t1 - t);
      let seek = max(ranges.x, select(0.0, ranges.w, t > ranges.z));
      if (t + 3.0 * interval < seek) {
        t += skipAir(t, interval, seek - t, cell, spacingCap, compact);
        continue;
      }
      let jitter = select(0.065 * smoothstep(2600.0, 6800.0, t) * (1.0 - smoothstep(52000.0, 136000.0, t))
        + 0.042 * smoothstep(27000.0, 84000.0, t), 0.0, fine);
      let ts = t + (0.50 + (rayPhase - 0.5) * jitter) * dt;
      let p = ro + rd * ts;
      let q = U.uCloudMat * p;
      let r = length(p);
      let filtered = max(pixelWidth, 0.397 * interval);
      let distant = smoothstep(10700.0, 15400.0, ts / max(scale, 0.01));
      var probe = vec4f(0.0);
      var base = 0.0;
      if (scale > 0.0 && distant < 1.0) {
        probe = lookup(q, ts, scale);
        base = probe.r;
      }
      var w: Column;
      var gapColumn = 0.0;
      var clearance = 0.0;
      var belowBase = false;
      var thickness = 0.54;
      // Beyond the middle grid, leave the large voxels for lighting
      // and empty-space traversal. They do not describe the profile of
      // the updraft accurately enough to decide which lobes survive.
      let query = smoothstep(7120.0, 8880.0, ts / max(scale, 0.01));
      if (scale <= 0.0 || distant > 0.0 || fine || (query > 0.0 && base > 0.210)) {
        w = thermalWeather(q);
        let alt = r - U.uShellBase - w.bounds.x;
        belowBase = alt < 0.0;
        thickness = min(0.69, w.bounds.y);
        gapColumn = layerGap(alt, w);
        var shape = 0.0;
        if (gapColumn < 475.0 || fine) {
          let field = thermalShape(q, w, filtered);
          shape = encodeParcel(field);
          clearance = max(0.0, -field - 332.0) * query;
        }
        base = mix(base, shape, select(query, 1.0, fine || scale <= 0.0));
      }
      let d = vapourInColumn(q, base, filtered, w);
      let gap = max(0.0, (0.5 - base) * 1344.0 - 208.0 - min(143.0, filtered * 0.64));
      // Jump an integral number of the same view intervals. Stretching
      // the next sample to cover empty space also stretches every sample
      // behind it out of phase with neighbouring rays and stripes the rim.
      if (d <= 0.00015) {
        // Shape distances are measured in the unstretched updraft.
        // On a thin atmosphere the field can change by many metres along
        // one vertical metre of the ray. A skip measured in field units
        // would leap through the leading edge and stripe the lit face.
        let zScale = thickness * (U.uShellDepth / 11000.0);
        let vertical = abs(dot(rd, p)) / r;
        let rate = zScale / max(zScale, vertical + 0.15);
        // The field is displaced noise, not a distance transform. Across
        // a cleft it rises two to three metres per metre travelled, and
        // the folds condense some way outside its zero level. Leap only
        // the clearance that slope guarantees. A longer stride clears a
        // narrow tower from one camera position and not from the next,
        // so the far crests boil as the viewer flies towards them.
        let metric = max(gap * 0.245, (clearance - 62.0) * 0.24) * rate;
        let reach = min(max(metric, gapColumn * 0.525), 3560.0 * compact);
        let limit = select(reach, max(gap * 0.15 * rate, gapColumn * 0.18), fine);
        let empty = select(limit, 0.41 * gapColumn, belowBase);
        if (empty > 1.99 * interval) {
          t += skipAir(t, interval, empty, cell, spacingCap, compact);
          continue;
        }
      }
      if (d > 0.00015) {
        if (tFront < 0.0) { tFront = t; }
        // A wide footprint contains gaps as well as thick cores.
        // Average transmission over that cone, not just its density.
        let dilution = min(0.25 * filtered, 345.0) * U.uExtinction;
        let tau = d * U.uExtinction * dt / (1.0 + dilution);
        let ti = exp(-tau);
        let contribution = T * (1.0 - ti);
        if (ts < flashLimit) {
          let delta = (p - U.uFlash.xyz) / 2950.0;
          flashLight += contribution * vec3f(0.96, 1.34, 2.38) * U.uFlash.w * exp(-dot(delta, delta));
        }
        ${deferred ? '' : /* wgsl */`if (TRACE_CLOUD_SHADOW) {
          L += contribution * scatterAt(rd, ts, t0, dt, filtered, d, base, w, probe);
        } else `}{
          // Integrate opacity along the ray up to this point. Empty sky
          // preceding the first parcel contributes nothing. A clear
          // gap behind some vapour separates it from the next tower
          // in proportion to its opacity. Unlike a threshold on T, the
          // overlap stays smooth as a thin foreground passes the eye.
          let distantLight = smoothstep(7900.0, 11500.0, ts / max(scale, 0.01));
          let extent = max(0.0, weight * ts - weighted) / (1.0 + 0.062 * filtered);
          let frontShare = 1.0 - smoothstep(7.0, 38.0, extent);
          let tail = smoothstep(76.0, 184.0, extent);
          let part = contribution * (1.0 - distantLight);
          let take = vec3f(part * (1.0 - frontShare - tail), part * frontShare, part * tail + contribution * distantLight);
          // Weighted central moments stay well conditioned beyond orbit.
          let f = take / max(vec3f(1e-8), scatteredWeight + take);
          // Thick intervals scatter closer to their entry face. Use
          // the first moment of exponential extinction inside the step.
          let depth = ts - dt * (0.50 * tau) * inverseSqrt(36.0 + tau * tau);
          let offset = depth - mean;
          let mass = offset * offset * f * scatteredWeight;
          scatteredWeight += take;
          third += offset * (mass * (1.0 - 2.0 * f) - 3.0 * f * variance);
          variance += mass;
          condensate += f * (d - condensate);
          covariance += take * offset * (d - condensate);
          mean += f * offset;
        }
        weighted += contribution * ts;
        parallax += contribution / max(ts, 100.0);
        weight += contribution;
        T *= ti;
        tBack = ts;
        if (T < 0.004) { T = 0.0; break; }
      }
      t += dt;
    }
    if (!TRACE_CLOUD_SHADOW && weight > 1e-5) {
      // The two nodes and weights of the Gaussian quadrature rule
      // match all four moments. This keeps separated layers distinct.
      let c = 0.5 * third / max(variance, vec3f(0.00001));
      let h = sqrt(c * c + variance / max(scatteredWeight, vec3f(0.00001)));
      let a = clamp(mean + (c - h), vec3f(tFront), vec3f(tBack));
      let b = clamp(mean + (c + h), vec3f(tFront), vec3f(tBack));
      let f = 0.5 + 0.5 * c / max(h, vec3f(0.00001));
      // A node between two thin tendrils can fall into clear air.
      // Preserve the actual amount of water intercepted in the interval
      // and its first moment about the mean, even at those quadrature nodes.
      let slope = covariance / max(variance, vec3f(0.00001));
      for (var k = 0; k < 6; k++) {
        let j = k / 2;
        let share = scatteredWeight[j] * select(1.0 - f[j], f[j], (k & 1) == 0);
        if (share > 0.0001) {
          let ts = select(b[j], a[j], (k & 1) == 0);
          let water = clamp(condensate[j] + slope[j] * (ts - mean[j]), 0.16 * condensate[j], 1.0);
          ${deferred ? 'nodes[k] = vec3f(ts, share, water);' : 'L += share * shadeMoment(rd, ts, t0, water);'}
        }
      }
    }
`;
}

export const thermalStoreWGSL = /* wgsl */`
  }
  // Each layer holds one quadrature node (distance, opacity, water).
  // The spare components carry the two depth moments and flash energy.
  // Empty rays only write the range. Never read old nodes for those rays.
  if (weight > 0.0) {
    let aux = array<f32, 6>(weighted, parallax, flashLight.r, flashLight.g, flashLight.b, 0.0);
    for (var k = 0; k < 6; k++) {
      textureStore(rayNodes, vec2i(in.pos.xy), k, vec4f(nodes[k], aux[k]));
    }
  }
  return vec4f(tFront, tBack, T, select(weight, -1.0, hidden));
}
`;

export const thermalShadeWGSL = /* wgsl */`
    tFront = ray.x;
    tBack = ray.y;
    T = ray.z;
    weight = ray.w;
    if (weight > 0.0) {
      var aux: array<f32, 6>;
      for (var k = 0; k < 6; k++) {
        let node = textureLoad(rayNodes, vec2i(in.pos.xy), k + 1, 0);
        aux[k] = node.w;
        if (node.y > 0.0) { L += node.y * shadeMoment(rd, node.x, t0, node.z); }
      }
      weighted = aux[0];
      parallax = aux[1];
      flashLight = vec3f(aux[2], aux[3], aux[4]);
    }
`;

// A cycle of four offset rays visits every history sample. Trust a direct
// hit more than a bilinear estimate, and keep the latter for pixels where
// motion actually separates the old and new ray. Camera rotation alone
// does not shear a column of translucent water.
export const thermalResolveWGSL = /* wgsl */`
  if (U.uThermal > 0.0) {
    var old = sampleHistoryCatmullRom(uv, 0.0, 0.010);
    if (old.a < 0.0) { return spatial; }
    let displacement = max(length(cross(U.uDeckCameraDelta, rd)), 0.15 * length(U.uDeckCameraDelta));
    // The difference between the opacity-weighted depth and its
    // harmonic mean estimates the spread of motion within the ray.
    let segment = textureLoad(tCurrentAux, texelCoord(cell), 0).xyz * 1000.0;
    let meanDepth = segment.z;
    let spread = sqrt(max(0.0, 1.0 - distance / max(meanDepth, 1.0)));
    let shearFraction = clamp(0.34 + 1.55 * spread, 0.36, 1.0)
      * mix(1.0, clamp(5600.0 / max(distance, 5600.0), 0.04, 1.0), smoothstep(14100.0, 28400.0, distance));
    let parallax = shearFraction * displacement / max(distance, 100.0)
      * size.y / max(0.01, 2.0 * abs(U.uInvProjection[1][1]));
    let drift = smoothstep(0.12, 1.8, motion);
    let sweepRate = smoothstep(0.25, 4.0, parallax);
    // With no current coverage the fallback depth belongs to the clear
    // background. Reprojecting even a fraction of a bright old limb there
    // leaves a chain of isolated highlights behind a departing tower.
    let fringe = smoothstep(0.012, 0.39, max(hi.a, abs(old.a - spatial.a)));
    let changing = smoothstep(0.25, 2.1, parallax);
    let mismatchT = smoothstep(0.05, 0.5, abs(old.a - spatial.a));
    let lost = smoothstep(0.75, 0.995, spatial.a) * flying;
    let rapid = smoothstep(1.05, 4.0, motion);
    let background = smoothstep(0.03, 0.18, spatial.a - old.a);
    let unstable = max(lost * max(changing, mismatchT),
      fringe * max(changing, max(mismatchT, background) * rapid));
    let reveal = max(occluded, smoothstep(0.013, 0.08, travel * shearFraction));
    // Reconstruct the previous frame at this phase of the sparse ray
    // grid. Only feed back the change at the observed coordinates.
    let stride = vec2f(U.uCloudTexel.x, -U.uCloudTexel.y);
    var historyUv = uv;
    if (spread > 0.18 && parallax > 0.18 && segment.x > 0.0 && occluded == 0.0) {
      // A thin veil can move much faster than the tower visible through
      // it. Test each side of the depth distribution against the current
      // low-resolution estimate before feeding back image detail.
      let radius = min(0.94, spread);
      let near = max(segment.x, meanDepth * (1.0 - radius));
      let far = min(segment.y, meanDepth * (1.0 + radius));
      let scale = 1.0 / (sigma.ga + vec2f(0.026));
      let baseline = abs(textureSampleLevel(tHistory, sHistory, uv, 0).ga - spatial.ga) * scale;
      let loss = dot(baseline, baseline);
      var best = loss;
      for (var k = 0; k < 2; k++) {
        let v = U.uPrevLocalToView * (U.uDeckCameraDelta + U.uDeckDelta * (rd * select(near, far, k > 0)));
        let projected = U.uPrevProjection * vec4f(v, 1.0);
        let candidate = ndcToUv(projected.xy / max(projected.w, 1e-6));
        let check = textureSampleLevel(tHistory, sHistory, candidate, 0);
        let diff = abs(check.ga - spatial.ga) * scale;
        let error = dot(diff, diff) + 0.085;
        if (error < best && check.a >= 0.0 && length((candidate - uv) * size) < 9.0) {
          best = error;
          historyUv = candidate;
        }
      }
      let confidence = smoothstep(0.0, 1.3, loss - best)
        * smoothstep(0.18, 0.50, spread) * smoothstep(0.18, 0.84, parallax);
      historyUv = mix(uv, historyUv, confidence);
      old = sampleHistoryCatmullRom(historyUv, 0.0, 0.010);
      if (old.a < 0.0) { return spatial; }
    }
    let at = historyUv - stride * f;
    let x = vec2f(stride.x, 0.0);
    let y = vec2f(0.0, stride.y);
    let p0 = textureSampleLevel(tHistory, sHistory, at, 0);
    let p1 = textureSampleLevel(tHistory, sHistory, at + x, 0);
    let p2 = textureSampleLevel(tHistory, sHistory, at + y, 0);
    let p3 = textureSampleLevel(tHistory, sHistory, at + stride, 0);
    let predicted = mix(mix(p0, p1, f.x), mix(p2, p3, f.x), f.y);
    let usable = step(0.0, min(min(p0.a, p1.a), min(p2.a, p3.a)));
    let support = bundle / max(0.001, bundleWeight);
    let impulse = (nearest - m1) / (sigma + vec4f(0.015));
    let isolated = smoothstep(1.43, 2.69, max(abs(impulse.g), abs(impulse.a)));
    let residual = old - predicted;
    let keep = usable * (1.0 - 0.43 * sweepRate);
    let footprint = mix(spatial + keep * residual, support, 0.059 + 0.68 * isolated);
    let padding = (0.18 * sigma + vec4f(0.004)) * (1.0 - reveal);
    let extent = sigma * (2.65 - 0.88 * sweepRate - 0.55 * reveal);
    let low = max(lo - padding, m1 - extent - padding);
    let highBound = min(hi + padding, m1 + extent + padding);
    let bounded = clamp(old, low, highBound);
    let conflict = abs(bounded - old) / (sigma + vec4f(0.045));
    let mismatch = smoothstep(0.8, 2.4, max(conflict.g, conflict.a));
    let reject = max(mismatch * (0.2 + 0.8 * max(sweepRate, rapid)), reveal);
    let share = mix(old, bounded, max(0.049 + max(0.79 * sweepRate, 0.951 * fringe * rapid), reject));
    // A window can open between two opaque towers without the total
    // transmission changing. Compare at the phase of the current ray,
    // where a highlight that belonged to the nearer tower has no support.
    // A remote background barely moves even as a close wisp departs.
    // In the flight layer count that relative displacement as well.
    let passing = (1.0 - high) * smoothstep(2.5, 11.0, length(U.uDeckCameraDelta));
    let translating = max(passing, flying * smoothstep(0.08, 0.85, motion));
    let error = abs(predicted.g - spatial.g) / (0.008 + sigma.g);
    let replace = translating * smoothstep(0.10, 0.76, error);
    let rate = mix(0.066, 0.153, drift) + 0.16 * sweepRate;
    let instant = mix(spatial, support, 0.64);
    let movingRay = mix(footprint, instant, max(reject, max(0.48 * sweepRate, replace * 0.72)));
    let settled = mix(share, movingRay, max(mix(rate, 0.94, replace), 0.78 * reject));
    let resolved = mix(settled, instant, unstable);
    let isolatedSky = flying * smoothstep(0.22, 0.68, lo.a);
    let result = mix(resolved, clamp(resolved, lo, hi), max(isolatedSky, translating));
    return vec4f(max(result.rgb, vec3f(0.0)), clamp(result.a, 0.0, 1.0));
  }
`;
