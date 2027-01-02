// How forty metres of ship carry themselves. The helm turns the flight at once and the lens
// goes with it; the hull has mass. Her nose leads into a turn and her back follows over, under
// power she runs out ahead of the lens and it has to catch up, a hard stop pitches her and she
// settles again. Low and slow in air she leans to move, as anything does that hangs on its jets.
// In the seat the same loads move the pilot's head.
//
// The lens is carried behind her on a spring, and it has mass too. When the drives catch she is
// gone from under it before it follows; it sees wider while she pulls; and all of it trembles.
//
// Springs, solved exactly for each step, so a slow machine sees the same ship.
import { MathUtils } from 'three';

const { clamp, smoothstep } = MathUtils, { abs, cos, exp, sign, sin, sqrt, tanh } = Math;

export const WEIGHT = {
  soft: 1.35,                       // small corrections hardly move her
  space: { bank: .31, nose: .135, pitch: .095 },
  air: { bank: .37, nose: .085, pitch: .085 },
  side: 4.6, sink: 1.5,             // m across the frame in a full turn
  run: 10, back: 5, load: 210, stop: 95,   // m ahead under power, and back in a stop; the m/s² that take most of it
  wide: 7.5, close: 1.8,            // degrees the lens opens under power, and closes in a stop
  head: { back: .085, on: .055, side: .038, down: .026 },
};

/** One moving part: where it is, how fast it goes. */
class Spring {
  constructor(rate, damping) { this.rate = rate; this.damping = damping; this.x = this.v = 0; }
  to(target, dt) {
    const { rate: w, damping: z } = this, q = w * sqrt(1 - z * z), d = this.x - target, e = exp(-z * w * dt), c = cos(q * dt), s = sin(q * dt);
    const v = this.v;
    this.x = target + e * (d * c + (v + z * w * d) / q * s);
    this.v = e * (v * c - (z * w * v + w * w * d) / q * s);
    if (abs(this.x - target) < 1e-7 && abs(this.v) < 1e-7) { this.x = target; this.v = 0; }
    return this.x;
  }
}

/** -1..1 of the helm, with its small end taken out. */
const sweep = x => sign(x) * abs(clamp(x, -1, 1)) ** WEIGHT.soft;

export class ShipWeight {
  constructor() {
    this.t = 0;
    // The hull against the line of flight: angles in radians, metres to the right, up and ahead.
    this.yaw = new Spring(4.6, .82); this.pitch = new Spring(3.4, .62); this.roll = new Spring(3.1, .74);
    this.side = new Spring(3, .8); this.rise = new Spring(3, .7); this.run = new Spring(4.9, .5);
    this.lens = new Spring(7.8, .6);
    this.tremor = 0;                // 0..1, how hard all of it shakes
    // The pilot's head in the seat, in metres (right, up, back) and radians.
    this.headX = new Spring(7, .56); this.headY = new Spring(8, .56); this.headZ = new Spring(8.4, .42);
    this.nod = new Spring(6.4, .5); this.tilt = new Spring(5.6, .6);
  }

  /**
   * yaw, pitch     how fast she turns, to the right and down, as a share of all she can
   * push           m/s² along the nose, braking negative
   * kick, work     0..1 of a burn just lit, and of what the drives give
   * speed, air     m/s and 0..1; strafe, lift  -1..1 as the pilot asks
   */
  update(dt, { yaw = 0, pitch = 0, push = 0, kick = 0, work = 0, speed = 0, air = 0, strafe = 0, lift = 0 } = {}) {
    if (!(dt > 0)) return;
    this.t += dt;
    const { space, air: gas } = WEIGHT, mix = key => space[key] + (gas[key] - space[key]) * air;
    const turn = sweep(yaw), climb = -sweep(pitch);
    const goes = smoothstep(speed, 4, 130), slow = air * (1 - smoothstep(speed, 30, 150)), t = this.t;
    // (a turn on the spot in air is done with the jets at either end, flat)
    const bank = turn * mix('bank') * (1 - air * (1 - goes)), hard = tanh(push / (push > 0 ? WEIGHT.load : WEIGHT.stop));
    const idle = slow * (1 - smoothstep(speed, 1, 9)) * (1 - Math.min(1, abs(turn) + abs(climb) + abs(strafe) + abs(lift)));
    this.yaw.to(-turn * mix('nose') + idle * .004 * sin(t * .31), dt);
    this.roll.to(-bank - strafe * (.045 + .12 * slow) + idle * .007 * sin(t * .43 + 1), dt);
    this.pitch.to(climb * mix('pitch') + hard * .042
      - slow * (push > 0 ? .11 : .15) * tanh(push / 26) + idle * .005 * sin(t * .37 + 2), dt);
    this.side.to(turn * WEIGHT.side + strafe * 1.5 + idle * .10 * sin(t * .29), dt);
    this.rise.to(climb * WEIGHT.sink + lift * .9 + idle * .14 * sin(t * .52), dt);
    this.run.to(hard * (hard > 0 ? WEIGHT.run : WEIGHT.back), dt);
    this.lens.to(hard * (hard > 0 ? WEIGHT.wide : WEIGHT.close), dt);
    const shake = Math.min(1, .2 * work * Math.max(0, hard) + .9 * kick);
    this.tremor += (shake - this.tremor) * (1 - exp(-dt * (shake > this.tremor ? 30 : 5)));

    const { head } = WEIGHT, felt = smoothstep(speed, 15, 420);
    this.headX.to(-turn * head.side * felt - strafe * .006, dt);
    this.headY.to(-climb * head.down * felt - lift * .005, dt);
    this.headZ.to(push > 0 ? head.back * tanh(push / 190) : -head.on * tanh(-push / 60), dt);
    this.nod.to(push > 0 ? .020 * tanh(push / 190) : -.034 * tanh(-push / 60), dt);
    this.tilt.to(-turn * .022 * felt, dt);
  }
}
