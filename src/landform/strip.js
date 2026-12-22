// Long things laid over the ground: ridges, grooves, tongues of lava. Fields
// their records share, from the start of the record; a kind adds its own from
// OWN on. The axis bends as a parabola; lengths are in radians.
export const ALONG = 3, ACROSS = 6, LONG = 9, HALF = 10, BEND = 11, KEY = 12, AGE = 13, RANK = 14, EDGE = 15, OWN = 16;

// The point being worked on, and where the last strip met has it: how far
// along and how far to the side. Kept here because a double passed as an
// argument costs an allocation.
export const Q = new Float64Array(8), PX = 0, PY = 1, PZ = 2, SEE = 3, U = 4, V = 5, SHARE = 6;

// Whether a strip comes within `far` of a point.
export function passes(a, w, x, y, z, far) {
  const u = x * a[w + ALONG] + y * a[w + ALONG + 1] + z * a[w + ALONG + 2], v = x * a[w + ACROSS] + y * a[w + ACROSS + 1] + z * a[w + ACROSS + 2];
  return Math.abs(u) < a[w + LONG] + far && Math.abs(v - a[w + BEND] * u * u) < a[w + EDGE] + 1.15 * far && x * a[w] + y * a[w + 1] + z * a[w + 2] > 0;
}

export function meets(a, w) {
  const x = Q[PX], y = Q[PY], z = Q[PZ], u = x * a[w + ALONG] + y * a[w + ALONG + 1] + z * a[w + ALONG + 2], l = a[w + LONG]; if (u >= l || u <= -l) return false;
  const v = x * a[w + ACROSS] + y * a[w + ACROSS + 1] + z * a[w + ACROSS + 2] - a[w + BEND] * u * u, e = a[w + EDGE]; if (v >= e || v <= -e) return false;
  Q[U] = u; Q[V] = v; return true;
}
