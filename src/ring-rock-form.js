// The form of one rock as the shader turns and stretches it (rockTurn, rockStretch in
// planetary-ring-wgsl.js), so that what the hull meets is what the eye sees.
const part = (w) => (w >>> 8) / 16777216, fract = (x) => x - Math.floor(x);
export const HULL_COUNT = 6;
export const rockLot = (words, k) => fract(part(words[3]) * 2 ** (k * 5 + 1));

export function rockForm({ words, radius }, time) {
  const z = 2 * part(words[2]) - 1, a = 6.2831853 * rockLot(words, 2), s = Math.sqrt(Math.max(0, 1 - z * z));
  const spin = (rockLot(words, 0) - .5) * .42 / Math.max(radius, .2) ** .45;
  const half = .5 * (6.2831853 * fract(part(words[2]) * 512) + time * spin), n = Math.sin(half);
  return {
    radius, hull: words[3] % HULL_COUNT, spin, axis: [s * Math.cos(a), z, s * Math.sin(a)],
    turn: [s * Math.cos(a) * n, z * n, s * Math.sin(a) * n, Math.cos(half)],
    stretch: [.92 + .42 * fract(part(words[1]) * 256), .70 + .30 * fract(part(words[1]) * 1024), .88 + .20 * fract(part(words[0]) * 256)],
  };
}

// How far a point (from the rock's middle) is outside its surface, along the line to the middle.
export function rockGap({ radius, turn: q, stretch }, shape, p) {
  // turned back into the rock's own frame
  const x = -q[0], y = -q[1], z = -q[2], w = q[3];
  const tx = 2 * (y * p[2] - z * p[1]), ty = 2 * (z * p[0] - x * p[2]), tz = 2 * (x * p[1] - y * p[0]);
  let a = p[0] + w * tx + y * tz - z * ty, b = p[1] + w * ty + z * tx - x * tz, c = p[2] + w * tz + x * ty - y * tx;
  const far = Math.hypot(a, b, c);
  if (far < 1e-6) return -radius;
  a /= stretch[0]; b /= stretch[1]; c /= stretch[2];
  const n = Math.hypot(a, b, c);
  return far - radius * shape(a / n, b / n, c / n) * far / n;
}
