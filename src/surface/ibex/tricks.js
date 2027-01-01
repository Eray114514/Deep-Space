// What can be done with a bicycle in the air: how long each takes, and what of the body lets go
// of what and when. The law (ride.js) keeps the clock and the whole turns; the body (rider.js)
// does them. `u` is how far along one is, 0..1.
const { min, max, abs } = Math;
const clamp = (x, a, b) => min(b, max(a, x));
/** From 0 to 1 between a and b, still at both ends and with no jolt in between. */
export const ease = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); };
/** Up between a and b, down again between c and d. */
export const swell = (a, b, c, d, x) => ease(a, b, x) * (1 - ease(c, d, x));
/** The same, but nobody is held still between b and c: they go a little farther, and begin to come back. */
export const stretch = (a, b, c, d, x) => swell(a, b, c, d, x) * (1 + min(.09, 5 * (c - b) ** 2) * Math.sin(Math.PI * clamp((x - b) / (c - b), 0, 1)) ** 2);

// least, best: seconds. hands, feet: [when it is let go, when it is held again], the left one, the right one.
// round: whole turns of the frame about the head (whip) or of the bars (bar); lay: laid flat.
export const ACTS = {
  table: { least: .52, best: .86, name: '压平车身' },
  whip: { least: .46, best: .80, name: '摆尾' },
  barspin: { least: .62, best: .82, name: '转把', bar: 1, hands: [[.18, .86], [.12, .80]] },
  nohand: { least: .70, best: 1.02, name: '双手离把', hands: [[.19, .89], [.19, .89]] },
  nofoot: { least: .60, best: .92, name: '双脚离踏', feet: [[.13, .88], [.13, .88]] },
  tailwhip: { least: .72, best: .96, name: '甩车尾', whip: 1, feet: [[.08, .87], [.12, .96]] },
  superman: { least: .92, best: 1.25, name: '超人', hands: [null, [.08, .93]], feet: [[.10, .89], [.10, .91]] },
};
// So far along one is when the next may begin: the frame and the bars have come all the way round by then
export const HANDS_ON = .86;
export const NAMES = { back: '后空翻', front: '前空翻', spin: '转体', cork: '斜轴翻转' };

// Thrown off it (tumble.js): seconds that takes in all; till what fell lies still; between which the bicycle comes up; metres
// ahead of it at which they come to lie, and how much of that way it has come up to them
export const FALL = 2.7, SLIDES = 1.02, RIGHTS = [1.02, 1.52], AHEAD = 1.75, FOLLOWS = AHEAD - .06;
export const follows = (t) => ease(1.04, 1.70, t);

const run = (x) => x * x * x * x * (x * (x - 3) + 2.5);       // what `ease` comes to by then, added up
const KICK = .26, CATCH = .36, WHOLE = 1 - (KICK + CATCH) / 2;
/** How much of a whole turn has been made: kicked off smartly, let run, and caught. */
export function kicked(a, b, u) {
  const t = clamp((u - a) / (b - a), 0, 1), x = (t - 1 + CATCH) / CATCH;
  return (t < KICK ? KICK * run(t / KICK) : x <= 0 ? t - KICK / 2 : 1 - CATCH - KICK / 2 + CATCH * (x - run(x))) / WHOLE;
}

/**
 * One press in the air. way: { side: -1 left, 1 right; pitch: 1 pulled back, -1 pushed ahead }; time: seconds there are;
 * turning: it goes round as a whole already; last: what was done before, which is not done again at once; flown: what was done on this flight.
 */
export function choose({ side = 0, pitch = 0, time, turning = false, last = null, flown = [], count = 0 }) {
  const fits = (kind) => time >= ACTS[kind].least;
  if (side) return ['tailwhip', 'table', 'whip'].find((k) => fits(k) && !flown.includes(k)) || (fits('table') ? 'table' : 'whip');
  if (pitch > 0) return fits('nohand') ? 'nohand' : fits('nofoot') ? 'nofoot' : 'whip';
  if (pitch < 0) return fits('superman') ? 'superman' : fits('nofoot') ? 'nofoot' : 'whip';
  const list = (turning ? ['barspin', 'tailwhip', 'nohand', 'nofoot'] : ['tailwhip', 'table', 'barspin', 'superman', 'nohand', 'nofoot', 'whip']).filter((k) => fits(k) && k !== last);
  // with time to spare the great ones come first
  return list.length ? list[count % list.length] : time > .36 ? 'whip' : null;
}
export { clamp, abs };
