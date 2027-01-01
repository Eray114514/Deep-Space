// Somebody who is taken up on a line, a board on the feet: the hook at the buckle of the belt, leant
// back into it with the line before the face and both hands round it, the legs let down and a little late
// in all they do. In the axes of the ground (y up, metres); run.js flies the line, stance.js stands the rest.
import * as THREE from 'three';
import { Pose, REST } from '../explorer/rig.js';
import { turned } from '../explorer/posture.js';
import { Follow } from './ride.js';
import { SEATS, handTo } from './stance.js';

const V = THREE.Vector3, Q = THREE.Quaternion, { clamp } = THREE.MathUtils, { cos, min, sin } = Math;
const UP = new V(0, 1, 0), SIDE = new V(1, 0, 0), AHEAD = new V(0, 0, 1);
/** Where the hook goes in: before the buckle, in the pose the suit is bound in. */
export const RING = new V(0, 1.02, -.158);
const LEAN = .50, LEGS = .955, SET_BACK = .035;      // how far back one lies in it; from the hips to the board; the ankles over that
/** How far up the line from the hook each hand is, the left one over the right. */
export const HOLDS = [.505, .380], TAKES = [.480, .340];                         // there; and while they stand with it in the belt
const STANDS = { lean: .14, high: .90, fore: .02 };                              // back from upright; the hips over the soles, and before them
// The line in a hand: that far out of the palm and back from the middle of it, and so much aslant across it. Which way the hands
// go round it, from straight ahead inward, so that neither wrist is bent aside
const PALM = .030, BACK = .007, SLANT = Math.atan(.22), ROUND = [1.48, 1.40];

const _a = new V(), _b = new V(), _c = new V(), _d = new V(), _e = new V(), _p = new V(), _q = new Q(), _r = new Q(), _yaw = new Q(), _sway = new Q(), _torso = new Q(), _back = new Q();

/** Where the ring is with the body in that pose, in the body's own space. */
export const ringOf = (pose, out) => out.subVectors(RING, REST.pelvis).applyQuaternion(pose.pelvisQ).add(pose.pelvis);

export class Sling {
  /** seats: where each foot is on what hangs under them, and how it is turned; sole: how high over that. */
  constructor(seats = SEATS, sole = .021) {
    this.seats = seats; this.sole = sole + REST.ankle.y;
    this.at = new V(); this.turn = new Q(); this.pose = new Pose();              // of the body: its soles, the way it stands
    this.fore = new Follow(.44, .20); this.side = new Follow(.50, .20); this.tips = new Follow(.8, .30); this.rolls = new Follow(.62, .22); this.leans = new Follow(.55, .5); this.round = new Follow(.35, .35);
    this.time = 0; this.reset(0);
  }

  reset(yaw = 0) { for (const f of [this.fore, this.side, this.tips, this.rolls, this.leans]) f.set(0); this.round.set(yaw); this.yaw = yaw; }
  /** The ground gone from under them, or come up to them: the legs feel it. */
  jolt(much) { this.fore.v -= .9 * much; this.tips.v += 1.4 * much; this.rolls.v += .8 * much; this.side.v += .25 * much; }
  /** The axes were turned by so much. */
  turned(by) { this.round.x += by; this.yaw += by; }

  /**
   * hook: the end of the line; up: the way that goes from there; yaw: the way they face; gaze: and look;
   * speed, air: of the wind they are carried into.
   */
  update(dt, { hook, up, yaw, gaze, speed = 0, air = 1 }) {
    const { pose } = this, t = this.time += dt;
    // the shoulders go round first and the legs come after
    this.yaw = yaw; const late = clamp(this.round.to(yaw, dt) - yaw, -.7, .7);
    _yaw.setFromAxisAngle(UP, yaw + .05 * sin(t * .47) + .025 * sin(t * 1.13 + 1));
    _sway.setFromUnitVectors(UP, _a.copy(up).lerp(UP, .12).normalize());
    // the line's own lean, as they have it: ahead and aside
    _a.copy(up).applyQuaternion(_back.copy(_yaw).invert()); const ahead = clamp(-_a.z, -.6, .6), aside = clamp(_a.x, -.6, .6), wind = min(.42, .000135 * speed * speed * air);
    const lean = LEAN + this.leans.to(.10 * wind - .5 * ahead * .4, dt) + .018 * sin(t * .93) + .012 * sin(t * 2.1);
    _torso.copy(_sway).multiply(_yaw).multiply(_q.setFromAxisAngle(SIDE, lean));
    // the hips hang from the hook, by the belt
    const hips = _p.copy(hook).sub(_b.subVectors(RING, REST.pelvis).applyQuaternion(_torso));
    // The legs: let down before them, behind that when there is wind, and late for every swing
    const fore = .20 - wind + this.fore.to(-ahead * 1.15, dt) + .035 * sin(t * .71 + 2), side = this.side.to(aside * 1.15, dt) + .03 * sin(t * .59);
    const way = _c.set(-sin(side), -cos(side) * cos(fore), -sin(fore)).normalize().applyQuaternion(_yaw);
    this.at.copy(hips).addScaledVector(way, LEGS);
    // the board across them hangs by its toes' edge a little, and tips to one end and the other
    const tips = -.20 + this.tips.to(.6 * wind, dt) + .04 * sin(t * .83 + 1), rolls = .07 + this.rolls.to(-.7 * aside, dt) + .045 * sin(t * .67);
    this.turn.setFromAxisAngle(UP, late * .85).premultiply(_yaw).multiply(_q.setFromAxisAngle(SIDE, .7 * -fore + tips)).multiply(_q.setFromAxisAngle(AHEAD, .7 * -side + rolls));

    const into = _back.copy(this.turn).invert();
    pose.pelvis.copy(hips).sub(this.at).applyQuaternion(into); pose.pelvisQ.copy(into).multiply(_torso);
    // the back rounds up out of the belt to the hands
    turned(pose.waistQ, .13 + .012 * sin(t * 1.4), -late * .2, 0); turned(pose.chestQ, .16 + .016 * sin(t * 1.4 + .6), -late * .15, 0);
    pose.headQ.copy(into).multiply(_r.identity().slerp(_sway, .45)).multiply(_q.setFromAxisAngle(UP, gaze)).multiply(_q.setFromAxisAngle(SIDE, -.04 + .010 * sin(t * 1.4)));
    for (let i = 0; i < 2; i++) {
      const { x, turn } = this.seats[i], s = i ? 1 : -1;
      pose.ankle[i].set(x, this.sole, SET_BACK); pose.foot[i].setFromAxisAngle(UP, turn); pose.toe[i] = 0; pose.knee[i].set(-sin(turn) + s * .30, .10, -cos(turn));
      pose.shrug[i].identity();
    }
    return this;
  }

  /**
   * How one stands on a board that lies still and waits for the hook, or has just been let go: straight up, whichever way
   * the hill leans the board; or sits: with the hook in the belt, sat back into it so that the line is well before the face.
   * Over a pose of a body whose soles are turned by `turn`.
   */
  upright(pose, turn, much, yaw, sits = 0) {
    if (much < 1e-3) return; const into = _back.copy(turn).invert(), t = this.time, fore = STANDS.fore + .11 * sits;
    const torso = _torso.setFromAxisAngle(UP, yaw).multiply(_q.setFromAxisAngle(SIDE, STANDS.lean + .27 * sits + .010 * sin(t * 1.4)));
    pose.pelvis.lerp(_p.set(-sin(yaw) * fore, STANDS.high - .03 * sits + .004 * sin(t * 1.4), -cos(yaw) * fore).applyQuaternion(into), much); pose.pelvisQ.slerp(_r.copy(into).multiply(torso), much);
    pose.waistQ.slerp(turned(_r, .04, 0, 0), much); pose.chestQ.slerp(turned(_r, .03 + .012 * sin(t * 1.4 + .6), 0, 0), much);
  }

  /**
   * The hands on the line, each `much[i]` of the way there: for a pose that is set down at `at` and turned by `turn`.
   * from: how far up from the hook, where that is not where they hold on for good.
   */
  hands(pose, at, turn, { hook, up, much, from = HOLDS }) {
    const into = _back.copy(turn).invert(), yaw = _r.copy(into).multiply(_yaw);
    for (let i = 0; i < 2; i++) {
      if (!(much[i] > .002)) continue; const s = i ? 1 : -1;
      // from outside, the thumb up; as it lies in a shut hand it goes from the root of the first finger to the heel
      const along = _d.copy(up).applyQuaternion(into), across = _e.set(-s * sin(ROUND[i]), 0, -cos(ROUND[i])).applyQuaternion(yaw); across.addScaledVector(along, -along.dot(across)).normalize();
      const fingers = _a.copy(across).multiplyScalar(cos(SLANT)).addScaledVector(along, sin(SLANT)), thumb = _b.copy(along).multiplyScalar(cos(SLANT)).addScaledVector(across, -sin(SLANT));
      const back = thumb.cross(fingers).multiplyScalar(-s), grip = _c.copy(up).multiplyScalar(from[i]).add(hook).sub(at).applyQuaternion(into).addScaledVector(back, PALM).addScaledVector(fingers, -BACK);
      handTo(pose, i, grip, much[i], { fingers, back, curl: 1, elbow: ELBOW[i] });
    }
  }
}
const ELBOW = [new V(-1.4, -1, .2), new V(1.4, -1, .2)];
