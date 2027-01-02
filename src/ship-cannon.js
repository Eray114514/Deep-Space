// The ship's gun. It clears a way among the rocks of a ring: two rails in the shoulders of the
// hull, by turns. This file keeps the slugs on their way and sees to what comes of one that
// strikes; ring-shots.js says what it does to a rock, cannon-fx.js draws it.
import * as THREE from 'three';
import { rumble } from './gamepad.js';
import { CannonFx, KIND } from './cannon-fx.js';
import { HEFT, lots } from './ring-shots.js';

export const GUN = {
  every: .17,                        // seconds from one slug to the next
  speed: 1500, reach: 4200,          // metres a second, metres
  settle: 210,                       // metres until a slug is on the line that the pilot looks along
  muzzle: [7.2, -.06, -7.7],         // in the ship's frame, and the same on the other side
};
const SOUNDS = ['cannon_shot', 'rock_crack', 'rock_thud', 'rock_rubble'];
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const _at = new THREE.Vector3(), _go = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();

export class ShipCannon {
  constructor(scene, audio, felt) {
    this.audio = audio; this.felt = felt; this.fx = new CannonFx(scene);
    this.slugs = []; this.body = null; this.wait = 0; this.side = 1; this.count = 0; this.lot = lots(0x5eed);
    this.was = new THREE.Vector3(); this.since = {}; this.time = 0; this.warm = false; this.held = false;
    this.events = [];                // what was struck this frame
  }

  get flying() { return this.slugs.length; }

  // Long before the first shot: the sounds are made and the program is there to be compiled.
  prepare() {
    if (!this.warm && this.audio.sfx) { this.warm = true; this.audio.sfx.prewarm?.(SOUNDS); }
    return this.fx.build();
  }

  /**
   * Once a frame, when everything stands where it will be drawn. `body` is the world that the ship
   * goes along with, `among` what ring-encounter.js knows of the ring she is in, `dir` the line
   * that the pilot looks along, `soil` the light that the dust of the ground throws back.
   */
  update(dt, { trigger = false, blocked = null, body, among = null, ship, nav, dir, inside = false, right, gain = 1, soil = null }) {
    this.events.length = 0; this.time += dt;
    if (among) body = among.body;
    if (body !== this.body) { this.slugs.length = 0; this.fx.clear(); this.body = body; this.fresh = true; }
    if (!body) { this.fx.update(dt, { eye: nav.pos, gain }); return; }
    _a.copy(nav.pos).add(ship.position);
    const at = body.worldPositionToLocal(_a, _at), jump = this.fresh || !(dt > 0) || at.distanceTo(this.was) > 6000 * dt + 1;
    const go = _go.subVectors(at, this.was).multiplyScalar(jump ? 0 : 1 / dt);      // how the ship goes through that world
    this.was.copy(at); this.fresh = false;
    if (soil && this.slugs.length) soil(this.fx.uniforms.uSoil.value, body);
    if (dt > 0) this.#fly(dt, body, among, { ship, inside, right, nav });
    this.wait -= dt; this.held = false;
    if (trigger && dt > 0) {
      if (this.wait <= 0) {
        this.held = !!blocked?.();
        if (this.held) this.wait = .2;
        else { this.#fire(body, at, go, { ship, nav, dir, inside }); this.wait = Math.max(0, this.wait + GUN.every); }
      }
    } else this.wait = Math.max(this.wait, 0);
    this.fx.update(dt, { eye: nav.pos, gain });
  }

  #fire(body, at, go, { ship, nav, dir, inside }) {
    const { fx, side } = this, lot = this.lot();
    this.side = -side; this.count++;
    fx.stand(body, at);
    // the muzzle, and the place abreast of it on the line from the eye
    const muzzle = _a.set(GUN.muzzle[0] * side, GUN.muzzle[1], GUN.muzzle[2]).applyQuaternion(ship.quaternion).add(ship.position);
    const ahead = muzzle.dot(dir), line = _d.copy(dir).multiplyScalar(ahead), off = body.worldOffsetToLocal(muzzle.clone().sub(line), new THREE.Vector3());
    const from = body.worldPositionToLocal(line.add(nav.pos), new THREE.Vector3()), way = body.worldOffsetToLocal(dir, new THREE.Vector3()).normalize();
    const speed = GUN.speed + Math.max(0, go.dot(way)), life = GUN.reach / GUN.speed;
    const mark = fx.throw(KIND.slug, { from, go: _a.copy(way).multiplyScalar(speed), size: .17, life, lot, side: off, hold: GUN.settle / speed });
    this.slugs.push({ from, way, speed, t: 0, life, mark, clear: 0, lot });
    const mouth = from.clone().add(off);
    fx.throw(KIND.muzzle, { from: mouth, go, size: 1.9, life: .10, lot, side: way });
    for (let i = 0; i < 5; i++) fx.throw(KIND.spark, { from: mouth, go: this.#spray(way, .22).multiplyScalar(70 + 190 * this.lot()).add(go), size: .022, life: .10 + .16 * this.lot(), lot: this.lot(), strength: .5 });
    // she is pushed back, and a little round, by the side that fired
    const { speed: push } = this.felt;
    push[2] = clamp(push[2] + .34, -2, 2); push[4] = clamp(push[4] - .010 * side, -.2, .2); push[5] = clamp(push[5] - .012 * side, -.2, .2);
    rumble(.34, 60, .5);
    const { sfx, ready, paused } = this.audio;
    if (ready && !paused && sfx) sfx.play('cannon_shot', { gain: inside ? .62 : .5, pitch: .96 + .08 * lot, pan: .30 * side, lowpass: inside ? 7000 : 4200 });
  }

  // A way near `way`, as far off it as `wide` says.
  #spray(way, wide) {
    const z = 2 * this.lot() - 1, a = 6.2831853 * this.lot(), s = Math.sqrt(1 - z * z);
    return new THREE.Vector3(s * Math.cos(a), z, s * Math.sin(a)).multiplyScalar(wide).add(way).normalize();
  }

  #fly(dt, body, among, view) {
    for (const slug of this.slugs) {
      const t0 = slug.t, t1 = Math.min(slug.life, t0 + dt);
      slug.t = t1;
      const hit = among ? this.#rock(slug, t0, t1, among, body, view) : this.#ground(slug, t0, t1, body, view);
      if (hit || t1 >= slug.life) { slug.done = true; if (hit) slug.mark.end(); }
    }
    this.slugs = this.slugs.filter(s => !s.done);
  }

  #rock(slug, t0, t1, { field, place, r, cos, sin, strikes, time }, body, view) {
    const from = slug.from.clone().addScaledVector(slug.way, slug.speed * t0), to = slug.from.clone().addScaledVector(slug.way, slug.speed * t1);
    const own = (p) => { p.applyQuaternion(field.inverse); const x = p.x - place.x, z = p.z - place.z; return [x * cos + z * sin, p.y, z * cos - x * sin]; };
    const gone = slug.speed * t1, { shots, loose } = strikes;
    const a = own(from), b = own(to);
    if (Math.min(Math.abs(a[1]), Math.abs(b[1])) > 900 && a[1] * b[1] > 0) return false;
    const meeting = shots.meet({ r, turn: (place.angle / (2 * Math.PI) + 1) % 1, from: a, to: b, time, wide: HEFT + gone * .0014, least: .3 + gone * .002, loose: loose.from(place, this.pieces ??= []) });
    if (!meeting) return false;
    const e = shots.strike(meeting, place, time);
    field.wreck.follow(e, place);
    if (e.loose && e.kind !== 'chip') loose.drop(e.loose);
    loose.add(e.pieces, place, lots(e.seed));
    const spot = slug.from.clone().addScaledVector(slug.way, slug.speed * (t0 + (t1 - t0) * meeting.t));
    const out = new THREE.Vector3(e.out[0] * cos - e.out[2] * sin, e.out[1], e.out[0] * sin + e.out[2] * cos).applyQuaternion(field.axis);
    this.#burst(spot, out, body, e.kind === 'chip' ? 1 : 1 + .25 * Math.min(6, e.radius), e.kind === 'chip' && e.radius > 1.2);
    this.#hear(e, spot, body, view);
    this.events.push(e);
    return true;
  }

  // Everywhere else there is only the ground to hit, or the sea. Nothing is broken by it.
  #ground(slug, t0, t1, body, view) {
    if (body.isGasGiant || !body.surfaceRadius) return false;
    const gone = slug.speed * t1;
    if (gone < slug.clear) return false;
    const sea = body.hasLiquid ? body.seaRadius : 0, p = _a.copy(slug.from).addScaledVector(slug.way, gone);
    const over = (q) => { const far = q.length(); return far - Math.max(sea, body.surfaceRadius(_b.copy(q).multiplyScalar(1 / far))); };
    const high = p.length() - body.R;
    if (high > 30000) { slug.clear = gone + (high - 30000) * .9; slug.last = gone; return false; }
    const now = over(p);
    if (now > 0) { slug.clear = gone + Math.min(now * .5, 900); slug.last = gone; return false; }
    let a = slug.last ?? 0, b = gone;
    for (let i = 0; i < 12; i++) { const m = .5 * (a + b); if (over(_a.copy(slug.from).addScaledVector(slug.way, m)) > 0) a = m; else b = m; }
    const spot = slug.from.clone().addScaledVector(slug.way, a), up = spot.clone().normalize(), wet = sea > 0 && Math.abs(spot.length() - sea) < .6;
    this.#burst(spot, up, body, 1, !wet);
    const { fx } = this;
    for (let i = 0; i < 9; i++) {
      const go = this.#spray(up, .75).multiplyScalar(3 + 13 * this.lot() ** 2);
      fx.throw(KIND.dust, { from: _c.copy(spot).addScaledVector(up, .2), go, size: .55 + .5 * this.lot(), life: 1.6 + 2.2 * this.lot(), lot: this.lot(), strength: wet ? .5 : .62, hold: 2.2 + 2 * this.lot() });
    }
    this.#hear({ kind: 'chip', radius: 2, harm: .2, seed: Math.floor(slug.lot * 65536) }, spot, body, view);
    return true;
  }

  // The flash of a strike, what it throws up red hot, and the place that goes on glowing.
  #burst(spot, out, body, size, mark) {
    const { fx } = this, far = spot.distanceTo(this.was), more = clamp(1 + far / 900, 1, 2.6);
    fx.throw(KIND.flash, { from: _c.copy(spot).addScaledVector(out, .25), size: 1.5 * size * more, life: .19, lot: this.lot() });
    if (mark) fx.throw(KIND.ember, { from: _c.copy(spot).addScaledVector(out, .12), size: 1.0 * more, life: 1.7, lot: this.lot() });
    const count = Math.round(20 + 9 * size);
    for (let i = 0; i < count; i++) {
      const go = this.#spray(out, 1.05).multiplyScalar(16 + 120 * this.lot() ** 2);
      fx.throw(KIND.spark, { from: spot, go, size: .05, life: .3 + .9 * this.lot(), lot: this.lot(), strength: .9 });
    }
  }

  // Dust and splinters reach the hull a moment after: that is all there is to hear out here.
  #hear(e, spot, body, { inside, right }) {
    const { sfx, ready, paused } = this.audio;
    if (!ready || paused || !sfx) return;
    const far = spot.distanceTo(this.was), near = 1 / (1 + far / 260), broke = e.kind !== 'chip';
    const pan = clamp(body.localOffsetToWorld(_a.subVectors(spot, this.was), _d).normalize().dot(right), -.7, .7), lowpass = clamp(6200 * near, 900, 5200) * (inside ? 1 : .6);
    const play = (name, gain, pitch, gap, delay = 0) => {
      const last = this.since[name]; gain *= near;
      if (gain < .02 || last && this.time < last.until && gain < last.gain * 1.3) return;
      this.since[name] = { until: this.time + gap, gain };
      sfx.play(name, { gain, pitch: pitch * (.94 + .12 * this.lot()), delay, pan, lowpass });
    };
    play('rock_crack', broke ? .8 : .34, clamp((broke ? 1.25 : 1.6) - .22 * Math.log2(1 + e.radius), .55, 1.6), .05);
    if (broke) { play('rock_thud', clamp(.35 + .07 * e.radius, 0, 1), clamp(1.2 - .05 * e.radius, .7, 1.2), .12); play('rock_rubble', clamp(.22 + .05 * e.radius, 0, .8), clamp(1.2 - .05 * e.radius, .7, 1.2), .3, .06); }
  }
}
