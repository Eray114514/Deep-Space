import * as THREE from 'three';
import { Pose, REST } from '../surface/explorer/rig.js';
import { turned, spine, chestTurn, handTurn } from '../surface/explorer/posture.js';
import { BEATS, step } from './opening.js';

// How the jumper lies on the air, reaches, hangs and comes down: one body for the
// view from within and from without. All about the eye, which is the origin, in
// the harness's own axes: x to the right, y up the back, z behind. The harness
// (skydive-rig.js) ties its straps to this and body.js lays the bones.

const V = THREE.Vector3, Q = THREE.Quaternion, { lerp } = THREE.MathUtils;
const X = new V(1, 0, 0), Y = new V(0, 1, 0), Z = new V(0, 0, 1);
const WRIST = .022;
export const PALM = new V(0, -.037, -.104);       // where closed fingers have a bar, from the wrist
export const RISER = .54;
const SPREAD = .048;                               // front and rear risers, either way of their middle
const ARM = (REST.upper + REST.fore) * .985;
const BALL = new V(0, -.10, .11);                  // what the helmet turns on, from the eye
// Where the suit is open at the neck and the shoulders (from the ribs; body.js has the same on foot)
const OPEN = [[0, 1.424, -.115], [-.13, 1.465, -.100], [.13, 1.465, -.100], [-.28, 1.461, -.100], [.28, 1.461, -.100]].map((p) => new V(...p).sub(REST.chest));
const HALF = .80;                                  // of the tallest picture, in radians, and a little over

const hand = () => ({ w: 1, p: new V(), q: new Q(), pole: new V(), curl: 0 });
const _a = new V(), _b = new V(), _c = new V(), _d = new V(), _q = new Q(), _r = new Q(), _chest = new Q(), _chestAt = new V();

export class Jumper {
  constructor() {
    this.pose = new Pose();
    this.grips = [hand(), hand()];                 // the wrists, for the explorer's arms
    this.palms = [new V(), new V()];
    this.pelvis = new V(); this.pelvisQ = new Q(); // the lower back, that the container is on
    this.anchors = [new V(), new V()];             // where the risers leave the shoulders
    this.links = [0, 1, 2, 3].map(() => new V());  // left front, left rear, right front, right rear
    this.rings = [new V(), new V()];               // the steering lines run through these
    this.stows = [new V(), new V()];               // where the loops wait on the rear risers
    this.mid = new V();
    this.pouch = new V();                          // the pilot chute's, under the container
    this.collar = new V();                         // the open edge of the suit, under the chin
    this.reaching = [0, 0]; this.held = [0, 0];                            // how far each hand has its loop
  }

  /**
   * `s`: pull (seconds since the hand went back, on the opening's clock, or -1),
   * torso (how far it leans ahead of hanging straight), legs (their swing ahead),
   * tuck, slow and lean (-1 to 1) in the free fall, sight (how the eye is turned, in
   * these axes), brakes, brace (feet out for the ground), buffet, time, stride (the run
   * up on the ramp), toward (the way to the bag or the wing, in these axes), external,
   * wide (of the picture, up to 1).
   */
  update(s) {
    const { pose, grips } = this, { pull, torso, tuck = 0, slow = 0, lean = 0, brace = 0, buffet = 0, time, external, wide = 1 } = s;
    const loaded = step(pull, BEATS.stretch, BEATS.stretch + .42), fall = 1 - loaded;
    const shake = (f, p) => (Math.sin(time * f + p) * .6 + Math.sin(time * f * 1.73 + p * 2.1) * .4) * buffet;
    const reach = step(pull, 0, BEATS.grip) * (1 - step(pull, BEATS.throw, BEATS.throw + .34));

    // The spine: an arch over the hips, or straight down out of the harness
    const arch = fall * (1 - .7 * tuck) * (1 - .55 * slow), twist = .10 * reach - .10 * lean * fall;
    turned(pose.pelvisQ, torso + .18 * arch, twist, -.05 * lean * fall + .012 * shake(9, 1) * fall);
    turned(pose.waistQ, -.20 * arch - .05 * loaded, 0, 0);
    turned(pose.chestQ, -.24 * arch + .05 * loaded, -twist * .6, .02 * shake(11, 4) * fall);
    const steer = (s.brakeRight || 0) - (s.brakeLeft || 0);
    pose.waistQ.multiply(_q.setFromAxisAngle(Z, -.10 * steer * loaded));
    pose.pelvis.copy(BALL);
    if (external) pose.pelvis.y -= .05 * loaded;
    spine(pose, _c); pose.pelvis.sub(_c);
    chestTurn(pose, _chest);
    const chest = _chestAt.subVectors(REST.waist, REST.pelvis).applyQuaternion(pose.pelvisQ).add(pose.pelvis)
      .add(_a.subVectors(REST.chest, REST.waist).applyQuaternion(_q.copy(pose.pelvisQ).multiply(pose.waistQ)));
    if (!external && s.sight && fall > 0) {
      // Looked down along, it hangs back until that is all below the edge of the picture.
      const edge = _a.set(0, Math.cos(HALF), -Math.sin(HALF)).applyQuaternion(s.sight); let back = 0;
      if (edge.z < -.25) for (const p of OPEN) back = Math.max(back, _b.copy(p).applyQuaternion(_chest).add(chest).dot(edge) / -edge.z);
      back = Math.min(back, .45) * fall; chest.z += back; pose.pelvis.z += back;
    }
    this.pelvis.copy(pose.pelvis); this.pelvisQ.copy(pose.pelvisQ);
    this.collar.copy(OPEN[0]).applyQuaternion(_chest).add(chest);
    const shoulder = (i, out) => out.set((i ? 1 : -1) * REST.shoulder.x, REST.shoulder.y - REST.chest.y, REST.shoulder.z - REST.chest.z).applyQuaternion(_chest).add(chest);
    for (let i = 0; i < 2; i++) this.anchors[i].set((i ? 1 : -1) * .135, .222, -.050).applyQuaternion(_chest).add(chest);
    this.pouch.set(.165, -.075, .205).applyQuaternion(pose.pelvisQ).add(pose.pelvis);

    this.#risers(s, loaded, external);
    this.#legs(s, fall, loaded, shake);

    // Arms ---------------------------------------------------------------
    const took = BEATS.toggles, up = step(pull, BEATS.stretch + .30, BEATS.stretch + .72), go = step(pull, took[0], took[0] + .40), have = step(pull, took[0] + .44, took[1]);
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1, g = grips[i], brake = (i ? s.brakeRight : s.brakeLeft) || 0;
      shoulder(i, _d);
      // spread on the air, palms down: ahead of the eye, or square beside the head
      const low = side * lean * .10, flat = slow * .05;
      if (external) _a.set(side * .46, -.115 - low * 1.2 - flat, -.10); else _a.set(side * .385 * wide, -.115 - low - flat, -.375);
      _a.x += .012 * shake(17, i * 2.4); _a.y += .020 * shake(13, i * 1.7 + 1); _a.z += .010 * shake(15, i * 3.1);
      handTurn(g.q, _b.set(-side * .10, .12 + .05 * shake(19, i), -1), _c.set(side * .10 + .10 * shake(12, i * 2), 1, .15));
      g.pole.set(side * 1, -.25, .45); g.curl = .10 + .05 * shake(8, i);
      if (tuck > 0) {
        // arms back along the sides, and the head goes down between them
        _b.copy(this.pelvis).add(_c.set(side * .30, .06, .10).applyQuaternion(pose.pelvisQ));
        if (!external) _b.lerp(_c.set(side * .40 * wide, -.33, -.18), .55);
        _a.lerp(_b, tuck); this.#turn(g, tuck, side * .2, -.35, external ? .8 : -.5, side * .8, .55, -.1); g.curl = lerp(g.curl, .30, tuck);
      }
      if (s.stride !== undefined && s.stride < .001 + 1.05) this.#leap(s.stride, side, _a, g);
      if (reach > 0 || (i && pull >= 0 && pull < BEATS.stretch)) {
        if (i) {
          // back to the pouch, close on the handle, haul it out to the side and let go
          const pulled = step(pull, BEATS.grip + .03, BEATS.throw);
          _b.copy(this.pouch).add(_c.set(.015, .0, .03));
          _c.copy(_d).add(_q3.set(.54, -.02, external ? .02 : -.16));
          _b.lerp(_c, pulled); _b.y += .10 * Math.sin(Math.PI * pulled); _b.x += .10 * Math.sin(Math.PI * step(pull, 0, BEATS.grip));
          _a.lerp(_b, reach);
          const w = reach * (1 - pulled);
          this.#turn(g, w, -.35, -.55, .75, .85, .25, .45);
          this.#turn(g, reach * pulled, .95, .10, -.30, .10, .95, .25);
          g.pole.lerp(_b.set(.7, .5, .7), reach * (1 - .7 * pulled));
          g.curl = lerp(g.curl, pull < BEATS.throw ? step(pull, BEATS.grip - .10, BEATS.grip) : 1 - step(pull, BEATS.throw, BEATS.throw + .05), reach);
        } else {
          // the other arm goes out ahead, or the reach would roll the whole body over
          _a.lerp(_b.set(-.20 * wide, .03, -.50), reach * .8);
        }
      }
      if (loaded > 0) {
        // the blow throws the arms down and ahead; then they go up to the risers
        const flung = step(pull, BEATS.stretch, BEATS.stretch + .14) * (1 - up);
        _a.lerp(_b.copy(_d).add(external ? _c.set(side * .13, -.33, -.38) : _c.set(side * .12, -.02, -.50)), flung); this.#turn(g, flung, -side * .05, -.55, -.85, side * .5, .7, -.4);
        g.curl = lerp(g.curl, .25, flung);
        if (up > 0) {
          _b.lerpVectors(this.anchors[i], this.links[i * 2 + 1], .52);
          _c.set(-side * .50, .80, -.35);
          handTurn(_q, _c, _q3.set(side * .75, .15, .65)); _r.copy(_q);
          _b.sub(_c.copy(PALM).applyQuaternion(_q));
          _a.lerp(_b, up); g.q.slerp(_r, up); g.pole.lerp(_b.set(side * .8, -1, .35), up); g.curl = lerp(g.curl, .90, up);
        }
        if (go > 0) {
          // over to the loop on its stow, then down with it to where the wing flies
          const b = brake * have;
          this.#loop(_q, side, 0);
          _b.copy(this.stows[i]).sub(_c.copy(PALM).applyQuaternion(_q));
          _a.lerp(_b, go); _a.z -= .07 * Math.sin(Math.PI * go); g.q.slerp(_q, go);
          if (have > 0) {
            this.#loop(_q, side, b);
            if (external) _b.set(side * lerp(.250, .285, b), lerp(.105, -.60, b), lerp(-.150, -.06, b)); else _b.set(side * lerp(.275, .285, b) * wide, lerp(.045, -.365, b), lerp(-.385, -.41, b));
            _b.x += side * .035 * Math.sin(Math.PI * b); _b.z -= .075 * Math.sin(Math.PI * b);
            _b.y += .006 * shake(7, i * 2) + .010 * Math.sin(time * 1.3 + i * 2) * (1 - b);
            _b.sub(_c.copy(PALM).applyQuaternion(_q));
            _a.lerp(_b, have); g.q.slerp(_q, have); g.pole.lerp(_b.set(side * lerp(.75, .9, b), -1, lerp(.35, .9, b)), have);
          }
          g.curl = lerp(g.curl, lerp(.25, 1, step(pull, took[0] + .34, took[0] + .46)), go);
        }
      }
      this.held[i] = have > 0 ? 1 : 0; this.reaching[i] = step(pull, took[0] + .16, took[0] + .42);
      // (no further than the arm goes, and the elbow never quite straight)
      _b.subVectors(_a, _d); const l = _b.length();
      if (l > ARM) _a.copy(_d).addScaledVector(_b, ARM / l);
      g.p.copy(_a);
      g.w = 1;
      this.palms[i].copy(PALM).applyQuaternion(g.q).add(g.p);
      pose.curl[i] = g.curl;
    }
  }

  // Which way the fist lies on a steering loop: overhead, or pushed down past the hip.
  #loop(out, side, b) {
    const a = b * 1.25;
    return handTurn(out, _u.set(-side * .12, Math.cos(a), -.22 - Math.sin(a)), _w.set(side * .30, .05 + Math.sin(a), Math.cos(a)));
  }
  #turn(g, w, a, b, c, d, e, f) { if (w > 0) g.q.slerp(handTurn(_s, _u.set(a, b, c), _w.set(d, e, f)), w); }

  // The run down the ramp and the leap: arms pump, are thrown ahead, and open out.
  #leap(t, side, at, g) {
    const pump = t < 0 ? Math.sin(t * 15 + (side > 0 ? Math.PI : 0)) * step(t, -.65, -.42) * (1 - step(t, -.16, 0)) : 0;
    const ahead = step(t, -.10 + .035 * side, .16 + .045 * side) * (1 - step(t, .42, 1.05)), open = step(t, .30 + .05 * side, 1.02 + .02 * side);
    const flail = Math.sin(t * 8.6 + side * 1.7) * Math.sin(Math.PI * step(t, .05, 1.05));
    at.x -= side * (.10 * (1 - open) + .13 * ahead - .03 * flail);
    at.y += -.30 * (1 - open) + .25 * ahead + .035 * flail + .05 * pump;
    at.z += .15 * (1 - open) - .10 * ahead + .08 * pump;
    g.curl = lerp(g.curl, .42, 1 - open);
  }

  #risers(s, loaded, external) {
    const { anchors, links, mid } = this, toward = _a.copy(s.toward || Y).normalize();
    // Under the wing the straps lean ahead of the face; seen from within a little more, to be in sight.
    const ahead = external ? .13 : .60;
    _b.set(0, Math.cos(ahead), -Math.sin(ahead));
    toward.lerp(_b, loaded).normalize();
    mid.addVectors(anchors[0], anchors[1]).multiplyScalar(.5).addScaledVector(toward, RISER);
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1;
      for (let k = 0; k < 2; k++) links[i * 2 + k].set(side * .175, 0, (k ? 1 : -1) * SPREAD).add(mid);
      // (sewn to the outer edge of the strap, so the line has a clear way past it)
      this.rings[i].lerpVectors(anchors[i], links[i * 2 + 1], .80).add(_c.set(side * .021, 0, 0));
      this.stows[i].lerpVectors(anchors[i], links[i * 2 + 1], .60).add(_c.set(-side * .012, 0, -.030));
    }
  }

  #legs(s, fall, loaded, shake) {
    const { pose } = this, { tuck = 0, slow = 0, lean = 0, brace = 0, time, legs = 0 } = s;
    const steer = (s.brakeRight || 0) - (s.brakeLeft || 0), flare = Math.min(s.brakeLeft || 0, s.brakeRight || 0);
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1;
      // Free: thighs in line with the back and apart, shins up in the stream; a dive shuts and straightens them.
      const thighOut = lerp(.34, .06, tuck) + .05 * slow, thighUp = lerp(-.12, .02, tuck) + .18 * slow + .10 * side * lean, shin = lerp(1.02, .22, tuck) - .35 * slow + .10 * shake(10, i * 2) + .16 * side * lean;
      // Hung: sat in the leg straps, knees apart, the feet a little behind what the body does
      const idle = .05 * Math.sin(time * 1.25 + i * 1.9), seat = lerp(.52, .10, Math.max(brace, flare * .5)) + legs + idle * (1 - brace) + (i ? .06 : 0), knee = lerp(.78, .22, brace) - .35 * Math.min(0, legs) + idle;
      const raise = thighUp * fall + seat * loaded, bend = shin * fall + Math.max(.08, knee) * loaded, out = thighOut * fall + (.13 + .05 * steer * side) * loaded;
      // thigh ahead by raise, shin back from it by bend
      _b.set(side * Math.sin(out), -Math.cos(raise) * Math.cos(out), -Math.sin(raise) * Math.cos(out)).multiplyScalar(REST.thigh);
      const a = raise - bend;
      _b.add(_c.set(side * Math.sin(out * .6), -Math.cos(a), -Math.sin(a)).normalize().multiplyScalar(REST.shin));
      _b.x += side * REST.hip.x - .10 * steer * loaded; _b.y += REST.hip.y - REST.pelvis.y;
      // hanging, the legs keep to the plumb of the harness; in the fall they go with the hips
      _q.copy(pose.pelvisQ); if (loaded > 0) _q.slerp(_r.setFromAxisAngle(X, -s.torso * .75), loaded);
      pose.ankle[i].copy(_b).applyQuaternion(_q).add(pose.pelvis);
      pose.knee[i].set(side * lerp(.25, .30, fall), .10 * loaded, -1).applyQuaternion(_q);
      // toes pointed in the stream, loose under the wing, and level for the ground
      const point = .80 * fall + lerp(.42, a - .10, brace) * loaded;
      pose.foot[i].copy(_q).multiply(_r.setFromAxisAngle(Y, -side * .16)).multiply(_s.setFromAxisAngle(X, a - point));
      pose.toe[i] = 0;
    }
  }
}
const _u = new V(), _w = new V(), _q3 = new V(), _s = new Q();
export { WRIST, SPREAD };
