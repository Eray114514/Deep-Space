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
  return `
  ${f} pixel = max(fwidth(u), 0.0000001);
  ${f} phaseSeed = ${u}uSeed * 37.7;
  ${f} radius = u * 127.0 + phaseSeed;
  ${f} lanes = ringNoise(${v}(radius, phaseSeed));
  ${f} filaments = ringNoise(${v}(radius * 3.9 + 1.8 * lanes, 13.2));
  ${f} braids = ringNoise(${v}(radius * 18.4 + filaments * 2.2, 55.8));
  ${f} relief = (lanes - 0.5) * 0.78 / (1.0 + pixel * 142.0)
    + (filaments - 0.5) * 0.95 / (1.0 + pixel * 712.0)
    + (braids - 0.5) * 0.8 / (1.0 + pixel * 3900.0);
  ${f} camDist = length(${wgsl ? 'in.' : ''}vPlanetPos - ${u}uCameraLocal);
  // Project onto the instantaneous radial and tangential axes without an
  // angular seam. The shear is small compared with the width of the gaps.
  ${f} wave = sin(phi * 4.0 + radius * 2.0) * 0.00035;
  ${f} uPerturbed = u + wave;
  ${f} tau = ringOpticalDensityAt(uPerturbed, ${u}uSeed, ${u}uGaps, ${u}uOpticalDepth);
  ${f} clump = ringNoise(${wgsl ? 'in.' : ''}vRingXY / 1640.0 + ${v}(radius * 9.0, -radius * 6.0));
  ${f} coarse = ringNoise(${wgsl ? 'in.' : ''}vRingXY / 276.0 + ${v}(clump * 2.4));
  ${f} grains = ringNoise(${wgsl ? 'in.' : ''}vRingXY / 41.0 + ${v}(coarse * 1.8));
  ${f} footprint = max(pixel * span, camDist * 0.00085);
  ${f} wakes = (clump - 0.5) * 0.71 / (1.0 + footprint / 900.0)
    + (coarse - 0.5) * 1.02 / (1.0 + footprint / 240.0)
    + (grains - 0.5) * 1.18 / (1.0 + footprint / 46.0);
  ${f} tauDetail = tau * clamp(0.84 + relief + wakes, 0.015, 1.65);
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
