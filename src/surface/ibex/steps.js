// Getting on IBEX and off it again, on one's own two feet: from standing at its left, the
// hands on the bars and the right leg over the back wheel, to standing over it with the left
// foot on the ground (which is how rider.js has it when it stands), and the same way back. And
// how it is left: stood on a leg of its own, which finds the ground beside it; or, where that
// finds none, laid down, and then it is stooped for and lifted by the bars.
import * as THREE from 'three';
import { REST } from '../explorer/rig.js';
import { DRAWN, FOLDED, GRIP, SADDLE, SHUT, STAND, STOOD, pedalAt } from './shape.js';
import { ease } from './tricks.js';

const V = THREE.Vector3, Q = THREE.Quaternion, X = new V(1, 0, 0), Y = new V(0, 1, 0), Z = new V(0, 0, 1);
const { clamp, lerp } = THREE.MathUtils, { max, min, sin, cos, atan2, PI } = Math;
const _a = new V(), _b = new V(), _c = new V(), _d = new V(), _chest = new V(), _q = new Q(), _r = new Q(), _s = new Q(), _cq = new Q(), _level = new Q();

// (a leg swung over is not flung)
const NONE = [0, 0, 0], ARM = .535;              // how far off a bar may be from the shoulder
const AHEAD = new V(0, 0, -1), _bar = new V(), _hips = new V(), _ahead = new V(), _was = [new Q(), new Q(), new Q()];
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

const HINGE = new V(...FOLDED).normalize().cross(_a.set(...STOOD).normalize()), SWINGS = new V(...FOLDED).normalize().angleTo(_a); HINGE.normalize();
const FREE = .008;                                 // how far over the ground the middle of its foot is kept: the foot stands on its edge
/** How the leg lies, swung out so far (0 folded .. 1): a turn of what was made along +z. */
export function legTurn(out, k) { return out.setFromAxisAngle(HINGE, k * SWINGS).multiply(_s.setFromUnitVectors(Z, _d.set(...FOLDED).normalize())); }
/** Reach for the ground with it, the frame being at `at`, turned by `turn`: out.swing (0..1), out.long. Whether it stands on it then. */
export function props(at, turn, floor, out) {
  const from = _b.set(...STAND).applyQuaternion(turn).add(at), over = (k, long) => { _c.set(0, 0, long).applyQuaternion(legTurn(_r, k)).applyQuaternion(turn).add(from); return _c.y - floor(_c.x, _c.z) - FREE; };
  let a, b; out.swing = 1; if (over(1, DRAWN) > 0) { out.long = DRAWN; return over(1, DRAWN) < .03; }
  if (over(1, SHUT) > 0) { a = SHUT; b = DRAWN; for (let i = 0; i < 12; i++) { const c = (a + b) / 2; if (over(1, c) > 0) a = c; else b = c; } out.long = a; return true; }
  // (the hill comes up to it: it is not swung out so far)
  out.long = SHUT; a = .2; b = 1; if (over(a, SHUT) < 0) { out.swing = a; return false; } for (let i = 0; i < 12; i++) { const c = (a + b) / 2; if (over(c, SHUT) > 0) a = c; else b = c; } out.swing = a; return true;
}
/** Where the frame is when it stands `over` to the left, its wheels at `at`. */
export function leant(at, turn, over, sag, place, way) { way.copy(turn).multiply(_s.setFromAxisAngle(Z, over)); return place.set(0, -sag, 0).applyQuaternion(way).add(at); }
const _place = new V(), _way = new Q();
/** Stood on its leg: out.over, how far to the left it leans then, and the leg (see props). False where that finds no ground. */
export function standing(at, turn, floor, sag, out = {}) {
  for (const over of [.14, .19, .24, .30, .10]) { leant(at, turn, over, sag, _place, _way); if (props(_place, _way, floor, out)) { out.over = over; return true; } } return false;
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
 * they look at what is done, look: [yaw, pitch] then; to pick it up from the ground: into: how near to its wheels they step then, near: [left foot, right foot, hips], how far each has gone in there,
 * paces: how far each foot is lifted, stoop: how far they bend for the bar, watch: how much they look at that }. floor(x, z).
 */
export function beside(pose, rider, ride, how, floor) {
  const { body, leg, step, hands, eyes, side: right_ = -1 } = how, { at, turn } = rider, m = -right_, stays = m > 0 ? 0 : 1, goes = 1 - stays;      // (on its left, unless `how.side` is 1)
  // upright there, whichever way it leans itself: in the axes of the body, which are its own
  _b.set(0, 0, -1).applyQuaternion(turn); const inv = _level.copy(turn).invert().multiply(_s.setFromAxisAngle(Y, atan2(-_b.x, -_b.z)));
  const place = (v) => v.applyQuaternion(inv), onto = (v, high) => { const w = _d.copy(v).applyQuaternion(turn).add(at), y = floor(w.x, w.z) + high; w.y = lerp(w.y, y, 1); return v.copy(w.sub(at).applyQuaternion(_s.copy(turn).invert())); };
  const swing = ease(0, .45, leg) * (1 - ease(.6, 1, leg)), lay = 1 - body, { near = NONE, paces = NONE, stoop = 0, watch = 0 } = how, in_ = (k) => m * ((how.into ?? BESIDE.x) - BESIDE.x) * near[k];
  // (the way to the bar that is to be taken up, from where the hips are)
  const bar = _bar.copy(rider.wrist[stays]).applyQuaternion(_s.copy(inv).invert()), faces = atan2(-(bar.x - m * BESIDE.x - in_(2)), -(bar.z - BESIDE.z)), turned_ = (k) => lerp(m * BESIDE.turn, faces, .7 * near[k]);
  // The feet
  const plant = _a.set(m * (BESIDE.x - .115) + in_(0), REST.ankle.y, BESIDE.z - .02).clone(); onto(place(plant), REST.ankle.y + .07 * paces[0]); const left = pose.ankle[stays], lift = sin(PI * step); left.lerpVectors(plant, _b.copy(left), step); left.y += .07 * lift;
  const flat = _q.copy(inv).multiply(_s.setFromAxisAngle(Y, turned_(0) * .6)); pose.foot[stays].slerpQuaternions(_r.copy(flat), _s.copy(pose.foot[stays]), step); pose.knee[stays].lerp(_b.set(-.12 * m, .05, -1).applyQuaternion(inv), 1 - body);
  const right = pose.ankle[goes], to = _c.copy(right).clone(), last = _b.copy(to).applyQuaternion(_s.copy(inv).invert()).clone(); last.x *= m; legOver(leg, last, right); right.x *= m; right.x += in_(1) * (1 - leg); place(right); if (leg < .4) {
    // (from the ground, however high that is there, on to its way over the wheel)
    const foot = onto(_b.copy(right), REST.ankle.y + .07 * paces[1]), flat_ = place(_ahead.set(0, REST.ankle.y, 0)).y; right.y = max(right.y + (foot.y - flat_ - .07 * paces[1]) * (1 - ease(0, .4, leg)), foot.y - .07 * paces[1]) + .07 * paces[1] * (1 - ease(0, .1, leg)); } if (leg >= 1) right.copy(to);
  // (the toes point back and down as it goes over, the knee out to the side)
  _r.copy(inv).multiply(_s.setFromAxisAngle(Y, turned_(1) * (1 - leg) - m * .55 * swing)).multiply(_s.setFromAxisAngle(X, -.75 * swing)); pose.foot[goes].slerpQuaternions(_r, _s.copy(pose.foot[goes]), ease(.62, 1, leg));
  // The hips over whichever foot stays; the trunk goes down over the bars as the leg goes up behind
  const reach = max(...hands), hips = _a.set(m * lerp(BESIDE.x, -.33, .5 * swing + .35 * reach * leg), .965 - .055 * swing - .03 * reach, BESIDE.z + .03 - .05 * swing); place(hips);
  onto(_b.copy(hips), 0); hips.copy(_b).add(place(_c.set(0, .965 - .055 * swing - .03 * reach, 0))); pose.pelvis.lerpVectors(hips, _b.copy(pose.pelvis), body);
  const fold = .10 + .20 * reach + .42 * swing + .10 * eyes, roll = m * .16 * swing, twist = m * BESIDE.turn * (1 - .55 * swing);
  _r.copy(inv).multiply(_s.setFromAxisAngle(Y, twist)).multiply(_s.setFromAxisAngle(X, -fold)).multiply(_s.setFromAxisAngle(Z, roll)); pose.pelvisQ.slerpQuaternions(_r, _s.copy(pose.pelvisQ), body);
  pose.waistQ.slerp(_r.setFromAxisAngle(X, -.05 - .05 * reach), lay); pose.chestQ.slerp(_r.setFromAxisAngle(X, .02 + .12 * swing), lay);
  // (the knee of the leg that goes over looks ahead while that is under them, and goes round with it: down and out when it is stretched out behind)
  _a.subVectors(REST.hip, REST.pelvis); _a.x *= m; _a.applyQuaternion(pose.pelvisQ).add(pose.pelvis); _b.subVectors(right, _a).applyQuaternion(_s.copy(inv).invert()).normalize(); pose.knee[goes].lerp(place(_c.set(m * lerp(.12, .55, swing), 0, -1).applyQuaternion(_r.setFromUnitVectors(_a.set(0, -1, 0), _b))), 1 - ease(.7, 1, leg));
  // The hands: hanging, or where the bars have them now
  trunk(pose);
  // Down to a bar that lies on the ground: they turn to it, and bend as far as the arm wants, the seat going back and down
  if (stoop > 0) {
    const hips_ = _hips.copy(pose.pelvis), base = [pose.pelvisQ, pose.waistQ, pose.chestQ].map((q, i) => _was[i].copy(q)), side = m > 0 ? -1 : 1, yaw = lerp(twist, faces, stoop); place(_ahead.set(-sin(yaw), 0, -cos(yaw)));
    const bends = (f) => {
      pose.pelvis.copy(hips_).addScaledVector(_ahead, -.17 * sin(min(f, 1.3)) * stoop); place(_c.set(0, -.20 * f * f / (.6 + f) * stoop, 0)); pose.pelvis.add(_c); if (near[2]) pose.pelvis.add(place(_c.set(in_(2), 0, 0)));
      pose.pelvisQ.copy(inv).multiply(_s.setFromAxisAngle(Y, yaw)).multiply(_s.setFromAxisAngle(X, -.10 - .62 * f)); pose.pelvisQ.slerpQuaternions(base[0], _r.copy(pose.pelvisQ), stoop);
      pose.waistQ.slerpQuaternions(base[1], _s.setFromAxisAngle(X, -.05 - .24 * f), stoop); pose.chestQ.slerpQuaternions(base[2], _s.setFromAxisAngle(X, -.14 * f), stoop); trunk(pose);
      return _c.set(side * REST.shoulder.x, REST.shoulder.y - REST.chest.y, REST.shoulder.z - REST.chest.z).applyQuaternion(_cq).add(_chest).distanceTo(rider.wrist[stays]);
    };
    // (as little as does; and where nothing does, what comes nearest)
    if (bends(0) > ARM) {
      let b = 0, least = 9; for (let f = .15; f < 1.8; f += .15) { const far = bends(f); if (far < least) { least = far; b = f; } } let lo = max(0, b - .15), hi = b + .15; for (let i = 0; i < 9; i++) { const c = lo + .382 * (hi - lo), d = lo + .618 * (hi - lo); if (bends(c) < bends(d)) hi = d; else lo = c; } b = (lo + hi) / 2;
      if (bends(b) < ARM) { let a = 0; for (let i = 0; i < 11; i++) { const c = (a + b) / 2; if (bends(c) > ARM) a = c; else b = c; } } bends(b);
    }
  } else if (near[2]) { pose.pelvis.add(place(_c.set(in_(2), 0, 0))); trunk(pose); }
  _s.copy(_cq).invert();
  for (let i = 0; i < 2; i++) {
    const s = i ? 1 : -1, held = hands[i === goes ? 1 : 0], free = _a.set(s * .075, -.50, -.13), wrist = _b.copy(rider.wrist[i]).sub(_chest).applyQuaternion(_s).sub(_c.set(s * REST.shoulder.x, REST.shoulder.y - REST.chest.y, REST.shoulder.z - REST.chest.z)), far = wrist.length(), most = .566; if (far > most) wrist.multiplyScalar(most / far);
    pose.wrist[i].lerpVectors(free, wrist, held); pose.wrist[i].addScaledVector(_c.set(s * .05, .03, -.10), sin(PI * held));
    pose.palm[i].slerpQuaternions(_r.setFromAxisAngle(X, .25), _q.copy(_s).multiply(rider.hand[i]), held); 
    // (the elbow goes round with the arm, out and under it, till they sit as one rides: on its own it would flip over as the hand comes up past it)
    pose.elbow[i].normalize().lerp(_c.set(s * .6, -1, 0).normalize().applyQuaternion(_r.setFromUnitVectors(AHEAD, _ahead.copy(pose.wrist[i]).normalize())), 1 - held * ease(.55, 1, body)); pose.curl[i] = lerp(.32, lerp(.10, .72, ease(.6, 1, held)), ease(0, .3, held)); rider.grip[i] = ease(.72, 1, held);
  }
  // and the eyes
  if (eyes > 0) {
    let [yaw, pitch] = how.look; if (watch > 0) { _a.copy(_chest).applyQuaternion(_s.copy(inv).invert()); _a.y += .22; _a.subVectors(bar, _a); const far = Math.hypot(_a.x, _a.z); yaw = lerp(yaw, m * atan2(-_a.x, -_a.z), watch); pitch = lerp(pitch, max(-1.15, atan2(_a.y, far)), watch); }
    pose.headQ.slerp(_r.copy(inv).multiply(_s.setFromAxisAngle(Y, m * yaw)).multiply(_q.setFromAxisAngle(X, pitch)), eyes);
  }
  return pose;
}

/** Where the ribs are, and how they lie. */
function trunk(pose) {
  _cq.copy(pose.pelvisQ); _chest.subVectors(REST.waist, REST.pelvis).applyQuaternion(_cq).add(pose.pelvis); _cq.multiply(pose.waistQ); _chest.add(_a.subVectors(REST.chest, REST.waist).applyQuaternion(_cq)); _cq.multiply(pose.chestQ);
}

/** Seconds it takes to pick it up from the ground, before they get on. */
export const RAISE = 2.0;
/** So far into that: in to it, down for the bar, and up with it, the feet coming back from under it. from: how it lay (radians, less than 0). */
export function liftingUp(t, from, out = {}) {
  const pace = (a, b) => sin(PI * clamp((t - a) / (b - a), 0, 1)), rise = clamp((t - .74) / 1.04, 0, 1); gettingOn(0, out); out.into = lerp(-.24, .12, clamp((-from - .6) / .6, 0, 1));
  out.near = [ease(.16, .48, t) * (1 - ease(1.42, 1.76, t)), ease(0, .34, t) * (1 - ease(1.18, 1.52, t)), ease(.04, .52, t) * (1 - ease(1.16, 1.78, t))]; out.paces = [pace(.16, .48) + pace(1.42, 1.76), pace(0, .34) + pace(1.18, 1.52)];
  out.stoop = ease(.06, .62, t) * (1 - ease(1.50, 1.96, t)); out.watch = ease(0, .40, t) * (1 - ease(1.30, 1.95, t)); out.hands = [ease(.22, .68, t), ease(1.22, 1.72, t)]; out.tips = lerp(from, HELD, rise * rise * rise * (10 - rise * (15 - 6 * rise))); return out;
}
/** So far into getting on (seconds): what `beside` is told; and how the bicycle is held meanwhile. from: how far over it stood; held: they have it by the bars already. */
export function gettingOn(t, out = {}, from = HELD, held = false) {
  out.near = out.paces = NONE; out.stoop = out.watch = 0;
  out.hands = held ? [1, 1] : [ease(.02, .52, t), ease(.10, .66, t)]; out.step = ease(1.38, 1.78, t); out.leg = easy(.44, 1.62, t); out.body = ease(.98, 1.74, t); out.eyes = 1 - ease(1.25, 1.95, t); out.tips = lerp(from, HELD, ease(.34, .98, t)) * (1 - ease(1.05, 1.80, t));
  // first the bars, then what is before them
  out.look = [lerp(-.62, -.10, ease(.35, 1.3, t)), lerp(-.62, -.34, ease(.5, 1.5, t))]; return out;
}
/** And of getting off it: the leg back over, and it is let down on its own leg, leaning `rest`; or, without that, laid down to the other side, as far as the arm goes, and from there it falls by itself. */
export const LAYS = [1.04, 1.52];                  // when they begin to push it over; and let go of it
export function gettingOff(t, lies, out = {}, rest = null) {
  out.near = out.paces = NONE; out.stoop = out.watch = 0;
  out.body = 1 - ease(.12, .86, t); out.leg = 1 - easy(.08, 1.16, t); out.step = 1 - ease(.02, .40, t); const lets = LAYS[1];
  out.hands = [1 - ease(lets - .08, lets + .42, t), 1 - ease(.98, 1.32, t)]; out.eyes = ease(.15, .7, t) * (1 - ease(1.75, OFF - .05, t)); out.look = [lerp(-.15, -.72, ease(.5, 1.5, t)), lerp(-.42, -.78, ease(.8, 1.7, t))];
  const pushed = .50 * ease(LAYS[0], lets + .10, t); out.tips = HELD * .9 * ease(.05, .55, t) * (1 - ease(LAYS[0] - .12, lets, t)) - (t < lets - .02 ? pushed : max(pushed, lerp(.42, lies, falls(t - lets + .30, .98))));
  // (or let down on to its leg, and only then let go of)
  if (rest !== null) out.tips = lerp(HELD * .9 * ease(.05, .55, t), rest, ease(1.00, 1.46, t)); return out;
}
