// What has been ridden, kept between visits: for each course the best time with its splits,
// the medal, how often. The hills may be made anew one day; what was ridden on the old ones
// stays on a board of its own.
import { saves } from '../../saves.js';
import { LAND } from './course.js';

// What a hill is ridden on. The board came first, and its times are kept under the bare name of the hill.
export const BOARD = 'board';
/** The ground that the courses of each sport were read from: with another, other courses. */
export const LANDS = { [BOARD]: LAND };
const KEY = 'deepspace.races.v1', ORDER = ['bronze', 'silver', 'gold'];
const short = (v) => Math.round(v * 100) / 100, fine = (v) => Math.round(v * 1e6) / 1e6;
export const better = (a, b) => ORDER.indexOf(a) > ORDER.indexOf(b);

/** The medal that a time is worth, or null. */
export const medalOf = (medals, time) => (time <= medals.gold ? 'gold' : time <= medals.silver ? 'silver' : time <= medals.bronze ? 'bronze' : null);

export class Records {
  constructor(store = saves) {
    this.store = store; this.reload();
  }
  reload() {
    this.courses = {}; this.levels = {};
    try { const kept = JSON.parse(this.store?.getItem(KEY)); if (kept?.courses) { this.courses = kept.courses; this.levels = { ...kept.levels, ...(kept.level != null && { [BOARD]: kept.level }) }; } } catch { /* begun anew */ }
  }
  #save() { try { this.store?.setItem(KEY, JSON.stringify({ levels: this.levels, courses: this.courses })); } catch { /* private mode */ } }

  // 'planet key|course id|land', and '|sport' where it is not the board: { name, dir, end, long, drop, time, splits, medal, place, runs, tricks, last }
  static id(key, course, sport = BOARD, land = LANDS[sport] ?? LAND) { return `${key}|${course}|${land}${sport === BOARD ? '' : '|' + sport}`; }
  of(key, course, sport) { return this.courses[Records.id(key, course, sport)] ?? null; }

  /** One race more. Returns { best (it is the best yet), was (the time to beat till now, or null), first }. */
  enter(key, course, { time, splits, medal, tricks = 0, name = '', sport }) {
    const id = Records.id(key, course.id, sport), had = this.courses[id], best = !had || time < had.time, was = had?.time ?? null, plain = ({ x, y, z }) => [x, y, z].map(fine);
    const r = this.courses[id] = { ...had, dir: plain(course.dir), end: plain(course.end), long: Math.round(course.long), drop: Math.round(course.drop), runs: (had?.runs ?? 0) + 1, last: this.count + 1 }; if (name) r.name = name;
    if (best) { r.time = short(time); r.splits = splits.map(short); } if (medal && !(had?.medal && !better(medal, had.medal))) r.medal = medal; r.tricks = Math.max(had?.tricks ?? 0, tricks);
    this.#save(); return { best, was, first: !had };
  }
  /** The best place one came in there. */
  placed(key, course, place, sport) { const r = this.of(key, course, sport); if (r) { r.place = Math.min(r.place ?? 99, place); this.#save(); } }
  /** How well one rides, for whoever is to ride against them: of each sport by itself. */
  level(sport = BOARD) { return this.levels[sport] ?? null; }
  learn(level, sport = BOARD) { this.levels[sport] = short(level); this.#save(); }

  get count() { return Object.values(this.courses).reduce((n, r) => Math.max(n, r.last ?? 0), 0); }
  /** All of it, the last ridden first: [{ key (the planet's), course, land, sport, now (on the land as it is), name, dir, time, … }]. */
  all() { return Object.entries(this.courses).map(([id, r]) => { const [key, course, land, sport = BOARD] = id.split('|'); return { key, course, land: +land, sport, now: +land === (LANDS[sport] ?? LAND), ...r }; }).sort((a, b) => b.last - a.last); }
  /** Where races were ridden on a planet: directions. */
  on(key, sport = BOARD) { return this.all().filter((r) => r.key === key && r.now && r.sport === sport).map(({ dir: [x, y, z] }) => ({ x, y, z })); }
}
