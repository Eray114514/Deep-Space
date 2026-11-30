// Line-for-line WGSL translation of RING_SHADOW_GLSL from src/rings.js.
// Expects uniform struct `U` to contain:
//   uRingShadowEnabled: f32, uRingNormal: vec3f, uRingParams: vec4f, uRingGaps: vec3f

export const ringShadowUniformLayout = [
  ['uRingShadowEnabled', 'f32'],
  ['uRingNormal', 'vec3f'],
  ['uRingParams', 'vec4f'],
  ['uRingGaps', 'vec3f'],
];

export const ringShadowWGSL = /* wgsl */`
// Single-tap penumbra-smoothed ring optical depth for planet/ocean/cloud/gas-giant
// shadow receivers (avoids 3x FXC AST inlining across every surface shader).
fn ringShadowTransmission(localPos: vec3f, lightDir: vec3f) -> f32 {
  if (U.uRingShadowEnabled < 0.5) { return 1.0; }
  let denom = dot(lightDir, U.uRingNormal);
  if (abs(denom) < 1e-4) { return 1.0; }
  let t = -dot(localPos, U.uRingNormal) / denom;
  if (t <= 0.0) { return 1.0; }
  let hit = localPos + lightDir * t;
  let r = length(hit);
  let span = max(U.uRingParams.y - U.uRingParams.x, 1.0);
  let u = (r - U.uRingParams.x) / span;
  if (u < -0.025 || u > 1.025) { return 1.0; }
  let penU = clamp(t * 0.0045 / span, 0.004, 0.022);
  let innerEdge = smoothstep(-penU, 0.045 + penU, u);
  let mainOuterEdge = 1.0 - smoothstep(0.905 - penU, 0.942 + penU, u);
  let crepe = smoothstep(0.0, 0.06, u) * (1.0 - smoothstep(0.19, 0.24, u)) * 0.28;
  let bRing = smoothstep(0.17, 0.24, u) * (1.0 - smoothstep(U.uRingGaps.x - 0.028 - penU, U.uRingGaps.x, u)) * 0.96;
  let aRing = smoothstep(U.uRingGaps.x + 0.012, U.uRingGaps.x + 0.048 + penU, u) * mainOuterEdge * 0.72;
  let df = (u - 0.968) / (0.0075 + penU * 0.7);
  let fRing = exp(-df * df) * 0.52;
  let s1 = U.uRingParams.w * 62.8318;
  let r1 = 0.5 + 0.5 * sin(u * 34.0 + s1);
  let r2 = 0.5 + 0.5 * sin(u * 89.0 - s1 * 1.73 + r1 * 1.4);
  let ringlets = 0.74 + 0.22 * r1 + 0.14 * r2 * (1.0 - smoothstep(0.006, 0.022, penU));
  let d1 = (u - U.uRingGaps.x) / (0.028 + penU * 0.85);
  let cassiniGap = 1.0 - 0.93 * exp(-d1 * d1);
  let d2 = (u - U.uRingGaps.y) / (0.011 + penU * 0.85);
  let enckeGap = 1.0 - 0.88 * exp(-d2 * d2);
  let density = ((crepe + bRing + aRing) * ringlets * cassiniGap * enckeGap + fRing) * innerEdge;
  let tau = clamp(density * (0.48 + U.uRingParams.z * 0.92), 0.0, 1.35);
  let softEdge = smoothstep(-0.02, 0.01, u) * (1.0 - smoothstep(0.99, 1.02, u));
  let slant = clamp(1.0 / max(abs(denom), 0.28), 1.0, 2.2);
  let trans = clamp(exp(-tau * 1.18 * slant), 0.14, 1.0);
  return mix(1.0, trans, softEdge);
}
`;
