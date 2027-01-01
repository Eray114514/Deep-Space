// A board on snow, and in the air: what it does under whoever rides it.
// Metres and seconds, y up; the board's nose to -Z, its base at its origin.
// Knows nothing of pictures: run.js has it in the game, tools/board-lab.html by itself.
// (by its place, so that a thread can load this too)
import * as THREE from '../../../vendor/three.core.js';

const { clamp, lerp, smoothstep, damp } = THREE.MathUtils;
const { abs, atan2, cos, exp, hypot, max, min, sign, sin, tan, PI } = Math;
const V = THREE.Vector3, Q = THREE.Quaternion;

export const BOARD = { half: .74, wide: .146, stand: .78 };   // half length, half width, how high over it the weight is carried
const STEP = 1 / 120;
const GRIP = { glide: .035, air: .0052, tucked: .0030, scrub: 1.05, hold: .72 };
/**
 * What one kind of board is like. lean: how far over the body goes, and how quick; bite: an edge turns harder than that alone
 * would; drift: how far across its way it lies in a turn, little and hard; across: to stop; air, tucked: what holds it back in
 * the wind; push: how hard one gets oneself along, and up to what pace; rolls: it is turned over on its edge as one piece.
 */
export const SNOWBOARD = { ...BOARD, lean: .80, quick: 1.55, settles: .86, bite: 1.32, drift: [.05, .30], comes: 5.6, across: 1.38, glide: GRIP.glide, air: GRIP.air, tucked: GRIP.tucked, push: [2.6, 3.2], turnsOver: 12, rolls: true };
// Round and over in the air, rad/s at the most. A turn begins quick and is let out toward its end
const ROUND = 8.6, OVER = 8.4, EASE = 1.6;
// The pack: how long a charge lasts in the air and on the snow, how soon it is full again, the fall it slows one to,
// what of it is kept back to come down on, and how hard it can brake for that
export const PACK = { aloft: 1.6, along: 4.4, fills: 3.2, sinks: 3.6, keeps: .15, brakes: 34 };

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

const _a = new V(), _b = new V(), _c = new V(), _n = new V(), _q = new Q(), _r = new Q(), _m = new THREE.Matrix4(), UP = new V(0, 1, 0), ACROSS = new V(1, 0, 0);

// The ways of holding the board in the air, and how it is tilted under the one who does: its toe side up, its nose up,
// and turned aside from the way it goes, nose to the right.
// The rear hand on the toe side; the front hand there; the front hand on the heel side, the board drawn up behind; the front hand by the nose
export const HOLDS = [null, { toes: .42, nose: 0, aside: .62 }, { toes: .36, nose: .10, aside: .52 }, { toes: -.56, nose: .10, aside: -.58 }, { toes: .22, nose: .42, aside: .45 }];
const LONG = new V(0, 0, 1), _flat = { toes: 0, nose: 0, aside: 0 };

export class Ride {
  /** height(x, z): the snow; ahead(x, z): the same some way off, where it need not be told so finely. */
  constructor({ height, ahead = height, gravity = 9.8, kind = SNOWBOARD, holds = HOLDS }) {
    this.kind = kind; this.holds = holds;
    this.height = height; this.ahead = ahead; this.gravity = gravity;
    this.parked = false;              // nobody stands on it
    this.rough = 0;                   // how little of what is under it is snow
    this.fills = PACK.fills; this.power = 1;      // seconds in which the pack fills by itself, and how hard its engines push: a race has its own
    this.hung = 0;                    // 1: it is off the ground on the feet of somebody on a line
    this.pos = new V(); this.vel = new V(); this.nose = new V(0, 0, -1); this.normal = new V(0, 1, 0);
    this.turn = new Q();              // of the board
    this.at = new V();                // where it is seen: held up on the edge it stands on
    this.base = new Q();              // in the air: how it would lie with its nose ahead, neither turned nor tipped
    this.up = new V(0, 1, 0);         // the way the body is held over it
    this.travel = new V(0, 0, -1);    // where it is going, along the snow
    this.lean = new Follow(kind.quick, kind.settles);
    this.tip = new V();               // that, as how far it is off upright along the snow
    this.give = new Q();              // what the board has still to turn to lie as the snow has it
    this.events = [];
    this.reset(0, 0, 0);
  }

  reset(x, z, yaw = 0) {
    this.pos.set(x, this.height(x, z), z); this.vel.set(0, 0, 0);
    this.level(x, z, this.normal); this.nose.set(-sin(yaw), 0, -cos(yaw)); this.#flat(this.nose);
    this.travel.copy(this.nose); this.up.copy(this.normal); this.lean.set(0); this.tip.set(0, 0, 0); this.give.identity(); this.lies = false; this.fresh = true;
    this.way = 1;                     // -1: riding tail first
    this.slip = 0; this.speed = 0; this.edge = 0; this.press = 0; this.grounded = true; this.air = 0;
    this.load = 0; this.held = false; this.fuel = 1; this.burn = 0; this.pack = 0; this.help = 0; this.spent = false; this.rest = 9; this.wobble = 0; this.rise = 0; this.tail = 0; this.spin = 0; this.flip = 0; this.spun = 0; this.flipped = 0; this.grab = 0; this.grabbed = 0; this.kept = 0; this.last = 0; this.tilt = [0, 0, 0]; this.tilts = [0, 0, 0];
    this.stand = this.kind.stand; this.wedge = 0; this.prop = 0; this.wound = 0; this.back = 0; this.rate = 0;
    this.down = 0; this.hit = 0; this.brakeSide = -1; this.brake = 0; this.steer = this.wish = 0; this.tuck = 0; this.left = 9; this.squeeze = 1; this.skid = 0; this.events.length = 0;
    this.#stand();
  }

  /** Told in another frame from now on: what `place` and `way` do to a place and a direction, and `turn` to a turning. */
  carry(place, way, turn) {
    for (const p of [this.pos, this.at, this.mass]) if (p) place(p);
    for (const v of [this.vel, this.nose, this.normal, this.up, this.travel, this.tip, this.meets]) if (v) way(v);
    this.turn.premultiply(turn); this.base.premultiply(turn); this.give.premultiply(turn).multiply(_q.copy(turn).invert());
    if (this.under) this.under.premultiply(turn).multiply(_q.copy(turn).invert());
  }

  /** The lie of the snow under a board, which bridges what is shorter than itself. */
  level(x, z, out, e = .42, h = this.height) {
    return out.set(h(x - e, z) - h(x + e, z), 2 * e, h(x, z - e) - h(x, z + e)).normalize();
  }
  #flat(v) { return v.addScaledVector(this.normal, -v.dot(this.normal)).normalize(); }

  /**
   * input: { steer -1..1 (right), brake 0..1, tuck 0..1, crouch, jet, flip -1..1 (back), grab: true, or which of HOLDS }
   */
  update(dt, input) {
    for (let left = min(dt, .1); left > 1e-6; left -= STEP) this.#step(min(left, STEP), input);
  }

  #step(dt, input) {
    const { pos, vel } = this;
    this.wish = this.down > 0 ? 0 : clamp(input.steer || 0, -1, 1); this.steer = damp(this.steer, this.wish, 11, dt);
    if (!input.jet) this.spent = false;
    // the pack bears one up and the board's own engines push; what is wanted to come down well it gives unasked
    const jet = this.jet = !!input.jet && this.fuel > PACK.keeps && !this.spent && !this.down, aloft = !this.grounded, help = aloft && this.fuel > 0 ? this.help : 0;
    this.burn = damp(this.burn, jet ? (aloft ? .55 : 1) : 0, jet ? 9 : 6, dt);
    const want = jet ? (aloft ? 1 : .6) : help; this.pack = damp(this.pack, want, want > this.pack ? 16 : 7, dt);
    this.rest = jet || aloft ? 0 : this.rest + dt;
    this.fuel = clamp(this.fuel + dt * (jet ? -1 / (aloft ? PACK.aloft : PACK.along) : help ? -help / PACK.aloft : this.rest > .4 ? 1 / this.fills : 0), 0, 1); if (this.fuel <= PACK.keeps) this.spent = true;
    this.hit *= exp(-dt * 6); this.wobble = max(0, this.wobble - dt / .9);
    if (this.grounded) this.#ride(dt, input); else this.#fly(dt, input);
    this.speed = vel.length();
    this.rise = damp(this.rise, this.grounded ? this.#over() : 0, this.grounded ? 22 : 9, dt);
    this.at.copy(pos).addScaledVector(this.grounded ? this.normal : UP, this.rise);
    if (!Number.isFinite(pos.x + pos.y + pos.z)) this.reset(0, 0, 0);
  }

  /** How high the middle of it is held: by its length over a hollow, and on its edge by half its width, with that edge in the snow. */
  #over() {
    const { pos, nose } = this, h = (d) => this.height(pos.x + nose.x * d, pos.z + nose.z * d), on = abs(sin(this.edge));
    return max(0, (h(.56) + h(-.56)) / 2 - h(0)) + (this.kind.rolls ? this.kind.wide * on - .024 * smoothstep(on, .15, .7) : 0) - .006;
  }

  /** Whether the snow falls away under it by more than legs can follow, were it left to itself. */
  #clears() {
    const { pos, vel, gravity: G } = this, over = (t) => pos.y + vel.y * t - G * t * t / 2 - this.height(pos.x + vel.x * t, pos.z + vel.z * t);
    return over(.12) > .05 && over(.34) > .48;
  }

  /** What is asked of it, as this kind of board takes it. */
  takes(dt, input) { return input; }
  /** What else holds it back, m/s2, pressed to the snow with N. */
  drags() { return 0; }
  /** How one gets oneself along on the flat, m/s2; along: what the hill gives. */
  pushes(dt, input, speed) { const [hard, most] = this.kind.push; return input.tuck && speed < most ? hard * (1 - speed / most) : 0; }

  #ride(dt, asked) {
    const { pos, vel, normal: n, nose, travel, gravity: G, kind } = this, input = this.takes(dt, asked);
    this.air = 0;
    // what is under it
    this.level(pos.x, pos.z, n);
    // Stood still across the hill, or held there, its edge does not give at all
    const lies = !this.down && vel.lengthSq() < .16 && !input.tuck && !this.jet && !input.crouch && !this.held && abs(this.steer) < .12 && ((asked.brake || 0) > .5 || this.parked || abs(nose.y) < .16);
    const upright = this.parked ? 0 : 1 - smoothstep(vel.length(), .4, 2.6), aside = _a.crossVectors(nose, n).multiplyScalar(this.way);
    this.prop = damp(this.prop, upright * clamp(atan2(aside.y, n.y), -.62, .62) * (1 - smoothstep(abs(nose.y), .10, .34)), 5, dt);
    if (lies) {
      if (!this.lies) { this.lies = true; this.lean.set(0); this.back = 0; }
      vel.multiplyScalar(exp(-dt * 16)); if (vel.lengthSq() < 1e-4) vel.set(0, 0, 0);
      this.#flat(nose); travel.copy(nose).multiplyScalar(this.way); this.slip = damp(this.slip, 0, 6, dt); this.tuck = damp(this.tuck, 0, 5, dt); this.brake = damp(this.brake, 0, 6, dt);
      this.press = this.skid = this.rate = 0; this.load = max(0, this.load - dt * 5); this.wound = 0; this.back = damp(this.back, 0, 9, dt); this.lean.to(0, dt); this.squeeze = damp(this.squeeze, 1, 9, dt);
      pos.addScaledVector(vel, dt); pos.y = this.height(pos.x, pos.z); this.#stand(this.lean.x); return;
    }
    this.lies = false;
    // over a lip it goes on the way it was going. Legs that are drawn up give it all they have there, let go or not
    const rising = vel.dot(n);
    if (rising > .04 && !this.down && this.#clears()) { const wound = this.held ? max(this.wound, .3) : 0, pop = this.held ? 2.1 + 2.7 * wound : .5; vel.addScaledVector(n, pop); pos.addScaledVector(vel, dt); this.held = false; this.#leave(this.wound ? pop : 0, wound); return; }
    vel.addScaledVector(n, -rising);
    let speed = vel.length();
    if (speed > .25) travel.copy(vel).divideScalar(speed); else travel.copy(nose).multiplyScalar(this.way);
    this.#flat(travel);
    const right = _a.crossVectors(travel, n), N = G * n.y, across = G * right.y, along = -G * travel.y;   // the hill's own pull across the way and along it

    // a tumble: over the snow on one hip, then stood up again by the jets
    if (this.down > 0) {
      this.down = max(0, this.down - dt);
      const slow = min(speed, (speed > 3 ? 7.5 : 4) * dt); vel.addScaledVector(travel, -slow);
      // the pack stands one up again, and the board comes round under it, its nose to the front
      if (this.down < .8) this.pack = max(this.pack, .9 * smoothstep(this.down, 0, .2));
      // (come to rest it has no way of its own, and off again it is told from how it lies)
      if (speed <= .25) this.slip = 0; else if (this.rests) this.#heads(); else this.slip = damp(this.slip, this.down > .75 ? 1.2 * sign(this.slip || 1) : 0, this.down > .75 ? 4 : 4.6, dt);
    }
    this.rests = speed <= .25;
    // Tail first for a while, or with the engines lit: it is swung round, so that they blow behind
    this.tail = this.way < 0 && !this.down ? this.tail + dt : 0;
    if (this.way < 0 && !this.down && speed > .3 && (this.jet || (this.tail > 1.3 && !input.crouch))) { this.way = 1; this.slip += PI * ((this.slip || -this.steer || 1) > 0 ? 1 : -1); this.swing = 1; }
    this.swing = max(0, (this.swing || 0) - dt * 1.6);
    const free = this.down > 0 ? 0 : 1, brake = this.brake = damp(this.brake, free * (input.brake || 0), 9, dt);
    this.tuck = damp(this.tuck, free * (input.tuck || 0) * (1 - brake), 5, dt);
    if (brake < .05) this.brakeSide = abs(this.steer) > .15 ? sign(this.steer) : this.brakeSide;

    // the body falls into a turn, and the board turns under it
    const most = lerp(.30, kind.lean, smoothstep(speed, 2, 15)) * (1 - .22 * this.tuck), want = this.steer * most * free;
    const lean = this.lean.to(want, dt);
    const rate = clamp(N * kind.bite * tan(clamp(lean, -1.1, 1.1)) / max(speed, 3.4), -2.5, 2.5) * (1 - .35 * brake) * smoothstep(speed, .2, 2.4);
    vel.applyAxisAngle(n, -rate * dt);
    // an edge holds against the hill, but a flat board seeks the way down
    // (hardly moving it stands on that edge, and goes where it points)
    const idle = (1 - smoothstep(speed, .6, 3)) * free * (1 - smoothstep(brake, .15, .4));
    vel.addScaledVector(right, -across * (1 - GRIP.hold * smoothstep(speed, .5, 4)) * (1 - .92 * idle) * dt * (1 - .6 * brake));
    speed = vel.length(); if (speed > .25) travel.copy(vel).divideScalar(speed);

    // how far across its own way it lies: a little in any turn, all of it to stop
    const wantSlip = this.steer * (kind.drift[0] + kind.drift[1] * abs(this.steer) ** 2.2 * (1 - .45 * smoothstep(speed, 12, 26))) * free + this.brakeSide * brake * kind.across;
    if (!this.down) this.slip = damp(this.slip, wantSlip, brake > .1 ? 5.2 : kind.comes, dt);
    if (speed > .25 && !(this.down && this.rests)) {
      const to = _b.copy(travel).applyAxisAngle(n, -this.slip).multiplyScalar(this.way);
      if (idle > 0) nose.applyAxisAngle(n, atan2(_c.crossVectors(nose, to).dot(n), nose.dot(to)) * (1 - exp(-dt * lerp(1.5, 300, (1 - idle) ** 3)))); else nose.copy(to);
    }
    // stood still, or nearly, it is turned about by hand and foot; and leaning on it lets it come round to the way down
    if (idle > 0) {
      const down = _b.set(-n.x * n.y, 1 - n.y * n.y, -n.z * n.y).multiplyScalar(-this.way), seeks = down.length() > .03 ? atan2(_c.crossVectors(nose, down).dot(n), nose.dot(down)) : 0;
      nose.applyAxisAngle(n, (-this.steer * 1.9 + clamp(seeks, -1, 1) * 1.5 * this.tuck * (1 - abs(this.steer))) * idle * dt); this.#flat(nose);
      const on = vel.dot(nose); vel.lerp(_b.copy(nose).multiplyScalar(on), 1 - exp(-dt * 14 * idle));
      if (on * this.way < -.15) this.way = -this.way;
      speed = vel.length(); if (speed > .25) travel.copy(vel).divideScalar(speed);
    }
    this.#flat(nose);

    // (and the slower it slides across, the deeper the edge gets in)
    const side = abs(sin(this.slip)), glide = kind.glide * N + this.drags(N, speed) + lerp(kind.air, kind.tucked, this.tuck) * speed * speed + side * side * (GRIP.scrub + .32 * brake * (1 - smoothstep(speed, 4, 13))) * N * (1 - .75 * this.swing) + .018 * abs(rate) * speed;
    const stop = max(brake, this.wedge) > .5 && speed < 1.2 ? 1 : 0;
    vel.addScaledVector(travel, (stop ? 0 : along) * dt);
    speed = vel.length();
    vel.multiplyScalar(max(0, 1 - (glide + this.rough * (3.2 + .22 * speed)) * dt / max(speed, .05)));
    if (stop) vel.multiplyScalar(exp(-dt * 9));
    // on the flat a push is wanted: the engines in the tail, or a little of them to get away
    const nudge = this.down ? 0 : this.pushes(dt, input, speed, along);
    vel.addScaledVector(speed > .4 ? travel : _b.copy(nose).multiplyScalar(this.way), ((this.burn * 5.6 * this.power + this.pack * 2.4) * (this.down ? 0 : 1) + nudge) * dt);

    // crouched, and let go
    const held = !!input.crouch && !this.down;
    this.load = held ? min(1, this.load + dt / .42) : max(0, this.load - dt * 5);
    const pop = this.held && !held && !this.down ? 2.1 + 2.7 * this.wound : 0, wound = this.wound;
    this.wound = held ? this.load : 0; this.held = held;

    this.rate = rate; this.press = clamp(abs(rate) * speed / 13, 0, 1); this.skid = side * smoothstep(speed, .8, 5);
    // what is slowing it is leaned back against
    this.back = damp(this.back, stop ? 0 : clamp((glide - kind.glide * N) / G * smoothstep(speed, .5, 5) - this.burn * .35, -.5, .85), 9, dt);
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
    if (on) { pos.y = ground; if (away < 0) vel.addScaledVector(_n, -away); }
  }

  /** Something stands in the way, toward (x, z): it goes no farther, and fast it is thrown down. How fast that was. */
  strike(x, z, deep = 0, hard = 5) {
    const { pos, vel, mass } = this, into = vel.x * x + vel.z * z; pos.x -= x * deep; pos.z -= z * deep; if (mass) { mass.x -= x * deep; mass.z -= z * deep; }
    if (into <= 0) return 0;
    const over = this.grounded ? 1.22 : 1.35; vel.x -= x * into * over; vel.z -= z * into * over; if (this.grounded) vel.addScaledVector(this.normal, -vel.dot(this.normal));
    if (into > hard && this.grounded && !this.down) { this.events.push({ kind: 'fall', struck: true, impact: into, air: 0, turns: 0, over: 0, grab: 0, speed: this.speed }); this.down = 1.7; vel.multiplyScalar(.55); }
    this.speed = vel.length(); if (this.grounded) this.#heads(); return into;
  }

  /** The way it goes has changed at once: the board lies as it lay, and is told from that anew. */
  #heads() {
    const { vel, normal: n, nose, travel } = this; if (vel.lengthSq() < .0625) return;
    travel.copy(vel).normalize(); this.#flat(travel); let a = atan2(_a.crossVectors(travel, nose).dot(n), travel.dot(nose)); this.way = 1;
    if (abs(a) > PI / 2 && !this.down) { this.way = -1; a -= sign(a) * PI; } this.slip = -a;
  }

  /** The board over the snow at a lean, and the body over the board. */
  #stand(lean = 0) {
    const { normal: n, nose, turn, up, way, tip, give, prop } = this, want = _c.crossVectors(this.travel, n).multiplyScalar(tan(clamp(lean, -1.15, 1.15))).addScaledVector(this.travel, -this.back);
    // (upright on a hillside, and not square to it)
    if (prop) want.addScaledVector(_a.crossVectors(nose, n).normalize(), tan(prop) * way);
    if (this.fresh) tip.copy(want); else { tip.addScaledVector(n, -tip.dot(n)); want.sub(tip); const far = want.length(), most = (this.lies ? 2.4 : 9) * STEP; tip.addScaledVector(want, this.lies ? 1 - exp(-STEP * 7) : far > most ? most / far : 1); }
    up.copy(n).add(tip).normalize(); lean += prop;
    // the edge it stands on: the inner one of a turn, the hinder one of a slide
    const across = sin(this.slip), bite = across * smoothstep(abs(across), .12, .9) * lerp(.12, .46, this.brake) * smoothstep(this.speed, .3, 3);
    // (the body goes over first, and its knees take the board with them)
    this.edge += (clamp((lean * cos(this.slip) * 1.06 + bite) * way, -1.15, 1.15) - this.edge) * (1 - exp(-STEP * this.kind.turnsOver));
    const side = _c.crossVectors(nose, n).normalize(); if (this.kind.rolls) side.applyAxisAngle(nose, this.edge); const top = _n.crossVectors(side, nose).normalize();
    _r.setFromRotationMatrix(_m.makeBasis(side, top, _a.copy(nose).negate()));
    if (this.fresh) { this.fresh = false; give.identity(); } else if (this.comes) give.copy(turn).multiply(_q.copy(_r).invert()); this.comes = false;
    give.slerp(_q.identity(), 1 - exp(-STEP * (this.down ? 8 : 26))); turn.copy(give).multiply(_r);
  }

  #leave(pop, wound) {
    const { travel, turn } = this;
    this.give.identity(); this.lies = false; this.grounded = false; this.air = 0; this.spun = this.flipped = 0; this.grabbed = 0; this.help = this.catch = 0;
    this.goals = [null, null];
    this.spin = this.steer * (pop ? lerp(1.6, 3.8, wound) : .5); this.flip = 0; if (!pop) this.steer = 0;
    this.wound = 0; this.load = 0; this.press = this.skid = 0; this.squeeze = 0; this.back = 0; this.swing = 0;
    // it is told from here on as how it would lie with its nose ahead, how far it is tipped over from that, and turned
    const top = _b.set(0, 1, 0).applyQuaternion(turn), fore = _c.set(0, 0, -1).applyQuaternion(turn);
    this.round = -atan2(_a.crossVectors(travel, fore).dot(top), travel.dot(fore)); this.tipped = 0;
    this.base.copy(turn).multiply(_q.setFromAxisAngle(UP, this.round));
    // the weight goes on as it was, and the board turns about it
    this.mass = (this.mass || new V()).copy(this.pos).addScaledVector(this.up, this.stand);
    this.under = (this.under || new Q()).setFromUnitVectors(top, this.up);
    this.events.push({ kind: 'leave', pop, speed: this.vel.length() });
  }

  /** What the pack gives, burning all it can, to one who climbs at v: a climb goes on longer, a fall is slowed to a glide. */
  #bears(v) { const G = this.gravity; return clamp(G - (PACK.sinks + v) * 2.2 * Math.sqrt(G / 9.8), .45 * G, 1.3 * G); }

  /** The pack is given that much more to burn. */
  feed(much) { this.fuel = clamp(this.fuel + much * (1 - PACK.keeps), 0, 1); if (this.fuel > PACK.keeps + .05) this.spent = false; }

  /** 0..1: what is left to ask for. */
  get charge() { return max(0, (this.fuel - PACK.keeps) / (1 - PACK.keeps)); }

  /**
   * The pace of a turn in the air, so that it is whole when the snow comes: quick at first, and
   * let out toward the end. at, pace: how far it has gone, how fast. ask -1..1: what is asked for.
   * goal: where it was bound last time, which it keeps to once nothing more is asked, however long the air lasts.
   */
  #pace(axis, at, pace, ask, whole, top, left, dt, spare = 0, tip = 0) {
    const T = max(left, .07), s = sign(ask), goals = this.goals; let to = null;
    if (abs(ask) > .1) { const far = top * (T + spare) / EASE * min(1, abs(ask) * 1.25); to = s * Math.floor((at * s + far) / whole + 1e-3) * whole; if ((to - at) * s < .05) to = null; else goals[axis] = to; }
    if (to === null) {
      to = goals[axis] ?? Math.round((at + pace * min(T, .7) / EASE) / whole) * whole;
      // (asked for no longer: what is hardly begun is not gone on with)
      const s1 = sign(to - at); if (abs(ask) <= .1) while (abs(to - at) > whole * .75 && (to - at) * s1 > max(pace * s1, 0) * min(T, .7) / EASE + whole * .5) to -= s1 * whole;
      goals[axis] = to; to += tip * ask * smoothstep(left, .2, .5);
    }
    let want = (to - at) * EASE / min(T, abs(ask) > .1 ? T : .75);
    if (abs(ask) > .1) want = lerp(want, s * top * .8 * min(1, abs(ask) * 1.25), smoothstep(T, .55, 1.0));      // with time enough it simply goes round
    this.short = max(this.short, abs((to - at) * EASE / T) / top - 1);
    // (with the charge gone there is only the body to do it with)
    const able = this.fuel > .02 ? 1 : .55; return pace + (clamp(want, -1.3 * top * able, 1.3 * top * able) - pace) * (1 - exp(-dt * max(9, 3 / T) * able));
  }

  #fly(dt, input) {
    const { pos, vel, turn, mass, gravity: G } = this;
    this.air += dt;
    vel.y += (this.#bears(vel.y) * min(1, this.pack) - G) * dt;
    if (this.catch) { vel.addScaledVector(this.meets, this.catch * dt); this.pack = max(this.pack, .7 + .6 * this.catch / PACK.brakes); this.fuel = max(0, this.fuel - dt * .3 * this.catch / PACK.brakes); }
    vel.multiplyScalar(1 - .0016 * vel.length() * dt);
    if (this.burn > .01) { _a.set(vel.x, 0, vel.z).normalize(); vel.addScaledVector(_a, 3.4 * this.burn * dt); }
    mass.addScaledVector(vel, dt);

    const left = this.left = this.#until();
    const flip = clamp(input.flip || 0, -1, 1);
    // held as long as it is asked for, and long enough to be seen; let go in time to stand on it
    if (this.grab) { this.kept += dt; if (this.kept > .28) this.grabbed = this.grab; if (left < .34 || !input.grab && this.kept > .55) this.grab = 0; }
    else if (input.grab && left > .62 && this.air > .06) { this.grab = input.grab === true ? this.hold(flip) : input.grab; this.kept = 0; this.last = this.grab; }
    // (and the longer it is held the farther it is shown)
    const { toes, nose, aside } = this.holds[this.grab] || _flat, { tilt, tilts } = this, more = .72 + .50 * smoothstep(this.kept, .15, .95), calm = 1 - smoothstep(max(abs(this.spin), abs(this.flip)), .8, 3);
    for (let i = 0; i < 3; i++) { const w = this.grab ? 9 : 14; tilts[i] += (w * w * ([toes, nose, aside * calm][i] * more - tilt[i]) - 2 * w * tilts[i]) * dt; tilt[i] += tilts[i] * dt; }
    const small = this.grab ? 1.15 : 1;                         // drawn together it goes round faster
    this.short = 0;
    this.spin = this.#pace(0, this.round, this.spin, this.steer, PI, ROUND * small, left, dt);
    // (the pack can add a little time to a turn head over heels that would not quite come round)
    this.flip = this.#pace(1, this.tipped, this.flip, flip, 2 * PI, OVER * small, left, dt, .42 * min(1, this.fuel / .3), .30);
    this.round += this.spin * dt; this.tipped += this.flip * dt; this.spun += this.spin * dt; this.flipped = this.tipped;

    // under it all it is brought round to lie as the snow will
    _a.copy(mass).addScaledVector(vel, min(left, 1.2)); this.level(_a.x, _a.z, _n, .7, left > .3 ? this.ahead : this.height);
    const ahead = _c.set(vel.x, 0, vel.z); if (ahead.lengthSq() < .04) ahead.set(0, 0, -1).applyQuaternion(this.base).setY(0);
    ahead.addScaledVector(_n, -ahead.dot(_n)).normalize();
    _r.setFromRotationMatrix(_m.makeBasis(_a.crossVectors(ahead, _n).normalize(), _n, _b.copy(ahead).negate()));
    this.base.slerp(_r, 1 - exp(-dt * (1 + .9 / max(left, .12))));
    turn.copy(this.base).multiply(_q.setFromAxisAngle(ACROSS, this.tipped)).multiply(_q.setFromAxisAngle(UP, -this.round)).normalize();
    // a little short of time, or falling hard: it is helped
    const hard = left < .45 ? max(0, -(vel.dot(_n) - G * left * _n.y)) : 0, need = this.fuel > .02 ? max(this.short > .04 && left < 1.4 ? clamp(this.short * 3, .35, 1) : 0, clamp((hard - 6.5) / 5, 0, 1)) : 0;
    // and falling too hard, braked at the last
    const much = hard - (this.catch ? 6 : 8.5); this.catch = much > 0 && this.fuel > 0 ? min(PACK.brakes, much / max(left, .06)) : 0; (this.meets ||= new V()).copy(_n);
    this.help = need > this.help ? need : damp(this.help, need, 5, dt); if (this.help < .03) this.help = 0;

    this.under.slerp(_q.identity(), 1 - exp(-dt * 5));
    this.up.set(0, 1, 0).applyQuaternion(turn).applyQuaternion(this.under);
    pos.copy(mass).addScaledVector(this.up, -this.stand);
    this.nose.set(0, 0, -1).applyQuaternion(turn);
    // it is brought to the hand, and the body stays as it was
    turn.multiply(_q.setFromAxisAngle(UP, -this.tilt[2])).multiply(_q.setFromAxisAngle(LONG, this.tilt[0])).multiply(_q.setFromAxisAngle(ACROSS, this.tilt[1]));
    if (hypot(vel.x, vel.z) > .5) this.travel.copy(vel).normalize();

    const ground = this.height(pos.x, pos.z);
    if (pos.y <= ground && vel.dot(this.level(pos.x, pos.z, _n)) < 0) this.#land(ground);
    else if (mass.y < this.height(mass.x, mass.z) + .25) this.#land(ground, true);        // on its head
  }

  /** The hold that goes with what it does: one for each way round, and straight on each in its turn. */
  hold(flip) {
    const turning = this.spin + this.steer * 3;
    if (abs(turning) > 1.6) return turning > 0 ? 2 : 1;
    if (abs(flip) > .2 || abs(this.flip) > 1) return this.last === 1 ? 2 : 1;
    return this.left < .95 ? (this.last === 1 ? 2 : 1) : [3, 3, 4, 2, 1][this.last];
  }

  /** Seconds till the snow, as things are now. */
  #until() {
    const { mass, vel, gravity: G } = this, h = .06; let y = mass.y - this.stand, v = vel.y, fuel = this.jet ? this.fuel - PACK.keeps : 0, gap = y - this.ahead(mass.x, mass.z);
    for (let t = h; t < 3; t += h) {
      v += ((fuel > 0 ? this.#bears(v) : 0) - G) * h; fuel -= h / PACK.aloft; y += v * h;
      const now = y - this.ahead(mass.x + vel.x * t, mass.z + vel.z * t);
      if (now < 0) return max(.02, t + h * now / max(gap - now, 1e-4)); gap = now;
    }
    return 3;
  }

  #land(ground, head = false) {
    const { pos, vel, normal: n, nose, travel } = this, top = _b.set(0, 1, 0).applyQuaternion(this.turn);
    this.level(pos.x, pos.z, n); pos.y = ground;
    const impact = max(0, -vel.dot(n)); vel.addScaledVector(n, impact);
    const speed = vel.length(), off = Math.acos(clamp(top.dot(n), -1, 1));
    this.#flat(travel.copy(vel).addScaledVector(this.nose, .001)); this.#flat(nose);
    const round = atan2(_a.crossVectors(travel, nose).dot(n), travel.dot(nose)); let a = round; this.way = abs(a) > PI / 2 ? -1 : 1; if (this.way < 0) a -= sign(a) * PI;
    this.slip = clamp(-a, -1.45, 1.45);
    // how far from well it is come down; the pack can save what is not too far
    const wrong = head ? 9 : max(off, speed > 8 ? abs(a) / 1.02 : 0, impact / 15), saved = wrong > 1 && wrong < 1.75 && this.fuel >= PACK.keeps * .5, bad = wrong > 1 && !saved;
    const turns = Math.round(this.spun / PI) * 180, over = Math.round(this.flipped / (2 * PI));
    this.events.push({ kind: bad ? 'fall' : 'land', saved, impact, air: this.air, turns, over, grab: this.grabbed, speed, switch: this.way < 0 });
    vel.multiplyScalar(1 - .30 * sin(a) ** 2);
    this.grounded = true; this.hit = impact; this.squeeze = min(4, 1 + impact * .35); this.spin = this.flip = 0; this.left = 9; this.air = 0; this.help = 0; this.tail = 0; this.grab = 0; this.tilt.fill(0); this.tilts.fill(0);
    this.wobble = saved ? 1 : bad ? 0 : clamp((wrong - .6) * 1.5, 0, .6);
    this.catch = 0; if (saved) { this.fuel = max(0, this.fuel - PACK.keeps); this.pack = 1.3; }
    // it comes down with the lean it had
    this.lean.set(clamp(atan2(_a.crossVectors(travel, n).dot(this.up), this.up.dot(n)), -.7, .7)); this.back = clamp(-this.up.dot(travel) / max(this.up.dot(n), .3), -.8, .8);
    this.tip.copy(this.up).divideScalar(max(this.up.dot(n), .3)).sub(n).addScaledVector(n, -this.tip.dot(n)).clampLength(0, 1.2); this.comes = true;
    // (whichever end was ahead, it is stood up again with the nose there)
    if (bad) { this.down = 1.7; this.way = 1; this.slip = -round; }
    this.#stand(this.lean.x);
  }
}
