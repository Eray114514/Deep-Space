// IBEX, an all-terrain bicycle with jets: what it does under whoever rides it. Metres and
// seconds, y up. Each wheel finds the ground by itself and has its own spring; the rider is a
// second weight that stands on the frame by legs and arms. It is stepped at a fixed pace, so
// that the same hands ride the same way whatever the picture runs at.
// Knows nothing of pictures: tools/ibex-lab.html has it by itself, tools/ibextest.js without any.
// (by its place, so that a thread can load this too)
import * as THREE from '../../../vendor/three.core.js';
import { WHEEL, TUBE, TRAVEL, REAR, FRONT, MASS, SHARE, GRIP, SADDLE, CRANK, rearHub, frontHub } from './shape.js';
import { ACTS, HANDS_ON, FALL, FOLLOWS, RIGHTS, SLIDES, choose, follows, kicked } from './tricks.js';

const { clamp, lerp } = THREE.MathUtils;
const { abs, acos, asin, atan, atan2, cos, exp, hypot, max, min, round, sign, sin, sqrt, tan, PI } = Math;
const V = THREE.Vector3, Q = THREE.Quaternion, X = new V(1, 0, 0), Y = new V(0, 1, 0), Z = new V(0, 0, 1);
export const STEP = 1 / 120;
const SUB = 4, LIGHT = 1 - SHARE;                 // springs are gone over more often than the ground is asked
const smoothstep = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };      // (either way round, which three's is not)
const damp = (a, b, rate, dt) => b + (a - b) * exp(-rate * dt);

// The springs, for one unit of the whole weight: how far they sink under it standing, how they damp in and out
const SAG = .056, IN = 5.6, OUT = 9.4;
const LEGS = { k: 66, c: 10.5, deep: .32, high: -.12 };             // the rider's: how stiff; how far they fold and stretch from the way they stand
const PITCH = .175;                                                // the share of the weight that lies far out, before and behind (m2)
const DRIVE = { pull: 8, power: 30, fades: [10, 17] };
const DRAG = { roll: .034, air: .0034, tucked: .0025 };
const HOLD = { most: 38, meets: 5.2 };                              // how hard the jets brake a fall, and what they leave of it for legs and springs
// Where little pulls it is light, and rides as something light does: the tyres hold by the weight that is on them and by nothing
// else, so it turns wide, slides early and flies far. Only `least` is always there. What more there is the jets give, and are seen to.
const LIGHT_ = { least: 2.1, press: 2.6, helps: .55, brakes: 2.4, rolls: 1.9 };     // (rolls: while it goes over or comes up, or it would leave the ground by that alone)
// Into a bend: how hard a tyre on dirt is leaned on, at a walk and at speed (of what presses it down); and how fast the bicycle goes
// over, and comes up again, under somebody who weighs four times as much: nobody throws it down like a switch
const BEND = { holds: [1.02, 1.22], goes: [7.6, 9.8], over: 1.04, eye: .52 };
const LIFT = { best: 2.3, fills: 2.4 };                             // seconds a charge bears one up; and till it is full again

/** A weight on a spring: it comes to rest where it is sent, and never starts or stops at once. */
export class Spring {
  constructor(rate, damping = 1) { this.rate = rate * 2 * PI; this.damping = damping; this.x = 0; this.v = 0; }
  to(target, dt, rate = this.rate) { for (let left = dt; left > 1e-6; left -= .006) { const h = min(left, .006); this.v += (rate * rate * (target - this.x) - 2 * this.damping * rate * this.v) * h; this.x += this.v * h; } return this.x; }
  set(x) { this.x = x; this.v = 0; return this; }
}

const FLIPS = .62;                                // metres there have to be under the wheels at the top of a flight to go over end for end
const wrap = (a) => a - 2 * PI * round(a / (2 * PI));       // what is left of a turn over the whole ones
const _a = new V(), _b = new V(), _c = new V(), _d = new V(), _e = new V(), _p = new V(), _n = new V(), _t = new V(), _w = new V(), _q = new Q(), _r = new Q(), _m = new THREE.Matrix4();
const ANGLES = [-1.25, -.8, -.4, 0, .4, .8, 1.25];
// what of it and of the rider touches the ground when it lies there
const LIES = [[0, .0, .44], [0, .0, -.81], [-.405, 1.09, -.44], [.405, 1.09, -.44], [-.35, .98, .40], [.35, .98, .40], [0, 1.72, -.12]].map((p) => new V(...p));
const wheel = (axle, stiff) => ({ axle, stiff, s: 0, v: 0, on: false, load: 0, hub: new V(), n: new V(0, 1, 0), gap: 1, clear: 9, reach: new V(), point: new V(), turn: 0, rate: 0, n1: 0, dn: 1, way: new V(), ve: new V(), arm: new V(), g0: 1 });
// what is seen of it, between one step and the next
const SEEN = ['legs', 'shift', 'side', 'bars', 'crank', 'whip', 'spun', 'front', 'rear', 'rollFront', 'rollRear'];
const turnBetween = (a, b, dt, out) => { _q.copy(b).multiply(_r.copy(a).invert()); if (_q.w < 0) _q.set(-_q.x, -_q.y, -_q.z, -_q.w); const s = hypot(_q.x, _q.y, _q.z), k = s > 1e-9 ? 2 * atan2(s, _q.w) / s / dt : 2 / dt; return out.set(_q.x * k, _q.y * k, _q.z * k); };
const turnBy = (q, w, dt) => { const a = w.length() * dt; if (a > 1e-10) q.premultiply(_q.setFromAxisAngle(_w.copy(w).normalize(), a)).normalize(); return q; };

export class IbexRide {
  /** height(x, z): the ground; ahead(x, z): the same some way off, where it need not be told so finely; rough(x, z): 0 smooth .. 1 loose stones. */
  constructor({ height, ahead = height, rough = null, gravity = 9.8 }) {
    this.height = height; this.ahead = ahead; this.roughAt = rough; this.gravity = gravity;
    this.mass = new V(); this.vel = new V(); this.turning = new V();        // of the whole weight; and how the frame turns, rad/s in the world
    this.q = new Q(); this.origin = new V(); this.base = new Q(); this.baseTurn = new V();
    this.wheels = [wheel(FRONT, .80), wheel(REAR, 1.22)]; [this.front, this.rear] = this.wheels;
    this.normal = new V(0, 1, 0); this.travel = new V(0, 0, -1); this.meets = new V(0, 1, 0); this.upright = new V(0, 1, 0);
    this.at = new V(); this.turn = new Q();                                 // where it is seen, and how it lies
    this.thrust = new V(); this.trim = new V();                             // what the jets give: in the frame's axes, m/s2; and how they turn it
    this.lift = new V(); this.see = {}; this.was = {}; this.now = {}; for (const k of [this.see, this.was, this.now]) { k.at = new V(); k.mass = new V(); k.turn = new Q(); k.vel = new V(); }
    this.shifts = new Spring(1.9, .85); this.sides = new Spring(2.0, .95); this.wrists = new Spring(2.3, 1); this.events = [];
    // What it stands on, told by whoever knows: how much of a dry trail's hold the tyres have (ice leaves them a sixth), and how deep they go in, 0 .. 1
    this.hold = 1; this.sunk = 0;
    this.power = 1; this.fills = LIFT.fills;                                // how hard the jets push, and in how many seconds a charge fills: a race has its own
    this.reset(0, 0, 0);
  }

  reset(x, z, yaw = 0) {
    const { q, mass } = this;
    this.level(x, z, .5, this.normal); const n = this.normal, fore = _a.set(-sin(yaw), 0, -cos(yaw)); fore.addScaledVector(n, -fore.dot(n)).normalize();
    // stood upright on a hillside, not square to it
    const up = _b.copy(Y).addScaledVector(fore, -fore.y).normalize();
    q.setFromRotationMatrix(_m.makeBasis(_c.crossVectors(fore, up).normalize(), up, _d.copy(fore).negate()));
    this.vel.set(0, 0, 0); this.turning.set(0, 0, 0); this.baseTurn.set(0, 0, 0); this.travel.copy(fore); this.thrust.set(0, 0, 0); this.trim.set(0, 0, 0); this.lift.set(0, 0, 0); this.meets.copy(n); this.upright.copy(up);
    this.hung = 0; this.thrown = 0; (this.fallWay ||= new V(0, 0, -1)).set(0, 0, -1); this.legs = 0; this.legRate = 0; this.shifts.set(0); this.sides.set(0); this.load = 0; this.wound = 0; this.held = false; this.push = 0; this.pop = 0;
    this.wrists.set(0); this.steer = this.leans = 0; this.go = 0; this.brake = 0; this.jet = 0; this.bars = this.arms = this.armsRate = 0; this.lean = 0; this.leanRate = 0; this.slide = 0; this.oneUp = 0; this.speed = 0; this.slip = 0; this.pull = this.gravity;
    this.crank = 0; this.crankRate = 0; this.pedals = 0; this.charge = 1; this.spent = false; this.bear = 1; this.off = 0; this.air = 0; this.left = 9; this.asks = 0; this.grounded = true; this.still = 0;
    this.act = null; this.next = null; this.count = 0; this.lastAct = null; this.done = []; this.tipped = this.flip = this.flipJerk = this.round = this.spin = this.spinJerk = 0; this.goals = [null, null]; this.ends = [0, 0]; this.over = this.around = 0;
    this.whip = this.spun = 0; this.down = 0; this.fell = 0; this.fallSide = 1; this.hit = 0; this.wobble = 0; this.catch = 0; this.help = 0; this.rough = 0; this.skid = 0; this.deep = 0; this.events.length = 0; this.owed = 0; this.trickHeld = false;
    for (const w of this.wheels) { w.s = SAG; w.v = 0; w.turn = w.rate = 0; w.on = true; w.load = this.gravity / 2; }
    // set down so that both springs bear it
    const y = this.height(x, z); this.origin.set(x, y, z).addScaledVector(up, -SAG * .92); mass.copy(this.#com(_a)).applyQuaternion(q).add(this.origin);
    this.#keep(this.now); this.#keep(this.was); this.#show(1);
  }

  /** Told in another frame from now on: what `place` and `way` do to a place and a direction, and `turn` to a turning. */
  carry(place, way, turn) {
    for (const p of [this.mass, this.origin, this.at, this.was.at, this.now.at, this.see.at, this.was.mass, this.now.mass, this.see.mass]) place(p);
    for (const w of this.wheels) { place(w.hub); place(w.point); way(w.n); }
    for (const v of [this.vel, this.turning, this.baseTurn, this.normal, this.travel, this.fallWay, this.meets, this.upright, this.lift, this.was.vel, this.now.vel, this.see.vel]) way(v);
    for (const q of [this.q, this.base, this.turn, this.was.turn, this.now.turn, this.see.turn]) q.premultiply(turn);
  }

  /** Held by something else for now, as it hangs in its straps: where, how turned, and how that goes. */
  hang(dt, at, turn, vel) {
    this.owed = 0; this.q.copy(turn); this.origin.copy(at); this.vel.copy(vel); this.speed = vel.length(); this.turning.set(0, 0, 0); this.baseTurn.set(0, 0, 0); this.normal.set(0, 1, 0);
    this.wrists.set(0); for (const k of ['legs', 'steer', 'leans', 'go', 'brake', 'jet', 'bars', 'arms', 'armsRate', 'lean', 'slide', 'oneUp', 'skid', 'pedals']) this[k] = damp(this[k], 0, 6, dt); for (const w of this.wheels) { w.s = damp(w.s, 0, 7, dt); w.on = false; w.load = 0; w.rate = damp(w.rate, 0, 2, dt); w.turn += w.rate * dt; }
    this.sides.to(0, dt); this.shifts.to(0, dt); this.thrust.set(0, 0, 0); this.trim.set(0, 0, 0); this.lift.set(0, 0, 0); this.grounded = true; this.down = 0; this.left = 9; this.hit = 0; this.act = this.next = null; this.off = 0; this.hung = 1; this.#pedal(dt, NONE);
    this.mass.copy(this.#com(_a)).applyQuaternion(turn).add(at); if (this.speed > .4) this.travel.copy(vel).divideScalar(this.speed); this.#keep(this.now); this.#keep(this.was); this.#show(1);
  }

  /** The lie of the ground about a place, over `e` metres each way; on the brink of a cliff, that of the side it is on. */
  level(x, z, e, out, h = this.height) {
    const h0 = h(x, z), one = (p, q) => abs(abs(p) - abs(q)) > .9 + 1.6 * min(abs(p), abs(q)) ? 2 * (abs(p) < abs(q) ? p : q) : p + q;
    return out.set(one(h(x - e, z) - h0, h0 - h(x + e, z)), 2 * e, one(h(x, z - e) - h0, h0 - h(x, z + e))).normalize();
  }

  /** The whole weight, seen from the frame. */
  #com(out) { return out.set(this.sides.x, MASS[1] - SHARE * this.legs, MASS[2] + SHARE * this.shifts.x); }

  /**
   * input: { steer -1..1 (right), go 0..1, brake 0..1, crouch, jet, trick; and in the air: spin -1..1 (right), flip -1..1 (back),
   * way: { side, pitch } that goes with a trick, or { kind }: which it is to be }
   */
  update(dt, input) {
    this.owed += min(dt, .1);
    while (this.owed > 1e-7) { this.owed -= STEP; [this.was, this.now] = [this.now, this.was]; this.#step(STEP, input); this.#place(); this.#keep(this.now); }
    this.#show(1 + this.owed / STEP);
  }

  #keep(to) {
    to.at.copy(this.origin); to.mass.copy(this.mass); to.turn.copy(this.q); to.vel.copy(this.vel);
    to.legs = this.legs; to.shift = this.shifts.x; to.side = this.sides.x; to.bars = this.arms; to.crank = this.crank; to.whip = this.whip; to.spun = this.spun; to.front = this.front.s; to.rear = this.rear.s; to.rollFront = this.front.turn; to.rollRear = this.rear.turn;
  }
  #show(t) {
    const { was, now, see } = this; see.at.lerpVectors(was.at, now.at, t); see.mass.lerpVectors(was.mass, now.mass, t); see.turn.slerpQuaternions(was.turn, now.turn, t); see.vel.lerpVectors(was.vel, now.vel, t);
    for (const k of SEEN) see[k] = was[k] + (now[k] - was[k]) * t;
    this.at.copy(see.at); this.turn.copy(see.turn);
  }

  /** Where its wheels stand, and the way its nose points. */
  get pos() { return this.origin; }
  get nose() { return (this.points ||= new V()).set(0, 0, -1).applyQuaternion(this.q); }
  /** So much more to burn, as a share of a whole charge. */
  feed(much) { this.charge = clamp(this.charge + much, 0, 1); if (this.charge > .05) this.spent = false; }

  /** How little it weighs here: 0 as on any world one can breathe on, 1 as on a moon. */
  get light() { return smoothstep(this.gravity, 7.4, 2.4); }

  // One step ------------------------------------------------------------------------------------
  #step(dt, input) {
    const { vel } = this, free = this.down > 0 ? 0 : 1;
    this.steer = clamp(this.wrists.to(free * clamp(input.steer || 0, -1, 1), dt), -1, 1); this.go = damp(this.go, free * clamp(input.go || 0, 0, 1), 16, dt);
    this.brake = damp(this.brake, free * clamp(input.brake || 0, 0, 1), 14, dt); this.asks = input.jet && free ? 1 : 0;
    this.hit *= exp(-dt * 5); this.wobble = max(0, this.wobble - dt / .9); this.speed = vel.length();
    if (this.down > 0) this.#tumble(dt); else if (this.grounded) this.#ride(dt, input); else this.#fly(dt, input);
    this.#face();
    this.#pedal(dt, input); this.speed = vel.length();
    if (this.speed > .4) this.travel.copy(vel).divideScalar(this.speed); else this.travel.lerp(_a.set(0, 0, -1).applyQuaternion(this.q), 1 - exp(-6 * dt)).normalize();
    if (!Number.isFinite(this.mass.x + this.mass.y + this.mass.z + this.q.x)) this.reset(0, 0, 0);
  }

  #axes() { const { q } = this; this.R = (this.R || new V()).set(1, 0, 0).applyQuaternion(q); this.U = (this.U || new V()).set(0, 1, 0).applyQuaternion(q); this.F = (this.F || new V()).set(0, 0, -1).applyQuaternion(q); }
  #place() { this.origin.copy(this.mass).sub(this.#com(_a).applyQuaternion(this.q)); }

  /** Where a wheel is nearest the ground, and how near: it is a ring as thick as the tyre, and may meet it before it or behind. */
  #touch(w) {
    const { q, origin, U, F, height } = this, r = WHEEL - TUBE;
    (w === this.front ? frontHub(w.s, w.hub, this.bars) : rearHub(w.s, w.hub)).applyQuaternion(q).add(origin);
    const under = w.hub.y - height(w.hub.x, w.hub.z); w.clear = under - WHEEL; w.gap = w.clear;
    if (w.clear > 9 || w.clear > .9 && this.#off(w.hub, _n) > WHEEL + .35) { w.n.set(0, 1, 0); return; }     // (beside a wall it is near, however deep it falls away below)
    let best = 9, at = 0;
    for (const a of ANGLES) { _p.copy(w.hub).addScaledVector(U, -cos(a) * r).addScaledVector(F, sin(a) * r); const g = _p.y - height(_p.x, _p.z); if (g < best) { best = g; at = a; } }
    // from the best of those it goes to where the ring lies along the ground
    _d.copy(U).multiplyScalar(-cos(at)).addScaledVector(F, sin(at)); let least = 9;
    for (let k = 0; k < 3; k++) {
      _p.copy(w.hub).addScaledVector(_d, r); { const e = .045; _n.set(height(_p.x - e, _p.z) - height(_p.x + e, _p.z), 2 * e, height(_p.x, _p.z - e) - height(_p.x, _p.z + e)).normalize(); }
      const g = (_p.y - height(_p.x, _p.z)) * _n.y - TUBE; if (g < least) { least = g; w.n.copy(_n); w.point.copy(_p).addScaledVector(_n, -TUBE - max(g, 0)); }
      _d.copy(_n).addScaledVector(this.R, -_n.dot(this.R)).negate(); if (_d.lengthSq() < .02) break; _d.normalize();
    }
    w.gap = least;
  }

  /** Both springs, the legs over them, and what is thrown forward or back by it all. */
  #springs(dt, muscle) {
    const { vel, mass, turning, q, U, wheels } = this, G = this.gravity, h = dt / SUB, c = this.#com(_c).clone(), soft = max(this.pull, 5) / 2 / SAG;
    for (const w of wheels) {
      this.#touch(w);
      // which way the axle goes as it is pushed in, and where it hangs with nothing under it
      const f = w === this.front, e = .004; (f ? frontHub(w.s + e, _a, this.bars) : rearHub(w.s + e, _a)).sub(f ? frontHub(w.s, _b, this.bars) : rearHub(w.s, _b)).multiplyScalar(1 / e);
      w.way.copy(_a).applyQuaternion(q); w.dn = max(.32, w.way.dot(w.n)); w.g0 = w.gap - w.s * w.way.dot(w.n);
      w.arm.copy(_b).sub(c).applyQuaternion(q); w.reach.copy(w.point).sub(mass); w.n1 = 0;
    }
    let lifted = 0;
    for (let k = 0; k < SUB; k++) {
      vel.y -= G * h; vel.addScaledVector(this.lift, h); let up = 0;
      for (const w of wheels) {
        w.ve.crossVectors(turning, w.arm).add(vel).addScaledVector(U, SHARE * this.legRate); const sink = w.ve.dot(w.n);
        w.g0 += sink * h; const s = max(0, -w.g0 / w.dn), v = s > 0 ? clamp(-sink / w.dn, -9, 9) : 0;
        // (it takes the ground up softly, and stops hard only at the very end of its way)
        const force = s > 0 ? max(0, soft * w.stiff * s + 26000 * max(0, s - TRAVEL * .76) ** 2 + v * (v > 0 ? IN : OUT) * smoothstep(s, 0, .035)) : 0, N = min(force / w.dn, 220);
        w.s = min(s, TRAVEL); w.v = v; w.n1 += N / SUB; if (!N) continue;
        vel.addScaledVector(w.n, N * h); up += N * w.n.dot(U); turning.addScaledVector(this.R, _a.crossVectors(w.reach, w.n).dot(this.R) * N / PITCH * h);
      }
      const F = lerp(muscle.air, 0, this.bear) + this.bear * max(-3, SHARE * this.pull * muscle.bears + LEGS.k * (this.legs - muscle.legs) + LEGS.c * this.legRate * (1 + .55 * this.light) * (1 + 2.6 * smoothstep(this.legs, LEGS.deep - .16, LEGS.deep)) + 7200 * max(0, this.legs - LEGS.deep + .10) ** 2);
      this.legRate += clamp(up / LIGHT - F / (LIGHT * SHARE), -115, 300) * h; this.legs += this.legRate * h; lifted += up / SUB;
      if (this.legs > LEGS.deep && this.legRate > 0) { this.legs = LEGS.deep; this.legRate *= .5; } else if (this.legs < LEGS.high && this.legRate < 0) { this.legs = LEGS.high; this.legRate *= .5; }
      mass.addScaledVector(vel, h);
    }
    // whatever is left of a blow after all that: the ground gives nothing
    for (const w of wheels) {
      const deep = -w.g0 / w.dn - TRAVEL; if (deep > 0) { mass.addScaledVector(w.n, min(deep * w.dn, .2)); const into = vel.dot(w.n); if (into < 0) vel.addScaledVector(w.n, -into * .8); }
      w.on = w.n1 > .05; w.load = damp(w.load, w.n1, 30, dt);
    }
    this.deep = max(this.front.s, this.rear.s) / TRAVEL; return lifted;
  }

  /** What the jets are to give, in the world: it comes on and goes off within a tenth of a second, and is seen (thrust). */
  #blow(want, dt, quick = 15) {
    _t.copy(want).applyQuaternion(_q.copy(this.q).invert()); this.thrust.lerp(_t, 1 - exp(-quick * dt)); this.lift.copy(this.thrust).applyQuaternion(this.q);
  }

  // On the ground -------------------------------------------------------------------------------
  #ride(dt, input) {
    const { vel, mass, normal: n, turning, q } = this, G = this.gravity, light = this.light, [front, rear] = this.wheels; this.#axes(); this.#place();
    const { R, U, F } = this;
    // The ground under both wheels together; and what a line drawn from the one to the other says of it
    const had = (this.had ||= new V()).copy(n); if (front.on || rear.on) { _n.set(0, 0, 0); if (front.on) _n.addScaledVector(front.n, .35 + front.load); if (rear.on) _n.addScaledVector(rear.n, .35 + rear.load); n.lerp(_n.normalize(), 1 - exp(-26 * dt)).normalize(); }
    else n.lerp(this.level(this.origin.x, this.origin.z, .4, _n), 1 - exp(-14 * dt)).normalize();
    const bent = _a.crossVectors(had, n).dot(R) / dt; this.bent = damp(this.bent || 0, clamp(bent, -6, 6), 18, dt);     // (how fast the ground itself tips under it)
    const fore = _e.copy(F).addScaledVector(n, -F.dot(n)); if (fore.lengthSq() < .01) fore.copy(U).addScaledVector(n, -U.dot(n)); fore.normalize(); const aside = _d.crossVectors(fore, n).normalize().clone(), ahead = fore.clone();
    const v = vel.dot(ahead), speed = this.speed, steep = asin(clamp(ahead.y, -1, 1)), jet = this.jet = damp(this.jet, this.asks, 12, dt);
    this.rough = damp(this.rough, this.roughAt ? this.roughAt(mass.x, mass.z) : 0, 8, dt);

    // Up a wall of rock or down it the jets press it on, and where the ground falls away from a steep face they keep it there. Over a
    // crest it is let fly. On a small world they bear down on it as long as they are asked to push
    const sticks = smoothstep(n.y, .62, .48), least = lerp(LIGHT_.least, 6.4, sticks); let press = max(0, least - G * n.y) + LIGHT_.press * light * jet * (1 - sticks) + LIGHT_.rolls * light * min(1, abs(turning.dot(ahead)) / 1.6);
    // (what bends away ahead into a steep face is ridden round; what breaks off is an edge)
    const o = this.origin, look = (s) => this.ahead(o.x + ahead.x * s, o.z + ahead.z * s), far = 1 + max(v, 0) * .36 * n.y, bends = steep > .5 ? 0 : smoothstep(look(far) - look(far + .5), .16, .46) * smoothstep(look(far + 5) - look(far + 5.5), .5, .9), clings = max(sticks, bends);
    if (clings > .01 && !input.crouch) { const t = .10; _p.copy(o).addScaledVector(vel, t); _p.y -= G * t * t / 2; const gap = this.#off(_p, _n); if (gap > 0 && gap < 1.2) press += clings * min(46, 2.4 * gap / (t * t)); } this.clings = input.crouch ? 0 : clings;
    this.pull = damp(this.pull, max(.3 * G, G * n.y + press), 14, dt);
    const N = front.load + rear.load, grip = clamp(rear.load / max(.5 * this.pull, 1), 0, 1);

    // what goes forward: legs and motor as far as the back tyre holds, then the jets
    const fades = 1 - .9 * smoothstep(v, ...DRIVE.fades), pull = this.go * (1 - this.brake) * min(DRIVE.pull * clamp(G / 9.8, .85, 1.7), DRIVE.power * clamp(G / 9.8, 1, 1.6) / max(v, 1)) * fades, bite = min(pull, (1.02 * rear.load + .25 * press) * this.hold), helps = LIGHT_.helps * light * (pull - bite) * (1 - jet);
    const climbs = max(0, G * ahead.y), wall = smoothstep(climbs / G, .35, .75), blows = this.power * jet * (lerp(6.6 * (1 - .45 * smoothstep(v, 24, 44)), 4.2 * (1 - smoothstep(v, 6, 11)), wall) + min(climbs * 1.03, 1.1 * G) * (1 - wall * smoothstep(v, 9.5, 16)));
    // and what holds it back. Down a wall no tyre would: the jets blow ahead
    const falls = max(0, -G * ahead.y), retro = this.brake * (max(0, falls * 1.0 - 3.2) + LIGHT_.brakes * max(light, .7 * (1 - this.hold)) * smoothstep(v, .8, 4) * (1 - this.go) * (1 - min(1, abs(this.oneUp) * 5)));
    const want = _a.copy(ahead).multiplyScalar(blows + helps - retro).addScaledVector(n, -press).clone();
    // slow over an edge, it is helped clear of it
    const drop = this.origin.y - this.ahead(this.origin.x + ahead.x * 1.6, this.origin.z + ahead.z * 1.6); if (drop > 2.2 && v < 6 && this.go > .3) want.addScaledVector(ahead, 5 * (1 - v / 6));
    this.#blow(want, dt); this.trim.multiplyScalar(exp(-10 * dt));

    // Drag, and the brakes
    const roll = DRAG.roll * N * (1 + 2.2 * this.rough + 13 * this.sunk), air = lerp(DRAG.air, DRAG.tucked, this.go * smoothstep(v, 14, 24)) * speed * speed, stops = this.brake * min(9.6, (.98 * N + .4) * this.hold);
    vel.addScaledVector(ahead, bite * dt); const slow = min(abs(v), (roll + air + stops) * dt) * sign(v); vel.addScaledVector(ahead, -slow);
    if (this.brake > .5 && v < .8 && this.go < .3) {     // stood; and asked for long enough it is walked back
      this.still += dt; const back = this.still > .55 && (input.brake || 0) > .6 ? -1.25 : 0, now = vel.dot(ahead); vel.addScaledVector(ahead, (back - now) * (1 - exp(-12 * dt)) + (n.y > .5 ? G * ahead.y * dt : 0));
    } else { this.still = 0; if (speed < .5 && this.go < .1 && !this.asks && abs(ahead.y) < .16) { vel.addScaledVector(ahead, -v * (1 - exp(-9 * dt)) + G * ahead.y * dt); } }

    // Round a bend: it falls into it, and the bars and the lean bring it round together
    const load = max(this.pull, .6 * N), pace = max(abs(v), .1), bank = clamp(asin(clamp(aside.y, -1, 1)) * -sign(this.steer || 1), 0, .9);
    const most = lerp(.42, 1, this.hold) * load * tan(min(atan(lerp(...BEND.holds, smoothstep(pace, 5, 14)) + .10 * light) + bank, 1.20)), sharp = min(pace / 1.9, most / pace, 2.7) * smoothstep(pace, .15, 1.6), turns = this.steer * sharp * (v < -.2 ? -1 : 1) * (1 - .25 * this.brake);
    const side = this.brake > .55 && abs(this.steer) > .3 && speed > 4.5 ? this.steer * 1.15 * smoothstep(this.brake, .55, .9) : 0; this.slide = damp(this.slide, side, side ? 5.5 : 4.5, dt);
    _p.copy(vel).addScaledVector(n, -vel.dot(n)); const drift = _p.length() > 1 ? atan2(_p.dot(aside), _p.dot(ahead)) : 0;     // the way it goes from the way it points, to the right
    this.slip = damp(this.slip, drift, 20, dt);
    // upright is the way the weight wants to hang, which on a wall of rock is square to it
    const up = this.upright.copy(Y).multiplyScalar(G).addScaledVector(n, 1.5 + press); up.addScaledVector(ahead, -up.dot(ahead)); if (up.lengthSq() < 1) up.copy(n); up.normalize(); const across = _b.crossVectors(ahead, up).normalize();
    const lies = atan2(U.dot(across), U.dot(up)), wantLean = clamp(atan(v * turns / load), -.94, .94); this.lean = lies / BEND.over;
    const rate = turning.dot(n), slides = min(1, abs(this.slide) * 1.6), comes = (1 - .85 * slides) * (1 + .38 * light * smoothstep(pace, 4, 9)) * lerp(turns, load * tan(clamp(this.lean, -1.05, 1.05)) / max(pace, 3), BEND.eye * smoothstep(pace, 3, 8)) + slides * clamp(7 * (drift + this.slide), -5, 5) + lerp(1.8, .8, light) * clamp(drift, -.5, .5) * (1 - min(1, abs(this.slide) * 4)) * smoothstep(speed, 2, 6);
    // (to the right is against the axis that stands on the ground)
    const quick = 17 * (front.on || rear.on ? 1 : .15); turning.addScaledVector(n, (-comes - rate) * (1 - exp(-quick * dt)));
    // the bars show it: turned in at a walk, almost straight at speed, and against a slide
    const angle = clamp(atan(1.255 * comes / max(pace, 1.6)) * (v < 0 ? -1 : 1) - .55 * this.slide - .15 * clamp(wantLean * BEND.over - lies, -.5, .5) * smoothstep(pace, 4, 9), -.95, .95); this.#steers(lerp(angle, this.steer * .75, 1 - smoothstep(pace, .3, 2)), 14, lerp(8.5, 17, smoothstep(pace, 1, 9)), dt);
    const roller = turning.dot(ahead), body = lerp(...BEND.goes, smoothstep(speed, 4, 13)) * (1 - .20 * light), stands = this.stands = damp(this.stands || 0, speed < .7 && this.go < .15 && !this.asks ? 1 : 0, 6, dt), tilt = this.leans = wantLean * BEND.over - this.slide * .12 - .13 * stands;     // (stood, it leans on the left foot)
    turning.addScaledVector(ahead, ((body * body * (tilt - lies) - 2 * body * roller) * dt));
    // It goes over about where its tyres stand: what it weighs comes down with it and up again, carried by legs and jets. (Left to
    // fall by itself, the weight would stay up there, the wheels would come off the ground, and from one bend into the next it would
    // hop.) To the side it is the wheels that go out from under it, as fast as it rides; at a walk they stay where they are
    { const c = this.#com(_p).applyQuaternion(q), go = _t.crossVectors(ahead, c).multiplyScalar(turning.dot(ahead) * dt), rise = go.dot(n); mass.addScaledVector(n, rise).addScaledVector(go.addScaledVector(n, -rise), 1 - .8 * smoothstep(speed, 2, 9)); }
    this.sides.to(-.145 * clamp(tilt * .5 + lies * .5, -.95, .95) * (1 - .75 * light * smoothstep(this.legs, .06, .20)), dt);     // (deep in the knees there is no room beside the saddle)
    // the tyres let it go sideways only so fast
    const lateral = vel.dot(aside), holds = lerp(lerp(1.7, 1.04, light), lerp(.72, .60, light), min(1, abs(this.slide) * 1.6)) * max(N, front.on || rear.on ? .4 * load : 0) * (1 - .35 * this.rough) * this.hold; vel.addScaledVector(aside, clamp(-lateral * (1 - exp(-30 * dt)), -holds * dt, holds * dt));
    this.skid = damp(this.skid, clamp(abs(lateral) / lerp(3, 2, light) + this.brake * smoothstep(speed, 1, 5) * .5 + max(light, 1 - this.hold) * smoothstep(pull - bite, 1.5, 5) * .4 * smoothstep(speed, .3, 1.5), 0, 1) * (rear.on ? 1 : 0), 14, dt);

    // Weight before and behind; and one wheel up, on purpose
    const rears = this.go > .5 && this.brake > .5 && speed > 2.2 ? 1 : 0, dives = this.diving = input.crouch && (input.brake || 0) > .5 && (input.go || 0) < .4 && (speed > 2.5 || this.diving) && speed > .8 ? 1 : 0;
    this.oneUp = damp(this.oneUp, rears ? .44 : dives ? -.50 : 0, rears || dives ? 5.5 : 5, dt); if (rears) vel.addScaledVector(ahead, stops * dt * .96); else if (dives) vel.addScaledVector(ahead, stops * dt * .72);
    this.shifts.to(clamp(.05 - clamp(steep, -1.2, 1.1) * (steep < 0 ? .30 : .12) + .06 * this.brake - .05 * this.go * smoothstep(steep, 0, .3) + .34 * max(0, this.oneUp) + .30 * min(0, this.oneUp), -.24, .32), dt);
    const pitched = atan2(F.dot(n), U.dot(n)), single = max(front.on && rear.on ? 0 : 1, min(1, abs(this.oneUp) * 5)); if (single) { const k = this.oneUp < -.02 ? 15 : this.oneUp > .02 ? 9 : 7.5, w0 = turning.dot(R); let goal = this.oneUp; if (!front.on && !rear.on && abs(this.oneUp) < .02) goal = 0;
      turning.addScaledVector(R, single * (k * k * clamp(goal - pitched, -.9, .9) * 1.35 - 2 * k * (w0 - this.bent)) * dt); this.trim.x = damp(this.trim.x, clamp((goal - pitched) * 3, -1, 1) * (abs(this.oneUp) > .02 ? .35 : 1), 12, dt); }
    // what is braked or driven tips it a little: the springs show it
    turning.addScaledVector(R, clamp((bite - stops * smoothstep(v, .3, 1.5)) * .42, -4.2, 3.4) / PITCH * .30 * dt * (front.on && rear.on ? 1 : 0));

    // Wound up, and let go; or carried off a lip with the legs drawn up
    const crouch = !!input.crouch && !dives; this.load = crouch ? min(1, this.load + dt / .40) : max(0, this.load - dt * 6); const lip = !this.push && speed > 5 && this.#clears(ahead);
    if (dives) { this.held = false; this.wound = this.load = 0; } if (!this.push && ((this.held && !crouch && this.wound > .02) || lip)) { const root = (clamp(G, 1.6, 18) / 9.8) ** .42; this.push = 1; this.pop = (this.held ? 2.3 + 2.5 * smoothstep(max(this.wound, .15), 0, 1) : .55 + .5 * this.go) * root * (sticks > .5 ? .4 : 1); this.sprung = this.held; }
    this.wound = crouch ? this.load : 0; this.held = crouch;
    const muscle = this.muscle ||= { legs: 0, bears: 1, air: 0 }; muscle.bears = 1; muscle.legs = -.03 - .045 * light + .21 * smoothstep(this.load, 0, 1) + .11 * smoothstep(speed, 5, 19) + .045 * this.brake + .04 * jet - .10 * clamp(abs(this.oneUp) * 2.4, 0, 1);
    if (this.push > 0) {       // legs and arms straighten against the ground for a seventh of a second
      const span = .13, was = this.push; this.push = max(0, this.push - dt / span); const share = (x) => { const u = 1 - x; return u * u * (3 - 2 * u); }, dv = this.pop * (share(this.push) - share(was)); vel.addScaledVector(n, dv);
      muscle.legs = -.12; muscle.bears = 1; this.legRate -= dv / SHARE * .75; if (!this.push) this.leapt = this.pop;
    }

    const came = (this.came ||= new V()).copy(vel); this.#springs(dt, muscle);
    // it turns by what all that came to
    turnBy(this.q, turning, dt); this.bear = damp(this.bear, front.on || rear.on ? 1 : 0, 26, dt); this.off = front.on || rear.on ? 0 : this.off + dt;
    for (const w of this.wheels) { const at = w === front ? vel.dot(ahead) : vel.dot(ahead) * (1 - .9 * smoothstep(abs(this.slide) + (this.brake > .9 && speed > 3 ? .0 : 0), .2, .9)); w.rate = w.on ? at / WHEEL : w.rate + (w === rear ? pull * 3 * dt : 0) - w.rate * .25 * dt; w.turn += w.rate * dt; }
    this.whip = damp(this.whip, 0, 12, dt); this.spun = damp(this.spun, 0, 12, dt); this.charge = min(1, this.charge + dt / this.fills); this.air = 0; this.help = damp(this.help, 0, 8, dt); this.catch = 0;

    // Into a wall, square on
    for (const w of this.wheels) { const into = -came.dot(w.n); if (w.on && w.n.y < .28 && w.n.dot(ahead) < -.6 && into > 8.5) { this.#fall(into, true); return; } }
    if (this.off > .05 && min(front.clear, rear.clear) > .02 && !(this.clings > .4 && this.#off(this.origin, _n) < .7)) this.#leave();
  }

  /** How far a place is from the ground, square to that; and how the ground lies there. */
  #off(p, out) { this.level(p.x, p.z, .35, out, this.ahead); return (p.y - this.ahead(p.x, p.z)) * out.y; }

  /** Whether the ground falls away under it by more than springs and legs can follow. */
  #clears(ahead) {
    const { origin: o, vel, gravity: G } = this, over = (t) => o.y + vel.y * t - G * t * t / 2 - this.ahead(o.x + vel.x * t, o.z + vel.z * t);
    if (!(this.go > .3 || this.held)) return false; if (this.normal.y < .5 || this.clings > .4) return false; void ahead;
    return over(.10) > .07 && over(.30) > .42;
  }

  /**
   * Where the bars are for the law, `soon`; and as they are seen, turned by arms: on their way a moment later, and back to
   * straight as they went, not at once.
   */
  #steers(to, soon, quick, dt) { this.bars = damp(this.bars, to, soon, dt); this.armsRate += (quick * quick * (to - this.arms) - 1.85 * quick * this.armsRate) * dt; this.arms += this.armsRate * dt; }

  /** Whole turns are left out of the count; and out of what it was a step ago as well, or for one picture it would spin all the way back. */
  #whole() { for (const k of ['whip', 'spun']) { const by = wrap(this[k]) - this[k]; this[k] += by; this.was[k] += by; this.now[k] += by; } }

  #leave() {
    this.grounded = false; this.air = this.off; this.base.copy(this.q); this.baseTurn.copy(this.turning); this.tipped = this.round = 0; this.flip = this.spin = this.flipJerk = this.spinJerk = 0; this.goals = [null, null]; this.over = this.around = 0; this.done = []; this.act = this.next = null; this.catch = 0; this.count = this.count | 0;
    this.sinks = this.lifts = 0; this.left = this.#until(); this.pushing = 0; this.from = this.speed; this.events.push({ kind: 'leave', pop: this.leapt || 0, speed: this.speed, left: this.left }); this.leapt = 0; this.push = 0; this.slide = 0; this.load = 0; this.held = false; this.wound = 0; this.age = 0;
  }

  // In the air ----------------------------------------------------------------------------------
  #fly(dt, input) {
    const { vel, mass, turning, meets } = this, G = this.gravity, [front, rear] = this.wheels; this.air += dt; this.#axes(); this.#place();
    if (++this.age % 4 === 1) this.left = this.#until(); else this.left = max(.01, this.left - dt);
    const left = this.left, trick = !!input.trick && !this.trickHeld; this.trickHeld = !!input.trick;

    // Whole turns, asked for by a side or an end
    const flip = clamp(input.flip || 0, -1, 1), spin = clamp(input.spin || 0, -1, 1);
    this.#plan(0, flip, 'tipped', 'flip', 'flipJerk', .74, left, dt); this.#plan(1, spin, 'round', 'spin', 'spinJerk', .70, left, dt);

    // One press, one trick; pressed again while one is done, the next is waiting
    const spare = left - .20, turns = this.goals[0] !== null || this.goals[1] !== null;
    if (trick && spare > .3) { const pick = (time) => input.way?.kind && time >= ACTS[input.way.kind].least ? input.way.kind : choose({ side: sign(input.way?.side || 0), pitch: sign(input.way?.pitch || 0), time, turning: turns, last: this.act?.kind || this.lastAct, flown: this.act ? [...this.done, this.act.kind] : this.done, count: this.count++ });
      if (!this.act) this.#start(pick(spare + min(.16, this.charge * .3)), input.way?.side || 0, spare); else if (!this.next && spare - this.act.time * (1 - this.act.u) > .45) this.next = { kind: pick(spare - this.act.time * (1 - this.act.u)), side: input.way?.side || 0 }; }
    let need = 0;
    if (this.act) {
      const { act } = this, rest = act.time * (1 - act.u); let pace = 1 / act.time; if (rest > spare) { const room = max(spare, .05); pace = min(pace * 1.55, (1 - act.u) / room); need = clamp((rest - room) * 3, 0, 1); }
      act.pace = damp(act.pace, pace, 14, dt); act.u = min(1, act.u + act.pace * dt); const { whip, bar } = ACTS[act.kind];
      if (whip) this.whip = act.side * 2 * PI * kicked(.13, .84, act.u); if (bar) this.spun = act.side * 2 * PI * kicked(.17, .79, act.u);
      // (what is asked for next begins while the last of this one is still being done: the body goes from the one into the other)
      const follows = this.next && left - .2 - (1 - act.u) / act.pace > ACTS[this.next.kind]?.least * .8; if (act.u >= (follows ? HANDS_ON : 1)) { this.#whole(); this.done.push(act.kind); this.lastAct = act.kind; this.events.push({ kind: 'trick', what: act.kind }); this.act = null; if (follows) this.#start(this.next.kind, this.next.side, left - .2); this.next = null; }
    }
    for (const k of [0, 1]) if (this.goals[k] !== null) need = max(need, clamp((this.ends[k] - spare) * 3, 0, 1));

    // Borne up when that is asked for, or when what was begun wants a little longer; drawn down where next to nothing pulls
    this.help = damp(this.help, need, need > this.help ? 12 : 5, dt); const asked = this.asks && this.charge > .02 && !this.spent ? 1 : 0; this.jet = damp(this.jet, asked, 12, dt); if (!this.asks) this.spent = false; if (this.charge <= .02) this.spent = true;
    const bears = max(this.jet, this.help * .9) * clamp(G - (3.4 + vel.y) * 1.9 * sqrt(G / 9.8), .30 * G, 1.0 * G); this.charge = clamp(this.charge - dt * (asked + .45 * this.help) / LIFT.best, 0, 1);
    const flat = _b.copy(vel).setY(0), going = flat.length(); if (going > .3) flat.divideScalar(going); else flat.copy(this.F).setY(0).normalize();
    const want = _a.set(0, bears, 0).addScaledVector(flat, this.jet * 4.6).clone(); this.sinks = asked ? 0 : (max(0, LIGHT_.least - G) + 1.3 * this.light * smoothstep(left, 2.8, 4.4) * smoothstep(this.air, .6, 1.4)) * smoothstep(this.air, .1, .35) * (1 - this.help); want.y -= this.sinks; if (this.lifts > 0) { const more = min(this.lifts / dt, 9); want.y += more; this.lifts -= more * dt; }
    // beside a steep face it is drawn back to it
    if (!asked && !this.goals[0] && !this.goals[1]) { const far = this.#off(this.origin, _n), steep = smoothstep(_n.y, .62, .45); if (steep > 0 && far < 3.5) want.addScaledVector(_n, -steep * clamp(9 * far + 3.2 * vel.dot(_n) + G * .3, 0, 30) * (1 - smoothstep(far, 2.2, 3.5))); }
    // Falling harder than legs can take: braked, at the last, by no more than it needs
    const fall = -vel.dot(meets), gap = max(.05, this.landsIn), meetsAt = HOLD.meets * lerp(1, .66, this.light), v2 = max(0, fall * fall - meetsAt ** 2) / (2 * gap) + G * meets.y, most = HOLD.most + G; if (fall > meetsAt && (this.catch > 0 || v2 > .72 * most) && meets.y > .45) this.catch = min(v2, most * 1.5); else this.catch = 0;
    if (this.catch) { want.addScaledVector(meets, this.catch - bears * meets.y); this.help = max(this.help, .6); }
    this.#blow(want, dt, this.catch ? 42 : 13); vel.addScaledVector(vel, -.0016 * this.speed * dt);

    // The frame is brought round to lie as the ground will, whatever else it does over that
    const track = asin(clamp(vel.y / max(this.speed, 2), -1, 1)), soon = 1 - smoothstep(left, .30, .95), n = _n.copy(Y).lerp(meets, .25 + .75 * soon).normalize(), ahead = _c.copy(going > 1 ? flat : _c.set(0, 0, -1).applyQuaternion(this.base).setY(0).normalize());
    if (n.y < .35) ahead.copy(vel); ahead.addScaledVector(n, -ahead.dot(n)).normalize(); const nose = (.42 * track + .10) * (1 - soon) + .03 * soon, flatRight = _d.crossVectors(ahead, n).normalize(); ahead.applyAxisAngle(flatRight, nose);
    _r.setFromRotationMatrix(_m.makeBasis(flatRight, _p.crossVectors(flatRight, ahead).normalize(), _t.copy(ahead).negate())); const w = lerp(3.4, 9.5, soon) * (.55 + .45 * smoothstep(this.air, 0, .25)), err = turnBetween(this.base, _r.clone(), 1, _e.clone());
    if (err.length() > PI) err.setLength(PI); const spring = err.multiplyScalar(w * w).addScaledVector(this.baseTurn, -2 * w); if (spring.length() > 70) spring.setLength(70); this.baseTurn.addScaledVector(spring, dt);
    _p.copy(spring).applyQuaternion(_q.copy(this.q).invert()); this.trim.lerp(_p.multiplyScalar(1 / 22), 1 - exp(-14 * dt)); turnBy(this.base, this.baseTurn, dt);
    const last = _r.copy(this.q).clone(); this.q.copy(this.base).multiply(_q.setFromAxisAngle(X, this.tipped)).multiply(_q.setFromAxisAngle(Y, -this.round)).normalize(); turnBetween(last, this.q, dt, turning);

    // The bicycle is drawn up under the body, and reached down with again
    const muscle = this.muscle, big = this.act && /superman|nohand|tailwhip/.test(this.act.kind) ? 0 : 1, falls = smoothstep(vel.y, 1, -13), drawn = (.155 - .085 * falls + .018 * sin(this.air * 3.3)) * big, up = lerp(drawn * smoothstep(this.air, 0, .26), -.10, soon * (1 - .6 * min(1, abs(this.flip) / 4))), mw = 11; muscle.air = SHARE * LIGHT * (mw * mw * (this.legs - up) + 2 * .9 * mw * this.legRate); muscle.legs = -.04;
    this.shifts.to(lerp(.03 + .022 * sin(this.air * 2.3 + .6), .10 * smoothstep(-meets.dot(flat), -.1, -.6) + .05, soon), dt); this.sides.to(0, dt); this.#steers(0, 7, 8.5, dt); this.steer *= exp(-6 * dt); this.lean = damp(this.lean, 0, 5, dt); this.oneUp = 0; this.skid *= exp(-9 * dt); this.pull = damp(this.pull, G, 4, dt); this.slip = 0; this.load = this.wound = 0; this.held = false;
    this.bear = damp(this.bear, 0, 26, dt); const coming = vel.dot(meets);
    this.#springs(dt, muscle); for (const w1 of this.wheels) { w1.rate -= w1.rate * .12 * dt; w1.turn += w1.rate * dt; }
    if (front.on || rear.on) this.#land(coming); else if (this.mass.y < this.height(mass.x, mass.z) + .30) { this.#land(coming, true); }
  }

  #start(kind, side, spare) {
    if (!kind || !ACTS[kind]) return; const { least, best } = ACTS[kind], time = clamp(spare, least, best * (spare > 1.6 ? 1.18 : 1)); this.act = { kind, u: 0, time, pace: 1 / time, side: sign(side) || (this.count % 2 ? 1 : -1) }; this.events.push({ kind: 'begin', what: kind });
  }

  /**
   * One axis of a whole turn: it goes round, and is whole and at rest a little before the ground comes. ask: what is held;
   * least: seconds one turn takes at the quickest.
   */
  #plan(k, ask, at, pace, jerk, least, left, dt) {
    const whole = 2 * PI, s = sign(ask), room = left - .13; let goal = this.goals[k];
    if (abs(ask) > .35) {
      const spare = room + min(.22, this.charge * .4), turns = goal === null ? 0 : abs(goal) / whole;
      // (going over end for end a wheel comes lower than they stand: where little pulls and a hop is long but flat, the jets lift it first)
      if (goal === null) { if (spare > least) { goal = s * whole; this.ends[k] = clamp(room * .78, least, 1.30); if (!k) this.lifts = sqrt(2 * this.gravity * max(0, FLIPS - this.high)); } }
      else if (sign(goal) === s && abs(goal - this[at]) < 1.9 && turns < 5 && room > this.ends[k] + least * 1.08) { goal += s * whole; this.ends[k] += .80; }
      this.goals[k] = goal;
    }
    if (goal === null) { this[pace] *= exp(-5 * dt); this[at] += this[pace] * dt; return; }
    // the least jolt that gets it there in time
    const T = max(.13, this.ends[k] = max(.02, this.ends[k] - dt * (this.ends[k] > room && room > 0 ? min(1.5, this.ends[k] / max(room, .05)) : 1))), far = goal - this[at], v = this[pace], a = this[jerk];
    const j = 60 * far / T ** 3 - 36 * v / T ** 2 - 9 * a / T; this[jerk] = clamp(a + clamp(j, -900, 900) * dt, -95, 95); this[pace] = v + this[jerk] * dt; this[at] += this[pace] * dt;
    if (abs(far) < .02 && abs(v) < .25 && this.ends[k] <= .03) { const n = round(goal / whole); if (k) this.around += n; else this.over += n; this.goals[k] = null; this[at] -= goal; this[jerk] = 0; }
  }

  /** Seconds till the wheels meet the ground, as things are now; and how it lies there, and how far that is. */
  #until() {
    const { mass, vel, gravity: G, meets } = this, under = MASS[1] - SHARE * -.05, bears = this.asks && this.charge > .15 && !this.spent ? .5 * G : -(this.sinks || 0); let y = mass.y - under, v = vel.y, h = .05, x = mass.x, z = mass.z, gap = y - this.ahead(x, z), high = gap, t = 0;
    for (; t < 5; t += h) {
      h = gap < 2.4 ? .022 : t > 1 ? .08 : .05; const v1 = v + (bears - G) * h, y1 = y + (v + v1) / 2 * h, x1 = x + vel.x * h, z1 = z + vel.z * h, now = y1 - this.ahead(x1, z1) - clamp((high - .3) * .5, 0, .28);      // (an edge that is only just cleared is not counted on)
      if (now < 0) { let a = 0, b = 1; for (let k = 0; k < 5; k++) { const c = (a + b) / 2; if (y + (y1 - y) * c - this.ahead(x + (x1 - x) * c, z + (z1 - z) * c) < 0) b = c; else a = c; } t += h * b; x += (x1 - x) * b; z += (z1 - z) * b; y += (y1 - y) * b; break; }
      y = y1; v = v1; x = x1; z = z1; gap = now; high = max(high, gap);
    }
    this.level(x, z, .55, _n, this.ahead); if (_n.y < .3) _n.lerp(Y, .6).normalize(); const near = clamp(t / .5, .25, 1); meets.lerp(_n, this.age < 5 ? 1 : 1 - .75 * near).normalize(); (this.lands ||= new V()).set(x, y, z);
    // straight down on to that plane
    this.high = high; this.landsIn = max(.02, (mass.x - x) * _n.x + (mass.y - under - y) * _n.y + (mass.z - z) * _n.z); return max(.02, t);
  }

  #land(coming, head = false) {
    const { vel, q } = this, n = _n.copy(this.front.on && this.rear.on ? this.front.n : this.front.on ? this.front.n : this.rear.on ? this.rear.n : this.meets).clone(), up = _b.set(0, 1, 0).applyQuaternion(q), fore = _c.set(0, 0, -1).applyQuaternion(q);
    // how far it is from standing on that ground: how it leans, and how far it points past the way it goes. Nose up or down it is let off lightly
    const side = abs(asin(clamp(_d.set(1, 0, 0).applyQuaternion(q).dot(n), -1, 1))), over = acos(clamp(up.dot(n), -1, 1)), way = _e.copy(vel).addScaledVector(n, -vel.dot(n)), fast = way.length(), across = fast > 5 ? abs(atan2(_p.crossVectors(fore, way).dot(n), fore.dot(way))) : 0;
    const impact = max(0, -coming), late = this.act && (abs(this.whip) > .5 && abs(this.whip) < 5.6 || this.act.u < .74 && this.act.u > .14 && !/table|whip$/.test(this.act.kind));
    // (the flank of a stone, touched slowly by one who is upright, throws nobody down)
    const easy = !head && !late && impact < 4.5 && up.y > .8, wrong = head ? 9 : min(easy ? .8 : 9, max(side / .95, over / 1.30, across / 1.25, late ? 1.5 : 0, impact / 17)), bad = wrong > 1;
    if (this.goals[0] !== null && abs(this.goals[0] - this.tipped) < .9) this.over += sign(this.goals[0]); if (this.goals[1] !== null && abs(this.goals[1] - this.round) < 1) this.around += sign(this.goals[1]);
    this.events.push({ kind: bad ? 'fall' : 'land', impact, air: this.air, over: this.over, turns: this.around, tricks: [...this.done, ...(this.act && this.act.u > .74 ? [this.act.kind] : [])], speed: this.speed, wrong });
    this.lastAct = this.act?.kind || this.lastAct; this.act = this.next = null; this.#whole(); this.goals = [null, null]; this.normal.copy(n); this.hit = impact; this.grounded = true; this.off = 0; this.left = 9; this.catch = 0; this.leapt = 0; this.push = 0;
    if (bad) { this.#fall(impact, false, true); return; } this.wobble = clamp((wrong - .55) * 1.6, 0, 1);
  }

  /** Thrown down, for looking at that. */
  throw() { this.#axes(); this.#fall(8); }

  // Down, and up again --------------------------------------------------------------------------
  #fall(hard, struck = false, told = false) {
    const { vel, normal: n } = this; if (!told) this.events.push({ kind: 'fall', struck, impact: hard, air: this.air, over: 0, turns: 0, tricks: [], speed: this.speed, wrong: 2 });
    if (struck) { const into = _a.copy(vel).setY(0); vel.addScaledVector(into, -1.15); vel.y = max(vel.y, 0) * .4; }
    this.act = this.next = null; this.#whole(); this.push = 0; this.load = 0; this.held = false; this.slide = 0; this.oneUp = 0; this.jet = 0; this.grounded = true;
    // on ground one can stand on they part and find each other again (tumble.js); on a wall it is caught under them
    this.thrown = n.y > .62 ? struck ? 2 : 1 : 0; this.down = this.thrown ? FALL : 1.5; this.fell = 0; this.#axes(); this.fallWay.copy(vel).addScaledVector(n, -vel.dot(n)); if (this.fallWay.lengthSq() < .3 || struck) this.fallWay.copy(this.F).addScaledVector(n, -this.F.dot(n)); this.fallWay.normalize(); this.fallSide = this.R.dot(n) > 0 ? -1 : 1; if (abs(this.R.dot(n)) < .12) this.fallSide = this.lean < 0 ? -1 : 1;
  }

  /** It slides on its side, the rider on one hip beside it; then its jets stand it up again under them, going the way it was. */
  #tumble(dt) {
    const { vel, mass, turning, q, normal: n } = this, G = this.gravity; this.down = max(0, this.down - dt); this.#axes(); this.#place(); this.level(mass.x, mass.z, .7, _n); if (_n.y < .3) _n.lerp(Y, .4).normalize(); n.lerp(_n, 1 - exp(-12 * dt)).normalize();
    const { thrown } = this, t = (thrown ? FALL : 1.5) - this.down, lies = thrown ? 1 - smoothstep(t, ...RIGHTS) : 1 - smoothstep(t, .66, 1.22), speed = this.speed; this.fell = damp(this.fell, lies > .5 ? 1 : 0, lies > .5 ? 9 : 6, dt);
    const way = _c.copy(vel).addScaledVector(n, -vel.dot(n)); if (way.lengthSq() < .25) way.set(0, 0, -1).applyQuaternion(q).addScaledVector(n, -this.F.dot(n)); if (thrown) way.copy(this.fallWay).addScaledVector(n, -this.fallWay.dot(n)); way.normalize();
    // on its side, its wheels somewhat ahead; then upright, its nose the way it goes
    const lean = this.fallSide * 1.22 * lies, fore = _d.copy(way).applyAxisAngle(n, -this.fallSide * -.5 * lies), up = _e.copy(n).applyAxisAngle(fore, lean); _r.setFromRotationMatrix(_m.makeBasis(_a.crossVectors(fore, up).normalize(), up, _b.copy(fore).negate()));
    const err = turnBetween(q, _r.clone(), 1, _t).clone(), k = lerp(8.5, 11, 1 - lies); if (err.length() > 2.6) err.setLength(2.6); err.multiplyScalar(k * k).addScaledVector(turning, -2 * k); if (err.length() > 130) err.setLength(130); turning.addScaledVector(err, dt); turnBy(q, turning, dt);
    _p.copy(err).applyQuaternion(_q.copy(q).invert()); this.trim.lerp(_p.multiplyScalar((1 - lies) / 14), 1 - exp(-12 * dt));
    // whatever is lowest of it lies on the ground
    let low = 9; for (const p of LIES) { _p.copy(p); if (p.y > 1.5) _p.y -= .42 * this.fell; _p.applyQuaternion(q); const g = _p.dot(n); if (g < low) low = g; }
    const c = this.#com(_a).applyQuaternion(q).dot(n), ground = (mass.y - this.height(mass.x, mass.z)) * n.y, want = c - low - SAG * (1 - lies) * .9, vn = vel.dot(n), g0 = this.gravity, lifts = t > dt * 1.5 ? clamp((want - this.stood) / dt, -4, 6) : 0; this.stood = want;
    vel.y -= G * dt; const over = ground - want; if (over < .02) { const w = 17; vel.addScaledVector(n, clamp((w * w * -over - 2 * w * (vn - lifts)) * dt, -1.2, 2.6) + G * n.y * dt); if (over < -.05) mass.addScaledVector(n, min(-over - .05, .10) * .35); const drag = min(way.dot(vel), (lerp(6.2, 1.2, 1 - lies) * (g0 / 9.8) ** .5 + .02 * speed) * dt); if (drag > 0) vel.addScaledVector(way, -drag); if (n.y > .55) vel.addScaledVector(way, -Math.max(0, -way.y) * G * dt * .7); }
    // it digs in, wherever that is, and lies still by the time they are round; then it comes up to them
    if (thrown) { const now = _a.copy(vel).addScaledVector(n, -vel.dot(n)), goes = now.length(), clear = this.follows ??= thrown === 1 && abs(this.height(mass.x + way.x * FOLLOWS, mass.z + way.z * FOLLOWS) - this.height(mass.x, mass.z) - way.y * FOLLOWS) < .8 ? 1 : 0; if (t < SLIDES) { if (goes > 1e-3) vel.addScaledVector(now, -min(1, dt / max(SLIDES - t, dt))); this.follows = undefined; } else { vel.sub(now); if (clear) vel.addScaledVector(way, FOLLOWS * (follows(t + dt) - follows(t)) / dt); } }
    mass.addScaledVector(vel, dt); this.#blow(_a.copy(n).multiplyScalar(9 * (thrown ? (1 - lies) * lies * 3 : (1 - lies) * smoothstep(this.down, .02, .25))), dt, 14); this.lift.multiplyScalar(0);
    const muscle = .10 * lies; this.legRate += (90 * (muscle - this.legs) - 19 * this.legRate) * dt; this.legs += this.legRate * dt; this.shifts.to(.05, dt); this.sides.to(0, dt); this.#steers(.5 * this.fallSide * lies, 7, 8.5, dt); this.lean = damp(this.lean, 0, 6, dt); this.bear = damp(this.bear, 1 - lies, 12, dt);
    for (const w of this.wheels) { this.#touch(w); w.s = damp(w.s, SAG * (1 - lies), 12, dt); w.v = 0; w.on = lies < .3; w.load = damp(w.load, (1 - lies) * G / 2, 12, dt); w.rate = damp(w.rate, w.on ? vel.dot(this.F) / WHEEL : w.rate * .9, 8, dt); w.turn += w.rate * dt; }
    this.skid = lies * smoothstep(speed, 1, 6); this.pull = G; this.off = 0; this.whip = damp(this.whip, 0, 9, dt); this.spun = damp(this.spun, 0, 9, dt); if (!this.down) { this.events.push({ kind: 'up', speed }); this.fell = 0; this.thrown = 0; }
  }

  /**
   * Country that stands up like a wall is no ground to be under the wheels at once, or it would throw them to the top of it:
   * they are kept outside, and strike it. (A wheel's length before it, and where the hubs are; over 70 degrees.)
   */
  #face() {
    const { mass, vel, height } = this, most = mass.y + 1.2, fast = hypot(vel.x, vel.z), lead = fast > .3 ? .75 / fast : 0;
    for (let k = 0; k < 3; k++) {
      const w = this.wheels[k - 1], x = w ? w.hub.x : mass.x + vel.x * lead, z = w ? w.hub.z : mass.z + vel.z * lead; if (height(x, z) < most) continue;
      const e = .6; let nx = height(x - e, z) - height(x + e, z), nz = height(x, z - e) - height(x, z + e), long = hypot(nx, nz); if (long < .1) { nx = -vel.x; nz = -vel.z; long = hypot(nx, nz) || 1; } nx /= long; nz /= long;
      let out = 0; while (out < 1.6 && height(x + nx * out, z + nz * out) >= most) out += .1; this.strike(-nx, -nz, min(out, 1.6)); this.#place();
    }
  }

  /** Something stands in the way, toward (x, z): it goes no farther, and fast it is thrown down. How fast that was. */
  strike(x, z, deep = 0, hard = 6.5) {
    const { vel, mass } = this, into = vel.x * x + vel.z * z; mass.x -= x * deep; mass.z -= z * deep; if (into <= 0) return 0;
    vel.x -= x * into * 1.2; vel.z -= z * into * 1.2; if (into > hard && !this.down) this.#fall(into, true); this.speed = vel.length(); return into;
  }

  // Feet and gears ------------------------------------------------------------------------------
  /** The cranks go round while it is pedalled, and come to lie level when it is not. */
  #pedal(dt, input) {
    const v = this.grounded ? this.vel.dot(this.F || Z) : 0, up = this.F ? this.F.y : 0, on = this.grounded && !this.down && this.go > .25 && this.brake < .3 && v < 12.5 && up > -.22 && !this.held && !this.oneUp && abs(this.lean) < .42 && this.off < .1; void input;
    this.pedals = damp(this.pedals, on ? 1 : 0, on ? 7 : 9, dt);
    let want = on ? clamp(3.2 + v * .82, 3.2, 9.8) : 0; if (on) this.level_ = undefined;
    if (!on) {              // on to the next level place, whichever way that is nearer; in a bend the outer foot goes down
      if (this.level_ === undefined || abs(this.crank - this.level_ * PI) > 1.9) this.level_ = round(this.crank / PI - .12 * sign(this.lean) + (this.crankRate > 2 ? .35 : 0));
      const out = this.grounded ? smoothstep(abs(this.lean), .26, .62) * sign(this.lean) * (this.level_ & 1 ? -1 : 1) : 0; want = clamp((this.level_ * PI + out * PI / 2 - this.crank) * 5.5, -8, 9); }
    this.crankRate = damp(this.crankRate, want, on ? 7 : 10, dt); this.crank += this.crankRate * dt;
  }

  /** How it is with the back wheel: driven, or running free, for the ratchet to be heard. */
  get free() { return !this.pedals || this.rear.rate * WHEEL > 13; }
}
const NONE = Object.freeze({});
export { SAG, LEGS, HOLD, GRIP, SADDLE, CRANK };
