// The body of someone who rides IBEX: from how it runs (ride.js) to a pose for the explorer's
// bones (../explorer/rig.js), and how the bicycle lies under them.
//
// The body's space is the bicycle's own as long as they are together: the origin under the
// cranks, -z ahead. In a trick the frame goes its own way in that space (`frame`, `bars`), the
// hands and feet let go of it and take hold again, and both hang from the one weight they have
// in common (`at`).
import * as THREE from 'three';
import { REST, Rig } from '../explorer/rig.js';
import { handTurn, turned } from '../explorer/posture.js';
import { rearHub, WHEEL, AXIS, BB, BIKE, GRIP, GRIP_WAY, MASS, RIDER, SADDLE, SADDLE_UP, SHARE, STEER_AT, TREAD, pedalAt } from './shape.js';
import { SAG, Spring } from './ride.js';
import { ACTS, FALL, RIGHTS, ease, stretch, swell } from './tricks.js';
import { tumbled } from './tumble.js';
import { HELD } from './steps.js';

const V = THREE.Vector3, Q = THREE.Quaternion, X = new V(1, 0, 0), Y = new V(0, 1, 0), Z = new V(0, 0, 1);
const { clamp, lerp } = THREE.MathUtils, { abs, atan2, asin, cos, exp, hypot, max, min, sign, sin, PI } = Math;
const smooth = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const damp = (a, b, rate, dt) => b + (a - b) * exp(-rate * dt);
/** What is over a limit, coming on softly before it. */
const over = (x, soft) => x <= -soft ? 0 : x >= soft ? x : (x + soft) ** 2 / (4 * soft);

// Where a round bar lies in a closed hand, and an axle under a sole, from the wrist and from the ankle
export const PALM = new V(0, -.029, -.086), SOLE = new V(0, -REST.ankle.y - TREAD, -.074);
const ARM = (REST.upper + REST.fore) * .965, LEG = (REST.thigh + REST.shin) * .972;
const AXLE = new V(...AXIS), HEADSET = new V(...STEER_AT), SEAT = new V(...SADDLE), LEANS = new V(...MASS);
// where the weight of a body is, as shares: the trunk's low, its upper with the pack, the head, and of each arm and leg the two halves
const PARTS = { low: .20, high: .35, head: .085, upper: .030, fore: .026, thigh: .100, shin: .062 };
const ALL = PARTS.low + PARTS.high + PARTS.head + 2 * (PARTS.upper + PARTS.fore + PARTS.thigh + PARTS.shin);

const EYES = new V(0, .075, -.105), BACK = new V(0, .055, .135);
const shoulder0 = [new V(), new V()];
const _a = new V(), _b = new V(), _c = new V(), _d = new V(), _e = new V(), _q = new Q(), _r = new Q(), _s = new Q(), _none = new V();
// free: where it is without, a hand from the ribs, a foot in the body's space
const limb = () => ({ hold: 1, free: new V(), way: new V(0, -.3, -1), back: new V(0, 1, 0), curl: .3, on: 0 });

/** What a trick does with the body, and with the frame under it: laid afresh each time (`clear`). */
class Doing {
  constructor() { this.at = new V(); this.hands = [limb(), limb()]; this.feet = [limb(), limb()]; this.clear(); }
  clear() {
    this.k = 0; this.at.set(0, 1.1, .2); this.fold = this.chest = this.yaw = this.roll = this.look = this.nod = this.stare = 0; this.tilt = this.swing = this.pitch = 0; this.slide = this.lift = this.ahead = 0; this.turn = 0; this.pinch = 0; this.kneel = 0; this.open = [0, 0];
    for (const l of [...this.hands, ...this.feet]) { l.hold = 1; l.on = 0; l.curl = .3; } return this;
  }
  /** And at the same moment so much (w) of another. `hold` of a limb: how well it holds on meanwhile. */
  add(e, w) {
    const more = e.k * w; if (more > 0) { this.at.lerp(e.at, more / (this.k + more)); this.k = min(1, this.k + more); } for (const n of SUMS) this[n] += e[n] * w; for (const n of MOST) this[n] = max(this[n], e[n] * w);
    for (const i of [0, 1]) { this.open[i] += e.open[i] * w; for (const of of ['hands', 'feet']) { const l = this[of][i], m = e[of][i], a = l.on ? 1 - l.hold : 0, b = m.on ? (1 - m.hold) * w : 0; if (!(b > 0)) continue; const k = b / (a + b); l.free.lerp(m.free, k); l.way.lerp(m.way, k); l.back.lerp(m.back, k); l.curl = lerp(l.curl, m.curl, k); l.on = k >= .5 ? m.on : l.on; l.hold = (1 - a) * (1 - b); } }
    return this;
  }
}
const SUMS = ['fold', 'chest', 'yaw', 'roll', 'look', 'nod', 'tilt', 'swing', 'pitch', 'slide', 'lift', 'ahead', 'turn'], MOST = ['stare', 'pinch', 'kneel'];

// how the hips and the feet make way for the saddle in a tailwhip
const CLEAR = { y: .06, z: .16, fold: .08, foot: -.05, back: .12 };
const letGo = (span, u) => span ? 1 - ease(span[0], span[0] + .17, u) * (1 - ease(span[1] - .24, span[1], u)) : 1;
/** The ways each trick is done: `d` told for the moment `u` of it. s: to which side. */
const DOES = {
  // the frame is scooped out from under both feet, goes round in front, and is caught one foot at a time
  tailwhip(d, u, s) {
    const hang = stretch(.24, .46, .56, .78, u), away = swell(.02, .22, .78, .98, u), clear = swell(.06, .20, .28, .42, u) + swell(.56, .68, .74, .90, u); d.k = away; d.at.set(-s * (.05 * hang + .085 * swell(.52, .66, .74, .92, u)), 1.215 - .085 * hang + CLEAR.y * clear, .33 + .01 * hang + CLEAR.z * clear);      // (up and back out of the way of the saddle, as it goes and as it comes)
    d.fold = lerp(.26, -.16, hang) * away + CLEAR.fold * clear; d.chest = .10 * hang; d.yaw = -s * (.22 * swell(.02, .13, .22, .40, u) - .26 * hang); d.roll = s * .10 * hang; d.nod = -.30 * hang; d.stare = .6 * away;
    d.turn = s * .16 * Math.sin(2 * PI * ease(.12, .86, u)); d.lift = .05 * hang; d.pitch = .10 * hang;
    for (let i = 0; i < 2; i++) { const f = d.feet[i], e = i ? 1 : -1, last = e === s ? 1 : 0; f.free.set(e * lerp(.165, .115, hang) - s * .03 * hang, lerp(.71 + CLEAR.foot, .47, hang) + .03 * last, lerp(.80 + CLEAR.back, .47, hang) - .06 * last * (1 - hang)); f.on = away; f.way.set(e * .1, -.75, -.6); }
    d.kneel = .55 * away * (1 - .5 * hang);
  },
  // the knees take the saddle, one hand throws the bars round and both wait over them
  barspin(d, u, s) {
    const off = swell(.05, .20, .76, .95, u); d.k = off; d.at.set(0, 1.10, .335); d.fold = -.33 * off; d.chest = -.04 * off; d.yaw = -s * .20 * swell(.06, .17, .24, .46, u); d.nod = -.55 * off; d.stare = off; d.pinch = off; d.pitch = .10 * off;
    for (let i = 0; i < 2; i++) { const h = d.hands[i], e = i ? 1 : -1, high = swell(.20, .42, .55, .74, u); h.free.set(e * lerp(.30, .20, high), lerp(-.06, .06, high), lerp(-.44, -.35, high)); h.on = off; h.way.set(-e * .25, -.30, -.9); h.back.set(e * .25, .95, -.2); h.curl = .16; }
  },
  // the bars are drawn into the lap, the body closes over them and the arms are thrown out like wings
  nohand(d, u, s) {
    const shut = swell(.0, .32, .66, .98, u), wings = stretch(.20, .48, .58, .84, u); d.k = shut; d.at.set(0, 1.12, -.02); d.fold = .20 * shut; d.chest = -.10 * wings; d.pitch = .24 * shut; d.ahead = -.03 * shut; d.nod = .16 * wings; d.stare = .5 * shut; void s;
    for (let i = 0; i < 2; i++) { const h = d.hands[i], e = i ? 1 : -1; h.free.set(e * lerp(.46, .74, wings), lerp(.08, .33, wings), lerp(-.32, .06, wings)); h.on = shut; h.way.set(e, .12 * wings, lerp(-.6, .25, wings)); h.back.set(-e * .1, 1, -.35); h.curl = lerp(.3, .08, wings); }
  },
  // both feet kicked out as wide as they go
  nofoot(d, u) {
    const up = swell(.02, .24, .72, .97, u), wide = stretch(.15, .44, .56, .85, u); d.k = up; d.at.set(0, 1.235, .13); d.fold = .02 * up; d.nod = -.15 * up; d.stare = .4 * up; d.lift = -.03 * wide; d.kneel = .3 * up * (1 - wide);
    for (let i = 0; i < 2; i++) { const f = d.feet[i], e = i ? 1 : -1; f.free.set(e * lerp(.27, .72, wide), lerp(.58, .76, wide), lerp(.18, .32, wide)); f.on = up; f.way.set(e * lerp(.3, .55, wide), lerp(-.35, -.55, wide), -1); }
  },
  // up tall off the lip, knees to the chest and a hand to the seat; then all of it stretched out behind, and gathered in again
  superman(d, u) {
    const hop = swell(.0, .09, .12, .24, u), tuck = Math.min(1, swell(.06, .23, .28, .48, u) + swell(.57, .78, .82, .98, u)), out = stretch(.22, .50, .57, .86, u), all = swell(.02, .22, .78, .98, u);
    d.k = all; d.at.set(0, lerp(1.22, 1.36, out) + .10 * hop, lerp(.24, .56, out)); d.fold = (.10 * tuck + .52 * out) * all - .18 * hop; d.chest = -.12 * out; d.nod = .30 * out; d.stare = .5 * all; d.ahead = -.09 * out; d.pitch = .10 * out; d.lift = -.05 * out; d.roll = .10 * out;
    for (let i = 0; i < 2; i++) { const f = d.feet[i], e = i ? 1 : -1, kick = stretch(.22 + .02 * i, .50 + .02 * i, .56 + .02 * i, .87, u); f.free.set(e * lerp(.13, .085, kick), lerp(.80, 1.30 + .03 * e, kick), lerp(.36, 1.45, kick)); f.on = all; f.way.set(e * .08, lerp(-.5, -.35, kick), lerp(-1, 1, kick) + .001); }
    d.kneel = 1.0 * tuck + .3 * out;
    const h = d.hands[1]; h.on = 2; h.curl = .75;
  },
  // laid flat to one side, the bars turned across it
  table(d, u, s) {
    const flat = swell(.03, .44, .54, .96, u); d.k = .9 * flat; d.open[0] = d.open[1] = .30 * flat; d.at.set(s * .085, 1.235, .25); d.tilt = -s * .97 * flat; d.swing = s * .20 * flat; d.pitch = .10 * flat; d.ahead = -.05 * flat; d.turn = s * .58 * flat; d.yaw = s * .10 * flat; d.roll = s * .30 * flat; d.fold = .10 * flat; d.slide = -s * .02 * flat; d.lift = .02 * flat; d.look = s * .25 * flat; d.stare = .3 * flat; d.kneel = .2 * flat;
  },
  // the tail thrown out, the front wheel left pointing the way they go
  whip(d, u, s) {
    const out = swell(.03, .44, .50, .96, u); d.k = .92 * out; d.at.set(s * .05, 1.21, .16); d.tilt = -s * .48 * out; d.open[0] = d.open[1] = .45 * out; d.swing = s * .72 * out; d.pitch = .06 * out; d.turn = s * .62 * out; d.yaw = -s * .22 * out; d.roll = s * .14 * out; d.lift = .05 * out; d.kneel = .2 * out;
  },
};

export class Rider {
  constructor() {
    this.fold = new Spring(2.0, .80); this.yaw = new Spring(1.5, .85); this.roll = new Spring(1.8, .85); this.look = new Spring(2.1, .95); this.nod = new Spring(2.0, .95);
    this.sit = new Spring(1.15, 1); this.stand = new Spring(1.35, 1); this.dab = new Spring(1.9, .95); this.heel = new Spring(1.7, .9); this.wide = new Spring(1.6, .8); this.sway = new Spring(2.2, 1); this.fell = new Spring(1.9, .95); this.hangs = new Spring(3.4, 1); this.away = new Spring(1.6, .9); this.shake = new Spring(5, .28); this.pulls = new Spring(2.4, .9); this.seated = new Spring(1.4, 1); this.squat = new Spring(2.5, .9); this.leap = new Spring(4.2, .8); this.jars = new Spring(3.8, .6); this.sinks = new Spring(2.7, .6); this.floats = new Spring(.9, .9); this.lands = new Spring(2.2, .9);
    this.springs = [this.floats, this.lands, this.fold, this.yaw, this.roll, this.look, this.nod, this.sit, this.stand, this.dab, this.heel, this.wide, this.sway, this.fell, this.hangs, this.away, this.shake, this.pulls, this.squat, this.leap, this.jars, this.sinks];
    this.rig = new Rig(); this.does = new Doing(); this.also = new Doing(); this.act = null; this.tails = []; this.time = 0;
    this.at = new V(); this.turn = new Q();                        // where the body's space is in the world
    this.frame = { at: new V(), turn: new Q() }; this.fork = 0;    // the bicycle in that space; and its bars, from straight, in the frame
    this.bars = { at: new V(), turn: new Q() };                    // and what the bars hang on, before they are turned
    this.post = 0; this.pedals = [new Q(), new Q()]; this.grip = [1, 1]; this.reach = [new V(), new V()]; this.wrist = [new V(), new V()]; this.hand = [new Q(), new Q()]; this.ankle = [new V(), new V()]; this.foot = [new Q(), new Q()]; this.hold = [1, 1]; this.step = [1, 1]; this.drop = new V(); this.pelvis = new V(); this.plant = { at: new V(), from: new V(), t: 1, set: false }; this.com = new V();
    this.tips = 0;                                                 // how far who stands beside it holds it over, about where its wheels stand: to the left
    this.reset();
  }
  /** Told in another frame from now on. */
  carry(place, over) { place(this.at); place(this.plant.at); place(this.plant.from); this.turn.premultiply(over); }
  reset() { for (const s of this.springs) s.set(0); this.fold.set(.78); this.stand.set(1); this.sit.set(0); this.act = null; this.tails.length = 0; this.hit = 0; this.drop.set(0, 0, 0); this.plant.set = false; this.plant.t = 1; this.calm = 0; this.pelvis.set(0, 1.1, .2); this.free_ ||= new V(); this.give ||= new V(); this.gives ||= new V(); this.fresh = true; this.side = 1; this.grounded = true; }

  /** Give `pose` the body that `ride` carries; call once a frame. floor(x, z): how high the ground is, for a foot put down. */
  update(dt, ride, pose, floor = ride.height) {
    this.floor = floor; this.seated.to(this.saddled ? 1 : 0, dt); const { see } = ride, G = ride.gravity, d = this.does.clear(), air = ride.grounded ? 0 : 1, speed = ride.speed; this.time += dt;
    _q.copy(see.turn).invert(); const up = this.up = (this.up || new V()).copy(Y).applyQuaternion(_q), go = this.go = (this.go || new V()).copy(ride.travel).applyQuaternion(_q);      // the world's up, and the way it goes, as the body has them
    const steep = asin(clamp(_a.set(0, 0, -1).applyQuaternion(see.turn).y, -1, 1));
    this.#tricks(dt, ride, d);

    // What it is about -----------------------------------------------------------------------------
    const near = 1 - smooth(ride.left, .10, .50), soon = air ? near : 0, fast = smooth(speed, 5, 20), fell = clamp(this.fell.to(ride.down > .62 && !ride.thrown ? 1 : 0, dt), 0, 1.05), up_ = 1 - fell;
    const still = !air && !ride.down && speed < .8 && ride.go < .15 && !ride.hung || ride.thrown && ride.down > 0 && ride.down < .42 ? 1 : 0, off = ride.down && ride.thrown ? FALL - ride.down : 0, stand = clamp(this.stand.to(still, dt, still ? undefined : 17), 0, 1);
    this.calm = damp(this.calm, !air && ride.pedals > .4 && ride.go < 1.1 && speed < 10.5 && steep < .13 && ride.go > .2 && !ride.asks && speed > 3.4 ? 1 : 0, 1.6, dt);
    const sit = clamp(this.sit.to(ride.hung || this.calm > .72 && !ride.held && ride.rough < .3 ? 1 : 0, dt), 0, 1) * up_; this.post = SADDLE_UP * sit;
    this.hangs.to(air * smooth(ride.air, .02, .10) * (1 - (air ? smooth(.16 - ride.left, 0, .10) : 0)), dt);
    if (ride.hit > this.hit + .8) { this.fold.v += min(ride.hit, 9) * .16; this.nod.v -= min(ride.hit, 9) * .22; this.wide.v += min(ride.hit, 9) * .30; } this.hit = ride.hit; const lean = air ? 0 : ride.lean, slide = air ? 0 : ride.slide;
    const slips = !air && abs(slide) > .35 && speed > 3 ? 1 : 0; if (slips) this.side = sign(slide); if (ride.down) this.side = ride.fallSide; const dab = clamp(this.dab.to(slips, dt), 0, 1);
    const shake = this.shake.to((ride.wobble || 0) * sin(this.time * 9), dt);
    // stood on the pedals the bicycle is thrown from side to side under them
    this.knees = damp(this.knees || 0, air ? 0 : smooth(abs(ride.lean), .6, .95), 4.5, dt);      // apart in the deepest bends, clear of the saddle
    // In a long flight nobody sits still: they open up, let the bicycle play under them, and reach for the ground at the end
    const floats = this.floats.to(air && !ride.goals?.[0] && !d.k ? smooth(ride.air, .45, 1.2) * smooth(ride.left, .35, .9) * (1 - smooth(abs(ride.spin), .5, 2)) : 0, dt), lands = this.lands.to(air && ride.air > .35 ? soon : 0, dt), play = [sin(this.time * 1.7), sin(this.time * 2.3 + 1), sin(this.time * 1.27 + 2)];
    const sways = this.sway.to(!air && ride.pedals * (1 - sit) * smooth(ride.go, .3, .8), dt), tips = this.tips - (off ? ride.fallSide * HELD * ease(RIGHTS[0] + .2, RIGHTS[1], off) * (1 - ease(1.98, 2.45, off)) : 0), sway = -.115 * sways * sin(see.crank) + tips + .05 * floats * play[0], hung = this.hung = damp(this.hung || 0, ride.hung ? 1 : 0, 3, dt);

    // wound up they sit back and down between the arms, and off the ground they come up tall and draw the bars into the lap
    const squat = this.squat.to(!air && ride.held ? .35 + .65 * (ride.wound || 0) : 0, dt) * (1 - smooth(see.legs, .02, .24)), leap = this.leap.to(ride.sprung && (ride.push || air && ride.air < .20) ? 1 : 0, dt), step_ = sways * sin(see.crank);
    // what the wheels strike goes through the arms and the legs, each on its own; the head keeps out of it
    const jars = this.jars.to(air || ride.down ? 0 : clamp((see.front - see.rear) * 2.4, -.28, .28), dt), sinks = this.sinks.to(air || ride.down ? 0 : clamp((see.front + see.rear - 2 * SAG) * .34, -.05, .07), dt);

    // The trunk: lower the faster and the more it is pressed; it stays more upright in a bend than what is under it
    const legs = see.legs, wantFold = .74 + .80 * clamp(legs, -.13, .36) + .12 * fast + .05 * ride.go * fast + .12 * smooth(steep, .1, .9) + .10 * smooth(-steep, .3, 1.2) - .10 * stand + .10 * ride.jet * fast + air * (1 - soon) * (.11 - .16 * smooth(-ride.vel.y, 0, 12) + .03 * sin(ride.air * 2.6 + 1)) - .26 * max(0, ride.oneUp) + .18 * max(0, -ride.oneUp) - .10 * sit - .34 * hung + .30 * squat - .46 * leap + jars - floats * (.17 + .07 * play[1]) - .06 * lands;
    const fold = this.fold.to(wantFold - over(wantFold - 1.12, .2) * .8, dt) + d.fold, twist = this.yaw.to(-.42 * lean - .30 * ride.steer * (1 - air) * smooth(speed, 1, 5) + .35 * slide - (air ? .42 * clamp(ride.spin / 5, -1.15, 1.15) - .05 * sin(ride.air * 1.9) * (1 - soon) : 0), dt) + d.yaw + .085 * step_ + .15 * floats * play[2], side = asin(clamp(-up.x, -1, 1)) * (1 - air), soon_ = (ride.leans || 0) * (1 - air);
    const bend = this.roll.to(air ? -.10 * clamp(ride.spin / 6, -1, 1) : .50 * lerp(side, soon_, .5), dt) + d.roll + shake * .16 - .30 * (sway - tips) + .075 * step_ + this.side * .62 * fell + .07 * floats * play[0], about = this.side;
    // what goes over is held close: arms long and head back to begin a backflip, then drawn in; and let out to come down
    const goal = ride.goals?.[0], turned0 = abs(ride.tipped), all = abs(goal ?? 0), back = this.back = goal ? sign(goal) : this.back || 1, over_ = this.#lets('over_', goal ? ease(.9, 2.3, turned0) * (1 - ease(all - 2.4, all - .7, turned0)) : 0, goal, dt), pull = this.#lets('pull_', goal && back > 0 ? (1 - ease(.7, 2.0, turned0)) * ease(0, .35, turned0) : 0, goal, dt);
    this.tuck = over_; const throwIn = this.#lets('throw_', goal && back < 0 ? (1 - ease(1.2, 2.6, turned0)) * ease(0, .4, turned0) : 0, goal, dt), round = air ? smooth(abs(ride.spin), 1.5, 5) : 0;

    this.#lay(pose, fold + .30 * over_ - .22 * pull + .34 * throwIn, twist, bend, d.chest - .10 * over_ * back);

    // The bicycle in the body's space ----------------------------------------------------------------
    const { frame, bars } = this; _r.setFromAxisAngle(Y, d.swing).multiply(_s.setFromAxisAngle(X, d.pitch + .10 * over_ * (back > 0 ? 1 : .3))).multiply(_s.setFromAxisAngle(Z, d.tilt)); bars.turn.copy(_r); bars.at.copy(LEANS).applyQuaternion(_r).negate().add(LEANS).add(_a.set(d.slide, d.lift, d.ahead));
    if (abs(sway) > 1e-4) { _s.setFromAxisAngle(Z, sway); bars.turn.premultiply(_s); bars.at.applyQuaternion(_s); }
    frame.turn.copy(bars.turn).multiply(_s.setFromAxisAngle(AXLE, -see.whip)); frame.at.copy(HEADSET).applyQuaternion(_s).negate().add(HEADSET).applyQuaternion(bars.turn).add(bars.at);
    const steer = this.steer = see.bars + see.spun + d.turn + .16 * floats * play[2]; this.fork = steer - see.whip;
    const onBars = (v) => v.sub(HEADSET).applyQuaternion(_s.setFromAxisAngle(AXLE, -steer)).add(HEADSET).applyQuaternion(bars.turn).add(bars.at), onFrame = (v) => v.applyQuaternion(frame.turn).add(frame.at);

    // Hands: on the grips, the wrist behind them as the forearm comes
    const wide = this.wide.to(.55 + .35 * fast + .5 * soon, dt); this.eases = wide;
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, at = this.reach[i].set(s * GRIP[0], GRIP[1], GRIP[2]); onBars(at); _d.set(s * GRIP_WAY[0], GRIP_WAY[1], GRIP_WAY[2]).applyQuaternion(_s).applyQuaternion(bars.turn).multiplyScalar(s);      // the hand's own right
      const hold = d.hands[i].on ? this.lets[i] : 1, falls = i === (about > 0 ? 1 : 0) ? fell : 0; this.hold[i] = hold * (1 - falls); this.grips ||= [new V(), new V()]; this.grips[i].copy(_d);
    }
    // Feet: on the pedals, unless one is put down
    const pitch = this.heel.to(.10 + .16 * smooth(-steep, .1, .7) + .14 * ride.brake + .12 * soon - .10 * air * (1 - soon) - .10 * smooth(steep, .1, .8), dt); this.down = [0, 0];
    for (let i = 0; i < 2; i++) { const inner = i === (this.side > 0 ? 1 : 0); this.down[i] = inner ? max(dab, fell) : 0; if (!i) this.down[0] = max(this.down[0], stand); this.step[i] = (d.feet[i].on ? this.leaves[i] : 1) * (1 - this.down[i]); }

    // Where the hips are: so that the weight is where the springs have it; or in the saddle; or where a trick wants them --------
    const P = pose.pelvis.copy(this.pelvis), want = _e.set(see.side / SHARE, RIDER[1] - legs, RIDER[2] + see.shift - .85 * over(legs - .15, .06)).clone();
    want.x += .030 * step_; want.y += .012 * sways * cos(2 * see.crank) - .13 * squat + .09 * leap - sinks; want.z += .10 * squat + .11 * leap - .04 * jars; want.y += floats * (.12 + .03 * play[1]) + .055 * lands; want.z += floats * .04 * play[2];
    want.y += .12 * throwIn - .03 * over_; want.z += .13 * pull - .16 * over_ * (back > 0 ? 1 : .6) - .10 * throwIn; const seat = _c.copy(SEAT).add(_a.set(0, this.post + .100, .030 + .527 * this.post)).applyQuaternion(frame.turn).add(frame.at).clone();
    rearHub(see.rear, this.hub ||= new V()); this.lies = max(fell, d.k > .5 && (this.act?.kind === 'tailwhip' || this.tails.some((a) => a.kind === 'tailwhip')) ? 1 : 0); const about_ = { d, pitch, floor, ride, stand, dab, fell, seat, round, over_ };
    for (let k = 0; k < 13; k++) {
      this.#limbs(pose, about_); this.rig.lay(pose, _none, 0); if (k === 12) break;
      if (k < 4) { this.#weight(_a); P.addScaledVector(_b.copy(want).sub(_a), 1.08); if (k === 3) { P.lerp(seat, sit); P.x -= .045 * stand; P.y -= .035 * stand; P.lerp(d.at, d.k); P.lerp(_b.set(about * .235, .98, .40), fell); } }
      else { if (k === 4) this.free_.copy(P); this.#hang(P, sit, d); }
    }
    // how far they give way comes and goes with some weight, or they would leap from one side of the saddle to the other
    { const { give, gives } = this, to = _e.subVectors(P, this.free_), w = 34; if (this.fresh) { give.copy(to); gives.set(0, 0, 0); this.fresh = false; } else for (let rest = dt; rest > 1e-6; rest -= .006) { const h = min(rest, .006); gives.addScaledVector(to, w * w * h).addScaledVector(give, -w * w * h).multiplyScalar(1 / (1 + 2 * w * h)); give.addScaledVector(gives, h); } P.copy(this.free_).add(give); }
    for (let k = 0; k < 3; k++) { this.#limbs(pose, about_); this.rig.lay(pose, _none, 0); this.#hang(P, 1, d); }     // (seated, for this: only the wheel and the length of the limbs have the last word)
    this.pelvis.copy(P); if (d.k > .999) this.pelvis.lerp(want, .2); this.#head(dt, ride, pose, d, { air, soon, over_, back, round, stand, fell, lean, twist });
    this.#limbs(pose, about_); this.rig.lay(pose, _none, 0);

    // In the air the weight of both goes its way, and they turn about that ---------------------------
    this.#weight(this.com).multiplyScalar(SHARE).add(_a.set(...BIKE).applyQuaternion(frame.turn).add(frame.at).multiplyScalar(1 - SHARE));
    _b.set(see.side, MASS[1] - SHARE * see.legs, MASS[2] + SHARE * see.shift).sub(this.com).multiplyScalar(clamp(this.hangs.x, 0, 1));
    this.turn.copy(see.turn); this.at.copy(see.at).add(_b.applyQuaternion(see.turn)); this.drop.copy(_b); this.calms = 0;
    if (off) { tumbled(pose, this, ride, floor); this.rig.lay(pose, _none, 0); this.pelvis.copy(P); this.fresh = true; }      // (their eyes are in the head that tumbles)
    return pose;
  }

  /**
   * Where they look from, into `head`: the eyes, and over the bars a little farther back in the helmet, or neither the
   * hands nor the bicycle would be seen; thrown off, out ahead of their own knees and not in the ground.
   */
  eyes(head, rig = this.rig) {
    const { at, turn, calms, floor } = this, { quaternion: q, position: p } = head; q.copy(turn).multiply(rig.turn.head); p.copy(EYES).addScaledVector(BACK, clamp(this.seated.x, 0, 1) * (1 - calms)).applyQuaternion(rig.turn.head).add(rig.at.neck).applyQuaternion(turn).add(at); if (!(calms > 0)) return head;
    q.slerp(this.sees, calms); p.addScaledVector(_a.set(0, 0, -1).applyQuaternion(this.sees), .52 * calms); p.y = max(p.y, lerp(p.y, floor(p.x, p.z) + .40, calms)); return head;
  }

  /** What a turn over does with the body; and if the ground cuts it short, that is let go within a moment and not at once. */
  #lets(key, x, goal, dt) { return this[key] = goal ? x : damp(this[key] || 0, x, 13, dt); }

  /**
   * Whatever trick is being done; and what is left of those before it. One that was all but done is brought to its end while
   * the next begins; one that the ground cut short goes no farther, and is let go of.
   */
  #tricks(dt, ride, d) {
    const now = ride.act, { tails } = this; if (this.act && this.act.of !== now) { tails.push(Object.assign(this.act, { w: 1, cut: this.act.u < .6 })); this.act = null; }
    if (now) { this.act ||= { of: now, kind: now.kind, side: now.side, u: 0 }; this.act.u = now.u; this.act.pace = now.pace; }
    for (const a of tails) if (a.cut) a.w -= dt / .26; else a.u += dt * clamp(a.pace || 0, 1, 2.4); this.tails = tails.filter((a) => a.w > 0 && a.u < 1);
    for (const a of [...this.tails, ...(this.act ? [this.act] : [])]) {
      const { kind, u, side } = a, e = this.also.clear(), { hands, feet } = ACTS[kind], flip = /barspin|tailwhip/.test(kind) && side < 0; DOES[kind](e, u, side);
      for (let i = 0; i < 2; i++) { e.hands[i].hold = letGo(hands?.[flip ? 1 - i : i], u); e.feet[i].hold = letGo(feet?.[flip ? 1 - i : i], u); } d.add(e, a.w === undefined ? 1 : ease(0, 1, a.w));
    }
    this.lets = d.hands.map((h) => h.hold); this.leaves = d.feet.map((f) => f.hold);
  }

  /** The back: most of it bends at the hips, and the ribs stay open so that the eyes can look ahead. */
  #lay(pose, fold, yaw, roll, chest) {
    turned(pose.pelvisQ, fold * 1.02 - .04, yaw * .30, roll * .42); turned(pose.waistQ, .10 + .10 * fold, yaw * .32, roll * .30); turned(pose.chestQ, -.16 - .30 * fold + chest, yaw * .38, roll * .28);
  }

  /** Each hand and foot between where it holds on and where it is without. */
  #limbs(pose, k) {
    const { d, pitch, ride, floor, stand, dab, fell } = k, { rig, frame, bars } = this, P = pose.pelvis;
    const cq = rig.turn.chest.copy(pose.pelvisQ).multiply(pose.waistQ).multiply(pose.chestQ); _q.copy(cq).invert(); const inv = this.inv ||= new Q(); inv.copy(_q);
    const chest = this.ribs ||= new V(); chest.subVectors(REST.waist, REST.pelvis).applyQuaternion(pose.pelvisQ).add(P); chest.add(_a.subVectors(REST.chest, REST.waist).applyQuaternion(_r.copy(pose.pelvisQ).multiply(pose.waistQ)));
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, right = this.grips[i], hold = this.hold[i], h = d.hands[i], shoulder = _b.subVectors(REST.shoulder, REST.chest); shoulder.x *= s; shoulder.applyQuaternion(cq).add(chest); shoulder0[i].copy(shoulder);
      // how far down over the bar the fingers go: on with the line of the forearm, or nearly
      const up = _c.copy(Y).applyQuaternion(bars.turn).addScaledVector(right, -_c.dot(right)).normalize(), fore = _d.crossVectors(up, right).normalize(), to = _a.subVectors(this.reach[i], shoulder); const down = atan2(-to.dot(up), max(.05, to.dot(fore))), slant = .12 + .62 * smooth(down, -.3, 1.6) * 1.05;
      _e.copy(fore).multiplyScalar(cos(slant)).addScaledVector(up, -sin(slant)); const q = handTurn(this.hand[i], _e, _a.copy(up).multiplyScalar(cos(slant)).addScaledVector(fore, sin(slant)));
      const wrist = this.wrist[i].copy(PALM).applyQuaternion(q).negate().add(this.reach[i]); let curl = .72;
      if (hold < 1) {
        const free = _b, turn = _r; if (h.on === 2) {        // to the back of the saddle, from over it
          free.set(.050, SADDLE[1] + .004, SADDLE[2] + .045).applyQuaternion(frame.turn).add(frame.at); handTurn(turn, _a.set(-.62, -.74, -.25), _e.set(.75, -.62, .1)); free.sub(_a.copy(PALM).applyQuaternion(turn)); curl = lerp(curl, .62, 1 - hold);
        } else if (h.on) { free.copy(h.free).applyQuaternion(cq).add(chest); handTurn(turn, _a.copy(h.way), _e.copy(h.back)); curl = lerp(h.curl, curl, smooth(hold, .55, 1)); } else { free.copy(wrist); turn.copy(q); }
        if (fell > .001) { const m = i === (this.side > 0 ? 1 : 0) ? 1 : 0; if (m) { free.set(s * .50, 1.12, .60); handTurn(turn, _a.set(s * .35, .45, .75), _e.set(-s, .1, .1)); curl = lerp(.72, .10, smooth(fell, .2, .8)); } }
        wrist.lerp(free, 1 - hold); q.slerp(turn, 1 - hold);
        // (an arm comes to its end softly)
        _a.subVectors(wrist, shoulder0[i]); const far = _a.length(), ends = .565, soft = .47; if (far > soft) wrist.addScaledVector(_a, ((soft + (ends - soft) * (1 - exp(-(far - soft) / (ends - soft)))) / far - 1) * smooth(1 - hold, 0, .5));
      }
      this.grip[i] = hold; pose.curl[i] = curl; pose.wrist[i].copy(wrist).sub(chest).applyQuaternion(inv).sub(_a.set(s * REST.shoulder.x - 0, REST.shoulder.y - REST.chest.y, REST.shoulder.z - REST.chest.z)); pose.palm[i].copy(inv).multiply(q);
      // the elbows go out and a little up, as an arm has them that is held out ahead; and wherever it swings from there they go with it
      _a.subVectors(wrist, shoulder0[i]).applyQuaternion(inv).normalize(); pose.elbow[i].set(s, -.12 + .26 * this.eases - 1.8 * max(0, -s * clamp(this.roll.x, -.5, .5)), .15).applyQuaternion(_r.setFromUnitVectors(_e.set(s * .15, 0, -1).normalize(), _a));
    }
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, hold = this.step[i], f = d.feet[i], flat = this.pedals[i], ankling = -.20 * ride.pedals * sin(ride.see.crank + i * PI) * 1; flat.copy(frame.turn).multiply(_s.setFromAxisAngle(X, (pitch + ankling) * 1));
      const q = this.foot[i].copy(flat).multiply(_s.setFromAxisAngle(Y, -s * .10)), ankle = this.ankle[i]; pedalAt(i, ride.see.crank, ankle).applyQuaternion(frame.turn).add(frame.at).sub(_a.copy(SOLE).applyQuaternion(q));
      if (hold < 1) {
        const free = _b.copy(ankle), turn = _r.copy(q), put = this.down[i];
        // (a foot that was still down as the trick began goes over to it by as much as the trick has let it go)
        const own = f.on ? put > .001 ? (1 - this.leaves[i]) / (1 - this.leaves[i] + put) : 1 : 0; if (own > 0) { free.lerp(f.free, own); handTurn(_s, f.way, _a.set(0, 1, f.way.z > 0 ? .8 : -.5)); turn.slerp(_s, own); }
        if (put > .001) this.#ground(i, free, turn, 1 - own, k, floor, ride, stand, dab, fell);
        const lift = sin(PI * hold) * .035; ankle.lerp(free, 1 - hold); ankle.y += lift * (1 - own); q.slerp(turn, 1 - hold);
        _a.subVectors(REST.hip, REST.pelvis); _a.x *= s; _a.applyQuaternion(pose.pelvisQ).add(P).sub(ankle).negate(); const far = _a.length(), ends = .845, soft = .74; if (far > soft) ankle.addScaledVector(_a, ((soft + (ends - soft) * (1 - exp(-(far - soft) / (ends - soft)))) / far - 1) * smooth(1 - hold, 0, .5));
      }
      pose.ankle[i].copy(ankle); pose.foot[i].copy(q); pose.toe[i] = 0;
      // a knee looks ahead when the leg is under the body, and goes round with the leg from there: down, when that is stretched out behind
      _a.subVectors(REST.hip, REST.pelvis); _a.x *= s; _a.applyQuaternion(pose.pelvisQ).add(P); _b.subVectors(ankle, _a).normalize(); pose.knee[i].set(s * lerp(.34 + .16 * smooth(this.fold.x, .8, 1.2), -.10, d.pinch) + s * (d.open[i] + .36 * this.knees * (1 - d.k)), 0, -1).applyQuaternion(_r.setFromUnitVectors(_c.set(0, -1, 0), _b));
    }
  }

  /** A foot on the ground beside it: stood on; or skimming it, held out ahead of a slide; or lain upon. */
  #ground(i, free, turn, w, k, floor, ride, stand, dab, fell) {
    const s = i ? 1 : -1, { see } = ride, slides = max(dab, fell * .999), out = _c.set(s * lerp(.30, .40, slides), .13, lerp(.03, -.42, slides)); if (fell > .01) out.lerp(_a.set(s * .33, .36, -.50), fell);
    out.applyQuaternion(see.turn).add(see.at); const y = floor(out.x, out.z); if (fell < .5) out.y = y + REST.ankle.y + lerp(.012, .05, dab) - .01; else out.y = max(out.y, y + .11);
    if (i === 0 && stand > .01 && slides < .1) {                  // it stays where it was put, till that is too far off
      const { plant } = this; if (!plant.set) { plant.set = true; plant.at.copy(out); plant.t = 1; } if (plant.t >= 1 && hypot(plant.at.x - out.x, plant.at.z - out.z) > .26) { plant.from.copy(plant.at); plant.t = 0; }
      if (plant.t < 1) { plant.t = min(1, plant.t + .0165 / .32 / 10); const t = ease(0, 1, plant.t); plant.at.lerpVectors(plant.from, out, t); plant.at.y += .05 * sin(PI * t); } out.copy(plant.at);
    } else if (i === 0) this.plant.set = false;
    _s.copy(see.turn).invert(); out.sub(see.at).applyQuaternion(_s); out.y = max(out.y, -.04); free.lerp(out, w);
    // flat on the ground, or the heel ahead and the toes up
    _a.set(0, 1, 0).applyQuaternion(_s); _d.set(s * .22, 0, -1).addScaledVector(_a, -_d.dot(_a) + .30 * slides); handTurn(this.flat ||= new Q(), _d, _a.addScaledVector(_d, -.2 * slides)); turn.slerp(this.flat, w);
  }

  /** Where the weight of the body is, as the bones now lie. */
  #weight(out) {
    const { at, turn } = this.rig, M = PARTS; out.copy(at.pelvis).lerp(at.chest, .35).multiplyScalar(M.low).addScaledVector(_d.set(0, .105, .055).applyQuaternion(turn.chest).add(at.chest), M.high).addScaledVector(at.head, M.head);
    for (let i = 0; i < 2; i++) out.addScaledVector(at.shoulder[i], M.upper / 2).addScaledVector(at.elbow[i], (M.upper + M.fore) / 2).addScaledVector(at.wrist[i], M.fore / 2).addScaledVector(at.hip[i], M.thigh / 2).addScaledVector(at.knee[i], M.thigh / 2 + M.shin * .4).addScaledVector(at.ankle[i], M.shin * .6);
    return out.divideScalar(ALL);
  }

  /** No arm or leg is longer than it is, and nobody sits in the frame: the hips give way. */
  #hang(P, sit, d) {
    const { at } = this.rig, move = _e.set(0, 0, 0);
    for (let i = 0; i < 2; i++) {
      _a.subVectors(this.wrist[i], at.shoulder[i]); let long = _a.length(), much = over(long - ARM, .03) - over(.23 - long, .09) * .7; move.addScaledVector(_a.divideScalar(max(long, .01)), much * smooth(this.grip[i], 0, 1) * .56);
      _a.subVectors(this.ankle[i], at.hip[i]); long = _a.length(); much = over(long - LEG, .03) - over(.40 - long, .08); move.addScaledVector(_a.divideScalar(max(long, .01)), much * smooth(max(this.step[i], this.down[i] * .8), 0, 1) * .56);
    }
    // the saddle and the frame under it
    if (sit < .99) { const s = _c.copy(SEAT).setY(SEAT.y + this.post - .02).applyQuaternion(this.frame.turn).add(this.frame.at); _a.subVectors(P, s); _a.x *= .55; _a.z *= .78; const far = _a.length(), much = over(.165 - far, .03) * (1 - sit); if (much) { _a.divideScalar(max(far, .01)); _a.y = abs(_a.y) + .25; _a.z += .25; move.addScaledVector(_a.normalize(), much * .9); } }
    // and a thigh beside the saddle keeps beside it, however the frame is laid over
    if (sit < .99) for (let i = 0; i < 2; i++) {
      const s = _c.set(0, .895 + this.post, .16).applyQuaternion(this.frame.turn).add(this.frame.at), hip = at.hip[i], leg = _b.subVectors(at.knee[i], hip), t = clamp(_a.subVectors(s, hip).dot(leg) / max(leg.lengthSq(), .01), 0, 1); _a.copy(hip).addScaledVector(leg, t).sub(s); const far = _a.length(), much = over(lerp(.096, .112, d.k) - far, .03) * (1 - sit);
      if (much) { _a.divideScalar(max(far, .01)).y += .4; move.addScaledVector(_a.normalize(), much * .8); }
    }
    // nor on the back wheel, with it up in its arch
    if (this.hub) { _a.subVectors(P, _b.copy(this.hub).applyQuaternion(this.frame.turn).add(this.frame.at)); _a.x = 0; const far = _a.length(), much = over(WHEEL + .150 - far, .04) * (1 - this.lies); if (much) { _a.divideScalar(max(far, .01)); _a.y += .5; move.addScaledVector(_a.normalize(), much * .85); } }
    P.add(move);
  }

  /** The eyes on where it goes: into a bend before the shoulders, back over in a flip, and on the ground before the wheels are. */
  #head(dt, ride, pose, d, { air, soon, over_, back, round, stand, fell, lean, twist }) {
    const { chest } = this.rig.turn, look = _d.copy(this.go); void twist; if (ride.speed < 1.5) look.lerp(_a.set(0, 0, -1), 1 - smooth(ride.speed, .2, 1.5)); look.addScaledVector(this.up, -.10 * (1 - air)).normalize();
    if (air && ride.lands) { _a.copy(ride.lands).sub(ride.see.at).applyQuaternion(_s.copy(ride.see.turn).invert()); if (_a.lengthSq() > 1) look.lerp(_a.normalize(), .25 + .55 * smooth(ride.left, 1.3, .4)); }
    _s.copy(chest).invert(); look.applyQuaternion(_s); let yaw = atan2(-look.x, -look.z), nod = asin(clamp(look.y / max(look.length(), .01), -1, 1));
    yaw += -.55 * lean - .35 * ride.steer * (1 - air) * smooth(ride.speed, 1, 5) + stand * (.30 * sin(this.time * .33) + .16 * sin(this.time * .87)) * (1 - ride.go);
    if (air) { const s = sign(ride.spin); yaw = lerp(yaw, -s * 1.0, round * (1 - .85 * soon)); const far = abs(ride.tipped), all = abs(ride.goals[0] ?? 0), flips = ride.goals[0] ? ease(0, .5, far) * (1 - ease(all - 1.3, all - .3, far)) : 0; nod = lerp(nod, back > 0 ? .42 : -.52, flips); yaw *= 1 - .8 * flips; } void over_;
    yaw = clamp(yaw, -1.12, 1.12); nod = clamp(nod, -.55, .42); yaw = this.look.to(lerp(yaw, d.look, d.stare * .6), dt); nod = this.nod.to(lerp(lerp(nod, d.nod, d.stare), .1, fell), dt);
    pose.headQ.copy(chest).multiply(turned(_r, -nod, yaw, -.35 * lean * (1 - air)));
  }
}
export { ARM, LEG };
