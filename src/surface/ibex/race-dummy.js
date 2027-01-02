// One of those made of light, on a bicycle. It has IBEX's own law under it (ride.js) and nothing
// else: it steers, pedals, brakes, winds up and burns, as somebody would who knows the way.
// Told and asked as the board's is (../race/dummy.js), so that a race need not know which it has.
import { makeRng } from '../../rng.js';
import { passes } from '../race/gates.js';
import { onRamp, rampUnder } from '../race/ramps.js';
import { IbexRide } from './ride.js';
import { ACTS } from './tricks.js';
import { PACE, charge, points, told } from './race-points.js';

const { abs, atan2, cos, hypot, max, min, sin, sqrt } = Math;
const clamp = (x, a, b) => min(b, max(a, x)), lerp = (a, b, t) => a + (b - a) * t, wrap = (a) => atan2(sin(a), cos(a));
export const MISSED = 3;                             // seconds that a gate gone by costs
const STEP = 1 / 60, LOOKS = .2;
const _o = {};
/** How hard it can be turned, m/s2, where so much pulls and the ground has so much hold: measured on the law itself. */
export const gripAt = (g, hold = 1) => 1.05 * g * (.37 + .63 * hold);

export class BikeDummy {
  /** course: as race-course.js makes it; the rest as for the board's. */
  constructor(course, { risk = .5, flair = .5, lane = 0, steady = .5, sure = false, seed = 'dummy', slot = null, name = '', id = '' } = {}) {
    Object.assign(this, { course, risk, flair, lane, steady, sure, slot, name, id }); this.luck = makeRng(seed); this.seed = seed; const { chart } = course; this.on = null;
    this.ride = new IbexRide({ height: (x, z) => chart.height(x, z, this.on), ahead: (x, z) => chart.snow(x, z), gravity: course.g }); Object.assign(this.ride, { fills: PACE.fills, power: PACE.power });
    // (as a board tells of itself, for the light they leave)
    Object.defineProperty(this.ride, 'burn', { get() { return this.jet || 0; } });
    this.input = { steer: 0, go: 0, brake: 0, crouch: false, jet: false, trick: false, spin: 0, flip: 0, way: { side: 0, pitch: 0 } }; this.reset();
  }

  reset() {
    const { course, slot, ride } = this, at = slot ?? course.start; this.luck = makeRng(this.seed); ride.reset(at.x, at.z, course.start.yaw); ride.charge = PACE.first; ride.events.length = 0;
    Object.assign(this, { t: 0, s: 0, i: 0, off: this.lane, want: this.lane, looked: 9, on: null, trick: null, airs: 0, fell: 0, score: 0, slips: 0, gone: 0, stuck: 0, finished: null, wander: this.luck() * 9, slipAt: this.#nextSlip(0), wild: 0, air: 0, side: 1, late: 0, missed: 0, gate: 0, splits: [], offs: [], left: 0, most: 30, best: 0, felt: 9, unstuck: 0, press: 0, held: false });
  }
  #nextSlip(t) { return this.sure ? Infinity : t + lerp(80, 28, this.risk) * lerp(.55, 1.6, this.luck()) * lerp(.75, 1.5, this.steady); }

  /** At the start, one foot down; `low`: weight on the bars, ready to go. Nothing of it counts. */
  waits(dt, low = false) { const { ride, input } = this, had = ride.charge; Object.assign(input, { steer: 0, go: 0, brake: .58, crouch: low, jet: false, trick: false, spin: 0, flip: 0 }); ride.update(min(dt, .05), input); ride.events.length = 0; ride.charge = had; }
  /** On by dt: the same steps, however long a frame is. */
  update(dt) { this.left += min(dt, .25); while (this.left >= STEP) { this.left -= STEP; this.#step(); } }
  run(dt) { for (let t = 0; t < dt; t += STEP) this.#step(); }

  #step() {
    const { ride, course } = this, { mass } = ride, x = mass.x, z = mass.z; this.t += STEP; this.on = rampUnder(course.chart.ramps, this.on, x, z);
    const { line } = course; this.i = line.near(x, z, this.i); this.s = line.along(x, z, this.i);
    this.looked += STEP; if (this.looked > LOOKS) { this.looked = 0; this.#looks(); } this.off += clamp(this.want - this.off, -5 * STEP, 5 * STEP);
    // what it is on, now and then: that is dear to ask
    this.felt += STEP; if (this.felt > .5) { this.felt = 0; const lies = course.lies(x, z); ride.hold = this.on ? 1 : lies.hold; ride.sunk = this.on ? 0 : lies.sunk; }
    this.#drives(); ride.update(STEP, this.input); this.#meets(); for (const e of ride.events.splice(0)) this.#happens(told(e));
    if (this.finished === null) this.#passes(x, z);
    // (in a hollow, or against a stone: the jets take them up out of it)
    this.stuck = ride.speed < .8 && !ride.down && this.finished === null ? this.stuck + STEP : 0; if (this.stuck > 2.2) { this.stuck = 0; const p = line.at(this.s + 12); ride.reset(p.x, p.z, p.yaw); ride.charge = .4; this.unstuck++; }
  }

  // Which side of the line to take: near where one likes to be, clear of what stands there, and over what throws one up; and how fast
  #looks() {
    const { course, ride, risk } = this, { line, stones, g } = course, v = ride.speed, far = 12 + v * 1.6, home = clamp(this.lane * .8 + 1.8 * sin(this.t * .31 + this.wander) * (1 - .5 * this.steady), -4.5, 4.5) + this.wild;
    let best = home, least = Infinity; const near = stones.filter((o) => o.s > this.s - 2 && o.s < this.s + far), jump = course.chart.ramps.find((r) => r.s - r.long > this.s + v * .35 && r.s - r.long < this.s + far + 14);
    for (let o = -7.5; o <= 7.5; o += 1.25) {
      let cost = abs(o - home) * .5 + abs(o - this.off) * .35; if (jump) cost += max(0, abs(o - jump.off - clamp(this.lane * .25, -.8, .8)) - .4) * 2.2;
      for (const q of near) { const d = abs(o - q.off) - q.r - .45; if (d < 1.4) cost += (1.4 - d) * 9 * (1 - .5 * (q.s - this.s) / far); } if (cost < least) { least = cost; best = o; }
    }
    this.want = jump && abs(best - jump.off) < 1.6 ? jump.off + clamp(this.lane * .25, -.8, .8) : least < .8 ? home : best;
    const grip = gripAt(g, ride.hold) * lerp(.42, .82, risk) * (.55 + .45 * ride.hold), stop = min(9.6, g) * ride.hold * lerp(.35, .6, risk) + .6; let most = 60; for (let d = 4; d < 22 + v * 2.2; d += 4) { const corner = grip / max(line.bend(this.s + d), 1e-4); most = min(most, sqrt(corner + 2 * stop * max(0, d - 3))); }
    this.most = min(most, lerp(11, 40, risk)); if (this.t < this.late) this.most += 5;
  }

  #drives() {
    const { ride, input, course, risk } = this, { line } = course, v = ride.speed, { mass, travel } = ride; Object.assign(input, { steer: 0, go: 0, brake: 0, crouch: false, jet: false, trick: false, spin: 0, flip: 0 });
    if (!ride.grounded) { this.#flies(); return; } this.air = 0; this.trick = null; this.press = 0; this.held = false;
    const p = line.at(this.s + clamp(v * lerp(.80, .62, risk), 5, 26)); let gx = p.x + this.off * cos(p.yaw), gz = p.z - this.off * sin(p.yaw); const q = course.gates[this.gate]; this.astray = false;
    // so far off the line that the next gate would go by: straight for it, then
    if (q) {
      const c = cos(q.yaw), sn = sin(q.yaw), far = (mass.x - q.x) * sn + (mass.z - q.z) * c, side = (mass.x - q.x) * c - (mass.z - q.z) * sn, going = -(travel.x * sn + travel.z * c), hits = going > .2 ? side + (travel.x * c - travel.z * sn) * far / going : side * 3, room = q.half - 2;
      this.astray = far > 2 && far < v * 3 && abs(hits) > room; if (this.astray && far < v * 2.3) { const o = clamp(hits, -room * .5, room * .5); gx = q.x + o * c; gz = q.z - o * sn; this.most = min(this.most, max(11, v * .985)); }
    }
    const turn = wrap(atan2(gx - mass.x, -(gz - mass.z)) - atan2(travel.x, -travel.z)); let steer = clamp(turn * 3.4, -1, 1);
    // a wheel that goes, now and then: they run wide of it, and the bold are thrown
    if (this.t > this.slipAt && v > 9 && !this.on && !ride.down) { this.slipAt = this.#nextSlip(this.t); this.slips++; const bad = this.luck(); if (bad < .10 + .18 * risk) ride.strike(travel.x, travel.z, 0, 2); else { this.skids = this.t + .3 + .5 * bad; this.late = this.t + 2; } }
    if (this.skids > this.t) { input.brake = .7; steer = clamp(steer * .4 + this.side * .5, -1, 1); }
    input.steer = steer; const over = v - this.most; if (over > 0) input.brake = max(input.brake, clamp(over / 4, 0, .8)); else input.go = clamp(-over * 1.5, 0, 1);
    // legs drawn up for what is coming, and let go on its lip
    if (this.on) { const { along } = onRamp(this.on, mass.x, mass.z, _o); input.crouch = along < -.3 && along > -v * .60 - 1; input.brake = 0; input.go = 1; } else if (this.flair > .25 && v > 8 && !this.astray && this.#lip(v)) input.crouch = true;
    // (up a hill it is the jets that carry it, whoever rides)
    const climbs = -(ride.normal.x * travel.x + ride.normal.z * travel.z) / max(.2, ride.normal.y);
    input.jet = this.burns = ride.charge > (this.burns ? .03 : climbs > .18 ? .12 : lerp(.55, .22, risk)) && over < -2.5 && abs(steer) < .5 && (risk > .12 || climbs > .15);
    if (v < 5 && this.t > .8 && ride.charge > .05) input.jet = true;
  }
  /** Whether the ground falls away a moment ahead, by enough to fly from. */
  #lip(v) { const { mass, travel } = this.ride, { chart } = this.course, h = (d) => chart.snow(mass.x + travel.x * d, mass.z + travel.z * d), a = v * .26, b = v * .58, mid = h(a); return (mid - h(0)) / a - (h(b) - mid) / (b - a) > .14; }

  // In the air: what there is time for, and at times what there is not
  #flies() {
    const { ride, input, flair, risk } = this; this.air += STEP; const time = this.air + ride.left;
    if (!this.trick && this.air > .05) {
      const roll = this.luck(), bold = time + (roll < .08 * risk ? .3 : 0); this.side = this.luck() < .5 ? -1 : 1; this.over = this.luck() < .65 ? 1 : -1;
      this.trick = roll > .25 + .75 * flair || bold < .8 ? 'none' : bold > 1.5 && this.luck() < .2 + .45 * flair * risk ? 'flip' : bold > 1.15 && this.luck() < .5 ? 'spin' : 'act'; this.more = this.luck() < flair; this.kinds = Object.keys(ACTS).sort(() => 0).map((k) => [this.luck(), k]).sort((a, b) => a[0] - b[0]).map(([, k]) => k);
    }
    if (this.air < .5 && this.air > .06) { if (this.trick === 'flip') input.flip = this.over; if (this.trick === 'spin' || this.trick === 'flip' && this.more && time > 2) input.spin = this.side; }
    if (this.trick === 'act' || this.trick !== 'none' && this.more && time > 1.9) {
      const due = this.press * .4 + .10, kind = this.kinds.find((k) => ACTS[k].least < ride.left - .3); input.way.side = this.side; input.way.kind = kind;
      if (kind && this.air > due && this.press < 1 + 3 * flair && ride.left > .75) { input.trick = !this.held; if (this.held) this.press++; this.held = !this.held; }
    }
    // steered a little, to where it goes on
    if (this.trick === 'none') { const p = this.course.line.at(this.s + clamp(ride.speed * .8, 5, 24)); input.steer = clamp(wrap(atan2(p.x - ride.mass.x, -(p.z - ride.mass.z)) - atan2(ride.travel.x, -ride.travel.z)) * 1.5, -.6, .6); }
    // too far down for the legs alone
    input.jet = ride.vel.y < -11 && ride.left < 1.1 && ride.charge > .1;
  }

  #meets() {
    const { ride, course } = this, { mass, vel, pos } = ride; if (ride.speed < 1 || ride.down) return; const high = pos.y - course.chart.snow(pos.x, pos.z);
    for (const o of course.stones) { if (abs(o.s - this.s) > 6) continue; const u = o.x - mass.x, v = o.z - mass.z, d = hypot(u, v); if (d < o.r + .3 && high < o.high && u * vel.x + v * vel.z > 0) { ride.strike(u / d, v / d, o.r + .3 - d); break; } }
  }
  #happens(e) { if (e.kind === 'up') return; if (e.air > .7) this.airs++; this.best = max(this.best, e.air || 0); if (e.kind === 'fall') { this.fell++; return; } const sum = points(e); this.score += sum; if (sum) this.ride.feed(charge(sum)); }

  #passes(x, z) {
    const { gates } = this.course, { mass } = this.ride;
    while (this.gate < gates.length) {
      const by = passes(gates[this.gate], x, z, mass.x, mass.z), last = this.gate === gates.length - 1; if (!by) return;
      if (!by.hit && !last) this.missed++; this.splits.push(this.t - STEP * (1 - by.k)); this.offs.push(this.course.line.across(by.x, by.z, this.i)); this.gate++; if (last) this.finished = this.splits.at(-1) + this.missed * MISSED;
    }
  }
}
