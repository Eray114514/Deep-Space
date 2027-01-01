// Whether what somebody asked for has been done. A job wants one or more things, and each of
// them is something the game can see for itself:
//
//   { shot: [kinds], under: [kinds] }   a picture of any of these, and of any of those along with it; [] any picture
//   { land: true }                      boots on that world
//   { name: true }                      a place on it given a name
//   { race: n, sport }                  the race that is set up for this job, n-th or better, on the board unless it says 'bike'
//   { stay: seconds, on, sky, hour, low, still, gaze, lamp }   so long in one go, with all of it so
//
// `star` and `body` say where it has to be, where that matters.
export const keyOf = ({ star, body }) => (star && body ? `${star}/${body}` : null);

/** Is this the place for it? */
export const hereFor = (job, key) => { const at = keyOf(job); return !at || at === key; };

/** What a picture settles. seen: [{ kind }]. */
export function shotDoes(want, seen) {
  if (!want.shot) return false; const has = (list) => list.some((kind) => seen.some((thing) => thing.kind === kind));
  return (!want.shot.length || has(want.shot)) && (!want.under || has(want.under));
}

/**
 * Whether everything a stay asks for is so just now.
 * now: { grass, falling: 'rain' | 'snow' | 'storm' | null, night, low, still, up, homeward, lamp }
 * -> null, or the first thing that is missing: 'on' | 'sky' | 'hour' | 'low' | 'lamp' | 'gaze' | 'still'
 */
export function stayLacks(want, now) {
  if (want.on === 'grass' && !now.grass) return 'on';
  if (want.sky === 'rain' && now.falling !== 'rain' && now.falling !== 'storm') return 'sky';
  if (want.hour === 'night' && !now.night) return 'hour';
  if (want.low && !now.low) return 'low';
  if (want.lamp !== undefined && !!now.lamp !== want.lamp) return 'lamp';
  if (want.gaze === 'up' && !now.up || want.gaze === 'faraday' && !now.homeward) return 'gaze';
  if (want.still && !now.still) return 'still';
  return null;
}

export class Jobs {
  /** list(): [{ id, want, star, body, got: [bool], held: s }] of what has been taken; done(job, by): all of it is there. */
  constructor({ list, settled, done }) { this.list = list; this.settled = settled; this.done = done; this.near = null; }

  #settle(job, i, by) {
    if (job.got[i]) return; job.got[i] = true; this.settled?.(job, i, by);
    if (job.got.every(Boolean)) this.done(job, by);
  }
  #each(key, test, by) { let hit = 0; for (const job of [...this.list()]) if (hereFor(job, key)) job.want.forEach((want, i) => { if (!job.got[i] && test(want, job)) { this.#settle(job, i, by); hit++; } }); return hit; }

  /** key: `star/body`. by: { photo, dir } goes with what it settles. */
  photo(key, seen, by = {}) { return this.#each(key, (want) => shotDoes(want, seen), by); }
  land(key, by = {}) { return this.#each(key, (want) => want.land, by); }
  named(key, by = {}) { return this.#each(key, (want) => want.name, by); }
  /** order: the job the race was set up for. One that was begun on one's own, on whatever hill, settles nothing. */
  raced(key, { place, sport = 'board', order }, by = {}) { return this.#each(key, (want, job) => want.race && job.id === order && place <= want.race && sport === (want.sport ?? 'board'), by); }

  /** What a picture would settle, before it is taken. */
  shotWould(key, seen) { return this.list().filter((job) => hereFor(job, key) && job.want.some((want, i) => !job.got[i] && shotDoes(want, seen))); }

  /**
   * Once a frame on foot. Sets `near`: { job, want, share: 0..1, lacks } for the one that is being kept, or that only one thing is missing for.
   */
  stay(dt, key, now) {
    this.near = null;
    for (const job of [...this.list()]) {
      if (!hereFor(job, key)) continue;
      job.want.forEach((want, i) => {
        if (!want.stay || job.got[i]) return;
        const lacks = stayLacks(want, now), held = job.held ??= 0;
        // (a look away for a moment does not spoil it)
        job.held = lacks ? Math.max(0, held - dt * (job.gap = (job.gap ?? 0) + dt) * 2) : held + dt; if (!lacks) job.gap = 0;
        if (!this.near || !lacks) this.near = { job, want, share: Math.min(1, job.held / want.stay), lacks };
        if (job.held >= want.stay) { job.held = want.stay; this.#settle(job, i, {}); }
      });
    }
    return this.near;
  }
}
