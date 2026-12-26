import * as THREE from 'three';
import { REST } from './rig.js';

// Two boots and the ground. A boot that has come down stays where it is, by
// heel, flat and ball, until the body has gone far enough past it; then it
// swings to where the body is going to be. Everything above follows from the
// feet: where the hips can be, which side they hang to, what the arms answer.
//
// Places are in the walker's own flat frame, which the body moves about in.

const V = THREE.Vector3, Q = THREE.Quaternion;
const { clamp, lerp, smoothstep } = THREE.MathUtils;
const TAU = Math.PI * 2;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);

// Of the boot, from the ankle in rest: where it rolls on.
const HEEL = new V(0, -.095, .066), TIP = new V(0, -.095, -.214), BALL = new V(0, REST.ball.y - REST.ankle.y, REST.ball.z);
const LEG = (REST.thigh + REST.shin) * .9975;
const GONE = .72;                 // the body never gets further from a boot that bears it

/** Metres from one footfall to the next at a pace. Footsteps are heard by it too. */
export function strideAt(speed, crouch) {
  const walk = .96 * Math.sqrt(clamp(speed / 2.1, .12, 1.6)), run = 1.82 * Math.pow(clamp(speed / 5.6, .3, 1.4), .62);
  return lerp(lerp(walk, run, smoothstep(speed, 2.4, 3.6)), .68 * Math.sqrt(clamp(speed / 1.2, .2, 2)), crouch);
}

/** Piecewise smooth curve through [t, value] rows. */
export function curve(rows, t) {
  let k = 1;
  while (k < rows.length - 1 && rows[k][0] < t) k++;
  const a = rows[k - 1], b = rows[k], h = b[0] - a[0];
  const u = clamp((t - a[0]) / h, 0, 1);
  const before = rows[k - 2] || a, after = rows[k + 1] || b;
  const ma = before === a ? 0 : (b[1] - before[1]) / (b[0] - before[0]) * h;
  const mb = after === b ? 0 : (after[1] - a[1]) / (after[0] - a[0]) * h;
  const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * a[1] + (u3 - 2 * u2 + u) * ma + (3 * u2 - 2 * u3) * b[1] + (u3 - u2) * mb;
}

// The boot's pitch through a swing, toes up positive, and how high the ankle
// goes over the line from where it left to where it lands.
const SWING_PITCH = { walk: [[0, -1.02], [.22, -.92], [.48, -.26], [.74, .16], [1, .31]], run: [[0, -1.12], [.22, -1.62], [.44, -1.30], [.68, -.30], [.86, .10], [1, .07]], back: [[0, .10], [.3, -.15], [.7, -.35], [1, -.42]] };
const SWING_LIFT = { walk: [[0, 0], [.20, .060], [.50, .040], [.80, .006], [1, 0]], run: [[0, 0], [.22, .25], [.42, .335], [.64, .225], [.84, .075], [1, 0]] };

class Boot {
  constructor(i) {
    this.side = i ? 1 : -1;
    this.at = new V();        // the ankle, were the boot flat on the ground here
    this.dir = 0;
    this.tilt = new Q();
    this.tiltTo = new Q();
    this.swing = false;
    this.u = 1;               // through the swing
    this.time = .4;           // and how long it takes, when no gait sets it
    this.from = new V();
    this.fromDir = 0;
    this.fromPitch = 0;
    this.fromTilt = new Q();
    this.to = new V();
    this.toDir = 0;
    this.toPitch = 0;
    this.lift = .05;
    this.pitch = 0;           // of the boot; the toes stay down as the heel comes up
    this.ankle = new V();     // solved
    this.quat = new Q();
    this.toe = 0;
    this.stood = 1;           // seconds since it came down
    this.held = 1;            // how surely the leg must reach it
    this.early = false;       // off the ground before the clock's time
  }
}

export class Gait {
  constructor() {
    this.boots = [new Boot(0), new Boot(1)];
    this.reset();
  }

  reset() {
    this.live = false;
    this.on = false;
    this.phase = 0;           // nought as the left boot comes down
    this.speed = 0;
    this.moving = 0;          // eased 0..1
    this.run = 0;
    this.back = 0;
    this.hipYaw = 0;          // of the hips on the way the body faces
    this.heading = 0;         // of the travel on the same
    this.duty = .6;
    this.kneel = 0;
    this.slope = 0;
    this.shorten = 1;         // of the stride, going down a slope
    this.turn = 0;            // rad/s
  }

  /** Stand both boots where they belong, at once. */
  stand(root, yaw, ground, crouch = 0) {
    for (const b of this.boots) {
      this.home(b, root, yaw, crouch, b.at);
      b.at.y = ground(b.at.x, b.at.z);
      b.dir = b.toDir;
      b.pitch = b.toPitch;
      b.swing = b.early = false;
      b.u = 1;
      b.stood = 1;
      this.level(b, b.at, ground, b.tilt);
    }
    this.on = false;
    this.moving = 0;
    this.hipYaw = 0;
    this.live = true;
  }

  // Where a boot goes when nobody is going anywhere. Low and still, the body
  // goes down on the right knee.
  home(b, root, yaw, crouch, out) {
    const k = crouch * this.kneel, left = b.side < 0;
    const x = b.side * lerp(.112, left ? .135 : .105, k), z = lerp(left ? -.035 : .030, left ? -.360 : .470, k);
    b.toDir = yaw - b.side * lerp(.17, .06, k);
    b.toPitch = left ? 0 : -1.02 * k;
    return out.set(root.x + x * Math.cos(yaw) + z * Math.sin(yaw), 0, root.z - x * Math.sin(yaw) + z * Math.cos(yaw));
  }

  level(b, at, ground, out) {
    const e = .09, y = ground(at.x, at.z);
    _n.set(clamp((y - ground(at.x + e, at.z)) / e, -.8, .8), 1, clamp((y - ground(at.x, at.z + e)) / e, -.8, .8)).normalize();
    return out.setFromUnitVectors(Y, _n);
  }

  lift(b, time, high) {
    b.swing = true;
    b.u = 0;
    b.time = time;
    b.lift = high;
    b.from.copy(b.at);
    b.fromDir = b.dir;
    b.fromPitch = b.pitch;
    b.fromTilt.copy(b.tilt);
    b.stood = 0;
  }

  /**
   * One step of time. `root` is the ground under the hips, `vel` how it moves,
   * `yaw` the way the body faces, `ground` the height under a place.
   * `beat`, if known, runs 0..1 between the footfalls that are heard, `stride`
   * apart.
   */
  update(dt, { root, vel, yaw, ground, crouch, beat, stride }) {
    if (!this.live) { this.stand(root, yaw, ground, crouch); this.yaw = yaw; }
    const speed = this.speed = Math.hypot(vel.x, vel.z);
    const spin = wrap(yaw - this.yaw) / Math.max(dt, 1e-4);
    this.yaw = yaw;
    this.turn += (clamp(spin, -9, 9) - this.turn) * ease(12, dt);
    const go = speed > (this.on ? .16 : .30);
    this.moving += ((go ? 1 : 0) - this.moving) * ease(go ? 9 : 7, dt);
    this.run += (smoothstep(speed, 2.5, 3.5) * (1 - crouch) - this.run) * ease(9, dt);
    const still = crouch > .6 && speed < .12;
    this.kneel += ((still ? 1 : 0) - this.kneel) * ease(still ? 4 : 9, dt);

    // Which way the travel is, and how far the hips turn to meet it. Going
    // astern they face forward and the boots go toe first.
    if (speed > .2) {
      const way = Math.atan2(-vel.x, -vel.z), off = wrap(way - yaw);
      const astern = Math.abs(off) > (this.back > .5 ? 1.45 : 1.75);
      this.back += ((astern ? 1 : 0) - this.back) * ease(8, dt);
      this.heading = way;
      const meet = astern ? wrap(off + Math.PI) : off;
      this.hipYaw += (clamp(meet * .40, -.50, .50) - this.hipYaw) * ease(9, dt);
    } else {
      this.back += (0 - this.back) * ease(5, dt);
      // Standing, the hips are between what the feet and the eyes face.
      const feet = (wrap(this.boots[0].dir - yaw) + wrap(this.boots[1].dir - yaw)) / 2;
      this.hipYaw += (clamp(feet * .72, -.62, .62) - this.hipYaw) * ease(10, dt);
    }

    this.rising = clamp(this.slope, 0, .4) * (1 - this.run * .5);
    this.falling = clamp(-this.slope * 2, 0, .8);     // downhill the feet stay low
    this.shorten = 1 - .38 * this.falling * (1 - .7 * this.run);
    const step = (stride || strideAt(speed, crouch)) * this.shorten, rate = clamp(speed / (2 * step), .55, 1.75);
    this.rate = rate;
    const duty = this.duty = lerp(lerp(.60, .555, clamp(speed / 2.1, 0, 1)), lerp(.36, .275, smoothstep(speed, 3, 5.6)), this.run) + .07 * crouch - .05 * this.falling * (1 - this.run);
    const swingTime = (1 - duty) / rate;

    if (go && !this.on) {
      this.on = true;
      // The boot the body is already leaving behind goes first, unless one is
      // on its way: then the clock is set by that one.
      const air = this.boots.findIndex((b) => b.swing);
      const lag = this.boots.map((b) => (b.at.x - root.x) * vel.x + (b.at.z - root.z) * vel.z);
      const i = air >= 0 ? air : lag[0] <= lag[1] ? 0 : 1;
      this.phase = duty + (1 - duty) * (air >= 0 ? this.boots[i].u : 0) - i * .5;
      if (air < 0) this.lift(this.boots[i], swingTime, 0);
    } else if (!go && this.on) {
      this.on = false;
      for (const b of this.boots) if (b.swing) { b.time = Math.min(swingTime, .36); b.lift = .02; }
    }
    if (this.on) {
      this.phase += dt * rate;
      // Come round to what the ears are told
      if (Number.isFinite(beat) && speed > .9) {
        const due = ((beat - this.phase * 2) % 1 + 1.5) % 1 - .5;
        this.phase += due * .5 * ease(2.5, dt);
      }
      this.phase -= Math.floor(this.phase);
    }

    for (let i = 0; i < 2; i++) {
      const b = this.boots[i], other = this.boots[1 - i];
      b.stood += dt;
      if (this.on) {
        const p = (this.phase + i * .5) % 1;
        b.held = b.swing ? smoothstep(b.u, .86, 1) : 1 - smoothstep(p, duty * .84, duty);
        if (!b.swing) {
          // It leaves by the clock, or before that when the travel has turned
          // about and the body is as far from it as a stride ever is.
          const gone = ((root.x - b.at.x) * vel.x + (root.z - b.at.z) * vel.z) / Math.max(speed, .1) / GONE;
          b.early = gone > 1 && p < duty;
          if (b.early || (p >= duty && p < duty + .7 * (1 - duty))) this.lift(b, swingTime, 0);
          else this.roll(b, Math.max(p / duty, gone), dt);
        }
        if (b.swing) {
          // A swing keeps its own time and eases on to the clock's
          b.early &&= p < duty;
          b.u = Math.min(1, b.u + dt / swingTime);
          const want = p >= duty ? (p - duty) / (1 - duty) : b.early ? b.u : b.u > .5 ? 1 : 0;
          b.u += clamp(want - b.u, -.3, .3) * ease(10, dt);
          const left = (1 - b.u) * swingTime;
          this.aim(b, root, vel, yaw, left, duty / rate, crouch);
        }
      } else {
        b.held = b.swing ? smoothstep(b.u, .8, 1) : 1;
        if (b.swing) {
          b.u = Math.min(1, b.u + dt / b.time);
          if (b.u < .75) this.home(b, _root.set(root.x + vel.x * .1, 0, root.z + vel.z * .1), yaw + this.turn * .10, crouch, b.to);
        } else {
          this.home(b, root, yaw + this.turn * .16, crouch, _p);
          const far = Math.hypot(_p.x - b.at.x, _p.z - b.at.z), round = Math.abs(wrap(b.toDir - b.dir));
          b.pitch += (b.toPitch * (far < .1 ? 1 : 0) - b.pitch) * ease(12, dt);
          const wait = .20 * (1 - Math.min(1, Math.abs(this.turn) / 1.8));
          const settled = b.stood > wait + .05 && other.stood > wait && !other.swing;
          // The one that is worse placed goes; small faults are left alone
          // and in a turn the inside one leads, or the toes would cross. Then
          // they take it in turns.
          const lead = Math.min(b.stood, other.stood) < .45 ? clamp((b.stood - other.stood) * 2, -.2, .2) : clamp(b.side * -this.turn * .12, -.2, .2);
          const fault = far + round * .30 + lead;
          this.home(other, root, yaw + this.turn * .16, crouch, _q);
          const rest = Math.hypot(_q.x - other.at.x, _q.z - other.at.z) + Math.abs(wrap(other.toDir - other.dir)) * .30 - lead;
          if (settled && fault >= rest && (far > .10 || round > .38 - .07 * Math.min(2, Math.abs(this.turn))) && speed < 1.2) {
            this.lift(b, clamp(.27 + far * .30, .28, .44) - Math.min(.13, Math.abs(this.turn) * .055), .035 + far * .07);
            this.home(b, root, yaw + this.turn * .10, crouch, b.to);
          }
        }
      }
      this.solve(b, ground, dt, i);
    }
  }

  /** Down out of a jump on boot `i` at a pace, the other already on its way. */
  land(i, root, vel) {
    const b = this.boots[i], { x, z } = vel, speed = Math.max(Math.hypot(x, z), .1);
    const far = Math.min(.34, .06 * speed) - ((b.at.x - root.x) * x + (b.at.z - root.z) * z) / speed;
    b.at.x += x / speed * far; b.at.z += z / speed * far;
    this.on = true;
    this.moving = 1;
    this.phase = i * .5;
    const other = this.boots[1 - i], duty = lerp(.56, .285, this.run);
    this.lift(other, .4, 0);
    other.u = Math.max(0, (.5 - duty) / (1 - duty));
  }

  // A boot on the ground rolls over it as the body goes by.
  roll(b, q, dt) {
    const { run, back, speed } = this, k = clamp(speed / 1.4, .25, 1);
    const land = lerp(lerp(.31, .07, run), -.42, back) * k;
    const leave = lerp(lerp(-1.02, -1.12, run), .10, back) * lerp(.45, 1, k) * (1 - .45 * this.falling * (1 - run));
    const flat = lerp(lerp(.13, .10, run), .30, back), rise = lerp(lerp(.54 - .35 * this.rising, .36, run), .80, back);
    const pitch = q > 1 ? 0 : q < flat ? land * (1 - smoothstep(q, 0, flat)) : q > rise ? leave * Math.pow((q - rise) / (1 - rise), 1.45) : 0;
    b.pitch += (pitch - b.pitch) * ease(45, dt);
    b.toPitch = 0;
  }

  // Where a boot in the air will come down: ahead of where the hips will be.
  aim(b, root, vel, yaw, left, stance, crouch) {
    const { speed, run, back, heading, hipYaw } = this;
    const reach = speed * stance, down = this.falling * (1 - run) * (1 - back);
    // (downhill it is put out in front, or the one behind is folded under)
    const ahead = Math.min(reach * (1 + .9 * this.rising) * (lerp(lerp(.43, .335, run), .52, Math.max(back, crouch * .4)) + .17 * down), lerp(.385, .34, run) + .36 * this.rising + .09 * down) * lerp(.72, 1, this.moving);
    const wide = lerp(lerp(.080, .062, run), .115, crouch), hips = yaw + hipYaw + this.turn * left * .8;
    const cos = Math.cos(hips), sin = Math.sin(hips);
    _p.set(root.x + vel.x * left - Math.sin(heading) * ahead * (speed > .2 ? 1 : 0) + b.side * wide * cos, 0,
      root.z + vel.z * left - Math.cos(heading) * ahead * (speed > .2 ? 1 : 0) - b.side * wide * sin);
    // The last of it is not chased about
    const chase = b.u < .12 ? 1 : 1 - smoothstep(b.u, .60, .96);
    b.to.lerp(_p, chase);
    b.toDir += wrap(hips - b.side * lerp(.10, .05, run) - b.toDir) * chase;
    b.toPitch = lerp(lerp(.31, .07, run), -.42, back) * clamp(speed / 1.4, .25, 1);
  }

  solve(b, ground, dt, i) {
    if (!b.swing) {
      b.at.y = ground(b.at.x, b.at.z);
      place(b, b.at, b.dir, b.pitch, b.tilt);
      return;
    }
    const u = b.u, run = this.on ? this.run : 0;
    if (u >= 1) {
      b.swing = false;
      b.at.copy(b.to);
      b.at.y = ground(b.at.x, b.at.z);
      b.dir = b.toDir;
      b.pitch = b.toPitch;
      this.level(b, b.at, ground, b.tilt);
      b.stood = 0;
      if (this.on) {
        // the footfall is what the clock is told by
        const p = (this.phase + i * .5) % 1, late = p > .5 ? p - 1 : p;
        if (Math.abs(late) < .2) this.phase = (this.phase - late * .5 + 1) % 1;
      }
      place(b, b.at, b.dir, b.pitch, b.tilt);
      return;
    }
    if (u < .08 || (u > .55 && !b.levelled)) { this.level(b, b.to, ground, b.tiltTo); b.levelled = u > .55; }
    // Both ends as the boot is held there, and between them
    b.from.y = ground(b.from.x, b.from.z);
    b.to.y = ground(b.to.x, b.to.z);
    place(b, b.from, b.fromDir, b.fromPitch, b.fromTilt);
    _a.copy(b.ankle);
    place(b, b.to, b.toDir, b.toPitch, b.tiltTo);
    _b.copy(b.ankle);
    const s = smoothstep(u, 0, 1);
    b.at.lerpVectors(b.from, b.to, s);
    b.dir = b.fromDir + wrap(b.toDir - b.fromDir) * smoothstep(u, .1, .95);
    b.tilt.copy(b.fromTilt).slerp(b.tiltTo, s);
    const free = this.on
      ? lerp(lerp(curve(SWING_PITCH.walk, u) * lerp(.5, 1, clamp(this.speed / 1.6, 0, 1)), curve(SWING_PITCH.run, u) * lerp(.6, 1, clamp(this.speed / 5, 0, 1)), run), curve(SWING_PITCH.back, u), this.back)
      : lerp(-.30 * Math.sin(Math.PI * Math.min(1, u * 1.5)) * (u < .667 ? 1 : 0), 0, 0) + b.toPitch * smoothstep(u, .5, 1);
    b.pitch = lerp(b.fromPitch, lerp(free, b.toPitch, smoothstep(u, .82, 1)), smoothstep(u, 0, .16));
    if (this.on) b.pitch *= 1 - .35 * this.falling * (1 - run);
    const lift = this.on ? (1 - .85 * this.falling * (1 - run)) * lerp(curve(SWING_LIFT.walk, u) * lerp(.7, 1, clamp(this.speed / 2, 0, 1)), curve(SWING_LIFT.run, u) * clamp(this.speed / 5.6, .4, 1.1), run) : b.lift * Math.sin(Math.PI * u) ** 1.2;
    place(b, b.at, b.dir, b.pitch, b.tilt);        // for the turn of it
    b.toe *= 1 - smoothstep(u, .02, .30) + smoothstep(u, .78, 1);
    b.ankle.lerpVectors(_a, _b, s);
    // (downhill it drops along the slope, and is not drawn up behind)
    b.ankle.y = lerp(_a.y, _b.y, lerp(smoothstep(u, 0, .85), Math.min(1, u * 1.7), this.falling)) + lift;
    // Whatever is lowest clears the ground
    b.ankle.y += Math.max(0, under(b.ankle, b.quat, b.toe, (v) => ground(v.x, v.z)) + .012 * Math.sin(Math.PI * u));
  }

  /** The highest the hips can be and still reach every boot that is down. */
  ceiling(hips, most) {
    let top = most;
    for (let i = 0; i < 2; i++) {
      const b = this.boots[i], dx = b.ankle.x - hips[i].x, dz = b.ankle.z - hips[i].z;
      const reach = LEG * LEG - dx * dx - dz * dz;
      const y = b.ankle.y + Math.sqrt(Math.max(reach, .02)) - hips[i].y;
      if (b.held > 0) top = Math.min(top, lerp(most, Math.min(most, y), b.held));
    }
    return top;
  }
}

/** How far a boot held like this is under the ground, at the heel or ahead of it. */
export function under(ankle, q, toe, ground) {
  let deep = -Infinity;
  _toe.subVectors(TIP, BALL).applyQuaternion(_r.setFromAxisAngle(X, toe)).add(BALL);
  for (const point of SOLE) {
    _v.copy(point).applyQuaternion(q).add(ankle);
    deep = Math.max(deep, ground(_v) - _v.y);
  }
  return deep;
}

/** Set a boot down flat at `at` and roll it: back on the heel, or up on the ball and then the toes. */
function place(b, at, dir, pitch, tilt) {
  const up = Math.max(0, -pitch), bend = Math.min(up, .72), over = up - bend;
  if (pitch >= 0) {
    // about the heel
    _r.setFromAxisAngle(X, pitch);
    _v.copy(HEEL).negate().applyQuaternion(_r).add(HEEL);
  } else {
    _r.setFromAxisAngle(X, -over);
    _v.subVectors(BALL, TIP).applyQuaternion(_r).add(TIP);
    _r.setFromAxisAngle(X, -up);
    _w.copy(BALL).negate().applyQuaternion(_r);
    _v.add(_w);
  }
  b.toe = bend;
  _q0.copy(tilt).multiply(_q1.setFromAxisAngle(Y, dir));
  b.quat.copy(_q0).multiply(_r);
  // the ankle, over the sole's place on the ground
  _w.set(0, .095, 0).add(_v).applyQuaternion(_q0);
  b.ankle.copy(at).add(_w);
}

const X = new V(1, 0, 0), Y = new V(0, 1, 0);
const SOLE = [HEEL, BALL, null];
const _toe = SOLE[2] = new V(), _n = new V(), _w = new V(), _p = new V(), _q = new V(), _a = new V(), _b = new V(), _v = new V(), _root = new V(), _r = new Q(), _q0 = new Q(), _q1 = new Q();
export { LEG, TAU, wrap, ease };
