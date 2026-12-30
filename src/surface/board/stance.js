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

const V = THREE.Vector3, Q = THREE.Quaternion;
const { clamp, lerp, smoothstep, damp } = THREE.MathUtils;
const { abs, cos, max, min, sin, sign, PI } = Math;
const Y = new V(0, 1, 0);
/** From the board's axes to the body's. */
export const ACROSS = new Q().setFromAxisAngle(Y, -PI / 2);
const BACK = ACROSS.clone().invert();

export const SEATS = [{ x: -.268, turn: 17 * PI / 180 }, { x: .262, turn: -7 * PI / 180 }];     // the front foot, the rear foot
const SOLE = .021, SET_BACK = .035;            // the ankles sit a little behind the middle of the board

// How the body goes to the board for each of ride.js's HOLDS: which hand, where the edge comes to lie in it, the side
// of the board it is on, the way the fingers go under. Then the hips: how high, and where from over the board; how far
// the back is folded and the shoulders opened to the nose, and how far the shoulder with that hand is let down.
const HOLD = [null,
  { hand: 1, at: new V(.075, .008, -.126), out: new V(0, 0, -1), hip: .47, set: new V(.04, 0, .33), fold: .95, open: .45, dip: .25 },
  { hand: 0, at: new V(-.075, .008, -.126), out: new V(0, 0, -1), hip: .47, set: new V(-.04, 0, .31), fold: .95, open: -.35, dip: .25 },
  { hand: 0, at: new V(-.085, .008, .127), out: new V(0, 0, 1), hip: .46, set: new V(-.09, 0, -.06), fold: .42, open: .55, dip: .62 },
  { hand: 0, at: new V(-.430, .008, -.138), out: new V(0, 0, -1), hip: .48, set: new V(.06, 0, .29), fold: .92, open: .05, dip: .42 },
];
const ARM = REST.upper + REST.fore - .022;     // an arm that holds on, all but straight

const _a = new V(), _b = new V(), _c = new V(), _q = new Q(), _r = new Q(), _level = new Q(), _chest = new Q(), _m = new THREE.Matrix4(), _inv = new Q();
const _up = new V(), _grav = new V(), _go = new V(), _trunk = new V(), _neck = new V();
const round = (a) => Math.atan2(sin(a), cos(a));
/** On top of the pack, in the body's space, of one who hangs: where the hook goes in. */
export const RING = new V(0, 1.47, .235);
const _grip = new V(), _hangs = { fingers: new V(-.92, .10, .30), back: new V(.10, .25, .96) };

export class Rider {
  constructor() {
    this.hip = new Follow(2.15, .62); this.fold = new Follow(2.0, .72); this.sway = new Follow(1.7, .7);
    this.open = new Follow(1.35, .85); this.look = new Follow(2.0, .95); this.nod = new Follow(1.9, .95); this.lead = new Follow(1.7, .8);
    this.lift = [new Follow(1.55, .52), new Follow(1.25, .48)]; this.wide = [new Follow(1.3, .6), new Follow(1.15, .55)];
    this.reach = [0, 0]; this.grip = [0, 0]; this.held = 0; this.way = HOLD[1]; this.time = 0; this.still = 0; this.fell = 0; this.fly = 0; this.wound = 0;
    this.reset();
  }

  reset() {
    this.hip.set(.90); this.fold.set(.12); this.sway.set(0); this.open.set(.5); this.look.set(.9); this.nod.set(-.2); this.lead.set(0);
    for (const f of [...this.lift, ...this.wide]) f.set(0);
    this.reach[0] = this.reach[1] = this.still = this.fell = this.fly = this.wound = this.toes = this.eased = this.shaken = this.adrift = 0; this.aloft = false; this.wayward = 1;
  }

  /** Give `pose` the body over the board that `ride` moves; call once a frame. */
  update(dt, ride, pose) {
    this.time += dt;
    const air = ride.grounded ? 0 : 1, speed = ride.speed, G = ride.gravity, t = this.time;
    this.fly = damp(this.fly, air, air ? 9 : 14, dt);
    this.wayward = damp(this.wayward, ride.way, 5, dt);
    this.fell = damp(this.fell, ride.down > .55 ? 1 : 0, ride.down > .55 ? 9 : 4.2, dt);
    this.still = damp(this.still, ride.grounded && speed < .7 && !ride.down ? 1 : 0, 2.2, dt);
    this.wound = damp(this.wound, ride.load, 12, dt);
    this.shaken = damp(this.shaken, max(ride.wobble, .5 * ride.help), 8, dt);
    // the legs push off at full length before they are drawn up
    if (air && !this.aloft) this.hip.v += .5 + .28 * min(5, max(0, ride.vel.dot(ride.normal)));
    this.aloft = !!air;
    const { fly, fell, still, wound } = this, tuck = ride.tuck * (1 - fly), brake = ride.brake * (1 - fly) * (1 - still);

    // the world, as the body has it
    _inv.copy(ride.turn).multiply(ACROSS).invert();
    _up.copy(ride.up).applyQuaternion(_inv); _grav.set(0, 1, 0).applyQuaternion(_inv);
    // toward the toes in a turn, or back over the heels
    const turning = ride.grounded ? ride.lean.x * ride.way * clamp(cos(ride.slip) * 1.2, -1, 1) : 0, side = abs(sin(ride.slip)) * sign(ride.slip * ride.way || 1);
    this.toes = damp(this.toes, clamp(turning / .9 + brake * side * .9, -1, 1), 9, dt);
    const toe = max(0, this.toes), heel = max(0, -this.toes);

    // How high the hips are carried: the snow shoves at them through the legs
    const press = ride.press * (1 - fly), soon = air ? 1 - smoothstep(ride.left, .08, .55) : 0;
    if (ride.grab && HOLD[ride.grab] !== this.way && this.held < .5) this.way = HOLD[ride.grab];
    const { way } = this, asked = ride.grab && HOLD[ride.grab] === way ? 1 : 0, grab = this.held = damp(this.held, asked, asked ? 8.5 : 9, dt);
    const round_ = air ? clamp(max(abs(ride.spin) / 6, abs(ride.flip) / 5), 0, 1) * (1 - soon) : 0, pack = min(1, ride.pack);
    // borne up and with time to spare: loose under the pack, never quite still
    this.adrift = damp(this.adrift, fly * (1 - round_) * (1 - soon) * smoothstep(ride.air, .25, .7), 5, dt); const { adrift } = this;
    let high = lerp(.845, .765, smoothstep(speed, 2, 18));
    high += .10 * still - .235 * wound - .16 * tuck - .045 * press + .055 * toe - .015 * heel - .04 * brake;
    high = lerp(high, lerp(lerp(.74 - .10 * round_ + .05 * pack + .05 * adrift + .018 * adrift * sin(t * 2.9), way.hip, grab), .87, soon * (1 - grab)), fly);
    high = lerp(high, .47, fell);
    // off a line hang long legs, with a board on them
    const hung = ride.hung || 0; high = lerp(high, .90 + .012 * sin(t * 1.1), hung);
    const shove = ride.grounded ? clamp(1 - ride.squeeze, -2.6, 1) * G * 1.7 : 0;
    this.#to(this.hip, clamp(high, .46, .95), dt, shove);
    if (ride.hit > this.eased + .5) this.hip.v -= min(ride.hit, 9) * .44;
    this.eased = ride.hit;
    const hip = this.hip.x = clamp(this.hip.x, .44, .97), low = smoothstep(.90 - hip, 0, .42);

    // The trunk: over the hips, partly to the weight and partly to the plumb line
    const fold = .16 + .34 * low + .36 * tuck + .22 * heel - .10 * toe + .16 * brake - .10 * still;
    const f = this.fold.to(lerp(lerp(fold, way.fold, grab), .10, hung), dt);
    _trunk.copy(_up).lerp(_grav, .42 * (1 - fly * .7) * (1 - fell)).lerp(Y, hung).normalize();
    const shaken = this.shaken * (1 - fell);
    if (adrift > .01) { _trunk.x += adrift * (.045 * sin(t * 2.1) + .02 * sin(t * 4.7)); _trunk.z += adrift * .035 * sin(t * 1.7 + 2); _trunk.normalize(); }
    if (shaken > .01) { _trunk.x += .16 * shaken * sin(t * 8.3); _trunk.z += .13 * shaken * sin(t * 6.7 + 1); _trunk.normalize(); }
    this.sway.to(clamp(ride.back, -.4, .8) * ride.way, dt);

    // Shoulders open to the way it goes, and lead into what comes next
    const w = this.wayward, steer = ride.steer;
    // (wound up the other way before a turn in the air, thrown through it, and unwound as it is let out)
    let open = lerp(.62, .78, tuck) * w + steer * lerp(-.30, .58, wound) * (1 - fly);
    const led = this.lead.to(air ? -clamp(ride.spin / 6, -1.1, 1.1) * .62 : 0, dt);
    open = lerp(open, (.34 * (1 - .7 * round_) + .30 * adrift + .06 * adrift * sin(t * 1.9 + 1)) * w, fly) + led;
    open = lerp(lerp(open, .35, still * .6), way.open + led * .4, grab);
    const o = this.open.to(open - brake * side * .35 * w, dt);

    pose.pelvis.copy(_up).multiplyScalar(hip);
    pose.pelvis.z += -.075 * toe + (.085 + .03 * low) * heel + .055 * low - .03;
    pose.pelvis.x += .025 * w * fly;
    pose.pelvis.addScaledVector(way.set, grab);
    _q.setFromUnitVectors(Y, _trunk);
    // (the lower it goes the more of it is the hips: a back does not fold in one place)
    const bent = max(grab, .8 * smoothstep(f, .55, .95));
    pose.pelvisQ.copy(_q).multiply(turned(_r, f * lerp(.52, .80, bent), o * .34, 0));
    turned(pose.waistQ, f * lerp(.34, .09, bent), o * .30, .05 * sin(t * 1.3) * still);
    turned(pose.chestQ, f * lerp(.22, .19, bent) - .04 * toe, o * .36, 0);
    // the shoulder of the hand that holds on is let down to it
    if (grab > .01) { const s = (way.hand ? -1 : 1) * way.dip * grab; pose.pelvisQ.premultiply(_r.setFromAxisAngle(_b.set(0, 0, 1), s * .45)); pose.waistQ.premultiply(_r.setFromAxisAngle(_b, s * .15)); pose.chestQ.premultiply(_r.setFromAxisAngle(_b, s * .40)); }
    if (fell > .01) {                       // down on one hip, propped on the hand behind it
      const s = side || 1;
      pose.pelvis.lerp(_a.set(.02, .33, .30 * 1), fell);
      pose.pelvisQ.slerp(_r.setFromAxisAngle(_b.set(1, 0, 0), .55), fell * .8);
      void s;
    }
    chestTurn(pose, _chest);

    // Eyes on where it goes, and further round when it turns. In a turn in the air they are
    // ahead of the shoulders, and find the snow again before the board does
    _go.copy(ride.travel);
    if (ride.grounded) _go.applyQuaternion(_q.setFromAxisAngle(_a.copy(ride.up).lerp(Y, .6).normalize(), -steer * .55 * smoothstep(speed, 1, 6)));
    if (still > .01) _go.lerp(_b.set(0, 0, -1).applyQuaternion(ride.turn).multiplyScalar(ride.way).applyAxisAngle(Y, .5 * sin(t * .31) + .25 * sin(t * .83)), still * .8);
    _go.applyQuaternion(_inv).addScaledVector(_grav, -.10 - .22 * soon - .05 * low).normalize();
    _b.set(0, 0, -1).applyQuaternion(_chest); const facing = Math.atan2(-_b.x, -_b.z);
    let yaw = round(Math.atan2(-_go.x, -_go.z) - facing), dip = Math.asin(clamp(_go.y, -1, 1));
    if (air) {
      const round1 = smoothstep(abs(ride.spin), 1.5, 4.5), over = smoothstep(abs(ride.flip), 1.2, 3.5) * (1 - .8 * soon);
      // (looked for over the shoulder that leads, never the long way about)
      if (abs(yaw) > 1.7 && sign(yaw) === sign(ride.spin)) yaw = -sign(ride.spin) * 1.2;
      yaw = lerp(yaw, -sign(ride.spin) * .95, round1 * (1 - .75 * soon));
      yaw = lerp(yaw, .35 * w, over); dip = lerp(dip, ride.flip > 0 ? .45 : -.75, over);
    }
    const face = facing + this.look.to(clamp(yaw, -1.25, 1.25), dt), nod = this.nod.to(clamp(dip, -.85, .5), dt);
    _go.set(-sin(face) * cos(nod), sin(nod), -cos(face) * cos(nod));
    // the crown leans half as far as the body does
    _a.copy(_grav).lerp(_up, .30 + .7 * fly).normalize(); if (_a.dot(Y) < .5) _a.lerp(Y, .8).normalize();
    _c.copy(_go).negate(); _b.crossVectors(_a, _c).normalize(); _a.crossVectors(_c, _b);
    pose.headQ.setFromRotationMatrix(_m.makeBasis(_b, _a, _c));

    this.#legs(pose, low);
    this.#arms(dt, ride, pose, { air, fly, tuck, toe, heel, low, still, brake, press, wound, soon, w, spun: round_, shaken, pack, adrift, grab });
    return pose;
  }

  #to(f, target, dt, shove) {
    for (let left = dt; left > 1e-6; left -= .008) { const h = min(left, .008); f.v += (f.rate * f.rate * (target - f.x) - 2 * f.damping * f.rate * f.v + shove) * h; f.x += f.v * h; }
  }

  #legs(pose, low) {
    for (let i = 0; i < 2; i++) {
      const { x, turn } = SEATS[i], s = i ? 1 : -1;
      pose.ankle[i].set(x, SOLE + REST.ankle.y, SET_BACK);
      pose.foot[i].setFromAxisAngle(Y, turn);
      pose.toe[i] = 0;
      // the knees go out over the toes, the lower the wider
      pose.knee[i].set(-sin(turn) + s * (.20 + .34 * low), .18, -cos(turn));
    }
  }

  #arms(dt, ride, pose, k) {
    const { fly, tuck, toe, heel, low, still, press, wound, soon, spun, shaken, pack, adrift, grab } = k, t = this.time;
    // they float up when the weight comes off, and are drawn down when it is on
    const light = ride.grounded ? clamp(1 - ride.squeeze, -1.2, 1) : .75, turn = ride.steer * (1 - fly), going = smoothstep(ride.speed, 1.5, 12);
    _level.copy(_chest);
    for (let i = 0; i < 2; i++) {
      const front = (i === 0) === (this.wayward > 0), s = i ? 1 : -1;
      const up = this.lift[i].to(.30 * light - .55 * wound + (front ? .12 : 0) + .20 * press * (front ? 1 : .4) + fly * (.30 + .42 * soon - .22 * spun) + .45 * shaken * (.6 + .7 * sin(t * 8.9 + i * 2.4)), dt);
      const out = this.wide[i].to((front ? .62 : .70) * going + .22 * (1 - going) + .22 * press + (i ? .16 : -.12) * turn * -1 + fly * .42 - .40 * tuck - .42 * spun * fly + .34 * soon + .30 * shaken + .10 * pack * fly + adrift * (.26 + .12 * sin(t * 2.6 + i * 1.9)), dt);
      // one arm is thrown round ahead of a turn, the other follows close
      const ahead = fly * clamp(ride.spin / 6, -1, 1) * (i ? -1 : 1);
      const wave = still * (.02 * sin(t * 1.5 + i)) + going * .03 * sin(t * 2.3 + i * 2.1) * (1 - fly);
      // the other is thrown out and up against it
      const free = i !== this.way.hand ? grab : 0;
      hangArm(pose, i, {
        raise: lerp(clamp((front ? .34 : -.05) + up * .55 + .30 * tuck * (front ? 1 : -1.3) + .22 * heel - .10 * toe + .25 * low + wave + .30 * wound * ride.steer * (i ? 1 : -1) - .34 * ahead - .22 * spun * fly + adrift * ((front ? .06 : -.42) + .10 * sin(t * 2.2 + i * 2.6)), -1.2, 2.2), -.25, free),
        out: lerp(clamp(out + up * .55, .10, 1.75), 1.55 + .06 * sin(t * 2.3), free),
        bend: lerp(clamp((front ? .62 : .78) + .30 * low - .22 * fly + .42 * spun * fly + .45 * tuck - .20 * (1 - going), .12, 1.7), .42, free),
        inward: .10 + .35 * tuck + .25 * spun * fly, roll: .45, curl: lerp(.42, .22, fly),
      }, _level, _chest);
    }
    this.#grab(dt, ride, pose);
    if (this.fell > .01) this.#prop(pose, this.fell);
  }

  /** A hand goes to the edge and closes round it; the hips give what the arm has not. */
  #grab(dt, ride, pose) {
    const { way } = this, on = ride.grab && HOLD[ride.grab] === way;
    for (let i = 0; i < 2; i++) {
      this.reach[i] = damp(this.reach[i], on && i === way.hand ? 1 : 0, on ? 12 : 9, dt);
      this.grip[i] = this.reach[i] ** 3;
    }
    const i = way.hand, much = this.reach[i]; if (much < .004) return;
    // the fingers go down past the edge and close under it, the palm against it
    const under = _b.set(0, -1, 0).addScaledVector(way.out, -.10).normalize(), at = _a.copy(way.at).addScaledVector(way.out, .020).addScaledVector(under, -.010 + .05 * (1 - much));
    const hold = { fingers: under, back: _c.copy(way.out), curl: .6 };
    this.#hand(pose, i, at, 1, hold, true);
    const miss = _trunk.length() - ARM; if (miss > 0) { pose.pelvis.addScaledVector(_trunk.normalize().applyQuaternion(_chest), miss * smoothstep(this.held, .15, 1)); }
    this.#hand(pose, i, at, much, hold);
  }

  #prop(pose, much) {
    this.#hand(pose, 1, _a.set(.42, .02, .62), much, { fingers: _b.set(.45, -.25, .85), back: _c.set(0, 1, .2), curl: .08 });
  }

  /** Hanging from the pack: a hand on the line over the shoulder, and the legs let down with the board on them. */
  hang(pose, much, up) {
    const i = 1, at = _grip.copy(up).multiplyScalar(.40).add(RING);
    this.#hand(pose, i, at, much, { fingers: _hangs.fingers, back: _hangs.back, curl: 1.15 });
  }

  /** Put a hand at a place told in the body's space. */
  #hand(pose, i, at, much, { fingers, back, curl }, only = false) {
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
    pose.elbow[i].lerp(_up.set(i ? .8 : -.8, 0, .7), much);
  }
}
