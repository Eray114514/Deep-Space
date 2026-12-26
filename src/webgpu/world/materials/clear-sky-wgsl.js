// The sky that water mirrors, on the sea and in the rivers. Needs the uniforms
// and tables of surface-atmosphere-wgsl.js, and uSkyDust from below.
import { Vector4 } from 'three';

// `haze`: what holds the density of the haze next to the ground.
export const clearSkyWGSL = (haze) => /* wgsl */`
// The clear sky along a ray leaving the water: four layers of equal air mass,
// lit through the same tables, haze and phases the sky itself is drawn with.
// Water too rough to mirror the glow round the sun widens it by "blur".
fn clearSky(altitude: f32, up: vec3f, ray: vec3f, blur: f32) -> vec3f {
  let mu = max(dot(up, ray), 0.012);
  var heights = array<f32, 4>(0.1335, 0.47, 0.9808, 2.0794);
  let scale = max(U.air_uRayleighScaleHeight, 1.0);
  let base = exp(-altitude / scale) * U.air_uDensityScale;
  let g = U.air_uMieAsymmetry * blur;
  var light = vec3f(0.0);
  for (var star = 0; star < 2; star++) {
    let energy = select(U.air_uSunEnergy1, U.air_uSunEnergy0, star == 0);
    if (energy <= 0.0001) { continue; }
    let sun = normalize(select(U.air_uSunDirection1, U.air_uSunDirection0, star == 0));
    let cosine = dot(ray, sun);
    let ground = dot(up, sun);
    let phaseR = 0.0596831 * (1.0 + cosine * cosine);
    let lobe = max(0.025, 1.0 + g * g - 2.0 * g * cosine);
    let phaseM = mix((1.0 - g * g) / (12.5663706 * lobe * sqrt(lobe)), phaseR, 0.6 * ${haze} / (1.0 + ${haze}));
    let whole = select(1.0, select(gStarVis1, gStarVis0, star == 0), star < U.uLocalStarCount);
    // In the shadow of a moon most of the air around has lost the sun as well.
    let around = mix(0.1, 1.0, whole);
    let lowGlow = air_multipleRadiance(0.3 * scale, ground) * around;
    let highGlow = air_multipleRadiance(1.5 * scale, ground) * around;
    var found = vec3f(0.0);
    var clear = vec3f(1.0);
    for (var i = 0; i < 4; i++) {
      let height = heights[i] * scale;
      let slant = min(40.0, inverseSqrt(mu * mu + (1.0 - mu * mu) * 2.0 * height / U.air_uGroundR));
      // levelAir() of src/atmosphere-physics.js: a level ray crosses more air.
      let air = slant * (1.0 + (U.air_uLevelPath - 1.0) / (1.0 + 25.0 / (slant * slant)));
      let dustMass = U.uSkyDust[i] * U.air_uMieScaleHeight * base * air;
      let rayleigh = U.air_uBetaRayleigh * (0.25 * scale * base * air);
      let dust = U.air_uBetaMieScatter * dustMass;
      let depth = rayleigh + U.air_uBetaMieExtinction * dustMass;
      let sunMu = ground + height * slant / U.air_uGroundR * (cosine - mu * ground);
      let lit = smoothstep(-0.012, 0.012, sunMu + sqrt(2.0 * height / U.air_uGroundR)) * whole;
      let path = air_sunlightOpticalDepth(height, sunMu).rgb
        * vec3f(scale, U.air_uMieScaleHeight, U.air_uOzoneHalfWidth) * U.air_uDensityScale;
      let arrives = exp(-min(U.air_uBetaRayleigh * path.r + U.air_uBetaMieExtinction * path.g
        + U.air_uBetaOzone * path.b, vec3f(40.0))) * lit;
      let source = (rayleigh * phaseR + dust * phaseM) * arrives + (rayleigh + dust) * select(highGlow, lowGlow, i < 2);
      let through = exp(-depth);
      found += clear * source * (vec3f(1.0) - through) / max(depth, vec3f(1e-6));
      clear *= through;
    }
    light += found * select(U.air_uSunColor1, U.air_uSunColor0, star == 0) * energy;
  }
  return light * U.air_uRadianceScale;
}
`;

export const hazeOver = (planet) => planet?.atmosphereTransportUniforms?.uBoundaryLayer?.value ?? 0;

// Dust in each of the four layers, against all of it
export function skyDust(uniforms, planet) {
  const dust = new Vector4();
  return { get value() {
    const ratio = uniforms.air_uRayleighScaleHeight.value / Math.max(uniforms.air_uMieScaleHeight.value, 1), low = hazeOver(planet) * 0.5;
    // Dust over the height that still has this share of the air above it.
    const above = (left) => left ** ratio * (1 + low * left ** ratio);
    const a = above(0.75), b = above(0.5), c = above(0.25);
    return dust.set(above(1) - a, a - b, b - c, c);
  } };
}
