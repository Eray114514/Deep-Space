import { RING_PROFILE_GLSL, RING_NOISE_GLSL } from './ring-optics.js';

// Keep both renderers on the same cell positions, radii, spin and lighting.
// The snippets only use immutable locals, scalar swizzles and common builtins.
function shared(source, gpu) {
  if (!gpu) return source;
  return source.replace(/\b(float|vec[234]) (\w+) =/g, 'let $2 =')
    .replace(/\b(vec[234])\(/g, '$1f(')
    .replace(/\bu[A-Z]\w*/g, 'U.$&')
    .replaceAll('dFdx', 'dpdx').replaceAll('dFdy', 'dpdy');
}

export function particleMotion(gpu) {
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
  float fracture = sin(dot(position, vec3(3.1, 5.2, 1.7)) + spin.x);
  vec3 q = position * vec3(0.9 + 0.76 * spin.z, 0.48 + 0.68 * fract(spin.x), 0.8)
    * (0.94 + 0.21 * fracture + 0.09 * cos(position.x * 11.0 + position.z * 7.0 + spin.y));
  vec3 rot = vec3(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a), q.z);
  vec3 hull = vec3(rot.x * cos(b) - rot.z * sin(b), rot.y, rot.x * sin(b) + rot.z * cos(b));
  vec3 delta = center + hull * radius;
  `, gpu);
}

export function particleLight(gpu) {
  return shared(`
  vec3 light = vec3(dot(sun, uRingRight), dot(sun, uRingNormal), dot(sun, uRingForward));
  float behind = min(dot(p, light), 0.0);
  float softness = max(1.0, abs(behind) * uStarAngularRadius);
  float lit = smoothstep(-softness, softness, length(p - light * behind) - uPlanetR);
  float diffuse = max(dot(n, light), 0.0);
  float rim = pow(1.0 - abs(clamp(dot(n, view), -1.0, 1.0)), 3.0);
  float gleam = pow(max(0.0, dot(reflect(-light, n), view)), 18.0);
  return flux * lit * (diffuse * 1.52 + frost * (0.24 * gleam + rim * 0.36));
  `, gpu);
}

export function particleSurface(gpu) {
  return shared(`
  vec3 view = normalize(-delta);
  vec3 face = normalize(cross(dFdx(delta), dFdy(delta)));
  vec3 outward = face * sign(dot(face, view));

  vec3 p = delta + uBeltEye;
  float frost = smoothstep(0.18, 1.18, uIceFraction * 0.73 + chip.w * 0.82 - 0.19);
  vec3 base = mix(vec3(0.22, 0.16, 0.12), vec3(0.81, 0.88, 0.98), frost);
  vec3 r = grain * 6.7 + vec3(chip.w * 4.1);
  vec2 facet = vec2(r.x + 0.72 * r.z, r.y + r.z * 0.42);
  float vein = ringNoise(facet * 1.73 + vec2(ringNoise(r.zy * 1.2))) - 0.5;
  float grit = ringNoise(r.yz * 6.7 + r.xx * 4.3 + vec2(vein * 2.3)) - 0.5;
  float flake = ringNoise(facet * 23.0 + vec2(grit)) - 0.5;
  float detail = 1.0 - smoothstep(0.012, 0.12, length(fwidth(grain)));
  float micro = 1.0 - smoothstep(0.002, 0.019, length(fwidth(grain)));
  vec3 n = normalize(outward + chip.xyz * 0.65 + detail * vec3(vein, grit, vein * grit) * 0.72);
  vec3 albedo = base * (0.67 + 0.29 * chip.w + detail * (vein * 0.55 + grit * 0.41) + micro * flake * 0.36);
  vec3 bounce = vec3(0.024, 0.031, 0.052) + uPlanetTint * (0.14 * max(dot(n, -normalize(p)), 0.0));
  vec3 col = albedo * (bounce
    + illuminate(p, n, view, frost, uStarDir0, uStarColor0 * uStarEnergy0)
    + illuminate(p, n, view, frost, uStarDir1, uStarColor1 * uStarEnergy1));
  `, gpu);
}

const varyings = `
varying vec3 vDelta;
varying vec4 vChip;
varying vec3 vGrain;
uniform vec3 uBeltEye;
`;

export const debrisVertex = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec4 cell, spin;
uniform vec3 uCell;
uniform float uInnerR, uOuterR, uTime, uSeed, uOpticalDepth, uOpacity;
uniform vec2 uGaps;
${varyings}
${RING_PROFILE_GLSL}
void main() {
  ${particleMotion(false)}
  vDelta = delta;
  vChip = vec4(hull, spin.w);
  vGrain = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(delta, 1.0);
  #include <logdepthbuf_vertex>
}
`;

export const debrisFragment = /* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uRingRight, uRingNormal, uRingForward, uPlanetTint;
uniform vec3 uStarDir0, uStarDir1, uStarColor0, uStarColor1;
uniform float uStarEnergy0, uStarEnergy1, uPlanetR, uStarAngularRadius, uIceFraction;
${varyings}
${RING_NOISE_GLSL}
vec3 illuminate(vec3 p, vec3 n, vec3 view, float frost, vec3 sun, vec3 flux) {
  ${particleLight(false)}
}
void main() {
  #include <logdepthbuf_fragment>
  vec3 delta = vDelta;
  vec4 chip = vChip;
  vec3 grain = vGrain;
  ${particleSurface(false)}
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
    * (vec3(0.032, 0.048, 0.071) + dustLight(p, ray, uStarDir0, uStarColor0 * uStarEnergy0)
    + dustLight(p, ray, uStarDir1, uStarColor1 * uStarEnergy1));
  `, gpu);
}

export function dustIllumination(gpu) {
  return shared(`
  vec3 light = vec3(dot(sun, uRingRight), dot(sun, uRingNormal), dot(sun, uRingForward));
  float behind = min(dot(p, light), 0.0);
  float penumbra = max(1.0, abs(behind) * uStarAngularRadius);
  float lit = smoothstep(-penumbra, penumbra, length(p - light * behind) - uPlanetR);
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
uniform float uStarEnergy0, uStarEnergy1, uPlanetR, uStarAngularRadius, uIceFraction;
uniform float uInnerR, uOuterR, uSeed, uOpticalDepth, uOpacity;
uniform vec2 uGaps;
${RING_PROFILE_GLSL}
${RING_NOISE_GLSL}
vec3 dustLight(vec3 p, vec3 ray, vec3 sun, vec3 flux) {
  ${dustIllumination(false)}
}
void main() {
  #include <logdepthbuf_fragment>
  ${dustVolume(false)}
  gl_FragColor = vec4(color, alpha);
}
`;
