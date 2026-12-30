// How STORK brings ARGALI down and takes it up again: where the hoist and the
// machine under it are at a moment, over a pad with its own axes (y up, metres,
// the rover's nose along -z). Nothing is drawn here (tools/rovertest.js runs it).
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { DOCK } from './dock.js';

const { clamp, lerp, smoothstep, smootherstep } = MathUtils;
export const FALL = 9.5;                      // seconds from first sight to the hover
const HIGH = 930, ASIDE = 1450;               // metres up and off, when it is first seen
const HOVER = 7.4;                            // of the wheels over the ground, still docked
const STILL = 1.3, LOWER = 4.4, FREE = 1.5, STOW = 1.7, CLIMB = 8;
export const HANDOVER = FALL + STILL + LOWER; // the wheels are down

const _a = new Vector3(), _b = new Vector3(), _c = new Vector3(), _up = new Vector3(), _z = new Vector3(), _x = new Vector3(), _m = new Matrix4(), _q = new Quaternion();
const UP = new Vector3(0, 1, 0);

/** Where the hoist's middle is `t` seconds into its way in, from the quarter `way.from`. The end of it is a hover. */
export function inbound(t, way, out) {
  const s = Math.max(0, 1 - t / FALL), far = ASIDE * s ** 2.9;
  // straight down the last stretch, and never a corner on the way
  return out.set(way.from.x * far, HOVER + DOCK.y + way.high * HIGH * s ** 2.35, DOCK.z + way.from.z * far);
}
function outbound(t, way, out) {
  const k = Math.max(0, t), u = k ** 4 / (k * k + 2.6 * k + 3.2);
  return out.set(way.off.x * 7.4 * u, HOVER + DOCK.y + way.high * 6.2 * u, DOCK.z + way.off.z * 7.4 * u);
}

/** The attitude that makes this way through the air, and what it asks of the engines. */
export function ride(path, t, way, g, out, ease = 1) {
  const h = .32;                                  // it answers its helm in a third of a second
  path(t - h, way, _a); path(t, way, _b); path(t + h, way, _c);
  _up.copy(_a).add(_c).addScaledVector(_b, -2).divideScalar(h * h).addScaledVector(UP, Math.max(g, 3));
  const pull = _up.length();
  // it leans into its brakes no further than half way
  _up.divideScalar(pull);
  const lean = Math.acos(clamp(_up.y, -1, 1));
  _up.lerp(UP, 1 - ease * Math.min(1, .62 / Math.max(lean, 1e-6))).normalize();
  _z.set(0, 0, 1).addScaledVector(_up, -_up.z).normalize();
  _x.crossVectors(_up, _z);
  out.hoist.position.copy(_b);
  out.hoist.quaternion.setFromRotationMatrix(_m.makeBasis(_x, _up, _z));
  out.thrust = clamp(pull / Math.max(g, 3) * .85, .3, 1.75);
  out.speed = _c.distanceTo(_a) / (2 * h);
}

const AHEAD = { from: { x: 0, z: 1 }, off: { x: .5, z: -.87 }, high: 1 };
export function deliveryPose() {
  return { hoist: { position: new Vector3(), quaternion: new Quaternion() }, rover: { position: new Vector3(), quaternion: new Quaternion() },
    // of the hooks: on the machine or how far they hang; of the engines; and whether it is over
    held: true, slack: 0, thrust: 0, speed: 0, height: 0, over: false, down: false, legs: 0 };
}

/**
 * `t` seconds of a machine set down on the pad; from HANDOVER on the wheels carry it and it is no longer ours.
 * g: gravity; way: { from, off } the quarters it comes from and leaves to, { high } how steeply.
 */
export function setDown(t, { g = 9.81, way = AHEAD } = {}, out = deliveryPose()) {
  out.over = false; out.down = t >= HANDOVER; out.held = t < HANDOVER + .55;
  const gone = HANDOVER + FREE + STOW * .55;
  if (t < gone) ride(inbound, Math.min(t, FALL + 1), way, g, out);
  else ride(outbound, t - gone, way, g, out, smoothstep(t, gone, gone + 1.6));
  // a hover is never quite still, less so with something swinging under it
  const live = smoothstep(t, FALL - 1.2, FALL + .4) * (1 - smoothstep(t, gone, gone + 1));
  out.hoist.position.x += live * .055 * Math.sin(t * 1.13); out.hoist.position.z += live * .07 * Math.sin(t * .83 + 1); out.hoist.position.y += live * .045 * Math.sin(t * 1.61);
  out.hoist.quaternion.multiply(_q.setFromAxisAngle(_x.set(1, 0, 0), live * .008 * Math.sin(t * .97))).multiply(_q.setFromAxisAngle(_x.set(0, 0, 1), live * .010 * Math.sin(t * 1.21 + 2)));
  // the engines have less to carry once the wheels do
  if (out.down) out.thrust *= lerp(1, .55, smoothstep(t, HANDOVER, HANDOVER + .8));
  const paid = LOWER_AT(t) * (HOVER + .02);
  hang(out, paid, t, 1);
  out.slack = out.held ? 0 : Math.max(0, paid - DROP) * (1 - smootherstep(t, HANDOVER + .75, HANDOVER + .75 + STOW));
  out.height = out.hoist.position.y - DOCK.y;
  out.over = t > gone + CLIMB;
  return out;
}
const DROP = .05;
const LOWER_AT = (t) => smootherstep(t, FALL + STILL * .6, HANDOVER);

/** The machine on its lines, `paid` metres under where it docks: it swings a little, the more the longer they are. */
function hang(out, paid, t, sign) {
  const { hoist, rover } = out;
  const swing = clamp(paid / 5, 0, 1) * Math.exp(-Math.max(0, t - FALL - STILL) * .22 * sign);
  rover.position.set(-DOCK.x, -DOCK.y, -DOCK.z).applyQuaternion(hoist.quaternion).add(hoist.position);
  rover.quaternion.copy(hoist.quaternion).slerp(_q.identity(), clamp(paid / 1.5, 0, 1));
  rover.position.y -= paid;
  rover.position.x += swing * .16 * Math.sin(t * 1.5); rover.position.z += swing * .20 * Math.sin(t * 1.35 + .7);
  rover.quaternion.multiply(_q.setFromAxisAngle(_x.set(0, 1, 0), swing * .035 * Math.sin(t * .9))).multiply(_q.setFromAxisAngle(_x.set(1, 0, 0), swing * .02 * Math.sin(t * 1.35 + 1.2)));
}

const REACH = 1.9, TAKE = .7, RAISE = 3.2;
export const LIFTED = FALL * .8 + STILL + REACH + TAKE;   // the lines take its weight
/** Fetching it: `rest` is where it stands (position and quaternion in the pad's axes). */
export function pickUp(t, { g = 9.81, way = AHEAD, rest }, out = deliveryPose()) {
  const fall = FALL * .8, hover = fall + STILL, up = LIFTED + RAISE;
  out.over = false; out.down = t < LIFTED; out.held = t > hover + REACH;
  if (t < up) ride((s, k, o) => inbound(s / .8, k, o), Math.min(t, fall + 1), way, g, out);
  else ride(outbound, t - up, way, g, out, smoothstep(t, up, up + 1.6));
  const live = smoothstep(t, fall - 1, fall + .4) * (1 - smoothstep(t, up, up + 1));
  out.hoist.position.x += live * .05 * Math.sin(t * 1.13); out.hoist.position.z += live * .06 * Math.sin(t * .83 + 1); out.hoist.position.y += live * .04 * Math.sin(t * 1.61);
  const taken = smootherstep(t, LIFTED, up);
  if (t < LIFTED) { out.rover.position.copy(rest.position); out.rover.quaternion.copy(rest.quaternion); }
  else {
    hang(out, (1 - taken) * HOVER, t, -.2);
    const first = 1 - smoothstep(t, LIFTED, LIFTED + 1.1);
    out.rover.position.lerp(rest.position, first); out.rover.quaternion.slerp(rest.quaternion, first);
  }
  out.slack = smootherstep(t, hover, hover + REACH) * (HOVER - .1);
  out.height = out.hoist.position.y - DOCK.y;
  out.over = t > up + CLIMB;
  return out;
}
