// The cloud pass shares ray generation, atmospheric transport, eclipses,
// scene depth, shafts, precipitation and temporal reprojection.
import {
  horizonPitch, leapSide, midLeapFirst, sightColumns, sightFirst, sightRows, solarStep, solarWidth,
} from './thermal-volume.js';

export const solarLookupWGSL = columns => /* wgsl */`
@group(0) @binding(25) var tSolarBeam: texture_3d<f32>;

fn solarTail(q: vec3f, t: f32, cached: f32) -> f32 {
  let scale = U.uSolarOrigin.w;
  let reach = t / max(scale, 0.001);
  if (scale <= 0.0 || reach > 10800.0) { return cached; }
  let coords = transpose(U.uSolarFrame) * q;
  let width = f32(${solarWidth(columns)});
  let pitch = scale * vec3f(width, width, ${solarStep}.0);
  let uv = (coords / pitch - U.uSolarOrigin.xyz) / vec3f(textureDimensions(tSolarBeam)) + 0.5;
  let border = 0.5 - max(max(abs(uv.x - 0.5), abs(uv.y - 0.5)), abs(uv.z - 0.5));
  let valid = smoothstep(0.011, 0.045, border);
  let sampled = textureSampleLevel(tSolarBeam, sNoise, uv, 0);
  let depth = tauFromGrid(sampled.g);
  return mix(cached, depth, valid * (1.0 - smoothstep(9400.0, 10800.0, reach)));
}
`;

export const thermalTraceWGSL = ({ sizes: [, midSide], pitches: [outer, middle, inner], fill: fillSize, stride, packed }) => /* wgsl */`

// A compact middle grid ends at 8 km. Its two-kilometre guard
// holds the same updraft as the full grid, but no visibility.
const SHAPE_START = ${packed ? 6500 : 7120}.0;
const SHAPE_END = ${packed ? 7650 : 8880}.0;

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
    let a = grid(tCloudField, q, ${inner}.0 * scale);
    if (u < 840.0) { return a; }
    return mix(a, grid(tCloudLight, q, ${middle}.0 * scale), smoothstep(840.0, 1120.0, u));
  }
  if (u < ${packed ? 7800 : 9040}.0) {
    let a = grid(tCloudLight, q, ${middle}.0 * scale);
    ${packed ? /* wgsl */`if (u < 4200.0) { return a; }
    let b = grid(tThermalFar, q, ${outer}.0 * scale);
    return vec4f(mix(a.r, b.r, smoothstep(6770.0, 7800.0, u)),
      mix(a.gba, b.gba, smoothstep(4200.0, 5750.0, u)));` : /* wgsl */`if (u < 7470.0) { return a; }
    return mix(a, grid(tThermalFar, q, ${outer}.0 * scale), smoothstep(7470.0, 9040.0, u));`}
  }
  return grid(tThermalFar, q, ${outer}.0 * scale);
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
  let far = illumination(q, ${outer}.0 * scale, 0.0);
  if (u > (${middle}.0 * FILL_REACH)) { return far; }
  let mid = illumination(q, ${middle}.0 * scale, 1.0);
  var local = mid;
  if (u < (${inner}.0 * FILL_REACH)) {
    let close = illumination(q, ${inner}.0 * scale, 2.0);
    local = mix(close, mid, 0.27 + 0.73 * smoothstep(410.0, (${inner}.0 * FILL_REACH), u));
  }
  return mix(local, far, 0.19 + 0.81 * smoothstep(1640.0, (${middle}.0 * FILL_REACH), u));
}

fn tauFromGrid(b: f32) -> f32 { return 4.0 * (1.0 / max(b, 0.032) - 1.0); }

// How steeply the cloud rises where the light of the star, and of the other one, comes
// in: metres of its body for each metre. Nothing where it turns away.
var<private> gFacing: vec2f = vec2f(2.0);
// How a sheet takes the light. x: how much of the later collisions ends within a fold,
// y: strength of the first ones, z: of the later ones, w: how much its faces count. A
// tower has the light all round and needs none of it.
const TOWER_TONE = vec4f(0.0, 1.0, 1.0, 0.0);
const SHEET_TONE = vec4f(0.9, 5.5, 0.4, 1.0);
var<private> gTone: vec4f = TOWER_TONE;

// The depth towards either star, with the water near the point met along s and
// what lies farther on in the way of each.
fn localShadow(q: vec3f, s: vec3f, t: f32, d: f32, scale: f32, width: f32, adjust: f32, w: Column) -> vec2f {
  let u = t / scale;
  let outside = smoothstep(SHAPE_START, SHAPE_END, u);
  var depths = vec2f(0.0);
  if (outside < 1.0) {
    var depth = 0.0;
    // Match the near water along the light ray before using the
    // integrated column. The intervals widen with the ray footprint.
    var distance = 0.0;
    var step = 9.0;
    // The fine skin of a sheet throws no shadows, or it would look like sandpaper.
    // (nor does it need the last of the steps: from there on the grid knows enough)
    let deck = deckShare(w);
    let coarse = mix(45.0, 95.0, deck);
    var first = 0.0;
    var slope = 0.0;
    for (var i = 0; i < select(6, 5, deck > 0.5); i++) {
      let x = distance + 0.5 * step;
      let v = q + s * x;
      let fw = max(max(width, coarse), step * 0.21);
      let field = lookup(v, t + x, scale).r + adjust * (1.0 - smoothstep(12.0, 250.0, x));
      depth += step * U.uExtinction * vapourInColumn(v, field, fw, w);
      if (i == 0) { first = gBody; }
      if (i == 2) { slope = (first - gBody) / (x - 4.5); }
      if (i == 3) { slope = mix(slope, (first - gBody) / (x - 4.5), 0.65); }
      if (i == 4) { slope = mix(slope, (first - gBody) / (x - 4.5), 0.55); }
      distance += step;
      if (depth > 90.0) { break; }
      step = min(235.0, step * 2.10);
    }
    let rest = lookup(q + s * distance, t + distance, scale);
    gFacing.x = slope;
    depths = depth + vec2f(solarTail(q + s * distance, t, tauFromGrid(rest.b)), tauFromGrid(rest.g));
  }
  if (outside > 0.0) {
    // At the last grid transition the eye already sees the analytic
    // silhouette. Follow it on the short segment facing the light too.
    var density = vec2f(0.0);
    var outer = 0.0;
    for (var k = 0; k < 2; k++) {
      let at = q + s * select(40.0, 162.0, k == 1);
      let fw = select(width, max(width, 10.0), k == 1);
      density[k] = vapourInColumn(at, encodeParcel(thermalShape(at, w, fw)), fw, w);
      if (k == 0) { outer = gBody; }
    }
    let first = density.x;
    let next = density.y;
    gFacing.x = mix(gFacing.x, (outer - gBody) / 122.0, outside);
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

// x: light of the first collisions, y: of all later ones. Water takes nearly nothing of
// the light and hardly turns it, so what has gone astray in a cloud goes some hundred
// metres on before it is lost: two streams of it leave 1 / (1 + 3/4 (1 - g) tau). Folds
// smaller than that stay pale. Shaded like a solid, a cloud would look cast in plaster.
fn daylightOrders(tau: f32, mu: f32, beam: f32, aperture: f32) -> vec2f {
  let direct = exp(-0.6 * tau) * beam * mix(0.45, 1.0, smoothstep(0.3, 0.9, mu));
  let scattered = (0.65 + 0.05 * mu) * mix(1.0 / (1.0 + 0.1125 * tau), exp(-0.22 * tau), gTone.x);
  let relief = mix(1.0, 0.62 + 0.26 * aperture, smoothstep(0.08, 0.85, -mu));
  return relief * vec2f(direct, scattered);
}

// The folds of a sheet lie so close that the light which goes astray in one is lost to
// the next. Its knobs are bright where they face the star, and all that turns away has
// little but the sky. slope: see gFacing.
fn facedShare(slope: f32, mu: f32, slab: f32) -> vec2f {
  let facet = 0.05 + 0.95 * sat((slope + 0.15) / 5.0);
  // (towards the star it is bright enough as it is)
  let strength = mix(gTone.y, min(gTone.y, 1.6), smoothstep(-0.1, 0.8, mu));
  let lee = 1.0 - gTone.w * (1.0 - slab) * (1.0 - smoothstep(0.2, 0.9, mu));
  return vec2f(strength * lee * mix(1.0, 0.05 + 3.8 * facet * facet * facet, gTone.w), gTone.z * mix(1.0, facet, gTone.w));
}

// Sunlight after dozens of collisions. It came in at the top of the cloud, where a
// low sun is paler, and mixed with the light of the sky on its way: under a thick
// cloud the evening is grey. Only towards the sun some of the glow is left. By day the
// two make the white of its top, and that is what comes through.
fn throughCloud(sunlight: vec3f, light: vec3f, sunMu: f32, mu: f32) -> vec3f {
  let luma = vec3f(0.2126, 0.7152, 0.0722);
  let grey = mix(vec3f(1.0), light / max(dot(light, luma), 1e-7), 0.5);
  let low = 1.0 - smoothstep(0.17, 0.45, sunMu);
  let both = 0.65 * sunlight + light;
  let day = both * (dot(sunlight, luma) / max(dot(both, luma), 1e-7));
  return mix(day, dot(sunlight, luma) * grey, low * (1.0 - 0.85 * smoothstep(0.55, 0.985, mu)));
}

// Light goes through a thin cloud and is gone. Only what lies behind a place turns it
// round again: how much of it, against a cloud without end.
fn slabShare(behind: f32) -> f32 {
  let depth = 0.1125 * min(behind, 30.0);
  return 1.29 * (0.08 + depth) / (1.08 + depth);
}

// What a level sheet takes of the light of a star, against a cloud that faces it.
fn levelShare(sheet: f32, starMu: f32) -> f32 {
  return 1.0 - sheet * (1.0 - sat(0.3 + 1.9 * starMu)) * smoothstep(-0.02, 0.05, starMu);
}

// The stars over a place in the clouds, as far as no cloud stands in their way.
struct Lamps {
  solar: vec3f,
  sunMu: f32,
  extra: vec3f,
  sunMu1: f32,
  sunward: vec3f,
  night: f32,
  other: vec3f,
  ecl: f32,
  // Whether there is light of a second star, and whether it needs its own ray.
  paired: bool,
  apart: bool,
  // Whether any star is up. The planet can already block the whole solar disc. In
  // full night the solar depth then multiplies zero in every scattering order,
  // including the shelter term. Keep the sky cone for moonlight.
  day: bool,
}

fn lampsAt(p: vec3f, w: Column) -> Lamps {
  let r = length(p);
  let up = p / r;
  let h = sat((r - U.uShellBase) / U.uShellDepth);
  let sunDirection = normalize(U.uSunDirection0);
  let sunDirection1 = normalize(U.uSunDirection1);
  let binary = U.uSunEnergy1 > 0.001;
  let eclipsing = U.uLocalOccluderCount > 0 || U.uEclipseEnabled >= 0.5;
  let past = hillSun(p);
  var lamps: Lamps;
  lamps.sunMu = dot(sunDirection, up);
  lamps.sunMu1 = dot(sunDirection1, up);
  lamps.ecl = select(1.0, eclipseVisibility(p, sunDirection), eclipsing);
  // The raised sheet lies level: a low sun spreads its light along it, until it has
  // set and shines on the underside.
  var sheet = 0.0;
  if (h > 0.24) { sheet = sheetShare(11000.0 * (h - w.bounds.x / U.uShellDepth), w); }
  lamps.solar = U.uSunColor0 * U.uSunEnergy0 * U.uRadianceScale * sunAt(p, sunDirection)
    * (lamps.ecl * past.x * levelShare(sheet, lamps.sunMu));
  if (binary) {
    let visible = select(1.0, eclipseVisibility(p, sunDirection1), eclipsing);
    lamps.extra = U.uSunColor1 * U.uSunEnergy1 * U.uRadianceScale * sunAt(p, sunDirection1)
      * (visible * past.y * levelShare(sheet, lamps.sunMu1));
  }
  let s = U.uCloudMat * sunDirection;
  lamps.other = U.uCloudMat * sunDirection1;
  lamps.paired = any(lamps.extra > 0.004 * lamps.solar);
  // Seen from within a few hundred metres of water, two stars close together in
  // the sky are one lamp. It stands between them, nearer the brighter.
  let together = dot(s, lamps.other) > 0.94;
  lamps.apart = lamps.paired && !together;
  lamps.sunward = select(s, normalize(s * (lamps.solar.g + 1e-6) + lamps.other * lamps.extra.g), lamps.paired && together);
  lamps.night = nightShare(max(lamps.sunMu, select(-1.0, lamps.sunMu1, binary)));
  lamps.day = lamps.night < 1.0 || any(lamps.solar + lamps.extra > vec3f(0.0));
  return lamps;
}

// What light has to pass to a place in the clouds: the optical depths towards the
// stars, the share of the sky that is open, what comes from the clouds around, and how
// much cloud lies behind it as the light goes.
struct Way { tau: f32, tau2: f32, sky: f32, open: f32, bounce: f32, diffusion: f32, behind: f32 }
const BOTTOMLESS: f32 = 400.0;

// The lumps that vapourInColumn() leaves on the skin of a closed deck, in metres.
fn pavedSkin(q: vec3f, width: f32) -> f32 {
  if (width > 920.0) { return 0.0; }
  let fold = textureSampleLevel(uDetailNoise, sDetailNoise, cloudRotate2(q) / 4230.0, thermalLod(width, 3020.0));
  var skin = 0.3 * (500.0 * churn(fold) + 180.0 * (fold.r - 0.5)) * (1.0 - smoothstep(325.0, 920.0, width));
  if (width < 330.0) {
    let small = textureSampleLevel(uDetailNoise, sDetailNoise, cloudRotate1(q) / 1980.0, thermalLod(width, 1180.0));
    skin += 0.3 * (386.0 * churn(small) + 145.0 * (small.r - 0.5)) * (1.0 - smoothstep(130.0, 330.0, width));
  }
  return skin;
}
// How a star strikes the face of a closed deck: the cosine, and how far the next heaps
// stand in its way.
fn pavedFace(q: vec3f, star: vec3f, made: Paving, skin: f32, width: f32) -> vec2f {
  let up = normalize(q);
  let high = dot(up, star);
  let level = star - up * high;
  let run = max(length(level), 0.0001);
  let along = level / run;
  let tropo = U.uShellDepth / 11000.0;
  // (no shorter than the cells of the noise: their borders would show as lines)
  let pace = max(480.0, 2.0 * width);
  let near = pavingBeside(q + along * pace, made, width) - made.rise;
  let next = pavingBeside(q + along * (3.0 * pace), made, width) - made.rise;
  let step = max(60.0, 2.0 * width);
  let slope = tropo * near / pace + (pavedSkin(q + along * step, width) * (0.4 + 0.6 * made.carve) - skin) / step;
  let over = tropo * vec2f(near, next) - vec2f(1.0, 3.0) * (pace * high / run);
  let shade = smoothstep(vec2f(-30.0, -50.0), vec2f(110.0, 160.0), over);
  return vec2f((high - slope * run) / sqrt(1.0 + slope * slope), max(shade.x, shade.y));
}
// The light of a closed deck, seen from above. It is one face from end to end, and that
// is known everywhere: no grid is asked, and it looks the same from a mile and from orbit.
// others: the depth of all higher cloud on the way to either star, how much of the sky that
// leaves open, and what it lets through.
fn pavedLit(rd: vec3f, ts: f32, d: f32, width: f32, w: Column, others: vec4f) -> vec3f {
  let p = U.uCameraLocal + rd * ts;
  let q = U.uCloudMat * p;
  let made = pavingAt(q, pavedShare(w), width);
  let rough = 0.4 + 0.6 * made.carve;
  let skin = pavedSkin(q, width) * rough;
  var lamps = lampsAt(p, w);
  lamps.solar *= others.w;
  lamps.extra *= others.w;
  let one = pavedFace(q, lamps.sunward, made, skin, width);
  var two = one;
  if (lamps.apart) { two = pavedFace(q, lamps.other, made, skin, width); }
  let face = smoothstep(vec2f(-0.35), vec2f(0.95), vec2f(one.x, two.x));
  let tau = 1.0 + 3.6 * (1.0 - face) + 4.0 * vec2f(one.y, two.y) + others.xy;
  let open = others.z * (0.5 + 0.5 * smoothstep(-2.2, 0.8, made.crest));
  gFacing = 3.25 * vec2f(one.x, two.x);
  gTone = SHEET_TONE;
  let lit = litCloud(rd, p, width, d, w, lamps, Way(tau.x, tau.y, open, open, 0.0, 0.0, BOTTOMLESS));
  let shine = pavedShine(made.deep);
  // (the sea shows through where it is thin)
  return shine * lit * mix(vec3f(0.92, 1.0, 1.08), PAVED_HUE, smoothstep(0.2, 0.65, shine));
}
// So much white in one piece looks yellow beside the sea.
const PAVED_HUE: vec3f = vec3f(0.97, 1.0, 1.035);
// How bright it is for its depth, against a cloud without end: thin it is grey.
fn pavedShine(depth: f32) -> f32 {
  let back = (0.15 * depth + 0.067 * (1.0 - exp(-0.4625 * depth))) / (1.333 + 0.15 * depth);
  return pow(1.08 * back / (1.0 - exp(-0.2775 * depth)), 1.75);
}
// Share of the light at a place in the clouds that is this.
fn pavedPart(q: vec3f, ts: f32, w: Column) -> f32 {
  let paved = pavedShare(w);
  if (paved <= 0.1) { return 0.0; }
  let tropo = U.uShellDepth / 11000.0;
  let foot = U.uShellBase + w.bounds.x;
  return (1.0 - pavedOver(paved)) * (1.0 - smoothstep(PAVED_TOP, PAVED_TOP + 400.0, (length(q) - foot) / tropo))
    * smoothstep(300.0, 1100.0, (length(U.uCameraLocal) - foot) / tropo) * smoothstep(900.0, 2600.0, ts);
}

// Only the amount of scattered light depends on how the column was
// integrated. Surface positions and the illumination model are shared.
fn scatterAt(rd: vec3f, ts: f32, filtered: f32, d: f32, base: f32, w: Column, probe: vec4f) -> vec3f {
  let scale = U.uLightOrigin.w;
  let p = U.uCameraLocal + rd * ts;
  let q = U.uCloudMat * p;
  let lamps = lampsAt(p, w);
  let even = pavedPart(q, ts, w);
  var plain = vec3f(0.0);
  if (even > 0.0) {
    var others = vec4f(0.0, 0.0, 1.0, 1.0);
    if (scale > 0.0) {
      let up = normalize(q);
      let rest = (PAVED_TOP + 300.0) * U.uShellDepth / 11000.0 + U.uShellBase + w.bounds.x - length(q);
      let there = lookup(q + lamps.sunward * min(rest / max(dot(up, lamps.sunward), 0.1), 6000.0), ts, scale);
      others = vec4f(tauFromGrid(there.b), tauFromGrid(there.g), lookup(q + up * rest, ts, scale).a, 1.0);
    }
    plain = pavedLit(rd, ts, d, filtered, w, others);
    if (even >= 1.0) { return plain; }
  }
  var tau = 0.0;
  var tau2 = 0.0;
  var sky = 0.0;
  var behind = BOTTOMLESS;
  // (1 where the grids no longer reach)
  let beyond = select(1.0, smoothstep(9000.0, 11400.0, ts / max(scale, 0.01)), scale > 0.0);
  if (scale > 0.0) {
    sky = probe.a;
    let zenith = normalize(q);
    let outside = smoothstep(SHAPE_START, SHAPE_END, ts / scale);
    let sheeted = deckShare(w);
    if (outside < 1.0) {
      var distance = 0.0;
      var depth = 0.0;
      // (a sheet is so dense that two steps tell)
      var step = select(33.0, 60.0, sheeted > 0.5);
      for (var i = 0; i < select(3, 2, sheeted > 0.5); i++) {
        let x = distance + 0.5 * step;
        let v = q + zenith * x;
        let fw = max(max(filtered, 95.0 * sheeted), step * 0.21);
        depth += step * vapourInColumn(v, lookup(v, ts + x, scale).r, fw, w);
        distance += step;
        if (depth > 270.0) { break; }
        step = min(235.0, step * 2.70);
      }
      let cap = lookup(q + zenith * distance, ts + distance, scale).a;
      sky = cap * exp(-0.13 * U.uExtinction * depth);
    }
    if (outside > 0.0) {
      let apex = q + zenith * 84.0;
      let edge = thermalShape(apex, w, max(23.0, filtered));
      let k = vapourInColumn(apex, encodeParcel(edge), max(23.0, filtered), w);
      let cap = lookup(q + zenith * 167.0, ts + 167.0, scale).a;
      let fresh = cap * exp(-0.13 * U.uExtinction * (33.0 * d + 134.0 * k));
      sky = mix(sky, fresh, outside);
    }
    if (lamps.day) {
      // (one call for both stars: it is long, and is written out wherever it stands)
      for (var k = 0; k < select(1, 2, lamps.apart); k++) {
        let kept = gFacing.x;
        let depths = localShadow(q, select(lamps.other, lamps.sunward, k == 0), ts, d, scale, filtered, base - probe.r, w);
        if (k == 0) { tau = depths.x; }
        tau2 = depths.y;
        gFacing = vec2f(select(kept, gFacing.x, k == 0), gFacing.x);
      }
      let u = ts / scale;
      let past = max(1000.0, 2.2 * scale * mix(mix(20.0, 100.0, smoothstep(700.0, 1120.0, u)), 288.0, smoothstep(6500.0, 9040.0, u)));
      let there = tauFromGrid(lookup(q - lamps.sunward * past, ts, scale).b);
      behind = mix(max(there - tauFromGrid(probe.b), 0.0), BOTTOMLESS, beyond);
    }
  }
  if (TRACE_CLOUD_SHADOW) {
    for (var k = 0; k < 3; k++) {
      if (k == 1 && U.uSunEnergy1 <= 0.001) { continue; }
      let depth = referenceDepth(q, select(select(normalize(q), lamps.other, k == 1), U.uCloudMat * normalize(U.uSunDirection0), k == 0), filtered);
      if (k == 0) { tau = depth; } else if (k == 1) { tau2 = depth; } else { sky = exp(-0.33 * depth); }
    }
  }
  var bounce = 0.0;
  var diffusion = 0.0;
  var open = sky;
  if (scale > 0.0 && ts < (${outer}.0 * FILL_REACH) * scale) {
    let angles = fillAt(q, ts, scale);
    let influence = 1.0 - smoothstep(${Math.min(7800, outer * (fillSize - 8) * 0.68)}, (${outer}.0 * FILL_REACH), ts / scale);
    open = mix(sky, angles.w, influence);
    let diffuseSky = 0.35 * angles.x + 0.10 * angles.z;
    diffusion = influence * angles.z;
    bounce = angles.y * influence;
    sky = mix(sky, 0.63 * sky + diffuseSky, influence);
  }
  // A shield is as bright as it is deep. Folds that a wide pixel no longer shows take
  // some of the light away.
  var glow = 1.0 - 0.1 * smoothstep(15000.0, 60000.0, ts);
  let above = (length(p) - U.uShellBase - w.bounds.x) * 11000.0 / U.uShellDepth;
  let raised = sheetShare(above, w) * smoothstep(-0.05, 0.04, -dot(rd, p) / length(p));
  if (raised * beyond > 0.01) {
    let sight = abs(dot(rd, p) / length(p));
    let star = max(dot(lamps.sunward, normalize(q)), 0.0);
    let lower = smoothstep(0.2, 0.95, w.bounds.w);
    let depth = U.uExtinction * raisedDepth(q, w, filtered);
    let sheen = mix(raisedGlow(depth, w, lower, sight + star), shieldGlow(depth, max(sight, 0.12), star, 0.14 + 0.46 * lower), stormShare(w));
    glow *= mix(1.0, sheen, raised * beyond);
  }
  // (close by it is lit like a tower: in the midst of a cloud the light comes from all sides)
  let deck = deckShare(w) * (1.0 - raised) * smoothstep(200.0, 1800.0, ts);
  gTone = mix(TOWER_TONE, SHEET_TONE, deck);
  let lit = litCloud(rd, p, filtered, d, w, lamps, Way(tau, tau2, sky, open, bounce, diffusion, behind));
  return mix(glow * skyHue(mix(drawnOut(ts, lamps, lit, 1.0 - raised), lit, deck), lamps), plain, even);
}
// A print holds all that is bright in a narrow range. The farther off a cloud is, the
// less else tells of its shape: draw out the shades of its faces, or it is cut from
// white paper. Near by its folds are enough.
fn drawnOut(ts: f32, lamps: Lamps, lit: vec3f, share: f32) -> vec3f {
  let drawn = share * smoothstep(3500.0, 12000.0, ts) * smoothstep(0.02, 0.15, lamps.sunMu);
  if (drawn <= 0.0) { return lit; }
  let luma = vec3f(0.2126, 0.7152, 0.0722);
  let full = dot(lamps.solar + 0.6 * lamps.extra, luma) * gOpen.x + gOpen.y;
  // (a face in the full light of the star stays as bright as it was. And light comes into
  // every fold from the cloud round it: none is black)
  let part = clamp(1.04 * dot(lit, luma) / max(full, 1.0e-6), 0.0, 1.0);
  return lit * (1.0 + 0.2 * share * smoothstep(20000.0, 120000.0, ts)) * mix(1.0, 0.38 + 0.62 * part * part, drawn);
}
// What the star does not reach has its light from the sky, and is as blue as that. What
// it does reach is white. The less a place in any cloud has of the light of an open face,
// the bluer it is. Its brightness stays.
fn skyHue(lit: vec3f, lamps: Lamps) -> vec3f {
  let luma = vec3f(0.2126, 0.7152, 0.0722);
  let reached = dot(lit, luma) / max(dot(lamps.solar + 0.6 * lamps.extra, luma) * gOpen.x + gOpen.y, 1.0e-6);
  let shaded = (1.0 - smoothstep(0.05, 0.35, reached)) * smoothstep(0.1, 0.4, lamps.sunMu);
  return lit * mix(vec3f(1.0), vec3f(0.94, 1.007, 1.10), shaded);
}
// What the last litCloud() would have been in the open: share of the light of the star,
// and what the sky adds.
var<private> gOpen: vec2f = vec2f(1.0, 0.0);

// Light from a place in the clouds towards the eye. d: how much water is there.
fn litCloud(rd: vec3f, p: vec3f, filtered: f32, d: f32, w: Column, lamps: Lamps, way: Way) -> vec3f {
  let sunDirection1 = normalize(U.uSunDirection1);
  let mu = dot(rd, normalize(U.uSunDirection0));
  let mu1 = dot(rd, sunDirection1);
  let beam = cloudBeam(mu);
  let beam2 = cloudBeam(mu1);
  let r = length(p);
  let up = p / r;
  let h = sat((r - U.uShellBase) / U.uShellDepth);
  let binary = U.uSunEnergy1 > 0.001;
  let solar = lamps.solar;
  let extra = lamps.extra;
  let sunMu = lamps.sunMu;
  let night = lamps.night;
  let tau = way.tau;
  let tau2 = way.tau2;
  let sky = way.sky;
  var primary = daylightOrders(tau, mu, beam, sky);
  // Against the light it is the thin parts that are bright.
  let slab = slabShare(way.behind);
  primary.y *= 1.0 - (1.0 - slab) * exp(-0.05 * tau) * (1.0 - smoothstep(-0.2, 0.9, mu));
  primary *= facedShare(gFacing.x, mu, slab);
  // (by day the clefts of a sheet have little else)
  let light = skyLight(max(0.0, r - U.uGroundR), up) * mix(0.18, 1.0, lamps.ecl)
    * (1.0 + 0.19 * sat(gTone.w) * smoothstep(0.1, 0.4, sunMu));
  var diffuseSun = throughCloud(solar, light, sunMu, mu);
  var direct = solar * primary.x;
  var indirect = mix(diffuseSun, solar, exp(-0.05 * tau)) * primary.y;
  // By day the diffuse orders of the sun light the base of a thick cloud. After
  // sunset there is only the sky, and a good part of it still comes through.
  let after = 1.0 - smoothstep(-0.03, 0.10, sunMu);
  indirect += light * (0.098 + (0.78 * sky + 0.28 * way.open) * mix(1.0, slab, 0.5) + 0.16 * h + 0.42 * after * (1.0 - sky));
  if (binary) {
    var orders = daylightOrders(tau2, mu1, beam2, sky);
    orders.y *= 1.0 - (1.0 - slab) * exp(-0.05 * tau2) * (1.0 - smoothstep(-0.2, 0.9, mu1));
    orders *= facedShare(gFacing.y, mu1, slab);
    let softened = throughCloud(extra, light, dot(up, sunDirection1), mu1);
    direct += extra * orders.x;
    indirect += mix(softened, extra, exp(-0.05 * tau2)) * orders.y;
    diffuseSun += softened;
  }
  // Light transported by droplets broadens over neighbouring faces in
  // shadow. An already irradiated surface scatters less additional light.
  let shelter = 1.0 - 0.76 * sat(sky + 0.78 * primary.y);
  indirect += shelter * (0.142 * diffuseSun * way.bounce + 0.195 * way.diffusion * light);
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
  let open = daylightOrders(1.0, mu, beam, 1.0);
  gOpen = vec2f(directed * open.x + 0.43 * open.y, dot(light, vec3f(0.2126, 0.7152, 0.0722)) * (0.51 + 0.07 * h));
  let local = 1.0 - night;
  let lowSun = 1.0 - smoothstep(0.02,0.44,sunMu);
  let rim = local * (0.25 + 0.75 * lowSun) * (0.54 + 0.46 * powder);
  let sunFace = direct * directed * (vec3f(1.0) + vec3f(0.115,0.048,-0.032) * rim);
  let lee = local * (1.0 - 0.6 * exposed) * (0.58 + 0.42 * lowSun);
  // In the evening the glow all around the horizon takes the green out of it.
  let skylight = indirect * (vec3f(1.0) - lee * mix(vec3f(0.27,0.205,0.0), vec3f(0.2,0.2,0.0), lowSun));
  var lit = sunFace + skylight * (0.198 + 0.244 * exposed) * split;
  // Between broken clouds the sunny ground lights their undersides from below.
  // With the blue of the sky alone they would be darker than the sky itself.
  let height = 11000.0 * (h - w.bounds.x / U.uShellDepth);
  let ground = 0.024 * (1.0 - 0.9 * min(1.0, w.bounds.w)) * (1.0 - smoothstep(100.0, 1700.0, height)) * (1.0 - 0.6 * sky);
  lit += (solar * max(sunMu, 0.0) + extra * max(dot(up, sunDirection1), 0.0)) * vec3f(1.0, 0.97, 0.88) * ground;
  if (U.uInspect == 7) { lit = vec3f(way.bounce); }
  if (U.uInspect == 2) { lit = direct; }
  if (U.uInspect == 3) { lit = indirect; }
  return lit * U.uCloudTint;
}

// How far a view has gone over from the clouds themselves to the charts of their
// relief that meets them this many metres away. At any zoom it is the same.
fn farShare(entry: f32, r0: f32) -> f32 {
  return select(0.0, smoothstep(220000.0, 380000.0, entry), r0 > U.uShellTop);
}
// Where the grids end the charts of the relief take over, and light the rest.
fn remoteShare(ts: f32) -> f32 {
  let scale = U.uLightOrigin.w;
  return select(smoothstep(10800.0, 13950.0, ts / max(scale, 0.01)), 1.0, scale <= 0.0);
}
// The length of a step of the march at this distance, and what it can resolve.
fn momentWidth(ts: f32) -> vec2f {
  let dt = min(4.20 + ts * 0.002450 + 0.007270 * max(0.0, ts - 20100.0),
    69.0 + min(820.0, 0.76 * ts * U.uPixelAngle)) * min(1.0, U.uShellDepth / 7000.0);
  return vec2f(dt, max(ts * U.uPixelAngle, 0.397 * dt));
}

fn shadeMoment(rd: vec3f, ts: f32, d: f32) -> vec3f {
  let q = U.uCloudMat * (U.uCameraLocal + rd * ts);
  let scale = U.uLightOrigin.w;
  let u = ts / max(scale, 0.01);
  let filtered = momentWidth(ts).y;
  var probe = vec4f(0.0);
  if (scale > 0.0 && u < 13950.0) { probe = lookup(q, ts, scale); }
  var base = probe.r;
  let w = thermalWeather(q);
  if (scale <= 0.0 || u > SHAPE_START) {
    let shape = encodeParcel(thermalShape(q, w, filtered));
    base = mix(base, shape, select(smoothstep(SHAPE_START, SHAPE_END, u), 1.0, scale <= 0.0));
  }
  return scatterAt(rd, ts, filtered, d, base, w, probe);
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
// the eye no longer makes out what is smaller than those, from its voxels, plus
// the mid-grid (100 m) clearance table inside t < 9 km.
fn leapAt(q: vec3f, dir: vec3f, t: f32, scale: f32) -> f32 {
  let size = ${2 * horizonPitch}.0 * scale;
  if (t <= ${0.44 * leapSide} * size) {
    let at = floor(q / size);
    let block = (vec3i(at) % ${leapSide} + ${leapSide}) % ${leapSide};
    let slot = (block.z * ${leapSide} + block.y) * ${leapSide} + block.x;
    let known = u32(tThermalBounds[slot / 4][slot % 4]);
    if (known > 1u && known < 16u) { return size * f32(known - 1u); }
    if (t >= 9000.0 * scale) {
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
  }
  let mSize = ${4 * middle}.0 * scale;
  if (t > 120.0 * scale && t < ${0.42 * (midSide / 4)} * mSize) {
    let mAt = floor(q / mSize);
    let mBlock = (vec3i(mAt) % ${midSide / 4} + ${midSide / 4}) % ${midSide / 4};
    let mSlot = (mBlock.z * ${midSide / 4} + mBlock.y) * ${midSide / 4} + mBlock.x;
    let mKnown = u32(tThermalBounds[${midLeapFirst}u + u32(mSlot) / 4u][u32(mSlot) % 4u]);
    if (mKnown > 1u && mKnown < 16u) { return mSize * f32(mKnown - 1u); }
    if (mKnown == 1u || mKnown >= 16u) {
      var mLow = mAt * mSize;
      var mSide = mSize;
      if (mKnown >= 16u) {
        mSide = 0.5 * mSize;
        let mHalf = min(vec3f(1.0), floor((q - mLow) / mSide));
        if (((mKnown >> (4u + u32(mHalf.x + 2.0 * mHalf.y + 4.0 * mHalf.z))) & 1u) > 0u) { return 0.0; }
        mLow += mHalf * mSide;
      }
      let mAway = select(mLow - q, mLow + mSide - q, dir > vec3f(0.0)) / select(min(dir, vec3f(-1e-6)), max(dir, vec3f(1e-6)), dir > vec3f(0.0));
      return max(0.1, min(mAway.x, min(mAway.y, mAway.z)));
    }
  }
  return 0.0;
}
// About where vapourInColumn() finds the first droplets in the encoded field.
const CONDENSED: f32 = 0.39;
// Preserve the ray's integration lattice across clear regions. Inside a
// linear spacing regime the sum of n samples is a geometric series.
// Stop before changing slope, including when a tile leaps past the
// 20.1 km knee or the footprint starts to limit the marching rate.
fn skipAir(t: f32, interval: f32, distance: f32, cell: f32, ceiling: f32, compact: f32) -> f32 {
  let fine = TRACE_CLOUD_SHADOW;
  let rising = select(0.002450, 0.009720, t >= 20100.0);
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
  let rate = growth * compact * select(${stride}, 1.0, fine);
  let f = rate * (1.44269504 + rate * (-0.72134752 + 0.48089835 * rate));
  let n = floor(log2(1.0 + reach * rate / interval) / f);
  return interval * ((exp2(n * f) - 1.0) / rate);
}
`;

export function thermalMarchWGSL(deferred, stride) {
  // Neighbouring density samples in the near volume share the slowly
  // varying weather, never the erosion or the updraft. Limit the extra hold
  // to two percent of a forecast cell on the equator and 128 m.
  // At full precision, stop extending the interval within 2.4 km of a pole.
  const reuse = stride === 1
    ? 'max(0.02 * at, min(48.0, 0.000024 * max(0.0, length((U.uCloudMat * ro).xz) - 2400.0)))'
    : 'max(0.02 * at, min(128.0, 0.00006 * U.uShellBase))';
  const weatherHere = /* wgsl */`if (fine || abs(at - asked) > 2000.0) {
          chart = forecastUV(q);
          asked = at;
          let on = forecastUV(q + course * 1000.0) - chart;
          pace = vec2f(on.x - round(on.x), on.y) / 1000.0;
        }
        w = forecastAtUV(chart + pace * (at - asked), q);
        held = at;`;
  return /* wgsl */`
    ${deferred ? /* wgsl */`if (farShare(t0Shell, r0) >= 1.0) {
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
    // still may, and a place inside and one outside.
    var halvings = 0;
    var edge = vec2f(0.0);
    // Share of a full step to take next.
    var onset = 1.0;
    // The weather. Beyond the grids, where it shapes the clouds, it is read at every
    // sample. Kept from one place for the next few hundred metres it would jump where
    // the ray asks again, and as that place moves along with the eye, the rims
    // would boil. Only its place on the chart, which costs the most, is carried on
    // in a straight line.
    var w: Column;
    var held = -1.0e9;
    var chart = vec2f(0.0);
    var pace = vec2f(0.0);
    var asked = -1.0e9;
    let compact = min(1.0, U.uShellDepth / 7000.0);
    let fine = TRACE_CLOUD_SHADOW;
    let course = U.uCloudMat * rd;
    // From where to where there was nothing in the last frame.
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
        if (t >= t1) {
          if (!farBank) { break; }
          farBank = false;
          t = inner.y;
          t1 = farEnd;
          known = t;
          retreat = t;
        }
        pixelWidth = max(t * U.uPixelAngle, 0.3);
        cell = 4.20 + 0.002450 * t + 0.007270 * max(0.0, t - 20100.0);
        spacingCap = 69.0 + min(0.76 * pixelWidth, 820.0)
          + (1.0 - steep) * 290.0 * smoothstep(95000.0, 230000.0, span);
        let segment = min(cell, spacingCap);
        interval = select(segment * ${stride}, min(295.0, 0.28 * cell), fine) * compact;
        dt = min(interval * onset, t1 - t);
        let seek = select(0.0, seen.y, t >= seen.x);
        if (t + 3.0 * interval < seek) {
          t += skipAir(t, interval, seek - t, cell, spacingCap, compact);
          known = t;
          retreat = t;
          continue;
        }
        let jitter = select(0.7 * (1.0 - smoothstep(2600.0, 6800.0, t)) + 0.065 * smoothstep(2600.0, 6800.0, t) * (1.0 - smoothstep(52000.0, 136000.0, t))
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
      var gapColumn = 0.0;
      var clearance = 0.0;
      var aloft = 0.0;
      var belowBase = false;
      var thickness = 0.54;
      var fair = 0.0;
      // Beyond the middle grid, leave the large voxels for lighting
      // and empty-space traversal. They do not describe the profile of
      // the updraft accurately enough to decide which lobes survive.
      let query = smoothstep(SHAPE_START, SHAPE_END, at / max(scale, 0.01));
      if (scale <= 0.0 || distant > 0.0 || fine || (query > 0.0 && base > 0.210)) {
        ${weatherHere}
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
          aloft = gRaised * (U.uShellDepth / 11000.0);
        }
        base = mix(base, shape, select(query, 1.0, fine || scale <= 0.0));
      }
      // A cached field carries only the updraft, not its weather. Air too dry
      // for vapourInColumn() to look at does without.
      var d = 0.0;
      if (base > 0.19) {
        if (abs(at - held) > select(min(400.0, ${reuse}), 0.0, fine)) {
          ${weatherHere}
        }
        d = vapourInColumn(q, base, filtered, w);
      } else {
        gSheer = 1.0;
        gSmooth = 0.0;
      }
      let sheer = gSheer;
      var front = t;
      let halving = halvings > 0;
      if (halving) {
        edge = select(vec2f(edge.x, at), vec2f(at, edge.y), d > 0.00015);
        halvings = select(halvings - 1, 0, edge.x - edge.y <= pixelWidth);
        if (halvings > 0) { continue; }
        // Go on from the edge itself, and by short steps at first. Samples that
        // kept to the lattice of the ray would fall elsewhere in the folds of the
        // cloud with every metre that the eye comes closer, and its face would boil.
        t = edge.x;
        retreat = t;
        known = t;
        clear = false;
        onset = 0.5;
        if (tFront < 0.0) { tFront = t; }
        continue;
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
      let metric = max(gap * 0.245 * rate, min(clearance * (0.2 + 0.2 * fair) * rate, 0.6 * aloft));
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
        // across a slope like the grain of wood. Find where the ray enters. So near
        // that the eye is about to go in, the light around it would change in steps too.
        let entering = clear && !halving && !fine;
        if (entering && (query >= 1.0 || ts < 40.0)) {
          front = ts;
          if (ts - known > pixelWidth) {
            halvings = 5;
            edge = vec2f(ts, known);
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
        let tau = d * U.uExtinction * sheer * chord / (1.0 + dilution);
        let ti = exp(-tau);
        let contribution = T * (1.0 - ti);
        if (ts < flashLimit) {
          let delta = (p - U.uFlash.xyz) / 2950.0;
          flashLight += contribution * vec3f(0.96, 1.34, 2.38) * U.uFlash.w * exp(-dot(delta, delta));
        }
        ${deferred ? '' : /* wgsl */`if (TRACE_CLOUD_SHADOW) {
          L += contribution * scatterAt(rd, ts, filtered, d, base, w, probe);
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
        if (T < 0.035) {
          // (it counts as opaque from here on)
          let whole = 1.0 / (1.0 - T);
          weighted *= whole;
          parallax *= whole;
          weight *= whole;
          T = 0.0;
          break;
        }
      }
      t += dt;
      onset = 1.0;
      // The outer part of a great shield is one even haze for miles.
      if (d > 0.00015 && gSmooth > 0.5 && !fine) {
        let calm = min(260.0, 0.13 * gShield.half * (U.uShellDepth / 11000.0) / (vertical + 0.03));
        onset = clamp(min(calm, 0.05 / max(d * U.uExtinction * sheer, 1.0e-6)) / interval, 1.0, 12.0);
      }
      // What lies behind the first half of the light adds little. Longer steps will do.
      // So they will in a thin haze, once the ray is well inside it.
      if (d > 0.00015) {
        let faint = 1.0 - smoothstep(0.1, 0.3, d * U.uExtinction * sheer * interval);
        let far = smoothstep(2000.0, 5000.0, t);
        onset = max(onset, 1.0 + max(1.6 * (1.0 - smoothstep(0.12, 0.65, T)), 1.2 * faint * far * smoothstep(0.02, 0.1, weight)));
      }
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

// Distances stay in metres at full precision. Only opacity and water,
// both in [0,1], go to half precision. Bias the high half so the enclosing
// floating point word is always finite and normal, even for an empty node.
export const thermalStoreWGSL = (packed, compute = false) => /* wgsl */`
  }
  // Each layer holds one quadrature node (distance, opacity, water).
  // The spare components carry the two depth moments and flash energy.
  // Empty rays only write the range. Never read old nodes for those rays. In place
  // of the nearest cloud they note, below zero, how far there is none.
  if (weight > 0.0) {
    ${packed ? /* wgsl */`for (var k = 0; k < 3; k++) {
      let a = nodes[k * 2];
      let b = nodes[k * 2 + 1];
      let pair = vec4f(a.x, bitcast<f32>(pack2x16float(a.yz + vec2f(0.0, 1.0))),
                       b.x, bitcast<f32>(pack2x16float(b.yz + vec2f(0.0, 1.0))));
      textureStore(rayNodes, ${compute ? 'pix, k + 1' : 'vec2i(in.pos.xy), k'}, pair);
    }
    // A flash always has the same spectrum.
    textureStore(rayNodes, ${compute ? 'pix, 4' : 'vec2i(in.pos.xy), 3'}, vec4f(weighted, parallax, flashLight.r, 0.0));` : /* wgsl */`
    let aux = array<f32, 6>(weighted, parallax, flashLight.r, flashLight.g, flashLight.b, 0.0);
    for (var k = 0; k < 6; k++) {
      textureStore(rayNodes, ${compute ? 'pix, k + 1' : 'vec2i(in.pos.xy), k'}, vec4f(nodes[k], aux[k]));
    }`}
  }
  ${compute ? /* wgsl */`let interval = vec4f(select(tFront, -max(1.0, t1), tFront < 0.0), tBack, T, select(weight, -1.0, hidden));
  textureStore(rayNodes, pix, 0, interval);
  let farVal = select(0.0, farShare(t0Shell, r0), !hidden && t1Shell > t0Shell);
  let needRemote = !hidden && t1Shell > t0Shell && ((weight > 0.0 && farVal < 1.0 && remoteShare(tBack) > 0.0) || farVal > 0.0);
  if (!needRemote) {
    let dimsX = i32(round(1.0 / U.uMarchTexel.x));
    remoteOutBuf[pix.y * dimsX + pix.x] = vec4f(0.0);
  }
  return needRemote;
}` : /* wgsl */`return vec4f(select(tFront, -max(1.0, t1), tFront < 0.0), tBack, T, select(weight, -1.0, hidden));
}`}
`;

function readNode(packed, coord = 'vec2i(in.pos.xy)') {
  return packed ? /* wgsl */`let pair = textureLoad(rayNodes, ${coord}, k / 2 + 1, 0);
        let halfNode = select(pair.xy, pair.zw, (k & 1) == 1);
        let sampleNode = vec4f(halfNode.x, unpack2x16float(bitcast<u32>(halfNode.y)) - vec2f(0.0, 1.0), 0.0);`
    : `let sampleNode = textureLoad(rayNodes, ${coord}, k + 1, 0);`;
}

export const thermalShadeWGSL = (packed, compute = false) => {
  const coord = compute ? 'pix' : 'vec2i(in.pos.xy)';
  return /* wgsl */`
    tFront = ray.x;
    tBack = ray.y;
    T = ray.z;
    weight = ray.w;
    if (weight > 0.0) {
      let within = select(0.0, 1.0 - smoothstep(3.0, 25.0, tFront), U.uLightOrigin.w > 0.0);
      var nodes: array<vec4f, 6>;
      for (var k = 0; k < 6; k++) {
        ${readNode(packed, coord)}
        nodes[k] = sampleNode;
      }
      for (var k = 0; k < 6; k++) {
        let node = nodes[k];
        let here = 1.0 - remoteShare(node.x);
        if (node.y * here > 0.0) {
          var inner = 0.0;
          if (within > 0.0 && node.x < 420.0) {
            // Only what the eye sees through the cloud around it lies in its midst. Another
            // cloud behind a few wisps keeps its lit face.
            var before = 0.0;
            for (var j = 0; j < 6; j++) { before += nodes[j].y * sat(2.0 - 2.0 * nodes[j].x / node.x); }
            inner = within * (1.0 - smoothstep(90.0, 420.0, node.x))
              * max(1.0 - smoothstep(25.0, 80.0, node.x), smoothstep(0.2, 0.7, before));
          }
          if (inner < 1.0) { L += node.y * here * (1.0 - inner) * shadeMoment(rd, node.x, node.z); }
          if (inner > 0.0) { L += node.y * inner * lightWithin(rd, node.x, node.z); }
        }
      }
      ${packed ? /* wgsl */`let aux = textureLoad(rayNodes, ${coord}, 4, 0);
      weighted = aux.x;
      parallax = aux.y;
      flashLight = vec3f(0.96, 1.34, 2.38) * (aux.z / 0.96);` : /* wgsl */`
      weighted = nodes[0].w;
      parallax = nodes[1].w;
      flashLight = vec3f(nodes[2].w, nodes[3].w, nodes[4].w);`}
    }
    far = farShare(t0, r0);
    let glow = ${compute ? 'remoteOutBuf[pix.y * i32(round(1.0 / U.uMarchTexel.x)) + pix.x]' : `textureLoad(rayNodes, ${coord}, ${packed ? 5 : 7}, 0)`};
    L = (1.0 - far) * L + glow.rgb;
    if (far > 0.0) {
      let share = far * floor(glow.a / 4096.0) / 4095.0;
      let range = 1000.0 * exp2((glow.a % 4096.0) / 256.0);
      if (weight <= 0.0) {
        tFront = range;
        tBack = range;
      }
      T = (1.0 - far) * T + far - share;
      weight = (1.0 - far) * weight + share;
      weighted = (1.0 - far) * weighted + share * range;
      parallax = (1.0 - far) * parallax + share / max(range, 100.0);
    }
`;
};

// The light of what the trace has met beyond the grids, and all of the clouds that
// are too far for the trace. The opacity of those and their distance, on a scale of
// 256 steps to the octave from a kilometre on, are packed into the last component.
export const thermalFarWGSL = (packed, compute = false) => {
  const coord = compute ? 'pix' : 'vec2i(in.pos.xy)';
  return /* wgsl */`
    let ray = textureLoad(rayNodes, ${coord}, 0, 0);
    var glow = vec3f(0.0);
    far = farShare(t0, r0);
    var view = FarView(vec3f(0.0), 0.0, t0);
    var clouds = view;
    var met: array<vec2f, 3>;
    var deckly = 1.0;
    if (far > 0.0) {
      deckly = remoteDeck(rd, t0);
      if (deckly < 1.0) { clouds = cloudView(rd, t0, t1, &met); }
    }
    // The light of all of them in one loop. A call is written out wherever it stands, and
    // the program that lights a place is so long that a second one of it is felt at the start.
    let traced = ray.w > 0.0 && far < 1.0 && remoteShare(ray.y) > 0.0;
    for (var k = select(6, 0, traced); k < select(6, 9, clouds.opacity > 0.0); k++) {
      var node = vec3f(0.0);
      if (k < 6) {
        ${readNode(packed, coord)}
        node = sampleNode.xyz;
        node.y *= remoteShare(node.x) * (1.0 - far);
      } else if (met[k - 6].x > 0.0) {
        node = vec3f(met[k - 6].y / met[k - 6].x, met[k - 6].x / clouds.opacity, 1.0);
      }
      if (node.y <= 0.0) { continue; }
      let light = node.y * remoteMoment(rd, node.x, node.z);
      if (k < 6) { glow += light; } else { clouds.light += light; }
    }
    if (far > 0.0) {
      var deck = view;
      lookAloft(rd);
      if (deckly > 0.0) {
        ${compute ? /* wgsl */`let layer = textureLoad(rayNodes, pix, ${packed ? 5 : 7}, 0);
        let width = i32(round(1.0 / U.uMarchTexel.x));
        deck = FarView(layer.rgb, layer.a, remoteOutBuf[pix.y * width + pix.x].x);` : 'deck = farView(rd, t0, t1);'}
      }
      if (deckly < 1.0) { view = reliefView(rd, t0, clouds); }
      view = deckVeiled(remoteView(view, deck, deckly, t0), rd, deckly);
      glow += far * view.opacity * view.light;
    }
    return vec4f(glow, 4096.0 * round(4095.0 * sat(view.opacity)) + clamp(round(256.0 * log2(view.range / 1000.0)), 0.0, 4095.0));
  }
  return vec4f(0.0);
}
`;
};

// A cycle of four offset rays visits every history sample. Trust a direct
// hit more than a bilinear estimate, and keep the latter for pixels where
// motion actually separates the old and new ray. Camera rotation alone
// does not shear a column of translucent water.
export const thermalResolveWGSL = /* wgsl */`
  {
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
      let far = min(abs(segment.y), meanDepth * (1.0 + radius));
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
    // A remote background barely moves even as a close wisp departs. What
    // stood here a frame ago and was nearer has gone on along the line on which
    // all things pass. Look there for cloud that is as near as that takes.
    // The speed of the eye alone counts for little. In full, the rims of the whole
    // sky would show the grain of single rays as soon as one flies fast.
    let stirred = length(U.uDeckCameraDelta);
    var passing = 0.25 * smoothstep(2.5, 11.0, stirred);
    if (high < 1.0 && stirred > 0.5) {
      let close = min(0.5 * distance, 100.0 * stirred);
      let v = U.uPrevProjection * vec4f(U.uPrevLocalToView * (U.uDeckCameraDelta + U.uDeckDelta * (rd * close)), 1.0);
      let flow = (historyUv - ndcToUv(v.xy / max(v.w, 1e-6))) * U.uHistSize / (1.0 / close - 1.0 / distance);
      let strength = length(flow);
      let way = flow / max(strength, 1e-6) * U.uHistTexel * size;
      for (var gone = 1.0; gone < 20.0; gone *= 2.0) {
        let there = 1000.0 * textureLoad(tCurrentAux, vec2i(clamp(vUv * size + way * gone, vec2f(0.0), size - 1.0)), 0).w;
        if (there > 0.0) { passing = max(passing, smoothstep(0.2, 0.5, strength * (1.0 / there - 1.0 / distance) / gone)); }
      }
    }
    passing *= 1.0 - high;
    // Tens of kilometres off, clouds hide and uncover each other too slowly to matter.
    let translating = max(passing, flying * smoothstep(0.08, 0.85, motion * min(1.0, 20000.0 / distance)));
    let error = abs(predicted.g - spatial.g) / (0.008 + sigma.g);
    let replace = translating * smoothstep(0.10, 0.76, error);
    let rate = mix(0.066, 0.153, drift) + 0.16 * sweepRate;
    let instant = mix(spatial, support, 0.64);
    let movingRay = mix(footprint, instant, max(reject, max(0.48 * sweepRate, replace * 0.72)));
    let settled = mix(share, movingRay, max(mix(rate, 0.94, replace), 0.78 * reject));
    let resolved = mix(settled, instant, unstable);
    let isolatedSky = flying * smoothstep(0.22, 0.68, lo.a);
    let result = mix(resolved, clamp(resolved, lo, hi), max(max(isolatedSky, translating), seam));
    return vec4f(max(result.rgb, vec3f(0.0)), clamp(result.a, 0.0, 1.0));
  }
`;
