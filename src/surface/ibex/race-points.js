// What a flight on IBEX is worth, and what its jets get for it: as ../race/tricks.js has it for
// the board, but a bicycle flies longer, and more can be done with it while it does.
const { abs, max, min, round } = Math;

/** The jets in a race: seconds in which a charge fills by itself, how much harder they push, what one starts with. */
export const PACE = { fills: 16, power: 1.35, first: .5 };
const LEAST = .7;                                  // seconds in the air that count for anything
const WORTH = { whip: 60, table: 90, nofoot: 110, nohand: 130, barspin: 150, tailwhip: 210, superman: 230 };

/** Of one landing, told as IbexRun tells it (turns in degrees): points; none where one fell. */
export function points(e) {
  if (e.kind !== 'land') return 0; const turns = abs(e.turns || 0) / 180, over = abs(e.over || 0), list = e.tricks || [], air = max(0, e.air - LEAST); if (!turns && !over && !list.length && e.air < 1) return 0;
  // (the same thing done again on one flight is worth less each time)
  let sum = 45 * min(air, 6) + 85 * turns * (1 + .10 * max(0, turns - 1)) + 260 * over * (1 + .2 * max(0, over - 1)); const seen = {}; for (const k of list) { sum += (WORTH[k] ?? 60) * .55 ** (seen[k] || 0); seen[k] = (seen[k] || 0) + 1; }
  const kinds = (turns ? 1 : 0) + (over ? 1 : 0) + Object.keys(seen).length; return round(sum * (1 + .2 * max(0, kinds - 1)) * (e.saved ? .5 : 1) / 10) * 10;
}
/** How much of a charge that is worth. */
export const charge = (sum) => min(1, sum / 700);
/** An event of the law itself (ride.js counts whole turns) as IbexRun tells it. */
export const told = (e) => ({ ...e, turns: (e.turns || 0) * 360, grab: e.tricks?.length || 0, switch: false, saved: e.kind === 'land' && e.wrong > .78 });
