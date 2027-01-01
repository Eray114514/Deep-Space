// The look at somebody who goes fast over a mountain: from behind and a little above, along the
// way they go, down a cliff as well as over a meadow; or out of their own eyes. It knows of no
// bicycle: whoever rides, slides or drives tells it where they are, how fast they go, which way
// is up for them, whether they are off the ground, and where they will come down.
//
// Off the ground it stays where it was: behind them, as far off and as wide open as they rode. A
// mountain is all hops, and a look that goes somewhere at each of them is a look nobody can ride
// by. Over the length of a flight it only turns from how they went up to how the ground lies where
// they come down. Off a real cliff, with nothing under them for ten metres and more, it looks
// further down and opens as they fall, and still it is behind them.
// Metres and seconds, y up. It gives a place, a way to look, how wide, and how much is smeared.
import * as THREE from '../../../vendor/three.core.js';

const { clamp, lerp } = THREE.MathUtils, { abs, asin, atan2, cos, exp, hypot, max, min, sin, sign, PI } = Math;
const V = THREE.Vector3, Q = THREE.Quaternion, X = new V(1, 0, 0), Y = new V(0, 1, 0), Z = new V(0, 0, 1);
const smooth = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const damp = (a, b, rate, dt) => b + (a - b) * exp(-rate * dt), round = (a) => atan2(sin(a), cos(a));

/** Follows without ever starting or stopping at once; `v` may be pushed. */
class Glide {
  constructor(x = 0) { this.x = x; this.v = 0; }
  to(target, w, dt, z = 1) { for (let left = dt; left > 1e-6; left -= .008) { const h = min(left, .008); this.v += (w * w * (target - this.x) - 2 * z * w * this.v) * h; this.x += this.v * h; } return this.x; }
  set(x) { this.x = x; this.v = 0; return this; }
}

/**
 * What may be different for whoever is followed.
 * far, tall: how far behind at a walk, and how high the middle of them is over where `position` says; near: the share of that kept at full speed;
 * over: how high it looks down on them, in radians, slow and fast; low: where in the picture they are, below the middle;
 * wide: the height of the picture in degrees, slow and fast; quick: the speed that does two thirds of all that is to be done;
 * Where little pulls (who.gravity) it hangs further off and higher, and takes its time to come back; where much does it is low, near and heavy.
 * open: how many degrees wider it is as they fall down a cliff.
 */
export const RIDING = { far: 3.8, near: .66, tall: .10, over: [.25, .065], low: [.10, .15], wide: [54, 87], quick: 15, fast: 36, clear: .42, open: 9 };

const _a = new V(), _b = new V(), _c = new V(), _d = new V(), _n = new V(), _q = new Q(), _r = new Q(), _level = new Q();
const facing = (yaw, pitch, out) => out.set(-sin(yaw) * cos(pitch), sin(pitch), -cos(yaw) * cos(pitch));
const turned = (yaw, pitch, roll, out) => out.setFromAxisAngle(Y, yaw).multiply(_q.setFromAxisAngle(X, pitch)).multiply(_q.setFromAxisAngle(Z, roll));

export class Chase {
  constructor(how = {}) {
    this.how = { ...RIDING, ...how };
    this.shaking = 1; this.widening = 1; this.smearing = 1;          // how strongly it shakes, opens and smears: 0 is not at all
    this.position = new V(); this.quaternion = new Q(); this.fov = this.how.wide[0]; this.smear = 0; this.rush = 0;
    this.base = new V(); this.flow = new V(); this.yaw = new Glide(); this.path = new Glide(); this.open = new Glide(this.fov); this.away = new Glide(); this.kick = new Glide(); this.lead = new Glide(); this.roll = new Glide(); this.over = new Glide(); this.crane = new Glide(); this.plunge = new Glide();
    this.deep = 0; this.held = 0; this.calm = 1; this.left = new V();
    this.turnYaw = this.turnPitch = 0; this.rest = 9; this.zoom = this.zoomTo = 1; this.heading = 0; this.spin = 0; this.time = 0; this.share = 1; this.push = new V(); this.wasAloft = false; this.aloftFor = 0;
    this.first = false; this.inside = new Glide(); this.head = new Q(); this.fresh = true;
  }

  /** Turned by hand, in radians; it comes back by itself when it has been let be. */
  look(yaw, pitch) { this.turnYaw = this.first ? clamp(this.turnYaw + yaw, -1.7, 1.7) : round(this.turnYaw + yaw); this.turnPitch = clamp(this.turnPitch + pitch, -1.15, .75); this.rest = 0; }
  /** Nearer or further, by `delta` pixels of the wheel. */
  stretch(delta) { this.zoomTo = clamp(this.zoomTo * exp(clamp(delta, -240, 240) * .0012), .55, 2.6); }
  toggle(on = !this.first) { this.first = on; this.turnYaw = this.turnPitch = 0; this.rest = 9; return on; }
  /** Somewhere else at once: nothing of what was is kept. */
  cut() { this.fresh = true; }
  /** Told in another frame from now on: what `place` and `way` do to a place and a direction; `yaw`: how far that turned it. */
  carry(place, way, yaw = 0) { place(this.position); place(this.base); place(this.left); for (const v of [this.flow, this.push]) way(v); this.yaw.x += yaw; this.heading += yaw; }

  /**
   * who: { position, velocity, up, aloft, left: seconds till they are down, lands: where, or null, hit: how hard they just came down (once), rough: 0..1, urge: 0..1 how hard they are pushed, gravity: m/s2,
   *        head: { position, quaternion } the eyes, for looking out of them }
   * ground: { height(x, z), clear(from, to): the share of that way which is free of trees and stones, if there are any }
   */
  update(dt, who, ground) {
    const { how } = this, { position: at, velocity: vel, aloft } = who, now = this.fresh; this.fresh = false; this.time += dt;
    // (stopped dead by a wall, they do not take the picture with them)
    const g = who.gravity ?? 9.8, light = smooth(g, 7.4, 1.8), heavy = smooth(g, 10, 15), speed = vel.length(), level = hypot(vel.x, vel.z), swift = min(1, (1 - exp(-max(0, speed - 1) / how.quick)) * 1.13), fast = this.fast = now ? swift : clamp(swift, this.fast - 2.4 * dt, this.fast + 4 * dt), left = aloft ? who.left ?? 1 : 9;

    // Which way they go, and how that turns: it looks to where a bend comes out
    const goes = level > .8 ? atan2(-vel.x, -vel.z) : who.up && speed < .8 && who.facing !== undefined ? who.facing : this.heading, swing = round(goes - this.heading); this.heading += swing * (now ? 1 : 1 - exp(-20 * dt));
    this.spin = now ? 0 : damp(this.spin, clamp(swing * 20 * (1 - exp(-20 * dt)) / max(20 * dt, 1e-3), -2.4, 2.4), aloft ? 1.2 : 7, dt);
    const slope = speed > .8 ? asin(clamp(vel.y / speed, -1, 1)) : 0;
    if (now) { this.yaw.set(this.heading); this.path.set(slope); this.base.copy(at); this.flow.copy(vel); for (const g of [this.away, this.kick, this.lead, this.roll, this.crane, this.plunge, this.over]) g.set(0); this.inside.set(+this.first); this.push.set(0, 0, 0); this.wasAloft = false; this.aloftFor = 0; this.deep = 0; }
    this.yaw.to(this.yaw.x + round(this.heading - this.yaw.x), lerp(3.0, 5.2, smooth(speed, 1, 14)) * (1 - .36 * light + .12 * heavy), dt);

    // An edge ahead: how far off it is, and how deep it goes down behind it
    const dx = -sin(this.heading), dz = -cos(this.heading); let brink = 0;
    if (!aloft && level > 2) { const step = 1.3, last = level * 1.15 + 3; let h = ground.height(at.x, at.z); for (let s = step; s < last; s += step) { const y = ground.height(at.x + dx * s, at.z + dz * s); if (h - y > step * 1.7) { const foot = min(y, ground.height(at.x + dx * (s + 3), at.z + dz * (s + 3))); brink = smooth(h - foot, 7, 18) * smooth(s / level, 1.25, .55); break; } h = y; } }
    if (aloft) brink = this.deep * smooth(left, .2, 1.2); const crane = this.crane.to(brink, brink > this.crane.x ? 3.6 : 2.6, dt);

    // In the air: how far along they are, and whether it is a cliff they went off. A slope may fall
    // away for thirty metres and is none: what counts is how far the ground lies under the line from
    // where they left it to where they come down.
    if (aloft && !this.wasAloft) { this.aloftFor = 0; this.deep = 0; this.held = min(this.path.x + this.path.v * .12, .10); this.left.copy(at); } this.wasAloft = !!aloft;
    if (aloft) { this.aloftFor += dt; if (who.lands && this.aloftFor < .3) this.deep = max(this.deep, smooth(this.#hollow(at, who.lands, ground), 7, 18)); }
    const gone = this.aloftFor, along = aloft ? smooth(gone / max(.1, gone + left), 0, 1) : 0, deep = aloft ? this.deep * smooth(gone, .1, .7) : 0;
    const plunge = this.plunge.to(deep * smooth(-vel.y, 3, 19) * smooth(left, .1, .7), 3.2, dt);
    const lead = this.lead.to(clamp(this.spin * .30, -.34, .34), 3.6, dt), roll = this.roll.to(clamp(this.spin * level * .0062, -.13, .13), 3.4, dt);

    // It goes with them on a spring
    const w = lerp(8.5, 5.4, light) + 2 * heavy; if (now) this.base.copy(at); else for (let rest = dt; rest > 1e-6; rest -= .008) { const h = min(rest, .008); _a.copy(at).addScaledVector(vel, h - rest); const f = this.flow, b = this.base; f.addScaledVector(_c.subVectors(_a, b), w * w * h).addScaledVector(_c.subVectors(f, vel), -2 * w * h); b.addScaledVector(f, h); }
    // a landing is felt: the picture sinks, and comes up again
    if (who.hit > 1.5) { const felt = min(who.hit - 1.5, 12.5) * (1 - .35 * light + .7 * heavy); this.kick.v -= felt * .11 * (1 - .25 * light); this.open.v -= felt * 2.2 * this.widening; } const kick = this.kick.to(0, lerp(13, 6.5, light), dt, .46 + .14 * light + .12 * heavy);

    // Along the slope they ride, as steep as that is; in the air over from that to how it lies where they come down
    // (near the top of a climb it is already looked over the edge of it)
    const on = 2.5 + level * .6, next = aloft ? slope : atan2(ground.height(at.x + dx * on, at.z + dz * on) - ground.height(at.x, at.z), on), rides = slope > .2 && next < slope ? lerp(slope, next, .75 * smooth(slope, .2, .6)) : slope;
    // (however the spot they come down on is tilted, a way down is looked at downwards)
    let lies = this.held; if (aloft && who.lands) { const falls = atan2(who.lands.y + 1 - this.left.y, max(3, hypot(who.lands.x - this.left.x, who.lands.z - this.left.z))); lies = lerp(this.#lie(who.lands, dx, dz, ground), falls, .5); if (falls < 0) lies = min(lies, falls * .6); }
    const wantPath = aloft ? lerp(this.held, max(lies, -.62), along) - .26 * plunge : rides, quick = lerp(3.4, 6.2, smooth(speed, 8, 26)) * (aloft ? .8 : 1);
    const path = this.path.to(clamp(wantPath, -1.52, 1.15), quick, dt);
    this.rest += dt; if (this.rest > 1.5) { const back = 1 - exp(-1.9 * smooth(this.rest, 1.5, 2.6) * dt); this.turnYaw -= this.turnYaw * back; this.turnPitch -= this.turnPitch * back; }
    this.zoom = damp(this.zoom, this.zoomTo, 11, dt);
    // (who stands still among tall flowers would have one against the lens: it looks over them then, and comes down as they go)
    const stands = aloft ? this.looks || 0 : smooth(speed, 6, 1.5); this.looks = now ? stands : damp(this.looks || 0, stands, 2, dt);
    const over = .17 * this.looks + (lerp(how.over[0], how.over[1], fast) + .055 * light) * (1 - .3 * heavy) + .16 * this.over.x + .22 * crane, pitch = path - over + this.turnPitch, yaw = this.yaw.x + this.turnYaw, far = this.zoom * how.far * lerp(1, how.near, fast) * (1 + .24 * light - .09 * heavy) * (1 + .12 * crane + .10 * plunge);
    const focus = _b.copy(this.base).addScaledVector(Y, how.tall + kick).clone(), eye = this.position; facing(yaw, pitch, _a); eye.copy(focus).addScaledVector(_a, -far);
    // A trunk they brush past would fill the picture a moment later: it swings wide of it before that
    let left_ = 0, right_ = 0; const bx = eye.x - focus.x, bz = eye.z - focus.z, long = max(.5, hypot(bx, bz)), went = this.went ||= []; if (ground.trunks) for (const { x, z, r, gone } of ground.trunks) {
      const u = x - focus.x, v = z - focus.z, s = (u * bx + v * bz) / long, l = (v * bx - u * bz) / long; if (gone || s < -3.2 || s > long + 1 || abs(l) > r + 2.6) continue;
      // (on which side of it they went is settled as they pass: in a bend the line to them sweeps across it)
      let by = went.find((w) => abs(w.x - x) + abs(w.z - z) < .4); if (!by) { went.unshift(by = { x, z, side: 0 }); if (went.length > 24) went.pop(); } if (s < .3 || !by.side) by.side = l > 0 ? 1 : -1;
      const need = r + .55 - l * by.side; if (need <= 0) continue;
      const goes_ = min(3, need / clamp(s / long, .5, 1)) * smooth(s, -3.2, -.4); if (by.side > 0) left_ = max(left_, goes_); else right_ = max(right_, goes_);
    }
    const wants = this.wants = now ? right_ - left_ : damp(this.wants || 0, right_ - left_, left_ || right_ ? 22 : 9, dt), dodge = this.dodge ||= new Glide(); if (now) dodge.set(wants); const wide_ = dodge.to(wants, left_ || right_ ? 10 : 3.6, dt); eye.x -= bz / long * wide_; eye.z += bx / long * wide_;

    // Never in the ground, nor with the ground between: it is pushed out square to it, and looks over what stands behind
    let hid = 0; for (let k = 1; k <= 6; k++) { _a.lerpVectors(focus, eye, k / 6); const d = this.#off(_a, ground); hid = max(hid, how.clear * (.35 + .65 * k / 6) - d); }
    this.over.to(clamp(hid * 1.4, 0, 3.2), hid > this.over.x / 1.4 ? 9 : 2.6, dt);
    const spot = this.spot ||= new V(); spot.copy(eye); for (let k = 0; k < 4; k++) { const d = this.#off(spot, ground), much = how.clear - d; if (much > 0) spot.addScaledVector(_n, much * .9); } _a.subVectors(spot, eye); if (_a.length() > 6) _a.setLength(6);
    const shoves = this.shoves ||= new V(), quicker = _a.lengthSq() > this.push.lengthSq() ? 19 : 6; if (now) { this.push.copy(_a); shoves.set(0, 0, 0); } else for (let rest = dt; rest > 1e-6; rest -= .008) { const h = min(rest, .008); shoves.addScaledVector(_a, quicker * quicker * h).addScaledVector(this.push, -quicker * quicker * h).multiplyScalar(1 / (1 + 2 * quicker * h)); this.push.addScaledVector(shoves, h); } eye.add(this.push);
    // (a sheer wall cannot be looked over: it comes in before that, toward them)
    let rock = 1; for (let k = 1; k <= 10; k++) { _a.lerpVectors(focus, eye, k / 10); if (ground.height(_a.x, _a.z) > _a.y + 1.6) { rock = (k - 1) / 10; break; } } if (rock < this.share) this.share = max(rock, this.share - (ground.height(eye.x, eye.z) > eye.y ? 6 : 1.2) * dt);
    const free = min(rock, ground.clear ? ground.clear(focus, eye) : 1); this.share = now ? free : free < this.share ? damp(this.share, free, rock < 1 ? 3.5 : 16, dt) : damp(this.share, free, 2.4, dt); if (this.share < .999) eye.lerp(focus, 1 - max(.22, this.share)); for (let k = 0; k < 2; k++) { const much = .17 - this.#off(eye, ground); if (much > 0) { _n.multiplyScalar(min(much, now ? .5 : 7 * dt)); eye.add(_n); this.push.add(_n); } }

    // It looks past them to where they go; but they are always in the picture
    const tilt = lerp(how.low[0], how.low[1], fast) * (1 - .35 * plunge) * (1 - .35 * crane), half = this.fov * PI / 360, wide = Math.atan(Math.tan(half) * 1.6); let see = pitch + tilt; _a.subVectors(focus.copy(at).addScaledVector(Y, how.tall), eye); const ahead_ = -_a.x * sin(yaw) - _a.z * cos(yaw), toYaw = atan2(-_a.x * cos(yaw) + _a.z * sin(yaw), max(.3, hypot(ahead_, _a.y))), to = atan2(_a.y, ahead_), off = to - see, most = half * .62; if (abs(off) > most) see += (off - sign(off) * most) * smooth(abs(off), most, most * 1.25);
    const sideways = clamp(abs(toYaw) > wide * .5 ? toYaw - sign(toYaw) * wide * .5 : 0, -1.2, 1.2), aim = this.aim ||= new Glide(see), turn = this.turn ||= new Glide(sideways); if (now) { aim.set(see); turn.set(sideways); } aim.to(see, 15, dt); turn.to(sideways, 12, dt);
    // what the ground does to it: fine and small, and nothing of it slow enough to sway
    const t = this.time, much = this.shaking * (aloft ? .0012 * smooth(speed, 20, 45) : (.0010 + .0030 * (who.rough || 0)) * smooth(speed, 6, 32) + .004 * abs(kick)) , sh = (f, k) => (sin(t * f + k) + .6 * sin(t * f * 1.73 + k * 2.1)) * much;
    turned(yaw + turn.x + lead + sh(41, 0), aim.x + sh(47, 2), roll * -1 + sh(37, 4) * .7, this.quaternion);

    const open = lerp(how.wide[0], how.wide[1], fast) + 5 * (who.urge || 0) * smooth(speed, 4, 16) + how.open * plunge; this.fov = this.open.to(lerp(how.wide[0] + 4, min(open, 104), this.widening), 5.2, dt, .9);
    if (now) this.fov = this.open.set(open).x;
    this.rush = max(smooth(speed, 9, how.fast), plunge); this.smear = this.smearing * smooth(speed, 9, how.fast);

    // Out of their own eyes: the head as it is held, but steadier than any head
    const { head } = who; if (!head) return; const k0 = now ? this.inside.set(+this.first).x : clamp(this.inside.to(+this.first, 8, dt), 0, 1), k = k0 * k0 * (3 - 2 * k0); if (now) this.head.copy(head.quaternion);
    const calm = _r.copy(head.quaternion), firm = this.calm = now ? +!aloft : damp(this.calm, aloft && this.aloftFor > .35 ? 0 : 1, 7, dt); if (firm > .002) { const ahead = _a.set(0, 0, -1).applyQuaternion(calm), yaw1 = atan2(-ahead.x, -ahead.z), pitch1 = asin(clamp(ahead.y, -1, 1)); turned(lerp(yaw1, yaw1 + round(this.yaw.x - yaw1), .55 * firm), lerp(pitch1, aim.x + .02, .55 * firm), roll * -1.6, _level); calm.slerp(_level, firm); }
    this.head.slerp(calm, now ? 1 : 1 - exp(-(aloft ? 24 : 15) * dt)); if (k < .002) return;
    _r.copy(this.head).multiply(_q.setFromAxisAngle(Y, this.turnYaw)).multiply(new Q().setFromAxisAngle(X, this.turnPitch - .16 * (head.seated || 0))); eye.lerp(head.position, k).addScaledVector(Y, .3 * sin(PI * k) ** 2); this.quaternion.slerp(_r, k); this.fov = lerp(this.fov, lerp(78, 96, fast * this.widening), k); this.smear *= 1 - .3 * k;
  }

  /** How far the ground is, at the most, under the line from where they leave it to where they come down. */
  #hollow(at, lands, { height }) { let most = 0; for (let k = .15; k < .9; k += .14) most = max(most, lerp(at.y - 1, lands.y, k) - height(lerp(at.x, lands.x, k), lerp(at.z, lands.z, k))); return most; }
  /** How the ground lies where they come down, along their way. */
  #lie(p, dx, dz, { height }) { return clamp(atan2(height(p.x + dx * 2, p.z + dz * 2) - height(p.x - dx, p.z - dz), 3), -.9, .5); }
  /** How far a place is from the ground, square to it; `_n` is how the ground lies there. */
  #off(p, { height }) {
    const e = .5, { x, y, z } = p, h = height(x, z), a = height(x - e, z), b = height(x + e, z), c = height(x, z - e), d = height(x, z + e); _n.set(a - b, 2 * e, c - d).normalize(); const flat = (y - h) * _n.y;
    // (over an edge there is no such way of lying: there it is how near the top of it is)
    const broken = smooth(max(abs(a + b - 2 * h), abs(c + d - 2 * h)), .7, 1.8); if (!broken) return flat; const top = max(a, b, c, d); _n.lerp(Y, broken).normalize(); return lerp(flat, min(y - h, y > top ? hypot(e, y - top) : y - top), broken);
  }
}
