import * as THREE from 'three';
import { REST } from './rig.js';
import { Strides } from './strides.js';

// Two boots and the ground. A boot that has come down stays where it is, by
// heel, flat and ball, until the body has gone far enough past it; then it
// swings to where the body is going to be. Everything above follows from the
// feet: where the hips can be, which side they hang to, what the arms answer.
// How a boot rolls, and how it goes through the air, is as people do it
// (strides.js).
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
const GONE = .72, ASIDE = .55;    // the body never gets further from a boot that bears it, ahead or any other way
const SPIN = 1.05;                // nor turns further on one step, if it can help it
const TOED = .62;                 // the hips turn in over a boot that bears by so much and no more
const GIRTH = .135;               // a boot goes round the other leg, not through it
const PLACE = .115;               // a boot comes down this far beside the other, and not across it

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
    this.round = 0;           // how far it turns on its way
    this.past = new V();      // the side it goes by the other leg on
  }
}

export class Gait {
  constructor() {
    this.boots = [new Boot(0), new Boot(1)];
    this.stride = new Strides();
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
    this.hipSpin = 0;
    this.heading = 0;         // of the travel on the same
    this.duty = .6;
    this.kneel = 0;
    this.deep = 0;            // metres of snow that a boot has to come out of
    this.slope = 0;
    this.shorten = 1;         // of the stride, going down a slope or round
    this.step = .75;
    this.turn = 0;            // rad/s
    this.aside = 0;           // how much of the travel is across the hips
    this.hips = [new V(), new V()]; this.tall = 0;   // where the legs come from, as last told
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
    b.stood = 0; b.round = 0;
    b.past.set(0, 0, 0);
  }

  // The hips come about as they can: no further in over a boot that bears than
  // a leg turns, the rest when that boot has gone.
  face(want, pace, yaw, dt) {
    for (const b of this.boots) {
      if (b.swing) continue;
      const on = wrap(b.dir - yaw) * b.side;        // positive: the toes point in at the other
      want = b.side * Math.max(b.side * want, Math.min(on - TOED, 1.05));
    }
    const step = pace * dt;
    this.hipSpin = (this.hipSpin + (want - this.hipYaw) * pace * step) / ((1 + step) ** 2);
    this.hipYaw += this.hipSpin * dt;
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
      this.face(clamp(meet * lerp(.62, .80, this.run), -1.22, 1.22), 15, yaw, dt);
      this.aside = Math.abs(Math.sin(off - this.hipYaw));
    } else {
      this.back += (0 - this.back) * ease(5, dt);
      // Standing, the hips are between what the feet and the eyes face.
      const feet = (wrap(this.boots[0].dir - yaw) + wrap(this.boots[1].dir - yaw)) / 2;
      this.face(clamp(feet * .72, -.62, .62), 15, yaw, dt);
      this.aside = 0;
    }

    this.rising = clamp(this.slope, 0, .4) * (1 - this.run * .5);
    this.falling = clamp(-this.slope * 2, 0, .8);     // downhill the feet stay low
    const whole = stride || strideAt(speed, crouch), spun = Math.abs(this.turn) / (2 * SPIN);
    // Going round, the steps are short and quick, or the legs would wind up;
    // and shorter astern and sideways than ahead
    this.shorten = Math.min((1 - .38 * this.falling * (1 - .7 * this.run)) * (1 - .13 * this.back * (1 - crouch)) * (1 - .30 * this.aside * this.run) * lerp(1, .95, smoothstep(speed, 1.4, 2) * (1 - this.run) * (1 - crouch)), speed / (2 * whole * Math.max(.1, spun)));
    this.shorten = Math.min(1, Math.max(this.shorten, speed / (2 * whole * lerp(1.95, 2.3, this.run)), .36));
    const step = whole * this.shorten, rate = clamp(speed / (2 * step), .55, 2.3);
    this.rate = rate; this.step = step;
    this.stride.set(speed, this.run, crouch, this.back);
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
          // about and the body is as far from it as a leg goes that way.
          const gone = this.gone(b, root, vel);
          b.early = gone > 1 && p < duty;
          if (b.early || (p >= duty && p < duty + .7 * (1 - duty))) { this.lift(b, swingTime, 0); b.held = 0; }
          else this.roll(b, Math.max(p / duty, gone), dt);
        }
        if (b.swing) {
          // A swing keeps its own time and eases on to the clock's; with the
          // other leg at its end, this one hurries.
          b.early &&= p < duty;
          const haste = 1 + 2.5 * (other.swing ? Number(other.early) : smoothstep(this.gone(other, root, vel), .85, 1.15) * Number((this.phase + (1 - i) * .5) % 1 < duty * .8));
          b.u = Math.min(1, b.u + dt / swingTime * (b.u > .25 ? haste : 1));
          const want = p >= duty ? (p - duty) / (1 - duty) : b.early || haste > 1.2 ? b.u : b.u > .5 ? 1 : 0;
          b.u += clamp(want - b.u, haste > 1.2 ? 0 : -.3, .3) * ease(10, dt);
          const off = this.aim(b, other, root, vel, yaw, (1 - b.u) * swingTime, duty / rate, crouch, dt);
          // (it does not come down where nobody is going any more)
          if (off > .16) b.u = Math.min(b.u, .86);
        }
      } else {
        b.held = b.swing ? smoothstep(b.u, .8, 1) : 1;
        if (b.swing) {
          b.u = Math.min(1, b.u + dt / b.time);
          if (b.u < .75) this.home(b, _root.set(root.x + vel.x * .1, 0, root.z + vel.z * .1), yaw + clamp(this.turn * (b.time * (1 - b.u) + .08), -.9, .9), crouch, b.to);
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

  /** How near the end of its reach the leg is to a boot that bears: one, and it has to go. */
  gone(b, root, vel) {
    const x = root.x - b.at.x, z = root.z - b.at.z, far = Math.hypot(x, z);
    // (or it is twisted on it as far as a leg goes)
    const wound = Math.abs(wrap(b.dir + b.side * .1 - this.yaw - this.hipYaw)) / SPIN * smoothstep(b.stood, .05, .12);
    if (far < .05 || x * vel.x + z * vel.z <= 0) return wound;
    // over the toes it goes further than round the side
    const over = clamp((-x * Math.sin(b.dir) - z * Math.cos(b.dir)) / far, 0, 1);
    return Math.max(wound, far / lerp(ASIDE, GONE, over));
  }

  // A boot on the ground rolls over it as the body goes by.
  roll(b, q, dt) {
    const { run, speed, stride } = this;
    // up a slope the heel is up sooner, and down one it stays
    let pitch = stride.curve('stand', Math.min(1, q * (1 + .35 * this.rising)));
    pitch *= clamp(speed / Math.min(.85, stride.pace), .25, 1) * (pitch < 0 ? 1 - .45 * this.falling * (1 - run) : 1);
    // and as the leg runs out behind, the heel comes up to it
    const h = this.hips[b.side > 0 ? 1 : 0], x = h.x - b.at.x, z = h.z - b.at.z, out = -x * Math.sin(b.dir) - z * Math.cos(b.dir), up = this.tall + h.y - b.at.y;
    if (this.tall && out > .1) {
      const off = x * x + z * z - out * out;
      for (let k = 0, was = 0; k < 12 && pitch > -1.15; k++) {
        const c = Math.cos(pitch), n = Math.sin(Math.min(0, pitch)), ax = -BALL.z * (1 - c) - .095 * n, ay = .095 * c - -BALL.z * n;
        const over = Math.sqrt((out - ax) ** 2 + (up - ay) ** 2 + off) - LEG + .004;
        if (over < 0) { if (k) pitch += .1 * over / (over - was); break; }
        was = over; pitch -= .1;
      }
    }
    b.pitch += clamp((pitch - b.pitch) * ease(45, dt), -13 * dt, 13 * dt);
    b.toPitch = 0;
  }

  // Where a boot in the air will come down: ahead of where the hips will be.
  // The body goes round as the eyes do, so its way there is an arc.
  aim(b, other, root, vel, yaw, left, stance, crouch, dt) {
    const { speed, run, back, hipYaw } = this;
    const reach = speed * stance, down = this.falling * (1 - run) * (1 - back);
    // (downhill it is put out in front, or the one behind is folded under)
    const ahead = Math.min(reach * (1 + .9 * this.rising) * (lerp(lerp(.43, .335, run), .52, Math.max(back, crouch * .4)) + .17 * down), lerp(.385, .34, run) + .36 * this.rising + .09 * down) * lerp(.72, 1, this.moving);
    const time = left + (speed > .2 ? ahead / speed : 0), w = clamp(this.turn, -7, 7) * Math.min(1, 1.5 / Math.max(.01, Math.abs(this.turn) * time));
    const s = Math.abs(w) > .01 ? Math.sin(w * time) / w : time, c = Math.abs(w) > .01 ? (1 - Math.cos(w * time)) / w : 0;
    const wide = lerp(lerp(.080, .062, run), .115, crouch), hips = yaw + hipYaw + w * time, cos = Math.cos(hips), sin = Math.sin(hips);
    _p.set(root.x + vel.x * s + vel.z * c + b.side * wide * cos, 0, root.z - vel.x * c + vel.z * s - b.side * wide * sin);
    // Beside the boot that bears, not across it: but going sideways they do cross
    const by = other.swing ? other.to : other.at, x = _p.x - by.x, z = _p.z - by.z, lat = (x * cos - z * sin) * b.side;
    const drift = Math.max(0, Math.sin(this.heading - yaw - hipYaw) * b.side) * Math.max(this.step, .8) * smoothstep(speed, .3, 1), need = lerp(PLACE, .09, run) - lat - drift;
    if (need > 0) { _p.x += b.side * need * cos; _p.z -= b.side * need * sin; }
    // The last of it is not chased about, unless it is quite another place
    const off = Math.hypot(_p.x - b.to.x, _p.z - b.to.z), late = smoothstep(off, .08, .30) * ease(16, dt);
    const chase = b.u < .12 ? 1 : Math.max(1 - smoothstep(b.u, .60, .96), late);
    b.to.lerp(_p, chase);
    b.toDir += wrap(yaw + hipYaw + w * (left + stance * .4) - b.side * lerp(.10, .05, run) - b.toDir) * chase;
    b.toPitch = this.stride.curve('stand', 0) * clamp(speed / Math.min(.85, this.stride.pace), .25, 1);
    return b.u < .12 ? 0 : off * (1 - chase);
  }

  solve(b, ground, dt, i) {
    if (!b.swing) {
      b.at.y = ground(b.at.x, b.at.z);
      place(b, b.at, b.dir, b.pitch, b.tilt);
      return;
    }
    const u = b.u, run = this.on ? this.run : 0, other = this.boots[1 - i];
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
    const { stride } = this, s = this.on ? clamp(stride.curve('gone', u), 0, 1.05) : smoothstep(u, 0, 1);
    b.at.lerpVectors(b.from, b.to, s);
    b.round += wrap(b.toDir - b.fromDir - b.round);
    b.dir = b.fromDir + b.round * smoothstep(u, .1, .95);
    b.tilt.copy(b.fromTilt).slerp(b.tiltTo, s);
    const slow = clamp(this.speed / Math.min(.85, stride.pace), .3, 1), fall = 1 - .85 * this.falling * (1 - run);
    const free = this.on ? stride.curve('swing', u) * slow : -.30 * Math.sin(Math.PI * Math.min(1, u * 1.5)) * (u < .667 ? 1 : 0) + b.toPitch * smoothstep(u, .5, 1);
    // (from however it was held to begin with)
    b.pitch = free + (b.fromPitch - (this.on ? stride.curve('swing', 0) * slow : 0)) * (1 - smoothstep(u, 0, .4)) + (b.toPitch - (this.on ? stride.curve('swing', 1) * slow : b.toPitch)) * smoothstep(u, .6, 1);
    if (this.on) b.pitch *= 1 - .35 * this.falling * (1 - run);
    const even = smoothstep(u, 0, .85), lift = this.on ? (stride.curve('high', u) - lerp(stride.curve('high', 0), stride.curve('high', 1), even)) * slow * lerp(1, clamp(this.speed / 3.8, .8, 1.2), run) * fall : b.lift * Math.sin(Math.PI * u) ** 1.2;
    place(b, b.at, b.dir, b.pitch, b.tilt);        // for the turn of it
    b.toe *= 1 - smoothstep(u, .02, .30) + smoothstep(u, .78, 1);
    b.ankle.lerpVectors(_a, _b, s);
    // (downhill it drops along the slope, and is not drawn up behind)
    b.ankle.y = lerp(_a.y, _b.y, lerp(even, Math.min(1, u * 1.7), this.falling)) + lift + this.deep * .85 * Math.sin(Math.PI * u) ** .6;
    // Round the other leg: on its own side of it, or going sideways before or behind
    if (!other.swing) {
      if (u < .2 || !b.past.lengthSq()) {
        const hips = this.yaw + this.hipYaw, c = Math.cos(hips), n = Math.sin(hips), x = b.to.x - b.from.x, z = b.to.z - b.from.z, far = Math.hypot(x, z) || 1, across = (x * c - z * n) / far;
        if (Math.abs(across) < .8) b.past.set(b.side * c, 0, -b.side * n);
        else { const k = (b.from.x - other.at.x) * -n + (b.from.z - other.at.z) * -c < -.03 ? 1 : -1; b.past.set(k * n, 0, k * c); }
      }
      const x = b.ankle.x - other.ankle.x, z = b.ankle.z - other.ankle.z, by = x * b.past.x + z * b.past.z, along = x * b.past.z - z * b.past.x;
      const need = Math.sqrt(Math.max(0, GIRTH ** 2 - along * along)) - by;
      if (need > 0) { const go = Math.min(need, .22) * smoothstep(u, 0, .22) * (1 - smoothstep(u, .74, 1)); b.ankle.x += b.past.x * go; b.ankle.z += b.past.z * go; }
    }
    // Whatever is lowest clears the ground
    b.ankle.y += Math.max(0, under(b.ankle, b.quat, b.toe, (v) => ground(v.x, v.z)) + .012 * Math.sin(Math.PI * u));
  }

  /** The highest the hips can be and still reach every boot that is down. */
  ceiling(hips, most) {
    let top = most;
    this.tall = most;
    for (let i = 0; i < 2; i++) this.hips[i].copy(hips[i]);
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
