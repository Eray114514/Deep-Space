import { deckVeilWGSL } from './far-deck-wgsl.js';

// Thin high ice occupies a volume above the warm deck. Falling crystals
// inherit the trajectory of a feeder aloft. Wind changes along that path
// so a fan can curl away from its head and taper into separate fibres.
export const iceFieldWGSL = /* wgsl */`
fn icePlumes(point: vec3f, h: f32, width: f32, radius: f32) -> f32 {
  let n = normalize(point);
  let edge = smoothstep(0.65, 0.90, abs(n.y));
  let scale = radius / 60400.0;
  let lod = clamp(log2(max(1.0, width * (0.82 * 320.0 / 60400.0))), 0.0, 3.8);
  let guard = exp2(ceil(lod)) * (0.50 / 64.0);
  let z = 0.80 * clamp(h, guard, 1.0 - guard);
  var mass = 0.0;
  if (edge < 1.0) {
    let xy = weatherAtlasUV(n) * vec2f(round(scale * 5.94), scale * 3.14159265);
    mass = textureSampleLevel(uCells, sNoise, vec3f(xy + U.uParcelShift.zx, z), lod).g;
  }
  if (edge > 0.0) {
    let xy = n.xz * scale + U.uParcelShift.xy;
    mass = mix(mass, textureSampleLevel(uCells, sNoise, vec3f(xy, z), lod).g, edge);
  }
  return mass;
}

fn iceDensity(q: vec3f, h: f32, footprint: f32, potential: f32, ageStep: f32) -> f32 {
  let up = normalize(q);
  let east = safeZonal(up);
  let pole = cross(east, up);
  // Scale crystal travel and the parent cells together with the depth
  // of the atmosphere. A fixed horizontal fall distance makes every
  // filament span the sky when the ice layer is only a kilometre deep.
  let factor = clamp(11000.0 / U.uShellDepth, 1.0, 3.0);
  let radius = U.uShellBase * factor;
  let width = footprint * factor;
  let sheet = up * radius;
  let front = textureSampleLevel(uNoise, sNoise, cloudRotate2(sheet) / 282000.0, 0.0);
  let shear = textureSampleLevel(uNoise, sNoise, cloudRotate1(sheet) / 109000.0
    + 0.16 * (front.bag - 0.5), 1.0);
  let veil = smoothstep(0.35, 0.75, shear.a * 0.52 + front.b * 0.48);
  let transfer = h + 0.24 * (shear.b - 0.5) + 0.21 * (front.g - 0.5);
  let vertical = smoothstep(0.02, 0.23, h) * (1.0 - smoothstep(0.79, 0.99, h));
  // High cloud comes in patches, a few tens of kilometres wide, with clear sky round them.
  let humidity = smoothstep(0.47, 0.70, 0.40 * shear.b + 0.34 * front.r + 0.26 * shear.g);
  if (vertical * humidity < 0.001) { return 0.0; }
  // Adjacent fallstreaks curl together under a common shear.
  let age = clamp(0.78 - transfer, 0.0, 1.0);
  let drift = age * (0.28 + 0.67 * age);
  // Backtrace from the falling crystal to the generating cell. The
  // baked streaks already extend downwind. Reversing the transport here
  // would cancel much of their reach, leaving bright knots seen from above.
  let veer = 2.92 * (front.a - 0.5) + 1.21 * (front.g - 0.5) + 1.5 * (shear.g - 0.496);
  let bend = 1.55 * (shear.a - 0.5) - 2.15 * (front.r - 0.5);
  let highWind = (east * (0.32 + 0.71 * front.r) + pole * veer) * mix(0.25, 1.4, smoothstep(0.34, 0.64, shear.r));
  let flow = highWind + pole * (age * bend);
  let location = sheet + 19500.0 * (front.bra - 0.5) + 2590.0 * (shear.bgr - 0.5)
    - (25800.0 * drift + 9500.0 * age) * flow;
  // Backtracing can advance many times faster across a streamer than
  // a ray advances through the stationary sheet. Account for the radial
  // component only. Grazing rays can still resolve the individual fibres.
  let fall = (16724.0 + 34572.0 * age) * flow + pole * (bend * (25800.0 * drift + 9500.0 * age));
  let advected = ageStep * length(fall) * smoothstep(0.0, 0.075, age);
  let coarse = sqrt(width * width + advected * advected);
  let wind = textureSampleLevel(uNoise, sNoise,
    cloudRotate1(location) / 33100.0, thermalLod(coarse, 27400.0));
  let twist = textureSampleLevel(uDetailNoise, sDetailNoise,
    cloudRotate2(location) / 14600.0, thermalLod(coarse, 11000.0));
  let z = transfer + 0.054 * (wind.b - 0.5) + 0.036 * (twist.g - 0.5);
  let plume = icePlumes(location + 1100.0 * (wind.bra - 0.5)
    + 480.0 * (twist.rgb - 0.5), z, mix(width, coarse, 0.48), radius);
  let hazy = smoothstep(0.37, 0.76, 0.56 * shear.r + 0.24 * front.b + 0.20 * wind.a);
  let haze = veil * (0.10 + 0.41 * hazy) * (0.06 + wind.a) * (0.51 + 0.45 * twist.r)
    * smoothstep(0.04, 0.68, z) * 0.6;
  let formation = smoothstep(0.26, 0.81, veil * 0.51 + 0.49 * shear.b);
  let share = potential * humidity * vertical * (0.600 + 0.800 * formation);
  // A veil spreads near the heads, across the wind that carried the
  // older streamers down. Give it its own thin, lifting surface instead
  // of extruding the tops of the generating cells to the base of the ice.
  let brush = smoothstep(0.36, 0.81, 0.62 * shear.r + 0.38 * front.b);
  let cap = z - (0.62 + 0.19 * (wind.b - 0.53) + 0.08 * (twist.g - 0.44));
  let shield = 1.0 - smoothstep(0.012, 0.205 + 0.11 * veil, abs(cap));
  let spread = brush * shield * smoothstep(0.29, 0.76, (wind.r + wind.b) * 0.5);
  // Between the streamers there is nothing for the finer fibres to comb.
  if (plume < 0.004 && spread < 0.004) { return share * 0.047 * haze; }
  let fibre = textureSampleLevel(uDetailNoise, sDetailNoise,
    cloudRotate2(location + 1430.0 * (wind.rgb - 0.5)) / 3420.0
      + 0.142 * (twist.rgb - 0.5), thermalLod(coarse, 3250.0));
  let edge = smoothstep(0.29, 0.69, 0.36 * twist.r + 0.27 * fibre.r + 0.37 * wind.g);
  // (their own lines bend from one patch to the next, run together and part again)
  let fibreShear = (front.bra - 0.5) * 17952.0 + (shear.bgr - 0.5) * vec3f(2703.0, 17000.0, 2703.0);
  let bundleAt = sheet + fibreShear + 0.148 * (location - sheet)
    + 370.0 * (z - 0.5) * up;
  let rail = bundleAt * vec3f(0.099, 1.0, 0.099) + 59.8 * (twist.arg - 0.5)
    + vec3f(1500.0, 4200.0, 1500.0) * (wind.brg - 0.5);
  let thread = textureSampleLevel(uNoise, sNoise,
    cloudRotate1(rail) / 4581.4 + 0.041 * (fibre.abr - 0.5), thermalLod(width, 3686.0));
  // Fine long threads in one place, short tufts or a broken web in the next.
  let tufted = smoothstep(0.34, 0.55, 0.6 * front.a + 0.4 * shear.r);
  let strands = mix(smoothstep(0.31, 0.79, 0.41 * thread.g + 0.30 * thread.r + 0.29 * fibre.r),
    1.25 * smoothstep(0.38, 0.68, 0.42 * twist.r + 0.36 * fibre.g + 0.22 * fibre.r), tufted);
  // They come in locks: each begins and ends where it will, with clear air beside it.
  // (and a thread has no more than a few miles before the ice gives out)
  let locks = mix(0.12, 1.3, smoothstep(0.36, 0.64, 0.6 * wind.g + 0.4 * twist.r))
    * mix(0.12, 1.5, smoothstep(0.38, 0.60, 0.6 * shear.a + 0.4 * shear.b));
  // Stretch fine wisps along the same flow as the falling crystals,
  // breaking up broad veils without stamping another row of heads.
  let fibres = textureSampleLevel(uDetailNoise, sDetailNoise,
    cloudRotate1(rail * vec3f(0.67, 1.0, 0.67)) / 4023.3
      + 0.07 * (twist.gbr - 0.5), thermalLod(width, 4023.3));
  let bundle = 0.53 * fibres.g + 0.47 * fibres.r;
  let ribs = mix(0.398 + 1.540 * smoothstep(0.33, 0.71, bundle), 1.0, 0.7 * tufted);
  let stems = mix(0.04, 1.19, edge) * (0.16 + 2.1 * strands * mix(strands, 1.0, tufted)) * ribs * locks;
  let wave = smoothstep(0.32, 0.79, 0.56 * wind.r + 0.33 * twist.g + 0.11 * fibre.r);
  let spray = wave * spread * (0.08 + 1.09 * strands) * locks;
  let vapour = 0.047 * haze + 0.262 * spray;
  let crystals = 1.241 * plume * (0.16 + 0.76 * shear.r) * stems;
  return share * (vapour + crystals);
}
`;

// The light of the crystals round a place towards the eye.
export const iceLightWGSL = /* wgsl */`
// The same of a thin level veil.
fn deckGlow(p: vec3f) -> vec3f {
  let up = normalize(p);
  let star = normalize(U.uSunDirection0);
  let star1 = normalize(U.uSunDirection1);
  let ecl = select(1.0, eclipseVisibility(p, star), U.uLocalOccluderCount > 0 || U.uEclipseEnabled >= 0.5);
  let mu = vec2f(dot(up, star), dot(up, star1));
  let lit = max(mu, vec2f(0.0)) * 0.72 + 0.16 * smoothstep(vec2f(-0.02), vec2f(0.15), mu);
  var glow = skyLight(max(0.0, length(p) - U.uGroundR), up) * (0.2 * mix(0.18, 1.0, ecl))
    + U.uSunColor0 * (U.uSunEnergy0 * ecl * lit.x / PI) * U.uRadianceScale * sunAt(p, star)
    + U.uSunColor1 * (U.uSunEnergy1 * lit.y / PI) * U.uRadianceScale * sunAt(p, star1);
  return glow * U.uCloudTint;
}

fn iceLight(rd: vec3f, p: vec3f) -> vec3f {
  let up = normalize(p);
  let sun = normalize(U.uSunDirection0);
  let sunMu = dot(sun, up);
  let attenuation = select(1.0, eclipseVisibility(p, sun), U.uLocalOccluderCount > 0 || U.uEclipseEnabled > 0.5);
  let mu = dot(rd, sun);
  let phase = mix(hgPhase(mu, 0.75), 0.0796, 0.53);
  let beam = phase * 4.1 * sunAt(p, sun) * (1.0 - 0.38 * grazingLight(length(p), sunMu));
  var light = (U.uSunColor0 * U.uSunEnergy0 * U.uRadianceScale * beam
    + 0.65 * skyLight(length(p) - U.uGroundR, up)) * attenuation;
  if (U.uSunEnergy1 > 0.001) {
    let s = normalize(U.uSunDirection1);
    let scatter = mix(hgPhase(dot(rd, s), 0.75), 0.0796, 0.53);
    light += U.uSunColor1 * U.uSunEnergy1 * U.uRadianceScale * scatter * 4.7
      * sunAt(p, s) * eclipseVisibility(p, s);
  }
  light += (vec3f(0.009, 0.015, 0.036) + 0.16 * U.uMoonColor * U.uMoonEnergy) * nightShare(sunMu);
  return light * U.uCloudTint;
}
`;

export const thermalIceWGSL = /* wgsl */`
${deckVeilWGSL}
${iceFieldWGSL}
${iceLightWGSL}
struct Ice {
  opacity: f32,
  range: f32,
  light: vec3f,
}

fn icePath(ro: vec3f, rd: vec3f, start: f32, end: f32, low: f32, depth: f32, rayPhase: f32) -> Ice {
  let span = end - start;
  var ice = Ice(0.0, 0.0, vec3f(0));
  if (span < 1.0) { return ice; }
  let count = min(42.0 + span / 1850.0 + 48.0 * U.uReference, 112.0);
  let step = span / count;
  var humid = 0.0;
  var optical = 0.0;
  var moment = 0.0;
  for (var i = 0; i < i32(ceil(count)); i++) {
    let a = start + f32(i) * step;
    let dt = min(step, end - a);
    let offset = fract(0.31 + 0.61803399 * f32(i)) - 0.5;
    let t = a + (0.50 + (0.89 * (fract(offset + rayPhase) - 0.5)) * (1.0 - U.uReference)) * dt;
    let q = U.uCloudMat * (ro + rd * t);
    if (i % 4 == 0) {
      let centre = t + min(1.5 * step, (end - t) * 0.5);
      let w = thermalWeather(U.uCloudMat * (ro + rd * centre));
      humid = smoothstep(0.10, 0.81, w.layers.y);
    }
    if (humid < 0.001) { continue; }
    let h = (length(q) - low) / depth;
    let footprint = max(U.uPixelAngle * t, 0.40 * step);
    let stepH = abs(dot(normalize(q), U.uCloudMat * rd)) * (dt / depth);
    let tau = iceDensity(q, h, footprint, humid, 0.156 * stepH) * (dt / depth);
    optical += tau;
    moment += tau * t;
    if (optical > 4.5) { break; }
  }
  if (optical < 0.00005) { return ice; }
  let distance = moment / optical;
  return Ice(1.0 - exp(-1.28 * optical), distance, iceLight(rd, ro + rd * distance));
}
`;

export const thermalIceMarchWGSL = /* wgsl */`
  var cirrusT = 0.0;
  var cirrusA = 0.0;
  var cirrusL = vec3f(0);
  var behindIce = Ice(0.0, 0.0, vec3f(0));
  let cirrusFront = true;
  // The warm-cloud integral has already established whether any
  // light from the far side of the ice shell can reach the eye.
  // The far view brings its own ice.
  // (nor is there any before a mountain, seen from below)
  if (!hidden && far < 1.0 && U.uIsolated == 0.0 && select(T > 0.0 && cut > 1.0e11, true, r0 > U.uShellTop)) {
    let radius = U.uShellTop + U.uShellDepth * 0.085;
    let thickness = U.uShellDepth * 0.34;
    let top = shellHits(ro, rd, radius + thickness);
    let base = shellHits(ro, rd, radius);
    let tangent = -dot(ro, rd);
    if (top.y > 0.0) {
      // Both sides of the shell have the same ice. Keep a single expansion
      // of the plume, density and lighting functions in the compiled program.
      var front: Ice;
      let paths = select(1, 2, !ground && T > 0.0);
      for (var k = 0; k < paths; k++) {
        let start = max(0.0, select(top.x, max(tangent, base.y), k == 1));
        let end = select(select(tangent, base.x, base.y > 0.0), top.y, k == 1);
        let ice = icePath(ro, rd, start, end, radius, thickness, rayPhase);
        if (k == 0) { front = ice; } else { behindIce = ice; }
      }
      behindIce.opacity *= 1.0 - far;
      cirrusT = front.range;
      cirrusA = front.opacity * (1.0 - far);
      cirrusL = front.light;
      // The broad veil that the far view hangs over all of it is no less there from nearer
      // by. From a few tens of miles the clouds under it are what there is to see.
      let hangs = shellHits(ro, rd, U.uShellBase + 9900.0 * U.uShellDepth / 11000.0).x;
      let whole = select(0.0, smoothstep(4.0e4, 1.7e5, hangs), r0 > U.uShellTop) * (1.0 - far);
      if (whole > 0.0) {
        let p = ro + rd * hangs;
        let q = U.uCloudMat * p;
        let w = thermalWeather(q);
        let slant = max(-dot(rd, normalize(p)), 0.12);
        let hides = whole * (1.0 - exp(-0.3 * deckVeil(q, w, flowAt(q) + 0.6 * w.drift.xyz, 0.55 * hangs * U.uPixelAngle / sqrt(slant)).x / slant));
        if (hides > 0.001) {
          let rest = (1.0 - hides) * cirrusA;
          cirrusL = (hides * deckGlow(p) + rest * cirrusL) / (hides + rest);
          cirrusT = (hides * hangs + rest * cirrusT) / (hides + rest);
          cirrusA = hides + rest;
        }
      }
    }
  }
`;

export const thermalIceBackWGSL = /* wgsl */`
  if (behindIce.opacity > 0.0001 && T > 0.0) {
    let share = T * behindIce.opacity;
    L += share * behindIce.light;
    T *= 1.0 - behindIce.opacity;
    weight += share;
    weighted += share * behindIce.range;
    parallax += share / max(100.0, behindIce.range);
    tFront = select(tFront, behindIce.range, tFront < 0.0);
    tBack = max(tBack, behindIce.range);
  }
`;
