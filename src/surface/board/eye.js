// The look at somebody on a board: from behind, a little late, over what lies ahead; or
// out of the helmet. All in the axes of the ground under it (y up, metres). It gives a
// place, a way to look and how wide; run.js lends it the walker's eye.
import * as THREE from 'three';
import { REST } from '../explorer/rig.js';
import { chestTurn, spine } from '../explorer/posture.js';
import { ACROSS } from './stance.js';

const { clamp, lerp, smoothstep, damp } = THREE.MathUtils;
const { atan2, cos, exp, max, sin } = Math;
const V = THREE.Vector3, Q = THREE.Quaternion, UP = new V(0, 1, 0), RIGHT = new V(1, 0, 0), AHEAD = new V(0, 0, 1);
const REACH = 4.5, NEAREST = .55, FURTHEST = 2.6, NOTCH = .0012, DETENT = .045;     // metres behind; the wheel of the mouse, as shares of that
const TURNS = 1.95;                                                                // how far round from the chest the eyes get
const HELMET = new V(0, .075, -.105);                                               // the eyes from the ball of the neck
// Where the suit is open once the helmet is away, from the middle of the chest
const OPEN = [[0, 1.424, -.115], [-.13, 1.465, -.100], [.13, 1.465, -.100], [-.23, 1.441, -.095], [.23, 1.441, -.095], [-.28, 1.461, -.100], [.28, 1.461, -.100]].map((p) => new V(...p).sub(REST.chest));

const _a = new V(), _b = new V(), _c = new V(), _spot = new V(), _q = new Q(), _r = new Q(), _look = new Q(), _un = new Q(), _m = new THREE.Matrix4();

export class BoardEye {
  /** across: the way the body stands on what it rides. */
  constructor(across = ACROSS) {
    this.across = across;
    this.position = new V(); this.quaternion = new Q(); this.fov = 0;
    this.back = new V(0, 0, 1); this.base = new V(); this.flow = new V(); this.head = new V(); this.headQ = new Q();
    this.yaw = this.pitch = 0; this.rest = 9; this.drop = this.roll = this.near = this.grade = this.lift = this.over = 0; this.share = 1; this.side = 1; this.aside = 0; this.chest = 0; this.held = false;      // held: it stays where it was turned
    this.first = false; this.inside = this.goes = 0; this.ease = 3.6;     // from out of the helmet to behind, and back: how far, how fast it goes, how quick it is
    this.zoom = this.zoomTo = 1; this.fresh = true;
    this.half = 41 * Math.PI / 180;     // half the height of the picture out of the helmet, and a little
  }

  /** The mouse: how far it turned a walker's look since last time. */
  look(yaw, pitch) { const to = this.yaw - yaw; this.yaw = this.first ? clamp(to, this.chest - TURNS - .2, this.chest + TURNS + .2) : atan2(sin(to), cos(to)); this.pitch = clamp(this.pitch - pitch, -1.1, 1.1); this.rest = 0; }
  toggle() { this.first = !this.first; this.ease = 7; this.yaw = this.pitch = 0; this.rest = 9; return this.first; }
  /** The wheel turned by `delta` pixels. The usual distance holds it a little. */
  stretch(delta) {
    const was = this.zoomTo; let to = clamp(was * exp(clamp(delta, -240, 240) * NOTCH), NEAREST, FURTHEST);
    if (was > 1 && to <= 1 + DETENT || was < 1 && to >= 1 - DETENT) to = 1; this.zoomTo = to;
  }

  carry(place, way) { for (const p of [this.position, this.base, this.head]) place(p); way(this.flow); way(this.back); this.back.setY(0).normalize(); }

  /** Where the eyes of who rides are, and which way the head is held. */
  helmet(at, turn, pose) {
    _r.copy(turn).multiply(this.across);
    spine(pose, this.head).add(pose.pelvis).add(_a.copy(HELMET).applyQuaternion(pose.headQ)).applyQuaternion(_r).add(at);
    this.headQ.copy(_r).multiply(pose.headQ);
    // which way the chest is from there: nobody looks further round than over a shoulder
    chestTurn(pose, _q); _a.set(0, 0, -1).applyQuaternion(_q.premultiply(_r)).applyQuaternion(_un.copy(this.headQ).invert()); this.chest = Math.min(max(atan2(-_a.x, -_a.z), -1.3), 1.3);
    _look.copy(this.headQ).multiply(_q.setFromAxisAngle(UP, this.yaw)).multiply(_q.setFromAxisAngle(RIGHT, -this.pitch));
    this.#clears(at, _r, pose);
  }

  /** So far ahead of the body that the lower edge of the picture does not come to where the suit is open. */
  #clears(at, body, pose) {
    // (which way that is the top of the picture says: looked straight down there is no other)
    const way = _c.set(0, 1, 0).applyQuaternion(_look).setY(0), look = _b.set(0, 0, -1).applyQuaternion(_look), low = smoothstep(-look.y, .15, .45); if (!low || way.lengthSq() < 1e-4) return;
    const past = clamp(atan2(-look.y, look.dot(way.normalize())) + this.half - Math.PI / 2, -1.2, .8);
    chestTurn(pose, _q); spine(pose, _spot).sub(_a.subVectors(REST.head, REST.chest).applyQuaternion(_q)).add(pose.pelvis);
    let need = 0; for (const p of OPEN) { _b.copy(p).applyQuaternion(_q).add(_spot).applyQuaternion(body).add(at).sub(this.head); need = max(need, max(0, -_b.y) * Math.tan(past) + _b.dot(way)); }
    this.head.addScaledVector(way, Math.min(need, .45) * low);
  }

  /**
   * floor(x, z): how high the ground is; down: the way the hill falls, while hardly anything moves;
   * still: on its way into the helmet, it does not go round them as well.
   */
  update(dt, ride, pose, { floor, down = null, still = false }) {
    const now = this.fresh; this.fresh = false;
    const slow = 1 - smoothstep(ride.speed, .8, 3), flat = _a.copy(ride.travel).setY(0).normalize();
    if (down && slow > 0) flat.lerp(_b.copy(down).setY(0).normalize(), slow * .999); if (flat.lengthSq() < .01) flat.copy(this.back).negate(); flat.setY(0).normalize();
    if (ride.down > 0) flat.copy(this.back).negate();
    const swing = still && this.inside < .98 ? 0 : ride.grounded ? lerp(3.4, 1.3, slow) : 1.6;
    if (now) this.back.copy(flat).negate(); else {
      const from = atan2(this.back.x, this.back.z), to = atan2(-flat.x, -flat.z), at = from + atan2(sin(to - from), cos(to - from)) * (1 - exp(-swing * dt)); this.back.set(sin(at), 0, cos(at));
    }
    this.rest += dt; if (!this.held && this.rest > (slow > .5 ? 5 : 1.6)) { this.yaw = damp(this.yaw, 0, 1.8, dt); this.pitch = damp(this.pitch, 0, 1.8, dt); }
    if (this.first) { const over = this.yaw - clamp(this.yaw, this.chest - TURNS, this.chest + TURNS); if (over) this.yaw -= over * (1 - exp(-14 * dt)); }
    this.zoom = now ? this.zoomTo : damp(this.zoom, this.zoomTo, 14, dt);
    const fast = smoothstep(ride.speed, 6, 30), air = ride.grounded ? 0 : 1;
    this.drop = damp(this.drop, air, air ? 2.2 : 3.5, dt); this.roll = damp(this.roll, ride.grounded ? ride.lean.x * ride.way * .10 : 0, 3.2, dt);
    // it goes with them on a stiff spring: a landing or a tree stops them at once, and the eye a moment later
    if (now) { this.base.copy(ride.at); this.flow.copy(ride.vel); }
    else for (let left = dt; left > 1e-6; left -= .01) {
      const h = Math.min(left, .01), w = 13, to = _b.copy(ride.at).addScaledVector(ride.vel, h - left);
      this.flow.addScaledVector(_c.subVectors(to, this.base), w * w * h).addScaledVector(_c.subVectors(ride.vel, this.flow), Math.min(1, 2 * w * h)); this.base.addScaledVector(this.flow, h);
    }
    // nearer, and round to the side of the hand, when the board is held
    this.near = now ? 0 : damp(this.near, ride.grab ? 1 : 0, ride.grab ? 3.2 : 2.4, dt);
    // (one side for the whole of a leap: another hold in the same air does not send it round to the other)
    if (ride.grab && this.near < .15) this.side = ride.grab === 3 ? -1 : 1; this.aside = now ? 0 : damp(this.aside, ride.grab ? this.side : 0, ride.grab ? 3.2 : 2.4, dt);
    const hill = down ? smoothstep(-_b.copy(down).normalize().y, 0, .6) * .6 : 0, falls = clamp(lerp(-ride.travel.y, hill, down ? slow : 0), -.3, .7), grade = this.grade = now ? falls : damp(this.grade, falls, 5, dt);
    const yaw = this.yaw + .34 * this.aside, pitch = clamp(.30 - .20 * grade + this.pitch + .10 * this.drop, -.6, 1.4), far = REACH * this.zoom * (1 + .10 * fast + .16 * this.drop) * (1 - .30 * this.near);
    _c.copy(this.back).applyAxisAngle(UP, yaw); const out = _a.copy(_c).multiplyScalar(cos(pitch) * far); out.y = sin(pitch) * far + .55 * grade * far * cos(pitch) * cos(yaw);
    _spot.copy(this.base).addScaledVector(UP, 1.02);
    // never through the hill: where that stands behind, as it does on a steep one, the eye goes up over it and looks
    // down the slope, and only what is left brings it nearer
    const level = Math.hypot(out.x, out.z), span = out.length(); let need = 0;
    for (let k = 2; k <= 8; k++) { _b.copy(_spot).addScaledVector(out, k / 8); need = max(need, (floor(_b.x, _b.z) + .4 - _spot.y) * 8 / k); }
    const above = max(0, Math.min(need, 1.3 * level) - out.y); this.over = now ? above : damp(this.over, above, above > this.over ? 7 : 2.2, dt);
    if (this.over > 1e-3) { out.y += this.over; out.multiplyScalar(span / out.length()); }
    let share = 1, was = 0; for (let k = 2; k <= 8; k++) {
      _b.copy(_spot).addScaledVector(out, k / 8); const over = _b.y - floor(_b.x, _b.z) - .28; if (k > 2 && over < 0) { share = max(.35, (k - 1 + clamp(was / (was - over), 0, 1)) / 8 - .06); break; } was = max(over, 0);
    }
    this.share = now ? share : damp(this.share, share, share < this.share ? 7 : 2.2, dt);
    this.position.copy(_spot).addScaledVector(out, this.share); const lift = clamp(floor(this.position.x, this.position.z) + .55 - this.position.y, 0, 4);
    this.lift = now ? lift : max(lift - .3, damp(this.lift, lift, lift > this.lift ? 11 : 3, dt)); this.position.y += this.lift;
    // what is ahead matters more than who rides
    _b.copy(_spot).addScaledVector(this.back, -2.4 * cos(yaw)).addScaledVector(UP, .15 - .6 * grade * cos(yaw));
    this.quaternion.setFromRotationMatrix(_m.lookAt(this.position, _b, UP)).multiply(_r.setFromAxisAngle(AHEAD, -this.roll));
    let fov = lerp(-6, 9, fast);
    if (now) { this.inside = +this.first; this.goes = 0; }
    else for (let left = dt; left > 1e-6; left -= .01) { const h = Math.min(left, .01), w = 2 * this.ease; this.goes += (w * w * (+this.first - this.inside) - 2 * w * this.goes) * h; this.inside = clamp(this.inside + this.goes * h, 0, 1); }
    const k = this.inside * this.inside * (3 - 2 * this.inside);
    if (k > .002) {
      _r.copy(_look);
      // (over the shoulder and not through the pack)
      this.position.lerp(this.head, k).addScaledVector(UP, .34 * sin(Math.PI * k) ** 1.5); this.quaternion.slerp(_r, k); fov = lerp(fov, 12, k);
    }
    this.fov = now ? fov : damp(this.fov, fov, 3, dt);
  }

  /** Nearer the head than this nobody sees the outside of it. */
  get within() { return this.position.distanceToSquared(this.head) < .30; }
}
