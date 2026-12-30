import { smoothstep } from './noise.js';

// Distances are in planet radii. Project each annular edge into a plane
// normal to the sunlight. The shadow of a band is the difference of two
// blurred steps. Unlike a ray-plane hit this remains finite when the star
// straddles the equator. The order of the two edges reverses in winter.
export const giantLighting = /* glsl */`
vec4 ringSteps(vec4 radii, vec4 softness, vec3 geometry, vec3 light) {
  vec4 projected = sqrt(max(radii * radii - vec4(geometry.x), vec4(0.0)));
  vec4 dx = projected - vec4(geometry.y);
  vec4 delta = dx * light.x + vec4(geometry.z);
  vec4 stellar = max(dx, vec4(0.0)) * light.y;
  vec4 spread = softness * radii / max(projected, vec4(0.01));
  vec4 width = sqrt(stellar * stellar + spread * spread + vec4(light.z * light.z));
  return smoothstep(-width, width, delta);
}
float ringCover(vec3 p, vec3 sun, float starAngle, float blur) {
  if (uRingShadowEnabled < 0.5) { return 0.0; }
  float elevation = dot(sun, uRingNormal);
  float e = abs(elevation);
  float c = sqrt(max(0.00001, 1.0 - e * e));
  float y = dot(p, uRingNormal);
  float inner = uRingParams.x / uRadius;
  float outer = uRingParams.y / uRadius;
  float span = outer - inner;
  float across = (dot(p, sun) - elevation * y) / c;
  float perp = max(0.0, dot(p, p) - y * y - across * across);
  float projected = y * c;
  float pen = clamp(starAngle, 0.0001, 0.18) / c;
  if (abs(projected - elevation * across) > (e + pen) * outer + blur + pen) { return 0.0; }
  vec3 geometry = vec3(perp, across, projected);
  vec3 light = vec3(elevation, pen, blur);
  // Broad C, B and A rings, the main division, Encke gap and F ring.
  // Include each physical transition width in the projected footprint.
  vec4 first = ringSteps(vec4(inner) + span * vec4(0.035, 0.207, uRingGaps.x - 0.026, uRingGaps.x + 0.038),
    e * span * vec4(0.046, 0.051, 0.033, 0.034), geometry, light);
  vec4 last = ringSteps(vec4(inner) + span * vec4(uRingGaps.y - 0.009, uRingGaps.y + 0.009, 0.923, 0.968),
    e * span * vec4(0.012, 0.012, 0.027, 0.011), geometry, light);
  float crepe = abs(first.y - first.x);
  float main = abs(first.z - first.y);
  float outerBand = max(0.0, abs(last.z - first.w) - 0.8 * abs(last.y - last.x));
  // Localised derivative of the last step. Its energy vanishes as the
  // physical thread falls below the apparent width of the star.
  float thread = last.w * (1.0 - last.w) * 0.037 * e * span
    / (0.012 * e * span + blur + max(0.0, outer - across) * pen);
  float optical = (0.48 + 0.92 * uRingParams.z) * 1.15 / max(0.31, e);
  vec3 absorption = vec3(1.0) - exp(-optical * vec3(0.23, 0.89, 0.61));
  return clamp(dot(absorption, vec3(crepe, main, outerBand)) + 0.44 * thread, 0.0, 1.0);
}
vec3 skyTransmission(vec3 p, vec3 sun, float starAngle, float blur) {
  float ring = ringCover(p, sun, starAngle, blur);
  // Sunlight scattered from outside the narrow shadow and from high
  // haze is cooler than the direct beam. A moon filters only its own
  // source on a binary. Small moons have a penumbra but no black core.
  vec3 result = vec3(1.0) - ring * vec3(0.78, 0.705, 0.565);
  if (uOcculter.w > 0.0) {
    vec3 block = uOcculter.xyz - p;
    float along = dot(block, sun);
    if (along > 0.0) {
      float width = max(0.0005, along * starAngle);
      float r = uOcculter.w;
      float radius = max(r, width);
      float soft = min(r, width) + blur;
      float disc = 1.0 - smoothstep(radius - soft, radius + soft, length(block - along * sun));
      result *= vec3(1.0) - vec3(0.94, 0.91, 0.86) * (disc * min(1.0, r * r / (width * width)));
    }
  }
  return result;
}
vec3 giantDay(vec3 p, vec3 ray, vec3 sun, vec3 flux) {
  float mu = dot(p, sun);
  float horizon = smoothstep(-0.165, 0.252, mu);
  float dusk = 1.0 - smoothstep(-0.12, 0.24, mu);
  float forwardGlow = pow(max(dot(ray, sun), 0.0), 8.0);
  vec3 tint = mix(vec3(1.0), vec3(1.38, 0.63, 0.30), dusk);
  // Light above the terminator still reaches the tops of the highest
  // columns. Multiple scattering changes colour more slowly than direct light.
  float twilight = smoothstep(-0.26, 0.02, mu) * (1.0 - smoothstep(0.04, 0.31, mu));
  return flux * (tint * horizon * (0.158 + 0.863 * max(mu, 0.0) + 0.32 * forwardGlow)
    + twilight * vec3(0.029, 0.053, 0.115));
}
// Diffuse light returned by the sunlit ring face to the night hemisphere.
// The distant ring is seen at a shallow angle near the equator and low
// over the horizon near the poles. Leave unringed planets alone.
vec3 ringFill(vec3 p) {
  if (uRingShadowEnabled < 0.5) { return vec3(0.0); }
  float y = dot(p, uRingNormal);
  float view = smoothstep(0.0, 0.31, abs(y)) * (1.0 - smoothstep(0.61, 0.96, abs(y)));
  float band = clamp((uRingParams.y - uRingParams.x) / uRadius, 0.0, 1.6);
  float albedo = (0.48 + 0.52 * uRingGaps.z) * (0.35 + 0.65 * uRingParams.z);
  float litA = dot(uSunA, uRingNormal) * sign(y);
  float litB = dot(uSunB, uRingNormal) * sign(y);
  vec3 returned = uFluxA * (0.12 + max(0.0, litA)) + uFluxB * (0.12 + max(0.0, litB));
  return returned * (0.10 * band * albedo * view) * vec3(1.0, 0.91, 0.83);
}
// A long slant path hides contrast before the limb. Keep the pressure
// chart and the distant integration on the same photometric scale.
float limbLight(vec3 d, vec3 ray) {
  float cosine = clamp(-dot(d, ray), 0.0, 1.0);
  return 0.34 + 0.66 * sqrt(cosine);
}
vec3 giantSun(vec3 p, vec3 ray, float footprint) {
  vec3 d = normalize(p);
  float blur = 0.0025 + 0.79 * footprint;
  vec3 key = giantDay(d, ray, uSunA, uFluxA) * skyTransmission(p, uSunA, uStarSize.x, blur);
  vec3 fill = giantDay(d, ray, uSunB, uFluxB) * skyTransmission(p, uSunB, uStarSize.y, blur);
  return key + fill + ringFill(d) + ovalIrradiance(d);
}
// Average the optically thin path over an unresolved upper bank. A
// finite column near the limb keeps contrast continuous across handoff.
vec3 remoteCloud(vec3 d, vec3 ray, vec3 cloud) {
  float mu = max(0.0, -dot(ray, d));
  float path = 0.079 / sqrt(0.038 + mu * mu);
  vec3 air = mix(vec3(0.255, 0.38, 0.62), vec3(0.094, 0.32, 0.51), uIce);
  air = mix(air, uVeil.rgb * vec3(0.62), 0.62);
  vec3 base = mix(cloud, air, path);
  if (uIce > 0.5) {
    float cosine = min(0.0, dot(d, ray));
    float t = sqrt(cosine * cosine + 0.02718) + cosine;
    float line = iceStream(normalize(d - ray * t), 0.0);
    base = mix(base, vec3(0.83, 0.94, 1.0), 1.0 - exp(-line * 1.3));
  }
  return base * limbLight(d, ray);
}
`;

// CPU counterpart for the cabin and the hull. The observer sits at one
// point in the atmosphere so only the angular source broadens the shadow.
export function giantRingCover(spec, y, across, perp, elevation, starAngle, blur = .003) {
  const e = Math.abs(elevation);
  const c = Math.sqrt(Math.max(.00001, 1 - e * e));
  const inner = spec.innerRadiusRatio, span = spec.outerRadiusRatio - inner;
  const pen = Math.min(.18, Math.max(.0001, starAngle)) / c;
  const edge = (u, w) => {
    const radius = inner + u * span;
    const projected = Math.sqrt(Math.max(0, radius * radius - perp));
    const dx = projected - across;
    const width = Math.hypot(pen * Math.max(0, dx), w * e * span * radius / Math.max(.01, projected), blur);
    return smoothstep(-width, width, elevation * dx + y * c);
  };
  const [b, a] = spec.gaps;
  const mid = edge(.207, .051);
  const crepe = Math.abs(mid - edge(.035, .046));
  const main = Math.abs(edge(b - .026, .033) - mid);
  const outer = Math.max(0, Math.abs(edge(.923, .027) - edge(b + .038, .034)) -
    .8 * Math.abs(edge(a + .009, .012) - edge(a - .009, .012)));
  const f = edge(.968, .011);
  const thread = f * (1 - f) * .037 * e * span / (.012 * e * span + blur + Math.max(0, spec.outerRadiusRatio - across) * pen);
  const tau = (.48 + .92 * spec.opticalDepth) * 1.15 / Math.max(.31, e);
  return Math.min(1, crepe * (1 - Math.exp(-tau * .23)) + main * (1 - Math.exp(-tau * .89)) +
    outer * (1 - Math.exp(-tau * .61)) + .44 * thread);
}

// The lighting frame has already integrated eclipses by moons at
// the observer. Apply only the additional shadow cast by the rings.
export function giantRingLight(giant, local) {
  const spec = giant.ringSpec;
  if (!spec || !giant.terrainMaterial.uniforms.uRingShadowEnabled.value) return 1;
  const r = giant.R, n = giant.ringNormalLocal;
  const y = local.dot(n) / r;
  let blocked = 0;
  for (const light of giant.stellarLightField?.sources ?? []) {
    const sun = light.localDirection, angle = (light.radius || 0) / (light.distance || 1);
    const e = sun.dot(n);
    const across = (local.dot(sun) / r - y * e) / Math.sqrt(Math.max(.00001, 1 - e * e));
    const perp = Math.max(0, local.lengthSq() / (r * r) - y * y - across * across);
    blocked += .69 * giantRingCover(spec, y, across, perp, e, angle) * (light.irradianceFraction ?? 1);
  }
  // Fade with the range in which the flight renderer applies air lighting.
  return 1 - Math.min(1, blocked) * (1 - smoothstep(.042, .06, local.length() / r - 1));
}
