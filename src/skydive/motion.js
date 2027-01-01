import { BEATS, step, dragAt, shockAt } from './opening.js';

// How a jumper goes through the air, and how the body swings on the end of it:
// speeds down, ahead and aside, and the angles that all else is hung from.
// Numbers only, so that a fall can be run through without a planet to fall on.

const { min, max, abs, exp, sin, atan, atan2, PI, ceil } = Math;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const mix = (a, b, t) => a + (b - a) * t;
const near = (a, b, rate, h) => a + (b - a) * (1 - exp(-rate * h));
export const BELLY = 1.22;                  // how far ahead of upright the back lies on the air
const HARDEST = 120;                        // m/s2, whatever the speed

export class Motion {
  constructor() { this.reset(); }

  reset(down = 0, ahead = 0, aside = 0) {
    this.thin = 0;
    Object.assign(this, { down, ahead, aside, time: 0, dive: 0, slow: 0, lean: 0, bank: 0, brakeLeft: 0, brakeRight: 0, turn: 0, load: 1,
      roll: 0, rollV: 0, pitch: 0, pitchV: 0, torso: BELLY, torsoV: 0, legs: 0, legsV: 0, lag: 0, nod: 0, nodV: 0, shock: 0, soft: 0, tips: [0, 0], gust: 0, hung: false });
    return this;
  }

  /** `pull`: seconds on the opening's clock, or -1; `rate`: how fast it runs. `fore` and `side`: the stick.
      `thin`: how little air there is, 0 to 1 (src/skydive/air.js). */
  update(dt, { pull = -1, rate = 1, fore = 0, side = 0, off = 0, g = 9.8, agl = 1e4, cloud = 0, thin = 0 }) {
    this.thin = thin;
    const steps = max(1, ceil(min(dt, .35) * 120)), h = min(dt, .35) / steps;
    if (!(dt > 0)) return this;
    for (let i = 1; i <= steps; i++) this.#step(h, pull < 0 ? -1 : pull - rate * h * (steps - i), fore, side, off, g, agl, cloud);
    return this;
  }

  #step(h, pull, fore, side, off, g, agl, cloud) {
    const t = (this.time += h), falling = pull < BEATS.stretch, was = this.ahead;
    this.dive = near(this.dive, pull < 0 ? max(fore, 0) : 0, pull < 0 ? 2.8 : 7, h);
    this.slow = near(this.slow, pull < 0 ? max(-fore, 0) : 0, 3.2, h);
    this.lean = near(this.lean, pull < 0 ? side : 0, 4.2, h);
    const high = 1 - exp(-max(0, agl) / 7800), airborne = step(t, .32, 1.10), { thin } = this;
    const terminal = (57 + high * 13 - this.slow * 15) * (1 + 1.1 * thin) + this.dive * (76 + high * 148) * (1 + .35 * thin);
    // How much faster the same wing has to go to be carried, and what hold the air has on it beside that at home
    const quick = wingPace(thin, g), rho = 1 / (quick * quick);
    const speed = Math.hypot(this.down, this.ahead, this.aside);
    // The air is not smooth: never quite the same twice, and always the same for one jump.
    this.gust = (.5 + .5 * sin(t * .71 + 1.3) * sin(t * .43 + .4)) * (.55 + .75 * cloud) + .25 * max(0, sin(t * 1.9) * sin(t * .57 + 2));

    if (falling) {
      // A tucked suit trades drag for speed in thin air. Reserve the fast
      // descent for a deliberate dive, so releasing W opens the body again.
      const pace = max(0, this.down) / terminal, push = g * (1 + this.dive * airborne * 2.35);
      this.down += max(-HARDEST, push * (1 - pace * pace)) * h;
      const hold = mix(.16, 2.6, airborne) * (1 - .6 * thin);
      this.ahead = near(this.ahead, fore * (21 + 19 * this.dive), hold, h);
      this.aside = near(this.aside, side * 15, hold, h);
      this.bank = near(this.bank, side * .14 + clamp(off * .32, -.18, .18), 5.5, h);
      this.load = 1;
    } else {
      const flying = step(pull, BEATS.slips[1] + .1, BEATS.slips[2] + .62), flare = max(0, -fore);
      const held = step(pull, BEATS.toggles[0] + .30, BEATS.toggles[1]);
      const hauls = 4.6 * (1 - .4 * thin), slack = 1 - .55 * thin;       // (a wing that is barely full answers late)
      this.brakeLeft = near(this.brakeLeft, held * clamp(flare - min(0, side), 0, 1), hauls, h);
      this.brakeRight = near(this.brakeRight, held * clamp(flare + max(0, side), 0, 1), hauls, h);
      const both = min(this.brakeLeft, this.brakeRight), fast = max(0, fore) * held;
      this.turn = near(this.turn, (this.brakeRight - this.brakeLeft) * 1.14 * flying * (1 - .3 * thin), thin > 0 ? mix(40, 2.2, thin) : 1e6, h);
      this.lag = near(this.lag, this.turn * .26, 4, h);
      const glide = (14.8 + 12 * fast - 9.6 * both * mix(1, .72, thin)) * quick;
      // Hauled down at speed the wing gives its speed for height, and that is the landing:
      // for a second and a half it hardly sinks.
      const spare = clamp((this.ahead - glide) / (9.6 * quick), 0, 1.2);
      const sink = max(.5, (6.2 + 8.8 * fast - 3.8 * both * mix(1, .8, thin) + 2.4 * abs(this.turn) - 2.6 * both * spare * mix(1, .6, thin)) * quick);
      const k = rho * dragAt(pull, g / (terminal * terminal) / rho, g / 38), drag = min(HARDEST, k * this.down * abs(this.down));
      const pulls = min(HARDEST, k * speed);
      this.down += (g - drag) * h * (1 - flying);
      this.down = near(this.down, sink, 3.8 * flying * slack, h);
      this.ahead = near(this.ahead * exp(-pulls * h * (1 - flying)), glide, (.1 + 2.4 * flying * slack) * mix(1, .46, both), h);
      this.aside = near(this.aside, 0, .4 + 2.3 * flying, h);
      this.bank = near(this.bank, 0, 5, h);
      this.load = clamp(drag / g, 1, 6);
      // Hauled right down it stalls at the tips; so it does for a moment in a hard turn's inside, and in rough air.
      const stall = step(both, .86, 1) * step(this.ahead / quick, mix(8.5, 9.6, thin), 5.4);
      this.soft = near(this.soft, clamp(.85 * stall + .22 * thin * step(sin(t * .83 + .6), .1, .9) + .45 * step(this.gust, .92, 1.25) + .30 * step(abs(this.turn), .9, 1.14), 0, .9), 2.5, h);
    }

    // First the one tip, then the other.
    for (let e = 0; e < 2; e++) this.tips[e] = this.soft * step(sin(t * 2.1 + e * 2.6), -.15, .75);

    // On the lines: a pendulum both ways, stiffer the harder it is pulled. ---------
    if (!falling && !this.hung) {
      this.hung = true;
      this.roll = atan2(-this.aside, max(8, this.down)); this.pitch = clamp(atan2(this.ahead, max(8, this.down)), -.7, .7);
      this.rollV = .55; this.pitchV = -.5;
    }
    if (this.hung) {
      // (a tip that goes soft lets that side drop)
      this.rollV += 1.5 * (this.tips[1] - this.tips[0]) * h;
      // (on a small world the swing is slow, and thin air does little to still it)
      const w2 = this.load * mix(1, clamp(g / 9.8, .3, 1.2), thin), still = mix(1, .5, thin), w = Math.sqrt(w2), push = clamp(-(this.ahead - was) / h / g * .5, -.62, .62) * step(pull, BEATS.slips[2] + .5, BEATS.toggles[1] + .3);
      const lean = clamp(atan(this.turn * max(this.ahead, 6) / g) * .54, -.58, .58), jolt = this.gust * .55;
      this.rollV += (-2.6 * 2.6 * w2 * (this.roll - lean) - 2 * .32 * still * 2.6 * w * this.rollV + jolt * sin(t * 2.3 + 1)) * h;
      this.pitchV += (-2.3 * 2.3 * w2 * (this.pitch - push - .03) - 2 * .28 * still * 2.3 * w * this.pitchV + jolt * .8 * sin(t * 1.7)) * h;
      this.roll += this.rollV * h; this.pitch = clamp(this.pitch + this.pitchV * h, -.75, .75);
    }

    // The back comes up off the air when the lines go tight, past upright, and the legs after it.
    const lies = BELLY + .10 * this.dive - .22 * this.slow, to = falling ? lies : .04 + .10 * min(this.brakeLeft, this.brakeRight);
    const f = falling ? 9 : 6.6, d = falling ? .85 : .27, a = -f * f * (this.torso - to) - 2 * d * f * this.torsoV;
    this.torsoV += a * h; this.torso += this.torsoV * h;
    this.legsV += (-27 * this.legs - 2.9 * this.legsV + (falling ? 0 : .5 * a + 1.6 * (this.pitchV * 2 - this.legsV * .2))) * h;
    this.legs = clamp(this.legs + this.legsV * h, -.95, 1.05);

    this.shock = pull < 0 ? 0 : shockAt(pull);
    this.nodV += (-190 * this.nod - 9 * this.nodV - 46 * this.shock) * h;
    this.nod += this.nodV * h;
  }

  /** Something stood in the way: it changed his speed by so much ahead and aside, while the wing over him flew on. */
  knock(ahead, aside) {
    if (this.hung) { this.pitchV = clamp(this.pitchV + .15 * ahead, -2.4, 2.4); this.rollV = clamp(this.rollV - .15 * aside, -2.4, 2.4); }
    this.nodV -= .16 * min(12, Math.hypot(ahead, aside));
  }

  /** How hard the wind shakes one: with the square of the speed. */
  get buffet() { const s = Math.hypot(this.down, this.ahead, this.aside) / 62; return min(1.9, s * s * (1 - .8 * this.thin)); }
}

/** How many times as fast as at home a wing goes, and comes down, in thin air. */
export const wingPace = (thin, g = 9.8) => mix(1, 2.05 * clamp(g / 9.8, .2, 1.4) ** .22, thin);

/** The leap: a short hop, then head and shoulders go over into the stream before the back arches flat on it. */
export function leap(t) {
  const hop = .09 * sin(PI * step(t, 0, .34)), tumble = .50 * max(0, sin(PI * step(t, .12, 1.75))) ** 1.2;
  return { tip: tumble - hop, roll: .07 * sin(t * 4.3 + .6) * sin(PI * step(t, .1, 1.5)) };
}

