// How somebody gets out of a bed: from the back, up on a hand, round on the seat with both
// legs over the edge, and from there on to the feet.
//
// All of it is in the space of whoever sits on the edge: the floor below it is the origin,
// -z the way they face, +x their right. Lying, the head is to the right and the window is
// behind. The pose goes to the explorer's bones (../../surface/explorer/rig.js), and the eye
// is where that puts the head, so that the two cannot come apart.
import * as THREE from 'three';
import { Pose, REST, Rig } from '../../surface/explorer/rig.js';
import { PACE } from '../../locomotion.js';
import { chestTurn, handTurn, hangArm, turned } from '../../surface/explorer/posture.js';

const V = THREE.Vector3, Q = THREE.Quaternion, X = new V(1, 0, 0), Y = new V(0, 1, 0), { clamp, lerp } = THREE.MathUtils, { cos, sin, PI } = Math;
/** Seconds: from the back to the edge of the bed, and from there to standing. */
export const TIMES = { up: 3.1, off: 1.55 };
/** The top of the mattress with the sheet on it, and how deep it gives where one sits. */
export const TOP = .65;
const EYES = new V(0, .075, -.105), AFOOT = new V(0, .113, -.100), FLAT = .046, NONE = new V();      // from the ball of the neck (on the feet they are where a walker has them); the wrist over what the palm is flat on
const smooth = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const swell = (a, b, c, d, x) => smooth(x, a, b) * (1 - smooth(x, c, d));

/** Through `keys` ([when, ...values]) without a corner, never past what it goes through, and at rest at both ends. */
function along(keys, t, out) {
  let k = 0; while (k < keys.length - 2 && t > keys[k + 1][0]) k++;
  const a = keys[k], b = keys[k + 1], h = b[0] - a[0], u = clamp((t - a[0]) / h, 0, 1), last = keys.length - 1, u2 = u * u, u3 = u2 * u;
  const slope = (i, c) => {
    if (i === 0 || i === last) return 0;
    const l = (keys[i][c] - keys[i - 1][c]) / (keys[i][0] - keys[i - 1][0]), r = (keys[i + 1][c] - keys[i][c]) / (keys[i + 1][0] - keys[i][0]);
    return l * r <= 0 ? 0 : 2 * l * r / (l + r);
  };
  for (let c = 1; c < a.length; c++) out[c - 1] = (2 * u3 - 3 * u2 + 1) * a[c] + (u3 - 2 * u2 + u) * slope(k, c) * h + (3 * u2 - 2 * u3) * b[c] + (u3 - u2) * slope(k + 1, c) * h;
  return out;
}

// ---- up, as shares of TIMES.up -------------------------------------------------------------
// The hips: where they are; how far they and the ribs are leant back from upright; which way they face (a quarter turn is along the bed)
const HIPS = [[0, .050, .765, .480], [.22, .045, .765, .475], [.45, .020, .785, .360], [.68, .000, .775, .165], [.86, .000, .750, .095], [1, .000, .748, .095]];
const LEANS = [[0, 1.53, 1.44], [.14, 1.50, 1.20], [.30, 1.22, .66], [.48, .74, .24], [.66, .40, .02], [.84, .26, -.10], [1, .24, -.04]];
const FACES = [[0, PI / 2, PI / 2], [.20, 1.56, 1.50], [.42, 1.20, 1.02], [.66, .40, .36], [.84, .02, .05], [1, 0, 0]];
// The ankles, the left one and the right: the right leg lies nearer to the edge and goes first
const ANKLES = [
  [[0, -.825, .725, .600], [.25, -.70, .735, .540], [.45, -.62, .845, .250], [.61, -.47, .735, -.250], [.76, -.22, .345, -.490], [.89, -.135, .125, -.405], [1, -.135, .104, -.375]],
  [[0, -.830, .725, .385], [.21, -.68, .740, .345], [.39, -.59, .820, .055], [.54, -.38, .640, -.340], [.69, -.02, .290, -.480], [.82, .130, .118, -.425], [1, .130, .104, -.400]],
];
// the toes of each: up from level, and to the side they are on
const TOES = [[[0, 1.16, .30], [.30, 1.02, .22], [.48, .42, .10], [.66, -.34, .06], [.80, -.16, .08], [.90, .02, .10], [1, 0, .10]], [[0, 1.12, .34], [.24, .96, .20], [.42, .34, .10], [.60, -.36, .05], [.74, -.14, .08], [.84, .02, .10], [1, 0, .10]]];
// The hands. The right one is set down beside the ribs and bears them all the way; the left comes off
// the belly, pushes from behind, and goes round with the hips to its own side of them
const WRISTS = [
  [[0, .195, .915, .410], [.12, .200, .900, .460], [.26, .255, TOP + FLAT, .695], [.48, .170, TOP + FLAT, .695], [.62, -.160, .860, .560], [.75, -.335, .815, .280], [.87, -.305, TOP + FLAT, .050], [1, -.300, TOP + FLAT, .050]],
  [[0, .070, .720, .185], [.08, .090, .760, .175], [.20, .345, TOP + FLAT, .105], [.58, .345, TOP + FLAT, .105], [.72, .318, .722, .062], [.84, .300, TOP + FLAT, .050], [1, .300, TOP + FLAT, .050]],
];
// which way their fingers go, and how far they are closed
const FINGERS = [
  [[0, .15, .02, -1, .34], [.12, .15, .10, -1, .30], [.26, .55, -.10, .60, .10], [.48, .20, -.12, .80, .10], [.62, -.70, -.35, .40, .30], [.75, -.62, -.35, -.60, .30], [.87, -.30, -.10, -1, .12], [1, -.28, -.12, -1, .16]],
  [[0, -1, -.08, -.10, .36], [.08, -.70, -.05, -.60, .30], [.20, .25, -.06, -1, .10], [.60, .25, -.06, -1, .10], [.72, .26, -.10, -1, .16], [.84, .28, -.12, -1, .12], [1, .28, -.12, -1, .16]],
];
// The eyes, for whoever watches them: the turn from straight ahead to the left, up, and the head's own tilt
const LOOKS = [[0, 1.50, .62, 0], [.20, 1.44, .18, .02], [.40, 1.16, -.40, .08], [.58, .56, -.78, .08], [.76, .12, -.86, .03], [.90, -.08, -.58, 0], [1, -.22, -.34, 0]];

// ---- and off, as shares of TIMES.off -------------------------------------------------------
// The weight is brought over the feet before the hips leave the bed
const RISES = [[0, .748, .095], [.20, .748, .075], [.40, .775, -.020], [.56, .850, -.155], [.78, .955, -.300], [1, .996, -.375]];
const BOWS = [[0, -.24, .04], [.22, .18, .36], [.42, .46, .74], [.58, .40, .62], [.80, .12, .20], [1, .00, .01]];
/** Where one stands then, from the edge. */
export const STOOD = .505;

const STANDS = new V(0, PACE.eye, -STOOD);
const _a = new V(), _b = new V(), _c = new V(), _k = [0, 0, 0, 0, 0], _q = new Q(), _r = new Q(), _chest = new Q(), _rib = new V(), _level = new Q(), _free = new Pose(), _e = new THREE.Euler(0, 0, 0, 'YXZ');

export class Rising {
  constructor() { this.pose = new Pose(); this.rig = new Rig(); this.eye = new V(); this.twist = 0; }

  /** The way the head goes by itself, `k` of the way up. */
  look(k, out) { along(LOOKS, k, _k); return out.setFromEuler(_e.set(_k[1], _k[0], _k[2])); }

  /**
   * up: 0 on the back to 1 on the edge; off: from there 0 to 1 on the feet. gaze: where the head
   * is turned to. Lays the pose, and says where the eye is.
   */
  lay({ up = 1, off = 0, gaze = null, breath = 0, dt = 1 }) {
    const { pose } = this;
    along(HIPS, up, _k); pose.pelvis.set(_k[0], _k[1], _k[2]);
    along(LEANS, up, _k); let low = -_k[0], high = -_k[1]; along(FACES, up, _k); const face = _k[0]; let ribs = _k[1];
    if (off > 0) { along(RISES, off, _k); pose.pelvis.y = _k[0]; pose.pelvis.z = _k[1]; along(BOWS, off, _k); low = _k[0]; high = _k[1]; }
    // who sits and looks aside turns the shoulders too
    const aside = gaze ? _a.set(0, 0, -1).applyQuaternion(gaze) : null, turns = aside ? clamp(Math.atan2(-aside.x, -aside.z), -1.7, 1.7) * .42 * smooth(up, .84, 1) * (1 - smooth(off, 0, .45)) : 0;
    this.twist += (turns - this.twist) * (1 - Math.exp(-7 * dt)); ribs += this.twist;
    const puff = .010 * breath, side = -.16 * swell(.16, .36, .46, .74, up);      // (over on the hand that bears them)
    turned(pose.pelvisQ, low, face, 0);
    turned(pose.waistQ, (high - low) * .46 + puff * .4, (ribs - face) * .5, side * .5); turned(pose.chestQ, (high - low) * .54 - puff, (ribs - face) * .5, side * .5);
    if (gaze) pose.headQ.copy(gaze); else this.look(up, pose.headQ);
    for (let i = 0; i < 2; i++) pose.shrug[i].identity();
    this.#legs(up, off, face); this.#arms(up, off, breath);
    const { rig } = this; rig.lay(pose, NONE, 0); this.eye.copy(EYES).lerp(AFOOT, smooth(off, .3, 1)).applyQuaternion(rig.turn.head).add(rig.at.neck);
    if (off > .6) this.eye.lerp(STANDS, smooth(off, .6, 1));
    return this;
  }

  #legs(up, off, face) {
    const { pose } = this;
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1; along(ANKLES[i], up, _k); pose.ankle[i].set(_k[0], _k[1], _k[2]);
      along(TOES[i], up, _k); pose.foot[i].setFromAxisAngle(Y, lerp(face, face * .55, smooth(up, .3, .6)) - s * _k[1]).multiply(_q.setFromAxisAngle(X, _k[0]));
      // a knee looks up while the leg lies, and ahead once it hangs
      const hangs = smooth(up, i ? .30 : .36, i ? .74 : .80), high = lerp(1, .34, hangs), ahead = lerp(.10, 1, hangs);
      pose.knee[i].set(-sin(face) * ahead, high, -cos(face) * ahead).addScaledVector(_a.set(cos(face), 0, -sin(face)), s * lerp(.16, .13, hangs));
      pose.toe[i] = 0;
      if (off > 0) { pose.knee[i].y = lerp(pose.knee[i].y, 0, smooth(off, .2, .6)); const drawn = smooth(off, .02, .22); pose.ankle[i].x = lerp(pose.ankle[i].x, s * .115, drawn); }
    }
  }

  /** Where the ribs are, for what goes with them. */
  #ribs() {
    const { pose } = this; chestTurn(pose, _chest);
    return _rib.subVectors(REST.waist, REST.pelvis).applyQuaternion(pose.pelvisQ).add(pose.pelvis).add(_a.subVectors(REST.chest, REST.waist).applyQuaternion(_q.copy(pose.pelvisQ).multiply(pose.waistQ)));
  }
  #arms(up, off, breath) {
    const { pose } = this, ribs = this.#ribs(), inward = _r.copy(_chest).invert();
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1; along(WRISTS[i], up, _k); _b.set(_k[0], _k[1], _k[2]); if (!i) _b.y += .006 * breath * (1 - smooth(up, 0, .12));
      along(FINGERS[i], up, _k); _c.set(_k[0], _k[1], _k[2]);
      // the back of the hand: up, and for one on the belly or held to the side, away from the body
      const held = i ? 1 - smooth(up, .06, .18) : 0; _a.set(0, 1, 0); if (held) _a.lerp(new V(0, .45, -.9), held * .8);
      handTurn(pose.palm[i], _c, _a).premultiply(inward); pose.curl[i] = _k[3];
      _b.sub(ribs).applyQuaternion(inward); pose.wrist[i].copy(_b).sub(_a.set(s * REST.shoulder.x, REST.shoulder.y - REST.chest.y, REST.shoulder.z - REST.chest.z));
      // elbows go out behind: of an arm that bears, nearly straight back
      const lies = 1 - smooth(up, .05, .22); pose.elbow[i].set(s * lerp(.45, .9, lies), lerp(-.1, .1, lies), lerp(1, .8, lies));
    }
    if (off > 0) {
      // they push till the hips are off, and then hang
      const free = smooth(off, .34, .86); hangArm(_free, 0, { raise: lerp(-.25, .06, off), out: .16, bend: .28, inward: .12, roll: .25, curl: .38 }, _level.identity(), _chest); hangArm(_free, 1, { raise: lerp(-.25, .06, off), out: .16, bend: .28, inward: .12, roll: .25, curl: .38 }, _level, _chest);
      for (let i = 0; i < 2; i++) { pose.wrist[i].lerp(_free.wrist[i], free); pose.elbow[i].lerp(_free.elbow[i], free); pose.palm[i].slerp(_free.palm[i], free); pose.curl[i] = lerp(pose.curl[i], _free.curl[i], free); }
    }
  }
}
