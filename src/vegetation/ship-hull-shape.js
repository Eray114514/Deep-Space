// The hull as trees feel it, in the ship's own frame (nose at -z, metres).
//
// A body lofted through ellipses that are wider at the chine than above or
// below it, and the swept slab of the wings. Only what is needed to push wood
// aside: how far a point is from the skin, and which way is out. The numbers
// are read off the model (assets/halcyon/halcyon.glb) and written into the
// tree shader as well.

// along z: half width, height over the chine, depth under it, height of the chine
export const HULL_LOFT = [
  [-20.8, 0.5, 0.4, 0.5, -0.4], [-18, 2.4, 0.8, 1.6, -0.1], [-14, 4.3, 1.7, 1.5, 0], [-10, 6, 3.6, 1.5, 0.1],
  [-4, 8.7, 3.9, 1.8, 0.3], [4, 10.3, 3.7, 2.1, 0.6], [14, 9.4, 3.5, 1.9, 0.6], [18.6, 8.4, 2.6, 1.6, 0.8], [20, 6.6, 1.2, 1, 1.4],
];
// half span, underside and top, trailing edge, and where the leading edge runs at the root and how it sweeps
export const HULL_WING = { half: 17.9, low: 0.1, high: 0.9, end: 10.7, root: 7, lead: -2.1, sweep: 0.97 };

// Exact (x, z) of the three footpads of the landing gear, nose, starboard, port.
export const GEAR_PADS = Object.freeze([Object.freeze([0.0, -7.60]), Object.freeze([6.15, 9.70]), Object.freeze([-6.15, 9.70])]);
// the hinge of the stern ramp (height, z) and half its width
export const RAMP_HINGE = [-0.06, 15.15], RAMP_HALF = 2.18;

const mix = (a, b, t) => a + (b - a) * t;
const SWEPT = Math.hypot(1, HULL_WING.sweep);
// the height the wings lie at, and near enough that of the chine
export const HULL_PLANE = 0.5;

// The way out over the stern ramp, which a ship that sets down has to keep
// free. What is in it goes aside or back, never up.
const RAMP = { half: 2.7, low: -3.5, high: 6, start: 17.5, end: 26 };
export function rampDistance(x, y, z, out) {
  const side = Math.abs(x) - RAMP.half, back = z - RAMP.end, front = RAMP.start - z, tall = Math.max(RAMP.low - y, y - RAMP.high);
  const across = Math.max(side, back);
  if (out) { out[1] = 0; out[0] = side > back ? Math.sign(x) || 1 : 0; out[2] = side > back ? 0 : 1; }
  return Math.max(across, front, tall);
}

// Metres from the skin of the body, negative inside; `out` takes the direction away from it.
export function bodyDistance(x, y, z, out) {
  const n = HULL_LOFT.length, first = HULL_LOFT[0][0], last = HULL_LOFT[n - 1][0];
  const at = z < first ? first : z > last ? last : z;
  let i = 0;
  while (i < n - 2 && at > HULL_LOFT[i + 1][0]) i++;
  const p = HULL_LOFT[i], q = HULL_LOFT[i + 1], span = q[0] - p[0], t = (at - p[0]) / span;
  const mid = mix(p[4], q[4], t), k = y > mid ? 2 : 3;
  const a = mix(p[1], q[1], t), b = mix(p[k], q[k], t), X = x / a, Y = (y - mid) / b;
  const r = Math.max(1e-4, Math.sqrt(X * X + Y * Y));
  let gx = X / (a * r), gy = Y / (b * r);
  // (how the skin itself runs along z, below the point: far off the tip of the nose the point's own slope says it is near)
  let gz = -((X * X * (q[1] - p[1]) / a + Y * Y * (q[k] - p[k]) / b) / r + Y * (q[4] - p[4]) / b) / (span * r);
  const g = Math.max(0.05, Math.sqrt(gx * gx + gy * gy + gz * gz));
  let d = (r - 1) / g;
  gx /= g; gy /= g; gz /= g;
  if (z !== at) {
    // past the nose or the stern
    const end = z - at, over = Math.max(0, d), far = Math.sqrt(over * over + end * end);
    gx *= over / far; gy *= over / far; gz = end / far; d = far;
  }
  if (out) { out[0] = gx; out[1] = gy; out[2] = gz; }
  return d;
}

// How far (x, z) is from the edge of the wings, in their plane. A stem that
// goes through it is much longer than a wing is thick: it is driven before the
// edge it met, never up or down. `edge`: hold to that one (0 leading, 1 tip, 2 trailing).
export function wingEdge(x, z, out, edge = -1) {
  const w = HULL_WING, side = Math.abs(x), sign = x < 0 ? -1 : 1;
  const lead = (w.lead + w.sweep * (side - w.root) - z) / SWEPT, tip = side - w.half, tail = z - w.end, plan = Math.max(lead, tip, tail);
  const at = plan < 0 && edge >= 0 ? edge : plan === lead ? 0 : plan === tip ? 1 : 2;
  if (out) {
    out[0] = at === 0 ? sign * w.sweep / SWEPT : at === 1 ? sign : 0; out[1] = 0; out[2] = at === 0 ? -1 / SWEPT : at === 2 ? 1 : 0;
    out.edge = at;
  }
  return at === 0 ? lead : at === 1 ? tip : tail;
}

// Metres from the skin of the whole hull, the wings a slab, for whatever is not a stem across them.
export function hullDistance(x, y, z, out) {
  const w = HULL_WING, d = bodyDistance(x, y, z, out), flat = Math.max(w.low - y, y - w.high);
  if (flat >= d) return d;
  const plan = wingEdge(x, z, null), wing = plan > 0 && flat > 0 ? Math.sqrt(plan * plan + flat * flat) : Math.max(plan, flat);
  if (wing >= d) return d;
  if (out) {
    const rise = y > (w.low + w.high) / 2 ? 1 : -1;
    wingEdge(x, z, out);
    if (plan > 0 && flat > 0) { out[0] *= plan / wing; out[2] *= plan / wing; out[1] = rise * flat / wing; } else if (plan <= flat) set(out, 0, rise, 0);
  }
  return wing;
}
const set = (a, x, y, z) => { a[0] = x; a[1] = y; a[2] = z; };
