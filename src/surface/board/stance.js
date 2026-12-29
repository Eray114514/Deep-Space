// The body of someone who rides a board: from how it runs (ride.js) to a pose
// for the explorer's bones (../explorer/rig.js). Not in the game yet.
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

const _a = new V(), _b = new V(), _c = new V(), _q = new Q(), _r = new Q(), _level = new Q(), _chest = new Q(), _m = new THREE.Matrix4(), _inv = new Q();
const _up = new V(), _grav = new V(), _go = new V(), _trunk = new V(), _neck = new V();

export class Rider {
  constructor() {
    this.hip = new Follow(2.15, .62); this.fold = new Follow(2.0, .72); this.sway = new Follow(1.7, .7);
    this.open = new Follow(1.35, .85); this.look = new Follow(1.8, .95); this.nod = new Follow(1.6, .95);
    this.lift = [new Follow(1.55, .52), new Follow(1.25, .48)]; this.wide = [new Follow(1.3, .6), new Follow(1.15, .55)];
    this.reach = [0, 0]; this.time = 0; this.still = 0; this.fell = 0; this.fly = 0; this.wound = 0;
    this.reset();
  }

  reset() {
    this.hip.set(.90); this.fold.set(.12); this.sway.set(0); this.open.set(.5); this.look.set(0); this.nod.set(0);
    for (const f of [...this.lift, ...this.wide]) f.set(0);
    this.reach[0] = this.reach[1] = this.still = this.fell = this.fly = this.wound = this.toes = this.eased = 0; this.wayward = 1;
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
    const { fly, fell, still, wound } = this, tuck = ride.tuck * (1 - fly), brake = ride.brake * (1 - fly) * (1 - still);

    // the world, as the body has it
    _inv.copy(ride.turn).multiply(ACROSS).invert();
    _up.copy(ride.up).applyQuaternion(_inv); _grav.set(0, 1, 0).applyQuaternion(_inv);
    // toward the toes in a turn, or back over the heels
    const turning = ride.grounded ? ride.lean.x * ride.way * clamp(cos(ride.slip) * 1.2, -1, 1) : 0, side = abs(sin(ride.slip)) * sign(ride.slip * ride.way || 1);
    this.toes = damp(this.toes, clamp(turning / .9 + brake * side * .9, -1, 1), 9, dt);
    const toe = max(0, this.toes), heel = max(0, -this.toes);

    // How high the hips are carried: the snow shoves at them through the legs
    const press = ride.press * (1 - fly), grab = ride.grab ? 1 : 0, soon = air ? 1 - smoothstep(ride.left, .06, .42) : 0;
    let high = lerp(.845, .765, smoothstep(speed, 2, 18));
    high += .10 * still - .235 * wound - .16 * tuck - .045 * press + .055 * toe - .015 * heel - .04 * brake;
    high = lerp(high, lerp(lerp(.70, .52, grab), .86, soon), fly);
    high = lerp(high, .47, fell);
    const shove = ride.grounded ? clamp(1 - ride.squeeze, -2.6, 1) * G * 1.7 : 0;
    this.#to(this.hip, clamp(high, .46, .95), dt, shove);
    if (ride.hit > this.eased + .5) this.hip.v -= min(ride.hit, 9) * .30;
    this.eased = ride.hit;
    const hip = this.hip.x = clamp(this.hip.x, .44, .97), low = smoothstep(.90 - hip, 0, .42);

    // The trunk: over the hips, partly to the weight and partly to the plumb line
    const fold = .16 + .34 * low + .36 * tuck + .22 * heel - .10 * toe + .16 * brake + .30 * grab * fly - .10 * still + .5 * fell * 0;
    const f = this.fold.to(fold, dt);
    _trunk.copy(_up).lerp(_grav, .42 * (1 - fly * .7) * (1 - fell)).normalize();
    this.sway.to(clamp(ride.back, -.4, .8) * ride.way, dt);

    // Shoulders open to the way it goes, and lead into what comes next
    const w = this.wayward, steer = ride.steer;
    let open = lerp(.62, .78, tuck) * w - .30 * steer * (1 - fly) - .34 * sign(steer) * wound * abs(steer) * -1 * (1 - fly);
    open = lerp(open, .30 * w - clamp(ride.spin, -6, 6) * .085, fly);
    open = lerp(open, .35, still * .6);
    const o = this.open.to(open - brake * side * .35 * w, dt);

    pose.pelvis.copy(_up).multiplyScalar(hip);
    pose.pelvis.z += -.075 * toe + (.085 + .03 * low) * heel + .055 * low - .03;
    pose.pelvis.x += .025 * w * fly;
    _q.setFromUnitVectors(Y, _trunk);
    pose.pelvisQ.copy(_q).multiply(turned(_r, f * .52, o * .34, 0));
    turned(pose.waistQ, f * .34, o * .30, .05 * sin(t * 1.3) * still);
    turned(pose.chestQ, f * .22 - .04 * toe, o * .36, 0);
    if (fell > .01) {                       // down on one hip, propped on the hand behind it
      const s = side || 1;
      pose.pelvis.lerp(_a.set(.02, .33, .30 * 1), fell);
      pose.pelvisQ.slerp(_r.setFromAxisAngle(_b.set(1, 0, 0), .55), fell * .8);
      void s;
    }
    chestTurn(pose, _chest);

    // Eyes on where it goes, and further round when it turns
    _go.copy(ride.travel);
    const ahead = this.look.to(ride.grounded ? steer * .55 * smoothstep(speed, 1, 6) : clamp(ride.spin * .12, -.7, .7), dt);
    _go.applyQuaternion(_q.setFromAxisAngle(_a.copy(ride.up).lerp(Y, .6).normalize(), -ahead));
    if (still > .01) _go.lerp(_b.set(0, 0, -1).applyQuaternion(ride.turn).multiplyScalar(ride.way).applyAxisAngle(Y, .5 * sin(t * .31) + .25 * sin(t * .83)), still * .8);
    _go.applyQuaternion(_inv).addScaledVector(_grav, -.10 - .16 * soon - .05 * low).normalize();
    // the crown leans half as far as the body does
    _a.copy(_grav).lerp(_up, .30 + .5 * fly).normalize();
    _c.copy(_go).negate(); _b.crossVectors(_a, _c).normalize(); _a.crossVectors(_c, _b);
    pose.headQ.setFromRotationMatrix(_m.makeBasis(_b, _a, _c));

    this.#legs(pose, low);
    this.#arms(dt, ride, pose, { air, fly, tuck, toe, heel, low, still, brake, press, wound, soon, w });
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
    const { fly, tuck, toe, heel, low, still, press, wound, soon } = k, t = this.time;
    // they float up when the weight comes off, and are drawn down when it is on
    const light = ride.grounded ? clamp(1 - ride.squeeze, -1.2, 1) : .75, turn = ride.steer * (1 - fly), going = smoothstep(ride.speed, 1.5, 12);
    _level.copy(_chest);
    for (let i = 0; i < 2; i++) {
      const front = (i === 0) === (this.wayward > 0), s = i ? 1 : -1;
      const up = this.lift[i].to(.30 * light - .55 * wound + (front ? .12 : 0) + .20 * press * (front ? 1 : .4) + fly * (.30 + .3 * soon), dt);
      const out = this.wide[i].to((front ? .62 : .70) * going + .22 * (1 - going) + .22 * press + (i ? .16 : -.12) * turn * -1 + fly * .42 - .40 * tuck - .30 * min(1, abs(ride.spin) / 5) * fly + .30 * soon, dt);
      const wave = still * (.02 * sin(t * 1.5 + i)) + going * .03 * sin(t * 2.3 + i * 2.1) * (1 - fly);
      hangArm(pose, i, {
        raise: clamp((front ? .34 : -.05) + up * .55 + .30 * tuck * (front ? 1 : -1.3) + .22 * heel - .10 * toe + .25 * low + wave, -1.2, 2.2),
        out: clamp(out + up * .55, .10, 1.75),
        bend: clamp((front ? .62 : .78) + .30 * low - .22 * fly + .45 * tuck - .20 * (1 - going), .12, 1.7),
        inward: .10 + .35 * tuck, roll: .45, curl: lerp(.42, .22, fly),
      }, _level, _chest);
    }
    this.#grab(dt, ride, pose);
    if (this.fell > .01) this.#prop(pose, this.fell);
  }

  /** 1: the rear hand to the toe edge between the feet; 2: the front hand to the heel edge; 3: the rear hand to the tail. */
  #grab(dt, ride, pose) {
    const kind = ride.grab, hand = kind === 2 ? 0 : 1;
    for (let i = 0; i < 2; i++) this.reach[i] = damp(this.reach[i], kind && i === hand ? 1 : 0, kind ? 11 : 7, dt);
    if (kind) this.kind = kind;
    for (let i = 0; i < 2; i++) {
      const much = this.reach[i]; if (much < .004) continue;
      const at = this.kind === 2 ? _a.set(-.02, .035, .165) : this.kind === 3 ? _a.set(.66, .05, -.02) : _a.set(.06, .035, -.165);
      this.#hand(pose, i, at, much, { fingers: _b.set(0, -.85, this.kind === 2 ? -.5 : .5), back: _c.set(0, .25, this.kind === 2 ? 1 : -1), curl: .85 });
    }
  }

  #prop(pose, much) {
    this.#hand(pose, 1, _a.set(.42, .02, .62), much, { fingers: _b.set(.45, -.25, .85), back: _c.set(0, 1, .2), curl: .08 });
  }

  /** Put a hand at a place told in the body's space. */
  #hand(pose, i, at, much, { fingers, back, curl }) {
    chestTurn(pose, _chest);
    spine(pose, _neck).add(pose.pelvis);
    // from the ball of the neck back to the shoulder at rest
    _go.set(i ? REST.shoulder.x : -REST.shoulder.x, REST.shoulder.y - REST.head.y, REST.shoulder.z - REST.head.z);
    _q.copy(_chest).invert();
    const palm = handTurn(_r, fingers, back).premultiply(_q);
    _trunk.copy(at).sub(_neck).applyQuaternion(_q).sub(_go);
    // the wrist is short of the fingers by a hand
    _trunk.addScaledVector(_up.set(0, 0, 1).applyQuaternion(palm), .085);
    pose.wrist[i].lerp(_trunk, much); pose.palm[i].slerp(palm, much); pose.curl[i] = lerp(pose.curl[i], curl, much);
    pose.elbow[i].lerp(_up.set(i ? .8 : -.8, 0, .7), much);
  }
}
