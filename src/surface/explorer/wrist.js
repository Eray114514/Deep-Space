import * as THREE from 'three';
import { CUFF, DEVICE, REST } from './rig.js';
import { handTurn, spine, turned } from './posture.js';
import { TAU } from './gait.js';

// The projector on the left forearm: bringing it up before the eyes and
// letting it go again, and the right forefinger on what it shows.
//
// Where things go is told as the eyes have it: x to the right, y up, -z ahead,
// in metres from the eye. The projector's own axes are x along the forearm to
// the hand, y the reader's up, z out of its face (see tools/blender/explorer/projector.py).

const V = THREE.Vector3, Q = THREE.Quaternion;
const { clamp, lerp, smoothstep } = THREE.MathUtils;
const X = new V(1, 0, 0), Y = new V(0, 1, 0), Z = new V(0, 0, 1);
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
// quick to set out, slow to arrive; the more so the larger w
const glide = (t, w) => { const x = 1 - (1 - clamp(t, 0, 1)) ** w; return x * x * (3 - 2 * x); };

// Up before the eyes, the forearm across the foot of what they see and the glass in
// the middle of it: the middle of the face, and the way the forearm goes. Its face is
// turned up a little past the eyes, so that the tube on it looks at the picture.
const BARREL = DEVICE.aim.clone().multiplyScalar(DEVICE.travel).applyQuaternion(DEVICE.turn);
const HELD = new V(-.026, -.150, -.325), ALONG = new V(.93, .05, -.30).normalize(), ROLL = .42;
// Seen from outside there is no picture frame to keep to: before the chest,
// with the elbow down, and the head bowed to it by so much.
const HELD_LOW = new V(-.055, -.185, -.290), ALONG_LOW = new V(.84, .25, -.48).normalize(), BOW = .40;
// When each joint sets out and is there, of the whole way: the shoulder first and
// the hand last, and down again with the hand let go before the arm follows.
const PARTS = [[0, .92], [.02, .96], [.10, 1], [.24, 1]], BACK = [[.02, .94], [0, 1], [.06, .92], [0, .70]];
const UP = .58, DOWN = .44;                       // seconds
const way = (i, x, open) => {
  const [a, b] = (open ? PARTS : BACK)[i];
  return open ? glide((x - a) / (b - a), 1.9) : 1 - glide((1 - x - a) / (b - a), 1.35);
};

// The picture stands clear before the eyes; from the glass, with the arm at rest there.
const PICTURE = new V(0, .034, -.47);
// The right forefinger comes to a point of it from below on the right, or, low
// down where the left arm is, from beside it; on the far right from under it, so that
// the rows of a list can be read past the hand. Which way its back is, and where
// the elbow hangs.
const FROM_BELOW = new V(-.50, .46, -.73).normalize(), FROM_UNDER = new V(-.13, .74, -.66).normalize(), FROM_ASIDE = new V(-.84, .02, -.54).normalize();
const PALM = new V(.42, .66, .62), ELBOW = new V(.62, -1, .10), ELBOW_OUT = new V(1, -.34, .10);
const SHY = .006;                                 // metres short of the point, till it is pressed

export class Wrist {
  constructor() {
    this.amount = 0;
    this.frame = new THREE.Matrix4();
    this.picture = new THREE.Matrix4();           // from the frame to the middle of the picture, square to the eyes
    this.lit = 0;                                 // whoever draws the picture says how much,
    this.tint = new THREE.Color(.66, .85, 1);     // and what colour falls from it on the suit
    this.raise = [0, 1].map(() => ({ on: [0, 0, 0, 0], elbow: new V(), wrist: new V(), back: new V(), hand: new Q() }));
    this.reset();
    pictured(this.picture, HELD, ALONG);
  }

  reset(body) {
    this.awake = false;
    this.amount = this.along = this.pace = 0;
    this.open = false;
    this.parts = PARTS.map(() => ({ x: 0, v: 0, off: 0 }));
    this.drawn = 0;
    this.lag = new V();
    this.looked = null;
    this.point = { x: 0, v: 0, going: [0, 1, 2].map(() => ({ x: 0, v: 0 })), press: 0 };
    this.eyes = null;
    for (const r of this.raise) r.on.fill(0);
    if (!body) return;
    body.rig.barrel.copy(BARREL).negate();
    this.lit = body.light.lit.value = 0;
    body.light.beam.value.set(0, 0, 0, 0);
  }

  /** What the player asks for; false when there is nothing to do. */
  ask(dt, wrist, body) {
    const open = !!wrist?.open;
    if (!open && !this.awake) return false;
    this.awake = true;
    // where the finger goes is kept as the eyes have it, and so goes with them
    const touch = open && wrist.touch && this.eyes && body.hands.finger ? _a.copy(wrist.touch).applyMatrix4(_m.copy(this.eyes).invert()) : null;
    if (touch && this.point.x < .01) this.point.going.forEach((s, k) => { s.x = touch.getComponent(k); s.v = 0; });
    this.pressing = open ? clamp(Number(wrist.press) || 0, 0, 1) : 0;
    if (open !== this.open) {
      // It may turn back anywhere: to the place on the other way where the arm is
      // as far, and what each joint is off that it loses as it goes.
      const at = this.parts.map((p, i) => way(i, this.along, this.open) + p.off), far = at.reduce((a, b) => a + b);
      let lo = 0, hi = 1;
      for (let k = 0; k < 16; k++) { const x = (lo + hi) / 2; if (at.reduce((a, _, i) => a + way(i, x, open), 0) < far) lo = x; else hi = x; }
      this.along = far < 1e-6 ? 0 : far > at.length - 1e-6 ? 1 : (lo + hi) / 2;
      this.parts.forEach((p, i) => { p.off = at[i] - way(i, this.along, open); });
      this.open = open;
    }
    // One hand on a clock that has weight.
    const to = open ? 1 : 0, rate = this.along < to ? 1 / UP : this.along > to ? -1 / DOWN : 0;
    for (let left = dt; left > 1e-6; left -= .008) {
      const h = Math.min(left, .008);
      this.pace += (rate - this.pace) * ease(this.pace * rate < 0 ? 11 : 30, h);
      this.along = clamp(this.along + this.pace * h, 0, 1);
      if (this.along === to) this.pace = 0;
      this.parts.forEach((p, i) => {
        p.off -= p.off * ease(12, h);
        spring(p, way(i, this.along, open) + p.off, 36, .78, h);
      });
      const w = this.point;
      spring(w, touch && this.along > .8 ? 1 : 0, touch ? 15 : 12, .9, h);
      if (touch) w.going.forEach((s, k) => spring(s, touch.getComponent(k), 50, .95, h));
      w.press += (this.pressing - w.press) * ease(38, h);
      this.drawn += ((this.along > .72 ? 1 : 0) - this.drawn) * ease(this.along > .72 ? 11 : 20, h);
    }
    const near = this.parts.every((p) => Math.abs(p.x - to) < .004 && Math.abs(p.v) < .08);
    if (this.along === to && near) this.parts.forEach((p) => { p.x += (to - p.x) * ease(20, dt); });
    this.amount = this.along === 1 && near ? 1 : clamp((this.parts[0].x + this.parts[1].x + this.parts[2].x + this.parts[3].x) / 4, 0, .999);
    if (!open && this.along === 0 && this.point.x < .002 && this.parts.every((p) => Math.abs(p.x) < .0012 && Math.abs(p.v) < .05)) { this.reset(body); return false; }
    return true;
  }

  /** The back and the head give a hand with it. */
  posture(pose, body) {
    const s = clamp(this.parts[0].x, 0, 1.05), p = clamp(this.point.x, 0, 1);
    // out of a crouch the back comes up; the left shoulder goes ahead
    const up = Math.max(0, body.lean - .26) * .42 * s;
    pose.waistQ.multiply(turned(_q, .012 * s - up * .5, -.05 * s + .03 * p));
    pose.chestQ.multiply(turned(_q, .020 * s - up * .5, -.10 * s + .08 * p, -.02 * s));
    const h = clamp(this.parts[1].x, 0, 1);
    if (body.external) {
      pose.headQ.multiply(turned(_q, .40 * h, .07 * h, .05 * h));
      pose.chestQ.multiply(turned(_q, .05 * h));
    }
    pose.curl[0] = lerp(pose.curl[0], body.external ? 1 : .72, h);
    pose.curl[1] = lerp(pose.curl[1], .5, p);
  }

  /** Where both arms have to be; the rig takes them there joint by joint. */
  aim(pose, body, origin, { pitch, yaw, eye, ahead = 0, fov, dt, head = null }) {
    const { external } = body, g = body.gait, t = body.time;
    const view = _view.setFromAxisAngle(Y, yaw);
    if (external) {
      // no eye of anyone's is there: before the helmet, and lower
      spine(pose, _eye).add(pose.pelvis).add(_a.set(0, .107, -.125)).applyQuaternion(view).add(origin);
      view.multiply(_q.setFromAxisAngle(X, clamp(pitch, -.55, .45) * .35 - BOW));
    } else if (head) {
      // (whoever says how the body lies or sits says where its eyes are)
      _eye.copy(head.eye); view.copy(head.turn);
    } else {
      // as main.js moves the camera with the stride
      const bob = .013 * body.wMove * (1 - body.wSlide) * (1 - body.wAir) * body.rise;
      _eye.set(0, eye + bob, ahead);      // (in a seat the eyes are before what the body is told from)
      view.multiply(_q.setFromAxisAngle(X, clamp(pitch, -1.2, 1.2)));
    }
    // The arm comes after the eyes by a hair, and breathes.
    if (dt > 0) {
      if (this.looked) { _q.copy(this.looked).invert().multiply(view); _b.set(_q.y, -_q.x, 0).multiplyScalar(2 / dt * .022).clampLength(0, .022); } else _b.set(0, 0, 0);
      this.lag.lerp(_b, ease(14, dt));
      (this.looked ||= new Q()).copy(view);
    }
    const walk = g.moving * (1 - body.wAir), p = g.phase * TAU;
    const wide = external ? 1 : Math.tan(clamp(fov, 40, 100) * Math.PI / 360) / .6009;
    const at = _c.copy(external ? HELD_LOW : HELD);
    at.y *= lerp(1, wide, .45); at.x *= lerp(1, wide, .35);
    if (!this.restsAt || !this.restsAt.equals(at)) pictured(this.picture, (this.restsAt ||= new V()).copy(at), external ? ALONG_LOW : ALONG);
    at.x += .0012 * Math.sin(t * .83) + .0022 * walk * Math.cos(p) + this.lag.x * .315;
    at.y += .0016 * Math.sin(t * 1.55) + .0020 * walk * Math.cos(2 * p - .9) + this.lag.y * .315;
    at.z += .0010 * Math.sin(t * 1.55 + 1);
    const r = this.raise[0];
    const along = _d.copy(external ? ALONG_LOW : ALONG).applyAxisAngle(Z, .006 * Math.sin(t * 1.55 - .6) + .008 * walk * Math.cos(p - .4)).normalize();
    const { out, axis } = held(at, along);
    r.elbow.copy(axis).addScaledVector(along, DEVICE.at.y);
    r.wrist.copy(r.elbow).addScaledVector(along, REST.fore);
    r.back.copy(out);
    // a loose hand, let down a little out of the picture's way
    const aside = _s.crossVectors(along, out);     // toward the thumb
    const loose = external ? .02 : .28;
    _a.copy(along).addScaledVector(out, -loose).addScaledVector(aside, external ? .10 : .20).normalize();
    handTurn(r.hand, _a, _b.copy(out).addScaledVector(along, loose));
    r.hand.premultiply(view);
    r.back.applyQuaternion(view);
    for (const v of [r.elbow, r.wrist]) v.applyQuaternion(view).add(_eye);
    this.parts.forEach((part, i) => { r.on[i] = part.x; });
    body.rig.barrel.copy(BARREL).multiplyScalar(this.drawn - 1);
    _eyes.compose(_eye, view, _one);
    if (this.point.x > .001) this.finger(body, view, r); else this.raise[1].on.fill(0);
  }

  /** The right hand, with the tip of its forefinger at the point. */
  finger(body, view, left) {
    const { point } = this, r = this.raise[1], { tip, along } = body.hands.finger;
    const to = _a.set(point.going[0].x, point.going[1].x, point.going[2].x);
    const low = smoothstep(-to.y, -.03, .075);
    const toward = _b.copy(FROM_BELOW).lerp(FROM_UNDER, smoothstep(to.x, .05, .13)).lerp(FROM_ASIDE, low * (1 - smoothstep(to.x, .07, .13))).normalize();
    // clear of the left hand and what is on that arm, which it may have to go over
    const e = _c.copy(left.elbow).sub(_eye).applyQuaternion(_q.copy(view).invert()), f = _d.copy(left.wrist).sub(_eye).applyQuaternion(_q).sub(e);
    const reach = f.length(); f.divideScalar(reach);
    for (let k = 0; k < 4; k++) {
      const palm = _n.copy(to).addScaledVector(toward, -.135).sub(e), s = clamp(palm.dot(f), .05, reach + .10);
      const near = palm.addScaledVector(f, -s).length();
      toward.y -= Math.max(0, .148 - near) * 2.2;
      toward.normalize();
    }
    const back = _n.copy(PALM); back.x += .3 * low; back.applyQuaternion(view);
    const go = _p.copy(toward).applyQuaternion(view);
    handTurn(r.hand, go, back).multiply(_q.setFromUnitVectors(along, _s.set(0, 0, -1)));
    r.wrist.copy(to).applyQuaternion(view).add(_eye).addScaledVector(go, -SHY * (1 - 1.15 * point.press)).sub(_s.copy(tip).applyQuaternion(r.hand));
    // the elbow where the shoulder lets it be
    const from = body.rig.at.socket[1], line = _s.subVectors(r.wrist, from), far = Math.min(line.length(), REST.upper + REST.fore - .004);
    line.normalize();
    const u = (REST.upper ** 2 - REST.fore ** 2 + far * far) / (2 * far), out = Math.sqrt(Math.max(0, REST.upper ** 2 - u * u));
    const hang = _n.copy(ELBOW).lerp(ELBOW_OUT, low).applyAxisAngle(Y, body._view.yaw).addScaledVector(line, -_n.dot(line)).normalize();
    r.elbow.copy(from).addScaledVector(line, u).addScaledVector(hang, out);
    r.back = null;
    const x = clamp(point.x, 0, 1.02);
    r.on[0] = x; r.on[1] = x; r.on[2] = r.on[3] = x * x * (3 - 2 * Math.min(x, 1));
  }

  /** After the bones are laid: where the picture stands. */
  settle(body) {
    const { light } = body;
    light.lit.value = this.lit;
    light.tint.value.copy(this.tint);
    const m = _m.copy(body.rig.bones[CUFF].matrix).multiply(_l.compose(DEVICE.at, DEVICE.turn, _one));
    _a.copy(DEVICE.lens).addScaledVector(DEVICE.aim, -DEVICE.travel * (1 - this.drawn));
    (this.eyes ||= new THREE.Matrix4()).multiplyMatrices(body.root.matrixWorld, _eyes);
    this.frame.multiplyMatrices(body.root.matrixWorld, m.multiply(_l.makeTranslation(_a.x, _a.y, _a.z)));
    _a.setFromMatrixPosition(_m.multiplyMatrices(this.frame, this.picture));
    light.beam.value.set(_a.x, _a.y, _a.z, this.lit * smoothstep(this.amount, .5, 1));
  }
}

/** The face to the eye, as far as the forearm lets it turn, and a little up from there; and the arm's axis under it. */
function held(at, along) {
  const out = _n.copy(at).negate().normalize().addScaledVector(along, at.dot(along) / at.length()).normalize().applyAxisAngle(along, -ROLL);
  return { out, along, axis: _p.copy(at).addScaledVector(out, -DEVICE.face) };
}

/** From the frame to the middle of the picture, with the arm at rest there and nothing moving. */
function pictured(into, at, along) {
  const { out, axis } = held(at, along), side = _s.copy(out).cross(along);
  return into.makeBasis(_a.copy(out).negate(), _b.copy(along).negate(), side).setPosition(axis)
    .multiply(_m.compose(_none, DEVICE.turn, _one)).multiply(_m.makeTranslation(DEVICE.lens.x, DEVICE.lens.y, DEVICE.lens.z)).invert()
    .multiply(_m.makeTranslation(PICTURE.x, PICTURE.y, PICTURE.z));
}

function spring(s, to, k, damp, h) {
  s.v += (k * k * (to - s.x) - 2 * damp * k * s.v) * h;
  s.x += s.v * h;
}

const _a = new V(), _b = new V(), _c = new V(), _d = new V(), _n = new V(), _p = new V(), _s = new V(), _eye = new V(), _one = new V(1, 1, 1), _none = new V();
const _q = new Q(), _view = new Q(), _m = new THREE.Matrix4(), _l = new THREE.Matrix4(), _eyes = new THREE.Matrix4();
