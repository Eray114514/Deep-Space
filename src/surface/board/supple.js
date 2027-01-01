// A body with weight. What a pose asks for is gone to, never jumped to: each part of it is
// told in the axes of the world and follows at its own pace, the eyes first, then the ribs and
// the hips, the hands last. All of them come to rest without swinging back.
import * as THREE from 'three';
import { REST } from '../explorer/rig.js';

const V = THREE.Vector3, Q = THREE.Quaternion, { min, max, exp, acos, sin, PI } = Math;
const _q = new Q(), _r = new Q(), _s = new Q(), _a = new V(), _b = new V(), _c = new V(), _w = new V(), ONE = new Q();
const LONG = .853, SOFT = .795;                 // of a leg, from the hip to the ankle: as far as it goes, and from where on it holds back

/** A turning that follows another. */
class Turning {
  constructor(rate, damping = 1) { this.rate = rate * 2 * PI; this.damping = damping; this.q = new Q(); this.v = new V(); }
  set(q) { this.q.copy(q); this.v.set(0, 0, 0); }
  to(goal, h) {
    _q.copy(this.q).invert().premultiply(goal); if (_q.w < 0) _q.set(-_q.x, -_q.y, -_q.z, -_q.w);
    const half = acos(min(1, _q.w)), k = half > 1e-5 ? 2 * half / sin(half) : 2, { rate: w, damping, v } = this;
    v.addScaledVector(_w.set(_q.x, _q.y, _q.z), w * w * k * h).multiplyScalar(1 / (1 + 2 * damping * w * h));
    const far = v.length() * h; if (far > 1e-7) this.q.premultiply(_q.setFromAxisAngle(_w.copy(v).multiplyScalar(h / far), far)).normalize();
  }
  round(q) { this.q.premultiply(q); this.v.applyQuaternion(q); }
}
/** And a place. */
export class Going {
  constructor(rate, damping = 1) { this.rate = rate * 2 * PI; this.damping = damping; this.x = new V(); this.v = new V(); }
  set(x) { this.x.copy(x); this.v.set(0, 0, 0); }
  to(goal, h) { const { rate: w, damping, v } = this; v.addScaledVector(_w.subVectors(goal, this.x), w * w * h).multiplyScalar(1 / (1 + 2 * damping * w * h)); this.x.addScaledVector(v, h); }
  round(q) { this.x.applyQuaternion(q); this.v.applyQuaternion(q); }
}

export class Supple {
  /** How quick each part is, in turns a second. */
  constructor({ hips = 7.5, seat = 5.2, ribs = 5, head = 5, hands = 2.6 } = {}) {
    this.at = new Going(hips); this.seat = new Turning(seat); this.ribs = new Turning(ribs); this.head = new Turning(head); this.hands = [new Going(hands, .92), new Going(hands * .92, .92)];
    this.all = [this.at, this.seat, this.ribs, this.head, ...this.hands]; this.goal = { at: new V(), seat: new Q(), ribs: new Q(), head: new Q(), hands: [new V(), new V()] }; this.fresh = true;
  }
  /** Told in another frame from now on. */
  carry(turn) { for (const a of this.all) a.round(turn); }

  /**
   * pose: as it is asked for, in the body's own space, and as it is in the end; body: how that space is turned;
   * round: how far all of it has been turned since the last time, going along; push: what shoves at the hands, m/s in this moment.
   */
  settle(dt, pose, body, round = ONE, push = null) {
    const { goal: g } = this;
    g.at.copy(pose.pelvis).applyQuaternion(body); g.seat.copy(body).multiply(pose.pelvisQ); g.ribs.copy(g.seat).multiply(pose.waistQ).multiply(pose.chestQ); g.head.copy(body).multiply(pose.headQ);
    for (let i = 0; i < 2; i++) g.hands[i].copy(pose.wrist[i]).applyQuaternion(g.ribs);
    if (this.fresh) { this.fresh = false; this.at.set(g.at); this.seat.set(g.seat); this.ribs.set(g.ribs); this.head.set(g.head); g.hands.forEach((h, i) => this.hands[i].set(h)); return; }
    for (const a of this.all) a.round(round);
    if (push) for (const h of this.hands) h.v.add(push);
    for (let left = dt; left > 1e-6; left -= .008) { const h = min(left, .008); this.at.to(g.at, h); this.seat.to(g.seat, h); this.ribs.to(g.ribs, h); this.head.to(g.head, h); this.hands[0].to(g.hands[0], h); this.hands[1].to(g.hands[1], h); }

    _q.copy(body).invert(); pose.pelvis.copy(this.at.x).applyQuaternion(_q); pose.pelvisQ.copy(_q).multiply(this.seat.q); pose.headQ.copy(_q).multiply(this.head.q);
    // what is between the hips and the ribs is shared out as it was
    _r.copy(this.seat.q).invert().multiply(this.ribs.q); const waist = pose.waistQ.angleTo(ONE), whole = waist + pose.chestQ.angleTo(ONE), share = whole > .02 ? waist / whole : .5;
    pose.waistQ.copy(ONE).slerp(_r, min(.7, max(.3, share))); pose.chestQ.copy(pose.waistQ).invert().multiply(_r);
    // the forearm and the hand on it are turned with the arm they hang on
    _q.copy(this.ribs.q).invert();
    for (let i = 0; i < 2; i++) { _a.copy(this.hands[i].x).applyQuaternion(_q); _s.setFromUnitVectors(_b.copy(pose.wrist[i]).normalize(), _c.copy(_a).normalize()); pose.wrist[i].copy(_a); pose.elbow[i].applyQuaternion(_s); pose.palm[i].premultiply(_s); }
  }
}

/** The hips no farther from the feet than the legs are long; they slow down before that. */
export function within(pose) {
  for (let k = 0; k < 3; k++) for (let i = 0; i < 2; i++) {
    _a.subVectors(REST.hip, REST.pelvis); if (!i) _a.x = -_a.x; _a.applyQuaternion(pose.pelvisQ).add(pose.pelvis).sub(pose.ankle[i]);
    const far = _a.length(); if (far <= SOFT) continue; const to = SOFT + (LONG - SOFT) * (1 - exp(-(far - SOFT) / (LONG - SOFT))); pose.pelvis.addScaledVector(_a, (to - far) / far * (k ? 1 : .7));
  }
}
