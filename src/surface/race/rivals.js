// Who one rides against: how much each of them dares, next to how well the player rides, and
// how that is trimmed a little on the way, so that nobody is alone on the hill for long.
// Only what they dare is ever changed, never how fast they are: they have the same under them.
import { Dummy } from './dummy.js';

const { max, min } = Math;
const clamp = (x, a, b) => min(b, max(a, x)), lerp = (a, b, t) => a + (b - a) * t;

/** From steady to wild: dares so much more than the player, likes to show, rides so far to the side, seldom slips. */
export const KINDS = {
  steady: { dares: -.15, flair: .15, lane: -3.2, steady: 1 },
  fluent: { dares: -.04, flair: .5, lane: 2.8, steady: .8 },
  showy: { dares: .03, flair: 1, lane: -1.2, steady: .55 },
  wild: { dares: .12, flair: .65, lane: 1.2, steady: .1 },
  ace: { dares: .11, flair: .45, lane: 3.8, steady: .9 },
};
/** Till the forum lends its own people. */
export const NAMES = [{ id: 'r-steady', name: '山脊线以下', kind: 'steady' }, { id: 'r-fluent', name: '半块压缩饼干', kind: 'fluent' }, { id: 'r-showy', name: '转体一千零八十', kind: 'showy' }, { id: 'r-wild', name: '刹车是什么', kind: 'wild' }];
const ORDER = ['fluent', 'wild', 'steady', 'showy', 'ace'], FIRST = .28;

/** Where they stand at the start, to the sides of the player, who has the middle: metres to the right. */
export const SLOTS = [-2.6, 2.6, -5.2, 5.2, -7.8];
export function slotOf(course, side, back = 0) { const p = course.line.at(course.start.s); return { x: p.x + side * Math.cos(p.yaw) + back * Math.sin(p.yaw), z: p.z - side * Math.sin(p.yaw) + back * Math.cos(p.yaw) }; }

/** who: [{ id, name, kind?, dares? }], three to five of them; level: how well the player rides; seed: of this start, or it would be the same race each time. */
export function cast(course, { who = NAMES, level = FIRST, seed = '0', make = (on, options) => new Dummy(on, options) } = {}) {
  return who.slice(0, 5).map((one, i) => {
    const kind = KINDS[one.kind] ?? KINDS[ORDER[i % ORDER.length]], dares = one.dares ?? kind.dares, base = clamp(level + dares * (.7 + .6 * level), .06, .97);
    return Object.assign(make(course, { ...kind, id: one.id, name: one.name, risk: base, slot: slotOf(course, SLOTS[i]), seed: `${course.id}:${one.id}:${seed}` }), { base, kind: one.kind ?? ORDER[i % ORDER.length] });
  });
}

/** Trims what one of them dares by how many seconds they are ahead of the player (behind: less than nothing). */
export function urge(dummy, ahead, dt) { const by = -.17 * clamp((ahead - Math.sign(ahead) * min(Math.abs(ahead), 1.2)) / 5, -1, 1), want = clamp(dummy.base + by, .05, 1); dummy.risk += (want - dummy.risk) * (1 - Math.exp(-dt / 2.5)); }

/** How well somebody rode who took so long, told as what one of them would have to dare for it. */
export function levelOf(course, time) {
  const pars = course.par.map(({ risk, time: t }) => [t, risk]).sort((a, b) => a[0] - b[0]); const [a, b] = time <= pars[1][0] ? [pars[0], pars[1]] : [pars[1], pars[2]];
  return clamp(lerp(a[1], b[1], (time - a[0]) / max(.5, b[0] - a[0])), .06, .95);
}
/** The level after a race: half of what it was, and half of what was seen now. */
export const learned = (level, seen) => (level === null || level === undefined ? seen * .7 + FIRST * .3 : lerp(level, seen, .5));
export { FIRST };

/** Who was where when: for gaps in seconds. Marks are as far apart as a second at an easy pace. */
export class Pace {
  constructor(long, every = 8) { this.every = every; this.marks = new Float64Array(Math.ceil(long / every) + 2).fill(NaN); this.k = 0; }
  tell(s, t) { while (this.k * this.every <= s && this.k < this.marks.length) this.marks[this.k++] = t; }
  /** When they were at s; NaN if not yet. */
  at(s) { const u = max(0, s / this.every), i = Math.floor(u); if (i + 1 >= this.k) return NaN; return this.marks[i] + (this.marks[i + 1] - this.marks[i]) * (u - i); }
}
