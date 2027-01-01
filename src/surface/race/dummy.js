// One of those made of light. It has a board under it as the player has (../board/ride.js),
// and nothing else: it only leans, brakes, crouches and burns, as somebody would who knows
// the hill. What tells one from another is how much they dare.
import { Vector3 } from '../../../vendor/three.core.js';
import { makeRng } from '../../rng.js';
import { Ride } from '../board/ride.js';
import { passes } from './gates.js';
import { onRamp, rampUnder } from './ramps.js';
import { PACE, charge, points } from './tricks.js';

const { abs, atan2, cos, hypot, max, min, sin, sqrt, PI } = Math;
const clamp = (x, a, b) => min(b, max(a, x)), lerp = (a, b, t) => a + (b - a) * t, wrap = (a) => atan2(sin(a), cos(a));
export const MISSED = 3;                             // seconds that a gate gone by costs
const STEP = 1 / 60, LOOKS = .22;                   // seconds between two looks at what lies ahead
const _n = new Vector3(), _w = new Vector3(), _o = {}, HELD = { steer: 0, brake: 1, tuck: 0, crouch: false, jet: false, flip: 0, grab: false }, HELD_LOW = { ...HELD, tuck: 1 };

export class Dummy {
  /**
   * course: as course.js makes it; risk 0..1: how much they dare; flair 0..1: how much they like to show;
   * lane: metres to the side of the line where they feel at home; seed: of their luck; on: what they ride, by the same rules.
   */
  constructor(course, { risk = .5, flair = .5, lane = 0, steady = .5, sure = false, seed = 'dummy', slot = null, name = '', id = '', on = Ride } = {}) {
    Object.assign(this, { course, risk, flair, lane, steady, sure, slot, name, id }); this.luck = makeRng(seed); this.seed = seed;
    const { chart } = course; this.on = null;
    this.ride = new on({ height: (x, z) => chart.height(x, z, this.on), gravity: course.g }); Object.assign(this.ride, { fills: PACE.fills, power: PACE.power });
    this.input = { steer: 0, brake: 0, tuck: 0, crouch: false, jet: false, flip: 0, grab: false };
    this.reset();
  }

  reset() {
    const { course, slot, ride } = this, at = slot ?? course.start; this.luck = makeRng(this.seed);
    ride.reset(at.x, at.z, course.start.yaw); ride.at.copy(ride.pos); ride.fuel = PACE.first; Object.assign(this, { t: 0, s: 0, i: 0, off: this.lane, want: this.lane, looked: 9, on: null, trick: null, airs: 0, fell: 0, score: 0, slips: 0, gone: 0, stuck: 0, finished: null, wander: this.luck() * 9, slipAt: this.#nextSlip(0), wild: 0, air: 0, side: 1, late: 0, missed: 0, gate: 0, splits: [], offs: [], left: 0 });
  }

  // How often something goes wrong: hardly ever to the careful, every half a minute to who dares all
  #nextSlip(t) { return this.sure ? Infinity : t + lerp(75, 26, this.risk) * lerp(.55, 1.6, this.luck()) * lerp(.75, 1.5, this.steady); }

  /** At the start, held; `low`: ready to go. Nothing of it counts. */
  waits(dt, low = false) {
    const { ride } = this, { fuel } = ride, at = _n.copy(ride.pos), nose = _w.copy(ride.nose); ride.update(min(dt, .05), low ? HELD_LOW : HELD); ride.events.length = 0; ride.at.add(at).sub(ride.pos); ride.pos.copy(at); ride.vel.set(0, 0, 0); ride.speed = 0; ride.nose.copy(nose); ride.travel.copy(nose); ride.fuel = fuel;
  }
  /** On by dt: the same steps, however long a frame is. */
  update(dt) { this.left += min(dt, .25); while (this.left >= STEP) { this.left -= STEP; this.#step(); } }
  run(dt) { for (let t = 0; t < dt; t += STEP) this.#step(); }

  #step() {
    const { ride, course } = this, { pos } = ride, wasX = pos.x, wasZ = pos.z; this.t += STEP;
    this.on = rampUnder(course.chart.ramps, this.on, pos.x, pos.z);
    this.#where(); this.looked += STEP; if (this.looked > LOOKS) { this.looked = 0; this.#looks(); }
    this.off += clamp(this.want - this.off, -5 * STEP, 5 * STEP);
    this.#drives(); ride.update(STEP, this.input); this.#meets();
    for (const e of ride.events.splice(0)) this.#happens(e);
    if (this.finished === null) this.#passes(wasX, wasZ);
    // (lying in a hollow, or against a stone: the pack takes them up out of it)
    this.stuck = ride.speed < .7 && this.finished === null ? this.stuck + STEP : 0; if (this.stuck > 2.5) { this.stuck = 0; const p = course.line.at(this.s + 12); ride.reset(p.x, p.z, p.yaw); ride.fuel = .3; this.unstuck = (this.unstuck ?? 0) + 1; }
  }

  #where() { const { line } = this.course; this.i = line.near(this.ride.pos.x, this.ride.pos.z, this.i); this.s = line.along(this.ride.pos.x, this.ride.pos.z, this.i); }

  // Which side of the line to take: near where one likes to be, clear of stones, and over what throws one up
  #looks() {
    const { course, ride, risk } = this, { line, stones } = course, v = ride.speed, far = 14 + v * 1.7;
    const drift = 2.4 * sin(this.t * .31 + this.wander) * (1 - .5 * this.steady), home = clamp(this.lane + drift, -5.5, 5.5) + this.wild;
    let best = home, least = Infinity; const near = stones.filter((o) => o.s > this.s - 2 && o.s < this.s + far);
    const jump = course.chart.ramps.find((r) => r.s - r.long > this.s + v * .35 && r.s - r.long < this.s + far + 14);
    for (let o = -9; o <= 9; o += 1.5) {
      let cost = abs(o - home) * .5 + abs(o - this.off) * .35;
      if (jump) cost += max(0, abs(o - jump.off - clamp(this.lane * .25, -.9, .9)) - .4) * 2.2;
      for (const q of near) { const d = abs(o - q.off) - q.r - .5, soon = 1 - .5 * (q.s - this.s) / far; if (d < 1.6) cost += (1.6 - d) * 9 * soon; }
      if (cost < least) { least = cost; best = o; }
    }
    this.want = jump && abs(best - jump.off) < 1.6 ? jump.off + clamp(this.lane * .25, -.9, .9) : least < .8 ? home : best;
    // whether it is too fast for what is coming
    const grip = 3.6 + 5.2 * risk, stop = 3.8 + 2 * risk; let most = 60; for (let d = 6; d < 26 + v * 2.2; d += 5) { const k = line.bend(this.s + d), corner = sqrt(grip / max(k, 1e-4)); most = min(most, sqrt(corner * corner + 2 * stop * max(0, d - 4))); }
    this.most = min(most, lerp(12, 44, risk)); if (this.t < this.late) this.most += 7;
  }

  #drives() {
    const { ride, input, course, risk } = this, { line } = course, v = ride.speed, ramp = this.on; input.brake = input.tuck = input.flip = input.steer = 0; input.crouch = input.jet = input.grab = false;
    if (!ride.grounded) { this.#flies(); return; }
    this.air = 0; this.trick = null;
    const ahead = clamp(v * lerp(.95, .70, risk), 7, 28), p = line.at(this.s + ahead), tx = p.x + this.off * cos(p.yaw), tz = p.z - this.off * sin(p.yaw), { pos, travel } = ride;
    // so far off the line that the next gate would go by: straight for it, then
    let gx = tx, gz = tz; const g = course.gates[this.gate]; if (g) {
      const c = cos(g.yaw), sn = sin(g.yaw), far = (pos.x - g.x) * sn + (pos.z - g.z) * c, side = (pos.x - g.x) * c - (pos.z - g.z) * sn, going = -(travel.x * sn + travel.z * c), hits = going > .2 ? side + (travel.x * c - travel.z * sn) * far / going : side * 3, room = g.half - 2.2;
      this.astray = far > 2 && far < v * 3.4 && abs(hits) > room; if (this.astray && far < v * 2.6) { const o = clamp(hits, -room * .5, room * .5); gx = g.x + o * c; gz = g.z - o * sn; this.most = min(this.most, max(14, v * .985)); }
    }
    const turn = wrap(atan2(-(gx - pos.x), -(gz - pos.z)) - atan2(-travel.x, -travel.z)); let steer = clamp(-turn * 3.1, -1, 1);
    // An edge that goes, now and then: they run wide of it, and the bold are thrown
    if (this.t > this.slipAt && v > 12 && !ramp && !ride.down) {
      this.slipAt = this.#nextSlip(this.t); this.slips++; const bad = this.luck();
      if (bad < .16 + .22 * risk) { ride.down = 1.7; ride.vel.multiplyScalar(.72); ride.events.push({ kind: 'fall', impact: 2, air: 0, turns: 0, over: 0, grab: 0, speed: v }); } else { this.skids = this.t + .35 + .5 * bad; this.late = this.t + 2.4; }
    }
    if (this.skids > this.t) { input.brake = .8; steer = clamp(steer * .3 + this.side * .5, -1, 1); }
    input.steer = steer;
    const over = v - this.most; if (over > 0) input.brake = max(input.brake, clamp(over / 5, 0, .75)); else input.tuck = v < 6 ? 1 : abs(steer) < .5 && over < -2 ? clamp(1.4 * risk - .1, 0, 1) : 0;
    // legs drawn up for what is coming, and let go on its lip
    if (ramp) { const { along } = onRamp(ramp, pos.x, pos.z, _o); input.crouch = along < -.2 && along > -v * .62 - 1; input.brake = 0; if (risk > .3) input.tuck = 1; } else if (this.flair > .3 && v > 11 && !this.astray && this.#lip(v)) input.crouch = true;
    input.jet = this.burns = ride.charge > (this.burns ? .02 : lerp(.55, .22, risk)) && over < -3 && abs(steer) < .45 && risk > .12;
    if (v < 4 && this.t > 1.5 && ride.charge > .05) input.jet = true;
  }

  /** Whether the snow falls away a moment ahead, by enough to fly from. */
  #lip(v) { const { pos, travel } = this.ride, { chart } = this.course, h = (d) => chart.snow(pos.x + travel.x * d, pos.z + travel.z * d), a = v * .28, b = v * .62, mid = h(a); return (mid - h(0)) / a - (h(b) - mid) / (b - a) > .13; }

  // In the air: what there is time for, and at times what there is not
  #flies() {
    const { ride, input, flair, risk } = this; this.air += STEP; const { left } = ride;
    if (!this.trick && this.air > .05) {
      const roll = this.luck(), bold = left + (roll < .10 * risk ? .35 : 0); this.side = this.luck() < .5 ? -1 : 1;
      this.trick = roll > .25 + .75 * flair ? 'none' : bold > 1.45 && this.luck() < .16 + .42 * flair * risk ? 'flip' : bold > .72 ? 'spin' : bold > .66 ? 'grab' : 'none'; this.holds = this.luck() < .3 + .5 * flair; this.over = this.luck() < .6 ? 1 : -1;
      this.turns = bold > 1.9 && flair > .6 ? 9 : 1 + Math.floor(this.luck() * 2 * flair);
    }
    if (this.trick === 'spin' && abs(ride.spun) < this.turns * PI - .9) input.steer = this.side;
    if (this.trick === 'flip' && abs(ride.flipped) < 2 * PI - 1.1) input.flip = this.over;
    if (this.trick === 'grab' || this.holds && this.trick !== 'none' && this.air > .22) input.grab = true;
  }

  #meets() {
    const { ride, course } = this, { pos, vel } = ride; if (ride.speed < 1 || ride.down) return;
    for (const o of course.stones) { if (abs(o.s - this.s) > 6) continue; const u = o.x - pos.x, v = o.z - pos.z, d = hypot(u, v); if (d < o.r + .25 && pos.y - course.chart.snow(pos.x, pos.z) < o.high && u * vel.x + v * vel.z > 0) { ride.strike(u / d, v / d, o.r + .25 - d, 4); break; } }
  }

  #happens(e) {
    if (e.kind === 'leave') return; if (e.air > .6) this.airs++;
    if (e.kind === 'fall') { this.fell++; return; } const sum = points(e); this.score += sum; if (sum) this.ride.feed(charge(sum));
  }

  #passes(x, z) {
    const { gates } = this.course, { pos } = this.ride;
    while (this.gate < gates.length) {
      const by = passes(gates[this.gate], x, z, pos.x, pos.z), last = this.gate === gates.length - 1; if (!by) return;
      if (!by.hit && !last) this.missed++; this.splits.push(this.t - STEP * (1 - by.k)); this.offs.push(this.course.line.across(by.x, by.z, this.i)); this.gate++;
      if (last) this.finished = this.splits.at(-1) + this.missed * MISSED;
    }
  }
}
