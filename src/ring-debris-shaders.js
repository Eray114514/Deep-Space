import { CLOSE_RATIO } from './ring-chip-hull.js';
import { RING_PROFILE_GLSL, RING_NOISE_GLSL, planetUmbra } from './ring-optics.js';

// Keep both renderers on the same cell positions, radii, spin and lighting.
// The snippets only use immutable locals, scalar swizzles and common builtins.
function shared(source, gpu) {
  if (!gpu) return source;
  return source.replace(/\b(float|vec[234]) (\w+) =/g, 'let $2 =')
    .replace(/\b(vec[234])\(/g, '$1f(')
    .replace(/\bu[A-Z]\w*/g, 'U.$&')
    .replaceAll('dFdx', 'dpdx').replaceAll('dFdy', 'dpdy');
}

export function particleMotion(gpu, close = false) {
  const cut = CLOSE_RATIO.toFixed(1);
  return shared(`
  vec2 xz = (fract(cell.xz - uCell.xy + vec2(0.5)) - vec2(0.5)) * (2.0 * uCell.z);
  vec3 center = vec3(xz.x, cell.y - uBeltEye.y, xz.y);
  vec2 orbit = uBeltEye.xz + xz;
  float radial = (length(orbit) - uInnerR) / (uOuterR - uInnerR);
  float tau = ringOpticalDensityAt(radial, uSeed, uGaps, uOpticalDepth);
  float d = length(center);
  // Fade on the outside of each sphere before a cell can wrap. Keep a
  // narrow clearance volume to avoid putting the camera inside a rock.
  float inner = smoothstep(3000.0, 11000.0, uCell.z) * uCell.z * 0.08;
  float envelope = (1.0 - smoothstep(0.68, 0.997, d / uCell.z))
    * smoothstep(inner + 1.55 * cell.w, 2.0 * inner + 4.0 * cell.w + 1.0, d);
  float radius = cell.w * envelope * smoothstep(0.016, 0.19, tau - spin.z * 0.55) * uOpacity;
  float a = spin.x + uTime * (spin.w - 0.44) * 0.45;
  float b = spin.y + uTime * (spin.z - 0.56) * 0.39;
  vec4 axes = vec4(cos(a), sin(a), cos(b), sin(b));
  vec3 stretch = vec3(0.9 + 0.68 * spin.z, 0.54 + 0.62 * fract(spin.x), 0.86);
  float shapeMix = fract(spin.y * 1.73);
  vec3 shape = mix(position, alternate, shapeMix);

  ${close ? `
  float blend = 1.0 - smoothstep(13.0, ${cut}, d / cell.w);
  vec3 local = mix(mix(parentA, parentB, shapeMix), shape, blend) * stretch;
  float selected = 1.0 - step(cell.w * ${cut}, d);
  ` : `
  vec3 local = shape * stretch;
  float selected = max(step(10000.0, uCell.z), step(cell.w * ${cut}, d));
  `}
  float soften = smoothstep(13.0, ${cut}, d / cell.w);
  vec3 surface = normalize(mix(mix(normal, normalB, shapeMix), normalize(shape), soften * 0.76) / stretch);
  vec3 rot = vec3(local.x * axes.x - local.y * axes.y, local.x * axes.y + local.y * axes.x, local.z);
  vec3 hull = vec3(rot.x * axes.z - rot.z * axes.w, rot.y, rot.x * axes.w + rot.z * axes.z);
  vec3 delta = center + hull * (radius * selected);
  `, gpu);
}

export function particleLight(gpu) {
  return shared(`
  vec3 light = vec3(dot(sun, uRingRight), dot(sun, uRingNormal), dot(sun, uRingForward));
  vec2 falloff = planetShadowOnRing(p, light, starSize);
  float lit = falloff.x + 0.085 * falloff.y;
  float diffuse = max(dot(n, light), 0.0);
  float rim = pow(1.0 - abs(clamp(dot(n, view), -1.0, 1.0)), 3.0);
  float gleam = pow(max(0.0, dot(reflect(-light, n), view)), 18.0);
  // An opaque depth-writing hull with a short optical path at the edges.
  // Scatter backlight through clean ice, including the planet's penumbra.
  float forwardScatter = pow(max(dot(-light, view), 0.0), 4.0);
  float through = max(-dot(n, light), 0.0) * (0.08 + 0.36 * forwardScatter)
    + rim * (0.12 + 0.79 * forwardScatter);
  vec3 scatter = vec3(0.33, 0.92, 1.29) * (through * crystal);
  return flux * lit * (vec3(diffuse * 1.33 + frost * (0.69 * gleam + rim * 0.22)) + scatter);
  `, gpu);
}

export function particleSurface(gpu, distant) {
  const samples = ['yz', 'zx', 'xy'].map((plane, i) => {
    const read = name => gpu
      ? `textureSample(${name}, ${name}Sampler, tex.${plane}).rgb`
      : `texture2D(${name}, tex.${plane}).rgb`;
    const key = 'xyz'[i];
    return `
  vec3 n${key} = ${read('rockNormal')} * vec3(2.0, 2.0, 1.0) - vec3(1.0, 1.0, 0.0);
  vec3 c${key} = ${read('rockColor')};`;
  }).join('') + '\n  vec3 rock = weights.x * cx + weights.y * cy + weights.z * cz;';
  return shared(`
  vec3 view = normalize(-delta);
  vec3 p = delta + uBeltEye;
  ${distant ? `
  // Both outer belts stay below the close-up threshold. Shade them
  // with the average scan values without fetching the terrain textures.
  vec3 normalLocal = normalize(chip.xyz);
  float mineral = 0.435;
  float rough = 0.82;
  ` : `
  // Project the actual stretched surface in a frame that rotates with
  // the chunk. A near-tangent face gets zero weight on that projection.
  vec3 face = normalize(cross(dFdx(grain), dFdy(grain)));
  vec3 outward = face * sign(dot(face, chip.xyz));
  vec3 smoothN = normalize(chip.xyz);
  vec3 axis = normalize(mix(smoothN, outward, 0.38));
  vec3 w = axis * axis;
  vec3 weights = w * w / max(0.0001, dot(w, w));
  vec3 tex = grain * (0.59 + fract(chip.w * 8.31) * 0.56) + vec3(chip.w * 2.71, chip.w, chip.w * 4.93);
  ${samples}
  float mineral = dot(rock, vec3(0.49, 0.39, 0.12));
  float rough = dot(weights, vec3(nx.z, ny.z, nz.z));
  vec3 bump = weights.x * vec3(0.0, nx.x, nx.y) + weights.y * vec3(ny.y, 0.0, ny.x)
    + weights.z * vec3(nz.x, nz.y, 0.0);
  vec3 normalLocal = normalize(smoothN + outward * 0.08 + (bump - axis * dot(bump, axis)) * 1.46);
  `}
  float crevice = smoothstep(0.25, 0.49, mineral);
  float frost = smoothstep(0.24, 1.06, uIceFraction * 0.66 + chip.w * 0.91 - 0.19
    + (mineral - 0.44) * 0.71);
  vec3 ice = mix(vec3(0.17, 0.30, 0.43), vec3(0.67, 0.77, 0.86), crevice);
  // Independent of the cell's ice content, and stable across hull refinement.
  float clarity = smoothstep(0.23, 0.93, fract(chip.w * 37.61));
  float crystal = frost * clarity * (0.35 + 0.65 * crevice);
  vec3 silicate = mix(vec3(0.093, 0.092, 0.099), vec3(0.25, 0.154, 0.093), fract(chip.w * 17.91));
  vec3 base = mix(silicate, ice, frost) * mix(vec3(1.0), vec3(0.47, 0.8, 0.93), crystal);
  vec3 t = vec3(normalLocal.x * axes.x - normalLocal.y * axes.y,
    normalLocal.x * axes.y + normalLocal.y * axes.x, normalLocal.z);
  vec3 n = normalize(vec3(t.x * axes.z - t.z * axes.w, t.y, t.x * axes.w + t.z * axes.z));
  float value = clamp((mineral - 0.445) * 3.45 + 0.82, 0.23, 1.37);
  vec3 albedo = base * value * (0.57 + 0.43 * crevice);
  vec3 bounce = vec3(0.024, 0.034, 0.061) + uPlanetTint * (0.13 * max(dot(n, -normalize(p)), 0.0));
  float glint = frost * (1.46 - rough + 0.42 * crystal);
  vec3 col = albedo * (bounce
    + illuminate(p, n, view, glint, crystal, uStarDir0, uStarColor0 * uStarEnergy0, uStarAngularRadius.x)
    + illuminate(p, n, view, glint, crystal, uStarDir1, uStarColor1 * uStarEnergy1, uStarAngularRadius.y));
  `, gpu);
}

const varyings = `
varying vec4 vAxes;
varying vec3 vDelta;
varying vec4 vChip;
varying vec3 vGrain;
uniform vec3 uBeltEye;
`;

export const debrisVertex = close => /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec4 cell, spin;
attribute vec3 alternate, normalB;
${close ? 'attribute vec3 parentA, parentB;' : ''}
uniform vec3 uCell;
uniform float uInnerR, uOuterR, uTime, uSeed, uOpticalDepth, uOpacity;
uniform vec2 uGaps;
${varyings}
${RING_PROFILE_GLSL}
void main() {
  ${particleMotion(false, close)}
  vDelta = delta;
  vChip = vec4(surface, spin.w);
  vGrain = local;
  vAxes = axes;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(delta, 1.0);
  #include <logdepthbuf_vertex>
}
`;

export const debrisFragment = distant => /* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
${distant ? '' : 'uniform sampler2D rockNormal, rockColor;'}
uniform vec3 uRingRight, uRingNormal, uRingForward, uPlanetTint;
uniform vec3 uStarDir0, uStarDir1, uStarColor0, uStarColor1;
uniform float uStarEnergy0, uStarEnergy1, uPlanetR, uAtmoRimStrength, uIceFraction;
uniform vec2 uStarAngularRadius;
${planetUmbra(false)}
${varyings}
vec3 illuminate(vec3 p, vec3 n, vec3 view, float frost, float crystal, vec3 sun, vec3 flux, float starSize) {
  ${particleLight(false)}
}
void main() {
  #include <logdepthbuf_fragment>
  vec3 delta = vDelta;
  vec4 chip = vChip;
  vec3 grain = vGrain;
  vec4 axes = vAxes;
  ${particleSurface(false, distant)}
  gl_FragColor = vec4(col, 1.0);
}
`;


// Integrate the unresolved dust between the camera and the distant
// optical model. Clip the ray to a finite slab even for horizontal views.
// Noise coordinates stay planet-fixed, with a different shear per height.
export function dustVolume(gpu) {
  const strata = Array.from({ length: 5 }, (_, i) => `
  vec3 p${i} = start + stepRay * ${i}.5;
  float d${i} = p${i}.y / 138.0;
  vec2 q${i} = p${i}.xz * 0.0016 + vec2(d${i} * 0.31, d${i} * 0.09);
  float u${i} = (length(p${i}.xz) - uInnerR) / (uOuterR - uInnerR);
  float t${i} = ringOpticalDensityAt(u${i}, uSeed, uGaps, uOpticalDepth);
  float s${i} = t${i} * exp(-d${i} * d${i}) * (0.32 + ringNoise(q${i}) * 0.89
    + ringNoise(q${i} * 7.3) * 0.56);
  `).join('');
  return shared(`
  vec3 ray = normalize(direction);
  float invSlope = 1.0 / max(0.00001, abs(ray.y));
  float mid = -uBeltEye.y * sign(ray.y) * invSlope;
  float lower = max(0.0, mid - 348.0 * invSlope);
  float upper = min(54000.0, mid + 348.0 * invSlope);
  if (upper <= lower || (abs(ray.y) < 0.00001 && abs(uBeltEye.y) > 348.0)) { discard; }
  vec3 start = uBeltEye + ray * lower;
  vec3 stepRay = ray * ((upper - lower) * 0.2);
  vec3 p = start + stepRay * 2.5;
  // Integrate local optical depth per stratum. A single midpoint in a
  // division would blank the entire column along near-horizontal rays.
  ${strata}
  float density = (s0 + s1 + s2 + s3 + s4) * 0.2;
  float depth = density * min(6.5, (upper - lower) * 0.00043);
  float alpha = (1.0 - exp(-depth)) * (0.49 + 0.51 * smoothstep(0.0, 600.0, abs(uBeltEye.y)))
    * uOpacity * (1.0 - smoothstep(9800.0, 51200.0, lower));
  vec3 color = mix(vec3(0.42, 0.30, 0.23), vec3(0.73, 0.79, 0.91), uIceFraction)
    * (vec3(0.032, 0.048, 0.071) + dustLight(p, ray, uStarDir0, uStarColor0 * uStarEnergy0, uStarAngularRadius.x)
    + dustLight(p, ray, uStarDir1, uStarColor1 * uStarEnergy1, uStarAngularRadius.y));
  `, gpu);
}

export function dustIllumination(gpu) {
  return shared(`
  vec3 light = vec3(dot(sun, uRingRight), dot(sun, uRingNormal), dot(sun, uRingForward));
  vec2 falloff = planetShadowOnRing(p, light, starSize);
  float lit = falloff.x + 0.085 * falloff.y;
  float cosine = dot(light, ray);
  return flux * lit * (0.14 + 0.19 * cosine * cosine + 1.37 * pow(max(0.0, cosine), 12.0));
  `, gpu);
}

export const dustVertex = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 direction;
void main() {
  direction = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;

export const dustFragment = /* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
varying vec3 direction;
uniform vec3 uBeltEye, uRingRight, uRingNormal, uRingForward;
uniform vec3 uStarDir0, uStarDir1, uStarColor0, uStarColor1;
uniform float uStarEnergy0, uStarEnergy1, uPlanetR, uAtmoRimStrength, uIceFraction;
uniform vec2 uStarAngularRadius;
${planetUmbra(false)}
uniform float uInnerR, uOuterR, uSeed, uOpticalDepth, uOpacity;
uniform vec2 uGaps;
${RING_PROFILE_GLSL}
${RING_NOISE_GLSL}
vec3 dustLight(vec3 p, vec3 ray, vec3 sun, vec3 flux, float starSize) {
  ${dustIllumination(false)}
}
void main() {
  #include <logdepthbuf_fragment>
  ${dustVolume(false)}
  gl_FragColor = vec4(color, alpha);
}
`;
