// What the surveyor has brought back, kept between visits: which things have been
// photographed on which world, where each of them stood and under what sky, and the standing
// it has all come to. A line once filled stays filled, whatever becomes of the ground later.
import { saves } from '../saves.js';
import { SUBJECTS, inOrder } from './subjects.js';
import { fills, progress } from './sheet.js';

const KEY = 'deepspace.survey.v1', SAME = 0.05;     // radians: nearer than that, two of a kind are one place
const short = (v) => Math.round(v * 1e4) / 1e4;
const apart = (a, b) => Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
const dirOf = ({ x, y, z }) => { const k = 1 / (Math.hypot(x, y, z) || 1); return [x * k, y * k, z * k]; };

export class Survey {
  constructor(store = saves) {
    this.store = store; this.reload();
  }
  /** (also when another computer's has been put together with what was here) */
  reload() {
    this.standing = 0; this.worlds = {}; this.shots = 0; this.granted = [];
    try { const kept = JSON.parse(this.store?.getItem(KEY)); if (kept?.worlds) { this.worlds = kept.worlds; this.standing = kept.standing | 0; this.shots = kept.shots | 0; this.granted = kept.granted ?? []; } } catch { /* begun anew */ }
  }

  #save() { try { this.store?.setItem(KEY, JSON.stringify({ standing: this.standing, shots: this.shots, granted: this.granted, worlds: this.worlds })); } catch { /* private mode */ } }

  // { name, page: 'line*,line' (* said outright), got: [kind], spots: [[kind, x, y, z, 'mood,mood']], named: [id], done: 1 }
  got(key) { return new Set(this.worlds[key]?.got); }
  isDone(key) { return !!this.worlds[key]?.done; }
  page(key, sheet) { return progress(sheet, this.got(key)); }
  /** Every world that has been photographed, the last one first: [{ key, name, sheet }], as their pages stood then. */
  pages() {
    return Object.entries(this.worlds).filter(([, { got }]) => got?.length).map(([key, { name = '', page = '', last = 0 }]) => ({ key, name, last,
      sheet: page.split(',').filter(Boolean).map((line) => ({ line: line.replace('*', ''), stated: line.endsWith('*') })) })).sort((a, b) => b.last - a.last);
  }

  /** Standing that came some other way than by a picture: once for each id. */
  grant(id, points) { if (this.granted.includes(id)) return false; this.granted.push(id); this.standing += points; this.#save(); return true; }

  /** What was photographed on a world beyond the lines of its page. */
  beyond(key, sheet) { const on = new Set(sheet.flatMap(({ line }) => fills(line))); return inOrder((this.worlds[key]?.got ?? []).filter((kind) => !on.has(kind))); }

  /**
   * What a picture would bring: { items: [{ kind, figure, fresh, worth }], gain }.
   * seen: [{ kind, figure, dir, id }], dir where it stands on the world, id which one of several it is.
   */
  weigh(key, seen) {
    const world = this.worlds[key] ?? {}, got = new Set(world.got), moods = seen.filter(({ kind }) => SUBJECTS[kind]?.mood);
    let gain = 0;
    const items = inOrder(seen.filter(({ kind }) => SUBJECTS[kind])).map((thing) => {
      const { kind, figure = null, dir = null, id = null } = thing, { worth, place } = SUBJECTS[kind];
      let brings = 0;
      if (place && dir) {
        const at = dirOf(dir), spot = (world.spots ?? []).find(([k, ...d]) => k === kind && apart(d, at) < SAME), under = new Set(spot?.[4]?.split(','));
        // the first of its kind on this world, another one elsewhere, or the same one under another sky
        if (!spot) brings = got.has(kind) ? Math.round(worth / 2) : worth;
        for (const mood of moods) if (!under.has(mood.kind)) brings += spot || got.has(kind) || got.has(mood.kind) ? SUBJECTS[mood.kind].mood : 0;
      } else if (id ? !world.named?.includes(`${kind}:${id}`) : !got.has(kind)) brings = got.has(kind) ? Math.round(worth / 2) : worth;
      gain += brings;
      return { kind, figure, fresh: brings > 0, first: !got.has(kind), worth: brings };
    });
    return { items, gain };
  }

  /** The same, and it is entered. Also: filled, the lines of the page it filled; done, true when the page is now full enough. */
  enter(key, seen, sheet = [], name = '') {
    const told = this.weigh(key, seen), world = this.worlds[key] ??= {}, before = this.page(key, sheet), moods = seen.filter(({ kind }) => SUBJECTS[kind]?.mood).map(({ kind }) => kind);
    world.got ??= []; world.last = this.shots + 1; if (name) world.name = name; if (sheet.length) world.page = sheet.map(({ line, stated }) => line + (stated ? '*' : '')).join();
    for (const { kind, dir, id } of seen) {
      if (!SUBJECTS[kind]) continue;
      if (!world.got.includes(kind)) world.got.push(kind);
      if (id) { const name = `${kind}:${id}`; world.named ??= []; if (!world.named.includes(name)) world.named.push(name); }
      if (!SUBJECTS[kind].place || !dir) continue;
      const at = dirOf(dir); world.spots ??= [];
      let spot = world.spots.find(([k, ...d]) => k === kind && apart(d, at) < SAME);
      if (!spot) world.spots.push(spot = [kind, ...at.map(short), '']);
      spot[4] = [...new Set([...spot[4].split(','), ...moods])].filter(Boolean).join(',');
    }
    const after = this.page(key, sheet), filled = after.lines.filter(({ by }, i) => by && !before.lines[i].by).map(({ line }) => line), done = after.done && !world.done;
    if (done) world.done = 1;
    this.standing += told.gain; this.shots++; this.#save();
    return { ...told, filled, page: after, done, standing: this.standing };
  }
}
