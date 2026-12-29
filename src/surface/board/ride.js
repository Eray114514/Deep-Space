// A board on snow, and in the air: what it does under whoever rides it.
// Metres and seconds, y up; the board's nose to -Z, its base at its origin.
// Knows nothing of pictures. Not in the game yet: tools/board-lab.html rides it.
import * as THREE from 'three';

const { clamp, lerp, smoothstep, damp } = THREE.MathUtils;
const { abs, atan2, cos, exp, hypot, max, min, sign, sin, tan, PI } = Math;
const V = THREE.Vector3, Q = THREE.Quaternion;

export const BOARD = { half: .74, wide: .146, stand: .78 };   // half length, half width, how high over it the weight is carried
const STEP = 1 / 120;
const GRIP = { glide: .035, air: .0052, tucked: .0030, scrub: 1.05, hold: .72 };
const TOP_LEAN = .80, BITE = 1.32;       // how far over the body goes; an edge turns harder than that alone would

/** Something that follows with weight: it is late, and goes a little past. */
export class Follow {
  constructor(rate, damping) { this.rate = rate * 2 * PI; this.damping = damping; this.x = 0; this.v = 0; }
  to(target, dt) {
    for (let left = dt; left > 1e-6; left -= .008) {
      const h = min(left, .008);
      this.v += (this.rate * this.rate * (target - this.x) - 2 * this.damping * this.rate * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
  set(x) { this.x = x; this.v = 0; return this; }
}

const _a = new V(), _b = new V(), _c = new V(), _n = new V(), _q = new Q(), _r = new Q(), _m = new THREE.Matrix4(), UP = new V(0, 1, 0);

export class Ride {
  /** height(x, z): the snow. */
  constructor({ height, gravity = 9.8 }) {
    this.height = height; this.gravity = gravity;
    this.pos = new V(); this.vel = new V(); this.nose = new V(0, 0, -1); this.normal = new V(0, 1, 0);
    this.turn = new Q();              // of the board
    this.up = new V(0, 1, 0);         // the way the body is held over it
    this.travel = new V(0, 0, -1);    // where it is going, along the snow
    this.lean = new Follow(1.55, .86);
    this.events = [];
    this.reset(0, 0, 0);
  }

  reset(x, z, yaw = 0) {
    this.pos.set(x, this.height(x, z), z); this.vel.set(0, 0, 0);
    this.level(x, z, this.normal); this.nose.set(-sin(yaw), 0, -cos(yaw)); this.#flat(this.nose);
    this.travel.copy(this.nose); this.up.copy(this.normal); this.lean.set(0);
    this.way = 1;                     // -1: riding tail first
    this.slip = 0; this.speed = 0; this.edge = 0; this.press = 0; this.grounded = true; this.air = 0;
    this.load = 0; this.held = false; this.fuel = 1; this.burn = 0; this.spin = 0; this.flip = 0; this.spun = 0; this.flipped = 0; this.grab = 0; this.grabbed = 0;
    this.stand = BOARD.stand; this.wound = 0; this.back = 0; this.rate = 0;
    this.down = 0; this.hit = 0; this.brakeSide = -1; this.brake = 0; this.steer = 0; this.tuck = 0; this.left = 9; this.squeeze = 1; this.skid = 0; this.events.length = 0;
    this.#stand();
  }

  /** The lie of the snow under a board, which bridges what is shorter than itself. */
  level(x, z, out, e = .42) {
    const h = this.height;
    return out.set(h(x - e, z) - h(x + e, z), 2 * e, h(x, z - e) - h(x, z + e)).normalize();
  }
  #flat(v) { return v.addScaledVector(this.normal, -v.dot(this.normal)).normalize(); }

  /**
   * input: { steer -1..1 (right), brake 0..1, tuck 0..1, crouch, jet, flip -1..1 (back), grab 0..3 }
   */
  update(dt, input) {
    for (let left = min(dt, .1); left > 1e-6; left -= STEP) this.#step(min(left, STEP), input);
  }

  #step(dt, input) {
    const { pos, vel } = this;
    this.steer = damp(this.steer, this.down > 0 ? 0 : clamp(input.steer || 0, -1, 1), 11, dt);
    const jet = input.jet && this.fuel > 0 && !this.down;
    this.burn = damp(this.burn, jet ? 1 : 0, jet ? 9 : 6, dt);
    this.fuel = clamp(this.fuel + dt * (jet ? -1 / 3.6 : this.grounded ? 1 / 5 : 0), 0, 1); if (this.fuel === 0 && jet) this.spent = true;
    this.hit *= exp(-dt * 6);
    if (this.grounded) this.#ride(dt, input); else this.#fly(dt, input);
    this.speed = vel.length();
    if (!Number.isFinite(pos.x + pos.y + pos.z)) this.reset(0, 0, 0);
  }

  #ride(dt, input) {
    const { pos, vel, normal: n, nose, travel, gravity: G } = this;
    this.air = 0;
    // what is under it
    this.level(pos.x, pos.z, n);
    vel.addScaledVector(n, -vel.dot(n));
    let speed = vel.length();
    if (speed > .25) travel.copy(vel).divideScalar(speed); else travel.copy(nose).multiplyScalar(this.way);
    this.#flat(travel);
    const right = _a.crossVectors(travel, n), N = G * n.y, across = G * right.y, along = -G * travel.y;   // the hill's own pull across the way and along it

    // a tumble: over the snow on one hip, then stood up again by the jets
    if (this.down > 0) {
      this.down = max(0, this.down - dt);
      const slow = min(speed, (speed > 3 ? 7.5 : 4) * dt); vel.addScaledVector(travel, -slow);
      if (this.down < .75) this.burn = max(this.burn, .8 * smoothstep(this.down, 0, .15));
      this.slip = damp(this.slip, 1.2, 4, dt);
    }
    const free = this.down > 0 ? 0 : 1, brake = this.brake = damp(this.brake, free * (input.brake || 0), 9, dt);
    this.tuck = damp(this.tuck, free * (input.tuck || 0) * (1 - brake), 5, dt);
    if (brake < .05) this.brakeSide = abs(this.steer) > .15 ? sign(this.steer) : this.brakeSide;

    // the body falls into a turn, and the board turns under it
    const most = lerp(.30, TOP_LEAN, smoothstep(speed, 2, 15)) * (1 - .22 * this.tuck), want = this.steer * most * free;
    const lean = this.lean.to(want, dt);
    const rate = clamp(N * BITE * tan(clamp(lean, -1.1, 1.1)) / max(speed, 3.4), -2.5, 2.5) * (1 - .35 * brake) * smoothstep(speed, .2, 2.4);
    vel.applyAxisAngle(n, -rate * dt);
    // an edge holds against the hill, but a flat board seeks the way down
    vel.addScaledVector(right, -across * (1 - GRIP.hold * smoothstep(speed, .5, 4)) * dt * (1 - .6 * brake));
    speed = vel.length(); if (speed > .25) travel.copy(vel).divideScalar(speed);

    // how far across its own way it lies: a little in any turn, all of it to stop
    const wantSlip = this.steer * (.05 + .30 * abs(this.steer) ** 2.2 * (1 - .45 * smoothstep(speed, 12, 26))) * free + this.brakeSide * brake * 1.38;
    if (!this.down) this.slip = damp(this.slip, wantSlip, brake > .1 ? 5.2 : 5.6, dt);
    if (speed > .25) {
      nose.copy(travel).applyAxisAngle(n, -this.slip).multiplyScalar(this.way);
    }
    // stood still, or nearly, it is turned about by hand and foot
    const idle = (1 - smoothstep(speed, .6, 3)) * free;
    if (idle > 0 && brake < .3) { nose.applyAxisAngle(n, -this.steer * 1.9 * idle * dt); vel.lerp(_b.copy(nose).multiplyScalar(this.way * speed), idle * .5); }
    this.#flat(nose);

    const side = abs(sin(this.slip)), glide = GRIP.glide * N + lerp(GRIP.air, GRIP.tucked, this.tuck) * speed * speed + side * side * GRIP.scrub * N + .018 * abs(rate) * speed;
    const stop = brake > .5 && speed < 1.2 ? 1 : 0;
    vel.addScaledVector(travel, (stop ? 0 : along) * dt);
    speed = vel.length();
    vel.multiplyScalar(max(0, 1 - glide * dt / max(speed, .05)));
    if (stop) vel.multiplyScalar(exp(-dt * 9));
    // on the flat a push is wanted: the engines in the tail, or a little of them to get away
    const nudge = input.tuck && speed < 3.2 && !this.down ? 2.6 * (1 - speed / 3.2) : 0;
    vel.addScaledVector(speed > .4 ? travel : _b.copy(nose).multiplyScalar(this.way), (this.burn * (this.down ? 0 : 5.6) + nudge) * dt);

    // crouched, and let go
    const held = !!input.crouch && !this.down;
    this.load = held ? min(1, this.load + dt / .42) : max(0, this.load - dt * 5);
    const pop = this.held && !held && !this.down ? 2.1 + 2.7 * this.wound : 0, wound = this.wound;
    this.wound = held ? this.load : 0; this.held = held;

    this.rate = rate; this.press = clamp(abs(rate) * speed / 13, 0, 1); this.skid = side * smoothstep(speed, .8, 5);
    // what is slowing it is leaned back against
    this.back = damp(this.back, stop ? 0 : clamp((glide - GRIP.glide * N) / G * smoothstep(speed, .5, 5) - this.burn * .35, -.5, .85), 9, dt);
    this.#stand(lean);

    // on it goes, and the snow may leave it
    vel.addScaledVector(n, -N * dt);
    if (pop) vel.addScaledVector(n, pop);
    pos.addScaledVector(vel, dt);
    const ground = this.height(pos.x, pos.z), gap = pos.y - ground;
    this.level(pos.x, pos.z, _n);
    const away = vel.dot(_n);
    if (pop || (gap > .06 && away > .2)) { this.#leave(pop, wound); return; }
    // pressed into it, by as much as it turns the way: 1 is lying still
    const on = gap <= 0;
    this.squeeze = damp(this.squeeze, on ? clamp(-away / dt / G, 0, 4) : 0, 14, dt);
    if (on) { pos.y = ground; vel.addScaledVector(_n, -away); }
  }

  /** The board over the snow at a lean, and the body over the board. */
  #stand(lean = 0) {
    const { normal: n, nose, turn, up, way } = this, right = _c.crossVectors(this.travel, n);
    up.copy(n).addScaledVector(right, tan(clamp(lean, -1.15, 1.15))).addScaledVector(this.travel, -this.back).normalize();
    // the edge it stands on: the inner one of a turn, the hinder one of a slide
    const across = sin(this.slip), bite = across * smoothstep(abs(across), .12, .9) * lerp(.12, .46, this.brake) * smoothstep(this.speed, .3, 3);
    this.edge += (clamp((lean * cos(this.slip) * 1.06 + bite) * way, -1.15, 1.15) - this.edge) * (1 - exp(-STEP * 30));
    const side = _c.crossVectors(nose, n).normalize().applyAxisAngle(nose, this.edge), top = _n.crossVectors(side, nose).normalize();
    turn.setFromRotationMatrix(_m.makeBasis(side, top, _a.copy(nose).negate()));
  }

  #leave(pop, wound) {
    this.grounded = false; this.air = 0; this.spun = this.flipped = 0; this.grabbed = 0;
    this.spin = this.steer * (pop ? lerp(1.6, 3.6, wound) : .7); this.flip = 0;
    this.wound = 0; this.load = 0; this.press = this.skid = 0; this.squeeze = 0; this.back = 0;
    // the weight goes on as it was, and the board turns about it
    this.mass = (this.mass || new V()).copy(this.pos).addScaledVector(this.up, this.stand);
    this.under = (this.under || new Q()).setFromUnitVectors(_a.set(0, 1, 0).applyQuaternion(this.turn), this.up);
    this.events.push({ kind: 'leave', pop, speed: this.vel.length() });
  }

  #fly(dt, input) {
    const { pos, vel, turn, mass, gravity: G } = this;
    this.air += dt;
    vel.y -= G * dt;
    vel.multiplyScalar(1 - .0016 * vel.length() * dt);
    // the jets hold it up and push it on
    if (this.burn > .01) { vel.y += G * .74 * this.burn * dt; _a.set(vel.x, 0, vel.z).normalize(); vel.addScaledVector(_a, 2.4 * this.burn * dt); }
    mass.addScaledVector(vel, dt);

    this.left = this.#until();
    const soon = 1 - smoothstep(this.left, .10, .50);          // the snow is coming
    const flip = clamp(input.flip || 0, -1, 1), far = 1 - soon * .85;
    this.grab = input.grab && this.left > .16 ? input.grab : 0; if (this.grab) this.grabbed = this.grab;
    const small = this.grab ? 1.28 : 1;                         // drawn together it goes round faster
    this.spin = damp(this.spin, this.steer * 6.0 * small * far, abs(this.steer) > .1 ? 3.6 : 1.5 + 3.5 * soon, dt);
    this.flip = damp(this.flip, flip * 5.4 * small * far, abs(flip) > .1 ? 3.4 : 1.4 + 3.5 * soon, dt);
    turn.premultiply(_q.setFromAxisAngle(_a.set(0, 1, 0).applyQuaternion(turn), -this.spin * dt));
    turn.premultiply(_q.setFromAxisAngle(_a.set(1, 0, 0).applyQuaternion(turn), this.flip * this.way * dt));
    turn.normalize();
    this.spun += this.spin * dt; this.flipped += this.flip * dt;

    // and it is brought round to meet it, the nearer end first
    _a.copy(mass).addScaledVector(vel, min(this.left, 1.2)); this.level(_a.x, _a.z, _n, .7);
    const top = _b.set(0, 1, 0).applyQuaternion(turn), idle = (1 - min(1, abs(flip) + abs(this.steer) * .4)) * .9;
    const ahead = _c.set(vel.x, 0, vel.z).normalize(), fore = _a.set(0, 0, -1).applyQuaternion(turn), end = fore.dot(ahead) < 0 ? -1 : 1;
    if (top.dot(_n) > -.15) {
      const f = ahead.addScaledVector(_n, -ahead.dot(_n)).normalize().multiplyScalar(end), x = _a.crossVectors(f, _n).normalize();
      _r.setFromRotationMatrix(_m.makeBasis(x, _n, f.negate()));
      turn.slerp(_r, 1 - exp(-dt * (idle * 1.3 + soon * lerp(4.5, 9, idle))));
    }
    this.under.slerp(_q.identity(), 1 - exp(-dt * 5));
    this.up.set(0, 1, 0).applyQuaternion(turn).applyQuaternion(this.under);
    pos.copy(mass).addScaledVector(this.up, -this.stand);
    this.nose.set(0, 0, -1).applyQuaternion(turn);
    if (hypot(vel.x, vel.z) > .5) this.travel.set(vel.x, vel.y, vel.z).normalize();

    const ground = this.height(pos.x, pos.z);
    if (pos.y <= ground && vel.dot(this.level(pos.x, pos.z, _n)) < 0) this.#land(ground);
    else if (mass.y < this.height(mass.x, mass.z) + .25) this.#land(ground);        // on its head
  }

  /** Seconds till the snow, as it is falling now. */
  #until() {
    const { pos, vel, gravity: G } = this, g = G * (1 - .74 * this.burn);
    for (let t = .05; t < 2.6; t += t < .6 ? .05 : .15) if (pos.y + vel.y * t - g * t * t / 2 < this.height(pos.x + vel.x * t, pos.z + vel.z * t)) return t;
    return 3;
  }

  #land(ground) {
    const { pos, vel, normal: n, nose, travel } = this, top = _b.set(0, 1, 0).applyQuaternion(this.turn);
    this.level(pos.x, pos.z, n); pos.y = ground;
    const impact = max(0, -vel.dot(n)); vel.addScaledVector(n, impact);
    const speed = vel.length(), off = Math.acos(clamp(top.dot(n), -1, 1));
    this.#flat(travel.copy(vel).addScaledVector(this.nose, .001)); this.#flat(nose);
    let a = atan2(_a.crossVectors(travel, nose).dot(n), travel.dot(nose)); this.way = abs(a) > PI / 2 ? -1 : 1; if (this.way < 0) a -= sign(a) * PI;
    this.slip = clamp(-a, -1.45, 1.45);
    const bad = off > 1.0 || (abs(a) > 1.02 && speed > 8) || impact > 15;
    const turns = Math.round(this.spun / PI) * 180, over = Math.round(this.flipped / (2 * PI));
    this.events.push({ kind: bad ? 'fall' : 'land', impact, air: this.air, turns, over, grab: this.grabbed, speed, switch: this.way < 0 });
    vel.multiplyScalar(1 - .30 * sin(a) ** 2);
    this.grounded = true; this.hit = impact; this.squeeze = min(4, 1 + impact * .35); this.spin = this.flip = 0; this.left = 9; this.air = 0;
    // it comes down with the lean it had
    this.lean.set(clamp(atan2(_a.crossVectors(travel, n).dot(this.up), this.up.dot(n)), -.7, .7));
    if (bad) this.down = 1.7;
    this.#stand(this.lean.x);
  }
}
