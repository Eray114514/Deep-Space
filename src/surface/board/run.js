// PTARMIGAN in the game: a board for the snow, thought of as a small craft. It comes down
// on a line from the hoist that brings the rover, is stepped on, ridden, looked at from
// behind or out of the helmet; at the foot of the hill the hoist takes up whoever stands on
// it to where the run began, and when they have stepped off it fetches the board again.
// It borrows the walker's eye (WalkControls), so that all that follows the walker goes along.
import * as THREE from 'three';
import { keys } from '../../controls.js';
import { pad } from '../../pad-state.js';
import { groundUnder } from '../../tread-ground.js';
import { compassAt, runFrom, snowy, step, worth } from '../../atlas/slopes.js';
import { loadKit } from '../../rover/model.js';
import { Plumes } from '../../rover/plume.js';
import { GroundPatch } from '../../rover/patch.js';
import { EdgeSpray, SnowBoard } from '../snow-gear.js';
import { spine } from '../explorer/posture.js';
import { Pose, REST } from '../explorer/rig.js';
import { BoardEye } from './eye.js';
import { SnowGround } from './ground.js';
import { Haul, STRAPS, Swing, hangs, moments, workPose } from './lift.js';
import { BOARD, Ride } from './ride.js';
import { HOLDS, Sling, TAKES, ringOf } from './sling.js';
import { BoardSound } from './sound.js';
import { ACROSS, Rider, SEATS } from './stance.js';
import { Trail } from './trail.js';

const { clamp, lerp, smoothstep, smootherstep, damp } = THREE.MathUtils;
const { abs, atan2, cos, hypot, max, min, sign, sin, PI } = Math;
const V = THREE.Vector3, Q = THREE.Quaternion, UP = new V(0, 1, 0), ACROSS_BACK = ACROSS.clone().invert();
const REACH = 2.4;                              // metres from it at which it can be stepped on
const ON = 2.6, OFF = 2.05, BESIDE = .40;       // seconds to step on and off; metres behind it where one stands
const LET = 1.6;                                // so slow, or slower, one may step off
const AFLOAT = .7;                              // how much of what drives it the water takes: less than its engine gives
const WADES = .9;                               // metres of water one still steps down into
const TOO = 46, WAITS = 90;                     // metres one goes from it, or seconds one leaves it, before it is fetched
const LOOSE = .7;                               // seconds after the straps let go of it: they have folded away, and it lies still
const STEEP = 1.15;                             // metres to a metre: steeper than that it is not set down
const HIGHER = 40, FARTHEST = 12000, NEAR_TOP = 60;
const AGAIN = 160;                              // metres from where one stepped off it, within which it is the same run still
const KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyC', 'ControlLeft', 'ShiftLeft', 'ShiftRight', 'MouseRight', 'Space'];
const FLAME = new Q().setFromUnitVectors(new V(0, -1, 0), new V(0, 0, -1));

const _a = new V(), _b = new V(), _c = new V(), _d = new V(), _e = new V(), _f = new V(), _q = new Q(), _r = new Q(), _s = new Q(), _m = new THREE.Matrix4();
const wrap = (a) => atan2(sin(a), cos(a));

export class BoardRun {
  /**
   * scene; front: the layer drawn over the clouds; walk: WalkControls; audio; rocks, flora, struck, ship: as for the
   * MotorPool; tracks: GroundTracks; pool: the MotorPool, whose hoist it is; slopes(planet): directions of the runs that
   * are known there; cut(): the picture has jumped.
   */
  constructor({ scene, front = 0, walk, audio, rocks, flora, struck, tracks, ship, pool, slopes, cut }) {
    Object.assign(this, { scene, front, walk, audio, pool, parkedShip: ship, slopes, cut });
    const about = { rocks, trees: flora, struck };
    this.where = 'orbit';                       // orbit | slung | snow
    this.stage = null;                          // of who rides: null | 'walk' | 'on' | 'ride' | 'haul' | 'off'
    this.ground = new SnowGround(about); this.scout = new GroundPatch(about);
    this.race = null;                           // a BoardRace (../race/race.js), if there is one: what it sets up stands on the snow
    this.ride = new Ride({ height: (x, z) => this.#floor(x, z), ahead: (x, z) => (this.ground.planet ? this.ground.ahead(x, z) + this.#ramp(x, z) : 0) });
    this.ride.parked = true;
    this.rider = new Rider(); this.pose = new Pose(); this.eye = new BoardEye(); this.swing = new Swing(); this.sling = new Sling(); this.belt = new V();
    this.trail = new Trail(tracks); this.sound = new BoardSound(audio);
    this.input = {}; this.stale = {}; this.time = 0; this.t = 0; this.open = [1, 1]; this.fold = 0;
    this.chase = true;                          // as it was looked at last
    this.top = null;                            // where the run began: { planet, dir }
    this.due = null; this.black = 0; this.stone = 0; this.heat = 0;
    this.offset = new V(); this.twist = new Q(); this.puff = 0;
  }

  #ramp(x, z) { return this.race?.on ? this.race.over(x, z) : 0; }
  #floor(x, z) { return this.ground.planet ? this.ground.height(x, z) + this.#ramp(x, z) : 0; }

  say(key, vars, lasts = 4.5) { this.words = { key, vars, until: this.time + lasts }; return true; }
  #no(why, vars) { this.say(why, vars); this.audio.cue('denied'); return true; }

  load() {
    return this.loading ??= loadKit('slope', { show: (view) => this.wanted && view.onFoot }).then((kit) => {
      this.board = new SnowBoard(kit); this.board.root.visible = false; this.scene.add(this.board.root);
      this.fire = this.board.nozzles.map((_, i) => new Plumes(this.scene, [[0, 0, 0]], { scale: .0165 / .35, seed: 3 + i, name: 'board-plume', quick: 30 }));
      this.spray = new EdgeSpray(this.scene); this.ready = true;
    }).catch((error) => { this.loading = null; console.warn('snowboard:', error); });
  }
  get roots() { return this.ready ? [this.board.root] : []; }

  get aboard() { return this.stage !== null && this.stage !== 'walk'; }
  /** Seen from behind and not out of the helmet. */
  get outside() { return this.aboard && !this.eye.within; }
  get planet() { return this.where === 'orbit' ? null : this.ground.planet; }
  get g() { return this.planet?.gravity || 9.8; }
  /** Whether the hoist still has hold of it: once the straps are off it lies there to be ridden, however long the hoist takes to be gone. */
  get held() { const { work } = this; return !!work && !(work.kind === 'bring' && work.t >= work.when.free + LOOSE); }
  get stirring() { return this.aboard || !!this.work; }
  get fov() { return this.aboard ? this.eye.fov : 0; }
  /** Planet-local, where it lies or will. */
  spot(planet) { return this.where !== 'orbit' && this.ground.planet === planet ? this.ground.toLocal(this.ride.at, _spot) : null; }
  /** Metres from their boots to it. */
  distance() { const { walk } = this, at = this.spot(walk.planet); return at ? at.distanceTo(_a.copy(walk.posLocal).setLength(walk.posLocal.length() - walk.eyeHeight)) : Infinity; }

  // ---- asking for it ----------------------------------------------------------------

  /** What asking for it would do now: { can, why (words), out (it is here already) }. */
  about() {
    const { walk } = this, { planet } = walk;
    if (this.where !== 'orbit') return { can: this.where === 'snow' && !this.work, out: true, why: this.where === 'slung' ? 'board.coming' : null };
    if (!planet || planet.isGasGiant || planet.landable === false) return { can: false, why: 'board.no.snow' };
    if (walk.swimming || walk.swimBlend > .3) return { can: false, why: 'board.no.snow' };
    // Where there is snow it comes: whether a hill is worth it is for whoever stands on it to say.
    // (it is looked at again when one has gone some way)
    const { seen } = this;
    if (!(seen?.planet === planet && seen.at.distanceToSquared(walk.posLocal) < 36 && this.time - seen.when < 40)) { const can = this.#snowAbout(planet, _a.copy(walk.posLocal).normalize()); this.seen = { planet, at: walk.posLocal.clone(), when: this.time, can, why: can ? null : 'board.no.snow' }; }
    return this.seen;
  }

  /** Snow underfoot, or some paces off. */
  #snowAbout(planet, dir) {
    if (groundUnder(planet, dir).ground === 'snow') return true;
    const e = {}, n = {}; compassAt(dir, e, n);
    for (const far of [9, 18, 30]) for (let k = 0; k < 8; k++) if (groundUnder(planet, _b.copy(step(dir, e, n, far * cos(k * PI / 4), far * sin(k * PI / 4), planet.R))).ground === 'snow') return true;
    return false;
  }

  /** Asked for on the wrist: brought, or taken away. */
  call() {
    if (this.stage) return false;
    if (this.where !== 'orbit') { if (this.where === 'snow') this.#ask('fetch'); return true; }
    if (!this.ready || !this.pool.ready) { this.wanted = true; this.load(); this.pool.load(); return this.say('board.wait'); }
    const { can, why } = this.about(); if (!can) return this.#no(why);
    const site = this.#site(); if (!site) return this.#no('board.no.room');
    this.site = site; this.#ask('bring'); return true;
  }

  #ask(kind) { this.due = kind; if (!this.pool.free) this.say('board.busy'); }
  /** Laid ready at a place, while nobody is near enough to see it: at, nose (both planet-local). It stays there until somebody has ridden it, for as long as it is `kept`. */
  lays(planet, at, nose) {
    if (!this.ready || this.stage || this.work || this.where !== 'orbit') return false; const { ground, ride } = this; this.due = null;
    ground.lay(planet, at, nose); ground.gather(0, 0, 0, this.parkedShip(), 0); ride.gravity = planet.gravity || 9.8; ride.parked = true; ride.hung = 0; ride.reset(0, 0, 0);
    this.where = 'snow'; this.touched = false; this.left = undefined; this.open.fill(1); this.fold = 0; this.trail.end(); this.offset.setScalar(0); this.twist.identity(); this.kept = true; return true;
  }
  /** Sent down to such a place, for whoever is there already. */
  brings(at, nose) { if (!this.ready || !this.pool.ready || this.stage || this.work || this.due || this.where !== 'orbit') return false; this.site = { at: at.clone(), nose: nose.clone(), far: 400 }; this.kept = true; this.#ask('bring'); return true; }

  /**
   * Room for it some paces off, and over it for the hoist: { at (planet-local), nose (planet-local direction) }. Before
   * whoever asked, the nearer the better, where they walk to it without a climb; behind them only if there is nothing ahead.
   */
  #site() {
    const { walk, scout } = this, { planet } = walk, up = _a.copy(walk.posLocal).normalize().clone(), east = new V(), north = new V(), ship = this.parkedShip(), car = this.pool.where === 'ground' && this.pool.patch.planet === planet ? this.pool.stand.local : null;
    walk.frame(up, east, north);
    const spots = []; for (const far of [7, 8.5, 10.5, 13, 16, 20]) for (const turn of [0, .3, -.3, .6, -.6, .95, -.95, 1.4, -1.4, 2, -2, 2.6, -2.6, PI]) spots.push({ far, turn, cost: far + 5 * abs(turn) + 9 * smoothstep(abs(turn), 1.2, 2) });
    spots.sort((a, b) => a.cost - b.cost); let best = null;
    for (const { far, turn, cost } of spots) {
      if (best && cost >= best.cost) break;
      const a = walk.yaw + turn, way = new V().copy(north).multiplyScalar(cos(a)).addScaledVector(east, sin(a)), dir = new V().copy(walk.posLocal).addScaledVector(way, far).normalize();
      if (groundUnder(planet, dir).ground !== 'snow') continue;
      const at = dir.clone().multiplyScalar(planet.surfaceRadius(dir));
      if (car && car.distanceTo(at) < 8 || ship?.planet === planet && ship.local.distanceTo(at) < 26) continue;
      scout.lay(planet, at, way); scout.gather(0, 0, 0, ship);
      const h = (x, z) => scout.height(x, z), fall = new V(h(-1, 0) - h(1, 0), 0, h(0, -1) - h(0, 1)).multiplyScalar(.5), steep = fall.length();
      if (steep > STEEP || scout.water(0, 0) - h(0, 0) > .02) continue;
      if (scout.trunks.some((t) => hypot(t.x, t.z) < 6.5) || scout.stones.some((s) => hypot(s.x, s.z) < 1.5 + Math.sqrt(s.reach)) || scout.logs.some((l) => hypot(l.x, l.z) < 4)) continue;
      // the bridge of it: no hump under the middle, no hole
      let rough = 0; for (const [x, z] of [[.8, 0], [-.8, 0], [0, .8], [0, -.8]]) rough = max(rough, abs(h(x, z) - h(0, 0) + fall.x * x + fall.z * z)); if (rough > .22) continue;
      const hard = this.#wayTo(planet, dir, far); if (!Number.isFinite(hard)) continue;
      const whole = cost + hard + 14 * max(0, steep - .55); if (best && whole >= best.cost) continue;
      // across the hill, and who stands on it looks down it; where it is level, away from whoever asked
      if (steep > .07) fall.setY(0).normalize(); else fall.set(0, 0, -1);
      best = { at, nose: new V(fall.z, 0, -fall.x).applyQuaternion(scout.turn), cost: whole };
    }
    return best;
  }

  /** What it takes to walk there: no gully between, nothing to climb over, no wall. The more it goes up, the more it costs. */
  #wayTo(planet, dir, far) {
    const from = _d.copy(this.walk.posLocal).normalize(), n = Math.ceil(far / 1.2), highs = [];
    for (let i = 0; i <= n; i++) highs.push(planet.surfaceRadius(_e.copy(from).lerp(dir, i / n).normalize()));
    const first = highs[0], last = highs[n]; let up = 0;
    for (let i = 1; i <= n; i++) {
      const rise = highs[i] - highs[i - 1], line = lerp(first, last, i / n), pace = far / n;
      if (rise > 1.15 * pace || -rise > 1.7 * pace || highs[i] - line > 1.6 || line - highs[i] > 1.6) return Infinity;
      up += max(0, rise);
    }
    return 1.5 * up;
  }

  // ---- what the hoist does for it ----------------------------------------------------

  #begin(kind, haul = null) {
    const { pool, ground, walk } = this, laid = pool.pad(ground); laid.kind = 'snow';
    const work = { kind, g: this.g, haul, when: moments(kind, haul), way: null, t: 0, pad: laid, hook: new V(), ends: [new V(), new V()] };
    const flight = pool.lend({ pad: laid, g: work.g, seen: ground.toPatch(walk.posLocal, _a).clone(), fly: (dt) => { if (this.flown) this.flown = false; else this.#fly(dt); }, done: () => { this.work = null; if (kind === 'fetch') this.where = 'orbit'; } });
    if (!flight) return false;
    work.way = flight.way; work.flight = flight; this.work = work; this.due = null; this.flown = false; return true;
  }

  /** What is waited for begins as soon as the hoist is free. */
  #turn() {
    const { due, pool, ground, ride, site } = this; if (!due || !pool.free || this.work) return;
    if (due === 'bring') {
      const { planet } = this.walk; if (!planet || site.at.distanceTo(this.walk.posLocal) > (site.far ?? 60)) { this.due = null; return; }
      ground.lay(planet, site.at, site.nose); ground.gather(0, 0, 0, this.parkedShip(), 0); ride.gravity = planet.gravity || 9.8; ride.parked = true; ride.hung = 0; ride.reset(0, 0, 0);
      this.where = 'slung'; this.touched = false; this.left = undefined; this.open.fill(1); this.fold = 1; this.trail.end(); this.offset.setScalar(0); this.twist.identity();
      if (!this.#begin('bring')) this.where = 'orbit'; else { this.audio.cue('recall'); this.say('board.coming'); }
    } else if (due === 'fetch') {
      if (this.where !== 'snow' || this.stage) { this.due = null; return; }
      this.#lay(ride.pos); this.#begin('fetch');
    } else if (due === 'haul') { if (this.stage !== 'ride') this.due = null; else this.#rise(); }
  }

  #fly(dt) {
    const { work, pool, ride } = this, { pose } = pool, { when, kind } = work, was = work.t; work.t += dt; const { t } = work, at = (s) => was < s && t >= s;
    work.flight.t = t; workPose(t, work, pose); pose.held = false; pose.slack = 0;
    this.winds = pose.winds;
    if (kind === 'haul' && t >= when.taut && t < when.free) {
      if (at(when.taut) || !work.swings) { if (!at(when.taut)) hangs(t, work, pose, work.hook); this.swing.begin(work.hook, pose.hoist.position); work.swings = true; work.more = max(0, work.hook.distanceTo(pose.hoist.position) - pose.paid) + .004; work.since = t; }
      this.swing.update(dt, pose.hoist.position, pose.paid + work.more * (1 - smootherstep(t, work.since, work.since + 1.6)), work.g, this.air ?? 1, t > when.there - 5 ? 2.2 : 1.1); work.hook.copy(this.swing.at);
    } else hangs(t, work, pose, work.hook);
    pose.hook = work.hook;
    if (kind === 'haul') {
      pose.ends = null; pose.belt = null; if (at(when.hooked) || at(when.free)) this.sound.hook();
      if (t >= when.free) { work.slip ??= work.held.clone().sub(work.hook); work.hook.addScaledVector(work.slip, 1 - smootherstep(t, when.free, when.free + 1.1)); }
      return;
    }
    if (kind === 'bring' && this.aboard) { pose.ends = null; return; }     // (it is off up again, and they are on their way)
    // the board, on two straps from the hook to its seats
    const free = kind === 'bring' ? t >= when.free : t < when.taut; pose.ends = free ? null : work.ends;
    if (at(kind === 'bring' ? when.free : when.taut)) this.sound.hook();
    if (kind === 'fetch' && t >= when.taut) this.where = 'slung';
    if (kind === 'bring' && t >= when.free) this.where = 'snow';
    if (kind === 'bring' && at(when.down)) this.trail.rests(ride, this.ground);
    const hung = kind === 'bring' ? 1 - smoothstep(t, when.down - .35, when.down) : smoothstep(t, when.taut, when.taut + .5);
    ride.update(dt, NOTHING);                                       // (how it lies)
    if (hung > 0) {
      const place = work.pad.toLocal(_a.copy(work.hook).addScaledVector(UP, -STRAPS), _b); this.ground.toPatch(place, _a);
      _q.setFromAxisAngle(_c.set(1, 0, 0), .05 * sin(t * 1.9)).multiply(_r.setFromAxisAngle(_c.set(0, 0, 1), .07 * sin(t * 1.4 + 1))); _r.setFromAxisAngle(UP, .22 * sin(t * .37) * smoothstep(pose.paid, 2, 6));
      const yaw = _s.setFromAxisAngle(UP, atan2(-ride.nose.x, -ride.nose.z)).multiply(_r).multiply(_q);
      ride.at.lerp(_a, hung); ride.turn.slerp(yaw, hung);
    }
    ride.up.set(0, 1, 0).applyQuaternion(ride.turn);
    work.ends.forEach((end, i) => work.pad.toPatch(this.ground.toLocal(_a.set(0, .07, SEATS[i].x).applyQuaternion(ride.turn).add(ride.at), _b), end));
    this.fold = kind === 'bring' ? 1 - smoothstep(t, when.free, when.free + .6) : smoothstep(t, when.hooked, when.taut);
  }

  /** Up the hill again, to where the run began, or to a height near by: whenever one likes. */
  haul() {
    if (this.race?.on) return this.race.again();
    if (this.stage !== 'ride' || this.due === 'haul') return false;
    const to = this.#summit(); if (!to) return this.#no('board.atTop'); this.goes = to;
    this.due = 'haul'; this.say(this.pool.free ? 'board.hoist' : 'board.busy', null, 7); this.audio.cue('recall'); return true;
  }

  /** Up to a place somebody else has chosen: a planet-local direction. */
  sendTo(dir) { if (this.stage !== 'ride' || this.due === 'haul') return false; this.goes = dir.clone(); this.due = 'haul'; this.audio.cue('recall'); if (!this.pool.free) this.say('board.busy', null, 7); return true; }
  /** There at once, stood still, the nose along `way` (both planet-local). The picture jumps, and it is for whoever asks to hide that; or, with `glide`, it does not. */
  put(at, way, { glide = false } = {}) {
    if (this.stage !== 'ride') return false; const { ride, ground, eye, offset, twist } = this; this.due = null; this.goes = null; this.halting = false;
    this.#lay(ground.toPatch(at, new V())); offset.copy(ride.at); twist.copy(ride.turn);
    const to = _a.copy(way).applyQuaternion(ground.back); ride.parked = false; ride.reset(0, 0, atan2(-to.x, -to.z)); ride.update(1e-3, STILL); this.trail.end(); this.trick = null; this.stale = {}; this.stuck = 0; this.looks = null; this.rises = 0;
    // (from close by they are drawn there, and nothing jumps)
    if (glide) { offset.sub(ride.at); twist.multiply(_q.copy(ride.turn).invert()); } else { offset.setScalar(0); twist.identity(); eye.fresh = true; eye.yaw = eye.pitch = 0; this.cut(); } this.told = null; return true;
  }

  /** How far under the top of this run they are, in metres. */
  get below() { return this.stage === 'ride' && this.top?.planet === this.ground.planet ? max(0, this.top.high - this.ground.toLocal(this.ride.pos, _d).length()) : 0; }

  #summit() {
    const { planet } = this.ground, here = this.ground.toLocal(this.ride.pos, _d).clone(), high = here.length(), dir = here.clone().normalize();
    const over = (d, least) => { const far = dir.angleTo(d) * planet.R; return far > NEAR_TOP && far < FARTHEST && planet.surfaceRadius(d) > high + least; };
    if (this.top?.planet === planet && over(this.top.dir, 25)) return this.top.dir.clone();
    // a run that is known, begun lower than this or never: the nearest of them
    let best = null, least = 4500; for (const s of this.slopes(planet)) { _e.set(s.x, s.y, s.z).normalize(); const far = dir.angleTo(_e) * planet.R; if (far < least && over(_e, HIGHER)) { best = _e.clone(); least = far; } }
    return best ?? this.#crest(planet, dir);
  }

  /** The best to ride down of the heights round about; or the highest that lies in snow. */
  #crest(planet, dir) {
    const e = {}, n = {}, see = planet.R / 30, found = []; compassAt(dir, e, n); const low = planet.height(dir, see);
    for (const far of [260, 420, 650, 950, 1350, 1900, 2600, 3500]) for (let k = 0; k < 12; k++) {
      const a = (k + far % 7 / 7) * PI / 6, d = step(dir, e, n, far * cos(a), far * sin(a), planet.R), h = planet.height(d, see), more = h - low;
      if (more > HIGHER && snowy(planet, d, h)) found.push({ d, more, far, likely: more - .05 * far });
    }
    found.sort((a, b) => b.likely - a.likely); let best = null, most = 0;
    for (const f of found.slice(0, 14)) { const run = runFrom(planet, f.d, { most: 2000 }), good = (worth(run) || (run ? .3 * run.long : 0)) - .12 * f.far; if (run && (!best || good > most)) { best = f.d; most = good; } }
    best ??= found[0]?.d; return best ? new V(best.x, best.y, best.z) : null;
  }

  #rise() {
    const { ground, ride } = this, { planet } = ground, dir = this.goes ?? this.#summit(); if (!dir) { this.due = null; return; }
    // it waits stood still
    if (ride.speed > .5 || !ride.grounded || ride.down) { this.halting = true; return; }
    this.#lay(ride.pos); this.#aside(dir);
    const top = dir.clone().multiplyScalar(planet.surfaceRadius(dir)), to = ground.toPatch(top, new V());
    const haul = new Haul({ to, ground: (x, z) => this.#hillAt(x, z), g: this.g }); this.halting = false;
    if (!this.#begin('haul', haul)) return;
    this.stage = 'haul'; this.t = 0; this.goes = null; this.haulTo = { dir, top, to }; this.yawed = this.#facing(); this.words = null; this.stale = {}; this.told = null;
    this.stand = { at: ride.at.clone(), turn: ride.turn.clone() }; this.last = null; this.landed = this.looked = false; this.nod = 0; this.holds = [0, 0]; this.sling.reset(this.yawed); this.eye.first = true; this.eye.ease = 3.2; this.eye.rest = 9;
  }
  /** Not onto the ship, nor onto the car, nor over them at the height of their roofs: some way beside, and as high as it may be. */
  #aside(dir) {
    const { ground, pool } = this, { planet } = ground, ship = this.parkedShip(), stands = [];
    if (ship?.planet === planet) stands.push([ship.local, 40]); if (pool.where === 'ground' && pool.patch.planet === planet) stands.push([pool.stand.local, 14]);
    const from = ground.toLocal(this.ride.pos, new V()).normalize(), room = (d) => {
      let least = 9; for (const [local, wide] of stands) {
        // (the last of the way is low: from where it comes in, on a line)
        const at = _a.copy(local).normalize(), back = _b.copy(from).sub(d).setLength(min(130 / planet.R, from.distanceTo(d) || 1e-9)), on = clamp(_c.subVectors(at, d).dot(back) / max(back.lengthSq(), 1e-18), 0, 1); least = min(least, _c.sub(back.multiplyScalar(on)).length() * planet.R / wide);
      } return least;
    };
    if (!stands.length || room(dir) >= 1) return;
    const east = new V().crossVectors(UP_Y, dir).normalize(), north = new V().crossVectors(dir, east), was = dir.clone(); let best = -Infinity;
    for (const far of [30, 55, 85]) for (let k = 0; k < 12; k++) {
      const d = _e.copy(was).addScaledVector(east, far * sin(k * PI / 6) / planet.R).addScaledVector(north, far * cos(k * PI / 6) / planet.R).normalize(), free = room(d); if (free < 1 || groundUnder(planet, d).ground !== 'snow') continue;
      const worth = planet.surfaceRadius(d) - .25 * far; if (worth > best) { best = worth; dir.copy(d); }
    }
  }
  /** The land far off, in the axes of the ground here. */
  #hillAt(x, z) { const { planet } = this.ground, at = this.ground.toLocal(_a.set(x, 0, z), _b), r = planet.surfaceRadius(_c.copy(at).normalize(), planet.R / 30), y2 = r * r - x * x - z * z; return Math.sqrt(max(0, y2)) - this.ground.base; }

  // ---- stepping on and off -----------------------------------------------------------

  /** The key at the board: true when it was for this. reach: from how far off one goes to it. */
  use(reach = REACH) {
    if (this.stage === 'ride') {
      if (this.ride.speed > LET || !this.ride.grounded || this.ride.down) { this.say('board.stopFirst'); return true; }
      if (this.ground.deep(this.ground.toLocal(this.ride.pos, _a).normalize()) > WADES) { this.say('board.ashore'); return true; }
      this.#leave(); return true;
    }
    if (this.stage) return true;
    if (this.where !== 'snow' || this.held || this.distance() > reach || this.walk.swimming) return false;
    this.reach = reach; this.stage = 'walk'; this.t = 0; this.due = null; return true;
  }
  /** Whether it is at hand. */
  near() { return this.where === 'snow' && !this.stage && !this.held && !this.walk.swimming && this.distance() < REACH; }

  /** Where one stands behind it, in the axes of the ground; and the way one looks from there. */
  #beside(out, back = BESIDE) { return out.set(0, 0, back).applyQuaternion(_q.copy(this.ride.turn).multiply(ACROSS)).add(this.ride.at); }

  // On one's own feet to the side the heels go to: round an end of it, if one stands at the other
  #walk(dt) {
    const { walk, ground, ride } = this, me = ground.toPatch(_a.copy(walk.posLocal).setLength(walk.posLocal.length() - walk.eyeHeight), _f), body = _q.copy(ride.turn).multiply(ACROSS).invert(), at = _b.copy(me).sub(ride.at).applyQuaternion(body);
    this.t += dt;
    const goal = _c.set(0, 0, BESIDE); if (at.z < .24) { const s = sign(at.x || 1); goal.set(s * 1.25, 0, at.z < -.2 && abs(at.x) < .95 ? at.z : .5); }
    const off = _d.subVectors(goal, at).setY(0), far = off.length(), there = at.z >= .24 && far < .14; this.arrived = there || this.arrived && far < .3;
    const way = this.arrived ? _e.set(0, 0, -1) : _e.copy(off).normalize(); way.applyQuaternion(body.invert()).applyQuaternion(ground.turn);
    const up = _a.copy(walk.posLocal).normalize(), east = _east, north = _north; walk.frame(up, east, north);
    const want = atan2(way.dot(east), way.dot(north)), turn = wrap(want - walk.yaw); walk.yaw += clamp(turn, -3.2 * dt, 3.2 * dt) * min(1, .25 + abs(turn)); walk.pitch = damp(walk.pitch, -.80, 3, dt);
    const was = KEYS.map((k) => keys[k]); for (const k of KEYS) keys[k] = false; keys.KeyW = !this.arrived && abs(turn) < clamp(far * .9, .16, 1.1);   // (close by they turn first: a walk that turns as it goes runs round it)
    walk.update(dt); KEYS.forEach((k, i) => { keys[k] = was[i]; });
    // (and shown stepping on from the same frame: how one stands on it already is not seen yet)
    if (this.arrived && abs(turn) < .12 || this.t > 4.5 && far < .8) { this.#board(); return this.carry(min(dt, 1 / 60), keys, this.minded); }
    else if (this.t > 6 || this.distance() > this.reach + 1.5) { this.stage = null; this.arrived = false; }
    return true;
  }

  #board() {
    const { walk, ride, eye, rider, ground } = this;
    this.stage = 'on'; this.t = 0; this.arrived = false; this.touched = true; ride.parked = true; ride.fuel = 1; rider.reset();
    ride.update(1e-3, NOTHING); rider.update(1 / 60, ride, this.pose);
    // where they really stand, so that no foot jumps
    const foot = ground.toPatch(_a.copy(walk.posLocal).setLength(walk.posLocal.length() - walk.eyeHeight), _b).sub(ride.at).applyQuaternion(_q.copy(ride.turn).multiply(ACROSS).invert());
    this.stood = new V(clamp(foot.x, -.35, .35), 0, clamp(foot.z, .28, .62));
    this.fromEye = { at: ground.toPatch(walk.posLocal, new V()), quat: ground.back.clone().multiply(walk.quat) };
    eye.fresh = true; eye.ease = 3.0; eye.first = true; eye.yaw = eye.pitch = 0; walk.hSpeed.set(0, 0, 0); this.#tell();
    this.beganAt = this.time;
    // the run begins here; unless they only stood beside it for a while
    const here = ground.toLocal(ride.pos, new V()), dir = here.clone().normalize(), { top, rested } = this;
    if (!(top?.planet === ground.planet && rested?.angleTo(dir) * ground.planet.R < AGAIN && top.high > here.length())) this.top = { planet: ground.planet, dir, high: here.length() };
    this.fold = 0;
  }

  #leave() {
    const { ride, eye } = this; this.stage = 'off'; this.t = 0; this.due = null; this.goes = null; this.rested = this.ground.toLocal(ride.pos, new V()).normalize(); this.halting = false; this.stood = new V(0, 0, BESIDE); this.chase = !eye.first; eye.first = true; eye.ease = 3.6; eye.yaw = eye.pitch = 0; ride.vel.set(0, 0, 0); this.trail.end();
    this.fromEye = null;
  }

  /** One foot after the other between the snow behind it and the seats; `k`: how far each has got; next: which of them is looked at, 0 the front one. */
  #step(pose, k, lean, next) {
    const { stood, ride } = this, grav = _a.copy(UP).applyQuaternion(_q.copy(ride.turn).multiply(ACROSS).invert());
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, seat = pose.ankle[i], from = _b.set(stood.x + s * .11, REST.ankle.y + .004, stood.z + .035), u = smootherstep(k[i], 0, 1), up = sin(PI * u);
      seat.lerpVectors(from, _c.copy(seat), u); seat.y += .17 * up; seat.z += .03 * up;
      pose.foot[i].slerpQuaternions(_q.setFromAxisAngle(UP, -s * .12), _r.copy(pose.foot[i]), u); pose.toe[i] = 0;
      if (up > .01) pose.foot[i].multiply(_q.setFromAxisAngle(_c.set(1, 0, 0), -.30 * sin(2 * PI * u)));
      pose.knee[i].lerp(_c.set(s * .08, .1, -1), 1 - u);
    }
    // the weight goes over whichever foot stays
    const on = smoothstep((k[0] + k[1]) / 2, .1, .95), hip = lerp(.96, pose.pelvis.length(), on) - .035 * (sin(PI * k[0]) + sin(PI * k[1]));
    _b.set(lerp(stood.x, pose.pelvis.x, on), 0, lerp(stood.z + .02, pose.pelvis.z * .5, on)); _b.x += .07 * sin(PI * min(1, k[0] * 1.1)) - .11 * sin(PI * k[1]);
    pose.pelvis.lerpVectors(_c.copy(grav).multiplyScalar(hip).add(_b), _d.copy(pose.pelvis), smoothstep(k[1], .4, 1));
    // (upright on the snow: how one rides comes with the board)
    pose.pelvisQ.slerp(_q.setFromUnitVectors(UP, grav), 1 - on); pose.waistQ.slerp(LEVEL, 1 - on); pose.chestQ.slerp(LEVEL, 1 - on);
    // looked at while it is done: bent to it a little
    const bend = lean * (1 - .5 * on); pose.pelvisQ.multiply(_q.setFromAxisAngle(_c.set(1, 0, 0), -.10 * bend)); pose.chestQ.multiply(_q.setFromAxisAngle(_c, -.14 * bend));
    // the eyes are on the seat that is next
    spine(pose, _d).add(pose.pelvis); _b.set(lerp(SEATS[0].x, SEATS[1].x, next), .08, 0).sub(_d);
    pose.headQ.slerp(_q.setFromAxisAngle(_c, max(-1.25, atan2(_b.y, hypot(_b.x, _b.z)))).premultiply(_r.setFromAxisAngle(UP, clamp(atan2(-_b.x, max(.42, -_b.z)), -.6, .6))), lean);
  }

  /** The whole of who stands there moved so that the eyes are at `at` (in the axes of the ground): for as much of it as `much`. */
  #lines(pose, at, much) {
    const { ride, eye } = this; if (much <= 0) return; eye.helmet(ride.at, ride.turn, pose);
    pose.pelvis.addScaledVector(_a.subVectors(at, eye.head).applyQuaternion(_q.copy(ride.turn).multiply(ACROSS).invert()).clampLength(0, .6), much);
  }

  // ---- a frame ---------------------------------------------------------------------------

  /** In the walker's place, when somebody is on it (or on the way to it): true then. keys: what is held down; minded: by somebody who looks where they go. */
  carry(dt, keys, minded = true) {
    if (!this.stage) return false;
    this.keys = keys; this.minded = minded;
    if (this.walk.planet !== this.ground.planet) { this.#drop(); return false; }
    if (this.stage === 'walk') return this.#walk(dt);
    const { ride, rider, ground, pose, eye } = this, ship = this.parkedShip();
    this.t += dt;
    if (this.stage === 'haul') this.#hangs(dt); else ground.gather(ride.pos.x, ride.pos.y, ride.pos.z, ship?.planet === ground.planet ? ship : null, dt);
    if (this.stage === 'ride') this.#rides(dt);
    else if (this.stage === 'on' || this.stage === 'off') { ride.parked = this.stage === 'on' ? this.t < 1.1 : this.t > .90; ride.update(dt, STILL); }
    if (!this.stage) return true;
    rider.update(dt, ride, pose);
    // (set down off a line they bend to the board again, and look on where they looked and only then about them)
    if (this.rises > 0 && this.stage === 'ride') { this.rises = max(0, this.rises - dt / 1.1); this.sling.upright(pose, _r.copy(ride.turn).multiply(ACROSS), smootherstep(this.rises, 0, 1), this.yawed); }
    if (this.looks) { const k = smootherstep(this.time - this.looks.since, 0, 1.4); if (k < 1 && this.stage === 'ride') pose.headQ.slerpQuaternions(_q.copy(ride.turn).multiply(ACROSS).invert().multiply(this.looks.quat), _r.copy(pose.headQ), k); else this.looks = null; }
    if (this.stage === 'on') {
      const { t } = this, k = [smoothstep(t, .12, .80), smoothstep(t, .95, 1.62)];
      this.#step(pose, k, 1 - smoothstep(t, 1.56, 2.30), smoothstep(t, .70, 1.05)); this.#lines(pose, this.fromEye.at, 1 - smootherstep(t, .1, .85)); this.#clasps(1 - smoothstep(t, .74, .92), 1 - smoothstep(t, 1.56, 1.74));
      if (t > 2.10) { eye.first = !this.chase; eye.rest = 9; }      // (they look up first: out of the helmet with the eyes on the board one would go through the suit)
      if (t >= ON) { this.stage = 'ride'; this.t = 0; this.stale = { ...this.stale, space: true }; }
    } else if (this.stage === 'off') {
      const { t } = this, k = [1 - smoothstep(t, 1.20, 1.77), 1 - smoothstep(t, .57, 1.13)];
      this.#step(pose, k, smoothstep(t, .34, 1.0) * (1 - smoothstep(t, 1.5, OFF)), 1 - smoothstep(t, .97, 1.27)); this.#clasps(smoothstep(t, 1.01, 1.19), smoothstep(t, .37, .55));
      // (by the time they have stepped off, the eyes are where a walker's are)
      const dir = ground.toLocal(this.#beside(_a), _b).normalize(); this.#lines(pose, ground.toPatch(_c.copy(dir).multiplyScalar(this.walk.eyeRadiusAt(ground.planet, dir) - this.walk.sunk), _f), smootherstep(t, 1.0, OFF));
    } else if (this.stage === 'haul') this.#held(dt);
    this.#see(dt);
    if (this.stage === 'off' && this.t >= OFF) this.#stands();
    return true;
  }

  #clasps(front, rear) { [front, rear].forEach((to, i) => { const was = this.open[i]; if (was > .5 !== to > .5) this.sound.clasp(to < .5); this.open[i] = to; }); }

  /** What is held down, as a board takes it: in the air a key does what it did on the snow only when it is pressed again. */
  #asks() {
    const { keys, input, stale, ride } = this, stick = pad.active && pad.context === 'board' ? pad.move : null, k = (...n) => (n.some((c) => keys[c]) ? 1 : 0), air = !ride.grounded;
    const px = stick?.x || 0, py = -(stick?.y || 0), ahead = max(k('KeyW', 'ArrowUp'), py), back = max(k('KeyS', 'ArrowDown'), -py > .55 ? (-py - .55) / .45 : 0);
    let steer = clamp(k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft') + px, -1, 1), pitch = clamp(back - ahead, -1, 1);
    // One key: on the snow it winds up a jump, in the air it takes hold of the board. What held the board down to the snow is no jump till it is pressed again
    const space = !!keys.Space; if (!space) stale.space = stale.spent = false; else if (!air) stale.space = true; if (ride.grab) stale.spent = true;
    input.crouch = space && !stale.spent; input.grab = air && space && (!stale.space || ride.air > .3); if (!air) stale.crouched = input.crouch;
    steer = this.#anew('steer', steer, air); if (air && stale.crouched && stale.steer) steer = abs(px) > .15 || k('KeyD', 'ArrowRight', 'KeyA', 'ArrowLeft') ? stale.steer : 0;
    pitch = this.#anew('pitch', pitch, air); input.steer = steer; input.flip = air ? pitch : 0;
    input.tuck = air ? 0 : max(ahead, 0); input.brake = air ? 0 : back; input.jet = !!k('ShiftLeft', 'ShiftRight', 'MouseRight');
    if (this.race?.holds || this.halting || !this.minded) Object.assign(input, { tuck: 0, jet: false, crouch: false, brake: 1, steer: 0 });
    // Once it stands it stands, whichever way the hill falls, till they set off
    if (ride.speed < .35 && !air && !ride.down && (input.brake > .5 || this.t < .1)) this.waits = true; if (input.tuck > .1 || input.crouch || input.jet || air || abs(input.steer) > .15) this.waits = false;
    if (this.waits) input.brake = 1;
    return input;
  }
  #anew(name, value, air) { const { stale } = this; if (!air) { stale[name] = abs(value) > .15 ? value : 0; return value; } if (!stale[name]) return value; if (abs(value) < .15 || sign(value) !== sign(stale[name])) { stale[name] = 0; return value; } return 0; }

  #rides(dt) {
    const { ride, ground } = this;
    // stone, turf and sand under it hold it; so does water
    const wet = ground.water(ride.pos.x, ride.pos.z) - ground.height(ride.pos.x, ride.pos.z), bare = ground.kind === 'snow' ? 0 : 1; this.stone = damp(this.stone, ride.grounded ? bare : 0, 9, dt);
    ride.rough = wet > .02 ? AFLOAT : this.stone * 1.1;
    ride.update(dt, this.#asks());
    this.#strikes();
    for (const e of ride.events.splice(0)) { this.#happens(e); this.race?.heard(e); }
    // (stood on stone it does not go on by itself)
    this.stuck = (bare || wet > .02) && ride.speed < .8 && ride.grounded ? (this.stuck || 0) + dt : 0;
    if (hypot(ride.pos.x, ride.pos.z) > ground.relay) this.#lay(ride.pos);
    // (what is made of light keeps no trace)
    if (this.#ramp(ride.pos.x, ride.pos.z) > .02) this.trail.end(); else this.trail.update(ride, ground);
  }

  /** What stands in the way: stems, stones, the ship, the rover. */
  #strikes() {
    const { ride, ground, pool } = this, { pos, vel } = ride, fast = hypot(vel.x, vel.z); if (fast < .05) return;
    const dx = vel.x / fast, dz = vel.z / fast, high = pos.y - ground.height(pos.x, pos.z); let hit = ground.meets(pos.x, pos.z, dx, dz, high);
    if (!hit && ground.shipContact.occupied(pos.x + dx * .5, pos.y + .15, pos.z + dz * .5, .35, 1.7)) hit = { x: dx, z: dz, deep: 0, kind: 'ship' };
    if (!hit && pool.where === 'ground' && pool.patch.planet === ground.planet) { const car = ground.toPatch(pool.stand.local, _a), u = car.x - pos.x, v = car.z - pos.z, d = hypot(u, v); if (d < 2.6 && abs(car.y - pos.y) < 2.4) hit = { x: u / d, z: v / d, deep: 2.6 - d, kind: 'rover' }; }
    if (!hit) return;
    const into = ride.strike(hit.x, hit.z, hit.deep, hit.kind === 'rock' ? 4 : 5); if (into < .8) return;
    this.audio.sfx?.play('rover_thump', { gain: clamp(into / 16, .05, .6), pitch: hit.kind === 'tree' ? .9 : 1.2 });
    if (hit.kind === 'tree' && hit.trunk.plant) { _a.set(hit.x, 0, hit.z).applyQuaternion(ground.turn); ground.struck?.shake?.(hit.trunk.plant, _a, min(into, 14)); }
  }

  #happens(e) {
    if (e.kind === 'leave') return;
    this.puff = max(this.puff, clamp((e.impact || 0) / 7, .3, 1.4)); this.sound.land(e.impact || 0);
    if (e.kind === 'fall') { this.trick = { fell: true, until: this.time + 2.2 }; return; }
    if (e.air < .7 && !e.over && abs(e.turns) < 180 && !e.grab) return;
    this.trick = { ...e, until: this.time + 2.6 };
  }

  // On the line: they take the hook out of the air and clip it on, are taken up, look about them, and are set down.
  // Out of their own eyes, all of it: there is no other way to see it
  #hangs(dt) {
    const { work, ride, haulTo, eye } = this; if (!work) { this.#arrive(); return; }
    // (there in the blink of an eye, if they would rather)
    const { when } = work, may = work.t > when.taut + 2.6 && work.t < when.there - 4; this.mayJump = may;
    if (may && this.keys.Space && !this.stale.space) this.jump = .001; this.stale.space = !!this.keys.Space;
    if (this.jump) { this.jump += dt; if (this.jump > .42 && !this.jumped) { this.jumped = true; work.t = when.there - .9; work.swings = false; this.sling.reset(this.yawed); this.eye.fresh = true; this.cut(); } if (this.jump > 1.7) this.jump = this.jumped = 0; }
    this.black = this.jump ? smoothstep(this.jump, 0, .4) * (1 - smoothstep(this.jump, 1.1, 1.7)) : 0;
    const was = work.t; this.#fly(dt); this.flown = true;
    const { t } = work, at = (s) => was < s && t >= s;
    if (at(when.taut)) this.sling.jolt(1);
    if (t >= when.down && !this.landed) { this.landed = true; this.sling.jolt(-.8); this.#lands(); }
    if (t >= when.done) { this.#arrive(); return; }
    // Stood still until the line is taut, and again when the snow is under them
    if (t < when.taut - TIPS) { ride.parked = false; ride.update(dt, STILL); this.stand.at.copy(ride.at); this.stand.turn.copy(ride.turn); if (t < when.near) this.sling.reset(this.yawed = this.#facing()); }
    else { ride.at.copy(this.stand.at); ride.turn.copy(this.stand.turn); ride.grounded = true; ride.speed = 0; ride.steer = ride.spin = ride.flip = ride.grab = ride.pack = 0; ride.up.set(0, 1, 0).applyQuaternion(ride.turn); ride.travel.set(0, 0, -1).applyQuaternion(ride.turn); }
    // They face where it takes them, the line a little to the right of that; at the end, down the hill. Whoever looks
    // round further than a neck goes is followed by the shoulders, and stays turned that way
    const go = work.haul, ends = t > when.there - 5, way = (ends ? this.#fallsAt(haulTo) : atan2(-go.x, -go.z)) - ASIDE, aloft = smoothstep(t, when.taut + .5, when.taut + 1.5);
    if (aloft && abs(eye.yaw) > .4) this.looked = true;
    if (ends || !this.looked) this.yawed += wrap(way - this.yawed) * aloft * (1 - Math.exp(-dt * (ends ? .85 : .6)));
    else { const far = eye.yaw + ASIDE, d = (far - clamp(far, -.85, .85)) * aloft * (1 - Math.exp(-dt * 2.2)); this.yawed += d; eye.yaw -= d; }
  }

  #facing() { _a.set(0, 0, -1).applyQuaternion(_q.copy(this.ride.turn).multiply(ACROSS)); return atan2(-_a.x, -_a.z); }
  /** Which way the hill falls at the top, as a yaw in the axes of the ground. */
  #fallsAt({ to }) { if (this.falls === undefined) { const e = 6, h = (x, z) => this.#hillAt(to.x + x, to.z + z), x = h(-e, 0) - h(e, 0), z = h(0, -e) - h(0, e); this.falls = hypot(x, z) > .2 ? atan2(-x, -z) : this.yawed; } return this.falls; }

  /** The snow at the top is under them: that is the ground from here on, and they stand up on it. */
  #lands() {
    const { ride, sling } = this; ride.at.copy(sling.at); ride.nose.set(0, 0, -1).applyQuaternion(_q.copy(sling.turn).multiply(ACROSS_BACK)); this.#lay(ride.at);
    ride.parked = false; ride.reset(0, 0, atan2(-ride.nose.x, -ride.nose.z)); ride.update(1e-3, STILL); this.stand.at.copy(ride.at); this.stand.turn.copy(ride.turn); this.pool.stirs(this.pool.pad(this.ground));
  }

  /** And they are their own masters again. */
  #arrive() {
    const { ride, ground, haulTo, eye } = this, { planet } = ground, there = this.landed; ride.hung = 0;
    if (!there) { ground.lay(planet, haulTo.top); ground.gather(0, 0, 0, null, 0); ride.nose.set(0, 0, -1); eye.fresh = true; this.black = 0; ride.parked = false; ride.reset(0, 0, 0); ride.update(1e-3, STILL); }
    else { ride.at.copy(this.stand.at); ride.turn.copy(this.stand.turn); ride.speed = 0; ride.vel.set(0, 0, 0); ride.grounded = true; }
    ride.fuel = 1; this.looks = there ? { quat: ride.turn.clone().multiply(ACROSS).multiply(this.pose.headQ), since: this.time } : null; eye.first = !this.chase; eye.ease = 3.2; eye.rest = 9; eye.held = false;
    this.stage = 'ride'; this.t = 0; this.stand = null; this.landed = false; this.falls = undefined; this.haulTo = null; this.mayJump = false; this.jump = this.jumped = 0; this.holds = null; this.stale = { space: true };
    this.trail.end(); const at = ground.toLocal(ride.pos, new V()); this.top = { planet, high: at.length(), dir: at.normalize() }; this.beganAt = this.time - 6;
  }

  /** The body on the line, and the hands: over how it stands on the snow, before that and after. */
  #held(dt) {
    const { work, rider, pose, ride, sling, ground, stand } = this; if (!work) return; const { t, when } = work, { pad } = work;
    const hung = smootherstep(t, when.taut - TIPS, when.taut + 1.1) * (1 - smootherstep(t, when.down, when.down + 1.0)), body = _r.copy(stand.turn).multiply(ACROSS), hook = ground.toPatch(pad.toLocal(work.hook, _a), _e);
    const head = _s.copy(body).multiply(pose.headQ), waits = smootherstep(this.t, 0, 1.2); this.rises = smootherstep(this.t, .2, 1.5);
    const sits = smootherstep(t, when.hooked - .75, when.hooked + .45) * (1 - smootherstep(t, when.free - .25, when.free + .5)); this.sling.upright(pose, body, this.rises, this.yawed, sits);
    // the hook comes down an arm's length before them and is drawn in to the belt; where they stand again the line is slack
    const clip = smootherstep(t, when.near + .55, when.hooked - .05), belt = ringOf(pose, _f).applyQuaternion(body).add(stand.at);
    if (t < when.taut) hook.addScaledVector(_b.set(-sin(this.yawed), 0, -cos(this.yawed)), REACHED * (1 - clip)).lerp(belt, clip);
    const up = t >= when.taut && t < when.free ? _c.copy(this.swing.up) : ground.toPatch(pad.toLocal(this.pool.pose.hoist.position, _a), _c).sub(hook).normalize();
    const flown = _d.copy(ride.vel).setY(0).length();
    sling.update(dt, { hook, up, yaw: this.yawed, gaze: this.yawed + ASIDE, speed: hung > .5 ? flown : 0, air: this.air ?? 1 });
    if (hung > 0) { pose.mix(sling.pose, hung); body.slerp(sling.turn, hung); }
    const at = _g.lerpVectors(stand.at, sling.at, hung);
    // (the eyes are their own from the first: level, and the way they face)
    head.slerp(_q.copy(sling.turn).multiply(sling.pose.headQ), t < when.down ? waits : 1);
    // Their own look goes with what is done: up to the hoist, down with the hook, to the snow they come to; unless they look about
    { const eye = _h.copy(pose.pelvis).applyQuaternion(body).add(at); eye.y += .66; const to = t < when.taut ? hook : null, high = to ? atan2(to.y + .24 - eye.y, max(.18, hypot(to.x - eye.x, to.z - eye.z))) : 0;
      const follows = smoothstep(t, when.hover - 2.2, when.hover - 1) * (1 - smoothstep(t, when.taut - .2, when.taut + .5)), lands = smoothstep(t, when.there + .6, when.down - .4) * (1 - smoothstep(t, when.down + .2, when.down + .9));
      const own = 1 - smoothstep(abs(this.eye.yaw) + abs(this.eye.pitch), .06, .35); this.nod = damp(this.nod, own * (follows * clamp(high, lerp(-.34, -.20, sits), .62) - .20 * lands), 3.4, dt); head.multiply(_q.setFromAxisAngle(_h.set(1, 0, 0), this.nod)); }
    pose.headQ.copy(_q.copy(body).invert()).multiply(head);
    if (t >= when.hooked - .05 && t < when.free) hook.copy(ringOf(pose, _f)).applyQuaternion(body).add(at);
    // First the right hand, to the hook; then the left, above it. The left lets go first
    const right = smoothstep(t, when.near - .15, when.near + .5) * (1 - smoothstep(t, when.free + .02, when.done - .05)), left = smoothstep(t, when.hooked, when.hooked + .6) * (1 - smoothstep(t, when.down + .55, when.down + 1.05));
    const slides = smootherstep(t, when.taut - .1, when.taut + 1.0) * (1 - smootherstep(t, when.down - .3, when.down + .7));
    const holds = this.holds ??= [0, 0]; holds[0] = left; holds[1] = right; for (let i = 0; i < 2; i++) _from[i] = lerp(TAKES[i], HOLDS[i], slides);
    sling.hands(pose, at, body, { hook, up, much: holds, from: _from });
    // so much of the way as the hook has gone since they let go
    ground.toLocal(hook, _a); pad.toPatch(_a, work.hook); work.held = (work.held ?? new V()).copy(work.hook); this.pool.pose.belt = t >= when.hooked - .25 && t < when.free ? pad.toPatch(ground.toLocal(_b.set(0, 0, .034).applyQuaternion(pose.pelvisQ).applyQuaternion(body).add(hook), _a), this.belt) : null;
    this.eye.held = this.t > 1.5 && t < when.down; if (t < when.taut - TIPS) return;
    ride.vel.subVectors(at, this.last ?? at).divideScalar(max(dt, 1e-3)); if (!this.last || at.distanceToSquared(this.last) > 25) ride.vel.set(0, 0, 0); (this.last ??= new V()).copy(at);
    ride.at.copy(at); ride.pos.copy(at); ride.turn.copy(body).multiply(ACROSS_BACK); ride.speed = min(80, ride.vel.length()); ride.nose.set(0, 0, -1).applyQuaternion(ride.turn); ride.up.set(0, 1, 0).applyQuaternion(ride.turn); ride.normal.copy(UP);
    ride.hung = hung > .02 ? 1 : 0; ride.grounded = !ride.hung; ride.left = 9; ride.lean.set(0); 
  }

  #see(dt) {
    const { walk, eye, ride, ground, pose } = this;
    // what is left of a jump between two ways of telling where it is
    this.offset.multiplyScalar(Math.exp(-dt * 7)); this.twist.slerp(_q.identity(), 1 - Math.exp(-dt * 6));
    if (this.stage === 'ride' && this.offset.lengthSq() > 1e-7) { ride.at.add(this.offset); ride.turn.premultiply(this.twist); }
    const turned = this.told ? wrap(walk.yaw - this.told.yaw) : 0, tipped = this.told ? walk.pitch - this.told.pitch : 0; if (abs(turned) + abs(tipped) > 1e-5) eye.look(turned, tipped);
    eye.helmet(ride.at, ride.turn, pose);
    const slow = ride.speed < 3 || this.stage !== 'ride'; if (slow) ride.level(ride.pos.x, ride.pos.z, _a, 5);
    const down = slow && this.stage !== 'haul' ? hypot(_a.x, _a.z) > .06 ? _b.set(_a.x, -hypot(_a.x, _a.z), _a.z) : _b.set(0, 0, -1).applyQuaternion(_q.copy(ride.turn).multiply(ACROSS)) : null;
    if (this.stage === 'haul') { ride.travel.set(-sin(this.yawed), 0, -cos(this.yawed)); }
    const flying = this.stage === 'haul' && hypot(ride.pos.x, ride.pos.z) > 40;
    eye.update(dt, ride, pose, { floor: flying ? (x, z) => ground.ahead(x, z) : (x, z) => this.#floor(x, z), down: down?.clone(), still: this.stage === 'haul' });
    if (this.stage === 'on' && this.fromEye) { const k = smootherstep(this.t, 0, .7); if (k < 1) eye.quaternion.slerpQuaternions(this.fromEye.quat, _q.copy(eye.quaternion), k); }
    // (and by the time they have stepped off it is held level, as a walker's is)
    if (this.stage === 'off' && this.t > 1.1) {
      const way = _a.set(0, 0, -1).applyQuaternion(eye.quaternion), up = ground.toLocal(eye.position, _b).normalize().applyQuaternion(ground.back); eye.quaternion.slerp(_q.setFromRotationMatrix(_m.lookAt(_still, way, up)), smootherstep(this.t, 1.1, OFF));
    }
    ground.toLocal(eye.position, walk.posLocal); walk.quat.copy(ground.turn).multiply(eye.quaternion);
    this.#tell();
  }

  /** The walker's own angles, for the compass and for whoever asks where they look. */
  #tell() {
    const { walk } = this, up = _a.copy(walk.posLocal).normalize(), way = _b.set(0, 0, -1).applyQuaternion(walk.quat); walk.frame(up, _east, _north);
    walk.yaw = atan2(way.dot(_east), way.dot(_north)); walk.pitch = Math.asin(clamp(way.dot(up), -1, 1)); this.told = { yaw: walk.yaw, pitch: walk.pitch };
    walk.vR = 0; walk.grounded = true; walk.running = false; walk.hSpeed.set(0, 0, 0);
  }

  /** On one's own feet again, behind the board. */
  #stands() {
    const { walk, ground, ride, eye } = this, { planet } = ground, at = ground.toLocal(this.#beside(_a), new V()), dir = at.clone().normalize(), way = new V(0, 0, -1).applyQuaternion(walk.quat);
    at.copy(dir).multiplyScalar(walk.eyeRadiusAt(planet, dir) - walk.sunk); const quat = walk.quat.clone();
    this.stage = null; this.told = null; this.left = this.time; ride.parked = true; walk.enter(planet, at, way.addScaledVector(dir, -way.dot(dir)).normalize());
    way.set(0, 0, -1).applyQuaternion(quat); walk.pitch = Math.asin(clamp(way.dot(dir), -1, 1)); walk.updateQuat?.(); eye.first = !this.chase; this.open.fill(1); this.sound.end();
  }

  /** The planet is another one under them: nothing of it is left. */
  #drop() { this.stage = null; this.told = null; this.black = 0; this.stow(); }

  /** The ground is laid anew under a place in it. */
  #lay(at) {
    const { ground, ride, eye, spray } = this, { planet } = ground, turn = ground.turn.clone(), origin = ground.origin.clone(), local = ground.toLocal(at, new V());
    ground.lay(planet, local); ground.gather(0, 0, 0, null, 0);
    const back = ground.back, place = (p) => ground.toPatch(p.applyQuaternion(turn).add(origin), p), way = (v) => v.applyQuaternion(turn).applyQuaternion(back), over = back.clone().multiply(turn);
    ride.carry(place, way, over); this.rider.carry(over); eye.carry(place, way); way(this.offset); this.twist.premultiply(over).multiply(_q.copy(over).invert());
    if (this.haulTo?.to) place(this.haulTo.to);
    if (this.stage === 'haul') { const by = _a.set(0, 0, -1).applyQuaternion(over), d = atan2(-by.x, -by.z); this.yawed += d; this.sling.turned(d); place(this.stand.at); this.stand.turn.premultiply(over); if (this.last) place(this.last); }
    for (const d of spray ? [spray.sheet, spray.powder, spray.grain] : []) d.relay({ place, way });
  }

  /** Once a frame, after the MotorPool. ctx: as for that. */
  update(dt, ctx) { this.#goes(dt, ctx); this.race?.update(dt, ctx); }
  #goes(dt, ctx) {
    const live = ctx.paused ? 0 : dt; this.time += live; this.air = ctx.air;
    if (!this.ready || !this.pool.ready) return;
    if (this.wanted) { this.wanted = false; this.words = null; if (ctx.state === 'walk') this.call(); }
    if (this.work && this.pool.flight !== this.work.flight) this.#lost();
    if (this.stage && ctx.state !== 'walk') this.#drop();
    if (live) { this.#turn(); this.#minds(live); }
    if (this.where !== 'orbit' && !this.stage && !this.work && live) { const { ride, ground } = this; ground.gather(ride.pos.x, ride.pos.y, ride.pos.z, null, live); ride.parked = true; ride.update(live, NOTHING); }
    this.#dress(live, ctx);
    const { pose } = this.pool;
    this.sound.update(dt, { ride: this.aboard ? this.ride : null, stone: this.stone, air: ctx.air, winds: this.work ? pose.winds : 0, near: this.work ? 1 / (1 + (this.distance() / 14) ** 1.6) : 0, paused: ctx.paused });
  }

  // Left lying, it is not left for good
  #minds() {
    if (this.where !== 'snow' || this.stage || this.work || this.due || this.kept && !this.touched) return;
    if (this.left === undefined) this.left = this.time; const far = this.distance();
    if (far < 8) this.left = this.time;
    if (far > TOO && this.touched || far > 4 * TOO || this.time - this.left > WAITS) this.due = 'fetch';
  }

  /** The hoist was called off in the middle of it. */
  #lost() {
    const { kind } = this.work; this.work = null; this.flown = false;
    if (this.stage === 'haul') { this.#arrive(); return; }
    if (kind === 'bring' && this.where === 'slung' || kind === 'fetch') this.where = 'orbit';
  }

  #place(object, position, quaternion, nav) {
    const { ground } = this; if (!ground.planet) return;
    ground.planet.localPositionToWorld(ground.toLocal(position, _d), object.position).sub(nav.pos);
    object.quaternion.copy(ground.planet.frameOrientation).multiply(ground.turn).multiply(quaternion); object.updateMatrixWorld(true);
  }

  #dress(dt, ctx) {
    const { board, ride, ground, fire } = this, { nav, night } = ctx, here = this.where !== 'orbit'; board.root.visible = here;
    if (!here) { for (const f of fire) f.update(dt, null, 0, 0, 0, 9); this.#sprays(dt, null, ctx); return; }
    this.#place(board.root, ride.at, ride.turn, nav);
    board.setDetail(board.root.position.length() / max(.25, ctx.zoom ?? 1)); board.setEnvironment(ctx.environment, ctx.intensity);
    for (let i = 0; i < 2; i++) board.seat(i, { open: this.open[i], fold: this.fold });
    const burn = this.aboard ? ride.burn : 0, dim = lerp(1, .17, night), u = board.uniforms; this.heat = damp(this.heat, burn, burn > this.heat ? 8 : 1.2, dt);
    board.aim(ride.grounded ? .06 : .42, .12 * ride.steer); board.root.updateMatrixWorld(true);
    u.uDust.value.set(.90, .93, .97, .22); u.uWet.value = max(ctx.rain, .1); u.uUp.value.copy(board.root.position).add(nav.pos).sub(ground.planet.posUniv).normalize();
    const lit = this.lit = damp(this.lit ?? .35, this.aboard ? 1 : .35, 2.5, dt); u.uLampHigh.value.set(dim * lit, dim * lit, .7 * dim, this.heat * lerp(12, 5, night)); u.uGlowA.value.set(.75, .88, 1).multiplyScalar(this.heat * dim); u.uGlowC.value.set(1, .1, .05).multiplyScalar(.6 * dim * lit);
    board.nozzles.forEach((n, i) => { const { jet } = n.userData; jet.getWorldPosition(_a); jet.getWorldQuaternion(_q).multiply(FLAME); fire[i].update(dt, burn > .02 ? { position: _a, quaternion: _q } : null, burn * 1.25, ctx.air, night, 30, ctx.front ? this.front : 0); });
    this.#sprays(dt, ride, ctx);
  }

  #sprays(dt, ride, ctx) {
    const { spray, ground } = this; if (!ground.planet) return; const on = ride && this.aboard && this.stage === 'ride' && ride.grounded && ground.kind === 'snow' && !(this.#ramp(ride.pos.x, ride.pos.z) > .02);
    // Snow leaves the edge that is in it, away from the turn; across the way it goes, and in a skid ahead of it
    this.puff = max(0, this.puff - dt * 5); const s = ride ? sign(ride.edge || 1) : 1, skid = ride ? abs(sin(ride.slip)) : 0;
    const press = on ? clamp(max(smoothstep(abs(ride.edge), .14, .80) * smoothstep(ride.speed, 4, 13) * .55 * clamp(ride.squeeze, .4, 1.8), skid * 1.05) + this.puff, 0, 1) : 0;
    if (ride) {
      _a.set(s * BOARD.wide, .01, -.30).applyQuaternion(ride.turn).add(ride.at); _b.set(s * BOARD.wide, .01, .62).applyQuaternion(ride.turn).add(ride.at); if (ride.way < 0) { _c.copy(_a); _a.copy(_b); _b.copy(_c); }
      _c.set(-s, 0, 0).applyQuaternion(ride.turn); _c.addScaledVector(ride.normal, -_c.dot(ride.normal)).normalize().lerp(ride.travel, .75 * skid).normalize();
    }
    if (ride && ctx.light) this.#sunny(dt, ctx.light); for (const d of [spray.sheet, spray.powder, spray.grain]) d.open = this.sunlit ?? 1;
    spray.update(dt, { from: _a, to: _b, velocity: ride ? ride.vel : _still, out: _c, up: ride ? ride.normal : UP, press, skid }, ground, ctx.light, this.g);
    for (const d of [spray.sheet, spray.powder, spray.grain]) if (d.mesh) { d.mesh.layers.set(ctx.front ? this.front : 0); this.#place(d.mesh, _still, _q.identity(), ctx.nav); }
  }

  /** Whether the sun gets to them over the land: one place on its way there a frame, all of them where nobody has looked yet. */
  #sunny(dt, light) {
    const { ground, ride } = this, { planet } = ground, all = this.sunlit === undefined || !this.aboard;
    const way = _d.copy(light.sun).applyQuaternion(_q.copy(planet.frameOrientation).invert());
    for (let k = all ? RAYS : 1; k > 0; k--) {
      const step = this.ray = ((this.ray ?? -1) + 1) % RAYS, far = 2.5 * 1.6 ** step, at = ground.toLocal(_e.copy(ride.at), _f).addScaledVector(way, far), r = at.length();
      this.least = min(step ? this.least : 9, (r + .7 - planet.R - planet.height(at.divideScalar(r), planet.fullMaxFreq)) / far);
      if (step === RAYS - 1) this.clear = smoothstep(this.least, -.02, .03);
    }
    this.sunlit = all ? this.clear ?? 1 : damp(this.sunlit, this.clear ?? 1, 4, dt);
  }

  // ---- for the rest of the game -------------------------------------------------------------

  /** Who rides, for the walker's own body: a pose in the axes of the board, and where that is in the picture. */
  mount(nav) {
    if (!this.aboard) return null;
    const { ride, ground, pose, rider } = this, { planet } = ground;
    planet.localPositionToWorld(ground.toLocal(ride.at, _d), _at).sub(nav.pos); _turn.copy(planet.frameOrientation).multiply(ground.turn).multiply(ride.turn).multiply(ACROSS);
    const { position } = this.eye, over = max(.3, position.y - ground.height(position.x, position.z));
    return { pose, grip: rider.grip, line: this.stage === 'haul' ? this.holds : null, frameOrigin: _at, frameQuat: _turn, outside: !this.eye.within, over, pack: this.stage === 'ride' ? ride.pack : 0 };
  }

  /** Where the lamp on the brow is, in the picture; and, seen from behind, the way it is thrown: down the way they ride. */
  lampAt(nav, out, way = null) {
    const { ground, eye, ride } = this;
    if (way && !eye.first) { const fast = smoothstep(ride.vel.length(), .6, 4); _e.copy(ride.vel).setLength(fast).addScaledVector(ride.nose, 1 - fast + 1e-3).normalize().y -= .08; ground.planet.localOffsetToWorld(_e.applyQuaternion(ground.turn), way).normalize(); }
    _e.copy(eye.head).addScaledVector(eye.back, -.12 * (1 - eye.inside)).y += .1 * (1 - eye.inside);
    return ground.planet.localPositionToWorld(ground.toLocal(_e, _d), out).sub(nav.pos);
  }

  view() { if (this.stage !== 'ride') return false; this.chase = !this.eye.toggle(); return true; }
  stretch(delta) { this.eye.stretch(delta); }
  get zoom() { return this.eye.zoomTo; }
  usual() { this.eye.zoomTo = 1; }

  /** They leave, by ship: what is theirs is taken home. */
  farewell() { this.due = null; if (this.where === 'snow' && !this.stage) this.due = 'fetch'; }
  clearForShip(planet, local) { return this.where === 'orbit' || this.ground.planet !== planet || this.spot(planet).distanceTo(local) > 24; }
  /** Gone at once: into another system, or to a new beginning. */
  stow() {
    if (this.stage) { this.stage = null; this.told = null; }
    this.where = 'orbit'; this.due = null; this.kept = false; this.black = 0; this.trail.end(); this.sound.end(); if (this.work) { this.work = null; this.flown = false; if (this.pool.flight?.kind === 'job') this.pool.drops(); }
    if (this.ready) { this.board.root.visible = false; for (const f of this.fire) f.update(0, null, 0, 0, 0, 9); }
  }

  prompt(t) {
    if (this.race?.on && this.stage === 'ride') return this.race.prompt(t);
    if (this.stage === 'haul') return this.mayJump ? t('board.promptJump') : '';
    if (this.stage === 'ride') return this.stuck > .7 ? t('board.promptOff') : this.ride.speed < LET && (this.time - this.beganAt > 14 || this.below > 25) && this.ride.grounded && !this.due ? t('board.promptStill') : '';
    if (this.stage) return '';
    return this.near() ? t('board.promptOn') : '';
  }
  /** The key that calls the hoist, for the corner of the picture; it is there for as long as they ride. */
  lift(t) {
    if (this.stage !== 'ride') return null; if (this.race?.on) return this.race.lift(t);
    return this.due === 'haul' || this.work?.kind === 'haul' && this.work.t < this.work.when.done ? { say: t('board.liftComes'), coming: true } : { key: 'R', say: t('board.lift'), far: this.below };
  }

  /** null: nothing to say. */
  hint(t) {
    const said = this.race?.says(t); if (said || this.race?.on && this.stage === 'ride') return said;
    if (this.words && this.time < this.words.until) return t(this.words.key, this.words.vars);
    if (this.stage === 'ride') {
      const { trick } = this; if (trick && this.time < trick.until) return trickWords(t, trick);
      const since = this.time - this.beganAt; if (since < 22) return t(since < 8 ? 'board.hintGo' : since < 15 ? 'board.hintAir' : 'board.hintLift');
      return '';
    }
    return this.aboard ? '' : null;
  }
}
const RAYS = 16, LEVEL = new Q(), NOTHING = Object.freeze({}), STILL = Object.freeze({ brake: 1 }), REACHED = .40, TIPS = .3, ASIDE = .30, _g = new V(), _h = new V(), _from = [0, 0], _still = new V(), _spot = new V(), _at = new V(), _turn = new Q(), _east = new V(), _north = new V(), UP_Y = new V(0, 1, 0);


/** What was done in the air, in a line. */
export function trickWords(t, e) {
  if (e.fell) return t('board.fell'); const what = [];
  if (e.over) what.push(t(e.over > 0 ? 'board.backflip' : 'board.frontflip', { n: abs(e.over) })); if (abs(e.turns) >= 180) what.push(`${abs(e.turns)}`); if (e.grab) what.push(t('board.grab'));
  return t('board.trick', { what: what.join(' · ') || t('board.air'), seconds: e.air.toFixed(1) }) + (e.saved ? ` · ${t('board.saved')}` : '');
}
