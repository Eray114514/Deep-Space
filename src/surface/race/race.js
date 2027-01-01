// A race down the hill: asked for from the board wherever there is snow, or from whatever else is
// ridden (kit: ../ibex/race-item.js is the bicycle's). The hoist takes
// one to the start, the gates light up, those who ride along stand there, and off they go;
// and whoever comes down stands at the top again a moment later, if they like.
// One that somebody asked for (meet.js) stands ready at its place, and begins for whoever walks up to it.
// It rides on BoardRun (../board/run.js), which asks it what stands on the snow, whether one
// is held at the start, and what the keys say meanwhile. How it looks is show.js, what is
// written over it race-hud.js.
import { Vector3 } from 'three';
import { LAND } from './course.js';
import { Dummy, MISSED } from './dummy.js';
import { passes } from './gates.js';
import { FIRST, Pace, cast, learned, levelOf, slotOf, urge } from './rivals.js';
import { rampAt, rampUnder } from './ramps.js';
import { BOARD, LANDS, Records, medalOf } from './records.js';
import { PACE, charge, points } from './tricks.js';

const { abs, atan2, cos, hypot, max, min, sin, sign, PI } = Math;
const clamp = (x, a, b) => min(b, max(a, x)), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }, wrap = (a) => atan2(sin(a), cos(a));
const NEAR = 60, GLIDES = 7;                      // metres from the start within which nobody is hoisted (or, where nobody can be, the dark is short); and within which they are drawn there without the picture jumping
const SHOWN = [2.6, .55], BEATS = [1, .72];       // seconds that it is looked at before the count, and to a beat of that; the first time, and again
const KICK = 3.6, EARLY = .22, LATE = .30;        // metres a second for letting go in time, and how nearly that has to be
const SURE = 2.6;                                 // seconds in which a second press means it
const LOST = 170, CLOSES = 90;                    // metres off the way, and from the finish, where it is over
const SEEN = 1200, STIRS = 300;                   // metres from which the start of one that waits is lit, and from which those who wait there move
const STEPS = 4.6, MEETS = 14, GOES = 22, TAKES = 4000;  // metres from it at which one is led to what is to be ridden; at which it begins for who rides; that one has to be off before it does so again; and from which its key means this one
const _a = new Vector3(), _b = new Vector3(), _p = new Vector3();

/** What a race on the board is made of; another sport brings the same of its own. tank: what its ride calls the gas it has. */
export const boardKit = { sport: BOARD, LAND, PACE, MISSED, points, charge, tank: 'fuel', none: 'race.nowhere', near: 'race.nearest', makeRival: (course, options) => new Dummy(course, options) };
const KEY = 'G';                                     // begins one, and leaves it

export class BoardRace {
  /**
   * run: the BoardRun; planner: the Planner; records; keyOf(planet), nameOf(planet); cut(): the picture has jumped;
   * show: a RaceShow, or null where nothing is drawn; audio; free(course, planet): whether nothing stands on the way,
   * asked until it does not (who is asked has it moved).
   */
  constructor({ run, planner, records = new Records(), keyOf, nameOf = () => '', show = null, audio = null, free = null, kit = boardKit }) {
    this.kit = kit; this.sport = kit.sport; LANDS[kit.sport] = kit.LAND; Object.assign(this, { run, planner, book: records, keyOf, nameOf, show, audio, free }); run.race = this;
    this.state = 'idle'; this.course = null; this.rivals = []; this.seeking = null; this.told = []; this.listeners = new Set(); this.time = 0; this.black = 0; this.tries = 0; this.who = null; this.on_ = null;
    this.me = { name: null, pace: null }; this.words = null;
    this.agreed = null; this.asked = null; this.armed = false; this.warm = true; this.placers = new Set();
  }

  // ---- for whoever sends one to a race ---------------------------------------------------

  get on() { return this.state !== 'idle' && this.state !== 'wait'; }
  /** Those who ride along stand at the top, and it has not begun. */
  get stood() { return this.state === 'wait' || this.state === 'lift' && !!this.waited; }
  /** The race to be had near a place: a promise of { id, dir, end, long, drop, hardness, medals, far } or null. */
  async courseNear(planet, dir) { const { course, far } = await this.planner.find(planet, dir); return course && this.about(course, far); }
  /** The same, if it is known already: undefined while it is not. */
  courseAt(planet, dir) { const had = this.planner.answered(planet, dir); return had && (had.course ? this.about(had.course, had.far) : null); }
  about(course, far = 0) { const { id, dir, end, long, drop, hard, medals } = course; return { id, dir: dir.clone(), end: end.clone(), long, drop, hardness: hard, medals: { ...medals }, far, course }; }
  /** fn({ key, course, dir, place, of, time, splits, medal, best, rivals: [{ id, name, time }], tricks }) after each race. Returns what ends that. */
  onFinish(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  /** fn({ key, sport, order, place }) as soon as it is sure how one came in, in a race that somebody had asked for. */
  onPlaced(fn) { this.placers.add(fn); return () => this.placers.delete(fn); }
  /**
   * Somebody has asked one to a race, and it waits at its start from now on: for whoever comes up on foot, or rides in. Null: nobody does any more.
   * agreed: { id, planet, course (once it is known), place (this or better is asked for), far (metres one is from it), idle (one may be led) }, kept up to date by whoever gives it.
   */
  expects(agreed) { if (this.agreed === agreed) return; this.agreed = agreed; this.armed = true; this.stepping = false; if (this.state === 'wait') this.#clear(); }
  /** Everything ridden, for a board to hang up. */
  records() { return this.book.all(); }

  /**
   * It begins, for whoever stands on their board: on a given course (as courseNear tells it), or the nearest there is.
   * rivals: [{ id, name, kind?, dares? }], or a function of the course that gives them; they stay for the races after it. False where it cannot.
   */
  begin({ course = null, rivals = null } = {}) {
    const { run, agreed } = this; if (run.stage !== 'ride' || !run.ground.planet) return false; const { planet } = run.ground; this.who = rivals ?? this.who;
    if (!course && agreed?.course && agreed.planet === planet && agreed.far < TAKES) ({ course } = agreed); const waited = this.state === 'wait' && course === this.course; if (this.state !== 'idle' && !waited) this.#clear();
    const plain = course?.line ? course : course?.course; if (plain?.line && plain.chart.field === planet) { this.seeking = null; this.armed = false; this.#sets(plain, planet, waited); return true; }
    const at = course?.dir ? _a.copy(course.dir).normalize().clone() : run.ground.toLocal(run.ride.pos, new Vector3()).normalize(), ask = this.seeking = { planet, since: this.time };
    this.planner.find(planet, at).then(({ course: found }) => {
      if (this.seeking !== ask) return; this.seeking = null; if (run.stage !== 'ride' || run.ground.planet !== planet) return;
      if (found) this.#sets(found, planet); else this.#nowhere(planet);
    }); return true;
  }
  /** Nothing far and wide: where the nearest slope is that anybody knows, then. */
  #nowhere(planet) {
    const here = this.run.ground.toLocal(this.run.ride.pos, _a).normalize(); let least = Infinity; for (const d of this.planner.known(planet)) least = min(least, here.angleTo(_b.set(d.x, d.y, d.z).normalize()) * planet.R);
    this.say(least < Infinity ? this.kit.near : this.kit.none, least < Infinity ? { far: least < 9950 ? (least / 1000).toFixed(1) : Math.round(least / 1000) } : null, 7); this.audio?.cue('denied');
  }
  quit() { const was = this.on; this.seeking = null; if (was) { this.#clear(); this.sounds?.('leave'); } return was; }

  // ---- the keys ---------------------------------------------------------------------------

  /** The key of the race: it begins; in the middle of one it takes a second press to leave it. */
  press() {
    const { run, state } = this; if (run.stage === 'haul') return false; if (this.seeking) { this.seeking = null; return true; }
    if (!this.on) { if (run.stage !== 'ride' || run.due) return false; if (run.stuck > .7) return false; this.sounds?.('ask'); return this.begin(); }
    if (state === 'run' && !(this.leaves > this.time)) { this.leaves = this.time + SURE; return true; }
    return this.quit();
  }
  /** And once more from the top: in the blink of an eye. */
  again() {
    if (this.state === 'lift' || this.blink) return true; if (this.state === 'ready' || this.state === 'count') return true;
    this.sounds?.('again'); this.#settles(); this.blink = { t: 0, then: () => this.#stands(true) }; return true;
  }
  say(key, vars = null, lasts = 5) { this.words = { key, vars, until: this.time + lasts }; }

  // ---- how it goes ------------------------------------------------------------------------

  // (waited: it stands there already, and so do they)
  #sets(course, planet, waited = false) {
    const { run } = this, { ride, ground } = run; this.usual ??= { fills: ride.fills, power: ride.power }; this.course = course; this.planet = planet; this.key = this.keyOf(planet); this.waited = waited; this.#asks(); this.mark = null; this.result = null; this.tries = this.book.of(this.key, course.id, this.sport)?.runs ?? 0; this.goes = 0;
    if (this.free && !this.free(course, planet)) this.say('race.shipAside', null, 6); if (!waited) this.show?.sets(course, planet); const at = course.chart.fromLocal(ground.toLocal(ride.pos, _a), _p), far = hypot(at.x - course.start.x, at.z - course.start.z);
    if (far > NEAR && run.sendTo?.(course.dir)) { this.state = 'lift'; this.sent = false; this.mine = true; this.far = far; return; }
    this.state = 'lift'; this.sent = true;
  }
  #clear() { const { ride } = this.run; this.state = 'idle'; this.course = null; this.rivals = []; this.on_ = null; this.blink = null; this.black = 0; this.leaves = 0; this.holds = false; this.show?.clear(); if (this.usual) Object.assign(ride, this.usual); ride[this.kit.tank] = 1; if (this.mine) { this.run.due = null; this.mine = false; } }

  // Whether this is the one that was asked for, and how well one has to do
  #asks() { const { agreed } = this; this.asked = agreed && agreed.course === this.course ? { id: agreed.id, place: agreed.place, told: false } : null; }
  #placed() { const { asked } = this; if (!asked || asked.told) return; asked.told = true; for (const fn of this.placers) { try { fn({ key: this.key, sport: this.sport, order: asked.id, place: this.me.place }); } catch (error) { console.warn('race:', error); } } }

  #others() {
    const { course } = this; this.level = this.book.level(this.sport) ?? FIRST; this.rivals = cast(course, { ...(this.who ? { who: typeof this.who === 'function' ? this.who(course) : this.who } : {}), level: this.level, seed: `${this.tries + this.goes}`, make: this.kit.makeRival });
  }

  /** What was agreed on, and nobody has come yet; or they have, and it begins. */
  #waits(dt) {
    const { agreed, run, show } = this; if (!agreed.course || this.seeking) return; if (agreed.far > SEEN) { if (this.state === 'wait') this.#clear(); return; }
    if (this.state !== 'wait') {
      if (show && !(show.ready && this.warm)) { void show.load(); return; } const { course, planet } = agreed;
      this.state = 'wait'; this.course = course; this.planet = planet; this.key = this.keyOf(planet); this.tries = this.book.of(this.key, course.id, this.sport)?.runs ?? 0; this.goes = 1; show?.sets(course, planet); this.#others(); show?.stands(this.rivals, { first: true });
    }
    if (agreed.far < STIRS) for (const r of this.rivals) r.waits(dt, false);
    // (who could not get to it, or has just left the race, is not taken by the hand again before they have been away from it)
    if (this.stepping && !run.stage) { this.stepping = false; this.armed = false; } if (!this.armed) { this.armed = agreed.far > GOES; return; }
    if (run.stage === 'ride') { this.stepping = false; if (agreed.far < MEETS) this.begin({ course: agreed.course }); } else if (!run.stage && agreed.idle && agreed.far < STEPS) this.stepping = !!run.use(STEPS + .8);
  }

  /** Everybody to their places. */
  #stands(again) {
    const { run, course, planet } = this, { chart, line, start } = course, { ride } = run, slot = slotOf(course, 0);
    if (run.stage !== 'ride') { this.#clear(); return; }
    const p = line.at(start.s), way = _b.set(-sin(p.yaw), 0, -cos(p.yaw)).applyQuaternion(chart.turnAt(slot.x, slot.z)).clone(), at = chart.toLocal({ x: slot.x, y: chart.snow(slot.x, slot.z), z: slot.z }, new Vector3());
    run.put(at, way, { glide: !again && this.nearly }); const { PACE } = this.kit; Object.assign(ride, { fills: PACE.fills, power: PACE.power, [this.kit.tank]: PACE.first });
    this.on_ = null; this.state = 'ready'; this.t = 0; this.first = !again && !this.goes; this.goes++; this.holds = true; this.leaves = 0; this.result = null; this.words = null; this.beat = null; this.let = null; this.mapped = null; this.mark = null; this.told.length = 0;
    const kept = !again && this.waited; this.waited = false; this.#asks(); if (!kept) this.#others();
    for (const one of this.rivals) one.pace = new Pace(course.long + 80); const best = this.book.of(this.key, course.id, this.sport);
    this.me = { s: 0, i: 0, x: slot.x, z: slot.z, gate: 0, splits: [], missed: 0, score: 0, pace: new Pace(course.long + 80), place: this.rivals.length + 1, finished: null, tricks: [], off: 0, best };
    // what the splits are held against: one's own best, or else the medal that is next
    this.against = best ? { splits: best.splits, by: 'best', time: best.time } : (() => { const par = course.par.find((q) => q.name === 'bronze'); return { splits: par.splits.map((s, i) => s + (i === par.splits.length - 1 ? par.missed * this.kit.MISSED : 0)), by: 'bronze', time: course.medals.bronze }; })();
    this.show?.stands(this.rivals, { first: this.first, kept }); this.#where(0);
  }

  /** Where the player is on the course; and what of it they came by since the last look. */
  #where(dt) {
    const { run, course, me } = this, { ride, ground } = run, p = course.chart.fromLocal(ground.toLocal(ride.pos, _a), _p), { line } = course; const { x, z } = me; me.x = p.x; me.z = p.z; me.y = p.y;
    this.on_ = rampUnder(course.chart.ramps, this.on_, p.x, p.z); me.i = line.near(p.x, p.z, me.i); me.s = clamp(line.along(p.x, p.z, me.i), me.i * 4 - 8, me.i * 4 + 8); me.off = line.across(p.x, p.z, me.i);
    if (this.state !== 'run') return; me.pace.tell(me.s, this.t);
    while (me.gate < course.gates.length) {
      const g = course.gates[me.gate], by = me.s > g.s - 12 ? passes(g, x, z, p.x, p.z) : null; if (!by) break; const last = !!g.last, time = this.t - dt * (1 - by.k); if (!by.hit && !last) me.missed++;
      me.splits.push(time); const total = time + me.missed * this.kit.MISSED, than = this.against.splits[me.gate]; me.gate++;
      if (last) { me.across = by.off; this.#comesIn(total); return; }
      this.told.push({ kind: by.hit ? 'gate' : 'missed', n: me.gate - 1, off: by.off, time: total, than: than === undefined ? null : total - than }); this.show?.passed(me.gate - 1, by.hit, by.off); this.sounds?.(by.hit ? 'gate' : 'missed');
    }
  }

  /** How far each of them is ahead of the player, in seconds with what they were fined; and so who is where. */
  #gaps() {
    const { me, rivals, t } = this; let place = 1;
    for (const r of rivals) {
      const s = r.finished === null ? r.s : Infinity; let d; if (me.finished !== null) d = r.finished === null ? -max(.01, t - me.raw) : me.finished - r.finished;
      else { d = s >= me.s ? t - r.pace.at(me.s) : me.pace.at(s) - t; if (!Number.isFinite(d)) d = (min(s, me.s + 60) - me.s) / 9; r.by = d; d -= (r.missed - me.missed) * this.kit.MISSED; } r.ahead = d; if (d > 0) place++;
    }
    me.place = place; this.order = [...rivals].sort((a, b) => b.ahead - a.ahead); me.next = this.order[place - 2] ?? null; me.last = this.order[place - 1] ?? null;
  }

  #comesIn(total) {
    const { course, me, run } = this; me.finished = total; me.raw = me.splits.at(-1); this.state = 'done'; this.since = 0; this.holds = true; this.free = false; const time = Math.round(total * 100) / 100; me.finished = time; me.splits[me.splits.length - 1] = total; const { tank } = this.kit; run.ride[tank] = max(run.ride[tank], .3); Object.assign(run.ride, this.usual);
    this.#gaps(); const medal = medalOf(course.medals, time), kept = this.book.enter(this.key, course, { time, splits: me.splits, medal, tricks: me.score, name: this.nameOf(this.planet), sport: this.sport });
    this.book.learn(learned(this.book.level(this.sport), levelOf(course, time)), this.sport); this.result = { time, medal, best: kept.best, was: kept.was, first: kept.first, splits: me.splits.slice(), missed: me.missed, tricks: me.score, next: medal === 'gold' ? null : medal === 'silver' ? 'gold' : medal === 'bronze' ? 'silver' : 'bronze', settled: false, against: this.against };
    if (!me.missed) this.#placed();      // (whoever is still on the way cannot come in before one any more)
    this.show?.finished(medal, me.across ?? 0); this.sounds?.(medal ? 'medal' : 'finish');
  }

  /** Whoever is still on the way when one leaves has their time all the same: so that it is told how it ended. */
  #settles() {
    if (this.state !== 'done' || this.result.settled) return; for (const r of this.rivals) for (let k = 0; r.finished === null && k < 200; k++) r.run(1); this.#ends();
  }
  #ends() {
    const { me, course, result } = this; this.#gaps(); result.settled = true; this.#placed(); this.book.placed(this.key, course.id, me.place, this.sport); const rivals = this.rivals.map(({ id, name, finished }) => ({ id, name, time: finished })); result.place = me.place;
    const told = { key: this.key, sport: this.sport, course: course.id, dir: course.dir.clone(), place: me.place, of: rivals.length + 1, time: result.time, splits: result.splits.slice(), medal: result.medal, best: result.best, rivals, tricks: result.tricks, missed: result.missed };
    for (const fn of this.listeners) { try { fn(told); } catch (error) { console.warn('race:', error); } }
  }

  /** Something the board has done: Ride's own events. */
  heard(e) {
    if (this.state !== 'run' || e.kind === 'leave') return; const { me, run } = this; if (e.kind === 'fall') { this.told.push({ kind: 'fall' }); return; }
    const sum = this.kit.points(e); if (!sum) return; me.score += sum; const gain = this.kit.charge(sum); run.ride.feed(gain); this.told.push({ kind: 'trick', e, sum, gain }); this.sounds?.('gain', sum);
  }

  /** What has to be made ready to be drawn, before it is. */
  get roots() { return this.show?.roots ?? []; }

  // ---- what BoardRun asks -------------------------------------------------------------------

  /** How high what is made of light stands over the snow at (x, z) of the ground they ride on. */
  over(x, z) {
    const { on_, run } = this; if (!on_) return 0; const { ground } = run;
    if (this.mapped !== ground.origin.x + ground.origin.y) {
      const { chart } = this.course, o = chart.fromLocal(ground.toLocal(_a.set(0, 0, 0), _b), _p), ox = o.x, oz = o.z, e = chart.fromLocal(ground.toLocal(_a.set(40, 0, 0), _b), _p); this.map = [ox, oz, (e.x - ox) / 40, (e.z - oz) / 40]; this.mapped = ground.origin.x + ground.origin.y;
    }
    const [ox, oz, a, b] = this.map; return rampAt(on_, ox + a * x - b * z, oz + b * x + a * z);
  }

  /** Once a frame, after the board. ctx: as for that. */
  update(dt, ctx) {
    const live = ctx.paused ? 0 : dt; this.time += live; const { run } = this;
    if (this.seeking && run.stage !== 'ride') this.seeking = null;
    if (this.on) { if (ctx.state !== 'walk' || run.stage !== 'ride' && !(this.state === 'lift' && run.stage === 'haul') || run.ground.planet !== this.planet) { this.#settles(); this.#clear(); } else if (live) this.#goes(live); }
    else if (live) { if (this.agreed) this.#waits(live); if (!this.on && !this.seeking) this.#looks(); }
    this.show?.update(live, this, ctx);
  }
  /** Who stands on their board may ask any moment: the hill is looked over while they do. */
  #looks() {
    const { run, planner } = this; if (run.stage !== 'ride' || run.ride.speed > 2 || !(this.time > (this.looked ?? 0)) || planner.busy || typeof Worker === 'undefined') return;
    this.looked = this.time + 3; const { planet } = run.ground, at = run.ground.toLocal(run.ride.pos, _b).normalize(); if (planet && !planner.answered(planet, at)) void planner.find(planet, at);
  }

  #goes(dt) {
    const { run, state } = this;
    if (this.blink) { const b = this.blink, was = b.t, [shut, opens, over] = b.long ? [.42, .95, 1.60] : [.16, .20, .46]; b.t += dt; if (was < shut && b.t >= shut) b.then(); this.black = smooth(0, shut - .02, b.t) * (1 - smooth(opens, over, b.t)); if (b.t > over) { this.blink = null; this.black = 0; } if (b.t < shut) return; }
    if (state === 'lift') {
      if (this.waited) for (const r of this.rivals) r.waits(dt, false);
      if (run.stage === 'haul') { this.sent = true; this.mine = false; return; } if (run.due === 'haul') return; if (!this.sent) { this.#clear(); return; }      // (called off)
      // stood still first, then to the line
      const { ride, ground } = run, p = this.course.chart.fromLocal(ground.toLocal(ride.pos, _a), _p), far = hypot(p.x - this.course.start.x, p.z - this.course.start.z); this.holds = true; if (ride.speed > 1.2 && far > GLIDES || !ride.grounded || ride.down || this.free && !this.free(this.course, this.planet)) return;
      if (far > NEAR * 3 && run.sendTo) { this.#clear(); return; } this.nearly = far < GLIDES; if (this.nearly) this.#stands(false); else this.blink ??= { t: 0, long: far > NEAR, then: () => this.#stands(false) }; return;
    }
    this.t += dt; const k = this.first ? 0 : 1; if (state === 'ready' || state === 'count') for (const r of this.rivals) r.waits(dt, state === 'count' && this.t > -BEATS[k] * 1.6);
    if (state === 'ready') { this.#where(dt); if (this.t >= SHOWN[k]) { this.state = 'count'; this.t = -3 * BEATS[k]; this.beat = null; } }
    if (this.state === 'count') { this.#where(dt); const beat = Math.ceil(-this.t / BEATS[k] - 1e-6); if (beat !== this.beat && beat > 0) { this.beat = beat; this.told.push({ kind: 'count', n: beat }); this.show?.beat(beat); this.sounds?.('beat', beat); } this.#lets(); if (this.t >= 0) this.#off(); }
    else if (this.state === 'run') { this.#lets(); this.#rolls(dt); this.#where(dt); this.#gaps(); if (this.state === 'run') { for (const r of this.rivals) if (r.finished === null) urge(r, r.by ?? 0, dt); if (abs(this.me.off) > LOST) { this.say('race.left'); this.quit(); } } }
    else if (this.state === 'done') {
      this.since += dt; this.#rolls(dt); this.#where(dt); const { keys = {} } = run, pushes = ['KeyW', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].some((c) => keys[c]);
      if (!this.result.settled) { this.#gaps(); if (this.rivals.every((r) => r.finished !== null || this.me.missed === 0 && this.t > this.me.finished + 14)) this.#settles(); }
      // held till it stands, and then for as long as they look
      if (this.holds && this.since > 1.2 && (pushes || abs(this.#stick()) > .4)) this.holds = false;
      const g = this.course.gates.at(-1); if (!this.holds && hypot(this.me.x - g.x, this.me.z - g.z) > CLOSES && this.since > 4) { this.#settles(); this.#clear(); }
    }
  }
  #stick() { const m = this.pad?.(); return m ? hypot(m.x || 0, m.y || 0) : 0; }

  /** The others, on by dt. */
  #rolls(dt) { for (const r of this.rivals) { if (r.finished !== null && r.rests > 6) continue; r.update(dt); if (r.finished === null) r.pace.tell(r.s, this.t); else { if (r.rests === undefined) { r.rests = 0; this.told.push({ kind: 'in', name: r.name, time: r.finished }); } r.rests += dt; } } }

  // Who lets go of the jump key just when it begins is off with a kick
  #lets() {
    const held = !!this.run.keys?.Space, { t } = this; if (this.held && !held && this.let === null && t > -1.2) { this.let = t; if (t < -EARLY) this.told.push({ kind: 'early' }); } this.held = held;
    if (this.state === 'run' && this.let !== null && this.let !== true && this.let >= -EARLY && this.let <= LATE) { const { ride } = this.run, much = KICK * (1 - .5 * abs(this.let) / LATE); ride.vel.addScaledVector(_a.copy(ride.nose).setLength(1), much); this.told.push({ kind: 'kick' }); this.sounds?.('kick'); this.let = true; }
  }
  #off() { const { run } = this; this.state = 'run'; this.holds = false; run.waits = false; run.stale = { ...run.stale, spent: !!run.keys?.Space }; this.told.push({ kind: 'go' }); this.show?.goes(); this.sounds?.('go'); for (const r of this.rivals) r.left = this.t; }

  // ---- what the corner and the prompt say ------------------------------------------------------

  /** What it has to say, in the place where hints stand. */
  says(t) { const { words } = this; return words && this.time < words.until ? t(words.key, words.vars) : ''; }
  prompt(t) {
    if (this.state === 'run' && this.leaves > this.time) return t('race.promptLeave'); if (this.state === 'count' || this.state === 'ready') return t('race.promptStart');
    return '';
  }
  /** The two keys in the corner. */
  lift(t) { return this.state === 'lift' ? this.mine ? { say: t('board.liftComes'), coming: true } : null : this.state === 'run' || this.state === 'done' ? { key: 'R', say: t('race.again') } : null; }
  call(t) {
    const { run } = this; if (run.stage !== 'ride' || run.due && !this.on) return null; if (this.seeking) return { key: KEY, say: t('race.seeking'), coming: true };
    return { key: KEY, say: t(this.on ? 'race.leave' : 'race.begin') };
  }
}
