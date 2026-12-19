import { dustVolume, dustIllumination, particleLight, particleMotion, particleSurface } from '../../../ring-debris-shaders.js';
import { ringStructure, ringTransmission } from '../../../ring-optics.js';
// WGSL counterpart of the planetary ring ShaderMaterial
// (createRingMaterial in src/rings.js; ringed planets and gas giants).
// Source: the program WebGL compiled (tools/webgpu-world capture). The
// <common> chunk contributes nothing the shader uses; the
// <logdepthbuf_*> lines are dropped (reversed depth).
// GLSL `out` parameters (planetShadowOnRing) become a returned struct.

export const PLANETARY_RING_LAYOUT = [
  ['uRingRight', 'vec3f'],
  ['uInnerR', 'f32'],
  ['uRingForward', 'vec3f'],
  ['uOuterR', 'f32'],
  ['uPlanetTint', 'vec3f'],
  ['uPlanetR', 'f32'],
  ['uAtmoRimColor', 'vec3f'],
  ['uOpticalDepth', 'f32'],
  ['uCameraLocal', 'vec3f'],
  ['uIceFraction', 'f32'],
  ['uRingNormal', 'vec3f'],
  ['uSeed', 'f32'],
  ['uStarDir0', 'vec3f'],
  ['uAtmoRimStrength', 'f32'],
  ['uStarColor0', 'vec3f'],
  ['uOpacity', 'f32'],
  ['uStarDir1', 'vec3f'],
  ['uTime', 'f32'],
  ['uStarColor1', 'vec3f'],
  ['uStarEnergy0', 'f32'],
  ['uGaps', 'vec2f'],
  ['uStarEnergy1', 'f32'],
  ['uStarAngularRadius', 'f32'],
];

const uniformStruct = `struct PlanetaryRingUniforms {\n${PLANETARY_RING_LAYOUT.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

// RING_PROFILE_GLSL (src/rings.js), shared with surface/cloud shadow receivers.
export const ringProfileWGSL = /* wgsl */`
fn ringOpticalDensityAt(u: f32, seed: f32, gaps: vec2f, opticalDepth: f32) -> f32 {
  if (u <= 0.001 || u >= 0.999) { return 0.0; }
  let innerEdge = smoothstep(0.0, 0.045, u);
  let mainOuterEdge = 1.0 - smoothstep(0.905, 0.942, u);
  let crepe = smoothstep(0.0, 0.06, u) * (1.0 - smoothstep(0.19, 0.24, u)) * 0.28;
  let bRing = smoothstep(0.17, 0.24, u) * (1.0 - smoothstep(gaps.x - 0.028, gaps.x - 0.004, u)) * 0.96;
  let aRing = smoothstep(gaps.x + 0.018, gaps.x + 0.048, u) * mainOuterEdge * 0.72;
  let df = (u - 0.968) / 0.0075;
  let fRing = exp(-df * df) * 0.58;

  let s1 = seed * 62.8318;
  let r1 = 0.5 + 0.5 * sin(u * 34.0 + s1);
  let r2 = 0.5 + 0.5 * sin(u * 89.0 - s1 * 1.73 + r1 * 1.4);
  let r3 = 0.5 + 0.5 * sin(u * 211.0 + s1 * 3.11);
  let r4 = 0.5 + 0.5 * sin(u * 467.0 - s1 * 2.07);
  let ringlets = 0.66 + 0.22 * r1 + 0.16 * r2 + 0.11 * r3 + 0.06 * r4;

  let d1 = (u - gaps.x) / 0.028;
  let cassiniGap = 1.0 - 0.95 * exp(-d1 * d1);
  let dh = (u - (gaps.x - 0.009)) / 0.0032;
  let huygensThread = exp(-dh * dh) * 0.42;

  let d2 = (u - gaps.y) / 0.0105;
  let enckeGap = 1.0 - 0.94 * exp(-d2 * d2);
  let dk = (u - 0.885) / 0.0042;
  let keelerGap = 1.0 - 0.82 * exp(-dk * dk);

  var density = (crepe + bRing + aRing) * ringlets * cassiniGap * enckeGap * keelerGap;
  density = max(density, huygensThread) + fRing;
  density *= innerEdge;
  return clamp(density * (0.48 + opticalDepth * 0.92), 0.0, 1.35);
}
`;

export const noiseWGSL = /* wgsl */`
fn ringHash(p: vec2f) -> f32 {
  var p3 = fract(vec3f(p.xyx) * vec3f(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

fn ringNoise(p: vec2f) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(ringHash(i), ringHash(i + vec2f(1.0, 0.0)), f.x),
    mix(ringHash(i + vec2f(0.0, 1.0)), ringHash(i + vec2f(1.0, 1.0)), f.x),
    f.y
  );
}
`;

export const planetaryRingWGSL = /* wgsl */`
${uniformStruct}
@group(2) @binding(0) var<uniform> U: PlanetaryRingUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vPlanetPos: vec3f,
  @location(1) vRingXY: vec2f,
}

@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut;
  // RingGeometry lives in XY plane; map deterministically into planet-local 3D coordinates.
  out.vRingXY = position.xy;
  out.vPlanetPos = U.uRingRight * position.x + U.uRingForward * position.y;
  let mvPosition = object.modelViewMatrix * vec4f(position, 1.0);
  out.position = frame.projectionMatrix * mvPosition;
  return out;
}

${ringProfileWGSL}

${noiseWGSL}

fn ringHG(cosTheta: f32, g: f32) -> f32 {
  let g2 = g * g;
  return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(0.04, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
}

struct PlanetShadow { vis: f32, limbGlow: f32 }

// Soft-penumbra planet shadow cast onto the ring plane, plus subtle
// atmospheric sunset-refraction rim along the shadow boundary.
fn planetShadowOnRing(p: vec3f, lightDir: vec3f) -> PlanetShadow {
  var o: PlanetShadow;
  let tProj = -dot(p, lightDir);
  if (tProj <= 0.0) {
    o.vis = 1.0;
    o.limbGlow = 0.0;
    return o;
  }
  let closest = p + lightDir * tProj;
  let dPerp = length(closest);
  let pen = max(U.uPlanetR * 0.016, tProj * U.uStarAngularRadius);
  o.vis = smoothstep(U.uPlanetR - pen * 0.55, U.uPlanetR + pen * 1.25, dPerp);
  let rimBand = (dPerp - U.uPlanetR * 1.004) / max(pen * 1.4, U.uPlanetR * 0.025);
  o.limbGlow = exp(-rimBand * rimBand * 2.4) * U.uAtmoRimStrength;
  return o;
}

fn shadeRingStar(p: vec3f, viewDir: vec3f, N: vec3f, albedo: vec3f, tau: f32,
  lightDir: vec3f, starColor: vec3f, starEnergy: f32) -> vec3f {
  if (starEnergy <= 0.0005) { return vec3f(0.0); }
  let shadow = planetShadowOnRing(p, lightDir);
  let shadowVis = shadow.vis;
  let limbGlow = shadow.limbGlow;

  let ndl = dot(N, lightDir);
  let ndv = dot(N, viewDir);
  let sameSide = (ndl * ndv) >= 0.0;
  let cosL = max(abs(ndl), 0.08);
  let cosV = max(abs(ndv), 0.08);
  // cosTheta = +1 when camera looks toward the star through the ring (forward scatter)
  let cosTheta = dot(-viewDir, lightDir);

  // Henyey-Greenstein forward scattering (g=+0.58) & Seeliger opposition backscatter (g=-0.38)
  let forwardPhase = ringHG(cosTheta, 0.58) * 1.95;
  let backPhase = ringHG(cosTheta, -0.38) * 1.45;
  let oppositionSurge = pow(max(0.0, -cosTheta), 18.0) * (0.28 + 0.35 * U.uIceFraction);

  // Optical slab scattering:
  // - Sunlit face reflects proportionally to (1 - exp(-tau * (1/cosL + 1/cosV)))
  // - Transmitted/unlit face glows via single-scatter slab transmittance tau * exp(-tau / cosL)
  let litReflect = (1.0 - exp(-tau * min(4.5, 0.9 / cosL + 0.6 / cosV)))
    * (0.58 + 0.42 * clamp(abs(ndl) * 2.2, 0.0, 1.0));
  let backlitTransmit = clamp(tau * 1.25, 0.0, 1.6)
    * exp(-tau * min(2.4, 0.48 / max(cosL, 0.24)));

  let scatterMix = select(
    (backlitTransmit * (0.38 + forwardPhase * 1.25) + litReflect * 0.14),
    (litReflect * (0.72 + backPhase * 0.46 + oppositionSurge) + backlitTransmit * forwardPhase * 0.42),
    sameSide);

  var direct = albedo * starColor * starEnergy * scatterMix * shadowVis;

  // Warm atmospheric refraction tint kissing the edge of the planet's shadow
  direct += albedo * U.uAtmoRimColor * starEnergy * limbGlow * (0.4 + 0.6 * tau) * 0.55;
  // Subtle planetary daylight bounce (planetshine) so shadowed ring bands keep faint presence
  let radial = normalize(p);
  let planetDay = max(0.0, dot(radial, lightDir));
  let distFalloff = pow(U.uPlanetR / max(length(p), U.uPlanetR), 1.8);
  let planetShine = albedo * mix(vec3f(0.42, 0.52, 0.68), U.uPlanetTint, vec3f(0.55))
    * starColor * starEnergy * (0.045 + 0.11 * planetDay) * distFalloff;
  return direct + planetShine;
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let r = length(in.vRingXY);
  let span = max(U.uOuterR - U.uInnerR, 1.0);
  let u = (r - U.uInnerR) / span;
  let phi = atan2(in.vRingXY.y, in.vRingXY.x);
  ${ringStructure(true)}

  // Composition-driven multi-band ring color with crisp alternating mineral contrast
  let s1 = U.uSeed * 62.8318;
  let r1 = 0.5 + 0.5 * sin(uPerturbed * 34.0 + s1);
  let r2 = 0.5 + 0.5 * sin(uPerturbed * 89.0 - s1 * 1.73 + r1 * 1.4);
  let r3 = 0.5 + 0.5 * sin(uPerturbed * 235.0 + s1 * 2.7);
  let rockA = vec3f(0.42, 0.32, 0.24);
  let rockB = vec3f(0.72, 0.55, 0.40);
  let midA = vec3f(0.64, 0.55, 0.44);
  let midB = vec3f(0.92, 0.86, 0.76);
  let iceA = vec3f(0.66, 0.78, 0.91);
  let iceB = vec3f(0.95, 0.97, 1.0);
  let ice = U.uIceFraction;
  let loCol = select(
    mix(midA, iceA, vec3f((ice - 0.5) * 2.0)),
    mix(rockA, midA, vec3f(ice * 2.0)),
    ice < 0.5);
  let hiCol = select(
    mix(midB, iceB, vec3f((ice - 0.5) * 2.0)),
    mix(rockB, midB, vec3f(ice * 2.0)),
    ice < 0.5);
  let bandMix = clamp(r1 * 0.40 + r2 * 0.32 + r3 * 0.24 + select(0.0, 0.14, u > U.uGaps.x) - select(0.0, 0.26, u < 0.21), 0.0, 1.0);
  var albedo = mix(loCol, hiCol, vec3f(bandMix));
  albedo = mix(albedo, albedo * normalize(max(U.uPlanetTint, vec3f(0.18))) * 1.32, vec3f(0.14));
  let crepeDark = 1.0 - 0.42 * (1.0 - smoothstep(0.16, 0.25, u));
  albedo *= crepeDark * clamp(0.82 + 0.42 * relief + 0.34 * wakes, 0.34, 1.26);

  let viewDir = normalize(U.uCameraLocal - in.vPlanetPos);
  let N = normalize(U.uRingNormal);
  var color = shadeRingStar(in.vPlanetPos, viewDir, N, albedo, tauDetail,
    normalize(U.uStarDir0), U.uStarColor0, U.uStarEnergy0);
  color += shadeRingStar(in.vPlanetPos, viewDir, N, albedo, tauDetail,
    normalize(U.uStarDir1), U.uStarColor1, U.uStarEnergy1);
  // Subtle galactic starlight floor so night-side rings are still gently legible
  color += albedo * vec3f(0.016, 0.020, 0.028);

  ${ringTransmission(true)}
  return vec4f(color, alpha);
}
`;

/**
 * Route a planetary ring material (createRingMaterial) through the WGSL
 * world renderer. WebGL: transparent, NormalBlending without premultiplied
 * alpha (SRC_ALPHA, ONE_MINUS_SRC_ALPHA / ONE, ONE_MINUS_SRC_ALPHA), depth
 * test on, no depth write, DoubleSide. three draws a transparent DoubleSide
 * material as a back-face pass then a front-face pass; the ring is planar,
 * so every fragment comes from one of the two and cull 'none' is the same.
 */
export function portPlanetaryRing(material) {
  material.userData.wgslWorld = {
    code: planetaryRingWGSL,
    layout: PLANETARY_RING_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position']],
    phase: 'transparent',
    castShadow: false,
    state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: 'alpha' },
  };
  return material;
}

const debrisLayout = [...PLANETARY_RING_LAYOUT, ['uCell', 'vec3f'], ['uBeltEye', 'vec3f']];
const debrisWGSL = (close, distant) => /* wgsl */`
struct DebrisUniforms {
${debrisLayout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}
}
@group(2) @binding(0) var<uniform> U: DebrisUniforms;
${distant ? '' : `@group(2) @binding(1) var rockColor: texture_2d<f32>;
@group(2) @binding(2) var rockColorSampler: sampler;
@group(2) @binding(3) var rockNormal: texture_2d<f32>;
@group(2) @binding(4) var rockNormalSampler: sampler;`}
${ringProfileWGSL}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) delta: vec3f,
  @location(1) chip: vec4f,
  @location(2) grain: vec3f,
  @location(3) axes: vec4f,
}
@vertex fn vs(@location(0) position: vec3f, @location(1) cell: vec4f, @location(2) spin: vec4f,
  @location(3) alternate: vec3f, @location(4) normal: vec3f, @location(5) normalB: vec3f,
  ${close ? '@location(6) parentA: vec3f, @location(7) parentB: vec3f,' : ''}) -> VOut {
  var out: VOut;
  ${particleMotion(true, close)}
  out.delta = delta;
  out.chip = vec4f(surface, spin.w);
  out.grain = local;
  out.axes = axes;
  out.position = frame.projectionMatrix * object.modelViewMatrix * vec4f(delta, 1.0);
  return out;
}

fn illuminate(p: vec3f, n: vec3f, view: vec3f, frost: f32, crystal: f32, sun: vec3f, flux: vec3f) -> vec3f {
  ${particleLight(true)}
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let delta = in.delta;
  let chip = in.chip;
  let grain = in.grain;
  let axes = in.axes;
  ${particleSurface(true, distant)}
  return vec4f(col, 1.0);
}
`;

export function portRingDebris(material, close = false, distant = false) {
  material.userData.wgslWorld = {
    code: debrisWGSL(close, distant),
    layout: debrisLayout,
    uniforms: material.uniforms,
    attributes: [['position'], ['cell'], ['spin'], ['alternate'], ['normal'], ['normalB'],
      ...(close ? [['parentA'], ['parentB']] : [])],
    textures: distant ? [] : [
      { binding: 1, uniform: 'rockColor', sampler: { binding: 2 } },
      { binding: 3, uniform: 'rockNormal', sampler: { binding: 4 } },
    ],
    phase: 'opaque',
    castShadow: false,
    state: { depthTest: true, depthWrite: true, cullMode: 'back', blend: 'none' },
  };
  return material;
}

const dustWGSL = /* wgsl */`
struct DebrisUniforms {
${debrisLayout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}
}
@group(2) @binding(0) var<uniform> U: DebrisUniforms;
${ringProfileWGSL}
${noiseWGSL}
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) direction: vec3f,
}
@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut;
  out.direction = position;
  out.position = frame.projectionMatrix * object.modelViewMatrix * vec4f(position, 1.0);
  return out;
}

fn dustLight(p: vec3f, ray: vec3f, sun: vec3f, flux: vec3f) -> vec3f {
  ${dustIllumination(true)}
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let direction = in.direction;
  ${dustVolume(true)}
  return vec4f(color, alpha);
}
`;

export function portRingDust(material) {
  material.userData.wgslWorld = {
    code: dustWGSL,
    layout: debrisLayout,
    uniforms: material.uniforms,
    attributes: [['position']],
    phase: 'transparent',
    castShadow: false,
    state: { depthTest: true, depthWrite: false, cullMode: 'front', blend: 'alpha' },
  };
  return material;
}
