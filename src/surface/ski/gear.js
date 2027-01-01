// A pair of skis and the poles to them, as ../board/run.js has what is worn on the snow: what goes
// by them, how one steps into them and takes the poles, and how they are shown. The flow is the board's.
import * as THREE from 'three';
import { Plumes } from '../../rover/plume.js';
import { spine, turned } from '../explorer/posture.js';
import { REST } from '../explorer/rig.js';
import { FLAME, glows, throws } from '../board/gear.js';
import { Trail } from '../board/trail.js';
import { EdgeSpray, Skis } from '../snow-gear.js';
import { DAFFY, EAGLE, SKI, SkiRide } from './ride.js';
import { APART, LAID, SOLE, Skier, reaches } from './stance.js';

const { clamp, lerp, smoothstep, smootherstep } = THREE.MathUtils;
const { abs, atan2, hypot, max, min, sign, sin, PI } = Math;
const V = THREE.Vector3, Q = THREE.Quaternion, UP = new V(0, 1, 0), LEVEL = new Q(), ACROSS = new Q();
const _a = new V(), _b = new V(), _c = new V(), _d = new V(), _q = new Q(), _r = new Q();

export class SkiWorn {
  constructor(kit, scene) {
    this.skis = new Skis(kit); this.root = this.skis.root; this.root.visible = false; scene.add(this.root);
    this.fire = this.skis.jets.map((_, i) => new Plumes(scene, [[0, 0, 0]], { scale: .76 * .0165 / .35, seed: 21 + i, name: 'ski-plume', quick: 30 }));
    this.spray = new EdgeSpray(scene); this.turnOf = 0;
  }
  get roots() { return [this.root]; }
  dress(dt, { rider, burn, glow }, ctx, front) {
    const { skis, fire } = this; skis.setDetail(this.root.position.length() / max(.25, ctx.zoom ?? 1)); skis.setEnvironment(ctx.environment, ctx.intensity); glows(skis.uniforms, glow); this.lay(rider);
    skis.jets.forEach((jet, i) => { jet.getWorldPosition(_a); jet.getWorldQuaternion(_q).multiply(FLAME); fire[i].update(dt, burn > .02 ? { position: _a, quaternion: _q } : null, burn * 1.25, ctx.air, ctx.night, 30, ctx.front ? front : 0); });
  }
  lay(rider) {
    const { skis } = this; skis.pair.forEach((node, i) => { node.position.copy(rider.skis[i].at); node.quaternion.copy(rider.skis[i].turn); }); skis.poles.forEach((node, i) => { node.position.copy(rider.poles[i].at); node.quaternion.copy(rider.poles[i].turn); });
    this.root.updateMatrixWorld(true);
  }
  dark(dt) { this.root.visible = false; for (const f of this.fire) f.update(dt, null, 0, 0, 0, 9); }

  /** The inside edge of the ski that carries them: the one away from the turn. In a wedge both do, each in its turn. */
  edge(ride, out, rider) {
    const wedge = ride.wedge || 0, both = wedge > .15, i = both ? (this.turnOf ^= 1) : ride.edge > 0 ? 0 : 1, s = both ? (i ? -1 : 1) : sign(ride.edge || 1), ski = rider.skis[i], skid = max(abs(sin(ride.slip)), .42 * wedge), { from, to } = out;
    out.skid = skid; out.press = max(throws(ride, ride.edge, abs(sin(ride.slip))), .62 * wedge * smoothstep(ride.speed, .6, 6), .34 * ride.skate * max(0, sin(2 * ride.stride - .5)) * smoothstep(ride.speed, 1, 4));
    from.set(s * SKI.wide, .01, -.34).applyQuaternion(ski.turn).add(ski.at).applyQuaternion(ride.turn).add(ride.at); to.set(s * SKI.wide, .01, .60).applyQuaternion(ski.turn).add(ski.at).applyQuaternion(ride.turn).add(ride.at);
    out.out.set(-s, 0, 0).applyQuaternion(ride.turn); out.out.addScaledVector(ride.normal, -out.out.dot(ride.normal)).normalize().lerp(ride.travel, .75 * skid).normalize(); return out;
  }
}

/** Two lines in the snow, one to a ski. */
const PRINT = { ...SKI, print: 2 };
class Traces {
  constructor(tracks) { this.two = [-1, 1].map((side) => ({ side, trail: new Trail(tracks, PRINT), as: { pos: new V(), at: new V(), turn: new Q() } })); }
  end() { for (const { trail } of this.two) trail.end(); }
  rests(ride, ground) { for (const { side, trail, as } of this.two) { as.turn.copy(ride.turn); as.pos.set(side * LAID, 0, 0).applyQuaternion(ride.turn).add(ride.pos); trail.rests(as, ground); } }
  update(ride, ground, rider) {
    this.two.forEach(({ trail, as }, i) => {
      const ski = rider.skis[i]; as.pos.set(ski.at.x, 0, ski.at.z).applyQuaternion(ride.turn).add(ride.pos); as.turn = ride.turn; as.travel = ride.travel; as.normal = ride.normal; as.way = ride.way; as.squeeze = ride.squeeze; as.hung = ride.hung;
      as.slip = ride.slip + ski.yaw; as.edge = ski.roll; as.grounded = ride.grounded && ski.on; trail.update(as, ground);
    });
  }
}

/**
 * Out of the snow between them and into them, or back. k: how far each boot has got, the left one first; stoop: how far down
 * they are to the poles; next: what is looked at: 0 the right ski, 1 the left, 2 the poles.
 */
function step(pose, { stood, rider, body }, k, { lean, stoop, next, hands }) {
  const grav = _a.copy(UP).applyQuaternion(_q.copy(body).invert());
  for (let i = 0; i < 2; i++) {
    const s = i ? 1 : -1, seat = pose.ankle[i], from = _b.set(stood.x + s * .10, REST.ankle.y + .004, stood.z + .035), u = smootherstep(k[i], 0, 1), up = sin(PI * u);
    seat.lerpVectors(from, _c.copy(seat), u); seat.y += .15 * up; seat.z += .04 * up; pose.foot[i].slerpQuaternions(_q.setFromAxisAngle(UP, -s * .10), _r.copy(pose.foot[i]), u); pose.toe[i] = 0;
    // (the toe goes in first, and then the heel is pressed down)
    if (up > .01) pose.foot[i].multiply(_q.setFromAxisAngle(_c.set(1, 0, 0), -.34 * sin(PI * min(1, u * 1.08)) * (u > .5 ? 1 : 2 * u)));
    pose.knee[i].lerp(_c.set(s * .12, .1, -1), 1 - u);
  }
  const on = (k[0] + k[1]) / 2, hip = lerp(.955, .935, on) - .035 * (sin(PI * k[0]) + sin(PI * k[1]));
  _b.set(lerp(stood.x, 0, on), 0, lerp(stood.z + .02, .03, on)); _b.x += -.08 * sin(PI * min(1, k[1] * 1.1)) + .10 * sin(PI * k[0]);
  const rides = smoothstep(min(k[0], k[1]), .6, 1) * (1 - rider.apart); pose.pelvis.lerpVectors(_c.copy(grav).multiplyScalar(hip).add(_b), _d.copy(pose.pelvis), rides);
  pose.pelvisQ.slerp(_q.setFromUnitVectors(UP, grav), 1 - rides); pose.waistQ.slerp(LEVEL, 1 - rides); pose.chestQ.slerp(LEVEL, 1 - rides);
  const bend = lean * (1 - stoop); pose.pelvisQ.multiply(_q.setFromAxisAngle(_c.set(1, 0, 0), -.10 * bend)); pose.chestQ.multiply(_q.setFromAxisAngle(_c, -.14 * bend));
  if (stoop > .001) {
    pose.pelvis.lerp(_c.copy(grav).multiplyScalar(.56).add(_d.set(0, 0, .17)), stoop); pose.pelvisQ.slerp(turned(_r, .84, 0, 0), stoop); pose.waistQ.slerp(turned(_r, .30, 0, 0), stoop); pose.chestQ.slerp(turned(_r, .26, 0, 0), stoop);
    for (let i = 0; i < 2; i++) { pose.knee[i].x += (i ? 1 : -1) * .16 * stoop; reaches(pose, i, rider.skis[i], hands); }
  }
  // the eyes are on what is next
  spine(pose, _d).add(pose.pelvis); const side = next < 1 ? lerp(LAID, -LAID, next) : lerp(-LAID, 0, next - 1); _b.set(side, .06, lerp(.02, -.34, max(0, next - 1))).sub(_d);
  pose.headQ.slerp(_q.setFromAxisAngle(_c.set(1, 0, 0), max(-1.25, atan2(_b.y, hypot(_b.x, _b.z)))).premultiply(_r.setFromAxisAngle(UP, clamp(atan2(-_b.x, max(.42, -_b.z)), -.6, .6))), lean);
}
const TAKES = 1.92, GIVES = .98;                            // seconds into each: a hand shuts on the poles, and lets them go

export const skiGear = {
  id: 'ski', across: ACROSS, seats: [{ x: -APART, turn: 0 }, { x: APART, turn: 0 }], sole: SOLE,
  words: Object.fromEntries(['coming', 'promptOn', 'promptOff', 'promptStill', 'stopFirst', 'hintGo', 'hintAir', 'hintLift', 'grab'].map((k) => [`board.${k}`, `ski.${k}`])),
  shows: { [EAGLE]: 'ski.eagle', [DAFFY]: 'ski.daffy' },      // (what is not a hand on a ski has a name of its own)
  ends: [-LAID, LAID].map((x) => new V(x, .09, .03)),
  beside: .36, stand: [.08, .26, .60], round: 7.5,
  on: 2.95, off: 2.75, rides: .70, leaves: 1.45, looks: 2.50,
  Ride: SkiRide, Rider: Skier, Trail: Traces,
  wear: (kit, scene) => new SkiWorn(kit, scene),

  /** In between the tails, from behind: round the end of a ski, if one stands beside them or before them. */
  route(at, goal) {
    const s = sign(at.x || 1), wide = abs(at.x); goal.set(0, 0, this.beside); if (wide < .15 && at.z > -.80) return at.z > .2 && at.z < 1.5;
    if (at.z > .95) { if (wide >= .15) goal.z = max(1.12, at.z - .15); }
    else if (at.z < -.80 && wide < .62) goal.set(s * .80, 0, min(at.z, -1.02));      // (round the tips, and not over them)
    else goal.set(s * max(.72, min(wide, 1.1)), 0, 1.16); return wide < .15 && at.z > .95;
  },

  stepsOn(t, pose, who) {
    const { rider } = who; rider.lying = t < 2.22 ? 1 : 0; rider.taken.fill(smoothstep(t, TAKES, TAKES + .07));
    step(pose, who, [smoothstep(t, .74, 1.32), smoothstep(t, .10, .70)], { lean: 1 - smoothstep(t, 2.1, 2.7), stoop: smootherstep(t, 1.16, 1.80) * (1 - smootherstep(t, 2.02, 2.72)), hands: smootherstep(t, 1.24, 1.84) * (1 - smootherstep(t, 2.0, 2.5)), next: smoothstep(t, .55, .85) + smoothstep(t, 1.15, 1.45) });
    who.clasps(1 - smoothstep(t, 1.24, 1.34), 1 - smoothstep(t, .62, .72)); return 1 - smootherstep(t, .1, .85);
  },
  stepsOff(t, pose, who) {
    const { rider } = who; rider.lying = 1; rider.taken.fill(1 - smoothstep(t, GIVES, GIVES + .07));
    step(pose, who, [1 - smoothstep(t, 1.50, 2.05), 1 - smoothstep(t, 2.05, 2.62)], { lean: smoothstep(t, .1, .6) * (1 - smoothstep(t, 2.2, 2.75)), stoop: smootherstep(t, .30, .94) * (1 - smootherstep(t, 1.10, 1.66)), hands: smootherstep(t, .36, .94) * (1 - smootherstep(t, 1.06, 1.5)), next: 2 - smoothstep(t, 1.2, 1.5) - smoothstep(t, 1.9, 2.15) });
    who.clasps(smoothstep(t, 1.46, 1.56), smoothstep(t, 2.0, 2.1)); return smootherstep(t, 1.7, 2.75);
  },
};
