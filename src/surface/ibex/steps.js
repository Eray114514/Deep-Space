// Getting on IBEX and off it again, on one's own two feet: from standing at its left, the
// hands on the bars and the right leg over the back wheel, to standing over it with the left
// foot on the ground (which is how rider.js has it when it stands), and the same way back. And
// how it lies when nobody holds it, how it is laid down and how it picks itself up.
import * as THREE from 'three';
import { REST } from '../explorer/rig.js';
import { GRIP, SADDLE, pedalAt } from './shape.js';
import { ease } from './tricks.js';

const V = THREE.Vector3, Q = THREE.Quaternion, X = new V(1, 0, 0), Y = new V(0, 1, 0), Z = new V(0, 0, 1);
const { clamp, lerp } = THREE.MathUtils, { max, min, sin, atan2, PI } = Math;
const _a = new V(), _b = new V(), _c = new V(), _d = new V(), _chest = new V(), _q = new Q(), _r = new Q(), _s = new Q(), _cq = new Q(), _level = new Q();

// (a leg swung over is not flung)
const easy = (a, b, x) => { const u = clamp((x - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };
/** Where one stands to get on, from where its wheels stand: to the left; and how far round to it one is turned. */
export const BESIDE = { x: -.50, z: .03, turn: -.42 };
export const HELD = .24;                           // how far over to whoever takes it it leans, in radians
export const ON = 2.05, OFF = 2.35;                // seconds
const LIES = 1.32, LEAST = .6;                     // no farther over than that; and at least so far, whatever lies there
// what of its right side may come to touch the ground
const RIGHT = [[GRIP[0] + .065, GRIP[1] + .01, GRIP[2]], [GRIP[0] - .03, GRIP[1] + .035, GRIP[2] - .05], [.215, 0, 0], [.05, SADDLE[1], SADDLE[2] + .10], [.09, .64, .40], [.031, .372, .812], [.031, .372, -1.187]].map((p) => new V(...p));
export const PARKED = PI / 2;                      // the cranks upright, the right one at the top: it lies on that pedal and on the bar's end

/** How far over to the right it comes to lie, and how much higher its middle is then. at, turn: as it would stand; floor(x, z). */
export function lying(at, turn, floor, out = {}) {
  pedalAt(1, PARKED, RIGHT[2]); RIGHT[2].x += .06; RIGHT[2].y += .012;
  const low = (over) => { let least = 9; for (const p of RIGHT) { _a.copy(p).applyQuaternion(_q.setFromAxisAngle(Z, -over)).applyQuaternion(turn).add(at); least = min(least, _a.y - floor(_a.x, _a.z)); } return least; };
  let a = LEAST, b = LIES; if (low(LIES) < 0) { for (let k = 0; k < 14; k++) { const c = (a + b) / 2; if (low(c) < 0) b = c; else a = c; } } else a = LIES;
  out.over = a; out.up = max(0, -low(a)); return out;
}

/** Let go, it falls over and comes to rest: how far of the way, `t` seconds after; it takes `all`. */
export function falls(t, all = .95) { const u = clamp(t / all, 0, 1.6), d = u < .74 ? (u / .74) ** 2.2 : 1 - .075 * sin(PI * min(1, (u - .74) / .26)); return u >= 1 ? 1 : d; }

/** The way the right foot goes, over the back wheel and behind the saddle: 0 on the ground, 1 on the pedal. */
const OVER = [[-.385, REST.ankle.y, .10], [-.42, .34, .46], [-.36, .88, .78], [-.05, 1.10, .80], [.27, .92, .60], [.31, .60, .28]].map((p) => new V(...p));
function legOver(u, last, out) {
  const n = OVER.length, s = clamp(u, 0, 1) * n, i = min(n - 1, Math.floor(s)), f = s - i, at = (k) => k >= n ? last : OVER[max(0, k)];
  const a = at(i - 1), b = at(i), c = at(i + 1), d = i + 2 > n ? last : at(i + 2);
  return out.set(...['x', 'y', 'z'].map((k) => b[k] + .5 * f * (c[k] - a[k] + f * (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k] + f * (3 * (b[k] - c[k]) + d[k] - a[k])))));
}

/**
 * The body between standing beside it and standing over it. pose: as rider.js has it over it, and what is changed;
 * rider: the same; ride. how: { body: 0 beside .. 1 over; leg: the right one; step: the left foot; hands: [left, right] on the bars; eyes: how much
 * they look at what is done, look: [yaw, pitch] then }. floor(x, z).
 */
export function beside(pose, rider, ride, how, floor) {
  const { body, leg, step, hands, eyes, side: right_ = -1 } = how, { at, turn } = rider, m = -right_, stays = m > 0 ? 0 : 1, goes = 1 - stays;      // (on its left, unless `how.side` is 1)
  // upright there, whichever way it leans itself: in the axes of the body, which are its own
  _b.set(0, 0, -1).applyQuaternion(turn); const inv = _level.copy(turn).invert().multiply(_s.setFromAxisAngle(Y, atan2(-_b.x, -_b.z)));
  const place = (v) => v.applyQuaternion(inv), onto = (v, high) => { const w = _d.copy(v).applyQuaternion(turn).add(at), y = floor(w.x, w.z) + high; w.y = lerp(w.y, y, 1); return v.copy(w.sub(at).applyQuaternion(_s.copy(turn).invert())); };
  const swing = ease(0, .45, leg) * (1 - ease(.6, 1, leg)), lay = 1 - body;
  // The feet
  const plant = _a.set(m * (BESIDE.x - .115), REST.ankle.y, BESIDE.z - .02).clone(); onto(place(plant), REST.ankle.y); const left = pose.ankle[stays], lift = sin(PI * step); left.lerpVectors(plant, _b.copy(left), step); left.y += .07 * lift;
  const flat = _q.copy(inv).multiply(_s.setFromAxisAngle(Y, m * BESIDE.turn * .6)); pose.foot[stays].slerpQuaternions(_r.copy(flat), _s.copy(pose.foot[stays]), step); pose.knee[stays].lerp(_b.set(-.12 * m, .05, -1).applyQuaternion(inv), 1 - body);
  const right = pose.ankle[goes], to = _c.copy(right).clone(), last = _b.copy(to).applyQuaternion(_s.copy(inv).invert()).clone(); last.x *= m; legOver(leg, last, right); right.x *= m; place(right); if (leg < .02) onto(right, REST.ankle.y); else if (leg < .2) { _b.copy(right); onto(_b, REST.ankle.y); right.y = max(right.y, _b.y); } if (leg >= 1) right.copy(to);
  // (the toes point back and down as it goes over, the knee out to the side)
  _r.copy(inv).multiply(_s.setFromAxisAngle(Y, m * (BESIDE.turn * (1 - leg) - .55 * swing))).multiply(_s.setFromAxisAngle(X, -.75 * swing)); pose.foot[goes].slerpQuaternions(_r, _s.copy(pose.foot[goes]), ease(.62, 1, leg)); pose.knee[goes].lerp(_b.set(m * lerp(.10, .85, swing), .15 + .2 * swing, -1 + .35 * swing).applyQuaternion(inv), 1 - ease(.7, 1, leg));
  // The hips over whichever foot stays; the trunk goes down over the bars as the leg goes up behind
  const reach = max(...hands), hips = _a.set(m * lerp(BESIDE.x, -.33, .5 * swing + .35 * reach * leg), .965 - .055 * swing - .03 * reach, BESIDE.z + .03 - .05 * swing); place(hips);
  onto(_b.copy(hips), 0); hips.copy(_b).add(place(_c.set(0, .965 - .055 * swing - .03 * reach, 0))); pose.pelvis.lerpVectors(hips, _b.copy(pose.pelvis), body);
  const fold = .10 + .20 * reach + .42 * swing + .10 * eyes, roll = m * .16 * swing, twist = m * BESIDE.turn * (1 - .55 * swing);
  _r.copy(inv).multiply(_s.setFromAxisAngle(Y, twist)).multiply(_s.setFromAxisAngle(X, -fold)).multiply(_s.setFromAxisAngle(Z, roll)); pose.pelvisQ.slerpQuaternions(_r, _s.copy(pose.pelvisQ), body);
  pose.waistQ.slerp(_r.setFromAxisAngle(X, -.05 - .05 * reach), lay); pose.chestQ.slerp(_r.setFromAxisAngle(X, .02 + .12 * swing), lay);
  // The hands: hanging, or where the bars have them now
  trunk(pose); _s.copy(_cq).invert();
  for (let i = 0; i < 2; i++) {
    const s = i ? 1 : -1, held = hands[i === goes ? 1 : 0], free = _a.set(s * .075, -.50, -.13), wrist = _b.copy(rider.wrist[i]).sub(_chest).applyQuaternion(_s).sub(_c.set(s * REST.shoulder.x, REST.shoulder.y - REST.chest.y, REST.shoulder.z - REST.chest.z)), far = wrist.length(), most = .566; if (far > most) wrist.multiplyScalar(most / far);
    pose.wrist[i].lerpVectors(free, wrist, held); pose.wrist[i].addScaledVector(_c.set(s * .05, .03, -.10), sin(PI * held));
    pose.palm[i].slerpQuaternions(_r.setFromAxisAngle(X, .25), _q.copy(_s).multiply(rider.hand[i]), held); pose.elbow[i].lerp(_c.set(s * .6, -.1, 1), 1 - held); pose.curl[i] = lerp(.32, lerp(.10, .72, ease(.6, 1, held)), ease(0, .3, held)); rider.grip[i] = ease(.72, 1, held);
  }
  // and the eyes
  if (eyes > 0) { const [yaw, pitch] = how.look; pose.headQ.slerp(_r.copy(inv).multiply(_s.setFromAxisAngle(Y, m * yaw)).multiply(_q.setFromAxisAngle(X, pitch)), eyes); }
  return pose;
}

/** Where the ribs are, and how they lie. */
function trunk(pose) {
  _cq.copy(pose.pelvisQ); _chest.subVectors(REST.waist, REST.pelvis).applyQuaternion(_cq).add(pose.pelvis); _cq.multiply(pose.waistQ); _chest.add(_a.subVectors(REST.chest, REST.waist).applyQuaternion(_cq)); _cq.multiply(pose.chestQ);
}

/** So far into getting on (seconds): what `beside` is told; and how the bicycle is held meanwhile. */
export function gettingOn(t, out = {}) {
  out.hands = [ease(.02, .52, t), ease(.10, .66, t)]; out.step = ease(1.38, 1.78, t); out.leg = easy(.44, 1.62, t); out.body = ease(.98, 1.74, t); out.eyes = 1 - ease(1.25, 1.95, t); out.tips = HELD * (1 - ease(1.05, 1.80, t));
  // first the bars, then what is before them
  out.look = [lerp(-.62, -.10, ease(.35, 1.3, t)), lerp(-.62, -.34, ease(.5, 1.5, t))]; return out;
}
/** And of getting off it: the leg back over, and it is laid down to the other side, as far as the arm goes; from there it falls by itself. */
export const LAYS = [1.04, 1.52];                  // when they begin to push it over; and let go of it
export function gettingOff(t, lies, out = {}) {
  out.body = 1 - ease(.12, .86, t); out.leg = 1 - easy(.08, 1.16, t); out.step = 1 - ease(.02, .40, t); const lets = LAYS[1];
  out.hands = [1 - ease(lets - .08, lets + .42, t), 1 - ease(.98, 1.32, t)]; out.eyes = ease(.15, .7, t) * (1 - ease(1.75, OFF - .05, t)); out.look = [lerp(-.15, -.72, ease(.5, 1.5, t)), lerp(-.42, -.78, ease(.8, 1.7, t))];
  const pushed = .50 * ease(LAYS[0], lets + .10, t); out.tips = HELD * .9 * ease(.05, .55, t) * (1 - ease(LAYS[0] - .12, lets, t)) - (t < lets - .02 ? pushed : max(pushed, lerp(.42, lies, falls(t - lets + .30, .98)))); return out;
}
