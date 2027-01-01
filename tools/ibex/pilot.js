// Somebody to ride the mountain by themselves, for watching and for the tests: keeps to the
// line, winds up before a lip, and does one trick after another where there is time for it.
import { middle, KICKERS, CLIFFS, GORGE, SECTIONS } from './course.js';

const { min, max, abs, atan2, sign, hypot } = Math, clamp = (x, a, b) => min(b, max(a, x));
// what is done on one flight after another: whole turns, and presses of the one key
export const SHOW = [{ kinds: ['whip'], side: 1 }, { kinds: ['table'], side: -1 }, { flip: 1 }, { spin: 1 }, { kinds: ['barspin'] }, { flip: -1 }, { spin: -1, kinds: ['nofoot'] }, { flip: 1, spin: 1 },
  { kinds: ['superman'] }, { kinds: ['nohand'] }, { kinds: ['tailwhip'], side: 1 }, { flip: 1, kinds: ['barspin'] }, { spin: 1 }, { kinds: ['superman'] }, { kinds: ['tailwhip', 'nohand'], side: -1 }, { flip: 1, kinds: ['nohand', 'nofoot'] }];

export class Pilot {
  constructor({ tricks = true, jets = true } = {}) { this.tricks = tricks; this.jets = jets; this.reset(); }
  reset() { this.k = 0; this.air = 0; this.time = 0; this.pressed = 0; this.flew = false; }

  /** What hands and feet do now, for the law. */
  ask(dt, ride, out = {}) {
    const p = ride.mass, d = -p.z, v = max(ride.speed, 2), sooner = 5 + v * .62, za = p.z - sooner;
    Object.assign(out, { steer: 0, go: 1, brake: 0, crouch: false, jet: false, trick: false, spin: 0, flip: 0, way: { side: 0, pitch: 0 } });
    this.time += dt; const want = atan2(middle(za) - p.x, sooner), now = atan2(ride.travel.x, -ride.travel.z); out.steer = clamp((want - now) * 3.6, -1, 1);
    const climbs = d > SECTIONS.valley.from - 12 && d < SECTIONS.saddle.from + 6, runs = d > SECTIONS['run-in'].from && d < GORGE.from;
    if (ride.grounded) {
      if (this.flew) { this.flew = false; this.k++; } this.air = 0; this.pressed = 0;
      out.jet = this.jets && (climbs && (v < 14 || ride.normal.y < .8) || runs || d > SECTIONS.meadow.from && v < 12);
      // no faster into a bend than it can be ridden
      const far = 8 + v * 1.1, turn = abs(middle(p.z - far) + middle(p.z - far + 8) - 2 * middle(p.z - far + 4)) / 16, tail = d > SECTIONS.landing.to - (ride.gravity < 5 ? 80 : 20) && d < SECTIONS.meadow.from, most = min(tail ? 6 + ride.gravity * .8 : 99, Math.sqrt((tail ? min(11.5, .95 * ride.gravity + 1.5 * (ride.gravity > 9)) : 11.5) / max(turn, .004))); if (v > most + 1 && (d < SECTIONS.jumps.from || tail)) { out.brake = clamp((v - most) * .22, 0, tail ? .9 : .5); out.go = 0; }
      if (d > SECTIONS.stones.from - 10 && d < SECTIONS.stones.to && v > 11.5) { out.go = 0; out.brake = .35; }
      if (d > SECTIONS.saddle.from && d < SECTIONS.face.from && v > 9) { out.go = 0; out.brake = .4; }
      if (d > SECTIONS.face.from - 4 && d < SECTIONS.foot.to) out.steer *= .5; if (d > SECTIONS.meadow.from && ride.gravity < 5) out.steer = clamp(out.steer, -.5, .5);
      const next = KICKERS.find((k) => k.z < p.z), to = next ? p.z - next.z : 1e9; if (next && to < v * .75) { out.crouch = to > v * .03 + .3; out.steer = clamp(out.steer, -.4, .4); }
      if (GORGE.from - d < v * .7 && GORGE.from > d) out.crouch = GORGE.from - d > .8;
      // what is done on the ground: a hop on the spot, then one wheel up and, at the foot of it all, the other
      if (this.tricks) {
        if (d < 16 && this.time < 2.6) { out.go = 0; out.steer = 0; out.crouch = this.time > .7 && this.time < 1.15; } else if (d > 30 && d < 58) { out.brake = 1; out.steer *= .3; }
        const foot = d - SECTIONS.meadow.from; if (foot > 40 && foot < 150) { out.jet = false; if (v > 13) { out.go = 0; out.brake = .5; } else if (foot > 118) { out.go = 0; out.brake = 1; out.crouch = true; out.steer = 0; } }
      }
      return out;
    }
    this.air += dt; this.flew ||= this.air > .5; if (!this.tricks) return out;
    const does = SHOW[this.k % SHOW.length], long = this.air + ride.left; if (long < .95) return out; out.steer = 0;
    if (long > 1.02 && this.air > .06 && this.air < .5) { if (does.flip) out.flip = does.flip; if (does.spin) out.spin = does.spin; }
    out.way.side = does.side || 0; const kinds = does.kinds || []; out.way.kind = kinds[this.pressed];
    const due = (this.pressed + 1) * .34 - .22; if (kinds.length > this.pressed && this.air > due) { out.trick = true; if (this.held) this.pressed++; this.held = !this.held; if (!this.held) out.trick = false; }
    if (GORGE.from < d && this.jets && d + ride.left * hypot(ride.vel.x, ride.vel.z) < GORGE.to + 12) out.jet = true;
    return out;
  }
}
export { CLIFFS, sign };
