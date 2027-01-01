import * as THREE from 'three';
import { Pose, REST } from '../surface/explorer/rig.js';
import { turned, spine, chestTurn, handTurn } from '../surface/explorer/posture.js';

// How somebody hangs in a suit where nothing pulls on them. Let go of, hips and knees half
// bend, and the arms drift up before the chest. Pushed by the pack, which thrusts along the
// back, the body lies down along its way with the legs in line behind. Every limb is late:
// it stays where it was while the trunk is moved, comes after, and goes a little past.
// All about the eye, which is the origin: x to the right, y up the back, z behind.

const V = THREE.Vector3, Q = THREE.Quaternion, { lerp, clamp } = THREE.MathUtils;
const X = new V(1, 0, 0), Y = new V(0, 1, 0), Z = new V(0, 0, 1);
const BALL = new V(0, -.10, .11);                  // what the helmet turns on, from the eye
const ARM = (REST.upper + REST.fore) * .985;
const LIE = 1.18;                                  // how far over it lies at a full push ahead

const hand = () => ({ w: 1, p: new V(), q: new Q(), pole: new V(), curl: 0 });
const _a = new V(), _b = new V(), _c = new V(), _d = new V(), _q = new Q(), _r = new Q(), _chest = new Q(), _at = new V();

/** Follows its goal like a weight on a soft spring. */
class Late {
  constructor(quick, damping) { this.k = quick * quick; this.d = 2 * quick * damping; this.x = new V(); this.v = new V(); }
  reset() { this.x.setScalar(0); this.v.setScalar(0); }
  step(goal, dt) {
    for (let left = dt; left > 1e-5; left -= .02) {
      const h = Math.min(left, .02);
      this.v.addScaledVector(_a.subVectors(goal, this.x), this.k * h).multiplyScalar(1 / (1 + this.d * h));
      this.x.addScaledVector(this.v, h);
    }
    return this.x;
  }
}

export class Floater {
  constructor() {
    this.pose = new Pose();
    this.grips = [hand(), hand()];
    this.arms = new Late(4.2, .48); this.legs = new Late(2.7, .42); this.lie = new Late(2.4, .85);
    this.time = 0; this.seen = 1;
  }

  reset() { this.arms.reset(); this.legs.reset(); this.lie.reset(); this.time = 0; }

  /** push: what the pack gives, of its most, in the body's axes; way: how it moves, of its
      fastest, in the same; spin: how the body turns, radians a second; stand: 1 while it still
      stands on the ramp or comes back to it, 0 afloat. */
  update(dt, { push, way, spin, stand = 0, external = false }) {
    const { pose, grips } = this, t = this.time += dt, afloat = 1 - stand;
    // Ahead it lies down for as long as it goes there, sideways and back it only leans.
    const ahead = clamp(-push.z * .55 - way.z * .75, -.35, 1);
    const lie = this.lie.step(_b.set(ahead, clamp(push.x * .5 + way.x * .3, -1, 1), clamp(push.y * .6 + way.y * .4, -1, 1)), dt), go = clamp(lie.x, 0, 1);
    // (the one who looks out of the helmet has the hands a little higher, where they are seen)
    this.seen += ((external ? 0 : 1) - this.seen) * (external ? 1 : 1 - Math.exp(-2 * dt)); const up = this.seen * afloat;
    const late = this.legs.step(_b.set(-push.x * .34 + spin.y * .20, -push.y * .22, -push.z * .30 - spin.x * .20), dt), loose = this.arms.step(_b.set(-push.x * .20 + spin.y * .13, -push.y * .16, -push.z * .16), dt);

    const over = afloat * (.10 + LIE * go - .22 * clamp(-lie.x, 0, 1));
    turned(pose.pelvisQ, over, -.05 * Math.sin(t * .31), (-.20 * lie.y + .02 * Math.sin(t * .43)) * afloat);
    turned(pose.waistQ, afloat * (.07 - .12 * go) + .02 * Math.sin(t * .9), late.x * .22, -.05 * lie.y);
    turned(pose.chestQ, afloat * (.09 - .20 * go), late.x * .18, -.05 * lie.y);
    pose.pelvis.copy(BALL); spine(pose, _c); pose.pelvis.sub(_c);
    chestTurn(pose, _chest);
    const chest = _at.subVectors(REST.waist, REST.pelvis).applyQuaternion(pose.pelvisQ).add(pose.pelvis)
      .add(_a.subVectors(REST.chest, REST.waist).applyQuaternion(_q.copy(pose.pelvisQ).multiply(pose.waistQ)));

    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1, idle = Math.sin(t * .62 + i * 2.1), slow = Math.sin(t * .37 + i * 1.3);
      // The right leg hangs a little further back than the left.
      const raise = afloat * lerp(.60 + (i ? -.10 : .08) + .04 * idle, .02 + .05 * side * Math.sin(t * .8), go) + late.z * (1 - .5 * go) + .12 * Math.max(0, lie.z) * afloat;
      const bend = afloat * lerp(1.02 + (i ? .12 : -.06) + .05 * slow, .26 + .05 * idle, go) + Math.max(-.15, late.z * .5 + late.y * .4);
      const out = afloat * lerp(.15, .07, go) + side * late.x * .5;
      _b.set(side * Math.sin(out), -Math.cos(raise) * Math.cos(out), -Math.sin(raise) * Math.cos(out)).multiplyScalar(REST.thigh);
      const a = raise - Math.max(.03, bend);
      _b.add(_c.set(side * Math.sin(out * .6), -Math.cos(a), -Math.sin(a)).normalize().multiplyScalar(REST.shin));
      _b.x += side * REST.hip.x; _b.y += REST.hip.y - REST.pelvis.y;
      pose.ankle[i].copy(_b).applyQuaternion(pose.pelvisQ).add(pose.pelvis);
      pose.knee[i].set(side * .22, .05, -1).applyQuaternion(pose.pelvisQ);
      const point = afloat * lerp(.42 + .06 * slow, .72, go);
      pose.foot[i].copy(pose.pelvisQ).multiply(_r.setFromAxisAngle(Y, -side * .14)).multiply(_q.setFromAxisAngle(X, a - point));
      pose.toe[i] = 0;

      // Hands: afloat before the ribs, elbows out; on the way back along the sides, a little spread
      const g = grips[i];
      _d.set(side * REST.shoulder.x, REST.shoulder.y - REST.chest.y, REST.shoulder.z - REST.chest.z).applyQuaternion(_chest).add(chest);
      _a.set(side * lerp(.13, .20, go), lerp(-.27 + .13 * up, -.47 + .16 * up, go), lerp(-.37 - .06 * up, -.02 - .30 * up, go)).lerp(_b.set(side * .13, -.53, -.03), stand);
      _a.x += (loose.x + .018 * idle + side * .10 * Math.abs(lie.y)) * afloat; _a.y += (loose.y + .022 * slow) * afloat; _a.z += (loose.z + .014 * Math.sin(t * .51 + i)) * afloat;
      _a.applyQuaternion(_chest);
      if (_a.length() > ARM) _a.setLength(ARM);
      g.p.copy(_a).add(_d);
      _b.set(-side * lerp(.42, .02, go), lerp(-.30, -1, go), lerp(-.85, -.18, go)).lerp(_c.set(0, -1, -.12), stand).applyQuaternion(_chest);
      _c.set(side * lerp(.62, 1, go), lerp(.75, .1, go), lerp(-.25, -.1, go)).applyQuaternion(_chest);
      handTurn(g.q, _b, _c);
      g.pole.set(side * lerp(.75, .55, go), lerp(-.75, -.1, go), .55).applyQuaternion(_chest);
      g.curl = lerp(.34, .22, go) + .05 * slow; g.w = 1;
      pose.curl[i] = g.curl;
    }
  }
}
