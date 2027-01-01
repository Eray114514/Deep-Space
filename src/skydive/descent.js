// Down through nothing: no air to hold one back, so it is the world's own pull and the jets
// of the suit. Left alone they wait, and light in time to set one down softly. Whoever
// falls may burn before that, drive down faster, or move over the ground to choose a place.
// Numbers only, metres and seconds, so that a fall can be run through without a planet.

const { min, max, exp, sqrt, hypot, cos, ceil } = Math;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const near = (a, b, rate, h) => a + (b - a) * (1 - exp(-rate * h));

export const DESCENT = Object.freeze({
  touch: 2.8,          // how fast the feet meet the ground
  last: 24, soft: 4,   // over the last metres it is slowed by this much, m/s2
  hard: 13,            // and before that by this much
  most: 22,            // all that the jets can give over the pull of the ground
  held: 5,             // a held key slows one to this
  drive: 15, fastest: 620,   // head down, the jets drive one on
  aside: 7, across: 46,      // over the ground: how hard, how fast
  over: 2.72,          // how far over one goes to drive down, radians
});

/** The fastest that one may still come down at a height, to be slow enough at the ground. */
export function safeSpeed(height, { touch, last, soft, hard } = DESCENT) {
  const h = max(0, height), low = touch * touch + 2 * soft * min(h, last);
  return sqrt(low + 2 * hard * max(0, h - last));
}

export class Descent {
  constructor() { this.reset(); }

  reset(down = 0, ahead = 0, aside = 0) {
    Object.assign(this, { down, ahead, aside, thrust: 0, power: 0, over: 0, overV: 0, landing: false, leanAhead: 0, leanAside: 0, lit: 0 });
    return this;
  }

  /** fore, side: the stick; brake, drive: held; g: the world's pull; agl: metres under the feet;
      rise: how much higher the ground is where one is going. */
  update(dt, { fore = 0, side = 0, brake = false, drive = false, g = 9.8, agl = 1e4, rise = 0 }) {
    if (!(dt > 0)) return this;
    const all = min(dt, .35), steps = max(1, ceil(all * 120)), h = all / steps;
    let left = agl - max(0, rise);
    for (let i = 0; i < steps; i++) { this.#step(h, fore, side, brake, drive, g, left); left -= this.down * h; }
    return this;
  }

  #step(h, fore, side, brake, drive, g, agl) {
    const D = DESCENT, { down } = this;
    // It takes a moment to come round feet first, and that is allowed for.
    const turned = this.over / D.over, safe = safeSpeed(agl - down * (.12 + .95 * turned));
    if (!this.landing && down > safe * .985) this.landing = true;
    else if (this.landing && down < safe * .8 && agl > 6) this.landing = false;

    const dives = drive && !brake && !this.landing && agl > 2 * D.last;
    this.overV += ((dives ? D.over : 0) - this.over) * 26 * h - this.overV * 9.4 * h;
    this.over = clamp(this.over + this.overV * h, 0, D.over);
    const upright = max(0, cos(this.over));        // (the jets burn along the back)

    // What is asked of them, up
    let want = 0;
    if (this.landing) want = g + (agl < D.last ? D.soft : D.hard) + (down - safeSpeed(agl)) * 4;
    else if (brake) want = g + clamp((down - D.held) * 1.6, -g, 17);
    want = clamp(want, 0, g + D.most) * upright;
    const driven = dives ? D.drive * clamp((this.over - 1.7) / .8, 0, 1) * clamp((D.fastest - down) / 60, 0, 1) : 0;

    // Across: what is carried is kept, till it is time to come down
    let ax = side * D.aside, az = fore * D.aside;
    if (this.landing || (brake && !fore && !side)) {
      const may = this.landing ? min(D.across, .6 + .2 * max(0, agl)) : 0, hard = this.landing ? 13 : 8;
      ax = clamp((side * may - this.aside) * 2.4, -hard, hard); az = clamp((fore * may - this.ahead) * 2.4, -hard, hard);
    } else {
      // (no faster than that, whichever way)
      const fast = hypot(this.ahead, this.aside), much = fast > 0 ? (az * this.ahead + ax * this.aside) / fast : 0;
      if (fast > D.across && much > 0) { az -= much * this.ahead / fast; ax -= much * this.aside / fast; }
    }

    this.thrust = near(this.thrust, want, want > this.thrust ? 16 : 9, h);
    this.down += (g + driven - this.thrust) * h;
    this.ahead += az * h; this.aside += ax * h;

    const shown = max(this.thrust / (g + D.hard), driven / D.drive * .9, .42 * min(1, hypot(ax, az) / D.aside));
    this.power = near(this.power, min(1.35, shown), shown > this.power ? 18 : 8, h);
    this.lit = this.power > .12 ? this.lit + h : 0;
    this.leanAhead = near(this.leanAhead, clamp(az / 12, -1, 1), 4, h); this.leanAside = near(this.leanAside, clamp(ax / 12, -1, 1), 4, h);
  }
}
