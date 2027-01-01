// The lift by the clock: when its doors move, how it gathers way, what of the shaft
// is behind the glass. Pure arithmetic; the lab and the game play the same ride.
const clamp = (v) => Math.min(1, Math.max(0, v));

export const TIMES = {
  open: 1.65,        // both pairs of leaves, the car's a breath ahead of the landing's
  lead: .10,
  shut: 1.95,
  hold: .55,         // shut, before it moves
  gather: 2.6,       // from rest to full speed, and back
  ride: 12.0,        // from rest to rest
  settle: .45,       // at rest, before the doors open
};
/** The drop between the landings is a whole number of modules, so the shaft stands alike at both. */
export const MODULE = 6, MODULES = 11, LENGTH = MODULE * MODULES;
export const SPEED = LENGTH / (TIMES.ride - TIMES.gather);    // about 7 m/s
/** Modules counted downwards from the ring's landing; these are the open ones. */
export const OPEN = [4, 7];
/** And these have a landing of their own across the shaft. Both ends of the ride do; the rest keep no beat. */
export const DOORS = [-4, 0, 3, 8, 11, 15, 18];
const FOOT = -1.8, RING = 5.2;       // foot of the module behind the car at rest; its lamp ring over its foot
/** So many modules over the car and under it: who stands at the glass looks a long way down. */
export const ABOVE = 4, BELOW = 8;

/** A leaf is let go gently, runs, and is caught before it meets the frame. */
export function leaf(t, seconds) {
  const x = clamp(t / seconds);
  if (x < .28) return .5 * x * x / .28 / .62;
  if (x < .52) return (.14 + (x - .28)) / .62;
  const y = (x - .52) / .48;
  return (.38 + .24 * (1 - (1 - y) * (1 - y))) / .62;
}
/** Metres gone after so many seconds. The changes of speed are rounded off: no jerk at either end. */
export function gone(t) {
  const { ride, gather } = TIMES, up = (s) => { const x = clamp(s / gather); return SPEED * gather * (x ** 3 - x ** 4 / 2); };
  if (t <= gather) return up(t);
  if (t < ride - gather) return up(gather) + SPEED * (t - gather);
  return LENGTH - up(ride - t);
}
export const speedAt = (t) => { const { ride, gather } = TIMES, x = clamp(Math.min(t, ride - t) / gather); return SPEED * x * x * (3 - 2 * x); };

/** Feet of the modules round the car when it is so many metres below the ring's landing. */
export function shaftAt(metres) {
  const own = Math.floor((metres + 1.2 - FOOT - .001) / MODULE), rows = [];
  for (let i = own - ABOVE; i <= own + BELOW; i++) { const open = i >= OPEN[0] && i <= OPEN[1]; rows.push({ number: i, open, kind: open ? 'open' : DOORS.includes(i) ? 'door' : 'shut', y: metres - i * MODULE + FOOT }); }
  return rows;
}
/** 0..1: how much of the glass has open sky behind it. */
export const daylight = (metres) => clamp((metres - OPEN[0] * MODULE + FOOT + MODULE - .1) / 2.2) * clamp((2.3 - (metres - OPEN[1] * MODULE + FOOT)) / 2.2);
/** Heights, in the car, of the lamp ring that is going by and the one after it. */
export function rings(metres) {
  const y = ((metres + FOOT + RING) % MODULE + MODULE) % MODULE;
  return [y, y - MODULE];
}
