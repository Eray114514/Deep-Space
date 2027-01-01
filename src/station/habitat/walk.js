// Where one can stand in the living ring, from the plan that comes with the package.
// x and z in the frame of the plan; the ends of the corridor are bent and have a frame of their own.
const RADIUS = .24;
const inside = (r, x, z, by = 0) => x >= r[0] - by && x <= r[2] + by && z >= r[1] - by && z <= r[3] + by;

/** doors: { cabin, landing, car } 0..1; the way through one is free from .8 on. */
export function free(home, x, z, doors) {
  const { walk, blocks, bent } = home, a = bent.degrees * Math.PI / 180;
  for (const r of Object.values(blocks)) if (inside(r, x, z)) return false;
  if (walk.cabin.some((r, i) => inside(r, x, z) && (i === 0 || doors.cabin > .8))) return true;
  if (walk.hall.some((r) => inside(r, x, z))) return true;
  if (doors.landing > .8 && doors.car > .8 && walk.landing.some((r) => inside([r[0], r[1] - .08, r[2], r[3] + .08], x, z))) return true;     // (a hand's breadth on, to where the car begins)
  if (walk.car.some((r) => inside(r, x, z))) return true;
  // beyond the bends: distance along the segment, and across it from the inner wall
  for (const [key, side] of [['right', 1], ['left', -1]]) {
    const dx = (x - bent.at[side > 0 ? 0 : 1]) * side, dw = -z, along = dx * Math.cos(a) - dw * Math.sin(a), across = dx * Math.sin(a) + dw * Math.cos(a), r = bent[key];
    if (along >= r[0] - .3 && along <= r[2] && across >= r[1] && across <= r[3]) return true;
  }
  return false;
}
/** A step that slides along what is in its way. */
export function step(home, from, dx, dz, doors) {
  const { x, z } = from;
  if (free(home, x + dx, z + dz, doors)) { from.x += dx; from.z += dz; } else if (free(home, x + dx, z, doors)) from.x += dx; else if (free(home, x, z + dz, doors)) from.z += dz;
  return from;
}
export { RADIUS };
