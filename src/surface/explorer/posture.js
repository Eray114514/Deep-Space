import * as THREE from 'three';
import { REST } from './rig.js';

// Ways of holding the body that feet on the ground do not settle: arms, a
// jump, a slide, the pilot's seat, the harness. All in the body's own space.

const V = THREE.Vector3, Q = THREE.Quaternion;
const { clamp, lerp, smoothstep } = THREE.MathUtils;
const X = new V(1, 0, 0), Y = new V(0, 1, 0), Z = new V(0, 0, 1);
const _q = new Q(), _r = new Q(), _m = new THREE.Matrix4(), _a = new V(), _b = new V(), _c = new V(), _u = new V(), _f = new V(), _d = new V();

/** Lean ahead by `x`, turn left by `y`, right shoulder up by `z`. */
export const turned = (out, x, y = 0, z = 0) => out.setFromAxisAngle(Y, y).multiply(_q.setFromAxisAngle(Z, z)).multiply(_q.setFromAxisAngle(X, -x));

export const chestTurn = (pose, out) => out.copy(pose.pelvisQ).multiply(pose.waistQ).multiply(pose.chestQ);

/** From the hips to the ball the helmet turns on, as the spine now is. */
export function spine(pose, out) {
  _r.copy(pose.pelvisQ);
  out.subVectors(REST.waist, REST.pelvis).applyQuaternion(_r);
  _r.multiply(pose.waistQ);
  out.add(_a.subVectors(REST.chest, REST.waist).applyQuaternion(_r));
  _r.multiply(pose.chestQ);
  return out.add(_a.subVectors(REST.head, REST.chest).applyQuaternion(_r));
}

/** A hand lying along `fingers` with its back to `dorsal`. */
export function handTurn(out, fingers, dorsal) {
  _c.copy(fingers).negate().normalize();
  _b.copy(dorsal).addScaledVector(_c, -dorsal.dot(_c));
  if (_b.lengthSq() < 1e-6) _b.set(0, 1, 0).addScaledVector(_c, -_c.y);
  _b.normalize();
  _a.crossVectors(_b, _c);
  return out.setFromRotationMatrix(_m.makeBasis(_a, _b, _c));
}

/**
 * Hang an arm by its joints, in degrees nobody has to solve for: `raise`
 * ahead and `out` sideways at the shoulder, `bend` at the elbow, `inward` the
 * forearm across the body, `roll` the thumb in toward it. `level` is the
 * frame the arm hangs in, `chest` the ribs' own turn.
 */
export function hangArm(pose, i, { raise = 0, out = .2, bend = .3, inward = .15, roll = .25, curl = .4 }, level, chest) {
  const s = i ? 1 : -1;
  _u.set(s * Math.sin(out), -Math.cos(raise) * Math.cos(out), -Math.sin(raise) * Math.cos(out));
  const a = raise + bend;
  _f.set(s * (Math.sin(out) * Math.cos(bend) - Math.sin(inward) * Math.sin(bend)), -Math.cos(a), -Math.sin(a)).normalize();
  _d.set(s * Math.cos(roll), 0, -Math.sin(roll));
  if (Math.abs(_f.z) > .3) _d.addScaledVector(Y, Math.abs(_f.z) * .5);
  _r.copy(chest).invert().multiply(level);
  pose.wrist[i].copy(_u).multiplyScalar(REST.upper).addScaledVector(_f, REST.fore).applyQuaternion(_r);
  pose.elbow[i].subVectors(_u, _f).addScaledVector(Z, .10).applyQuaternion(_r);
  _q.copy(_r);
  handTurn(pose.palm[i], _f, _d).premultiply(_q);
  pose.curl[i] = curl;
}

/** The turn that is written as an axis times an angle at `list[at]`, so much of it. */
export function twisted(out, list, at, much = 1) {
  const x = list[at] * much, y = list[at + 1] * much, z = list[at + 2] * much, angle = Math.hypot(x, y, z), s = angle > 1e-6 ? Math.sin(angle / 2) / angle : .5;
  return out.set(x * s, y * s, z * s, Math.cos(angle / 2));
}

/** The frame of a forearm: y back up it, z the way the elbow points. */
function along(out, dir, bend) {
  _k1.copy(dir).negate(); _k2.copy(bend).addScaledVector(_k1, -bend.dot(_k1)).normalize();
  return out.setFromRotationMatrix(_m.makeBasis(_k3.crossVectors(_k1, _k2), _k1, _k2));
}

/**
 * An arm as it was recorded (strides.js), `much` of it over the way it is held:
 * the collar bone's turn, then which way the upper arm and the forearm go, the
 * elbow points, and the hand's fingers and back are, all on the ribs. It goes
 * so much further ahead, out, and bent, for a suit is wider than a shirt.
 */
export function carriedArm(pose, i, list, { raise = 0, out = 0, bend = 0, curl = .4 }, much) {
  const s = i ? 1 : -1, had = (v, n) => v.set(list[n], list[n + 1], list[n + 2]).normalize();
  _q1.setFromAxisAngle(Z, s * out).multiply(_q.setFromAxisAngle(X, raise));
  had(_u, 3).applyQuaternion(_q1); had(_f, 6).applyQuaternion(_q1); had(_e, 9).applyQuaternion(_q1);
  // The hand is held on the forearm, and goes where that does
  _p.crossVectors(_e, _f).normalize();
  handTurn(_q, had(_g, 12).applyQuaternion(_q1), had(_d, 15).applyQuaternion(_q1));
  _q2.copy(along(_r, _f, _b.crossVectors(_f, _p))).invert().multiply(_q);
  // An elbow goes one way only, and in a suit it is never quite straight
  _h.crossVectors(_u, _p).normalize(); _p.crossVectors(_h, _u).normalize();
  const now = Math.atan2(_f.dot(_b.crossVectors(_p, _u)), _f.dot(_u)), least = .16 + .08 * Math.exp((Math.min(now, .6) - .16) * -6);
  _f.applyQuaternion(_q.setFromAxisAngle(_p, Math.min(Math.max(now, least) + bend, 2.35) - now));
  twisted(_q3, list, 0, .8);
  _b.subVectors(REST.shoulder, REST.clavicle); _b.x *= s; _c.copy(_b).applyQuaternion(_q3).sub(_b);
  pose.shrug[i].slerp(_q3, much);
  pose.wrist[i].lerp(_c.addScaledVector(_u, REST.upper).addScaledVector(_f, REST.fore), much);
  pose.elbow[i].normalize().lerp(_h, much);
  pose.palm[i].slerp(along(_r, _f, _b.crossVectors(_f, _p)).multiply(_q2), much);
  pose.curl[i] = lerp(pose.curl[i], curl, much);
}
const _e = new V(), _g = new V(), _h = new V(), _p = new V(), _k1 = new V(), _k2 = new V(), _k3 = new V(), _q1 = new Q(), _q2 = new Q(), _q3 = new Q();

/** Off the ground: gathered on the way up, reaching for it on the way down. */
export function airborne(pose, { vy, speed, side, time, air, hip }, chest) {
  const push = 1 - smoothstep(air, .08, .30);
  // always on the way from the one to the other: nothing hangs still
  const up = smoothstep(vy, -3.4, 4.6), down = smoothstep(-vy, -1.4, 4.4), stride = smoothstep(speed, 1.2, 3.2);
  const lean = lerp(.10, .16, stride) + .10 * down - .05 * up;
  turned(pose.pelvisQ, lean * .5); turned(pose.waistQ, lean * .3 + .06 * (1 - up)); turned(pose.chestQ, lean * .2);
  pose.pelvis.set(0, hip + .05, .02);
  level.identity();
  chestTurn(pose, chest);
  for (let i = 0; i < 2; i++) {
    const s = i ? 1 : -1, lead = s === side ? 1 : 0;
    // one knee drives up out of a run; from a stand both legs trail
    const ahead = lerp((lead ? -.04 : .06) - .10 * down, lerp(lead ? -.30 : .34, lead ? -.36 : .24, down), stride);
    // the toes are the last to leave
    const low = lerp(lerp(lerp(lead ? .765 : .80, lead ? .56 : .70, stride), lerp(.80, lead ? .765 : .66, stride), down), .855, push * (1 - stride * lead));
    pose.ankle[i].set(s * lerp(.10, .125, down), hip - low, ahead);
    const point = lerp(lerp(lerp(.50, lead ? .30 : .95, stride), lerp(.20, lead ? -.05 : .80, stride), down), .95, push * (1 - stride * lead));
    pose.foot[i].setFromAxisAngle(Y, -s * .10).multiply(_q.setFromAxisAngle(X, -point));
    pose.toe[i] = .10;
    pose.knee[i].set(s * .14, .15, -1);
    const drive = stride * (lead ? -1 : 1);
    hangArm(pose, i, {
      raise: lerp(lerp(.22, .10, push) + .55 * drive, .10 + .16 * drive, down), out: lerp(lerp(.46, .30, stride), .80, down) + .04 * Math.sin(time * 5 + i * 2.4) * down,
      bend: lerp(lerp(.80, 1.20, stride), .62, down), inward: lerp(lerp(.05, .28, stride), -.10, down), roll: lerp(.5, .9, down), curl: .34,
    }, level, chest);
  }
}
const level = new Q();

/** On one hip and a trailing hand, a leg out in front. `aside` is how far off the gaze the travel is. */
export function sliding(pose, { aside, speed, time, eye, ground }, chest) {
  const rough = Math.min(1, speed / 5), shake = (f, a) => Math.sin(time * f) * a * rough;
  const back = .74, hipZ = -.27;
  _r.setFromAxisAngle(Y, aside);
  turned(pose.pelvisQ, -back * .92, 0, -.13).premultiply(_r);
  turned(pose.waistQ, .16, 0, .05); turned(pose.chestQ, .16, -aside * .5, .05);
  pose.pelvis.set(0, .185 + shake(47, .004), hipZ).applyAxisAngle(Y, aside);
  const put = (v, x, y, z) => { v.set(x, 0, z).applyAxisAngle(Y, aside); v.y = y + ground(v); return v; };
  put(pose.ankle[1], .11, .125 + shake(61, .006), hipZ - .815);
  pose.foot[1].copy(_r).multiply(_q.setFromAxisAngle(Y, -.12)).multiply(_q.setFromAxisAngle(X, .62));
  pose.knee[1].set(.10, 1, -.2).applyAxisAngle(Y, aside);
  put(pose.ankle[0], -.085, .125 + shake(53, .004), hipZ - .37);
  pose.foot[0].copy(_r).multiply(_q.setFromAxisAngle(Y, .50)).multiply(_q.setFromAxisAngle(Z, .38));
  pose.knee[0].set(-.75, 1, -.35).applyAxisAngle(Y, aside);
  pose.toe[0] = pose.toe[1] = 0;
  chestTurn(pose, chest);
  _r.copy(chest).invert();
  // the hand behind skims the ground, the other is out for balance
  spine(pose, _c).add(pose.pelvis);
  const reach = _d.copy(_c); reach.y -= .16;
  _r.copy(chest).invert();
  pose.wrist[0].set(-.27, -reach.y + .112 + shake(39, .008), .20).applyQuaternion(_r);
  pose.elbow[0].set(-.5, .3, 1).applyQuaternion(_r);
  handTurn(pose.palm[0], _u.set(-.35, -.35, .6), _f.set(0, 1, .35)).premultiply(_r);
  pose.curl[0] = .12;
  level.identity();
  hangArm(pose, 1, { raise: 1.02 + shake(9, .06), out: .55, bend: .85, inward: .1, roll: .8, curl: .35 }, level, chest);
}

/** In the pilot's chair. Places are the chair's: ahead of its pivot, over it. */
export function seated(pose, seat, floor, time, chest) {
  const slide = clamp(Number(seat.slide) || 0, 0, 1), turn = clamp(Number(seat.turn) || 0, 0, 1), rudder = clamp(Number(seat.rudder) || 0, -1, 1);
  const breath = Math.sin(time * 1.45);
  // Reach across to the fixed port console from the hips. Let go before
  // the chair slides back, and settle into the backrest for the swivel.
  const reach = seat.throttle ? 1 - smoothstep(slide, 0, .30) : 0;
  const lean = reach * (.235 - .20 * (seat.throttle?.rotation.x ?? 0));
  turned(pose.pelvisQ, -.27 + lean * .56);
  turned(pose.waistQ, -.05 + lean * .44, -.10 * reach, .078 * reach);
  turned(pose.chestQ, .02 - .006 * breath, .025 * reach, .025 * reach);
  pose.pelvis.set(0, .625, -.10);
  const tuck = clamp(slide * .85 + turn * .5, 0, 1), drive = (1 - smoothstep(slide, 0, .65)) * (1 - smoothstep(turn, 0, .25));
  const up = Math.sin(Math.PI * turn) * .055, under = smoothstep(turn, .5, 1);   // and back below the knees, to get up from
  for (let i = 0; i < 2; i++) {
    const s = i ? 1 : -1;
    pose.ankle[i].set(s * lerp(.205, .14, tuck), floor + .095 + .032 * (1 - tuck) + up, -lerp(lerp(.80 + s * rudder * .045 * drive, .46, tuck), .33 + s * .035, under));
    pose.foot[i].setFromAxisAngle(Y, -s * .07).multiply(_q.setFromAxisAngle(X, .30 * (1 - tuck) - 2.2 * up));
    if (seat.throttle && drive > 0) {
      // Heels against the lower stop, toes angled up along the tread.
      pose.ankle[i].lerp(_a.set(s * .245, floor + .203, -.807), drive);
      pose.foot[i].slerp(_q.setFromAxisAngle(X, .94 + .030 * s * rudder), drive);
    }
    pose.knee[i].set(s * .11, .22, -1);
    pose.toe[i] = 0;
  }
  chestTurn(pose, chest);
}

/** Under the harness: arched on the air, then hanging from the canopy. */
export function harnessed(pose, { open, time, eye, external }, chest) {
  const fall = 1 - open, sway = Math.sin(time * .9) * .05 * open;
  turned(pose.pelvisQ, 1.22 * fall + .05 * open, 0, sway); turned(pose.waistQ, -.14 * fall); turned(pose.chestQ, -.16 * fall + .03 * open);
  spine(pose, _c);
  // Seen from outside it hangs nearer the toggles, or the arms would be stretched out to them.
  const near = external ? open : 0;
  pose.pelvis.set(0, eye - .10 - .05 * near, .11 - .13 * near).sub(_c);
  for (let i = 0; i < 2; i++) {
    const s = i ? 1 : -1, flutter = Math.sin(time * 5.3 + i * 2.2) * .022 * fall;
    // thighs in line with the back and out, shins up in the stream
    _a.set(s * .20 * fall + s * .03 * open, -.62 * fall - .80 * open, .30 * fall + (-.16 + .03 * s * Math.sin(time * 1.3)) * open + flutter);
    _b.set(s * REST.hip.x, REST.hip.y - REST.pelvis.y, 0);
    pose.ankle[i].copy(_a).add(_b).applyQuaternion(pose.pelvisQ).add(pose.pelvis);
    pose.knee[i].set(s * .30, -.35 * fall, -1).applyQuaternion(pose.pelvisQ);
    pose.foot[i].copy(pose.pelvisQ).multiply(_q.setFromAxisAngle(Y, -s * .18)).multiply(_q.setFromAxisAngle(X, 1.05 * fall * .9 - .42 * open - 1.35 * fall));
    pose.toe[i] = 0;
    // The arms lie out on the air as well, elbows square, until there is a toggle to take.
    const buffet = Math.sin(time * 6.1 + i * 1.7) * .05;
    _u.set(s * .95, .10 + buffet, .20).normalize();
    _f.set(s * .10, .96, -.12 + buffet).normalize();
    pose.wrist[i].copy(_u).multiplyScalar(REST.upper).addScaledVector(_f, REST.fore);
    pose.elbow[i].subVectors(_u, _f);
    handTurn(pose.palm[i], _f, Z);
    pose.curl[i] = .16;
  }
  chestTurn(pose, chest);
}
