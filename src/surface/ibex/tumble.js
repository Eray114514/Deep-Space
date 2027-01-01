// Thrown off IBEX: they let go, come down on one hip beside their way, go once round over the
// shoulder and are on their feet with what is left of it; meanwhile the bicycle slides to a stop,
// its jets stand it up and bring it to them, and they step over it as steps.js has it.
// All of it is told from where the bicycle is (ride.js keeps that), so neither loses the other.
import * as THREE from 'three';
import { REST } from '../explorer/rig.js';
import { turned } from '../explorer/posture.js';
import { beside, gettingOn, ON } from './steps.js';
import { AHEAD, FALL, ease, follows } from './tricks.js';

const V = THREE.Vector3, Q = THREE.Quaternion, Y = new V(0, 1, 0);
const { clamp, lerp } = THREE.MathUtils, { abs, max, sin, cos, PI } = Math;
const ASIDE = .86, STRUCK = 1.75;                             // metres to the side at which they come to lie
const FEET = [1.36, 1.72], STEPS = [1.40, 2.66];              // from the crouch to the bars; and the while in which they get on

const _a = new V(), _b = new V(), _c = new V(), _q = new Q(), _r = new Q(), _s = new Q(), _m = new THREE.Matrix4(), N = new V(), W = new V(), S = new V(), head = new V(), face = new V(), root = new V(), basis = new Q(), inv = new Q(), chest = new Q();
const hump = (a, b, x) => { const u = clamp((x - a) / (b - a), 0, 1); return 4 * u * (1 - u); };

/** pose: as rider.js has it in the saddle, and what is changed. how much of their own eyes' turning is left out: rider.calms. */
export function tumbled(pose, rider, ride, floor, how = {}) {
  const t = FALL - ride.down, side = ride.fallSide, struck = ride.thrown === 2, { at, turn } = rider;
  if (t > STEPS[0]) { gettingOn((t - STEPS[0]) / (STEPS[1] - STEPS[0]) * ON, how); how.side = side; beside(pose, rider, ride, how, floor); } else for (let i = 0; i < 2; i++) rider.grip[i] *= 1 - ease(0, .09, t);
  const own = ease(0, .22, t) * (1 - ease(...FEET, t)); rider.calms = own < 1e-3 ? 0 : own; if (!rider.calms) return pose;

  // The axes of it: the way they went, the ground, and to the side they fell to
  W.copy(ride.fallWay); N.copy(ride.normal).lerp(Y, ease(1, 1.4, t)).normalize(); S.crossVectors(W, N).normalize().multiplyScalar(side); W.crossVectors(N, S).multiplyScalar(side).normalize();
  const over = 1.42 * ease(.02, .34, t) * (1 - ease(1.00, 1.42, t)), round = 2 * PI * (.30 * ease(.16, .70, t) + .70 * ease(.30, 1.10, t)), rises = ease(1.02, 1.62, t), tuck = ease(.16, .44, t) * (1 - ease(1.0, 1.25, t));
  head.copy(N).multiplyScalar(cos(over)).addScaledVector(S, sin(over)); face.copy(W).applyAxisAngle(head, -side * round); face.addScaledVector(head, -face.dot(head)).normalize();
  basis.setFromRotationMatrix(_m.makeBasis(_a.crossVectors(face, head).normalize(), head, _b.copy(face).negate())); inv.copy(turn).invert();

  // Where the hips are
  const out = ease(0, .55, t) * (1 - follows(t)), ahead = struck ? -.25 * out : AHEAD * out, aside = lerp((struck ? STRUCK : ASIDE) * ease(.02, .48, t), .50, ease(1.05, 1.68, t));
  root.copy(ride.see.at).addScaledVector(W, ahead + .03 * rises).addScaledVector(S, aside); const ground = floor(root.x, root.z); root.y = ground;
  // (thrown up a little first, and once more as they strike; on the back they lie lower than on a hip)
  const low = .175 - .035 * abs(sin(round)) , high = lerp(1.02, low, ease(.0, .33, t)); root.addScaledVector(N, lerp(high, lerp(.44, .95, ease(1.24, 1.62, t)), ease(1.0, 1.26, t)) + .16 * hump(0, .30, t) + .11 * hump(.34, .60, t) + .05 * hump(.62, .84, t));
  const place = (v) => v.sub(at).applyQuaternion(inv), into = (q) => q.premultiply(inv);

  // The back is rounded for as long as it rolls
  const bend = .16 + .52 * tuck + .40 * hump(1.0, 1.55, t); _q.copy(basis).multiply(turned(_s, .16 + .55 * hump(1.0, 1.55, t), 0, 0)); chest.copy(_q); pose.pelvisQ.slerp(into(_q), own); pose.waistQ.slerp(turned(_s, bend * .62, 0, 0), own); pose.chestQ.slerp(turned(_s, bend * .55, .12 * side * tuck, 0), own);
  pose.headQ.slerp(turned(_s, .30 * tuck - .45 * hump(.95, 1.5, t), 0, 0), own); const hips = root.clone(); pose.pelvis.lerp(place(root), own);

  // Legs: flung out, drawn in, and one after the other put under them
  for (let i = 0; i < 2; i++) {
    const s = i ? 1 : -1, near = s === side ? 1 : 0, fling = 1 - tuck, foot = _a.set(s * lerp(.13, .20, fling), -lerp(.50, .70, fling) + .07 * near, -lerp(.34, .26 - .30 * near, fling)).applyQuaternion(basis).add(hips), down = ease(near ? 1.0 : 1.10, near ? 1.24 : 1.36, t);
    _b.copy(ride.see.at).addScaledVector(W, ahead + lerp(near ? -.16 : .22, 0, rises)).addScaledVector(S, aside + s * side * .12); _b.y = floor(_b.x, _b.z) + REST.ankle.y; foot.lerp(_b, down); foot.y = max(foot.y, floor(foot.x, foot.z) + .085); foot.addScaledVector(N, .07 * sin(PI * down)); pose.ankle[i].lerp(place(foot), own);
    _q.copy(basis).multiply(turned(_s, -.35 * (1 - down) - .10, 0, 0)); _r.setFromRotationMatrix(_m.makeBasis(_c.crossVectors(W, N).normalize(), N, _b.copy(W).negate())); _q.slerp(_r, down); pose.foot[i].slerp(into(_q), own);
    _b.set(s * .28, .12, -1).applyQuaternion(basis).applyQuaternion(inv); pose.knee[i].lerp(_b, own); pose.toe[i] = 0;
  }
  // Arms: the one goes out to meet the ground, then both are held close; and the hand pushes off as they rise
  for (let i = 0; i < 2; i++) {
    const s = i ? 1 : -1, near = s === side ? 1 : 0, meets = near * ease(.04, .20, t) * (1 - ease(.30, .48, t)), push = near * hump(.98, 1.42, t), hangs = ease(1.15, 1.55, t);
    const hand = _a.set(-s * .02, -.20, -.30).lerp(_b.set(s * .34, -.10, -.36), (1 - tuck) * (1 - hangs)).lerp(_b.set(s * .42, .10, -.22), meets).lerp(_b.set(s * .20, -.46, -.22), push).lerp(_b.set(s * .08, -.50, -.12), hangs * (1 - push)); if (hand.length() > .56) hand.setLength(.56);
    pose.wrist[i].lerp(hand, own); pose.palm[i].slerp(turned(_s, .5 * tuck - .9 * max(meets, push), -s * .5 * tuck, 0), own); pose.elbow[i].lerp(_b.set(s, -.35, .55), own); pose.curl[i] = lerp(pose.curl[i], lerp(.42, .10, max(meets, push)), own); rider.pedals[i].slerp(rider.frame.turn, own);
  }
  // What their eyes make of it: the lean and the ground that comes near, and none of the turning over
  const level = rider.sees ||= new Q(); head.copy(N).multiplyScalar(cos(over * .34)).addScaledVector(S, sin(over * .34)); face.copy(W).addScaledVector(N, -.22 * ease(.1, .5, t) * (1 - rises)).addScaledVector(head, -face.dot(head)).normalize(); level.setFromRotationMatrix(_m.makeBasis(_a.crossVectors(face, head).normalize(), _b.crossVectors(_a, face), _c.copy(face).negate())); return pose;
}
