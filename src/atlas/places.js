// The marks on the maps, kept between visits: a few places to begin with, what has been
// come upon since, what the traveller has kept, and where they are bound. Directions are
// those of the planet itself, so a mark stays on its hill whatever the hour.
import { HOME_SYSTEM_ID } from '../galaxy-layout.js';
import { saves } from '../saves.js';
import { GROUNDS } from '../farshore/grounds.js';

const KEY = 'deepspace.places.v1', APART = 0.02, SAME = 0.05, MOST = 90, NEAR_SAME = 4e-4, NAMED = .004;
export const FIRST = 5;       // how many a world begins with

// The home world begins with places that were picked by eye.
const PICKED = { [`${HOME_SYSTEM_ID}/planet-0`]: [
  ['falls', null, 0.15429, -0.62712, 0.76349], ['flowers', null, 0.25672, 0.35341, -0.89954], ['marsh', null, 0.56967, 0.28110, -0.77231],
  ['peak', null, 0.0117, -0.75426, 0.65647], ['cliff', null, -0.01817, -0.76954, 0.63834], ['meadow', null, 0.33174, -0.34536, -0.87788],
  ['slope', 2800, 0.157467, -0.896439, -0.414248], ['slope', 1248, 0.226756, 0.939109, 0.258179],
] };

const unit = ([x, y, z]) => { const k = 1 / Math.hypot(x, y, z); return { x: x * k, y: y * k, z: z * k }; };
export const angleTo = (a, b) => Math.acos(Math.min(1, Math.max(-1, a.x * b.x + a.y * b.y + a.z * b.z)));
const short = (v) => Math.round(v * 1e5) / 1e5;

export class Places {
  constructor(store = saves) {
    this.store = store; this.reload();
  }
  reload() {
    this.worlds = {}; this.goal = null; this.mended = new Set();
    try { const kept = JSON.parse(this.store?.getItem(KEY)); if (kept?.worlds) { this.worlds = kept.worlds; this.goal = kept.goal ?? null; } } catch { /* begun anew */ }
    this.#moves(); this.#wheels();
  }
  // A hill that was given up for a better one near by: who has marked it, or is bound for it, means the new one
  #moves() {
    for (const { star, body, dir, was } of Object.values(GROUNDS)) {
      if (!was) continue; const key = Places.key(star, body), from = unit(was), there = (d) => angleTo(unit(d), from) < NEAR_SAME;
      for (const sort of ['met', 'kept']) for (const mark of this.worlds[key]?.[sort] ?? []) if (there(mark.slice(2))) mark.splice(2, 3, ...dir);
      if (this.goal?.key === key && this.goal.dir && there(this.goal.dir)) this.goal = { ...this.goal, dir: [...dir] };
    }
  }
  // The hills for the bike went down as snow runs for a while, and whoever asked for the nearest snow was sent to bare rock
  #wheels() {
    for (const { star, body, sport, dir, named } of Object.values(GROUNDS)) {
      if (sport !== 'bike') continue; const key = Places.key(star, body), at = unit(dir), here = (d) => angleTo(unit(d), at) < NEAR_SAME;
      for (const sort of ['met', 'kept']) for (const mark of this.worlds[key]?.[sort] ?? []) if (mark[0] === 'slope' && here(mark.slice(2))) mark[0] = 'trail';
      // (bound for that hill without its name, it was snow that was meant)
      if (this.goal?.key !== key || this.goal.kind !== 'slope' || !here(this.goal.dir)) continue;
      const snow = !this.goal.name && Object.values(GROUNDS).find((one) => one.sport === 'board' && Places.key(one.star, one.body) === key);
      if (snow) this.setGoal({ key, kind: 'slope', dir: unit(snow.dir) }); else this.goal = { ...this.goal, kind: 'trail', name: this.goal.name ?? named[0] };
    }
  }

  static key(systemId, bodyId) { return `${systemId ?? HOME_SYSTEM_ID}/${bodyId}`; }

  #save() { try { this.store?.setItem(KEY, JSON.stringify({ worlds: this.worlds, goal: this.goal })); } catch { /* private mode */ } }

  // { first: [...], met: [...], kept: [...], been: true }, each [kind, figure, x, y, z]; named: [[name, x, y, z]]
  #world(key) { const w = this.worlds[key] ??= {}; if (PICKED[key]) w.first = PICKED[key]; return w; }

  /** Still without its first few places, or looked over before runs were looked for. */
  needsSurvey(key) { const w = this.#world(key); return !PICKED[key] && !(w.first && w.runs); }

  begin(key, found) {
    const w = this.#world(key); if (!this.needsSurvey(key)) return;
    const marks = found.map(({ kind, figure, dir }) => [kind, figure ? Math.round(figure) : null, ...dir.map(short)]);
    w.first = w.first ? [...w.first, ...marks.filter(([kind]) => kind === 'slope')] : marks; w.runs = 1; this.#save();
  }

  /**
   * Marks are kept for a long time, and some say there is a waterfall where none comes down: they were made on older ground, or when nobody
   * asked whether the river runs. Those of a world that are still to be held against the ground, as directions; [] once that is done.
   */
  doubtful(key) { return this.mended.has(key) ? [] : this.#falls(key).map(({ mark: [, , ...d] }) => unit(d)); }
  #falls(key) { const w = this.#world(key); return ['first', 'met', 'kept'].flatMap((sort) => (sort === 'first' && PICKED[key] ? [] : w[sort] ?? []).filter(([kind]) => kind === 'falls').map((mark) => ({ sort, mark }))); }

  /**
   * And what the ground says to each of them (falls.js): { site, other }, the fall it means, or the nearest true one. A mark is moved to the brink of
   * its fall. Without one, a place the world began with becomes the other one; what was only come upon is struck out; and where the traveller has
   * been, or what they kept, stays where it is and is no longer called a waterfall. True where the map is another for it.
   */
  mend(key, dirs, found) {
    const w = this.#world(key), marks = this.#falls(key); let changed = false; this.mended.add(key);
    for (const { sort, mark } of marks) {
      const was = unit(mark.slice(2)), i = dirs.findIndex((d) => d.x === was.x && d.y === was.y && d.z === was.z), { site, other } = found[i] ?? {}, to = site ?? (sort === 'first' ? other : null), list = w[sort]; if (i < 0) continue;
      if (to) {
        if (angleTo(was, to.dir) < 2e-5) continue; changed = true;
        if (list.some((m) => m !== mark && m[0] === 'falls' && angleTo(unit(m.slice(2)), to.dir) < 2e-5)) list.splice(list.indexOf(mark), 1);
        else mark.splice(1, 4, mark[1] === null ? null : Math.round(to.high), short(to.dir.x), short(to.dir.y), short(to.dir.z));
      } else { changed = true; if (sort === 'first' || sort === 'met' && mark[1] !== null) list.splice(list.indexOf(mark), 1); else { mark[0] = null; mark[1] = null; } }
    }
    if (changed) this.#save(); return changed;
  }

  /** What is worth a visit from where one is (around.js): shown while one is about there, and not written down. */
  about(key, at, found) { this.near = { key, at: { ...at }, marks: found.map(({ kind, figure, dir }) => ({ kind, figure: figure ? Math.round(figure) : null, dir: { ...dir } })) }; }

  /** Every mark on a world: { id, kind, figure, dir, sort: 'first' | 'met' | 'kept' | 'near' }. */
  of(key) {
    const w = this.#world(key), out = [];
    for (const sort of ['first', 'met', 'kept']) (w[sort] ?? []).forEach(([kind, figure, ...d], i) => out.push({ id: `${sort}${i}`, sort, kind, figure, dir: unit(d) }));
    (w.named ?? []).forEach(([name, ...d], i) => out.push({ id: `named${i}`, sort: 'named', kind: null, name, figure: null, dir: unit(d) }));
    if (this.near?.key === key) this.near.marks.forEach((m, i) => { if (!out.some((p) => p.kind === m.kind && angleTo(p.dir, m.dir) < NEAR_SAME)) out.push({ id: `near${i}`, sort: 'near', ...m }); });
    return out;
  }

  /** Come upon a place. True where it is news: nothing of its kind is marked anywhere near. */
  meet(key, { kind, figure = null }, dir) {
    const w = this.#world(key), near = (list, reach) => (list ?? []).some(([k, , ...d]) => k === kind && angleTo(unit(d), dir) < reach);
    if (near(w.met, SAME) || near(w.first, APART) || (w.met?.length ?? 0) >= MOST) return false;
    (w.met ??= []).push([kind, figure ? Math.round(figure) : null, short(dir.x), short(dir.y), short(dir.z)]); this.#save(); return true;
  }

  /** A place is given a name; what had one within `reach` is called that from now on. */
  name(key, dir, name, reach = NAMED) { const named = this.#world(key).named ??= [], one = named.find(([, ...d]) => angleTo(unit(d), dir) < reach); if (one) one[0] = name; else named.push([name, short(dir.x), short(dir.y), short(dir.z)]); this.#save(); }
  /** What the traveller called the place this is part of, or null. */
  nameAt(key, dir, reach = NAMED) { return this.worlds[key]?.named?.find(([, ...d]) => angleTo(unit(d), dir) < reach)?.[0] ?? null; }

  /** Keep a place, or let it go again. True when it is kept now. */
  toggle(key, kind, figure, dir) {
    const w = this.#world(key), kept = w.kept ??= [], i = kept.findIndex(([, , ...d]) => angleTo(unit(d), dir) < 2e-4);
    if (i >= 0) kept.splice(i, 1); else kept.push([kind, figure == null ? null : Math.round(figure), short(dir.x), short(dir.y), short(dir.z)]);
    this.#save(); return i < 0;
  }

  /** Directions of the runs that are known there. */
  runs(key) { const w = this.#world(key); return ['first', 'met', 'kept'].flatMap((sort) => (w[sort] ?? []).filter(([kind]) => kind === 'slope').map(([, , ...d]) => unit(d))); }

  isKept(key, dir) { return (this.#world(key).kept ?? []).some(([, , ...d]) => angleTo(unit(d), dir) < 2e-4); }

  /** Boots on the ground there. */
  visit(key) { const w = this.#world(key); if (!w.been) { w.been = 1; this.#save(); } }
  been(key) { return !!this.worlds[key]?.been; }

  /** Where the traveller is bound: { key, kind, dir: [x, y, z], event }, or null. event: what is to be seen there, and when. */
  setGoal(goal) { this.goal = goal && { key: goal.key, kind: goal.kind ?? null, ...(goal.name && { name: goal.name }), dir: [goal.dir.x, goal.dir.y, goal.dir.z].map(short), ...(goal.event && { event: goal.event }) }; this.#save(); }
  goalOn(key) { return this.goal?.key === key ? unit(this.goal.dir) : null; }
}
