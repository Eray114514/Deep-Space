export const RING_PROFILE_GLSL = /* glsl */`
float ringOpticalDensityAt(float u, float seed, vec2 gaps, float opticalDepth) {
  if (u <= 0.001 || u >= 0.999) return 0.0;
  float innerEdge = smoothstep(0.0, 0.045, u);
  float mainOuterEdge = 1.0 - smoothstep(0.905, 0.942, u);
  float crepe = smoothstep(0.0, 0.06, u) * (1.0 - smoothstep(0.19, 0.24, u)) * 0.28;
  float bRing = smoothstep(0.17, 0.24, u) * (1.0 - smoothstep(gaps.x - 0.028, gaps.x - 0.004, u)) * 0.96;
  float aRing = smoothstep(gaps.x + 0.018, gaps.x + 0.048, u) * mainOuterEdge * 0.72;
  float df = (u - 0.968) / 0.0075;
  float fRing = exp(-df * df) * 0.58;

  float s1 = seed * 62.8318;
  float r1 = 0.5 + 0.5 * sin(u * 34.0 + s1);
  float r2 = 0.5 + 0.5 * sin(u * 89.0 - s1 * 1.73 + r1 * 1.4);
  float r3 = 0.5 + 0.5 * sin(u * 211.0 + s1 * 3.11);
  float r4 = 0.5 + 0.5 * sin(u * 467.0 - s1 * 2.07);
  float ringlets = 0.66 + 0.22 * r1 + 0.16 * r2 + 0.11 * r3 + 0.06 * r4;

  float d1 = (u - gaps.x) / 0.028;
  float cassiniGap = 1.0 - 0.95 * exp(-d1 * d1);
  float dh = (u - (gaps.x - 0.009)) / 0.0032;
  float huygensThread = exp(-dh * dh) * 0.42;

  float d2 = (u - gaps.y) / 0.0105;
  float enckeGap = 1.0 - 0.94 * exp(-d2 * d2);
  float dk = (u - 0.885) / 0.0042;
  float keelerGap = 1.0 - 0.82 * exp(-dk * dk);

  float density = (crepe + bRing + aRing) * ringlets * cassiniGap * enckeGap * keelerGap;
  density = max(density, huygensThread) + fRing;
  density *= innerEdge;
  return clamp(density * (0.48 + opticalDepth * 0.92), 0.0, 1.35);
}
`;

// The same optical model feeds the two fragment stages. All intermediate
// quantities here are immutable scalars. Filter each octave by its radial
// pixel footprint, especially at the foreshortened ends of the ellipse.
export function ringStructure(wgsl) {
  const f = wgsl ? 'let' : 'float';
  const v = wgsl ? 'vec2f' : 'vec2';
  const u = wgsl ? 'U.' : '';
  const xy = wgsl ? 'in.vRingXY' : 'vRingXY';
  return `
  ${f} pixel = max(fwidth(u), 0.0000001);
  // A nearly edge-on footprint can be very long in the tangential
  // direction even when a narrow radial lane is still resolved.
  ${f} footprint = max(pixel * span, length(fwidth(${xy})));
  // The fragment is in front if the closest point of this sightline
  // to the planet lies beyond it. Include equality in just one pass.
  ${f} facing = dot(${wgsl ? 'in.' : ''}vPlanetPos, ${u}uCameraLocal - ${wgsl ? 'in.' : ''}vPlanetPos);
  if ((${u}uArc < 0.0 && facing > 0.0) || (${u}uArc > 0.0 && facing <= 0.0)) { discard; }
  ${f} phaseSeed = ${u}uSeed * 37.7;
  ${f} radius = u * 127.0 + phaseSeed;
  ${f} lanes = ringNoise(${v}(radius, phaseSeed));
  ${f} filaments = ringNoise(${v}(radius * 3.9 + 1.8 * lanes, 13.2));
  ${f} braids = ringNoise(${v}(radius * 18.4 + filaments * 2.2, 55.8));
  ${f} relief = (lanes - 0.5) * 0.78 / (1.0 + pixel * 142.0)
    + (filaments - 0.5) * 0.95 / (1.0 + pixel * 712.0)
    + (braids - 0.5) * 0.8 / (1.0 + pixel * 3900.0);
  ${f} camDist = length(${wgsl ? 'in.' : ''}vPlanetPos - ${u}uCameraLocal);
  // A small wave crosses the lanes without a seam at the meridian.
  ${f} wave = sin(phi * 4.0 + radius * 2.0) * 0.00035;
  ${f} uPerturbed = u + wave;
  ${f} tau = ringOpticalDensityAt(uPerturbed, ${u}uSeed, ${u}uGaps, ${u}uOpticalDepth);
  // Fine, non-radial structure is local to the observer. Across a
  // distant arc its foreshortened footprint would resolve as spokes.
  ${f} localDetail = 1.0 - smoothstep(35000.0, 135000.0, camDist);
  ${f} clump = ringNoise(${xy} / 1640.0 + ${v}(radius * 9.0, -radius * 6.0));
  ${f} coarse = ringNoise(${xy} / 276.0 + ${v}(clump * 2.4));
  ${f} grains = ringNoise(${xy} / 41.0 + ${v}(coarse * 1.8));
  ${f} wakes = (clump - 0.5) * 0.72 * (1.0 - smoothstep(310.0, 1740.0, footprint))
    + (coarse - 0.5) * 0.94 * (1.0 - smoothstep(58.0, 330.0, footprint))
    + (grains - 0.5) * 1.14 * (1.0 - smoothstep(9.0, 51.0, footprint));
  ${f} tauDetail = tau * clamp(0.84 + relief + localDetail * wakes, 0.015, 1.65);
  if (tauDetail < 0.002) { discard; }
  `;
}

// At shallow elevation the uninterrupted sheet used to cut straight
// through the camera. Only keep unresolved material outside the local belt.
export function ringTransmission(wgsl) {
  const f = wgsl ? 'let' : 'float';
  return `
  ${f} absNdv = abs(dot(N, viewDir));
  ${f} grazingBoost = 1.0 / max(absNdv, 0.29);
  ${f} resolved = smoothstep(6400.0, 53200.0, camDist);
  ${f} coverage = resolved * smoothstep(0.00016, 0.004, absNdv)
    * (1.0 - smoothstep(0.032, 0.36, pixel));
  ${f} alpha = (1.0 - exp(-tauDetail * 1.38 * grazingBoost)) * coverage * ${wgsl ? 'U.' : ''}uOpacity;
  if (alpha < 0.002) { discard; }
  `;
}

export const RING_NOISE_GLSL = /* glsl */`
float ringHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float ringNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(ringHash(i), ringHash(i + vec2(1.0, 0.0)), f.x),
    mix(ringHash(i + vec2(0.0, 1.0)), ringHash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
`;

// Shared by the unresolved belt, its resolved fragments and the dust.
// The cloud tops start occulting the stellar disk before the reference
// radius. Atmospheric extinction has a longer tail above the limb.
export function planetUmbra(gpu) {
  const declaration = gpu ? 'fn planetShadowOnRing(p: vec3f, sun: vec3f, starSize: f32) -> vec2f'
    : 'vec2 planetShadowOnRing(vec3 p, vec3 sun, float starSize)';
  const body = `{
  float distanceToLimb = max(0.0, -dot(p, sun));
  float radius = length(p + distanceToLimb * sun) / uPlanetR;
  float source = distanceToLimb * starSize / uPlanetR;
  float air = uAtmoRimStrength;
  float penumbra = sqrt(source * source + 0.0007 * air * air + 0.000001);
  float nearEdge = 1.0 + 0.008 * air;
  float disk = smoothstep(nearEdge - penumbra, nearEdge + penumbra, radius);
  float haze = exp(-max(0.0, radius - nearEdge) * 47.0);
  float direct = disk * (1.0 - 0.73 * air * haze);
  float scatter = air * haze * smoothstep(nearEdge - 2.8 * penumbra - 0.024, nearEdge, radius);
  return vec2(direct, scatter);
}`;
  if (!gpu) return declaration + ' ' + body;
  return declaration + ' ' + body.replaceAll('float ', 'let ').replaceAll('vec2(', 'vec2f(')
    .replace(/\bu[A-Z]\w*/g, 'U.$&');
}

// Integrate scattered starlight from the lit and unlit sides of the
// slab. A finite source straddles both sides as it crosses the equator.
export function ringLighting(gpu) {
  const code = /* glsl */`
float ringHG(float cosine, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (12.56637061 * pow(max(0.04, 1.0 + g2 - 2.0 * g * cosine), 1.5));
}
vec3 shadeRingStar(vec3 p, vec3 viewDir, vec3 N, vec3 albedo, float tau, vec3 sun, vec3 starColor, float starEnergy, float starSize) {
  if (starEnergy <= 0.0005) { return vec3(0.0); }
  vec2 shadow = planetShadowOnRing(p, sun, starSize);
  float ndl = dot(N, sun);
  float ndv = dot(N, viewDir);
  float elevation = abs(ndl);
  float openSide = smoothstep(-0.027 - starSize, 0.027 + starSize, ndl * sign(ndv));
  float cosL = max(elevation, 0.08);
  float cosV = max(abs(ndv), 0.08);
  float cosine = clamp(dot(-viewDir, sun), -1.0, 1.0);
  float forward = ringHG(cosine, 0.62);
  float reflected = ringHG(cosine, -0.38);
  float opposition = pow(max(0.0, -cosine), 19.0) * (0.28 + 0.35 * uIceFraction);
  float thick = 1.0 - exp(-tau * min(4.5, 0.9 / cosL + 0.6 / cosV));
  float lit = thick * (0.43 + 0.57 * sqrt(elevation));
  float transmitted = min(tau * 1.39, 1.6) * exp(-tau * min(3.1, 0.54 / max(cosL, 0.15)));
  float sheen = transmitted * (0.57 + forward * 2.26) + lit * 0.21;
  float frost = lit * (0.78 + reflected * 0.71 + opposition) + transmitted * forward * 0.84;
  float radiance = mix(sheen, frost, openSide);
  vec3 rim = mix(vec3(1.0, 0.48, 0.20), uAtmoRimColor, 0.20);
  vec3 direct = vec3(radiance * shadow.x) + 0.27 * rim * (radiance + 0.28 * thick) * shadow.y;
  // Planetshine depends on both the phase of the globe seen by the
  // particles and its solid angle. Never outline a black shadow.
  float mu = dot(normalize(p), sun);
  float phase = 0.5 + 0.5 * mu;
  float solidAngle = uPlanetR * uPlanetR / max(dot(p, p), uPlanetR * uPlanetR);
  vec3 bounce = mix(vec3(0.71, 0.77, 0.89), uPlanetTint, 0.38);
  float indirect = (0.020 + 0.18 * phase * phase) * solidAngle * (0.61 + 0.39 * thick);
  return albedo * starColor * starEnergy * (direct + bounce * indirect);
}
`;
  if (!gpu) return code;
  return code.replace(/^(\w+) (\w+)\((.*)\) \{/gm, (_, type, name, args) =>
    'fn ' + name + '(' + args.replace(/(\w+) (\w+)/g, '$2: $1') + ') -> ' + type + ' {')
    .replace(/\b(float|vec[23]) (\w+) =/g, 'let $2 =')
    .replace(/\bfloat\b/g, 'f32').replace(/\bvec([23])\b/g, 'vec$1f')
    .replace(/\bu[A-Z]\w*/g, 'U.$&');
}
