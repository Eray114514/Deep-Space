// IBEX in the game: a bicycle with jets that is sent down to whoever walks, wherever there is
// ground to stand on. The hoist that brings the rover lets it down on two straps before them;
// it stands there on a leg of its own, is got on to, ridden, looked at from behind or out of the
// helmet, left standing again (or laid down, where the hill is too steep for that), and fetched
// when it is left behind. The hoist carries it alone, never with somebody in the saddle.
// It borrows the walker's eye (WalkControls), so that all that follows the walker goes along.
// Its own mountain, without a game about it, is tools/ibex-lab.html.
import * as THREE from 'three';
import { keys } from '../../controls.js';
import { pad } from '../../pad-state.js';
import { GroundPatch } from '../../rover/patch.js';
import { Pose } from '../explorer/rig.js';
import { toolPose } from '../explorer/glove.js';
import { HOVER, hangs, moments, workPose } from '../board/lift.js';
import { Chase } from './chase.js';
import { IbexFx } from './fx.js';
import { TrailGround } from './ground.js';
import { SunOverLand } from '../sun-over-land.js';
import { Ibex, loadIbex } from './model.js';
import { IbexRide, SAG } from './ride.js';
import { Rider } from './rider.js';
import { IbexSound } from './sound.js';
import { BESIDE, LAYS, OFF, ON, PARKED, RAISE, beside, falls, gettingOff, gettingOn, leant, liftingUp, lying, props, standing } from './steps.js';
import { SHUT } from './shape.js';
import { ACTS, ease } from './tricks.js';

const { clamp, lerp, damp } = THREE.MathUtils, { abs, atan2, cos, exp, hypot, max, min, sign, sin, PI } = Math;
const smooth = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const V = THREE.Vector3, Q = THREE.Quaternion, X = new V(1, 0, 0), UP = new V(0, 1, 0), Z = new V(0, 0, 1);
const REACH = 2.6;                              // metres from it at which it can be taken by the bars
const LET = 1.1, SOON = 7;                      // so slow one may step off; and asked for at no more than this, it is braked first
const WADES = .8;                               // metres of water one still steps down into
const TOO = 60, WAITS = 120;                    // metres one goes from it, or seconds one leaves it, before it is fetched
const STEEP = .85;                              // metres to a metre: steeper than that it is not set down
const EMPTY = { over: 1.75, z: -.06 };          // the hook over where its wheels stand
const STRAPS = [new V(0, 1.02, -.43), new V(0, .66, .50)];                    // where it is held by
const AXLE = .61;                               // metres from the middle to either wheel's foot
const FREES = .36, DROPS = .92, PROPS = .62;     // seconds into getting on when its leg comes up; into getting off when that goes down; and what either takes
const KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyC', 'ControlLeft', 'ShiftLeft', 'ShiftRight', 'Space', 'MouseRight'];
// a hand shut on a grip as thick as a thumb; and with two fingers let out along the brake
const GRIPS = toolPose({ fingers: [[1.08, 1.46, .46, .03], [1.18, 1.50, .55, .006], [1.20, 1.50, .52, -.02], [.98, 1.52, .48, -.055]], thumb: [[-.36, -.72, -.59], [-.02, -.66, -.75], [.30, -.10, -.95]] });
const COVERS = toolPose({ fingers: [[.62, .62, .34, .05], [.80, .92, .42, .012], [1.20, 1.50, .52, -.02], [.98, 1.52, .48, -.055]], thumb: [[-.36, -.72, -.59], [-.02, -.66, -.75], [.30, -.10, -.95]] });
const NOT = Object.freeze({ swing: 0, long: SHUT }), NOTHING = Object.freeze({}), STILL = Object.freeze({ brake: .58 });         // (more than that, for long, walks it back)

const _a = new V(), _b = new V(), _c = new V(), _d = new V(), _e = new V(), _f = new V(), _g = new V(), _h = new V(), _spot = new V(), _at = new V(), _zero = new V(), _east = new V(), _north = new V(), _q = new Q(), _r = new Q(), _s = new Q(), _turn = new Q(), _m = new THREE.Matrix4();
/** Upright, the nose along `way`. */
const facing = (way, out) => { const z = new V().copy(way).negate(), x = new V().crossVectors(UP, z).normalize(); return out.setFromRotationMatrix(_m.makeBasis(x, new V().crossVectors(z, x), z)); };
const wrap = (a) => atan2(sin(a), cos(a)), yawOf = (q, out = _a) => { out.set(0, 0, -1).applyQuaternion(q); return atan2(-out.x, -out.z); };

export class IbexRun {
  /**
   * As a BoardRun (../board/run.js) is made, and asked: scene; front: the layer drawn over the clouds; walk: WalkControls; audio;
   * rocks, flora, struck, ship: as for the MotorPool; tracks: GroundTracks; pool: the MotorPool, whose hoist it is; cut(): the picture
   * has jumped; look(): degrees of the picture's usual height, which `fov` is told from.
   */
  constructor({ scene, front = 0, walk, audio, rocks, flora, struck, tracks, ship, pool, cut, look = () => 62 }) {
    Object.assign(this, { scene, front, walk, audio, pool, tracks, parkedShip: ship, cut, look_: look });
    const about = { rocks, trees: flora, struck };
    this.where = 'orbit';                       // orbit | slung | ground
    this.stage = null;                          // of who rides: null | 'walk' | 'on' | 'ride' | 'off'
    this.ground = new TrailGround(about); this.scout = new GroundPatch(about);
    this.race = null;                           // a race, if there is one, as a BoardRun has it: what it sets up stands on the ground
    this.ride = new IbexRide({ height: (x, z) => this.#floor(x, z), ahead: (x, z) => (this.ground.planet ? this.ground.ahead(x, z) + this.#ramp(x, z) : 0), rough: () => this.ground.surface.rough });
    this.rider = new Rider(); this.pose = new Pose(); this.eye = new Chase(); this.head = { position: new V(), quaternion: new Q() };
    this.input = { way: { side: 0, pitch: 0 } }; this.stale = { side: 0, pitch: 0, space: false }; this.since = { side: 0, pitch: 0 }; this.taken = { side: 0, pitch: 0 };
    this.chase = true;                          // as it was looked at last
    this.keys = NOTHING; this.time = 0; this.t = 0; this.due = null; this.black = 0; this.hit = 0; this.burn = 0;
    this.lies = { over: 1.2, up: 0 }; this.leg = { over: .14, swing: 1, long: SHUT }; this.upright = false; this.prop = 0;     // how it lies; how it stands on its leg; which of them; and how far that is out
    this.tilt = -1.2; this.moves = null; this.side = -1;                        // how far it is over to the left now; { from, t } while it falls; and the side they get on from (1: its right)
    this.shown = { at: new V(), turn: new Q(), slide: new V(), slew: new Q(), by: null, left: {} };
    this.offset = new V(); this.twist = new Q(); this.how = {}; this.past = new V(); this.floor_ = (x, z) => this.#floor(x, z);
    this.who = { position: new V(), velocity: new V(), up: new V(), aloft: false, left: 9, lands: null, hit: 0, rough: 0, urge: 0, facing: 0, gravity: 9.8, head: this.head };
    this.sees = { height: (x, z) => this.ground.ahead(x, z) + this.#ramp(x, z),
      trunks: this.ground.trunks,
      // (beside their own ship the camera stays out of the hull)
      clear: (from, to) => { const hull = this.ground.shipContact; if (hull.active) for (let k = 1; k <= 8; k++) { _h.lerpVectors(from, to, k / 8); if (hull.occupied(_h.x, _h.y - .2, _h.z, .2, .4)) return (k - 1) / 8; } return 1; } };
  }

  #ramp(x, z) { return this.race?.on ? this.race.over(x, z) : 0; }
  #floor(x, z) { return this.ground.planet ? this.ground.height(x, z) + this.#ramp(x, z) : 0; }

  say(key, vars, lasts = 4.5) { this.words = { key, vars, until: this.time + lasts }; return true; }
  #no(why, vars) { this.say(why, vars); this.audio.cue('denied'); return true; }

  load() {
    return this.loading ??= loadIbex().then((kit) => { this.#made(new Ibex(kit)); }).catch((error) => { this.loading = null; console.warn('ibex:', error); });
  }
  #made(bike) {
    this.bike = bike; bike.root.visible = false; this.scene.add(bike.root); bike.root.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
    this.fx = new IbexFx(this.scene); this.fx.into = { place: (v) => this.#into(v), way: (v) => v.applyQuaternion(this.fromWorld) }; this.fromWorld = new Q(); this.ready = true;
  }
  get roots() { return this.ready ? [this.bike.root] : []; }

  get aboard() { return this.stage !== null && this.stage !== 'walk'; }
  get within() { return this.eye.first && this.eye.inside.x > .5; }
  /** Seen from behind and not out of the helmet. */
  get outside() { return this.aboard && !this.within; }
  get planet() { return this.where === 'orbit' ? null : this.ground.planet; }
  get g() { return this.planet?.gravity || 9.8; }
  /** Whether the hoist still has hold of it. */
  get held() { const { work } = this; return !!work && !(work.kind === 'bring' && work.t >= work.when.free + 1.1); }
  get stirring() { return this.aboard || !!this.work; }
  get fov() { return this.aboard ? this.eye.fov - this.look_() : 0; }
  /** Planet-local, where it lies or will. */
  spot(planet) { return this.where !== 'orbit' && this.ground.planet === planet ? this.ground.toLocal(this.ride.pos, _spot) : null; }
  /** Metres from their boots to it. */
  distance() { const { walk } = this, at = this.spot(walk.planet); return at ? at.distanceTo(_a.copy(walk.posLocal).setLength(walk.posLocal.length() - walk.eyeHeight)) : Infinity; }

  // ---- asking for it ----------------------------------------------------------------

  /** What asking for it would do now: { can, why (words), out (it is here already) }. */
  about() {
    const { walk } = this, { planet } = walk; if (walk.planet && !this.loading) this.load();
    if (this.where !== 'orbit') return { can: this.where === 'ground' && !this.work, out: true, why: this.where === 'slung' ? 'bike.coming' : null };
    if (!planet || planet.isGasGiant || planet.landable === false || walk.swimming || walk.swimBlend > .3) return { can: false, why: 'bike.no.ground' };
    return { can: true, why: null };
  }

  /** Asked for on the wrist: brought, or taken away. */
  call() {
    if (this.stage) return false;
    if (this.where !== 'orbit') { if (this.where === 'ground') this.#ask('fetch'); return true; }
    if (!this.ready || !this.pool.ready) { this.wanted = true; this.load(); this.pool.load(); return this.say('bike.wait'); }
    const { can, why } = this.about(); if (!can) return this.#no(why);
    const site = this.#site(); if (!site) return this.#no('bike.no.room');
    this.site = site; this.#ask('bring'); return true;
  }

  #ask(kind) { this.due = kind; if (!this.pool.free) this.say('bike.busy'); }
  /** Laid ready at a place, while nobody is near enough to see it: at, nose (both planet-local). It stays there until somebody has ridden it, for as long as it is `kept`. */
  lays(planet, at, nose) {
    if (!this.ready || this.stage || this.work || this.where !== 'orbit') return false; const { ground, ride } = this; this.due = null;
    ground.lay(planet, at, nose); ground.surface.known = false; ground.gather(0, 0, 0, this.parkedShip(), 0); ride.gravity = planet.gravity || 9.8;
    this.where = 'ground'; this.touched = false; this.left = undefined; this.#parks(0, 0, 0); this.prop = this.upright ? 1 : 0; this.moves = null; this.track = null; this.fx.clear(); this.shown.by = null; this.kept = true; return true;
  }
  /** Sent down to such a place, for whoever is there already. */
  brings(at, nose) { if (!this.ready || !this.pool.ready || this.stage || this.work || this.due || this.where !== 'orbit') return false; this.site = { at: at.clone(), nose: nose.clone(), far: 400 }; this.kept = true; this.#ask('bring'); return true; }

  /**
   * Room for it some paces off, and over it for the hoist: { at (planet-local), nose (planet-local direction) }. Before
   * whoever asked, the nearer the better, where they walk to it without a climb. Where trees stand close it comes down between them.
   */
  #site() {
    const { walk, scout } = this, { planet } = walk, up = _a.copy(walk.posLocal).normalize().clone(), east = new V(), north = new V(), ship = this.parkedShip(), car = this.pool.where === 'ground' && this.pool.patch.planet === planet ? this.pool.stand.local : null;
    walk.frame(up, east, north);
    const spots = []; for (const far of [6, 7.5, 9, 11, 13.5, 17, 21, 26]) for (const turn of [0, .3, -.3, .6, -.6, .95, -.95, 1.4, -1.4, 2, -2, 2.6, -2.6, PI]) spots.push({ far, turn, cost: far + 5 * abs(turn) + 14 * smooth(abs(turn), 1.1, 2) });
    spots.sort((a, b) => a.cost - b.cost); let best = null;
    for (const { far, turn, cost } of spots) {
      if (best && cost >= best.cost) break;
      const a = walk.yaw + turn, way = new V().copy(north).multiplyScalar(cos(a)).addScaledVector(east, sin(a)), dir = new V().copy(walk.posLocal).addScaledVector(way, far).normalize(), at = dir.clone().multiplyScalar(planet.surfaceRadius(dir));
      if (car && car.distanceTo(at) < 8 || ship?.planet === planet && ship.local.distanceTo(at) < 26 || this.ground.deep.call({ planet }, dir) > .15) continue;
      const goes = new V().copy(north).multiplyScalar(cos(walk.yaw)).addScaledVector(east, sin(walk.yaw)); scout.lay(planet, at, goes); scout.gather(0, 0, 0, ship);
      const h = (x, z) => scout.height(x, z), fall = new V(h(-1, 0) - h(1, 0), 0, h(0, -1) - h(0, 1)).multiplyScalar(.5), steep = fall.length();
      if (steep > STEEP || scout.water(0, 0) - h(0, 0) > .08) continue;
      const room = min(9, ...scout.trunks.map((t) => hypot(t.x, t.z) - t.r)); if (room < 1.7 || scout.stones.some((s) => hypot(s.x, s.z) < 1.1 + Math.sqrt(s.reach)) || scout.logs.some((l) => hypot(l.x, l.z) < 3)) continue;
      // the bridge of it: no hump under the middle, no hole
      let rough = 0; for (const [x, z] of [[.8, 0], [-.8, 0], [0, .9], [0, -.9]]) rough = max(rough, abs(h(x, z) - h(0, 0) + fall.x * x + fall.z * z)); if (rough > .26) continue;
      const hard = this.#wayTo(planet, dir, far); if (!Number.isFinite(hard)) continue;
      // the way they look; on a steep hill, down it
      const down = smooth(steep, .22, .42); fall.normalize(); const nose = new V(fall.x * down, 0, fall.z * down - (1 - down)); if (nose.lengthSq() < .05) nose.set(fall.x, 0, fall.z); nose.normalize();
      const along = _e.copy(nose).setY((h(nose.x * AXLE, nose.z * AXLE) - h(-nose.x * AXLE, -nose.z * AXLE)) / (2 * AXLE)).normalize(), stands = standing(_g.set(0, h(0, 0), 0), facing(along, _q), h, SAG * .3, {});
      const whole = cost + hard + 14 * max(0, steep - .45) + 2.2 * max(0, 6 - room) + (stands ? 0 : 20); if (best && whole >= best.cost) continue;
      best = { at, nose: nose.applyQuaternion(scout.turn), cost: whole };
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
      if (rise > 1.0 * pace || -rise > 1.5 * pace || highs[i] - line > 1.6 || line - highs[i] > 1.6) return Infinity;
      up += max(0, rise);
    }
    return 1.5 * up;
  }

  // ---- what the hoist does for it ----------------------------------------------------

  #begin(kind) {
    const { pool, ground, walk } = this, laid = pool.pad(ground); laid.kind = ground.kind;
    const work = { kind, g: this.g, when: moments(kind, null), way: null, t: 0, hung: kind === 'bring' ? 1 : 0, pad: laid, hook: new V(), ends: [new V(), new V()] };
    const flight = pool.lend({ pad: laid, g: work.g, seen: ground.toPatch(walk.posLocal, _a).clone(), fly: (dt) => { if (this.flown) this.flown = false; else this.#fly(dt); }, done: () => { this.work = null; if (kind === 'fetch') this.where = 'orbit'; } });
    if (!flight) return false;
    work.way = flight.way; work.flight = flight; this.work = work; this.due = null; this.flown = false;
    workPose(0, work, pool.pose); hangs(0, work, pool.pose, work.hook); return true;       // (it is drawn before the hoist is next asked where it is)
  }

  /** What is waited for begins as soon as the hoist is free. */
  #turn() {
    const { due, pool, ground, ride, site } = this; if (!due || !pool.free || this.work) return;
    if (due === 'bring') {
      const { planet } = this.walk; if (!planet || site.at.distanceTo(this.walk.posLocal) > (site.far ?? 60)) { this.due = null; return; }
      ground.lay(planet, site.at, site.nose); ground.surface.known = false; ground.gather(0, 0, 0, this.parkedShip(), 0); ride.gravity = planet.gravity || 9.8;
      this.where = 'slung'; this.touched = false; this.left = undefined; this.#parks(0, 0, 0); if (!this.upright) this.tilt = 0; this.prop = 0; this.moves = null; this.track = null; this.fx.clear(); this.shown.by = null;
      if (!this.#begin('bring')) this.where = 'orbit'; else { this.audio.cue('recall'); this.say('bike.coming'); }
    } else if (due === 'fetch') {
      if (this.where !== 'ground' || this.stage) { this.due = null; return; }
      this.#lay(ride.pos); this.#begin('fetch');
    }
  }

  /** Stood at a place in the axes of the ground, with nobody on it. */
  #parks(x, z, yaw) {
    const { ride } = this; ride.hung = 0; ride.reset(x, z, yaw); ride.crank = PARKED; ride.level_ = undefined; for (const k of [ride.see, ride.was, ride.now]) k.crank = PARKED;
    this.#rests(ride.see.turn); this.tilt = this.upright ? this.leg.over : -this.lies.over;
  }
  /** How it is left, its frame being turned by `turn`: on its leg; or, where that finds no ground, laid down. */
  #rests(turn) { const at = this.#stood(_g); this.upright = standing(at, turn, this.floor_, SAG * .3, this.leg); lying(at, turn, this.floor_, this.lies); }
  /** Where its wheels touch the ground when it stands. */
  #stood(out) { const { ride } = this; return out.set(0, SAG * .92, 0).applyQuaternion(ride.see.turn).add(ride.see.at); }

  #fly(dt) {
    const { work, pool } = this, { pose } = pool, { when, kind } = work, was = work.t, brings = kind === 'bring'; work.t += dt; const { t } = work, at = (s) => was < s && t >= s;
    work.flight.t = t; workPose(t, work, pose); pose.held = false; pose.slack = 0; pose.belt = null;
    // (of a line that was measured for somebody who hangs by the belt; over this the hook stops higher)
    pose.paid *= (HOVER - EMPTY.over) / (HOVER - 1.05); this.winds = pose.winds; hangs(t, work, pose, work.hook); pose.hook = work.hook;
    // the straps go down to it by themselves, take hold, and let go
    const holds = brings ? t < when.free : t >= when.hooked - .05; pose.ends = holds ? work.ends : null; work.takes = brings ? 1 : ease(when.hooked - .05, when.taut - .12, t);
    if (at(brings ? when.free : when.taut - .12)) this.#clicks(.34, 1.25);
    if (!brings && t >= when.taut) this.where = 'slung';
    if (brings) { if (at(when.down)) this.fx?.land(this.ride, 1.6); if (at(when.free)) { this.where = 'ground'; if (!this.aboard && !this.upright) this.#lets(); } }
    work.hung = brings ? 1 - smooth(t, when.down - .75, when.down + .12) : smooth(t, when.taut, when.taut + .6);
  }
  #clicks(gain, pitch) { this.audio.sfx?.play('rover_hook', { gain, pitch }); }
  /** Where the straps end, once it has been placed. */
  #strapped() {
    const { work, shown, pool } = this; if (!work || !pool.pose.ends) return;
    work.ends.forEach((end, i) => { work.pad.toPatch(this.ground.toLocal(_a.copy(STRAPS[i]).applyQuaternion(shown.turn).add(shown.at), _b), end); if (work.takes < 1) end.lerpVectors(_c.copy(work.hook), _d.copy(end), work.takes); });
  }
  /** Nobody holds it: over it goes. */
  #lets() { this.moves = { from: this.tilt, t: 0 }; this.thud = false; }

  /** Once more from the top, in a race: nothing else takes them up a hill but the bicycle itself. */
  haul() { return this.race?.on ? this.race.again() : false; }

  /** There at once, stood still, the nose along `way` (both planet-local). The picture jumps, and it is for whoever asks to hide that; or, with `glide`, it does not. */
  put(at, way, { glide = false } = {}) {
    if (this.stage !== 'ride') return false; const { ride, ground, eye, offset, twist } = this; this.due = null; this.leaving = false;
    this.#lay(ground.toPatch(at, new V())); offset.copy(ride.see.at); twist.copy(ride.see.turn);
    const to = _a.copy(way).applyQuaternion(ground.back); ride.reset(0, 0, atan2(-to.x, -to.z)); ride.update(1e-3, STILL); this.track = null; this.trick = null; this.stuck = 0; this.#stales();
    // (from close by they are drawn there, and nothing jumps)
    if (glide) { offset.sub(ride.see.at); twist.multiply(_q.copy(ride.see.turn).invert()); } else { offset.setScalar(0); twist.identity(); this.rider.reset(); eye.cut(); eye.turnYaw = eye.turnPitch = 0; this.cut(); } this.told = null; return true;
  }
  #stales() { Object.assign(this.stale, { side: 0, pitch: 0, space: true }); this.since.side = this.since.pitch = this.taken.side = this.taken.pitch = 0; }

  // ---- taking it up and laying it down ----------------------------------------------------

  /** The key at the bicycle: true when it was for this. reach: from how far off one goes to it. */
  use(reach = REACH) {
    if (this.stage === 'ride') {
      if (this.leaving) return true;
      if (this.ground.deep(this.ground.toLocal(this.ride.pos, _a).normalize()) > WADES) { this.say('bike.ashore'); return true; }
      if (this.ride.speed > SOON || !this.ride.grounded || this.ride.down) { this.say('bike.stopFirst'); return true; }
      this.leaving = true; return true;
    }
    if (this.stage) return true;
    if (!this.near(reach)) return false;
    // from whichever side they are on; where it lies, from that of its wheels
    const { walk, ground, ride } = this, at = ground.toPatch(_a.copy(walk.posLocal), _f).sub(ride.see.at).applyAxisAngle(UP, -yawOf(ride.see.turn)); this.side = this.upright && at.x > .1 ? 1 : -1;
    this.reach = reach; this.stage = 'walk'; this.t = 0; this.due = null; this.arrived = false; this.turns = 0; return true;
  }
  /** Whether it is at hand. */
  near(reach = REACH) { return this.where === 'ground' && !this.stage && !this.held && !this.moves && !this.walk.swimming && this.distance() < reach; }

  // On one's own feet to the side of it, the eyes on the bars all the way, whichever way the feet go; round an end of it only where it lies with its back to them
  #walk(dt) {
    const { walk, ground, ride, side } = this, m = -side, me = ground.toPatch(_a.copy(walk.posLocal).setLength(walk.posLocal.length() - walk.eyeHeight), _f), yaw = yawOf(ride.see.turn), at = _b.copy(me).sub(ride.see.at).applyAxisAngle(UP, -yaw); at.x *= m;
    this.t += dt;
    const goal = _c.set(BESIDE.x, 0, BESIDE.z), whole = hypot(goal.x - at.x, goal.z - at.z); if (at.x > -.22) { const back = at.z > -.35; goal.set(abs(at.z + .19) > 1.15 ? -.7 : at.x, 0, back ? 1.25 : -1.65); if (abs(at.z + .19) < 1.15) goal.x = max(at.x, this.upright ? .55 : 1.3); }
    const off = _d.subVectors(goal, at).setY(0), far = off.length(), there = at.x <= -.22 && far < .10; this.arrived = there || this.arrived && far < .3;
    const up = _a.copy(walk.posLocal).normalize(); walk.frame(up, _east, _north); const over = (v) => { v.x *= m; return v.applyAxisAngle(UP, yaw).applyQuaternion(ground.turn); };
    // (half an eye on the bars, and no farther round for them than that: the way one stands there is where they end)
    const bars = over(_e.set(-at.x - .9 * (this.upright ? 0 : 1) * sin(this.lies.over) * (m > 0 ? -1 : 1), 0, -.45 - at.z)).normalize(), faces = over(_g.set(-sin(BESIDE.turn), 0, -cos(BESIDE.turn))), ends = atan2(faces.dot(_east), faces.dot(_north));
    const turn = wrap(ends + .95 * sin(atan2(bars.dot(_east), bars.dot(_north)) - ends) * smooth(whole, .1, .8) - walk.yaw); this.turns = damp(this.turns, clamp(turn * 5, -2.6, 2.6), 10, dt); walk.yaw += this.turns * dt; walk.pitch = damp(walk.pitch, -.58, 3, dt);
    const goes = over(off).divideScalar(max(far, 1e-4)).multiplyScalar(this.arrived ? 0 : clamp(far / .45, .30, 1)), e = goes.dot(_east), n = goes.dot(_north), was = KEYS.map((k) => keys[k]); for (const k of KEYS) keys[k] = false;
    keys.lead = { forward: n * cos(walk.yaw) + e * sin(walk.yaw), side: e * cos(walk.yaw) - n * sin(walk.yaw) }; walk.update(dt); keys.lead = null; KEYS.forEach((k, i) => { keys[k] = was[i]; });
    if (this.arrived && abs(turn) < .10 || this.t > 5 && far < .7) { this.#mounts(); return this.carry(min(dt, 1 / 60), keys, this.minded); }
    if (this.t > 7 || this.distance() > this.reach + 2) { this.stage = null; this.arrived = false; }
    return true;
  }

  #mounts() {
    const { walk, ride, eye, rider, ground } = this;
    this.stage = 'on'; this.held_ = !this.upright; this.t = this.began = this.held_ ? -RAISE : 0; this.arrived = false; this.touched = true; this.track = null; this.leaving = false; ride.charge = 1; ride.hold = 1; this.from = this.tilt;
    this.fromEye = { at: ground.toPatch(walk.posLocal, new V()), quat: ground.back.clone().multiply(walk.quat) }; rider.reset(); rider.tips = this.tilt; ride.update(1e-3, STILL); for (let k = 0; k < 3; k++) rider.update(1 / 60, ride, this.pose, this.floor_);
    eye.first = true; eye.turnYaw = eye.turnPitch = 0; eye.rest = 9; eye.cut(); this.told = null; this.offset.setScalar(0); this.twist.identity(); this.beganAt = this.time; this.#clicks(.12, 1.9);
  }

  #leave() {
    const { ride, eye } = this; this.stage = 'off'; this.t = 0; this.due = null; this.leaving = false; this.side = -1; this.chase = !eye.first; eye.first = true; eye.turnYaw = eye.turnPitch = 0; eye.rest = 9; this.track = null;
    this.#rests(this.#level(_turn)); this.prop = 0; this.thud = false;
  }
  /** As it lies now, without its lean. */
  #level(out) { const { see } = this.ride, fore = _a.set(0, 0, -1).applyQuaternion(see.turn), up = _b.copy(UP).addScaledVector(fore, -fore.y).normalize(); return out.setFromRotationMatrix(_m.makeBasis(_c.crossVectors(fore, up).normalize(), up, _d.copy(fore).negate())); }

  // ---- a frame ---------------------------------------------------------------------------

  /** In the walker's place, when somebody is on it (or on the way to it): true then. keys: what is held down; minded: by somebody who looks where they go. */
  carry(dt, keys, minded = true) {
    if (!this.stage) return false;
    this.keys = keys; this.minded = minded;
    if (this.walk.planet !== this.ground.planet) { this.#drop(); return false; }
    if (this.stage === 'walk') return this.#walk(dt);
    const { ride, rider, ground, pose } = this, ship = this.parkedShip(); this.t += dt;
    { ground.gather(ride.pos.x, ride.pos.y, ride.pos.z, ship?.planet === ground.planet ? ship : null, dt); const { surface } = ground, light = this.#ramp(ride.pos.x, ride.pos.z) > .02; ride.hold = light ? 1 : surface.hold; ride.sunk = light ? 0 : surface.sunk; }
    // (till they have it by the bars it stays as it stood)
    if (this.stage === 'ride') this.#rides(dt); else if (this.stage !== 'on' || this.t > FREES) ride.update(dt, STILL);
    // what is left of a jump between two ways of telling where it is
    this.offset.multiplyScalar(exp(-dt * 7)); this.twist.slerp(_q.identity(), 1 - exp(-dt * 6));
    if (this.offset.lengthSq() > 1e-7) { for (const p of [ride.see.at, ride.see.mass]) p.add(this.offset); ride.see.turn.premultiply(this.twist); }
    const { how, t } = this; let steps = null;
    if (this.stage === 'on') { steps = t < 0 ? liftingUp(t + RAISE, this.from, how) : gettingOn(t, how, this.held_ ? undefined : -this.from * this.side, this.held_); how.side = this.side; if (this.side > 0) how.tips *= -1; ride.see.crank = lerp(PARKED, ride.see.crank, ease(1.1, 1.75, t)); }
    else if (this.stage === 'off') { steps = gettingOff(t, this.lies.over, how, this.upright ? this.leg.over : null); how.side = -1; ride.see.crank = lerp(ride.see.crank, PARKED + 2 * PI * Math.round((ride.see.crank - PARKED) / (2 * PI)), ease(.45, 1.0, t)); }
    rider.saddled = !steps; rider.tips = steps ? steps.tips - (this.stage === 'off' ? this.#leans() * ease(LAYS[0] - .2, LAYS[1] + .3, t) : 0) : 0; rider.update(dt, ride, pose, this.floor_);
    if (steps) this.#steps(dt, steps);
    this.#show(dt); this.#see(dt);
    if (this.stage === 'on' && this.t >= ON) { this.stage = 'ride'; this.t = 0; this.#stales(); } else if (this.stage === 'off' && this.t >= OFF) this.#stands();
    return true;
  }
  /** How far the law itself has it over to the left. */
  #leans() { const r = _a.set(1, 0, 0).applyQuaternion(this.ride.see.turn); return Math.asin(clamp(r.y, -1, 1)); }

  /** The body on the way on or off, and where its eyes come from or go to. */
  #steps(dt, how) {
    const { pose, rider, ride, ground, walk } = this, on = this.stage === 'on', t = on ? this.t - this.began : this.t; beside(pose, rider, ride, how, this.floor_); rider.rig.lay(pose, _zero, 0); this.#eyes();
    const much = on ? 1 - ease(.05, .85, t) : ease(1.15, OFF - .04, t); if (much > 0) {
      let to; if (on) to = this.fromEye.at; else { const dir = ground.toLocal(this.#besideAt(_a), _b).normalize(); to = ground.toPatch(_c.copy(dir).multiplyScalar(walk.eyeRadiusAt(ground.planet, dir) - walk.sunk), _f); }
      pose.pelvis.addScaledVector(_a.subVectors(to, this.head.position).applyQuaternion(_q.copy(rider.turn).invert()).clampLength(0, .6), much); beside.hands?.(pose); rider.rig.lay(pose, _zero, 0); this.#eyes();
    }
    if (!on && !this.upright && t > LAYS[1] + .42 && !this.thud) this.#thuds(); void dt;
  }
  /** Where one stands beside it, in the axes of the ground. */
  #besideAt(out) { return out.set(BESIDE.x, 0, BESIDE.z).applyAxisAngle(UP, yawOf(this.ride.see.turn, _g)).add(this.ride.see.at); }
  #eyes() {
    const { rider, head, ground } = this, { position: p } = head; rider.eyes(head); p.y = max(p.y, ground.height(p.x, p.z) + .2);      // (who rides at a wall has their head in it before the wheels are there)
    head.seated = rider.seated.x * (1 - rider.calms);
  }
  #thuds() { this.thud = true; this.audio.sfx?.play('rover_thump', { gain: .10 * (.3 + .7 * min(1, this.air ?? 1)), pitch: 1.7, lowpass: 1400 }); this.fx?.land(this.ride, 2.2); }

  /** What is held down, as a bicycle takes it: in the air a key does what it did on the ground only when it is pressed again. */
  #asks(dt) {
    const { keys, input, ride, stale, since, taken } = this, stick = pad.active && pad.context === 'bike' ? pad.move : null, k = (...n) => (n.some((c) => keys[c]) ? 1 : 0), air = !ride.grounded, px = stick?.x || 0, py = -(stick?.y || 0);
    const side = clamp(k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft') + px, -1, 1), ahead = max(k('KeyW', 'ArrowUp'), clamp((py - .15) * 2.2, 0, 1)), back = max(k('KeyS', 'ArrowDown'), py < -.6 && !air ? (-py - .6) / .4 : 0), pitch = clamp(k('KeyS', 'ArrowDown') - k('KeyW', 'ArrowUp') + (abs(py) > .4 ? -sign(py) : 0), -1, 1);
    const space = !!keys.Space; if (!air) { if (!space) stale.space = false; } else if (!space) stale.space = false; if (!air && !stale.space) stale.wound = space; if (air && stale.wound) { stale.space = space; stale.wound = false; }
    const fresh = (name, v) => { if (!air) { stale[name] = v; since[name] = taken[name] = 0; return 0; } if (stale[name] && (sign(v) !== sign(stale[name]) || abs(v) < .25)) stale[name] = 0; const now = stale[name] ? 0 : v; since[name] = abs(now) > .25 ? since[name] + dt : 0; if (!since[name]) taken[name] = 0; return now; };
    const s = fresh('side', side), e = fresh('pitch', pitch), press = air && space && !stale.space;
    input.steer = air ? 0 : side; input.go = ahead; input.brake = back; input.crouch = !air && space && !stale.space; input.jet = !!k('MouseRight', 'ShiftLeft', 'ShiftRight'); input.trick = press;
    if (press) { if (s) taken.side = sign(s); if (e) taken.pitch = sign(e); input.way.side = sign(s); input.way.pitch = sign(e); }
    // (a moment is left for the key that makes a trick of it)
    input.spin = !taken.side && since.side > .085 ? s : 0; input.flip = !taken.pitch && since.pitch > .085 ? e : 0;
    // (stood still, two fingers are on the brakes until it is to go)
    if (input.go || input.jet || input.crouch || !ride.grounded || ride.speed > 1.5) this.rests = false; else if (ride.speed < .3) this.rests = true; if (this.rests) input.brake = max(input.brake, STILL.brake);
    if (this.race?.holds || this.leaving || !this.minded) Object.assign(input, { go: 0, jet: false, crouch: false, brake: ride.speed > .25 ? 1 : STILL.brake, steer: this.minded ? input.steer * .5 : 0, trick: false });
    return input;
  }

  #rides(dt) {
    const { ride, ground } = this; ride.update(dt, this.#asks(dt)); this.#strikes();
    for (const e of ride.events.splice(0)) { const told = this.#happens(e); if (told) this.race?.heard(told); }
    if (this.leaving) { if (ride.speed < LET && ride.grounded && !ride.down) { this.#leave(); return; } this.waits = (this.waits || 0) + dt; if (this.waits > 5 || !ride.grounded) this.leaving = false; } else this.waits = 0;
    this.stuck = ride.speed < .5 && ride.grounded && (this.input.go > .4 || ground.surface.wet > .7) ? (this.stuck || 0) + dt : 0;
    if (hypot(ride.pos.x, ride.pos.z) > ground.relay) this.#lay(ride.pos);
    this.#tracks();
  }

  /** What stands in the way: stems, stones, the ship, the rover. */
  #strikes() {
    const { ride, ground, pool } = this, { vel } = ride, pos = ride.mass, fast = hypot(vel.x, vel.z); if (fast < .05) return;
    const dx = vel.x / fast, dz = vel.z / fast, high = ride.pos.y - ground.height(ride.pos.x, ride.pos.z); let hit = ground.meets(pos.x, pos.z, dx, dz, high);
    if (!hit && ground.shipContact.occupied(pos.x + dx * .7, ride.pos.y + .2, pos.z + dz * .7, .35, 1.8)) hit = { x: dx, z: dz, deep: 0, kind: 'ship' };
    if (!hit && pool.where === 'ground' && pool.patch.planet === ground.planet) { const car = ground.toPatch(pool.stand.local, _a), u = car.x - pos.x, v = car.z - pos.z, d = hypot(u, v); if (d < 2.7 && abs(car.y - ride.pos.y) < 2.4) hit = { x: u / d, z: v / d, deep: 2.7 - d, kind: 'rover' }; }
    if (!hit) return;
    // (past a stem with a shoulder, nobody is thrown)
    const brushed = hit.kind === 'tree' && hit.aside > .30, into = ride.strike(hit.x, hit.z, min(hit.deep, brushed ? .06 : .3), hit.kind === 'rock' ? 5.5 : brushed ? 99 : 6); if (into < .5) return; this.hit = max(this.hit, into * .6);
    this.audio.sfx?.play('rover_thump', { gain: clamp(into / 18, .05, .6), pitch: hit.kind === 'tree' ? .9 : 1.2 });
    if (hit.kind === 'tree' && hit.trunk.plant) { _a.set(hit.x, 0, hit.z).applyQuaternion(ground.turn); ground.struck?.shake?.(hit.trunk.plant, _a, min(into, 14)); }
  }

  /** Heard, seen and told; as a board tells of itself: turns in degrees, `grab` whether something was done, `saved` a landing that only just held. */
  #happens(e) {
    const { fx, sound, ride } = this;
    if (e.kind === 'leave') { sound?.leave(e.pop); return { ...e }; } if (e.kind === 'trick') { sound?.catch_(); return null; } if (e.kind !== 'land' && e.kind !== 'fall') return null;
    const fell = e.kind === 'fall', hard = fell ? max(6, e.impact) : e.impact; fx?.land(ride, hard); this.hit = max(this.hit, hard); sound?.land(hard, fell);
    const told = { ...e, turns: abs(e.turns) * 360 * (sign(e.turns) || 1), grab: e.tricks.length, switch: false, saved: !fell && e.wrong > .78 };
    if (fell) this.trick = { fell: true, until: this.time + 2.2 }; else if (e.air >= .8 || e.over || told.turns || told.grab) this.trick = { ...told, until: this.time + 2.6 }; return told;
  }

  /** Two thin lines where it ran, for as long as the ground keeps them: the wheels run in one but for a bend. */
  #tracks() {
    const { ride, ground, tracks } = this, w = ride.rear; if (!tracks?.rut) return; const on = w.on && !ride.down && ground.surface.wet < .1 && ground.under != null && ground.surface.kind !== 'rock' && ground.surface.kind !== 'ice' && !(this.#ramp(ride.pos.x, ride.pos.z) > .02);
    if (!on) { this.track = null; return; }
    const at = ground.toLocal(w.point, new V()), up = _a.copy(at).normalize(), now = this.track; tracks.setPlanet(ground.planet.bodyId || ground.planet.seed);
    if (!now) { this.track = { from: at, long: 0, way: null, mark: null, first: true }; return; }
    const way = _b.subVectors(at, now.from); way.addScaledVector(up, -way.dot(up)); const long = way.length(); if (long < now.long + .16) return; way.divideScalar(long);
    const snow = ground.under === 'snow', press = snow ? .020 + .045 * ground.surface.sunk : 0, tell = (open) => { now.mark = tracks.rut({ from: now.from, way: now.way, long: now.long, open: [now.first, open], ground: ground.under, wide: 1, press: press || (ground.under === 'dust' ? .014 : .012), rise: ground.rise, slip: ride.skid, mark: now.mark }); };
    if (now.way && (now.long > 2.6 || now.way.angleTo(way) * long > .035)) { tell(false); this.track = { from: _c.copy(now.from).addScaledVector(now.way, now.long).clone(), long: 0, way: null, mark: null, first: false }; return; }
    now.way = (now.way || new V()).copy(way); now.long = long; tell(true);
  }

  // Where it is seen, whoever has hold of it: the hands of who rides, the straps, its own leg, or nobody ------------------------
  #show(dt) {
    const { ride, rider, bike, shown, work, ground } = this; if (!bike || !ground.planet) return; const by = this.aboard ? 'rider' : 'none', { see } = ride, was = _g.copy(shown.at), turned = _s.copy(shown.turn), now = this.now ||= {}; let pedals = null, brakes = null;
    if (by === 'rider') {
      shown.turn.copy(rider.turn).multiply(rider.frame.turn); shown.at.copy(rider.frame.at).applyQuaternion(rider.turn).add(rider.at); if (rider.tips < 0 && !this.upright) shown.at.y += this.lies.up * smooth(-rider.tips / this.lies.over, .5, 1);
      _q.copy(rider.frame.turn).invert(); pedals = this.pedals ||= [new Q(), new Q()]; rider.pedals.forEach((q, i) => pedals[i].copy(_q).multiply(q)); Object.assign(now, { front: see.front, rear: see.rear, fork: rider.fork, post: rider.post, crank: see.crank }); brakes = [ride.brake * .9, ride.brake];
      if (this.stage === 'on' || this.stage === 'off') pedals.forEach((q) => q.slerp(_q.identity(), 1 - this.how.body));
    } else {
      const m = this.moves; if (m) { m.t += dt; this.tilt = lerp(m.from, -this.lies.over, falls(m.t, 1.0)); if (m.t > .74 && !this.thud) this.#thuds(); if (m.t >= 1.05) this.moves = null; }
      const flat = smooth(-this.tilt / this.lies.over, 0, 1), s = SAG * .30 * (1 - flat); Object.assign(now, { front: s, rear: s, fork: lerp(-.20, .34, flat), post: 0, crank: PARKED });
      leant(this.#stood(_a), see.turn, this.tilt, s, shown.at, shown.turn); shown.at.y += this.lies.up * flat;
      const hung = work?.hung ?? 0; if (hung > 0) {
        const { pose } = this.pool, t = work.t, hook = ground.toPatch(work.pad.toLocal(work.hook, _a), _e), turn = _q.setFromAxisAngle(UP, yawOf(see.turn, _b) + .22 * sin(t * .37) * smooth(pose.paid, 2, 6)).multiply(_r.setFromAxisAngle(X, .05 * sin(t * 1.9))).multiply(_r.setFromAxisAngle(Z, .07 * sin(t * 1.4 + 1)));
        shown.turn.slerp(turn, hung); shown.at.lerp(_c.set(0, -EMPTY.over, -EMPTY.z).applyQuaternion(turn).add(hook), hung); now.front = now.rear = lerp(s, 0, hung); now.fork *= 1 - hung;
        // (on a slope one wheel is there first, and the other comes down about it)
        let low = 0; for (const z of [-AXLE, AXLE]) { _a.set(0, 0, z).applyQuaternion(shown.turn).add(shown.at); low = min(low, _a.y - this.#floor(_a.x, _a.z)); } shown.at.y -= low;
      }
    }
    // From one to the other nothing jumps: not it, and nothing of it
    const { left } = shown, drawn = this.drawn ||= {}; if (shown.by && shown.by !== by) {
      shown.slide.subVectors(was, shown.at).clampLength(0, .5); shown.slew.copy(turned).multiply(_q.copy(shown.turn).invert()); for (const k of ['front', 'rear', 'fork', 'post', 'crank']) left[k] = drawn[k] - now[k]; left.crank = wrap(left.crank); left.pedals = drawn.pedals.map((q) => q.clone());
    }
    shown.by = by; const fades = exp(-dt * 7); shown.slide.multiplyScalar(exp(-dt * 9)); shown.slew.slerp(_q.identity(), 1 - exp(-dt * 9)); shown.at.add(shown.slide); shown.turn.premultiply(shown.slew);
    for (const k of ['front', 'rear', 'fork', 'post', 'crank']) { left[k] = (left[k] || 0) * fades; drawn[k] = now[k] + left[k]; } drawn.pedals ||= [new Q(), new Q()]; left.much = left.pedals ? (left.much ?? 1) * fades : 1; drawn.pedals.forEach((q, i) => { if (pedals) q.copy(pedals[i]); else q.identity(); if (left.pedals) q.slerp(left.pedals[i], left.much); }); if (left.pedals && left.much < .002) left.pedals = left.much = undefined;
    bike.pose({ ...drawn, rollFront: see.rollFront, rollRear: see.rollRear, brakes: brakes || [0, 0], stand: this.#leg(dt) }); this.#strapped();
  }

  /** Its leg: down before it is let go of, and up when somebody has it or it is taken away. { swing: how far out, long } */
  #leg(dt) {
    const { leg, work, shown, t, stage } = this, hung = work?.hung ?? 0, out = this.upright && (this.aboard ? stage === 'on' && t < FREES && !this.held_ || stage === 'off' && t > DROPS : work?.kind === 'bring' ? work.t > work.when.down - 2 : !(hung > .2)), was = this.prop;
    this.prop = clamp(was + (out ? dt : -dt) / PROPS, 0, 1); if (!this.prop) return NOT;
    // (over the ground it is put to where that will be)
    if (this.upright && hung < .02) props(shown.at, shown.turn, this.floor_, leg); if (this.prop === 1 && was < 1 && !work) this.#clicks(.10, 1.5);
    const k = smooth(this.prop, 0, .68), l = smooth(this.prop, .40, 1); return { swing: leg.swing * k, long: lerp(SHUT, leg.long, l) };
  }

  #see(dt) {
    const { walk, eye, ride, ground, who, stage } = this; if (!this.stage) return; const steps = stage === 'on' || stage === 'off';
    const turned = this.told ? wrap(walk.yaw - this.told.yaw) : 0, tipped = this.told ? walk.pitch - this.told.pitch : 0; if (!steps && abs(turned) + abs(tipped) > 1e-5) eye.look(-turned, tipped);
    this.#eyes(); who.position.copy(ride.see.mass); who.velocity.copy(ride.see.vel); who.up.copy(UP).applyQuaternion(ride.see.turn); who.aloft = !ride.grounded; who.left = ride.left; who.lands = ride.lands || null; who.hit = this.hit; who.rough = ride.rough; who.urge = ride.jet; who.gravity = this.g; who.facing = yawOf(ride.see.turn); this.hit = 0;
    if (stage === 'on' && this.t > ON - .35) { eye.first = !this.chase; }      // (they look up first)
    eye.update(dt, who, this.sees);
    const at = _e.copy(eye.position), quat = _turn.copy(eye.quaternion);
    if (steps) {
      const own = stage === 'on' ? 1 - ease(1.45, ON - .05, this.t) : ease(.05, .55, this.t); quat.slerp(this.head.quaternion, own); at.lerp(this.head.position, own); if (this.chase) at.y += .46 * sin(PI * own);      // (over the shoulder, not through the pack)
      if (stage === 'on') { const k = ease(0, .75, this.t - this.began); if (k < 1) quat.slerpQuaternions(this.fromEye.quat, _q.copy(quat), k); }
      // (and by the time they have stepped off it is held level, as a walker's is)
      else if (this.t > 1.1) { const way = _a.set(0, 0, -1).applyQuaternion(quat), up = ground.toLocal(at, _b).normalize().applyQuaternion(ground.back); quat.slerp(_q.setFromRotationMatrix(_m.lookAt(_zero, way, up)), ease(1.1, OFF - .05, this.t)); }
    }
    this.seen = (this.seen || new V()).copy(at); ground.toLocal(at, walk.posLocal); walk.quat.copy(ground.turn).multiply(quat); this.#tell();
  }

  /** The walker's own angles, for the compass and for whoever asks where they look. */
  #tell() {
    const { walk } = this, up = _a.copy(walk.posLocal).normalize(), way = _b.set(0, 0, -1).applyQuaternion(walk.quat); walk.frame(up, _east, _north);
    walk.yaw = atan2(way.dot(_east), way.dot(_north)); walk.pitch = Math.asin(clamp(way.dot(up), -1, 1)); this.told = { yaw: walk.yaw, pitch: walk.pitch };
    walk.vR = 0; walk.grounded = true; walk.running = false; walk.hSpeed.set(0, 0, 0);
  }

  /** On one's own feet again, beside it. */
  #stands() {
    const { walk, ground, ride, eye } = this, { planet } = ground, at = ground.toLocal(this.#besideAt(_a), new V()), dir = at.clone().normalize(), way = new V(0, 0, -1).applyQuaternion(walk.quat);
    at.copy(dir).multiplyScalar(walk.eyeRadiusAt(planet, dir) - walk.sunk); const quat = walk.quat.clone();
    this.stage = null; this.told = null; this.left = this.time; walk.enter(planet, at, way.addScaledVector(dir, -way.dot(dir)).normalize());
    way.set(0, 0, -1).applyQuaternion(quat); walk.pitch = Math.asin(clamp(way.dot(dir), -1, 1)); walk.updateQuat?.(); eye.first = !this.chase;
    const { pos } = ride, stood = this.upright, was = this.leg.over; this.#parks(pos.x, pos.z, yawOf(ride.see.turn)); this.rider.tips = 0; this.moves = null;
    // (what was decided as they got off holds)
    if (this.upright !== stood) { this.upright = stood; this.tilt = stood ? was : -this.lies.over; }
  }

  /** The planet is another one under them: nothing of it is left. */
  #drop() { this.stage = null; this.told = null; this.black = 0; this.stow(); }

  /** The ground is laid anew under a place in it. */
  #lay(at) {
    const { ground, ride, eye, fx, shown } = this, { planet } = ground, turn = ground.turn.clone(), origin = ground.origin.clone(), local = ground.toLocal(at, new V()), moved = local.clone();
    ground.lay(planet, local); ground.gather(0, 0, 0, null, 0); void moved;
    const { back } = ground, place = (p) => ground.toPatch(p.applyQuaternion(turn).add(origin), p), way = (v) => v.applyQuaternion(turn).applyQuaternion(back), over = back.clone().multiply(turn), round = yawOf(over);
    ride.carry(place, way, over); this.rider.carry(place, over); eye.carry(place, way, round); way(this.offset); this.twist.premultiply(over).multiply(_q.copy(over).invert());
    place(shown.at); shown.turn.premultiply(over); way(shown.slide); if (this.fromEye) { place(this.fromEye.at); this.fromEye.quat.premultiply(over); }
    fx?.relay({ place, way });
  }

  /** Once a frame, after the MotorPool. ctx: as for that. */
  update(dt, ctx) { this.#goes(dt, ctx); this.race?.update(dt, ctx); }
  #goes(dt, ctx) {
    const live = ctx.paused ? 0 : dt; this.time += live; this.air = ctx.air;
    if (!this.ready || !this.pool.ready) return;
    if (this.wanted) { this.wanted = false; this.words = null; if (ctx.state === 'walk') this.call(); }
    if (this.work && this.pool.flight !== this.work.flight) this.#lost();
    if (this.stage && ctx.state !== 'walk') this.#drop();
    if (live) { this.#turn(); this.#minds(); }
    if (this.where !== 'orbit' && !this.aboard) { const { ride, ground } = this; if (live) { ground.gather(ride.pos.x, ride.pos.y, ride.pos.z, null, live); this.#settles(live); } this.#show(live); }
    this.#dress(live, ctx); this.#hears(live, ctx);
  }

  /** The land under it is drawn finer or coarser as one comes and goes: it stays on it. */
  #settles(dt) {
    const { ride } = this, at = this.#stood(_a), miss = this.#floor(at.x, at.z) - at.y; if (!this.moves) this.tilt = damp(this.tilt, this.upright ? this.leg.over : -this.lies.over, 6, dt); if (abs(miss) < .002) return; const by = miss * (1 - exp(-8 * dt)); for (const p of [ride.origin, ride.mass, ride.at, ride.see.at, ride.see.mass, ride.was.at, ride.now.at, ride.was.mass, ride.now.mass]) p.y += by;
    if (abs(miss) > .03 && !this.moves && !this.work) { const stood = this.upright, { over } = this.leg; this.#rests(ride.see.turn); if (this.upright !== stood) { this.upright = stood; if (stood) this.leg.over = over; } }
  }

  // Left lying, it is not left for good
  #minds() {
    if (this.where !== 'ground' || this.stage || this.work || this.due || this.kept && !this.touched) return;
    if (this.left === undefined) this.left = this.time; const far = this.distance();
    if (far < 10) this.left = this.time;
    if (far > TOO && this.touched || far > 4 * TOO || this.time - this.left > WAITS) this.due = 'fetch';
  }

  /** The hoist was called off in the middle of it. */
  #lost() {
    const { kind } = this.work; this.work = null; this.flown = false;
    if (kind === 'bring' && this.where === 'slung' || kind === 'fetch') this.where = 'orbit';
  }

  #place(object, position, quaternion, nav) {
    const { ground } = this; if (!ground.planet) return;
    ground.planet.localPositionToWorld(ground.toLocal(position, _d), object.position).sub(nav.pos);
    object.quaternion.copy(ground.planet.frameOrientation).multiply(ground.turn).multiply(quaternion); object.updateMatrixWorld(true);
  }
  /** From the picture to the axes of the ground. */
  #into(v) { return this.ground.toPatch(this.ground.planet.worldPositionToLocal(v.add(this.nav.pos), v), v); }

  #dress(dt, ctx) {
    const { bike, ride, ground, fx, shown } = this, { nav, night } = ctx, here = this.where !== 'orbit'; bike.root.visible = here && !(this.work?.kind === 'bring' && !(this.work.t > 0)); this.nav = nav;
    if (!here) { if (this.fx.lit) { this.#still(ctx); this.fx.lit = false; } return; } this.fx.lit = true;
    this.#place(bike.root, shown.at, shown.turn, nav); bike.setDetail(bike.root.position.length() / max(.25, ctx.zoom ?? 1)); bike.setEnvironment(ctx.environment, ctx.intensity);
    bike.blow(dt, this.aboard ? ride.thrust : _zero, this.aboard ? ride.trim : _zero, 1); bike.root.updateMatrixWorld(true);
    const u = bike.uniforms, dim = lerp(1, .2, night), hot = max(bike.engines[0].burn, bike.engines[1].burn), lit = this.lit = damp(this.lit ?? .4, this.aboard ? 1 : .4, 2.5, dt), { surface, lies } = ground, soil = surface.kind === 'snow' || surface.kind === 'ice' ? lies.white ?? WHITE : lies.soil; this.burn = hot;
    // what it goes through settles on it, and water takes it off again
    const loose = { sand: .5, soil: .34, regolith: .5, snow: .30, wood: .22, grass: .12 }[surface.kind] ?? .08; this.grime = damp(this.grime ?? .1, surface.wet > .2 ? .03 : loose, this.aboard ? ride.speed / 220 : 0, dt); this.dust = (this.dust || new THREE.Color().copy(soil)).lerp(soil, 1 - exp(-dt * ride.speed / 60)); u.uDust.value.set(this.dust.r, this.dust.g, this.dust.b, this.grime);
    this.wet = damp(this.wet ?? 0, max(ctx.rain, surface.wet > .1 && this.aboard ? .9 : 0), surface.wet > .1 ? 3 : .05, dt); u.uWet.value = max(this.wet, ctx.rain); u.uUp.value.copy(bike.root.position).add(nav.pos).sub(ground.planet.posUniv).normalize();
    u.uLampHigh.value.set(.6 * dim * lit, dim * lit, 2.6 * dim * lit, hot * lerp(9, 4.5, night)); u.uLampLow?.value.set(0, 3 * dim * lit, dim * lit, 3 * dim * lit); u.uGlowA.value.multiplyScalar(lerp(1, .5, night));
    // the dust it raises, the flames and the air going by
    fx.night = night; fx.layer = ctx.front ? this.front : 0; const kind = surface.wet > .15 ? 'water' : surface.kind, colour = surface.wet > .15 ? SPRAY : soil; fx.raises(kind, colour); this.fromWorld.copy(ground.back).multiply(_q.copy(ground.planet.frameOrientation).invert());
    const rides = this.stage === 'ride', still = this.quietly ||= { wheels: [], normal: UP, rough: 0, speed: 0, go: 0, skid: 0, slide: 0, down: 0, gravity: 9.8, vel: _zero }; still.gravity = this.g; still.wheels = [];
    const vel = this.velocity = (this.velocity || new V()).copy(ride.see.vel).applyQuaternion(ground.turn).applyQuaternion(ground.planet.frameOrientation); this.past.addScaledVector(vel, dt);
    if (ctx.light) { for (const d of [fx.puffs, fx.clods]) if (d.mesh) { d.mesh.layers.set(fx.layer); this.#place(d.mesh, _zero, _q.identity(), nav); } fx.open = (this.overLand ||= new SunOverLand()).update(dt, ground.planet, ground.toLocal(ride.pos, _a), ctx.light.sun, !rides); fx.update(dt, rides ? ride : still, bike, _zero, ctx.light, this.floor_, { rush: rides ? this.eye.rush * (1 - .7 * night) : 0, velocity: vel, air: ctx.air, past: this.past }); }
  }
  /** Nothing of it is there any more, but what it stirred up. */
  #still(ctx) { const { fx, bike } = this; bike.blow(1, _zero, _zero, 0); for (const f of [...fx.rear, ...fx.nose]) f.update(0, null, 0, 0, 0, 9); fx.clear(); for (const d of [fx.puffs, fx.clods]) if (d.mesh) d.mesh.visible = false; fx.rush.mesh.visible = false; void ctx; }

  #hears(dt, ctx) {
    const { audio, bike } = this, { sfx } = audio, near = this.work ? 1 / (1 + (this.distance() / 14) ** 1.6) : 0; this.wound = damp(this.wound || 0, this.work && !ctx.paused ? this.pool.pose.winds : 0, 6, dt); const winch = .15 * this.wound * near; if (winch > .001 || this.winch > 0) { this.winch = winch > .001 ? winch : 0; sfx?.loop?.('rover_winch', this.winch, .12); }
    if (this.aboard) { this.silent = 0; if (!this.sound && sfx?.ctx && sfx.bus) { sfx.prewarm?.(['rover_hook', 'rover_winch', 'rover_thump']); this.sound = new IbexSound(sfx.ctx, sfx.bus); } } else if (this.sound && (this.silent = (this.silent || 0) + dt) > 2) { this.sound.end(); this.sound = null; }
    this.sound?.update(this.ride, { burn: this.burn, nose: max(...bike.noses.map((n) => n.burn)), first: this.eye.first, air: ctx.air, quiet: ctx.paused || this.silent > 0 ? 1 : 0 });
  }

  // ---- for the rest of the game -------------------------------------------------------------

  /** Who rides, for the walker's own body: a pose in the axes of the bicycle, and where that is in the picture. */
  mount(nav) {
    if (!this.aboard) return null;
    const { ride, ground, pose, rider } = this, { planet } = ground, shapes = this.shapes ||= [new Float32Array(GRIPS.length), new Float32Array(GRIPS.length)], much = .35 + .65 * ride.brake; for (const s of shapes) for (let i = 0; i < s.length; i++) s[i] = lerp(GRIPS[i], COVERS[i], much);
    planet.localPositionToWorld(ground.toLocal(rider.at, _d), _at).sub(nav.pos); this.facing = (this.facing || new Q()).copy(planet.frameOrientation).multiply(ground.turn).multiply(rider.turn);
    const { position } = this.eye; return { pose, grip: rider.grip.map((g) => smooth(g, .62, .97)), shapes, line: null, frameOrigin: _at, frameQuat: this.facing, outside: !this.within, over: max(.3, position.y - ground.height(position.x, position.z)), pack: 0 };
  }

  /** Where the lamp on the brow is, in the picture; and, seen from behind, the way it is thrown: down the way they ride. */
  lampAt(nav, out, way = null) {
    const { ground, ride, head } = this;
    if (way && !this.eye.first) { const fast = smooth(ride.vel.length(), .6, 4); _e.copy(ride.vel).setLength(fast).addScaledVector(_a.set(0, 0, -1).applyQuaternion(ride.see.turn), 1 - fast + 1e-3).normalize().y -= .08; ground.planet.localOffsetToWorld(_e.applyQuaternion(ground.turn), way).normalize(); }
    _e.copy(head.position).addScaledVector(_a.set(0, 1, .6).applyQuaternion(head.quaternion), .1 * (1 - this.eye.inside.x)); return ground.planet.localPositionToWorld(ground.toLocal(_e, _d), out).sub(nav.pos);
  }

  view() { if (this.stage !== 'ride') return false; this.chase = !this.eye.toggle(); return true; }
  stretch(delta) { this.eye.stretch(delta); }
  get zoom() { return this.eye.zoomTo; }
  usual() { this.eye.zoomTo = 1; }

  /** They leave, by ship: what is theirs is taken home. */
  farewell() { this.due = null; if (this.where === 'ground' && !this.stage) this.due = 'fetch'; }
  clearForShip(planet, local) { return this.where === 'orbit' || this.ground.planet !== planet || this.spot(planet).distanceTo(local) > 24; }
  /** Gone at once: into another system, or to a new beginning. */
  stow() {
    if (this.stage) { this.stage = null; this.told = null; }
    this.where = 'orbit'; this.due = null; this.kept = false; this.black = 0; this.track = null; this.moves = null; this.rider.tips = 0; this.ride.hung = 0; if (this.work) { this.work = null; this.flown = false; if (this.pool.flight?.kind === 'job') this.pool.drops(); }
    if (this.ready) { this.bike.root.visible = false; this.#still({}); this.fx.lit = false; }
  }

  prompt(t) {
    if (this.race?.on && this.stage === 'ride') return this.race.prompt(t);
    if (this.stage === 'ride') return this.leaving ? '' : this.stuck > 1.6 ? t('bike.promptStuck') : this.ride.speed < LET && this.time - this.beganAt > 14 && this.ride.grounded ? t('bike.promptStill') : '';
    if (this.stage) return '';
    return this.near() ? t('bike.promptOn') : '';
  }
  /** For the corner of the picture: in a race, the key that begins it again. */
  lift(t) { return this.stage === 'ride' && this.race?.on ? this.race.lift(t) : null; }

  /** null: nothing to say. */
  hint(t) {
    const said = this.race?.says(t); if (said || this.race?.on && this.stage === 'ride') return said;
    if (this.words && this.time < this.words.until) return t(this.words.key, this.words.vars);
    if (this.stage === 'ride') {
      const { trick } = this; if (trick && this.time < trick.until) return trickWords(t, trick);
      const since = this.time - this.beganAt; if (since < 24) return t(since < 8 ? 'bike.hintGo' : since < 16 ? 'bike.hintAir' : 'bike.hintOff');
      return '';
    }
    return this.aboard ? '' : null;
  }
}
const WHITE = new THREE.Color(.78, .87, .99), SPRAY = new THREE.Color(.80, .84, .86);

/** What was done in the air, in a line. */
export function trickWords(t, e) {
  if (e.fell) return t('bike.fell'); const what = [], n = abs(e.over || 0), turns = abs(e.turns || 0);
  if (n && turns >= 180) what.push(t('bike.cork', { n: turns })); else { if (n) what.push(t(e.over > 0 ? 'bike.backflip' : 'bike.frontflip', { n })); if (turns >= 180) what.push(t('bike.spin', { n: turns })); }
  for (const k of e.tricks || []) if (ACTS[k]) what.push(t(`bike.${k}`));
  return t('bike.trick', { what: what.join(' · ') || t('bike.air'), seconds: e.air.toFixed(1) }) + (e.saved ? ` · ${t('bike.saved')}` : '');
}
