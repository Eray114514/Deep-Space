// How much air there is to fall through. Under a full sky a jump is what it always was; where
// the air is thin one falls faster and the wing has little to hold on to; where there is none
// a wing is of no use, and the suit's jets bring one down (src/skydive/descent.js).

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

export const NONE = .0055;                 // bar: with less than this no sky is drawn either (planet.js)
const FULL = .25;                          // from here on up the wing flies as it does at home

/** 0 where a wing has all the air it needs, 1 where there is the least that will still carry one; null where there is none. */
export function thinness(planet) {
  if (!planet) return 0;
  const bar = planet.atmosphere?.pressureBar;
  if (planet.airless || planet.atmoDensity <= .02 || bar < NONE) return null;
  if (!(bar >= 0)) return 0;
  const x = clamp(Math.log(FULL / bar) / Math.log(FULL / NONE), 0, 1);
  return x * x * (3 - 2 * x);
}

export const bare = (planet) => thinness(planet) === null;

/** Words that speak of a parachute have others of the same name for where there is no air. */
export const jumpWords = (key, planet) => (bare(planet) ? key + 'Bare' : key);
