// Small helpers on [x, y, z] arrays for the plant generators.
export const UP = [0, 1, 0];
export const GOLDEN_ANGLE = 2.399963;

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
// (a square root, not Math.hypot: growing trees asks for some millions of these)
export const len = (a) => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
export const madd = (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
export const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export function norm(a, fallback = UP) {
  const l = len(a);
  return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : fallback.slice();
}
// rotate v around unit axis k by angle (Rodrigues)
export function rotate(v, k, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const kv = cross(k, v), kd = dot(k, v) * (1 - c);
  return [v[0] * c + kv[0] * s + k[0] * kd, v[1] * c + kv[1] * s + k[1] * kd, v[2] * c + kv[2] * s + k[2] * kd];
}
// a unit vector perpendicular to axis, turned `angle` around it
export function perpendicular(axis, angle) {
  const reference = Math.abs(axis[1]) < 0.9 ? UP : [1, 0, 0];
  return rotate(norm(cross(axis, reference)), axis, angle);
}
// v without its part along the unit vector axis, normalised
export const across = (v, axis, fallback) => norm(sub(v, scale(axis, dot(v, axis))), fallback ?? perpendicular(axis, 0));
