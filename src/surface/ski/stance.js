// The body of someone on a pair of skis, and the two skis and the poles with it: from how they
// run (ride.js) to a pose for the explorer's bones (../explorer/rig.js).
//
// The body's space here is that of the pair: the ground between the boots at its origin, -z the
// way the skis point, y off the snow. Each ski has a place and a turn of its own in it, and the
// boots go with those.
import * as THREE from 'three';
import { REST } from '../explorer/rig.js';
import { POSES, blend } from '../explorer/glove.js';
import { chestTurn, handTurn, hangArm, spine, turned } from '../explorer/posture.js';
import { Follow } from '../board/ride.js';
import { handTo } from '../board/stance.js';
import { Going, Supple, within } from '../board/supple.js';
import { DAFFY, EAGLE, MUTE, PAIR, SAFETY, SKI } from './ride.js';

const V = THREE.Vector3, Q = THREE.Quaternion;
const { clamp, lerp, smoothstep, smootherstep, damp } = THREE.MathUtils;
const { abs, asin, atan2, cos, exp, hypot, max, min, sign, sin, sqrt, tanh, PI } = Math;
const X = new V(1, 0, 0), Y = new V(0, 1, 0), Z = new V(0, 0, 1);

export const SOLE = .036, HEEL = .035;              // how high over the base a boot stands, and how far behind the middle of the ski its ankle is
const LIES = .012, ALONG = [-.74, -.34, 0, .36, .76];  // how high over the snow, as it is known, its base lies; and where under it that is asked
export const APART = .125, LAID = .24;              // half of what lies between the two: as they are ridden, and as they lie ready
/** A pole: from its point to the middle of the grip, and where that lies in a shut hand; where it is clipped along the outside of a ski. */
export const POLE = { long: 1.0, hold: new V(0, -.030, -.092), clip: { out: .082, high: .034, grip: -.30 } };
const LEANS = .13;                                  // no farther than this over the tips or the tails
const SLANT = .215;                                 // the shaft lies so much aslant in the hand

// What is shown in the air (ride.js): the hips, how high and where; how far the back is folded, turned and let down to a side; of each
// ski how far out, ahead, and up it is, its tip turned out, up, and it rolled over; the arms; and which hand holds which ski where.
const SHOWN = [];
SHOWN[EAGLE] = { hip: .80, set: new V(0, 0, .02), fold: .22, open: 0, dip: 0, skis: [[.56, .02, .12, .26, .10, .10], [.56, .02, .12, .26, .10, .10]], arms: [[.35, 1.42, .30], [.35, 1.42, .30]] };
SHOWN[DAFFY] = { hip: .90, set: new V(0, 0, .03), fold: .20, open: .22, dip: 0, skis: [[.11, .50, .20, .03, .80, 0], [.11, -.52, .24, .03, -.72, 0]], arms: [[-.75, .62, .35], [1.25, .50, .30]] };
SHOWN[SAFETY] = { hip: .52, set: new V(-.10, 0, .10), fold: .72, open: -.20, dip: .42, skis: [[.10, .0, .03, 0, .06, 0], [.14, .0, .05, .04, .06, -.20]], arms: [[1.05, 1.25, .35], null], hand: 1, ski: 1, at: new V(.056, .020, .17), out: new V(1, 0, 0) };
SHOWN[MUTE] = { hip: .50, set: new V(.02, 0, .17), fold: .98, open: -.42, dip: .18, skis: [[.05, .05, .0, -.36, .14, 0], [.05, -.02, .11, -.36, .18, 0]], arms: [null, [.20, 1.35, .40]], hand: 0, ski: 1, at: new V(-.054, .020, -.33), out: new V(-1, 0, 0) };
const ARM = REST.upper + REST.fore - .022;

const _a = new V(), _b = new V(), _c = new V(), _d = new V(), _e = new V(), _h = new V(), _q = new Q(), _r = new Q(), _s = new Q(), _inv = new Q(), _all = new Q(), _chest = new Q(), _level = new Q(), _m = new THREE.Matrix4(), ONE = new Q();
const _up = new V(), _grav = new V(), _go = new V(), _trunk = new V(), _neck = new V(), _push = new V(), _round = new Q(), _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const wrap = (a) => atan2(sin(a), cos(a));
const part = (speed) => lerp(.30, PAIR.lean, smoothstep(speed, 2, 15));

/** The wrist of a pose, and how its hand is turned, in the body's space. */
export function handAt(pose, i, at, turn) {
  chestTurn(pose, _chest); spine(pose, _neck).add(pose.pelvis);
  at.set(i ? REST.shoulder.x : -REST.shoulder.x, REST.shoulder.y - REST.head.y, REST.shoulder.z - REST.head.z).add(pose.wrist[i]).applyQuaternion(_chest).add(_neck);
  turn?.copy(_chest).multiply(pose.palm[i]); return at;
}
/** A pole in a hand at `wrist`, turned by `hand`: its point, and its axes (up it, and -z to where the fingers go round). */
export function poleIn(i, wrist, hand, at, turn) {
  const s = i ? 1 : -1; _a.set(-s * cos(SLANT), 0, -sin(SLANT)); _b.set(-s * sin(SLANT), 0, cos(SLANT));
  turn.setFromRotationMatrix(_m.makeBasis(_c.crossVectors(_a, _b), _a, _b)).premultiply(hand);
  return at.copy(POLE.hold).addScaledVector(_a, -POLE.long).applyQuaternion(hand).add(wrist);
}
/** How a hand is turned that has hold of a pole which goes from it along `way` (to its point), the back of it to `back`. */
function holding(out, i, way, back) {
  const s = i ? 1 : -1, up = _a.copy(way).negate().normalize(), b = _b.copy(back).addScaledVector(up, -back.dot(up)).normalize(), round = s > 0 ? _c.crossVectors(up, b) : _c.crossVectors(b, up);
  return handTurn(out, _d.copy(round).multiplyScalar(cos(SLANT)).addScaledVector(up, sin(SLANT)), b);
}

/** By how much an arm is too short for what a hand is to do at a place, and along which way (_go). */
function short(pose, i, at, { fingers, back }) {
  chestTurn(pose, _chest); spine(pose, _neck).add(pose.pelvis); _go.set(i ? REST.shoulder.x : -REST.shoulder.x, REST.shoulder.y - REST.head.y, REST.shoulder.z - REST.head.z).applyQuaternion(_chest).add(_neck);
  handTurn(_r, _a.copy(fingers), _c.copy(back)); _go.subVectors(_a.set(0, 0, .085).applyQuaternion(_r).add(at), _go); const far = _go.length(); _go.divideScalar(far || 1); return far - ARM;
}
/** A pole clipped along the outside of its ski: its point behind, the grip before the boot. */
export function clipped(ski, i, at, turn) {
  const s = i ? 1 : -1, { out, high, grip } = POLE.clip; turn.setFromRotationMatrix(_m.makeBasis(_a.set(1, 0, 0), _b.set(0, 0, -1), _c.set(0, 1, 0))).premultiply(ski.turn);
  return at.set(s * out, high, grip + POLE.long).applyQuaternion(ski.turn).add(ski.at);
}
/** A hand goes `much` of the way to the grip of a pole that is clipped there, and the hips with it as far as an arm is too short. */
export function reaches(pose, i, ski, much) {
  if (much < .002) return; const s = i ? 1 : -1; holding(_s, i, _h.set(0, 0, 1).applyQuaternion(ski.turn), _go.set(s * .55, .85, 0).applyQuaternion(ski.turn));
  const at = clipped(ski, i, _e, _q).add(_h.set(0, POLE.long, 0).applyQuaternion(_q)).sub(_h.copy(POLE.hold).setZ(POLE.hold.z + .085).applyQuaternion(_s)), hold = { fingers: new V(0, 0, -1).applyQuaternion(_s), back: new V(0, 1, 0).applyQuaternion(_s), curl: 1 };
  const miss = short(pose, i, at, hold); if (miss > 0) pose.pelvis.addScaledVector(_go, miss * smoothstep(much, .1, 1)); handTo(pose, i, at, much, hold);
}

export class Skier {
  constructor() {
    const f = (rate, damping = 1) => new Follow(rate, damping);
    this.hip = f(2.2, .82); this.fold = f(2.0, .95); this.ahead = f(3, 1); this.open = f(1.9, 1); this.seat = f(1.6, 1); this.look = f(2.4, 1); this.nod = f(2.2, 1);
    this.sinks = f(1.5, 1); this.light = f(2.2, .95); this.pump = f(1.6, .75); this.turns = f(2.1, 1); this.knees = f(2.0, 1); this.fore = f(1.8, 1);
    this.flies = f(2.4, 1); this.winds = f(2.6, 1); this.falls = f(1.7, 1); this.props = f(1.5, 1); this.holds = f(2.0, 1); this.tweak = f(1.2, 1); this.takes = [f(2.7, 1), f(2.7, 1)];
    this.tucks = f(1.3, 1); this.skates = f(1.6, 1); this.raise = [f(2.0, .9), f(1.9, .9)]; this.wide = [f(1.9, .9), f(1.8, .9)]; this.bent = [f(2.2, 1), f(2.1, 1)];
    this.sweep = [f(3.1, .95), f(3.0, .95)]; this.sunk = [f(3.2, 1), f(3.1, 1)];
    // of each ski: out, back, up, its tip out, its tip up, rolled
    this.go = [0, 1].map(() => [f(3.0), f(2.8), f(3.6), f(3.0), f(3.2), f(4.5)]); this.springs = Object.values(this).flat(2);
    this.supple = new Supple({ hips: 7.5, seat: 5.5, ribs: 4.6, head: 5, hands: 3.2 }); this.swing = [new Going(6, .7), new Going(5.7, .7)];
    this.skis = [0, 1].map(() => ({ at: new V(), turn: new Q(), roll: 0, yaw: 0, on: true, high: 0, tips: 0 })); this.poles = [0, 1].map(() => ({ at: new V(), turn: new Q() }));
    this.dangle = [new Going(.75, .22), new Going(.70, .22)]; this.shapes = [POSES.stick.slice(), POSES.stick.slice()];
    this.grip = [1, 1]; this.taken = [1, 1]; this.hung = [0, 0]; this.time = 0; this.lying = 0; this.reset();
  }

  /** lying: they lie ready, nobody on them, and the poles are clipped to them. */
  reset(lying = false) {
    this.lying = +lying; this.taken.fill(1 - this.lying); this.hung.fill(0);
    for (const s of this.springs) s.set(0);
    this.hip.set(.95); this.fold.set(.22); this.go.forEach((g) => g[0].set(this.lying ? LAID : APART)); this.apart = this.lying; if (!lying) this.skis.forEach((s) => { s.high = s.tips = 0; }); this.raise.forEach((r) => r.set(.5)); this.wide.forEach((r) => r.set(.3)); this.bent.forEach((r) => r.set(.9));
    this.still = 1; this.eased = this.shaken = this.adrift = this.deep = this.leant = 0; this.aloft = false; this.wayward = 1; this.supple.fresh = this.hanging = true; this.plants = [9, 9]; this.crossed = 0; this.shown = SHOWN[EAGLE]; this.shows = EAGLE; this.side = 1; this.dropped = 1; this.turn = this.went = null;
  }
  /** Told in another frame from now on. */
  carry(turn) { this.supple.carry(turn); for (const s of [...this.swing, ...this.dangle]) s.round(turn); this.turn?.premultiply(turn); this.went?.applyQuaternion(turn); }

  /** Give `pose` the body on the skis that `ride` moves, and the skis and poles their places; once a frame. */
  update(dt, ride, pose) {
    this.time += dt;
    const air = ride.grounded ? 0 : 1, on = 1 - air, { speed } = ride, G = ride.gravity, t = this.time, w = this.wayward = damp(this.wayward, ride.way, 5, dt);
    const left = ride.left < 9 ? ride.left : this.left ?? 0, lasts = ride.air + left, real = air && (ride.left < 9 || ride.air > .05) ? smoothstep(lasts, .20, .55) : 0; this.left = left; const along = air ? clamp(ride.air / max(lasts, .05), 0, 1) : 1;
    const fly = clamp(this.flies.to(real, dt), 0, 1), fell = clamp(this.falls.to(ride.down > .55 ? 1 : 0, dt), 0, 1), prop = clamp(this.props.to(ride.down > .7 ? 1 : 0, dt), 0, 1), wound = clamp(this.winds.to(ride.load, dt), 0, 1);
    this.still = damp(this.still, ride.grounded && speed < .7 && !ride.down && ride.skate < .1 ? 1 : 0, 2.2, dt); this.shaken = damp(this.shaken, max(ride.wobble, .5 * ride.help), 8, dt);
    if (real && !this.aloft) { this.hip.v += (.40 + .24 * min(5, max(0, ride.vel.dot(ride.normal)))) * real; this.aloft = true; } if (!air) this.aloft = false;
    if (ride.down > 1.6 && this.dropped) { this.side = -sign(ride.lean.x || ride.slip || 1); this.dropped = 0; } else if (!ride.down) this.dropped = 1;
    const { still } = this, skate = clamp(this.skates.to(on * ride.skate, dt), 0, 1), tuck = clamp(this.tucks.to(on * ride.tuck * smoothstep(speed, 4, 11) * (1 - skate), dt), 0, 1), wedge = ride.wedge * on, brake = ride.brake * on * (1 - still);

    // the world, as the body has it
    const body = _all.copy(ride.turn); _inv.copy(body).invert(); _up.copy(ride.up).applyQuaternion(_inv); _grav.copy(Y).applyQuaternion(_inv);
    if (on) this.#square(1 - clamp(this.falls.x, 0, 1));
    // A turn goes through them from the top down; `ahead` is what of it is asked for and not there yet (right is more than nothing)
    const cross = clamp(cos(ride.slip) * 1.2, -1, 1), leans = on * ride.lean.x * cross, wants = on * ride.wish * part(speed), side = abs(sin(ride.slip)) * sign(ride.slip || 1);
    const ahead = this.ahead.to(clamp(wants - leans, -1.3, 1.3) * (1 - still), dt), bends = this.turns.to(clamp(leans / PAIR.lean + .8 * brake * side, -1, 1), dt), knees = this.knees.to(bends, dt), much = abs(bends);
    const swing = on * clamp((abs(this.leant) - abs(leans)) / max(dt, 1e-3) / 2.8, 0, 1); this.leant = leans;
    const light = this.light.to(swing * smoothstep(speed, 3, 9), dt), sinks = this.sinks.to(on * max(ride.press, .6 * brake, .35 * wedge) * (1 - still), dt);
    this.#plants(dt, ride, ahead, tuck, still, on);

    // How high the hips are carried: the legs give to the snow, lengthen from one turn to the next and bend in it
    const shove = on * clamp(1 - ride.squeeze, -2.4, 1) * G; for (let rest = dt; rest > 1e-6; rest -= .008) { const h = min(rest, .008), f = this.pump; f.v += (-f.rate * f.rate * f.x - 2 * f.damping * f.rate * f.v + shove * 1.15) * h; f.x += f.v * h; }
    if (ride.hit > this.eased + .5) { const hit = min(ride.hit, 11); this.hip.v -= hit * .42; this.fold.v += hit * .22; this.deep = max(this.deep, smoothstep(hit, 1.5, 10)); _push.y -= hit * .34; }
    this.eased = ride.hit; this.deep *= exp(-dt * (this.deep > .5 ? 1.5 : 2.3)); const { deep } = this;
    if (ride.grab && ride.grab !== this.shows && this.holds.x < .35) { this.shows = ride.grab; this.shown = SHOWN[ride.grab]; }
    const { shown } = this, asked = ride.grab && ride.grab === this.shows ? 1 : 0, show = clamp(this.holds.to(asked, dt), 0, 1), tweak = this.tweak.to(ride.grab ? smoothstep(ride.kept, .12, .75) : 0, dt);
    const turning = air ? clamp(max(abs(ride.spin) / 6, abs(ride.flip) / 5), 0, 1) : 0, soon = air ? 1 - smoothstep(left, .06, .50) : 0, round = turning * (1 - soon), pack = min(1, ride.pack);
    const gather = sin(PI * clamp(along * 1.08, 0, 1)) ** 1.3 * smoothstep(lasts, .35, 1.1), rising = 1 - smoothstep(along, .05, .5);
    this.adrift = damp(this.adrift, fly * (1 - round) * (1 - soon) * smoothstep(ride.air, .25, .7), 5, dt); const { adrift } = this, phase = ride.stride, stroke = sin(2 * phase - .5);
    let high = lerp(.955, .905, smoothstep(speed, 2, 18)) + .02 * still - .27 * wound - .27 * tuck - .125 * sinks + .05 * light - .05 * brake - .22 * deep - skate * (.075 + .05 * stroke) - .085 * wedge + .008 * still * sin(t * 1.4);
    high = lerp(high, lerp(lerp(.97 - .24 * gather - .12 * round + .03 * pack + .016 * adrift * sin(t * 2.3), shown.hip + .03 * (1 - gather), show), .95, soon * (1 - show)), fly); high = lerp(high, .47, fell);
    this.hip.to(clamp(high, .46, 1.0), dt); const hip = this.hip.x = clamp(this.hip.x, .44, 1.02), stands = clamp(hip + .15 * tanh(this.pump.x / .15) * (1 - fell), .43, 1.02), low = smoothstep(.98 - stands, 0, .46);

    this.#places(dt, ride, { fly, soon, show, tweak, tuck, skate, wedge, brake, bends, much, still, on, air, fell, gather, round, phase, adrift, t, w });

    // The trunk: less over than the legs are, the upper half of them square to the hill below
    const fold = .24 + .40 * low * (1 - .2 * tuck) + .52 * tuck + .08 * brake - .10 * still + .10 * abs(ahead) + .16 * deep + .08 * sinks - .12 * rising * fly + .20 * gather * fly + .12 * skate + .10 * wedge;
    const f = this.fold.to(lerp(fold, shown.fold, show), dt);
    _trunk.copy(_up).lerp(_grav, (.60 + .16 * min(1, sinks)) * (1 - fly * .8) * (1 - fell)).normalize(); _trunk.x += .15 * ahead * (1 - fell);
    const shaken = this.shaken * (1 - fell), loose = .3 * on * (1 - still) * smoothstep(speed, 2, 10); _trunk.x += (adrift * .04 + loose * .012) * sin(t * 1.9) + loose * .009 * sin(t * 3.7 + 1); _trunk.z += (adrift * .03 + loose * .012) * sin(t * 1.5 + 2); if (shaken > .01) { _trunk.x += .15 * shaken * sin(t * 7.3); _trunk.z += .12 * shaken * sin(t * 5.9 + 1); }
    // (over the ski that glides)
    const sways = skate * -.23 * cos(phase - .35); _trunk.x += .35 * sways; _trunk.normalize();
    // which way is down the hill, from where the skis point: the shoulders stay open to it while the legs turn under them
    _a.set(_grav.x, 0, _grav.z).negate(); const steep = _a.length(), falls = steep > 1e-3 ? atan2(-_a.x, -_a.z) : 0, seeks = smoothstep(steep, .05, .24) * (1 - .8 * tuck) * (1 - fly) * (1 - fell) * (1 - .6 * still) * (1 - skate) * smoothstep(speed, .5, 4);
    _b.copy(ride.travel).applyQuaternion(_inv); const aside = clamp(atan2(-_b.x, -_b.z), -1.5, 1.5) * smoothstep(abs(sin(ride.slip)), .2, .8) * on * smoothstep(ride.speed, .8, 3.5) * (1 - fell);
    let open = clamp(falls * .62 * seeks * (w > 0 ? 1 : 0) * (1 - min(1, abs(aside))) + aside * .66, -.95, .95) - .22 * ahead - skate * .32 * cos(phase) + ride.wish * on * wound * .55;
    const led = air ? -clamp(ride.spin / 6, -1.1, 1.1) * .62 * (1 - .8 * soon) : 0; open = lerp(lerp(open, led, fly), shown.open * (1 + .4 * tweak) + led * .5, show);
    const o = this.open.to(open, dt), h = this.seat.to(o, dt) * .42;

    const fore = this.fore.to(clamp(ride.back, -.4, .6) * (1 - fly) * .10 + .05 * deep, dt);
    pose.pelvis.copy(_up).multiplyScalar(stands); pose.pelvis.z += .015 + .17 * low * (1 - .15 * tuck) + fore - .03 * skate; pose.pelvis.x += (sways - .03 * ahead) * (1 - fell);
    // (between the two, where one of them is ahead)
    pose.pelvis.addScaledVector(_a.copy(shown.set), show);
    _q.setFromUnitVectors(Y, _trunk); const bent = max(show * .6, .8 * smoothstep(f, .6, 1.15)), rest = o - h, tips = -.10 * bends * (1 - fly);
    pose.pelvisQ.copy(_q).multiply(turned(_r, f * lerp(.50, .70, bent), h, tips)); turned(pose.waistQ, f * lerp(.30, .16, bent), rest * .46, -tips * .6); turned(pose.chestQ, f * lerp(.20, .14, bent), rest * .54, -tips * .6);
    if (show > .001 && shown.dip) { const s = (shown.hand ? -1 : 1) * shown.dip * show; pose.pelvisQ.premultiply(_r.setFromAxisAngle(Z, s * .40)); pose.waistQ.premultiply(_r.setFromAxisAngle(Z, s * .20)); pose.chestQ.premultiply(_r.setFromAxisAngle(Z, s * .40)); }
    // down on one hip beside them
    if (fell > .001) { pose.pelvis.lerp(_a.set(.44 * this.side, .20, .24), fell); pose.pelvisQ.slerp(_r.setFromEuler(_euler.set(.20, .25 * this.side, -.42 * this.side)), fell * .85); }
    chestTurn(pose, _chest);
    this.#looks(dt, ride, pose, { air, on, fly, soon, low, still, w, tuck, speed });
    this.#arms(dt, ride, pose, { fly, tuck, low, still, soon, round, shaken, adrift, show, tweak, gather, along, deep, ahead, bends, skate, phase, wedge, brake, wound, pack, light, sinks, fell });
    this.#legs(pose, knees, low, wedge, show);

    // What they weigh is late to all of that, each part in its turn
    const round_ = this.#round(dt, ride, body); _push.y += shove * .30 * dt; this.supple.settle(dt, pose, body, round_, _push); _push.set(0, 0, 0); within(pose);
    this.#held(dt, ride, pose);
    if (prop > .001) handTo(pose, this.side > 0 ? 1 : 0, _a.set(.74 * this.side, .03, .42), prop, { fingers: _b.set(.5 * this.side, -.25, .85), back: _c.set(0, 1, .2), curl: .5 });
    this.#points(dt, ride, pose, { fly, tuck, skate, phase, show, body, round: round_, air, prop });
    return pose;
  }

  /**
   * Skis that are thrown across hold by their edges, and an edge pushes straight to its side: so that is the way one
   * leans on them, however they run over the snow. (Leant by the way they run, somebody in a skid sat down behind his own boots.)
   */
  #square(much) {
    const along = lerp(_up.z, LEANS * tanh(_up.z / LEANS), much), aside = lerp(abs(_up.x), sqrt(max(0, 1 - _up.y * _up.y - along * along)), .45); _up.x = lerp(_up.x, aside * tanh(_up.x / .10), much * smoothstep(abs(_up.z), .04, .16)); _up.z = along; _up.normalize();
  }

  /** A pole goes in at the beginning of a turn, on the inside of it. */
  #plants(dt, ride, ahead, tuck, still, on) {
    const s = abs(ahead) > .34 ? sign(ahead) : 0; for (let i = 0; i < 2; i++) this.plants[i] += dt;
    if (s && s !== this.crossed && on && tuck < .5 && still < .4 && ride.speed > 2.5 && ride.skate < .2 && !ride.down && ride.brake < .3) { const i = s > 0 ? 1 : 0; if (this.plants[i] > .5) this.plants[i] = 0; }
    if (s) this.crossed = s;
  }

  /** Where each ski is to be, and is: on the snow under its own boot, on its own edge; or wherever a leg holds it. */
  #places(dt, ride, k) {
    const { fly, soon, show, tweak, tuck, skate, wedge, brake, bends, still, on, air, fell, gather, round, phase, adrift, t, w } = k, { shown } = this, free = fly * (1 - .9 * soon), lies = this.apart = damp(this.apart, this.lying, this.lying ? 4 : 2.6, dt);
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, go = this.go[i], ski = this.skis[i], inner = clamp(bends * s, 0, 1) * (1 - fly), p = phase + (i ? 0 : PI), push = smoothstep(sin(p), -.05, .35), lift = max(0, -sin(p));
      // (burning they are held close together: so they run straight)
      let out = APART + .045 * abs(bends) + .020 * tuck - .038 * ride.burn * (1 - abs(bends)) + .010 * still, back = -.11 * inner, up = 0, yaw = 0, tip = 0, roll = ride.edge * on * (1 + .05 * inner);
      // in a wedge the tails go out, and each stands on its inside
      out = lerp(out, .262, wedge); yaw = lerp(yaw, -.238, wedge); roll = lerp(roll, -s * .26 + .35 * roll, wedge);
      if (skate > .002) {
        // one glides out from under them and pushes; the other is drawn in and set down again beside it
        const u = .5 - .5 * cos(clamp(sin(p) > 0 ? (p % (2 * PI)) / PI : 0, 0, 1) * PI), toe = atan2(1.15, max(ride.speed, 1.6)) * .85 + .07, home = sin(p) > 0 ? u : .5 + .5 * cos(((p % (2 * PI)) / PI - 1) * PI);
        out = lerp(out, .065 + .43 * home, skate); back = lerp(back, .30 * home - .09, skate); yaw = lerp(yaw, toe * (.55 + .45 * push), skate); up = .15 * lift * skate; tip = .05 * lift * skate; roll = lerp(roll, -s * .30 * push * home, skate);
      }
      // in the air the legs hang a little apart and never quite alike
      const a = fly * (1 - soon * .7); out = lerp(out, .115 + .02 * gather + .02 * adrift * sin(t * 1.7 + i * 1.3) - .02 * round, a); back += a * (s * .05 * (1 - round) * gather + .02 * adrift * sin(t * 1.4 + i * 2.2)); tip += a * (.10 * gather * (1 - round) + .03 * adrift * sin(t * 2 + i)); roll = lerp(roll, 0, a); yaw += a * .02;
      if (show > .002) { const [o, z, y, turn, pitch, over] = shown.skis[i], m = show * (1 - .0 * soon), more = .78 + .34 * tweak; out = lerp(out, o * more, m); back = lerp(back, -z * more, m); up = lerp(up, y, m); yaw = lerp(yaw, turn * more, m); tip = lerp(tip, pitch * more, m); roll = lerp(roll, over * s * -1, m); }
      out = lerp(out, .115, fell); yaw *= 1 - fell; roll = lerp(roll, -.55 * this.side, fell); out = lerp(out, LAID, lies * (1 - fly)); yaw *= 1 - lies; roll *= 1 - lies;
      const x = s * max(.02, go[0].to(out, dt)), z = go[1].to(back, dt), y = go[2].to(up, dt); ski.yaw = go[3].to(yaw, dt) * -s; const pitch = go[4].to(tip, dt); ski.roll = go[5].to(roll, dt);
      // what lies under it, from the snow they all stand on
      this.#under(dt, ride, ski, x, z, air); ski.on = !air && y < .035;
      const edge = abs(sin(ski.roll)); ski.at.set(x, max(0, y) + ski.high + SKI.wide * edge + (LIES - .022 * smoothstep(edge, .15, .7)) * (1 - free), z);
      ski.turn.setFromEuler(_euler.set(pitch + ski.tips, ski.yaw, -ski.roll));
    }
  }

  /**
   * How high the snow is where a ski is, over the plane they all stand in, and how it lies along it. It rests on the
   * highest of what is under it from end to end: with its middle alone to go by, half of it lay under the snow.
   */
  #under(dt, ride, ski, x, z, air) {
    let high = 0, tips = 0; if (!air) {
      const at = (dz) => { _a.set(x + sin(ski.yaw) * dz, 0, z + dz * cos(ski.yaw)).applyQuaternion(ride.turn).add(ride.pos); return (ride.height(_a.x, _a.z) - _a.y) * ride.normal.y; }, a = at(-.52), b = at(.52), lean = clamp((a - b) / 1.04, -.31, .31); let most = (a + b) / 2;
      for (const dz of ALONG) most = max(most, at(dz) + dz * lean); high = clamp(min(most, (a + b) / 2 + .07), -.24, .30); tips = atan2(lean, 1);
    }
    ski.high = damp(ski.high, high, air ? 6 : 26, dt); ski.tips = damp(ski.tips, tips, air ? 6 : 20, dt);
  }

  /** They lie there with nobody on them, side by side, or hang so from the hoist. */
  lies(dt, ride, slung) {
    for (let i = 0; i < 2; i++) {
      const x = (i ? 1 : -1) * LAID, ski = this.skis[i], pole = this.poles[i]; ski.yaw = ski.roll = 0; this.#under(dt, ride, ski, x, 0, slung);
      ski.at.set(x, ski.high + (slung ? 0 : LIES), 0); ski.turn.setFromAxisAngle(X, ski.tips); clipped(ski, i, pole.at, pole.turn);
    }
  }

  /**
   * Where the poles are, once the pose is what it will be: each in its hand, clipped to its ski, or hung by its strap
   * from a wrist whose hand has something else to hold. who: run.js; on the line of the hoist the skis go with the boots.
   */
  places(dt, ride, pose, who = null) {
    const slung = who?.stage === 'haul';
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, ski = this.skis[i], pole = this.poles[i], hung = this.hung[i] = slung ? smoothstep(who.holds?.[i] ?? 0, .04, .55) : 0, taken = this.taken[i];
      if (slung) { ski.turn.copy(pose.foot[i]); ski.at.copy(pose.ankle[i]).sub(_a.set(0, SOLE + REST.ankle.y, HEEL).applyQuaternion(ski.turn)); ski.high = ski.tips = ski.roll = ski.yaw = 0; }
      handAt(pose, i, _e, _q); poleIn(i, _e, _q, pole.at, pole.turn); this.grip[i] = max(taken, hung); blend(this.shapes[i], POSES.stick, POSES.line, hung);
      if (hung > .001) {
        // down from the wrist, a little late for whatever carries them, and out past the legs
        const down = _d.set(s * .24, -1, -.16).applyQuaternion(ride.turn).setY(-1).normalize(), swing = this.dangle[i];
        if (!this.hanged?.[i]) { (this.hanged ??= [])[i] = true; swing.set(_a.set(0, -1, 0).applyQuaternion(pole.turn).applyQuaternion(ride.turn)); } else for (let rest = dt; rest > 1e-6; rest -= .008) swing.to(down, min(rest, .008));
        _inv.copy(ride.turn).invert(); const up = _b.copy(swing.x).normalize().negate().applyQuaternion(_inv), ahead = _c.set(0, 0, 1).applyAxisAngle(Y, s * .6); ahead.addScaledVector(up, -ahead.dot(up)).normalize();
        _r.setFromRotationMatrix(_m.makeBasis(_go.crossVectors(up, ahead), up, ahead)); _a.copy(_e).addScaledVector(up, -POLE.long - .045);
        pole.at.lerp(_a, smootherstep(hung, 0, 1)); pole.turn.slerp(_r, smootherstep(hung, 0, 1));
      } else if (this.hanged) this.hanged[i] = false;
      if (taken < .999) { clipped(ski, i, _a, _r); pole.at.lerp(_a, 1 - taken); pole.turn.slerp(_r, 1 - taken); }
    }
  }

  #legs(pose, knees, low, wedge, show) {
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, ski = this.skis[i]; pose.ankle[i].set(0, SOLE + REST.ankle.y, HEEL).applyQuaternion(ski.turn).add(ski.at); pose.foot[i].copy(ski.turn); pose.toe[i] = 0;
      // both knees over the toes, driven into the turn together, and together in a wedge
      pose.knee[i].set(.46 * knees + s * (.05 + .10 * low - .03 * wedge + .10 * show), .10, -1).applyQuaternion(_q.setFromAxisAngle(Y, ski.yaw * .7));
    }
  }

  #looks(dt, ride, pose, { air, on, fly, soon, low, still, w, tuck, speed }) {
    _go.copy(ride.travel); const wish = ride.wish * on;
    if (on) _go.applyQuaternion(_q.setFromAxisAngle(_a.copy(ride.up).lerp(Y, .6).normalize(), -wish * .44 * smoothstep(speed, 1, 6)));
    if (still > .01) _go.lerp(_b.set(0, 0, -1).applyQuaternion(ride.turn).applyAxisAngle(Y, .5 * sin(this.time * .31) + .25 * sin(this.time * .83)), still * .8);
    _go.applyQuaternion(_inv).addScaledVector(_grav, -.09 - .22 * soon - .04 * low + .05 * tuck).normalize();
    _b.set(0, 0, -1).applyQuaternion(_chest); const facing = atan2(-_b.x, -_b.z); let yaw = wrap(atan2(-_go.x, -_go.z) - facing), dip = asin(clamp(_go.y, -1, 1));
    if (abs(yaw) > 1.7 && abs(this.look.x) > .05 && sign(yaw) !== sign(this.look.x)) yaw = sign(this.look.x) * abs(yaw); yaw *= 1 - .55 * smoothstep(abs(yaw), 1.5, 2.8);
    if (air) { const round = smoothstep(abs(ride.spin), 1.5, 4.5), over = smoothstep(abs(ride.flip), 1.2, 3.5) * (1 - .8 * soon); yaw = lerp(yaw, -sign(ride.spin) * .95, round * (1 - .75 * soon)); yaw = lerp(yaw, 0, over); dip = lerp(dip, ride.flip > 0 ? .45 : -.75, over); }
    const face = facing + this.look.to(clamp(yaw, -1.25, 1.25), dt), nod = this.nod.to(clamp(dip, -.85, .5), dt); _go.set(-sin(face) * cos(nod), sin(nod), -cos(face) * cos(nod));
    _a.copy(_grav).lerp(_up, .30 + .7 * fly).normalize(); _a.lerp(Y, .8 * (1 - smoothstep(_a.dot(Y), .35, .65))).normalize(); _c.copy(_go).negate(); _b.crossVectors(_a, _c).normalize(); _a.crossVectors(_c, _b); pose.headQ.setFromRotationMatrix(_m.makeBasis(_b, _a, _c));
  }

  #arms(dt, ride, pose, k) {
    const { fly, tuck, low, still, soon, round, shaken, adrift, show, tweak, gather, along, deep, ahead, bends, skate, phase, wedge, brake, wound, pack, light, sinks, fell } = k, { shown } = this, t = this.time, going = smoothstep(ride.speed, 1.5, 12); _level.copy(_chest);
    // both poles push along once to a pair of strides
    const pull = sin(phase - .2), draws = .5 - .5 * pull;
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, p = this.plants[i], plant = smoothstep(p, 0, .15) * (1 - smoothstep(p, .21, .52)), after = smoothstep(p, .18, .34) * (1 - smoothstep(p, .40, .85)), inner = bends * s, round1 = fly * clamp(ride.spin / 6, -1, 1) * (i ? -1 : 1);
      // held out before them and a little wide, about as high as the hips; the one on the outside of a turn lower and farther on
      let raise = .60 + .16 * low - .05 * still + .10 * inner + .34 * plant - .26 * after - .22 * deep + .10 * light + .07 * ahead * -s + .10 * brake + going * (.03 * sin(t * 1.7 + i * 2.1) + .016 * sin(t * 3.1 + i)) - .28 * wound;
      let out = .34 + .12 * going + .16 * sinks + .10 * wedge + .18 * brake + .22 * deep - .05 * plant + .26 * shaken + .05 * light;
      let bend = 1.02 - .10 * low - .42 * plant - .10 * after + .10 * deep + .12 * still;
      if (tuck > .002) { raise = lerp(raise, 1.30, tuck); out = lerp(out, .12, tuck); bend = lerp(bend, 1.72, tuck); }
      if (skate > .002) { raise = lerp(raise, 1.05 - 1.35 * draws, skate); out = lerp(out, .30, skate); bend = lerp(bend, lerp(.95, .32, draws), skate); }
      if (fly > .002) { raise = lerp(raise, .52 + .55 * (1 - along) ** 1.6 - .10 * gather + .26 * soon - .18 * round - .30 * round1 + .07 * adrift * sin(t * 1.9 + i * 2.6), fly); out = lerp(out, .62 + .36 * gather + .22 * soon - .46 * round + .10 * pack + .08 * adrift * sin(t * 2.1 + i * 1.9), fly); bend = lerp(bend, .78 - .16 * gather + .50 * round, fly); }
      const arm = shown.arms[i]; if (arm) { const more = .8 + .28 * tweak; raise = lerp(raise, arm[0] * more, show); out = lerp(out, arm[1] * more, show); bend = lerp(bend, arm[2], show); }
      raise += .30 * shaken * sin(t * 7.9 + i * 2.4); raise = lerp(raise, .75, fell); out = lerp(out, .55, fell); const has = this.taken[i]; raise = lerp(.10, raise, has); out = lerp(.24, out, has); bend = lerp(.42, bend, has);
      hangArm(pose, i, { raise: this.raise[i].to(clamp(raise, -1.1, 2.3), dt), out: this.wide[i].to(clamp(out, .05, 1.7), dt), bend: this.bent[i].to(clamp(bend, .15, 1.9), dt), inward: .08 + .50 * tuck + .10 * round * fly, roll: .45, curl: lerp(.34, 1, has) }, _level, _chest);
    }
  }

  /** A hand goes to the edge of a ski and closes round it; the hips give what the arm has not. */
  #held(dt, ride, pose) {
    for (let i = 0; i < 2; i++) {
      const { shown } = this, mine = shown.hand === i, much = clamp(this.takes[i].to(mine && ride.grab === this.shows ? 1 : 0, dt), 0, 1); if (much < .002 || !mine) continue; const ski = this.skis[shown.ski];
      const side = _e.copy(shown.out).applyQuaternion(ski.turn), under = _b.set(0, -1, 0).applyQuaternion(ski.turn).addScaledVector(side, -.10).normalize(), at = _d.copy(shown.at).applyQuaternion(ski.turn).add(ski.at).addScaledVector(side, .020).addScaledVector(under, -.010 + .05 * (1 - much)), hold = { fingers: under, back: side, curl: .8 };
      const miss = short(pose, i, at, hold); if (miss > 0) { pose.pelvis.addScaledVector(_go, miss * smoothstep(much, .1, 1)); } handTo(pose, i, at, much, hold);
    }
  }
  /** The poles, and the hands that have hold of them: they swing with a weight of their own, and their points keep out of the snow until they are wanted in it. */
  #points(dt, ride, pose, { fly, tuck, skate, phase, show, body, round, air, prop }) {
    const { shown } = this, draws = .5 - .5 * sin(phase - .2);
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, swing = this.swing[i], p = this.plants[i], plant = smoothstep(p, 0, .10) * (1 - smoothstep(p, .17, .36)), at = handAt(pose, i, _e), held = this.taken[i], high = max(.05, at.y - (this.skis[i].high || 0));
      // Trailed behind, as low as they go without touching. The point goes forward and back round the outside, never under the hand
      const keep = clamp((high - .012) / POLE.long, .03, .985), wind = lerp(1, .8, smoothstep(ride.speed, 9, 20));
      let round_ = .17, low = min(keep, .62); round_ = lerp(round_, .05, tuck); low = lerp(low, .07, tuck); round_ = lerp(round_, .46, fly * (1 - show)); low = lerp(low, .30, fly);
      if (skate > .01) { low = lerp(low, min(.97, high / POLE.long), skate); round_ = lerp(round_, .12, skate); }
      round_ = this.sweep[i].to(lerp(round_, PI * .86 * wind, plant), dt); low = this.sunk[i].to(lerp(low, min(keep + .02, .95), plant), dt); if (!air) low = min(low, keep);
      const flat = sqrt(max(.01, 1 - low * low)), bx = s * sin(round_), bz = cos(round_); _d.set(bx * flat, -low, bz * flat).applyQuaternion(body);
      if (this.hanging) swing.set(_d); else { swing.round(round); for (let rest = dt; rest > 1e-6; rest -= .008) swing.to(_d, min(rest, .008)); const long = swing.x.length(); swing.x.divideScalar(long || 1); swing.v.addScaledVector(swing.x, -swing.v.dot(swing.x)); }
      const way = _d.copy(swing.x).applyQuaternion(_inv.copy(body).invert());
      // what would go under is laid over, the way it is meant to lie
      if (!air && -way.y > keep) { const along = max(0, way.x * bx + way.z * bz), f = way.x * way.x + way.z * way.z, k = sqrt(max(0, along * along + 1 - keep * keep - f)) - along; way.set(way.x + bx * k, -keep, way.z + bz * k).normalize(); }
      // (a hand that has a ski keeps the pole along it)
      const mine = shown.hand === i ? clamp(this.takes[i].x, 0, 1) : 0, free = (1 - mine) * (1 - (prop > 0 && (this.side > 0) === !!i ? prop : 0)); if (free > .001) { chestTurn(pose, _chest); holding(_s, i, way, _go.set(s, .30, -.35)).premultiply(_q.copy(_chest).invert()); pose.palm[i].slerp(_s, free * held); }
    }
    this.hanging = false; this.places(dt, ride, pose);
  }

  /** How far all of them was turned since the last time: with the skis in the air, and on the snow round the turn they ride. */
  #round(dt, ride, body) {
    _b.copy(ride.nose).multiplyScalar(ride.way).lerp(ride.travel, ride.down ? 0 : smoothstep(ride.speed, .8, 2.5)).normalize(); this.turn ??= body.clone(); this.went ??= _b.clone(); let most = 13;
    if (ride.grounded) { most = 4; _a.crossVectors(this.went, _b); _round.setFromAxisAngle(ride.normal, atan2(_a.dot(ride.normal), this.went.dot(_b))); } else _round.copy(this.turn).invert().premultiply(body);
    this.turn.copy(body); this.went.copy(_b); if (_round.w < 0) _round.set(-_round.x, -_round.y, -_round.z, -_round.w); const far = 2 * Math.acos(min(1, _round.w)), may = most * dt; return far > may ? _round.slerp(ONE, 1 - may / far) : _round;
  }
}
