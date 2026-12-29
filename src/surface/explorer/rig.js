import * as THREE from 'three';

// The explorer's bones, and how a pose becomes their matrices.
//
// Everything here is in the body's own space: metres, the ground at the feet
// under the hips, x to the right, y up, -z ahead. A pose says where the hips
// are, how the spine turns, and where the hands and feet want to be; knees
// and elbows follow from that.

const V = THREE.Vector3, Q = THREE.Quaternion;
const { clamp } = THREE.MathUtils;

// The order tools/blender/explorer/export.py numbers them in.
export const BONES = [
  'pelvis', 'waist', 'chest', 'head',
  ...['left', 'right'].flatMap((s) => ['clavicle', 'shoulder', 'upperArm', 'upperTwist', 'elbow', 'forearm', 'foreTwist', 'hand'].map((b) => `${b}:${s}`)),
  ...['left', 'right'].flatMap((s) => ['hip', 'thigh', 'thighTwist', 'knee', 'shin', 'foot', 'toe'].map((b) => `${b}:${s}`)),
  'projector',
];
const ARM = [4, 12], LEG = [20, 27];
export const CUFF = ARM[0] + 6;      // the left forearm where the projector sits
const PROJECTOR = 34;

const S = Math.SQRT1_2;
export const REST = {
  pelvis: new V(0, 1.005, 0), waist: new V(0, 1.105, .012), chest: new V(0, 1.250, .016), head: new V(0, 1.596, .014),
  clavicle: new V(.035, 1.450, .010), shoulder: new V(.19, 1.485, 0), upper: .30, fore: .278,
  hip: new V(.095, .955, 0), knee: new V(.095, .515, 0), ankle: new V(.095, .095, 0), ball: new V(.095, .024, -.125), thigh: .44, shin: .42,
};
// The projector on the left forearm, as tools/blender/explorer/projector.py has
// it: `at` from the elbow, y back up the arm; `turn` to its own axes, x along the
// arm to the hand, y the reader's up, z out of its face, in which the rest is.
const TILT = .020, PITCH = 18 * Math.PI / 180;
export const DEVICE = {
  at: new V(0, -.162, 0),
  turn: new Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new V(-Math.sin(TILT), -Math.cos(TILT), 0), new V(0, 0, 1), new V(-Math.cos(TILT), Math.sin(TILT), 0))),
  aim: new V(0, Math.cos(PITCH), Math.sin(PITCH)),      // the way the tube that lies across it looks
  lens: new V(.0275, .033 * Math.cos(PITCH), .075 + .033 * Math.sin(PITCH)),    // the front of the barrel, drawn out
  travel: .0095,                      // and how far in it goes
  face: .0745,
};
/** Where the projector's barrel is, from where it is modelled, when it is in. */
export const STOWED = DEVICE.aim.clone().multiplyScalar(-DEVICE.travel).applyQuaternion(DEVICE.turn);
const REACH = { leg: REST.thigh + REST.shin, arm: REST.upper + REST.fore };
const sided = (v, i) => new V(i ? v.x : -v.x, v.y, v.z);
const REST_SHOULDER = [sided(REST.shoulder, 0), sided(REST.shoulder, 1)];
const REST_CLAVICLE = [sided(REST.clavicle, 0), sided(REST.clavicle, 1)];
const REST_HIP = [sided(REST.hip, 0), sided(REST.hip, 1)];
// The arms are bound held out at 45 degrees; hanging straight down is no turn.
const REST_ARM = [new Q().setFromAxisAngle(new V(0, 0, 1), -Math.PI / 4), new Q().setFromAxisAngle(new V(0, 0, 1), Math.PI / 4)];

function restMatrices() {
  const at = [REST.pelvis, REST.waist, REST.chest, REST.head], turn = [0, 0, 0, 0].map(() => new Q());
  for (let i = 0; i < 2; i++) {
    const sign = i ? 1 : -1, along = (t) => new V(sign * (REST.shoulder.x + S * t), REST.shoulder.y - S * t, REST.shoulder.z);
    const u = REST.upper, w = u + REST.fore;
    at.push(REST_CLAVICLE[i], along(0), along(0), along(0), along(u), along(u), along(u), along(w));
    turn.push(new Q(), ...Array(7).fill(REST_ARM[i]));
  }
  for (let i = 0; i < 2; i++) {
    const hip = REST_HIP[i], knee = sided(REST.knee, i), ankle = sided(REST.ankle, i);
    at.push(hip, hip, hip, knee, knee, ankle, sided(REST.ball, i));
    turn.push(...Array(7).fill(0).map(() => new Q()));
  }
  // the projector's barrel is modelled drawn out, on the left forearm
  at.push(at[CUFF]); turn.push(turn[CUFF]);
  const one = new V(1, 1, 1);
  return at.map((p, k) => new THREE.Matrix4().compose(p, turn[k], one));
}
export const restBones = restMatrices();
/** From the projector's own frame to the pose the suit is bound in. */
export const deviceRest = () => restBones[CUFF].clone().multiply(new THREE.Matrix4().compose(DEVICE.at, DEVICE.turn, new V(1, 1, 1)));

/** Something fixed to a bone at a place told in the pose the suit is bound in. */
export function mounted(bone, { name, position, quaternion }) {
  const node = new THREE.Object3D();
  node.name = name;
  node.matrix.compose(position, quaternion, new V(1, 1, 1)).premultiply(restBones[BONES.indexOf(bone.name)].clone().invert());
  node.matrix.decompose(node.position, node.quaternion, node.scale);
  bone.add(node);
  return node;
}

export class Pose {
  constructor() {
    this.pelvis = REST.pelvis.clone();
    this.pelvisQ = new Q();
    this.waistQ = new Q();              // of the waist on the pelvis
    this.chestQ = new Q();              // of the ribs on the waist
    this.headQ = new Q();               // in the body's space, whatever carries it
    this.shrug = [new Q(), new Q()];    // of the collar bones on the ribs
    // Hands go with the ribs: from the shoulder at rest, turned with the chest
    this.wrist = [new V(-.10, -.55, -.06), new V(.10, -.55, -.06)];
    this.elbow = [new V(-.3, 0, 1), new V(.3, 0, 1)];
    this.palm = [new Q(), new Q()];
    this.curl = [.35, .35];
    this.ankle = [sided(REST.ankle, 0), sided(REST.ankle, 1)];
    this.foot = [new Q(), new Q()];
    this.toe = [0, 0];                  // up from the sole
    this.knee = [new V(0, 0, -1), new V(0, 0, -1)];
  }

  copy(b) { return this.mix(b, 1); }

  /** Go toward another pose; the hands and feet travel in straight lines. */
  mix(b, t, { arms = t, legs = t } = {}) {
    this.pelvis.lerp(b.pelvis, t);
    for (const k of ['pelvisQ', 'waistQ', 'chestQ', 'headQ']) this[k].slerp(b[k], t);
    for (let i = 0; i < 2; i++) {
      this.shrug[i].slerp(b.shrug[i], arms);
      this.wrist[i].lerp(b.wrist[i], arms);
      this.elbow[i].lerp(b.elbow[i], arms);
      this.palm[i].slerp(b.palm[i], arms);
      this.curl[i] += (b.curl[i] - this.curl[i]) * arms;
      this.ankle[i].lerp(b.ankle[i], legs);
      this.foot[i].slerp(b.foot[i], legs);
      this.toe[i] += (b.toe[i] - this.toe[i]) * legs;
      this.knee[i].lerp(b.knee[i], legs);
    }
    return this;
  }
}

const X = new V(1, 0, 0), Y = new V(0, 1, 0);
const _a = new V(), _b = new V(), _c = new V(), _d = new V(), _e = new V(), _down = new V(), _m = new THREE.Matrix4(), _q = new Q(), _r = new Q(), _s = new Q(), _t = new Q();

/** A limb's frame: y back up it, and -z (for a knee) or z (for an elbow) to the bend. */
function limb(out, dir, bend, sign) {
  _a.copy(dir).negate();
  _c.copy(bend).addScaledVector(_a, -bend.dot(_a));
  if (_c.lengthSq() < 1e-8) _c.set(0, 0, sign).addScaledVector(_a, -_a.z * sign);
  _c.normalize().multiplyScalar(sign);
  _b.crossVectors(_a, _c);
  return out.setFromRotationMatrix(_m.makeBasis(_b, _a, _c));
}

/** Where the middle joint goes. Bones that cannot reach stop short of straight. */
export function bend(root, tip, a, b, pole, mid, end, most = .9985) {
  const dir = _d.subVectors(tip, root);
  let d = dir.length();
  if (d < 1e-5) { dir.set(0, -1, 0); d = 1e-5; }
  dir.divideScalar(d);
  const reach = Math.min(Math.max(d, Math.abs(a - b) + .16), (a + b) * most);
  const along = (a * a - b * b + reach * reach) / (2 * reach), out = Math.sqrt(Math.max(0, a * a - along * along));
  _e.copy(pole).addScaledVector(dir, -pole.dot(dir));
  if (_e.lengthSq() < 1e-8) _e.set(1, 0, 0).addScaledVector(dir, -dir.x);
  _e.normalize();
  mid.copy(root).addScaledVector(dir, along).addScaledVector(_e, out);
  end.copy(root).addScaledVector(dir, reach);
}

/** The part of a turn that only leans the limb over and does not spin it. */
function swing(out, from, dir) {
  _down.set(0, -1, 0).applyQuaternion(from);
  return out.setFromUnitVectors(_down, dir).multiply(from);
}

export class Rig {
  constructor() {
    this.bones = BONES.map((name) => { const b = new THREE.Bone(); b.name = name; b.matrixAutoUpdate = false; return b; });
    this.skeleton = new THREE.Skeleton(this.bones, restBones.map((m) => m.clone().invert()));
    // Solved places, in the space the bones are in
    this.at = { head: new V(), neck: new V(), chest: new V(), pelvis: new V(), socket: [new V(), new V()], shoulder: [new V(), new V()], elbow: [new V(), new V()], wrist: [new V(), new V()], hip: [new V(), new V()], knee: [new V(), new V()], ankle: [new V(), new V()] };
    this.barrel = STOWED.clone();
    this.bent = new THREE.Vector4();    // the knees, then the hips, 0 to 1: what the cloth over them folds by
    this.turn = { chest: new Q(), head: new Q(), hand: [new Q(), new Q()], foot: [new Q(), new Q()] };
  }

  /**
   * Lay the bones for a pose, set down at `origin` and turned by `yaw`. `raise`
   * takes an arm joint by joint to somewhere else, over whatever it was doing.
   */
  lay(pose, origin, yaw, grips = null, raise = null) {
    const { at, turn, bones } = this, one = _one;
    const base = _base.setFromAxisAngle(Y, yaw);
    const put = (k, p, q) => { bones[k].matrix.compose(p, q, one); bones[k].matrixWorldNeedsUpdate = true; };
    const world = (out, p) => out.copy(p).applyQuaternion(base).add(origin);

    const pq = _pq.copy(base).multiply(pose.pelvisQ), wq = _wq.copy(pq).multiply(pose.waistQ), cq = turn.chest.copy(wq).multiply(pose.chestQ);
    world(at.pelvis, pose.pelvis);
    put(0, at.pelvis, pq);
    const wp = _wp.subVectors(REST.waist, REST.pelvis).applyQuaternion(pq).add(at.pelvis);
    put(1, wp, wq);
    at.chest.subVectors(REST.chest, REST.waist).applyQuaternion(wq).add(wp);
    put(2, at.chest, cq);

    // The helmet turns in a ball seated in the collar. Past what the ball
    // allows the neck gives up and the chest has the last word.
    at.neck.subVectors(REST.head, REST.chest).applyQuaternion(cq).add(at.chest);
    const hq = turn.head.copy(base).multiply(pose.headQ);
    _q.copy(cq).invert().multiply(hq);
    if (_q.w < 0) _q.set(-_q.x, -_q.y, -_q.z, -_q.w);
    _euler.setFromQuaternion(_q, 'YXZ');
    _euler.x = soft(_euler.x, -.52, .40); _euler.y = soft(_euler.y, -1.15, 1.15); _euler.z = soft(_euler.z, -.30, .30);
    hq.copy(cq).multiply(_q.setFromEuler(_euler));
    // a neck bends from below the collar, and carries the head out over it
    const nod = _euler.x;
    at.neck.add(_v.set(0, .030 * Math.max(0, nod), -.055 * Math.abs(nod)).applyQuaternion(cq));
    put(3, at.neck, hq);
    at.head.set(0, .080, -.010).applyQuaternion(hq).add(at.neck);

    for (let i = 0; i < 2; i++) {
      const k = ARM[i], sign = i ? 1 : -1;
      const grip = grips && grips[i].w > 0 ? grips[i] : null, lift = raise && raise[i].on[0] !== 0 ? raise[i] : null;
      const kp = _kp.subVectors(REST_CLAVICLE[i], REST.chest).applyQuaternion(cq).add(at.chest);
      const target = _target.copy(pose.wrist[i]).applyQuaternion(cq).add(_v.subVectors(REST_SHOULDER[i], REST.chest).applyQuaternion(cq)).add(at.chest);
      const pole = _pole.copy(pose.elbow[i]).applyQuaternion(cq);
      if (grip) { target.lerp(grip.p, grip.w); pole.normalize().lerp(_v.copy(grip.pole).normalize(), grip.w); }
      const shoulder = at.shoulder[i], kq = _kq.copy(cq).multiply(pose.shrug[i]);
      shoulder.subVectors(REST_SHOULDER[i], REST_CLAVICLE[i]).applyQuaternion(kq).add(kp);
      // A third of a raised arm is the shoulder blade: up with it, or forward
      _v.subVectors(lift ? _goal.copy(target).lerp(lift.wrist, lift.on[0]) : target, shoulder).normalize().applyQuaternion(_q.copy(cq).invert());
      const up = Math.max(0, _v.y + .35) * .36, on = clamp(-_v.z, -.4, 1) * .20;
      kq.multiply(_q.setFromAxisAngle(Z, sign * up)).multiply(_q.setFromAxisAngle(Y, sign * on));
      shoulder.subVectors(REST_SHOULDER[i], REST_CLAVICLE[i]).applyQuaternion(kq).add(kp);
      put(k, kp, kq);
      bend(shoulder, target, REST.upper, REST.fore, pole, at.elbow[i], at.wrist[i]);
      const du = _du.subVectors(at.elbow[i], shoulder).normalize(), df = _df.subVectors(at.wrist[i], at.elbow[i]).normalize();
      // the hinge: the elbow's own outward side, held when the arm is straight
      const out = _out.copy(du).sub(df);
      out.addScaledVector(pole, .06 * Math.max(0, 1 - out.length() * 4) + 1e-4);
      const full = limb(_full, du, out, 1), fore = limb(_fore, df, out, 1);
      const hand = turn.hand[i].copy(cq).multiply(pose.palm[i]);
      if (grip) hand.slerp(grip.q, grip.w);
      let twist = twistOf(i, fore, hand), cuff = twist * .8;
      if (raise) at.socket[i].copy(shoulder);
      if (lift) {
        [cuff, twist] = lifted(lift, i, { shoulder, elbow: at.elbow[i], wrist: at.wrist[i], full, fore, hand, twist });
        du.set(0, -1, 0).applyQuaternion(full);
      }
      const rest = _rest.copy(kq).multiply(_q.setFromAxisAngle(Z, sign * .30));
      const lean = swing(_s, rest, du);
      put(k + 1, shoulder, _r.copy(rest).slerp(lean, .55));
      sleeve(put, i, shoulder, at.elbow[i], at.wrist[i], lean, full, fore, cuff, twist);
    }

    for (let i = 0; i < 2; i++) {
      const k = LEG[i];
      const hip = at.hip[i].subVectors(REST_HIP[i], REST.pelvis).applyQuaternion(pq).add(at.pelvis);
      const target = world(_target, pose.ankle[i]);
      const pole = _pole.copy(pose.knee[i]).applyQuaternion(base);
      bend(hip, target, REST.thigh, REST.shin, pole, at.knee[i], at.ankle[i]);
      const du = _du.subVectors(at.knee[i], hip).normalize(), df = _df.subVectors(at.ankle[i], at.knee[i]).normalize();
      this.bent.setComponent(i, folded(du.dot(df)));
      this.bent.setComponent(i + 2, folded(-_v.set(0, 1, 0).applyQuaternion(pq).dot(du)) * (_v.set(0, 0, -1).applyQuaternion(pq).dot(du) > 0));
      const out = _out.copy(du).sub(df);
      out.addScaledVector(pole, .06 * Math.max(0, 1 - out.length() * 4) + 1e-4);
      const full = limb(_full, du, out, -1), fore = limb(_fore, df, out, -1);
      const lean = swing(_s, pq, du);
      put(k, hip, _r.copy(pq).slerp(lean, .5));
      put(k + 1, hip, _r.copy(lean).slerp(full, .5));
      put(k + 2, hip, full);
      put(k + 3, at.knee[i], _r.copy(full).slerp(fore, .5));
      put(k + 4, at.knee[i], fore);
      const fq = turn.foot[i].copy(base).multiply(pose.foot[i]);
      put(k + 5, at.ankle[i], fq);
      _v.set(0, REST.ball.y - REST.ankle.y, REST.ball.z).applyQuaternion(fq).add(at.ankle[i]);
      put(k + 6, _v, _r.copy(fq).multiply(_t.setFromAxisAngle(X, pose.toe[i])));
    }
    bones[PROJECTOR].matrix.copy(bones[CUFF].matrix).multiply(_m.makeTranslation(this.barrel));
    bones[PROJECTOR].matrixWorldNeedsUpdate = true;
  }
}

/** From straight to a right angle, by its cosine; standing at ease is straight. */
const folded = (cosine) => THREE.MathUtils.smoothstep(Math.acos(clamp(cosine, -1, 1)), .16, 1.65);

/** How far the hand is turned on the forearm, about its length. */
function twistOf(i, fore, hand) {
  _v.set(0, 1, 0).applyQuaternion(hand).applyQuaternion(_t.copy(fore).invert());      // the back of the hand
  return i ? soft(Math.atan2(-_v.z, _v.x), -1.5, 1.5) : -soft(Math.atan2(_v.z, -_v.x), -1.5, 1.5);
}

/** The bones from the upper arm to the wrist. */
function sleeve(put, i, shoulder, elbow, wrist, lean, full, fore, cuff, twist) {
  const k = ARM[i];
  put(k + 2, shoulder, _r.copy(lean).slerp(full, .5));
  put(k + 3, shoulder, full);
  put(k + 4, elbow, _r.copy(full).slerp(fore, .5));
  put(k + 5, elbow, fore);
  // The cuff goes most of the way round with the hand.
  put(k + 6, elbow, _r.copy(fore).multiply(_t.setFromAxisAngle(Y, cuff)));
  put(k + 7, wrist, _r.copy(fore).multiply(_t.setFromAxisAngle(Y, twist)));
}

/**
 * An arm by itself, for a view that shows no more of the body: from a hand at
 * `wrist` to an elbow and a shoulder already found. `put` as in the rig's own.
 */
export function layArm(put, i, wrist, hand, elbow, shoulder) {
  const du = _du.subVectors(elbow, shoulder).normalize(), df = _df.subVectors(wrist, elbow).normalize();
  // the elbow is on the outside of the bend, and of an arm held straight below it
  const out = _out.copy(du).sub(df).addScaledVector(Y, -.05);
  const full = limb(_full, du, out, 1), fore = limb(_fore, df, out, 1), twist = twistOf(i, fore, hand);
  sleeve(put, i, shoulder, elbow, wrist, full, full, fore, twist * .8, twist);
}
/** The bones layArm lays, of which a sleeve is worn; and the one the projector's barrel is on. */
export const sleeveBones = (i) => [2, 3, 4, 5, 6, 7].map((n) => ARM[i] + n);
export { CUFF as PROJECTOR_ON, PROJECTOR };

/**
 * An arm on its way to where `lift` wants it: { on: how far the shoulder, the
 * elbow, the forearm's roll and the wrist each are, elbow, wrist, hand, back:
 * where the back of the forearm is to look, or null to go with the hand }.
 * Each joint turns in the one above it, so that the hand goes in an arc.
 */
function lifted(lift, i, { shoulder, elbow, wrist, full, fore, hand, twist }) {
  const [s0, s1, s2, s3] = lift.on;
  // the hand as it is held on the forearm now
  _h0.copy(fore).multiply(_t.setFromAxisAngle(Y, twist)).invert().multiply(hand);
  // the shoulder gives what the arm has not
  const du = _g.subVectors(lift.elbow, shoulder), d = du.length();
  du.divideScalar(d);
  shoulder.addScaledVector(du, (d - REST.upper) * s0);
  const df = _k.subVectors(lift.wrist, lift.elbow).normalize(), out = _o.subVectors(du, df);
  const full1 = limb(_full1, du, out, 1), fore1 = limb(_fore1, df, out, 1);
  // how far round the forearm its back has to go to look there
  (lift.back ? _w.copy(lift.back) : _w.set(0, 1, 0).applyQuaternion(lift.hand)).applyQuaternion(_t.copy(fore1).invert());
  const own = soft(i ? Math.atan2(-_w.z, _w.x) : Math.atan2(_w.z, -_w.x), -2.4, 2.4);
  _h1.copy(fore1).multiply(_t.setFromAxisAngle(Y, own)).invert().multiply(lift.hand);
  _rel.copy(full).invert().multiply(fore);
  _rel1.copy(full1).invert().multiply(fore1);
  full.slerp(full1, s0);
  fore.copy(full).multiply(_rel.slerp(_rel1, s1));
  elbow.set(0, -REST.upper, 0).applyQuaternion(full).add(shoulder);
  wrist.set(0, -REST.fore, 0).applyQuaternion(fore).add(elbow);
  const round = twist + (own - twist) * s2;
  hand.copy(fore).multiply(_t.setFromAxisAngle(Y, round)).multiply(_h0.slerp(_h1, s3));
  return [twist * .8 + (own * (lift.back ? 1 : .8) - twist * .8) * s2, round];
}

/** Held between two ends, easing into them. */
function soft(x, lo, hi) {
  const mid = (lo + hi) / 2, half = (hi - lo) / 2, t = (x - mid) / half;
  return Math.abs(t) < .7 ? x : mid + half * Math.sign(t) * (.7 + .3 * Math.tanh((Math.abs(t) - .7) / .3));
}

const Z = new V(0, 0, 1), _one = new V(1, 1, 1), _euler = new THREE.Euler();
const _goal = new V(), _g = new V(), _k = new V(), _o = new V(), _w = new V(), _h0 = new Q(), _h1 = new Q(), _full1 = new Q(), _fore1 = new Q(), _rel = new Q(), _rel1 = new Q();
const _base = new Q(), _pq = new Q(), _wq = new Q(), _kq = new Q(), _full = new Q(), _fore = new Q(), _rest = new Q();
const _wp = new V(), _kp = new V(), _target = new V(), _pole = new V(), _v = new V(), _du = new V(), _df = new V(), _out = new V();
export { REACH };
