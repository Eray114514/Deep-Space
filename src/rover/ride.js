// Somebody aboard ARGALI: climbing in and out, the look from the seat and the
// look from behind, and what the controls ask of the machine. It borrows the
// walker's eye (WalkControls), so all that follows the walker follows the driver.
import * as THREE from 'three';
import { movementIntent } from '../locomotion.js';
import { pad } from '../pad-state.js';
import { EYE } from './seat.js';

const { clamp, lerp, smoothstep, smootherstep, damp } = THREE.MathUtils;
const CAB_PITCH = -.17;                         // the look from the seat takes in the wheel and the instruments
const IN = 2.1, OUT = 1.7;                      // seconds to climb in, and out
const SAT = 1.62, TAKES = .78, LETS = .42;      // when one is down in the seat, how long a hand is on its way to the wheel, and how soon it is off it
const STAND = { x: 2.35, z: -.62 };             // where one stands at a door
const CLEAR = .42;                              // the eyes come no nearer to the ground than this on their way out
const AWAY = { nearest: .6, furthest: 2.6, notch: .0012, detent: .045 };   // the wheel of the mouse, as shares of the usual distance
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const V = THREE.Vector3, Q = THREE.Quaternion;
const _p = new V(), _d = new V(), _u = new V(), _e = new V(), _n = new V(), _r = new V(), _q = new Q(), _q2 = new Q(), _m = new THREE.Matrix4();
const UP = new V(0, 1, 0), RIGHT = new V(1, 0, 0);

export class Ride {
  constructor(walk) {
    this.walk = walk;
    this.stage = null;                          // null | 'in' | 'drive' | 'out'
    this.t = 0;
    this.side = 1;
    this.view = 'cab';
    this.off = 0; this.idle = 0; this.told = 0;
    this.trail = 0; this.pivot = new V(); this.reach = 8.6; this.level = new Q(); this.speedWas = 0; this.surge = 0;
    this.from = { local: new V(), quat: new Q() };
    this.fov = 0;
    this.zoom = this.zoomTo = 1;                // how far behind, over the usual
  }

  get aboard() { return this.stage !== null; }
  /** How far the door they use stands open. */
  get door() {
    if (this.stage === 'in') return smootherstep(this.t, 0, .75) * (1 - smootherstep(this.t, 1.35, IN + .25));
    if (this.stage === 'out') return smootherstep(this.t, 0, .7);
    return this.stage === 'drive' ? 1 - smootherstep(this.t, IN - 1.35, IN - .6 + .25) : 0;
  }

  /** Whether there is a body to be seen in the seat: on the way in from when it is all but there. */
  get seated() { return this.stage === 'drive' || this.stage === 'in' && this.t > SAT || this.stage === 'out' && this.t < .52; }
  /** How far a hand has got from the lap to the wheel; the one at the door side goes a little later. */
  hold(right) {
    const late = (right === this.side > 0 ? .13 : 0);
    if (this.stage === 'out') return 1 - smoothstep(this.t, late * .4, LETS);
    return clamp(((this.stage === 'in' ? this.t : this.t + IN) - SAT - late) / TAKES, 0, 1);
  }

  board(side, hull) {
    this.stage = 'in'; this.t = 0; this.side = side;
    this.from.local.copy(this.walk.posLocal); this.from.quat.copy(this.walk.quat);
    this.level.copy(hull.quat);
    this.walk.hSpeed.set(0, 0, 0);
  }

  /** By the door at `side`; or, when it lies on its side or its roof, out to the place `to` beside it (planet-local). */
  leave(side, z = STAND.z, to = null) {
    if (this.stage !== 'drive') return;
    this.stage = 'out'; this.t = 0; this.side = side; this.exitZ = z; this.over = to && to.clone();
    this.from.local.copy(this.walk.posLocal); this.from.quat.copy(this.walk.quat);
  }

  toggle() { this.view = this.view === 'cab' ? 'chase' : 'cab'; this.settle(); return this.view; }
  /** The wheel turned by `delta` (pixels): nearer or further, from behind. The usual distance holds it a little. */
  stretch(delta) {
    const was = this.zoomTo, { nearest, furthest, notch, detent } = AWAY;
    let to = clamp(was * Math.exp(clamp(delta, -240, 240) * notch), nearest, furthest);
    if (was > 1 && to <= 1 + detent || was < 1 && to >= 1 - detent) to = 1;
    this.zoomTo = to;
  }

  settle() { this.fresh = true; this.off = 0; this.idle = 9; this.walk.pitch = this.view === 'cab' ? CAB_PITCH : -.17; this.told = this.walk.yaw; }

  /** What the player asks for, into `input`. */
  command(keys, input) {
    if (this.stage !== 'drive') { input.throttle = 0; input.steer = 0; input.brake = 1; input.hand = true; input.boost = false; return; }
    const want = movementIntent(keys), pedal = pad.active && pad.context === 'rover' ? pad.pedal : 0;
    if (Math.abs(pedal) > .04) want.forward = pedal;   // (a trigger has the say over the stick it steers with)
    input.throttle = clamp(want.forward, -1, 1);
    input.steer = clamp(want.side, -1, 1);
    input.boost = (want.run || !!keys.MouseRight) && want.forward > .3;
    input.brake = keys.Space ? .75 : 0;
    input.hand = !!keys.Space || (!input.throttle && this.crawl);
  }

  /**
   * hull: { local, quat (planet-local), speed, height(local) -> metres over the ground, ground(local) -> its radius };
   * Moves the walker's eye. Returns 'left' in the frame they stand on the ground again.
   */
  update(dt, hull) {
    const { walk, side } = this;
    this.t += dt;
    this.crawl = Math.abs(hull.speed) < .35;
    if (this.stage === 'in') {
      const k = smootherstep(this.t, .25, 1.0), climb = smootherstep(this.t, .8, IN - .1);
      this.at(hull, _p.set(side * STAND.x, 1.9, STAND.z), _d);
      walk.posLocal.copy(this.from.local).lerp(_d, k);
      // up over the sill, under the raised door, down into the seat
      const x = lerp(side * STAND.x, EYE.x, climb), y = lerp(1.9, EYE.y, climb) + .12 * Math.sin(climb * Math.PI) - .10 * smoothstep(climb, .3, .8) * (1 - smoothstep(climb, .8, 1)), z = lerp(STAND.z, EYE.z, climb);
      this.at(hull, _p.set(x, y, z), _e);
      walk.posLocal.lerp(_e, smoothstep(climb, 0, .08));
      // first at the seat, then out of the windscreen
      _q.setFromUnitVectors(_n.set(0, 0, -1), _r.set(-side * .92, -.18, -.35).normalize()).premultiply(hull.quat);
      this.upright(_q, _u.copy(hull.local).normalize());
      walk.quat.copy(this.from.quat).slerp(_q, smootherstep(this.t, .1, .95)).slerp(_q2.copy(hull.quat).multiply(_q.setFromAxisAngle(RIGHT, CAB_PITCH)), smootherstep(climb, .25, 1));
      this.tell(walk.quat);
      if (this.t >= IN) { this.stage = 'drive'; this.t = 0; this.view = this.asked ?? 'cab'; this.settle(); }
      return null;
    }
    if (this.stage === 'out') {
      const climb = smootherstep(this.t, .45, OUT - .1);
      if (this.over) _d.copy(this.over); else this.at(hull, _p.set(side * STAND.x, 0, this.exitZ), _d);
      _u.copy(_d).normalize();
      _d.copy(_u).multiplyScalar(walk.eyeRadiusAt(hull.planet, _u));
      if (this.over) {
        // Where the doors are is no way out now: from the seat straight to where one will stand.
        walk.posLocal.copy(this.from.local).lerp(_d, climb).addScaledVector(_u, .35 * Math.sin(climb * Math.PI));
        _r.copy(hull.local).sub(_d).projectOnPlane(_u).normalize();   // (and a look back at what one has done)
      } else {
        this.at(hull, _p.set(lerp(EYE.x, side * 1.6, smoothstep(climb, 0, .6)), EYE.y + .1 * Math.sin(climb * Math.PI), EYE.z), _e);
        walk.posLocal.copy(this.view === 'cab' ? _e : this.from.local).lerp(_e, this.view === 'cab' ? 1 : smootherstep(this.t, 0, .6)).lerp(_d, smoothstep(climb, .35, 1));
        _r.set(side * .9, 0, -.45).applyQuaternion(hull.quat).projectOnPlane(_u).normalize();
      }
      const under = CLEAR - hull.height(walk.posLocal);
      if (under > 0) walk.posLocal.addScaledVector(_u, under);
      this.look(_r, _u, _q);
      walk.quat.copy(this.from.quat).slerp(_q, smootherstep(this.t, .1, OUT - .2));
      this.tell(walk.quat);
      if (this.t < OUT) return null;
      this.stage = null;
      walk.enter(hull.planet, _d.clone(), _r.clone());
      return 'left';
    }
    // the mouse has turned the walker since: that much the look goes aside of the way ahead
    const turned = wrap(walk.yaw - this.told);
    if (Math.abs(turned) > 1e-5) { this.off = wrap(this.off + turned); this.idle = 0; } else this.idle += dt;
    this.surge += ((hull.speed - this.speedWas) / Math.max(dt, 1e-3) - this.surge) * Math.min(1, dt * 5);
    this.speedWas = hull.speed;
    _u.copy(hull.local).normalize();
    if (this.view === 'cab') {
      if (this.idle > 2.2 && Math.abs(hull.speed) > 3) { this.off = damp(this.off, 0, 2.2, dt); }
      this.off = clamp(this.off, -2.3, 2.3);
      walk.pitch = clamp(walk.pitch, -1.05, .9);
      // the neck takes the worst of the jolts
      if (this.fresh) this.level.copy(hull.quat); else this.level.slerp(hull.quat, 1 - Math.exp(-dt * 13));
      _p.copy(EYE);
      _p.x += .07 * Math.sin(this.off); _p.z += .03 * (1 - Math.cos(this.off)) + clamp(this.surge * .0035, -.03, .035);
      this.at(hull, _p, walk.posLocal);
      walk.quat.copy(this.level).multiply(_q.setFromAxisAngle(UP, -this.off)).multiply(_q2.setFromAxisAngle(RIGHT, walk.pitch));
      this.fresh = false;
      this.fov = 0;
      this.tell(walk.quat, true);
      return null;
    }
    // from behind: over the way it is going, never through the ground
    if (this.idle > 1.3 && Math.abs(hull.speed) > 2) { const k = Math.min(1, (this.idle - 1.3) * .8); this.off = damp(this.off, 0, 1.9 * k, dt); walk.pitch = damp(walk.pitch, -.17, .9 * k, dt); }
    walk.pitch = clamp(walk.pitch, -1.2, .75);
    walk.frame(_u, _e, _n);
    _d.set(0, 0, -1).applyQuaternion(hull.quat);
    const heading = Math.atan2(_d.dot(_e), _d.dot(_n));
    if (this.fresh) { this.trail = heading; this.pivot.copy(hull.local); }
    this.trail = wrap(this.trail + wrap(heading - this.trail) * (1 - Math.exp(-dt * (hull.speed < -.5 ? 1.2 : 3.6))));
    // what the springs do to the hull is seen on the hull, not on the picture
    const rise = _p.copy(hull.local).sub(this.pivot).dot(_u);
    this.pivot.copy(hull.local).addScaledVector(_u, -rise * Math.exp(-dt * 7));
    const yaw = this.trail + this.off, cp = Math.cos(walk.pitch), ahead = _d.copy(_n).multiplyScalar(Math.cos(yaw) * cp).addScaledVector(_e, Math.sin(yaw) * cp).addScaledVector(_u, Math.sin(walk.pitch));
    const zoom = this.fresh ? this.zoomTo : damp(this.zoom, this.zoomTo, 14, dt);
    this.reach *= zoom / this.zoom; this.zoom = zoom;
    const want = (8.3 + Math.min(2.4, Math.abs(hull.speed) * .075)) * zoom + clamp(this.surge * .09, -.5, .8);
    const root = _r.copy(this.pivot).addScaledVector(_u, 1.95);
    let free = want;
    for (let s = 1.6; s <= want + .01; s += .85) if (hull.height(_p.copy(root).addScaledVector(ahead, -s)) < .45) { free = Math.max(3.6, s - .85); break; }
    this.reach = this.fresh ? free : free < this.reach ? damp(this.reach, free, 14, dt) : damp(this.reach, free, 2.4, dt);
    walk.posLocal.copy(root).addScaledVector(ahead, -this.reach);
    const over = hull.height(walk.posLocal);
    if (over < .55) walk.posLocal.addScaledVector(_u, .55 - over);
    this.look(ahead, _u, walk.quat);
    this.fresh = false;
    this.fov = Math.min(9, Math.abs(hull.speed) * .27);
    walk.yaw = yaw; this.told = yaw;
    return null;
  }

  at(hull, place, out) { return out.copy(place).applyQuaternion(hull.quat).add(hull.local); }

  look(dir, up, out) {
    const x = _look.crossVectors(dir, up).normalize(), y = _up.crossVectors(x, dir).normalize();
    return out.setFromRotationMatrix(_m.makeBasis(x, y, _back.copy(dir).negate()));
  }
  upright(q, up) { _dir.set(0, 0, -1).applyQuaternion(q); return this.look(_dir, up, q); }

  /** The walker's own angles, for the compass and for whoever asks where they look. */
  tell(quat, keep = false) {
    const { walk } = this;
    walk.frame(_up.copy(walk.posLocal).normalize(), _look, _back);
    _dir.set(0, 0, -1).applyQuaternion(quat);
    walk.yaw = this.told = Math.atan2(_dir.dot(_look), _dir.dot(_back));
    if (!keep) walk.pitch = Math.asin(clamp(_dir.dot(_up), -1, 1));
    walk.vR = 0; walk.grounded = true; walk.running = false;
    walk.hSpeed.set(0, 0, 0);
  }
}
const _look = new V(), _up = new V(), _back = new V(), _dir = new V();
