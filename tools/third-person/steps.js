// Two boots on the ground there really is. When one comes up, how it swings and
// where it is set down are as the person did it whom motion.js is following; what
// is done here is to keep a boot that is down exactly where it is, and to bring
// one in the air to the place that step has under the player: over kerbs, up
// stairs and onto stones that nobody in the takes had before them.
import * as THREE from 'three';
import { REST } from '/src/surface/explorer/rig.js';
import { under } from '/src/surface/explorer/gait.js';
import { clamp, lerp, smoothstep, wrap, ease } from './mover.js';
import { height, level } from './course.js';

const V = THREE.Vector3, Q = THREE.Quaternion;
const { abs, max, min, hypot, sin, cos, atan2, sqrt, PI, sign, pow, exp } = Math;

// Of the boot, from the ankle at rest: what it rolls on.
const HEEL = new V(0, -.095, .066), TIP = new V(0, -.095, -.214), BALL = new V(0, REST.ball.y - REST.ankle.y, REST.ball.z);
export const LEG = (REST.thigh + REST.shin) * .9955;

class Boot {
  constructor(i) {
    this.i = i;
    this.side = i ? 1 : -1;
    this.at = new V();          // the ankle, were the boot flat on the ground here
    this.dir = 0;
    this.tilt = new Q();
    this.pitch = 0;
    this.toe = 0;
    this.ankle = new V();       // solved
    this.quat = new Q();
    this.swing = false;
    this.u = 1;                 // of the whole swing, how much is over
    this.gone = 0; this.t = 0;  // seconds since it came up, and since its way was last thought over
    this.own = false;           // a step nobody showed it
    this.stand = null;          // the one in the takes it is on, or on its way to
    this.a = new V(); this.aTilt = new Q(); this.aDir = 0; this.aPitch = 0; this.clip = { x: 0, z: 0, h: 0, pitch: 0 };
    this.to = new V(); this.toDir = 0; this.toPitch = 0; this.toTilt = new Q();
    this.last = new V(); this.vel = new V(); this.kick = new V();
    this.slip = 0;
    this.round = 0;             // out of the way of the other leg
    this.high = 0;              // over what the way there has in it
    this.lift = 0;
    this.void = false;          // stepping out over nothing
    this.stood = 1;             // seconds since it came down
    this.held = 1;              // how surely the leg must reach it
    this.land = new V(); this.left = 0; // the ankle as it will come down, and how soon
    this.heel = 0;              // how far it is up because the leg needs it
    this.flex = 0;              // how far up the heel has to be for the shin to lean as it does
    this.strain = 0;            // what the leg lacks to reach it, metres
  }
}

export class Steps {
  constructor() {
    this.boots = [new Boot(0), new Boot(1)];
    this.reset();
  }

  reset() {
    this.on = false;
    this.phase = 0; this.beat = 0; this.period = 1; // nought as the left boot comes down
    this.moving = this.run = this.urgent = this.kneel = this.brake = this.hard = this.slope = 0;
    this.soon = { slope: 0, hard: 0, brake: 0, moving: 0, run: 0, urgent: 0, kneel: 0 };
    this.back = this.hip = 0; this.climb = this.descend = 0;
    this.events = [];
    this.live = false;
  }

  // From one way of going to another without a jolt at the start of it.
  shift(what, to, rate, dt) {
    const k = ease(rate * 2, dt);
    this.soon[what] += (to - this.soon[what]) * k;
    this[what] += (this.soon[what] - this[what]) * k;
  }

  stand(mover, crouch = 0) {
    for (const b of this.boots) {
      this.home(b, mover.s.x, mover.s.z, mover.s.yaw, crouch, b.at);
      b.dir = b.toDir; b.pitch = b.toPitch; b.swing = false; b.own = false; b.u = 1; b.stood = 1; b.held = 1; b.high = 0; b.strain = b.flex = 0;
      this.seat(b.at, b.dir, b.tilt);
      place(b, b.at, b.dir, b.pitch, b.tilt);
      b.last.copy(b.ankle); b.vel.set(0, 0, 0);
    }
    this.on = false; this.live = true;
  }

  // Where a boot goes when nobody is going anywhere. Low and still, the body
  // goes down on the right knee.
  home(b, x, z, yaw, crouch, out) {
    const k = crouch * this.kneel, left = b.side < 0;
    const dx = b.side * lerp(.108, left ? .135 : .105, k), dz = lerp(left ? -.045 : .035, left ? -.36 : .47, k);
    b.toDir = yaw - b.side * lerp(.19, .06, k);
    b.toPitch = left ? 0 : -1.02 * k;
    return out.set(x + dx * cos(yaw) + dz * sin(yaw), 0, z - dx * sin(yaw) + dz * cos(yaw));
  }

  // How the sole lies at a place: on the slope, or level on the highest thing
  // under it when there is an edge there. Sets the height of `at`.
  seat(at, dir, tilt) {
    const fx = -sin(dir), fz = -cos(dir), rx = cos(dir), rz = -sin(dir), h = (f, r) => height(at.x + fx * f + rx * r, at.z + fz * f + rz * r);
    const a = h(-.066, 0), b = h(.125, 0), c = h(.205, 0), l = h(.09, -.05), r = h(.09, .05);
    const top = max(a, b, c), low = min(a, b, c), s1 = (b - a) / .191, s2 = (c - b) / .08;
    let along = (c - a) / .271, across = clamp((r - l) / .10, -1, 1);
    if (top - low > .05 && abs(s1 - s2) > .75) { at.y = top; along = 0; } else at.y = max(a + along * .066, b - along * .125, c - along * .205);
    if (abs(r - l) > .09) { at.y = max(at.y, l, r); across = 0; }
    along = clamp(along, -.8, .8);
    _n.set(-along * fx - across * rx, 1, -along * fz - across * rz).normalize();
    tilt.setFromUnitVectors(Y, _n);
    this.uneven = top - low - abs(along) * .271;
    return at.y;
  }

  // The same for a boot that is to bear a body at the height `y`. Over an edge,
  // or in a wall, there is nothing to stand on: there it is held level, and hangs.
  rest(b, at, dir, tilt, y) {
    this.seat(at, dir, tilt);
    if (b.void = at.y < y - .55 || at.y > y + .60) { at.y = y - .10; tilt.identity(); }
  }

  // Somewhere a hand or two away where there is.
  nearby(p, dir, y, x, z) {
    const good = () => { this.seat(_q, dir, _q0); return _q.y > y - .55 && _q.y < y + .60; };
    _q.copy(p); if (good()) return;
    for (const r of [.10, .20, .32]) {
      let best = 9, bx = 0, bz = 0;
      for (let k = 0; k < 8; k++) {
        const px = p.x + r * cos(k * PI / 4), pz = p.z + r * sin(k * PI / 4);
        _q.set(px, 0, pz);
        const c = good() ? this.uneven + hypot(px - x, pz - z) * .3 : 9;
        if (c < best) { best = c; bx = px; bz = pz; }
      }
      if (best < 9) { p.x = bx; p.z = bz; return; }
    }
  }

  raise(b, motion, own = 0) {
    b.swing = true; b.u = 0; b.gone = 0; b.own = own > 0; b.left = own;
    b.high = 0; b.fresh = true; b.void = false; b.round = 0; b.stood = 0; b.flex = 0; b.slip = 0; b.miss = 0; b.late = b.stuck = false;
    this.begin(b, motion);
  }

  // Its way from here on, from where it is and as it is moving.
  begin(b, motion) {
    b.t = 0; b.toeWas = b.toe; b.a.copy(b.ankle); b.aTilt.copy(b.tilt); b.aDir = b.dir; b.aPitch = b.pitch; b.kick.copy(b.vel).clampLength(0, 7); b.kicked = false; b.f0 = motion.f;
    motion.place(b.i, motion.f, b.clip); b.clip.pitch = motion.leg(b.i, motion.f).pitch; // as it is said to hang, with what is left of the last leap
  }

  update(dt, mover, motion, crouch) {
    if (!this.live) this.stand(mover, crouch);
    this.events.length = 0;
    this.y = mover.y; this.yaw = mover.s.yaw; this.midX = mover.s.x; this.midZ = mover.s.z;
    const { s, ask } = mover, v = this.speed = mover.speed, push = hypot(s.ax, s.az);
    mover.at(.35, _f);
    const go = v > .16 || hypot(_f.x - s.x, _f.z - s.z) > .10;
    this.on = go;
    this.shift('moving', go ? 1 : 0, go ? 11 : 8, dt);
    this.shift('run', smoothstep(v, 2.1, 3.1) * (1 - crouch), 10, dt);
    this.shift('urgent', smoothstep(push, 4.5, 12), 12, dt);
    this.shift('hard', max(this.run, smoothstep(push, 7.5, 9.2)), 14, dt);
    this.shift('brake', v > .3 ? smoothstep(-(s.ax * s.vx + s.az * s.vz) / v, 4, 9) * smoothstep(v, .6, 2) : 0, 22, dt);
    const low = crouch > .6 && v < .12 && !ask.on;
    this.shift('kneel', low ? 1 : 0, low ? 4 : 9, dt);
    this.shift('slope', mover.slope, 13, dt);
    this.climb = clamp(this.slope, 0, .6); this.descend = clamp(-this.slope, 0, .6);
    this.beat += dt; this.phase = min(.999, this.beat / this.period);

    const still = !go && v < .15 && abs(s.spin) < .6;
    for (let i = 0; i < 2; i++) {
      const b = this.boots[i], o = this.boots[1 - i], c = motion.foot(i), leg = motion.leg(i, motion.f);
      if (b.swing) {
        // Another take, or another part of this one: on from here
        if (motion.leapt && !b.own) { this.begin(b, motion); b.left = max(b.left, .05); }
        if (b.own && !c.down && c.left > .10 && b.u < .7 && !low) { b.own = false; this.begin(b, motion); }
        b.t += dt; b.gone += dt;
        const was = b.left; b.left -= dt;
        if (!b.own) {
          // down already where it has come to: there as soon as may be
          if (c.down) { if (b.stand !== c.stand) { b.stand = c.stand; b.late = true; } b.left = b.late ? min(b.left, .11) : 0; }
          // (one they came down on and left again meanwhile: on to the next, from here)
          else { b.late = false; if (b.stand !== c.stand && b.t > dt * 1.5) this.begin(b, motion); b.stand = c.stand; b.left += (c.left - b.left) * ease(b.t < .1 ? 22 : 60, dt); }
        }
        // the other cannot be stood on for much longer
        if (!o.swing && o.strain > .02 && o.stood > .1) b.left = min(b.left, was - dt * (1 + min(3, o.strain * 14)));
        // not down where it is no use any more: that is for the last to be made up
        if (b.miss > .10 && b.gone < .9) { const more = min(.20, .03 + b.miss * .30); if (more > b.left + .05 && b.t > .04) this.begin(b, motion); b.left = max(b.left, more); }
        b.u = b.gone / (b.gone + max(0, b.left));
        this.aim(b, mover, motion, crouch, dt);
        // and no quicker over there than a leg can be thrown
        b.left = max(b.left, hypot(b.to.x - b.ankle.x, b.to.z - b.ankle.z) / lerp(7, 11, this.run) - dt); b.u = b.gone / (b.gone + max(0, b.left));
        b.held = smoothstep(b.u, .45, 1);
      } else {
        b.stood += dt; b.held = 1;
        const dx = s.x - b.at.x, dz = s.z - b.at.z, out = hypot(dx, dz), leaving = dx * s.vx + dz * s.vz > 0, spent = (leaving && (out > this.reach() || b.strain > .06) || b.stuck) && b.stood > .08;
        const flight = !motion.foot(1 - i).down; motion.foot(i);
        if (this.kneel > .02 && low) this.shuffle(b, o, mover, crouch, motion, dt);
        else if (!c.down && c.left > .06 && (!o.swing || (flight && (this.run > .3 || o.left < .10)) || spent)) { b.stand = c.stand; this.raise(b, motion); b.left = c.left; }
        else if (spent && (!o.swing || this.run > .3)) { b.stand = c.down && c.stand ? c.stand.next : c.stand; this.raise(b, motion, .26); }
        else if (c.down && !o.swing && still && min(b.stood, o.stood) > .22 && this.amiss(b, mover, motion) > max(.13, this.amiss(o, mover, motion))) { b.stand = c.stand; this.raise(b, motion, .34); }
        else this.roll(b, c, leg, mover, dt);
        if (b.swing) { b.t = b.gone = b.held = 0; this.aim(b, mover, motion, crouch, dt); }
        else b.held = 1 - (c.down ? smoothstep(.05 - c.stays, 0, .05) * .5 : .5);
      }
      this.solve(b, motion, leg, dt);
    }
  }

  // How far behind the body a boot can be and still be stood on.
  reach() { return lerp(.56 - .22 * this.climb, .74 - .5 * this.climb, this.run) - .20 * this.brake; }

  /** How much sooner than it was shown the boot in the air has to be down, for the other to last until then. */
  hurry(mover) {
    const i = this.boots.findIndex((b) => b.swing), b = this.boots[1 - i];
    if (i < 0 || b.swing || !this.on) return 1;
    const left = this.boots[i].left, most = this.reach();
    let t = 0;
    for (; t < .5; t += .04) {
      mover.at(t, _f);
      const dx = _f.x - b.at.x, dz = _f.z - b.at.z;
      if (hypot(dx, dz) > most && dx * _f.vx + dz * _f.vz > 0) break;
    }
    return t >= .5 ? 1 : clamp(left / max(.05, t + .10 * this.run + .02), 1, 1.7);
  }

  // Standing: how badly it is placed, beside where the one who is followed has it.
  amiss(b, mover, motion) {
    const c = motion.foot(b.i); if (!c.stand) return 0;
    this.spot(this.apart(b, motion.rel(motion.f, c.stand, _s), mover.speed), mover.s, _q);
    return hypot(_q.x - b.at.x, _q.z - b.at.z) + abs(wrap(_s.dir + mover.s.yaw - b.dir)) * .28;
  }
  // These are thicker legs, and at rest they are not kept together
  apart(b, r, v) { r.x += b.side * .014; r.x += b.side * max(0, .105 - r.x * b.side) * (1 - smoothstep(v, .1, .8)); return r; }
  spot(r, s, out) { return out.set(s.x + r.x * cos(s.yaw) + r.z * sin(s.yaw), 0, s.z - r.x * sin(s.yaw) + r.z * cos(s.yaw)); }

  // Going down on a knee, and up again.
  shuffle(b, other, mover, crouch, motion, dt) {
    this.home(b, mover.s.x, mover.s.z, mover.s.yaw, crouch, _p);
    const far = hypot(_p.x - b.at.x, _p.z - b.at.z), round = abs(wrap(b.toDir - b.dir));
    b.pitch += (b.toPitch * (far < .1 ? 1 : 0) - b.pitch) * ease(12, dt);
    if (b.stood > .12 && !other.swing && (far > .10 || round > .5)) this.raise(b, motion, clamp(.27 + far * .3, .28, .42));
  }

  // A boot on the ground rolls over it as the body goes by, as it was shown.
  roll(b, c, leg, mover, dt) {
    let pitch = c.down ? leg.pitch - clamp(leg.pitch, -.05, .05) : clamp(leg.pitch, -.6, 0);
    if (pitch > 0) pitch *= 1 - smoothstep(b.stood, .12, .25);
    b.pitch += (min(pitch, -b.flex || 9) - b.pitch) * ease(b.stood < .1 ? 60 : 40, dt);
    // Turned further than the leg goes, it is swivelled on the ball
    const twist = wrap(b.dir - mover.s.yaw) * -b.side, most = twist > 0 ? 1.0 : .55;
    if (abs(twist) > most) {
      const turn = -sign(twist) * -b.side * min(abs(twist) - most, 9 * dt), a = b.dir, x = b.at.x, z = b.at.z, y = b.at.y;
      b.dir += turn;
      b.at.x += -sin(a) * .125 + sin(b.dir) * .125; b.at.z += -cos(a) * .125 + cos(b.dir) * .125;
      if (!b.void) this.rest(b, b.at, b.dir, b.tilt, mover.y);
      // Not into a wall there, nor off an edge: then it is a step that is wanted
      if (abs(b.at.y - y) > .06) { b.at.set(x, y, z); b.dir = a; b.void = false; b.stuck = true; this.seat(_q.copy(b.at), a, b.tilt); return; }
      b.pitch = min(b.pitch, lerp(b.pitch, -.16, ease(20, dt)));
    }
  }

  // Where a boot in the air comes down: where it was under the one who is
  // followed when they were over it, under the player when they will be.
  aim(b, mover, motion, crouch, dt) {
    const left = max(0, b.left), kneeling = this.kneel > .02 && b.own && !mover.ask.on;
    mover.at(left, _l);
    let dir, pitch;
    if (kneeling || !b.stand) { mover.at(left + .1, _m); this.home(b, _m.x, _m.z, _m.yaw, crouch, _p); dir = b.toDir; pitch = b.toPitch; }
    else {
      const S = b.stand, per = motion.takes.rate * motion.rate, own = b.own || b.late, f = own && motion.f >= S.from ? min(motion.f + left * per, S.to) : S.from + min((S.to - S.from) * .45, .28 * per);
      const from = max(S.from, motion.f); mover.at(left + max(0, f - (own ? max(from, motion.f + left * per) : S.from)) / per, _m);
      motion.rel(f, S, _s); this.apart(b, _s, hypot(_m.vx, _m.vz));
      this.spot(_s, _m, _p); dir = _m.yaw + _s.dir;
      pitch = b.own ? 0 : motion.pitch(b.i, S.from + .5); pitch *= pitch > 0 ? 1 - this.climb : 1;
    }
    // no further out than the leg goes
    const tall = b.stand && !kneeling ? motion.tall(b.stand.from) - .15 : .74, legs = sqrt(max(.09, .86 * .86 - tall * tall)) + .10;
    const dx = _p.x - _l.x, dz = _p.z - _l.z, d = hypot(dx, dz), most = min(legs, lerp(.56, .50, this.run) + lerp(.06, -.16, this.run) * this.climb - .22 * this.run * this.descend);
    if (d > most) { _p.x = _l.x + dx / d * most; _p.z = _l.z + dz / d * most; }
    // Beside the boot that bears and never across it
    const o = this.boots[1 - b.i], oc = motion.foot(o.i);
    // if that is still there by then: at a run it is not, and a leg may well come
    // down before where the other was
    if (!o.void && !kneeling && (o.swing ? !o.fresh && o.left < left : !(oc.down && oc.stays < left - .03))) {
      const gap = lerp(lerp(.110, .045, this.run), .13, crouch), before = o.swing ? o.to : o.at;
      for (const yaw of [_m.yaw, _l.yaw]) {
        const lack = gap - ((_p.x - before.x) * cos(yaw) - (_p.z - before.z) * sin(yaw)) * b.side;
        if (lack > 0) { _p.x += b.side * lack * cos(yaw); _p.z -= b.side * lack * sin(yaw); }
      }
    }
    this.nearby(_p, dir, _l.y, _l.x, _l.z); this.foothold(_p, dir);
    const was = b.fresh ? NaN : b.to.y, wx = b.to.x, wz = b.to.z;
    b.miss = b.fresh ? 0 : hypot(_p.x - b.to.x, _p.z - b.to.z);
    if (b.fresh) { b.to.copy(_p); b.toDir = b.dir + wrap(dir - b.dir); b.toPitch = pitch; b.fresh = false; }
    else {
      // The last of it is not chased about, and by half way it is settled which
      // step it is to be
      const other = b.u > .5 && b.miss < .25 && abs(this.seat(_p, dir, _q0) - b.to.y) > .06, k = other ? 0 : ease(30 * smoothstep(left, .015, .12), dt);
      b.to.x += (_p.x - b.to.x) * k; b.to.z += (_p.z - b.to.z) * k;
      b.toDir += wrap(dir - b.toDir) * k; b.toPitch += (pitch - b.toPitch) * k;
    }
    this.rest(b, b.to, b.toDir, b.toTilt, _l.y);
    if (b.u > .5 && b.miss < .25 && abs(b.to.y - was) > .06) { b.to.x = wx; b.to.z = wz; this.rest(b, b.to, b.toDir, b.toTilt, _l.y); }
    // Another step after all: the way there bends to it, and does not jump
    b.slip = was === was ? (b.slip + was - b.to.y) * exp(-22 * dt) * (1 - smoothstep(b.u, .75, .97)) : 0;
  }

  // Not half over an edge, if there is somewhere better a hand away.
  foothold(p, dir) {
    const fx = -sin(dir), fz = -cos(dir);
    // a riser just before the toes is an edge as well
    const kick = (q) => max(0, height(q.x + fx * .245, q.z + fz * .245) - height(q.x + fx * .20, q.z + fz * .20) - .05);
    this.seat(_q.copy(p), dir, _q0);
    // Going down, toes may stick out over the edge; what is no good is the heel
    // close under the step it has just come over
    const down = this.descend > .12, cost = (q, o) => {
      if (!down) return this.uneven + kick(q) + abs(o) * .16;
      const h = (f) => height(q.x + fx * f, q.z + fz * f), a = h(-.066), b = h(.10), c = h(.205), top = max(a, b, c);
      return (top - a > .05 ? .10 : 0) + (top - b > .05 ? .30 : 0) + (top - c > .05 ? .02 : 0) + kick(q) + max(0, h(-.13) - a - .05) * .6 + max(0, h(-.19) - a - .05) * .3 + abs(o) * .10 + max(0, o) * this.run * 1.6; // at a run, not further out than the leg goes
    };
    let best = cost(_q, 0), x = p.x, z = p.z;
    if (best < .035) return;
    for (const o of [-.05, .05, -.10, .10, -.15, .15]) {
      _q.set(p.x + fx * o, 0, p.z + fz * o);
      this.seat(_q, dir, _q0);
      const c = cost(_q, o);
      if (c < best - .004) { best = c; x = _q.x; z = _q.z; }
    }
    p.x = x; p.z = z;
  }

  solve(b, motion, leg, dt) {
    if (!b.swing) { place(b, b.at, b.dir, b.pitch, b.tilt); return; }
    if (b.left <= dt * .5) {
      b.swing = b.own = false; b.at.copy(b.to); b.dir = b.toDir; b.pitch = b.toPitch; b.tilt.copy(b.toTilt); b.stood = 0; b.u = 1; b.left = 0;
      if (!b.i) { if (this.beat > .3 && this.beat < 2) this.period = this.beat; this.beat = 0; }
      place(b, b.at, b.dir, b.pitch, b.tilt);
      if (!b.void) this.events.push({ i: b.i, x: b.at.x, y: b.at.y, z: b.at.z, dir: b.dir, tilt: b.tilt.clone(), speed: this.speed, run: this.run });
      return;
    }
    const u = b.t / (b.t + b.left), w = smoothstep(u, 0, 1), run = this.on ? this.run : 0, yaw = this.yaw, cs = cos(yaw), sn = sin(yaw);
    this.top = max(this.y, b.a.y - .095);
    place(b, b.to, b.toDir, b.toPitch, b.toTilt); b.land.copy(_b.copy(b.ankle)); _a.copy(b.a);
    const far = hypot(_b.x - _a.x, _b.z - _a.z);
    // How far along, how far out of the line and how high, as it was shown
    let along = w, aside = 0, lift, pitch;
    if (b.own || !b.stand) { const small = smoothstep(far, .02, .35); lift = lerp(.030, .065, small) * sin(PI * u) ** 1.2; pitch = lerp(b.aPitch, b.toPitch, w) - .30 * small * sin(PI * min(1, u * 1.3)); b.toe = b.toeWas = (b.toeWas ?? 0) * (1 - ease(14, dt)); }
    else {
      const S = b.stand, now = motion.place(b.i, motion.f, _k), X = S.x - b.clip.x, Z = S.z - b.clip.z, L = hypot(X, Z), sure = smoothstep(L, .15, .40) * (now.down ? 0 : 1);
      if (L > .05) {
        const s = ((now.x - b.clip.x) * X + (now.z - b.clip.z) * Z) / (L * L);
        along = lerp(w, clamp(s, -.3, 1.15), sure); along += (1 - along) * smoothstep(u, .82, 1);
        aside = ((now.z - b.clip.z) * X - (now.x - b.clip.x) * Z) / L * (motion.m ? -1 : 1) * sure * (1 - smoothstep(u, .7, 1)) * smoothstep(far, .15, .5);
      }
      const end = motion.lands(b.i, S); lift = (now.h - lerp(b.clip.h, end.h, w)); lift += .02 * sin(PI * u) * (1 - smoothstep(far, .1, .4));
      pitch = leg.pitch + (b.aPitch - b.clip.pitch) * (1 - smoothstep(u, 0, .6)) + (b.toPitch - end.pitch) * smoothstep(u, .45, 1);
      const toe = clamp(leg.toe, -.15, .7); b.toe = b.toeWas = lerp(b.toeWas ?? 0, toe, ease(22, dt));
    }
    b.pitch = pitch;
    b.dir = b.aDir + (b.toDir - b.aDir) * smoothstep(u, .04, .94);
    b.tilt.copy(b.aTilt).slerp(b.toTilt, smoothstep(u, .1, .9));
    b.quat.copy(b.tilt).multiply(_q1.setFromAxisAngle(Y, b.dir)).multiply(_q1.setFromAxisAngle(X, pitch));
    if (!b.own) b.quat.multiply(_q1.setFromAxisAngle(Z, clamp(leg.roll, -.3, .3) * sin(PI * u)));
    // Up a step it goes up first, down one it goes out first
    const line = (q) => lerp(_a.y, _b.y + b.slip, _b.y > _a.y ? smoothstep(q, 0, .66) : smoothstep(q, lerp(.16, .04, run), lerp(1, .85, run)));
    let need = 0;
    for (let k = 1; k < 8; k++) {
      const q = u + (1 - u) * k / 8, t = along + (1 - along) * smoothstep(k / 8, 0, 1), x = lerp(_a.x, _b.x, t), z = lerp(_a.z, _b.z, t), fx = -sin(b.toDir) * .16, fz = -cos(b.toDir) * .16;
      const g = max(this.floor(x, z), this.floor(x + fx, z + fz)) + .035 - (line(q) - .095);
      if (g > 0) need = max(need, g / max(.35, bump(q)));
    }
    b.high += (min(need, .5) - b.high) * ease(need > b.high ? 26 : 8, dt);
    // with something to get over, up before along
    if (b.high > .09) along = lerp(along, along * lerp(1, .55, smoothstep(b.high, .09, .26)), (1 - u) * smoothstep(u, 0, .1));
    b.ankle.lerpVectors(_a, _b, along);
    if (aside && far > .1) { b.ankle.x += -(_b.z - _a.z) / far * aside; b.ankle.z += (_b.x - _a.x) / far * aside; }
    b.ankle.y = line(u) + max(lift, b.high * bump(u));
    // It leaves as fast as it was going, whatever the way ahead begins like
    if (!b.kicked && b.t > 0) { b.kicked = true; b.kick.sub(_w.subVectors(b.ankle, _a).divideScalar(max(b.t, 1e-4))).clampLength(0, 5); }
    b.ankle.addScaledVector(b.kick, b.t * exp(-b.t / .05) * (1 - smoothstep(u, .4, .85)));
    // and the way there is round the other leg, not through it, on its own
    // side of a body that may be turning meanwhile
    const o = this.boots[1 - b.i];
    if (this.on) {
      const by = (p, q, r) => ((p.x - q) * cs - (p.z - r) * sn) * b.side;
      let lack = .040 - by(b.ankle, this.midX, this.midZ);
      if (!o.swing) lack = max(lack, lerp(.150, .120, run) * (1 - smoothstep(abs((b.ankle.x - o.ankle.x) * sn + (b.ankle.z - o.ankle.z) * cs), .16, .42)) - by(b.ankle, o.ankle.x, o.ankle.z));
      const out = max(0, lack) * smoothstep(b.u, 0, .22) * (1 - smoothstep(u, .74, 1));
      b.round += (min(out, .36) - b.round) * ease(30, dt);
      b.ankle.x += b.side * b.round * cs; b.ankle.z -= b.side * b.round * sn;
    } else b.round *= 1 - ease(20, dt);
    // Never thrown up higher behind than a knee folds, with the ground falling away
    { const y = b.ankle.y - this.y, most = lerp(.50, .40, smoothstep(this.descend, .1, .4)); if (y > most) b.ankle.y = this.y + most + .12 * (1 - exp((most - y) / .12)); }
    // Whatever is lowest clears the ground
    b.ankle.y += max(0, under(b.ankle, b.quat, b.toe, (p) => this.floor(p.x, p.z)) + .008 * sin(PI * u));
  }

  // What a boot has to clear. What is higher than a step is a wall beside it.
  floor(x, z) { const h = height(x, z); return h > this.top + .56 ? this.y - 9 : h; }

  /** How they are moving, once the hips have been fitted to them. */
  track(dt) {
    if (dt > 0) for (const b of this.boots) {
      _w.subVectors(b.ankle, b.last).divideScalar(dt);
      b.vel.lerp(_w, ease(60, dt)); b.last.copy(b.ankle);
    }
  }

  /** Off the ground the boots are the body's; it tells where they have got to. */
  carry(i, ankle, quat, yaw, dt) {
    const b = this.boots[i];
    b.at.copy(ankle); b.at.y -= .095; b.dir = yaw - b.side * .1; b.pitch = 0; b.swing = false; b.u = 1; b.held = 0; b.own = false; b.left = 0; b.stood = 0; b.strain = b.flex = 0;
    b.ankle.copy(ankle); b.quat.copy(quat);
    _w.subVectors(ankle, b.last).divideScalar(max(dt, 1e-4)); b.vel.lerp(_w, ease(60, dt)); b.last.copy(ankle);
  }

  /** Down again: going on, on the boot that is ahead with the other on its way, or on both. */
  touch(mover, going, motion) {
    const { s } = mover, v = mover.speed, before = this.boots.map((b) => (b.at.x - s.x) * s.vx + (b.at.z - s.z) * s.vz), i = going ? (before[1] > before[0] ? 1 : 0) : -1;
    for (const b of this.boots) {
      b.stood = 0; b.held = 1; b.pitch = going ? 0 : -.24;
      const dx = b.at.x - s.x, dz = b.at.z - s.z, out = hypot(dx, dz);
      if (out > .4) { b.at.x = s.x + dx / out * .4; b.at.z = s.z + dz / out * .4; }
      this.nearby(b.at, b.dir, mover.y, s.x, s.z); this.rest(b, b.at, b.dir, b.tilt, mover.y);
    }
    if (i >= 0) {
      const b = this.boots[i], other = this.boots[1 - i], ahead = min(.30, .06 * v), x = s.vx / v, z = s.vz / v, d = ahead - ((b.at.x - s.x) * x + (b.at.z - s.z) * z);
      b.at.x += x * d; b.at.z += z * d;
      this.nearby(b.at, b.dir, mover.y, s.x, s.z); this.rest(b, b.at, b.dir, b.tilt, mover.y);
      this.on = true; this.moving = this.soon.moving = 1;
      this.raise(other, motion, .30);
    }
    for (const b of this.boots) if (!b.swing && !b.void) this.events.push({ i: b.i, x: b.at.x, y: b.at.y, z: b.at.z, dir: b.dir, tilt: b.tilt.clone(), speed: v, run: 1, fall: true });
  }

  /**
   * The highest the hips can be and still reach every boot that is down. A leg
   * that is not long enough gets the heel up first, as legs do; only what that
   * does not give has to come from the hips. `want` is where they would be.
   * They are ready for a boot that is coming down before it is there.
   */
  ceiling(hips, want, most, mover, dt) {
    let top = most;
    for (let i = 0; i < 2; i++) {
      const b = this.boots[i];
      const up = b.heel + (mover.prep > 0 ? 22 : 13) * dt; // no quicker than calves are
      b.strain = b.heel = 0;
      if (b.held <= 0 || b.void) continue;
      if (b.swing) {
        mover.at(b.left, _f);
        const dx = b.land.x - hips[i].x - _f.x + mover.s.x, dz = b.land.z - hips[i].z - _f.z + mover.s.z;
        const down = level(_f.x, _f.z, mover.y) - level(mover.s.x, mover.s.z, mover.y); // the body will be there too by then
        top = min(top, lerp(most, min(most, b.land.y + sqrt(max(LEG * LEG - dx * dx - dz * dz, .02)) - hips[i].y - down), b.held));
        continue;
      }
      const y = () => { const dx = b.ankle.x - hips[i].x, dz = b.ankle.z - hips[i].z; return b.ankle.y + sqrt(max(LEG * LEG - dx * dx - dz * dz, .02)) - hips[i].y; };
      let high = y();
      const gone = (hips[i].x - b.at.x) * -sin(b.dir) + (hips[i].z - b.at.z) * -cos(b.dir);
      // the hips come down a little before a heel comes up
      const need = want + lerp(.012 - .034 * (1 - smoothstep(gone, .16, .34)), .012, max(this.run, mover.prep > 0 ? 1 : 0, 1 - this.moving));
      if (high < need && gone > -.06) {
        let lo = 0, hi = min(up, clamp(1.12 * (mover.prep > 0 ? 1 : smoothstep(gone, -.06, .14) * this.moving) + b.pitch, 0, 1.12));
        const was = b.pitch;
        for (let k = 0; k < 7; k++) {
          const mid = k ? (lo + hi) / 2 : hi;
          place(b, b.at, b.dir, was - mid, b.tilt);
          if (y() < need) lo = mid; else hi = mid;
          if (!k && y() < need) break;
        }
        b.heel = hi; b.pitch = was - hi; place(b, b.at, b.dir, b.pitch, b.tilt);
        high = y();
      }
      // An ankle bends so far and no further: past that the heel comes up
      if (this.on && !this.back) {
        const dy = hips[i].y + min(want, high) - b.ankle.y, d = min(hypot(b.ankle.x - hips[i].x, b.ankle.z - hips[i].z, dy), LEG), lean = atan2(gone, dy) + Math.acos(clamp((REST.shin ** 2 + d * d - REST.thigh ** 2) / (2 * REST.shin * d), -1, 1));
        b.flex += (clamp((lean - .60) * .9, 0, .95) - b.flex) * ease(26, dt);
      } else b.flex *= 1 - ease(20, dt);
      b.strain = want - high;
      top = min(top, lerp(most, min(most, high), b.held));
    }
    return top;
  }
}

const bump = (u) => smoothstep(u, 0, .26) * (1 - smoothstep(u, .74, 1));

/** Set a boot down at `at` and roll it: back on the heel, or up on the ball and then the toes. */
function place(b, at, dir, pitch, tilt) {
  const up = max(0, -pitch), bend = min(up, .72), over = up - bend;
  if (pitch >= 0) {
    _r.setFromAxisAngle(X, pitch);
    _v.copy(HEEL).negate().applyQuaternion(_r).add(HEEL);
  } else {
    _r.setFromAxisAngle(X, -over);
    _v.subVectors(BALL, TIP).applyQuaternion(_r).add(TIP);
    _r.setFromAxisAngle(X, -up);
    _v.add(_w.copy(BALL).negate().applyQuaternion(_r));
  }
  b.toe = bend;
  _q0.copy(tilt).multiply(_q1.setFromAxisAngle(Y, dir));
  b.quat.copy(_q0).multiply(_r);
  b.ankle.copy(at).add(_w.set(0, .095, 0).add(_v).applyQuaternion(_q0));
}

const X = new V(1, 0, 0), Y = new V(0, 1, 0), Z = new V(0, 0, 1);
const _n = new V(), _w = new V(), _p = new V(), _q = new V(), _a = new V(), _b = new V(), _v = new V(), _r = new Q(), _q0 = new Q(), _q1 = new Q();
const _f = {}, _m = {}, _l = {}, _s = {}, _k = {};
