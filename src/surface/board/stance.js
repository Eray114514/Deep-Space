// The body of someone who rides a board: from how it runs (ride.js) to a pose
// for the explorer's bones (../explorer/rig.js).
//
// The body's space here is the board's own, seen by one who stands across it:
// the soles stay where the seats hold them, -z is over the toes, the nose of
// the board is to the left (-x).
import * as THREE from 'three';
import { REST } from '../explorer/rig.js';
import { chestTurn, handTurn, hangArm, spine, turned } from '../explorer/posture.js';
import { Follow } from './ride.js';
import { Supple, within } from './supple.js';

const V = THREE.Vector3, Q = THREE.Quaternion;
const { clamp, lerp, smoothstep, damp } = THREE.MathUtils;
const { abs, atan2, cos, exp, max, min, sin, sign, tanh, PI } = Math;
const Y = new V(0, 1, 0);
/** From the board's axes to the body's. */
export const ACROSS = new Q().setFromAxisAngle(Y, -PI / 2);
const BACK = ACROSS.clone().invert();

export const SEATS = [{ x: -.268, turn: 17 * PI / 180 }, { x: .262, turn: -7 * PI / 180 }];     // the front foot, the rear foot
const SOLE = .021, SET_BACK = .035;            // the ankles sit a little behind the middle of the board

// How the body goes to the board for each of ride.js's HOLDS: which hand, where the edge comes to lie in it, the side
// of the board it is on, the way the fingers go under. Then the hips: how high, and where from over the board; how far
// the back is folded and the shoulders opened to the nose, and how far the shoulder with that hand is let down; bone: how far they go to one end of it, and so stretch the other leg.
const HOLD = [null,
  { hand: 1, at: new V(.075, .008, -.126), out: new V(0, 0, -1), hip: .47, set: new V(.04, 0, .33), fold: .95, open: .45, dip: .25, bone: .11 },
  { hand: 0, at: new V(-.075, .008, -.126), out: new V(0, 0, -1), hip: .47, set: new V(-.04, 0, .31), fold: .95, open: -.35, dip: .25, bone: -.10 },
  { hand: 0, at: new V(-.085, .008, .127), out: new V(0, 0, 1), hip: .46, set: new V(-.09, 0, -.06), fold: .42, open: .55, dip: .62, bone: .10 },
  { hand: 0, at: new V(-.430, .008, -.138), out: new V(0, 0, -1), hip: .48, set: new V(.06, 0, .29), fold: .92, open: .05, dip: .42, bone: .09 },
];
const ARM = REST.upper + REST.fore - .022;     // an arm that holds on, all but straight

const _a = new V(), _b = new V(), _c = new V(), _q = new Q(), _r = new Q(), _level = new Q(), _chest = new Q(), _m = new THREE.Matrix4(), _inv = new Q();
const _up = new V(), _grav = new V(), _go = new V(), _trunk = new V(), _neck = new V();
const _was = new Q(), _all = new Q(), _push = new V();
const round = (a) => atan2(sin(a), cos(a));
const part = (ride) => lerp(.30, .80, smoothstep(ride.speed, 2, 15));       // how far over a turn that is asked for will take them

export class Rider {
  constructor() {
    this.hip = new Follow(2.1, .80); this.fold = new Follow(1.9, .9); this.sway = new Follow(1.7, .9); this.toes = new Follow(1.9, .95); this.ahead = new Follow(2.6, 1);
    this.open = new Follow(3.0, .95); this.hips = new Follow(1.7, .95); this.look = new Follow(2.2, 1); this.nod = new Follow(2.2, 1); this.lead = new Follow(1.9, .9);
    this.sinks = new Follow(1.05, 1); this.light = new Follow(1.9, .95); this.pump = new Follow(1.45, .72); this.goes = new Follow(1.25, .95); this.knees = new Follow(1.5, .9);
    this.flies = new Follow(2.4, 1); this.winds = new Follow(2.6, 1); this.falls = new Follow(1.7, 1); this.props = new Follow(1.5, 1); this.holds = new Follow(1.9, 1); this.tweak = new Follow(1.2, 1); this.takes = [new Follow(2.7, 1), new Follow(2.7, 1)];
    this.lift = [new Follow(2.1, .9), new Follow(1.8, .9)]; this.wide = [new Follow(1.9, .9), new Follow(1.7, .9)]; this.springs = Object.values(this).flat();
    this.supple = new Supple(); this.grip = [0, 0]; this.way = HOLD[1]; this.hand = [HOLD[2], HOLD[1]]; this.time = 0;
    this.reset();
  }

  reset() {
    for (const f of this.springs) f.set(0);
    this.hip.set(.90); this.fold.set(.12); this.open.set(.5); this.hips.set(.5); this.look.set(.9); this.nod.set(-.2);
    this.still = this.eased = this.shaken = this.adrift = this.deep = this.leant = 0; this.aloft = false; this.wayward = 1; this.supple.fresh = true;
  }
  /** Told in another frame from now on. */
  carry(turn) { this.supple.carry(turn); if (this.turn) this.turn.premultiply(turn); if (this.went) this.went.applyQuaternion(turn); }

  /** Give `pose` the body over the board that `ride` moves; call once a frame. */
  update(dt, ride, pose) {
    this.time += dt;
    const air = ride.grounded ? 0 : 1, { speed } = ride, G = ride.gravity, t = this.time;
    // A hop over a bump is ridden like the snow: only what lasts is a flight. How far along it is, from the lip to the snow
    const left = ride.left < 9 ? ride.left : this.left ?? 0, lasts = ride.air + left, real = air && (ride.left < 9 || ride.air > .05) ? smoothstep(lasts, .20, .55) : 0; this.left = left; const along = air ? clamp(ride.air / max(lasts, .05), 0, 1) : 1;
    const fly = clamp(this.flies.to(real, dt), 0, 1), fell = clamp(this.falls.to(ride.down > .55 ? 1 : 0, dt), 0, 1), prop = clamp(this.props.to(ride.down > .7 ? 1 : 0, dt), 0, 1), wound = clamp(this.winds.to(ride.load, dt), 0, 1);
    this.wayward = damp(this.wayward, ride.way, 5, dt);
    this.still = damp(this.still, ride.grounded && speed < .7 && !ride.down ? 1 : 0, 2.2, dt);
    this.shaken = damp(this.shaken, max(ride.wobble, .5 * ride.help), 8, dt);
    // the legs push off at full length before they are drawn up
    if (real && !this.aloft) { this.hip.v += (.45 + .26 * min(5, max(0, ride.vel.dot(ride.normal)))) * real; this.aloft = true; } if (!air) this.aloft = false;
    const { still } = this, tuck = ride.tuck * (1 - fly), brake = ride.brake * (1 - fly) * (1 - still), on = ride.grounded ? 1 : 0;

    // the world, as the body has it
    const body = _all.copy(ride.turn).multiply(ACROSS); _inv.copy(body).invert();
    _up.copy(ride.up).applyQuaternion(_inv); _grav.set(0, 1, 0).applyQuaternion(_inv);
    // A turn goes through them from the top down. `soon` of it is what is asked for and not there yet: to the toes, or to the heels (less than nothing)
    const cross = clamp(cos(ride.slip) * 1.2, -1, 1) * ride.way, leans = on * ride.lean.x * cross, wants = on * ride.wish * cross * part(ride), side = abs(sin(ride.slip)) * sign(ride.slip * ride.way || 1);
    const ahead = this.ahead.to(clamp(wants - leans, -1.1, 1.1) * (1 - still), dt), toes = this.toes.to(clamp(leans / .9 + brake * side * .9, -1, 1), dt), toe = max(0, toes), heel = max(0, -toes), knees = this.knees.to(toes, dt);
    // and the legs: longer as they come out of one, and lower the longer the next one presses them down
    const swing = on * clamp((abs(this.leant) - abs(leans)) / max(dt, 1e-3) / 2.6, 0, 1); this.leant = leans;
    const light = this.light.to(swing * smoothstep(speed, 3, 9), dt), sinks = this.sinks.to(on * max(ride.press, .6 * brake) * (1 - still), dt), over = this.goes.to(clamp(abs(ahead) * 1.1, 0, 1) - sinks * .8, dt);

    // How high the hips are carried. The snow shoves at them through the legs, which give, so that what is above goes on level
    const shove = on * clamp(1 - ride.squeeze, -2.4, 1) * G; for (let rest = dt; rest > 1e-6; rest -= .008) { const h = min(rest, .008), f = this.pump; f.v += (-f.rate * f.rate * f.x - 2 * f.damping * f.rate * f.v + shove * 1.15) * h; f.x += f.v * h; }
    if (ride.hit > this.eased + .5) { const hit = min(ride.hit, 11); this.hip.v -= hit * .40; this.fold.v += hit * .26; this.deep = max(this.deep, smoothstep(hit, 1.5, 10)); _push.y -= hit * .30; }
    this.eased = ride.hit; this.deep *= exp(-dt * (this.deep > .5 ? 1.5 : 2.3)); const { deep } = this;
    if (ride.grab && HOLD[ride.grab] !== this.way && this.holds.x < .35) this.way = HOLD[ride.grab];
    const { way } = this, asked = ride.grab && HOLD[ride.grab] === way ? 1 : 0, grab = clamp(this.holds.to(asked, dt), 0, 1); if (asked) this.hand[way.hand] = way;
    const turns = air ? clamp(max(abs(ride.spin) / 6, abs(ride.flip) / 5), 0, 1) : 0, soon = air ? 1 - smoothstep(left, .06, .50) : 0, round_ = turns * (1 - soon), pack = min(1, ride.pack);
    // In the air nobody hangs still: long off the lip, drawn up to the middle of it, and let down for the snow
    const gather = sin(PI * clamp(along * 1.08, 0, 1)) ** 1.3 * smoothstep(lasts, .35, 1.1), rising = 1 - smoothstep(along, .05, .5);
    this.adrift = damp(this.adrift, fly * (1 - round_) * (1 - soon) * smoothstep(ride.air, .25, .7), 5, dt); const { adrift } = this;
    const tweak = this.tweak.to(ride.grab ? smoothstep(ride.kept, .12, .75) : 0, dt);
    let high = lerp(.855, .785, smoothstep(speed, 2, 18)) + .095 * still - .235 * wound - .16 * tuck - .125 * sinks + .075 * light + .045 * toe - .02 * heel - .04 * brake - .19 * deep;
    high = lerp(high, lerp(lerp(.865 - .190 * gather - .09 * round_ + .03 * pack + .016 * adrift * sin(t * 2.3), way.hip + .035 * (1 - gather), grab), .875, soon * (1 - grab)), fly);
    high = lerp(high, .47, fell);
    const pump = .15 * tanh(this.pump.x / .15) * (1 - fell);
    this.hip.to(clamp(high, .46, .95), dt); const hip = this.hip.x = clamp(this.hip.x, .44, .97), stands = clamp(hip + pump, .43, .97), low = smoothstep(.90 - stands, 0, .42);

    // The trunk: over the hips, partly to the weight and partly to the plumb line, the more the longer it is pressed
    const fold = .16 + .32 * low + .36 * tuck + .22 * heel - .12 * toe + .16 * brake - .10 * still + .15 * ahead + .24 * deep + .10 * sinks - .10 * rising * fly + .16 * gather * fly;
    const f = this.fold.to(lerp(fold, way.fold, grab), dt);
    _trunk.copy(_up).lerp(_grav, (.34 + .20 * min(1, sinks)) * (1 - fly * .7) * (1 - fell)).normalize(); _trunk.z -= .17 * ahead * (1 - fell); _trunk.normalize();
    const shaken = this.shaken * (1 - fell), loose = .35 * on * (1 - still) * smoothstep(speed, 2, 10);
    _trunk.x += (adrift * .05 + loose * .016) * sin(t * 1.9) + loose * .010 * sin(t * 3.7 + 1); _trunk.z += (adrift * .04 + loose * .014) * sin(t * 1.5 + 2);
    if (shaken > .01) { _trunk.x += .17 * shaken * sin(t * 7.3); _trunk.z += .14 * shaken * sin(t * 5.9 + 1); } _trunk.normalize();
    this.sway.to(clamp(ride.back, -.4, .8) * ride.way, dt);

    // Shoulders open to the way it goes and round to what comes next, and the hips after them
    // (wound up the other way before a turn in the air, thrown through it, and unwound as it is let out)
    const w = this.wayward, wish = ride.wish * on;
    let open = lerp(.62, .78, tuck) * w + wish * lerp(-.40, .62, wound) * (1 - fly);
    const led = this.lead.to(air ? -clamp(ride.spin / 6, -1.1, 1.1) * .66 * (1 - .8 * soon) : 0, dt);
    open = lerp(open, (.34 * (1 - .7 * round_) + .24 * (1 - along) + .26 * adrift * sin(PI * along)) * w, fly) + led;
    open = lerp(lerp(open, .35, still * .6), way.open + led * .4 + .26 * tweak * sign(way.open), grab) - brake * side * .35 * w;
    const o = this.open.to(open, dt), h = this.hips.to(lerp(open, .25 * w, .15), dt) * .36;

    pose.pelvis.copy(_up).multiplyScalar(stands);
    pose.pelvis.z += -(.085 + .05 * sinks) * toe + (.090 + .03 * low + .05 * sinks) * heel + .055 * low - .03 + .05 * ahead * (1 - fell);
    pose.pelvis.x += .025 * w * fly - .055 * over * w * (1 - fell);
    pose.pelvis.addScaledVector(way.set, grab); pose.pelvis.x += way.bone * tweak * grab;
    _q.setFromUnitVectors(Y, _trunk);
    // (the lower it goes the more of it is the hips: a back does not fold in one place)
    const bent = max(grab, .8 * smoothstep(f, .55, .95)), rest = o - h;
    pose.pelvisQ.copy(_q).multiply(turned(_r, f * lerp(.52, .80, bent), h, 0));
    turned(pose.waistQ, f * lerp(.34, .09, bent), rest * .46, .05 * sin(t * 1.3) * still);
    turned(pose.chestQ, f * lerp(.22, .19, bent) - .05 * toe, rest * .54, 0);
    // the shoulder of the hand that holds on is let down to it
    if (grab > .001) { const s = (way.hand ? -1 : 1) * way.dip * grab; pose.pelvisQ.premultiply(_r.setFromAxisAngle(_b.set(0, 0, 1), s * .45)); pose.waistQ.premultiply(_r.setFromAxisAngle(_b, s * .15)); pose.chestQ.premultiply(_r.setFromAxisAngle(_b, s * .40)); }
    // down on one hip, propped on the hand behind it
    if (fell > .001) { pose.pelvis.lerp(_a.set(.02, .33, .30), fell); pose.pelvisQ.slerp(_r.setFromAxisAngle(_b.set(1, 0, 0), .55), fell * .8); }
    chestTurn(pose, _chest);

    // Eyes on where it goes, and further round when it turns: they are there before anything else of them. In a turn in the
    // air they are ahead of the shoulders, and find the snow again before the board does
    _go.copy(ride.travel);
    if (on) _go.applyQuaternion(_q.setFromAxisAngle(_a.copy(ride.up).lerp(Y, .6).normalize(), -wish * .50 * smoothstep(speed, 1, 6)));
    if (still > .01) _go.lerp(_b.set(0, 0, -1).applyQuaternion(ride.turn).multiplyScalar(ride.way).applyAxisAngle(Y, .5 * sin(t * .31) + .25 * sin(t * .83)), still * .8);
    _go.applyQuaternion(_inv).addScaledVector(_grav, -.10 - .24 * soon - .05 * low).normalize();
    _b.set(0, 0, -1).applyQuaternion(_chest); const facing = atan2(-_b.x, -_b.z);
    let yaw = round(atan2(-_go.x, -_go.z) - facing), dip = Math.asin(clamp(_go.y, -1, 1));
    // (what is behind them is looked for over the shoulder they look over already, and not as if a neck went that far)
    if (abs(yaw) > 1.7 && abs(this.look.x) > .05 && sign(yaw) !== sign(this.look.x)) yaw = sign(this.look.x) * abs(yaw); yaw *= 1 - .55 * smoothstep(abs(yaw), 1.5, 2.8);
    if (air) {
      const round1 = smoothstep(abs(ride.spin), 1.5, 4.5), over1 = smoothstep(abs(ride.flip), 1.2, 3.5) * (1 - .8 * soon);
      yaw = lerp(yaw, -sign(ride.spin) * .95, round1 * (1 - .75 * soon));
      yaw = lerp(yaw, .35 * w, over1); dip = lerp(dip, ride.flip > 0 ? .45 : -.75, over1);
    }
    const face = facing + this.look.to(clamp(yaw, -1.25, 1.25), dt), nod = this.nod.to(clamp(dip, -.85, .5), dt);
    _go.set(-sin(face) * cos(nod), sin(nod), -cos(face) * cos(nod));
    // the crown leans half as far as the body does
    _a.copy(_grav).lerp(_up, .30 + .7 * fly).normalize(); _a.lerp(Y, .8 * (1 - smoothstep(_a.dot(Y), .35, .65))).normalize();
    _c.copy(_go).negate(); _b.crossVectors(_a, _c).normalize(); _a.crossVectors(_c, _b);
    pose.headQ.setFromRotationMatrix(_m.makeBasis(_b, _a, _c));

    this.#legs(pose, low, knees);
    this.#arms(dt, ride, pose, { air, fly, tuck, toe, heel, low, still, sinks, light, wish, wound, soon, w, spun: round_, shaken, adrift, grab, along, gather, deep, ahead, pack, tweak });

    // All of that is what they mean to do. What they weigh is late to it, each part in its turn
    _push.y += shove * .30 * dt; this.supple.settle(dt, pose, body, this.#round(dt, ride, body), _push); _push.set(0, 0, 0);
    within(pose);
    this.#grab(dt, ride, pose);
    if (prop > .001) this.#prop(pose, prop);
    return pose;
  }

  /** How far all of them was turned since the last time: with the board in the air, and on the snow round the turn they ride. */
  #round(dt, ride, body) {
    // (at a crawl, or thrown down, the way it goes is anybody's guess, and the board's own is not)
    _b.copy(ride.nose).multiplyScalar(ride.way).lerp(ride.travel, ride.down ? 0 : smoothstep(ride.speed, .8, 2.5)).normalize(); this.turn ??= body.clone(); this.went ??= _b.clone(); let most = 13;
    if (ride.grounded) { most = 4; _a.crossVectors(this.went, _b); _all1.setFromAxisAngle(ride.normal, atan2(_a.dot(ride.normal), this.went.dot(_b))); } else _all1.copy(this.turn).invert().premultiply(body);
    this.turn.copy(body); this.went.copy(_b); if (_all1.w < 0) _all1.set(-_all1.x, -_all1.y, -_all1.z, -_all1.w);
    const far = 2 * Math.acos(min(1, _all1.w)), may = most * dt; return far > may ? _all1.slerp(_was.identity(), 1 - may / far) : _all1;
  }

  #legs(pose, low, knees) {
    for (let i = 0; i < 2; i++) {
      const { x, turn } = SEATS[i], s = i ? 1 : -1;
      pose.ankle[i].set(x, SOLE + REST.ankle.y, SET_BACK);
      pose.foot[i].setFromAxisAngle(Y, turn);
      pose.toe[i] = 0;
      // the knees go out over the toes, the lower the wider; driven into a turn on the toes, and apart in one on the heels
      pose.knee[i].set(-sin(turn) + s * (.20 + .34 * low - .16 * max(0, knees) + .14 * max(0, -knees)), .18 + .12 * max(0, -knees), -cos(turn));
    }
  }

  #arms(dt, ride, pose, k) {
    const { fly, tuck, toe, heel, low, still, sinks, light, wish, wound, soon, spun, shaken, adrift, grab, along, gather, deep, ahead, pack, tweak } = k, t = this.time;
    // they float up when the weight comes off, and are drawn down when it is on
    const going = smoothstep(ride.speed, 1.5, 12);
    _level.copy(_chest);
    for (let i = 0; i < 2; i++) {
      const front = (i === 0) === (this.wayward > 0);
      // off the lip they are thrown up, hang wide at the top of it, and come down ahead of the snow
      const up = this.lift[i].to(.34 * light - .50 * wound + (front ? .12 : 0) + .22 * sinks * (front ? 1 : .4) - .30 * deep + fly * (.95 * (1 - along) ** 1.6 + .34 * soon - .16 * gather - .22 * spun) + .45 * shaken * (.6 + .7 * sin(t * 7.9 + i * 2.4)), dt);
      const out = this.wide[i].to((front ? .60 : .68) * going + .22 * (1 - going) + .24 * sinks + .10 * light + (i ? -.16 : .12) * wish * (1 - fly) + fly * (.18 + .40 * gather) - .40 * tuck - .42 * spun * fly + .34 * soon + .30 * shaken + .10 * pack * fly + .22 * deep + adrift * .10 * sin(t * 2.1 + i * 1.9), dt);
      // one arm is thrown round ahead of a turn, the other follows close
      const round1 = fly * clamp(ride.spin / 6, -1, 1) * (i ? -1 : 1);
      const wave = still * (.02 * sin(t * 1.5 + i)) + going * (1 - fly) * (.05 * sin(t * 1.7 + i * 2.1) + .025 * sin(t * 3.1 + i));
      // the hand ahead is led to where the turn goes, the one behind comes after it
      const leads = ahead * (front ? .34 : -.16);
      // the other is thrown out and up against it
      const free = i !== this.way.hand ? grab : 0;
      hangArm(pose, i, {
        raise: lerp(clamp((front ? .34 : -.05) + up * .55 + .30 * tuck * (front ? 1 : -1.3) + .22 * heel - .10 * toe + .25 * low + wave + leads + .30 * wound * wish * (i ? 1 : -1) - .34 * round1 - .22 * spun * fly + fly * (front ? .26 : -.52) * gather + adrift * .09 * sin(t * 1.9 + i * 2.6), -1.2, 2.2), -.45 + .55 * tweak, free),
        out: lerp(clamp(out + up * .55, .10, 1.75), 1.25 + .42 * tweak, free),
        bend: lerp(clamp((front ? .62 : .78) + .30 * low - .20 * fly * gather + .42 * spun * fly + .45 * tuck - .20 * (1 - going) + .12 * deep, .12, 1.7), .42, free),
        inward: .10 + .35 * tuck + .25 * spun * fly, roll: .45, curl: lerp(.42, .22, fly),
      }, _level, _chest);
    }
  }

  /** A hand goes to the edge and closes round it; the hips give what the arm has not. */
  #grab(dt, ride, pose) {
    for (let i = 0; i < 2; i++) {
      const way = this.hand[i], on = ride.grab && HOLD[ride.grab] === way && way.hand === i, much = clamp(this.takes[i].to(on ? 1 : 0, dt), 0, 1); this.grip[i] = much ** 3; if (much < .002) continue;
      // the fingers go down past the edge and close under it, the palm against it
      const under = _b.set(0, -1, 0).addScaledVector(way.out, -.10).normalize(), at = _a.copy(way.at).addScaledVector(way.out, .020).addScaledVector(under, -.010 + .05 * (1 - much));
      const hold = { fingers: under, back: _c.copy(way.out), curl: .6 };
      handTo(pose, i, at, 1, hold, true);
      const miss = _trunk.length() - ARM; if (miss > 0) pose.pelvis.addScaledVector(_trunk.normalize().applyQuaternion(_chest), miss * smoothstep(much, .1, 1));
      handTo(pose, i, at, much, hold);
    }
  }

  #prop(pose, much) { handTo(pose, 1, _a.set(.42, .02, .62), much, { fingers: _b.set(.45, -.25, .85), back: _c.set(0, 1, .2), curl: .08 }); }
}
const _all1 = new Q();

/** Put a hand at a place told in the body's space, `much` of the way. `only`: just look how far that is. */
export function handTo(pose, i, at, much, { fingers, back, curl, elbow = null }, only = false) {
  chestTurn(pose, _chest);
  spine(pose, _neck).add(pose.pelvis);
  // from the ball of the neck back to the shoulder at rest
  _go.set(i ? REST.shoulder.x : -REST.shoulder.x, REST.shoulder.y - REST.head.y, REST.shoulder.z - REST.head.z);
  _q.copy(_chest).invert();
  const palm = handTurn(_r, fingers, back).premultiply(_q);
  _trunk.copy(at).sub(_neck).applyQuaternion(_q).sub(_go);
  // the wrist is short of the fingers by a hand
  _trunk.addScaledVector(_up.set(0, 0, 1).applyQuaternion(palm), .085);
  if (only) return;
  pose.wrist[i].lerp(_trunk, much); pose.palm[i].slerp(palm, much); pose.curl[i] = lerp(pose.curl[i], curl, much);
  if (elbow) _up.copy(elbow); else _up.set(i ? .8 : -.8, 0, .7);
  pose.elbow[i].lerp(_up, much);
}
