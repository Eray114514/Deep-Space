// How the sky is run forward to an hour that is waited for. A night or a day goes by
// as in a film of the sky: slow to start, slow to end, and never so fast that the sun
// flickers. An eclipse may be months away. Then the first night comes down, the days
// between are left out while it is darkest, and the last one leads up to the hour:
// over whole days the sun comes back to the very place it was, so nothing is seen to
// jump. No renderer, no clock on the wall: hours in, hours out (tools/timewarptest.js).

const { min, max, floor, abs, atan2, PI } = Math;
const clamp = (v, a, b) => max(a, min(b, v));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const LONGEST = 1.6;          // days that are played whole
const PACE = 0.2;             // days in a second, in the middle of it
const EASE = 0.22;            // of the time it takes to start, and to stop
const SHORTEST = 1.8, LENGTHIEST = 9;   // seconds
const STILL = 36;             // hours that are played where the sun does not go round

/** From 0 to 1 with a soft start and a soft end, and an even pace between. */
export function pace(u, ease = EASE) {
  const x = clamp(u, 0, 1), v = 1 / (1 - ease);
  if (x < ease) return v * x * x / (2 * ease);
  if (x > 1 - ease) return 1 - v * (1 - x) ** 2 / (2 * ease);
  return v * (x - ease / 2);
}

/**
 * Hours from one noon to the next, near an hour. `sun`: hours → where the sun is, as a
 * direction [x, y, z] fast to the ground, y along the axis the world turns on.
 */
export function dayLength(sun, hours, guess) {
  const step = guess / 50, a = sun(hours - step), b = sun(hours + step);
  const turned = atan2(a[2] * b[0] - a[0] * b[2], a[0] * b[0] + a[2] * b[2]);
  const day = 4 * PI * step / abs(turned);
  return day < 40 * guess ? day : Infinity;
}

export class TimeWarp {
  /**
   * start, target: hours. With `sun` (as above), `up` (the reader's own direction, in the
   * same axes) and `spin` (hours the world takes to turn) a long wait leaves days out.
   */
  constructor({ start, target, sun = null, up = null, spin = 24 }) {
    this.start = start; this.target = max(target, start); this.at = this.target; this.skip = 0;
    const span = this.target - start, day = sun ? dayLength(sun, start, spin) : Infinity;
    this.day = day;
    if (!sun) { /* somewhere without a sky of its own: all of it is played */ }
    else if (day === Infinity) {
      if (span > STILL * 1.5) { this.at = start + STILL / 2; this.skip = span - STILL; }
    } else if (span > LONGEST * day) this.#leaveOut(sun, up, day, span);
    this.played = span - this.skip;
    this.seconds = clamp(this.played / (day === Infinity ? 24 : day) / PACE / (1 - EASE), SHORTEST, LENGTHIEST);
    this.time = 0; this.hours = start; this.over = this.skipped = false;
  }

  #leaveOut(sun, up, day, span) {
    // the darkest hour of the first day: in steps, then between them
    const height = (h) => dot(sun(this.start + h), up), n = 48;
    let best = 0, low = Infinity;
    for (let i = 0; i < n; i++) { const s = height(i / n * day); if (s < low) { low = s; best = i / n * day; } }
    for (let step = day / n / 2; step > day / 4000; step /= 2) for (const h of [best - step, best + step]) {
      const s = h >= 0 ? height(h) : Infinity; if (s < low) { low = s; best = h; }
    }
    // as many whole days on as leave the last part of one to be seen
    // A year is not round, and days are not all of one length: about there, look for the hour
    // at which the sun stands over the same meridian again. How high it stands may be another
    // matter by then, the seasons go on.
    const round = (s) => atan2(s[2], s[0]), from = round(sun(this.start + best));
    const off = (skip) => abs(((round(sun(this.start + best + skip)) - from) / PI + 5) % 2 - 1);
    for (let days = floor((span - best) / day - 0.35); days >= 1; days--) {
      let skip = 0, near = Infinity;
      const look = (s) => { if (s > 0 && best + s < span) { const o = off(s); if (o < near) { near = o; skip = s; } } };
      for (let i = -24; i <= 24; i++) look(days * day + i / 48 * day);
      for (let step = day / 96; step > day / 8000; step /= 2) for (const s of [skip - step, skip + step]) look(s);
      if (near < 0.01) { this.at = this.start + best; this.skip = skip; return; }
    }
  }

  get done() { return this.time >= this.seconds; }
  get progress() { return clamp(this.time / this.seconds, 0, 1); }
  /** World seconds to a second of the wall, over the whole of it. */
  get rate() { return (this.target - this.start) * 3600 / this.seconds; }

  /** The hour it is after `dt` more seconds. `skipped` is true at the one step that left the days out. */
  step(dt) {
    this.time = min(this.seconds, this.time + max(0, dt));
    const played = this.start + pace(this.progress) * this.played, over = this.skip > 0 && played >= this.at;
    this.skipped = over && !this.over; this.over = over;
    this.hours = this.done ? this.target : over ? played + this.skip : played;
    return this.hours;
  }
}
