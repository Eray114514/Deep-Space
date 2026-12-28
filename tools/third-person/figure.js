// The explorer, dressed and moved: carried as the one whom motion.js follows
// carried themselves, over boots that are where steps.js has put them. The
// model, the skeleton and the suit's material are the game's own.
import * as THREE from 'three';
import { Rig, Pose, REST } from '/src/surface/explorer/rig.js';
import { airborne, chestTurn, hangArm, handTurn, turned } from '/src/surface/explorer/posture.js';
import { under } from '/src/surface/explorer/gait.js';
import { explorerModel } from '/src/surface/explorer/model.js';
import { explorerSuitMaterial } from '/src/surface/explorer/suit-finish.js';
import { clamp, lerp, smoothstep, wrap, ease, PACE } from './mover.js';
import { height } from './course.js';
import { Motion, loadTakes, ARM, FOOT, WIDE } from './motion.js';

const V = THREE.Vector3, Q = THREE.Quaternion;
const { sin, cos, max, min, abs, PI, hypot } = Math;
const TAU = PI * 2, Y = new V(0, 1, 0);

/** Something that follows with weight: it is late, and goes a little past. */
class Follow {
  constructor(rate, damp) { this.rate = rate * TAU; this.damp = damp; this.x = 0; this.v = 0; }
  to(target, dt, shove = 0) {
    for (let left = dt; left > 1e-6; left -= .008) {
      const h = min(left, .008);
      this.v += (this.rate * this.rate * (target - this.x) - 2 * this.damp * this.rate * this.v + shove) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
  set(x) { this.x = x; this.v = 0; }
}

export class Figure {
  constructor(scene) {
    this.root = new THREE.Group();
    scene.add(this.root);
    this.rig = new Rig();
    this.root.add(...this.rig.bones);
    this.material = explorerSuitMaterial();
    this.meshes = [];
    this.gloves = []; this.hand = [new Q(), new Q()]; this.arm = [0, 1].map(() => ({ q: new Q(), f: new V(), x: new V(), v: new V(), fx: new V(), fv: new V(), w: new V(), fw: new V() }));
    this.pose = new Pose();
    this.other = new Pose();
    this.ready = Promise.all([explorerModel(), loadTakes()]).then(([parts, takes]) => {
      this.motion = new Motion(takes);
      for (const name of ['lower', 'arms', 'upper', 'pack']) {
        const mesh = new THREE.SkinnedMesh(parts[name], this.material);
        mesh.name = `explorer-${name}`; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.castShadow = mesh.receiveShadow = true;
        mesh.bind(this.rig.skeleton, new THREE.Matrix4());
        this.root.add(mesh); this.meshes.push(mesh);
      }
      this.gloves = parts.gloves.map((g) => {
        const mesh = new THREE.Mesh(g, this.material);
        mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true;
        mesh.updateMorphTargets(); this.root.add(mesh);
        return mesh;
      });
    });
    this.reset();
  }

  reset() {
    this.time = 0;
    this.crouch = this.wAir = this.wReach = this.soonAir = this.soonReach = 0;
    this.lean = new Follow(2.8, .92); this.bank = new Follow(2.8, .92);
    this.head = new Follow(2.2, 1); this.nod = new Follow(2.2, 1);
    this.stoop = new Follow(2.3, .95); this.squat = 0; this.off = this.off1 = 0;
    this.drop = new Follow(1.25, 1); this.hop = new Follow(1.7, 1); this.bend = 0;
    this.sink = new Follow(6.5, 1); this.side = new Follow(1.6, 1); this.fore = new Follow(1.6, 1);
    this.near = this.under = 0; this.hung = 1; this.urge = false;
    this.airTime = 0; this.airSide = 1; this.effort = 0; this.load = 0;
    this.motion?.reset();
    this.fresh = true;
  }

  update(dt, mover, steps, { yaw: lookYaw = 0, pitch = 0, crouch = false }) {
    const { s } = mover, yaw = s.yaw;
    this.time += dt;
    this.squat += ((crouch && mover.grounded ? 1 : 0) - this.squat) * ease(16, dt);
    this.crouch = clamp(this.stoop.to(this.squat, dt), 0, 1);
    const flying = !mover.grounded, v = mover.speed;

    if (flying && this.airTime === 0) {
      // the knee that is ahead goes up
      const ahead = steps.boots.map((b) => -(b.at.x - s.x) * sin(yaw) - (b.at.z - s.z) * cos(yaw));
      const air = steps.boots.findIndex((b) => b.swing);
      this.airSide = air >= 0 ? (air ? 1 : -1) : ahead[1] > ahead[0] ? 1 : -1;
    }
    this.airTime = flying ? this.airTime + dt : 0;
    if (mover.hit) {
      const going = v > 1.2;
      steps.touch(mover, going, this.motion); this.urge = true;
      // The body comes down as fast as it did, and the knees stop it
      const { drop } = this;
      drop.v = mover.hit.hit; drop.stop = drop.v * drop.v / 2 / clamp(drop.v * (going ? .042 : .062) + .02, .05, .40);
    }
    this.give(dt, mover);
    if (!flying) {
      this.motion.update(dt, mover, this.squat > .5, { urge: this.urge, boots: steps.live ? steps.boots : null, haste: steps.live ? steps.hurry(mover) : 1 }); this.urge = false;
      steps.update(dt, mover, this.motion, this.crouch);
    }

    const on = flying ? 1 : 0, soon = ease(flying ? 28 : 60, dt), late = ease(flying ? 20 : 13, dt);
    this.soonAir += (on - this.soonAir) * soon; this.wAir += (this.soonAir - this.wAir) * soon;
    this.soonReach += (on - this.soonReach) * late; this.wReach += (this.soonReach - this.wReach) * late;
    this.upright(dt, mover, steps, lookYaw, pitch);
    const { pose } = this;
    if (this.wAir > .002 || this.wReach > .002) {
      const o = this.other.copy(pose);
      if (flying) this.fall = { vy: mover.vy, speed: v, side: this.airSide, time: this.time, air: this.airTime, hip: .94 };
      airborne(o, this.fall, _chest);
      this.meet(o, dt, mover, flying);
      if (flying) o.pelvis.y += this.hop.x; else o.pelvis.y = pose.pelvis.y;
      _a.copy(pose.pelvis).lerp(o.pelvis, this.wAir);
      pose.mix(o, this.wReach, { arms: this.wReach, legs: this.wAir });
      pose.pelvis.copy(_a);
      // What a boot has not been over is a wall beside it, not ground for it
      let over = 0; const ground = (p) => { const h = height(s.x + p.x * cos(yaw) + p.z * sin(yaw), s.z - p.x * sin(yaw) + p.z * cos(yaw)) - mover.y; return h > .6 || h > over ? -9 : h; };
      for (let i = 0; i < 2; i++) over = steps.boots[i].ankle.y - mover.y + .06, pose.ankle[i].y += max(0, under(pose.ankle[i], pose.foot[i], pose.toe[i], ground));
    }
    this.root.position.set(s.x, mover.y, s.z);
    this.rig.lay(pose, _zero, yaw);
    this.hung = pose.pelvis.y;
    if (flying) for (let i = 0; i < 2; i++) steps.carry(i, _a.copy(this.rig.at.ankle[i]).add(this.root.position), this.rig.turn.foot[i], yaw, dt);
    this.gloves.forEach((mesh, i) => {
      mesh.quaternion.copy(this.rig.turn.hand[i]);
      mesh.position.set(0, 0, -.022).applyQuaternion(mesh.quaternion).add(this.rig.at.wrist[i]);
      if (mesh.morphTargetInfluences) mesh.morphTargetInfluences[0] = pose.curl[i];
    });
    this.root.updateMatrixWorld(true);
    this.fresh = false;
  }

  // The ground coming: the leg that is to take it reaches down for it, or both.
  meet(o, dt, mover, flying) {
    if (flying) this.near += ((mover.vy < 0 ? 1 - smoothstep(mover.touchdown(), .02, .20) : 0) - this.near) * ease(30, dt);
    const { speed, side } = this.fall, stride = smoothstep(speed, 1.2, 3.2), ahead = -min(.30, .06 * speed);
    o.pelvis.y -= .055 * this.near * stride;
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, w = this.near * (s === side ? 1 : 1 - stride), a = o.ankle[i];
      a.y = lerp(a.y, lerp(.125, .095, stride), w); a.z = lerp(a.z, lerp(a.z, ahead, stride), w); a.x = lerp(a.x, s * lerp(.115, .07, stride), w);
      o.foot[i].slerp(_r.setFromAxisAngle(Y, -s * .10).multiply(_q.setFromAxisAngle(X, lerp(-.26, .05, stride))), w);
      o.toe[i] = lerp(o.toe[i], lerp(.26, 0, stride), w);
    }
  }

  // Knees: bent and thrown straight for a jump, bent by a landing.
  give(dt, mover) {
    const { drop, hop } = this;
    if (mover.hit) ; // this much of the way it fell
    else if (drop.v > 0) { drop.x += drop.v * dt; drop.v = max(0, drop.v - drop.stop * dt); } else drop.to(0, dt);
    drop.x = clamp(drop.x, -.14, .42);
    if (mover.prep > 0) {
      // so that it is already going up as fast as the jump when the boots leave
      const T = mover.prepFor, u = 1 - mover.prep / T, still = T > .12, end = still ? .10 : .07;
      hop.x = (3 * u * u - 2 * u * u * u) * end + (u * u * u - u * u) * T * PACE.jump - (still ? .50 : .16) * (u * (1 - u)) ** 2; hop.v = 0;
    } else hop.to(0, dt);
    this.bend = max(0, drop.x) + max(0, -hop.x);
  }

  // An arm from one take to another: the upper arm as one turn, with its elbow on
  // it, and the forearm as that has it. So it is an arm all the way over.
  hang(i, dt, q, f) {
    const { motion } = this, a = this.arm[i], at = ARM[i], from = (R, Q0, F0) => {
      // the elbow was written down as the forearm has it, and turns with that: what
      // both halves of an arm share is the pin it turns on
      F0.set(R[at + 6], R[at + 7], R[at + 8]).normalize(); _k4.set(R[at + 3], R[at + 4], R[at + 5]).normalize();
      _k5.set(R[at + 9], R[at + 10], R[at + 11]).cross(F0); along(Q0, _k4, _k5.crossVectors(_k4, _k5)); F0.applyQuaternion(_r4.copy(Q0).invert());
    };
    from(motion.raw, q, f);
    if (this.fresh) { a.x.set(0, 0, 0); a.v.set(0, 0, 0); a.fx.set(0, 0, 0); a.fv.set(0, 0, 0); a.w.set(0, 0, 0); a.fw.set(0, 0, 0); }
    else if (motion.leapt) {
      from(motion.takes.pose(motion.f + 1, motion.m, _next), _r5, _k6); const per = motion.takes.rate * motion.quick;
      turnOf(a.x, _r4.copy(q).invert().premultiply(a.q)); turnOf(_k4, _r4.copy(q).invert().premultiply(_r5)); a.v.copy(a.w).addScaledVector(_k4, -per).clampLength(0, 7);
      a.fx.subVectors(a.f, f); a.fv.copy(a.fw).addScaledVector(_k6.sub(f), -per).clampLength(0, 5);
    }
    settle(a.x, a.v, dt); settle(a.fx, a.fv, dt);
    q.premultiply(spun(_r4, [a.x.x, a.x.y, a.x.z], 0)); f.add(a.fx).normalize();
    if (dt > 0 && !this.fresh) { turnOf(a.w, _r4.copy(a.q).invert().premultiply(q)).divideScalar(dt); a.fw.subVectors(f, a.f).divideScalar(dt); }
    a.q.copy(q); a.f.copy(f);
  }

  upright(dt, mover, steps, lookYaw, pitch) {
    const { pose, crouch: k, time: t, motion } = this, { s, ask } = mover, g = steps, v = mover.speed, yaw = s.yaw, P = motion.pose;
    const m = g.moving, run = g.run * m, kneel = k * g.kneel, rest = (1 - m) * (1 - k), sn = sin(yaw), cs = cos(yaw);
    this.effort += ((v > 3.2 ? 1 : 0) - this.effort) * ease(v > 3.2 ? .22 : .09, dt);

    // On top of what was shown: hills, landing, kneeling, and pushes harder than
    // anybody was recorded in
    const fwd = -s.ax * sn - s.az * cs, side = s.ax * cs - s.az * sn, climb = g.climb, descend = g.descend, past = (x, m) => x - clamp(x, -m, m);
    const prep = mover.prep > 0 ? 1 - mover.prep / mover.prepFor : 0;
    this.load += (prep - this.load) * ease(prep ? 40 : 14, dt);
    const L = this.lean.to(clamp(past(fwd, 3.5) * .020, -.16, .16) + (climb * .44 - descend * lerp(.06, .20, g.run)) * m + .24 * kneel + min(this.bend, .3) * 1.4 + .16 * this.load, dt), B = this.bank.to(clamp(-past(side, 4) * .020, -.16, .16), dt);
    this.breath = (this.breath || 0) + dt * (1.5 + 2.3 * this.effort);
    const breath = sin(this.breath) * (1 + this.effort * 1.6), calm = 1 - .8 * kneel;

    this.aiming = (this.aiming || 0) + ((ask.aim ? 1 : 0) - (this.aiming || 0)) * ease(14, dt); this.aimed = (this.aimed || 0) + (this.aiming - (this.aimed || 0)) * ease(14, dt);
    this.off1 += (s.err - this.off1) * ease(26, dt);
    const err = this.off += (this.off1 - this.off) * ease(26, dt);
    // the eyes held on something the legs do not walk to: round at the waist
    const back = wrap(ask.aimYaw - yaw), soon = this.wound || 0; this.wound = soon + (clamp(back, -1.1, 1.1) * (1 - smoothstep(abs(back), 1.9, 2.9)) - soon) * ease(16, dt); this.twist = (this.twist || 0) + (this.wound - (this.twist || 0)) * ease(16, dt);
    const twist = this.twist * this.aimed * (1 - kneel);
    turned(pose.pelvisQ, L * .42, twist * .22, B * .55).multiply(spun(_q, P, 3, calm));
    turned(_chest, L - .009 * breath * (1 - m * .4), clamp(err * .12, -.2, .2) * (1 - this.aimed) + twist * .86, B).multiply(spun(_q, P, 6, calm));
    _mid.copy(pose.pelvisQ).slerp(_chest, .5);
    pose.waistQ.copy(pose.pelvisQ).invert().multiply(_mid);
    pose.chestQ.copy(_mid).invert().multiply(_chest);

    // Hips: where they were, never higher than the legs reach
    let hip = lerp(P[1] - .008, .515, kneel);
    hip -= -this.hop.x + descend * (.07 + .12 * g.run) * m + climb * .05 * m;
    if (mover.hit) this.drop.x = clamp(hip + .05 - this.hung, -.14, .14); // from where they were
    hip -= this.drop.x;
    // over their own boots, wherever those have come to stand
    let mx = 0, mz = 0; const still = (1 - m) * (g.on || !mover.grounded ? 0 : 1) * (1 - kneel);
    if (still > 0) for (let i = 0; i < 2; i++) { const b = g.boots[i], x = b.ankle.x - s.x, z = b.ankle.z - s.z; mx += (x * cs - z * sn - P[FOOT[i]]) / 2; mz += (x * sn + z * cs - P[FOOT[i] + 1]) / 2; }
    const px = this.side.to(clamp(mx, -.14, .14) * still, dt), pz = this.fore.to(clamp(mz, -.14, .14) * still, dt);
    _a.set(0, .05, 0).applyQuaternion(pose.pelvisQ);
    pose.pelvis.set(px + P[0] * calm + _a.x, hip + _a.y, pz + P[2] * calm + _a.z - .12 * descend * (1 - g.run) * m + .045 * kneel);
    for (let i = 0; i < 2; i++) {
      _a.set((i ? 1 : -1) * REST.hip.x, -.05, 0).applyQuaternion(pose.pelvisQ).add(pose.pelvis);
      _hips[i].set(s.x + _a.x * cs + _a.z * sn, _a.y - pose.pelvis.y, s.z - _a.x * sn + _a.z * cs);
    }
    // The ground under a boot can be far from the ground under the body
    const want = pose.pelvis.y + mover.y, top = mover.grounded ? g.ceiling(_hips, want, want + .05, mover, dt) : want, d = top - want;
    const over = mover.prep > 0 ? 0 : min(0, d + .008 * m);
    if (this.fresh) this.sink.set(this.under = over);
    this.under += (over - this.under) * ease(45, dt);
    // down in no time, up again in its own
    this.sink.rate = (this.under < this.sink.x ? 7 : lerp(2.6, 5, m)) * TAU;
    this.sink.to(this.under, dt);
    pose.pelvis.y = want + max(this.sink.x, lerp(-.34, -.22, g.run)) - mover.y;
    if (mover.grounded) g.track(dt);

    // Head: as it was held, and round to what is looked at
    chestTurn(pose, _chest);
    const idle = 1 - smoothstep(abs(err), .1, .5), look = clamp(wrap(lookYaw - yaw), -1.25, 1.25);
    const gaze = ask.aim ? look : lerp(clamp(err * .55, -.8, .8), look * .75, (1 - m) * idle);
    const hy = this.head.to(gaze, dt), rough = clamp(abs(g.slope || 0) * .30 + (g.high || 0), 0, .22);
    const nod = this.nod.to(ask.aim || m < .5 ? -clamp(pitch * .7, -.6, .5) : rough - climb * .25, dt) + .010 * breath * rest;
    turned(pose.headQ, nod, hy, B * .30).multiply(spun(_q, P, 9, .85));

    // Feet, and the knees as they were turned
    for (let i = 0; i < 2; i++) {
      const b = g.boots[i], x = b.ankle.x - s.x, z = b.ankle.z - s.z, o = i ? 1 : -1, at = FOOT[i] + 7;
      pose.ankle[i].set(x * cs - z * sn, b.ankle.y - mover.y, x * sn + z * cs);
      pose.foot[i].setFromAxisAngle(Y, -yaw).multiply(b.quat);
      pose.toe[i] = b.toe;
      pose.knee[i].set(P[at], P[at + 1], P[at + 2]).normalize();
      if (kneel > .001) pose.knee[i].lerp(_a.set(o * .24, i ? 0 : .1, -1).normalize(), kneel);
      // a boot that points another way than it was shown takes some of the knee with it
      const turn = clamp(wrap(b.dir - yaw - P[FOOT[i] + 4]), -.8, .8) * .45; pose.knee[i].applyQuaternion(_r.setFromAxisAngle(Y, turn));
    }

    // Arms: as they were, held a little off a suit
    turned(_level, L * .25, 0);
    const fall = clamp(this.drop.x, 0, .3);
    for (let i = 0; i < 2; i++) {
      const o = i ? 1 : -1, at = ARM[i], raise = fall * .5 - .75 * this.load, out = .07 + fall * 1.3 + .10 * descend * m, bend = fall * 1.5 + .35 * this.load;
      if (kneel > .001) {
        hangArm(pose, i, i ? { raise: .34 + raise, out: .24 + out, bend: .60 + bend, inward: .30, roll: .6, curl: .35 } : { raise: .12 + raise, out: .17 + out, bend: 1.16 + bend, inward: .02, roll: 1.25, curl: .22 }, _level, _chest);
        _w.copy(pose.wrist[i]); _e.copy(pose.elbow[i]).normalize(); _r3.copy(pose.palm[i]);
      }
      // forward about x, off the ribs about z
      _r1.setFromAxisAngle(Z, o * out).multiply(_q.setFromAxisAngle(X, raise));
      this.hang(i, dt, _r2, _f); _r2.premultiply(_r1);
      _u.set(0, -1, 0).applyQuaternion(_r2); _h.set(0, 0, 1).applyQuaternion(_r2); _f.applyQuaternion(_r2);
      // An elbow goes one way only, and in a suit it is never quite straight
      _a.crossVectors(_h, _u).normalize(); _pin.copy(_a);
      const now = Math.atan2(_f.dot(_b.crossVectors(_a, _u)), _f.dot(_u)), least = .16 + .08 * Math.exp((min(now, .6) - .16) * -6);
      _q.setFromAxisAngle(_a, min(max(now, least) + bend, 2.35) - now); _f.applyQuaternion(_q);
      spun(pose.shrug[i], P, at, .8 * calm);
      _a.set(o * (REST.shoulder.x - REST.clavicle.x), REST.shoulder.y - REST.clavicle.y, REST.shoulder.z - REST.clavicle.z); _b.copy(_a).applyQuaternion(pose.shrug[i]).sub(_a);
      pose.wrist[i].copy(_b).addScaledVector(_u, REST.upper).addScaledVector(_f, REST.fore);
      pose.elbow[i].copy(_h);
      // The hand is held on the forearm, and goes with it from one take to another
      const R = motion.raw, had = (v, n) => v.set(R[at + n], R[at + n + 1], R[at + n + 2]);
      handTurn(_q, had(_g, 12), had(_d, 15)); _r.copy(along(_r2, had(_g, 6), had(_d, 9))).invert().multiply(_q);
      if (this.fresh) this.hand[i].copy(_r); else this.hand[i].slerp(_r, ease(14, dt));
      pose.palm[i].copy(along(_r2, _f, _b.crossVectors(_f, _pin))).multiply(this.hand[i]);
      pose.curl[i] = lerp(.42, .85, run);
      if (kneel > .001) { pose.wrist[i].lerp(_w, kneel); pose.elbow[i].lerp(_e, kneel); pose.palm[i].slerp(_r3, kneel); }
    }
  }
}

/** The frame of a forearm: y back up it, z the way the elbow points. */
function along(out, dir, bend) {
  _k1.copy(dir).normalize().negate(); _k2.copy(bend).addScaledVector(_k1, -bend.dot(_k1)).normalize();
  return out.setFromRotationMatrix(_m.makeBasis(_k3.crossVectors(_k1, _k2), _k1, _k2));
}

const turnOf = (out, q) => { const w = q.w < 0 ? -1 : 1, n = hypot(q.x, q.y, q.z), k = n > 1e-9 ? 2 * Math.atan2(n, w * q.w) / n * w : 2 * w; return out.set(q.x * k, q.y * k, q.z * k); };
/** What is left of a leap, dying away. */
function settle(x, v, dt) { const y = 4 * Math.LN2 / .20 / 2, e = Math.exp(-y * dt); _k7.copy(v).addScaledVector(x, y); x.addScaledVector(_k7, dt).multiplyScalar(e); v.addScaledVector(_k7, -y * dt).multiplyScalar(e); }

/** A turn written as an axis times its angle, at `at` in a row of numbers. */
function spun(out, P, at, k = 1) {
  const x = P[at] * k, y = P[at + 1] * k, z = P[at + 2] * k, a = hypot(x, y, z), h = a > 1e-6 ? sin(a / 2) / a : .5;
  return out.set(x * h, y * h, z * h, cos(a / 2));
}

const _m = new THREE.Matrix4(), _k1 = new V(), _k2 = new V(), _k3 = new V(), _r2 = new Q(), _r3 = new Q(), _r4 = new Q(), _r5 = new Q(), _k4 = new V(), _k5 = new V(), _k6 = new V(), _k7 = new V(), _next = new Float64Array(WIDE);
const Z = new V(0, 0, 1), _pin = new V(), _g = new V(), _h = new V(), _b = new V(), _u = new V(), _f = new V(), _d = new V(), _w = new V(), _e = new V(), _r1 = new Q(), _mid = new Q();
const X = new V(1, 0, 0), _q = new Q();
const _a = new V(), _zero = new V(), _r = new Q(), _chest = new Q(), _level = new Q(), _hips = [new V(), new V()];
