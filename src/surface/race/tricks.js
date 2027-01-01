// What is done in the air, told in points, and what the pack gets for it. In a race it does
// not fill by itself, or hardly: whoever wants to go faster has to fly.
const { abs, max, min } = Math;

/** How the pack is in a race: seconds to fill by itself, how much harder its engines push, what one starts with. */
export const PACE = { fills: 20, power: 1.5, first: .45 };
const LEAST = .55;                                 // seconds in the air that count for anything

/** Of one landing (an event of Ride): points; none where one fell. */
export function points(e) {
  if (e.kind !== 'land') return 0;
  const turns = abs(e.turns) / 180, over = abs(e.over), air = max(0, e.air - LEAST); if (!turns && !over && !e.grab && e.air < .8) return 0;
  const kinds = (turns ? 1 : 0) + (over ? 1 : 0) + (e.grab ? 1 : 0), sum = 60 * air + 100 * turns * (1 + .12 * (turns - 1)) + 320 * over * (1 + .2 * (over - 1)) + (e.grab ? 90 : 0) + (e.switch ? 40 : 0);
  return Math.round(sum * (1 + .25 * max(0, kinds - 1)) * (e.saved ? .5 : 1) / 10) * 10;
}
/** How much of a charge that is worth. */
export const charge = (sum) => min(1, sum / 620);
