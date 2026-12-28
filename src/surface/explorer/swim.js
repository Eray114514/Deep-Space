import * as THREE from 'three';
import { REST, bend } from './rig.js';
import { curve } from './gait.js';
import { spine, turned, chestTurn, handTurn } from './posture.js';

// Afloat. One clock, the walker's own, runs from 0 to 1 through a stroke, so
// that what the arms and legs do is what the body is seen to be driven by.
//
// Crawl: the arms half a cycle apart, two thirds of each one's turn under the
// water, the trunk rolling to the arm that reaches; the kick is a flutter from
// the hip. At an easy pace the hand that has gone in lies out ahead while the
// other comes over, and only then pulls: long reaches, and a stroke that is
// seen to take hold. Treading: the trunk upright, the hands sculling flat ahead
// of the chest, wider where one goes any way but forwards by it, and the shins
// going round by turns, each against the other.

const V = THREE.Vector3, Q = THREE.Quaternion;
const { clamp, lerp, smoothstep } = THREE.MathUtils;
const TAU = Math.PI * 2;
const X = new V(1, 0, 0), Y = new V(0, 1, 0);

// Hands from their shoulders: [clock, ahead, out from the midline's side, up]
const rows = (list) => [1, 2, 3].map((k) => list.map((r) => [r[0], r[k]]));
const CRAWL = rows([
  [0, .48, -.02, -.02], [.12, .565, -.02, -.07], [.24, .47, .02, -.26], [.36, .20, .03, -.44], [.48, -.10, -.01, -.45], [.60, -.38, .05, -.30],
  [.67, -.45, .12, -.10], [.76, -.22, .25, .02], [.88, .18, .17, .05], [1, .48, -.02, -.02],
]);
// Where in its turn an arm is at an easy pace: in, waiting ahead, the pull, and over
const EASY = [[0, 0], [.10, .125], [.33, .17], [.70, .655], [1, 1]];
const CRAWL_TIP = [[0, .22], [.13, .50], [.24, 1.15], [.36, 1.52], [.48, 1.60], [.59, 2.15], [.67, 2.55], [.78, 1.75], [.89, .85], [1, .22]];
const at3 = (r, t, out) => out.set(curve(r[0], t), curve(r[1], t), curve(r[2], t));
const bump = (t, a, b, c, d) => smoothstep(t, a, b) * (1 - smoothstep(t, c, d));

const state = () => ({
  pelvis: 0, waist: 0, chest: 0,          // how far each lies forward
  hipRoll: 0, chestRoll: 0,
  rise: 0, ahead: 0,                      // the helmet's ball from the waterline and the eye
  look: 0,
  ankle: [new V(), new V()], knee: [new V(), new V()], point: [0, 0], splay: [0, 0],
  hand: [new V(), new V()], fingers: [new V(), new V()], dorsal: [new V(), new V()], elbow: [new V(), new V()], curl: 0,
});

function crawl(s, t, sprint) {
  const roll = -Math.cos(TAU * (t - lerp(.27, .20, sprint)));
  s.chest = 1.43; s.waist = 1.44; s.pelvis = 1.42;
  s.chestRoll = roll * .66; s.hipRoll = roll * .40;
  s.rise = lerp(-.095, -.115, sprint); s.ahead = -.02;
  s.look = lerp(-.62, -.70, sprint);
  for (let i = 0; i < 2; i++) {
    const side = i ? 1 : -1, turn = (t + (i ? .5 : 0)) % 1, a = lerp(curve(EASY, turn), turn, sprint), kick = TAU * (2 * t + i * .5);
    // the thigh leads, the shin whips after
    const thigh = .06 + lerp(.12, .165, sprint) * Math.sin(kick), knee = .24 + lerp(.17, .22, sprint) * Math.cos(kick + .75);
    s.ankle[i].set(-.02, .44 * Math.cos(thigh) + .418 * Math.cos(thigh - knee), -.44 * Math.sin(thigh) - .418 * Math.sin(thigh - knee));
    s.knee[i].set(side * .08, 0, -1);
    s.point[i] = 1.05 + .16 * Math.sin(kick + .4); s.splay[i] = -.12;
    at3(CRAWL, a, s.hand[i]);
    const under = bump(a, .10, .24, .56, .68), over = bump(a, .64, .74, .86, .98);
    // the hand tips over into the catch, sweeps to the thigh, and hangs on the way back
    const tip = curve(CRAWL_TIP, a);
    s.fingers[i].set(side * .12 * over, -Math.sin(tip), -Math.cos(tip));
    s.dorsal[i].set(side * (.25 * under + .35 * over), Math.cos(tip), -Math.sin(tip));
    s.elbow[i].set(side * (.75 - .25 * over), .55 * under + 1.6 * over + .25, .10 + .25 * over);
  }
  s.curl = .08;
}

function tread(s, t, busy) {
  const round = TAU * 2 * t, wide = 1 + .45 * busy;
  s.chest = .20 + .02 * Math.sin(round); s.waist = .17; s.pelvis = .10;
  s.hipRoll = .035 * Math.sin(round); s.chestRoll = -.03 * Math.sin(round);
  s.rise = .030 + .010 * Math.cos(2 * round); s.ahead = 0;
  s.look = 0;
  for (let i = 0; i < 2; i++) {
    const side = i ? 1 : -1, a = round + i * Math.PI, c = Math.cos(a), n = Math.sin(a);
    // each shin goes round, out and forward and in and back, knees apart
    s.ankle[i].set(.135 + .150 * c, .545 - .065 * n, -.115 - .175 * n);
    s.knee[i].set(side * .62, .25, -1);
    s.point[i] = .32 - .50 * c; s.splay[i] = .35 + .40 * c;
    const w = round + i * .5, sweep = Math.sin(w), turn = Math.cos(w);
    s.hand[i].set(.335 + .05 * busy + .035 * wide * Math.cos(2 * w), .115 + .06 * busy + .165 * wide * sweep, -.235 + .012 * Math.sin(2 * w));
    s.dorsal[i].set(side * -.50 * turn, 1, -.12);
    s.elbow[i].set(side * .9, -.35, .45);
    follow(s, i, side);
  }
  s.curl = .12;
}

// The hand goes on from the forearm.
function follow(s, i, side) {
  const h = s.hand[i], e = s.elbow[i];
  s.fingers[i].set(side * h.y * 1.6 - .12 * e.x, h.z * 1.6 - .12 * e.y, -h.x * 1.6 - .12 * e.z).normalize();
}

function blend(a, b, t) {
  if (t <= 0) return a;
  for (const k of ['pelvis', 'waist', 'chest', 'hipRoll', 'chestRoll', 'rise', 'ahead', 'look', 'curl']) a[k] = lerp(a[k], b[k], t);
  for (let i = 0; i < 2; i++) {
    for (const k of ['ankle', 'knee', 'hand', 'fingers', 'dorsal', 'elbow']) a[k][i].lerp(b[k][i], t);
    a.point[i] = lerp(a.point[i], b.point[i], t); a.splay[i] = lerp(a.splay[i], b.splay[i], t);
  }
  return a;
}

const A = state(), B = state();
const _q = new Q(), _r = new Q(), _chest = new Q(), _p = new V(), _hip = new V(), _mid = new V(), _end = new V(), _x = new V(), _y = new V(), _z = new V(), _m = new THREE.Matrix4();

/** `surface` is the waterline's height in the body's space, `eyeZ` where the eye is behind or ahead of it, `swell` how the water rises
    ahead; `move`: how far one swims at all, `ahead`: that it is forwards, `sprint`: from an easy crawl to a quick one. */
export function swimming(pose, { phase = 0, tread: still = phase, move = 0, ahead = 1, sprint = 0, surface, eyeZ, pitch, external, aside = 0, swell = 0 }, chest) {
  const t = ((phase % 1) + 1) % 1, prone = smoothstep(move * ahead, 0, 1);
  tread(A, still, move * (1 - ahead));
  if (prone > .001) { crawl(B, t, smoothstep(sprint, 0, 1)); blend(A, B, prone); }
  const s = A;
  // Swimming some other way than the eyes face, the legs trail that way.
  turned(pose.pelvisQ, s.pelvis).multiply(_q.setFromAxisAngle(Y, s.hipRoll));
  _r.copy(pose.pelvisQ).invert();
  turned(_chest, s.waist).multiply(_q.setFromAxisAngle(Y, (s.hipRoll + s.chestRoll) / 2));
  pose.waistQ.copy(_r).multiply(_chest);
  _r.copy(_chest).invert();
  turned(_chest, s.chest).multiply(_q.setFromAxisAngle(Y, s.chestRoll));
  pose.chestQ.copy(_r).multiply(_chest);
  if (aside) pose.pelvisQ.premultiply(_q.setFromAxisAngle(Y, aside * prone));
  chestTurn(pose, chest);
  spine(pose, _p);
  pose.pelvis.set(0, surface + s.rise, eyeZ + .105 + s.ahead).sub(_p);
  turned(pose.headQ, -clamp(s.look + pitch * lerp(.8, .35, prone), -.95, .5));
  for (let i = 0; i < 2; i++) {
    const side = i ? 1 : -1;
    _hip.set(side * REST.hip.x, REST.hip.y - REST.pelvis.y, 0).applyQuaternion(pose.pelvisQ).add(pose.pelvis);
    pose.ankle[i].set(side * s.ankle[i].x, -s.ankle[i].y, s.ankle[i].z).applyQuaternion(pose.pelvisQ).add(_hip);
    pose.knee[i].copy(s.knee[i]).applyQuaternion(pose.pelvisQ);
    bend(_hip, pose.ankle[i], REST.thigh, REST.shin, pose.knee[i], _mid, _end);
    // the boot from the shin: pointed by so much, turned out by so much
    _y.subVectors(_mid, _end).normalize();
    _z.subVectors(_mid, _hip).normalize().add(_y).addScaledVector(pose.knee[i], .05).negate();
    _z.addScaledVector(_y, -_z.dot(_y)).normalize();
    _x.crossVectors(_y, _z);
    pose.foot[i].setFromRotationMatrix(_m.makeBasis(_x, _y, _z)).multiply(_q.setFromAxisAngle(Y, -side * s.splay[i])).multiply(_q.setFromAxisAngle(X, -s.point[i]));
    pose.toe[i] = 0;
    // From the helmet the stroke is seen a little higher and further out.
    const near = external ? 0 : prone;
    _r.copy(chest).invert();
    _p.set(side * (s.hand[i].y + .02 * near), s.hand[i].z + .13 * near, -s.hand[i].x - .08 * near);
    pose.wrist[i].copy(_p).applyQuaternion(_r);
    pose.elbow[i].copy(s.elbow[i]).applyQuaternion(_r);
    handTurn(pose.palm[i], s.fingers[i], s.dorsal[i]).premultiply(_r);
    pose.curl[i] = s.curl;
    pose.shrug[i].identity();
  }
  if (prone < .001) return;
  // Lying along the swell: turned whole about the eyes.
  _q.setFromAxisAngle(X, swell * prone);
  _p.set(0, surface, eyeZ);
  for (const at of [pose.pelvis, ...pose.ankle]) at.sub(_p).applyQuaternion(_q).add(_p);
  for (const turn of [pose.pelvisQ, ...pose.foot]) turn.premultiply(_q);
  for (const knee of pose.knee) knee.applyQuaternion(_q);
  // The heels break the water, and are not waved about over it.
  for (const at of pose.ankle) {
    const over = at.y - (surface - (at.z - eyeZ) * Math.tan(swell * prone)) - .03;
    if (over > 0) at.y -= over * .85 * prone;
  }
  chestTurn(pose, chest);
}
