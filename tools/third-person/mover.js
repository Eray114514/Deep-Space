// How the player is carried over the ground: speed, facing and jumps, before
// any of it is a body. What is pressed asks for a velocity, and the ground
// gives only so much push, so a turn about is a brake and a start in one.
//
// The same step is run ahead of time every frame. The boots are put where the
// body is going to be, not where it would be if it kept on.
import { height, level, grade } from './course.js';

const { abs, max, min, sign, hypot, sqrt, atan2, sin, cos, PI, exp } = Math;
const TAU = PI * 2;
export const clamp = (x, a, b) => max(a, min(b, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const wrap = (a) => atan2(sin(a), cos(a));
export const ease = (rate, dt) => 1 - exp(-rate * dt);

// Metres, seconds.
export const PACE = { walk: 1.5, run: 4.6, crouch: 1.0, aim: 1.5, aimRun: 2.1, gravity: 9.8, jump: 3.7 };
const GIRTH = .27;               // of the body, against walls
const STEP = .48;                // higher than this is a wall
const TURN = 4.0;                // radians a second, at the most, on two legs

export const AHEAD = 40, TICK = 1 / 36;

export class Mover {
  constructor() {
    this.path = Array.from({ length: AHEAD + 1 }, () => fresh());
    this.reset(0, 0, 0);
  }

  reset(x, z, yaw) {
    this.s = Object.assign(fresh(), { x, z, yaw, goal: yaw });
    this.y = level(x, z);
    this.vy = this.rise = 0;
    this.grounded = true;
    this.prep = 0;               // bending the knees before a jump
    this.wantJump = 0;
    this.airTime = 0;
    this.sinceLand = 9;
    this.landed = null;
    this.slope = 0;
    this.look({ x: 0, z: 0 });
  }

  get speed() { return hypot(this.s.vx, this.s.vz); }

  // What the pace is to be, for a frame.
  look(ask) {
    const m = min(1, hypot(ask.x, ask.z));
    // With the eyes held on something: which way that is from there, and the hips
    // go round towards it as far as they can, so that legs walk and do not cross
    let hips = ask.aimYaw || 0, easy = 1;
    if (ask.aim && m > .05) {
      const way = wrap(atan2(-ask.x, -ask.z) - hips), a = abs(way), back = PI - a;
      hips += sign(way) * (a < 1 ? a : -(back < 1 ? back : 0)) + (a >= 1 && back >= 1 ? sign(way) * (a < PI / 2 ? 1 - smoothstep(a, 1, 1.35) : smoothstep(a, 1.8, PI - 1) - 0) * (a < PI / 2 ? 1 : -1) : 0);
      easy = lerp(ask.run ? .70 : .56, 1, a < PI / 2 ? 1 - smoothstep(a, .95, 1.45) : (ask.run ? .55 : .42) * smoothstep(a, 1.8, 2.3));
    }
    let pace = ask.crouch ? PACE.crouch : ask.aim ? (ask.run ? PACE.aimRun : PACE.aim) * easy : ask.run ? PACE.run : PACE.walk;
    const { s } = this, v = this.speed;
    const dx = v > .4 ? s.vx / v : m > .05 ? ask.x / m : 0, dz = v > .4 ? s.vz / v : m > .05 ? ask.z / m : 0;
    const now = dx || dz ? grade(s.x, s.z, dx, dz, this.y) : 0;
    this.slope = now;
    // A slope is seen coming, and slowed down for
    const soon = dx || dz ? grade(s.x + dx * v * .22, s.z + dz * v * .22, dx, dz, this.y + now * v * .22) : 0, hill = abs(soon) > abs(now) ? soon : now;
    // At a walk, stairs are taken one by one
    const hasty = ask.run && !ask.crouch && !ask.aim;
    pace *= hasty ? (hill > 0 ? max(.46, 1 - 1.0 * hill) : max(.52, 1 + .72 * hill)) : max(.44, 1 - 1.0 * abs(hill));
    this.ask = { x: m > .02 ? ask.x / max(m, 1e-6) * m * pace : 0, z: m > .02 ? ask.z / max(m, 1e-6) * m * pace : 0, on: m > .05, aim: !!ask.aim, aimYaw: ask.aimYaw || 0, hips, run: !!ask.run && !ask.crouch, crouch: !!ask.crouch, side: ask.side || 0 };
    // heavy landings are walked off, not run out of
    if (this.sinceLand < .32 && this.landed && this.landed.speed < 1.4) { const k = lerp(1, smoothstep(this.sinceLand, .05, .32), clamp((this.landed.hit - 2.5) / 3, 0, 1)); this.ask.x *= k; this.ask.z *= k; }
  }

  step(dt, ask) {
    this.look(ask);
    this.landed = this.landed && this.sinceLand < 1 ? this.landed : null;
    this.sinceLand += dt;
    this.hit = null;
    const { s } = this;
    advance(s, this.ask, dt, this.grounded, this.y);
    this.wantJump = ask.jump ? .26 : max(0, this.wantJump - dt);
    if (this.grounded) {
      const under = level(s.x, s.z, this.y);
      if (this.prep <= 0 && !held(s.x, s.z, this.y)) {
        this.grounded = false; this.vy = 0; this.airTime = 0; this.jumped = false;
      } else {
        // a spring to the ground: a kerb is gone up in a moment, not at once
        const k = 15, going = this.speed > .3 ? this.slope * this.speed : 0;
        this.rise += (k * k * (under - this.y) - 2 * k * (this.rise - going)) * dt;
        this.y += this.rise * dt;
        if (this.wantJump > 0 && this.prep <= 0 && this.sinceLand > .15) { this.prep = this.speed > 1.2 ? .10 : .165; this.prepFor = this.prep; this.wantJump = 0; }
      }
      if (this.prep > 0) {
        this.prep -= dt;
        if (this.prep <= 0) { this.prep = 0; this.grounded = false; this.vy = PACE.jump + clamp(this.rise, 0, 1) * .4; this.airTime = 0; this.jumped = true; }
      }
    }
    if (!this.grounded) {
      this.airTime += dt;
      this.vy -= PACE.gravity * dt;
      this.y += this.vy * dt;
      const under = level(s.x, s.z);
      if (this.vy <= 0 && this.y <= under + .005) {
        this.landed = this.hit = { hit: -this.vy, speed: this.speed };
        this.grounded = true; this.sinceLand = 0;
        // coming down on the side of something, it is stood up on, not put there
        this.rise = 0; this.y = max(this.y, under - .30); this.vy = 0;
      }
    }
    this.plan();
  }

  // The same, run on for a second with what is pressed now.
  plan() {
    let last = Object.assign(this.path[0], this.s, { falls: false, y: this.y }), y = this.y;
    for (let k = 1; k <= AHEAD; k++) {
      const p = Object.assign(this.path[k], last);
      advance(p, this.ask, TICK, this.grounded, y);
      // over an edge it is going to fall, and there is nothing to step on
      if (this.grounded) { const g = height(p.x, p.z); p.falls ||= g < y - .42; if (!p.falls) y += clamp(g - y, -.3, .3); }
      p.y = y; last = p;
    }
  }

  /** Where the body will be `t` seconds on. */
  at(t, out = {}) {
    const f = clamp(t / TICK, 0, AHEAD - 1e-6), i = f | 0, u = f - i, a = this.path[i], b = this.path[i + 1];
    for (const k of ['x', 'y', 'z', 'vx', 'vz', 'ax', 'az', 'yaw', 'spin']) out[k] = a[k] + (b[k] - a[k]) * u;
    out.falls = b.falls;
    return out;
  }

  /** How long until the feet are on something, falling like this. */
  touchdown() {
    let { y, vy } = this; const { x, z, vx, vz } = this.s;
    for (let t = 0; t < 1.6; t += .02) {
      vy -= PACE.gravity * .02; y += vy * .02;
      if (vy < 0 && y <= height(x + vx * t, z + vz * t)) return t;
    }
    return 1.6;
  }
}

function fresh() { return { x: 0, y: 0, z: 0, vx: 0, vz: 0, ax: 0, az: 0, yaw: 0, spin: 0, goal: 0, side: 0, err: 0, falls: false }; }

const wall = (x, z, y) => height(x, z) - y > STEP;

// How fast one can go this way and still stop at what is there.
function room(s, y, dx, dz) {
  for (let d = .06; d < .62; d += .11) if (wall(s.x + dx * (GIRTH + d), s.z + dz * (GIRTH + d), y)) return .5 + sqrt(2 * 20 * max(0, d - .11));
  return 99;
}

// A step past an edge is a step off it
const LIP = .12;
const held = (x, z, y) => height(x, z) > y - .42 || height(x - LIP, z) > y - .42 || height(x + LIP, z) > y - .42 || height(x, z - LIP) > y - .42 || height(x, z + LIP) > y - .42;

function advance(s, ask, dt, grounded, y) {
  const v = hypot(s.vx, s.vz);

  // Facing -----------------------------------------------------------------
  if (ask.aim) s.goal = ask.hips; else if (ask.on) s.goal = atan2(-ask.x, -ask.z);
  let err = wrap(s.goal - s.yaw);
  if (abs(err) > 2.3) {
    // Nearly right round, either way would do: keep to the one begun with
    if (!s.side) s.side = ask.side || sign(err) || 1;
    if (sign(err) !== s.side) err += s.side * TAU;
  } else s.side = 0;
  s.err = err;
  // No quicker round than legs can step it, nor than the ground can bend the way
  // one is going: at speed that is a wide turn, or a stop first
  const most = grounded ? min(ask.aim ? 4.8 : TURN, lerp(4.6, 8.5, smoothstep(v, 1.5, 4.5)) / max(v, .4)) : 2.6;
  s.spin += (clamp(err * 6.5, -most, most) - s.spin) * ease(grounded ? 15 : 8, dt);
  s.yaw += s.spin * dt;

  // Velocity ---------------------------------------------------------------
  // People go where they face. What is pressed turns them, and the way follows;
  // with the back to it there is no going at all until they are mostly round
  let wx = ask.x, wz = ask.z;
  if (grounded && ask.on && !ask.aim) {
    const way = s.yaw + clamp(err, -.45, .45), go = hypot(ask.x, ask.z) * (1 - smoothstep(abs(err), .5, 2.2));
    wx = -sin(way) * go; wz = -cos(way) * go;
  }
  const want = hypot(wx, wz), along = v > .05 && want > .05 ? (s.vx * wx + s.vz * wz) / (v * want) : 1;
  const braking = want < .05 || along < 0 || v > want + .35;
  let push;
  if (!grounded) push = 2.2;
  else if (braking) push = lerp(4.6, 8.8, clamp(v / 4.5, 0, 1));
  else push = lerp(lerp(4.0, 6.2, ask.run ? 1 : 0), 8.8, smoothstep(1 - along, .04, .9) * clamp(v / 2, 0, 1));
  let ax = (wx - s.vx) / .13, az = (wz - s.vz) / .13;
  if (!grounded && !ask.on) ax = az = 0;
  const a = hypot(ax, az);
  if (a > push) { ax *= push / a; az *= push / a; }
  const k = ease(30, dt);
  s.ax += (ax - s.ax) * k; s.az += (az - s.az) * k;
  s.vx += s.ax * dt; s.vz += s.az * dt;
  if (!ask.on && grounded && hypot(s.vx, s.vz) < .02) s.vx = s.vz = 0;

  // A wall is run up to, not into
  if (abs(s.vx) > 1) s.vx = sign(s.vx) * min(abs(s.vx), room(s, y, sign(s.vx), 0));
  if (abs(s.vz) > 1) s.vz = sign(s.vz) * min(abs(s.vz), room(s, y, 0, sign(s.vz)));
  let dx = s.vx * dt, dz = s.vz * dt;
  if (dx && [-.16, 0, .16].some((o) => wall(s.x + dx + sign(dx) * GIRTH, s.z + o, y))) { dx = 0; s.vx = 0; s.ax = 0; }
  if (dz && [-.16, 0, .16].some((o) => wall(s.x + o, s.z + dz + sign(dz) * GIRTH, y))) { dz = 0; s.vz = 0; s.az = 0; }
  s.x += dx; s.z += dz;
}
