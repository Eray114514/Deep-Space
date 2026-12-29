// A mountain to ride down, for tools/board-lab.html: 2.4 km of it, falling to -Z.
const { sin, max, min, abs, floor, exp, PI } = Math;
const clamp = (x, a, b) => min(b, max(a, x)), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const LONG = 2400;

function hash(i, j) { let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; }
function bumps(x, z) {
  const i = floor(x), j = floor(z), u = x - i, v = z - j, a = u * u * u * (u * (u * 6 - 15) + 10), b = v * v * v * (v * (v * 6 - 15) + 10);
  const p = hash(i, j), q = hash(i + 1, j), r = hash(i, j + 1), s = hash(i + 1, j + 1);
  return (p + (q - p) * a + (r - p) * b + (p - q - r + s) * a * b) * 2 - 1;
}

/** The line down the middle of it. */
export const middle = (z) => { const d = max(0, -z); return (26 * sin(d / 165) + 11 * sin(d / 67 + 1) - 11 * sin(1)) * smooth(0, 160, d); };
const drop = (d) => .37 * d + 7.5 * (1 - Math.cos(d / 95)) + 1.9 * sin(d / 33) + .45 * sin(d / 11.5 + 1);

// What there is to jump off: how far down, how far to the side of the middle, how wide, how high, how long the way up it
export const KICKERS = [[150, 0, 5, 1.0, 9], [270, -9, 5, 1.7, 11], [272, 10, 4.5, 1.1, 9], [420, 3, 6, 2.3, 13], [585, -6, 5, 1.5, 10], [600, 12, 5, 2.6, 14], [790, 0, 7, 3.0, 15], [980, -10, 5, 1.3, 9], [1010, 6, 5, 2.0, 12], [1200, 0, 7, 3.4, 16], [1420, 8, 5, 1.6, 10], [1600, -4, 6, 2.6, 14], [1830, 0, 7, 3.2, 15], [2080, 0, 6, 2.4, 13]]
  .map(([d, x, w, h, long]) => ({ z: -d, x: middle(-d) + x, w, h, long }));

export function height(x, z) {
  const far = max(0, -z), d = far < LONG ? far : LONG + 70 * (1 - exp((LONG - far) / 70)), off = x - middle(z), wide = abs(off);
  let y = -(drop(d) - drop(0)) * (.30 + .70 * smooth(0, 60, d)) + max(0, z) * .10;
  // a wide gully, steeper toward its walls
  y += .0042 * wide * wide * (1 - .55 * smooth(30, 90, wide)) + 26 * smooth(62, 150, wide) * (.75 + .25 * bumps(x / 60, z / 60));
  const wall = smooth(48, 130, wide);
  if (wall) y += wall * (abs(bumps(x / 47 + 3, z / 41)) * -15 + abs(bumps(x / 19, z / 17 + 5)) * -6.5 + abs(bumps(x / 8, z / 7.4)) * -2.6 + 9) - .0024 * max(0, wide - 190) ** 2 * (1 - smooth(330, 460, wide)) ;
  const calm = smooth(20, 90, d);
  y += (bumps(x / 31, z / 27) * 1.05 + bumps(x / 11 + 7, z / 13) * .26) * calm + bumps(x / 4.7 + 3, z / 5.3) * .035 * calm;
  for (const k of KICKERS) {
    const s = -(z - k.z);              // past the lip
    if (s < -k.long || s > 5) continue;
    const side = 1 - smooth(k.w * .72, k.w * 1.25, abs(x - k.x)); if (!side) continue;
    const t = (s + k.long) / k.long;
    y += k.h * side * (s < 0 ? t * t * (1.25 - .25 * t) : 1 - smooth(0, 1.6 + k.h * .5, s));
  }
  return y;
}
export const COURSE = { long: LONG, wide: 170 };
export { hash, bumps, smooth, clamp, PI, exp };
