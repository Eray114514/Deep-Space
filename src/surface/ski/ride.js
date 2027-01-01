// A pair of skis on snow, and in the air. They run by the same rules as the board (../board/ride.js),
// and are another thing to ride: they face the way they go and are sooner over on the other edge; they
// are slowed in a wedge and stopped across the hill; and on the flat one skates. How each of the two
// lies is the skier's own affair (stance.js).
import * as THREE from '../../../vendor/three.core.js';
import { Ride } from '../board/ride.js';

const { clamp, lerp, smoothstep, damp } = THREE.MathUtils, { abs, max, sin, PI } = Math;

/** Half length, half width of one; how high over them the weight is carried. */
export const SKI = { half: .86, wide: .052, stand: .80 };
export const PAIR = { ...SKI, lean: .80, quick: 1.95, settles: .90, bite: 1.42, drift: [.03, .20], comes: 7, across: 1.40, glide: .031, air: .0049, tucked: .0025, push: [3.7, 7.6], turnsOver: 15, rolls: false };

/** What is shown in the air: the legs thrown wide; one thrown ahead and the other behind; a hand to the ski beside the boot; the skis crossed, and a hand to the far one. The pair itself is not tilted for it. */
export const EAGLE = 1, DAFFY = 2, MUTE = 3, SAFETY = 4;      // (the third is the left hand's: eye.js goes round to that side)
const HOLDS = [null, ...Array(4).fill({ toes: 0, nose: 0, aside: 0 })];
const WEDGE = .44;                                 // of its weight, what a wedge holds back at the most
const SWEEPS = 8.5;                                // faster than that a wedge is no use, and they are thrown across

export class SkiRide extends Ride {
  constructor(options) { super({ ...options, kind: PAIR, holds: HOLDS }); }

  reset(x, z, yaw) { super.reset(x, z, yaw); this.wedge = 0; this.skate = 0; this.stride = 0; this.stops = null; this.shown = 0; }

  takes(dt, input) {
    const asked = input.brake || 0, { speed, nose, way } = this;
    if (asked < .05) this.stops = null; else if (!this.stops) this.stops = speed > SWEEPS || speed > 3.5 && abs(this.wish) > .4 ? 'across' : 'wedge';
    else if (this.stops === 'wedge' && speed > 5 && abs(this.wish) > .6) this.stops = 'across';
    // (stood across the hill there is nothing to hold back)
    const needs = max(smoothstep(speed, .3, 1.3), smoothstep(-nose.y * way, .07, .16)), wedge = this.stops === 'wedge' && !this.down ? asked * needs : 0;
    this.wedge = damp(this.wedge, wedge, wedge > this.wedge ? 5 : 7, dt);
    const flat = this.#skates(dt, input); if (this.stops !== 'wedge' && !flat) return input; const mine = this.mine ??= {};
    return Object.assign(mine, input, { brake: this.stops === 'wedge' ? 0 : asked, tuck: (input.tuck || 0) * (1 - .9 * this.skate), pushed: input.tuck || 0 });
  }

  /** Whether they get along on their own legs: where the hill does not do it for them. */
  #skates(dt, input) {
    const { speed, normal: n, travel, gravity: G } = this, pull = -G * travel.y, [, most] = PAIR.push;
    const want = (input.tuck || 0) > .3 && !this.down && !this.jet && !(input.brake > .05) && !input.crouch ? (1 - smoothstep(pull, .8, 2.1)) * (1 - smoothstep(speed, most * .80, most)) * smoothstep(n.y, .8, .9) : 0;
    this.skate = damp(this.skate, want, want > this.skate ? 5 : 3.4, dt); if (this.skate < .01 && !want) { this.skate = 0; this.stride = this.#first(); return false; }
    this.stride = (this.stride + dt * 2 * PI * lerp(.66, .88, clamp(speed / most, 0, 1))) % (2 * PI); return true;
  }
  // (the leg that is uphill, or on the outside, pushes off first)
  #first() { return this.steer > .1 ? PI : 0; }

  drags(N, speed) { return this.wedge * (WEDGE * N * smoothstep(speed, .1, .8) + .006 * speed * speed); }
  pushes(dt, input, speed) {
    const [hard, most] = PAIR.push; if (this.skate <= 0) return 0;
    const stroke = max(0, sin(2 * this.stride - .5)); return this.skate * hard * (1 - .72 * speed / most) * (.35 + 1.1 * stroke);
  }

  /** What they show, each in its turn; round or over, something that keeps them small. */
  hold(flip) {
    const turning = abs(this.spin + this.steer * 3) > 1.6, over = abs(flip) > .2 || abs(this.flip) > 1, brief = this.left < .95;
    if (turning || over) return this.shown = this.last === SAFETY ? MUTE : SAFETY;
    return this.shown = brief ? (this.last === SAFETY ? EAGLE : SAFETY) : [EAGLE, DAFFY, SAFETY, EAGLE, MUTE][this.last];
  }
}
