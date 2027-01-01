// Whoever takes the pictures. Two cameras are used, the walker's own eye and the one that
// flies free; both hand what they have taken to this, which says what is in it, puts it on
// the roll and enters it in the survey. `g` is what the game shows of itself (main.js).
import { SUBJECTS } from './subjects.js';
import { sheetOf } from './sheet.js';
import { worldFacts } from './sight.js';
import { look } from './look.js';
import { film, thumbOf } from './film.js';
import { Survey } from './record.js';
import { distanceFigure } from '../hud-readings.js';
import { t } from '../i18n/index.js';

export const subjectName = (kind) => t((SUBJECTS[kind]?.place || kind === 'trail' ? 'place.' : 'subject.') + kind);
/** A thing and its measure: "瀑布 62 m". */
export function subjectText({ kind, figure }) {
  if (!figure) return subjectName(kind);
  if (kind === 'eclipse') return `${subjectName(kind)} ${figure}%`;
  const { value, unit } = distanceFigure(figure); return `${subjectName(kind)} ${value} ${unit}`;
}

/** The work of a generator, for no longer than `ms`. Its answer once there is one, or null. */
export function workOn(job, ms = Infinity) {
  const until = performance.now() + ms;
  do { const { done, value } = job.next(); if (done) return value; } while (performance.now() < until);
  return null;
}

export class Surveyor {
  /** g: { world(): { key, planet, system, marks } or null, sight(tan, camera), told(): { world, place, hours }, meet(key, thing) } */
  constructor(g, { roll = film, survey = new Survey() } = {}) { this.g = g; this.film = roll; this.survey = survey; this.listeners = new Set(); }

  /** The page of the world one is on: { key, name, sheet }, or null out between the stars. */
  page(at = this.g.world()) {
    if (!at) return null;
    // (until its map has been looked over there is no saying what is on it)
    if (this.last?.key !== at.key || this.last.n !== at.marks.length || this.last.raw !== at.raw) this.last = { key: at.key, name: at.planet.name ?? '', n: at.marks.length, raw: at.raw, sheet: at.raw ? [] : sheetOf(worldFacts(at.planet, at.system, at.marks)) };
    return this.last;
  }

  /** What a lens has before it: a job for workOn(). tan: half its width and half its height, as tangents. */
  look(tan) { const view = this.g.sight(tan); return view && look(view); }
  /** The same at once, for a picture that has been taken: what was before the lens. */
  seen(tan) { const job = this.look(tan); return job ? workOn(job) : []; }
  weigh(seen) { const page = this.page(); return page ? this.survey.weigh(page.key, seen) : { items: [], gain: 0 }; }

  /**
   * A picture has been taken: { canvas, fileName, view, seen }. On the roll it goes, and into the survey.
   * -> { id, kept, items, gain, filled, page, done, standing }
   */
  async keep({ canvas, blob = null, fileName, view = null, seen = [] }) {
    const page = this.page(), told = page ? this.survey.enter(page.key, seen, page.sheet, page.name) : { items: [], gain: 0, filled: [], page: null, done: false, standing: this.survey.standing };
    if (page) for (const thing of seen) if (SUBJECTS[thing.kind]?.place && thing.dir) this.g.meet(page.key, thing);
    const about = this.g.told(), { width, height } = canvas;
    // (the survey is written first: a picture that cannot be stored has still been taken)
    const [whole, thumb] = await Promise.all([blob ?? new Promise((resolve) => canvas.toBlob(resolve, 'image/png')), thumbOf(canvas, width, height)]);
    if (!whole) throw new Error('Failed to encode PNG');
    const { id, kept } = await this.film.add({ blob: whole, thumb, width, height, fileName, view, at: Date.now(), key: page?.key ?? null, ...about,
      things: told.items.map(({ kind, figure }) => (figure ? { kind, figure } : { kind })), gained: told.gain });
    // (whoever had been waiting for it says so: the titles of what it settled)
    const sent = [...this.listeners].flatMap((hear) => hear({ id, key: page?.key ?? null, seen, gain: told.gain }) ?? []);
    return { ...told, id, kept, sent, standing: this.survey.standing, blob: whole };
  }

  /** hear({ id, key, seen, gain }) after every picture. */
  onKept(hear) { this.listeners.add(hear); }
}
