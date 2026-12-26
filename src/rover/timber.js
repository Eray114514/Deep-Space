// What a stem takes to break, and what the car has to give for it.
//
// The work of felling a green stem grows with the cube of its girth; the car
// has what it weighs times the square of its speed. A sapling is hardly felt, a
// young tree costs a good part of the way, a grown one stops her. Joules.
export const felling = (radius) => 4.2e6 * (2 * radius) ** 3;
// thinner than this, it goes down under the bumper whatever the speed (as the trees have it: tree-strikes.js)
export const THIN = .1;
// up to this a stem can also be leaned on until its roots let go
export const SHOVED = .15;

/** Does a stem of that radius give to `mass` at `speed`, after `leant` seconds of being pushed? */
export function gives(radius, mass, speed, leant = 0) {
  if (radius < THIN) return true;
  if (.5 * mass * speed * speed > felling(radius)) return true;
  return radius < SHOVED && leant > .5 + 26 * (radius - THIN);
}
/** What is left of that speed. */
export const speedAfter = (radius, mass, speed) => Math.sqrt(Math.max(.12 * speed * speed, speed * speed - 1.5 * felling(radius) / mass));
