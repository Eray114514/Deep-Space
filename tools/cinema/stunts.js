// Somebody who knows the hill and has come for the fun of it: rides the player's own board or bicycle down a way
// that was looked out beforehand, by the same stick and keys the player has. It asks; what comes of it is the law's
// (src/surface/board/ride.js, src/surface/ibex/ride.js). Runs in the page (ride.js) and in Node (stuntrun.js).
import { Vector3 } from '../../vendor/three.core.js';

const { abs, atan2, cos, exp, hypot, max, min, sin, sqrt, PI } = Math;
const clamp = (x, a, b) => min(b, max(a, x)), wrap = (a) => atan2(sin(a), cos(a)), ease = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const V = Vector3, _a = new V(), _b = new V();

/** Every four metres of a way given in directions: round its corners, as one rides it. */
export function wayOf(path, R, every = 4) {
  const corners = path.map((p) => (Array.isArray(p) ? new V(...p) : new V(p.x, p.y, p.z)).normalize()); let way = [corners[0]];
  for (let i = 1; i < corners.length; i++) { const a = corners[i - 1], b = corners[i], n = max(1, Math.round(a.distanceTo(b) * R / every)); for (let k = 1; k <= n; k++) way.push(a.clone().lerp(b, k / n).normalize()); }
  for (let pass = 0; pass < 60; pass++) way = way.map((p, i) => (i && i < way.length - 1 ? p.clone().addScaledVector(way[i - 1], .5).addScaledVector(way[i + 1], .5).normalize() : p));
  return way;
}

/**
 * What can be done, and the seconds it wants. Of a board: half: half turns; over: 1 back, -1 ahead, and how many times; grab.
 * Of a bicycle: over, half (two of them or none) and acts, one press each.
 */
export const DONE = { half: .40, turned: .34, over: 1.02, again: .86, both: .30, act: .95, ready: .30 };
export const wants = ({ half = 0, over = 0, acts = [] }) => DONE.ready + (half ? DONE.turned + DONE.half * half : 0) * (over ? .35 : 1) + (over ? DONE.over + DONE.again * (abs(over) - 1) : 0) + (over || half ? .3 : 1) * acts.length * DONE.act;

export class Stunts {
  /**
   * ride: of a board or a bicycle; ground: { toPatch(local, out), toLocal(p, out), ahead(x, z), meets? }; way: wayOf(...); R, radiusAt(dir)
   * script: what is done in the air, in turn: the first of those left that there is time for.
   * carve: metres it swings to either side, over `long` metres; top: m/s it wants; boost: 0..1 how freely it burns
   */
  constructor({ ride, ground, way, sport = 'board', script = [], carve = 0, long = 95, top = 30, boost = .6, grip = 5, least = sport !== 'bike' ? 1.2 : 1, from = 0 }) {
    Object.assign(this, { ride, ground, way, sport, script, carve, long, top, boost, grip, least, i: from, t: 0, air: 0, trick: null, turn: 0, off: 0, dodge: 0, looked: 9, log: [], burns: false });
    this.input = { steer: 0, tuck: 0, go: 0, brake: 0, crouch: false, jet: false, flip: 0, spin: 0, grab: false, trick: false, way: { side: 0, pitch: 0 } };
  }

  #at(k, out) { const { way, ground } = this, j = clamp(k, 0, way.length - 1), i = Math.floor(j), f = j - i, r = this.radius; out.copy(way[i]); if (f && way[i + 1]) out.lerp(way[i + 1], f); return ground.toPatch(out.normalize().multiplyScalar(r), out); }

  /** What is asked for now. Written into `to` (the input the game has read from the keys). */
  drive(dt, to) {
    const { ride, ground, way, input, sport } = this, board = sport !== 'bike', { travel } = ride, pos = board ? ride.pos : ride.mass, v = ride.speed; this.t += dt;
    Object.assign(input, { steer: 0, tuck: 0, go: 0, brake: 0, crouch: false, jet: false, flip: 0, spin: 0, grab: false, trick: false });
    const here = ground.toLocal(_a.copy(pos), _a); this.radius = here.length(); here.normalize();
    let least = Infinity, at = this.i; for (let k = max(0, Math.floor(this.i) - 6); k < min(way.length, this.i + 30); k++) { const d = way[k].distanceToSquared(here); if (d < least) { least = d; at = k; } } this.i = at; this.done = at >= way.length - 6;
    this.wide = sqrt(least) * this.radius;
    if (ride.down > 0) { this.air = 0; this.trick = null; } else if (ride.grounded) this.#rides(dt, pos, travel, v, board); else this.#flies(dt, board);
    return Object.assign(to, { ...input, way: Object.assign(to.way ?? {}, input.way) });
  }

  // the way the hill goes for the next few seconds, by how much it falls away under one
  #lip(pos, travel, v) {
    const { ground, ride } = this, G = ride.gravity, h = (d) => ground.ahead(pos.x + travel.x * d, pos.z + travel.z * d), flat = hypot(travel.x, travel.z) || 1; let best = null;
    for (const s of [.30, .55, .85]) {
      const d = v * s, a = h(d - 2), b = h(d), up = (b - a) / 2, vy = up * v * flat; let fly = 0;
      for (let t = .12; t < 3.4; t += .12) { const y = b + vy * t - G * t * t / 2; if (y < h(d + v * t) - .15) break; fly = t; }
      if (fly > (best?.fly ?? 0)) best = { s, fly };
    }
    return best;
  }

  #rides(dt, pos, travel, v, board) {
    const { input, ride, ground, way } = this; this.trick = null; this.begun = false; this.air = 0; this.pressed = 0;
    const see = clamp(v * (board ? .80 : .68), 7, 30), lip = this.#lip(pos, travel, v); this.soon = lip && lip.fly > this.least * .8 ? lip : null;
    // out to one side and the other, except before what throws one up
    const swing = this.carve * sin(2 * PI * this.i * 4 / this.long), calm = this.soon || this.wide > this.carve + 14 ? 0 : 1; this.off += (swing * calm - this.off) * (1 - exp(-dt * 2.2));
    const to = this.#at(this.i + see / 4, _a), next = this.#at(this.i + see / 4 + 2, _b), dx = next.x - to.x, dz = next.z - to.z, l = hypot(dx, dz) || 1, off = this.off + this.dodge, gx = to.x - dz / l * off, gz = to.z + dx / l * off;
    const going = atan2(travel.x, -travel.z), turn = wrap(atan2(gx - pos.x, -(gz - pos.z)) - going); input.steer = clamp(turn * (board ? 3.0 : 3.2), -1, 1);
    // round what stands in the way
    this.looked += dt; if (ground.meets && this.looked > .1) {
      this.looked = 0; const hits = (o) => { let much = 0; for (let s = .12; s < 1.5; s += .09) { const d = v * s + 1, a = going + o * min(1, s * 1.4) / max(d, 6), x = pos.x + sin(a) * d, z = pos.z - cos(a) * d; if (ground.meets(x, z, sin(a), -cos(a), 0)) much += 1.6 - s; } return much; };
      let best = this.dodge, cost = Infinity; for (const o of [0, 3, -3, 6, -6, 10, -10, 15, -15]) { const c = hits(turn * 9 + o) * 12 + abs(o) * .25 + abs(o - this.want) * .2; if (c < cost) { cost = c; best = o; } } this.want = best;
    }
    this.want ??= 0; this.dodge += clamp(this.want - this.dodge, -14 * dt, 14 * dt);
    let bend = 0; for (let d = 2; d < 5 + v * .45; d += 2) { const a = way[min(way.length - 1, Math.floor(this.i + d))], b = way[min(way.length - 1, Math.floor(this.i + d + 3))], c = way[min(way.length - 1, Math.floor(this.i + d + 6))]; const u = _a.subVectors(b, a), w = _b.subVectors(c, b), m = u.length() * w.length(); if (m) bend = max(bend, Math.acos(clamp(u.dot(w) / m, -1, 1)) / 12); }
    const most = min(this.top, sqrt(this.grip * min(1.4, sqrt(ride.gravity / 9.8) + .25) * 1.6 / max(bend, 1e-3))), over = v - most;
    if (over > 1) input.brake = clamp(over / 6, 0, .7); else if (board) input.tuck = abs(input.steer) < .6 ? 1 : .3; else input.go = 1;
    const charge = board ? ride.fuel : ride.charge, keeps = this.soon ? .35 : .62; this.burns = this.boost > 0 && charge > (this.burns ? keeps - .25 : keeps + .3 * (1 - this.boost)) && over < -2 && abs(input.steer) < .55 || v < 5 && charge > .1; input.jet = this.burns;
    // drawn up for what is coming, and let go on its lip
    if (this.soon && v > 7) input.crouch = true;
  }

  #flies(dt, board) {
    const { ride, input } = this; this.air += dt; const time = this.air + ride.left;
    const round = board ? ride.spun : ride.round, over0 = board ? ride.flipped : ride.tipped;
    // (one thing done, and time for another)
    if (this.trick && this.air - this.began > wants(this.trick) + (this.trick.rest ?? (this.trick.grab && !this.trick.half && !this.trick.over ? 9 : .5)) && (board || !ride.act)) this.trick = null;
    if (!this.trick && this.air > .07 && ride.left > .3) {
      const first = !this.begun, k = this.script.findIndex((s) => wants(s) < (first ? time : ride.left) - .05 && !(s.first && !first));
      if (k >= 0 && (time > this.least || !first)) { this.trick = this.script[k]; this.script.push(...this.script.splice(k, 1)); this.log.push({ t: this.t, i: this.i, time, trick: this.trick }); this.side = this.trick.side ?? (this.turn++ % 2 ? -1 : 1); this.pressed = 0; this.was = false; }
      if (this.trick) { this.begun = true; this.began = this.air; this.base = [round, over0]; }
    }
    const { trick } = this; if (!trick) return; const { half = 0, over = 0, grab, acts = [] } = trick, gone = this.air - this.began, spun = abs(round - this.base[0]), tipped = abs(over0 - this.base[1]);
    if (half && spun < half * PI - (board ? .9 : .5)) { if (board) input.steer = this.side; else if (gone < .2 + .34 * half / 2) input.spin = this.side; }
    if (over && tipped < abs(over) * 2 * PI - (board ? 1.1 : .8)) { if (board || gone < .42 + .8 * (abs(over) - 1)) input.flip = Math.sign(over); }
    if (board) input.grab = grab && gone > (half || over ? .30 : .16) && ride.left > .30 ? grab : false;
    else if (this.pressed < acts.length) { const due = (over || half ? .55 : .10) + this.pressed * .42; input.way.kind = acts[this.pressed]; input.way.side = this.side; if (gone > due) { input.trick = !this.was; if (this.was) this.pressed++; this.was = !this.was; } }
    if (!over && !half && !acts.length && !grab && board) input.steer = 0;
    // the jets hold one up there while there is plenty left to come down on, and take the worst off a long fall
    const charge = board ? ride.fuel : ride.charge; input.jet = trick.float && gone < trick.float && charge > .45 || ride.vel.y < -13 && ride.left < .9 && charge > .12;
  }
}
