// How ARGALI rides: a rigid hull on six wheels that each find the ground for
// themselves. No planet and no three.js scene in here, only a height to stand
// on, so it runs in Node (tools/rovertest.js).
//
// Axes are the model's: nose -Z, right +X, up +Y, metres; the hull's origin is
// on the ground under its middle when it stands at rest. The world it moves in
// is a flat patch with the same handedness, y up.
import { Quaternion, Vector3 } from 'three';
import { CAR_SHEARS } from '../vegetation/car-hull-shape.js';
import { THIN, gives, speedAfter } from './timber.js';

export const AXLES = [-2.25, .85, 2.25];
export const TRACK = 1.42;
export const RADIUS = .62;
export const BUMP = .17, DROOP = -.27;      // wheel travel either side of rest
export const STEER = .56;                   // most a front wheel turns
export const MASS = 4200;
const COM = new Vector3(0, .92, AXLES.reduce((a, b) => a + b) / 3);
const HALF = new Vector3(1.62, .95, 3.2);   // plan of the hull, for trunks and walls
const CALM = 1.1;
const LEANS = .75;                          // metres she pushes a stem before it goes over by itself
const INERTIA = new Vector3(MASS * .92, MASS * 1.35, MASS * .50); // pitch, yaw, roll
const STEP = 1 / 240;
const PIVOT = AXLES[1];                     // turns about a point level with the fixed axle, so nothing scrubs
const ANGLES = [-1.22, -.92, -.62, -.31, 0, .31, .62, .92, 1.22].map((a) => [Math.sin(a), Math.cos(a), a]);
const EARTH = 9.81;
const TURNS = [2, 6], DAMPS = [1.1, 3.4];    // how hard she rights herself in the air, 1/s2 and 1/s: where she weighs all of it, and where little
// Where little pulls her down every rise would throw her for seconds: the gas of the two bottles in her bed is
// let off upwards while she rolls and flies, and makes up this share of the weight she has not got
const HOLDS = .55, ALOFT = .75;             // on the ground; and of that, off it
const WALL = .34;                           // a rise this far past the bump stop cannot be rolled over
// where the hull itself can touch: belly, nose, tail, sills and roof
const HULL = [
  [-.46, .47, -2.7, .22], [.46, .47, -2.7, .22], [-.46, .46, -.6, .22], [.46, .46, -.6, .22], [-.46, .47, 1.5, .22], [.46, .47, 1.5, .22], [0, .52, 2.9, .22],
  [-.95, .86, -3.15, .3], [.95, .86, -3.15, .3], [-.95, .92, 3.15, .3], [.95, .92, 3.15, .3], [-1.42, .82, -.7, .3], [1.42, .82, -.7, .3],
  [-.86, 2.38, -1.1, .55], [.86, 2.38, -1.1, .55], [-.9, 2.3, 2.3, .55], [.9, 2.3, 2.3, .55], [-1.3, 1.6, 0, .5], [1.3, 1.6, 0, .5],
];

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const _q = new Quaternion(), _a = new Vector3(), _b = new Vector3(), _c = new Vector3(), _n = new Vector3(), _p = new Vector3(), _r = new Vector3(), _v = new Vector3();
const _f = new Vector3(), _long = new Vector3(), _lat = new Vector3(), _axle = new Vector3(), _force = new Vector3(), _torque = new Vector3();

export class Chassis {
  /**
   * ground: { height(x, z) -> y, water(x, z) -> y | -Infinity, grip(x, z) -> 0..1, trunks: [{ x, z, r, plant }] }
   * A trunk with a `plant` can be felled (timber.js): it is marked `gone`, with the way and the speed it was hit at.
   */
  constructor(ground) {
    this.ground = ground;
    this.position = new Vector3();
    this.quaternion = new Quaternion();
    this.velocity = new Vector3();           // of the centre of mass
    this.spin = new Vector3();               // world
    this.gravity = 9.81;
    this.press = 0;                          // what holds her down besides, m/s2
    this.aloft = 0;                          // seconds since a wheel last touched
    this.facing = new Vector3(0, 1, 0);      // of the ground she is about to come down on
    this.up = new Vector3(0, 1, 0);          // in the patch: leans a little away from where it was laid
    this.input = { throttle: 0, steer: 0, brake: 0, hand: true, boost: false };
    this.steer = 0;                          // where the wheels have got to, -1..1
    this.wheels = [];
    for (let i = 0; i < 3; i++) for (const s of [-1, 1]) {
      this.wheels.push({ axle: i, side: s, x: s * TRACK, z: AXLES[i], q: 0, rate: 0, angle: 0, turn: 0, omega: 0, load: 0, slip: 0, contact: false, point: new Vector3(), normal: new Vector3(0, 1, 0), speed: 0 });
    }
    this.hit = 0;                            // hardest knock since it was last read
    this.scrape = 0;
    this.bite = 1;                           // hold of the ground it is on
    this.afloat = 0;
    this.wading = 0;
    this.grounded = 0;
    this.asleep = false;
    this.lost = 0;                           // of the hold its wheels ask for, the share there is not
    this.spare = 0;
    this.speed = 0;
  }

  place(position, quaternion) {
    this.position.copy(position);
    this.quaternion.copy(quaternion);
    this.velocity.set(0, 0, 0);
    this.spin.set(0, 0, 0);
    this.spare = 0;
    this.press = 0; this.aloft = 0; this.facing.set(0, 1, 0);
    this.asleep = false;
    for (const w of this.wheels) { w.q = 0; w.rate = 0; w.omega = 0; }
  }

  /** Standing on the ground at (x, z), facing `yaw` (0 looks along -z). */
  settle(x, z, yaw) {
    const at = (dx, dz) => { const c = Math.cos(yaw), s = Math.sin(yaw); return this.ground.height(x + dx * c + dz * s, z - dx * s + dz * c); };
    const front = (at(-TRACK, AXLES[0]) + at(TRACK, AXLES[0])) / 2, rear = (at(-TRACK, AXLES[2]) + at(TRACK, AXLES[2])) / 2;
    const left = (at(-TRACK, AXLES[0]) + at(-TRACK, AXLES[2])) / 2, right = (at(TRACK, AXLES[0]) + at(TRACK, AXLES[2])) / 2;
    _q.setFromAxisAngle(_a.set(0, 1, 0), yaw);
    const turn = new Quaternion().setFromAxisAngle(_a.set(1, 0, 0), Math.atan2(front - rear, AXLES[2] - AXLES[0]));
    const roll = new Quaternion().setFromAxisAngle(_a.set(0, 0, 1), Math.atan2(right - left, 2 * TRACK));
    this.place(_b.set(x, (front + rear) / 2, z), _q.multiply(turn).multiply(roll));
  }

  update(dt) {
    const { input } = this, contact = this.ground.shipContact;
    if (contact?.active) contact.begin(this);
    if (this.asleep) {
      if (!input.throttle && input.hand && !this.disturbed && !contact?.intersects(this.position, this.quaternion, this.wheels)) return;
      this.asleep = false;
    }
    this.spare = Math.min(this.spare + dt, .1);
    while (this.spare >= STEP) { this.spare -= STEP; this.step(STEP); }
    if (contact?.active) contact.resolve(this, Math.min(.1, dt));
    // parked and still: leave it be, so it never creeps down a slope overnight
    // (tyres that ask for no more than the ground gives stand on a slope, though those uphill are light and slip; what is left of its speed there is only the give of them)
    const stands = input.hand && !input.throttle && this.lost < .25;
    this.still = this.velocity.lengthSq() < (stands ? .03 : .003) && this.spin.lengthSq() < .002 && this.grounded > 3 ? (this.still ?? 0) + dt : 0;
    if (this.still > (stands ? .35 : 1.2) && input.hand && !input.throttle && !this.afloat) { this.asleep = true; this.velocity.set(0, 0, 0); this.spin.set(0, 0, 0); }
    this.disturbed = false;
  }

  step(dt) {
    const { ground, input, quaternion: q, position: pos, velocity: vel, spin, gravity: g, up } = this;
    const X = _x.set(1, 0, 0).applyQuaternion(q), Y = _y.set(0, 1, 0).applyQuaternion(q), Z = _z.set(0, 0, 1).applyQuaternion(q);
    const com = _com.copy(COM).applyQuaternion(q).add(pos);
    _force.copy(up).multiplyScalar(-MASS * g);
    _torque.set(0, 0, 0);
    const ahead = -vel.dot(Z);
    this.speed = ahead;
    const v = Math.abs(ahead);
    // how much of the earth's pull is missing: with all of it there she rides on springs alone
    const light = clamp(1 - g / EARTH, 0, 1), flies = !this.grounded;
    this.aloft = flies ? this.aloft + dt : 0;
    const rolls = input.hand && v < 1 ? 0 : Math.max(smooth(.3, 3, v), Math.abs(input.throttle));
    const want = Y.dot(up) > .5 && !this.afloat && this.wading < .4 ? HOLDS * EARTH * light * (flies ? ALOFT : rolls) : 0;
    this.press += (want - this.press) * Math.min(1, dt * 9);
    _force.addScaledVector(Y, -MASS * this.press);
    const heavy = g + this.press;            // what the springs and the lugs feel

    // steering: the tighter the turn, the slower it has to be taken
    // the ground gives less hold the lighter the machine is on it: the claws and the drive's own control make some of that up
    const hold = Math.min(2.4, (EARTH / Math.max(heavy, .6)) ** .62);
    const sideways = .98 * hold * this.bite * heavy;       // what the ground can give in a turn
    const wish = clamp(input.steer, -1, 1) * Math.min(1, sideways * 6.4 / Math.max(vel.lengthSq(), .01));
    this.steer += clamp(wish - this.steer, -dt * (3.4 - 1.9 * smooth(4, 22, v)), dt * (3.4 - 1.9 * smooth(4, 22, v)));
    const bend = this.steer / 6.4;           // one over the radius; right is positive

    const share = MASS / 6, rest = share * heavy;
    const top = input.boost ? 36 : 25;
    let throttle = clamp(input.throttle, -1, 1);
    let brake = clamp(input.brake, 0, 1);
    if (throttle * ahead < 0 && v > .8) { brake = Math.max(brake, Math.abs(throttle)); throttle = 0; }
    const limit = throttle < 0 ? 9 : top;
    const pull = throttle * share * Math.min(input.boost ? 8.4 : 6.6, (input.boost ? 118 : 72) / Math.max(v, 1)) * (1 - smooth(limit * .9, limit, v));
    let down = 0, load = 0, bite = 0, short = 0;
    this.scrape = 0;

    for (const w of this.wheels) {
      // the wheel's own plane
      const angle = w.axle === 1 ? 0 : Math.atan2((PIVOT - w.z) * bend, 1 - w.x * bend);
      w.angle += (angle - w.angle) * Math.min(1, dt * 22);
      const c = Math.cos(w.angle), s = Math.sin(w.angle);
      _f.copy(Z).multiplyScalar(-c).addScaledVector(X, s);          // the way it rolls
      _axle.copy(X).multiplyScalar(c).addScaledVector(Z, s);
      const rise = Math.max(.25, Y.y);
      _c.set(w.x, RADIUS + w.q, w.z).applyQuaternion(q).add(pos);
      // the rim against the ground at nine angles: how far up the wheel has to be
      let need = -Infinity, wall = 0, wallWay = 0, lift = 0, weight = 0, tilt = 0;
      for (let k = 0; k < 9; k++) {
        const [sa, ca] = ANGLES[k];
        const px = _c.x + RADIUS * (sa * _f.x - ca * Y.x), py = _c.y + RADIUS * (sa * _f.y - ca * Y.y), pz = _c.z + RADIUS * (sa * _f.z - ca * Y.z);
        const over = w.q + (ground.height(px, pz) - py) / rise;
        if (over > BUMP + WALL && Math.abs(sa) > .5) {
          const deep = RADIUS * (1.02 - Math.abs(sa));
          if (deep > wall) { wall = deep; wallWay = Math.sign(sa); }
          _overs[k] = -Infinity;
          continue;
        }
        _overs[k] = over;
        if (over > need) need = over;
      }
      if (wall > 0) {                        // too high to climb: it stops against it
        const into = vel.dot(_f) * wallWay;
        const press = clamp(wall * 60000 + into * 9000, 0, 60000);
        _r.copy(_c).sub(com);
        this.push(_r, _a.copy(_f).multiplyScalar(-press * wallWay));
        if (into > 1.2) this.hit = Math.max(this.hit, into);
      }
      const before = w.q;
      if (need > DROOP) {
        for (let k = 0; k < 9; k++) {
          const near = Math.max(0, _overs[k] - need + .035);
          weight += near; tilt += near * ANGLES[k][2];
        }
        tilt /= Math.max(weight, 1e-6);
      }
      // off the ground it drops no faster than the strut lets it
      w.q = clamp(Math.max(need, before - dt * 2.6), DROOP, BUMP + .06);
      w.contact = need > w.q - .012 && need > DROOP;
      w.rate = (w.q - before) / dt;
      if (!w.contact) {
        w.load += (0 - w.load) * Math.min(1, dt * 30);
        w.slip *= 1 - Math.min(1, dt * 6);
        const free = clamp(ahead + throttle * 9, -40, 40) / RADIUS;
        w.omega += (free - w.omega) * Math.min(1, dt * 4);
        w.turn += w.omega * dt;
        continue;
      }
      load++;
      const sag = w.q / .19, squeeze = Math.max(0, w.q) / .075;
      const firm = 2 * share * Math.sqrt(heavy / .19), damp = firm * (w.rate > 0 ? .46 : .62);
      // The lighter she is, the more the struts look to the hull and not to the wheel: they stiffen
      // under it as it comes down and let go of it as it rises, or a stone would send her up
      _r.copy(_c).sub(com);
      const sinks = -_v.copy(vel).add(_a.crossVectors(spin, _r)).dot(Y);
      const calm = light * firm * CALM * clamp(sinks, -3, 6);
      // past the stop the hull is lifted as fast as the ground comes at it
      const stop = Math.max(0, need - BUMP), back = sinks < 0 ? 1 - .75 * light : 1;
      const strut = Math.max(0, rest * (1 + sag + .55 * squeeze * squeeze) + damp * clamp(w.rate, -3, 4.5) + calm + Math.min(stop, .25) * 420000 * (share / 700) * back);
      if (stop > .02) this.hit = Math.max(this.hit, Math.max(0, w.rate) * .5);
      // which way the ground faces there
      const at = Math.sin(tilt), base = Math.cos(tilt);
      _p.copy(_c).addScaledVector(Y, w.q - before).addScaledVector(_f, RADIUS * at).addScaledVector(Y, -RADIUS * base);
      const cross = (ground.height(_p.x + _axle.x * .17, _p.z + _axle.z * .17) - ground.height(_p.x - _axle.x * .17, _p.z - _axle.z * .17)) / .34;
      _n.copy(_f).multiplyScalar(-at).addScaledVector(Y, base).addScaledVector(_axle, -clamp(cross - _axle.y, -.9, .9) * .8).normalize();
      const press = strut / Math.max(.35, _n.dot(Y));
      w.load += (press - w.load) * Math.min(1, dt * 60);
      down += press;
      w.normal.copy(_n);
      w.point.copy(_p);
      _r.copy(_p).sub(com);
      _v.copy(vel).add(_a.crossVectors(spin, _r));
      _long.copy(_f).addScaledVector(_n, -_f.dot(_n)).normalize();
      _lat.crossVectors(_long, _n);
      const along = _v.dot(_long), across = _v.dot(_lat);
      w.speed = along;
      const loose = ground.grip ? ground.grip(_p.x, _p.z) : 1, mu = loose * hold;
      bite += loose;
      const most = mu * press;
      let fl = pull * (1 + (press / Math.max(rest, 1) - 1) * .6);
      const braking = Math.max(brake * .95, input.hand ? .9 : 0, throttle ? 0 : .055);
      if (braking && (!throttle || brake)) fl += clamp(-along * share * (Math.abs(along) < .4 ? 60 : 18), -most * braking, most * braking);
      let fs = -across * share * (Math.abs(across) < .4 ? 60 : 26);
      const total = Math.hypot(fl, fs), scale = total > most ? most / total : 1;
      const lost = total > most ? 1 - scale : 0;
      short += lost;
      w.slip += (Math.max(lost, Math.min(1, Math.abs(across) / 5)) * Math.min(1, Math.abs(along) / 3 + Math.abs(fl) / Math.max(most, 1)) - w.slip) * Math.min(1, dt * 12);
      fl *= scale; fs *= scale;
      _a.copy(_n).multiplyScalar(press);
      this.push(_r, _a);
      // hold and drive act a little nearer the middle than the ground is: it leans, and seldom goes over
      _r.addScaledVector(Y, .42);
      this.push(_r, _a.copy(_long).multiplyScalar(fl).addScaledVector(_lat, fs));
      const roll = (along + Math.sign(pull) * lost * (2.5 + v * .25) * (Math.abs(pull) > 1 ? 1 : 0)) / RADIUS;
      w.omega += (roll * (input.hand && v > 1 ? .1 : 1) - w.omega) * Math.min(1, dt * 26);
      w.turn += w.omega * dt;
    }
    // (the struts take the blow of coming down, but it is to be heard)
    if (load && this.aloft > .25) this.hit = Math.max(this.hit, -.55 * vel.dot(Y));
    this.grounded = load;
    if (load) this.bite = bite / load;
    this.lost = load ? short / load : 1;

    // the hull on the ground
    let lies = 0;
    for (const [x, y, z, rub] of HULL) {
      _p.set(x, y, z).applyQuaternion(q).add(pos);
      const deep = ground.height(_p.x, _p.z) - _p.y;
      if (!(deep > 0)) continue;
      lies++;
      _r.copy(_p).sub(com);
      _v.copy(vel).add(_a.crossVectors(spin, _r));
      const e = .22, sx = (ground.height(_p.x + e, _p.z) - ground.height(_p.x - e, _p.z)) / (2 * e), sz = (ground.height(_p.x, _p.z + e) - ground.height(_p.x, _p.z - e)) / (2 * e);
      // deep inside something it did not come down onto: a wall, and the way out is back
      const wall = deep > .5 && deep > -_v.y * .1 + .4;
      if (wall) _n.copy(com).sub(_p).setY(0).normalize();
      else _n.set(-clamp(sx, -3, 3), 1, -clamp(sz, -3, 3)).normalize();
      const into = -_v.dot(_n), press = wall ? clamp((into + .35) * 26000, 0, 200000) : clamp(Math.min(deep * _n.y, .3) * 260000 * (into < 0 ? 1 - .65 * light : 1) + into * 15000, 0, 180000);
      if (into > .8) this.hit = Math.max(this.hit, into);
      _a.copy(_n).multiplyScalar(press);
      _v.addScaledVector(_n, into);
      const run = _v.length();
      if (run > .02) _a.addScaledVector(_v, -Math.min(press * rub, run * MASS * 2) / run);
      this.push(_r, _a);
      if (run > .3) this.scrape = Math.max(this.scrape, Math.min(1, run / 6));
    }

    // brushwood and the crowns of trees that lie drag at her
    if (ground.thicket > 0) {
      const run = vel.length();
      if (run > .1) this.push(_r.set(0, 0, 0), _a.copy(vel).multiplyScalar(-MASS * ground.thicket * Math.min(2.6, .5 + .3 * run) / run * Math.min(1, run)));
    }

    // trunks: what is too thick for the way she has on stops her
    for (const t of ground.trunks || []) {
      const dx = t.x - pos.x, dz = t.z - pos.z;
      if (t.gone || dx * dx + dz * dz > 25) continue;
      if (t.given) {
        // its roots are letting go: she has to work for every hand's breadth she leans it over
        t.given += dt;
        const far = (pos.x - t.fromX) * t.way.x + (pos.z - t.fromZ) * t.way.z, into = vel.dot(t.way);
        if (far > LEANS || far < -.2 || t.given > 2.6) { t.gone = true; continue; }
        if (into > 0) {
          _r.copy(t.way).multiplyScalar(HALF.z).addScaledVector(Y, .8).add(pos).sub(com);
          this.push(_r, _a.copy(t.way).multiplyScalar(-MASS * Math.min(15, into * 105 * t.r * (1 - .7 * Math.max(0, far) / LEANS))));
        }
        continue;
      }
      const lx = dx * X.x + dz * X.z, lz = dx * Z.x + dz * Z.z;
      const cx = clamp(lx, -HALF.x, HALF.x), cz = clamp(lz, -HALF.z, HALF.z);
      let ox = lx - cx, oz = lz - cz, d = Math.hypot(ox, oz);
      if (d >= t.r) continue;
      if (d < 1e-4) { if (HALF.x - Math.abs(lx) < HALF.z - Math.abs(lz)) { ox = Math.sign(lx) || 1; oz = 0; } else { ox = 0; oz = Math.sign(lz) || 1; } d = 1; }
      ox /= d; oz /= d;
      _n.copy(X).multiplyScalar(-ox).addScaledVector(Z, -oz).setY(0).normalize();
      _r.copy(X).multiplyScalar(cx).addScaledVector(Z, cz).addScaledVector(Y, .8).add(pos).sub(com);
      _v.copy(vel).add(_a.crossVectors(spin, _r));
      const into = -_v.dot(_n);
      if (t.plant) {
        const push = throttle * ahead >= 0 && Math.abs(throttle) > .3 && into > -.4;
        t.leant = push ? (t.leant ?? 0) + dt : 0;
        if ((into > .3 || push) && gives(t.r, MASS, Math.max(0, into), t.leant)) {
          // it goes, and takes some of the way with it
          t.given = dt; t.speed = Math.max(into, .6); (t.way ??= new Vector3()).copy(_n).negate();
          t.gone = t.r < THIN || into > CAR_SHEARS;
          t.fromX = pos.x; t.fromZ = pos.z;
          const lost = into > 0 ? into - speedAfter(t.r, MASS, into) : 0;
          vel.addScaledVector(_n, lost);
          spin.addScaledVector(_a.crossVectors(_r, _n), clamp(lost * .10, 0, .5) / Math.max(1, _r.length()));
          if (t.r >= THIN) this.hit = Math.max(this.hit, 1 + lost * 1.4);
          continue;
        }
      }
      if (into > .6) { this.hit = Math.max(this.hit, into); if (!(t.struck > into)) { t.struck = into; (t.way ??= new Vector3()).copy(_n).negate(); } }
      // half a metre of bumper and bonnet takes up the blow, whatever the speed
      if (into > 0) vel.addScaledVector(_n, into * Math.min(1, dt * 42));
      this.push(_r, _a.copy(_n).multiplyScalar(clamp((t.r - (d === 1 ? 0 : d)) * 90000 + into * 26000, 0, 240000)));
    }

    // water: a sealed hull, so it swims
    this.afloat = 0;
    this.wading = 0;
    if (ground.water) {
      const level = ground.water(pos.x, pos.z);
      if (level > pos.y - .2) {
        const tiltX = ground.waterTilt?.x || 0, tiltZ = ground.waterTilt?.z || 0;
        let sunk = 0;
        for (const x of [-1.05, 1.05]) for (const z of [-2.5, 0, 2.5]) {
          _p.set(x, .52, z).applyQuaternion(q).add(pos);
          const deep = clamp(level + tiltX * (_p.x - pos.x) + tiltZ * (_p.z - pos.z) - _p.y, 0, 1.3);
          if (!deep) continue;
          sunk += deep;
          _r.copy(_p).sub(com);
          _v.copy(vel).add(_a.crossVectors(spin, _r));
          _a.copy(up).multiplyScalar(MASS * g / 6 * deep / .30).addScaledVector(up, -_v.dot(up) * MASS / 6 * 2.2 * Math.min(1, deep * 2));
          this.push(_r, _a);
        }
        this.wading = Math.max(0, level - pos.y);
        this.afloat = load < 3 && sunk > .6 ? 1 : 0;
        const wet = Math.min(1, sunk / 2);
        // it pushes water aside all the way up its nose; the lugs paddle
        _force.addScaledVector(vel, -MASS * wet * (.35 + .16 * vel.length()));
        spin.multiplyScalar(1 - Math.min(.5, dt * 1.6 * wet));
        if (this.afloat) {
          const want = throttle * (input.boost ? 4.2 : 3);
          _force.addScaledVector(Z, -MASS * clamp(want + Z.dot(vel), -1.1, 1.1) * wet);
          _torque.addScaledVector(up, (-this.steer * .5 * (throttle ? 1 : .4) - spin.dot(up)) * INERTIA.y * 1.4 * wet);
        }
      }
    }

    // the drive holds the line the wheels point along, and the hull level in the air
    if (load > 2 && !this.afloat) {
      // (and swings the nose back to where it is going when it slides)
      const slide = v > 3 ? Math.atan2(vel.dot(X), Math.max(1, v)) : 0;
      _torque.addScaledVector(Y, clamp(-bend * ahead - 1.5 * clamp(slide, -.6, .6) - spin.dot(Y), -1.1, 1.1) * INERTIA.y * 3.2 * Math.min(1, load / 5));
    } else if (!load && !this.afloat) {
      // (once she is over, or lies on something, the motors are not strong enough for it: the hoist has to come)
      if (lies || Y.dot(up) < 0) _torque.addScaledVector(_a.crossVectors(Y, up), MASS * 1.1).addScaledVector(spin, -MASS * .55);
      else this.level(dt, X, Y, Z, throttle);
    }
    _force.addScaledVector(vel, -MASS * (.0022 * vel.length()));

    vel.addScaledVector(_force, dt / MASS);
    // angular: in the hull's own axes, where its inertia is plain
    _q.copy(q).invert();
    _torque.applyQuaternion(_q);
    _torque.set(_torque.x / INERTIA.x, _torque.y / INERTIA.y, _torque.z / INERTIA.z).applyQuaternion(q);
    spin.addScaledVector(_torque, dt).multiplyScalar(1 - dt * .25);
    if (spin.lengthSq() > 25) spin.setLength(5);
    com.addScaledVector(vel, dt);
    const turn = spin.length() * dt;
    if (turn > 1e-9) q.premultiply(_q.setFromAxisAngle(_a.copy(spin).normalize(), turn)).normalize();
    pos.copy(com).sub(_a.copy(COM).applyQuaternion(q));
    if (down) this.load = down;
  }

  /**
   * Off the ground the six motors turn her against their wheels: the belly to the land she will come down on,
   * the nose up or down with the pedals and round with the wheel.
   */
  level(dt, X, Y, Z, throttle) {
    const { ground, input, up, facing, position: pos, velocity: vel, spin } = this, heavy = this.gravity + this.press;
    this.looks = (this.looks ?? 0) - dt;
    if (this.looks <= 0) {
      this.looks = .08;
      const here = ground.height(pos.x, pos.z), sinks = vel.dot(up), far = clamp((sinks + Math.sqrt(sinks * sinks + 2 * heavy * Math.max(0, pos.y - here))) / heavy, 0, 1.6);
      const x = pos.x + vel.x * far, z = pos.z + vel.z * far, e = 1.6;
      facing.set((ground.height(x - e, z) - ground.height(x + e, z)) / (2 * e), 1, (ground.height(x, z - e) - ground.height(x, z + e)) / (2 * e));
      const steep = Math.hypot(facing.x, facing.z); if (steep > .7) { facing.x *= .7 / steep; facing.z *= .7 / steep; }
      facing.normalize();
    }
    const k = smooth(0, .5, 1 - this.gravity / EARTH), turns = TURNS[0] + (TURNS[1] - TURNS[0]) * k, damps = DAMPS[0] + (DAMPS[1] - DAMPS[0]) * k;
    // (a hop is over before the driver could mean anything by it)
    const means = smooth(.15, .5, this.aloft);
    _a.copy(up).lerp(facing, .75).addScaledVector(Z, (throttle < 0 ? -.30 * throttle : -.07 * throttle) * means).normalize();
    _n.crossVectors(Y, _a);
    const off = Math.asin(clamp(_n.length(), 0, 1)); if (Y.dot(_a) < 0) _n.setLength(Math.PI / 2); else if (off > 1e-6) _n.setLength(off);
    _p.copy(X).multiplyScalar((_n.dot(X) * turns - spin.dot(X) * damps) * INERTIA.x)
      .addScaledVector(Z, (_n.dot(Z) * turns - spin.dot(Z) * damps) * INERTIA.z)
      .addScaledVector(Y, (-input.steer * .8 * means - spin.dot(Y)) * 1.6 * INERTIA.y);
    _torque.add(_p);
  }

  push(at, force) {
    _force.add(force);
    _torque.add(_b.crossVectors(at, force));
  }

  /** How far it leans over, radians: 0 upright. */
  get lean() { return Math.acos(clamp(_a.set(0, 1, 0).applyQuaternion(this.quaternion).dot(this.up), -1, 1)); }

  takeHit() { const h = this.hit; this.hit = 0; return h; }
}
const _x = new Vector3(), _y = new Vector3(), _z = new Vector3(), _com = new Vector3();
const _overs = new Float64Array(9);
