// The marks on the maps, kept between visits: a few places to begin with, what has been
// come upon since, what the traveller has kept, and where they are bound. Directions are
// those of the planet itself, so a mark stays on its hill whatever the hour.
import { HOME_SYSTEM_ID } from '../galaxy-layout.js';
import { saves } from '../saves.js';

const KEY = 'deepspace.places.v1', APART = 0.02, SAME = 0.05, MOST = 90, NEAR_SAME = 4e-4, NAMED = .004;
export const FIRST = 5;       // how many a world begins with

// The home world begins with places that were picked by eye.
const PICKED = { [`${HOME_SYSTEM_ID}/planet-0`]: [
  ['falls', null, 0.15436, -0.62703, 0.76355], ['flowers', null, 0.25672, 0.35341, -0.89954], ['marsh', null, 0.56967, 0.28110, -0.77231],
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
    this.worlds = {}; this.goal = null;
    try { const kept = JSON.parse(this.store?.getItem(KEY)); if (kept?.worlds) { this.worlds = kept.worlds; this.goal = kept.goal ?? null; } } catch { /* begun anew */ }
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
