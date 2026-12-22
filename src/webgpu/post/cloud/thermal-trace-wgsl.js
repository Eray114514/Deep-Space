// The cloud pass shares ray generation, atmospheric transport, eclipses,
// scene depth, shafts, precipitation and temporal reprojection between models.
import {
  fillSize, horizonPitch, leapFirst, leapSide, sightColumns, sightFirst, sightRows, solarStep, solarWidth, tileColumns, tileRows,
} from './thermal-volume.js';

export const solarLookupWGSL = /* wgsl */`
@group(0) @binding(25) var tSolarBeam: texture_3d<f32>;

fn solarTail(q: vec3f, t: f32, cached: f32) -> f32 {
  let scale = U.uSolarOrigin.w;
  let reach = t / max(scale, 0.001);
  if (scale <= 0.0 || reach > 10800.0) { return cached; }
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

// The depth towards either star, with the water near the point met along s and
// what lies farther on in the way of each.
fn localShadow(q: vec3f, s: vec3f, t: f32, d: f32, scale: f32, width: f32, adjust: f32, w: Column) -> vec2f {
  let u = t / scale;
  let outside = smoothstep(7120.0, 8880.0, u);
  var depths = vec2f(0.0);
  if (outside < 1.0) {
    var depth = 0.0;
    // Match the near water along the light ray before using the
    // integrated column. The intervals widen with the ray footprint.
    var distance = 0.0;
    var step = 9.0;
    for (var i = 0; i < 6; i++) {
      let x = distance + 0.5 * step;
      let v = q + s * x;
      let fw = max(width, step * 0.21);
      let field = lookup(v, t + x, scale).r + adjust * (1.0 - smoothstep(12.0, 250.0, x));
      depth += step * U.uExtinction * vapourInColumn(v, field, fw, w);
      distance += step;
      if (depth > 90.0) { break; }
      step = min(235.0, step * 2.10);
    }
    let rest = lookup(q + s * distance, t + distance, scale);
    depths = depth + vec2f(solarTail(q + s * distance, t, tauFromGrid(rest.b)), tauFromGrid(rest.g));
  }
  if (outside > 0.0) {
    // At the last grid transition the eye already sees the analytic
    // silhouette. Follow it on the short segment facing the light too.
    let a = q + s * 40.0;
    let b = q + s * 162.0;
    let first = vapourInColumn(a, encodeParcel(thermalShape(a, w, width)), width, w);
    let next = vapourInColumn(b, encodeParcel(thermalShape(b, w, max(width, 10.0))), max(width, 10.0), w);
    let rest = lookup(q + s * 278.0, t + 278.0, scale);
    let tails = vec2f(solarTail(q + s * 278.0, t, tauFromGrid(rest.b)), tauFromGrid(rest.g));
    depths = mix(depths, (15.0 * d + 77.0 * first + 186.0 * next) * U.uExtinction + tails, outside);
  }
  return depths;
}

// Integrate outward with a widening cone. Reuse the weather column
// for the short segments and consult the next column across a cloud gap.
fn lightCone(origin: vec3f, dir: vec3f, w: Column, d: f32, width: f32) -> f32 {
  var tau = 14.0 * d;
  let length = vec4f(58.0, 164.0, 475.0, 1200.0);
  let sampleAt = vec4f(39.0, 137.0, 416.0, 1170.0);
  for (var j = 0; j < 4; j++) {
    let v = origin + dir * sampleAt[j];
    let span = length[j];
    let fw = max(width, 0.17 * span);
    var weather = w;
    if (j == 3) { weather = thermalWeather(v); }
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

fn daylightOrders(tau: f32, mu: f32, beam: f32, aperture: f32) -> vec2f {
  let through = exp(-tau * vec4f(1.0, 0.33, 0.095, 0.032));
  let direct = through.x * beam;
  let scattered = dot(through.yzw, vec3f(0.27 + 0.043 * mu, 0.155, 0.07));
  let relief = mix(1.0, 0.36 + 0.46 * aperture, smoothstep(0.08, 0.85, -mu));
  return relief * vec2f(direct, scattered);
}

// Sunlight after dozens of collisions. It came in at the top of the cloud, where a
// low sun is paler, and mixed with the light of the sky on its way: under a thick
// cloud the evening is grey. Only towards the sun some of the glow is left.
fn throughCloud(sunlight: vec3f, light: vec3f, sunMu: f32, mu: f32) -> vec3f {
  let luma = vec3f(0.2126, 0.7152, 0.0722);
  let grey = mix(vec3f(1.0), light / max(dot(light, luma), 1e-7), 0.5);
  let low = 1.0 - smoothstep(0.17, 0.45, sunMu);
  return mix(sunlight, dot(sunlight, luma) * grey, low * (1.0 - 0.85 * smoothstep(0.55, 0.985, mu)));
}

// What a level sheet takes of the light of a star, against a cloud that faces it.
fn levelShare(sheet: f32, starMu: f32) -> f32 {
  return 1.0 - sheet * (1.0 - sat(0.3 + 1.9 * starMu)) * smoothstep(-0.02, 0.05, starMu);
}

// Only the amount of scattered light depends on how the column was
// integrated. Surface positions and the illumination model are shared.
fn scatterAt(rd: vec3f, ts: f32, dt: f32, filtered: f32, d: f32, base: f32,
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
  // The raised sheet lies level: a low sun spreads its light along it, until it has
  // set and shines on the underside.
  var sheet = 0.0;
  if (h > 0.24) { sheet = sheetShare(11000.0 * (h - w.bounds.x / U.uShellDepth), w); }
  let solar = irradiance * sunAt(p, sunDirection) * (ecl * levelShare(sheet, sunMu));
  var extra = vec3f(0.0);
  if (binary) {
    let visible = select(1.0, eclipseVisibility(p, sunDirection1), eclipsing);
    extra = irradiance1 * sunAt(p, sunDirection1) * (visible * levelShare(sheet, dot(up, sunDirection1)));
  }
  let paired = any(extra > 0.004 * solar);
  // Seen from within a few hundred metres of water, two stars close together in
  // the sky are one lamp. It stands between them, nearer the brighter.
  let together = dot(s, s2) > 0.94;
  let sunward = select(s, normalize(s * (solar.g + 1e-6) + s2 * extra.g), paired && together);
  let night = nightShare(max(sunMu, select(-1.0, dot(up, sunDirection1), binary)));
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
        depth += step * vapourInColumn(v, lookup(v, ts + x, scale).r, fw, w);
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
      let depths = localShadow(q, sunward, ts, d, scale, filtered, base - probe.r, w);
      tau = depths.x;
      tau2 = depths.y;
      if (paired && !together) {
        tau2 = localShadow(q, s2, ts, d, scale, filtered, base - probe.r, w).y;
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
    // Where the light cones below decide alone, its result would not show.
    var shell = 0.0;
    if (filtered > 75.0) { shell = thermalShape(surface + s * reach, w, max(52.0, filtered)); }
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
        let cone = lightCone(surface, sunward, w, d, filtered);
        beyond = mix(beyond, cone, detail);
      }
      openSky = mix(openSky, exp(-0.33 * cap), detail);
    }

    tau = mix(tau, beyond + canopy, amount);
    // Distant unresolved columns share the large-scale coverage.
    // Let light from a second star escape the primary penumbra.
    let alignment = smoothstep(0.84, 1.0, dot(s, s2));
    var other = beyond;
    if (paired && !together && filtered < 97.0) {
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
  let primary = daylightOrders(tau, mu, beam, sky);
  let light = skyLight(max(0.0, r - U.uGroundR), up) * mix(0.18, 1.0, ecl);
  var diffuseSun = throughCloud(solar, light, sunMu, mu);
  var direct = solar * primary.x;
  var indirect = mix(diffuseSun, solar, exp(-0.05 * tau)) * primary.y;
  // By day the diffuse orders of the sun light the base of a thick cloud. After
  // sunset there is only the sky, and a good part of it still comes through.
  let after = 1.0 - smoothstep(-0.03, 0.10, sunMu);
  indirect += light * (0.098 + 0.78 * sky + 0.16 * h + 0.28 * open + 0.42 * after * (1.0 - sky));
  if (binary) {
    let orders = daylightOrders(tau2, mu1, beam2, sky);
    let softened = throughCloud(extra, light, dot(up, sunDirection1), mu1);
    direct += extra * orders.x;
    indirect += mix(softened, extra, exp(-0.05 * tau2)) * orders.y;
    diffuseSun += softened;
  }
  // Light transported by droplets broadens over neighbouring faces in
  // shadow. An already irradiated surface scatters less additional light.
  let shelter = 1.0 - 0.76 * sat(sky + 0.78 * primary.y);
  indirect += shelter * (0.142 * diffuseSun * bounce + 0.195 * diffusion * light);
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
  let directed = 0.55 + 0.078 * smoothstep(0.30, 0.91, -mu);
  let local = 1.0 - night;
  let lowSun = 1.0 - smoothstep(0.02,0.44,sunMu);
  let rim = local * (0.25 + 0.75 * lowSun) * (0.54 + 0.46 * powder);
  let sunFace = direct * directed * (vec3f(1.0) + vec3f(0.115,0.048,-0.032) * rim);
  let lee = local * (1.0 - 0.6 * exposed) * (0.58 + 0.42 * lowSun);
  // In the evening the glow all around the horizon takes the green out of it.
  let skylight = indirect * (vec3f(1.0) - lee * mix(vec3f(0.27,0.16,0.028), vec3f(0.2,0.185,0.01), lowSun));
  var lit = sunFace + skylight * (0.198 + 0.244 * exposed) * split;
  // Between broken clouds the sunny ground lights their undersides from below.
  // With the blue of the sky alone they would be darker than the sky itself.
  let height = 11000.0 * (h - w.bounds.x / U.uShellDepth);
  let ground = 0.024 * (1.0 - 0.9 * min(1.0, w.bounds.w)) * (1.0 - smoothstep(100.0, 1700.0, height)) * (1.0 - 0.6 * sky);
  lit += (solar * max(sunMu, 0.0) + extra * max(dot(up, sunDirection1), 0.0)) * vec3f(1.0, 0.97, 0.88) * ground;
  if (U.uInspect == 7) { lit = vec3f(bounce); }
  if (U.uInspect == 2) { lit = direct; }
  if (U.uInspect == 3) { lit = indirect; }
  return lit * U.uCloudTint;
}

fn shadeMoment(rd: vec3f, ts: f32, d: f32) -> vec3f {
  let q = U.uCloudMat * (U.uCameraLocal + rd * ts);
  let scale = U.uLightOrigin.w;
  let u = ts / max(scale, 0.01);
  let dt = min(4.20 + ts * 0.002070 + 0.007650 * max(0.0, ts - 20100.0),
    69.0 + min(820.0, 0.76 * ts * U.uPixelAngle)) * min(1.0, U.uShellDepth / 7000.0);
  let filtered = max(ts * U.uPixelAngle, 0.397 * dt);
  var probe = vec4f(0.0);
  if (scale > 0.0 && u < 13950.0) { probe = lookup(q, ts, scale); }
  var base = probe.r;
  let w = thermalWeather(q);
  if (scale <= 0.0 || u > 7120.0) {
    let shape = encodeParcel(thermalShape(q, w, filtered));
    base = mix(base, shape, select(smoothstep(7120.0, 8880.0, u), 1.0, scale <= 0.0));
  }
  return scatterAt(rd, ts, dt, filtered, d, base, w, probe);
}
// Light in the midst of a cloud. After some dozens of collisions it has lost its
// direction and fades steadily from the top of the cloud down to its base, only a
// little stronger from above. Not far under the top a star still shows as a glow.
fn lightWithin(rd: vec3f, ts: f32, water: f32) -> vec3f {
  let p = U.uCameraLocal + rd * ts;
  let q = U.uCloudMat * p;
  let r = length(p);
  let up = p / r;
  let probe = lookup(q, ts, U.uLightOrigin.w);
  let below = 0.67 + 0.06 * U.uExtinction * max(0.0, r - U.uShellBase - thermalWeather(q).bounds.x);
  let eclipsing = U.uLocalOccluderCount > 0 || U.uEclipseEnabled >= 0.5;
  let star = normalize(U.uSunDirection0);
  let star1 = normalize(U.uSunDirection1);
  let high = max(dot(up, star), 0.0);
  let depth = tauFromGrid(probe.b);
  let ecl = select(1.0, eclipseVisibility(p, star), eclipsing);
  let sun = U.uSunColor0 * U.uSunEnergy0 * U.uRadianceScale * sunAt(p, star) * ecl;
  let skylight = skyLight(max(0.0, r - U.uGroundR), up) * mix(0.18, 1.0, ecl);
  var light = throughCloud(sun, skylight, dot(up, star), dot(rd, star))
      * (0.36 * max(high, 0.2) * below / (below + 0.67 + 0.11 * depth * max(high, 0.12)))
    + sun * (0.15 * hgPhase(dot(rd, star), 0.8) * exp(-0.11 * depth));
  if (U.uSunEnergy1 > 0.001) {
    let high1 = max(dot(up, star1), 0.0);
    let depth1 = tauFromGrid(probe.g);
    let sun1 = U.uSunColor1 * U.uSunEnergy1 * U.uRadianceScale * sunAt(p, star1)
      * select(1.0, eclipseVisibility(p, star1), eclipsing);
    light += throughCloud(sun1, skylight, dot(up, star1), dot(rd, star1))
        * (0.36 * max(high1, 0.2) * below / (below + 0.67 + 0.11 * depth1 * max(high1, 0.12)))
      + sun1 * (0.15 * hgPhase(dot(rd, star1), 0.8) * exp(-0.11 * depth1));
  }
  let roof = 0.33 * -log(max(probe.a, 0.004));
  light += skylight * (0.5 * below / (below + 0.67 + roof));
  let night = nightShare(max(dot(up, star), select(-1.0, dot(up, star1), U.uSunEnergy1 > 0.001)));
  light += (vec3f(0.006, 0.012, 0.03) * (0.65 + 1.4 * U.uNightSkyEnergy) + U.uMoonColor * (0.08 * U.uMoonEnergy)) * night;
  // What drifts past the eye are thicker and thinner billows, drawn out by the wind.
  let drawn = cloudRotate1(q * vec3f(0.6, 1.0, 0.6));
  let close = textureSampleLevel(uDetailNoise, sDetailNoise, drawn / 118.0, 0.0);
  let far = textureSampleLevel(uDetailNoise, sDetailNoise, drawn / 610.0 + 0.04 * close.gbr, 0.0);
  let billow = mix(close.g + 0.5 * close.b, far.g + 0.5 * far.b, smoothstep(14.0, 70.0, ts)) - 0.74;
  return light * U.uCloudTint * (1.0 + 0.34 * dot(rd, up)) * (1.0 + 0.8 * billow) * mix(1.18, 0.86, smoothstep(0.08, 0.8, water));
}
// Metres ahead without cloud, from the blocks of the outermost grid and, where
// the eye no longer makes out what is smaller than those, from its voxels.
fn leapAt(q: vec3f, dir: vec3f, t: f32, scale: f32) -> f32 {
  let size = ${2 * horizonPitch}.0 * scale;
  if (t > ${0.44 * leapSide} * size) { return 0.0; }
  let at = floor(q / size);
  let block = (vec3i(at) % ${leapSide} + ${leapSide}) % ${leapSide};
  let slot = (block.z * ${leapSide} + block.y) * ${leapSide} + block.x;
  let known = u32(tThermalBounds[${leapFirst} + slot / 4][slot % 4]);
  if (known > 1u && known < 16u) { return size * f32(known - 1u); }
  if (t < 9000.0 * scale) { return 0.0; }
  var low = at * size;
  var side = size;
  if (known >= 16u) {
    side = 0.5 * size;
    let half = min(vec3f(1.0), floor((q - low) / side));
    if (((known >> (4u + u32(half.x + 2.0 * half.y + 4.0 * half.z))) & 1u) > 0u) { return 0.0; }
    low += half * side;
  }
  let away = select(low - q, low + side - q, dir > vec3f(0.0)) / select(min(dir, vec3f(-1e-6)), max(dir, vec3f(1e-6)), dir > vec3f(0.0));
  return max(0.1, min(away.x, min(away.y, away.z)));
}
// About where vapourInColumn() finds the first droplets in the encoded field.
const CONDENSED: f32 = 0.39;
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
    if (0.28 * cell >= 295.0) { return interval * max(1.0, floor(distance / interval)); }
    growth *= 0.28;
    reach = min(reach, (295.0 - 0.28 * cell) / growth);
  } else {
    if (ray * t < 820.0) { reach = min(reach, 820.0 / ray - t); }
    let slope = select(ray, 0.0, ray * t >= 820.0);
    if (cell >= ceiling) {
      if (slope == 0.0) { return interval * max(1.0, floor(distance / interval)); }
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
    ${deferred ? /* wgsl */`if (farShare(t0, r0) >= 1.0) {
      t1 = t0;
      farBank = false;
    }` : ''}
    let scale = U.uLightOrigin.w;
    var scatteredWeight = vec3f(0.0);
    var mean = vec3f(0.0);
    var variance = vec3f(0.0);
    var third = vec3f(0.0);
    var condensate = vec3f(0.0);
    var covariance = vec3f(0.0);
    let steep = sat(abs(dot(rd, ro)) / r0);
    var t = t0;
    var clear = true;
    // The field at the last sample, while that lies one step back.
    var before = -1.0;
    // How far the ray is known to be clear, where to go back to if a stride has
    // reached past that, and the last distance to cloud with its place.
    var known = t0;
    var retreat = t0;
    var last = vec2f(0.0, -1.0);
    // While the ray looks for the edge of the cloud it has run into: how often it
    // still may, a place inside and one outside, and the water found at the first.
    var halvings = 0;
    var edge = vec2f(0.0);
    var found = 0.0;
    // The weather where the ray last asked for it. It hardly changes within a
    // few hundred metres.
    var w: Column;
    var asked = -1.0e9;
    let compact = min(1.0, U.uShellDepth / 7000.0);
    let fine = TRACE_CLOUD_SHADOW;
    let course = U.uCloudMat * rd;
    var ranges = vec4f(0.0, 1.0e12, 0.0, 0.0);
    if (!fine && scale > 0.0 && !farBank && t1 < 274000.0) {
      let dims = vec2u(${tileColumns}u, ${tileRows}u);
      let tile = min(dims - 1u, vec2u(vUv * vec2f(dims)));
      ranges = tThermalBounds[tile.y * dims.x + tile.x];
    }
    // And from where to where there was nothing in the last frame.
    var seen = vec2f(0.0);
    if (!fine) {
      let dims = vec2u(${sightColumns}u, ${sightRows}u);
      let block = min(dims - 1u, vec2u(vUv * vec2f(dims)));
      let place = block.y * dims.x + block.x;
      let pair = tThermalBounds[${sightFirst}u + place / 2u];
      seen = select(pair.xy, pair.zw, (place & 1u) == 1u);
    }
    for (var i = 0; i < 8192; i++) {
      // Cross what is known to be empty first. The rays of a group take each turn
      // of the outer loop together, and it costs them all one look at the field.
      var ready = false;
      var pixelWidth = 0.0;
      var cell = 0.0;
      var spacingCap = 0.0;
      var interval = 0.0;
      var dt = 0.0;
      var ts = 0.0;
      for (var j = 0; j < 1024 && !ready; j++) {
        if (t > ranges.y || ranges.x > ranges.y) { break; }
        if (t >= t1) {
          if (!farBank) { break; }
          farBank = false;
          t = inner.y;
          t1 = farEnd;
          known = t;
          retreat = t;
        }
        pixelWidth = max(t * U.uPixelAngle, 0.3);
        cell = 4.20 + 0.002070 * t + 0.007650 * max(0.0, t - 20100.0);
        spacingCap = 69.0 + min(0.76 * pixelWidth, 820.0)
          + (1.0 - steep) * 290.0 * smoothstep(95000.0, 230000.0, span);
        let segment = min(cell, spacingCap);
        interval = select(segment, min(295.0, 0.28 * cell), fine) * compact;
        dt = min(interval, t1 - t);
        let seek = max(max(ranges.x, select(0.0, ranges.w, t > ranges.z)), select(0.0, seen.y, t >= seen.x));
        if (t + 3.0 * interval < seek) {
          t += skipAir(t, interval, seek - t, cell, spacingCap, compact);
          known = t;
          retreat = t;
          continue;
        }
        let jitter = select(0.065 * smoothstep(2600.0, 6800.0, t) * (1.0 - smoothstep(52000.0, 136000.0, t))
          + 0.042 * smoothstep(27000.0, 84000.0, t), 0.0, fine);
        ts = t + (0.50 + (rayPhase - 0.5) * jitter) * dt;
        var leap = 0.0;
        if (scale > 0.0 && !fine) { leap = leapAt(U.uCloudMat * (ro + rd * ts), course, ts, scale); }
        ready = leap <= 0.0;
        if (!ready) {
          known = ts + leap;
          t += skipAir(t, interval, leap + 0.5 * interval, cell, spacingCap, compact);
          retreat = t;
          clear = true;
          before = -1.0;
        }
      }
      if (!ready) { break; }
      let at = select(ts, 0.5 * (edge.x + edge.y), halvings > 0);
      let p = ro + rd * at;
      let q = U.uCloudMat * p;
      let r = length(p);
      let filtered = max(pixelWidth, 0.397 * interval);
      let distant = smoothstep(10700.0, 15400.0, at / max(scale, 0.01));
      var probe = vec4f(0.0);
      var base = 0.0;
      if (scale > 0.0 && distant < 1.0) {
        probe = lookup(q, at, scale);
        base = probe.r;
      }
      let stale = abs(at - asked) > select(min(400.0, 0.02 * at), 0.0, fine);
      var gapColumn = 0.0;
      var clearance = 0.0;
      var belowBase = false;
      var thickness = 0.54;
      var fair = 0.0;
      // Beyond the middle grid, leave the large voxels for lighting
      // and empty-space traversal. They do not describe the profile of
      // the updraft accurately enough to decide which lobes survive.
      let query = smoothstep(7120.0, 8880.0, at / max(scale, 0.01));
      if (scale <= 0.0 || distant > 0.0 || fine || (query > 0.0 && base > 0.210)) {
        if (stale) { w = thermalWeather(q); asked = at; }
        let alt = r - U.uShellBase - w.bounds.x;
        belowBase = alt < 0.0;
        fair = fairShare(w);
        thickness = min(0.69, mix(w.bounds.y, fairStretch(w), fair));
        gapColumn = layerGap(alt, w);
        var shape = 0.0;
        if (gapColumn < 475.0 || fine) {
          let field = thermalShape(q, w, filtered);
          shape = encodeParcel(field);
          clearance = max(0.0, -gParent - 425.0) * query;
        }
        base = mix(base, shape, select(query, 1.0, fine || scale <= 0.0));
      }
      // A cached field carries only the updraft, not its weather. Air too dry
      // for vapourInColumn() to look at does without.
      if (stale && asked != at && base > 0.19) { w = thermalWeather(q); asked = at; }
      var d = vapourInColumn(q, base, filtered, w);
      var front = t;
      let halving = halvings > 0;
      if (halving) {
        edge = select(vec2f(edge.x, at), vec2f(at, edge.y), d > 0.00015);
        halvings = select(halvings - 1, 0, edge.x - edge.y <= pixelWidth);
        if (halvings > 0) { continue; }
        front = edge.x;
        d = found;
      }
      let gap = max(0.0, (0.5 - base) * 1344.0 - 208.0 - min(143.0, filtered * 0.64));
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
      // so the far crests boil as the viewer flies towards them. Before
      // the clefts are cut it is known farther out. The walls of a sheet
      // are steeper than those of free clouds: longer strides comb its crests.
      let metric = max(gap * 0.245, clearance * (0.2 + 0.2 * fair)) * rate;
      let reach = min(max(metric, gapColumn * 0.525), 3560.0 * compact);
      let limit = select(reach, max(gap * 0.15 * rate, gapColumn * 0.18), fine);
      let around = select(0.0, select(limit, 0.41 * gapColumn, belowBase), d <= 0.00015);
      // The distance to cloud holds to both sides. A stride may be as long as the
      // clear stretches at its two ends together. If they do not meet, go back.
      if (clear && !halving && t > retreat + 0.1 * interval && ts - around > known + 0.6 * interval) {
        last = vec2f(ts, around);
        t = retreat;
        continue;
      }
      // Jump an integral number of the same view intervals. Stretching
      // the next sample to cover empty space also stretches every sample
      // behind it out of phase with neighbouring rays and stripes the rim.
      if (d <= 0.00015) {
        var empty = around;
        if (gapColumn >= 475.0 && !fine) { empty = max(empty, clearRun(q, dot(rd, p) / r)); }
        clear = true;
        known = ts + empty;
        var stride = empty;
        if (query >= 1.0 && !fine) {
          let fall = select(0.3, clamp((last.y - around) / (ts - last.x), -0.3, 1.0), last.y >= 0.0);
          stride = max(empty, 1.9 * around / (1.0 + fall));
        }
        last = vec2f(ts, around);
        if (stride > 1.99 * interval) {
          retreat = t + skipAir(t, interval, empty, cell, spacingCap, compact);
          t += skipAir(t, interval, stride, cell, spacingCap, compact);
          before = -1.0;
          continue;
        }
        before = base;
      } else {
        // A far step spans several pixels. Neighbouring rays share its
        // lattice, so light taken at the sample itself draws the steps
        // across a slope like the grain of wood. Find where the ray enters.
        let entering = clear && !halving && !fine;
        if (entering && query >= 1.0) {
          front = ts;
          if (ts - known > pixelWidth) {
            halvings = 5;
            edge = vec2f(ts, known);
            found = d;
            continue;
          }
        } else if (entering && before >= 0.0 && before < CONDENSED && base > before) {
          // The nearer field is even enough to read the crossing off two samples.
          front = ts - dt * sat((base - CONDENSED) / (base - before));
        }
        clear = false;
        let chord = t + dt - front;
        if (tFront < 0.0) { tFront = min(t, front); }
        // A wide footprint contains gaps as well as thick cores.
        // Average transmission over that cone, not just its density.
        let dilution = min(0.25 * filtered, 345.0) * U.uExtinction;
        let tau = d * U.uExtinction * chord / (1.0 + dilution);
        let ti = exp(-tau);
        let contribution = T * (1.0 - ti);
        if (ts < flashLimit) {
          let delta = (p - U.uFlash.xyz) / 2950.0;
          flashLight += contribution * vec3f(0.96, 1.34, 2.38) * U.uFlash.w * exp(-dot(delta, delta));
        }
        ${deferred ? '' : /* wgsl */`if (TRACE_CLOUD_SHADOW) {
          L += contribution * scatterAt(rd, ts, dt, filtered, d, base, w, probe);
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
          let depth = front + chord * (0.5 - 0.5 * tau * inverseSqrt(36.0 + tau * tau));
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
        last.y = -1.0;
        if (T < 0.004) { T = 0.0; break; }
      }
      t += dt;
      retreat = t;
    }
    if (!TRACE_CLOUD_SHADOW && weight > 1e-5) {
      // The two nodes and weights of the Gaussian quadrature rule
      // match all four moments. This keeps separated layers distinct.
      let c = 0.5 * third / max(variance, vec3f(0.00001));
      let h = sqrt(c * c + variance / max(scatteredWeight, vec3f(0.00001)));
      // Closer together than half a pixel is wide they see the same light.
      let one = h < 0.25 * U.uPixelAngle * mean;
      let a = clamp(mean + select(c - h, vec3f(0.0), one), vec3f(tFront), vec3f(tBack));
      let b = clamp(mean + (c + h), vec3f(tFront), vec3f(tBack));
      let f = select(0.5 + 0.5 * c / max(h, vec3f(0.00001)), vec3f(1.0), one);
      // A node between two thin tendrils can fall into clear air.
      // Preserve the actual amount of water intercepted in the interval
      // and its first moment about the mean, even at those quadrature nodes.
      let slope = covariance / max(variance, vec3f(0.00001));
      // Lighting a node costs the same whatever it adds. Leave out those that the
      // eye cannot tell are missing, and let the others make up for them. They
      // fade before they go: a line would show in fog where one is dropped.
      var shares: array<f32, 6>;
      var kept = 0.0;
      var count = 0;
      for (var k = 0; k < 6; k++) {
        let share = scatteredWeight[k / 2] * select(1.0 - f[k / 2], f[k / 2], (k & 1) == 0);
        shares[k] = share * smoothstep(0.05, 0.11, share / weight); kept += shares[k];
      }
      for (var k = 0; k < 6; k++) {
        let j = k / 2;
        let share = shares[k] * weight / kept;
        if (share > 0.0) {
          let ts = select(b[j], a[j], (k & 1) == 0);
          let water = clamp(condensate[j] + slope[j] * (ts - mean[j]), 0.16 * condensate[j], 1.0);
          ${deferred ? 'nodes[count] = vec3f(ts, share, water);\n          count++;' : 'L += share * shadeMoment(rd, ts, water);'}
        }
      }
    }
`;
}

export const thermalStoreWGSL = /* wgsl */`
  }
  // Each layer holds one quadrature node (distance, opacity, water).
  // The spare components carry the two depth moments and flash energy.
  // Empty rays only write the range. Never read old nodes for those rays. In place
  // of the nearest cloud they note, below zero, how far there is none.
  if (weight > 0.0) {
    let aux = array<f32, 6>(weighted, parallax, flashLight.r, flashLight.g, flashLight.b, 0.0);
    for (var k = 0; k < 6; k++) {
      textureStore(rayNodes, vec2i(in.pos.xy), k, vec4f(nodes[k], aux[k]));
    }
  }
  return vec4f(select(tFront, -max(1.0, t1), tFront < 0.0), tBack, T, select(weight, -1.0, hidden));
}
`;

export const thermalShadeWGSL = /* wgsl */`
    tFront = ray.x;
    tBack = ray.y;
    T = ray.z;
    weight = ray.w;
    if (weight > 0.0) {
      let within = select(0.0, 1.0 - smoothstep(3.0, 25.0, tFront), U.uLightOrigin.w > 0.0);
      var aux: array<f32, 6>;
      for (var k = 0; k < 6; k++) {
        let node = textureLoad(rayNodes, vec2i(in.pos.xy), k + 1, 0);
        aux[k] = node.w;
        if (node.y > 0.0) {
          let inner = within * (1.0 - smoothstep(90.0, 420.0, node.x));
          if (inner < 1.0) { L += node.y * (1.0 - inner) * shadeMoment(rd, node.x, node.z); }
          if (inner > 0.0) { L += node.y * inner * lightWithin(rd, node.x, node.z); }
        }
      }
      weighted = aux[0];
      parallax = aux[1];
      flashLight = vec3f(aux[2], aux[3], aux[4]);
    }
    far = farShare(t0, r0);
    if (far > 0.0) {
      let view = farView(rd, t0, t1);
      let share = far * view.opacity;
      if (weight <= 0.0) {
        tFront = view.range;
        tBack = view.range;
      }
      L = mix(L, view.opacity * view.light, far);
      T = mix(T, 1.0 - view.opacity, far);
      weight = (1.0 - far) * weight + share;
      weighted = (1.0 - far) * weighted + share * view.range;
      parallax = (1.0 - far) * parallax + share / max(view.range, 100.0);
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
