// Keeps an eye on the sky for whoever plays: when the sun comes and goes over them, when
// it is next hidden, and where to go to see that. Asked every frame by whatever shows it,
// it looks a little further each time; what it has found stands until it is over.
import { SkyEvents } from './sky-events.js';

const NEAR = 0.004, STALE = 240, TOO_LATE = 2;     // radians from where it was asked; hours that "none" stands; hours before an eclipse elsewhere at which it is too late to go

export class SkyWatch {
  /** g: { spec(), hours(), lands(id, dir), fits(id) }: the system one is in, its clock, and where there is ground to stand on. */
  constructor(g) { this.g = g; this.events = null; this.asked = null; this.risen = {}; }

  #events() {
    const spec = this.g.spec(); if (!spec?.bodies?.length) return this.events = null;
    if (this.events?.system !== spec) { this.events = new SkyEvents(spec); this.asked = null; this.risen = {}; }
    return this.events;
  }
  #stands(was, { id, up }, hours) { return !!was && was.id === id && was.at <= hours + 1e-6 && was.up.angleTo(up) < NEAR; }

  /** The next hour of sunrise or sunset over { id, up }, or null: it neither rises nor sets there all year. */
  horizon(place, kind) {
    const events = this.#events(), hours = this.g.hours(); if (!events) return null;
    const was = this.risen[kind]; if (this.#stands(was, place, hours) && (was.hour === null ? hours - was.at < STALE : was.hour > hours + .02)) return was.hour;
    const hour = events.horizon(place.id, place.up, kind, hours + .02); this.risen[kind] = { id: place.id, up: place.up.clone(), at: hours, hour }; return hour;
  }

  /**
   * The next eclipse for { id, up }: { here } where it is seen from there, { away } with the place on the same
   * world to go to, { other } with one on another world, or {} for none; undefined while it is still looked for.
   * most: milliseconds it may take now.
   */
  eclipse(place, most = Infinity) {
    const events = this.#events(), hours = this.g.hours(); if (!events) return {};
    let { asked } = this; const found = asked?.found;
    if (!this.#stands(asked, place, hours) || found && (found.here ? hours > found.here.deep : found.away ?? found.other ? hours > (found.away ?? found.other).deep - TOO_LATE : hours - asked.at > STALE)) {
      asked = this.asked = { id: place.id, up: place.up.clone(), at: hours, found: null }; asked.work = this.#look(events, asked, hours);
    }
    for (const until = performance.now() + most; !asked.found && performance.now() < until;) { const step = asked.work.next(); if (step.done) asked.found = step.value; }
    return asked.found ?? undefined;
  }

  *#look(events, { id, up }, hours) {
    const { g } = this, land = (world) => (dir) => g.lands(world, dir), { here, away } = yield* events.eclipse(id, up, hours, { land: land(id) });
    if (here) return { here }; if (away) return { away };
    const other = yield* events.elsewhere(id, hours, { fits: (spec) => g.fits(spec.bodyId), land }); return other ? { other } : {};
  }
}
