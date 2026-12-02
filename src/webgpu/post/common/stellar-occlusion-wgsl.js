// Line-for-line WGSL translation of stellarOcclusionGLSL from src/stellar-occlusion.js.
import { MAX_STELLAR_OCCLUDERS } from '../../../stellar-occlusion.js';

export const stellarOcclusionUniformLayout = [
  ['uLocalStarCount', 'i32'],
  ['uLocalOccluderCount', 'i32'],
  ['uLocalStars', 'array<vec4f, 2>'],
  ['uLocalOccluders', `array<vec4f, ${MAX_STELLAR_OCCLUDERS}>`],
];

export const stellarOcclusionWGSL = /* wgsl */`
override STELLAR_UNION_OCCLUSION: bool = true;

fn stellarDiscVisibility(starRadius: f32, blockerRadius: f32, separation: f32) -> f32 {
  if (separation >= starRadius + blockerRadius) { return 1.0; }
  if (blockerRadius >= separation + starRadius) { return 0.0; }
  if (starRadius >= separation + blockerRadius) {
    return 1.0 - (blockerRadius * blockerRadius) / (starRadius * starRadius);
  }
  let r = starRadius;
  let s = blockerRadius;
  let d = max(separation, 1e-12);
  let a = acos(clamp((d * d + r * r - s * s) / (2.0 * d * r), -1.0, 1.0));
  let b = acos(clamp((d * d + s * s - r * r) / (2.0 * d * s), -1.0, 1.0));
  let area = r * r * a + s * s * b - 0.5 * sqrt(max(0.0,
    (-d + r + s) * (d + r - s) * (d - r + s) * (d + r + s)));
  return clamp(1.0 - area / (3.141592653589793 * r * r), 0.0, 1.0);
}

fn localStellarVisibility(position: vec3f, direction: vec3f) -> f32 {
  if (U.uLocalStarCount == 0 || U.uLocalOccluderCount == 0) { return 1.0; }
  var star: i32 = 0;
  if (U.uLocalStarCount > 1 && dot(normalize(U.uLocalStars[1].xyz), direction)
    > dot(normalize(U.uLocalStars[0].xyz), direction)) {
    star = 1;
  }
  let delta = U.uLocalStars[star].xyz - position;
  let distance = length(delta);
  let starAngle = asin(clamp(U.uLocalStars[star].w / distance, 0.0, 0.9999));
  let sun = delta / distance;
  // The common one-moon case has an exact angular-disc intersection. Do not
  // execute the 64-direction union quadrature in every air/cloud sample.
  // Multiple overlapping silhouettes still use the union path below.
  if (U.uLocalOccluderCount == 1) {
    let v = U.uLocalOccluders[0].xyz - position;
    let d = length(v);
    let along = dot(v, sun);
    let radius = U.uLocalOccluders[0].w;
    if (d <= radius) { return 0.0; }
    if (along <= 0.0 || along >= distance) { return 1.0; }
    // Chord length for a disc radius a <= pi/2 is at most sqrt(2)*sin(a).
    // If the centre directions are farther apart than both chords combined,
    // the discs cannot touch. Leave a margin for the normalized f32 dot.
    let chordBound = 1.415 * (radius / d + U.uLocalStars[star].w / distance);
    if (dot(v / d, sun) < 1.0 - 0.5 * chordBound * chordBound - 0.000002) { return 1.0; }
    let angle = asin(clamp(radius / d, 0.0, 0.9999));
    let separation = acos(clamp(dot(v / d, sun), -1.0, 1.0));
    if (starAngle < 1e-8) { return step(angle, separation); }
    return stellarDiscVisibility(starAngle, angle, separation);
  }
  if (STELLAR_UNION_OCCLUSION) {
    let axis = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(sun.y) < 0.9);
    let x = normalize(cross(sun, axis));
    let y = cross(sun, x);
    var discs: array<vec3f, ${MAX_STELLAR_OCCLUDERS}>;
    var count: i32 = 0;
    for (var i: i32 = 0; i < ${MAX_STELLAR_OCCLUDERS}; i++) {
      if (i >= U.uLocalOccluderCount) { break; }
      let v = U.uLocalOccluders[i].xyz - position;
      let d = length(v);
      let along = dot(v, sun);
      let radius = U.uLocalOccluders[i].w;
      if (d <= radius) { return 0.0; }
      if (along <= 0.0 || along >= distance) { continue; }
      let angle = asin(clamp(radius / d, 0.0, 0.9999));
      let n = v / d;
      let separation = acos(clamp(dot(n, sun), -1.0, 1.0));
      if (separation >= angle + starAngle) { continue; }
      if (angle >= separation + starAngle) { return 0.0; }
      let tangentLength = max(length(vec2f(dot(n, x), dot(n, y))), 1e-9);
      let candidate = vec3f(vec2f(dot(n, x), dot(n, y)) * separation / tangentLength, angle);
      var contained = false;
      for (var k: i32 = 0; k < ${MAX_STELLAR_OCCLUDERS}; k++) {
        if (k >= count) { break; }
        if (length(candidate.xy - discs[k].xy) + candidate.z <= discs[k].z + 1e-7) {
          contained = true;
        }
      }
      if (!contained) {
        discs[count] = candidate;
        count++;
      }
    }
    if (count == 0) { return 1.0; }
    if (count == 1) { return stellarDiscVisibility(starAngle, discs[0].z, length(discs[0].xy)); }
    // Deterministic equal-area stellar-disc quadrature; union coverage avoids
    // double-counting overlapping occluders. Only partial eclipses reach here.
    var visible: f32 = 0.0;
    for (var j: i32 = 0; j < 64; j++) {
      let radius = starAngle * sqrt((f32(j) + 0.5) / 64.0);
      let phi = f32(j) * 2.39996323;
      let samplePoint = radius * vec2f(cos(phi), sin(phi));
      var transmission: f32 = 1.0;
      for (var i: i32 = 0; i < ${MAX_STELLAR_OCCLUDERS}; i++) {
        if (i >= count) { break; }
        let edge = max(starAngle * 0.08, 1e-7);
        transmission = min(transmission, smoothstep(-edge, edge, length(samplePoint - discs[i].xy) - discs[i].z));
      }
      visible += transmission / 64.0;
    }
    return visible;
  } else {
    return 1.0;
  }
}
`;
