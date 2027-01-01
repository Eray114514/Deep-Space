// What is worn to ride the snow, for run.js: what goes by it, where the straps of the hoist take
// hold of it, how one steps on and off, and how all of it is shown. This is the one board; the
// pair of skis is ../ski/gear.js.
import * as THREE from 'three';
import { Plumes } from '../../rover/plume.js';
import { spine } from '../explorer/posture.js';
import { REST } from '../explorer/rig.js';
import { EdgeSpray, SnowBoard } from '../snow-gear.js';
import { BOARD, Ride } from './ride.js';
import { ACROSS, Rider, SEATS } from './stance.js';
import { Trail } from './trail.js';

const { clamp, lerp, smoothstep, smootherstep, damp } = THREE.MathUtils;
const { abs, atan2, hypot, max, sign, sin, PI } = Math;
const V = THREE.Vector3, Q = THREE.Quaternion, UP = new V(0, 1, 0), LEVEL = new Q();
export const FLAME = new Q().setFromUnitVectors(new V(0, -1, 0), new V(0, 0, -1));
const _a = new V(), _b = new V(), _c = new V(), _d = new V(), _q = new Q(), _r = new Q();

/** How much snow an edge throws up, 0..1. */
export const throws = (ride, edge, skid) => max(smoothstep(abs(edge), .14, .80) * smoothstep(ride.speed, 4, 13) * .55 * clamp(ride.squeeze, .4, 1.8), skid * 1.05);

/** The lights and the glow of what burns, the same on all of it. heat: how hot, 0..1; lit: how bright it is for who rides; dim: for the night. */
export function glows(u, { heat, lit, dim, night, wet, up }) {
  u.uDust.value.set(.90, .93, .97, .22); u.uWet.value = wet; u.uUp.value.copy(up);
  u.uLampHigh.value.set(dim * lit, dim * lit, .7 * dim, heat * lerp(12, 5, night)); u.uGlowA.value.set(.75, .88, 1).multiplyScalar(heat * dim); u.uGlowC.value.set(1, .1, .05).multiplyScalar(.6 * dim * lit);
}

export class BoardWorn {
  constructor(kit, scene) {
    this.board = new SnowBoard(kit); this.root = this.board.root; this.root.visible = false; scene.add(this.root);
    this.fire = this.board.nozzles.map((_, i) => new Plumes(scene, [[0, 0, 0]], { scale: .0165 / .35, seed: 3 + i, name: 'board-plume', quick: 30 }));
    this.spray = new EdgeSpray(scene);
  }
  get roots() { return [this.root]; }
  /** Every frame, its root where it lies. on: of who rides; open, fold: of the seats; burn; ctx, front: as run.js has them. */
  dress(dt, { ride, open, fold, burn, glow }, ctx, front) {
    const { board, fire } = this; board.setDetail(this.root.position.length() / max(.25, ctx.zoom ?? 1)); board.setEnvironment(ctx.environment, ctx.intensity);
    for (let i = 0; i < 2; i++) board.seat(i, { open: open[i], fold });
    board.aim(ride.grounded ? .06 : .42, .12 * ride.steer); this.root.updateMatrixWorld(true); glows(board.uniforms, glow);
    board.nozzles.forEach((n, i) => { const { jet } = n.userData; jet.getWorldPosition(_a); jet.getWorldQuaternion(_q).multiply(FLAME); fire[i].update(dt, burn > .02 ? { position: _a, quaternion: _q } : null, burn * 1.25, ctx.air, ctx.night, 30, ctx.front ? front : 0); });
  }
  dark(dt) { this.root.visible = false; for (const f of this.fire) f.update(dt, null, 0, 0, 0, 9); }

  /** The edge that is in the snow, away from the turn; across the way it goes, and in a skid ahead of it. Into `out`: from, to, out, press, skid. */
  edge(ride, out) {
    const s = sign(ride.edge || 1), skid = abs(sin(ride.slip)), { from, to } = out; out.skid = skid; out.press = throws(ride, ride.edge, skid);
    from.set(s * BOARD.wide, .01, -.30).applyQuaternion(ride.turn).add(ride.at); to.set(s * BOARD.wide, .01, .62).applyQuaternion(ride.turn).add(ride.at); if (ride.way < 0) { _c.copy(from); from.copy(to); to.copy(_c); }
    out.out.set(-s, 0, 0).applyQuaternion(ride.turn); out.out.addScaledVector(ride.normal, -out.out.dot(ride.normal)).normalize().lerp(ride.travel, .75 * skid).normalize(); return out;
  }
}

class Trace {
  constructor(tracks) { this.trail = new Trail(tracks); }
  end() { this.trail.end(); }
  rests(ride, ground) { this.trail.rests(ride, ground); }
  update(ride, ground) { this.trail.update(ride, ground); }
}

/** One foot after the other between the snow behind it and the seats; `k`: how far each has got; next: which of them is looked at, 0 the front one. */
function step(pose, { stood, ride, body }, k, lean, next) {
  const grav = _a.copy(UP).applyQuaternion(_q.copy(body).invert());
  for (let i = 0; i < 2; i++) {
    const s = i ? 1 : -1, seat = pose.ankle[i], from = _b.set(stood.x + s * .11, REST.ankle.y + .004, stood.z + .035), u = smootherstep(k[i], 0, 1), up = sin(PI * u);
    seat.lerpVectors(from, _c.copy(seat), u); seat.y += .17 * up; seat.z += .03 * up;
    pose.foot[i].slerpQuaternions(_q.setFromAxisAngle(UP, -s * .12), _r.copy(pose.foot[i]), u); pose.toe[i] = 0;
    if (up > .01) pose.foot[i].multiply(_q.setFromAxisAngle(_c.set(1, 0, 0), -.30 * sin(2 * PI * u)));
    pose.knee[i].lerp(_c.set(s * .08, .1, -1), 1 - u);
  }
  // the weight goes over whichever foot stays
  const on = smoothstep((k[0] + k[1]) / 2, .1, .95), hip = lerp(.96, pose.pelvis.length(), on) - .035 * (sin(PI * k[0]) + sin(PI * k[1]));
  _b.set(lerp(stood.x, pose.pelvis.x, on), 0, lerp(stood.z + .02, pose.pelvis.z * .5, on)); _b.x += .07 * sin(PI * Math.min(1, k[0] * 1.1)) - .11 * sin(PI * k[1]);
  pose.pelvis.lerpVectors(_c.copy(grav).multiplyScalar(hip).add(_b), _d.copy(pose.pelvis), smoothstep(k[1], .4, 1));
  // (upright on the snow: how one rides comes with the board)
  pose.pelvisQ.slerp(_q.setFromUnitVectors(UP, grav), 1 - on); pose.waistQ.slerp(LEVEL, 1 - on); pose.chestQ.slerp(LEVEL, 1 - on);
  // looked at while it is done: bent to it a little
  const bend = lean * (1 - .5 * on); pose.pelvisQ.multiply(_q.setFromAxisAngle(_c.set(1, 0, 0), -.10 * bend)); pose.chestQ.multiply(_q.setFromAxisAngle(_c, -.14 * bend));
  // the eyes are on the seat that is next
  spine(pose, _d).add(pose.pelvis); _b.set(lerp(SEATS[0].x, SEATS[1].x, next), .08, 0).sub(_d);
  pose.headQ.slerp(_q.setFromAxisAngle(_c, max(-1.25, atan2(_b.y, hypot(_b.x, _b.z)))).premultiply(_r.setFromAxisAngle(UP, clamp(atan2(-_b.x, max(.42, -_b.z)), -.6, .6))), lean);
}

export const boardGear = {
  id: 'board', words: {}, across: ACROSS, seats: SEATS, sole: .021,
  ends: SEATS.map(({ x }) => new V(0, .07, x)),              // where the straps are made fast
  beside: .40, round: 4.5, stand: [.35, .28, .62],                       // metres behind it where one stands to step on: and how far from there one may
  on: 2.6, off: 2.05, rides: 1.1, leaves: .90, looks: 2.10,  // seconds to step on and off; when it is ridden and no more; when they look up
  Ride, Rider, Trail: Trace,
  wear: (kit, scene) => new BoardWorn(kit, scene),

  /** Where one walks to, from `at` (in the axes of the body): to the side the heels go to, round an end of it. */
  route(at, goal) { goal.set(0, 0, this.beside); if (at.z < .24) { const s = sign(at.x || 1); goal.set(s * 1.25, 0, at.z < -.2 && abs(at.x) < .95 ? at.z : .5); } return at.z >= .24; },

  /** `t` seconds into stepping on, over how they will ride it. Gives how much of their eyes is still where they were. who: { stood, ride, body, clasps } */
  stepsOn(t, pose, who) {
    step(pose, who, [smoothstep(t, .12, .80), smoothstep(t, .95, 1.62)], 1 - smoothstep(t, 1.56, 2.30), smoothstep(t, .70, 1.05)); who.clasps(1 - smoothstep(t, .74, .92), 1 - smoothstep(t, 1.56, 1.74));
    return 1 - smootherstep(t, .1, .85);
  },
  /** And off it: how much of their eyes is where a walker's are. */
  stepsOff(t, pose, who) {
    step(pose, who, [1 - smoothstep(t, 1.20, 1.77), 1 - smoothstep(t, .57, 1.13)], smoothstep(t, .34, 1.0) * (1 - smoothstep(t, 1.5, 2.05)), 1 - smoothstep(t, .97, 1.27)); who.clasps(smoothstep(t, 1.01, 1.19), smoothstep(t, .37, .55));
    return smootherstep(t, 1.0, 2.05);
  },
};
