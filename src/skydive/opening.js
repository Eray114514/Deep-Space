// An opening, from the hand that goes back for the pilot chute to a wing that
// flies: what happens when. Body, lines, cloth, eye and sound all read this one
// clock, in the seconds of an unhurried opening, so that they keep one time.

export const OPENING = 3.7;
export const BEATS = {
  grip: .34,                // the hand has the pilot chute
  throw: .54,               // and lets go of it, out to the side
  catch: .70,               // it fills, and pulls the pin
  bag: .76,                 // the bag is off the back; the lines run out of it
  stretch: 1.16,            // they are all out: the one big blow
  slips: [1.62, 2.02, 2.40],    // the slider gives way, three times
  tips: [2.56, 2.72],       // the end cells snap open, one side before the other
  toggles: [2.72, 3.34],    // the hands go up for the steering loops, and have them
};
/** As shares of the whole, which is how the controller counts (deployT). */
export const BEAT_AT = Object.fromEntries(Object.entries(BEATS).map(([k, v]) => [k, Array.isArray(v) ? v.map((t) => t / OPENING) : v / OPENING]));

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const step = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** Fast and high it takes its time; low down it is over sooner, and harder. */
export function openingSeconds(speed, agl, g = 9.8, thin = 0) {
  // (thin air takes longer to fill it)
  const calm = OPENING * (1 + .22 * step(speed, 90, 220) + .35 * thin);
  // the height that an unhurried one eats, and some to fly in
  const need = (1.62 * speed + 52 * g / 9.8) * (1 + .9 * thin);
  return calm * clamp(agl / need, .26, 1);
}

/** Below this the automatic opener pulls. */
export const automaticHeight = (sink, g = 9.8, thin = 0) => Math.max(46, sink * 2.35 + 24 + 4 * Math.max(0, g - 9.8)) * (1 + 1.1 * thin);

/** Where the slider is on the lines: 1 against the cloth, 0 down on the risers. */
export function sliderAt(t) {
  const [a, b, c] = BEATS.slips;
  const rattle = .012 * Math.sin(t * 47) * step(t, BEATS.stretch, a) * (1 - step(t, c, c + .2));
  return clamp(1 - .17 * step(t, a, a + .13) - .30 * step(t, b, b + .14) - .53 * step(t, c, c + .24) + rattle, 0, 1);
}

/** How far a cell's mouth is open. `out` is 0 for the middle one, 1 at a tip. */
export function mouthAt(t, out, right) {
  if (out > .68) return step(t, BEATS.tips[right ? 1 : 0] + (out - .68) * .35, BEATS.tips[right ? 1 : 0] + .16 + (out - .68) * .35);
  return .55 * step(t, BEATS.stretch + .10 + out * .55, BEATS.stretch + .42 + out * .65) + .45 * step(t, BEATS.slips[1] + out * .4, BEATS.slips[1] + .3 + out * .5);
}

/** The air's hold on it all: v' = g - drag v^2, `last` being that of the open wing. */
export function dragAt(t, falling, last) {
  if (t < BEATS.stretch) return falling;
  const [a, b, c] = BEATS.slips, held = .0085;
  // the bundle on the end of the lines, and the blow as it comes tight
  const blow = .020 * Math.exp(-Math.pow((t - BEATS.stretch - .07) / .06, 2));
  const spread = held + .011 * step(t, a, a + .16) + .040 * step(t, b, b + .20) + (last - held - .051) * step(t, c, c + .55);
  return Math.max(falling, spread) + blow;
}

/** What the eye and the body feel of it: 1 at the blow, less at each slip. */
export function shockAt(t) {
  const hit = (at, much, fall) => (t < at ? 0 : much * Math.min(1, (t - at) / .05) * Math.exp(-Math.max(0, t - at - .05) / fall));
  const [a, b, c] = BEATS.slips, [l, r] = BEATS.tips;
  return hit(BEATS.stretch, 1, .22) + hit(a + .06, .24, .10) + hit(b + .06, .30, .12) + hit(c + .08, .34, .14) + hit(l + .06, .20, .08) + hit(r + .06, .20, .08);
}
