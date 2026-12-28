// How ARGALI finds its own way to somebody: it thinks through a few bends it could
// take from here, each held until the nose points where it should and then left,
// drives the one that is easiest to roll over, and backs off when it is stopped.
const BENDS = [0, -.025, .025, -.055, .055, -.09, .09, -.14, .14];   // one over the radius, metres
const STEP = 1.25, STEPS = 12, FULL = .156;                          // how it looks ahead; the tightest bend there is
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class Pilot {
  constructor() { this.begin(); }

  begin() { this.best = Infinity; this.idle = 0; this.back = 0; this.tries = 0; this.wait = 0; this.pick = 0; this.ease = 1; this.room = 99; this.done = false; this.lost = false; }

  /** Turns `chassis.input` towards (x, z) of its patch; `within`: how near is near enough. */
  steer(dt, chassis, ground, x, z, within = 5) {
    const { input, position: at, quaternion: q } = chassis, dx = x - at.x, dz = z - at.z, far = Math.hypot(dx, dz);
    input.boost = false; input.hand = false; input.brake = 0;
    if (far < within) { this.done = true; input.throttle = 0; input.steer = 0; input.brake = 1; input.hand = Math.abs(chassis.speed) < .6; return; }
    // facing: yaw 0 looks along -z, and turns towards +x as it grows here
    const fx = -2 * (q.x * q.z + q.w * q.y), fz = -(1 - 2 * (q.x * q.x + q.y * q.y)), yaw = Math.atan2(fx, -fz);
    const want = wrap(Math.atan2(dx, -dz) - yaw);
    if (far < this.best - .6) { this.best = far; this.idle = 0; } else this.idle += dt;
    if (this.back > 0) {
      this.back -= dt;
      input.throttle = -.7; input.steer = -Math.sign(want || 1) * .9;
      if (this.back <= 0) { this.idle = 0; this.best = far; }
      return;
    }
    if (this.idle > 3.5) {
      this.tries++;
      if (this.tries > 4) { this.lost = true; input.throttle = 0; input.brake = 1; return; }
      this.back = 1.6 + .4 * this.tries;
      return;
    }
    this.wait -= dt;
    if (this.wait <= 0) {
      this.wait = .12;
      let least = Infinity;
      for (const bend of BENDS) {
        let cost = Math.abs(bend - this.pick) * 9, a = yaw, px = at.x, pz = at.z, h = at.y, worst = 0, free = 99;
        for (let i = 1; i <= STEPS && (i - 1) * STEP < far; i++) {
          const aim = wrap(Math.atan2(x - px, -(z - pz)) - a);
          // past the first steps it straightens out as soon as it looks the right way
          if (i <= 3 || Math.sign(aim) === Math.sign(bend)) a += bend * STEP;
          const sx = Math.sin(a), sz = -Math.cos(a), d = i * STEP;
          px += sx * STEP; pz += sz * STEP;
          const y = ground.height(px, pz), left = ground.height(px + sz * 1.35, pz - sx * 1.35), right = ground.height(px - sz * 1.35, pz + sx * 1.35);
          const climb = (y - h) / STEP, lean = Math.abs(left - right) / 2.7;
          worst = Math.max(worst, Math.abs(climb) + (climb < 0 ? .1 : 0), lean * 1.25);
          const deep = ground.water(px, pz) - y; if (deep > .5) cost += (deep > 1.4 ? 5 : 1.2) / Math.sqrt(d);
          h = y;
          if (ground.shipContact?.occupied(px, y, pz, 2.1, 3.05)) {
            cost += 12 + 45 / d;
            free = Math.min(free, d);
            break;
          }
          for (const t of ground.trunks) {
            if (t.given) continue;
            const gap = Math.hypot(px - t.x, pz - t.z) - t.r; if (gap > 2.8) continue;
            cost += (2.8 - gap) * (gap < 2.05 ? 14 : 1.5) / Math.max(d, 3); if (gap < 2.05) free = Math.min(free, d);
          }
        }
        cost += Math.abs(wrap(Math.atan2(x - px, -(z - pz)) - a)) * 2.4 + Math.max(0, Math.hypot(x - px, z - pz) - Math.max(0, far - STEP * STEPS)) * .12;
        cost += Math.max(0, worst - .35) * 7 + Math.max(0, worst - .8) * 30;
        if (cost < least) { least = cost; this.pick = bend; this.ease = clamp(1.25 - worst * 1.1, .25, 1); this.room = free; }
      }
    }
    input.steer += (clamp(this.pick / FULL * (1 + Math.max(0, Math.abs(chassis.speed) - 6) * .2), -1, 1) - input.steer) * Math.min(1, dt * 7);
    const pace = Math.min(10.5 * this.ease * (1 - .62 * Math.min(1, Math.abs(this.pick) / .12)), 1.6 + (far - within) * .55, 1.1 + Math.sqrt(Math.max(0, (this.room - 3.2) * 4.5)));
    input.throttle = clamp((pace - chassis.speed) * .5, -.4, 1);
    if (chassis.speed > pace + .8) { input.throttle = 0; input.brake = clamp((chassis.speed - pace) * .3, 0, 1); }
  }
}
