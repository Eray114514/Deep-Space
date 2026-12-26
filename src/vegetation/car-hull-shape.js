// ARGALI as trees feel her, in her own frame (nose at -z, wheels on y = 0,
// metres): the nose with its bonnet and the tub, and the cab with its roof.
// Read off the model (assets/rover/argali.glb); the tree shader has the same.
export const CAR_SILL = 0.5;                    // what is lower than this goes under her
// half width, underside, top, front, back
export const CAR_BOXES = [[1.45, CAR_SILL, 1.42, -3.3, 3.3], [1.28, 1.42, 2.5, -1.75, 3.1]];

// Where whoever drives her sits: half width, floor, roof, back wall, and the foot of the
// windscreen with how far it comes back for every metre up. No twig is drawn in there.
export const CAR_ROOM = { half: 1.2, floor: 0.6, roof: 2.42, back: 0.9, foot: -2.32, sill: 1.42, rake: 0.72 };

// metres a second: from here on a stem breaks at the bumper and turns over backwards;
// slower, she leans it over before her until its roots let go
export const CAR_SHEARS = 5;

const MET = { box: null, at: 0, x0: 0, y0: 0, z0: 0, x1: 0, y1: 0, z1: 0, wood: 0 };

/**
 * Where a stem from (x, y, z) along (dx, dy, dz) goes through her: the stretch
 * inside the box it is longest in, `at` how far along its middle is. Or null.
 */
export function carMeets(x, y, z, dx, dy, dz, wood) {
  let long = 0;
  for (const box of CAR_BOXES) {
    const [w, low, high, front, back] = box;
    let a = 0, b = 1;
    for (const [p, d, lo, hi] of [[x, dx, -w - wood, w + wood], [y, dy, low - wood, high + wood], [z, dz, front - wood, back + wood]]) {
      if (Math.abs(d) < 1e-6) { if (p < lo || p > hi) a = 2; continue; }
      const p0 = (lo - p) / d, p1 = (hi - p) / d;
      a = Math.max(a, Math.min(p0, p1)); b = Math.min(b, Math.max(p0, p1));
    }
    if (b - a <= long) continue;
    long = b - a;
    Object.assign(MET, { box, at: (a + b) / 2, wood, x0: x + dx * a, y0: y + dy * a, z0: z + dz * a, x1: x + dx * b, y1: y + dy * b, z1: z + dz * b });
  }
  return long > 0 ? MET : null;
}

/**
 * How far that stretch has to go to be out of her, and in `out` which way: the
 * shortest, but never back through her against the way she goes. A stem that
 * stands cannot go up. `m` and `v` her axes and velocity in the frame of the planet.
 */
export function carExit(met, m, v, stands, out) {
  const [w, , high, front, back] = met.box, { wood } = met;
  const ahead = -(m[6] * v[0] + m[7] * v[1] + m[8] * v[2]);
  let best = Infinity;
  const way = (deep, x, y, z) => { if (deep < best) { best = deep; out[0] = x; out[1] = y; out[2] = z; } };
  way(Math.max(met.x0, met.x1) + w + wood + (stands ? 0.25 : 0), -1, 0, 0);
  way(w + wood - Math.min(met.x0, met.x1) + (stands ? 0.25 : 0), 1, 0, 0);
  if (ahead > -0.3) way(Math.max(met.z0, met.z1) - front + wood, 0, 0, -1);
  if (ahead < 0.3) way(back + wood - Math.min(met.z0, met.z1), 0, 0, 1);
  if (!stands) way((high + wood - Math.min(met.y0, met.y1)) * 0.7, 0, 1, 0);
  return best;
}
